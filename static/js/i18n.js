import { store } from './util.js';

const EN_MAP = {
  // Navigation & Topbar
  'Sahne': 'Remote',
  'Uygulamalar': 'Apps',
  'Sistem': 'System',
  'Dosyalar': 'Files',
  'Otomasyon': 'Automation',
  'Temizlik': 'Cleanup',
  'Terminal': 'Terminal',
  'Ayarlar': 'Settings',
  'Ara ya da komut ver': 'Search or run command',
  'Bağlanıyor…': 'Connecting…',
  'Bağlı': 'Connected',
  'Çevrimdışı': 'Offline',
  'Onay bekliyor': 'Auth required',

  // Lock screen
  'Devam etmek için PIN girin.': 'Enter PIN to continue.',
  'Kilidi aç': 'Unlock',

  // Remote & Dock
  'Kumanda': 'Remote',
  'Ekran': 'Screen',
  'Dokunmatik': 'Touchpad',
  'D‑pad': 'D-pad',
  'Klavye': 'Keyboard',
  'Geri': 'Back',
  'Ana ekran': 'Home',
  'Menü': 'Menu',
  'Ara': 'Search',
  'Güç': 'Power',
  'Ses': 'Volume',
  'Sessiz': 'Mute',
  'Oynat / Duraklat': 'Play / Pause',
  'TV’ye metin gönder…': 'Send text to TV…',
  'Gönder': 'Send',
  'Sil': 'Delete',
  'URL aç…': 'Open URL…',
  'Aç': 'Open',
  'Görüntü al': 'Capture',
  'Canlı': 'Live',
  'Hızlı uygulamalar': 'Quick apps',
  'Uyku zamanlayıcısı': 'Sleep timer',
  'Kapalı': 'Off',

  // Settings
  'Görünüm, cihazlar, güvenlik ve yedek.': 'Appearance, devices, security, and backup.',
  'Görünüm': 'Appearance',
  'Koyu': 'Dark',
  'Açık': 'Light',
  'Sistem': 'System',
  'Vurgu rengi': 'Accent color',
  'Dil / Language': 'Language / Dil',
  'Dokunsal geri bildirim': 'Haptic feedback',
  'Tuşlara basınca titreşim (destekleyen telefonlarda)': 'Vibrate on key press (supported devices)',
  'Cihazlar': 'Devices',
  'Yeni cihaz eklemek için üstteki cihaz adına dokunun.': 'Tap the device name at the top to add a new device.',
  'Telefondan bağlan': 'Connect from phone',
  'Aynı Wi‑Fi’deki telefonda bu adresi açın:': 'Open this URL on your phone (same Wi-Fi):',
  'Kopyala': 'Copy',
  'Tarayıcı menüsünden “Ana ekrana ekle” ile uygulama gibi kullanın.': 'Use “Add to Home Screen” in browser menu to install as an app.',
  'Güvenlik': 'Security',
  'PIN koruması': 'PIN protection',
  'PIN ayarla': 'Set PIN',
  'PIN’i değiştir / kaldır': 'Change / remove PIN',
  'Bağlantı bekçisi': 'Connection watchdog',
  'ADB bağlantısı koparsa panel arka planda yeniden bağlanmayı dener': 'Auto-reconnect ADB in background if connection drops',
  'Yedek': 'Backup',
  'Cihazlar, uygulama adları, sabitlenenler, sahneler ve görevler tek dosyada.': 'Devices, aliases, pinned apps, scenes, and schedules in one file.',
  'Dışa aktar': 'Export',
  'İçe aktar': 'Import',
  'Hakkında & Güncelleme': 'About & Updates',
  'Güncellemeyi Kontrol Et': 'Check for Updates',
  'Komut paleti (Ctrl/⌘ K)': 'Command palette (Ctrl/⌘ K)',
  'Uygulama': 'App',
  'Geliştirici': 'Developer',
  'GitHub Repo': 'GitHub Repo',
  'Güncelleme Durumu': 'Update Status',
  'ADB / Hedef': 'ADB / Target',

  // Common actions & views
  'Yenile': 'Refresh',
  'Uygula': 'Apply',
  'Kaydet': 'Save',
  'İptal': 'Cancel',
  'Kapat': 'Close',
  'Durdur': 'Stop',
  'Kaldır': 'Uninstall',
  'Devre dışı': 'Disabled',
  'Etkinleştir': 'Enable',
  'Önbellek': 'Cache',
  'Temizle': 'Clean',
  'Tara': 'Scan',
  'İndir': 'Download',
  'Yükle': 'Upload',
  'Çalıştır': 'Run',
  'Yeniden başlat': 'Reboot',
  'Kurtarma modu': 'Recovery',
  'Tamamen kapat': 'Power off',
  'Güncel · v2.0.0': 'Up to date · v2.0.0',
  'Güncel (v2.0.0)': 'Up to date (v2.0.0)',
  'Nasıl Bağlanılır? (İlk Kurulum Rehberi)': 'How to Connect? (Quick Setup Guide)',
  'Yeni cihaz ekle': 'Add new device',
  'Ağda ara': 'Scan network',
  'Bağlan': 'Connect',
  'Bağlantıyı kes': 'Disconnect',
  'ADB’yi yeniden başlat': 'Restart ADB',
  'Android 11+ kablosuz eşleştirme': 'Android 11+ wireless pairing',
  'Eşleştir': 'Pair',
  'Aktif': 'Active',
};

export function getLang() {
  return store.get('lang', 'tr');
}

export function setLang(lang) {
  store.set('lang', lang === 'en' ? 'en' : 'tr');
  document.documentElement.lang = getLang();
  location.reload();
}

export function translateNode(root = document.body) {
  if (getLang() !== 'en' || !root) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
  let node;
  while ((node = walker.nextNode())) {
    const raw = node.nodeValue;
    if (!raw || !raw.trim()) continue;
    const trimmed = raw.trim();
    if (EN_MAP[trimmed]) {
      node.nodeValue = raw.replace(trimmed, EN_MAP[trimmed]);
    }
  }
  root.querySelectorAll('[placeholder]').forEach((el) => {
    const p = el.getAttribute('placeholder');
    if (EN_MAP[p]) el.setAttribute('placeholder', EN_MAP[p]);
  });
}

let observerStarted = false;
export function initI18n() {
  const lang = getLang();
  document.documentElement.lang = lang;
  if (lang !== 'en') return;
  translateNode(document.body);
  if (!observerStarted) {
    observerStarted = true;
    const obs = new MutationObserver((mutations) => {
      for (const m of mutations) {
        m.addedNodes.forEach((n) => {
          if (n.nodeType === 1) translateNode(n);
        });
      }
    });
    obs.observe(document.body, { childList: true, subtree: true });
  }
}
