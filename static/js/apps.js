import { $, $$, ic, esc, api, S, ACT, on, emit, run, toast, sheet, confirmBox, promptBox, appLabel, avatar, fold, debounce, xhrUpload, tq, fmtMB, toggle, visible } from './util.js';
import { getApps, invalidateApps, togglePin, setAlias } from './data.js';

let mode = 'user', query = '', sortBy = 'name', apps = [], selMode = false;
const sel = new Set();
let root;

const sorters = {
  name: (a, b) => appLabel(a.pkg).localeCompare(appLabel(b.pkg), 'tr'),
  pkg: (a, b) => a.pkg.localeCompare(b.pkg),
  pinned: (a, b) => S.cfg.pinned.includes(b.pkg) - S.cfg.pinned.includes(a.pkg) || sorters.name(a, b),
};

function drawGrid() {
  const host = $('#appGrid', root);
  const q = fold(query);
  const list = apps.filter((a) => !q || fold(a.pkg + ' ' + appLabel(a.pkg)).includes(q)).sort(sorters[sortBy]);
  $('#appCount', root).textContent = `${list.length} uygulama`;
  if (!list.length) { host.innerHTML = `<div class="empty" style="grid-column:1/-1">${ic('box', 30)}<div>Eşleşen uygulama yok.</div></div>`; drawSelbar(); return; }
  host.innerHTML = list.map((a) => `<button class="app-tile ${a.disabled ? 'off' : ''} ${sel.has(a.pkg) ? 'sel' : ''}" data-app="${esc(a.pkg)}">
    ${S.cfg.pinned.includes(a.pkg) ? `<span class="flag" style="color:var(--accent)">${ic('pin', 14)}</span>` : ''}${avatar(a.pkg, 52)}
    <b>${esc(appLabel(a.pkg))}</b><small>${esc(a.pkg)}</small></button>`).join('');
  drawSelbar();
}
function drawSelbar() {
  const bar = $('#selbar', root);
  bar.hidden = !selMode;
  if (!selMode) return;
  bar.innerHTML = `<b>${sel.size} seçili</b><div class="row"><button class="btn sm" data-bulk="stop">Durdur</button><button class="btn sm" data-bulk="clear_cache">Önbellek</button><button class="btn sm" data-bulk="restrict_bg">Arka planı kısıtla</button>
    <button class="btn sm" data-bulk="disable">Devre dışı</button><button class="btn sm" data-bulk="enable">Etkinleştir</button><button class="btn sm danger" data-bulk="uninstall">Kaldır</button><button class="btn sm ghost" data-bulk="none">Bitti</button></div>`;
}

async function load(force = false) {
  const host = $('#appGrid', root);
  host.innerHTML = Array.from({ length: 10 }, () => '<div class="skeleton" style="height:118px;border-radius:22px"></div>').join('');
  try {
    apps = await getApps(mode, force);
    drawGrid();
  } catch (e) {
    host.innerHTML = `<div class="empty" style="grid-column:1/-1">${ic('x', 30)}<div>${esc(e.message)}</div></div>`;
  }
}

async function openApp(pkg) {
  const label = appLabel(pkg);
  const s = sheet({
    title: label,
    wide: true,
    html: `<div class="stack gap-l"><div class="row nowrap">${avatar(pkg, 60)}<div class="grow"><div class="mono ellipsis">${esc(pkg)}</div><div class="row gap-s" id="aBadges" style="margin-top:6px"></div></div></div>
      <div class="row"><button class="btn primary" data-a="launch">${ic('play', 16)}Aç</button><button class="btn" data-a="stop">${ic('stop', 16)}Durdur</button>
        <button class="btn" data-a="pin">${ic('pin', 16)}${S.cfg.pinned.includes(pkg) ? 'Sabitlemeyi kaldır' : 'Sabitle'}</button><button class="btn" data-a="rename">${ic('edit', 16)}Yeniden adlandır</button>
        <button class="btn" data-a="open_info">${ic('ext', 16)}TV’de ayrıntı</button></div>
      <div id="aInfo"><div class="skeleton" style="height:90px"></div></div>
      <div class="grid2"><button class="btn" data-a="clear_cache">Önbelleği temizle</button><button class="btn" data-a="clear_data">Verileri sıfırla</button>
        <a class="btn" href="/api/pull_apk?target=${tq()}&pkg=${encodeURIComponent(pkg)}" download>${ic('download', 16)}APK yedekle</a>
        <button class="btn" data-a="${apps.find((a) => a.pkg === pkg)?.disabled ? 'enable' : 'disable'}">${apps.find((a) => a.pkg === pkg)?.disabled ? 'Etkinleştir' : 'Devre dışı bırak'}</button></div>
      <button class="btn danger" data-a="uninstall">${ic('trash', 16)}Kullanıcıdan kaldır</button></div>`,
    onMount: async (s_) => {
      s_.el.onclick = async (e) => {
        const b = e.target.closest('[data-a]');
        if (!b) return;
        const a = b.dataset.a;
        if (a === 'pin') { const on_ = await togglePin(pkg); b.lastChild.textContent = on_ ? 'Sabitlemeyi kaldır' : 'Sabitle'; drawGrid(); emit('apps-changed'); return; }
        if (a === 'rename') { const n = await promptBox({ title: 'Görünen ad', label: 'Bu uygulamanın panelde görünecek adı', value: label === appLabel(pkg) ? label : '', placeholder: label }); if (n !== null) { await setAlias(pkg, n); drawGrid(); emit('apps-changed'); s_.close(); } return; }
        if (a === 'clear_data' && !(await confirmBox(`${label} uygulamasının tüm verileri (giriş bilgileri dahil) silinecek.`, { title: 'Veriler sıfırlansın mı?', ok: 'Sıfırla', danger: true }))) return;
        if (a === 'uninstall' && !(await confirmBox(`${label} bu kullanıcı için kaldırılacak. Sistem uygulamasıysa Temizlik bölümünden geri yüklenebilir.`, { title: 'Kaldırılsın mı?', ok: 'Kaldır', danger: true }))) return;
        const r = await run(() => api.post('/api/app_action', { pkg, action: a }), a === 'launch' ? `${label} açılıyor` : 'Tamamlandı');
        if (r?.ok && ['uninstall', 'disable', 'enable'].includes(a)) { invalidateApps(); load(true); s_.close(); emit('apps-changed'); }
      };
      try {
        const i = await api.get('/api/app_info', { pkg });
        $('#aBadges', s_.el).innerHTML = `${i.system ? '<span class="badge">Sistem</span>' : '<span class="badge acc">Kullanıcı</span>'}${i.bg_restricted ? '<span class="badge warn">Arka plan kısıtlı</span>' : ''}`;
        $('#aInfo', s_.el).innerHTML = `<div class="kv">${[['Sürüm', i.version ? `${i.version} (${i.version_code || ''})` : '—'], ['Boyut', i.size_mb ? fmtMB(i.size_mb) : '—'], ['Kuran', i.installer || '—'], ['Hedef SDK', i.target_sdk || '—'], ['İlk kurulum', i.first_install || '—'], ['Son güncelleme', i.last_update || '—']].map(([k, v]) => `<div>${k}</div><div>${esc(v)}</div>`).join('')}</div>
          <div class="sep"></div><div class="opt"><div><b>Arka planda çalışmayı kısıtla</b><small>RAM kullanımını düşürür, bildirimler gecikebilir</small></div>${toggle('aBg', i.bg_restricted)}</div>
          <div class="opt"><div><b>Pil optimizasyonundan koru</b><small>Sistem bu uygulamayı kapatmasın</small></div>${toggle('aWl', i.battery_whitelisted)}</div>
          ${i.perms?.length ? `<details style="margin-top:10px"><summary class="btn sm" style="width:fit-content">${ic('shield', 15)}${i.perms.length} izin</summary><div style="margin-top:8px;max-height:260px;overflow:auto">${i.perms.map((p) => `<div class="perm"><span>${esc(p.name.replace('android.permission.', ''))}</span>${toggle('', p.granted, `data-perm="${esc(p.name)}"`)}</div>`).join('')}</div></details>` : ''}`;
        $('#aBg', s_.el).onchange = (e) => run(() => api.post('/api/app_action', { pkg, action: e.target.checked ? 'restrict_bg' : 'allow_bg' }), 'Güncellendi');
        $('#aWl', s_.el).onchange = (e) => run(() => api.post('/api/app_action', { pkg, action: e.target.checked ? 'whitelist' : 'unwhitelist' }), 'Güncellendi');
        s_.el.addEventListener('change', (e) => { const p = e.target.dataset.perm; if (p) run(() => api.post('/api/app_action', { pkg, action: e.target.checked ? 'grant' : 'revoke', permission: p }), 'İzin güncellendi'); });
      } catch (e) { $('#aInfo', s_.el).innerHTML = `<div class="muted small">Ayrıntılar alınamadı: ${esc(e.message)}</div>`; }
    },
  });
}

// APK kurulum
const flags = () => ({ d: $('#fDown', root)?.checked ? 1 : 0, g: $('#fGrant', root)?.checked ? 1 : 0 });
async function installFiles(files) {
  const host = $('#instList', root);
  for (const f of [...files]) {
    if (!/\.apk$/i.test(f.name)) { toast(`${f.name}: yalnızca .apk dosyaları kurulabilir`, 'warn'); continue; }
    const row = document.createElement('div');
    row.className = 'install-row';
    row.innerHTML = `<div class="row between nowrap"><b class="ellipsis">${esc(f.name)}</b><span class="mono small">yükleniyor</span></div><div class="progress"><i></i></div>`;
    host.prepend(row);
    try {
      const d = await xhrUpload(`/api/install_apk?target=${tq()}&name=${encodeURIComponent(f.name)}&downgrade=${flags().d}&grant=${flags().g}`, f, (p) => { row.querySelector('i').style.width = p * 100 + '%'; row.querySelector('.mono').textContent = p >= 1 ? 'kuruluyor…' : Math.round(p * 100) + '%'; });
      row.querySelector('i').style.width = '100%';
      row.querySelector('.mono').innerHTML = d.ok ? '<span class="badge ok">Kuruldu</span>' : `<span class="badge err">Başarısız</span>`;
      if (!d.ok) row.insertAdjacentHTML('beforeend', `<small class="muted">${esc(d.output)}</small>`);
      else { invalidateApps(); emit('apps-changed'); }
    } catch (e) { row.querySelector('.mono').innerHTML = `<span class="badge err">${esc(e.message)}</span>`; }
  }
  if (host.querySelector('.badge.ok')) load(true);
}

async function loadProcs() {
  const host = $('#procList', root);
  host.innerHTML = '<div class="skeleton" style="height:120px"></div>';
  try {
    const r = await api.get('/api/processes');
    host.innerHTML = r.items.slice(0, 14).map((p) => `<div class="li"><span class="li-main"><b>${esc(appLabel(p.name))}</b><small>${esc(p.name)}</small></span><span class="mono">${fmtMB(p.rss_mb)}</span>
      <button class="icon-btn" data-kill="${esc(p.name)}" aria-label="Durdur">${ic('stop', 16)}</button></div>`).join('') || '<div class="muted small">Süreç bulunamadı.</div>';
  } catch (e) { host.innerHTML = `<div class="muted small">${esc(e.message)}</div>`; }
}

export const appsView = {
  id: 'apps',
  render(el) {
    root = el;
    el.innerHTML = `
      <div class="view-head"><div><h1>Uygulamalar</h1><p>Başlat, durdur, kısıtla, yedekle ya da kaldır. Bir uygulamaya dokunarak ayrıntıları aç.</p></div></div>
      <div class="bento">
        <div class="card c8">
          <div class="card-h"><div class="input-group grow" style="max-width:340px"><input class="input" id="appQ" placeholder="Uygulama ara…" type="search" /></div>
            <div class="row"><button class="btn sm" id="btnSel">${ic('select', 15)}Seç</button><button class="btn sm" data-act="apps.refresh" aria-label="Yenile">${ic('refresh', 15)}</button></div></div>
          <div class="row between" style="margin-bottom:14px"><div class="seg" id="appMode"><button data-m="user" class="active">Kullanıcı</button><button data-m="system">Sistem</button><button data-m="disabled">Devre dışı</button><button data-m="all">Tümü</button></div>
            <div class="row"><select class="select" id="appSort" style="width:auto"><option value="name">Ada göre</option><option value="pinned">Sabitlenenler önce</option><option value="pkg">Paket adına göre</option></select><small class="muted" id="appCount"></small></div></div>
          <div class="app-grid" id="appGrid"></div><div class="selbar" id="selbar" hidden></div>
        </div>
        <div class="stack gap c4">
          <div class="card"><div class="card-h"><div class="card-t">${ic('upload', 18)}APK kur</div></div>
            <div class="dropzone" id="apkDrop">${ic('upload', 26)}<b>APK’ları bırak ya da seç</b><small>Doğrudan TV’ye kurulur (en çok 800 MB)</small></div>
            <input type="file" id="apkIn" accept=".apk" multiple hidden />
            <div class="row" style="margin:12px 0 6px"><label class="row small muted"><span class="switch"><input type="checkbox" id="fGrant" /><i></i></span>Tüm izinleri ver</label><label class="row small muted"><span class="switch"><input type="checkbox" id="fDown" /><i></i></span>Eski sürüme izin ver</label></div>
            <form class="input-group" id="urlInst"><input class="input" placeholder="…ya da APK adresi (https://)" /><button class="btn">Kur</button></form>
            <div class="stack gap-s" id="instList" style="margin-top:12px"></div></div>
          <div class="card"><div class="card-h"><div class="card-t">${ic('layers', 18)}Çalışan uygulamalar</div><button class="btn sm" data-act="apps.procs">${ic('refresh', 15)}Tara</button></div>
            <div class="list" id="procList"><div class="muted small">En çok bellek kullananları görmek için “Tara”ya dokun.</div></div></div>
        </div>
      </div>`;
    const dz = $('#apkDrop', el);
    dz.onclick = () => $('#apkIn', el).click();
    ['dragover', 'dragenter'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, () => dz.classList.remove('over')));
    dz.addEventListener('drop', (e) => { e.preventDefault(); installFiles(e.dataTransfer.files); });
    $('#apkIn', el).onchange = (e) => { installFiles(e.target.files); e.target.value = ''; };
    $('#urlInst', el).onsubmit = async (e) => {
      e.preventDefault();
      const url = e.target.querySelector('input').value.trim();
      if (!url) return;
      toast('APK indiriliyor ve kuruluyor…');
      const r = await run(() => api.post('/api/install_url', { url, grant: flags().g, downgrade: flags().d }), 'Kuruldu');
      if (r?.ok) { invalidateApps(); load(true); }
    };
    $('#appQ', el).oninput = debounce((e) => { query = e.target.value; drawGrid(); }, 120);
    $('#appSort', el).onchange = (e) => { sortBy = e.target.value; drawGrid(); };
    $('#appMode', el).onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      mode = b.dataset.m;
      $$('#appMode button', el).forEach((x) => x.classList.toggle('active', x === b));
      load();
    };
    $('#btnSel', el).onclick = (e) => { selMode = !selMode; sel.clear(); e.currentTarget.classList.toggle('primary', selMode); drawGrid(); };
    el.addEventListener('click', async (e) => {
      const t = e.target.closest('[data-app]');
      if (t) { if (selMode) { const p = t.dataset.app; sel.has(p) ? sel.delete(p) : sel.add(p); t.classList.toggle('sel'); drawSelbar(); } else openApp(t.dataset.app); return; }
      const k = e.target.closest('[data-kill]');
      if (k) { await run(() => api.post('/api/app_action', { pkg: k.dataset.kill, action: 'stop' }), 'Durduruldu'); loadProcs(); return; }
      const b = e.target.closest('[data-bulk]');
      if (b) {
        const act = b.dataset.bulk;
        if (act === 'none') { selMode = false; sel.clear(); $('#btnSel', el).classList.remove('primary'); drawGrid(); return; }
        if (!sel.size) return toast('Önce uygulama seçin', 'warn');
        if (act === 'uninstall' && !(await confirmBox(`${sel.size} uygulama kaldırılacak.`, { title: 'Toplu kaldırma', ok: 'Kaldır', danger: true }))) return;
        const r = await run(() => api.post('/api/apps_bulk', { action: act, pkgs: [...sel] }), (x) => x.output);
        sel.clear(); invalidateApps(); load(true); emit('apps-changed');
      }
    });
  },
  show(first) { if (first) { load(); } },
  reset() { invalidateApps(); apps = []; if (root) load(true); },
};
ACT['apps.refresh'] = () => load(true);
ACT['apps.procs'] = loadProcs;
