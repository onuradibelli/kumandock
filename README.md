# KumanDock — Mi TV & Android TV Kontrol Merkezi

**Geliştirici:** [Onur ADIBELLİ](https://onurya.com) · [onurya.com](https://onurya.com) · [GitHub](https://github.com/onuradibelli/kumandock)

Mi TV Box (Android TV / Google TV) cihazını tarayıcıdan yönetmek için: uzaktan kumanda, canlı ekran, uygulamalar, dosyalar, sistem ayarları, otomasyon, temizlik ve terminal. Telefonda ve bilgisayarda çalışır. Sadece Python 3 ve `adb` gerekir; derleme adımı yoktur.

## Hızlı Kurulum

```zsh
git clone https://github.com/onuradibelli/kumandock.git
cd kumandock
./start.sh
```

1. `adb` kurulu olsun (macOS: `brew install android-platform-tools`).
2. Box’ta: Ayarlar → Cihaz tercihleri → Hakkında → “Derleme”ye 7 kez dokun → Geliştirici seçenekleri → **USB hata ayıklama** ve **Ağ üzerinden ADB** aç.
3. `./start.sh` çalıştır, tarayıcıda `http://127.0.0.1:8765` açılır.
4. Üstteki cihaz adına dokun → **Ekle / Tara** ile box’ın IP’sini gir (ör. `192.168.1.50:5555`). İlk bağlantıda TV’de gelen izni onayla.

Deneme için gerçek cihaz gerekmez: `MITV_DEMO=1 ./start.sh`

## Telefondan kullanım

Ayarlar → “Telefondan bağlan” bölümündeki QR kodu okut. Tarayıcı menüsünden “Ana ekrana ekle” ile uygulama gibi açılır. Ağdaki herkes erişebileceği için **Ayarlar → Güvenlik’ten PIN koy**.

## Özellikler

- **Sahne (kumanda):** canlı ekran görüntüsü + dokun/kaydır ile kontrol, Ambilight, D‑pad, dokunmatik yüzey kipi, basılı tutarak tekrar, ses/kanal/medya tuşları, metin gönderme, bilgisayar klavyesiyle kumanda, ekran kaydı, PNG indirme, şu an çalan, hızlı uygulamalar.
- **Uygulamalar:** liste/arama/filtre, aç‑durdur, sabitle, yeniden adlandır, APK yükle (çoklu, ilerleme çubuğu, adresten, split APK), APK yedekle, izinler, arka plan kısıtı, pil muafiyeti, devre dışı bırak/kaldır/veri sil, toplu işlem, çalışan süreçler.
- **Sistem:** cihaz bilgisi, depolama, launcher seçimi, Bluetooth, canlı CPU/RAM/ısı grafikleri, ekran boyutu/yoğunluk/overscan, ses akışları, surround, DNS, proxy, ping, Wi‑Fi/BT, geliştirici anahtarları, saat/saat dilimi, HDMI‑CEC, TV ayarlarına kısayollar, güç menüsü.
- **Dosyalar:** gezgin, ara, sırala, önizle, indir (klasör zip), yükle, yeniden adlandır, taşı, kopyala, sil.
- **Otomasyon:** sahneler (çok adımlı makrolar), sunucuda çalışan zamanlanmış görevler, uyku zamanlayıcısı, hızlı komut, etkinlik günlüğü.
- **Temizlik:** RAM/önbellek, en çok yer kaplayanlar, bilinen gereksiz Xiaomi/Google paketlerini devre dışı bırak, geri yükle.
- **Terminal:** ADB shell (geçmiş, hazır komutlar) ve canlı logcat (seviye, filtre, duraklat, kaydet).
- **Genel:** Ctrl/⌘ + K komut paleti, koyu/açık/sistem tema + 6 vurgu rengi, çoklu cihaz, bağlantı bekçisi, yedek al/geri yükle.

## Güvenlik

- Sunucu Host başlığını denetler (DNS rebinding’e karşı) ve her POST için `X-MiTV` başlığı + Origin kontrolü ister (CSRF’ye karşı).
- PIN pbkdf2 ile saklanır, hatalı denemeler sınırlıdır.
- Paneli yalnızca bu bilgisayarda tutmak için: `MITV_PANEL_HOST=127.0.0.1 ./start.sh`
- Özel alan adı kullanırsan `MITV_ALLOWED_HOSTS=panel.evim` ekle.

## Otomatik başlatma (macOS)

- `./install-autostart.sh` → oturum açılınca panel kendiliğinden başlar (`--remove` ile kaldır).
- `sudo ./enable-domain.sh` → `http://mitv.panel` adresi (80 → 8765 yönlendirme). `--remove` ile geri alınır.

## Ortam değişkenleri

`MITV_PANEL_PORT`, `MITV_PANEL_HOST`, `MITV_DEFAULT_TARGET`, `ADB_PATH`, `MITV_ALLOWED_HOSTS`, `MITV_DATA_DIR`, `MITV_DEMO`

## Notlar

- **Türkçe karakterle yazma:** Android’in `input text` komutu ç, ğ, ı, ö, ş, ü’yü yazamaz. Box’a [ADBKeyboard](https://github.com/senzhk/ADBKeyBoard) kurup etkinleştirirsen panel otomatik onu kullanır; yoksa harfleri ASCII’ye çevirir ve uyarır.
- Ayarlar `data/config.json` içinde tutulur.
- Test: `python3 tools/smoke_test.py` (sahte adb ile tüm uç noktaları dener).
