import { $, $$, ic, esc, api, S, ACT, on, emit, run, toast, sheet, closeTopSheet, confirmBox, promptBox, store, fmtClock, fmtDur, visible } from './util.js';
import { initI18n, getLang, setLang } from './i18n.js';
import { loadConfig, saveConfig } from './data.js';
import { buildRemote } from './remote.js';
import { openPalette } from './palette.js';

const NAV = [
  { id: 'remote', label: 'Sahne', short: 'Kumanda', icon: 'tv' },
  { id: 'apps', label: 'Uygulamalar', short: 'Uygulama', icon: 'grid' },
  { id: 'system', label: 'Sistem', short: 'Sistem', icon: 'cpu' },
  { id: 'files', label: 'Dosyalar', short: 'Dosyalar', icon: 'folder' },
  { id: 'auto', label: 'Otomasyon', short: 'Otomasyon', icon: 'wand' },
  { id: 'clean', label: 'Temizlik', short: 'Temizlik', icon: 'sparkle' },
  { id: 'term', label: 'Terminal', short: 'Terminal', icon: 'terminal' },
  { id: 'settings', label: 'Ayarlar', short: 'Ayarlar', icon: 'sliders' },
];
const MOBILE_MAIN = ['remote', 'apps', 'system', 'files'];
export const NAV_ITEMS = NAV;

const LOADERS = {
  remote: () => import('./remote.js').then((m) => m.remoteView),
  apps: () => import('./apps.js').then((m) => m.appsView),
  system: () => import('./system.js').then((m) => m.systemView),
  files: () => import('./files.js').then((m) => m.filesView),
  auto: () => import('./auto.js').then((m) => m.autoView),
  clean: () => import('./clean.js').then((m) => m.cleanView),
  term: () => import('./term.js').then((m) => m.termView),
  settings: () => import('./settings.js').then((m) => m.settingsView),
};
const mounted = {};
let remoteEl = null;

// ---------------------------------------------------------------- tema
const root = document.documentElement;
function applyTheme() {
  const mode = store.get('theme', 'dark');
  const resolved = mode === 'auto' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : mode;
  root.dataset.theme = resolved;
  const acc = store.get('accent', 'default');
  acc === 'default' ? root.removeAttribute('data-accent') : (root.dataset.accent = acc);
  $('meta[name=theme-color]').content = resolved === 'light' ? '#e9ebf0' : '#0b0c10';
  const b = $('#btnTheme');
  if (b) b.innerHTML = ic(mode === 'auto' ? 'palette' : resolved === 'light' ? 'sun' : 'moon', 19);
}
ACT['theme.cycle'] = () => {
  const order = ['dark', 'light', 'auto'];
  const next = order[(order.indexOf(store.get('theme', 'dark')) + 1) % 3];
  store.set('theme', next);
  applyTheme();
  toast({ dark: 'Koyu tema', light: 'Açık tema', auto: 'Sistem temasını izle' }[next]);
};
matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', applyTheme);
on('theme', applyTheme);
export { applyTheme };

// ---------------------------------------------------------------- gezinme
function renderNav() {
  const logo = `<div class="rail-logo" title="Mi TV Panel">${ic('tv', 24)}</div>`;
  $('#rail').innerHTML = logo + NAV.slice(0, 7).map((n) => `<button class="rail-btn" data-go="${n.id}" data-nav="${n.id}" title="${n.label}">${ic(n.icon, 22)}<span>${n.id === 'remote' ? 'Sahne' : n.short}</span></button>`).join('')
    + `<div class="rail-sp"></div><button class="rail-btn" data-go="settings" data-nav="settings" title="Ayarlar">${ic('sliders', 22)}<span>Ayarlar</span></button>`;
  $('#tabbar').innerHTML = MOBILE_MAIN.map((id) => {
    const n = NAV.find((x) => x.id === id);
    return `<button class="tab" data-go="${id}" data-nav="${id}">${ic(n.icon, 22)}<span>${n.short}</span></button>`;
  }).join('') + `<button class="tab" data-act="more.open" data-nav="more">${ic('more', 22, 'ic-dots')}<span>Daha</span></button>`;
  $('#btnActivity').innerHTML = ic('activity', 19);
  $('#btnPower').innerHTML = ic('power', 19);
  $('#kbdHint').textContent = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K';
}
ACT['more.open'] = () => {
  const s = sheet({
    title: 'Daha fazla',
    html: `<div class="list">${NAV.filter((n) => !MOBILE_MAIN.includes(n.id)).map((n) => `<button class="li" data-go="${n.id}" data-sheet-close><span class="li-ic">${ic(n.icon, 20)}</span><span class="li-main"><b>${n.label}</b></span>${ic('right', 18)}</button>`).join('')}
      <button class="li" data-act="palette.open" data-sheet-close><span class="li-ic">${ic('search', 20)}</span><span class="li-main"><b>Ara ya da komut ver</b></span>${ic('right', 18)}</button>
      <button class="li" data-act="activity.open" data-sheet-close><span class="li-ic">${ic('activity', 20)}</span><span class="li-main"><b>Etkinlik günlüğü</b></span>${ic('right', 18)}</button>
      <button class="li" data-act="theme.cycle"><span class="li-ic">${ic('palette', 20)}</span><span class="li-main"><b>Temayı değiştir</b></span></button></div>`,
  });
  return s;
};

export async function go(id, { push = true } = {}) {
  if (!NAV.some((n) => n.id === id)) id = 'remote';
  const prev = S.view;
  if (prev !== id && mounted[prev]?.hide) mounted[prev].hide();
  S.view = id;
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${id}`));
  $$('[data-nav]').forEach((b) => b.classList.toggle('active', b.dataset.nav === id || (b.dataset.nav === 'more' && !MOBILE_MAIN.includes(id))));
  if (push && location.hash !== '#' + id) history.replaceState(null, '', '#' + id);
  const host = $(`#view-${id}`);
  let first = false;
  if (!mounted[id]) {
    first = true;
    try {
      const mod = await LOADERS[id]();
      mounted[id] = mod;
      mod.render(host);
      if (id === 'remote') placeRemote();
    } catch (e) {
      console.error(e);
      host.innerHTML = `<div class="empty">${ic('x', 30)}<div>Bu bölüm yüklenemedi: ${esc(e.message)}</div></div>`;
      mounted[id] = {};
    }
  }
  mounted[id].show?.(first);
  scrollTo({ top: 0 });
}
document.addEventListener('click', (e) => {
  const g = e.target.closest('[data-go]');
  if (g) {
    e.preventDefault();
    go(g.dataset.go);
    return;
  }
  const a = e.target.closest('[data-act]');
  if (a && ACT[a.dataset.act]) ACT[a.dataset.act](a, e);
});
window.addEventListener('hashchange', () => go(location.hash.slice(1), { push: false }));

// ---------------------------------------------------------------- kumanda yerleşimi
function placeRemote() {
  if (!remoteEl) remoteEl = buildRemote();
  const wide = innerWidth >= 1280;
  $('#app').classList.toggle('has-dock', wide);
  const dest = wide ? $('#dock') : $('#remoteSlot');
  if (dest && remoteEl.parentElement !== dest) dest.appendChild(remoteEl);
  const touchOnly = matchMedia('(hover: none)').matches;
  $$('.kbd-only', remoteEl).forEach((e) => (e.hidden = touchOnly));
}
addEventListener('resize', () => placeRemote());

// ---------------------------------------------------------------- durum
let sleepEnd = 0, sleepTick = null;
function setSleep(remaining) {
  sleepEnd = remaining ? Date.now() + remaining * 1000 : 0;
  clearInterval(sleepTick);
  const b = $('#sleepBadge');
  if (!sleepEnd) { b.hidden = true; return; }
  const tick = () => {
    const left = Math.max(0, (sleepEnd - Date.now()) / 1000);
    b.hidden = false;
    b.textContent = `Uyku ${fmtClock(left)}`;
    if (left <= 0) { clearInterval(sleepTick); b.hidden = true; }
  };
  tick();
  sleepTick = setInterval(tick, 1000);
}
on('sleep', setSleep);

let statusBusy = false;
export async function refreshStatus() {
  if (statusBusy) return;
  statusBusy = true;
  const dot = $('#chipDot');
  try {
    const d = await api.get('/api/status');
    S.status = d;
    const dev = S.cfg.devices.find((x) => x.target === S.target);
    $('#chipName').textContent = dev?.name || (d.connected ? `${d.mfr || ''} ${d.model || 'Android TV'}`.trim() : S.target);
    const banner = $('#banner');
    if (d.connected) {
      dot.className = 'dot on';
      $('#chipSub').textContent = d.wake === 'asleep' || d.wake === 'dozing' ? `Uykuda, ${d.latency_ms} ms` : `Android ${d.android || '?'}, ${d.latency_ms} ms`;
      banner.hidden = true;
      const vh = $('#volHint');
      if (vh && d.vol !== '' && d.vol !== undefined) vh.textContent = `Ses ${d.vol}/${d.vol_max || 15}`;
    } else {
      dot.className = d.state === 'unauthorized' ? 'dot warn' : 'dot off';
      $('#chipSub').textContent = d.state === 'unauthorized' ? 'TV’de izin bekleniyor' : 'Bağlı değil';
      banner.className = 'banner' + (d.state === 'unauthorized' ? '' : ' err');
      banner.innerHTML = d.state === 'unauthorized'
        ? `<span class="grow"><b>TV’de ADB iznini onaylayın.</b> Ekranda “USB hata ayıklamaya izin ver” penceresi çıkmış olmalı; “Her zaman izin ver” seçin.</span><button class="btn sm" data-act="device.connect">Tekrar dene</button>`
        : `<span class="grow"><b>${esc(S.target)}</b> adresindeki cihaza ulaşılamıyor. Kutu uyku modunda ya da ağ ayarı değişmiş olabilir.</span><button class="btn sm primary" data-act="device.connect">Bağlan</button><button class="btn sm" data-act="device.open">Cihazlar</button>`;
      banner.hidden = false;
    }
    emit('status', d);
  } catch (e) {
    dot.className = 'dot off';
    $('#chipSub').textContent = e.message;
  } finally {
    statusBusy = false;
  }
  try { setSleep((await api.get('/api/sleep_timer')).remaining); } catch {}
}
on('refresh', () => refreshStatus());
setInterval(() => visible() && refreshStatus(), 9000);
document.addEventListener('visibilitychange', () => visible() && refreshStatus());

ACT['device.connect'] = async () => {
  toast('Bağlanılıyor…');
  const r = await run(() => api.post('/api/connect', { action: 'connect' }));
  if (r) toast(r.output || 'Bağlantı denendi', r.ok ? 'ok' : 'err');
  refreshStatus();
};

// ---------------------------------------------------------------- cihaz çekmecesi
async function switchDevice(target) {
  S.target = target;
  store.set('active_target', target);
  saveConfig({ active: target }).catch(() => {});
  S.status = null;
  emit('device-changed');
  Object.values(mounted).forEach((m) => m.reset?.());
  await refreshStatus();
  mounted[S.view]?.show?.(false);
}
ACT['device.open'] = () => {
  const draw = (s) => {
    const devs = S.cfg.devices;
    s.body.innerHTML = `<div class="stack gap-l">
      <div class="list">${devs.map((d) => `<div class="li ${d.target === S.target ? 'sel' : ''}"><span class="li-ic">${ic('tv', 20)}</span>
        <button class="li-main" style="text-align:left" data-dev="${esc(d.target)}"><b>${esc(d.name)}</b><small class="mono">${esc(d.target)}</small></button>
        ${d.target === S.target ? '<span class="badge acc">Aktif</span>' : `<button class="icon-btn" data-devdel="${esc(d.target)}" aria-label="Sil">${ic('trash', 17)}</button>`}</div>`).join('')}</div>
      <div class="row"><button class="btn primary" data-dc="connect">${ic('link', 16)}Bağlan</button><button class="btn" data-dc="disconnect">Bağlantıyı kes</button><button class="btn" data-dc="kill_server">ADB’yi yeniden başlat</button></div>
      <div class="sep" style="margin:0"></div>
      <form id="addDev" class="stack gap-s"><b>Yeni cihaz ekle</b><div class="input-group"><input class="input" name="name" placeholder="Ad (ör. Yatak odası)" style="max-width:180px" /><input class="input" name="target" placeholder="192.168.1.50:5555" required /><button class="btn">${ic('plus', 16)}Ekle</button></div></form>
      <div class="stack gap-s"><div class="row between"><b>Ağda ara</b><button class="btn sm" id="scanBtn">${ic('search', 15)}Tara</button></div><div id="scanOut" class="chips"></div></div>
      <details><summary class="muted small" style="cursor:pointer">Android 11+ kablosuz eşleştirme</summary>
        <form id="pairForm" class="stack gap-s" style="margin-top:10px"><p class="small muted">TV’de Geliştirici seçenekleri → Kablosuz hata ayıklama → “Eşleştirme koduyla cihaz eşleştir” ekranındaki adresi ve 6 haneli kodu girin.</p>
        <div class="input-group"><input class="input" name="host" placeholder="192.168.1.50:37123" required /><input class="input" name="code" placeholder="123456" inputmode="numeric" maxlength="6" style="max-width:110px" required /><button class="btn">Eşleştir</button></div></form></details>
      <div class="sep" style="margin:0"></div>
      <details open><summary style="cursor:pointer; font-weight:600; font-size:13px;">Nasıl Bağlanılır? (İlk Kurulum Rehberi)</summary>
        <div class="stack gap-s small muted" style="margin-top:10px; line-height:1.55;">
          <div><b>1. Geliştirici Seçeneklerini Aç:</b> TV’de <i>Ayarlar → Cihaz Tercihleri → Hakkında → Derleme</i> üzerine <b>7 kez</b> basın.</div>
          <div><b>2. ADB’yi Aktif Et:</b> <i>Geliştirici Seçenekleri → USB Hata Ayıklama</i> (ve varsa <i>Ağ üzerinden ADB</i>) açın. Bağlanmazsa kapatıp tekrar açın.</div>
          <div><b>3. IP ve Port Gir:</b> TV’deki <i>Ayarlar → Ağ</i> bölümünden IP’yi alıp sonuna <code>:5555</code> ekleyin (ör. <code>192.168.1.50:5555</code>) ve yukarıdan <b>+ Ekle</b>’ye basın.</div>
          <div><b>4. TV Ekranından Onayla:</b> İlk bağlantıda TV ekranında çıkan <i>“Her zaman izin ver”</i> kutucuğunu işaretleyip <b>Tamam</b> deyin.</div>
        </div>
      </details></div>`;
    s.body.onclick = async (e) => {
      const d = e.target.closest('[data-dev]');
      if (d) { await switchDevice(d.dataset.dev); draw(s); return; }
      const del = e.target.closest('[data-devdel]');
      if (del) { await saveConfig({ devices: S.cfg.devices.filter((x) => x.target !== del.dataset.devdel) }); draw(s); return; }
      const c = e.target.closest('[data-dc]');
      if (c) { const r = await run(() => api.post('/api/connect', { action: c.dataset.dc })); if (r) toast(r.output || 'Tamam', r.ok ? 'ok' : 'err'); refreshStatus(); }
    };
    s.body.querySelector('#addDev').onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(e.target), target = f.get('target').trim();
      await run(async () => { await saveConfig({ devices: [...S.cfg.devices.filter((x) => x.target !== target), { name: f.get('name').trim() || 'Cihaz', target: target.includes(':') ? target : target + ':5555' }] }); return { ok: true }; });
      draw(s);
    };
    s.body.querySelector('#scanBtn').onclick = async (e) => {
      e.target.closest('button').disabled = true;
      $('#scanOut', s.body).innerHTML = '<span class="muted small">Ağ taranıyor (5555 portu)…</span>';
      const r = await run(() => api.get('/api/scan_network'));
      $('#scanOut', s.body).innerHTML = r?.devices?.length ? r.devices.map((ip) => `<button class="chip" data-addip="${ip}">${ic('plus', 14)}${ip}</button>`).join('') : '<span class="muted small">Bu ağda ADB açık cihaz bulunamadı.</span>';
      e.target.closest('button').disabled = false;
      $$('[data-addip]', s.body).forEach((b) => (b.onclick = async () => { await saveConfig({ devices: [...S.cfg.devices, { name: 'Yeni cihaz', target: b.dataset.addip + ':5555' }] }); draw(s); }));
    };
    s.body.querySelector('#pairForm').onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const r = await run(() => api.post('/api/connect', { action: 'pair', code: f.get('code'), target: f.get('host').trim() }));
      if (r) toast(r.output, r.ok ? 'ok' : 'err');
    };
  };
  const s = sheet({ title: 'Cihazlar', wide: false, onMount: draw });
};

// ---------------------------------------------------------------- güç
ACT['power.open'] = () => {
  const a = (act, icon, label, sub, cls = '') => `<button class="li ${cls}" data-pw="${act}"><span class="li-ic">${ic(icon, 20)}</span><span class="li-main"><b>${label}</b><small>${sub}</small></span></button>`;
  const s = sheet({
    title: 'Güç ve bellek',
    html: `<div class="stack gap-l">
      <div class="list">${a('sleep', 'moon', 'Uyut', 'Ekranı kapatır, kutu bekleme modunda kalır')}${a('wakeup', 'sun', 'Uyandır', 'Bekleme modundan çıkarır')}
        ${a('ram_boost', 'bolt', 'RAM’i rahatlat', 'Arka plandaki uygulamaları kapatır ve önbelleği temizler')}${a('trim_cache', 'broom', 'Önbelleği temizle', 'Tüm uygulamaların önbelleğini boşaltır')}</div>
      <div><div class="small muted" style="margin-bottom:8px">Uyku zamanlayıcısı</div><div class="chips" id="pwTimer">${[15, 30, 60, 90, 120].map((m) => `<button class="chip" data-m="${m}">${m} dk</button>`).join('')}<button class="chip" data-m="0">İptal</button></div></div>
      <div class="list">${a('reboot', 'refresh', 'Yeniden başlat', 'Cihaz birkaç dakika içinde geri döner', 'warn')}${a('recovery', 'undo', 'Kurtarma modu', 'Recovery ekranına açılır', 'warn')}${a('bootloader', 'cpu', 'Bootloader', 'Fastboot moduna açılır', 'warn')}${a('poweroff', 'power', 'Tamamen kapat', 'Tekrar açmak için fiziksel erişim gerekebilir', 'warn')}</div></div>`,
    onMount: (s_) => {
      s_.el.onclick = async (e) => {
        const b = e.target.closest('[data-pw]');
        if (b) {
          const act = b.dataset.pw;
          if (['reboot', 'recovery', 'bootloader', 'poweroff'].includes(act) && !(await confirmBox('Bu işlem cihazı yeniden başlatır ya da kapatır. Devam edilsin mi?', { title: b.querySelector('b').textContent, ok: 'Devam et', danger: true }))) return;
          const r = await run(() => api.post('/api/system_action', { action: act }));
          if (r) toast(r.output, r.ok ? 'ok' : 'err');
          setTimeout(refreshStatus, 1500);
          return;
        }
        const t = e.target.closest('[data-m]');
        if (t) {
          const r = await run(() => api.post('/api/sleep_timer', { minutes: +t.dataset.m }), +t.dataset.m ? `${t.dataset.m} dk sonra uyutulacak` : 'Zamanlayıcı iptal edildi');
          if (r) setSleep(r.remaining);
        }
      };
    },
  });
};

// ---------------------------------------------------------------- etkinlik günlüğü
ACT['activity.open'] = () => {
  sheet({
    title: 'Etkinlik günlüğü', wide: true,
    html: '<div class="skeleton" style="height:120px"></div>',
    onMount: async (s) => {
      const r = await run(() => api.get('/api/activity'));
      const items = r?.items || [];
      s.body.innerHTML = items.length ? `<div class="list">${items.map((i) => `<div class="li"><span class="li-ic" style="color:var(--${i.ok ? 'ok' : 'danger'})">${ic(i.ok ? 'check' : 'x', 18)}</span><span class="li-main"><b style="font-weight:500">${esc(i.msg)}</b><small>${new Date(i.t * 1000).toLocaleString('tr-TR')} · ${esc(i.src)}</small></span></div>`).join('')}</div>`
        : `<div class="empty">${ic('activity', 28)}<div>Henüz kayıtlı işlem yok.</div></div>`;
    },
  });
};

// ---------------------------------------------------------------- palet & kısayollar
ACT['palette.open'] = () => openPalette({ go, NAV });
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette({ go, NAV }); }
  if (e.key === 'Escape') closeTopSheet();
});

// ---------------------------------------------------------------- kilit
async function checkAuth() {
  const st = await fetch('/api/auth/state').then((r) => r.json()).catch(() => ({}));
  S.info = st;
  if (st.required && !st.ok) { showLock(); return false; }
  return true;
}
function showLock() {
  $('#lock').hidden = false;
  setTimeout(() => $('#lockPin').focus(), 50);
}
on('auth', showLock);
$('#lockForm').onsubmit = async (e) => {
  e.preventDefault();
  try {
    await api.post('/api/auth/login', { pin: $('#lockPin').value });
    $('#lock').hidden = true;
    $('#lockPin').value = '';
    boot(true);
  } catch (err) {
    $('#lockErr').textContent = err.message;
  }
};

async function renderFooter(force = false) {
  const f = $('#appFoot');
  if (!f) return;
  const info = S.info || {};
  let u = null;
  try { u = await api.get(`/api/update_check?force=${force ? '1' : '0'}`); } catch {}
  const cls = !u ? '' : u.status === 'up_to_date' ? 'up' : u.status === 'update_available' ? 'avail' : '';
  const txt = !u ? `v${info.version || '2.0.0'}`
    : u.status === 'up_to_date' ? `Güncel · v${u.current}`
    : u.status === 'update_available' ? `Yeni sürüm: v${u.latest}`
    : `v${u.current} · Güncelleme kontrolü`;
  f.innerHTML = `
    <div class="foot-links">
      <b>${esc(info.app_name || 'KumanDock')}</b>
      <span>·</span>
      <a href="${esc(info.site_url || 'https://onurya.com')}" target="_blank" rel="noopener">${esc(info.author || 'Onur ADIBELLİ')}</a>
      <span>·</span>
      <a href="${esc(info.site_url || 'https://onurya.com')}" target="_blank" rel="noopener">onurya.com</a>
      <span>·</span>
      <a href="${esc(info.repo_url || 'https://github.com/onuradibelli/kumandock')}" target="_blank" rel="noopener">GitHub</a>
    </div>
    <button class="upd-pill ${cls}" id="footUpdBtn" title="Güncellemeyi tekrar kontrol et">${txt}</button>`;
  const langBtn = document.createElement('button');
  langBtn.className = 'upd-pill';
  langBtn.textContent = getLang() === 'en' ? 'TR / EN' : 'TR / EN';
  langBtn.title = 'Dil Değiştir / Switch Language';
  langBtn.onclick = () => setLang(getLang() === 'en' ? 'tr' : 'en');
  f.appendChild(langBtn);
  const btn = $('#footUpdBtn');
  if (btn) btn.onclick = () => {
    if (u && u.status === 'update_available' && u.release_url) window.open(u.release_url, '_blank', 'noopener');
    else renderFooter(true);
  };
}

// ---------------------------------------------------------------- başlangıç
let booted = false;
async function boot(force) {
  if (booted && !force) return;
  booted = true;
  await loadConfig();
  if (!store.get('active_target') && S.cfg.active) S.target = S.cfg.active;
  if (S.info.adb === false) {
    const b = $('#banner');
    b.className = 'banner err';
    b.innerHTML = '<span class="grow"><b>adb bulunamadı.</b> Terminalde <code>brew install android-platform-tools</code> çalıştırın ya da ADB_PATH ayarlayın.</span>';
    b.hidden = false;
  }
  await refreshStatus();
  renderFooter();
  const sp = new URLSearchParams(location.search);
  const sharedRaw = sp.get('share_url') || sp.get('share_text') || '';
  const sharedMatch = sharedRaw.match(/https?:\/\/[^\s]+/);
  if (sharedMatch) {
    history.replaceState({}, '', location.pathname + location.hash);
    run(() => api.post('/api/open_url', { url: sharedMatch[0] }), 'Paylaşılan bağlantı TV’de açıldı');
  }
  await go(location.hash.slice(1) || 'remote', { push: false });
  if (S.info.demo) toast('Deneme modu: cihaz yerine sahte bir TV kullanılıyor', 'warn');
}

(async function init() {
  initI18n();
  applyTheme();
  renderNav();
  $('#views').innerHTML = NAV.map((n) => `<section class="view" id="view-${n.id}" aria-label="${n.label}"></section>`).join('');
  if (await checkAuth()) boot();
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
