// The Trainer phone app: quick check-ins, notifications, and what Claude reads and writes.
// Everything here runs after worker.js has checked the owner's Cloudflare Access sign-in.
import { YEAR_APP, YEAR_CSS, YEAR_HTML, history, recentDays, saveWorkouts, setDay, year } from "./year.js";

const enc = new TextEncoder();
const b64url = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const PUSH_HOSTS = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[\w.-]+\.push\.apple\.com|[\w.-]+\.notify\.windows\.com)$/;
const MAX_FILE = 12000;

// ---------- Storage (D1) ----------
export async function get(env, k) {
  const row = await env.DB.prepare("SELECT v FROM store WHERE k = ?").bind(k).first();
  return row ? JSON.parse(row.v) : null;
}
export const put = (env, k, v) => env.DB.prepare("INSERT INTO store (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(k, JSON.stringify(v)).run();

async function recent(env, limit) {
  const { results } = await env.DB.prepare("SELECT at, data FROM checkins ORDER BY id DESC LIMIT ?").bind(limit).all();
  return results.map((r) => ({ at: r.at, ...JSON.parse(r.data) }));
}

// ---------- Notifications ----------
async function vapid(env) {
  let keys = await get(env, "vapid");
  if (!keys) {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const made = { priv: await crypto.subtle.exportKey("jwk", pair.privateKey), pub: b64url(await crypto.subtle.exportKey("raw", pair.publicKey)) };
    await env.DB.prepare("INSERT OR IGNORE INTO store (k, v) VALUES ('vapid', ?)").bind(JSON.stringify(made)).run();
    keys = await get(env, "vapid");
  }
  return keys;
}

// The push itself carries no text: the phone wakes up and fetches the note over the signed-in connection.
export async function notify(env, note) {
  await put(env, "note", { ...note, at: Date.now() });
  const devices = (await get(env, "devices")) || [];
  if (!devices.length) return 0;
  const { priv, pub } = await vapid(env);
  const key = await crypto.subtle.importKey("jwk", priv, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  let sent = 0;
  const gone = [];
  for (const endpoint of devices) {
    try {
      const body = b64url(enc.encode('{"typ":"JWT","alg":"ES256"}')) + "." + b64url(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 43200, sub: env.APP_URL })));
      const sig = b64url(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(body)));
      const r = await fetch(endpoint, { method: "POST", headers: { Authorization: "vapid t=" + body + "." + sig + ", k=" + pub, TTL: "14400", Urgency: "high" }, signal: AbortSignal.timeout(10000) });
      if (r.ok) sent++;
      else if (r.status === 404 || r.status === 410) gone.push(endpoint);
      else console.error("push refused:", r.status);
    } catch (e) { console.error("push failed:", e?.name); }
  }
  if (gone.length) await put(env, "devices", devices.filter((d) => !gone.includes(d)));
  return sent;
}

// ---------- Every few minutes: is there a new workout? ----------
const localNow = (tz) => Date.parse(new Date().toLocaleString("sv-SE", { timeZone: tz }).replace(" ", "T") + "Z");

export async function lookForWorkout(env, garmin) {
  const rows = (await garmin(env, "/activitylist-service/activities/search/activities", { start: 0, limit: 30, excludeChildren: true, sortOrder: "desc" })) || [];
  const a = rows[0];
  if (!a) return;
  const minutes = (x) => Math.round((x.duration || 0) / 60);
  await saveWorkouts(env, rows.map((x) => ({ id: x.activityId, name: x.activityName, start: x.startTimeLocal, minutes: minutes(x) })));
  const last = await get(env, "workout");
  if (last && last.id === a.activityId) return;
  const start = Date.parse(String(a.startTimeLocal).replace(" ", "T") + "Z");
  const workout = { id: a.activityId, name: a.activityName, type: a.activityType?.typeKey, start: a.startTimeLocal, minutes: minutes(a), done: false };
  await put(env, "workout", workout);
  const age = localNow(env.TIMEZONE) - start - (a.duration || 0) * 1000;
  // Nothing on the very first look, or for something that synced hours later.
  if (last && age < 6 * 3600000) await notify(env, { title: workout.name + " done", body: "How was it? Takes 15 seconds.", link: "/?k=workout" });
}

// ---------- What the phone sends ----------
const ONE = (list) => (v) => (list.includes(v) ? v : undefined);
const NUM = (max) => (v) => (Number.isInteger(v) && v >= 1 && v <= max ? v : undefined);
const TEXT = (v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 500) : undefined);
const PAIN = ["Shoulder", "Elbow", "Wrist", "Back", "Hip", "Knee", "Ankle", "Other"];
const FIELDS = {
  workout: { effort: NUM(10), pain: (v) => (Array.isArray(v) ? PAIN.filter((p) => v.includes(p)) : undefined), note: TEXT },
  morning: { energy: NUM(5), soreness: NUM(5), work: ONE(["Desk", "Server", "Both", "Neither"]), note: TEXT },
};

const json = (data, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

async function api(request, env, url) {
  if (request.method === "GET") {
    if (url.pathname === "/api/state") {
      const [workout, message, keys] = await Promise.all([get(env, "workout"), get(env, "message"), vapid(env)]);
      return json({ workout, message, key: keys.pub });
    }
    if (url.pathname === "/api/year") return json(await year(env, url.searchParams.get("y")));
    if (url.pathname === "/api/history") return json(await history(env, url.searchParams.get("m")));
    if (url.pathname === "/api/note") return json((await get(env, "note")) || {});
    return json({ error: "Not found" }, 404);
  }
  // Only this app's own pages may save anything.
  if (request.method !== "POST" || request.headers.get("Origin") !== url.origin || !(request.headers.get("Content-Type") || "").startsWith("application/json")) return json({ error: "Not allowed" }, 403);
  let body;
  try { body = JSON.parse((await request.text()).slice(0, 5000)); } catch { return json({ error: "Not understood" }, 400); }
  if (url.pathname === "/api/checkin") {
    const fields = Object.hasOwn(FIELDS, body?.kind) && FIELDS[body.kind];
    if (!fields) return json({ error: "Not understood" }, 400);
    const data = { kind: body.kind };
    for (const [k, check] of Object.entries(fields)) { const v = check(body[k]); if (v !== undefined) data[k] = v; }
    if (Object.keys(data).length === 1) return json({ error: "Pick at least one answer." }, 400);
    if (body.kind === "workout") {
      const w = await get(env, "workout");
      if (w && w.id === body.workoutId) { data.workout = w.name; data.workoutStart = w.start; data.activityId = w.id; await put(env, "workout", { ...w, done: true }); }
    }
    await env.DB.prepare("INSERT INTO checkins (at, data) VALUES (?, ?)").bind(new Date().toISOString(), JSON.stringify(data)).run();
    return json({ ok: true });
  }
  if (url.pathname === "/api/day") {
    const problem = await setDay(env, body);
    return problem ? json({ error: problem }, 400) : json({ ok: true });
  }
  if (url.pathname === "/api/devices") {
    let host = "";
    try { const e = new URL(body.endpoint); if (e.protocol === "https:" && !e.port) host = e.hostname; } catch {}
    if (!PUSH_HOSTS.test(host)) return json({ error: "This browser's notification service isn't supported." }, 400);
    const devices = ((await get(env, "devices")) || []).filter((d) => d !== body.endpoint);
    await put(env, "devices", [...devices, body.endpoint].slice(-5));
    return json({ ok: true });
  }
  if (url.pathname === "/api/test") return json({ sent: await notify(env, { title: "It works", body: "Trainer can reach this phone.", link: "/" }) });
  return json({ error: "Not found" }, 404);
}

// ---------- What Claude can do ----------
const t = (name, description, properties, required, readOnlyHint) => ({ name, description, inputSchema: { type: "object", properties, required, additionalProperties: false }, annotations: { readOnlyHint, destructiveHint: false, idempotentHint: true, openWorldHint: false } });
const s = (description, maxLength) => ({ type: "string", description, maxLength });
export const TRAINER_TOOLS = [
  t("trainer_read", "Read this first in any training chat: the owner's trainer file (goals, rules, current plan) and their latest phone check-ins (effort, pain, energy, soreness, work, notes), and how recent days felt overall.", { checkins: { type: "integer", minimum: 1, maximum: 60, description: "How many. Default 10" } }, [], true),
  t("trainer_save_file", "Replace the trainer file. Send the whole file, short and current; the version before is kept. Save only what the owner said or agreed to.", { text: s("The full file, in Markdown", MAX_FILE) }, ["text"], false),
  t("trainer_message", "Show a short message in the owner's Trainer app and notify their phone, e.g. today's plan or next targets.", { title: s("A few words", 60), text: s("The message, plain text", 1500) }, ["title", "text"], false),
];

export async function trainerTool(env, name, args) {
  if (name === "trainer_read") {
    const n = Number.isInteger(args.checkins) ? Math.min(60, Math.max(1, args.checkins)) : 10;
    const [file, checkins, message, days] = await Promise.all([get(env, "file"), recent(env, n), get(env, "message"), recentDays(env)]);
    return { file: file?.text ?? "No trainer file yet.", fileSaved: file?.at, checkins, days, lastMessage: message };
  }
  if (name === "trainer_save_file") {
    if (typeof args.text !== "string" || !args.text.trim() || args.text.length > MAX_FILE) return { error: "Send between 1 and " + MAX_FILE + " characters." };
    const old = await get(env, "file");
    if (old) await put(env, "file_before", old);
    await put(env, "file", { text: args.text, at: new Date().toISOString() });
    return { saved: true };
  }
  if (name === "trainer_message") {
    if (typeof args.title !== "string" || typeof args.text !== "string" || !args.text.trim()) return { error: "Send a title and text." };
    const message = { title: args.title.slice(0, 60), text: args.text.slice(0, 1500), at: new Date().toISOString() };
    await put(env, "message", message);
    return { saved: true, phonesNotified: await notify(env, { title: message.title, body: message.text.slice(0, 160), link: "/" }) };
  }
  return { error: "Unknown tool." };
}

// ---------- Icon, drawn here so there are no image files ----------
async function icon(size) {
  // A dumbbell inside the middle 60%, so round icon masks don't cut it. Boxes: x, y, w, h out of 100.
  const boxes = [[32, 46, 36, 8], [27, 33, 9, 34], [64, 33, 9, 34], [20, 39, 7, 22], [73, 39, 7, 22]];
  const raw = new Uint8Array((size + 1) * size), px = size / 100;
  for (const [x, y, w, h] of boxes) for (let r = Math.round(y * px); r < Math.round((y + h) * px); r++) raw.fill(1, r * (size + 1) + 1 + Math.round(x * px), r * (size + 1) + 1 + Math.round((x + w) * px));
  const data = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0); } return ~c >>> 0; };
  const chunk = (type, d) => { const b = new Uint8Array(d.length + 12), v = new DataView(b.buffer); v.setUint32(0, d.length); b.set(enc.encode(type), 4); b.set(d, 8); v.setUint32(d.length + 8, crc(b.subarray(4, d.length + 8))); return b; };
  const head = new Uint8Array(13), v = new DataView(head.buffer);
  v.setUint32(0, size); v.setUint32(4, size); head[8] = 8; head[9] = 3;
  return new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("PLTE", new Uint8Array([34, 36, 79, 242, 207, 156])), chunk("IDAT", data), chunk("IEND", new Uint8Array(0))], { type: "image/png" });
}

const MANIFEST = { id: "/", name: "Trainer", short_name: "Trainer", description: "Quick training check-ins", start_url: "/", scope: "/", display: "standalone", orientation: "portrait", background_color: "#0f1026", theme_color: "#22244f",
  icons: [192, 512].flatMap((n) => ["any", "maskable"].map((purpose) => ({ src: "/icon-" + n + ".png", sizes: n + "x" + n, type: "image/png", purpose }))) };

const HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Trainer</title>
<link rel="manifest" href="/app.webmanifest" crossorigin="use-credentials">
<link rel="icon" href="/icon-192.png"><link rel="apple-touch-icon" href="/icon-192.png">
<meta name="theme-color" content="#22244f">
<style>
:root{color-scheme:light dark;--bg:light-dark(#d9d6ec,#15173a);--card:light-dark(#fff,#25274d);--ink:light-dark(#20224f,#f1f1fd);--soft:light-dark(#595b7e,#b4b6d8);--hi:light-dark(#8a4b12,#f2cf9c);--on:light-dark(#fff,#33200a);--line:light-dark(#8b8dac,#6b6ea3)}
*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.4 system-ui,sans-serif;padding:calc(12px + env(safe-area-inset-top)) 14px calc(96px + env(safe-area-inset-bottom));max-width:34rem;margin-inline:auto;-webkit-tap-highlight-color:transparent}
section,.card{background:var(--card);border-radius:18px;padding:16px;margin:0 0 12px}
h1{font-size:1.35rem;margin:0;line-height:1.2}h2{font-size:1rem;margin:0 0 10px}p{margin:4px 0 0}.soft{color:var(--soft);font-size:.92rem}
#message p{white-space:pre-wrap;overflow-wrap:anywhere}
.tabs{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px}
button,a.big{font:inherit;color:inherit;background:none;border:1.5px solid var(--line);border-radius:14px;min-height:52px;padding:6px 10px;touch-action:manipulation}
button:active{opacity:.7}button:focus-visible,textarea:focus-visible,a:focus-visible{outline:3px solid var(--hi);outline-offset:2px}
[aria-pressed=true],.main{background:var(--hi);color:var(--on);border-color:var(--hi);font-weight:650}
.g5{display:grid;grid-template-columns:repeat(5,1fr);gap:8px}.g2{display:grid;grid-template-columns:1fr 1fr;gap:8px}.g4{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}.g4 button{padding:6px 2px;font-size:.92rem}
.ends{display:flex;justify-content:space-between;margin-top:6px}
textarea{width:100%;font:inherit;color:inherit;background:transparent;border:1.5px solid var(--line);border-radius:14px;padding:12px;min-height:76px;resize:vertical}
.bar{position:fixed;inset:auto 0 0;padding:10px 14px calc(12px + env(safe-area-inset-bottom));background:var(--bg);display:grid;gap:8px}
.bar>*{width:100%;max-width:32rem;margin-inline:auto}a.big{display:grid;place-items:center;text-decoration:none}
#said{text-align:center}ul{list-style:none;margin:0;padding:0}li{padding:9px 0;border-top:1px solid color-mix(in srgb,var(--line) 45%,transparent)}li:first-child{border:0;padding-top:0}
${YEAR_CSS}</style></head><body>
<header><button id="menu" aria-label="Menu" aria-haspopup="dialog">☰</button><h1 id="where">Check in</h1></header>
<dialog id="side" aria-label="Menu"><a href="#checkin">Check in</a><a href="#year">Year in color</a><a href="#history">History</a></dialog>
${YEAR_HTML}<div id="checkin">
<div id="message" class="card" hidden><h2></h2><p></p></div>
<div class="tabs"><button data-tab="workout" aria-pressed="false">After workout</button><button data-tab="morning" aria-pressed="false">Morning</button></div>
<form id="workout" hidden>
<div class="card"><h2 id="name">Your workout</h2><p class="soft" id="when"></p></div>
<section><h2>How hard was it?</h2><div class="g5" data-one="effort" data-numbers="10"></div><div class="ends soft"><span>Very easy</span><span>All out</span></div></section>
<section><h2>Any pain? <span class="soft">Skip if none</span></h2><div class="g4" data-many="pain" data-values="${PAIN.join("|")}"></div></section>
<section><h2>Anything to add?</h2><textarea name="note" maxlength="500" aria-label="Note about the workout" placeholder="Rows felt easy, skipped the last set…"></textarea></section>
</form>
<form id="morning" hidden>
<section><h2>Energy</h2><div class="g5" data-one="energy" data-numbers="5"></div><div class="ends soft"><span>Drained</span><span>Great</span></div></section>
<section><h2>Soreness</h2><div class="g5" data-one="soreness" data-numbers="5"></div><div class="ends soft"><span>None</span><span>Very sore</span></div></section>
<section><h2>Work today</h2><div class="g2" data-one="work" data-values="Desk|Server|Both|Neither"></div></section>
<section><h2>Anything to add?</h2><textarea name="note" maxlength="500" aria-label="Note about this morning" placeholder="Slept badly, knee feels stiff…"></textarea></section>
</form>
<div class="card" id="push" hidden><h2>Get a nudge after workouts</h2><p class="soft" id="pushsaid">Trainer can notify this phone when Garmin has your workout.</p><p><button id="pushon">Turn on notifications</button></p></div>
<div class="bar"><p id="said" role="status" hidden></p><button class="main" id="save">Save</button><a class="big main" id="ask" target="_blank" rel="noopener" hidden>Ask Claude to review it</a></div>
</div>
<script src="/app.js" type="module"></script>
</body></html>`;

// Runs on the phone.
const APP = `const $ = (q) => document.querySelector(q);
const picked = { workout: {}, morning: {} };
let tab, state = {};
const say = (text) => { $("#said").textContent = text; $("#said").hidden = !text; };
async function call(path, body) {
  let r;
  try { r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}); }
  catch { throw new Error("Couldn't reach Trainer. Check your connection; if that's fine, close and reopen the app to sign in again."); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? "Close and reopen the app to sign in again." : data.error || "Something went wrong. Try again.");
  return data;
}
function show(name) {
  tab = name;
  for (const b of document.querySelectorAll("[data-tab]")) b.setAttribute("aria-pressed", b.dataset.tab === name);
  $("#workout").hidden = name !== "workout"; $("#morning").hidden = name !== "morning";
  $("#save").hidden = false; $("#ask").hidden = true; say("");
}
for (const b of document.querySelectorAll("[data-tab]")) b.onclick = () => show(b.dataset.tab);
for (const f of document.forms) f.onsubmit = (e) => e.preventDefault();
for (const box of document.querySelectorAll("[data-one],[data-many]")) {
  const { one, many, numbers, values } = box.dataset, mine = picked[box.closest("form").id];
  const list = numbers ? Array.from({ length: +numbers }, (_, i) => i + 1) : values.split("|");
  for (const v of list) {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = v; b.setAttribute("aria-pressed", "false");
    b.onclick = () => {
      const on = b.getAttribute("aria-pressed") !== "true";
      if (one) { for (const x of box.children) x.setAttribute("aria-pressed", "false"); if (on) mine[one] = v; else delete mine[one]; }
      else mine[many] = on ? [...(mine[many] || []), v] : mine[many].filter((x) => x !== v);
      b.setAttribute("aria-pressed", on);
    };
    box.append(b);
  }
}
const time = (d) => new Date(d).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });
function draw() {
  const w = state.workout, m = state.message;
  if (w) { $("#name").textContent = w.name; $("#when").textContent = time(w.start.replace(" ", "T")) + ", " + w.minutes + " min" + (w.done ? ". Already checked in." : ""); }
  else $("#when").textContent = "Your latest workout shows here once Garmin has it.";
  $("#message").hidden = !m;
  if (m) { $("#message h2").textContent = m.title; $("#message p").textContent = m.text; }
}
$("#save").onclick = async () => {
  const b = $("#save"), kind = tab;
  b.disabled = true; say("Saving…");
  try {
    await call("/api/checkin", { kind, ...picked[kind], note: $("#" + kind + " textarea").value, workoutId: state.workout?.id });
    for (const x of document.querySelectorAll("#" + kind + " [aria-pressed]")) x.setAttribute("aria-pressed", "false");
    picked[kind] = Object.assign(picked[kind], { effort: undefined, pain: undefined, energy: undefined, soreness: undefined, work: undefined });
    $("#" + kind + " textarea").value = "";
    $("#ask").href = "https://claude.ai/new?q=" + encodeURIComponent(kind === "workout"
      ? "Be my trainer. Read my trainer file and latest check-in, look at the workout I just finished in LiftTrack, and suggest my next targets. Keep it short and ask before changing anything."
      : "Be my trainer. Read my trainer file and this morning's check-in, run my Garmin recovery check, and tell me how to train today. Keep it short and ask before changing anything.");
    say("Saved."); b.hidden = true; $("#ask").hidden = false;
    state = await call("/api/state"); draw();
  } catch (e) { say(e.message); }
  b.disabled = false;
};
const works = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const bytes = (t) => Uint8Array.from(atob(t.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
async function subscribe(ask) {
  if (ask && (await Notification.requestPermission()) !== "granted") throw new Error("Notifications are blocked. Allow them for Trainer in your phone's settings, then try again.");
  await navigator.serviceWorker.register("/sw.js");
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(state.key) }));
  await call("/api/devices", { endpoint: sub.endpoint });
}
$("#pushon").onclick = async () => {
  const b = $("#pushon"); b.disabled = true; $("#pushsaid").textContent = "Turning on…";
  try { await subscribe(true); const { sent } = await call("/api/test", {}); $("#pushsaid").textContent = sent ? "On. A test notification is on its way." : "Turned on, but the test didn't go out. Try again in a minute."; b.hidden = !!sent; }
  catch (e) { $("#pushsaid").textContent = e.message; }
  b.disabled = false;
};
${YEAR_APP}
const asked = new URLSearchParams(location.search).get("k");
show(asked === "workout" || asked === "morning" ? asked : "workout");
try {
  state = await call("/api/state"); draw();
  if (!asked && (!state.workout || state.workout.done) && new Date().getHours() < 11) show("morning");
  if (works) { if (Notification.permission === "granted") subscribe().catch(() => {}); else $("#push").hidden = false; }
} catch (e) { say(e.message); }
`;

const SW = `self.addEventListener("push", (event) => event.waitUntil((async () => {
  let note = {};
  try { const r = await fetch("/api/note", { credentials: "include", redirect: "error" }); if (r.ok) note = await r.json(); } catch {}
  await self.registration.showNotification(note.title || "Trainer", { body: note.body || "Open the app to see what's new.", icon: "/icon-192.png", data: { link: note.link || "/" } });
})()));
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.link || "/", self.location.origin);
  if (url.origin !== self.location.origin) return;
  event.waitUntil((async () => {
    for (const page of await self.clients.matchAll({ type: "window" })) { try { await page.navigate(url.href); return await page.focus(); } catch {} }
    return self.clients.openWindow(url.href);
  })());
});
`;

const CSP = "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";

export async function trainerPage(request, env, url) {
  if (url.pathname.startsWith("/api/")) return api(request, env, url);
  if (request.method !== "GET") return null;
  const send = (body, type, cache = "no-cache") => new Response(body, { headers: { "Content-Type": type, "Cache-Control": cache, "Content-Security-Policy": CSP, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin" } });
  if (url.pathname === "/") return send(HTML, "text/html; charset=utf-8");
  if (url.pathname === "/app.js") return send(APP, "text/javascript; charset=utf-8");
  if (url.pathname === "/sw.js") return send(SW, "text/javascript; charset=utf-8");
  if (url.pathname === "/app.webmanifest") return send(JSON.stringify(MANIFEST), "application/manifest+json");
  const size = /^\/icon-(192|512)\.png$/.exec(url.pathname);
  return size ? send(await icon(+size[1]), "image/png", "private, max-age=604800") : null;
}
