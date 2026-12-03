import { ic } from './icons.js';

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export { ic };

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const store = {
  get(k, d) {
    try {
      const v = localStorage.getItem('mitv_' + k);
      return v === null ? d : JSON.parse(v);
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem('mitv_' + k, JSON.stringify(v));
    } catch {}
  },
};

// Ortak durum ----------------------------------------------------------------
export const S = {
  target: store.get('active_target', '192.168.1.50:5555'),
  status: null,
  cfg: { devices: [], aliases: {}, pinned: [], removed: [], watchdog: true },
  view: 'remote',
  info: { demo: false, version: '' },
  haptics: store.get('haptics', true),
};

export const ACT = {}; // data-act eylemleri
export const bus = new EventTarget();
export const emit = (n, d) => bus.dispatchEvent(new CustomEvent(n, { detail: d }));
export const on = (n, f) => bus.addEventListener(n, (e) => f(e.detail));

// API ------------------------------------------------------------------------
export class ApiErr extends Error {}

export async function api(path, { method = 'GET', body, query = {}, signal } = {}) {
  const qs = new URLSearchParams({ target: (body && body.target) || S.target, ...query });
  const url = `${path}${path.includes('?') ? '&' : '?'}${qs}`;
  const opt = { method, signal, headers: { 'X-MiTV': '1' } };
  if (body instanceof Blob || body instanceof File) {
    opt.body = body;
  } else if (method !== 'GET') {
    opt.headers['Content-Type'] = 'application/json';
    opt.body = JSON.stringify({ target: S.target, ...body });
  }
  let res;
  try {
    res = await fetch(url, opt);
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new ApiErr('Panel sunucusuna ulaşılamıyor');
  }
  let data = {};
  try {
    data = await res.json();
  } catch {}
  if (res.status === 401) emit('auth');
  if (!res.ok) throw new ApiErr(data.error || `Hata ${res.status}`);
  return data;
}
api.get = (p, query, o = {}) => api(p, { query, ...o });
api.post = (p, body, o = {}) => api(p, { method: 'POST', body, ...o });

// Çağrıyı toast ile sar: sonuç ok:false ise hata gösterir.
export async function run(fn, okMsg) {
  try {
    const r = await fn();
    if (r && r.ok === false) {
      toast(r.output || r.error || 'İşlem başarısız', 'err');
      return r;
    }
    if (okMsg) toast(typeof okMsg === 'function' ? okMsg(r) : okMsg, 'ok');
    if (r && r.warning) toast(r.warning, 'warn');
    return r;
  } catch (e) {
    if (e.name !== 'AbortError') toast(e.message, 'err');
    return null;
  }
}

// Toast ----------------------------------------------------------------------
export function toast(msg, kind = 'info') {
  const host = $('#toasts');
  if (!host) return;
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.setAttribute('role', 'status');
  el.innerHTML = `<span class="toast-dot"></span><span>${esc(String(msg).slice(0, 220))}</span>`;
  host.appendChild(el);
  while (host.children.length > 4) host.firstChild.remove();
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 250);
  }, kind === 'err' ? 4600 : 2600);
}

export function haptic(ms = 8) {
  if (S.haptics && navigator.vibrate) navigator.vibrate(ms);
}

// Sheet / modal --------------------------------------------------------------
let sheetCount = 0;
export function sheet({ title = '', html = '', wide = false, onMount, onClose, className = '' } = {}) {
  const host = $('#sheets');
  const back = document.createElement('div');
  back.className = 'sheet-back';
  back.innerHTML = `<div class="sheet ${wide ? 'wide' : ''} ${className}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="sheet-grab"></div>
    ${title ? `<header class="sheet-head"><h2>${esc(title)}</h2><button class="icon-btn" data-sheet-close aria-label="Kapat">${ic('x', 18)}</button></header>` : ''}
    <div class="sheet-body">${html}</div></div>`;
  host.appendChild(back);
  sheetCount++;
  document.body.classList.add('has-sheet');
  requestAnimationFrame(() => back.classList.add('open'));
  const api_ = {
    el: back.querySelector('.sheet'),
    body: back.querySelector('.sheet-body'),
    close() {
      if (!back.isConnected) return;
      back.classList.remove('open');
      sheetCount--;
      if (!sheetCount) document.body.classList.remove('has-sheet');
      setTimeout(() => back.remove(), 220);
      onClose && onClose();
    },
  };
  back.addEventListener('click', (e) => {
    if (e.target === back || e.target.closest('[data-sheet-close]')) api_.close();
  });
  back._sheet = api_;
  onMount && onMount(api_);
  const first = back.querySelector('[autofocus], input:not([type=checkbox]), textarea');
  if (first && matchMedia('(hover: hover)').matches) setTimeout(() => first.focus(), 60);
  return api_;
}

export function closeTopSheet() {
  const all = $$('#sheets .sheet-back');
  const top = all[all.length - 1];
  if (top) top._sheet.close();
  return !!top;
}

export function confirmBox(text, { title = 'Emin misiniz?', ok = 'Onayla', danger = false } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const s = sheet({
      title,
      className: 'small',
      html: `<p class="sheet-text">${esc(text)}</p>
        <div class="row end gap"><button class="btn" data-sheet-close>Vazgeç</button>
        <button class="btn ${danger ? 'danger' : 'primary'}" data-confirm autofocus>${esc(ok)}</button></div>`,
      onClose: () => !done && resolve(false),
    });
    s.el.querySelector('[data-confirm]').onclick = () => {
      done = true;
      resolve(true);
      s.close();
    };
  });
}

export function promptBox({ title = '', label = '', value = '', placeholder = '', ok = 'Kaydet', type = 'text' } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const s = sheet({
      title,
      className: 'small',
      html: `<form class="stack gap"><label class="field"><span>${esc(label)}</span>
        <input class="input" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off" /></label>
        <div class="row end gap"><button type="button" class="btn" data-sheet-close>Vazgeç</button><button class="btn primary">${esc(ok)}</button></div></form>`,
      onClose: () => !done && resolve(null),
    });
    s.el.querySelector('form').onsubmit = (e) => {
      e.preventDefault();
      done = true;
      resolve(s.el.querySelector('input').value.trim());
      s.close();
    };
  });
}

// Biçimlendirme --------------------------------------------------------------
export const fmtBytes = (n) => {
  n = +n || 0;
  if (n < 1024) return `${n} B`;
  const u = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do {
    n /= 1024;
    i++;
  } while (n >= 1024 && i < u.length - 1);
  return `${n >= 100 ? n.toFixed(0) : n.toFixed(1)} ${u[i]}`;
};
export const fmtMB = (mb) => (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`);
export const fmtDur = (sec) => {
  sec = Math.max(0, Math.floor(sec));
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  if (d) return `${d} g ${h} sa`;
  if (h) return `${h} sa ${m} dk`;
  return `${m} dk ${sec % 60} sn`;
};
export const fmtClock = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
export const debounce = (fn, ms = 200) => {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
};
// Türkçe duyarlı sadeleştirme (arama için)
export const fold = (s) =>
  String(s || '').toLocaleLowerCase('tr').replace(/ı/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ç/g, 'c').replace(/̇/g, '');

export const FRIENDLY = {
  'com.yigitcan.matinee': 'Matinee', 'com.rectv.rectv1': 'RecTV', 'com.ssportplus.dice': 'S Sport Plus',
  'com.spotify.tv.android': 'Spotify', 'io.github.dovecoteescapee.byedpi': 'ByeDPI', 'com.phlox.tvwebbrowser': 'TV Bro',
  'nextapp.fx': 'FX Dosya', 'com.yablio.sendfilestotv': 'Send Files', 'com.atakan.ataktv': 'AtakTV', 'com.gunes.tv': 'GüneşTV',
  'com.sunargames.belestivi': 'BeleşTV', 'dev.vodik7.atvtoolsserver': 'atvTools', 'com.google.android.videos': 'Google TV',
  'ar.tvplayer.tv': 'TV Player', 'com.netflix.ninja': 'Netflix', 'com.google.android.youtube.tv': 'YouTube',
  'com.google.android.youtube.tvunplugged': 'YouTube TV', 'com.amazon.amazonvideo.livingroom': 'Prime Video',
  'com.disney.disneyplus': 'Disney+', 'com.google.android.apps.tv.launcherx': 'Google TV Ana Ekran',
  'com.android.vending': 'Play Store', 'com.android.chrome': 'Chrome', 'org.videolan.vlc': 'VLC', 'com.mxtech.videoplayer.ad': 'MX Player',
};
export const appLabel = (pkg) => S.cfg.aliases?.[pkg] || FRIENDLY[pkg] || prettyPkg(pkg);
export function prettyPkg(pkg) {
  const parts = pkg.split('.').filter((p) => !['com', 'org', 'net', 'android', 'google', 'app', 'apps', 'tv', 'io'].includes(p));
  const last = (parts[parts.length - 1] || pkg.split('.').pop() || pkg).replace(/[_-]/g, ' ');
  return last.charAt(0).toUpperCase() + last.slice(1);
}
const hashStr = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
export function avatar(pkg, size = 44) {
  const h = hashStr(pkg) % 360;
  const label = appLabel(pkg);
  const ini = label.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2) || '•';
  return `<span class="avatar" style="--h:${h};--s:${size}px" aria-hidden="true"><span>${esc(ini)}</span></span>`;
}

// Parça: anahtar (toggle)
export const toggle = (id, checked, attrs = '') =>
  `<label class="switch"><input type="checkbox" id="${id}" ${checked ? 'checked' : ''} ${attrs} /><i></i></label>`;

// Parça: halka gösterge
export function ring(pct, { size = 64, stroke = 6, label = '' } = {}) {
  pct = Math.max(0, Math.min(100, pct || 0));
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  return `<svg class="ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle class="ring-bg" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-width="${stroke}"/>
  <circle class="ring-fg" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-width="${stroke}" stroke-dasharray="${(c * pct) / 100} ${c}" transform="rotate(-90 ${size / 2} ${size / 2})"/>
  <text x="50%" y="50%" dominant-baseline="central" text-anchor="middle">${label || Math.round(pct) + '%'}</text></svg>`;
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const t = document.createElement('textarea');
    t.value = text;
    document.body.appendChild(t);
    t.select();
    document.execCommand('copy');
    t.remove();
  }
  toast('Kopyalandı', 'ok');
}

export function download(filename, text, type = 'text/plain') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function visible() {
  return document.visibilityState === 'visible';
}

// İlerleme çubuklu yükleme (XHR)
export function xhrUpload(url, file, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', url);
    x.setRequestHeader('X-MiTV', '1');
    x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    x.onload = () => {
      let d = {};
      try { d = JSON.parse(x.responseText); } catch {}
      if (x.status === 401) emit('auth');
      x.status >= 400 ? reject(new ApiErr(d.error || `Hata ${x.status}`)) : resolve(d);
    };
    x.onerror = () => reject(new ApiErr('Yükleme sırasında bağlantı koptu'));
    x.send(file);
  });
}
export const tq = () => encodeURIComponent(S.target);
