<div align="center">

# KumanDock

**Zero-Dependency Web Control Center for Android TV & Google TV**

[![Version](https://img.shields.io/badge/version-2.2.0-10b981?style=flat-square)](https://github.com/onuradibelli/kumandock/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)
[![Python](https://img.shields.io/badge/python-3.10%2B-3776ab?style=flat-square)](https://www.python.org/)
[![Dependencies](https://img.shields.io/badge/dependencies-zero-success?style=flat-square)](#quick-start)
[![Author](https://img.shields.io/badge/author-Onur%20ADIBELL%C4%B0-ff6a1f?style=flat-square)](https://onurya.com)

**English** · [Türkçe](README.tr.md)

</div>

---

**KumanDock** is a fast, self-hosted web & mobile PWA control center for **Mi TV Box, Android TV, and Google TV** devices over ADB. Built with pure Python standard library and vanilla ES modules — no Docker, no Node build step, and zero external dependencies.

## Screenshots

| Desktop Studio View | Mobile PWA Remote |
| :---: | :---: |
| <img src="docs/screenshots/desktop-remote.png" alt="KumanDock Desktop Remote" width="600" /> | <img src="docs/screenshots/mobile-remote.png" alt="KumanDock Mobile Remote" width="240" /> |

<details>
<summary>More screenshots (Settings, Themes, QR Connect & Live Update Check)</summary>
<br/>
<img src="docs/screenshots/desktop-settings.png" alt="KumanDock Settings" width="760" />
</details>

---

## Key Features

- **Remote & Live Screen:** Interactive D-pad, Apple TV–style swipe touchpad, live TV screenshot & touch-to-tap control, keyboard passthrough, media & volume controls, quick app dock, and sleep timer.
- **Apps & APK Manager:** Search/filter user & system apps, launch/force-stop, pin/rename, batch APK & split-APK installer, APK backup (pull), permissions, battery whitelist, and clear cache/data.
- **System & Network:** Real-time CPU/RAM/thermal telemetry, custom launcher switcher, Private DNS (AdGuard / Cloudflare), HDMI-CEC controls, display size/DPI/overscan, Bluetooth status, and ping test.
- **File Manager (`/sdcard`):** Browse, search, preview, upload via drag-and-drop, download (including folder ZIP), rename, move, and delete.
- **Automation & Cleanup:** Multi-step scenes (Cinema / Night macros), scheduled tasks, storage hogs scanner, and safe Xiaomi/Google TV bloatware disabler.
- **Terminal & Logs:** Interactive ADB shell with history/presets and live `logcat` viewer with filtering and export.
- **Bilingual UI (`TR` / `EN`):** Instant Turkish & English interface switching, 6 accent themes, dark/light/system modes, multi-device switcher, `Ctrl/⌘ + K` command palette, and live GitHub update checker.

---

## Quick Start

### 1. Prerequisites
- **Python 3.10+**
- **ADB (`android-platform-tools`)**:
  ```zsh
  # macOS
  brew install android-platform-tools
  ```
- On your TV Box: **Settings → Device Preferences → About → Tap "Build" 7 times → Developer Options → Enable USB / Network Debugging**.

### 2. Run KumanDock
```zsh
git clone https://github.com/onuradibelli/kumandock.git
cd kumandock
./start.sh
```
Open `http://127.0.0.1:8765` (or `http://localhost:8765`), click the device chip at the top, and add your TV's IP (e.g. `192.168.1.50:5555`). Approve the ADB prompt on your TV screen once.

> **Docker (Raspberry Pi / Home Server 24/7):**
> ```zsh
> docker compose up -d
> ```

> **Try without a physical TV:**
> ```zsh
> MITV_DEMO=1 ./start.sh
> ```

---

## Mobile (iPhone / Android) PWA

1. Open **Settings → Connect from phone** and scan the QR code from your phone on the same Wi-Fi.
2. Tap **Share → Add to Home Screen** (Safari) or **Install App** (Chrome) for a full-screen native experience.
3. Recommended: enable **PIN Protection** under **Settings → Security**.

---

## macOS Auto-Start & Custom Local Domain

- **Auto-start on login:** `./install-autostart.sh` *(uninstall with `./install-autostart.sh --remove`)*
- **Access via `http://mitv.panel` (port 80):** `sudo ./enable-domain.sh` *(uninstall with `sudo ./enable-domain.sh --remove`)*

---

## Security & Environment Variables

- **Host & CSRF protection:** Validates `Host` header against DNS rebinding and requires `X-MiTV` + `Origin` verification on `POST` requests.
- **PBKDF2 PIN lock:** Optional PIN lock with brute-force rate limiting.
- **Env vars:** `MITV_PANEL_PORT`, `MITV_PANEL_HOST`, `MITV_DEFAULT_TARGET`, `ADB_PATH`, `MITV_ALLOWED_HOSTS`, `MITV_DATA_DIR`, `MITV_DEMO`, `KUMANDOCK_REPO`.

---

<div align="center">

Built by **[Onur ADIBELLİ](https://onurya.com)** · [onurya.com](https://onurya.com) · [MIT License](LICENSE)

</div>
