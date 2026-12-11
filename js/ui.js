// Shared UI plumbing: the app context, small HTML helpers, bottom sheets and toasts.
import { esc } from './util.js';

export const ctx = { store: null, sync: null, remote: null, ui: { tab: 'home', sub: null, filter: 'all', limit: 120 }, render() {}, afterSheet() {} };

/* ----- html helpers ----- */
export const seg = (name, opts, val) => `<div class="seg" data-seg="${name}"><input type="hidden" name="${name}" value="${esc(val)}">${opts.map(([v, l]) => `<button type="button" data-v="${esc(v)}" class="${v === val ? 'on' : ''}">${l}</button>`).join('')}</div>`;
export const chips = (name, opts, val) => `<div class="chips" data-chips="${name}"><input type="hidden" name="${name}" value="${esc(val ?? '')}">${opts.map(o => `<button type="button" data-v="${esc(o)}" class="${o === val ? 'on' : ''}">${esc(o)}</button>`).join('')}</div>`;
export const field = (label, inner) => `<label class="f"><span>${label}</span>${inner}</label>`;
export const when = (cond, inner) => `<div data-when="${cond}">${inner}</div>`;
export const val = (root, name) => { const el = root.querySelector(`[name="${name}"]`); return el ? (el.type === 'checkbox' ? el.checked : el.value.trim()) : ''; };

/** Show/hide [data-when="name=a|b"] blocks according to the current form values. */
export function applyWhen(root) {
  root.querySelectorAll('[data-when]').forEach(el => {
    const [n, vs] = el.dataset.when.split('=');
    const cur = val(root, n);
    el.classList.toggle('hidden', !vs.split('|').includes(String(cur)));
  });
}
export function wireSegs(root) {
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-seg] button, [data-chips] button'); if (!b || !root.contains(b)) return;
    const box = b.parentElement, inp = box.querySelector('input[type=hidden]'), chipMode = box.hasAttribute('data-chips');
    const was = b.classList.contains('on');
    box.querySelectorAll('button').forEach(x => x.classList.remove('on'));
    if (chipMode && was) inp.value = ''; else { b.classList.add('on'); inp.value = b.dataset.v; }
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    applyWhen(root);
  });
}

/* ----- sheets ----- */
let sheetEl = null, onCloseCb = null;
export function openSheet(title, bodyHtml, { onClose } = {}) {
  closeSheet(true);
  const root = document.getElementById('sheet-root');
  root.innerHTML = `<div class="overlay" data-overlay><div class="sheet" role="dialog" aria-label="${esc(title)}"><div class="grab"></div><h2><span>${esc(title)}</span><button class="x" data-act="close-sheet" aria-label="Close">×</button></h2>${bodyHtml}</div></div>`;
  sheetEl = root.querySelector('.sheet'); onCloseCb = onClose || null;
  wireSegs(sheetEl); applyWhen(sheetEl); sheetEl.addEventListener('change', () => applyWhen(sheetEl));
  root.querySelector('[data-overlay]').addEventListener('click', e => { if (e.target.dataset.overlay != null) closeSheet(); });
  return sheetEl;
}
export function closeSheet(silent) {
  const root = document.getElementById('sheet-root'); if (root) root.innerHTML = '';
  sheetEl = null; const cb = onCloseCb; onCloseCb = null; if (cb && !silent) cb(); ctx.afterSheet();
}
export const sheet = () => sheetEl;

/* ----- toast ----- */
let toastTimer = null;
export function toast(msg, undo) {
  const root = document.getElementById('toast-root');
  root.innerHTML = `<div class="toast" role="status"><span>${esc(msg)}</span>${undo ? '<button data-act="toast-undo">Undo</button>' : ''}</div>`;
  const el = root.firstChild;
  if (undo) el.querySelector('button').onclick = () => { undo(); root.innerHTML = ''; };
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { root.innerHTML = ''; }, undo ? 6500 : 3200);
}

/* ----- photos ----- */
export function compressPhoto(file, maxDim = 1280, q = 0.78) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const k = Math.min(1, maxDim / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      c.toBlob(b => (b ? resolve(b) : reject(new Error('could not read photo'))), 'image/jpeg', q);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('could not read photo')); };
    img.src = url;
  });
}
export const blobToDataUrl = b => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
