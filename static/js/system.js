import { $, $$, ic, esc, api, S, ACT, on, emit, run, toast, sheet, confirmBox, toggle, ring, fmtMB, fmtDur, fmtBytes, copyText, visible } from './util.js';

let root, tab = 'general', cfgState = {}, perfT = null, perfPrev = null;
const hist = { cpu: [], ram: [], temp: [], rx: [], tx: [] };
const TABS = [['general', 'Genel'], ['perf', 'Performans'], ['av', 'Görüntü ve ses'], ['net', 'Ağ'], ['power', 'Güç ve geliştirici']];

const sw = (key, label, sub = '', on_ = '1', off = '0') => `<div class="opt"><div><b>${label}</b>${sub ? `<small>${sub}</small>` : ''}</div>
  <label class="switch"><input type="checkbox" data-set="${key}" data-on="${on_}" data-off="${off}" /><i></i></label></div>`;
const sel = (key, label, options) => `<label class="field"><span>${label}</span><select class="select" data-set="${key}">${options.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label>`;

function fillSettings(scope = root) {
  $$('[data-set]', scope).forEach((el) => {
    const v = cfgState[el.dataset.set];
    if (v === undefined) return;
    if (el.type === 'checkbox') el.checked = v === (el.dataset.on || '1');
    else if (el.tagName === 'SELECT') {
      const num = parseFloat(v);
      const hit = [...el.options].find((o) => o.value === v || (!isNaN(num) && parseFloat(o.value) === num));
      if (hit) el.value = hit.value;
    } else el.value = v;
  });
}
async function loadSettings() {
  try { cfgState = await api.get('/api/settings_state'); if (cfgState.window_anim !== undefined) cfgState.anim = cfgState.window_anim; fillSettings(); } catch (e) { toast(e.message, 'err'); }
}

// ---------------------------------------------------------------- sekmeler
const PANES = {
  general: () => `<div class="bento">
    <div class="card c7"><div class="card-h"><div class="card-t">${ic('tv', 18)}Cihaz bilgisi</div><button class="btn sm" data-act="sys.copyinfo">${ic('copy', 15)}Kopyala</button></div><div id="infoKv"><div class="skeleton" style="height:240px"></div></div></div>
    <div class="stack gap c5">
      <div class="card"><div class="card-h"><div class="card-t">${ic('drive', 18)}Depolama</div></div><div id="storBox"></div></div>
      <div class="card"><div class="card-h"><div class="card-t">${ic('home', 18)}Ana ekran (launcher)</div><button class="btn sm" data-act="sys.launchers">${ic('refresh', 15)}</button></div><div class="list" id="launchList"><div class="skeleton" style="height:70px"></div></div>
        <div class="row" style="margin-top:12px"><button class="btn sm" data-lc="disable_google">Google TV’yi devre dışı bırak</button><button class="btn sm" data-lc="enable_google">Geri aç</button></div></div>
      <div class="card"><div class="card-h"><div class="card-t">${ic('bt', 18)}Bluetooth</div><label class="switch"><input type="checkbox" id="btSw" /><i></i></label></div><div id="btBox" class="stack gap-s"></div></div>
    </div></div>`,
  perf: () => `<div class="bento">
    ${[['cpu', 'İşlemci', 'cpu'], ['ram', 'Bellek', 'layers'], ['temp', 'Sıcaklık', 'thermo'], ['net', 'Ağ trafiği', 'signal']].map(([k, t, i]) => `<div class="card c6"><div class="card-h"><div class="card-t">${ic(i, 18)}${t}</div><div class="big" id="v_${k}">—</div></div>
      <div class="spark-wrap"><svg class="spark" id="sp_${k}" viewBox="0 0 300 64" preserveAspectRatio="none"><defs><linearGradient id="sg_${k}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--accent)" stop-opacity=".5"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></linearGradient></defs><path class="a" style="fill:url(#sg_${k})"/><path class="l"/></svg><small class="muted" id="s_${k}"></small></div></div>`).join('')}
    <div class="card c12"><div class="card-h"><div class="card-t">${ic('layers', 18)}Sıcaklık bölgeleri</div><label class="row small muted"><span class="switch"><input type="checkbox" id="perfLive" checked /><i></i></span>Canlı (2 sn)</label></div><div class="chips" id="tempZones"></div></div></div>`,
  av: () => `<div class="bento">
    <div class="card c6"><div class="card-h"><div class="card-t">${ic('tv', 18)}Çözünürlük ve yoğunluk</div></div><p class="muted small" id="resInfo" style="margin-bottom:12px"></p>
      <div class="chips" style="margin-bottom:14px"><button class="chip" data-res="1280x720@213">720p</button><button class="chip" data-res="1920x1080@320">1080p</button><button class="chip" data-res="3840x2160@640">4K</button><button class="chip" data-res="reset">Sıfırla</button></div>
      <form id="resForm" class="grid3"><label class="field"><span>Genişlik</span><input class="input" name="w" inputmode="numeric" placeholder="1920" /></label><label class="field"><span>Yükseklik</span><input class="input" name="h" inputmode="numeric" placeholder="1080" /></label><label class="field"><span>DPI</span><input class="input" name="dpi" inputmode="numeric" placeholder="320" /></label>
      <button class="btn" style="grid-column:1/-1">Özel çözünürlüğü uygula</button></form>
      <div class="sep"></div><b style="display:block;margin-bottom:10px">Taşma (overscan) düzeltme</b>
      <form id="ovForm" class="grid4">${['l:Sol', 't:Üst', 'r:Sağ', 'b:Alt'].map((x) => `<label class="field"><span>${x.split(':')[1]}</span><input class="input" name="${x.split(':')[0]}" inputmode="numeric" value="0" /></label>`).join('')}<button class="btn" style="grid-column:1/-1">Uygula</button></form></div>
    <div class="stack gap c6">
      <div class="card"><div class="card-h"><div class="card-t">${ic('moon', 18)}Arayüz</div></div><div class="seg" data-night style="margin-bottom:12px"><button data-n="yes">Koyu</button><button data-n="no">Açık</button><button data-n="auto">Otomatik</button></div>
        <div class="grid2">${sel('anim', 'Animasyon hızı', [['0', 'Kapalı'], ['0.5', '0.5×'], ['1', '1×'], ['1.5', '1.5×']])}${sel('font_scale', 'Yazı boyutu', [['0.85', 'Küçük'], ['1', 'Normal'], ['1.15', 'Büyük'], ['1.3', 'Çok büyük']])}</div></div>
      <div class="card"><div class="card-h"><div class="card-t">${ic('film', 18)}Ekran koruyucu</div></div>${sw('screensaver_on', 'Ekran koruyucu açık')}${sw('screensaver_sleep', 'Uyumadan önce başlasın')}
        <div class="row" style="margin-top:10px"><button class="btn sm primary" data-ss="start">Şimdi başlat</button><button class="btn sm" data-ss="stop">Durdur</button></div><div style="margin-top:12px">${sel('screen_timeout', 'Ekran zaman aşımı', [['300000', '5 dk'], ['900000', '15 dk'], ['1800000', '30 dk'], ['3600000', '1 saat'], ['2147483647', 'Asla']])}</div></div>
      <div class="card"><div class="card-h"><div class="card-t">${ic('volup', 18)}Ses</div><button class="btn sm" data-act="sys.audio">${ic('refresh', 15)}</button></div><div class="stack gap-s" id="audioBox"><div class="skeleton" style="height:100px"></div></div>
        <div class="sep"></div>${sel('surround', 'Surround (HDMI) çıkışı', [['0', 'Otomatik'], ['1', 'Hiçbir zaman'], ['2', 'Her zaman'], ['3', 'Elle']])}${sw('sound_effects', 'Arayüz ses efektleri')}</div></div></div>`,
  net: () => `<div class="bento">
    <div class="card c6"><div class="card-h"><div class="card-t">${ic('wifi', 18)}Bağlantı</div></div><div id="wifiBox"><div class="skeleton" style="height:150px"></div></div></div>
    <div class="card c6"><div class="card-h"><div class="card-t">${ic('activity', 18)}Gecikme testi</div></div>
      <form id="pingForm" class="input-group"><input class="input" value="1.1.1.1" placeholder="Adres (ör. google.com)" /><select class="select" style="width:84px"><option>4</option><option>8</option></select><button class="btn primary">Ping</button></form><div id="pingOut" style="margin-top:12px"></div></div>
    <div class="card c6"><div class="card-h"><div class="card-t">${ic('shield', 18)}Özel DNS</div></div><p class="card-sub" id="dnsNow"></p>
      <div class="chips" style="margin-bottom:12px">${[['AdGuard (reklam engelleyici)', 'dns.adguard-dns.com'], ['Cloudflare', '1dot1dot1dot1.cloudflare-dns.com'], ['Quad9', 'dns.quad9.net'], ['Google', 'dns.google']].map(([n, h]) => `<button class="chip" data-dns="${h}">${n}</button>`).join('')}<button class="chip" data-dns="@auto">Otomatik</button><button class="chip" data-dns="@off">Kapalı</button></div>
      <form id="dnsForm" class="input-group"><input class="input" placeholder="Özel DNS adı (ör. xxxx.dns.nextdns.io)" /><button class="btn">Uygula</button></form></div>
    <div class="card c6"><div class="card-h"><div class="card-t">${ic('globe', 18)}HTTP proxy</div></div><form id="proxyForm" class="input-group"><input class="input" name="host" placeholder="Adres" /><input class="input" name="port" placeholder="Port" style="max-width:90px" inputmode="numeric" /><button class="btn">Ayarla</button></form>
      <button class="btn sm ghost" id="proxyClear" style="margin-top:8px">Proxy’yi kaldır</button>
      <div class="sep"></div><div class="row"><button class="btn sm" data-wifi="1">Wi‑Fi aç</button><button class="btn sm danger" data-wifi="0">Wi‑Fi kapat</button><button class="btn sm" data-open="wifi">TV’de Wi‑Fi ayarları</button></div></div></div>`,
  power: () => `<div class="bento">
    <div class="card c6"><div class="card-h"><div class="card-t">${ic('terminal', 18)}Geliştirici</div></div>${sw('dev_enabled', 'Geliştirici seçenekleri')}${sw('show_touches', 'Dokunmaları göster')}${sw('pointer_location', 'İşaretçi konumu')}${sw('always_finish', 'Etkinlikleri saklama', 'RAM’i azaltır, uygulamalar yeniden açılır')}
      <div style="margin-top:12px">${sel('stay_on', 'Fişteyken ekran açık kalsın', [['0', 'Kapalı'], ['7', 'Açık']])}</div></div>
    <div class="card c6"><div class="card-h"><div class="card-t">${ic('clock', 18)}Saat ve gizlilik</div></div>${sw('auto_time', 'Saati otomatik ayarla')}${sw('auto_tz', 'Saat dilimini otomatik ayarla')}${sw('time_24', '24 saat biçimi', '', '24', '12')}${sw('limit_ad', 'Reklam takibini sınırla')}
      <form id="tzForm" class="input-group" style="margin-top:12px"><input class="input" placeholder="Saat dilimi: Europe/Istanbul" /><button class="btn">Uygula</button></form></div>
    <div class="card c6"><div class="card-h"><div class="card-t">${ic('input', 18)}HDMI‑CEC</div></div>${sw('cec_enabled', 'HDMI‑CEC açık')}${sw('cec_auto_off', 'Kutu kapanınca TV de kapansın')}${sw('cec_auto_wake', 'Kutu açılınca TV de açılsın')}${sw('cec_vol', 'Ses tuşları TV’yi yönetsin')}
      <div class="row" style="margin-top:12px"><button class="btn sm primary" data-cec="onetouchplay">TV’yi aç (One Touch Play)</button><button class="btn sm" data-act="power.open">Güç menüsü</button></div></div>
    <div class="card c6"><div class="card-h"><div class="card-t">${ic('sliders', 18)}TV’de ayar aç</div></div><div class="chips">${[['main', 'Ana ayarlar'], ['dev', 'Geliştirici'], ['apps', 'Uygulamalar'], ['accessibility', 'Erişilebilirlik'], ['wifi', 'Wi‑Fi'], ['bluetooth', 'Bluetooth'], ['display', 'Ekran'], ['sound', 'Ses'], ['storage', 'Depolama'], ['date', 'Tarih ve saat'], ['locale', 'Dil'], ['keyboard', 'Klavye'], ['privacy', 'Gizlilik'], ['security', 'Güvenlik'], ['defaults', 'Varsayılan uygulamalar'], ['usage', 'Kullanım erişimi'], ['overlay', 'Üstte görüntüleme'], ['notifications', 'Bildirim erişimi'], ['captions', 'Altyazı'], ['all_files', 'Tüm dosya erişimi'], ['about', 'Cihaz hakkında']].map(([k, l]) => `<button class="chip" data-open="${k}">${l}</button>`).join('')}</div></div></div>`,
};

// ---------------------------------------------------------------- Genel
async function loadInfo() {
  const box = $('#infoKv', root);
  try {
    const i = await api.get('/api/sysinfo');
    window.__info = i;
    const rows = [['Model', `${i.manufacturer} ${i.model}`], ['Android', `${i.android} (SDK ${i.sdk})`], ['Güvenlik yaması', i.patch], ['Sürüm', i.build], ['Çekirdek', i.kernel], ['İşlemci', `${i.cpu || i.hardware} × ${i.cores}, ${i.abi}`],
      ['Seri no', i.serial || '—'], ['Wi‑Fi IP', i.wlan_ip || '—'], ['Ethernet IP', i.eth_ip || '—'], ['MAC', i.wlan_mac || i.eth_mac || '—'], ['Saat dilimi', i.timezone], ['Cihaz saati', i.date], ['Çözünürlük', `${i.wm_size.replace('Physical size: ', '')} ${i.wm_density.replace('Physical density: ', '')}`],
      ['Yenileme hızı', i.refresh ? `${i.refresh} Hz` : '—'], ['WebView', i.webview.replace('Current WebView package: ', '') || '—'], ['Google Play Hizmetleri', i.gms || '—'], ['Uygulamalar', `${i.apps_user} kullanıcı, ${i.apps_all} toplam`], ['Önyükleyici', i.bootloader_locked === '1' ? 'Kilitli' : i.bootloader_locked === '0' ? 'Açık' : '—']];
    box.innerHTML = `<div class="kv">${rows.map(([k, v]) => `<div>${k}</div><div class="${/IP|MAC|Seri|Çekirdek/.test(k) ? 'mono' : ''}">${esc(v || '—')}</div>`).join('')}</div>`;
    $('#resInfo', root) && ($('#resInfo', root).textContent = `Şu an: ${i.wm_size.replace('Physical size: ', '')}, ${i.wm_density.replace('Physical density: ', '')}`);
  } catch (e) { box.innerHTML = `<div class="muted small">${esc(e.message)}</div>`; }
}
ACT['sys.copyinfo'] = () => { const i = window.__info; if (i) copyText(Object.entries(i).map(([k, v]) => `${k}: ${v}`).join('\n')); };

function drawStorage() {
  const st = S.status, box = $('#storBox', root);
  if (!box || !st?.connected) return;
  const pct = st.disk_total ? (st.disk_used / st.disk_total) * 100 : 0;
  box.innerHTML = `<div class="row between" style="margin-bottom:8px"><div class="big">${fmtMB(st.disk_used)}<small>/ ${fmtMB(st.disk_total)}</small></div>${ring(pct, { size: 56, stroke: 6 })}</div><div class="bar ${pct > 90 ? 'err' : pct > 75 ? 'warn' : ''}"><i style="width:${pct}%"></i></div>
    <p class="small muted" style="margin-top:8px">${fmtMB(st.disk_avail)} boş. Bellek: ${fmtMB(st.mem_used)} / ${fmtMB(st.mem_total)}. Çalışma süresi: ${fmtDur(st.uptime)}.</p>`;
}
on('status', () => root && drawStorage());

async function loadLaunchers() {
  const box = $('#launchList', root);
  try {
    const r = await api.get('/api/launchers');
    const cur = (r.current || '').split('/')[0];
    box.innerHTML = r.items.map((l) => `<div class="li"><span class="li-ic">${ic('home', 18)}</span><span class="li-main"><b>${esc(l.pkg.split('.').slice(-2).join(' '))}</b><small>${esc(l.component)}</small></span>${l.pkg === cur ? '<span class="badge acc">Aktif</span>' : `<button class="btn sm" data-lset="${esc(l.component)}">Varsayılan yap</button>`}</div>`).join('') || '<div class="muted small">Launcher listesi alınamadı.</div>';
  } catch (e) { box.innerHTML = `<div class="muted small">${esc(e.message)}</div>`; }
}
ACT['sys.launchers'] = loadLaunchers;

async function loadBt() {
  const box = $('#btBox', root);
  try {
    const r = await api.get('/api/bluetooth');
    $('#btSw', root).checked = r.state === 'açık';
    box.innerHTML = `<div class="row"><span class="badge ${r.state === 'açık' ? 'ok' : ''}">${r.state}</span>${r.battery.length ? `<span class="badge">Kumanda pili %${esc(r.battery[0])}</span>` : ''}</div>
      ${r.devices.map((d) => `<div class="li"><span class="li-ic">${ic('bt', 17)}</span><span class="li-main"><b>${esc(d.name || 'Bilinmeyen cihaz')}</b><small class="mono">${esc(d.address)}</small></span></div>`).join('')}
      <div class="row"><button class="btn sm" data-open="bluetooth">TV’de Bluetooth ayarları</button><button class="btn sm ghost" data-act="sys.btraw">Ham çıktı</button></div>`;
    window.__btraw = r.raw;
  } catch (e) { box.innerHTML = `<div class="muted small">${esc(e.message)}</div>`; }
}
ACT['sys.btraw'] = () => sheet({ title: 'Bluetooth ham çıktı', wide: true, html: `<pre class="terminal">${esc(window.__btraw || '')}</pre>` });

// ---------------------------------------------------------------- Performans
function spark(id, arr, max, unit, fmt) {
  const svg = $('#sp_' + id, root);
  if (!svg || arr.length < 2) return;
  const w = 300, h = 64, m = max || Math.max(1, ...arr) * 1.15;
  const pts = arr.map((v, i) => [(i / 59) * w, h - 4 - (Math.min(v, m) / m) * (h - 10)]);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('');
  $('.l', svg).setAttribute('d', d);
  $('.a', svg).setAttribute('d', `${d}L${pts[pts.length - 1][0]} ${h}L${pts[0][0]} ${h}Z`);
}
async function perfTick() {
  if (!root || tab !== 'perf' || S.view !== 'system' || !visible() || !$('#perfLive', root)?.checked) return;
  try {
    const p = await api.get('/api/perf');
    if (perfPrev) {
      const dt = p.cpu_total - perfPrev.cpu_total, di = p.cpu_idle - perfPrev.cpu_idle;
      const cpu = dt > 0 ? Math.max(0, Math.min(100, (100 * (dt - di)) / dt)) : 0;
      const secs = Math.max(0.5, p.ts - perfPrev.ts);
      const rx = Math.max(0, (p.net_rx - perfPrev.net_rx) / secs / 1024), tx = Math.max(0, (p.net_tx - perfPrev.net_tx) / secs / 1024);
      const ram = p.mem_total ? (p.mem_used / p.mem_total) * 100 : 0, temp = p.temps.length ? Math.max(...p.temps.map((t) => t.c)) : 0;
      [['cpu', cpu], ['ram', ram], ['temp', temp], ['rx', rx], ['tx', tx]].forEach(([k, v]) => { hist[k].push(v); if (hist[k].length > 60) hist[k].shift(); });
      $('#v_cpu', root).innerHTML = `${cpu.toFixed(0)}<small>%</small>`; $('#s_cpu', root).textContent = `Yük ortalaması ${p.load}${p.freq_mhz ? `, ${p.freq_mhz} MHz` : ''}`;
      $('#v_ram', root).innerHTML = `${ram.toFixed(0)}<small>%</small>`; $('#s_ram', root).textContent = `${fmtMB(p.mem_used)} / ${fmtMB(p.mem_total)}, takas ${fmtMB(p.swap_used)}`;
      $('#v_temp', root).innerHTML = temp ? `${temp.toFixed(0)}<small>°C</small>` : '—'; $('#s_temp', root).textContent = temp ? 'En sıcak bölge' : 'Sıcaklık okunamadı';
      $('#v_net', root).innerHTML = `${rx > 1024 ? (rx / 1024).toFixed(1) : rx.toFixed(0)}<small>${rx > 1024 ? 'MB/s' : 'KB/s'}</small>`; $('#s_net', root).textContent = `Yükleme ${tx.toFixed(0)} KB/s`;
      spark('cpu', hist.cpu, 100); spark('ram', hist.ram, 100); spark('temp', hist.temp, 100); spark('net', hist.rx);
      $('#tempZones', root).innerHTML = p.temps.map((t) => `<span class="chip">${esc(t.name)} <b>${t.c}°</b></span>`).join('') || '<span class="muted small">Bölge bilgisi yok</span>';
    }
    perfPrev = p;
  } catch {}
}

// ---------------------------------------------------------------- Ses & ağ
async function loadAudio() {
  const box = $('#audioBox', root);
  try {
    const r = await api.get('/api/audio');
    box.innerHTML = r.streams.map((s) => `<div class="row nowrap"><span style="width:72px" class="small muted">${s.name}</span><input type="range" min="0" max="${s.max}" value="${s.level}" data-stream="${s.stream}" style="--p:${(s.level / s.max) * 100}%" /><span class="mono" style="width:26px;text-align:right">${s.level}</span></div>`).join('');
  } catch (e) { box.innerHTML = `<div class="muted small">${esc(e.message)}</div>`; }
}
ACT['sys.audio'] = loadAudio;

async function loadNet() {
  try {
    const i = window.__info || (await api.get('/api/sysinfo'));
    window.__info = i;
    const rssi = +i.rssi || -100, bars = rssi > -55 ? 4 : rssi > -65 ? 3 : rssi > -75 ? 2 : rssi > -90 ? 1 : 0;
    $('#wifiBox', root).innerHTML = `<div class="row between" style="margin-bottom:10px"><div><div class="big" style="font-size:26px">${esc(i.ssid || 'Kablolu / bilinmiyor')}</div><small class="muted">${i.freq ? (+i.freq > 4000 ? '5 GHz' : '2.4 GHz') : ''}</small></div><span class="signal">${[6, 10, 14, 18].map((h, n) => `<i class="${n < bars ? 'on' : ''}" style="height:${h}px"></i>`).join('')}</span></div>
      <div class="kv">${[['IP adresi', i.wlan_ip || i.eth_ip || '—'], ['Sinyal', i.rssi ? `${i.rssi} dBm` : '—'], ['Bağlantı hızı', i.link_speed ? `${i.link_speed} Mbps` : '—'], ['MAC', i.wlan_mac || '—'], ['ADB TCP portu', i.adb_tcp || '5555']].map(([k, v]) => `<div>${k}</div><div class="mono">${esc(v)}</div>`).join('')}</div>`;
    $('#dnsNow', root).textContent = `Şu an: ${i.dns_mode === 'hostname' ? i.dns_spec : i.dns_mode || 'bilinmiyor'}${i.proxy && i.proxy !== 'null' && i.proxy !== ':0' ? `, proxy ${i.proxy}` : ''}`;
  } catch (e) { $('#wifiBox', root).innerHTML = `<div class="muted small">${esc(e.message)}</div>`; }
}

// ---------------------------------------------------------------- olaylar
function bind() {
  root.addEventListener('change', async (e) => {
    const el = e.target;
    if (el.dataset.set) {
      const key = el.dataset.set;
      const value = el.type === 'checkbox' ? (el.checked ? el.dataset.on || '1' : el.dataset.off || '0') : el.value;
      if (key === 'anim') return run(() => api.post('/api/tweaks', { anim_scale: value }), 'Animasyon hızı güncellendi');
      const r = await run(() => api.post('/api/setting', { key, value }), 'Ayar güncellendi');
      if (r?.ok) cfgState[key] = value;
    } else if (el.id === 'btSw') run(() => api.post('/api/bluetooth', { enabled: el.checked }), el.checked ? 'Bluetooth açılıyor' : 'Bluetooth kapatılıyor').then(() => setTimeout(loadBt, 1500));
    else if (el.id === 'perfLive') { perfPrev = null; }
    else if (el.dataset.stream) { el.style.setProperty('--p', (el.value / el.max) * 100 + '%'); el.nextElementSibling.textContent = el.value; run(() => api.post('/api/volume', { stream: +el.dataset.stream, level: +el.value })); }
  });
  root.addEventListener('input', (e) => { const el = e.target; if (el.dataset.stream) { el.style.setProperty('--p', (el.value / el.max) * 100 + '%'); el.nextElementSibling.textContent = el.value; } });
  root.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    const d = t.dataset;
    if (d.sub) { tab = d.sub; drawTabs(); return; }
    if (d.res) {
      if (d.res === 'reset') return run(() => api.post('/api/display', { action: 'reset' }), 'Sıfırlandı').then(loadInfo);
      const [wh, dpi] = d.res.split('@'), [w, h] = wh.split('x');
      if (await confirmBox(`Çözünürlük ${w}×${h} yapılacak. Görüntü gelmezse “Sıfırla” ile geri dönebilirsiniz.`, { title: 'Çözünürlüğü değiştir', ok: 'Uygula' })) run(() => api.post('/api/display', { action: 'size', w, h, dpi }), 'Çözünürlük uygulandı').then(loadInfo);
    }
    if (d.n) { run(() => api.post('/api/display', { action: 'night', mode: d.n }), 'Tema güncellendi'); $$('[data-n]', root).forEach((b) => b.classList.toggle('active', b === t)); }
    if (d.ss) run(() => api.post('/api/screensaver', { action: d.ss }), 'Komut gönderildi');
    if (d.dns) { const v = d.dns; run(() => api.post('/api/dns', v === '@auto' ? { mode: 'opportunistic' } : v === '@off' ? { mode: 'off' } : { mode: 'hostname', specifier: v }), 'DNS güncellendi').then(() => setTimeout(() => { window.__info = null; loadNet(); }, 600)); }
    if (d.wifi) { if (d.wifi === '0' && !(await confirmBox('Wi‑Fi kapanırsa ADB bağlantısı da kopar. Ethernet yoksa cihaza tekrar bağlanamayabilirsiniz.', { title: 'Wi‑Fi kapatılsın mı?', danger: true, ok: 'Kapat' }))) return; run(() => api.post('/api/wifi', { enabled: d.wifi === '1' }), 'Komut gönderildi'); }
    if (d.open) run(() => api.post('/api/open_setting', { setting: d.open }), 'TV’de açıldı');
    if (d.cec) run(() => api.post('/api/hdmi_cec', { action: d.cec }), 'Komut gönderildi');
    if (d.lset) run(() => api.post('/api/launcher', { action: 'set', component: d.lset }), 'Ana ekran değiştirildi').then(() => setTimeout(loadLaunchers, 1200));
    if (d.lc) { if (d.lc === 'disable_google' && !(await confirmBox('Önce başka bir launcher’ı varsayılan yaptığınızdan emin olun; yoksa ana ekran açılmayabilir.', { title: 'Google TV devre dışı bırakılsın mı?', danger: true, ok: 'Devre dışı bırak' }))) return; run(() => api.post('/api/launcher', { action: d.lc }), 'Tamamlandı').then(() => setTimeout(loadLaunchers, 1200)); }
  });
  root.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target, id = f.id, fd = new FormData(f), inp = f.querySelector('input');
    if (id === 'resForm') run(() => api.post('/api/display', { action: 'size', w: fd.get('w'), h: fd.get('h'), dpi: fd.get('dpi') }), 'Çözünürlük uygulandı').then(loadInfo);
    if (id === 'ovForm') run(() => api.post('/api/display', { action: 'overscan', ...Object.fromEntries(fd) }), 'Taşma ayarı uygulandı');
    if (id === 'pingForm') {
      const out = $('#pingOut', root); out.innerHTML = '<div class="skeleton" style="height:56px"></div>';
      try { const r = await api.get('/api/net_test', { host: inp.value, count: f.querySelector('select').value }); out.innerHTML = `<div class="row"><span class="badge ${r.loss === 0 ? 'ok' : r.loss === null ? 'err' : 'warn'}">${r.loss === null ? 'Yanıt yok' : `%${r.loss} kayıp`}</span>${r.avg_ms !== null ? `<span class="badge acc">Ortalama ${r.avg_ms} ms</span>` : ''}</div><pre class="terminal" style="min-height:0;margin-top:10px">${esc(r.output)}</pre>`; } catch (er) { out.innerHTML = `<span class="badge err">${esc(er.message)}</span>`; }
    }
    if (id === 'dnsForm' && inp.value.trim()) run(() => api.post('/api/dns', { mode: 'hostname', specifier: inp.value.trim() }), 'DNS güncellendi').then(() => setTimeout(() => { window.__info = null; loadNet(); }, 600));
    if (id === 'proxyForm') run(() => api.post('/api/proxy', { host: fd.get('host'), port: fd.get('port') }), 'Proxy ayarlandı');
    if (id === 'tzForm' && inp.value.trim()) run(() => api.post('/api/timezone', { tz: inp.value.trim() }), 'Saat dilimi uygulandı');
  });
  root.addEventListener('click', (e) => { if (e.target.id === 'proxyClear') run(() => api.post('/api/proxy', { host: '' }), 'Proxy kaldırıldı'); });
}

function drawTabs() {
  $('#sysTabs', root).innerHTML = TABS.map(([k, l]) => `<button data-sub="${k}" class="${k === tab ? 'active' : ''}">${l}</button>`).join('');
  const pane = $('#sysPane', root);
  pane.innerHTML = PANES[tab]();
  perfPrev = null;
  if (tab === 'general') { loadInfo(); drawStorage(); loadLaunchers(); loadBt(); }
  if (tab === 'av') { loadSettings(); loadAudio(); window.__info ? ($('#resInfo', root).textContent = `Şu an: ${window.__info.wm_size.replace('Physical size: ', '')}, ${window.__info.wm_density.replace('Physical density: ', '')}`) : api.get('/api/sysinfo').then((i) => { window.__info = i; $('#resInfo', root) && ($('#resInfo', root).textContent = `Şu an: ${i.wm_size.replace('Physical size: ', '')}, ${i.wm_density.replace('Physical density: ', '')}`); }).catch(() => {}); }
  if (tab === 'net') loadNet();
  if (tab === 'power') loadSettings();
  if (tab === 'perf') { perfTick(); }
  if (tab === 'av') api.get('/api/sysinfo').then((i) => { const n = (i.night || '').toLowerCase(); $$('[data-n]', root).forEach((b) => b.classList.toggle('active', n.includes(b.dataset.n === 'yes' ? 'yes' : b.dataset.n === 'no' ? 'no' : 'auto'))); }).catch(() => {});
}

export const systemView = {
  id: 'system',
  render(el) {
    root = el;
    el.innerHTML = `<div class="view-head"><div><h1>Sistem</h1><p>Cihaz bilgisi, canlı performans, görüntü, ses, ağ ve geliştirici ayarları.</p></div></div>
      <div class="seg subtabs" id="sysTabs"></div><div id="sysPane"></div>`;
    bind();
    drawTabs();
  },
  show(first) { if (!first && root) { window.__info = null; drawTabs(); } clearInterval(perfT); perfT = setInterval(perfTick, 2000); },
  hide() { clearInterval(perfT); },
  reset() { window.__info = null; if (root) drawTabs(); },
};
