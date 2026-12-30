import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import worker from "./worker.js";

const TEAM = "https://team.example.com", AUD = "aud1";
// A stand-in for Cloudflare D1 with the same few calls.
function database() {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE store (k TEXT PRIMARY KEY, v TEXT NOT NULL); CREATE TABLE checkins (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, data TEXT NOT NULL); CREATE TABLE workouts (id INTEGER PRIMARY KEY, name TEXT, start TEXT NOT NULL, minutes INTEGER); CREATE TABLE days (date TEXT PRIMARY KEY, color INTEGER NOT NULL)");
  return { prepare: (sql) => ({ bind: (...a) => ({ first: async () => db.prepare(sql).get(...a) ?? null, all: async () => ({ results: db.prepare(sql).all(...a) }), run: async () => db.prepare(sql).run(...a) }) }) };
}
const env = { APP_URL: "https://x.dev", DB: database(), ACCESS_AUD: AUD, TEAM_DOMAIN: TEAM, TIMEZONE: "America/Denver", GARMIN_API_KEY: "SECRET-KEY" };
const alg = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) };
const good = await crypto.subtle.generateKey(alg, true, ["sign", "verify"]);
const bad = await crypto.subtle.generateKey(alg, true, ["sign", "verify"]);
const jwk = { ...(await crypto.subtle.exportKey("jwk", good.publicKey)), kid: "k1" };
const enc = (o) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");
async function jwt(claims = {}, { key = good, head = {} } = {}) {
  const body = enc({ alg: "RS256", kid: "k1", ...head }) + "." + enc({ iss: TEAM, aud: [AUD], exp: Date.now() / 1000 + 600, ...claims });
  return body + "." + Buffer.from(await crypto.subtle.sign(alg.name, key.privateKey, new TextEncoder().encode(body))).toString("base64url");
}
let calls, respond, pushStatus;
beforeEach(() => { calls = []; pushStatus = 201; env.DB = database(); respond = () => Response.json([]); });
globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  if (url === TEAM + "/cdn-cgi/access/certs") return Response.json({ keys: [jwk] });
  calls.push({ url: new URL(url), method: init.method || "GET", auth: init.headers.Authorization, body: init.body });
  if (new URL(url).hostname === "fcm.googleapis.com") return new Response(null, { status: pushStatus });
  if (url.endsWith("/token")) return new Response("h." + enc({ exp: Date.now() / 1000 + 86400 }) + ".s");
  return respond(new URL(url));
};
const post = async (body, token, e = env) => worker.fetch(new Request("https://x.dev/mcp", { method: "POST", body: JSON.stringify(body), headers: token === null ? { "Content-Type": "application/json" } : { "Content-Type": "application/json", "Cf-Access-Jwt-Assertion": token ?? (await jwt()) } }), e);
const call = async (name, args = {}, e) => (await (await post({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, undefined, e)).json()).result;

test("refuses anyone not signed in", async () => {
  const m = { jsonrpc: "2.0", id: 1, method: "tools/list" };
  const now = Date.now() / 1000;
  for (const t of [null, "a.b.c", await jwt({}, { key: bad }), await jwt({ aud: ["other"] }), await jwt({ iss: "https://evil" }), await jwt({ exp: now - 5 }), await jwt({ exp: undefined }), await jwt({}, { head: { alg: "none" } }), await jwt({}, { head: { kid: "zz" } })])
    assert.equal((await post(m, t)).status, 403);
  assert.equal((await post(m, undefined, { ...env, ACCESS_AUD: "" })).status, 403);
  assert.equal(calls.length, 0);
});
test("speaks MCP", async () => {
  const init = await (await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } })).json();
  assert.equal(init.result.protocolVersion, "2025-06-18");
  assert.equal((await post({ jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);
  const { tools } = (await (await post({ jsonrpc: "2.0", id: 2, method: "tools/list" })).json()).result;
  assert.equal(tools.length, 31);
  assert.equal(new Set(tools.map((t) => t.name)).size, 31);
  assert.deepEqual(tools.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name), ["trainer_save_file", "trainer_message"]);
  assert.equal((await (await post({ jsonrpc: "2.0", id: 3, method: "nope" })).json()).error.code, -32601);
});
test("every tool runs, only reads, and only talks to Garmin", async () => {
  respond = () => Response.json({ ok: 1, data: [{ a: 1 }], hrvSummaries: [{ a: 1 }], [Symbol.iterator]: undefined });
  const { tools } = (await (await post({ jsonrpc: "2.0", id: 2, method: "tools/list" })).json()).result;
  const lists = /steps|stress|hydration|bodyBattery|SummariesByDate|wellnessactivity|maxmet|activities\/search/;
  respond = (u) => Response.json(lists.test(u.pathname) ? [{ a: 1 }] : { ok: 1, data: [{ a: 1 }], hrvSummaries: [{ a: 1 }] });
  for (const t of tools.filter((x) => x.name.startsWith("garmin_"))) {
    const r = await call(t.name, t.inputSchema.required.includes("activityId") ? { activityId: 5 } : {});
    assert.ok(!r.isError, t.name + ": " + r.content[0].text);
    assert.ok(!r.content[0].text.includes("SECRET-KEY"));
  }
  for (const c of calls) {
    assert.equal(c.url.origin, "https://personal.connectapi.garmin.com");
    assert.ok(!/[{}]|%7B|undefined/.test(c.url.href), c.url.href);
    if (c.method !== "GET") assert.ok(c.url.pathname.endsWith("/personal-api-key/token"));
    else assert.ok(!c.auth.includes("SECRET-KEY"));
  }
});
test("splits long ranges without gaps", async () => {
  respond = () => Response.json([{ a: 1 }]);
  await call("garmin_steps", { startDate: "2026-11-01", endDate: "2026-12-29" });
  assert.deepEqual(calls.filter((c) => c.method === "GET").map((c) => c.url.pathname.split("/").slice(-2).join(" ")), ["2026-11-01 2026-11-28", "2026-11-29 2026-12-26", "2026-12-27 2026-12-29"]);
});
test("rejects bad input before calling Garmin", async () => {
  for (const [n, a] of [["garmin_hrv", { date: "../../x" }], ["garmin_hrv", { date: "2026-02-31" }], ["garmin_activity", { activityId: "5/../x" }], ["garmin_steps", { startDate: "2026-02-02", endDate: "2026-02-01" }], ["garmin_steps", { startDate: "2020-01-01" }], ["nope", {}]])
    assert.equal((await call(n, a)).isError, true);
  assert.equal(calls.filter((c) => c.method === "GET").length, 0);
});
test("recovery check survives one missing part, hides samples", async () => {
  respond = (u) => u.pathname.includes("/hrv/") ? new Response("", { status: 404 }) : Response.json(/SummariesByDate|bodyBattery/.test(u.pathname) ? [{ n: 1 }] : { calendarDate: "2026-12-30", sleepTimeSeconds: 28560, sleepNeed: { actual: 540 }, sleepScores: { overall: { value: 80 } }, bodyBatteryAtWakeTime: 72, heartRateValues: [1, 2], data: [{ calendarDate: "2026-12-29" }] });
  const out = JSON.parse((await call("garmin_recovery_check")).content[0].text);
  assert.match(out.hrv, /Unavailable/);
  assert.equal(out.sleep.score, 80);
  assert.equal(out.sleep.hours, 7.9);
  assert.equal(out.sleep.neededHours, 9);
  assert.equal(out.today.bodyBatteryAtWake, 72);
  assert.ok(!("heartRateValues" in out.sleep));
});
test("missing key and server errors read clearly", async () => {
  assert.match((await call("garmin_sleep", {}, { ...env, GARMIN_API_KEY: undefined })).content[0].text, /not set yet/);
  respond = () => new Response("x", { status: 429 });
  assert.match((await call("garmin_sleep")).content[0].text, /limiting/);
});

// ---------- The phone app ----------
const web = async (path, body, headers = {}) => worker.fetch(new Request("https://x.dev" + path, { method: body ? "POST" : "GET", body: body && JSON.stringify(body), headers: { "Cf-Access-Jwt-Assertion": await jwt(), ...(body && { Origin: "https://x.dev", "Content-Type": "application/json" }), ...headers } }), env);
const read = async () => JSON.parse((await call("trainer_read")).content[0].text);
const PHONE = "https://fcm.googleapis.com/fcm/send/abc";
const activity = (id, minutesAgo) => [{ activityId: id, activityName: "Back Track", activityType: { typeKey: "strength_training" }, duration: 1800, startTimeLocal: new Date(Date.now() - (minutesAgo + 30) * 60000).toLocaleString("sv-SE", { timeZone: "America/Denver" }) }];
const look = async (rows) => { respond = () => Response.json(rows); await worker.scheduled({}, env); };
const pushes = () => calls.filter((c) => c.url.hostname === "fcm.googleapis.com");

test("app needs a sign-in, and its files are all served", async () => {
  for (const p of ["/", "/app.js", "/sw.js", "/app.webmanifest", "/icon-192.png", "/api/state", "/api/note"]) {
    assert.equal((await worker.fetch(new Request("https://x.dev" + p), env)).status, 403, p);
    assert.equal((await web(p)).status, 200, p);
  }
  assert.equal((await web("/nope")).status, 404);
  assert.match((await web("/")).headers.get("Content-Security-Policy"), /default-src 'none'/);
  const png = Buffer.from(await (await web("/icon-512.png")).arrayBuffer());
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [512, 512]);
});
test("other sites can't post with the owner's sign-in", async () => {
  const c = { kind: "morning", energy: 3 };
  assert.equal((await web("/api/checkin", c, { Origin: "https://evil.example" })).status, 403);
  assert.equal((await web("/api/checkin", c, { "Content-Type": "text/plain" })).status, 403);
  assert.equal((await web("/mcp", { jsonrpc: "2.0", id: 1, method: "ping" }, { "Content-Type": "text/plain" })).status, 415);
  assert.deepEqual((await read()).checkins, []);
});
test("check-ins reach Claude, without anything unexpected", async () => {
  await look(activity(7, 5));
  assert.equal((await web("/api/checkin", { kind: "workout", effort: 7, pain: ["Knee", "<b>"], note: " rows easy ", workoutId: 7, extra: 1 })).status, 200);
  assert.equal((await web("/api/checkin", { kind: "morning", energy: 9, soreness: 2, work: "Both" })).status, 200);
  for (const b of [{ kind: "workout" }, { kind: "constructor", effort: 1 }, { kind: "morning", energy: 6 }]) assert.equal((await web("/api/checkin", b)).status, 400);
  const [m, w] = (await read()).checkins;
  assert.deepEqual([m.soreness, m.work, m.energy], [2, "Both", undefined]);
  assert.deepEqual([w.effort, w.pain, w.note, w.workout, w.activityId, w.extra], [7, ["Knee"], "rows easy", "Back Track", 7, undefined]);
  assert.equal((await (await web("/api/state")).json()).workout.done, true);
});
test("one nudge per new workout", async () => {
  assert.equal((await web("/api/devices", { endpoint: PHONE })).status, 200);
  await look(activity(1, 5)); assert.equal(pushes().length, 0); // the first look only remembers
  await look(activity(2, 5)); assert.equal(pushes().length, 1);
  await look(activity(2, 5)); assert.equal(pushes().length, 1);
  await look(activity(3, 600)); assert.equal(pushes().length, 1); // synced long after
  const p = pushes()[0], [t, k] = p.auth.replace("vapid t=", "").split(", k="), [h, b, s] = t.split(".");
  assert.equal(p.body, undefined);
  const key = await crypto.subtle.importKey("raw", Buffer.from(k, "base64url"), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  assert.ok(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, Buffer.from(s, "base64url"), Buffer.from(h + "." + b)));
  assert.equal(JSON.parse(Buffer.from(b, "base64url")).aud, "https://fcm.googleapis.com");
  assert.equal((await (await web("/api/note")).json()).title, "Back Track done");
});
test("only real push services, and dead phones are dropped", async () => {
  for (const endpoint of ["https://evil.example/x", "http://fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.example/x", "x", undefined]) assert.equal((await web("/api/devices", { endpoint })).status, 400);
  await web("/api/devices", { endpoint: PHONE });
  pushStatus = 410;
  assert.equal((await (await web("/api/test", {})).json()).sent, 0);
  await web("/api/test", {});
  assert.equal(pushes().length, 1);
});
test("Claude can save the trainer file and send a message", async () => {
  assert.equal((await call("trainer_save_file", { text: "Plan A" })).isError, undefined);
  assert.equal((await call("trainer_save_file", { text: "" })).isError, true);
  assert.equal((await call("trainer_save_file", { text: "x".repeat(12001) })).isError, true);
  assert.equal((await read()).file, "Plan A");
  await call("trainer_message", { title: "Today", text: "Rows 60" });
  assert.equal((await (await web("/api/state")).json()).message.text, "Rows 60");
});
test("Garmin's token is reused, never shown", async () => {
  await call("garmin_sleep");
  for (const p of ["/api/state", "/api/note"]) assert.doesNotMatch(await (await web(p)).text(), /garmin_token|"priv"|"d":/);
});
test("year in color: real days since January 2027, never the future", async (c) => {
  c.mock.timers.enable({ apis: ["Date"], now: Date.parse("2027-01-06T05:00:00Z") }); // still Jan 5 in Denver
  const day = async (date, color) => (await web("/api/day", { date, color })).status;
  for (const d of ["2026-12-31", "2027-01-06", "2027-02-31", "x", undefined]) assert.equal(await day(d, 3), 400, d);
  for (const v of [0, 6, "3", undefined]) assert.equal(await day("2027-01-05", v), 400);
  assert.equal(await day("2027-01-05", 2), 200); assert.equal(await day("2027-01-05", 5), 200); assert.equal(await day("2027-01-04", 1), 200);
  assert.deepEqual((await read()).days, [{ date: "2027-01-05", felt: "Great" }, { date: "2027-01-04", felt: "Awful" }]);
  assert.equal(await day("2027-01-04", null), 200);
  const y = await (await web("/api/year")).json();
  assert.deepEqual([y.year, y.today, y.days], [2027, "2027-01-05", { "2027-01-05": 5 }]);
});
test("history keeps every workout once, by month", async () => {
  const row = (id, start) => ({ activityId: id, activityName: "W" + id, duration: 600, startTimeLocal: start });
  await look([row(3, "2026-12-30 07:00:00"), row(2, "2026-12-01 07:00:00"), row(1, "2026-11-30 07:00:00")]);
  await look([row(4, "2026-12-31 07:00:00"), row(3, "2026-12-30 07:00:00")]);
  const h = await (await web("/api/history?m=2026-12")).json();
  assert.deepEqual(h.workouts.map((w) => w.name + w.minutes), ["W210", "W310", "W410"]);
  assert.equal((await (await web("/api/history?m=2026-11")).json()).workouts.length, 1);
  assert.equal((await web("/api/history?m=%27--")).status, 200);
  assert.deepEqual((await (await web("/api/year?y=2026")).json()).workouts.sort(), ["2026-11-30", "2026-12-01", "2026-12-30", "2026-12-31"]);
});
