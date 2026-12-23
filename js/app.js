// Snacktime — boot, screens (auth / setup / onboarding), actions and the render loop.
import { ctx, openSheet, closeSheet, toast, sheet, val, field, seg, wireSegs, applyWhen } from './ui.js';
import { Store, KEY, DEMO_KEY } from './store.js';
import { Sync } from './sync.js';
import { SupabaseRemote } from './remote-supabase.js';
import { makeEvent, describe } from './model.js';
import { esc, toLocalInput, fromLocalInput, fmtClock, fmtDur, HOUR, uid } from './util.js';
import { openForm, saveForm, deleteEvent, timerToggle, autoEndSleep, autoEndSleepForTimer, timerSec, timerActive, refreshTimerWidget, parentNames } from './forms.js';
import { dismissedPage, homePage, timelinePage, summaryPage, morePage, growthPage, pumpPage, healthPage, doctorPage, milestonesPage, settingsPage, APP, VERSION } from './pages.js';
import { importCsvText } from './importer.js';
import { dismissalState, foreverKey, feedDue, vitaminDStatus } from './logic.js';
import { vitdSettings } from './pages.js';
import { pushEnv, enablePush, disablePush, syncPush, currentSub } from './push.js';
import { hashId } from './util.js';

/* ----- alert dismissals: hidden 'note' entries, so they queue offline and sync to the other parent like any entry ----- */
function setDismissed(key, on, emit = true) {
  const id = hashId('dismiss|' + key), prev = store.get(id);
  const ev = prev ? { ...prev, deleted: false, data: { ...prev.data, dismissed: on } } : makeEvent('note', { id, data: { dismiss: true, key, dismissed: on } });
  if (emit) store.upsert(ev); else { const now = Date.now(); store.state.events[id] = { ...ev, hid: ev.hid || store.state.household?.id || null, by: ev.by || store.state.user?.id || null, byName: ev.byName || store.state.user?.name || null, updatedAt: now }; store.state.dirty[id] = true; }
}
function dismissAlert(key, title, forever) {
  const id = hashId('dismiss|' + key), prev = store.get(id);
  const ev = prev ? { ...prev, deleted: false, data: { ...prev.data, dismissed: true, title } } : makeEvent('note', { id, data: { dismiss: true, key, dismissed: true, title, forever: forever || undefined } });
  store.upsert(ev); ctx.sync.sync();
  toast(forever ? "Won't show this kind of note again" : 'Alert dismissed', () => { setDismissed(key, false); ctx.sync.sync(); });
}

const cfg = window.ISLA_CONFIG || {};
// ?demo=1 forces local demo mode (used for screenshots/tests) even when Supabase is configured; it uses the separate demo storage.
const forceDemo = new URLSearchParams(location.search).get('demo') === '1';
const cloud = !forceDemo && !!(cfg.supabaseUrl && cfg.supabaseAnonKey);
const store = new Store(localStorage, cloud ? KEY : DEMO_KEY);
store.state.mode = cloud ? 'cloud' : 'demo';
ctx.store = store;
let remote = null;
if (cloud) { try { remote = new SupabaseRemote(cfg); } catch (e) { console.error(e); } }
ctx.remote = remote;
ctx.sync = new Sync(store, remote);
window.__isla = { store, ctx };

const ui = ctx.ui; ui.screen = 'boot'; ui.authMode = 'signin'; ui.msg = ''; ui.setupMode = 'create';
const $app = document.getElementById('app');
const st = () => store.state;

/* ---------- theme ---------- */
export function resolveTheme(t) { return t === 'red' ? 'red' : 'night'; }   // always dark: Night, or the optional Dim red
function applyTheme() {
  const t = resolveTheme(st().settings.theme);
  if (document.documentElement.getAttribute('data-theme') !== t) document.documentElement.setAttribute('data-theme', t);
  const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = { night: '#0d0e13', red: '#060000' }[t];
}

/* ---------- screens ---------- */
const TABS = [['home', '🏠', 'Home'], ['timeline', '🕒', 'Timeline'], ['summary', '📊', 'Summary'], ['more', '☰', 'More']];
const SUBS = { growth: growthPage, pump: pumpPage, health: healthPage, doctor: doctorPage, milestones: milestonesPage, settings: settingsPage, dismissed: dismissedPage };

function authScreen() {
  const up = ui.authMode === 'signup';
  return `<div class="shell"><div class="authbox"><h1>🌙 ${APP}</h1><p class="lead">A shared newborn log for two parents.</p>
  <div class="seg"><button data-act="auth-mode" data-m="signin" class="${up ? '' : 'on'}">Sign in</button><button data-act="auth-mode" data-m="signup" class="${up ? 'on' : ''}">Create account</button></div>
  <form id="authform" autocomplete="on">
    ${up ? field('Your first name', '<input type="text" id="a-name" autocomplete="given-name" autocapitalize="words" placeholder="e.g. Jake">') : ''}
    ${field('Email', '<input type="email" id="a-email" autocomplete="email" inputmode="email" autocapitalize="off" autocorrect="off">')}
    ${field('Password', `<input type="password" id="a-pass" autocomplete="${up ? 'new-password' : 'current-password'}" placeholder="${up ? 'At least 8 characters' : ''}">`)}
    ${ui.msg ? `<div class="${ui.msgOk ? 'okmsg' : 'err'}">${esc(ui.msg)}</div>` : ''}
    <button class="btn primary block" style="min-height:56px;font-size:18px" type="submit" data-act="auth-submit">${up ? 'Create account' : 'Sign in'}</button></form>
  <p class="foot">You stay signed in on this phone. Entries are shared only with the people in your household.</p></div></div>`;
}
function setupScreen() {
  const join = ui.setupMode === 'join', u = st().user || {};
  return `<div class="shell"><div class="authbox"><h1>Welcome${u.name ? ', ' + esc(u.name) : ''}</h1><p class="lead">Set up your baby's log, or join your partner's.</p>
  <div class="seg"><button data-act="setup-mode" data-m="create" class="${join ? '' : 'on'}">Start a log</button><button data-act="setup-mode" data-m="join" class="${join ? 'on' : ''}">Join with a code</button></div>
  <form id="setupform">
  ${field('Your first name', `<input type="text" id="s-me" autocapitalize="words" value="${esc(u.name || '')}">`)}
  ${join ? field('Invite code', '<input type="text" id="s-code" autocapitalize="characters" autocorrect="off" placeholder="XXXXX-XXXXX" style="letter-spacing:2px;text-transform:uppercase">')
        : field("Baby's name", '<input type="text" id="s-baby" autocapitalize="words">') + field('Born', `<input type="datetime-local" id="s-birth" value="">`)}
  ${ui.msg ? `<div class="err">${esc(ui.msg)}</div>` : ''}
  <button class="btn primary block" style="min-height:56px;font-size:18px" type="submit" data-act="setup-submit">${join ? 'Join' : 'Start logging'}</button></form>
  <p class="foot"><button class="back" data-act="sign-out">Sign out</button></p></div></div>`;
}
function onboardScreen() {
  return `<div class="shell"><div class="authbox"><h1>🌙 ${APP}</h1><p class="lead">Local demo mode: everything stays on this phone.</p>
  <form id="onboardform">
  ${field("Baby's name", '<input type="text" id="o-baby" autocapitalize="words" placeholder="Name">')}
  ${field('Born', `<input type="datetime-local" id="o-birth" value="${toLocalInput(Date.now() - 2 * 86400e3)}">`)}
  ${field('Your first name', '<input type="text" id="o-me" autocapitalize="words">')}
  ${field("Partner's first name (optional, to test 'logged by')", '<input type="text" id="o-partner" autocapitalize="words">')}
  ${ui.msg ? `<div class="err">${esc(ui.msg)}</div>` : ''}
  <button class="btn primary block" style="min-height:56px;font-size:18px" type="submit" data-act="onboard-submit">Start</button></form></div></div>`;
}
function appScreen() {
  const now = Date.now();
  let body;
  if (ui.sub && SUBS[ui.sub]) body = SUBS[ui.sub](now);
  else body = { home: homePage, timeline: timelinePage, summary: summaryPage, more: morePage }[ui.tab](now);
  return `<div class="shell">${body}</div><nav class="tabs" aria-label="Main"><div class="in">${TABS.map(([k, e, l]) => `<button data-act="tab" data-tab="${k}" class="${ui.tab === k && !(ui.sub && k !== 'more') ? 'on' : ''}"><span class="e">${e}</span>${l}</button>`).join('')}</div></nav>`;
}

let renderQueued = false;
function render() {
  if (renderQueued) return; renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; renderNow(); });
}
function renderNow() {
  const a = document.activeElement;
  if (a && $app.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName) && a.type !== 'file') { pendingRender = true; return; }
  applyTheme();
  const y = window.scrollY, screen = ui.screen, keep = {};
  if (screen === ui.lastScreen) $app.querySelectorAll('input[id]').forEach(i => { if (i.type !== 'password') keep[i.id] = i.value; });
  ui.lastScreen = screen;
  $app.innerHTML = screen === 'auth' ? authScreen() : screen === 'setup' ? setupScreen() : screen === 'onboard' ? onboardScreen() : screen === 'app' ? appScreen() : '<div class="hold" style="padding-top:30vh">Loading…</div>';
  for (const [id, v] of Object.entries(keep)) { const el = document.getElementById(id); if (el && !el.value) el.value = v; }
  if (screen === 'app') window.scrollTo(0, y); else window.scrollTo(0, 0);
  if (screen === 'app') vitdLocalNotice();
  hydratePhotos(); updateTimerBar();
}
let pendingRender = false;
document.addEventListener('focusout', () => { if (pendingRender) { pendingRender = false; setTimeout(render, 60); } });
ctx.render = render; ctx.afterSheet = render;

async function hydratePhotos() {
  if (!remote) return;
  for (const img of $app.querySelectorAll('img[data-photo]')) { const u = await remote.photoUrl(img.dataset.photo); if (u) img.src = u; }
}

/* ---------- timer bar + ticking ---------- */
function updateTimerBar() {
  const bar = document.getElementById('timerbar'), t = st().timers.feed;
  if (!t || sheet() || ui.screen !== 'app') { bar.classList.add('hidden'); return; }
  const now = Date.now(), run = timerActive(t);
  bar.classList.remove('hidden'); bar.dataset.act = 'feed-open';
  bar.innerHTML = `<span>🍼 Feeding${run ? ' · ' + (run === 'L' ? 'Left' : 'Right') : ' · paused'}</span><span>L ${fmtClock(timerSec(t, 'L', now))} · R ${fmtClock(timerSec(t, 'R', now))}</span>`;
}
function tick() {
  const now = Date.now(), t = st().timers.feed;
  document.querySelectorAll('[data-timer-side]').forEach(el => { el.textContent = fmtClock(timerSec(t, el.dataset.timerSide, now)); });
  const tot = document.querySelector('[data-timer-total]'); if (tot) tot.textContent = fmtClock(timerSec(t, 'L', now) + timerSec(t, 'R', now));
  const ft = document.querySelector('[data-tick=feedtimer]'); if (ft && t) ft.textContent = 'Timer ' + fmtClock(timerSec(t, 'L', now) + timerSec(t, 'R', now));
  updateTimerBar();
}
setInterval(tick, 1000);
let lastFull = 0;
setInterval(() => { if (document.visibilityState === 'visible' && ui.screen === 'app') { lastFull = Date.now(); render(); } }, 30e3);

/* wake lock while a feed timer runs, so the screen doesn't go dark mid-feed */
let wl = null;
async function wakeLock() {
  try {
    const want = timerActive(st().timers.feed) && document.visibilityState === 'visible';
    if (want && !wl && navigator.wakeLock) { wl = await navigator.wakeLock.request('screen'); wl.addEventListener('release', () => { wl = null; }); }
    else if (!want && wl) { await wl.release(); wl = null; }
  } catch (e) { wl = null; }
}
store.subscribe(kind => { if (kind === 'timer') wakeLock(); render(); });
ctx.sync.onStatus(() => { render(); });
document.addEventListener('visibilitychange', () => { wakeLock(); if (document.visibilityState === 'visible') { applyTheme(); ctx.sync.sync(); render(); } });
addEventListener('online', () => ctx.sync.sync());
addEventListener('pageshow', () => ctx.sync.sync());

/* ---------- auth / setup flows ---------- */
async function enterApp() {
  ui.screen = 'app'; ui.msg = ''; render();
  if (remote) ctx.sync.start();
}
async function afterAuth(user) {
  const prev = st().user;
  if (prev && prev.id !== user.id) store.patch({ events: {}, dirty: {}, lastPull: null, household: null, members: [] });
  store.patch({ user: { ...(prev && prev.id === user.id ? prev : {}), ...user, name: user.name || (prev && prev.name) || null } });
  const mine = await remote.myHousehold();
  if (mine) {
    if (st().household && st().household.id !== mine.household.id) store.patch({ events: {}, dirty: {}, lastPull: null });
    store.patch({ household: mine.household, members: mine.members, user: { ...st().user, name: mine.displayName } });
    return enterApp();
  }
  ui.screen = 'setup'; render();
}
async function boot() {
  applyTheme();
  if (!cloud) { ui.screen = st().household && st().user ? 'app' : 'onboard'; render(); return; }
  if (!remote) { ui.screen = 'auth'; ui.msg = 'Could not load the sync library. Check your connection and reload.'; render(); return; }
  if (st().user && st().household) {                    // cached: open instantly, even offline
    ui.screen = 'app'; render();
    try { const u = await remote.session(); if (!u) { ui.screen = 'auth'; ui.msg = 'Please sign in again.'; ctx.sync.stop(); render(); } else ctx.sync.start(); }
    catch (e) { ctx.sync.start(); }
    return;
  }
  try { const u = await remote.session(); if (u) await afterAuth(u); else { ui.screen = 'auth'; render(); } }
  catch (e) { ui.screen = 'auth'; ui.msg = 'Could not reach the server: ' + e.message; render(); }
}
const friendly = e => { const m = String((e && e.message) || e); return /invalid login/i.test(m) ? 'Wrong email or password.' : /already registered/i.test(m) ? 'That email already has an account. Use Sign in.' : /Failed to fetch|NetworkError|Load failed/i.test(m) ? 'No connection. Try again when you are online.' : m; };

async function submitAuth() {
  const email = document.getElementById('a-email').value.trim(), pass = document.getElementById('a-pass').value, name = document.getElementById('a-name')?.value.trim();
  ui.msgOk = false;
  if (!email || !pass) { ui.msg = 'Enter your email and password.'; return render(); }
  if (ui.authMode === 'signup') { if (!name) { ui.msg = 'Enter your first name.'; return render(); } if (pass.length < 8) { ui.msg = 'Use at least 8 characters for the password.'; return render(); } }
  try {
    ui.msg = ''; let user;
    if (ui.authMode === 'signup') {
      const r = await remote.signUp(email, pass, name);
      if (r.needsConfirm) { ui.msg = 'Almost there: confirm your email (check your inbox), then sign in. (Tip: the project owner can turn off email confirmation in Supabase.)'; ui.msgOk = true; ui.authMode = 'signin'; return render(); }
      user = r.user; user.name = name;
    } else user = await remote.signIn(email, pass);
    await afterAuth(user);
  } catch (e) { ui.msg = friendly(e); render(); }
}
async function submitSetup() {
  const me = document.getElementById('s-me').value.trim(); if (!me) { ui.msg = 'Enter your first name.'; return render(); }
  try {
    let h;
    if (ui.setupMode === 'join') { const code = document.getElementById('s-code').value.trim(); if (!code) { ui.msg = 'Enter the invite code.'; return render(); } h = await remote.joinHousehold(code, me); }
    else {
      const baby = document.getElementById('s-baby').value.trim(), birth = fromLocalInput(document.getElementById('s-birth').value);
      if (!baby || !birth) { ui.msg = "Enter the baby's name and birth date/time."; return render(); }
      h = await remote.createHousehold(baby, birth, me);
    }
    const members = await remote.members(h.id);
    store.patch({ household: h, members, user: { ...st().user, name: me } }); ui.msg = ''; await enterApp();
  } catch (e) { ui.msg = friendly(e); render(); }
}
function submitOnboard() {
  const baby = document.getElementById('o-baby').value.trim(), birth = fromLocalInput(document.getElementById('o-birth').value), me = document.getElementById('o-me').value.trim(), partner = document.getElementById('o-partner').value.trim();
  if (!baby || !birth || !me) { ui.msg = "Enter the baby's name, birth time and your name."; return render(); }
  store.state.settings.demoNames = [me, partner].filter(Boolean);
  store.patch({ household: { id: 'demo-household', baby_name: baby, birth_at: birth, invite_code: null, join_open: false }, user: { id: 'demo-' + me.toLowerCase(), name: me, email: null } });
  ui.msg = ''; enterApp();
}

/* Vitamin D: while the app is open, show one local notification per day when the drops are due (only if notifications are allowed). */
async function vitdLocalNotice() {
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted' || !('serviceWorker' in navigator)) return;
    const now = Date.now(); if (!vitaminDStatus(store.all(), vitdSettings(), now).due) return;
    const key = 'snacktime.vitd.notified', today = new Date(now).toDateString();
    if (localStorage.getItem(key) === today) return;
    localStorage.setItem(key, today);
    const reg = await navigator.serviceWorker.ready;
    await reg.showNotification('Vitamin D drops due', { body: `${st().household?.baby_name || 'Baby'} hasn't had today's Vitamin D drops yet.`, tag: 'snacktime-vitd', icon: 'icons/icon-192.png', badge: 'icons/favicon-32.png', data: { url: './', kind: 'vitd' } });
  } catch { /* notifications unavailable */ }
}

/* ---------- feed reminders: household settings, snooze, push on/off ---------- */
const pushState = ui.push = ui.push || { loaded: false };
async function loadPushState() {
  if (!cloud) return;
  const env = pushEnv(); pushState.env = env; pushState.perm = env.ok ? Notification.permission : null;
  pushState.on = env.ok && pushState.perm === 'granted' && !!(await currentSub());
  try { pushState.status = await remote.pushStatus(); } catch { /* offline */ }
  pushState.loaded = true; render();
}
async function refreshHousehold() {
  const h = st().household; if (!remote || !h) return;
  try {
    const fresh = await remote.getHousehold(h.id), cur = st().household;
    if (cur && cur.id === fresh.id && JSON.stringify({ ...cur, ...fresh }) !== JSON.stringify(cur)) store.patch({ household: { ...cur, ...fresh } }, 'sync');
  } catch { /* offline */ }
}
let lastHhRefresh = 0;
async function doSnooze() {
  const h = st().household, d = h && feedDue(store.all(), h, Date.now()); if (!d) return toast('No feed to snooze yet');
  if (h.snooze_enabled === false) return toast('Snooze is turned off');
  try {
    if (remote) { const until = await remote.snoozeFeed(); await refreshHousehold(); toast(`Snoozed until ${new Date(until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`); }
    else { const until = Date.now() + (h.snooze_min || 15) * 60e3; store.patch({ household: { ...h, snoozed_until: until, snoozed_feed_id: d.feed.id } }); toast('Snoozed ' + (h.snooze_min || 15) + ' min'); }
  } catch (e) { toast('Could not snooze: ' + friendly(e)); }
}
const qs = new URLSearchParams(location.search);
let pendingSnooze = qs.get('snooze') === '1';     // opened from the notification's Snooze button
if ((qs.has('snooze') || qs.has('due')) && history.replaceState) { qs.delete('snooze'); qs.delete('due'); history.replaceState(null, '', location.pathname + (qs.toString() ? '?' + qs : '') + location.hash); }
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.type === 'notification-click' && e.data.snooze) { if (ui.screen === 'app') doSnooze(); else pendingSnooze = true; } });
ctx.sync.onStatus(s => {
  if (s.state !== 'synced') return;
  if (pendingSnooze && ui.screen === 'app') { pendingSnooze = false; doSnooze(); }
  if (remote && Date.now() - lastHhRefresh > 20e3) { lastHhRefresh = Date.now(); refreshHousehold(); }
});

/* ---------- actions ---------- */
const openEvent = e => openForm(e.type === 'note' ? 'milestone' : e.type, e);
const ACTS = {
  tab: el => { ui.tab = el.dataset.tab; ui.sub = null; window.scrollTo(0, 0); render(); },
  goto: el => { ui.tab = 'more'; ui.sub = el.dataset.sub; window.scrollTo(0, 0); render(); },
  back: () => { ui.sub = null; render(); },
  'goto-settings': () => { ui.tab = 'more'; ui.sub = 'settings'; window.scrollTo(0, 0); render(); },
  filter: el => { ui.filter = el.dataset.f; ui.limit = 120; render(); },
  'recent-filter': el => { ui.recentFilter = el.dataset.f; render(); },
  'more-rows': () => { ui.limit += 120; render(); },
  'auth-mode': el => { ui.authMode = el.dataset.m; ui.msg = ''; render(); },
  'setup-mode': el => { ui.setupMode = el.dataset.m; ui.msg = ''; render(); },
  'auth-submit': (el, e) => { e.preventDefault(); submitAuth(); },
  'setup-submit': (el, e) => { e.preventDefault(); submitSetup(); },
  'onboard-submit': (el, e) => { e.preventDefault(); submitOnboard(); },
  'sign-out': async () => {
    const n = store.pending(); if (n && !confirm(`${n} entr${n === 1 ? 'y has' : 'ies have'} not synced yet. Sign out anyway?`)) return;
    ctx.sync.stop(); try { await disablePush(remote); } catch {} try { await remote.signOut(); } catch {}
    store.state.events = {}; store.state.dirty = {}; store.patch({ user: null, household: null, members: [], lastPull: null, timers: { feed: null } }); ui.screen = 'auth'; ui.sub = null; ui.tab = 'home'; render();
  },
  'reset-demo': () => { if (confirm('Erase all demo data on this phone?')) { localStorage.removeItem(DEMO_KEY); location.reload(); } },
  'demo-user': el => { store.patch({ user: { ...st().user, id: 'demo-' + el.dataset.name.toLowerCase(), name: el.dataset.name } }); toast(`Now logging as ${el.dataset.name}`); },
  'close-sheet': () => closeSheet(),
  'save-form': () => saveForm(),
  'delete-event': el => deleteEvent(el.dataset.id),
  'open-form': el => openForm(el.dataset.type, null, el.dataset.kind ? { kind: el.dataset.kind } : {}),
  'edit-event': el => { const e = store.get(el.dataset.id); if (e) openEvent(e); },
  'feed-open': () => openForm('feed'),
  'timer-toggle': el => {
    const before = timerActive(st().timers.feed);
    timerToggle(el.dataset.side); refreshTimerWidget();
    if (!before && timerActive(st().timers.feed) && autoEndSleepForTimer()) { ctx.sync.sync(); toast('Sleep timer ended'); }   // starting a feed = she is awake
  },
  oz: el => { const i = sheet().querySelector('[name=oz]'); i.value = Math.max(0, (parseFloat(i.value) || 0) + parseFloat(el.dataset.d)); },
  'med-preset': el => { const r = sheet(); r.querySelector('[name=name]').value = el.dataset.name; r.querySelector('[name=dose]').value = el.dataset.dose; },
  'diaper-quick': el => {
    const e = store.upsert(makeEvent('diaper', { data: { kind: el.dataset.kind } }));
    const endedSleeps = autoEndSleep(e); ctx.sync.sync();
    toast(`${{ wet: 'Wet', dirty: 'Dirty', both: 'Wet + dirty' }[el.dataset.kind]} diaper logged${endedSleeps.length ? ' · sleep ended' : ''}`, () => { store.remove(e.id); endedSleeps.forEach(s => store.upsert(s)); ctx.sync.sync(); });
  },
  'sleep-toggle': () => {
    const open = store.list().find(e => e.type === 'sleep' && !e.end);
    if (open) { const done = store.upsert({ ...open, end: Date.now() }); ctx.sync.sync(); toast(`Woke up · slept ${fmtDur(done.end - done.start)}`, () => { store.upsert({ ...done, end: null }); ctx.sync.sync(); }); }
    else { const e = store.upsert(makeEvent('sleep')); ctx.sync.sync(); toast('Sleep started', () => { store.remove(e.id); ctx.sync.sync(); }); }
  },
  vitd: () => { const e = store.upsert(makeEvent('health', { data: { kind: 'vitd', name: 'Vitamin D', dose: '400 IU', vitamin_d: true } })); ctx.sync.sync(); toast('☀️ Vitamin D logged', () => { store.remove(e.id); ctx.sync.sync(); }); },
  'q-toggle': el => { const q = store.get(el.dataset.id); if (q) { store.upsert({ ...q, data: { ...q.data, done: true } }); ctx.sync.sync(); } },
  'stash-used': el => { const b = store.get(el.dataset.id); if (b) { store.upsert({ ...b, data: { ...b.data, remaining: 0 } }); closeSheet(true); ctx.sync.sync(); toast('Bag marked as used'); } },
  'toggle-alert': el => { ui.openAlerts = { ...(ui.openAlerts || {}), [el.dataset.id]: !(ui.openAlerts || {})[el.dataset.id] }; render(); },
  'toggle-info': () => { ui.infoOpen = !ui.infoOpen; render(); },
  'dismiss-demo': () => { store.setSettings({ demoBannerDismissed: true }); },
  'dismiss-alert': el => dismissAlert(el.dataset.key, el.dataset.title, false),
  'dismiss-forever': el => dismissAlert(foreverKey(el.dataset.id), el.dataset.title, true),
  'restore-alert': el => { setDismissed(el.dataset.key, false); toast('Alert restored'); },
  'restore-all-alerts': () => { for (const k of dismissalState(store.all()).keys()) setDismissed(k, false, false); store.emit('data'); ctx.sync.sync(); toast('All alerts restored'); },
  theme: el => { store.setSettings({ theme: el.dataset.t }); applyTheme(); },
  'copy-invite': async () => { try { await navigator.clipboard.writeText(st().household.invite_code); toast('Invite code copied'); } catch { toast('Code: ' + st().household.invite_code); } },
  'share-invite': async () => { const t = `Join ${st().household.baby_name}'s log in ${APP}. Create an account, choose "Join with a code", and enter: ${st().household.invite_code}`; try { await navigator.share({ text: t }); } catch { try { await navigator.clipboard.writeText(t); toast('Message copied'); } catch {} } },
  'toggle-invites': async () => { try { const h = await remote.updateHousehold(st().household.id, { join_open: !st().household.join_open }); store.patch({ household: { ...st().household, ...h } }); toast(h.join_open ? 'Invites are open' : 'Invites locked'); } catch (e) { toast('Could not change: ' + friendly(e)); } },
  'snooze-feed': () => doSnooze(),
  'push-on': async el => {
    pushState.msg = ''; pushState.msgErr = false;
    try {
      const r = await enablePush(remote, cfg.vapidPublicKey);          // the permission prompt is the first await: it must run inside this tap
      if (!r.ok) { pushState.msg = r.permission === 'denied' ? '' : 'Notifications were not allowed.'; pushState.perm = r.permission; }
      else { pushState.msg = "Done. You'll get a reminder when a feed is due."; }
    } catch (e) { pushState.msg = 'Could not turn on notifications: ' + friendly(e); pushState.msgErr = true; }
    await loadPushState();
  },
  'push-off': async () => { try { await disablePush(remote); pushState.msg = 'Notifications are off for this phone.'; pushState.msgErr = false; } catch (e) { pushState.msg = friendly(e); pushState.msgErr = true; } await loadPushState(); },
  'push-test': async () => {
    pushState.msg = 'Sending a test…'; pushState.msgErr = false; render();
    try { const r = await remote.testPush(); pushState.msg = r && r.sent ? 'Test sent. It should arrive in a few seconds.' : 'Nothing was sent. Try turning notifications off and on again.'; pushState.msgErr = !(r && r.sent); }
    catch (e) { pushState.msg = 'Could not send a test: ' + friendly(e); pushState.msgErr = true; }
    render();
  },
  'sync-now': () => { ctx.sync.sync(); toast('Syncing…'); },
  'export-backup': async () => {
    const text = store.exportBackup(), name = `isla-log-backup-${new Date().toISOString().slice(0, 10)}.json`;
    try { const f = new File([text], name, { type: 'application/json' }); if (navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f] }); return; } } catch (e) { if (e.name === 'AbortError') return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  },
};
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const fn = ACTS[el.dataset.act]; if (fn) fn(el, e);
});
document.addEventListener('submit', e => e.preventDefault());

/* settings inputs + file pickers */
document.addEventListener('change', async e => {
  const t = e.target;
  if (t.dataset && t.dataset.set) {
    const h = st().household;
    if (t.dataset.set === 'pedi') return store.setSettings({ pediPhone: t.value.trim() });
    if (t.dataset.set === 'vitdon' || t.dataset.set === 'vitdtime') {
      const cur = st().settings.vitd || {};
      const v = t.dataset.set === 'vitdon' ? { ...cur, enabled: t.checked } : { ...cur, time: /^\d{2}:\d{2}$/.test(t.value) ? t.value : '10:00' };
      store.setSettings({ vitd: v }); render(); return;
    }
    if (t.dataset.set === 'feedint' || t.dataset.set === 'snoozeon') {
      const rp = t.dataset.set === 'feedint' ? { feed_interval_min: +t.value } : { snooze_enabled: t.checked };
      store.patch({ household: { ...h, ...rp } });
      if (remote) { try { await remote.updateHousehold(h.id, rp); } catch (err) { toast('Saved here, but could not update the shared copy'); } }
      return;
    }
    const patch = t.dataset.set === 'babyname' ? { baby_name: t.value.trim() || h.baby_name } : { birth_at: fromLocalInput(t.value) || h.birth_at };
    store.patch({ household: { ...h, ...patch } });
    if (remote) { try { await remote.updateHousehold(h.id, patch); } catch (err) { toast('Saved here, but could not update the shared copy'); } }
    return;
  }
  if (t.id === 'csvfile' && t.files[0]) {
    const text = await t.files[0].text(), res = importCsvText(text, { expandDiapers: document.getElementById('csvexpand').checked });
    let added = 0, dup = 0;
    for (const ev of res.events) { if (store.get(ev.id)) { dup++; continue; } store.upsert({ ...ev, by: st().user?.id, byName: ev.byName || st().user?.name }); added++; }
    ctx.sync.sync();
    ui.csvResult = `<div class="okmsg">Imported ${added} entr${added === 1 ? 'y' : 'ies'}${dup ? ` (${dup} already there)` : ''}${res.skipped.length ? `, skipped ${res.skipped.length}` : ''}.</div>${res.skipped.map(s => `<p class="small err">Row ${s.row}: ${esc(s.reason)}</p>`).join('')}${res.notes.map(n => `<p class="small muted">${esc(n)}</p>`).join('')}`;
    t.value = ''; render();
  }
  if (t.id === 'bkfile' && t.files[0]) { try { const n = store.importBackup(await t.files[0].text()); ctx.sync.sync(); toast(`Restored ${n} entries`); } catch (err) { toast(err.message); } t.value = ''; }
});

/* ---------- go ---------- */
let wasSettings = false;
document.addEventListener('click', () => { const on = ui.sub === 'settings'; if (on && !wasSettings) loadPushState(); wasSettings = on; });
if (cloud) ctx.sync.onStatus(s => { if (s.state === 'synced' && !pushState.registered) { pushState.registered = true; syncPush(remote, cfg.vapidPublicKey).catch(() => {}); } });
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
boot();
