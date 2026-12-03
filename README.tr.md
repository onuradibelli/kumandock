<div align="center">

# KumanDock

**Mi TV Box, Android TV ve Google TV için Sıfır Bağımlılıklı Web Kontrol Merkezi**

[![Sürüm](https://img.shields.io/badge/s%C3%BCr%C3%BCm-2.2.0-10b981?style=flat-square)](https://github.com/onuradibelli/kumandock/releases)
[![Lisans: MIT](https://img.shields.io/badge/lisans-MIT-blue?style=flat-square)](LICENSE)
[![Python](https://img.shields.io/badge/python-3.10%2B-3776ab?style=flat-square)](https://www.python.org/)
[![Bağımlılık](https://img.shields.io/badge/ba%C4%9F%C4%B1ml%C4%B1l%C4%B1k-yok-success?style=flat-square)](#h%C4%B1zl%C4%B1-kurulum)
[![Geliştirici](https://img.shields.io/badge/geli%C5%9Ftirici-Onur%20ADIBELL%C4%B0-ff6a1f?style=flat-square)](https://onurya.com)

[English](README.md) · **Türkçe**

</div>

---

**KumanDock**, **Mi TV Box, Android TV ve Google TV** cihazlarını aynı Wi-Fi ağı üzerinden tarayıcı ve telefon PWA uygulaması ile yönetmeni sağlayan hızlı bir kontrol merkezidir. Sadece Python 3 standart kütüphanesi ve `adb` kullanır; derleme veya harici paket kurulumu gerektirmez.

## Ekran Görüntüleri

| Masaüstü Stüdyo Görünümü | Mobil PWA Kumanda |
| :---: | :---: |
| <img src="docs/screenshots/desktop-remote.png" alt="KumanDock Masaüstü Kumanda" width="600" /> | <img src="docs/screenshots/mobile-remote.png" alt="KumanDock Mobil Kumanda" width="240" /> |

<details>
<summary>Diğer ekran görüntüleri (Ayarlar, Temalar, QR Bağlantı ve Canlı Güncelleme Kontrolü)</summary>
<br/>
<img src="docs/screenshots/desktop-settings.png" alt="KumanDock Ayarlar" width="760" />
</details>

---

## Özellikler

- **Sahne (Kumanda):** Canlı ekran görüntüsü + dokunarak yönetme, D-pad, Apple TV tarzı dokunmatik kaydırma alanı, bilgisayar klavyesiyle kontrol, ses/medya tuşları, hızlı uygulama çubuğu ve uyku zamanlayıcısı.
- **Uygulamalar & APK:** Uygulama arama/filtreleme, aç/durdur, sabitle/adlandır, çoklu & split APK kurulumu, APK yedekleme (bilgisayara indirme), pil muafiyeti ve önbellek temizliği.
- **Sistem & Ağ:** Canlı CPU/RAM/ısı grafikleri, varsayılan launcher seçimi, Özel DNS (AdGuard Reklam Engelleyici / Cloudflare), HDMI-CEC kontrolü, çözünürlük/DPI, Bluetooth ve ping testi.
- **Dosya Yöneticisi (`/sdcard`):** Klasör gezgini, önizleme, sürükle-bırak dosya gönderme, indirme (klasör ZIP dahil), yeniden adlandırma ve silme.
- **Otomasyon & Temizlik:** Çok adımlı sahneler (Sinema / Gece modu), zamanlanmış görevler, depolama avcısı ve güvenli Xiaomi/Google TV bloatware kapatma.
- **Terminal & Logcat:** Geçmişli ADB Shell ve canlı filtreli Logcat görüntüleyici.
- **Çoklu Dil (`TR` / `EN`) & Kişiselleştirme:** Tek tıkla Türkçe/İngilizce geçişi, 6 vurgu rengi, koyu/açık/sistem teması, çoklu cihaz desteği, `Ctrl/⌘ + K` komut paleti ve canlı GitHub güncelleme kontrolü.

---

## Hızlı Kurulum

### 1. Gereksinimler
- **Python 3.10+**
- **ADB (`android-platform-tools`)**:
  ```zsh
  # macOS
  brew install android-platform-tools
  ```
- TV Box üzerinde: **Ayarlar → Cihaz Tercihleri → Hakkında → "Derleme"ye 7 kez dokun → Geliştirici Seçenekleri → USB / Ağ Hata Ayıklama** aç.

### 2. Çalıştırma
```zsh
git clone https://github.com/onuradibelli/kumandock.git
cd kumandock
./start.sh
```
Tarayıcıda `http://127.0.0.1:8765` (veya `http://localhost:8765`) açılır. Üstteki cihaz adına tıklayıp TV'nin IP adresini gir (ör. `192.168.1.50:5555`) ve TV ekranında çıkan izni bir kez onayla.

> **Docker (Raspberry Pi / Ev Sunucusu 7/24):**
> ```zsh
> docker compose up -d
> ```

> **Gerçek TV olmadan denemek için:**
> ```zsh
> MITV_DEMO=1 ./start.sh
> ```

---

## Telefondan Kullanım (iPhone / Android PWA)

1. **Ayarlar → Telefondan bağlan** altındaki QR kodu aynı Wi-Fi'deki telefonunla okut.
2. Safari'de **Paylaş → Ana Ekrana Ekle** (veya Chrome'da **Yükle**) diyerek tam ekran uygulama olarak ekle.
3. Önerilen: **Ayarlar → Güvenlik** bölümünden panel için **PIN koruması** aç.

---

## macOS Otomatik Başlatma & Özel Adres

- **Oturum açılışında otomatik başlat:** `./install-autostart.sh` *(kaldırmak için `--remove`)*
- **`http://mitv.panel` (80 portu) ile erişim:** `sudo ./enable-domain.sh` *(kaldırmak için `--remove`)*

---

## Güvenlik & Ortam Değişkenleri

- **Host & CSRF koruması:** DNS rebinding ve yetkisiz `POST` isteklerine karşı `Host`, `Origin` ve `X-MiTV` doğrulaması.
- **Ortam değişkenleri:** `MITV_PANEL_PORT`, `MITV_PANEL_HOST`, `MITV_DEFAULT_TARGET`, `ADB_PATH`, `MITV_ALLOWED_HOSTS`, `MITV_DATA_DIR`, `MITV_DEMO`, `KUMANDOCK_REPO`.

---

<div align="center">

Geliştirici: **[Onur ADIBELLİ](https://onurya.com)** · [onurya.com](https://onurya.com) · [MIT Lisansı](LICENSE)

</div>
