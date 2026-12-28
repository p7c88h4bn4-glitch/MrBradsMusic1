// Reads an iCloud calendar feed and turns it into a list of public shows.
// "Wall" times are Eastern clock times held as UTC milliseconds, so repeating
// shows keep the same clock time when daylight saving changes.

const ZONE = "America/New_York";
const DAY = 86400000;
const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

// ---- What stays off the website ------------------------------------------
// Private jobs share this calendar, so an entry is hidden when its title is a
// single word (a person's first name) or contains one of these words.
const PRIVATE_WORDS = /\b(private|lessons?|birthdays?|b-?day|party|parties|student|tentative|hold|personal)\b/i;

export function isPublic(ev) {
  const title = (ev.title || "").trim();
  if (!/\s/.test(title)) return false;
  if (PRIVATE_WORDS.test(title)) return false;
  if (ev.status === "CANCELLED" || ev.status === "TENTATIVE") return false;
  if (ev.access === "PRIVATE" || ev.access === "CONFIDENTIAL") return false;
  return true;
}

// ---- Time helpers ---------------------------------------------------------
function utcToWall(ms, zone = ZONE) {
  const p = {};
  for (const x of new Intl.DateTimeFormat("en-US", {
    timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric",
    day: "numeric", hour: "numeric", minute: "numeric", second: "numeric"
  }).formatToParts(new Date(ms))) p[x.type] = Number(x.value);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

export function wallToUtc(wall, zone = ZONE) {
  let guess = wall - (utcToWall(wall, zone) - wall);
  return guess - (utcToWall(guess, zone) - wall);
}

function parseTime(value, params) {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const ms = Date.UTC(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  if (!m[4]) return { wall: ms, allDay: true };
  if (m[7]) return { wall: utcToWall(ms), allDay: false };
  const zone = (params.TZID || "").replace(/"/g, "");
  if (zone && zone !== ZONE) {
    try { return { wall: utcToWall(wallToUtc(ms, zone)), allDay: false }; } catch { /* unknown zone: use as written */ }
  }
  return { wall: ms, allDay: false };
}

// ---- Reading the feed -----------------------------------------------------
const unescapeText = s => s.replace(/\\([nN,;\\])/g, (_, c) => (c === "n" || c === "N" ? "\n" : c));

function cleanLocation(s) {
  return unescapeText(s).split("\n").map(x => x.replace(/\s+/g, " ").trim())
    .filter(x => x && x !== "United States").join(", ");
}

export function parseFeed(text) {
  const events = [];
  let ev = null, depth = 0;
  for (const line of text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/)) {
    if (line === "BEGIN:VEVENT") { ev = { skip: [] }; depth = 0; continue; }
    if (!ev) continue;
    if (line === "END:VEVENT") { if (ev.start) events.push(ev); ev = null; continue; }
    if (line.startsWith("BEGIN:")) { depth++; continue; }   // alarms and the like
    if (line.startsWith("END:")) { depth--; continue; }
    if (depth) continue;
    const m = /^([A-Z-]+)((?:;[^:;="]+=(?:"[^"]*"|[^:;"]*))*):(.*)$/.exec(line);
    if (!m) continue;
    const params = {};
    for (const p of m[2].split(";").slice(1)) { const i = p.indexOf("="); params[p.slice(0, i)] = p.slice(i + 1); }
    const v = m[3];
    if (m[1] === "UID") ev.uid = v;
    else if (m[1] === "SUMMARY") ev.title = unescapeText(v).replace(/\s+/g, " ").trim();
    else if (m[1] === "LOCATION") ev.location = cleanLocation(v);
    else if (m[1] === "STATUS") ev.status = v.trim().toUpperCase();
    else if (m[1] === "CLASS") ev.access = v.trim().toUpperCase();
    else if (m[1] === "RRULE") ev.rule = v.trim();
    else if (m[1] === "DTSTART") ev.start = parseTime(v, params);
    else if (m[1] === "DTEND") ev.end = parseTime(v, params);
    else if (m[1] === "RECURRENCE-ID") ev.replaces = parseTime(v, params);
    else if (m[1] === "EXDATE") for (const x of v.split(",")) { const t = parseTime(x, params); if (t) ev.skip.push(t.wall); }
  }
  return events;
}

// ---- Repeating events -----------------------------------------------------
function repeatDates(start, ruleText, until) {
  const r = Object.fromEntries(ruleText.split(";").map(x => x.split("=")));
  const every = Math.max(1, parseInt(r.INTERVAL || "1", 10));
  const count = r.COUNT ? parseInt(r.COUNT, 10) : Infinity;
  const endAt = r.UNTIL ? parseTime(r.UNTIL, {}) : null;
  const last = Math.min(until, endAt ? endAt.wall + (endAt.allDay ? DAY - 1 : 0) : Infinity);
  const byDay = (r.BYDAY || "").split(",").filter(Boolean)
    .map(x => ({ nth: parseInt(x, 10) || 0, day: WEEKDAYS.indexOf(x.slice(-2)) }));
  const nums = k => (r[k] || "").split(",").filter(Boolean).map(Number);
  const byMonthDay = nums("BYMONTHDAY"), byMonth = nums("BYMONTH"), pos = nums("BYSETPOS");
  const s = new Date(start), y0 = s.getUTCFullYear(), m0 = s.getUTCMonth(), d0 = s.getUTCDate();
  const time = start - Date.UTC(y0, m0, d0);
  const weekStart = Math.max(0, WEEKDAYS.indexOf(r.WKST || "MO"));

  function monthDates(y, m) {
    const first = Date.UTC(y, m, 1), size = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const y1 = new Date(first).getUTCFullYear(), m1 = new Date(first).getUTCMonth();
    let days = [];
    if (byDay.length) {
      for (const b of byDay) {
        const hits = [];
        for (let d = 1; d <= size; d++) if (new Date(Date.UTC(y1, m1, d)).getUTCDay() === b.day) hits.push(d);
        if (!b.nth) days.push(...hits);
        else { const h = b.nth > 0 ? hits[b.nth - 1] : hits[hits.length + b.nth]; if (h) days.push(h); }
      }
      if (byMonthDay.length) days = days.filter(d => byMonthDay.includes(d) || byMonthDay.includes(d - size - 1));
    } else {
      days = (byMonthDay.length ? byMonthDay : [d0]).map(d => (d < 0 ? size + 1 + d : d)).filter(d => d >= 1 && d <= size);
    }
    days = [...new Set(days)].sort((a, b) => a - b);
    if (pos.length) days = pos.map(p => (p > 0 ? days[p - 1] : days[days.length + p])).filter(Boolean).sort((a, b) => a - b);
    return days.map(d => Date.UTC(y1, m1, d) + time);
  }

  const out = [];
  let made = 0;
  for (let i = 0; i < 6000; i += 1) {
    let batch = [], from;
    if (r.FREQ === "DAILY") {
      from = start + i * every * DAY; batch = [from];
      if (byDay.length) batch = batch.filter(t => byDay.some(b => b.day === new Date(t).getUTCDay()));
    } else if (r.FREQ === "WEEKLY") {
      from = start - ((s.getUTCDay() - weekStart + 7) % 7) * DAY + i * every * 7 * DAY;
      const days = byDay.length ? byDay.map(b => b.day) : [s.getUTCDay()];
      batch = days.map(d => from + ((d - weekStart + 7) % 7) * DAY).sort((a, b) => a - b);
    } else if (r.FREQ === "MONTHLY") {
      from = Date.UTC(y0, m0 + i * every, 1); batch = monthDates(y0, m0 + i * every);
    } else if (r.FREQ === "YEARLY") {
      from = Date.UTC(y0 + i * every, 0, 1);
      batch = (byMonth.length ? byMonth.map(m => m - 1) : [m0]).flatMap(m => monthDates(y0 + i * every, m)).sort((a, b) => a - b);
    } else return [start];
    if (from > last) break;
    for (const t of batch) {
      if (t < start || (byMonth.length && !byMonth.includes(new Date(t).getUTCMonth() + 1))) continue;
      if (t > last || made >= count) return out;
      out.push(t); made++;
    }
  }
  return out;
}

// ---- The finished list ----------------------------------------------------
export function upcomingShows(text, nowUtc = Date.now(), daysAhead = 365) {
  const now = utcToWall(nowUtc), until = now + daysAhead * DAY;
  const all = parseFeed(text);
  const moved = new Set(all.filter(e => e.replaces).map(e => e.uid + "|" + e.replaces.wall));
  const shows = [];
  for (const ev of all) {
    if (!isPublic(ev)) continue;
    const length = Math.max(0, ev.end ? ev.end.wall - ev.start.wall : 3600000);
    let dates = [ev.start.wall];
    if (ev.rule && !ev.replaces) {
      dates = repeatDates(ev.start.wall, ev.rule, until)
        .filter(t => !ev.skip.includes(t) && !moved.has(ev.uid + "|" + t));
    }
    for (const t of dates) {
      if (t + length <= now || t > until) continue;       // finished, or too far off
      shows.push({ title: ev.title, location: ev.location || "", start: t, end: t + length, allDay: ev.start.allDay });
    }
  }
  return shows.sort((a, b) => a.start - b.start || a.title.localeCompare(b.title));
}

// ---- A public feed people can subscribe to (public shows only) ------------
export function toIcs(shows, nowUtc = Date.now()) {
  const stamp = ms => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, "");
  const esc = s => s.replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1").replace(/\n/g, "\\n");
  const fold = line => {
    const out = []; let cur = "";
    for (const ch of line) {
      if (Buffer.byteLength(cur + ch) > 73) { out.push(cur); cur = " "; }
      cur += ch;
    }
    return [...out, cur].join("\r\n");
  };
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Mr. Brad's Music//Shows//EN", "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH", "X-WR-CALNAME:Mr. Brad Shows", "X-WR-TIMEZONE:" + ZONE, "REFRESH-INTERVAL;VALUE=DURATION:PT6H"];
  for (const s of shows) {
    const day = ms => stamp(ms).slice(0, 8);
    const slug = s.title.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    lines.push("BEGIN:VEVENT", "UID:" + stamp(s.start).slice(0, 13) + "-" + slug + "@mrbradsmusic.com", "DTSTAMP:" + stamp(nowUtc),
      s.allDay ? "DTSTART;VALUE=DATE:" + day(s.start) : "DTSTART:" + stamp(wallToUtc(s.start)),
      s.allDay ? "DTEND;VALUE=DATE:" + day(s.end) : "DTEND:" + stamp(wallToUtc(s.end)),
      "SUMMARY:" + esc(s.title));
    if (s.location) lines.push("LOCATION:" + esc(s.location));
    lines.push("END:VEVENT");
  }
  return [...lines, "END:VCALENDAR", ""].map(fold).join("\r\n");
}
