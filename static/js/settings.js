import { $, $$, ic, esc, api, S, store, emit, run, toast, confirmBox, promptBox, toggle, copyText, download } from './util.js';
import { loadConfig, saveConfig } from './data.js';
import { getLang, setLang } from './i18n.js';

let root, host = null;
const ACCENTS = [['default', '#ff6a1f', 'Turuncu'], ['ice', '#3fc1ff', 'Buz'], ['rose', '#ff4f9a', 'Gül'], ['mint', '#35e0a1', 'Nane'], ['violet', '#9b7bff', 'Mor'], ['sun', '#ffc83d', 'Güneş']];

function loadQR() {
  return new Promise((res, rej) => {
    if (window.qrcode) return res(window.qrcode);
    const s = document.createElement('script');
    s.src = '/vendor/qrcode.js';
    s.onload = () => res(window.qrcode);
    s.onerror = rej;
    document.head.appendChild(s);
  });
}
async function drawQR(url) {
  const box = $('#qrBox', root);
  try {
    const q = (await loadQR())(0, 'M');
    q.addData(url); q.make();
    box.innerHTML = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  } catch { box.innerHTML = '<span class="muted small">QR oluşturulamadı</span>'; }
}

function draw() {
  const mode = store.get('theme', 'dark'), acc = store.get('accent', 'default');
  const devs = S.cfg.devices || [];
  $('#setBody', root).innerHTML = `
    <div class="bento">
      <div class="card c6"><div class="card-t" style="margin-bottom:14px">${ic('palette', 18)}Görünüm</div>
        <div class="seg" id="themeSeg">${[['dark', 'Koyu'], ['light', 'Açık'], ['auto', 'Sistem']].map(([v, t]) => `<button data-th="${v}" class="${mode === v ? 'active' : ''}">${t}</button>`).join('')}</div>
        <div class="small muted" style="margin:16px 0 8px">Vurgu rengi</div>
        <div class="row gap" id="accSeg">${ACCENTS.map(([v, c, t]) => `<button class="swatch ${acc === v ? 'on' : ''}" data-ac="${v}" style="--c:${c}" aria-label="${t}" title="${t}"></button>`).join('')}</div>
        <div class="small muted" style="margin:16px 0 8px">Dil / Language</div>
        <div class="seg" id="langSeg">${[['tr', 'Türkçe'], ['en', 'English']].map(([v, t]) => `<button data-lang="${v}" class="${getLang() === v ? 'active' : ''}">${t}</button>`).join('')}</div>
        <div class="li" style="margin-top:14px"><span class="li-main"><b>Dokunsal geri bildirim</b><small>Tuşlara basınca titreşim (destekleyen telefonlarda)</small></span>${toggle('setHap', S.haptics)}</div></div>
      <div class="card c6"><div class="card-t" style="margin-bottom:14px">${ic('tv', 18)}Cihazlar</div><div class="list">${devs.map((d, i) => `<div class="li"><span class="li-main"><b>${esc(d.name)}</b><small class="mono">${esc(d.target)}${d.target === S.target ? ' · aktif' : ''}</small></span>
        <button class="icon-btn" data-dren="${i}" aria-label="Adlandır">${ic('edit', 16)}</button>${devs.length > 1 ? `<button class="icon-btn" data-ddel="${i}" aria-label="Sil">${ic('trash', 16)}</button>` : ''}</div>`).join('')}</div>
        <p class="card-sub" style="margin-top:12px">Yeni cihaz eklemek için üstteki cihaz adına dokunun.</p></div>
      <div class="card c6"><div class="card-t" style="margin-bottom:14px">${ic('wifi', 18)}Telefondan bağlan</div>
        <div class="row" style="gap:18px;align-items:center"><div id="qrBox" class="qr"></div><div class="stack gap-s"><div class="small muted">Aynı Wi‑Fi’deki telefonda bu adresi açın:</div><b class="mono" id="lanUrl">…</b>
        <div class="row"><button class="btn sm" id="lanCopy">${ic('copy', 14)}Kopyala</button></div><div class="small muted">Tarayıcı menüsünden “Ana ekrana ekle” ile uygulama gibi kullanın.</div></div></div></div>
      <div class="card c6"><div class="card-t" style="margin-bottom:14px">${ic('lock', 18)}Güvenlik</div>
        <div class="li"><span class="li-main"><b>PIN koruması</b><small id="pinState">Ağdaki herkes paneli açabilir. PIN ile kilitleyin.</small></span><button class="btn sm" id="pinBtn">PIN ayarla</button></div>
        <div class="li"><span class="li-main"><b>Bağlantı bekçisi</b><small>ADB bağlantısı koparsa panel arka planda yeniden bağlanmayı dener</small></span>${toggle('setWd', S.cfg.watchdog !== false)}</div></div>
      <div class="card c6"><div class="card-t" style="margin-bottom:14px">${ic('save', 18)}Yedek</div><p class="card-sub">Cihazlar, uygulama adları, sabitlenenler, sahneler ve görevler tek dosyada.</p>
        <div class="row"><button class="btn" id="expBtn">${ic('download', 15)}Dışa aktar</button><button class="btn" id="impBtn">${ic('upload', 15)}İçe aktar</button><input type="file" id="impFile" accept="application/json" hidden /></div></div>
      <div class="card c6"><div class="card-t" style="margin-bottom:14px">${ic('info', 18)}Hakkında &amp; Güncelleme</div><div class="list" id="aboutList"><div class="skeleton" style="height:70px"></div></div>
        <div class="row" style="margin-top:12px; gap:8px; flex-wrap:wrap;"><button class="btn sm" id="updBtn">Güncellemeyi Kontrol Et</button><button class="btn sm" id="palBtn">Komut paleti (Ctrl/⌘ K)</button></div></div>
      <div class="card c6"><div class="card-t" style="margin-bottom:14px">${ic('keyboard', 18)}Türkçe Klavye (ADBKeyboard)</div>
        <p class="card-sub">TV’ye ç, ğ, ı, ö, ş, ü karakterlerini doğrudan yazabilmek için tek tıkla ADBKeyboard kurun.</p>
        <div class="row" style="margin-top:10px; gap:10px; align-items:center;"><span class="badge" id="akbState">Kontrol ediliyor…</span><button class="btn sm primary" id="akbInstallBtn">Kur &amp; Etkinleştir</button></div></div>
      <div class="card c6"><div class="card-t" style="margin-bottom:14px">${ic('bolt', 18)}Siri Kestirmeleri &amp; Webhook</div>
        <p class="card-sub">iPhone Kestirmeler uygulamasından “URL İçeriğini Al” ile TV’yi sesli yönetin.</p>
        <div class="list" id="whList" style="margin-top:10px"><div class="skeleton" style="height:60px"></div></div>
        <div class="row" style="margin-top:10px; gap:8px;"><button class="btn sm" id="whCopyHome">Ana Ekran URL Kopyala</button><button class="btn sm" id="whRegenBtn">Yeni Anahtar</button></div></div>
    </div>`;
  drawAbout();
}
async function drawAbout(forceUpd = false) {
  try {
    const [h, u] = await Promise.all([
      api.get('/api/host_info'),
      api.get(`/api/update_check?force=${forceUpd ? '1' : '0'}`).catch(() => null),
    ]);
    host = h;
    const updTxt = !u ? 'Kontrol edilemedi'
      : u.status === 'up_to_date' ? `Güncel (v${u.current})`
      : u.status === 'update_available' ? `Yeni sürüm var: v${u.latest}`
      : `v${h.version} · Repo henüz yayınlanmadı`;
    $('#aboutList', root).innerHTML = [
      ['Uygulama', `${h.app_name || 'KumanDock'} v${h.version}`],
      ['Geliştirici', `<a href="${esc(h.site_url || 'https://onurya.com')}" target="_blank" rel="noopener">${esc(h.author || 'Onur ADIBELLİ')} · onurya.com</a>`],
      ['GitHub Repo', `<a href="${esc(h.repo_url || '')}" target="_blank" rel="noopener">${esc((h.repo_url || '').replace('https://', ''))}</a>`],
      ['Güncelleme Durumu', updTxt],
      ['ADB / Hedef', `${h.adb || 'yok'} · ${S.target}`],
    ].map(([k, v]) => `<div class="li"><span class="li-main"><small>${k}</small><b class="mono" style="font-size:13px">${v}</b></span></div>`).join('');
    $('#lanUrl', root).textContent = host.lan_url;
    drawQR(host.lan_url);
    try {
      const [akb, wh] = await Promise.all([api.get('/api/adbkeyboard_status'), api.get('/api/webhook_key')]);
      const st = $('#akbState', root);
      if (st) { st.textContent = akb.installed ? 'Kurulu ✓' : 'Kurulu değil'; st.className = `badge ${akb.installed ? 'ok' : ''}`; }
      const wl = $('#whList', root);
      if (wl && wh.key) {
        host._whHome = `${host.lan_url}/api/webhook?key=${wh.key}&cmd=key&val=home&target=${encodeURIComponent(S.target)}`;
        const whMute = `${host.lan_url}/api/webhook?key=${wh.key}&cmd=key&val=mute&target=${encodeURIComponent(S.target)}`;
        wl.innerHTML = `<div class="li"><span class="li-main"><small>Anahtar</small><b class="mono" style="font-size:12px">${esc(wh.key)}</b></span></div>
          <div class="li"><span class="li-main"><small>Sessiz Örneği</small><b class="mono" style="font-size:11px;word-break:break-all">${esc(whMute)}</b></span></div>`;
      }
    } catch {}
  } catch (e) { $('#aboutList', root).innerHTML = `<div class="muted small">${esc(e.message)}</div>`; }
  try { const a = await fetch('/api/auth/state').then((r) => r.json()); $('#pinState', root).textContent = a.required ? 'PIN etkin: panel her yeni tarayıcıda PIN ister.' : 'Ağdaki herkes paneli açabilir. PIN ile kilitleyin.'; $('#pinBtn', root).textContent = a.required ? 'PIN’i değiştir / kaldır' : 'PIN ayarla'; $('#pinBtn', root).dataset.on = a.required ? '1' : ''; } catch {}
}

async function exportAll() {
  const [cfg, m, sc] = await Promise.all([api.get('/api/config'), api.get('/api/macros'), api.get('/api/schedules')]);
  download(`mitv-yedek-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ app: 'mitv-panel', v: 2, config: cfg, macros: m.macros, schedules: sc.schedules }, null, 2), 'application/json');
}
async function importAll(file) {
  let d;
  try { d = JSON.parse(await file.text()); } catch { return toast('Geçerli bir yedek dosyası değil', 'err'); }
  if (d.app !== 'mitv-panel') return toast('Bu dosya panel yedeği değil', 'err');
  if (!(await confirmBox('Mevcut cihaz, ad, sahne ve görev ayarlarının üzerine yazılacak.', { title: 'Yedek geri yüklensin mi?', ok: 'Geri yükle' }))) return;
  await run(async () => {
    if (d.config) await api.post('/api/config', { devices: d.config.devices, aliases: d.config.aliases, pinned: d.config.pinned, watchdog: d.config.watchdog });
    if (d.macros) await api.post('/api/macros', { macros: d.macros });
    if (d.schedules) await api.post('/api/schedules', { schedules: d.schedules });
    return { ok: true };
  }, 'Yedek geri yüklendi');
  await loadConfig(); emit('config'); emit('apps-changed'); draw();
}

async function pinFlow() {
  const on = $('#pinBtn', root).dataset.on;
  if (on && !(await confirmBox('PIN’i kaldırmak mı, değiştirmek mi istiyorsunuz?', { title: 'PIN', ok: 'Değiştir', danger: false })) ) {
    if (await confirmBox('PIN koruması tamamen kapatılsın mı?', { danger: true, ok: 'Kapat' })) { await run(() => api.post('/api/auth/set_pin', { pin: '' }), 'PIN kaldırıldı'); drawAbout(); }
    return;
  }
  const pin = await promptBox({ title: 'Yeni PIN', label: '4–12 haneli rakam', type: 'password', ok: 'Kaydet' });
  if (pin == null) return;
  if (!/^\d{4,12}$/.test(pin)) return toast('PIN 4–12 rakam olmalı', 'warn');
  await run(() => api.post('/api/auth/set_pin', { pin }), 'PIN ayarlandı');
  drawAbout();
}

export const settingsView = {
  id: 'settings',
  render(el) {
    root = el;
    el.innerHTML = `<div class="view-head"><div><h1>Ayarlar</h1><p>Görünüm, cihazlar, güvenlik ve yedek.</p></div></div><div id="setBody"></div>`;
    el.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const d = b.dataset;
      if (d.th) { store.set('theme', d.th); emit('theme'); draw(); }
      if (d.ac) { store.set('accent', d.ac); emit('theme'); draw(); }
      if (d.lang) { setLang(d.lang); }
      if (d.dren !== undefined) {
        const dv = S.cfg.devices[+d.dren];
        const n = await promptBox({ title: 'Cihaz adı', value: dv.name });
        if (n) { dv.name = n; await saveConfig({ devices: S.cfg.devices }); emit('config'); draw(); }
      }
      if (d.ddel !== undefined) {
        const dv = S.cfg.devices[+d.ddel];
        if (!(await confirmBox(`“${dv.name}” listeden silinsin mi?`, { danger: true, ok: 'Sil' }))) return;
        S.cfg.devices.splice(+d.ddel, 1);
        await saveConfig({ devices: S.cfg.devices });
        if (S.target === dv.target) { S.target = S.cfg.devices[0].target; store.set('target', S.target); emit('device-changed'); }
        emit('config'); draw();
      }
      if (b.id === 'lanCopy' && host) copyText(host.lan_url);
      if (b.id === 'pinBtn') pinFlow();
      if (b.id === 'expBtn') run(exportAll);
      if (b.id === 'impBtn') $('#impFile', el).click();
      if (b.id === 'updBtn') { toast('GitHub üzerinden kontrol ediliyor...'); drawAbout(true); }
      if (b.id === 'akbInstallBtn') { await run(() => api.post('/api/install_adbkeyboard'), 'ADBKeyboard kuruldu ve etkinleştirildi'); drawAbout(); }
      if (b.id === 'whCopyHome' && host?._whHome) copyText(host._whHome);
      if (b.id === 'whRegenBtn') { await run(() => api.post('/api/webhook_key'), 'Yeni webhook anahtarı üretildi'); drawAbout(); }
      if (b.id === 'palBtn') document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
    });
    el.addEventListener('change', async (e) => {
      if (e.target.id === 'setHap') { S.haptics = e.target.checked; store.set('haptics', S.haptics); }
      if (e.target.id === 'setWd') { await run(() => api.post('/api/watchdog', { enabled: e.target.checked }), e.target.checked ? 'Bekçi açık' : 'Bekçi kapalı'); S.cfg.watchdog = e.target.checked; }
      if (e.target.id === 'impFile' && e.target.files[0]) { await importAll(e.target.files[0]); e.target.value = ''; }
    });
  },
  show() { draw(); },
};
