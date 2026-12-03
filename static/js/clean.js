import { $, $$, ic, esc, api, S, ACT, emit, run, toast, confirmBox } from './util.js';
import { invalidateApps } from './data.js';

let root, data = { items: [], extra: [], removed: [] };
const RISK = { düşük: ['ok', 'Düşük risk'], orta: ['warn', 'Orta risk'], bilinmiyor: ['', 'Bilinmiyor'] };
const STATE = { active: ['err', 'Aktif'], disabled: ['ok', 'Devre dışı'], removed: ['', 'Kaldırılmış'], absent: ['', 'Yüklü değil'] };

const row = (i) => `<div class="li"><span class="li-main"><b>${esc(i.label)} <span class="badge ${RISK[i.risk]?.[0] || ''}">${RISK[i.risk]?.[1] || i.risk}</span> <span class="badge ${STATE[i.state][0]}">${STATE[i.state][1]}</span></b>
  <small style="white-space:normal">${esc(i.desc)}</small><small class="mono">${esc(i.pkg)}</small></span>
  <div class="row nowrap">${i.state === 'active' ? `<button class="btn sm primary" data-b="disable" data-pkg="${esc(i.pkg)}">Devre dışı bırak</button><button class="btn sm danger" data-b="uninstall" data-pkg="${esc(i.pkg)}">Kaldır</button>`
    : i.state === 'disabled' ? `<button class="btn sm" data-b="enable" data-pkg="${esc(i.pkg)}">Geri aç</button>` : i.state === 'removed' ? `<button class="btn sm" data-b="restore" data-pkg="${esc(i.pkg)}">Geri yükle</button>` : ''}</div></div>`;

function draw() {
  const safe = data.items.filter((i) => i.risk === 'düşük' && i.state === 'active');
  $('#bloatList', root).innerHTML = data.items.filter((i) => i.state !== 'absent').map(row).join('') || `<div class="empty">${ic('check', 28)}<div>Listedeki paketlerin hiçbiri bu cihazda yok.</div></div>`;
  $('#safeBtn', root).hidden = !safe.length;
  $('#safeBtn', root).innerHTML = `${ic('sparkle', 15)}${safe.length} düşük riskliyi devre dışı bırak`;
  $('#extraList', root).innerHTML = data.extra.filter((i) => i.state !== 'absent').map(row).join('') || '<div class="muted small">Başka Xiaomi/MIUI sistem paketi bulunamadı.</div>';
  $('#extraCount', root).textContent = data.extra.length;
  $('#removedList', root).innerHTML = data.removed.map((p) => `<div class="li"><span class="li-main"><b class="mono" style="font-size:12.5px">${esc(p)}</b><small>Panelden kaldırıldı</small></span><button class="btn sm" data-b="restore" data-pkg="${esc(p)}">Geri yükle</button></div>`).join('') || '<div class="muted small">Panelden kaldırılan paket yok.</div>';
}
async function load() {
  $('#bloatList', root).innerHTML = '<div class="skeleton" style="height:160px"></div>';
  try { data = await api.get('/api/bloatware'); draw(); } catch (e) { $('#bloatList', root).innerHTML = `<div class="muted small">${esc(e.message)}</div>`; }
}
async function hogs() {
  const box = $('#hogList', root);
  box.innerHTML = '<div class="skeleton" style="height:100px"></div>';
  try {
    const r = await api.get('/api/storage_hogs');
    const max = Math.max(1, ...r.items.map((i) => i.mb));
    box.innerHTML = r.items.map((i) => `<div class="stack gap-s" style="padding:6px 0"><div class="row between nowrap"><span class="mono ellipsis">${esc(i.path.replace('/sdcard/', ''))}</span><b>${i.mb} MB</b></div><div class="bar"><i style="width:${(i.mb / max) * 100}%"></i></div></div>`).join('') || '<div class="muted small">Büyük klasör bulunamadı.</div>';
  } catch (e) { box.innerHTML = `<div class="muted small">${esc(e.message)}</div>`; }
}

export const cleanView = {
  id: 'clean',
  render(el) {
    root = el;
    el.innerHTML = `<div class="view-head"><div><h1>Temizlik</h1><p>Cihazı hızlandır: belleği boşalt, reklam ve telemetri servislerini kapat. Devre dışı bırakılan her şey geri açılabilir.</p></div></div>
      <div class="bento">
        <div class="card c4"><div class="card-t" style="margin-bottom:12px">${ic('bolt', 18)}Hızlı bakım</div><div class="stack gap-s">
          <button class="btn block" data-q="ram_boost">RAM’i rahatlat</button><button class="btn block" data-q="trim_cache">Önbelleği temizle</button><button class="btn block" data-act="apps.procs-go">Çalışan uygulamalara bak</button></div></div>
        <div class="card c8"><div class="card-h"><div class="card-t">${ic('drive', 18)}En çok yer kaplayanlar</div><button class="btn sm" id="hogBtn">${ic('search', 15)}Tara</button></div><div id="hogList"><div class="muted small">İndirilenler, Filmler, DCIM ve uygulama verilerini boyuta göre sıralar.</div></div></div>
        <div class="card c12"><div class="card-h"><div class="card-t">${ic('sparkle', 18)}Bilinen gereksiz paketler</div><div class="row"><button class="btn sm primary" id="safeBtn" hidden></button><button class="btn sm" id="reloadBloat">${ic('refresh', 15)}</button></div></div>
          <p class="card-sub">Önce “Devre dışı bırak”ı deneyin; sorun çıkarsa “Geri aç”la döner. “Kaldır” yalnızca bu kullanıcı için siler, “Geri yükle” ile geri gelir.</p><div class="list" id="bloatList"></div></div>
        <div class="card c6"><details><summary class="card-h" style="cursor:pointer;margin:0"><div class="card-t">${ic('search', 18)}Diğer Xiaomi/MIUI paketleri <span class="badge" id="extraCount">0</span></div>${ic('down', 18)}</summary><div class="list" id="extraList" style="margin-top:12px"></div></details></div>
        <div class="card c6"><div class="card-h"><div class="card-t">${ic('undo', 18)}Geri yüklenebilirler</div></div><div class="list" id="removedList"></div></div></div>`;
    el.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.q) { const r = await run(() => api.post('/api/system_action', { action: b.dataset.q })); if (r) toast(r.output, r.ok ? 'ok' : 'err'); emit('refresh'); }
      if (b.id === 'hogBtn') hogs();
      if (b.id === 'reloadBloat') load();
      if (b.dataset.act === 'apps.procs-go') document.querySelector('[data-go="apps"]')?.click();
      if (b.id === 'safeBtn') {
        const list = data.items.filter((i) => i.risk === 'düşük' && i.state === 'active');
        if (!(await confirmBox(`${list.map((i) => i.label).join(', ')} devre dışı bırakılacak. İstediğinizde geri açabilirsiniz.`, { title: `${list.length} paket`, ok: 'Devre dışı bırak' }))) return;
        const r = await run(() => api.post('/api/apps_bulk', { action: 'disable', pkgs: list.map((i) => i.pkg) }), (x) => x.output);
        invalidateApps(); load();
      }
      const a = b.dataset.b;
      if (a) {
        const pkg = b.dataset.pkg;
        if (a === 'uninstall' && !(await confirmBox(`${pkg} bu kullanıcı için kaldırılacak. Geri yükleme listesinden tekrar getirilebilir.`, { title: 'Kaldırılsın mı?', danger: true, ok: 'Kaldır' }))) return;
        await run(() => api.post('/api/app_action', { pkg, action: a }), 'Tamamlandı');
        invalidateApps(); load(); emit('refresh');
      }
    });
  },
  show() { load(); },
  reset() { if (root) load(); },
};
