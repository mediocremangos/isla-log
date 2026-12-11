// Supabase adapter (auth, household RPCs, events table, realtime, photos). Uses the vendored supabase-js UMD build.
const iso = ms => (ms == null ? null : new Date(ms).toISOString());
const ms = s => (s == null ? null : new Date(s).getTime());

const wrap = e => (e instanceof Error ? e : Object.assign(new Error(e.message || String(e)), { code: e.code, status: e.status }));
export const toRow = e => ({ id: e.id, household_id: e.hid, type: e.type, started_at: iso(e.start), ended_at: iso(e.end), data: e.data || {}, logged_by_name: e.byName || null, deleted: !!e.deleted });
export const fromRow = r => ({ id: r.id, hid: r.household_id, type: r.type, start: ms(r.started_at), end: ms(r.ended_at), data: r.data || {}, by: r.logged_by, byName: r.logged_by_name, deleted: !!r.deleted, createdAt: ms(r.created_at), updatedAt: ms(r.updated_at), _updated: r.updated_at });
const hh = h => (h ? { id: h.id, baby_name: h.baby_name, birth_at: ms(h.birth_at), invite_code: h.invite_code, join_open: h.join_open,
  feed_interval_min: h.feed_interval_min ?? 180, snooze_enabled: h.snooze_enabled ?? true, snooze_min: h.snooze_min ?? 15, snoozed_until: ms(h.snoozed_until), snoozed_feed_id: h.snoozed_feed_id || null } : null);

export class SupabaseRemote {
  constructor(cfg, lib = globalThis.supabase) {
    if (!lib || !lib.createClient) throw new Error('supabase-js did not load');
    this.client = lib.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'isla.auth' } });
    this.photoCache = new Map();
  }
  async session() { const { data } = await this.client.auth.getSession(); return data.session ? this._user(data.session.user) : null; }
  _user(u) { return u ? { id: u.id, email: u.email, name: (u.user_metadata && u.user_metadata.display_name) || null } : null; }
  onAuth(fn) { return this.client.auth.onAuthStateChange((ev, s) => fn(ev, s ? this._user(s.user) : null)); }
  async signIn(email, password) {
    const { data, error } = await this.client.auth.signInWithPassword({ email, password }); if (error) throw wrap(error); return this._user(data.user);
  }
  async signUp(email, password, name) {
    const { data, error } = await this.client.auth.signUp({ email, password, options: { data: { display_name: name } } }); if (error) throw wrap(error);
    if (!data.session) return { needsConfirm: true };
    return { user: this._user(data.user) };
  }
  async signOut() { await this.client.auth.signOut(); }
  async resetPassword(email) { const { error } = await this.client.auth.resetPasswordForEmail(email); if (error) throw wrap(error); }

  async myHousehold() {
    const { data: me } = await this.client.auth.getUser();
    const uidv = me && me.user && me.user.id; if (!uidv) return null;
    const { data, error } = await this.client.from('household_members').select('household_id, display_name, households(*)').eq('user_id', uidv).limit(1);
    if (error) throw wrap(error);
    if (!data.length) return null;
    const members = await this.members(data[0].household_id);
    return { household: hh(data[0].households), displayName: data[0].display_name, members };
  }
  async members(hid) {
    const { data, error } = await this.client.from('household_members').select('user_id, display_name').eq('household_id', hid); if (error) throw wrap(error); return data;
  }
  async createHousehold(babyName, birthMs, displayName) {
    const { data, error } = await this.client.rpc('create_household', { p_baby_name: babyName, p_birth_at: iso(birthMs), p_display_name: displayName }); if (error) throw wrap(error); return hh(data);
  }
  async joinHousehold(code, displayName) {
    const { data, error } = await this.client.rpc('join_household', { p_code: code, p_display_name: displayName }); if (error) throw wrap(error); return hh(data);
  }
  async updateHousehold(hid, patch) {
    const row = {}; if ('baby_name' in patch) row.baby_name = patch.baby_name; if ('birth_at' in patch) row.birth_at = iso(patch.birth_at); if ('join_open' in patch) row.join_open = patch.join_open;
    for (const k of ['feed_interval_min', 'snooze_enabled', 'snooze_min']) if (k in patch) row[k] = patch[k];
    const { data, error } = await this.client.from('households').update(row).eq('id', hid).select().single(); if (error) throw wrap(error); return hh(data);
  }
  async getHousehold(hid) {
    const { data, error } = await this.client.from('households').select('*').eq('id', hid).single(); if (error) throw wrap(error); return hh(data);
  }
  /* ---- feed reminders (Web Push) ---- */
  async registerPush(sub, label) {
    const { error } = await this.client.rpc('register_push_subscription', { p_endpoint: sub.endpoint, p_p256dh: sub.keys.p256dh, p_auth: sub.keys.auth, p_user_agent: (globalThis.navigator && navigator.userAgent) || null, p_label: label || null });
    if (error) throw wrap(error);
  }
  async removePush(endpoint) { const { error } = await this.client.from('push_subscriptions').delete().eq('endpoint', endpoint); if (error) throw wrap(error); }
  async pushStatus() { const { data, error } = await this.client.rpc('household_push_status'); if (error) throw wrap(error); return data; }
  async snoozeFeed() { const { data, error } = await this.client.rpc('snooze_feed_reminder'); if (error) throw wrap(error); return ms(data); }
  async testPush() {
    const { data, error } = await this.client.functions.invoke('send-feed-reminders', { body: { action: 'test' } });
    if (error) throw wrap(error); return data;
  }
  async push(events) {
    const { data, error } = await this.client.from('events').upsert(events.map(toRow), { onConflict: 'id' }).select(); if (error) throw wrap(error);
    return data.map(fromRow);
  }
  async pull(hid, since) {
    const out = []; let newest = since || null;
    for (let from = 0; ; from += 1000) {
      let q = this.client.from('events').select('*').eq('household_id', hid).order('updated_at', { ascending: true }).order('id').range(from, from + 999);
      if (since) q = q.gte('updated_at', since);
      const { data, error } = await q; if (error) throw wrap(error);
      for (const r of data) { out.push(fromRow(r)); if (!newest || r.updated_at > newest) newest = r.updated_at; }
      if (data.length < 1000) break;
    }
    return { events: out, newest };
  }
  subscribe(hid, onEvent, onReconnect) {
    let first = true;
    const ch = this.client.channel('events-' + hid)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'events', filter: `household_id=eq.${hid}` }, p => { if (p.new && p.new.id) onEvent(fromRow(p.new)); })
      .subscribe(status => { if (status === 'SUBSCRIBED') { if (!first) onReconnect && onReconnect(); first = false; } });
    return () => this.client.removeChannel(ch);
  }
  async uploadPhoto(hid, id, blob) {
    const path = `${hid}/${id}.jpg`;
    const { error } = await this.client.storage.from('photos').upload(path, blob, { contentType: 'image/jpeg', upsert: true }); if (error) throw wrap(error); return path;
  }
  async photoUrl(path) {
    if (this.photoCache.has(path)) return this.photoCache.get(path);
    const { data, error } = await this.client.storage.from('photos').createSignedUrl(path, 3600); if (error) return null;
    this.photoCache.set(path, data.signedUrl); setTimeout(() => this.photoCache.delete(path), 50 * 60e3); return data.signedUrl;
  }
}
