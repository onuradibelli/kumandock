import { $, ic, esc, api, S, run, toast, sheet, fold, appLabel, store } from './util.js';
import { getApps, getMacros } from './data.js';

const KEYS = [
  ['Ana ekran', 'home', 'home'], ['Geri', 'back', 'back'], ['Menü', 'menu', 'menu'], ['Sesi aç', 'vol_up', 'volup'], ['Sesi kıs', 'vol_down', 'voldown'],
  ['Sessiz / sesi aç', 'mute', 'mute'], ['Oynat / duraklat', 'play_pause', 'playpause'], ['Sonraki', 'next', 'next'], ['Önceki', 'prev', 'prev'],
  ['Asistan', 'assist', 'mic'], ['Tüm uygulamalar', 'all_apps', 'grid'], ['Ayarlar tuşu', 'settings', 'sliders'], ['Uyut', 'sleep', 'moon'], ['Uyandır', 'wakeup', 'sun'],
];
const SYSTEM = [
  ['RAM’i rahatlat', 'ram_boost', 'bolt'], ['Önbelleği temizle', 'trim_cache', 'broom'], ['Cihazı yeniden başlat', 'reboot', 'refresh'],
];

export async function openPalette({ go, NAV }) {
  const items = [];
  NAV.forEach((n) => items.push({ t: `${n.label} bölümüne git`, k: 'git', icon: n.icon, run: () => go(n.id) }));
  KEYS.forEach(([t, key, icon]) => items.push({ t, k: 'tuş', icon, run: () => run(() => api.post('/api/key', { key })) }));
  SYSTEM.forEach(([t, action, icon]) => items.push({ t, k: 'sistem', icon, run: () => run(() => api.post('/api/system_action', { action }), (r) => r.output) }));
  items.push({ t: 'Ekran görüntüsü al', k: 'sahne', icon: 'camera', run: () => go('remote').then(() => document.querySelector('[data-act="stage.snap"]')?.click()) });
  items.push({ t: 'Temayı değiştir', k: 'panel', icon: 'palette', run: () => document.querySelector('[data-act="theme.cycle"]').click() });
  try { (await getMacros()).forEach((m) => items.push({ t: `Sahne: ${m.name}`, k: 'sahne', icon: 'bolt', run: () => run(() => api.post('/api/macro_run', { id: m.id }), 'Sahne çalıştırıldı') })); } catch {}
  try { (await getApps('user')).filter((a) => !a.disabled).forEach((a) => items.push({ t: `${appLabel(a.pkg)} uygulamasını aç`, k: 'uygulama', icon: 'box', run: () => run(() => api.post('/api/app_action', { pkg: a.pkg, action: 'launch' }), `${appLabel(a.pkg)} açılıyor`) })); } catch {}

  let sel = 0, shown = items;
  const s = sheet({
    className: 'palette',
    html: `<input class="pal-in" placeholder="Bir şey yazın: “spotify”, “sesi kıs”, “yeniden başlat”…" aria-label="Komut ara" autocomplete="off" /><div class="pal-list" role="listbox"></div>`,
    onMount: (s_) => {
      const input = s_.el.querySelector('input'), list = s_.el.querySelector('.pal-list');
      const draw = () => {
        list.innerHTML = shown.slice(0, 40).map((it, i) => `<button class="pal-item ${i === sel ? 'sel' : ''}" data-i="${i}" role="option">${ic(it.icon, 18)}<b>${esc(it.t)}</b><small>${it.k}</small></button>`).join('') || '<div class="empty">Eşleşen komut yok.</div>';
        list.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
      };
      const exec = (i) => { const it = shown[i]; if (it) { s_.close(); it.run(); } };
      input.oninput = () => {
        const q = fold(input.value).split(/\s+/).filter(Boolean);
        shown = q.length ? items.filter((it) => q.every((w) => fold(it.t + ' ' + it.k).includes(w))) : items;
        sel = 0; draw();
      };
      input.onkeydown = (e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, Math.min(shown.length, 40) - 1); draw(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); draw(); }
        else if (e.key === 'Enter') { e.preventDefault(); exec(sel); }
      };
      list.onclick = (e) => { const b = e.target.closest('[data-i]'); if (b) exec(+b.dataset.i); };
      draw();
      input.focus();
    },
  });
  return s;
}
