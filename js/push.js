// Web Push on the phone: ask permission (from a tap), subscribe, and keep the subscription registered with the household.
// iPhone rules: iOS 16.4+, the app must be added to the Home Screen, and permission can only be requested from a tap.
const b64ToBytes = b64 => { const pad = '='.repeat((4 - (b64.length % 4)) % 4), raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(raw, c => c.charCodeAt(0)); };
const sameKey = (buf, bytes) => { if (!buf) return false; const a = new Uint8Array(buf); return a.length === bytes.length && a.every((v, i) => v === bytes[i]); };

export function pushEnv() {
  const ua = navigator.userAgent || '';
  const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = navigator.standalone === true || (matchMedia && matchMedia('(display-mode: standalone)').matches);
  const has = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (!has) return { ok: false, ios, standalone, reason: ios && !standalone ? 'ios-install' : 'unsupported' };
  if (ios && !standalone) return { ok: false, ios, standalone, reason: 'ios-install' };
  return { ok: true, ios, standalone, permission: Notification.permission };
}
export const deviceLabel = () => { const ua = navigator.userAgent || ''; return /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Browser'; };

async function registration() { return navigator.serviceWorker.ready; }
export async function currentSub() { try { return await (await registration()).pushManager.getSubscription(); } catch { return null; } }

let lock = Promise.resolve();   // one subscribe at a time, so app start-up and a tap on the button can't create two subscriptions
function subscribe(vapid) { const run = lock.then(() => doSubscribe(vapid)); lock = run.catch(() => {}); return run; }
async function doSubscribe(vapid) {
  const reg = await registration(), key = b64ToBytes(vapid);
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub.options && sub.options.applicationServerKey, key)) { await sub.unsubscribe(); sub = null; }   // key rotated
  return sub || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
}

/** Call straight from a tap handler: the permission prompt has to be the first thing that happens. */
export async function enablePush(remote, vapid) {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return { ok: false, permission: perm };
  const sub = await subscribe(vapid);
  await remote.registerPush(sub.toJSON(), deviceLabel());
  return { ok: true, permission: perm };
}
export async function disablePush(remote) {
  const sub = await currentSub(); if (!sub) return;
  const endpoint = sub.endpoint;
  try { await remote.removePush(endpoint); } catch { /* offline: the server drops dead endpoints itself */ }
  try { await sub.unsubscribe(); } catch {}
}
/** On app open, if permission is already granted: make sure this phone's subscription is registered (no prompt). */
export async function syncPush(remote, vapid) {
  const env = pushEnv(); if (!env.ok || env.permission !== 'granted' || !vapid) return null;
  const sub = await subscribe(vapid); await remote.registerPush(sub.toJSON(), deviceLabel()); return sub;
}
