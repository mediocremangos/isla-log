// Sync engine: pushes the outbox, pulls changes, listens for realtime, and reports a status for the UI.
// It talks to a "remote" adapter (see remote-supabase.js). In demo mode there is no remote and nothing happens.
export class Sync {
  constructor(store, remote) {
    this.store = store; this.remote = remote; this.status = { state: remote ? 'idle' : 'local', pending: store.pending() };
    this.listeners = new Set(); this.busy = false; this._unsub = null; this._timer = null; this._again = false;
  }
  onStatus(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _set(state, msg = '') { this.status = { state, msg, pending: this.store.pending() }; this.listeners.forEach(f => f(this.status)); }

  async start() {
    if (!this.remote || !this.store.state.household) return;
    this.stop();
    const hid = this.store.state.household.id;
    try { this._unsub = this.remote.subscribe(hid, ev => { this.store.mergeRemote([ev]); this._set('synced'); }, () => this.sync()); } catch (e) { console.warn('realtime unavailable', e); }
    this._timer = setInterval(() => this.sync(), 60e3);
    await this.sync();
  }
  stop() { if (this._unsub) { try { this._unsub(); } catch {} this._unsub = null; } clearInterval(this._timer); }

  /** push then pull. Safe to call as often as you like (coalesces). */
  async sync() {
    if (!this.remote || !this.store.state.household) return;
    if (this.busy) { this._again = true; return; }
    this.busy = true;
    try {
      this._set('syncing');
      await this.flush();
      await this.pull();
      this._set(this.store.pending() ? 'error' : 'synced');
    } catch (e) {
      const offline = (typeof navigator !== 'undefined' && navigator.onLine === false) || /fetch|network|load failed|timeout/i.test(String(e && e.message));
      this._set(offline ? 'offline' : 'error', String((e && e.message) || e));
    } finally { this.busy = false; if (this._again) { this._again = false; setTimeout(() => this.sync(), 50); } }
  }

  async flush() {
    for (let guard = 0; guard < 50; guard++) {
      const ids = Object.keys(this.store.state.dirty).slice(0, 100);
      if (!ids.length) return;
      const sent = {}, batch = [];
      for (const id of ids) { const e = this.store.state.events[id]; if (!e) { delete this.store.state.dirty[id]; continue; } sent[id] = e.updatedAt; batch.push(e); }
      if (!batch.length) continue;
      const rows = await this.remote.push(batch);
      this.store.markPushed(sent, rows);
    }
  }

  async pull() {
    const since = this.store.state.lastPull;
    const { events, newest } = await this.remote.pull(this.store.state.household.id, since);
    this.store.mergeRemote(events);
    if (newest && (!since || newest > since)) this.store.patch({ lastPull: newest }, 'sync');
  }
}
