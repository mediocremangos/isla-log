// CSV import: maps a "running log" CSV into app events. Shared by the in-app importer and tools/import-log.mjs.
// Expected columns (header row, case-insensitive): timestamp_mt, type, details, logged_by, notes
// Times are read as America/Boise wall-clock time unless the cell carries its own zone (Z / +hh:mm).
import { parseCsv, toObjects } from './csv.js';
import { hashId, zonedToMs, MIN } from './util.js';
import { makeEvent } from './model.js';

export const IMPORT_TZ = 'America/Boise';

export function parseTimestamp(s, tz = IMPORT_TZ) {
  s = String(s || '').trim(); if (!s) return null;
  if (/(Z|[+-]\d\d:?\d\d)$/.test(s) && /\d{4}-\d\d-\d\d/.test(s)) { const t = Date.parse(s.replace(' ', 'T')); return Number.isFinite(t) ? t : null; }
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (m) return zonedToMs(+m[1], +m[2], +m[3], +m[4], +m[5], tz);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})[ ,]+(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (m) { let h = +m[4]; if (m[6]) { h = h % 12 + (/pm/i.test(m[6]) ? 12 : 0); } return zonedToMs(+m[3], +m[1], +m[2], h, +m[5], tz); }
  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return zonedToMs(+m[1], +m[2], +m[3], 12, 0, tz);
  return null;
}

const num = x => (x == null ? null : parseFloat(x));
function parseFeed(d, extra) {
  const low = d.toLowerCase();
  const oz = low.match(/(\d+(?:\.\d+)?)\s*(?:oz|ounce)/);
  if (oz || /bottle/.test(low)) return { kind: 'bottle', oz: oz ? num(oz[1]) : null, milk: /formula/.test(low) ? 'formula' : 'breast' };
  const out = { kind: 'breast', left_sec: 0, right_sec: 0 };
  const hits = [];                                          // [{idx, side, sec}]
  for (const m of low.matchAll(/(\d+)\s*(?:min|m)\w*\.?\s*(?:on\s+)?(left|right|l|r)\b/g)) hits.push({ idx: m.index, side: m[2][0], sec: +m[1] * 60 });
  if (!hits.length) for (const m of low.matchAll(/\b(left|right|l|r)\b\W{0,3}(\d+)\s*(?:min|m)?/g)) hits.push({ idx: m.index, side: m[1][0], sec: +m[2] * 60 });
  if (hits.length) {
    for (const h of hits) { const k = h.side === 'l' ? 'left_sec' : 'right_sec'; if (!out[k]) out[k] = h.sec; }
    out.last_side = hits.sort((x, y) => y.idx - x.idx)[0].side === 'l' ? 'L' : 'R';
  } else {
    const tot = low.match(/(\d+)\s*(?:min|m)\b/);
    if (tot) out.total_sec = +tot[1] * 60;
    out.unknown = true;                                     // breastfeed with no side/duration
  }
  return out;
}
const COLOR_KEYS = [['dark green', 'dark green'], ['green', 'green'], ['black', 'black (meconium)'], ['meconium', 'black (meconium)'], ['yellow', 'yellow'], ['brown', 'brown'], ['orange', 'orange'], ['red', 'red'], ['white', 'white / gray'], ['gray', 'white / gray'], ['grey', 'white / gray']];
function parseDiaper(d) {
  const low = d.toLowerCase();
  const wet = /\b(wet|pee|urine)\b/.test(low), dirty = /\b(dirty|poop|poo|stool|bm|meconium)\b/.test(low), both = /\bboth\b/.test(low);
  const kind = both || (wet && dirty) ? 'both' : dirty ? 'dirty' : wet ? 'wet' : null;
  if (!kind) return null;
  const color = (COLOR_KEYS.find(([k]) => low.includes(k)) || [])[1];
  return color && kind !== 'wet' ? { kind, color } : { kind };
}
function parseWeight(low) {
  const lb = low.match(/(\d+(?:\.\d+)?)\s*(?:lb|lbs|pound)/), oz = low.match(/(\d+(?:\.\d+)?)\s*(?:oz|ounce)/);
  if (!lb && !oz) return null; return (lb ? +lb[1] * 16 : 0) + (oz ? +oz[1] : 0);
}

/** @returns {{events:Array, skipped:Array<{row:number,reason:string}>, notes:string[], counts:Object}} */
export function mapRows(objs, opts = {}) {
  const { tz = IMPORT_TZ, expandDiapers = false } = opts;
  const events = [], skipped = [], notes = [], counts = {};
  const push = (e, row) => { e.id = hashId(`${e.type}|${e.start}|${JSON.stringify(e.data)}|${row.logged_by || ''}`); events.push(e); counts[e.type] = (counts[e.type] || 0) + 1; };
  for (const row of objs) {
    const start = parseTimestamp(row.timestamp_mt || row.timestamp || row.time || row.date, tz);
    if (start == null) { skipped.push({ row: row._row, reason: `unreadable time "${row.timestamp_mt || ''}"` }); continue; }
    const type = (row.type || '').toLowerCase().trim(), d = row.details || '', low = d.toLowerCase();
    const byName = row.logged_by ? row.logged_by.charAt(0).toUpperCase() + row.logged_by.slice(1) : null;
    const base = { start, byName }; const withNote = data => (row.notes ? { ...data, note: row.notes } : data);
    switch (type) {
      case 'feed': case 'feeding': case 'nursing': case 'bottle': {
        const data = withNote(parseFeed(type === 'bottle' && !/bottle/.test(low) ? 'bottle ' + d : d));
        if (data.unknown) notes.push(`Row ${row._row}: breastfeed has no side/duration, so it is logged without a timer (it won't drive the "next side" hint).`);
        push(makeEvent('feed', { ...base, data }), row); break;
      }
      case 'diaper': {
        const data = parseDiaper(d);
        if (!data) { skipped.push({ row: row._row, reason: `diaper type not recognised: "${d}"` }); break; }
        push(makeEvent('diaper', { ...base, data: withNote(data) }), row); break;
      }
      case 'pump': case 'pumping': {
        const l = low.match(/(?:left|l)\W{0,3}(\d+(?:\.\d+)?)/), r = low.match(/(?:right|r)\W{0,3}(\d+(?:\.\d+)?)/), t = low.match(/(\d+(?:\.\d+)?)\s*oz/);
        const data = l || r ? { left_oz: l ? +l[1] : 0, right_oz: r ? +r[1] : 0 } : t ? { left_oz: +t[1] / 2, right_oz: +t[1] / 2, total_only: true } : null;
        if (!data) { skipped.push({ row: row._row, reason: `pump amount not recognised: "${d}"` }); break; }
        push(makeEvent('pump', { ...base, data: withNote(data) }), row); break;
      }
      case 'sleep': case 'nap': {
        const h = low.match(/(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b/), m = low.match(/(\d+)\s*(?:m|min|mins|minutes)\b/);
        const mins = (h ? +h[1] * 60 : 0) + (m ? +m[1] : 0);
        push(makeEvent('sleep', { ...base, end: mins ? start + mins * MIN : null, data: withNote({}) }), row);
        if (!mins) notes.push(`Row ${row._row}: sleep without a duration was imported as still sleeping; fix or delete it in the app.`);
        break;
      }
      case 'temp': case 'temperature': {
        let t = low.match(/(\d{2,3}(?:\.\d+)?)/); if (!t) { skipped.push({ row: row._row, reason: 'no temperature value' }); break; }
        let f = +t[1]; if (f < 45) f = Math.round((f * 9 / 5 + 32) * 10) / 10;
        push(makeEvent('health', { ...base, data: withNote({ kind: 'temp', temp_f: f }) }), row); break;
      }
      case 'weight': case 'growth': {
        const oz = parseWeight(low), len = low.match(/(\d+(?:\.\d+)?)\s*(?:in|")\s*(?:long|length)?/), head = low.match(/head\W{0,3}(\d+(?:\.\d+)?)/);
        const data = {}; if (oz) data.weight_oz = oz; if (head) data.head_in = +head[1];
        const L = low.match(/length\W{0,3}(\d+(?:\.\d+)?)/); if (L) data.length_in = +L[1]; else if (len && !head && !oz) data.length_in = +len[1];
        if (!Object.keys(data).length) { skipped.push({ row: row._row, reason: `growth values not recognised: "${d}"` }); break; }
        if (/birth/.test(low)) data.birth = true;
        push(makeEvent('growth', { ...base, data: withNote(data) }), row); break;
      }
      case 'med': case 'medicine': case 'vitamin': case 'vitamin d': {
        const vit = /vitamin d|vit d/.test(low) || type.startsWith('vitamin');
        push(makeEvent('health', { ...base, data: withNote({ kind: vit ? 'vitd' : 'med', name: vit ? 'Vitamin D' : d.split(/[,:]/)[0].trim(), dose: vit ? (d.match(/\d+\s*(?:iu|drops?|ml)/i) || ['400 IU'])[0] : (d.split(/[,:]/)[1] || '').trim() }) }), row); break;
      }
      case 'symptom': push(makeEvent('health', { ...base, data: withNote({ kind: 'symptom', symptom: d }) }), row); break;
      case 'milestone': push(makeEvent('milestone', { ...base, data: withNote({ title: d }) }), row); break;
      case 'visit': case 'doctor': push(makeEvent('visit', { ...base, data: withNote({ title: d, notes: row.notes || '' }) }), row); break;
      case 'question': push(makeEvent('question', { ...base, data: { text: d } }), row); break;
      case 'note': push(makeEvent('note', { ...base, data: { text: d + (row.notes ? ` (${row.notes})` : '') } }), row); break;
      case 'summary': {
        const counts2 = {}; for (const m of low.matchAll(/(\d+)\s*(wet|dirty)/g)) counts2[m[2]] = +m[1];
        const data = { text: d + (row.notes ? ` (${row.notes})` : ''), backfill: true, ...(Object.keys(counts2).length ? { counts: counts2 } : {}) };
        push(makeEvent('note', { ...base, data }), row);
        if (counts2.wet || counts2.dirty) notes.push(`Row ${row._row}: kept as a note (${counts2.wet || 0} wet, ${counts2.dirty || 0} dirty diapers, no times). Turn on "also create untimed diaper entries" to add them to the totals.`);
        if (expandDiapers) {
          for (const kind of ['wet', 'dirty']) for (let i = 0; i < (counts2[kind] || 0); i++)
            push(makeEvent('diaper', { ...base, data: { kind, backfill: true, note: 'time unknown (from summary)', n: i + 1 } }), { logged_by: row.logged_by + '#' + row._row });
        }
        break;
      }
      default: skipped.push({ row: row._row, reason: `unknown type "${row.type}"` });
    }
  }
  return { events, skipped, notes, counts };
}

export function importCsvText(text, opts) {
  const rows = parseCsv(text);
  if (!rows.length) return { events: [], skipped: [], notes: ['The file is empty.'], counts: {} };
  const objs = toObjects(rows);
  if (!('type' in objs[0] ?? {}) && !rows[0].map(x => x.toLowerCase()).includes('type')) return { events: [], skipped: [], notes: ['No "type" column: expected timestamp_mt,type,details,logged_by,notes.'], counts: {} };
  return mapRows(objs, opts);
}
