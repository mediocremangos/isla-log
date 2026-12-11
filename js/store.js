// Local-first store. Everything the UI shows comes from here; writes are applied locally at once and queued
// (the "dirty" map) until the sync engine pushes them. Works the same in demo mode (nothing ever syncs).
import { isHidden } from './model.js';
import { uid } from './util.js';

export const KEY = 'isla.v1';            // cloud mode
export const DEMO_KEY = 'isla.demo.v1';  // demo mode (no Supabase config): kept separate so the two never mix
export const DEFAULT_SETTINGS = { theme: 'auto', diaperExpand: false };

export function emptyState() {
  return {
    v: 1, mode: 'demo',                 // 'demo' (this phone only) | 'cloud' (Supabase)
    user: null,                         // { id, email, name }
    household: null,                    // { id, baby_name, birth_at(ms), invite_code, join_open }
    members: [],                        // [{ user_id, display_name }]
    events: {},                         // id -> event
    dirty: {},                          // id -> true   (waiting to be pushed)
    lastPull: null,                     // ISO string of newest server updated_at seen
    settings: { ...DEFAULT_SETTINGS },
    timers: { feed: null },             // running feed timer survives app restarts
  };
}

export class Store {
  constructor(storage = globalThis.localStorage, key = KEY) {
    this.storage = storage; this.key = key; this.listeners = new Set(); this._list = null;
    this.state = this._load();
  }
  _load() {
    try {
      const raw = this.storage && this.storage.getItem(this.key);
      if (!raw) return emptyState();
      const s = JSON.parse(raw);
      return { ...emptyState(), ...s, settings: { ...DEFAULT_SETTINGS, ...(s.settings || {}) } };
    } catch (e) { console.warn('load failed', e); return emptyState(); }
  }
  save() { try { this.storage && this.storage.setItem(this.key, JSON.stringify(this.state)); return true; } catch (e) { console.warn('save failed', e); return false; } }
  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(kind = 'data') { this._list = null; this.save(); this.listeners.forEach(fn => { try { fn(kind); } catch (e) { console.error(e); } }); }

  get birth() { return this.state.household?.birth_at ?? null; }
  /** All non-deleted events, newest first. */
  list() {
    if (!this._list) this._list = Object.values(this.state.events).filter(e => !e.deleted && !isHidden(e)).sort((a, b) => b.start - a.start || b.createdAt - a.createdAt);
    return this._list;
  }
  all() { return Object.values(this.state.events); }
  get(id) { return this.state.events[id] || null; }
  pending() { return Object.keys(this.state.dirty).length; }

  /** Create or update an event locally and queue it for sync. */
  upsert(ev) {
    const now = Date.now();
    const prev = this.state.events[ev.id];
    const e = { ...ev, hid: ev.hid || this.state.household?.id || null, updatedAt: Math.max(now, (prev ? prev.updatedAt : 0) + 1) };   // strictly increasing per entry
    if (!prev) { e.by = e.by || this.state.user?.id || null; e.byName = e.byName || this.state.user?.name || null; e.createdAt = e.createdAt || now; }
    this.state.events[e.id] = e; this.state.dirty[e.id] = true;
    this.emit('data'); return e;
  }
  remove(id) { const e = this.state.events[id]; if (!e) return; this.upsert({ ...e, deleted: true }); }
  restore(id) { const e = this.state.events[id]; if (e) this.upsert({ ...e, deleted: false }); }

  /** Merge rows that came from the server. Local un-pushed edits win until they have been pushed. */
  mergeRemote(events) {
    let changed = 0;
    for (const r of events) {
      const cur = this.state.events[r.id];
      if (this.state.dirty[r.id]) continue;
      if (!cur || r.updatedAt >= cur.updatedAt) { this.state.events[r.id] = r; changed++; }
    }
    if (changed) this.emit('remote');
    return changed;
  }
  /** After a successful push: adopt the server's copy unless the user edited it again meanwhile. */
  markPushed(sent, serverEvents) {
    for (const s of serverEvents) {
      const cur = this.state.events[s.id], was = sent[s.id];
      if (cur && was != null && cur.updatedAt === was) { this.state.events[s.id] = s; delete this.state.dirty[s.id]; }
    }
    this.emit('sync');
  }

  setSettings(p) { Object.assign(this.state.settings, p); this.emit('settings'); }
  patch(p, kind = 'meta') { Object.assign(this.state, p); this.emit(kind); }

  exportBackup() {
    return JSON.stringify({ format: 'isla-log-backup', version: 1, exportedAt: new Date().toISOString(), household: this.state.household, events: this.all() }, null, 1);
  }
  importBackup(text) {
    const b = JSON.parse(text);
    if (b.format !== 'isla-log-backup' || !Array.isArray(b.events)) throw new Error('Not a Snacktime backup file.');
    let n = 0; for (const e of b.events) if (!this.state.events[e.id]) { this.upsert({ ...e, hid: this.state.household?.id || e.hid }); n++; }
    return n;
  }
  newId() { return uid(); }
}
