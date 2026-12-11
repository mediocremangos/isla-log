// Bottom-sheet forms for adding / editing every kind of entry.
import { ctx, seg, chips, field, when, val, openSheet, closeSheet, sheet, toast, applyWhen, compressPhoto, blobToDataUrl } from './ui.js';
import { esc, toLocalInput, fromLocalInput, toDateInput, fromDateInput, resolveLoggedTime, dayLabel, fmtClock, fmtTime, fmtDur, round1 } from './util.js';
import { makeEvent, describe, STOOL_COLORS, SYMPTOMS, MED_PRESETS, TYPE_LABEL } from './model.js';
import { stashBags, planStashUse, FEVER_F, nextSide, sleepEndsForEntry, sleepEndsForTimerStart } from './logic.js';

const store = () => ctx.store;
export function parentNames() {
  const s = new Set(); const st = store().state;
  (st.members || []).forEach(m => s.add(m.display_name)); if (st.user?.name) s.add(st.user.name);
  Object.values(st.events).forEach(e => e.byName && s.add(e.byName));
  return [...s];
}
/** Finish any running sleep that this NEW entry shows is over. Returns the previous versions (for undo) or []. */
export function autoEndSleep(entry) {
  const ended = sleepEndsForEntry(store().all(), entry);
  return ended.map(s => { const prev = store().get(s.id); store().upsert(s); return prev; });
}
export function autoEndSleepForTimer() {
  const ended = sleepEndsForTimerStart(store().all());
  ended.forEach(s => store().upsert(s));
  return ended.length;
}
function commit(ev, msg, undoPrev) {
  const isNew = !store().get(ev.id);
  const saved = store().upsert(ev);
  if (isNew && autoEndSleep(saved).length) msg = `${msg || 'Saved'} · sleep ended`;
  closeSheet(true);
  if (shiftedNote) { msg = `${msg || 'Saved'} · ${shiftedNote}`; shiftedNote = null; }
  toast(msg || 'Saved', undoPrev === undefined ? null : undoPrev);
  ctx.sync && ctx.sync.sync(); return saved;
}
const delBtn = ev => (ev ? `<button class="btn danger block" style="margin-top:10px" data-act="delete-event" data-id="${ev.id}">Delete this entry</button>` : '');
const saveBtn = (label = 'Save') => `<button class="btn primary block" style="margin-top:6px;min-height:56px;font-size:18px" data-act="save-form">${label}</button>`;

/** Read a datetime-local field and make sure it isn't in the future (see resolveLoggedTime). Returns ms, or an error string. */
let shiftedNote = null;
function readWhen(root, name = 'when', fallback = Date.now(), what = 'time') {
  const r = resolveLoggedTime(fromLocalInput(val(root, name)) || fallback);
  if (r.future) return `That ${what} is in the future (${dayLabel(r.ms)}). Check the date.`;
  if (r.shifted) shiftedNote = `Saved as ${dayLabel(r.ms).toLowerCase() === 'yesterday' ? 'yesterday' : dayLabel(r.ms)}, ${fmtTime(r.ms)} (a time later today would be in the future)`;
  return r.ms;
}
const isErr = v => typeof v === 'string';
const whenField = (ms, label = 'When', name = 'when') => field(label, `<input type="datetime-local" name="${name}" value="${toLocalInput(ms)}">`);
const num = (root, n) => { const v = parseFloat(val(root, n)); return Number.isFinite(v) ? v : null; };
const loggedBy = ev => (ev ? `<p class="small muted" style="margin:10px 2px 0">Logged by ${esc(ev.byName || 'unknown')} · ${new Date(ev.createdAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</p>` : '');

/* ----- feed timer (kept in the store so it survives closing the app) ----- */
export const timerSec = (t, side, now = Date.now()) => (t ? t[side].sec + (t[side].since ? (now - t[side].since) / 1000 : 0) : 0);
export function timerToggle(side) {
  const st = store().state, now = Date.now();
  const t = st.timers.feed ? JSON.parse(JSON.stringify(st.timers.feed)) : { startedAt: now, L: { sec: 0, since: null }, R: { sec: 0, since: null }, last: null };
  const wasRunning = !!t[side].since;
  for (const s of ['L', 'R']) if (t[s].since) { t[s].sec += (now - t[s].since) / 1000; t[s].since = null; }
  if (!wasRunning) { t[side].since = now; t.last = side; }
  store().patch({ timers: { ...st.timers, feed: t } }, 'timer');
}
export const timerClear = () => store().patch({ timers: { ...store().state.timers, feed: null } }, 'timer');
export const timerActive = t => (t && (t.L.since || t.R.since) ? (t.L.since ? 'L' : 'R') : null);

function timerWidget() {
  const t = store().state.timers.feed, now = Date.now(), ns = nextSide(store().list(), now), run = timerActive(t);
  const btn = side => `<button type="button" class="side ${run === side ? 'run' : ''}" data-act="timer-toggle" data-side="${side}">${ns.side === side && !t ? '<span class="next">START HERE</span>' : ''}<span>${side === 'L' ? 'Left' : 'Right'}</span><b data-timer-side="${side}">${fmtClock(timerSec(t, side, now))}</b><span>${run === side ? 'tap to pause' : 'tap to start'}</span></button>`;
  const total = timerSec(t, 'L', now) + timerSec(t, 'R', now);
  return `${btn('L')}${btn('R')}<div style="grid-column:1/3;text-align:center" class="muted small">${t ? `Started ${fmtTime(t.startedAt)} · total <b data-timer-total>${fmtClock(total)}</b>` : ns.side ? `Last time: ${ns.why}.` : 'Tap a side to start the timer.'}</div>`;
}
export function refreshTimerWidget() { const el = document.getElementById('feedTimer'); if (el) el.innerHTML = timerWidget(); const w = document.getElementById('feedWhen'); if (w) w.classList.toggle('hidden', !!store().state.timers.feed); }

/* ----- the form registry ----- */
export function openForm(type, ev = null, preset = {}) {
  const f = FORMS[type]; if (!f) return;
  const s = store().state; const edit = !!ev;
  const title = (edit ? 'Edit ' : '') + (f.title ? f.title(ev, preset) : TYPE_LABEL[type]);
  const root = openSheet(title, f.html(ev, preset) + (edit ? loggedBy(ev) : '') + delBtn(ev));
  root.dataset.type = type; root.dataset.id = ev ? ev.id : '';
  root._preset = preset; applyWhen(root);
  if (f.after) f.after(root, ev, preset);
  return root;
}
export async function saveForm() {
  const root = sheet(); if (!root || root._saving) return;
  const type = root.dataset.type, ev = root.dataset.id ? store().get(root.dataset.id) : null;
  root._saving = true;
  let err; try { const r = await FORMS[type].save(root, ev, root._preset || {}); err = typeof r === 'string' ? r : null; } finally { root._saving = false; }
  if (err) { let e = root.querySelector('.err'); if (!e) { e = document.createElement('div'); e.className = 'err'; root.appendChild(e); } e.textContent = err; e.scrollIntoView({ block: 'nearest' }); }
}
export function deleteEvent(id) {
  const e = store().get(id); if (!e) return;
  store().remove(id); closeSheet(true); ctx.sync && ctx.sync.sync();
  toast('Entry deleted', () => { store().restore(id); ctx.sync && ctx.sync.sync(); });
}
const base = (type, ev, fields) => (ev ? { ...ev, ...fields, data: { ...(ev.data || {}), ...(fields.data || {}) } } : makeEvent(type, fields));

const FORMS = {
  feed: {
    title: (ev) => (ev ? 'Feed' : 'Log a feed'),
    html(ev, preset) {
      const d = ev ? ev.data : {}, kind = d.kind || preset.kind || 'breast', t = !ev && store().state.timers.feed;
      const names = parentNames(), me = ev?.data.fed_by || store().state.user?.name || names[0];
      return `${seg('kind', [['breast', 'Breast'], ['bottle', 'Bottle']], kind)}
        ${when('kind=breast', `${!ev ? `<div class="sidebtns" id="feedTimer">${timerWidget()}</div>` : ''}
          <div id="feedWhen" class="${t ? 'hidden' : ''}">${whenField(ev ? ev.start : Date.now(), 'Start time')}</div>
          <div class="grid2">${field('Left (min)', `<input type="number" inputmode="decimal" min="0" step="1" name="lmin" placeholder="${t ? 'timer' : '0'}" value="${ev && d.left_sec ? Math.round(d.left_sec / 60) : ''}">`)}${field('Right (min)', `<input type="number" inputmode="decimal" min="0" step="1" name="rmin" placeholder="${t ? 'timer' : '0'}" value="${ev && d.right_sec ? Math.round(d.right_sec / 60) : ''}">`)}</div>`)}
        ${when('kind=bottle', `${whenField(ev ? ev.start : Date.now(), 'Time', 'when2')}
          <div class="stepper"><button type="button" data-act="oz" data-d="-0.5">−</button><input type="number" inputmode="decimal" step="0.5" min="0" name="oz" value="${d.oz ?? 2}"><button type="button" data-act="oz" data-d="0.5">+</button><span class="muted">oz</span></div>
          ${seg('milk', [['breast', 'Breast milk'], ['formula', 'Formula']], d.milk || 'breast')}
          ${!ev && stashBags(store().list()).length ? when('milk=breast', `<label class="f row"><input type="checkbox" name="fromstash" style="width:24px;height:24px"> <span style="margin:0;font-size:15px;color:var(--text)">Take from milk stash (oldest bag first)</span></label>`) : ''}`)}
        ${names.length > 1 ? field('Fed by', `<select name="fedby">${names.map(n => `<option ${n === me ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`) : ''}
        ${field('Note (optional)', `<input type="text" name="note" value="${esc(d.note || '')}">`)}
        ${saveBtn(ev ? 'Save changes' : 'Save feed')}`;
    },
    save(root, ev) {
      const kind = val(root, 'kind'), fedBy = val(root, 'fedby') || ev?.data.fed_by || store().state.user?.name || null, note = val(root, 'note');
      if (kind === 'bottle') {
        const oz = num(root, 'oz'); if (!oz || oz <= 0) return 'Enter how many ounces.';
        const start = readWhen(root, 'when2'); if (isErr(start)) return start;
        const milk = val(root, 'milk');
        const data = { kind: 'bottle', oz, milk, fed_by: fedBy, ...(note ? { note } : { note: undefined }) };
        let msg = `Bottle logged · ${oz} oz`;
        if (val(root, 'fromstash') && milk === 'breast') {
          const { plan, shortfall } = planStashUse(stashBags(store().list()), oz);
          for (const p of plan) { const b = store().get(p.id); store().upsert({ ...b, data: { ...b.data, remaining: round1((b.data.remaining ?? b.data.oz) - p.take) } }); }
          msg += shortfall ? ` (stash was ${shortfall} oz short)` : ' · stash updated';
        }
        return commit(base('feed', ev, { start, end: start, data: { ...(ev ? { left_sec: undefined, right_sec: undefined } : {}), ...data } }), msg);
      }
      const t = !ev && store().state.timers.feed, now = Date.now();
      const lm = num(root, 'lmin'), rm = num(root, 'rmin');
      const left = lm != null ? Math.round(lm * 60) : Math.round(timerSec(t, 'L', now));
      const right = rm != null ? Math.round(rm * 60) : Math.round(timerSec(t, 'R', now));
      const start = t ? t.startedAt : readWhen(root, 'when', Date.now(), 'start time'); if (isErr(start)) return start;
      const data = { kind: 'breast', left_sec: left, right_sec: right, fed_by: fedBy, note: note || undefined };
      if (!left && !right) data.unknown = true; else data.unknown = undefined;
      data.last_side = left && right ? (t && t.last ? t.last : ev?.data.last_side || 'R') : left ? 'L' : right ? 'R' : undefined;
      const end = t ? now : start + (left + right) * 1000;
      if (t) timerClear();
      return commit(base('feed', ev, { start, end, data }), `Feed saved · ${fmtDur((left + right) * 1000) || '0s'}`);
    },
  },

  diaper: {
    title: ev => (ev ? 'Diaper' : 'Diaper details'),
    html(ev, preset) {
      const d = ev ? ev.data : { kind: preset.kind || 'wet' };
      return `${whenField(ev ? ev.start : Date.now())}${seg('kind', [['wet', '💧 Wet'], ['dirty', '💩 Dirty'], ['both', 'Both']], d.kind)}
        ${when('kind=dirty|both', `<span class="small muted" style="display:block;margin:-4px 0 6px;font-weight:700">STOOL COLOR (optional)</span>${chips('color', STOOL_COLORS, d.color)}`)}
        ${field('Note (optional)', `<input type="text" name="note" value="${esc(d.note || '')}">`)}${saveBtn(ev ? 'Save changes' : 'Save diaper')}`;
    },
    save(root, ev) {
      const kind = val(root, 'kind'), color = kind === 'wet' ? undefined : val(root, 'color') || undefined;
      const start = readWhen(root); if (isErr(start)) return start;
      return commit(base('diaper', ev, { start, data: { kind, color, note: val(root, 'note') || undefined } }), 'Diaper saved');
    },
  },

  pump: {
    title: ev => (ev ? 'Pumping session' : 'Log pumping'),
    html(ev) {
      const d = ev ? ev.data : {};
      return `${whenField(ev ? ev.start : Date.now())}
        <div class="grid2">${field('Left (oz)', `<input type="number" inputmode="decimal" step="0.25" min="0" name="l" value="${d.left_oz ?? ''}" placeholder="0">`)}${field('Right (oz)', `<input type="number" inputmode="decimal" step="0.25" min="0" name="r" value="${d.right_oz ?? ''}" placeholder="0">`)}</div>
        ${field('Minutes (optional)', `<input type="number" inputmode="numeric" min="0" name="min" value="${d.minutes ?? ''}">`)}
        ${!ev ? `<label class="f row"><input type="checkbox" name="tostash" checked style="width:24px;height:24px"><span style="margin:0;font-size:15px;color:var(--text)">Add to milk stash</span></label>${when('tostash=true', seg('where', [['fridge', 'Fridge'], ['freezer', 'Freezer']], 'fridge'))}` : ''}
        ${saveBtn(ev ? 'Save changes' : 'Save pumping')}`;
    },
    save(root, ev) {
      const l = num(root, 'l') || 0, r = num(root, 'r') || 0; if (!l && !r) return 'Enter how many ounces you pumped.';
      const start = readWhen(root), minutes = num(root, 'min') || undefined; if (isErr(start)) return start;
      const pump = base('pump', ev, { start, data: { left_oz: l, right_oz: r, minutes } });
      if (!ev && val(root, 'tostash')) store().upsert(makeEvent('stash', { start, data: { oz: round1(l + r), remaining: round1(l + r), where: val(root, 'where') || 'fridge', source: pump.id } }));
      return commit(pump, `Pumped ${round1(l + r)} oz${!ev && val(root, 'tostash') ? ' · added to stash' : ''}`);
    },
  },

  stash: {
    title: ev => (ev ? 'Milk bag' : 'Add milk bag'),
    html(ev) {
      const d = ev ? ev.data : {};
      return `${whenField(ev ? ev.start : Date.now(), 'Pumped')}
        <div class="grid2">${field('Ounces', `<input type="number" inputmode="decimal" step="0.25" min="0" name="oz" value="${d.oz ?? ''}">`)}${ev ? field('Left in bag (oz)', `<input type="number" inputmode="decimal" step="0.25" min="0" name="rem" value="${d.remaining ?? d.oz}">`) : ''}</div>
        <span class="small muted" style="display:block;margin:0 0 6px;font-weight:700">STORED IN</span>${seg('where', [['fridge', 'Fridge (4 days)'], ['freezer', 'Freezer (6 mo)']], d.where || 'fridge')}
        ${saveBtn(ev ? 'Save changes' : 'Add bag')}${ev ? '<button class="btn block" style="margin-top:10px" data-act="stash-used" data-id="' + ev.id + '">Mark bag as all used</button>' : ''}`;
    },
    save(root, ev) {
      const oz = num(root, 'oz'); if (!oz || oz <= 0) return 'Enter the ounces in the bag.';
      const rem = ev ? Math.min(oz, num(root, 'rem') ?? oz) : oz;
      const start = readWhen(root); if (isErr(start)) return start;
      return commit(base('stash', ev, { start, data: { oz, remaining: rem, where: val(root, 'where'), stored_at: undefined } }), 'Milk bag saved');
    },
  },

  sleep: {
    title: ev => (ev ? 'Sleep' : 'Add sleep'),
    html(ev) {
      const now = Date.now();
      return `${whenField(ev ? ev.start : now - 3600e3, 'Fell asleep')}${field(ev && !ev.end ? 'Woke up (blank = still sleeping)' : 'Woke up', `<input type="datetime-local" name="end" value="${ev ? (ev.end ? toLocalInput(ev.end) : '') : toLocalInput(now)}">`)}
        ${field('Note (optional)', `<input type="text" name="note" value="${esc(ev?.data.note || '')}">`)}${saveBtn(ev ? 'Save changes' : 'Save sleep')}`;
    },
    save(root, ev) {
      if (!fromLocalInput(val(root, 'when'))) return 'Enter when she fell asleep.';
      const start = readWhen(root, 'when', Date.now(), 'sleep start'); if (isErr(start)) return start;
      let end = fromLocalInput(val(root, 'end'));
      if (end) { const re = resolveLoggedTime(end); if (re.future) return 'The wake-up time is in the future. Check the date.'; end = re.ms; } if (end && end <= start) return 'Wake time must be after the sleep start.';
      return commit(base('sleep', ev, { start, end: end || null, data: { note: val(root, 'note') || undefined } }), end ? `Sleep saved · ${fmtDur(end - start)}` : 'Sleep started');
    },
  },

  health: {
    title: ev => (ev ? 'Health entry' : 'Health'),
    html(ev, preset) {
      const d = ev ? ev.data : {}, kind = d.kind === 'vitd' ? 'med' : (d.kind || preset.kind || 'temp');
      const medName = d.name || preset.name || 'Vitamin D', dose = d.dose ?? preset.dose ?? '400 IU';
      return `${whenField(ev ? ev.start : Date.now())}${seg('kind', [['temp', '🌡️ Temp'], ['med', '💊 Medicine'], ['symptom', 'Symptom']], kind)}
        ${when('kind=temp', `${field('Temperature (°F)', `<input type="number" inputmode="decimal" step="0.1" name="temp" value="${d.temp_f ?? ''}" placeholder="98.6">`)}<div id="tempWarn"></div>
          ${field('How', `<select name="method">${['Rectal', 'Underarm', 'Forehead', 'Ear'].map(m => `<option ${((d.method || 'Rectal') === m) ? 'selected' : ''}>${m}</option>`).join('')}</select>`)}`)}
        ${when('kind=med', `<div class="chips">${MED_PRESETS.map(m => `<button type="button" data-act="med-preset" data-name="${esc(m.name)}" data-dose="${esc(m.dose)}">${esc(m.name)}</button>`).join('')}</div>
          <div class="grid2">${field('Name', `<input type="text" name="name" value="${esc(medName)}">`)}${field('Dose', `<input type="text" name="dose" value="${esc(dose)}" placeholder="e.g. 400 IU, 2.5 mL">`)}</div>`)}
        ${when('kind=symptom', `${chips('symptom', SYMPTOMS, d.symptom)}`)}
        ${field('Note (optional)', `<input type="text" name="note" value="${esc(d.note || '')}">`)}${saveBtn(ev ? 'Save changes' : 'Save')}`;
    },
    after(root) {
      const w = () => { const v = parseFloat(val(root, 'temp')); const el = root.querySelector('#tempWarn'); if (el) el.innerHTML = v >= FEVER_F ? `<div class="alert danger"><div><b>${v}°F is a fever for a newborn</b><p>Call your pediatrician right away (after-hours line at night). Go to the ER if you can't reach them.</p></div></div>` : ''; };
      root.addEventListener('input', w);
    },
    save(root, ev) {
      const kind = val(root, 'kind'), note = val(root, 'note') || undefined; let data;
      if (kind === 'temp') { const t = num(root, 'temp'); if (!t || t < 85 || t > 110) return 'Enter a temperature in °F, like 98.6.'; data = { kind: 'temp', temp_f: round1(t), method: val(root, 'method'), note }; }
      else if (kind === 'med') { const name = val(root, 'name'); if (!name) return 'Enter the medicine name.'; data = { kind: /vitamin d/i.test(name) ? 'vitd' : 'med', name, dose: val(root, 'dose') || undefined, note }; }
      else { const sy = val(root, 'symptom'); if (!sy && !note) return 'Pick a symptom or add a note.'; data = { kind: 'symptom', symptom: sy || 'Other', note }; }
      const start = readWhen(root); if (isErr(start)) return start;
      return commit(base('health', ev, { start, data }), kind === 'temp' ? `Temp ${data.temp_f}°F saved` : 'Saved');
    },
  },

  growth: {
    title: ev => (ev ? 'Growth check' : 'Add measurements'),
    html(ev) {
      const d = ev ? ev.data : {}, oz = d.weight_oz || 0;
      return `${field('Date', `<input type="date" name="date" value="${toDateInput(ev ? ev.start : Date.now())}">`)}
        <div class="grid2">${field('Weight (lb)', `<input type="number" inputmode="numeric" min="0" name="lb" value="${oz ? Math.floor(oz / 16) : ''}">`)}${field('+ oz', `<input type="number" inputmode="decimal" step="0.1" min="0" name="oz" value="${oz ? round1(oz - Math.floor(oz / 16) * 16) : ''}">`)}</div>
        <div class="grid2">${field('Length (in)', `<input type="number" inputmode="decimal" step="0.1" name="len" value="${d.length_in ?? ''}">`)}${field('Head (in)', `<input type="number" inputmode="decimal" step="0.1" name="head" value="${d.head_in ?? ''}">`)}</div>
        <label class="f row"><input type="checkbox" name="birth" ${d.birth ? 'checked' : ''} style="width:24px;height:24px"><span style="margin:0;font-size:15px;color:var(--text)">These are her birth measurements</span></label>
        ${field('Note (optional)', `<input type="text" name="note" value="${esc(d.note || '')}">`)}${saveBtn(ev ? 'Save changes' : 'Save measurements')}`;
    },
    save(root, ev) {
      const lb = num(root, 'lb') || 0, oz = num(root, 'oz') || 0, len = num(root, 'len'), head = num(root, 'head'), w = lb * 16 + oz;
      if (!w && !len && !head) return 'Enter at least one measurement.';
      const start = fromDateInput(val(root, 'date')) || Date.now();
      if (start > Date.now() + 86400e3) return 'That date is in the future. Check the date.';
      return commit(base('growth', ev, { start, data: { weight_oz: w ? round1(w) : undefined, length_in: len ?? undefined, head_in: head ?? undefined, birth: val(root, 'birth') || undefined, note: val(root, 'note') || undefined } }), 'Measurements saved');
    },
  },

  visit: {
    title: ev => (ev ? 'Doctor visit' : 'Add doctor visit'),
    html(ev) {
      const d = ev ? ev.data : {};
      return `${field('Date', `<input type="date" name="date" value="${toDateInput(ev ? ev.start : Date.now())}">`)}
        ${field('Visit', `<input type="text" name="title" value="${esc(d.title || '')}" placeholder="e.g. 2-week checkup">`)}
        ${field('Notes / what the doctor said', `<textarea name="notes">${esc(d.notes || '')}</textarea>`)}
        ${field('Vaccines given', `<input type="text" name="vax" value="${esc(d.vaccines || '')}" placeholder="e.g. Hep B">`)}
        ${field('Next visit (optional)', `<input type="date" name="next" value="${d.next ? toDateInput(d.next) : ''}">`)}${saveBtn(ev ? 'Save changes' : 'Save visit')}`;
    },
    save(root, ev) {
      const start = fromDateInput(val(root, 'date')) || Date.now();
      if (start > Date.now() + 86400e3) return 'That date is in the future. Check the date.';
      return commit(base('visit', ev, { start, data: { title: val(root, 'title') || 'Doctor visit', notes: val(root, 'notes') || undefined, vaccines: val(root, 'vax') || undefined, next: fromDateInput(val(root, 'next')) || undefined } }), 'Visit saved');
    },
  },

  question: {
    title: ev => (ev ? 'Question' : 'Question for the doctor'),
    html(ev) { return `${field('Question', `<textarea name="text">${esc(ev?.data.text || '')}</textarea>`)}${ev ? `<label class="f row"><input type="checkbox" name="done" ${ev.data.done ? 'checked' : ''} style="width:24px;height:24px"><span style="margin:0;font-size:15px;color:var(--text)">Asked / answered</span></label>` : ''}${saveBtn(ev ? 'Save' : 'Add question')}`; },
    save(root, ev) { const text = val(root, 'text'); if (!text) return 'Type your question.'; return commit(base('question', ev, { start: ev ? ev.start : Date.now(), data: { text, done: val(root, 'done') || undefined } }), 'Question saved'); },
  },

  milestone: {
    title: ev => (ev ? (ev.type === 'note' ? 'Note' : 'Milestone') : 'Milestone or note'),
    html(ev) {
      const d = ev ? ev.data : {}, kind = ev ? ev.type : 'milestone';
      return `${ev ? '' : seg('kind', [['milestone', '⭐ Milestone'], ['note', '📝 Note']], kind)}
        ${whenField(ev ? ev.start : Date.now())}
        ${ev ? `<input type="hidden" name="kind" value="${kind}">` : ''}
        ${when('kind=milestone', field('Title', `<input type="text" name="title" value="${esc(d.title || '')}" placeholder="First smile!">`))}
        ${field(kind === 'note' && ev ? 'Note' : 'Details (optional)', `<textarea name="text">${esc(d.text ?? d.note ?? '')}</textarea>`)}
        ${when('kind=milestone', `<div class="f"><span class="small muted" style="font-weight:700">PHOTO (OPTIONAL)</span><input type="file" name="photo" accept="image/*" style="margin-top:6px">${d.photo || d.photo_data ? '<p class="small muted">A photo is already attached; choose a new one to replace it.</p>' : ''}</div>`)}
        ${saveBtn(ev ? 'Save changes' : 'Save')}`;
    },
    async save(root, ev) {
      const kind = val(root, 'kind'), text = val(root, 'text'); const start = readWhen(root); if (isErr(start)) return start;
      if (kind === 'note') { if (!text) return 'Type a note.'; return commit(base('note', ev, { start, data: { text } }), 'Note saved'); }
      const title = val(root, 'title'); if (!title) return 'Give the milestone a title.';
      const m = base('milestone', ev, { start, data: { title, text: text || undefined } });
      const file = root.querySelector('[name=photo]')?.files?.[0]; let msg = 'Milestone saved';
      if (file) {
        try {
          if (ctx.remote && store().state.household) { const blob = await compressPhoto(file, 1280, 0.78); m.data.photo = await ctx.remote.uploadPhoto(store().state.household.id, m.id, blob); m.data.photo_data = undefined; }
          else m.data.photo_data = await blobToDataUrl(await compressPhoto(file, 640, 0.7));
        } catch (e) { msg = 'Saved without the photo (photos need a connection)'; }
      }
      return commit(m, msg);
    },
  },
};
