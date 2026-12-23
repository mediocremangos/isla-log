// Event types, labels and small constructors. An "event" is the one record shape the whole app uses:
//   { id, hid, type, start, end, data, by, byName, deleted, createdAt, updatedAt }   (times are epoch ms)
import { uid } from './util.js';

export const TYPES = ['feed', 'diaper', 'pump', 'stash', 'sleep', 'growth', 'health', 'visit', 'question', 'milestone', 'note'];
export const TYPE_LABEL = { feed: 'Feed', diaper: 'Diaper', pump: 'Pumping', stash: 'Milk bag', sleep: 'Sleep', growth: 'Growth', health: 'Health', visit: 'Doctor visit', question: 'Question', milestone: 'Milestone', note: 'Note' };
export const TYPE_ICON = { feed: '🍼', diaper: '💧', pump: '🥛', stash: '🧊', sleep: '😴', growth: '📏', health: '🌡️', visit: '🩺', question: '❓', milestone: '⭐', note: '📝' };
export const DIAPER_ICON = { wet: '💧', dirty: '💩', both: '💧💩' };
export const DIAPER_LABEL = { wet: 'Wet', dirty: 'Dirty', both: 'Wet + dirty' };
export const STOOL_COLORS = ['black (meconium)', 'dark green', 'green', 'yellow', 'brown', 'orange', 'red', 'white / gray'];
export const SYMPTOMS = ['Spit-up', 'Jaundice', 'Rash', 'Congestion', 'Cough', 'Gas / fussy', 'Cord stump', 'Hiccups', 'Other'];
export const MED_PRESETS = [{ name: 'Vitamin D', dose: '400 IU', kind: 'vitd' }, { name: 'Acetaminophen', dose: '', kind: 'med' }, { name: 'Gas drops', dose: '', kind: 'med' }];

export function makeEvent(type, fields = {}) {
  const t = Date.now();
  return { id: uid(), hid: null, type, start: t, end: null, data: {}, by: null, byName: null, deleted: false, createdAt: t, updatedAt: t, ...fields };
}

/** A diaper's kind normalised to wet | dirty | both (null if it can't be told). Accepts spellings an import or old entry might use. */
export function diaperKind(e) {
  const d = (e && e.data) || {}, raw = String(d.kind || '').toLowerCase();
  const wet = /\b(wet|pee|urine)\b/.test(raw), dirty = /\b(dirty|poop|poo|stool|bm|meconium)\b/.test(raw);
  if (/\b(both|mixed)\b/.test(raw) || (wet && dirty)) return 'both';
  if (dirty) return 'dirty';
  if (wet) return 'wet';
  return null;
}
/** The icon for one entry in a list. Diapers get their own icon per kind (wet / dirty / both); every other type uses its category icon. */
export function iconFor(e) {
  if (e.type === 'diaper') return DIAPER_ICON[diaperKind(e)] || TYPE_ICON.diaper;
  if (e.type === 'health' && e.data && (e.data.kind === 'vitd' || e.data.vitamin_d === true)) return '☀️';
  return TYPE_ICON[e.type] || '•';
}
export const isBreast = e => e.type === 'feed' && e.data.kind === 'breast';
export const isBottle = e => e.type === 'feed' && e.data.kind === 'bottle';
export const isHidden = e => e.type === 'note' && !!e.data && e.data.dismiss === true;   // alert dismissals are stored as hidden notes
export const live = events => events.filter(e => !e.deleted && !isHidden(e));
export const ofType = (events, type) => events.filter(e => !e.deleted && e.type === type);
/** Newest first by start time (epoch ms); ties broken by createdAt, then id, so the order is always the same on every phone. */
export const byStartDesc = (a, b) => (b.start - a.start) || ((b.createdAt || 0) - (a.createdAt || 0)) || String(b.id ?? '').localeCompare(String(a.id ?? ''));

/** One-line human description of an event (used by the timeline, home list and edit sheet title). */
export function describe(e) {
  const d = e.data || {};
  switch (e.type) {
    case 'feed': {
      if (d.kind === 'bottle') return `${d.oz ?? '?'} oz ${d.milk === 'formula' ? 'formula' : 'breast milk'} bottle`;
      const l = Math.round((d.left_sec || 0) / 60), r = Math.round((d.right_sec || 0) / 60);
      if (!l && !r) return 'Breastfed' + (d.unknown ? ' (side/time not noted)' : '');
      return 'Breastfed · ' + [l ? `L ${l}m` : '', r ? `R ${r}m` : ''].filter(Boolean).join(' · ');
    }
    case 'diaper': return `${DIAPER_LABEL[diaperKind(e)] || 'Diaper'}${d.color ? ' · ' + d.color : ''}`;
    case 'pump': return `Pumped ${(+d.left_oz || 0) + (+d.right_oz || 0)} oz` + (d.left_oz || d.right_oz ? ` (L ${d.left_oz || 0} · R ${d.right_oz || 0})` : '');
    case 'stash': return `${d.oz} oz bag · ${d.where || 'fridge'}${d.remaining != null && d.remaining < d.oz ? ` (${d.remaining} left)` : ''}`;
    case 'sleep': return e.end ? 'Slept' : 'Sleeping…';
    case 'growth': return [d.weight_oz ? fmtWeight(d.weight_oz) : '', d.length_in ? `${d.length_in} in` : '', d.head_in ? `head ${d.head_in} in` : ''].filter(Boolean).join(' · ') || 'Growth check';
    case 'health':
      if (d.kind === 'temp') return `Temp ${d.temp_f}°F${d.method ? ' · ' + d.method : ''}`;
      if (d.kind === 'symptom') return `${d.symptom || 'Symptom'}${d.note ? ' · ' + d.note : ''}`;
      return `${d.name || (d.kind === 'vitd' ? 'Vitamin D' : 'Medicine')}${d.dose ? ' · ' + d.dose : ''}`;
    case 'visit': return d.title || 'Doctor visit';
    case 'question': return d.text || '';
    case 'milestone': return d.title || 'Milestone';
    case 'note': return d.text || 'Note';
    default: return e.type;
  }
}

export function fmtWeight(oz) { const lb = Math.floor(oz / 16); const o = Math.round((oz - lb * 16) * 10) / 10; return lb ? `${lb} lb ${o} oz` : `${o} oz`; }
