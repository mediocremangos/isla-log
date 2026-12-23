// Page renderers. Each returns an HTML string; app.js wires the clicks (data-act="...").
import { ctx } from './ui.js';
import { esc, fmtTime, fmtAgo, fmtDur, fmtDateShort, dayLabel, toLocalInput, DAY, HOUR, MIN, startOfDay, round1 } from './util.js';
import { describe, iconFor, diaperKind, TYPE_ICON, TYPE_LABEL, ofType, byStartDesc, fmtWeight } from './model.js';
import { vitaminDStatus, fmtHM, feedDue, reminderText, fmtMinutes, dismissalState, splitDismissed, dismissedList, ageInfo, computeAlerts, lastFeed, nextSide, sleepStatus, last24h, weekSummary, wetTarget, dirtyTarget, FEEDS_PER_DAY, groupByDay, stashBags, growthSeries, DISCLAIMER, wakeWindow, weightChange, summarize } from './logic.js';
import { timerSec, timerActive } from './forms.js';
import { fmtClock } from './util.js';

const S = () => ctx.store, st = () => ctx.store.state;
export const APP = 'Snacktime';
export const VERSION = '1.3.0';

/* ----- shared bits ----- */
function meta(e, now) {
  const bits = [fmtTime(e.start)];
  if (e.type === 'sleep') bits.push(e.end ? fmtDur(e.end - e.start) : `asleep ${fmtDur(now - e.start)}`);
  if (e.type === 'feed' && e.data.kind === 'breast') { const t = (e.data.left_sec || 0) + (e.data.right_sec || 0) || e.data.total_sec || 0; if (t) bits.push(fmtDur(t * 1000)); }
  if (e.byName) bits.push(esc(e.byName));
  return bits.join(' · ');
}
export function item(e, now = Date.now(), withDay = false) {
  const d = e.data || {}; const sub = e.type === 'milestone' && d.text ? `<br><span class="m">${esc(d.text)}</span>` : '';
  return `<button class="item" data-act="edit-event" data-id="${e.id}"><span class="dot ${e.type}${e.type === 'diaper' ? ' ' + (diaperKind(e) || 'wet') : ''}">${iconFor(e)}</span><span class="grow"><span class="t">${esc(describe(e))}</span><br><span class="m">${withDay ? dayLabel(e.start, now) + ' · ' : ''}${meta(e, now)}</span>${sub}</span>${e.type === 'health' && d.kind === 'temp' && d.temp_f >= 100.4 ? '<span class="tag bad">fever</span>' : ''}</button>`;
}
const alertHtml = (a, forceOpen) => {
  const open = a.level === 'danger' || forceOpen || (ctx.ui.openAlerts || {})[a.id];
  const call = a.level === 'danger' ? (st().settings.pediPhone ? `<a class="call" href="tel:${esc(st().settings.pediPhone)}">📞 Call the pediatrician</a>` : '<span class="call">📞 Call the pediatrician now</span>') : '';
  const k = esc(a.key);
  return `<div class="alert ${a.level} ${open ? 'open' : ''}" data-alert="${a.id}" data-key="${k}"><button class="ahead" data-act="toggle-alert" data-id="${a.id}"><span class="ic">${a.level === 'danger' ? '🚨' : a.level === 'warn' ? '⚠️' : 'ℹ️'}</span><b class="grow">${esc(a.title)}</b>${a.level === 'danger' ? '' : `<span class="chev">${open ? '▴' : '▾'}</span>`}</button><button class="x" data-act="dismiss-alert" data-key="${k}" data-title="${esc(a.title)}" aria-label="Dismiss this alert">×</button>${open ? `<div class="abody"><p>${esc(a.body)}</p>${call}${a.forever ? `<button class="linkbtn" data-act="dismiss-forever" data-id="${a.id}" data-title="${esc(a.title)}">Don't show this kind of note again</button>` : ''}</div>` : ''}</div>`;
};
const dismissedLink = n => (n ? `<button class="linkbtn dismissed-link" data-act="goto" data-sub="dismissed">${n} dismissed alert${n === 1 ? '' : 's'} · show</button>` : '');
/** All current alerts split into visible / dismissed (dismissals are shared by both parents). */
export function alertState(now) {
  const h = st().household; if (!h) return { visible: [], dismissed: [] };
  return splitDismissed(computeAlerts(S().all(), { birth: h.birth_at, now }), S().all());
}
export function visibleAlerts(now) { return alertState(now).visible; }
export const vitdSettings = () => { const v = st().settings.vitd || {}; return { enabled: v.enabled !== false, time: v.time || '10:00' }; };
function vitdTile(now) {
  const v = vitaminDStatus(S().all(), vitdSettings(), now);
  return `<button class="tile vitdtile ${v.loggedToday ? 'done' : ''}" data-act="vitd" data-vitdtile><span class="e">☀️</span>Vitamin D<small data-vitd-status>${v.loggedToday ? '✓ Today · ' + fmtTime(v.last.start) : 'tap when given'}</small></button>`;
}
/** Home: "Vitamin D drops due" banner with a one-tap "Gave it" button. */
export function vitdBanner(now) {
  const v = vitaminDStatus(S().all(), vitdSettings(), now);
  if (!v.due) return '';
  const lastTxt = v.last ? `Last given ${dayLabel(v.last.start, now).toLowerCase() === 'yesterday' ? 'yesterday' : dayLabel(v.last.start, now)} ${fmtTime(v.last.start)}.` : 'None logged yet.';
  return `<div class="alert warn open vitdbanner" data-vitd-banner><div class="ahead"><span class="ic">☀️</span><b class="grow">Vitamin D drops due</b></div><div class="abody"><p>${esc(st().household.baby_name)} hasn't had today's Vitamin D drops yet. ${esc(lastTxt)}</p><button class="btn primary" data-act="vitd">✓ Gave it</button></div></div>`;
}
/** Home: a feed is due (3h after the start of the last feed by default). Has the Snooze button the notification opens to. */
export const DUE_WINDOW = 90 * MIN;          // stop nagging this long after the due time
export function dueCard(now) {
  const h = st().household; if (!h) return '';
  const d = feedDue(S().all(), h, now);
  if (!d || now < d.due || now > d.due + DUE_WINDOW) return '';
  const r = reminderText(S().all(), h, now), snz = h.snooze_enabled !== false;
  return `<div class="alert warn open duecard" data-due="1"><div class="ahead"><span class="ic">🍼</span><b class="grow">Feed due · ${fmtMinutes((now - d.feed.start) / MIN)} since the last feed started</b></div><div class="abody"><p>${esc(r.body)}</p>${snz ? `<button class="btn" data-act="snooze-feed">Snooze ${h.snooze_min || 15} min</button>` : ''}</div></div>`;
}
/** Home: warnings and dangers as cards; low-priority info notes collapse into one line. */
function homeAlerts(now) {
  const { visible, dismissed } = alertState(now);
  const dueShown = !!dueCard(now);      // the Feed due card says the same thing as the gentle 'N hours since the last feed' note
  const main = visible.filter(a => a.level !== 'info' && !(dueShown && a.id === 'feed-gap' && a.level === 'warn')), info = visible.filter(a => a.level === 'info');
  const openInfo = !!ctx.ui.infoOpen;
  let html = main.map(a => alertHtml(a)).join('');
  if (info.length) {
    html += `<div class="infoline" data-infoline><button class="grow" data-act="toggle-info" style="text-align:left;display:flex;gap:8px;align-items:center"><span>ℹ️</span><span class="grow">${info.length} note${info.length === 1 ? '' : 's'}: ${esc(info[0].title)}${info.length > 1 ? ' …' : ''}</span><span class="chev">${openInfo ? '▴' : '▾'}</span></button></div>`;
    if (openInfo) html += info.map(a => alertHtml(a, true)).join('');
  }
  return html + dismissedLink(dismissed.length);
}
const kpi = (n, label, bar) => `<div class="kpi"><div class="n">${n}</div><div class="l">${label}</div>${bar ? `<div class="bar"><i class="${bar.pct < 100 ? 'low' : ''}" style="width:${Math.min(100, bar.pct)}%"></i></div>` : ''}</div>`;
const header = (title, sub, extra = '') => `<div class="top"><div class="ttl"><h1>${title}</h1>${sub ? `<div class="sub">${sub}</div>` : ''}</div>${extra}</div>`;
const sub = (title, extra = '') => `<div class="top"><div class="ttl"><button class="back" data-act="back">‹ More</button><h1>${title}</h1></div>${extra}</div>`;

export function syncChip() {
  const sy = ctx.sync ? ctx.sync.status : { state: 'local', pending: 0 };
  const map = { local: 'This phone only', idle: 'Connecting', syncing: 'Syncing…', synced: 'Synced', offline: 'Offline', error: 'Sync issue' };
  const pend = st().mode === 'cloud' ? S().pending() : 0;
  return `<span class="chip ${sy.state}" data-act="goto-settings"><i></i>${map[sy.state] || sy.state}${pend ? ` · ${pend} waiting` : ''}</span>`;
}
const avatar = () => `<span class="avatar" data-act="goto-settings">${esc((st().user?.name || '?')[0].toUpperCase())}</span>`;

/* ----- HOME ----- */
export function homePage(now = Date.now()) {
  const h = st().household, events = S().all(), live = S().list(), age = ageInfo(h.birth_at, now);
  const lf = lastFeed(events, now), ns = nextSide(events, now), ss = sleepStatus(events, h.birth_at, now), s = last24h(events, now);
  const ld = live.find(e => e.type === 'diaper' && e.start <= now);
  const t = st().timers.feed, run = timerActive(t);
  const feedSub = t ? `<span data-tick="feedtimer">Timer ${fmtClock(timerSec(t, 'L', now) + timerSec(t, 'R', now))}</span>` : ns.side ? `Start ${ns.side === 'L' ? 'left' : 'right'}` : 'Tap to log';
  const [w0, w1] = ss.window;
  const sleepV = ss.sleeping ? `Asleep ${fmtDur(ss.sleepMs)}` : ss.awakeMs != null ? `Awake ${fmtDur(ss.awakeMs)}` : '—';
  const sleepS = ss.sleeping ? `since ${fmtTime(ss.since)}` : ss.state === 'over' ? `Past the usual ${w0}–${w1} min window: nap soon` : ss.state === 'soon' ? `Wake window ${w0}–${w1} min: wind down soon` : ss.state === 'ok' ? `Usual wake window ${w0}–${w1} min` : 'Log a sleep to see wake windows';
  const lastFeedDesc = lf ? (lf.data.kind === 'bottle' ? `${lf.data.oz} oz bottle` : 'breast') : '';
  const demoBanner = st().mode === 'demo' && !st().settings.demoBannerDismissed ? '<div class="demo row"><span class="grow">Demo mode: entries stay on this phone and are not shared.</span><button class="x" data-act="dismiss-demo" aria-label="Dismiss demo notice">×</button></div>' : '';
  return `${demoBanner}
  <div class="top"><div class="ttl"><h1>${esc(h.baby_name)}</h1><div class="sub">${age.label}</div></div>${syncChip()}${avatar()}</div>
  ${dueCard(now)}${vitdBanner(now)}${homeAlerts(now)}
  <div class="grid3" style="margin-bottom:12px">
    <div class="stat feed"><div class="k">Last feed</div><div class="v">${lf ? fmtAgo(lf.start, now) : '—'}</div><div class="s">${lf ? lastFeedDesc + ' · ' : ''}${ns.side ? 'next: ' + (ns.side === 'L' ? 'Left' : 'Right') : 'next: either'}</div></div>
    <div class="stat diaper"><div class="k">Diaper</div><div class="v">${ld ? fmtAgo(ld.start, now) : '—'}</div><div class="s">24h: ${s.diapers.wet} wet · ${s.diapers.dirty} dirty</div></div>
    <div class="stat sleep"><div class="k">Sleep</div><div class="v" data-tick="sleepv">${sleepV}</div><div class="s">${sleepS}</div></div>
  </div>
  <div class="grid2" style="margin-bottom:10px">
    <button class="big feed" data-act="feed-open"><span class="e">🍼</span>Feed<small>${feedSub}</small></button>
    <button class="big sleep ${ss.sleeping ? 'on' : ''}" data-act="sleep-toggle"><span class="e">😴</span>${ss.sleeping ? 'Wake up' : 'Sleep'}<small>${ss.sleeping ? `<span data-tick="sleepbtn">${fmtDur(ss.sleepMs)}</span> · tap when she wakes` : 'tap to start'}</small></button>
  </div>
  <div class="grid3" style="margin-bottom:10px">
    <button class="big wet" data-act="diaper-quick" data-kind="wet"><span class="e">💧</span>Wet</button>
    <button class="big dirty" data-act="diaper-quick" data-kind="dirty"><span class="e">💩</span>Dirty</button>
    <button class="big both" data-act="diaper-quick" data-kind="both"><span class="e">💧💩</span>Both</button>
  </div>
  <div class="grid4">
    <button class="tile" data-act="open-form" data-type="pump"><span class="e">🥛</span>Pump</button>
    <button class="tile" data-act="open-form" data-type="health"><span class="e">🌡️</span>Temp / meds</button>
    <button class="tile" data-act="open-form" data-type="milestone"><span class="e">📝</span>Note / photo</button>
    ${vitdTile(now)}
  </div>
  <div class="sec">Today at a glance · last 24 hours</div>
  <div class="card"><div class="kpis">
    ${kpi(s.feeds.count, `feeds (usually ${FEEDS_PER_DAY.min}–${FEEDS_PER_DAY.max})`)}${kpi(`${s.diapers.wet}<span class="muted" style="font-size:16px"> / ${wetTarget(age.dayOfLife)}+</span>`, 'wet diapers', { pct: s.diapers.wet / wetTarget(age.dayOfLife) * 100 })}
    ${kpi(`${s.diapers.dirty}<span class="muted" style="font-size:16px"> / ${dirtyTarget(age.dayOfLife)}+</span>`, 'dirty diapers', { pct: s.diapers.dirty / dirtyTarget(age.dayOfLife) * 100 })}${kpi(fmtDur(s.sleep.totalMs) || '0m', 'sleep')}
  </div></div>
  ${recentSection(live, now)}
  <p class="foot">${DISCLAIMER}</p>`;
}

/* Home RECENT: filter pills + the newest entries. The full list is sorted (store.list) and filtered BEFORE it is cut to the recent count,
   so "Diapers" shows the most recent diapers, not just the diapers that happened to be among the newest entries overall. */
export const RECENT_COUNT = 6;
const RECENT_FILTERS = [['all', 'All'], ['feed', 'Feeds'], ['diaper', 'Diapers'], ['sleep', 'Sleeps']];
export function recentEntries(list, filter = 'all', n = RECENT_COUNT) {
  return list.filter(e => filter === 'all' || e.type === filter).slice().sort(byStartDesc).slice(0, n);
}
function recentSection(live, now) {
  const f = ctx.ui.recentFilter || 'all', rows = recentEntries(live, f);
  const label = { feed: 'feeds', diaper: 'diapers', sleep: 'sleeps' }[f];
  return `<div class="secrow"><div class="sec">Recent</div><div class="filters recentfilters" role="group" aria-label="Filter recent entries">${RECENT_FILTERS.map(([k, l]) => `<button class="${k === f ? 'on' : ''}" data-act="recent-filter" data-f="${k}" aria-pressed="${k === f}">${l}</button>`).join('')}</div></div>
  <div class="card list" data-recent="${f}">${rows.map(e => item(e, now, startOfDay(e.start) !== startOfDay(now))).join('') || `<div class="hold">${label ? `No ${label} logged yet.` : 'Nothing logged yet. Tap a big button to start.'}</div>`}</div>`;
}

/* ----- TIMELINE ----- */
const FILTERS = [['all', 'All'], ['feed', 'Feeds'], ['diaper', 'Diapers'], ['sleep', 'Sleep'], ['health', 'Health'], ['other', 'Other']];
export function timelinePage(now = Date.now()) {
  const f = ctx.ui.filter, h = st().household;
  const pick = e => f === 'all' || (f === 'other' ? !['feed', 'diaper', 'sleep', 'health'].includes(e.type) : e.type === f);
  const all = S().list(), shown = all.filter(pick), limited = shown.slice(0, ctx.ui.limit);
  const groups = groupByDay(limited, now);
  return `${header('Timeline', `${shown.length} entr${shown.length === 1 ? 'y' : 'ies'}`, syncChip())}
  <div class="filters">${FILTERS.map(([k, l]) => `<button class="${k === f ? 'on' : ''}" data-act="filter" data-f="${k}">${l}</button>`).join('')}</div>
  ${groups.map(g => { const sm = summarize(S().all(), g.day, g.day + DAY - 1, now); return `<div class="daylabel"><span>${g.label}</span><span>${sm.feeds.count} feeds · ${sm.diapers.wet}💧 ${sm.diapers.dirty}💩</span></div><div class="card list" style="padding:4px 16px">${g.items.map(e => item(e, now)).join('')}</div>`; }).join('') || '<div class="hold">No entries yet.</div>'}
  ${shown.length > limited.length ? '<button class="btn block" data-act="more-rows">Show older entries</button>' : ''}`;
}

/* ----- SUMMARY ----- */
export function summaryPage(now = Date.now()) {
  const h = st().household, events = S().all(), age = ageInfo(h.birth_at, now), s = last24h(events, now), _alerts = alertState(now), alerts = _alerts.visible;
  const wt = wetTarget(age.dayOfLife), dt = dirtyTarget(age.dayOfLife), wk = weekSummary(events, now);
  const by = {}; S().list().filter(e => now - e.start <= DAY && e.start <= now && ['feed', 'diaper', 'sleep', 'pump', 'health'].includes(e.type)).forEach(e => { const n = e.byName || 'Unknown'; by[n] = (by[n] || 0) + 1; });
  const bars = (key, fmt, cls) => { const vals = wk.map(d => key(d)), max = Math.max(1, ...vals); return `<div class="bars ${cls}">${wk.map((d, i) => `<div class="b"><em>${fmt(vals[i])}</em><i style="height:${Math.max(3, vals[i] / max * 78)}px"></i><span>${i === 6 ? 'Today' : d.label.split(',')[0].slice(0, 3)}</span></div>`).join('')}</div>`; };
  return `${header('Summary', `Last 24 hours · day ${age.dayOfLife} of life`, syncChip())}
  ${alerts.length ? alerts.map(a => alertHtml(a, true)).join('') : '<div class="alert info" data-alert="none"><div class="ahead"><span class="ic">✅</span><b class="grow">No alerts right now</b></div><div class="abody"><p>Wet diapers, feeds and temperatures all look on track.</p></div></div>'}
  ${dismissedLink(_alerts.dismissed.length)}
  <div class="card"><h3>Last 24 hours</h3><div class="kpis" data-summary24>
    ${kpi(s.feeds.count, `feeds · ${s.feeds.breast} breast, ${s.feeds.bottle} bottle`)}
    ${kpi(s.feeds.breastSec ? fmtDur(s.feeds.breastSec * 1000) : '0m', 'time at the breast')}
    ${kpi(`${s.diapers.wet}<span class="muted" style="font-size:16px"> / ${wt}+</span>`, 'wet diapers', { pct: s.diapers.wet / wt * 100 })}
    ${kpi(`${s.diapers.dirty}<span class="muted" style="font-size:16px"> / ${dt}+</span>`, 'dirty diapers', { pct: s.diapers.dirty / dt * 100 })}
    ${kpi(fmtDur(s.sleep.totalMs) || '0m', `sleep · ${s.sleep.count} stretch${s.sleep.count === 1 ? '' : 'es'}`)}
    ${kpi(s.feeds.bottleOz ? s.feeds.bottleOz + ' oz' : s.pump.oz ? s.pump.oz + ' oz' : '0', s.feeds.bottleOz ? 'bottle milk/formula' : 'pumped')}
  </div>
  ${Object.keys(by).length ? `<p class="small muted" style="margin-top:10px">Logged by ${Object.entries(by).map(([n, c]) => `${esc(n)} (${c})`).join(' · ')}</p>` : ''}</div>
  <div class="card"><h3>Feeds per day · last 7 days</h3>${bars(d => d.feeds.count, v => v, '')}</div>
  <div class="card"><h3>Diapers per day</h3>${bars(d => d.diapers.total, v => v, 'd')}</div>
  <div class="card"><h3>Sleep hours per day</h3>${bars(d => round1(d.sleep.totalMs / HOUR), v => v, 's')}</div>
  <div class="card"><h3>Targets for day ${age.dayOfLife}</h3><p class="small">Wet diapers: ${wt}+ a day · Dirty: ${dt}+ a day · Feeds: ${FEEDS_PER_DAY.min}–${FEEDS_PER_DAY.max} a day · Wake window: ${wakeWindow(age.days).join('–')} min.</p></div>
  <p class="foot">${DISCLAIMER}</p>`;
}

/* ----- MORE ----- */
export function morePage() {
  const links = [['growth', '📏', 'Growth', 'Weight, length, head'], ['pump', '🥛', 'Pumping & milk', 'Milk stash and sessions'], ['health', '🌡️', 'Health & meds', 'Temps, vitamin D, symptoms'], ['doctor', '🩺', 'Doctor visits', 'Visits, vaccines, questions'], ['milestones', '⭐', 'Milestones & notes', 'Photos and memories'], ['settings', '⚙️', 'Settings', 'Share, theme, import']];
  return `${header('More', '', syncChip())}<div class="card list">${links.map(([k, e, t, m]) => `<button class="item" data-act="goto" data-sub="${k}"><span class="dot milestone" style="background:var(--surface2)">${e}</span><span class="grow"><span class="t">${t}</span><br><span class="m">${m}</span></span><span class="muted">›</span></button>`).join('')}</div><p class="foot">${DISCLAIMER}</p>`;
}

/* ----- growth ----- */
function chart(points, unitFmt, label) {
  if (!points.length) return '';
  const W = 330, H = 150, P = { l: 38, r: 10, t: 12, b: 24 };
  const xs = points.map(p => p.x), ys = points.map(p => p.y); let x0 = Math.min(...xs), x1 = Math.max(...xs); if (x1 === x0) { x0 -= DAY; x1 += DAY; }
  let y0 = Math.min(...ys), y1 = Math.max(...ys); const pad = (y1 - y0) * .2 || y1 * .1 || 1; y0 -= pad; y1 += pad;
  const X = x => P.l + (x - x0) / (x1 - x0) * (W - P.l - P.r), Y = y => H - P.b - (y - y0) / (y1 - y0) * (H - P.t - P.b);
  const grid = [0, 1, 2].map(i => { const y = y0 + (y1 - y0) * i / 2; return `<line class="grid" x1="${P.l}" x2="${W - P.r}" y1="${Y(y)}" y2="${Y(y)}"/><text x="2" y="${Y(y) + 4}">${unitFmt(y)}</text>`; }).join('');
  const line = points.length > 1 ? `<polyline class="ln" points="${points.map(p => `${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join(' ')}"/>` : '';
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${label}">${grid}${line}${points.map(p => `<circle class="pt" cx="${X(p.x).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="4.5"/>`).join('')}<text x="${P.l}" y="${H - 6}">${fmtDateShort(points[0].x)}</text><text x="${W - P.r}" y="${H - 6}" text-anchor="end">${fmtDateShort(points[points.length - 1].x)}</text></svg>`;
}
export function growthPage() {
  const g = growthSeries(S().all()), birth = st().household.birth_at, wc = weightChange(S().all(), birth);
  const last = g[g.length - 1];
  return `${sub('Growth', '<button class="btn primary sm" data-act="open-form" data-type="growth">+ Add</button>')}
  ${last ? `<div class="card"><h3>Latest · ${fmtDateShort(last.t)}</h3><div class="kpis">${kpi(last.weight_oz ? fmtWeight(last.weight_oz) : '—', 'weight')}${kpi(last.length_in ? last.length_in + ' in' : '—', 'length')}${kpi(last.head_in ? last.head_in + ' in' : '—', 'head')}${wc ? kpi((wc.pct > 0 ? '+' : '') + wc.pct + '%', 'weight vs birth') : ''}</div></div>` : '<div class="card hold">No measurements yet. Add birth or checkup numbers.</div>'}
  ${g.filter(x => x.weight_oz).length ? `<div class="card"><h3>Weight (lb)</h3>${chart(g.filter(x => x.weight_oz).map(x => ({ x: x.t, y: x.weight_oz })), v => round1(v / 16) + '', 'Weight chart')}</div>` : ''}
  ${g.filter(x => x.length_in).length ? `<div class="card"><h3>Length (in)</h3>${chart(g.filter(x => x.length_in).map(x => ({ x: x.t, y: x.length_in })), v => round1(v) + '', 'Length chart')}</div>` : ''}
  ${g.filter(x => x.head_in).length ? `<div class="card"><h3>Head (in)</h3>${chart(g.filter(x => x.head_in).map(x => ({ x: x.t, y: x.head_in })), v => round1(v) + '', 'Head chart')}</div>` : ''}
  <div class="card list">${ofType(S().all(), 'growth').sort(byStartDesc).map(e => item(e)).join('')}</div>
  <p class="foot">Newborns often lose up to 7–10% of birth weight in the first days and are usually back to birth weight by 2 weeks.</p>`;
}

/* ----- pumping & stash ----- */
export function pumpPage(now = Date.now()) {
  const bags = stashBags(S().all(), now), total = round1(bags.reduce((s, b) => s + b.remaining, 0));
  const exp = b => (b.msLeft <= 0 ? 'expired' : 'expires in ' + fmtDur(b.msLeft));
  const pumps = ofType(S().all(), 'pump').sort(byStartDesc), today = pumps.filter(p => p.start >= startOfDay(now)).reduce((s, p) => s + (+p.data.left_oz || 0) + (+p.data.right_oz || 0), 0);
  return `${sub('Pumping & milk')}
  <div class="grid2" style="margin-bottom:12px"><button class="btn primary" data-act="open-form" data-type="pump">🥛 Log pumping</button><button class="btn" data-act="open-form" data-type="stash">🧊 Add milk bag</button></div>
  <div class="card"><h3>Milk stash · ${total} oz</h3><div class="list">${bags.map((b, i) => `<button class="item" data-act="edit-event" data-id="${b.id}"><span class="dot stash">🧊</span><span class="grow"><span class="t">${b.remaining} oz${b.remaining < b.oz ? ` of ${b.oz}` : ''} · ${b.where}</span><br><span class="m">Pumped ${dayLabel(b.pumped, now)} ${fmtTime(b.pumped)} · ${exp(b)}</span></span>${b.status === 'expired' ? '<span class="tag bad">discard</span>' : i === 0 ? '<span class="tag soon">use first</span>' : b.status === 'soon' ? '<span class="tag soon">soon</span>' : ''}</button>`).join('') || '<div class="hold">No milk bags yet.</div>'}</div>
  <p class="small muted" style="margin-top:8px">Use the oldest bag first (list is in use-first order). Fresh milk: 4 hours at room temp, 4 days in the fridge, about 6 months in the freezer (CDC guidance). Log a breast milk bottle and tick "take from stash" to deduct automatically.</p></div>
  <div class="card"><h3>Pumping · ${round1(today)} oz today</h3><div class="list">${pumps.slice(0, 12).map(e => item(e, now, true)).join('') || '<div class="hold">No pumping logged yet.</div>'}</div></div>`;
}

/* ----- health ----- */
export function healthPage(now = Date.now()) {
  const ev = ofType(S().all(), 'health').sort(byStartDesc);
  return `${sub('Health & meds')}
  <div class="grid2" style="margin-bottom:10px"><button class="big feed" style="background:var(--c-health);min-height:70px" data-act="open-form" data-type="health" data-kind="temp"><span class="e">🌡️</span>Temperature</button><button class="big feed" style="background:var(--c-growth);min-height:70px" data-act="vitd"><span class="e">☀️</span>Vitamin D<small>one tap · 400 IU</small></button></div>
  <div class="grid2" style="margin-bottom:10px"><button class="tile" data-act="open-form" data-type="health" data-kind="med">💊 Medicine</button><button class="tile" data-act="open-form" data-type="health" data-kind="symptom">Symptom</button></div>
  <p class="small muted" style="margin:6px 2px 0">Call your pediatrician right away for a temperature of 100.4°F (38°C) or higher in a baby this young.</p>
  <div class="sec">History</div><div class="card list">${ev.slice(0, 60).map(e => item(e, now, true)).join('') || '<div class="hold">No temps, medicines or symptoms yet.</div>'}</div>`;
}

/* ----- doctor ----- */
export function doctorPage(now = Date.now()) {
  const qs = ofType(S().all(), 'question').sort(byStartDesc), open = qs.filter(q => !q.data.done), done = qs.filter(q => q.data.done), visits = ofType(S().all(), 'visit').sort(byStartDesc);
  const nextV = visits.map(v => v.data.next).filter(n => n && n > now).sort()[0];
  return `${sub('Doctor visits')}
  ${nextV && !dismissalState(S().all()).has(`visit:${nextV}`) ? `<div class="alert info" data-alert="next-visit"><button class="ahead"><span class="ic">📅</span><b class="grow">Next visit ${dayLabel(nextV, now)}</b></button><button class="x" data-act="dismiss-alert" data-key="visit:${nextV}" data-title="Next doctor visit" aria-label="Dismiss">×</button></div>` : ''}
  <div class="card"><h3>Questions for the next visit</h3><div class="list">${open.map(q => `<div class="item"><button class="dot question" style="background:var(--surface2)" data-act="q-toggle" data-id="${q.id}" aria-label="Mark asked">○</button><button class="grow" style="text-align:left" data-act="edit-event" data-id="${q.id}"><span class="t">${esc(q.data.text)}</span><br><span class="m">${esc(q.byName || '')}</span></button></div>`).join('') || '<div class="hold" style="padding:10px">Jot questions here as they come up.</div>'}</div>
  <button class="btn block" style="margin-top:8px" data-act="open-form" data-type="question">+ Add a question</button>${done.length ? `<p class="small muted" style="margin-top:10px">Asked: ${done.slice(0, 5).map(q => esc(q.data.text)).join(' · ')}</p>` : ''}</div>
  <div class="row" style="margin:4px 0 8px"><div class="sec grow" style="margin:0">Visits</div><button class="btn primary sm" data-act="open-form" data-type="visit">+ Add visit</button></div>
  ${visits.map(v => `<button class="card item" style="display:block;width:100%;text-align:left" data-act="edit-event" data-id="${v.id}"><b>${esc(v.data.title || 'Visit')}</b> <span class="muted small">· ${dayLabel(v.start, now)}</span>${v.data.vaccines ? `<div><span class="tag">Vaccines</span> ${esc(v.data.vaccines)}</div>` : ''}${v.data.notes ? `<p class="small" style="margin-top:6px">${esc(v.data.notes)}</p>` : ''}</button>`).join('') || '<div class="card hold">No visits logged yet.</div>'}`;
}

/* ----- milestones ----- */
export function milestonesPage(now = Date.now()) {
  const ev = S().list().filter(e => e.type === 'milestone' || e.type === 'note');
  return `${sub('Milestones & notes', '<button class="btn primary sm" data-act="open-form" data-type="milestone">+ Add</button>')}
  ${ev.map(e => `<button class="card" style="display:block;width:100%;text-align:left" data-act="edit-event" data-id="${e.id}"><div class="row"><span class="dot ${e.type}">${iconFor(e)}</span><div class="grow"><b>${esc(e.type === 'note' ? 'Note' : e.data.title)}</b><div class="m small muted">${dayLabel(e.start, now)} · ${fmtTime(e.start)}${e.byName ? ' · ' + esc(e.byName) : ''}</div></div></div>${e.data.text ? `<p style="margin-top:8px">${esc(e.data.text)}</p>` : ''}${e.data.photo ? `<img class="ph" alt="" data-photo="${esc(e.data.photo)}">` : ''}${e.data.photo_data ? `<img class="ph" alt="" src="${e.data.photo_data}">` : ''}</button>`).join('') || '<div class="card hold">First smile, first bath, first outing... add them here.</div>'}`;
}

/* ----- settings ----- */
function alertsSettings(s) {
  const list = dismissedList(computeAlerts(S().all(), { birth: s.household.birth_at, now: Date.now() }), S().all());
  return `<div class="card"><h3>Alerts</h3><p class="small muted">${list.length ? `${list.length} dismissed alert${list.length === 1 ? '' : 's'}. Restore one to see it again (both parents see the change).` : 'No dismissed alerts. Tap the × on an alert to clear it.'}</p><button class="btn block" style="margin-top:8px" data-act="goto" data-sub="dismissed">Show dismissed alerts${list.length ? ` (${list.length})` : ''}</button></div>`;
}
export function dismissedPage(now = Date.now()) {
  const list = dismissedList(computeAlerts(S().all(), { birth: st().household.birth_at, now }), S().all());
  return `${sub('Dismissed alerts')}
  <div class="card list">${list.map(d => `<div class="item"><span class="grow"><span class="t">${esc(d.title)}</span><br><span class="m">${d.forever ? 'Turned off for good · ' : ''}${d.by ? 'Dismissed by ' + esc(d.by) + ' · ' : ''}${d.at ? fmtDateShort(d.at) + ' ' + fmtTime(d.at) : ''}${d.current ? '' : ' · no longer active'}</span></span><button class="btn sm" data-act="restore-alert" data-key="${esc(d.key)}">Restore</button></div>`).join('') || '<div class="hold">Nothing dismissed.</div>'}</div>
  ${list.length > 1 ? '<button class="btn block" data-act="restore-all-alerts">Restore all</button>' : ''}
  <p class="small muted" style="margin:8px 2px">A dismissed alert comes back on its own if something new triggers it, like a new high temperature, a longer gap between feeds, or a new day with too few wet diapers.</p>`;
}
function vitdSettingsCard() {
  const v = vitdSettings();
  return `<div class="card" data-vitd-settings><h3>Vitamin D reminder</h3>
    <label class="f row"><input type="checkbox" data-set="vitdon" style="width:24px;height:24px" ${v.enabled ? 'checked' : ''}><span style="margin:0;font-size:14px;color:var(--text)">Remind us about daily Vitamin D drops</span></label>
    <label class="f"><span>Remind at</span><input type="time" data-set="vitdtime" value="${esc(v.time)}" ${v.enabled ? '' : 'disabled'}></label>
    <p class="small muted">Default ${fmtHM('10:00')}. The reminder shows on Home until today's drops are logged, and never before this time or after they've been given today. This setting is kept on this phone, so each parent sets it on their own phone.</p></div>`;
}
function reminderSettings(s, h) {
  const cloud = s.mode === 'cloud', p = ctx.ui.push || {}, iv = h.feed_interval_min || 180, snz = h.snooze_enabled !== false;
  const opts = [...new Set([90, 120, 150, 165, 180, 195, 210, 240, iv])].sort((a, b) => a - b);
  const label = m => (m % 60 === 0 ? `${m / 60} hour${m === 60 ? '' : 's'}` : fmtMinutes(m));
  let push = '';
  if (cloud) {
    const env = p.env || {};
    if (!p.loaded) push = '<p class="small muted">Checking notification status…</p>';
    else if (env.reason === 'ios-install') push = '<p class="small">To get reminders on an iPhone, add ' + APP + ' to your Home Screen first: tap Share, then <b>Add to Home Screen</b>, and open it from the new icon. Then come back here. (Needs iOS 16.4 or newer.)</p>';
    else if (env.reason === 'unsupported') push = '<p class="small muted">This browser can\'t receive push notifications.</p>';
    else if (p.perm === 'denied') push = '<p class="small err">Notifications are blocked for ' + APP + '. On iPhone: Settings → Notifications → ' + APP + ' → Allow Notifications. Then come back and tap the button.</p>';
    else if (p.on) push = '<div class="okmsg" data-push-on>✓ Notifications are on for this phone</div><div class="grid2" style="margin-top:8px"><button class="btn" data-act="push-test">Send a test</button><button class="btn" data-act="push-off">Turn off</button></div>';
    else push = '<button class="btn primary block" data-act="push-on">🔔 Turn on notifications on this phone</button>';
    if (p.msg) push += `<p class="small ${p.msgErr ? 'err' : 'muted'}" style="margin-top:8px">${esc(p.msg)}</p>`;
    if ((p.status || []).length) push += `<p class="small muted" style="margin-top:10px" data-push-status>${p.status.map(m => `${esc(m.display_name)}: ${m.devices ? `on (${m.devices} device${m.devices === 1 ? '' : 's'})` : 'not on yet'}`).join(' · ')}</p>`;
  } else push = '<p class="small muted">Push notifications need a signed-in account. In demo mode you still get the Feed due card on the home screen.</p>';
  return `<div class="card" data-reminders><h3>Feed reminders</h3>
    <p class="small muted">${esc(h.baby_name)} is due for a feed this long after the <b>start</b> of her last feed. Everyone with notifications on gets one reminder, and logging a feed moves it.</p>
    <label class="f"><span>Remind me every</span><select data-set="feedint">${opts.map(m => `<option value="${m}" ${m === iv ? 'selected' : ''}>${label(m)}</option>`).join('')}</select></label>
    <label class="f row"><input type="checkbox" data-set="snoozeon" style="width:24px;height:24px" ${snz ? 'checked' : ''}><span style="margin:0;font-size:14px;color:var(--text)">Show a "Snooze ${h.snooze_min || 15} min" button when a feed is due</span></label>
    ${push}</div>`;
}
export function settingsPage() {
  const s = st(), h = s.household, cloud = s.mode === 'cloud', th = s.settings.theme;
  const members = s.members.length ? s.members : [{ display_name: s.user?.name || 'You' }];
  return `${sub('Settings')}
  <div class="card"><h3>Baby</h3>
    <label class="f"><span>Name</span><input type="text" data-set="babyname" value="${esc(h.baby_name)}"></label>
    <label class="f"><span>Born</span><input type="datetime-local" data-set="birth" value="${h.birth_at ? toLocalInput(h.birth_at) : ''}"></label></div>
  <div class="card"><h3>Sharing</h3>
    ${cloud ? `<p class="small muted">Give this code to your partner. They create an account, choose "Join with a code" and enter it.</p>
    <div class="bignum" style="letter-spacing:3px;font-size:30px" data-invite>${esc((h.invite_code || '').replace(/(.{5})(.{5})/, '$1-$2'))}</div>
    <div class="grid2"><button class="btn" data-act="copy-invite">Copy code</button><button class="btn" data-act="share-invite">Share…</button></div>
    <p class="small muted" style="margin-top:10px">In this household: ${members.map(m => esc(m.display_name)).join(', ')}</p>
    <button class="btn block" style="margin-top:10px" data-act="toggle-invites">${h.join_open ? '🔒 Lock invites (after everyone has joined)' : '🔓 Invites are locked · tap to reopen'}</button>`
      : `<p class="small muted">Demo mode: this phone only. To share live with a partner, add your Supabase URL and key in config.js. Then each parent signs in on their own phone.</p>
    ${(s.settings.demoNames || []).length > 1 ? `<div class="seg" style="margin-top:10px">${s.settings.demoNames.map(n => `<button data-act="demo-user" data-name="${esc(n)}" class="${s.user?.name === n ? 'on' : ''}">I'm ${esc(n)}</button>`).join('')}</div><p class="small muted">(Demo only: switch who is logging, to test "logged by".)</p>` : ''}`}</div>
  <div class="card"><h3>Pediatrician</h3><label class="f"><span>Phone number (so alerts can dial it)</span><input type="tel" data-set="pedi" value="${esc(s.settings.pediPhone || '')}" placeholder="(208) 555-0123"></label></div>
  ${alertsSettings(s)}
  ${reminderSettings(s, h)}
  ${vitdSettingsCard()}
  <div class="card"><h3>Display</h3><div class="seg" data-theme-seg>${[['night', 'Night'], ['red', 'Dim red']].map(([k, l]) => `<button data-act="theme" data-t="${k}" class="${(th === 'red' ? 'red' : 'night') === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <p class="small muted">${APP} is always dark, which is easy on the eyes at night. Dim red keeps your eyes adjusted for 3 AM feeds.</p></div>
  <div class="card"><h3>Data</h3>
    <label class="f"><span>Import a CSV log (timestamp_mt, type, details, logged_by, notes)</span><input type="file" id="csvfile" accept=".csv,text/csv"></label>
    <label class="f row"><input type="checkbox" id="csvexpand" style="width:24px;height:24px"><span style="margin:0;font-size:14px;color:var(--text)">Also create untimed diaper entries from "N wet / N dirty" summary rows</span></label>
    <div id="csvresult">${ctx.ui.csvResult || ''}</div>
    <div class="grid2" style="margin-top:8px"><button class="btn" data-act="export-backup">Save backup</button><label class="btn" style="cursor:pointer">Restore<input type="file" id="bkfile" accept=".json,application/json" hidden></label></div></div>
  <div class="card"><h3>Account & sync</h3>
    <p class="small">${cloud ? `Signed in as <b>${esc(s.user?.email || '')}</b> (${esc(s.user?.name || '')})` : 'Not signed in (demo mode)'}</p>
    <p class="small muted" data-syncmsg>${ctx.sync ? esc(ctx.sync.status.state) + (ctx.sync.status.msg ? ': ' + esc(ctx.sync.status.msg) : '') : 'local only'} · ${S().pending()} waiting to sync</p>
    <div class="grid2" style="margin-top:8px">${cloud ? '<button class="btn" data-act="sync-now">Sync now</button><button class="btn danger" data-act="sign-out">Sign out</button>' : '<button class="btn danger" data-act="reset-demo">Erase demo data</button>'}</div></div>
  <p class="foot">${APP} v${VERSION} · ${DISCLAIMER}</p>`;
}
