// Small helpers shared by the app and the tests (no DOM needed).
export const MIN = 60e3, HOUR = 3600e3, DAY = 86400e3;

export function uid() {
  const c = globalThis.crypto;
  if (c && c.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16); (c && c.getRandomValues ? c.getRandomValues(b) : b.forEach((_, i) => (b[i] = Math.floor(Math.random() * 256))));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Deterministic uuid-shaped id from a string (used so re-importing a CSV never duplicates rows). */
export function hashId(str) {
  const seeds = [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b];
  const out = seeds.map(seed => {
    let h = seed >>> 0;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; h = (h ^ (h >>> 13)) >>> 0; }
    return h.toString(16).padStart(8, '0');
  }).join('');
  return `${out.slice(0, 8)}-${out.slice(8, 12)}-4${out.slice(13, 16)}-8${out.slice(17, 20)}-${out.slice(20, 32)}`;
}

const p2 = n => String(n).padStart(2, '0');
export const fmtTime = ms => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
export const fmtDateShort = ms => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
export const fmtDateLong = ms => new Date(ms).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
export const startOfDay = ms => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
export function dayLabel(ms, now = Date.now()) {
  const d = startOfDay(ms), t = startOfDay(now);
  const diff = Math.round((t - d) / DAY);
  if (diff === 0) return 'Today'; if (diff === 1) return 'Yesterday';
  return fmtDateLong(ms);
}
/** "2h 15m", "45m", "30s" */
export function fmtDur(ms) {
  ms = Math.max(0, ms);
  const s = Math.floor(ms / 1000), m = Math.floor(s / 60), h = Math.floor(m / 60);
  if (h > 0) return `${h}h ${p2(m % 60)}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}
export const fmtAgo = (ms, now = Date.now()) => { const d = now - ms; return d < 45e3 ? 'just now' : `${fmtDur(d)} ago`; };
/** mm:ss or h:mm:ss for timers */
export function fmtClock(sec) {
  sec = Math.max(0, Math.floor(sec)); const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${p2(m)}:${p2(s)}` : `${m}:${p2(s)}`;
}
export const toLocalInput = ms => { const d = new Date(ms); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`; };
export const fromLocalInput = s => { const t = new Date(s).getTime(); return Number.isFinite(t) ? t : null; };
export const DAY_MS = 86400e3;
/** A logged time can never be in the future. datetime-local pickers default to TODAY, so just after midnight, typing
 *  "11:55 PM" (meaning last night) lands on tonight, a day ahead. Returns { ms, shifted }:
 *  - within `graceMin` of now: fine (clock skew / rounding to the minute)
 *  - later today (same calendar day as now): assume last night -> one calendar day earlier (DST-safe)
 *  - a future day: leave as is and let the form refuse it (shifted = false, future = true) */
export function resolveLoggedTime(ms, now = Date.now(), graceMin = 5) {
  if (ms == null || !Number.isFinite(ms)) return { ms, shifted: false, future: false };
  if (ms <= now + graceMin * 60e3) return { ms, shifted: false, future: false };
  const a = new Date(ms), b = new Date(now);
  if (a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()) {
    const y = new Date(a.getTime()); y.setDate(y.getDate() - 1);
    if (y.getTime() <= now + graceMin * 60e3) return { ms: y.getTime(), shifted: true, future: false };
  }
  return { ms, shifted: false, future: true };
}
export const toDateInput = ms => toLocalInput(ms).slice(0, 10);
export const fromDateInput = s => { const t = new Date(s + 'T12:00').getTime(); return Number.isFinite(t) ? t : null; };
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const round1 = n => Math.round(n * 10) / 10;
export const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

/** Convert a wall-clock time in an IANA zone to epoch ms (no libraries). */
export function zonedToMs(y, mo, d, h, mi, tz = 'America/Boise') {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const offsetAt = t => {
    const parts = Object.fromEntries(fmt.formatToParts(new Date(t)).map(p => [p.type, p.value]));
    return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute) - t;
  };
  let t = guess - offsetAt(guess);
  t = guess - offsetAt(t);
  return t;
}
