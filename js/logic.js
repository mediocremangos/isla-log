// Pure logic: age, targets, alerts, summaries, next breast side, wake windows, milk stash, growth.
// No DOM and no storage in here so it can be unit-tested in Node.
// This is general newborn guidance (AAP / CDC style), NOT medical advice.
import { MIN, HOUR, DAY, startOfDay, dayLabel, round1 } from './util.js';
import { byStartDesc, ofType, fmtWeight, diaperKind } from './model.js';

export const FEVER_F = 100.4;          // call the pediatrician right away for babies under 3 months
export const LOW_TEMP_F = 97.5;
export const FEEDS_PER_DAY = { min: 8, max: 12 };
export const DISCLAIMER = 'Not medical advice. If you are worried about your baby, call your pediatrician.';

/* ---------- age & targets ---------- */
export function ageInfo(birth, now = Date.now()) {
  if (!birth) return { hours: 0, days: 0, dayOfLife: 1, weeks: 0, label: '' };
  const ms = Math.max(0, now - birth), hours = ms / HOUR, days = Math.floor(ms / DAY);
  let label;
  if (hours < 48) label = `${Math.floor(hours)} hours old`;
  else if (days < 14) label = `${days} days old`;
  else if (days < 84) label = `${Math.floor(days / 7)} wk${Math.floor(days / 7) === 1 ? '' : 's'}${days % 7 ? ' ' + (days % 7) + ' d' : ''} old`;
  else { const mo = Math.floor(days / 30.44); label = `${mo} month${mo === 1 ? '' : 's'} old`; }
  return { hours, days, dayOfLife: days + 1, weeks: Math.floor(days / 7), label };
}
/** Minimum wet diapers per 24h: 1 on day 1, 2 on day 2 ... 6+ from day 6. */
export const wetTarget = dayOfLife => Math.min(Math.max(dayOfLife, 1), 6);
/** Dirty diapers per 24h: 1, 2, then 3+ from day 3-4 on. */
export const dirtyTarget = dayOfLife => Math.min(Math.max(dayOfLife, 1), 3);
export const feedGapLimits = ageDays => (ageDays < 28 ? { warn: 3 * HOUR, danger: 4 * HOUR } : { warn: 4 * HOUR, danger: 5 * HOUR });
/** [min, max] awake minutes that are typical for the age (simple, not a prediction). */
export function wakeWindow(ageDays) {
  if (ageDays < 28) return [45, 60]; if (ageDays < 56) return [60, 90]; if (ageDays < 84) return [75, 120];
  if (ageDays < 120) return [90, 120]; if (ageDays < 180) return [120, 150]; return [150, 210];
}

/* ---------- windows & summaries ---------- */
const inRange = (e, from, to) => e.start >= from && e.start <= to;
const sleepOverlap = (e, from, to, now) => { const end = e.end ?? Math.min(now, to); return Math.max(0, Math.min(end, to) - Math.max(e.start, from)); };

export function summarize(events, from, to, now = Date.now()) {
  const ev = events.filter(e => !e.deleted);
  const feeds = ev.filter(e => e.type === 'feed' && inRange(e, from, to));
  const di = ev.filter(e => e.type === 'diaper' && inRange(e, from, to));
  const sl = ev.filter(e => e.type === 'sleep' && e.start <= to && (e.end ?? now) >= from);
  const pm = ev.filter(e => e.type === 'pump' && inRange(e, from, to));
  const hl = ev.filter(e => e.type === 'health' && inRange(e, from, to));
  const sleepSegs = sl.map(e => sleepOverlap(e, from, to, now));
  const sum = (arr, f) => arr.reduce((s, e) => s + (+f(e) || 0), 0);
  return {
    from, to,
    feeds: {
      count: feeds.length,
      breast: feeds.filter(e => e.data.kind === 'breast').length,
      bottle: feeds.filter(e => e.data.kind === 'bottle').length,
      breastSec: sum(feeds, e => ((e.data.left_sec || 0) + (e.data.right_sec || 0)) || (e.data.total_sec || 0)),
      bottleOz: round1(sum(feeds.filter(e => e.data.kind === 'bottle'), e => e.data.oz)),
      formulaOz: round1(sum(feeds.filter(e => e.data.kind === 'bottle' && e.data.milk === 'formula'), e => e.data.oz)),
    },
    diapers: {
      total: di.length,
      wet: di.filter(e => ['wet', 'both'].includes(diaperKind(e))).length,
      dirty: di.filter(e => ['dirty', 'both'].includes(diaperKind(e))).length,
    },
    sleep: { count: sl.length, totalMs: sleepSegs.reduce((a, b) => a + b, 0), longestMs: Math.max(0, ...sleepSegs) },
    pump: { count: pm.length, oz: round1(sum(pm, e => (+e.data.left_oz || 0) + (+e.data.right_oz || 0))) },
    health: { meds: hl.filter(e => e.data.kind !== 'temp' && e.data.kind !== 'symptom').length, temps: hl.filter(e => e.data.kind === 'temp').length },
  };
}
export const last24h = (events, now = Date.now()) => summarize(events, now - DAY, now, now);

/** Last 7 calendar days (oldest first) for the summary bars. */
export function weekSummary(events, now = Date.now()) {
  const out = [];
  for (let i = 6; i >= 0; i--) {
    const from = startOfDay(now - i * DAY), to = i === 0 ? now : startOfDay(now - (i - 1) * DAY) - 1;
    out.push({ ...summarize(events, from, to, now), label: dayLabel(from, now) });
  }
  return out;
}

/* ---------- feeds ---------- */
export const lastFeed = (events, now = Date.now()) => ofType(events, 'feed').filter(e => e.start <= now).sort(byStartDesc)[0] || null;

/** Which breast to start on next. Uses the most recent breastfeed that recorded a side.
 *  Start on the side that got LESS time last feed (the fuller breast); a one-sided feed => the other side;
 *  a tie => the side opposite the one nursed last. */
export function nextSide(events, now = Date.now()) {
  const f = ofType(events, 'feed').filter(e => e.start <= now && e.data.kind === 'breast' && ((e.data.left_sec || 0) > 0 || (e.data.right_sec || 0) > 0)).sort(byStartDesc)[0];
  if (!f) return { side: null, from: null, why: '' };
  const l = f.data.left_sec || 0, r = f.data.right_sec || 0;
  let side, why;
  if (l && !r) { side = 'R'; why = 'last feed was left only'; }
  else if (r && !l) { side = 'L'; why = 'last feed was right only'; }
  else if (l !== r) { side = l < r ? 'L' : 'R'; why = `less time on ${side === 'L' ? 'left' : 'right'} last feed`; }
  else { side = f.data.last_side === 'L' ? 'R' : 'L'; why = 'alternating'; }
  return { side, from: f, why };
}

/* ---------- sleep ---------- */
export function sleepStatus(events, birth, now = Date.now()) {
  const sl = ofType(events, 'sleep').filter(e => e.start <= now);
  const open = sl.find(e => !e.end);
  const win = wakeWindow(ageInfo(birth, now).days);
  if (open) return { sleeping: true, since: open.start, sleepMs: now - open.start, window: win, state: 'sleeping', open };
  const lastEnd = sl.map(e => e.end).filter(Boolean).sort((a, b) => b - a)[0];
  if (!lastEnd) return { sleeping: false, awakeMs: null, window: win, state: 'unknown' };
  const awakeMs = now - lastEnd, m = awakeMs / MIN;
  return { sleeping: false, awakeMs, since: lastEnd, window: win, state: m >= win[1] ? 'over' : m >= win[0] ? 'soon' : 'ok' };
}

/* ---------- milk stash ---------- */
export const SHELF_MS = { counter: 4 * HOUR, fridge: 4 * DAY, freezer: 180 * DAY };
export function stashBags(events, now = Date.now()) {
  return ofType(events, 'stash').filter(e => (e.data.remaining ?? e.data.oz) > 0).map(e => {
    const where = e.data.where || 'fridge', stored = e.data.stored_at || e.start, expires = stored + SHELF_MS[where];
    const msLeft = expires - now;
    return { id: e.id, ev: e, oz: e.data.oz, remaining: e.data.remaining ?? e.data.oz, where, pumped: e.start, stored, expires, msLeft, status: msLeft <= 0 ? 'expired' : msLeft <= DAY ? 'soon' : 'ok' };
  }).sort((a, b) => a.expires - b.expires || a.pumped - b.pumped);
}
/** Draw `oz` from the oldest / soonest-to-expire bags first. Returns [{id, take}] and any shortfall. */
export function planStashUse(bags, oz) {
  let need = oz; const plan = [];
  for (const b of bags) { if (need <= 0) break; if (b.status === 'expired') continue; const take = Math.min(b.remaining, need); if (take > 0) { plan.push({ id: b.id, take: round1(take) }); need = round1(need - take); } }
  return { plan, shortfall: Math.max(0, round1(need)) };
}

/* ---------- growth ---------- */
export function growthSeries(events) {
  return ofType(events, 'growth').sort((a, b) => a.start - b.start).map(e => ({ t: e.start, id: e.id, weight_oz: +e.data.weight_oz || null, length_in: +e.data.length_in || null, head_in: +e.data.head_in || null, birth: !!e.data.birth }));
}
export function weightChange(events, birth) {
  const g = growthSeries(events).filter(x => x.weight_oz);
  if (g.length < 2) return null;
  const bw = (g.find(x => x.birth) || g.find(x => birth && x.t - birth < 3 * DAY) || g[0]);
  const latest = g[g.length - 1]; if (latest.id === bw.id) return null;
  return { birthOz: bw.weight_oz, latestOz: latest.weight_oz, pct: round1(((latest.weight_oz - bw.weight_oz) / bw.weight_oz) * 100) };
}

/* ---------- alerts ---------- */
const LEVEL = { danger: 0, warn: 1, info: 2 };
/** First moment the app has any feed/diaper/sleep/pump log (ignores one-time backfill notes). Null if none. */
export function coverageStart(events) {
  const ts = events.filter(e => !e.deleted && ['feed', 'diaper', 'sleep', 'pump'].includes(e.type) && !e.data.backfill).map(e => e.start);
  return ts.length ? Math.min(...ts) : null;
}

export function computeAlerts(events, { birth, now = Date.now() } = {}) {
  const ev = events.filter(e => !e.deleted && e.start <= now + 5 * MIN);
  const age = ageInfo(birth, now), out = [];
  const add = (id, level, title, body, key = id, forever = false) => out.push({ id, level, title, body, key, forever });
  const fmt = ms => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const hours = ms => { const h = ms / HOUR; return h >= 10 ? Math.round(h) + ' hours' : (Math.round(h * 10) / 10) + ' hours'; };

  // 1) Fever / temperature
  const temps = ev.filter(e => e.type === 'health' && e.data.kind === 'temp' && now - e.start <= DAY).sort(byStartDesc);
  const hot = temps.find(e => +e.data.temp_f >= FEVER_F);
  if (hot) add('fever', 'danger', `Temperature ${hot.data.temp_f}°F (${fmt(hot.start)})`, `A temperature of ${FEVER_F}°F (38°C) or higher in a baby this young needs a call to your pediatrician right away (use the after-hours line at night). If you can't reach them, go to the ER.`, `fever:${hot.id}`);
  else {
    const latest = temps.find(e => now - e.start <= 6 * HOUR);
    if (latest && +latest.data.temp_f < LOW_TEMP_F) add('low-temp', 'warn', `Low temperature ${latest.data.temp_f}°F`, 'Re-check, dress her warmly and do skin-to-skin. If it stays low or she seems sleepy or feeds poorly, call your pediatrician.', `low-temp:${latest.id}`);
  }

  // 2) Gap since last feed
  const lf = lastFeed(ev, now);
  if (lf) {
    const gap = now - lf.start, lim = feedGapLimits(age.days);
    if (gap >= lim.danger) add('feed-gap', 'danger', `${hours(gap)} since the last feed`, `Newborns need to eat at least every ${lim.warn / HOUR} hours (start of one feed to the start of the next). Wake her gently and offer a feed. If she won't wake or won't feed, call your pediatrician.`, `feed-gap:${lf.id}:danger`);
    else if (gap >= lim.warn) add('feed-gap', 'warn', `${hours(gap)} since the last feed`, `Newborns usually feed every 2–3 hours. Time to offer a feed${age.days < 28 ? '; wake her if she is sleeping' : ''}.`, `feed-gap:${lf.id}:warn`);
  }

  // 3) Count-based checks need a full 24h of logging to be trustworthy
  const cov = coverageStart(ev);
  if (cov != null && age.hours >= 12) {
    const partial = now - cov < DAY * 0.95;
    const s = last24h(ev, now);
    const note = partial ? ` You started logging ${hours(now - cov)} ago, so this may just mean entries are missing.` : '';
    const wt = wetTarget(age.dayOfLife);
    if (s.diapers.wet < wt) {
      const level = partial ? 'info' : (s.diapers.wet === 0 && age.dayOfLife >= 3 ? 'danger' : 'warn');
      add('wet', level, `${s.diapers.wet} wet diaper${s.diapers.wet === 1 ? '' : 's'} in the last 24h (goal ${wt}+)`, `On day ${age.dayOfLife} of life, expect at least ${wt} wet diapers a day. Too few can mean she isn't getting enough milk, so call your pediatrician if it stays low.${note}`, partial ? 'wet:partial' : `wet:d${age.dayOfLife}`, partial);
    }
    if (!partial && age.dayOfLife >= 4 && s.diapers.dirty < dirtyTarget(age.dayOfLife)) add('dirty', 'warn', `${s.diapers.dirty} dirty diaper${s.diapers.dirty === 1 ? '' : 's'} in the last 24h (goal ${dirtyTarget(age.dayOfLife)}+)`, 'By day 4 expect about 3 or more yellow stools a day. Mention it to your pediatrician if this continues.', `dirty:d${age.dayOfLife}`);
    if (!partial && age.days < 60 && s.feeds.count < FEEDS_PER_DAY.min) add('feed-count', 'warn', `${s.feeds.count} feed${s.feeds.count === 1 ? '' : 's'} in the last 24h`, `Newborns usually feed ${FEEDS_PER_DAY.min}–${FEEDS_PER_DAY.max} times a day. Offer feeds more often and let your pediatrician know if this continues.`, `feed-count:d${age.dayOfLife}`);
  }

  // 4) Stool color
  const recentStool = ev.filter(e => e.type === 'diaper' && e.data.color && now - e.start <= 2 * DAY).sort(byStartDesc);
  const bad = recentStool.find(e => /^(red|white)/i.test(e.data.color) || (/^black/i.test(e.data.color) && age.dayOfLife >= 5));
  if (bad) add('stool-color', 'warn', `${bad.data.color} stool logged (${fmt(bad.start)})`, 'Red, white/gray (chalky) or still-black stools should be checked. Call your pediatrician today.', `stool-color:${bad.id}`);

  // 5) Jaundice noted
  const jaun = ev.find(e => e.type === 'health' && e.data.kind === 'symptom' && /jaundice/i.test(e.data.symptom || '') && now - e.start <= 3 * DAY);
  if (jaun) add('jaundice', 'warn', 'Jaundice noted', 'Call your pediatrician if the yellow color is spreading down the body, she is very sleepy or hard to wake, or she is feeding poorly or has few wet diapers.', `jaundice:${jaun.id}`);

  // 6) Weight loss from birth weight
  const wc = weightChange(ev, birth);
  if (wc && wc.pct <= -10) add('weight', 'warn', `Weight is down ${Math.abs(wc.pct)}% from birth`, 'More than a 10% drop from birth weight needs a call to your pediatrician about feeding.', `weight:${growthSeries(ev).filter(x => x.weight_oz).slice(-1)[0].id}`);

  // 7) Milk about to expire
  const soon = stashBags(ev, now).filter(b => b.status !== 'ok');
  if (soon.length) add('stash', 'info', soon.some(b => b.status === 'expired') ? 'Expired milk in the stash' : `${soon.length} milk bag${soon.length > 1 ? 's' : ''} expiring within a day`, soon.some(b => b.status === 'expired') ? 'Throw out expired bags (see Pumping & milk).' : 'Use these first (see Pumping & milk).', `stash:${soon.map(b => b.id).sort().join(',')}:${soon.some(b => b.status === 'expired') ? 'expired' : 'soon'}`, true);

  return out.sort((a, b) => LEVEL[a.level] - LEVEL[b.level]);
}

/* ---------- timeline ---------- */
export function groupByDay(events, now = Date.now()) {
  const groups = []; let cur = null;
  for (const e of events.filter(e => !e.deleted).sort(byStartDesc)) {
    const d = startOfDay(e.start);
    if (!cur || cur.day !== d) { cur = { day: d, label: dayLabel(e.start, now), items: [] }; groups.push(cur); }
    cur.items.push(e);
  }
  return groups;
}
export { fmtWeight };

/* ---------- alert dismissals ----------
   A dismissal is an ordinary (hidden) log entry of type 'note' with data.dismiss = true, so it is stored, queued
   offline and synced to the other parent exactly like every other entry. It is keyed by the alert INSTANCE
   (alert.key = type + the triggering event / threshold / day), so a new trigger produces a new key and shows again.
   "Don't show again" writes key `forever:<alert id>` instead. Undo / restore flips data.dismissed to false. */
export const isDismissal = e => e.type === 'note' && !!e.data && e.data.dismiss === true;

/** key -> the newest dismissal record for that key (only those still dismissed). */
export function dismissalState(events) {
  const latest = new Map();
  for (const e of events) {
    if (e.deleted || !isDismissal(e) || !e.data.key) continue;
    const prev = latest.get(e.data.key);
    if (!prev || (e.updatedAt || 0) >= (prev.updatedAt || 0)) latest.set(e.data.key, e);
  }
  for (const [k, e] of latest) if (e.data.dismissed === false) latest.delete(k);
  return latest;
}
export const foreverKey = alertId => `forever:${alertId}`;

/** Split alerts into the ones to show and the ones the parents dismissed. */
export function splitDismissed(alerts, events) {
  const st = dismissalState(events), visible = [], dismissed = [];
  for (const a of alerts) {
    const rec = st.get(a.key) || (a.forever ? st.get(foreverKey(a.id)) : null);
    (rec ? dismissed : visible).push(rec ? { ...a, dismissedBy: rec.byName || null, dismissedAt: rec.updatedAt } : a);
  }
  return { visible, dismissed };
}
/** Dismissed records that no longer match a current alert are still listed (so they can be restored) — see dismissedList. */
export function dismissedList(alerts, events) {
  const st = dismissalState(events), byKey = new Map();
  for (const a of alerts) { byKey.set(a.key, a); if (a.forever) byKey.set(foreverKey(a.id), a); }
  return [...st.values()].map(rec => ({ key: rec.data.key, title: (byKey.get(rec.data.key) || {}).title || rec.data.title || 'Alert', current: byKey.has(rec.data.key), by: rec.byName || null, at: rec.updatedAt, forever: String(rec.data.key).startsWith('forever:') }))
    .sort((a, b) => (b.at || 0) - (a.at || 0));
}

/* ---------- feed reminders (mirrors public.claim_due_feed_reminders in supabase/schema.sql) ---------- */
export const FEED_INTERVAL_DEFAULT = 180;      // minutes after the START of the latest feed
export const SNOOZE_MIN_DEFAULT = 15;
export const REMINDER_GRACE_MIN = 15;

/** "11m", "3h", "2h 50m" */
export function fmtMinutes(m) {
  m = Math.max(0, Math.floor(m));
  if (m < 60) return `${m}m`;
  return m % 60 === 0 ? `${m / 60}h` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

/**
 * When is the next feed due? null if no feed has been logged. Due = start of the newest feed (any type) + interval,
 * or the snooze time if she was snoozed for that same feed. `hh` is the household record.
 */
export function feedDue(events, hh, now = Date.now()) {
  const f = ofType(events, 'feed').filter(e => e.start <= now + 5 * MIN).sort(byStartDesc)[0];
  if (!f) return null;
  let due = f.start + (hh.feed_interval_min || FEED_INTERVAL_DEFAULT) * MIN, snoozed = false;
  if (hh.snoozed_feed_id === f.id && hh.snoozed_until && hh.snoozed_until > due) { due = hh.snoozed_until; snoozed = true; }
  return { feed: f, due, snoozed, overdue: now >= due };
}

/** The notification text. A running sleep timer (under 12h) switches to the "asleep for ..." wording. */
export function reminderText(events, hh, now = Date.now()) {
  const d = feedDue(events, hh, now); if (!d) return null;
  const name = hh.baby_name || 'Baby';
  const sl = ofType(events, 'sleep').filter(e => !e.end && e.start <= now && e.start > now - 12 * HOUR).sort(byStartDesc)[0];
  if (sl) return { kind: 'sleep', body: `${name}'s been asleep for ${fmtMinutes((now - sl.start) / MIN)}, she is hungry!` };
  return { kind: 'feed', body: `Time to feed ${name} — last feed started ${fmtMinutes((now - d.feed.start) / MIN)} ago` };
}

/* ---------- auto-stop the sleep timer ----------
   If she is being fed or has a dirty (or wet + dirty) diaper she is awake, so a running sleep timer is finished automatically.
   A sleep is "running" when it is a sleep entry with no end. There is no separate local sleep-timer state: the Home Sleep button
   and the Sleeping… row both read this open entry, so ending the entry stops everything on screen. */
export function openSleeps(events) { return events.filter(e => !e.deleted && e.type === 'sleep' && !e.end); }

/** Does this NEW entry mean she is awake? Feeds (any kind) and dirty / wet+dirty diapers. Wet-only diapers do not count. */
export function wakesBaby(e) {
  if (!e || e.deleted) return false;
  if (e.type === 'feed') return true;
  return e.type === 'diaper' && ['dirty', 'both'].includes(diaperKind(e));
}

/**
 * The sleep entries that should be finished because `entry` (a new feed / dirty diaper) was logged, each with its new `end`.
 * Sleep ends when the entry started (never later than now, never before the sleep began). Entries that started before the sleep
 * (backfilling an older feed/diaper) leave it running.
 */
export function sleepEndsForEntry(events, entry, now = Date.now()) {
  if (!wakesBaby(entry)) return [];
  return openSleeps(events).filter(s => entry.start >= s.start).map(s => ({ ...s, end: Math.max(s.start, Math.min(entry.start, now)) }));
}

/** The sleep entries to finish because a feed timer was just started (ends at `now`). */
export function sleepEndsForTimerStart(events, now = Date.now()) {
  return openSleeps(events).map(s => ({ ...s, end: Math.max(s.start, now) }));
}

/* ---------- Vitamin D drops: one-tap logging + daily reminder ---------- */
export const VITD_DEFAULT_TIME = '10:00';       // local time (America/Boise)

/** A Vitamin D entry. The app has always stored these as health entries with data.kind = 'vitd' (forms, CSV import);
 *  data.vitamin_d = true and a name containing "vitamin d" are accepted too. */
export function isVitaminD(e) {
  if (!e || e.deleted || e.type !== 'health' || !e.data) return false;
  return e.data.kind === 'vitd' || e.data.vitamin_d === true || /vitamin\s*d/i.test(e.data.name || '');
}
export const vitaminDEvent = (now = Date.now()) => ({ type: 'health', start: now, end: null, data: { kind: 'vitd', name: 'Vitamin D', dose: '400 IU', vitamin_d: true } });

/** Newest non-deleted Vitamin D log (by start time), or null. */
export function lastVitaminD(events, now = Date.now()) {
  return events.filter(e => isVitaminD(e) && e.start <= now + 5 * MIN).sort(byStartDesc)[0] || null;
}

/** "10:00" -> minutes after midnight (falls back to 10:00). */
export function parseHM(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '')); if (!m) return 600;
  const h = +m[1], mi = +m[2]; return h > 23 || mi > 59 ? 600 : h * 60 + mi;
}
export const fmtHM = s => { const m = parseHM(s); const h = Math.floor(m / 60), mi = m % 60; return `${((h + 11) % 12) + 1}:${String(mi).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };

/**
 * Is the Vitamin D reminder due? settings: { enabled (default true), time "HH:MM" (default 10:00) }.
 * Due only when: enabled, it is at/after the reminder time today (local), nothing was logged today (since local midnight),
 * and either nothing was ever logged or at least 24h passed since the last log.
 */
export function vitaminDStatus(events, settings = {}, now = Date.now()) {
  const enabled = settings.enabled !== false, time = settings.time || VITD_DEFAULT_TIME;
  const last = lastVitaminD(events, now), day0 = startOfDay(now);
  const remindAt = day0 + parseHM(time) * MIN;
  const loggedToday = !!last && last.start >= day0 && last.start <= now + 5 * MIN;
  const enough = !last || now - last.start >= 24 * HOUR;
  const due = enabled && now >= remindAt && !loggedToday && enough;
  return { enabled, time, last, loggedToday, due, remindAt, nextAt: loggedToday || now < remindAt ? remindAt : null };
}
