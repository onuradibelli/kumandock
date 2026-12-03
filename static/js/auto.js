import { $, $$, ic, esc, api, S, ACT, on, emit, run, toast, sheet, confirmBox, toggle, appLabel } from './util.js';
import { getApps, getMacros } from './data.js';

let root, macros = [], schedules = [];
const DAYS = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
const MICONS = ['bolt', 'moon', 'film', 'mute', 'tv', 'sparkle', 'sun', 'play', 'power', 'star', 'home', 'music', 'ff', 'rw'];
const KEY_OPTS = [['home', 'Ana ekran'], ['back', 'Geri'], ['up', 'Yukarı'], ['down', 'Aşağı'], ['left', 'Sol'], ['right', 'Sağ'], ['center', 'Tamam'], ['menu', 'Menü'], ['play_pause', 'Oynat/Duraklat'], ['play', 'Oynat'], ['pause', 'Duraklat'], ['stop', 'Durdur'], ['next', 'Sonraki'], ['prev', 'Önceki'], ['rewind', 'Geri sar'], ['fast_forward', 'İleri sar'], ['vol_up', 'Sesi aç'], ['vol_down', 'Sesi kıs'], ['mute', 'Sessiz'], ['sleep', 'Uyut'], ['wakeup', 'Uyandır'], ['settings', 'Ayarlar'], ['search', 'Ara'], ['assist', 'Asistan'], ['tv_input', 'Kaynak'], ['hdmi1', 'HDMI 1'], ['hdmi2', 'HDMI 2'], ['hdmi3', 'HDMI 3'], ['hdmi4', 'HDMI 4']];
const SYS_OPTS = [['ram_boost', 'RAM’i rahatlat'], ['trim_cache', 'Önbelleği temizle'], ['sleep', 'Uyut'], ['wakeup', 'Uyandır'], ['reboot', 'Yeniden başlat']];
let userApps = [];

const opts = (list, cur) => list.map(([v, t]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(t)}</option>`).join('');
const stepSummary = (s) => ({ key: `Tuş: ${KEY_OPTS.find((k) => k[0] === s.key)?.[1] || s.key}${s.count > 1 ? ` ×${s.count}` : ''}`, text: `Yaz: ${s.text}`, launch: `Aç: ${appLabel(s.pkg || '')}`, url: `Adres: ${s.url}`, wait: `Bekle ${s.ms || 0} ms`, volume: `Ses: ${s.level}`, system: SYS_OPTS.find((o) => o[0] === s.action)?.[1] || s.action, shell: `Komut: ${s.cmd}`, macro: `Sahne: ${macros.find((m) => m.id === s.id)?.name || s.id}` }[s.type] || s.type);

function stepRow(s = { type: 'key', key: 'home' }) {
  const t = s.type;
  const field = {
    key: `<div class="grp"><select class="select" data-f="key">${opts(KEY_OPTS, s.key)}</select><input class="input" data-f="count" type="number" min="1" max="30" value="${s.count || 1}" style="width:68px" title="Tekrar" /></div>`,
    text: `<input class="input" data-f="text" value="${esc(s.text || '')}" placeholder="Yazılacak metin" />`,
    launch: `<select class="select" data-f="pkg">${opts(userApps.map((a) => [a.pkg, appLabel(a.pkg)]), s.pkg)}</select>`,
    url: `<input class="input" data-f="url" value="${esc(s.url || '')}" placeholder="https://" />`,
    wait: `<input class="input" data-f="ms" type="number" min="0" max="30000" step="100" value="${s.ms ?? 1000}" placeholder="ms" />`,
    volume: `<input class="input" data-f="level" type="number" min="0" max="100" value="${s.level ?? 8}" />`,
    system: `<select class="select" data-f="action">${opts(SYS_OPTS, s.action)}</select>`,
    shell: `<input class="input mono" data-f="cmd" value="${esc(s.cmd || '')}" placeholder="adb shell komutu" />`,
    macro: `<select class="select" data-f="id">${opts(macros.map((m) => [m.id, m.name]), s.id)}</select>`,
  }[t];
  return `<div class="step" data-type="${t}"><select class="select" data-f="type">${opts([['key', 'Tuşa bas'], ['text', 'Metin yaz'], ['launch', 'Uygulama aç'], ['url', 'Adres aç'], ['wait', 'Bekle'], ['volume', 'Ses ayarla'], ['system', 'Sistem'], ['shell', 'Shell komutu'], ['macro', 'Başka sahne']], t)}</select>${field}
    <div class="grp"><button class="icon-btn" data-sx="up" aria-label="Yukarı">${ic('up', 16)}</button><button class="icon-btn" data-sx="del" aria-label="Sil">${ic('trash', 16)}</button></div></div>`;
}
function readSteps(scope) {
  return $$('.step', scope).map((r) => {
    const o = { type: r.dataset.type };
    $$('[data-f]', r).forEach((f) => { if (f.dataset.f !== 'type') o[f.dataset.f] = f.type === 'number' ? +f.value : f.value; });
    return o;
  });
}

async function saveMacros() { await api.post('/api/macros', { macros }); }
async function saveSchedules() { await api.post('/api/schedules', { schedules }); }

async function editMacro(id) {
  userApps = (await getApps('user').catch(() => [])).filter((a) => !a.disabled);
  const m = macros.find((x) => x.id === id) || { id: '', name: '', icon: 'bolt', steps: [{ type: 'key', key: 'home' }] };
  let icon = m.icon;
  const s = sheet({
    title: id ? 'Sahneyi düzenle' : 'Yeni sahne', wide: true,
    html: `<div class="stack gap-l"><div class="row nowrap"><input class="input" id="mName" placeholder="Sahne adı (ör. Film başlat)" value="${esc(m.name)}" /></div>
      <div class="chips" id="mIcons">${MICONS.map((i) => `<button class="chip ${i === icon ? 'active' : ''}" data-i="${i}" aria-label="${i}">${ic(i, 17)}</button>`).join('')}</div>
      <div class="stack gap-s" id="mSteps">${m.steps.map(stepRow).join('')}</div>
      <div class="row between"><button class="btn" id="mAdd">${ic('plus', 16)}Adım ekle</button><div class="row"><button class="btn" id="mTest">${ic('play', 16)}Dene</button>${id ? `<button class="btn danger" id="mDel">${ic('trash', 16)}Sil</button>` : ''}<button class="btn primary" id="mSave">${ic('save', 16)}Kaydet</button></div></div></div>`,
    onMount: (s_) => {
      const q = (x) => s_.el.querySelector(x), box = q('#mSteps');
      q('#mIcons').onclick = (e) => { const b = e.target.closest('[data-i]'); if (!b) return; icon = b.dataset.i; $$('#mIcons .chip', s_.el).forEach((c) => c.classList.toggle('active', c === b)); };
      q('#mAdd').onclick = () => box.insertAdjacentHTML('beforeend', stepRow());
      box.onchange = (e) => { if (e.target.dataset.f === 'type') { const r = e.target.closest('.step'); r.outerHTML = stepRow({ type: e.target.value }); } };
      box.onclick = (e) => { const b = e.target.closest('[data-sx]'); if (!b) return; const r = b.closest('.step'); if (b.dataset.sx === 'del') r.remove(); else if (r.previousElementSibling) r.parentNode.insertBefore(r, r.previousElementSibling); };
      q('#mTest').onclick = () => run(() => api.post('/api/macro_run', { steps: readSteps(box), name: q('#mName').value || 'Deneme' }), 'Çalıştırıldı');
      q('#mSave').onclick = async () => {
        const name = q('#mName').value.trim();
        if (!name) return toast('Sahneye bir ad verin', 'warn');
        const steps = readSteps(box);
        if (!steps.length) return toast('En az bir adım ekleyin', 'warn');
        const nm = { id: m.id || 'm' + Date.now().toString(36), name, icon, steps };
        macros = id ? macros.map((x) => (x.id === id ? nm : x)) : [...macros, nm];
        await run(async () => { await saveMacros(); return { ok: true }; }, 'Sahne kaydedildi');
        s_.close(); drawMacros();
      };
      if (id) q('#mDel').onclick = async () => { if (await confirmBox(`“${m.name}” silinsin mi?`, { danger: true, ok: 'Sil' })) { macros = macros.filter((x) => x.id !== id); await saveMacros(); s_.close(); drawMacros(); } };
    },
  });
}

function drawMacros() {
  $('#macroList', root).innerHTML = macros.map((m) => `<div class="li"><span class="li-ic" style="color:var(--accent)">${ic(m.icon || 'bolt', 19)}</span><span class="li-main"><b>${esc(m.name)}</b><small>${esc(m.steps.map(stepSummary).join(' → '))}</small></span>
    <button class="btn sm primary" data-mrun="${esc(m.id)}">${ic('play', 14)}Çalıştır</button><button class="icon-btn" data-medit="${esc(m.id)}" aria-label="Düzenle">${ic('edit', 17)}</button></div>`).join('') || `<div class="empty">${ic('bolt', 28)}<div>Henüz sahne yok.</div></div>`;
}

async function editSchedule(id) {
  userApps = (await getApps('user').catch(() => [])).filter((a) => !a.disabled);
  const sc = schedules.find((x) => x.id === id) || { id: '', name: '', time: '23:00', days: [0, 1, 2, 3, 4, 5, 6], enabled: true, steps: [] };
  const days = new Set(sc.days);
  const first = sc.steps[0] || {};
  const kind = first.type === 'macro' ? 'macro:' + first.id : first.type === 'system' ? 'system:' + first.action : first.type === 'launch' ? 'launch' : first.type === 'volume' ? 'volume' : 'macro:' + (macros[0]?.id || '');
  const s = sheet({
    title: id ? 'Görevi düzenle' : 'Yeni zamanlanmış görev',
    html: `<div class="stack gap-l"><label class="field"><span>Ad</span><input class="input" id="sName" value="${esc(sc.name)}" placeholder="ör. Her gece uyut" /></label>
      <div class="grid2"><label class="field"><span>Saat</span><input class="input" id="sTime" type="time" value="${sc.time}" /></label>
      <label class="field"><span>Yapılacak iş</span><select class="select" id="sKind"><optgroup label="Sahne">${macros.map((m) => `<option value="macro:${esc(m.id)}" ${kind === 'macro:' + m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</optgroup>
        <optgroup label="Sistem">${SYS_OPTS.map(([v, t]) => `<option value="system:${v}" ${kind === 'system:' + v ? 'selected' : ''}>${t}</option>`).join('')}</optgroup><option value="launch" ${kind === 'launch' ? 'selected' : ''}>Uygulama aç</option><option value="volume" ${kind === 'volume' ? 'selected' : ''}>Ses seviyesi ayarla</option></select></label></div>
      <div id="sExtra"></div>
      <div><div class="small muted" style="margin-bottom:8px">Günler</div><div class="row gap-s" id="sDays">${DAYS.map((d, i) => `<button class="day-btn ${days.has(i) ? 'on' : ''}" data-d="${i}">${d}</button>`).join('')}</div></div>
      <div class="row between">${id ? `<button class="btn danger" id="sDel">Sil</button>` : '<span></span>'}<button class="btn primary" id="sSave">${ic('save', 16)}Kaydet</button></div></div>`,
    onMount: (s_) => {
      const q = (x) => s_.el.querySelector(x);
      const extra = () => {
        const k = q('#sKind').value;
        q('#sExtra').innerHTML = k === 'launch' ? `<label class="field"><span>Uygulama</span><select class="select" id="sApp">${opts(userApps.map((a) => [a.pkg, appLabel(a.pkg)]), first.pkg)}</select></label>` : k === 'volume' ? `<label class="field"><span>Seviye</span><input class="input" id="sVol" type="number" min="0" max="100" value="${first.level ?? 5}" /></label>` : '';
      };
      q('#sKind').onchange = extra; extra();
      q('#sDays').onclick = (e) => { const b = e.target.closest('[data-d]'); if (!b) return; const d = +b.dataset.d; days.has(d) ? days.delete(d) : days.add(d); b.classList.toggle('on'); };
      q('#sSave').onclick = async () => {
        const k = q('#sKind').value;
        const step = k.startsWith('macro:') ? { type: 'macro', id: k.slice(6) } : k.startsWith('system:') ? { type: 'system', action: k.slice(7) } : k === 'launch' ? { type: 'launch', pkg: q('#sApp')?.value } : { type: 'volume', level: +q('#sVol')?.value };
        const nm = { id: sc.id || 's' + Date.now().toString(36), name: q('#sName').value.trim() || 'Görev', time: q('#sTime').value, days: [...days].sort(), enabled: sc.enabled, steps: [step] };
        schedules = id ? schedules.map((x) => (x.id === id ? nm : x)) : [...schedules, nm];
        const r = await run(async () => { await saveSchedules(); return { ok: true }; }, 'Görev kaydedildi');
        if (r) { s_.close(); drawSchedules(); }
      };
      if (id) q('#sDel').onclick = async () => { schedules = schedules.filter((x) => x.id !== id); await saveSchedules(); s_.close(); drawSchedules(); };
    },
  });
}
function drawSchedules() {
  const box = $('#schedList', root);
  const list = [...schedules].sort((a, b) => a.time.localeCompare(b.time));
  box.innerHTML = list.map((s) => `<div class="li"><span class="sched-time">${s.time}</span><span class="li-main"><b>${esc(s.name)}</b><small>${s.days.length === 7 ? 'Her gün' : s.days.map((d) => DAYS[d]).join(', ') || 'Gün seçilmedi'}, ${esc(s.steps.map(stepSummary).join(' → '))}</small></span>
    ${toggle('', s.enabled, `data-stog="${esc(s.id)}"`)}<button class="icon-btn" data-sedit="${esc(s.id)}" aria-label="Düzenle">${ic('edit', 17)}</button></div>`).join('') || `<div class="empty">${ic('clock', 28)}<div>Zamanlanmış görev yok. Sunucu açık olduğu sürece tarayıcı kapalıyken de çalışır.</div></div>`;
}

export const autoView = {
  id: 'auto',
  render(el) {
    root = el;
    el.innerHTML = `<div class="view-head"><div><h1>Otomasyon</h1><p>Sahneler birden çok adımı tek dokunuşa indirir. Zamanlanmış görevler panel sunucusunda çalışır; tarayıcıyı kapatsanız da devam eder.</p></div></div>
      <div class="bento"><div class="card c7"><div class="card-h"><div class="card-t">${ic('bolt', 18)}Sahneler</div><button class="btn sm primary" id="newMacro">${ic('plus', 15)}Yeni sahne</button></div><div class="list" id="macroList"></div></div>
        <div class="stack gap c5"><div class="card"><div class="card-h"><div class="card-t">${ic('moon', 18)}Uyku zamanlayıcısı</div></div><p class="card-sub" id="sleepInfo">Ayarlandığında cihaz süre sonunda uyutulur.</p>
          <div class="chips">${[15, 30, 45, 60, 90, 120].map((m) => `<button class="chip" data-sleep="${m}">${m} dk</button>`).join('')}<button class="chip" data-sleep="0">İptal</button></div></div>
        <div class="card"><div class="card-h"><div class="card-t">${ic('bell', 18)}Hızlı komut</div></div><form id="quickRun" class="input-group"><input class="input mono" placeholder="Shell komutu (ör. input keyevent 3)" /><button class="btn">Çalıştır</button></form></div></div>
        <div class="card c12"><div class="card-h"><div class="card-t">${ic('cal', 18)}Zamanlanmış görevler</div><button class="btn sm primary" id="newSched">${ic('plus', 15)}Yeni görev</button></div><div class="list" id="schedList"></div></div></div>`;
    $('#newMacro', el).onclick = () => editMacro('');
    $('#newSched', el).onclick = () => editSchedule('');
    $('#quickRun', el).onsubmit = (e) => { e.preventDefault(); const v = e.target.querySelector('input').value.trim(); if (v) run(() => api.post('/api/macro_run', { steps: [{ type: 'shell', cmd: v }], name: 'Hızlı komut' }), 'Çalıştırıldı'); };
    el.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const d = b.dataset;
      if (d.mrun) run(() => api.post('/api/macro_run', { id: d.mrun }), 'Sahne çalıştırıldı');
      if (d.medit) editMacro(d.medit);
      if (d.sedit) editSchedule(d.sedit);
      if (d.sleep !== undefined) { const r = await run(() => api.post('/api/sleep_timer', { minutes: +d.sleep }), +d.sleep ? `${d.sleep} dk sonra uyutulacak` : 'Zamanlayıcı iptal edildi'); if (r) emit('sleep', r.remaining); }
    });
    el.addEventListener('change', async (e) => { const id = e.target.dataset.stog; if (!id) return; schedules = schedules.map((s) => (s.id === id ? { ...s, enabled: e.target.checked } : s)); await run(async () => { await saveSchedules(); return { ok: true }; }); });
  },
  async show() {
    try { macros = await getMacros(); schedules = (await api.get('/api/schedules')).schedules; } catch (e) { toast(e.message, 'err'); }
    drawMacros(); drawSchedules();
  },
};
