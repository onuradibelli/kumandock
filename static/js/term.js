import { $, $$, ic, esc, api, S, ACT, store, run, toast, download, copyText } from './util.js';

let root, tab = 'shell', es = null, paused = false, lines = [], hist = store.get('hist', []), hi = -1, level = 'V', filter = '';
const SNIPS = [['Wi‑Fi IP', 'ip addr show wlan0 | grep inet'], ['Çözünürlük', 'wm size; wm density'], ['CPU (top)', 'top -n 1 -b | head -n 15'], ['Bellek', 'dumpsys meminfo | head -n 25'], ['Pil/güç', 'dumpsys battery'],
  ['Ön plan uygulama', 'dumpsys window | grep mCurrentFocus'], ['Kullanıcı paketleri', 'pm list packages -3'], ['Disk', 'df -h'], ['Sistem özellikleri', 'getprop | head -n 40'], ['Ağ bağlantıları', 'netstat -tn 2>/dev/null | head -n 20 || cat /proc/net/tcp | head'],
  ['Servisler', 'service list | head -n 30'], ['Çalışan süreçler', 'ps -A | head -n 30'], ['Isı bölgeleri', 'for z in /sys/class/thermal/thermal_zone*; do echo $(cat $z/type) $(cat $z/temp); done'], ['Tarih', 'date']];

const lvOf = (l) => (l.match(/^\d\d-\d\d \d\d:\d\d:\d\d\.\d+\s+([VDIWEF])\//) || [])[1] || 'V';
function drawLog() {
  const out = $('#logOut', root);
  if (!out) return;
  const f = filter.toLowerCase();
  const stick = out.scrollTop + out.clientHeight >= out.scrollHeight - 30;
  out.innerHTML = lines.filter((l) => !f || l.toLowerCase().includes(f)).slice(-700).map((l) => `<div class="lv-${lvOf(l) === 'F' ? 'E' : lvOf(l)}">${esc(l)}</div>`).join('');
  if (stick) out.scrollTop = out.scrollHeight;
  $('#logCount', root).textContent = `${lines.length} satır`;
}
let drawT = null;
const scheduleDraw = () => { if (!drawT) drawT = setTimeout(() => { drawT = null; drawLog(); }, 250); };
function startLog() {
  stopLog();
  lines = [];
  es = new EventSource(`/api/logcat_stream?target=${encodeURIComponent(S.target)}&level=${level}`);
  es.onmessage = (e) => { if (paused) return; lines.push(e.data); if (lines.length > 3000) lines.splice(0, 1000); scheduleDraw(); };
  es.onerror = () => { $('#logState', root) && ($('#logState', root).innerHTML = '<span class="badge err">Bağlantı koptu</span>'); stopLog(); };
  $('#logState', root) && ($('#logState', root).innerHTML = '<span class="badge ok">Canlı</span>');
}
function stopLog() { if (es) { es.close(); es = null; } }

function drawTab() {
  $$('#termTabs button', root).forEach((b) => b.classList.toggle('active', b.dataset.t === tab));
  $('#paneShell', root).hidden = tab !== 'shell';
  $('#paneLog', root).hidden = tab !== 'log';
  if (tab === 'log') startLog(); else stopLog();
}
async function exec() {
  const inp = $('#shIn', root), out = $('#shOut', root), cmd = inp.value.trim();
  if (!cmd) return;
  hist = [cmd, ...hist.filter((h) => h !== cmd)].slice(0, 60); store.set('hist', hist); hi = -1;
  const block = document.createElement('div');
  block.innerHTML = `<div style="color:var(--accent)">$ ${esc(cmd)}</div><div class="out dim">çalışıyor…</div>`;
  out.appendChild(block);
  out.scrollTop = out.scrollHeight;
  inp.value = '';
  try { const r = await api.post('/api/shell', { cmd }); block.querySelector('.out').className = 'out'; block.querySelector('.out').textContent = r.output || '(çıktı yok)'; if (r.rc) block.insertAdjacentHTML('beforeend', `<div class="lv-E">çıkış kodu ${r.rc}</div>`); }
  catch (e) { block.querySelector('.out').innerHTML = `<span class="lv-E">${esc(e.message)}</span>`; }
  while (out.children.length > 40) out.firstChild.remove();
  out.scrollTop = out.scrollHeight;
}

export const termView = {
  id: 'term',
  render(el) {
    root = el;
    el.innerHTML = `<div class="view-head"><div><h1>Terminal</h1><p>ADB shell komutları ve canlı sistem günlüğü (logcat).</p></div></div>
      <div class="seg subtabs" id="termTabs"><button data-t="shell">ADB shell</button><button data-t="log">Canlı logcat</button></div>
      <div id="paneShell" class="bento"><div class="card c12"><div class="chips" style="margin-bottom:12px">${SNIPS.map(([l, c]) => `<button class="chip" data-snip="${esc(c)}">${l}</button>`).join('')}</div>
        <div class="terminal" id="shOut" style="min-height:300px"><div class="dim">adb shell çıktısı burada görünür. Yukarı/aşağı oklarla geçmiş komutlara dön.</div></div>
        <form id="shForm" class="input-group" style="margin-top:12px"><span class="mono" style="align-self:center;color:var(--accent)">$</span><input class="input mono" id="shIn" placeholder="komut yazın…" autocomplete="off" autocapitalize="off" spellcheck="false" /><button class="btn primary">Çalıştır</button>
        <button type="button" class="btn" id="shClear" aria-label="Temizle">${ic('trash', 16)}</button><button type="button" class="btn" id="shCopy" aria-label="Kopyala">${ic('copy', 16)}</button></form></div></div>
      <div id="paneLog" hidden class="card"><div class="row between" style="margin-bottom:12px"><div class="row"><select class="select" id="logLv" style="width:auto"><option value="V">Hepsi (Verbose)</option><option value="D">Debug+</option><option value="I">Info+</option><option value="W">Uyarı+</option><option value="E">Hata</option></select>
        <input class="input" id="logF" placeholder="Filtre (etiket, paket, metin)" style="width:240px" /></div><div class="row"><span id="logState"></span><small class="muted" id="logCount"></small>
        <button class="btn sm" id="logPause">${ic('pause', 15)}Duraklat</button><button class="btn sm" id="logClear">Temizle</button><button class="btn sm" id="logSave">${ic('download', 15)}Kaydet</button></div></div>
        <div class="terminal" id="logOut" style="max-height:62vh;min-height:360px;font-size:11.5px"></div></div>`;
    $('#termTabs', el).onclick = (e) => { const b = e.target.closest('button'); if (b) { tab = b.dataset.t; drawTab(); } };
    $('#shForm', el).onsubmit = (e) => { e.preventDefault(); exec(); };
    $('#shIn', el).onkeydown = (e) => {
      if (e.key === 'ArrowUp' && hist.length) { e.preventDefault(); hi = Math.min(hi + 1, hist.length - 1); e.target.value = hist[hi]; }
      if (e.key === 'ArrowDown') { e.preventDefault(); hi = Math.max(hi - 1, -1); e.target.value = hi < 0 ? '' : hist[hi]; }
    };
    el.addEventListener('click', (e) => { const s = e.target.closest('[data-snip]'); if (s) { $('#shIn', el).value = s.dataset.snip; exec(); } });
    $('#shClear', el).onclick = () => ($('#shOut', el).innerHTML = '');
    $('#shCopy', el).onclick = () => copyText($('#shOut', el).innerText);
    $('#logLv', el).onchange = (e) => { level = e.target.value; startLog(); };
    $('#logF', el).oninput = (e) => { filter = e.target.value; drawLog(); };
    $('#logPause', el).onclick = (e) => { paused = !paused; e.currentTarget.innerHTML = paused ? `${ic('play', 15)}Sürdür` : `${ic('pause', 15)}Duraklat`; };
    $('#logClear', el).onclick = () => { lines = []; drawLog(); };
    $('#logSave', el).onclick = () => download(`logcat-${Date.now()}.txt`, lines.join('\n'));
  },
  show() { drawTab(); },
  hide() { stopLog(); },
  reset() { if (tab === 'log') startLog(); },
};
