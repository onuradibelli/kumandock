import { $, $$, ic, esc, api, S, ACT, on, emit, run, toast, haptic, sheet, store, fmtClock, avatar, appLabel, visible, ring, fmtMB } from './util.js';
import { getApps, getMacros } from './data.js';

// ---------------------------------------------------------------------------
// Tuş gönderme: sıralı kuyruk + basılı tutunca tekrar
// ---------------------------------------------------------------------------
let chain = Promise.resolve();
let pending = 0;
export function fire(key, opts = {}) {
  haptic();
  if (opts.repeat && pending > 1) return;
  pending++;
  chain = chain
    .then(() => api.post('/api/key', { key, count: opts.count || 1, long: !!opts.long }))
    .catch((e) => toast(e.message, 'err'))
    .then(() => {
      pending--;
    });
  if (key === 'home' || key === 'back') setTimeout(() => emit('refresh'), 800);
  if (key.startsWith('vol_') || key === 'mute') setTimeout(() => emit('refresh'), 500);
}

let holdT = null, holdI = null, holdEl = null;
function stopHold() {
  clearTimeout(holdT);
  clearInterval(holdI);
  holdT = holdI = null;
  if (holdEl) holdEl.classList.remove('press');
  holdEl = null;
}
document.addEventListener('pointerdown', (e) => {
  const b = e.target.closest('[data-hold]');
  if (!b || e.button > 0) return;
  if (b.closest('.pad.touch')) return;
  e.preventDefault();
  stopHold();
  holdEl = b;
  b.classList.add('press');
  const key = b.dataset.key;
  fire(key);
  holdT = setTimeout(() => (holdI = setInterval(() => fire(key, { repeat: true }), 140)), 380);
});
['pointerup', 'pointercancel', 'blur'].forEach((ev) => window.addEventListener(ev, stopHold));
document.addEventListener('contextmenu', (e) => {
  if (e.target.closest('.remote')) e.preventDefault();
});

ACT.key = (el) => {
  if (el.hasAttribute('data-hold')) return; // pointerdown yönetiyor
  if (el.closest('.pad.touch')) return;
  fire(el.dataset.key, { long: el.dataset.long === '1' });
};
// Klavye (Enter/Space) ile odaklı basılı tutulan düğmeler
document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[data-hold]')) {
    e.preventDefault();
    fire(e.target.dataset.key);
  }
});

// ---------------------------------------------------------------------------
// Kumanda gövdesi
// ---------------------------------------------------------------------------
export function buildRemote() {
  const el = document.createElement('div');
  el.className = 'remote';
  el.id = 'remote';
  const b = (key, icon, cls = '', label = '', hold = false, size = 22) =>
    `<button class="rbtn ${cls}" data-act="key" data-key="${key}" ${hold ? 'data-hold' : ''} aria-label="${label}" title="${label}">${ic(icon, size)}</button>`;
  el.innerHTML = `
    <div class="r-top">
      ${b('power', 'power', 'sm pwr', 'Güç')}
      <div class="grp">
        ${b('assist', 'mic', 'sm', 'Asistan', false, 19)}
        ${b('tv_input', 'input', 'sm', 'Kaynak', false, 19)}
        <button class="rbtn sm" data-act="keys.open" aria-label="Tüm tuşlar" title="Tüm tuşlar">${ic('more', 20, 'ic-dots')}</button>
      </div>
    </div>
    <div class="pad" id="pad">
      <button class="dir u" data-act="key" data-key="up" data-hold aria-label="Yukarı">${ic('up', 28)}</button>
      <button class="dir l" data-act="key" data-key="left" data-hold aria-label="Sol">${ic('left', 28)}</button>
      <button class="dir r" data-act="key" data-key="right" data-hold aria-label="Sağ">${ic('right', 28)}</button>
      <button class="dir d" data-act="key" data-key="down" data-hold aria-label="Aşağı">${ic('down', 28)}</button>
      <button class="ok" data-act="key" data-key="center" aria-label="Tamam">OK</button>
    </div>
    <div class="r-nav">
      ${b('back', 'back', '', 'Geri')}
      ${b('home', 'home', 'acc', 'Ana ekran')}
      ${b('menu', 'menu', '', 'Menü')}
    </div>
    <div class="r-mid">
      <div class="rocker" aria-label="Ses">
        <button data-act="key" data-key="vol_up" data-hold aria-label="Sesi aç">${ic('plus', 20)}</button>
        <button class="mid" data-act="key" data-key="mute" aria-label="Sessiz">${ic('mute', 18)}</button>
        <button data-act="key" data-key="vol_down" data-hold aria-label="Sesi kıs">${ic('minus', 20)}</button>
        <small id="volHint">Ses</small>
      </div>
      <div class="r-media">
        ${b('play_pause', 'playpause', 'r-play acc', 'Oynat / Duraklat', false, 26)}
        <div class="row">${b('rewind', 'rw', 'sm', 'Geri sar', false, 18)}${b('fast_forward', 'ff', 'sm', 'İleri sar', false, 18)}</div>
        <div class="row">${b('prev', 'prev', 'sm', 'Önceki', false, 17)}${b('next', 'next', 'sm', 'Sonraki', false, 17)}</div>
      </div>
      <div class="rocker" aria-label="Kanal">
        <button data-act="key" data-key="channel_up" data-hold aria-label="Kanal yukarı">${ic('up', 20)}</button>
        <button class="mid" data-act="key" data-key="guide" aria-label="Rehber">${ic('list', 17)}</button>
        <button data-act="key" data-key="channel_down" data-hold aria-label="Kanal aşağı">${ic('down', 20)}</button>
        <small>Kanal</small>
      </div>
    </div>
    <div class="r-tools">
      <button class="rbtn sm" data-act="text.open" aria-label="Metin yaz" title="Metin yaz / URL aç">${ic('keyboard', 19)}</button>
      <button class="rbtn sm" id="btnTouch" data-act="pad.touch" aria-label="Kaydırma modu" title="Kaydırma modu (dokunmatik yüzey)">${ic('pointer', 19)}</button>
      <button class="rbtn sm" data-act="key" data-key="search" aria-label="Ara" title="Ara">${ic('search', 19)}</button>
      <button class="rbtn sm" data-act="key" data-key="settings" aria-label="Ayarlar" title="TV ayarları">${ic('sliders', 19)}</button>
      <button class="rbtn sm" data-act="key" data-key="sleep" aria-label="Uyut" title="Ekranı uyut">${ic('moon', 19)}</button>
    </div>
    <label class="remote-note kbd-only"><span>Bilgisayar klavyesiyle kumanda</span>
      <span class="switch"><input type="checkbox" id="kbdMode" ${store.get('kbd', false) ? 'checked' : ''} /><i></i></span></label>
    <div class="r-hint" id="rHint"></div>`;
  return el;
}

// Kaydırma (touchpad) modu: sürükleme -> yön tuşları, dokunma -> OK
ACT['pad.touch'] = (el) => {
  const pad = $('#pad');
  const on_ = pad.classList.toggle('touch');
  el.classList.toggle('on', on_);
  $('#rHint').textContent = on_ ? 'Kaydırma modu: yüzeyde sürükle, dokunarak onayla' : '';
};
(() => {
  let sx, sy, moved, active;
  const STEP = 38;
  document.addEventListener('pointerdown', (e) => {
    const pad = e.target.closest('.pad.touch');
    if (!pad) return;
    active = pad;
    sx = e.clientX; sy = e.clientY; moved = 0;
    try { pad.setPointerCapture(e.pointerId); } catch {}
  });
  document.addEventListener('pointermove', (e) => {
    if (!active) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (Math.max(Math.abs(dx), Math.abs(dy)) >= STEP) {
      const key = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
      fire(key, { repeat: true });
      moved++;
      sx = e.clientX; sy = e.clientY;
    }
  });
  const end = (e) => {
    if (!active) return;
    if (!moved && Math.hypot(e.clientX - sx, e.clientY - sy) < 10) fire('center');
    active = null;
  };
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', () => (active = null));
})();

// Bilgisayar klavyesi
let textBuf = '', textT = null;
document.addEventListener('change', (e) => {
  if (e.target.id === 'kbdMode') {
    store.set('kbd', e.target.checked);
    toast(e.target.checked ? 'Klavye modu açık: oklar, Enter, Esc, boşluk, +/- ve yazdıkların TV’ye gider' : 'Klavye modu kapalı');
  }
});
document.addEventListener('keydown', (e) => {
  if (!store.get('kbd', false) || e.metaKey || e.ctrlKey || e.altKey) return;
  const t = document.activeElement?.tagName;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(t) || document.body.classList.contains('has-sheet')) return;
  const map = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'center', Escape: 'back', Backspace: 'del', ' ': 'play_pause', '+': 'vol_up', '=': 'vol_up', '-': 'vol_down', Home: 'home' };
  if (map[e.key]) {
    e.preventDefault();
    fire(map[e.key]);
    flash(map[e.key]);
  } else if (e.key.length === 1) {
    e.preventDefault();
    textBuf += e.key;
    clearTimeout(textT);
    textT = setTimeout(() => {
      const text = textBuf;
      textBuf = '';
      run(() => api.post('/api/text', { text }));
    }, 280);
  }
});
function flash(key) {
  const b = $(`#remote [data-key="${key}"]`);
  if (!b) return;
  b.classList.add('press');
  setTimeout(() => b.classList.remove('press'), 120);
}

// Tüm tuşlar çekmecesi
ACT['keys.open'] = () => {
  const k = (key, icon, label) => `<button data-act="key" data-key="${key}" data-sheet-keep>${ic(icon, 20)}<span>${label}</span></button>`;
  sheet({
    title: 'Tüm tuşlar',
    html: `<div class="stack gap-l">
      <div class="numpad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button class="rbtn" style="color:#e6e5e0" data-act="key" data-key="num${n}">${n}</button>`).join('')}
        <span></span><button class="rbtn" style="color:#e6e5e0" data-act="key" data-key="num0">0</button><button class="rbtn" style="color:#e6e5e0" data-act="key" data-key="del">${ic('back', 20)}</button></div>
      <div class="colorkeys"><button style="background:#e5484d" data-act="key" data-key="red" aria-label="Kırmızı"></button><button style="background:#30a46c" data-act="key" data-key="green" aria-label="Yeşil"></button><button style="background:#f5d90a" data-act="key" data-key="yellow" aria-label="Sarı"></button><button style="background:#3e63dd" data-act="key" data-key="blue" aria-label="Mavi"></button></div>
      <div class="keygrid">
        ${k('info', 'info', 'Bilgi')}${k('guide', 'list', 'Rehber')}${k('captions', 'film', 'Altyazı')}${k('all_apps', 'grid', 'Tüm uyg.')}
        ${k('app_switch', 'layers', 'Son uyg.')}${k('notification', 'bell', 'Bildirim')}${k('tab', 'arrowR', 'Tab')}${k('page_up', 'up', 'Sayfa ↑')}
        ${k('page_down', 'down', 'Sayfa ↓')}${k('enter', 'check', 'Enter')}${k('escape', 'x', 'Esc')}${k('stop', 'stop', 'Durdur')}
        ${k('play', 'play', 'Oynat')}${k('pause', 'pause', 'Duraklat')}${k('tv_power', 'power', 'TV gücü')}${k('wakeup', 'sun', 'Uyandır')}
        ${k('hdmi1', 'input', 'HDMI 1')}${k('hdmi2', 'input', 'HDMI 2')}${k('hdmi3', 'input', 'HDMI 3')}${k('hdmi4', 'input', 'HDMI 4')}
        ${k('voice', 'mic', 'Sesli arama')}${k('bookmark', 'star', 'Yer imi')}${k('move_home', 'up', 'Başa')}${k('move_end', 'down', 'Sona')}
      </div>
      <form class="input-group" id="rawKey"><input class="input" inputmode="numeric" placeholder="Özel tuş kodu (ör. 87)" /><button class="btn">Gönder</button></form>
      <p class="small muted">Bir tuşa basılı tutarak uzun basma gönderebilirsiniz: ana ekran düğmesini kullanın ya da özel kodla deneyin.</p></div>`,
    onMount: (s) => {
      s.el.querySelector('#rawKey').onsubmit = (e) => {
        e.preventDefault();
        const v = e.target.querySelector('input').value.trim();
        if (/^\d{1,3}$/.test(v)) fire(v);
      };
      $$('[data-key]', s.el).forEach((b) => b.setAttribute('data-act', 'key'));
    },
  });
};

// Metin / URL çekmecesi
ACT['text.open'] = () => {
  sheet({
    title: 'TV’ye yaz',
    html: `<div class="stack gap-l">
      <form id="txtForm" class="stack gap-s"><label class="field"><span>Metin (TV’deki seçili alana yazılır)</span>
        <textarea class="input" rows="2" id="txtIn" placeholder="Aramak istediğiniz şeyi yazın…"></textarea></label>
        <div class="row between"><label class="row small muted"><span class="switch"><input type="checkbox" id="txtEnter" checked /><i></i></span>Sonra Enter’a bas</label>
        <div class="row"><button type="button" class="btn" id="txtPaste">${ic('copy', 16)}Panodan yapıştır</button><button class="btn primary">${ic('arrowR', 16)}Gönder</button></div></div></form>
      <div class="sep" style="margin:0"></div>
      <form id="urlForm" class="stack gap-s"><label class="field"><span>TV’de adres aç</span><input class="input" id="urlIn" placeholder="https://…" inputmode="url" /></label>
        <div class="row end"><button class="btn">${ic('globe', 16)}TV’de aç</button></div></form></div>`,
    onMount: (s) => {
      const q = (x) => s.el.querySelector(x);
      q('#txtForm').onsubmit = async (e) => {
        e.preventDefault();
        const text = q('#txtIn').value;
        if (!text) return;
        const r = await run(() => api.post('/api/text', { text, enter: q('#txtEnter').checked }), 'Metin TV’ye gönderildi');
        if (r?.ok) q('#txtIn').value = '';
      };
      q('#txtPaste').onclick = async () => {
        try { q('#txtIn').value = await navigator.clipboard.readText(); } catch { toast('Pano okunamadı. Metni elle yapıştırın.', 'warn'); }
      };
      q('#urlForm').onsubmit = (e) => {
        e.preventDefault();
        const url = q('#urlIn').value.trim();
        if (url) run(() => api.post('/api/open_url', { url }), 'Adres TV’de açıldı');
      };
    },
  });
};

// ---------------------------------------------------------------------------
// Sahne görünümü
// ---------------------------------------------------------------------------
let live = false, snapBusy = false, tapMode = false, liveT = null, lastBlob = null, npT = null;

function sampleAmbient(img) {
  try {
    const c = document.createElement('canvas');
    c.width = 32; c.height = 18;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, 32, 18);
    const avg = (x, y, w, h) => {
      const d = ctx.getImageData(x, y, w, h).data;
      let r = 0, g = 0, b = 0, n = d.length / 4;
      for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
      r /= n; g /= n; b /= n;
      const m = Math.max(r, g, b, 1), boost = Math.min(1.9, 190 / m); // soluk sahneleri canlandır
      return `rgb(${Math.min(255, r * boost) | 0},${Math.min(255, g * boost) | 0},${Math.min(255, b * boost) | 0})`;
    };
    const glow = $('#glow');
    if (!glow) return;
    const cols = [avg(0, 0, 10, 6), avg(22, 0, 10, 6), avg(0, 12, 10, 6), avg(22, 12, 10, 6)];
    cols.forEach((c_, i) => glow.style.setProperty(`--g${i + 1}`, c_));
    document.documentElement.style.setProperty('--amb', `color-mix(in srgb, ${cols[3]} 22%, transparent)`);
  } catch {}
}

async function snap() {
  if (snapBusy) return;
  snapBusy = true;
  const screen = $('#screen');
  try {
    const r = await fetch(`/api/screenshot?target=${encodeURIComponent(S.target)}&t=${Date.now()}`, { headers: { 'X-MiTV': '1' } });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Ekran görüntüsü alınamadı');
    const blob = await r.blob();
    lastBlob = blob;
    const url = URL.createObjectURL(blob);
    let img = screen.querySelector('img');
    if (!img) {
      screen.innerHTML = `<img alt="TV ekranı" draggable="false" />${live ? '<span class="live-dot">Canlı</span>' : ''}`;
      img = screen.querySelector('img');
    }
    const old = img.src;
    img.onload = () => { sampleAmbient(img); if (old.startsWith('blob:')) URL.revokeObjectURL(old); };
    img.src = url;
    $('#btnSaveShot')?.removeAttribute('disabled');
  } catch (e) {
    if (!screen.querySelector('img')) screen.innerHTML = `<div class="ph">${ic('tv', 34)}<div>${esc(e.message)}</div><button class="btn sm" data-act="stage.snap">Tekrar dene</button></div>`;
    else if (!live) toast(e.message, 'err');
    if (live) setLive(false);
  } finally {
    snapBusy = false;
  }
}
function liveLoop() {
  clearTimeout(liveT);
  if (!live) return;
  const t0 = performance.now();
  (visible() && S.view === 'remote' ? snap() : Promise.resolve()).then(() => {
    liveT = setTimeout(liveLoop, Math.max(250, 1100 - (performance.now() - t0)));
  });
}
function setLive(v) {
  live = v;
  const sw = $('#liveSw');
  if (sw) sw.checked = v;
  const dot = $('#screen .live-dot');
  if (v && !dot && $('#screen img')) $('#screen').insertAdjacentHTML('beforeend', '<span class="live-dot">Canlı</span>');
  if (!v && dot) dot.remove();
  v ? liveLoop() : clearTimeout(liveT);
}

let streamOn = false;
ACT['stage.stream'] = (el) => {
  streamOn = !streamOn;
  el.classList.toggle('active', streamOn);
  const sc = $('#screen');
  if (streamOn) {
    setLive(false);
    sc.innerHTML = `<img src="/api/stream.mjpeg?target=${encodeURIComponent(S.target)}&t=${Date.now()}" alt="TV Canlı Akış" /><span class="live-dot">MJPEG</span>`;
    toast('Kesintisiz MJPEG akışı başlatıldı');
  } else {
    snap();
  }
};
ACT['stage.snap'] = () => { streamOn = false; snap(); };
ACT['stage.save'] = () => {
  if (!lastBlob) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(lastBlob);
  a.download = `mitv-ekran-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
  a.click();
};
ACT['stage.full'] = () => {
  const el = $('.stage');
  (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el);
};
ACT['stage.tap'] = (el) => {
  tapMode = !tapMode;
  el.classList.toggle('active', tapMode);
  $('#screen').classList.toggle('tap', tapMode);
  toast(tapMode ? 'Dokunma modu: ekrana tıkla ya da sürükle' : 'Dokunma modu kapalı');
};
(() => {
  let down = null;
  document.addEventListener('pointerdown', (e) => {
    const sc = e.target.closest('#screen.tap');
    if (!sc || !sc.querySelector('img')) return;
    down = { x: e.clientX, y: e.clientY, t: performance.now() };
  });
  document.addEventListener('pointerup', (e) => {
    if (!down) return;
    const sc = $('#screen'), img = sc.querySelector('img');
    const d = down; down = null;
    if (!img) return;
    const rect = img.getBoundingClientRect();
    const scale = Math.min(rect.width / img.naturalWidth, rect.height / img.naturalHeight);
    const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
    const ox = rect.left + (rect.width - w) / 2, oy = rect.top + (rect.height - h) / 2;
    const toDev = (x, y) => [Math.round((x - ox) / scale), Math.round((y - oy) / scale)];
    const [x1, y1] = toDev(d.x, d.y), [x2, y2] = toDev(e.clientX, e.clientY);
    if (x1 < 0 || y1 < 0 || x1 > img.naturalWidth || y1 > img.naturalHeight) return;
    const rip = document.createElement('span');
    rip.className = 'tap-ripple';
    const sr = sc.getBoundingClientRect();
    rip.style.left = e.clientX - sr.left + 'px'; rip.style.top = e.clientY - sr.top + 'px';
    sc.appendChild(rip); setTimeout(() => rip.remove(), 700);
    haptic();
    const swipe = Math.hypot(e.clientX - d.x, e.clientY - d.y) > 14;
    run(() => api.post('/api/tap', swipe ? { x: x1, y: y1, x2, y2, ms: Math.round(performance.now() - d.t) + 80 } : { x: x1, y: y1 })).then(() => live || setTimeout(snap, 600));
  });
})();

// Ekran kaydı
ACT['rec.open'] = () => {
  let timer = null, secs = 30;
  const s = sheet({
    title: 'Ekran kaydı',
    onClose: () => clearInterval(timer),
    html: `<div class="stack gap-l"><p class="muted">TV ekranını MP4 olarak kaydeder (ses kaydedilmez). Kayıt cihazda yapılır, bitince bilgisayara çekilir.</p>
      <div class="seg" id="recSeg">${[10, 30, 60, 120, 180].map((n) => `<button data-s="${n}" class="${n === 30 ? 'active' : ''}">${n} sn</button>`).join('')}</div>
      <div id="recState" class="stack gap-s"></div>
      <div class="row"><button class="btn primary" id="recGo">${ic('record', 16)}Kaydı başlat</button><button class="btn danger" id="recStop" hidden>${ic('stop', 16)}Durdur</button><a class="btn" id="recDl" hidden href="/api/record/download">${ic('download', 16)}MP4 indir</a></div></div>`,
    onMount: (s_) => {
      const q = (x) => s_.el.querySelector(x);
      q('#recSeg').onclick = (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        secs = +b.dataset.s;
        $$('#recSeg button', s_.el).forEach((x) => x.classList.toggle('active', x === b));
      };
      const poll = async () => {
        try {
          const st = await api.get('/api/record/status');
          const box = q('#recState');
          if (!box) return;
          q('#recGo').hidden = st.state === 'recording' || st.state === 'pulling';
          q('#recStop').hidden = st.state !== 'recording';
          q('#recDl').hidden = st.state !== 'done';
          box.innerHTML = st.state === 'recording' ? `<div class="row between"><b>Kaydediliyor…</b><span class="mono">${st.elapsed}/${st.seconds} sn</span></div><div class="progress"><i style="width:${(st.elapsed / st.seconds) * 100}%"></i></div>`
            : st.state === 'pulling' ? '<b>Kayıt bilgisayara aktarılıyor…</b><div class="progress"><i style="width:90%"></i></div>'
            : st.state === 'done' ? '<span class="badge ok">Kayıt hazır</span>' : st.state === 'error' ? `<span class="badge err">${esc(st.error)}</span>` : '';
        } catch {}
      };
      q('#recGo').onclick = async () => { await run(() => api.post('/api/record/start', { seconds: secs })); poll(); };
      q('#recStop').onclick = () => run(() => api.post('/api/record/stop', {}), 'Durdurma gönderildi');
      poll();
      timer = setInterval(poll, 1500);
    },
  });
};

// Şu an çalıyor
async function refreshNP() {
  const card = $('#npBody');
  if (!card) return;
  try {
    const r = await api.get('/api/now_playing');
    const a = r.active;
    if (a && (a.title || a.state === 3)) {
      const playing = a.state === 3 || a.state === 6;
      card.innerHTML = `<div class="np">${avatar(a.package, 64).replace('class="avatar"', 'class="avatar np-art"')}
        <div class="grow"><div class="row nowrap gap-s">${playing ? '<span class="eq"><i></i><i></i><i></i></span>' : `<span class="badge">${a.state === 2 ? 'Duraklatıldı' : 'Beklemede'}</span>`}<small class="muted ellipsis">${esc(appLabel(a.package))}</small></div>
        <div class="np-title ellipsis">${esc(a.title || 'Bilinmeyen içerik')}</div><div class="muted ellipsis small">${esc(a.subtitle || '')}</div></div></div>
        <div class="row center" style="margin-top:14px;gap:10px"><button class="btn ghost" data-act="key" data-key="prev" aria-label="Önceki">${ic('prev', 18)}</button>
        <button class="btn primary" data-act="key" data-key="play_pause">${ic(playing ? 'pause' : 'play', 18)}${playing ? 'Duraklat' : 'Oynat'}</button>
        <button class="btn ghost" data-act="key" data-key="next" aria-label="Sonraki">${ic('next', 18)}</button></div>`;
    } else {
      card.innerHTML = `<div class="empty" style="padding:18px 0 8px">${ic('music', 28)}<div>Şu an medya çalmıyor</div></div>`;
    }
  } catch {
    card.innerHTML = '<div class="muted small">Medya durumu alınamadı.</div>';
  }
}

async function renderQuickApps() {
  const host = $('#quickApps');
  if (!host) return;
  try {
    const apps = (await getApps('user')).filter((a) => !a.disabled);
    const pinned = S.cfg.pinned.filter((p) => apps.some((a) => a.pkg === p));
    const list = pinned.length ? pinned : apps.map((a) => a.pkg).slice(0, 14);
    host.innerHTML = list.length ? list.map((p) => `<button class="app-pill" data-act="app.launch" data-pkg="${esc(p)}">${avatar(p, 54)}<span>${esc(appLabel(p))}</span></button>`).join('')
      : '<div class="muted small">Kullanıcı uygulaması bulunamadı.</div>';
    $('#quickAppsHint').textContent = pinned.length ? 'Sabitlenenler' : 'Sabitlemek için Uygulamalar bölümünü kullanın';
  } catch (e) {
    host.innerHTML = `<div class="muted small">${esc(e.message)}</div>`;
  }
}

async function renderScenes() {
  const host = $('#scenes');
  if (!host) return;
  try {
    const macros = await getMacros();
    host.innerHTML = macros.map((m) => `<button class="scene" data-act="macro.run" data-id="${esc(m.id)}">${ic(m.icon && m.icon !== 'ff' && m.icon !== 'rw' ? m.icon : m.icon === 'ff' ? 'ff' : 'rw', 18)}<span>${esc(m.name)}</span></button>`).join('')
      || '<div class="muted small">Henüz sahne yok. Otomasyon bölümünden oluşturun.</div>';
  } catch {}
}
ACT['macro.run'] = (el) => run(() => api.post('/api/macro_run', { id: el.dataset.id }), 'Sahne çalıştırıldı');
ACT['app.launch'] = (el) => run(() => api.post('/api/app_action', { pkg: el.dataset.pkg, action: 'launch' }), () => `${appLabel(el.dataset.pkg)} açılıyor`).then(() => setTimeout(() => emit('refresh'), 1500));

function renderPulse() {
  const host = $('#pulse');
  const st = S.status;
  if (!host) return;
  if (!st?.connected) { host.innerHTML = '<div class="muted small" style="grid-column:1/-1">Cihaz bağlı değil.</div>'; return; }
  const ramPct = st.mem_total ? (st.mem_used / st.mem_total) * 100 : 0;
  const diskPct = st.disk_total ? (st.disk_used / st.disk_total) * 100 : 0;
  const tm = st.temp_c;
  host.innerHTML = `
    <div class="pulse">${ring(ramPct, { size: 70 })}<b>Bellek</b><small>${fmtMB(st.mem_used)} / ${fmtMB(st.mem_total)}</small></div>
    <div class="pulse">${ring(diskPct, { size: 70 })}<b>Depolama</b><small>${fmtMB(st.disk_avail)} boş</small></div>
    <div class="pulse">${ring(tm ? Math.min(100, (tm / 90) * 100) : 0, { size: 70, label: tm ? Math.round(tm) + '°' : '—' })}<b>Sıcaklık</b><small>${tm ? 'CPU' : 'okunamadı'}</small></div>
    <div class="pulse">${ring(Math.min(100, ((st.vol || 0) / (st.vol_max || 15)) * 100), { size: 70, label: st.vol || '–' })}<b>Ses</b><small>/ ${st.vol_max || 15}</small></div>`;
}

export const remoteView = {
  id: 'remote',
  render(el) {
    el.innerHTML = `
      <div class="view-head"><div><h1>Sahne</h1><p>TV ekranını canlı izle, dokun, kaydet. Aşağıda hızlı erişim araçları var.</p></div></div>
      <div class="bento">
        <div id="remoteSlot" class="c4"></div>
        <div class="c8 stage-col stack gap-l">
          <div class="stage-wrap"><div class="stage-glow" id="glow"></div>
            <div class="stage"><div class="screen" id="screen"><div class="ph">${ic('tv', 38)}<div>Ekranı görmek için “Görüntü al” ya da “Canlı”yı aç.</div><button class="btn sm primary" data-act="stage.snap">Görüntü al</button></div></div></div></div>
          <div class="stage-bar">
            <div class="row"><button class="btn primary sm" data-act="stage.snap">${ic('camera', 16)}Görüntü al</button>
              <label class="btn sm" style="cursor:pointer"><span class="switch" style="transform:scale(.8);margin:-4px -2px"><input type="checkbox" id="liveSw" /><i></i></span>Canlı</label>
              <button class="btn sm" data-act="stage.stream">Akış</button>
              <button class="btn sm" data-act="stage.tap">${ic('pointer', 16)}Dokun</button></div>
            <div class="row"><button class="btn sm" id="btnSaveShot" data-act="stage.save" disabled>${ic('download', 16)}PNG</button>
              <button class="btn sm" data-act="rec.open">${ic('video', 16)}Kayıt</button><button class="btn sm" data-act="stage.full" aria-label="Tam ekran">${ic('expand', 16)}</button></div>
          </div>
        </div>
        <div class="card c6"><div class="card-h"><div class="card-t">${ic('music', 18)}Şu an çalıyor</div></div><div id="npBody"><div class="skeleton" style="height:64px"></div></div></div>
        <div class="card c6"><div class="card-h"><div class="card-t">${ic('grid', 18)}Hızlı uygulamalar</div><small class="muted" id="quickAppsHint"></small></div><div class="app-row" id="quickApps"><div class="skeleton" style="height:76px;width:100%"></div></div></div>
        <div class="card c6"><div class="card-h"><div class="card-t">${ic('bolt', 18)}Sahneler</div><button class="btn sm ghost" data-go="auto">Düzenle</button></div><div class="scenes" id="scenes"></div></div>
        <div class="card c6"><div class="card-h"><div class="card-t">${ic('activity', 18)}Cihaz nabzı</div><button class="btn sm ghost" data-go="system">Ayrıntılar</button></div><div class="pulse-stats" id="pulse"></div></div>
      </div>`;
    $('#liveSw', el).onchange = (e) => setLive(e.target.checked);
    on('status', renderPulse);
    on('apps-changed', renderQuickApps);
    on('config', renderQuickApps);
  },
  show(first) {
    renderPulse();
    renderQuickApps();
    renderScenes();
    refreshNP();
    clearInterval(npT);
    npT = setInterval(() => visible() && S.view === 'remote' && refreshNP(), 6000);
    if (first && S.status?.connected && innerWidth >= 900) snap();
    if (live) liveLoop();
  },
  hide() {
    clearInterval(npT);
    clearTimeout(liveT);
  },
};
