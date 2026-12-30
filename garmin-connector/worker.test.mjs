import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.js";

const TEAM = "https://team.example.com", AUD = "aud1";
const env = { ACCESS_AUD: AUD, TEAM_DOMAIN: TEAM, TIMEZONE: "America/Denver", GARMIN_API_KEY: "SECRET-KEY" };
const alg = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) };
const good = await crypto.subtle.generateKey(alg, true, ["sign", "verify"]);
const bad = await crypto.subtle.generateKey(alg, true, ["sign", "verify"]);
const jwk = { ...(await crypto.subtle.exportKey("jwk", good.publicKey)), kid: "k1" };
const enc = (o) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");
async function jwt(claims = {}, { key = good, head = {} } = {}) {
  const body = enc({ alg: "RS256", kid: "k1", ...head }) + "." + enc({ iss: TEAM, aud: [AUD], exp: Date.now() / 1000 + 600, ...claims });
  return body + "." + Buffer.from(await crypto.subtle.sign(alg.name, key.privateKey, new TextEncoder().encode(body))).toString("base64url");
}
let calls, respond;
beforeEach(() => { calls = []; respond = () => Response.json([]); });
globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  if (url === TEAM + "/cdn-cgi/access/certs") return Response.json({ keys: [jwk] });
  calls.push({ url: new URL(url), method: init.method || "GET", auth: init.headers.Authorization });
  if (url.endsWith("/token")) return new Response("h." + enc({ exp: Date.now() / 1000 + 86400 }) + ".s");
  return respond(new URL(url));
};
const post = async (body, token, e = env) => worker.fetch(new Request("https://x.dev/mcp", { method: "POST", body: JSON.stringify(body), headers: token === null ? {} : { "Cf-Access-Jwt-Assertion": token ?? (await jwt()) } }), e);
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
  assert.equal(tools.length, 28);
  assert.equal(new Set(tools.map((t) => t.name)).size, 28);
  assert.ok(tools.every((t) => t.annotations.readOnlyHint));
  assert.equal((await (await post({ jsonrpc: "2.0", id: 3, method: "nope" })).json()).error.code, -32601);
});
test("every tool runs, only reads, and only talks to Garmin", async () => {
  respond = () => Response.json({ ok: 1, data: [{ a: 1 }], hrvSummaries: [{ a: 1 }], [Symbol.iterator]: undefined });
  const { tools } = (await (await post({ jsonrpc: "2.0", id: 2, method: "tools/list" })).json()).result;
  const lists = /steps|stress|hydration|bodyBattery|SummariesByDate|wellnessactivity|maxmet|activities\/search/;
  respond = (u) => Response.json(lists.test(u.pathname) ? [{ a: 1 }] : { ok: 1, data: [{ a: 1 }], hrvSummaries: [{ a: 1 }] });
  for (const t of tools) {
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
  respond = (u) => u.pathname.includes("/hrv/") ? new Response("", { status: 404 }) : Response.json(/SummariesByDate|bodyBattery/.test(u.pathname) ? [{ n: 1 }] : { score: 80, gone: null, heartRateValues: [1, 2], data: [{ d: 1 }] });
  const out = JSON.parse((await call("garmin_recovery_check")).content[0].text);
  assert.match(out.hrv, /Unavailable/);
  assert.equal(out.sleep.score, 80);
  assert.ok(!("heartRateValues" in out.sleep) && !("gone" in out.sleep));
});
test("missing key and server errors read clearly", async () => {
  assert.match((await call("garmin_sleep", {}, { ...env, GARMIN_API_KEY: undefined })).content[0].text, /not set yet/);
  respond = () => new Response("x", { status: 429 });
  assert.match((await call("garmin_sleep")).content[0].text, /limiting/);
});
