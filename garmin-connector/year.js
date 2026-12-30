// The Year in color and History screens of the Trainer app.
const FIRST = "2027-01-01"; // the first day that can get a color
const WORDS = ["", "Awful", "Rough", "Okay", "Good", "Great"];
const realDay = (d) => typeof d === "string" && /^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(Date.parse(d)).toISOString().slice(0, 10) === d;
const localDay = (env) => new Date().toLocaleDateString("sv-SE", { timeZone: env.TIMEZONE });
const all = async (env, sql, ...args) => (await env.DB.prepare(sql).bind(...args).all()).results;

export async function saveWorkouts(env, rows) {
  if ((await all(env, "SELECT 1 FROM workouts WHERE id = ?", rows[0].id)).length) return;
  await env.DB.prepare("INSERT OR IGNORE INTO workouts (id, name, start, minutes) SELECT value ->> 'id', value ->> 'name', value ->> 'start', value ->> 'minutes' FROM json_each(?)").bind(JSON.stringify(rows)).run();
}

export async function recentDays(env) {
  return (await all(env, "SELECT date, color FROM days ORDER BY date DESC LIMIT ?", 14)).map((d) => ({ date: d.date, felt: WORDS[d.color] }));
}

export async function year(env, asked) {
  const today = localDay(env), y = /^\d{4}$/.test(asked) ? asked : today < FIRST ? FIRST.slice(0, 4) : today.slice(0, 4);
  const [days, workouts] = await Promise.all([all(env, "SELECT date, color FROM days WHERE substr(date, 1, 4) = ?", y), all(env, "SELECT DISTINCT substr(start, 1, 10) AS date FROM workouts WHERE substr(start, 1, 4) = ?", y)]);
  return { year: +y, first: FIRST, today, days: Object.fromEntries(days.map((d) => [d.date, d.color])), workouts: workouts.map((w) => w.date) };
}

// Check-in times are UTC, so a day either side is included and the phone sorts them into local days.
export async function history(env, asked) {
  const month = realDay(asked + "-01") ? asked : localDay(env).slice(0, 7), from = Date.parse(month + "-01");
  const [workouts, checkins, days] = await Promise.all([
    all(env, "SELECT name, start, minutes FROM workouts WHERE substr(start, 1, 7) = ? ORDER BY start", month),
    all(env, "SELECT at, data FROM checkins WHERE at >= ? AND at < ? ORDER BY id", new Date(from - 86400000).toISOString(), new Date(from + 33 * 86400000).toISOString()),
    all(env, "SELECT date, color FROM days WHERE substr(date, 1, 7) = ?", month),
  ]);
  return { month, today: localDay(env), workouts, checkins: checkins.map((c) => ({ at: c.at, ...JSON.parse(c.data) })), days };
}

// Returns what's wrong, or nothing.
export async function setDay(env, body) {
  if (!realDay(body?.date) || body.date < FIRST || body.date > localDay(env)) return "That day can't be colored yet.";
  if (body.color === null) { await env.DB.prepare("DELETE FROM days WHERE date = ?").bind(body.date).run(); return; }
  if (!Number.isInteger(body.color) || body.color < 1 || body.color > 5) return "Pick one of the colors.";
  await env.DB.prepare("INSERT INTO days (date, color) VALUES (?, ?) ON CONFLICT(date) DO UPDATE SET color = excluded.color").bind(body.date, body.color).run();
}

export const YEAR_CSS = `
header{display:flex;align-items:center;gap:12px;margin-bottom:12px}#menu{width:52px;font-size:1.3rem;background:var(--card);border-color:transparent}#name{font-size:1.25rem;margin:0}
#side{margin:0;height:100dvh;max-height:none;width:min(78vw,300px);border:0;padding:calc(20px + env(safe-area-inset-top)) 14px;background:var(--card);color:var(--ink);border-radius:0 22px 22px 0}#side::backdrop{background:#0008}
#side[open]{display:grid;align-content:start;gap:8px}#side a{display:flex;align-items:center;min-height:54px;padding:0 16px;border-radius:14px;color:inherit;text-decoration:none;font-size:1.1rem}#side a[aria-current]{background:var(--hi);color:var(--on);font-weight:650}
.c1{--c:#e0728b}.c2{--c:#ee9a5b}.c3{--c:#f3cf6b}.c4{--c:#9ad28a}.c5{--c:#3fae80}
#colors{display:grid;grid-template-columns:repeat(5,1fr);gap:6px}#colors button{background:var(--c);color:#17182f;border:3px solid transparent;padding:4px 0;font-size:.9rem}#colors [aria-pressed=true]{border-color:var(--ink)}
.dots{display:grid;grid-template-columns:1.3rem repeat(12,1fr);align-items:center;text-align:center;font-size:.72rem;color:var(--soft)}
.dots button{min-height:0;height:27px;padding:0;border:0;border-radius:8px;display:grid;place-items:center}.dots i{width:19px;height:19px;border-radius:50%;background:var(--c,transparent);border:1.5px solid var(--c,var(--line));display:grid;place-items:center}
.dots button:disabled i{opacity:.35}.dots .w i::after{content:"";width:7px;height:7px;border-radius:50%;background:var(--ink)}.dots [class^=c].w i::after{background:#17182f}.dots [aria-pressed=true]{box-shadow:inset 0 0 0 2px var(--hi)}
#key{display:flex;flex-wrap:wrap;gap:6px 14px;margin-top:12px}#key span,.day{display:flex;align-items:center;gap:6px}#key i,.day i{width:13px;height:13px;border-radius:50%;background:var(--c)}
.step{display:grid;grid-template-columns:52px 1fr 52px;align-items:center;text-align:center;margin-bottom:12px}.step h2{margin:0;font-size:1.1rem}.step button:disabled{opacity:.3}.day{font-weight:650}
`;

export const YEAR_HTML = `<div id="year" hidden>
<section><h2 id="dayname">Your year in color</h2><div id="colors" hidden></div><p class="soft" id="daysaid" role="status"></p></section>
<section><div class="step"><button id="yearback" aria-label="Year before">‹</button><h2 id="yearname"></h2><button id="yearnext" aria-label="Year after">›</button></div><div class="dots" id="dots"></div><div id="key" class="soft"></div></section>
</div>
<div id="history" hidden><div class="step"><button id="monthback" aria-label="Month before">‹</button><h2 id="monthname"></h2><button id="monthnext" aria-label="Month after">›</button></div><section><p class="soft" id="historysaid" role="status"></p><ul id="past"></ul></section></div>
`;

// Runs on the phone, inside app.js.
export const YEAR_APP = `
const FELT = ["", "Awful", "Rough", "Okay", "Good", "Great"], two = (n) => String(n).padStart(2, "0");
const long = (d) => new Date(d + "T12:00").toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
const make = (tag, text, name) => { const e = document.createElement(tag); if (text) e.textContent = text; if (name) e.className = name; return e; };
let yr, day, month;
function drawYear() {
  const { year, first, today, days } = yr, trained = new Set(yr.workouts), open = !!day;
  $("#yearname").textContent = year; $("#yearback").disabled = year <= +first.slice(0, 4); $("#yearnext").disabled = year >= +today.slice(0, 4);
  $("#dayname").textContent = open ? (day === today ? "How was today?" : "How was " + long(day) + "?") : "Your year in color";
  $("#daysaid").textContent = open ? "" : today < first ? "Starts January 1. Each night, tap how your day felt and it gets its color." : "Tap a dot to color that day.";
  $("#colors").hidden = !open;
  $("#colors").replaceChildren(...[5, 4, 3, 2, 1].map((c) => {
    const b = make("button", FELT[c], "c" + c);
    b.setAttribute("aria-pressed", days[day] === c);
    b.onclick = async () => {
      const date = day, before = days[date], color = before === c ? null : c;
      if (color) days[date] = color; else delete days[date];
      drawYear();
      try { await call("/api/day", { date, color }); } catch (e) { if (before) days[date] = before; else delete days[date]; drawYear(); $("#daysaid").textContent = e.message; }
    };
    return b;
  }));
  const cells = [make("span"), ..."JFMAMJJASOND"].map((x) => typeof x === "string" ? make("span", x) : x);
  for (let d = 1; d <= 31; d++) {
    cells.push(make("span", String(d)));
    for (let m = 1; m <= 12; m++) {
      if (d > new Date(year, m, 0).getDate()) { cells.push(make("span")); continue; }
      const date = year + "-" + two(m) + "-" + two(d), b = make("button", "", [days[date] && "c" + days[date], trained.has(date) && "w"].filter(Boolean).join(" "));
      b.append(make("i")); b.disabled = date < first || date > today; b.setAttribute("aria-pressed", date === day);
      b.setAttribute("aria-label", long(date) + (days[date] ? ", " + FELT[days[date]] : "") + (trained.has(date) ? ", workout" : ""));
      b.onclick = () => { day = date; drawYear(); scrollTo({ top: 0, behavior: "smooth" }); };
      cells.push(b);
    }
  }
  $("#dots").replaceChildren(...cells);
  const count = Object.values(days);
  $("#key").replaceChildren(...[5, 4, 3, 2, 1].map((c) => { const s = make("span", "", "c" + c); s.append(make("i"), FELT[c] + " " + count.filter((x) => x === c).length); return s; }), make("span", "Dot inside = workout"));
}
async function openYear(y) {
  try { yr = await call("/api/year" + (y ? "?y=" + y : "")); day = yr.today >= yr.first && yr.today.startsWith(yr.year + "-") ? yr.today : undefined; drawYear(); }
  catch (e) { $("#daysaid").textContent = e.message; }
}
$("#yearback").onclick = () => openYear(yr.year - 1); $("#yearnext").onclick = () => openYear(yr.year + 1);
const words = (c) => [c.effort && "Effort " + c.effort + "/10", c.pain?.length && "Pain: " + c.pain.join(", "), c.energy && "Energy " + c.energy + "/5", c.soreness && "Soreness " + c.soreness + "/5", c.work && "Work: " + c.work, c.note].filter(Boolean).join(" · ");
async function openMonth(m) {
  try {
    const h = await call("/api/history" + (m ? "?m=" + m : "")), by = {};
    month = h.month;
    $("#monthname").textContent = new Date(month + "-01T12:00").toLocaleDateString([], { month: "long", year: "numeric" }); $("#monthnext").disabled = month >= h.today.slice(0, 7);
    const add = (date, x) => { if (date.startsWith(month)) (by[date] ||= { lines: [] }).lines.push(x); };
    for (const d of h.days) (by[d.date] ||= { lines: [] }).color = d.color;
    for (const w of h.workouts) add(w.start.slice(0, 10), w.name + ", " + w.minutes + " min");
    for (const c of h.checkins) add(new Date(c.at).toLocaleDateString("sv-SE"), (c.kind === "morning" ? "Morning: " : "After workout: ") + words(c));
    $("#past").replaceChildren(...Object.keys(by).sort().reverse().map((date) => {
      const li = make("li"), { color, lines } = by[date], top = make("div", "", "day" + (color ? " c" + color : ""));
      if (color) top.append(make("i"));
      top.append(long(date) + (color ? " · " + FELT[color] : "")); li.append(top, ...lines.map((x) => make("p", x, "soft")));
      return li;
    }));
    $("#historysaid").textContent = Object.keys(by).length ? "" : "Nothing saved this month.";
  } catch (e) { $("#historysaid").textContent = e.message; }
}
const shift = (n) => { const [y, m] = month.split("-").map(Number), d = new Date(y, m - 1 + n, 1); openMonth(d.getFullYear() + "-" + two(d.getMonth() + 1)); };
$("#monthback").onclick = () => month && shift(-1); $("#monthnext").onclick = () => month && shift(1);
const side = $("#side"), PLACES = { checkin: "Check in", year: "Year in color", history: "History" };
$("#menu").onclick = () => side.showModal();
side.onclick = (e) => { if (e.target === side || e.target.closest("a")) side.close(); };
function go() {
  const at = Object.hasOwn(PLACES, location.hash.slice(1)) ? location.hash.slice(1) : "checkin";
  for (const id in PLACES) $("#" + id).hidden = id !== at;
  for (const a of side.querySelectorAll("a")) { if (a.hash === "#" + at) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); }
  $("#where").textContent = PLACES[at]; scrollTo(0, 0);
  if (at === "year") openYear(); if (at === "history") openMonth();
}
addEventListener("hashchange", go); go();
`;
