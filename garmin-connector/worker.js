// Read-only Garmin Personal API connector (MCP) for one person. No dependencies.
// Cloudflare Access (managed OAuth) signs the owner in; this Worker verifies its JWT.
// Endpoint details adapted from github.com/barcia/garmin-mcp (MIT, (c) Ivan Barcia).
import { TRAINER_TOOLS, get, lookForWorkout, put, trainerPage, trainerTool } from "./trainer.js";

const GARMIN = "https://personal.connectapi.garmin.com";
const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const MAX_CHARS = 90000;
const DAY = 86400000;

const addDays = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);
const localToday = (tz) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
class UserError extends Error {}

// ---------- Access JWT ----------
let jwks = { at: 0, keys: [] };
const b64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const b64json = (s) => JSON.parse(new TextDecoder().decode(b64(s)));

async function signedIn(request, env) {
  try {
    if (!env.ACCESS_AUD || !env.TEAM_DOMAIN) return false;
    const [h, p, s, extra] = (request.headers.get("Cf-Access-Jwt-Assertion") || "").split(".");
    if (!h || !p || !s || extra !== undefined) return false;
    const head = b64json(h), claims = b64json(p), now = Date.now() / 1000;
    if (head.alg !== "RS256" || claims.iss !== env.TEAM_DOMAIN) return false;
    if (![].concat(claims.aud).includes(env.ACCESS_AUD)) return false;
    if (!(claims.exp > now) || (claims.nbf && claims.nbf > now + 60)) return false;
    const find = () => jwks.keys.find((k) => k.kid === head.kid);
    if (Date.now() - jwks.at > 3600000 || (!find() && Date.now() - jwks.at > 30000)) {
      const r = await fetch(env.TEAM_DOMAIN + "/cdn-cgi/access/certs");
      if (!r.ok) return false;
      jwks = { at: Date.now(), keys: (await r.json()).keys };
    }
    const jwk = find();
    if (!jwk) return false;
    const alg = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
    const key = await crypto.subtle.importKey("jwk", jwk, alg, false, ["verify"]);
    return await crypto.subtle.verify(alg, key, b64(s), new TextEncoder().encode(h + "." + p));
  } catch {
    return false;
  }
}

// ---------- Garmin ----------
let token = { key: "", value: "", exp: 0 };

async function garminToken(env, force) {
  const key = env.GARMIN_API_KEY;
  if (!key) throw new UserError("GARMIN_API_KEY is not set yet. Add it as a secret on this Worker in the Cloudflare dashboard.");
  if (!force && token.key === key && token.exp > Date.now()) return token.value;
  if (!force && !token.key) { // a fresh start: use the token saved by an earlier one
    const saved = await get(env, "garmin_token");
    if (saved && saved.exp > Date.now()) { token = { key, ...saved }; return saved.value; }
  }
  const r = await fetch(GARMIN + "/personalapitoken-service/personal-api/personal-api-key/token", {
    method: "POST", headers: { Authorization: "ApiKey " + key, Accept: "*/*" }, signal: AbortSignal.timeout(20000),
  });
  if (r.status === 401 || r.status === 403) throw new UserError("Garmin rejected the API key. It may have expired: create a new one in Garmin Connect and update the GARMIN_API_KEY secret.");
  if (!r.ok) throw new UserError("Garmin's sign-in returned HTTP " + r.status + ". Try again later.");
  let value = (await r.text()).trim();
  if (value.startsWith("{")) { const j = JSON.parse(value); value = j.access_token || j.accessToken || j.token || ""; }
  value = value.replace(/^"|"$/g, "");
  if (!value) throw new UserError("Garmin's sign-in returned no token.");
  let exp = Date.now() + 3600000;
  try { exp = b64json(value.split(".")[1]).exp * 1000 || exp; } catch {}
  token = { key, value, exp: exp - 600000 };
  await put(env, "garmin_token", { value, exp: token.exp });
  return value;
}

async function garmin(env, path, query = {}) {
  const url = new URL(path, GARMIN);
  for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, String(v));
  const send = async (force) => fetch(url, { headers: { Authorization: "Bearer " + (await garminToken(env, force)), Accept: "application/json" }, signal: AbortSignal.timeout(20000) });
  let r = await send(false);
  if (r.status === 401) r = await send(true);
  if (r.status === 429) throw new UserError("Garmin is limiting requests. Wait a minute, or ask for fewer days.");
  if (r.status === 404) throw new UserError("Garmin has nothing at this address (HTTP 404).");
  if (!r.ok) throw new UserError("Garmin returned HTTP " + r.status + ": " + (await r.text()).slice(0, 200));
  const text = r.status === 204 ? "" : await r.text();
  return text ? JSON.parse(text) : null;
}

// ---------- Tools ----------
const D = "{date}", R = "{from}/{to}";
// [name, description, path, options]. date: one day. range: days per Garmin request. q: fixed or date query.
const ENDPOINTS = [
  ["daily_summary", "One day: steps, calories, heart rate, stress, Body Battery, intensity minutes", "/usersummary-service/usersummary/daily", { date: 1, q: { calendarDate: D } }],
  ["daily_summaries", "Daily summaries over a range, for trends", "/usersummary-service/v2/dailysummaries", { range: 365, q: { startDate: "{from}", endDate: "{to}" }, list: "data" }],
  ["steps", "Steps, distance and goal per day", "/usersummary-service/stats/steps/daily/" + R, { range: 28 }],
  ["stress", "Stress per day (0-100)", "/usersummary-service/stats/stress/daily/" + R, { range: 28 }],
  ["hydration", "Logged water and sweat loss per day (ml)", "/usersummary-service/stats/hydration/daily/" + R, { range: 31 }],
  ["heart_rate", "One day's resting, min and max heart rate", "/wellness-service/wellness/dailyHeartRate", { date: 1, q: { date: D } }],
  ["spo2", "One day's blood oxygen", "/wellness-service/wellness/daily/spo2acclimation/" + D, { date: 1 }],
  ["body_battery", "Body Battery charged and drained per day", "/wellness-service/wellness/bodyBattery/reports/daily", { range: 31, q: { startDate: "{from}", endDate: "{to}" } }],
  ["sleep", "One night: stages, score, sleep need (wake-up date)", "/sleep-service/sleep/dailySleep", { date: 1, q: { date: D } }],
  ["sleep_history", "Sleep per night over a range (wake-up dates)", "/sleep-service/sleep/dailySleepSummariesByDate", { range: 31, q: { startDate: "{from}", endDate: "{to}" } }],
  ["hrv", "One night's HRV: average, baseline, status", "/hrv-service/hrv/" + D, { date: 1 }],
  ["hrv_history", "Overnight HRV per day over a range", "/hrv-service/hrv/daily/" + R, { range: 31, list: "hrvSummaries" }],
  ["activity_types", "Activity type keys for the activity search", "/activity-service/activity/activityTypes/simple", {}],
  ["activity", "One activity: summary and splits", "/activity-service/activity/{id}", { id: 1 }],
  ["activity_workouts", "The structured workout done in an activity", "/activity-service/activity/{id}/workouts", { id: 1 }],
  ["wellness_activities", "Wellness sessions over a range", "/wellnessactivity-service/activity/summary/range/" + R, { range: 31 }],
  ["weight", "Weight per day (Garmin sends grams)", "/weight-service/weight/range/" + R, { range: 366, whole: 1 }],
  ["weigh_ins", "Every weigh-in with body composition (grams)", "/weight-service/weight/all/" + R, { range: 366, whole: 1 }],
  ["weight_goals", "Weight goals (grams)", "/goal-service/goal/user/effective/weightgoal/" + R, { range: 366, whole: 1 }],
  ["vo2_max", "VO2 max estimates over a range", "/metrics-service/metrics/maxmet/daily/" + R, { range: 366 }],
  ["fitness_age", "Fitness age and what drives it", "/fitnessage-service/fitnessage/v2/" + D, { date: 1, q: { fullHistoryScan: true } }],
  ["heart_rate_zones", "Heart rate zones per sport", "/biometric-service/heartRateZones/v2", { q: { generateDefaults: true } }],
  ["nutrition", "Logged food and goals for one day", "/nutrition-service/food/logs/" + D, { date: 1, q: { includeGoals: true, includeNutrition: true } }],
  ["menstrual_cycle", "Menstrual cycle summary", "/periodichealth-service/menstrualcycle/summary/" + D, { date: 1 }],
  ["menstrual_cycle_day", "Menstrual cycle detail for one day", "/periodichealth-service/menstrualcycle/dayview/" + D, { date: 1, q: { todayDate: "{today}" } }],
  ["profile_settings", "Units, time zone and profile preferences", "/userprofile-service/userprofile/settings", {}],
];

const dateProp = (description) => ({ type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description });
const rangeProps = { startDate: dateProp("First day. Default: 6 days before endDate"), endDate: dateProp("Last day. Default: today") };
const samples = { includeSamples: { type: "boolean", description: "Include long minute-by-minute lists. Default false" } };
const tool = (name, description, properties, required = []) => ({
  name: "garmin_" + name, description,
  inputSchema: { type: "object", properties, required, additionalProperties: false },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
});

const TOOLS = [
  tool("recovery_check", "Start here to decide how hard to train: last night's sleep and HRV, today's summary and Body Battery, plus the previous days for comparison.", { date: dateProp("Default: today"), days: { type: "integer", minimum: 3, maximum: 28, description: "Days to compare with. Default 14" } }),
  tool("search_activities", "Activities, newest first: type, time, distance (m), duration (s), heart rate, training load and effect, heart rate zones (s).", {
    startDate: dateProp("Earliest day"), endDate: dateProp("Latest day"), activityType: { type: "string", description: "Parent type key, e.g. running, fitness_equipment" },
    search: { type: "string", description: "Text in the name" }, start: { type: "integer", minimum: 0 }, limit: { type: "integer", minimum: 1, maximum: 100, description: "Default 20" }, full: { type: "boolean", description: "Every field Garmin has. Default false" },
  }),
  ...ENDPOINTS.map(([name, description, , o]) => tool(name, description + ".", {
    ...(o.date && { date: dateProp("Default: today") }), ...(o.range && rangeProps), ...samples,
    ...(o.id && { activityId: { type: "integer", minimum: 1, description: "From garmin_search_activities" } }),
  }, o.id ? ["activityId"] : [])),
];

function checkDate(value, fallback) {
  if (value === undefined) return fallback;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)) || addDays(value, 0) !== value) throw new UserError("Dates must be real days written YYYY-MM-DD.");
  return value;
}

async function callEndpoint(env, name, args) {
  const found = ENDPOINTS.find((e) => e[0] === name);
  if (!found) throw new UserError("Unknown tool.");
  const [, , path, o] = found, today = localToday(env.TIMEZONE);
  const run = (vars) => {
    const fill = (s) => (typeof s === "string" ? s.replace(/\{(\w+)\}/g, (_, k) => vars[k]) : s);
    return garmin(env, fill(path), Object.fromEntries(Object.entries(o.q || {}).map(([k, v]) => [k, fill(v)])));
  };
  if (o.id) {
    if (!Number.isSafeInteger(args.activityId) || args.activityId < 1) throw new UserError("activityId must be a positive whole number.");
    return run({ id: args.activityId });
  }
  if (!o.range) return run({ date: checkDate(args.date, today), today });
  const end = checkDate(args.endDate, today), start = checkDate(args.startDate, addDays(end, -6));
  if (start > end) throw new UserError("startDate is after endDate.");
  if (addDays(start, 365) < end) throw new UserError("Ask for at most 366 days at a time.");
  if (o.whole) return run({ from: start, to: end });
  const rows = [];
  for (let from = start; from <= end; from = addDays(from, o.range)) {
    const last = addDays(from, o.range - 1), page = await run({ from, to: last < end ? last : end });
    rows.push(...((o.list ? page?.[o.list] : page) || []));
  }
  return rows;
}

const ACTIVITY_FIELDS = "activityId activityName startTimeLocal distance duration movingDuration elevationGain averageSpeed averageHR maxHR calories activityTrainingLoad aerobicTrainingEffect anaerobicTrainingEffect trainingEffectLabel vO2MaxValue hrTimeInZone_1 hrTimeInZone_2 hrTimeInZone_3 hrTimeInZone_4 hrTimeInZone_5".split(" ");

// The recovery check in a few numbers instead of Garmin's full records.
const hours = (s) => (s ? Math.round(s / 360) / 10 : undefined);
const SLIM = {
  sleep: (x) => ({ date: x.calendarDate, score: x.sleepScores?.overall?.value, hours: hours(x.sleepTimeSeconds), neededHours: x.sleepNeed?.actual && Math.round(x.sleepNeed.actual / 6) / 10, wakeUps: x.awakeCount, stress: x.avgSleepStress, final: /final/.test(x.sleepWindowConfirmationType || "") }),
  hrv: (x) => { const h = x.hrvSummary || x; return { date: h.calendarDate, lastNight: h.lastNightAvg, weekly: h.weeklyAvg, normalLow: h.baseline?.balancedLow, normalHigh: h.baseline?.balancedUpper, status: h.status }; },
  today: (x) => ({ bodyBatteryAtWake: x.bodyBatteryAtWakeTime, bodyBatteryNow: x.bodyBatteryMostRecentValue, restingHeartRate: x.restingHeartRate, restingHeartRate7Day: x.lastSevenDaysAvgRestingHeartRate, stress: x.averageStressLevel, steps: x.totalSteps, lastSyncGMT: x.lastSyncTimestampGMT }),
  previousDays: (x) => ({ date: x.calendarDate, restingHeartRate: x.heartRate?.restingValue, bodyBatteryHigh: x.bodyBattery?.maxValue, bodyBatteryLow: x.bodyBattery?.minValue, stress: x.stress?.avgLevel, steps: x.movement?.steps?.value, vigorousMinutes: x.intensityMinutes?.vigorous }),
};
SLIM.previousSleep = (x) => { const { date, score, hours, wakeUps } = SLIM.sleep(x); return { date, score, hours, wakeUps }; };
SLIM.previousHrv = (x) => ({ date: x.calendarDate, lastNight: x.lastNightAvg });
const slim = (key, v) => (Array.isArray(v) ? v.map(SLIM[key]) : v && typeof v === "object" ? SLIM[key](v) : v);

async function callTool(env, name, args) {
  if (name === "search_activities") {
    const rows = (await garmin(env, "/activitylist-service/activities/search/activities", {
      startDate: checkDate(args.startDate), endDate: checkDate(args.endDate), activityType: args.activityType, search: args.search,
      start: args.start ?? 0, limit: Math.min(100, Math.max(1, args.limit ?? 20)), excludeChildren: true, sortOrder: "desc",
    })) || [];
    return args.full ? rows : rows.map((a) => ({ type: a.activityType?.typeKey, ...Object.fromEntries(ACTIVITY_FIELDS.map((k) => [k, a[k]])) }));
  }
  if (name === "recovery_check") {
    const date = checkDate(args.date, localToday(env.TIMEZONE)), days = Math.min(28, Math.max(3, args.days ?? 14));
    const range = { startDate: addDays(date, -days), endDate: addDays(date, -1) };
    const parts = { sleep: ["sleep", { date }], hrv: ["hrv", { date }], today: ["daily_summary", { date }],
      previousSleep: ["sleep_history", range], previousHrv: ["hrv_history", range], previousDays: ["daily_summaries", range] };
    const out = { date };
    // One part failing (or not synced yet) should not hide the others.
    for (const [key, [endpoint, a]] of Object.entries(parts)) {
      try { out[key] = slim(key, await callEndpoint(env, endpoint, a)) ?? "No data yet: the watch may not have synced."; }
      catch (e) { if (!(e instanceof UserError)) throw e; out[key] = "Unavailable: " + e.message; }
    }
    return out;
  }
  return callEndpoint(env, name, args);
}

// Drop nulls, and long lists of raw samples unless asked for.
function tidy(v, keep) {
  if (Array.isArray(v)) return v.map((x) => tidy(x, keep));
  if (typeof v === "number") return Number.isInteger(v) ? v : Number(v.toPrecision(7));
  if (v === null || typeof v !== "object") return v;
  const out = {};
  for (const [k, x] of Object.entries(v)) {
    if (x === null || x === undefined) continue;
    if (!keep && Array.isArray(x) && (/(Values|ValuesArray|Readings|DescriptorDTOList|DescriptorList|Descriptors|ImageUrls)$/.test(k) || (x.length > 60 && k.startsWith("sleep")))) continue;
    out[k] = tidy(x, keep);
  }
  return out;
}

async function runTool(env, params) {
  const reply = (text, isError) => ({ content: [{ type: "text", text }], ...(isError && { isError: true }) });
  try {
    const name = String(params?.name || "").replace(/^garmin_/, ""), args = params?.arguments || {};
    if (name.startsWith("trainer_")) { const r = await trainerTool(env, name, args); return reply(r.error || JSON.stringify(r), !!r.error); }
    const data = await callTool(env, name, args);
    if (data === null || (Array.isArray(data) && !data.length)) return reply("Garmin has no data for this. The watch may not have synced or been worn.");
    const text = JSON.stringify(tidy(data, args.includeSamples === true));
    if (text.length > MAX_CHARS) return reply("That result is too long (" + text.length + " characters). Ask for fewer days or turn off includeSamples/full.", true);
    return reply(text);
  } catch (e) {
    if (e instanceof UserError) return reply(e.message, true);
    console.error("tool failed:", e?.name);
    return reply(e?.name === "TimeoutError" ? "Garmin took too long to answer. Try again." : "Something went wrong talking to Garmin.", true);
  }
}

async function answer(env, m) {
  const ok = (result) => ({ jsonrpc: "2.0", id: m.id, result });
  if (m.method === "initialize") {
    const v = m.params?.protocolVersion;
    return ok({ protocolVersion: VERSIONS.includes(v) ? v : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: "garmin", title: "Garmin", version: "2.0.0" },
      instructions: "The owner's Garmin data (read-only) and their Trainer app: call trainer_read first when coaching. Today is " + localToday(env.TIMEZONE) + " (" + env.TIMEZONE + "). Sleep and HRV belong to the wake-up date. Metric units. Not available from Garmin: Training Readiness, training status, or sending workouts." });
  }
  if (m.method === "ping") return ok({});
  if (m.method === "tools/list") return ok({ tools: [...TRAINER_TOOLS, ...TOOLS] });
  if (m.method === "tools/call") return ok(await runTool(env, m.params));
  return { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "Method not found" } };
}

export default {
  async fetch(request, env) {
    if (!(await signedIn(request, env))) return new Response("Sign in through Cloudflare Access.", { status: 403 });
    const url = new URL(request.url);
    if (url.pathname !== "/mcp") return (await trainerPage(request, env, url)) || new Response("Not found", { status: 404 });
    if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
    // Browsers can't send this type from another site without asking first, so no other site can use the owner's sign-in.
    if (!(request.headers.get("Content-Type") || "").toLowerCase().startsWith("application/json")) return new Response(null, { status: 415 });
    let m;
    try { m = await request.json(); } catch { m = null; }
    if (!m || Array.isArray(m) || m.jsonrpc !== "2.0") return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request" } }, { status: 400 });
    if (m.id === undefined || !m.method) return new Response(null, { status: 202 });
    return Response.json(await answer(env, m), { headers: { "Cache-Control": "no-store" } });
  },
  async scheduled(event, env) {
    try { await lookForWorkout(env, garmin); } catch (e) { console.error("workout check failed:", e?.name, e instanceof UserError ? e.message : ""); }
  },
};
