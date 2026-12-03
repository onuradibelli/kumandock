import { $, $$, ic, esc, api, S, ACT, run, toast, sheet, confirmBox, promptBox, fmtBytes, xhrUpload, tq, debounce } from './util.js';

let root, path = '/sdcard', entries = [], sortBy = 'name', selMode = false, query = '', searchRes = null;
const sel = new Set();
const EXT = {
  image: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg'], video: ['mp4', 'mkv', 'avi', 'mov', 'webm', 'ts', 'm4v'], audio: ['mp3', 'flac', 'wav', 'm4a', 'ogg', 'aac'],
  text: ['txt', 'log', 'md', 'json', 'xml', 'srt', 'csv', 'ini', 'conf', 'sh', 'yml', 'yaml', 'html', 'js'], archive: ['zip', 'rar', '7z', 'tar', 'gz'], apk: ['apk'],
};
const kind = (name) => { const e = (name.split('.').pop() || '').toLowerCase(); return Object.keys(EXT).find((k) => EXT[k].includes(e)) || 'file'; };
const KIC = { image: 'image', video: 'film', audio: 'music', text: 'file', archive: 'archive', apk: 'box', file: 'file' };
const LOCS = [['/sdcard', 'Dahili'], ['/sdcard/Download', 'İndirilenler'], ['/sdcard/Movies', 'Filmler'], ['/sdcard/DCIM', 'DCIM'], ['/sdcard/Pictures', 'Resimler'], ['/sdcard/Music', 'Müzik'], ['/sdcard/Android/data', 'Uygulama verisi']];
const dl = (p, inline) => `/api/download_file?target=${tq()}&path=${encodeURIComponent(p)}${inline ? '&inline=1' : ''}`;

function sorted() {
  const f = { name: (a, b) => a.name.localeCompare(b.name, 'tr', { numeric: true }), size: (a, b) => b.size - a.size, date: (a, b) => b.modified.localeCompare(a.modified) }[sortBy];
  return [...entries].sort((a, b) => b.is_dir - a.is_dir || f(a, b));
}
function crumbs() {
  const parts = path.split('/').filter(Boolean);
  let acc = '';
  return `<div class="crumbs">${parts.map((p, i) => { acc += '/' + p; return `${i ? ic('right', 13) : ''}<button data-fp="${esc(acc)}">${i === 0 ? 'Dahili depolama' : esc(p)}</button>`; }).join('')}</div>`;
}
function drawList() {
  const host = $('#fileList', root);
  $('#fileCrumbs', root).innerHTML = crumbs();
  $('#upTarget', root).textContent = path;
  $$('#locChips .chip', root).forEach((c) => c.classList.toggle('active', c.dataset.fp === path));
  const rows = searchRes ? searchRes.map((r) => ({ name: r.name, path: r.path, is_dir: false, size: 0, modified: r.path.replace(/\/[^/]*$/, ''), search: true })) : sorted();
  if (!rows.length) { host.innerHTML = `<div class="empty">${ic('folder', 30)}<div>${searchRes ? 'Sonuç bulunamadı.' : 'Bu klasör boş.'}</div></div>`; return; }
  host.innerHTML = rows.map((f) => `<div class="li ${sel.has(f.path) ? 'sel' : ''}" data-row="${esc(f.path)}" data-dir="${f.is_dir ? 1 : 0}" style="cursor:pointer">
    ${selMode ? `<span class="switch" style="transform:scale(.8)"><input type="checkbox" ${sel.has(f.path) ? 'checked' : ''} tabindex="-1" /><i></i></span>` : ''}
    <span class="li-ic ${f.is_dir ? 'file-ic dir' : 'file-ic'}">${ic(f.is_dir ? 'folder' : KIC[kind(f.name)], 19)}</span>
    <span class="li-main"><b>${esc(f.name)}</b><small>${f.search ? esc(f.modified) : f.is_dir ? esc(f.modified) : `${fmtBytes(f.size)}, ${esc(f.modified)}`}</small></span>
    <button class="icon-btn" data-more="${esc(f.path)}" aria-label="İşlemler">${ic('more', 18, 'ic-dots')}</button></div>`).join('');
  drawSelbar();
}
function drawSelbar() {
  const b = $('#fSelbar', root);
  b.hidden = !selMode;
  if (selMode) b.innerHTML = `<b>${sel.size} seçili</b><div class="row"><button class="btn sm" data-bulk="move">Taşı</button><button class="btn sm" data-bulk="copy">Kopyala</button><button class="btn sm danger" data-bulk="delete">Sil</button><button class="btn sm ghost" data-bulk="done">Bitti</button></div>`;
}
async function load(p = path) {
  path = p; searchRes = null; sel.clear();
  $('#fileList', root).innerHTML = Array.from({ length: 6 }, () => '<div class="skeleton" style="height:58px;border-radius:15px"></div>').join('');
  try { const r = await api.get('/api/files', { path }); entries = r.entries; path = r.path; drawList(); }
  catch (e) { $('#fileList', root).innerHTML = `<div class="empty">${ic('x', 30)}<div>${esc(e.message)}</div><small class="dim">Android 11+ sürümlerinde Android/data klasörü kısıtlı olabilir.</small></div>`; $('#fileCrumbs', root).innerHTML = crumbs(); }
}

async function openFile(p) {
  const name = p.split('/').pop(), k = kind(name);
  const prev = k === 'image' ? `<img src="${dl(p, 1)}" style="max-width:100%;max-height:50vh;border-radius:14px;display:block;margin:auto" alt="" />`
    : k === 'video' ? `<video src="${dl(p, 1)}" controls style="width:100%;border-radius:14px;max-height:50vh"></video>` : k === 'audio' ? `<audio src="${dl(p, 1)}" controls style="width:100%"></audio>` : k === 'text' ? '<pre class="terminal" id="txtPrev">Yükleniyor…</pre>' : '';
  const s = sheet({
    title: name, wide: true,
    html: `<div class="stack gap-l">${prev}<div class="mono small muted" style="word-break:break-all">${esc(p)}</div>
      <div class="row"><a class="btn primary" href="${dl(p)}" download>${ic('download', 16)}İndir</a><button class="btn" data-f="open">${ic('tv', 16)}TV’de aç</button><button class="btn" data-f="rename">${ic('edit', 16)}Yeniden adlandır</button>
      <button class="btn" data-f="move">${ic('arrowR', 16)}Taşı</button><button class="btn" data-f="copy">${ic('copy', 16)}Kopyala</button><button class="btn danger" data-f="delete">${ic('trash', 16)}Sil</button></div></div>`,
    onMount: async (s_) => {
      if (k === 'text') fetch(dl(p, 1)).then((r) => r.text()).then((t) => { const el = s_.el.querySelector('#txtPrev'); if (el) el.textContent = t.slice(0, 60000) + (t.length > 60000 ? '\n…' : ''); }).catch(() => {});
      s_.el.onclick = async (e) => {
        const b = e.target.closest('[data-f]');
        if (!b) return;
        const a = b.dataset.f;
        if (await fileAction(a, [p])) s_.close();
      };
    },
  });
}
async function fileAction(a, paths) {
  if (a === 'open') { await run(() => api.post('/api/file_op', { op: 'open', path: paths[0] }), 'TV’de açılıyor'); return false; }
  if (a === 'delete') {
    if (!(await confirmBox(paths.length === 1 ? `${paths[0].split('/').pop()} kalıcı olarak silinecek.` : `${paths.length} öğe kalıcı olarak silinecek.`, { title: 'Silinsin mi?', ok: 'Sil', danger: true }))) return false;
    const r = await run(() => api.post('/api/file_op', { op: 'delete', paths }), 'Silindi');
    if (r?.ok) { load(); return true; } return false;
  }
  if (a === 'rename') {
    const n = await promptBox({ title: 'Yeniden adlandır', label: 'Yeni ad', value: paths[0].split('/').pop() });
    if (!n) return false;
    const r = await run(() => api.post('/api/file_op', { op: 'rename', path: paths[0], name: n }), 'Ad değişti');
    if (r?.ok) { load(); return true; } return false;
  }
  if (a === 'move' || a === 'copy') {
    const d = await promptBox({ title: a === 'move' ? 'Taşı' : 'Kopyala', label: 'Hedef klasör', value: path, ok: a === 'move' ? 'Taşı' : 'Kopyala' });
    if (!d) return false;
    const r = await run(() => api.post('/api/file_op', { op: a, paths, dest: d }), a === 'move' ? 'Taşındı' : 'Kopyalandı');
    if (r?.ok) { load(); return true; } return false;
  }
}
function fileMenu(p, isDir) {
  const s = sheet({
    title: p.split('/').pop(), className: 'small',
    html: `<div class="list">${isDir ? `<button class="li" data-m="enter"><span class="li-ic">${ic('folder', 18)}</span><span class="li-main"><b>Klasörü aç</b></span></button>` : ''}
      <button class="li" data-m="rename"><span class="li-ic">${ic('edit', 18)}</span><span class="li-main"><b>Yeniden adlandır</b></span></button>
      <button class="li" data-m="move"><span class="li-ic">${ic('arrowR', 18)}</span><span class="li-main"><b>Taşı</b></span></button>
      <button class="li" data-m="copy"><span class="li-ic">${ic('copy', 18)}</span><span class="li-main"><b>Kopyala</b></span></button>
      ${isDir ? '' : `<a class="li" href="${dl(p)}" download><span class="li-ic">${ic('download', 18)}</span><span class="li-main"><b>İndir</b></span></a>`}
      <button class="li" data-m="delete"><span class="li-ic" style="color:var(--danger)">${ic('trash', 18)}</span><span class="li-main"><b style="color:var(--danger)">Sil</b></span></button></div>`,
    onMount: (s_) => {
      s_.el.onclick = async (e) => {
        const b = e.target.closest('[data-m]');
        if (!b) return;
        s_.close();
        if (b.dataset.m === 'enter') return load(p);
        fileAction(b.dataset.m, [p]);
      };
    },
  });
}

async function uploadFiles(files) {
  const host = $('#upList', root);
  for (const f of [...files]) {
    const row = document.createElement('div');
    row.className = 'install-row';
    row.innerHTML = `<div class="row between nowrap"><b class="ellipsis">${esc(f.name)}</b><span class="mono small">0%</span></div><div class="progress"><i></i></div>`;
    host.prepend(row);
    try {
      const d = await xhrUpload(`/api/upload_file?target=${tq()}&dir=${encodeURIComponent(path)}&name=${encodeURIComponent(f.name)}`, f, (p) => { row.querySelector('i').style.width = p * 100 + '%'; row.querySelector('.mono').textContent = p >= 1 ? 'cihaza yazılıyor…' : Math.round(p * 100) + '%'; });
      row.querySelector('i').style.width = '100%';
      row.querySelector('.mono').innerHTML = d.ok ? '<span class="badge ok">Gönderildi</span>' : '<span class="badge err">Başarısız</span>';
      if (!d.ok) row.insertAdjacentHTML('beforeend', `<small class="muted">${esc(d.output)}</small>`);
    } catch (e) { row.querySelector('.mono').innerHTML = `<span class="badge err">${esc(e.message)}</span>`; }
  }
  load();
}

export const filesView = {
  id: 'files',
  render(el) {
    root = el;
    el.innerHTML = `<div class="view-head"><div><h1>Dosyalar</h1><p>Cihazın dahili depolamasında gez, dosya gönder, indir, taşı ya da sil.</p></div></div>
      <div class="bento"><div class="card c8"><div class="card-h"><div id="fileCrumbs" class="grow"></div>
        <div class="row"><button class="btn sm" data-act="files.mkdir">${ic('plus', 15)}Klasör</button><button class="btn sm" id="fSel">${ic('select', 15)}Seç</button><button class="btn sm" data-act="files.refresh" aria-label="Yenile">${ic('refresh', 15)}</button></div></div>
        <div class="row between" style="margin-bottom:12px"><input class="input" id="fileQ" type="search" placeholder="Bu klasörde ara…" style="max-width:260px" />
          <select class="select" id="fileSort" style="width:auto"><option value="name">Ada göre</option><option value="size">Boyuta göre</option><option value="date">Tarihe göre</option></select></div>
        <div class="chips" id="locChips" style="margin-bottom:12px">${LOCS.map(([p, l]) => `<button class="chip" data-fp="${p}">${l}</button>`).join('')}</div>
        <div class="list scroll" id="fileList" style="max-height:none"></div><div class="selbar" id="fSelbar" hidden></div></div>
        <div class="card c4"><div class="card-h"><div class="card-t">${ic('upload', 18)}Dosya gönder</div></div><p class="card-sub">Hedef: <span class="mono" id="upTarget"></span></p>
          <div class="dropzone" id="fDrop">${ic('upload', 26)}<b>Dosyaları bırak ya da seç</b><small>Film, altyazı, resim… (en çok 4 GB)</small></div><input id="fIn" type="file" multiple hidden />
          <div class="stack gap-s" id="upList" style="margin-top:12px"></div></div></div>`;
    $('#fSel', el).onclick = (e) => { selMode = !selMode; sel.clear(); e.currentTarget.classList.toggle('primary', selMode); drawList(); };
    $('#fileSort', el).onchange = (e) => { sortBy = e.target.value; drawList(); };
    $('#fileQ', el).oninput = debounce(async (e) => {
      const q = e.target.value.trim();
      if (q.length < 2) { if (searchRes) { searchRes = null; drawList(); } return; }
      try { searchRes = (await api.get('/api/search_files', { q, path })).items; drawList(); } catch (er) { toast(er.message, 'warn'); }
    }, 400);
    const dz = $('#fDrop', el);
    dz.onclick = () => $('#fIn', el).click();
    ['dragover', 'dragenter'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, () => dz.classList.remove('over')));
    dz.addEventListener('drop', (e) => { e.preventDefault(); uploadFiles(e.dataTransfer.files); });
    $('#fIn', el).onchange = (e) => { uploadFiles(e.target.files); e.target.value = ''; };
    el.addEventListener('click', async (e) => {
      const nav = e.target.closest('[data-fp]');
      if (nav) return load(nav.dataset.fp);
      const more = e.target.closest('[data-more]');
      if (more) { e.stopPropagation(); return fileMenu(more.dataset.more, more.closest('[data-row]').dataset.dir === '1'); }
      const row = e.target.closest('[data-row]');
      if (row) {
        const p = row.dataset.row;
        if (selMode) { sel.has(p) ? sel.delete(p) : sel.add(p); drawList(); return; }
        return row.dataset.dir === '1' ? load(p) : openFile(p);
      }
      const b = e.target.closest('[data-bulk]');
      if (b) {
        if (b.dataset.bulk === 'done') { selMode = false; sel.clear(); $('#fSel', el).classList.remove('primary'); drawList(); return; }
        if (!sel.size) return toast('Önce öğe seçin', 'warn');
        const ok = await fileAction(b.dataset.bulk, [...sel]);
        if (ok) { sel.clear(); }
      }
    });
  },
  show(first) { if (first) load(); },
  reset() { if (root) load('/sdcard'); },
};
ACT['files.refresh'] = () => load();
ACT['files.mkdir'] = async () => {
  const n = await promptBox({ title: 'Yeni klasör', label: 'Klasör adı', ok: 'Oluştur' });
  if (!n) return;
  const r = await run(() => api.post('/api/file_op', { op: 'mkdir', path: `${path}/${n.replace(/\//g, '')}` }), 'Klasör oluşturuldu');
  if (r?.ok) load();
};
