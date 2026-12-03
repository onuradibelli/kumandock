#!/usr/bin/env python3
"""
Mi TV Panel - yerel ADB web sunucusu (v2)

Android TV / Google TV kutularını tarayıcıdan yönetir. Sadece Python standart
kütüphanesi ve `adb` gerekir.

Ortam değişkenleri:
  MITV_PANEL_PORT      Dinlenecek port (varsayılan 8765)
  MITV_PANEL_HOST      Dinlenecek adres (varsayılan "::" = tüm ağ arayüzleri)
  MITV_DEFAULT_TARGET  Varsayılan cihaz (varsayılan 192.168.31.252:5555)
  ADB_PATH             adb dosyasının yolu (bulunamazsa otomatik aranır)
  MITV_ALLOWED_HOSTS   Ek izinli Host adları (virgülle ayrılmış)
  MITV_DEMO=1          Gerçek cihaz olmadan deneme modu (tools/fake_adb.py)
"""

import base64
import collections
import hashlib
import hmac
import ipaddress
import json
import mimetypes
import os
import posixpath
import re
import secrets
import shlex
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
DATA_DIR = Path(os.environ.get("MITV_DATA_DIR", BASE_DIR / "data"))
DEFAULT_TARGET = os.environ.get("MITV_DEFAULT_TARGET", "192.168.1.50:5555")
DEMO = os.environ.get("MITV_DEMO") == "1"
VERSION = "2.2.0"
APP_NAME = "KumanDock"
AUTHOR = "Onur ADIBELLİ"
SITE_URL = "https://onurya.com"
REPO_SLUG = os.environ.get("KUMANDOCK_REPO", "onuradibelli/kumandock")
REPO_URL = f"https://github.com/{REPO_SLUG}"
_UPDATE_CACHE = {"ts": 0.0, "data": None}

mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("text/javascript", ".js")


# --------------------------------------------------------------------------
# ADB bulma / çalıştırma
# --------------------------------------------------------------------------
def find_adb():
    if DEMO:
        return [sys.executable, str(BASE_DIR / "tools" / "fake_adb.py")]
    env = os.environ.get("ADB_PATH")
    candidates = [env] if env else []
    found = shutil.which("adb")
    if found:
        candidates.append(found)
    candidates += [
        "/opt/homebrew/bin/adb",
        "/usr/local/bin/adb",
        str(Path.home() / "Library/Android/sdk/platform-tools/adb"),
        str(Path.home() / "Android/Sdk/platform-tools/adb"),
        "/usr/bin/adb",
    ]
    for c in candidates:
        if c and os.path.isfile(c) and os.access(c, os.X_OK):
            return [c]
    return None


ADB = find_adb()


class ApiError(Exception):
    def __init__(self, message, status=HTTPStatus.BAD_REQUEST):
        super().__init__(message)
        self.message = message
        self.status = status


def run_adb(args, target=None, timeout=15, binary=False):
    if not ADB:
        raise ApiError(
            "adb bulunamadı. `brew install android-platform-tools` ile kurun veya ADB_PATH ayarlayın.",
            HTTPStatus.SERVICE_UNAVAILABLE,
        )
    cmd = list(ADB)
    if target:
        cmd += ["-s", target]
    cmd += list(args)
    try:
        res = subprocess.run(cmd, capture_output=True, text=not binary, timeout=timeout,
                             errors=None if binary else "replace")
        return res.returncode, res.stdout, res.stderr
    except subprocess.TimeoutExpired:
        return 124, (b"" if binary else ""), "ADB komutu zaman aşımına uğradı"
    except OSError as e:
        raise ApiError(f"adb çalıştırılamadı: {e}", HTTPStatus.SERVICE_UNAVAILABLE)


def run_shell(target, script, timeout=12):
    return run_adb(["shell", script], target=target, timeout=timeout)


def res_dict(rc, out="", err=""):
    text = (out or "").strip()
    e = (err or "").strip()
    if e and e not in text:
        text = (text + "\n" + e).strip()
    return {"ok": rc == 0, "output": text}


def parse_kv(text):
    d = {}
    for line in (text or "").splitlines():
        if "=" in line:
            k, v = line.split("=", 1)
            d[k.strip().lower()] = v.strip()
    return d


def to_int(v, default=0, lo=None, hi=None):
    try:
        n = int(float(str(v).strip()))
    except (ValueError, TypeError):
        n = default
    if lo is not None:
        n = max(lo, n)
    if hi is not None:
        n = min(hi, n)
    return n


# --------------------------------------------------------------------------
# Doğrulayıcılar
# --------------------------------------------------------------------------
def validate_target(target):
    target = (target or DEFAULT_TARGET).strip()
    if not re.match(r"^[a-zA-Z0-9._-]+(:\d{1,5})?$", target):
        raise ApiError("Geçersiz hedef formatı (ör: 192.168.31.252:5555)")
    if ":" not in target and not re.match(r"^[A-Za-z0-9]+$", target):
        target += ":5555"
    return target


def validate_pkg(pkg):
    pkg = (pkg or "").strip()
    if not re.match(r"^[a-zA-Z0-9_.]+$", pkg):
        raise ApiError("Geçersiz paket adı")
    return pkg


def validate_component(c):
    c = (c or "").strip()
    if not re.match(r"^[a-zA-Z0-9_.]+/[a-zA-Z0-9_.$]+$", c):
        raise ApiError("Geçersiz bileşen adı")
    return c


def validate_sdcard_path(path, allow_root=True):
    norm = posixpath.normpath((path or "/sdcard").strip() or "/sdcard")
    if not (norm == "/sdcard" or norm.startswith("/sdcard/")):
        raise ApiError("Sadece /sdcard altındaki yollara izin verilir")
    if norm == "/sdcard" and not allow_root:
        raise ApiError("Kök dizin üzerinde bu işlem yapılamaz")
    return norm


def validate_host(h):
    h = (h or "").strip()
    if not re.match(r"^[a-zA-Z0-9.\-]{1,253}$", h):
        raise ApiError("Geçersiz ana makine adı")
    return h


# --------------------------------------------------------------------------
# Kalıcı yapılandırma (data/config.json)
# --------------------------------------------------------------------------
CONFIG_LOCK = threading.RLock()

DEFAULT_MACROS = [
    {"id": "cinema", "name": "Sinema modu", "icon": "film", "steps": [
        {"type": "system", "action": "ram_boost"},
        {"type": "shell", "cmd": "settings put global window_animation_scale 0.5; settings put global transition_animation_scale 0.5"},
        {"type": "volume", "level": 10}]},
    {"id": "night", "name": "Gece modu", "icon": "moon", "steps": [
        {"type": "shell", "cmd": "cmd uimode night yes"},
        {"type": "volume", "level": 3}]},
    {"id": "panic_mute", "name": "Sesi kapat", "icon": "mute", "steps": [
        {"type": "volume", "level": 0}, {"type": "key", "key": "pause"}]},
    {"id": "skip_fwd", "name": "+30 sn", "icon": "ff", "steps": [
        {"type": "key", "key": "fast_forward"}, {"type": "key", "key": "right", "count": 2}]},
    {"id": "skip_back", "name": "-10 sn", "icon": "rw", "steps": [
        {"type": "key", "key": "rewind"}, {"type": "key", "key": "left"}]},
    {"id": "good_night", "name": "İyi geceler", "icon": "moon", "steps": [
        {"type": "key", "key": "pause"}, {"type": "system", "action": "trim_cache"}, {"type": "key", "key": "sleep"}]},
]

DEFAULT_CONFIG = {
    "devices": [{"name": "Salon Mi TV Box", "target": DEFAULT_TARGET}],
    "active": DEFAULT_TARGET,
    "aliases": {},
    "pinned": [],
    "macros": DEFAULT_MACROS,
    "schedules": [],
    "removed": [],
    "watchdog": True,
    "pin_hash": "",
    "pin_salt": "",
}

_config_cache = None


def load_config():
    global _config_cache
    with CONFIG_LOCK:
        if _config_cache is not None:
            return _config_cache
        cfg = json.loads(json.dumps(DEFAULT_CONFIG))
        path = DATA_DIR / "config.json"
        try:
            cfg.update(json.loads(path.read_text(encoding="utf-8")))
        except (OSError, ValueError):
            pass
        _config_cache = cfg
        return cfg


def save_config():
    with CONFIG_LOCK:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        path = DATA_DIR / "config.json"
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(_config_cache, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, path)


# --------------------------------------------------------------------------
# Etkinlik günlüğü
# --------------------------------------------------------------------------
ACTIVITY = collections.deque(maxlen=300)


def log_activity(msg, ok=True, src="panel"):
    ACTIVITY.appendleft({"t": int(time.time()), "msg": msg, "ok": ok, "src": src})


# --------------------------------------------------------------------------
# Tuş kodları ve ayar tablosu
# --------------------------------------------------------------------------
KEYEVENTS = {
    "up": 19, "down": 20, "left": 21, "right": 22, "center": 23, "back": 4, "home": 3,
    "menu": 82, "vol_up": 24, "vol_down": 25, "mute": 164, "play_pause": 85, "play": 126,
    "pause": 127, "stop": 86, "next": 87, "prev": 88, "rewind": 89, "fast_forward": 90,
    "power": 26, "sleep": 223, "wakeup": 224, "settings": 176, "enter": 66, "del": 67,
    "forward_del": 112, "channel_up": 166, "channel_down": 167, "search": 84, "info": 165,
    "guide": 172, "tv_input": 178, "tv_power": 177, "tv": 170, "captions": 175,
    "red": 183, "green": 184, "yellow": 185, "blue": 186, "assist": 219, "voice": 231,
    "app_switch": 187, "notification": 83, "all_apps": 284, "page_up": 92, "page_down": 93,
    "tab": 61, "escape": 111, "move_home": 122, "move_end": 123, "hdmi1": 243, "hdmi2": 244,
    "hdmi3": 245, "hdmi4": 246, "bookmark": 174, "dvr": 173,
    **{f"num{i}": 7 + i for i in range(10)},
}

# anahtar -> (ad alanı, ayar adı, tür, seçenekler)
SETTINGS = {
    "show_touches": ("system", "show_touches", "bool", None),
    "pointer_location": ("system", "pointer_location", "bool", None),
    "always_finish": ("global", "always_finish_activities", "bool", None),
    "dev_enabled": ("global", "development_settings_enabled", "bool", None),
    "stay_on": ("global", "stay_on_while_plugged_in", "enum", {"0", "1", "2", "3", "7"}),
    "screen_timeout": ("system", "screen_off_timeout", "int", None),
    "font_scale": ("system", "font_scale", "float", None),
    "window_anim": ("global", "window_animation_scale", "float", None),
    "transition_anim": ("global", "transition_animation_scale", "float", None),
    "animator_anim": ("global", "animator_duration_scale", "float", None),
    "surround": ("global", "encoded_surround_output", "enum", {"0", "1", "2", "3"}),
    "sound_effects": ("system", "sound_effects_enabled", "bool", None),
    "auto_time": ("global", "auto_time", "bool", None),
    "auto_tz": ("global", "auto_time_zone", "bool", None),
    "time_24": ("system", "time_12_24", "enum", {"12", "24"}),
    "limit_ad": ("secure", "limit_ad_tracking", "bool", None),
    "screensaver_on": ("secure", "screensaver_enabled", "bool", None),
    "screensaver_sleep": ("secure", "screensaver_activate_on_sleep", "bool", None),
    "screensaver_dock": ("secure", "screensaver_activate_on_dock", "bool", None),
    "cec_enabled": ("global", "hdmi_control_enabled", "bool", None),
    "cec_auto_off": ("global", "hdmi_control_auto_device_off_enabled", "bool", None),
    "cec_auto_wake": ("global", "hdmi_control_auto_wakeup_enabled", "bool", None),
    "cec_vol": ("global", "hdmi_control_volume_control_enabled", "bool", None),
    "peak_refresh": ("system", "peak_refresh_rate", "float", None),
    "min_refresh": ("system", "min_refresh_rate", "float", None),
}

OPEN_SETTINGS = {
    "dev": "android.settings.APPLICATION_DEVELOPMENT_SETTINGS",
    "apps": "android.settings.MANAGE_APPLICATIONS_SETTINGS",
    "accessibility": "android.settings.ACCESSIBILITY_SETTINGS",
    "wifi": "android.settings.WIFI_SETTINGS",
    "main": "android.settings.SETTINGS",
    "storage": "android.settings.INTERNAL_STORAGE_SETTINGS",
    "bluetooth": "android.settings.BLUETOOTH_SETTINGS",
    "date": "android.settings.DATE_SETTINGS",
    "display": "android.settings.DISPLAY_SETTINGS",
    "sound": "android.settings.SOUND_SETTINGS",
    "locale": "android.settings.LOCALE_SETTINGS",
    "keyboard": "android.settings.INPUT_METHOD_SETTINGS",
    "privacy": "android.settings.PRIVACY_SETTINGS",
    "about": "android.settings.DEVICE_INFO_SETTINGS",
    "security": "android.settings.SECURITY_SETTINGS",
    "usage": "android.settings.USAGE_ACCESS_SETTINGS",
    "overlay": "android.settings.action.MANAGE_OVERLAY_PERMISSION",
    "notifications": "android.settings.NOTIFICATION_LISTENER_SETTINGS",
    "captions": "android.settings.CAPTIONING_SETTINGS",
    "defaults": "android.settings.MANAGE_DEFAULT_APPS_SETTINGS",
    "all_files": "android.settings.MANAGE_ALL_FILES_ACCESS_PERMISSION",
}

CURATED_BLOATWARE = [
    {"pkg": "com.google.android.apps.tv.launcherx", "label": "Google TV Launcher", "desc": "Reklamlı varsayılan Google TV ana ekranı", "risk": "orta"},
    {"pkg": "com.google.android.tungsten.setupwraith", "label": "Google TV Setup Wraith", "desc": "Google TV kurtarma/yönlendirme katmanı", "risk": "orta"},
    {"pkg": "com.mitv.tvhome.michannel", "label": "Mi Channel", "desc": "Xiaomi içerik ve kanal öneri servisi", "risk": "düşük"},
    {"pkg": "com.mitv.tvhome.oemtab", "label": "Xiaomi OEM Tab", "desc": "Ana ekran Xiaomi öneri sekmesi", "risk": "düşük"},
    {"pkg": "com.miui.tv.analytics", "label": "MIUI TV Analytics", "desc": "Xiaomi telemetri ve kullanım istatistiği", "risk": "düşük"},
    {"pkg": "com.xiaomi.statistic", "label": "Xiaomi Statistic", "desc": "Xiaomi arka plan istatistik servisi", "risk": "düşük"},
    {"pkg": "com.android.adservices.api", "label": "Android AdServices", "desc": "Reklam kişiselleştirme API servisi", "risk": "düşük"},
    {"pkg": "com.google.android.adservices.api", "label": "Google AdServices", "desc": "Google reklam kişiselleştirme servisi", "risk": "düşük"},
    {"pkg": "com.xiaomi.mimusic2", "label": "Mi Music", "desc": "Ön yüklü Xiaomi müzik uygulaması", "risk": "düşük"},
    {"pkg": "com.mitv.gallery", "label": "Mi Gallery", "desc": "Ön yüklü Xiaomi galeri uygulaması", "risk": "düşük"},
    {"pkg": "com.mitv.videoplayer", "label": "Mi Video Player", "desc": "Ön yüklü Xiaomi video oynatıcı", "risk": "düşük"},
    {"pkg": "com.google.android.tvrecommendations", "label": "TV Önerileri", "desc": "Android TV ana ekran öneri satırları", "risk": "orta"},
    {"pkg": "com.google.android.leanbacklauncher.recommendations", "label": "Leanback Önerileri", "desc": "Eski Android TV öneri servisi", "risk": "orta"},
    {"pkg": "com.google.android.backdrop", "label": "Ambient Ekran Koruyucu", "desc": "Google ekran koruyucu (arka plan görselleri)", "risk": "düşük"},
    {"pkg": "com.google.android.feedback", "label": "Google Feedback", "desc": "Geri bildirim ve hata raporlama", "risk": "düşük"},
    {"pkg": "com.google.android.partnersetup", "label": "Partner Setup", "desc": "Kurulum sonrası ortak yapılandırma", "risk": "düşük"},
]

MIUI_PATTERN = re.compile(r"(xiaomi|mitv|miui|\.mi\.|\.mi$)", re.I)


# --------------------------------------------------------------------------
# Yardımcılar: cihaz durumu
# --------------------------------------------------------------------------
PROP_CACHE = {}
PROP_LOCK = threading.Lock()


def device_listing():
    rc, out, _ = run_adb(["devices"], timeout=6)
    states = {}
    for line in out.splitlines()[1:]:
        parts = line.split("\t")
        if len(parts) == 2:
            states[parts[0].strip()] = parts[1].strip()
    return states


def static_props(target):
    with PROP_LOCK:
        hit = PROP_CACHE.get(target)
        if hit and time.time() - hit[0] < 300:
            return hit[1]
    script = (
        'echo "MODEL=$(getprop ro.product.model)"; echo "MFR=$(getprop ro.product.manufacturer)"; '
        'echo "ANDROID=$(getprop ro.build.version.release)"; echo "SDK=$(getprop ro.build.version.sdk)"; '
        'echo "DEVICE=$(getprop ro.product.device)"'
    )
    rc, out, _ = run_shell(target, script, timeout=8)
    props = parse_kv(out)
    with PROP_LOCK:
        PROP_CACHE[target] = (time.time(), props)
    return props


def get_status(target):
    t0 = time.time()
    states = device_listing()
    state = states.get(target, "offline")
    if state != "device":
        return {"connected": False, "state": state, "target": target}
    script = r"""
echo "WAKE=$(dumpsys power 2>/dev/null | grep -m1 -oE 'mWakefulness=[A-Za-z]+' | cut -d= -f2)"
echo "FOCUS=$(dumpsys window 2>/dev/null | grep -m1 mCurrentFocus)"
echo "UPTIME=$(cut -d' ' -f1 /proc/uptime)"
echo "HOME=$(cmd package resolve-activity --brief -c android.intent.category.HOME -a android.intent.action.MAIN 2>/dev/null | tail -n 1)"
V=$(cmd media_session volume --stream 3 --get 2>/dev/null)
echo "VOL=$(echo "$V" | grep -oE 'volume is [0-9]+' | awk '{print $3}')"
echo "VOL_MAX=$(echo "$V" | grep -oE '\.\.[0-9]+\]' | tr -d '.]')"
awk '/MemTotal/{t=$2}/MemAvailable/{a=$2}/SwapTotal/{st=$2}/SwapFree/{sf=$2}END{printf "MEM_TOTAL=%d\nMEM_AVAIL=%d\nSWAP_TOTAL=%d\nSWAP_FREE=%d\n",t/1024,a/1024,st/1024,sf/1024}' /proc/meminfo
df -k /data | awk 'NR==2 {printf "DISK_TOTAL=%d\nDISK_USED=%d\nDISK_AVAIL=%d\n",$2/1024,$3/1024,$4/1024}'
echo "TEMP=$(cat /sys/class/thermal/thermal_zone0/temp 2>/dev/null)"
"""
    rc, out, err = run_shell(target, script, timeout=14)
    d = parse_kv(out)
    props = static_props(target)
    info = {"connected": True, "state": "device", "target": target, **props}
    for k in ("wake", "uptime", "vol", "vol_max", "temp", "home"):
        info[k] = d.get(k, "")
    m = re.search(r"\s([\w.]+)/([\w.$]+)", d.get("focus", ""))
    info["focus_pkg"] = m.group(1) if m else ""
    info["focus_act"] = m.group(2) if m else ""
    info["wake"] = (d.get("wake") or "").lower()
    mt, ma = to_int(d.get("mem_total")), to_int(d.get("mem_avail"))
    info.update({
        "mem_total": mt, "mem_used": max(mt - ma, 0), "mem_avail": ma,
        "swap_total": to_int(d.get("swap_total")), "swap_used": max(to_int(d.get("swap_total")) - to_int(d.get("swap_free")), 0),
        "disk_total": to_int(d.get("disk_total")), "disk_used": to_int(d.get("disk_used")), "disk_avail": to_int(d.get("disk_avail")),
        "home_pkg": (d.get("home", "").split("/")[0]),
        "uptime": to_int(d.get("uptime")),
        "temp_c": round(to_int(d.get("temp"), -1) / 1000, 1) if d.get("temp") not in (None, "") and to_int(d.get("temp"), -1) > 0 else None,
        "latency_ms": int((time.time() - t0) * 1000),
    })
    return info


# --------------------------------------------------------------------------
# Makro / adım çalıştırıcı
# --------------------------------------------------------------------------
def key_script(name, count=1, long=False):
    code = KEYEVENTS.get(name) if isinstance(name, str) and name in KEYEVENTS else None
    if code is None:
        n = to_int(name, -1)
        if 0 < n < 400:
            code = n
    if code is None:
        raise ApiError("Bilinmeyen tuş")
    count = to_int(count, 1, 1, 30)
    flag = "--longpress " if long else ""
    return f"input keyevent {flag}" + " ".join([str(code)] * count)


TR_MAP = str.maketrans("çğıöşüÇĞİÖŞÜ", "cgiosuCGIOSU")


def send_text(target, text, enter=False):
    if not text:
        raise ApiError("Metin boş")
    if len(text) > 500:
        raise ApiError("Metin en fazla 500 karakter olabilir")
    warning = None
    if not text.isascii():
        rc, out, _ = run_shell(target, "pm list packages com.android.adbkeyboard", timeout=8)
        if "com.android.adbkeyboard" in out:
            b64 = base64.b64encode(text.encode("utf-8")).decode()
            script = ("ime enable com.android.adbkeyboard/.AdbIME >/dev/null 2>&1; "
                      "ime set com.android.adbkeyboard/.AdbIME >/dev/null 2>&1; "
                      f"am broadcast -a ADB_INPUT_B64 --es msg {shlex.quote(b64)}")
            rc, out, err = run_shell(target, script, timeout=10)
            if enter:
                run_shell(target, "input keyevent 66", timeout=5)
            return res_dict(rc, out, err)
        text = text.translate(TR_MAP)
        warning = "Türkçe karakterler ASCII'ye çevrildi. Tam destek için ADBKeyboard uygulamasını kurun."
        text = "".join(ch if ord(ch) < 128 else "?" for ch in text)
    escaped = text.replace("\\", "\\\\").replace("%", "\\%").replace(" ", "%s")
    script = f"input text {shlex.quote(escaped)}" + ("; input keyevent 66" if enter else "")
    rc, out, err = run_shell(target, script, timeout=10)
    r = res_dict(rc, out, err)
    if warning:
        r["warning"] = warning
    return r


def launch_script(pkg):
    pkg = validate_pkg(pkg)
    return (f"monkey -p {pkg} -c android.intent.category.LEANBACK_LAUNCHER 1 2>/dev/null | grep -q 'Events injected: 1' "
            f"|| monkey -p {pkg} -c android.intent.category.LAUNCHER 1 2>&1 | tail -n 2")


def system_action(target, action):
    if action == "trim_cache":
        rc, _, _ = run_shell(target, "pm trim-caches 9999999999", timeout=20)
        return {"ok": rc == 0, "output": "Önbellekler temizlendi."}
    if action == "ram_boost":
        rc, _, _ = run_shell(target, "am kill-all; pm trim-caches 9999999999", timeout=20)
        return {"ok": rc == 0, "output": "Arka plan uygulamaları kapatıldı, RAM rahatlatıldı."}
    if action == "sleep":
        rc, _, _ = run_shell(target, "input keyevent 223", timeout=6)
        return {"ok": rc == 0, "output": "Cihaz uyutuldu."}
    if action == "wakeup":
        rc, _, _ = run_shell(target, "input keyevent 224", timeout=6)
        return {"ok": rc == 0, "output": "Cihaz uyandırıldı."}
    if action == "reboot":
        rc, _, _ = run_adb(["reboot"], target=target, timeout=10)
        return {"ok": rc == 0, "output": "Cihaz yeniden başlatılıyor..."}
    if action == "recovery":
        rc, _, _ = run_adb(["reboot", "recovery"], target=target, timeout=10)
        return {"ok": rc == 0, "output": "Kurtarma moduna geçiliyor..."}
    if action == "bootloader":
        rc, _, _ = run_adb(["reboot", "bootloader"], target=target, timeout=10)
        return {"ok": rc == 0, "output": "Bootloader moduna geçiliyor..."}
    if action == "poweroff":
        rc, _, _ = run_shell(target, "reboot -p", timeout=10)
        return {"ok": rc == 0, "output": "Cihaz kapatılıyor..."}
    raise ApiError("Geçersiz sistem komutu")


def run_step(target, step, depth=0):
    t = step.get("type")
    if t == "key":
        rc, o, e = run_shell(target, key_script(step.get("key"), step.get("count", 1), bool(step.get("long"))), timeout=8)
    elif t == "text":
        return send_text(target, str(step.get("text", "")), bool(step.get("enter")))
    elif t == "shell":
        cmd = str(step.get("cmd", "")).strip()
        if not cmd:
            raise ApiError("Boş komut")
        rc, o, e = run_shell(target, cmd, timeout=25)
    elif t == "launch":
        rc, o, e = run_shell(target, launch_script(step.get("pkg")), timeout=10)
    elif t == "url":
        url = str(step.get("url", "")).strip()
        if not re.match(r"^https?://", url):
            raise ApiError("Geçerli bir http/https URL girin")
        rc, o, e = run_shell(target, f"am start -a android.intent.action.VIEW -d {shlex.quote(url)}", timeout=10)
    elif t == "wait":
        time.sleep(to_int(step.get("ms"), 500, 0, 30000) / 1000)
        return {"ok": True, "output": ""}
    elif t == "volume":
        rc, o, e = run_shell(target, f"cmd media_session volume --stream 3 --set {to_int(step.get('level'), 5, 0, 100)}", timeout=8)
    elif t == "system":
        return system_action(target, step.get("action", ""))
    elif t == "macro" and depth < 2:
        return run_macro(target, step.get("id"), depth + 1)
    else:
        raise ApiError("Bilinmeyen adım türü")
    return res_dict(rc, o, e)


def run_macro(target, macro_id=None, depth=0, steps=None, name=None):
    if steps is None:
        macro = next((m for m in load_config()["macros"] if m["id"] == macro_id), None)
        if not macro:
            raise ApiError("Makro bulunamadı", HTTPStatus.NOT_FOUND)
        steps, name = macro["steps"], macro["name"]
    deadline = time.time() + 120
    results, ok = [], True
    for step in steps[:60]:
        if time.time() > deadline:
            break
        try:
            r = run_step(target, step, depth)
        except ApiError as e:
            r = {"ok": False, "output": e.message}
        ok = ok and r.get("ok", True)
        results.append(r)
    log_activity(f"Makro çalıştı: {name or macro_id}", ok, "makro")
    return {"ok": ok, "output": f"{len(results)} adım çalıştırıldı", "results": results}


# --------------------------------------------------------------------------
# Arka plan: uyku zamanlayıcı, zamanlanmış görevler, watchdog
# --------------------------------------------------------------------------
SLEEP_TIMER = {"until": 0, "target": None, "action": "sleep"}
LAST_RUN = {}


def background_loop():
    last_watch = 0
    while True:
        time.sleep(5)
        try:
            now = time.time()
            if SLEEP_TIMER["until"] and now >= SLEEP_TIMER["until"]:
                t, act = SLEEP_TIMER["target"], SLEEP_TIMER["action"]
                SLEEP_TIMER["until"] = 0
                try:
                    system_action(t, act)
                    log_activity("Uyku zamanlayıcısı doldu", True, "zamanlayıcı")
                except ApiError:
                    pass
            lt = time.localtime(now)
            hhmm = time.strftime("%H:%M", lt)
            for s in list(load_config()["schedules"]):
                if not s.get("enabled", True) or s.get("time") != hhmm:
                    continue
                days = s.get("days") or list(range(7))
                if lt.tm_wday not in days:
                    continue
                key = f"{s['id']}-{time.strftime('%Y%m%d', lt)}-{hhmm}"
                if key in LAST_RUN:
                    continue
                LAST_RUN[key] = now
                if len(LAST_RUN) > 500:
                    for k in sorted(LAST_RUN, key=LAST_RUN.get)[:250]:
                        LAST_RUN.pop(k, None)
                threading.Thread(target=run_macro, args=(s.get("target") or load_config()["active"],),
                                 kwargs={"steps": s.get("steps", []), "name": s.get("name", "Zamanlanmış görev")},
                                 daemon=True).start()
            if now - last_watch >= 20:
                last_watch = now
                cfg = load_config()
                if cfg.get("watchdog", True):
                    states = device_listing()
                    targets = {cfg["active"]} | {d["target"] for d in cfg["devices"][:4]}
                    for t in targets:
                        if states.get(t) != "device" and re.match(r"^[\w.\-]+:\d+$", t):
                            run_adb(["connect", t], timeout=5)
        except Exception:
            pass


# --------------------------------------------------------------------------
# Kimlik doğrulama (isteğe bağlı PIN)
# --------------------------------------------------------------------------
SESSIONS = {}
LOGIN_FAILS = collections.defaultdict(list)


def hash_pin(pin, salt):
    return hashlib.pbkdf2_hmac("sha256", pin.encode(), bytes.fromhex(salt), 120_000).hex()


def pin_required():
    return bool(load_config().get("pin_hash"))


def session_ok(handler):
    if not pin_required():
        return True
    cookie = handler.headers.get("Cookie", "")
    m = re.search(r"mitv_auth=([A-Za-z0-9_\-]+)", cookie)
    return bool(m and SESSIONS.get(m.group(1), 0) > time.time())


# --------------------------------------------------------------------------
# Rota kaydı
# --------------------------------------------------------------------------
ROUTES = {}


def route(method, path, raw=False, public=False):
    def deco(fn):
        ROUTES[(method, path)] = (fn, raw, public)
        return fn
    return deco


class Ctx:
    def __init__(self, handler, parsed):
        self.h = handler
        self.qs = urllib.parse.parse_qs(parsed.query)
        self.path = parsed.path
        self._body = None

    def q(self, name, default=""):
        return self.qs.get(name, [default])[0]

    @property
    def body(self):
        if self._body is None:
            length = to_int(self.h.headers.get("Content-Length", "0"))
            raw = self.h.rfile.read(length) if 0 < length < 5_000_000 else b"{}"
            try:
                self._body = json.loads(raw.decode("utf-8") or "{}")
            except ValueError:
                raise ApiError("Geçersiz JSON")
            if not isinstance(self._body, dict):
                raise ApiError("Geçersiz istek gövdesi")
        return self._body

    @property
    def target(self):
        if self.h.command == "POST" and "target" in self.qs:
            return validate_target(self.q("target"))
        raw = self.q("target") if self.h.command == "GET" else self.body.get("target")
        return validate_target(raw or self.q("target") or load_config()["active"])


def read_upload(handler, limit):
    length = to_int(handler.headers.get("Content-Length", "0"))
    if length <= 0 or length > limit:
        raise ApiError(f"Geçersiz dosya boyutu (en fazla {limit // (1024 * 1024)} MB)")
    tmp = tempfile.NamedTemporaryFile(delete=False)
    remaining = length
    try:
        while remaining > 0:
            chunk = handler.rfile.read(min(1 << 20, remaining))
            if not chunk:
                break
            tmp.write(chunk)
            remaining -= len(chunk)
    finally:
        tmp.close()
    if remaining > 0:
        os.unlink(tmp.name)
        raise ApiError("Yükleme yarıda kesildi")
    return tmp.name


def send_file(handler, path, filename, ctype="application/octet-stream", inline=False, delete=False):
    try:
        size = os.path.getsize(path)
        ascii_name = re.sub(r"[^A-Za-z0-9._-]", "_", filename) or "dosya"
        disp = "inline" if inline else "attachment"
        handler.send_response(HTTPStatus.OK)
        handler.send_header("Content-Type", ctype)
        handler.send_header("Content-Length", str(size))
        handler.send_header("Content-Disposition",
                            f"{disp}; filename=\"{ascii_name}\"; filename*=UTF-8''{urllib.parse.quote(filename)}")
        handler.send_header("Cache-Control", "no-store")
        handler.end_headers()
        with open(path, "rb") as f:
            while True:
                chunk = f.read(1 << 20)
                if not chunk:
                    break
                handler.wfile.write(chunk)
    finally:
        if delete and os.path.exists(path):
            os.unlink(path)


def pull_to_temp(target, remote, timeout=900, suffix=""):
    tmp = tempfile.NamedTemporaryFile(delete=False, suffix=suffix)
    tmp.close()
    rc, out, err = run_adb(["pull", remote, tmp.name], target=target, timeout=timeout)
    if rc != 0:
        os.unlink(tmp.name)
        raise ApiError((err or out or "Dosya indirilemedi").strip(), HTTPStatus.BAD_GATEWAY)
    return tmp.name


# --------------------------------------------------------------------------
# Kimlik / panel yapılandırma uç noktaları
# --------------------------------------------------------------------------
@route("GET", "/api/auth/state", public=True)
def api_auth_state(c):
    return {"required": pin_required(), "ok": session_ok(c.h), "version": VERSION, "demo": DEMO, "adb": bool(ADB)}


@route("POST", "/api/auth/login", public=True)
def api_auth_login(c):
    cfg = load_config()
    ip = c.h.client_address[0]
    now = time.time()
    LOGIN_FAILS[ip] = [t for t in LOGIN_FAILS[ip] if now - t < 300]
    if len(LOGIN_FAILS[ip]) >= 8:
        raise ApiError("Çok fazla hatalı deneme. 5 dakika sonra tekrar deneyin.", HTTPStatus.TOO_MANY_REQUESTS)
    pin = str(c.body.get("pin", ""))
    if not cfg["pin_hash"] or hmac.compare_digest(hash_pin(pin, cfg["pin_salt"]), cfg["pin_hash"]):
        tok = secrets.token_urlsafe(32)
        SESSIONS[tok] = now + 30 * 86400
        c.h.extra_headers.append(("Set-Cookie", f"mitv_auth={tok}; Path=/; Max-Age={30 * 86400}; HttpOnly; SameSite=Strict"))
        return {"ok": True}
    LOGIN_FAILS[ip].append(now)
    raise ApiError("PIN yanlış", HTTPStatus.UNAUTHORIZED)


@route("POST", "/api/auth/set_pin")
def api_auth_set_pin(c):
    cfg = load_config()
    pin = str(c.body.get("pin", "")).strip()
    if pin and not re.match(r"^\d{4,12}$", pin):
        raise ApiError("PIN 4-12 haneli rakamlardan oluşmalı")
    with CONFIG_LOCK:
        if pin:
            salt = secrets.token_hex(16)
            cfg["pin_salt"], cfg["pin_hash"] = salt, hash_pin(pin, salt)
        else:
            cfg["pin_salt"] = cfg["pin_hash"] = ""
            SESSIONS.clear()
        save_config()
    if pin:
        tok = secrets.token_urlsafe(32)
        SESSIONS[tok] = time.time() + 30 * 86400
        c.h.extra_headers.append(("Set-Cookie", f"mitv_auth={tok}; Path=/; Max-Age={30 * 86400}; HttpOnly; SameSite=Strict"))
    log_activity("PIN koruması " + ("açıldı" if pin else "kapatıldı"))
    return {"ok": True, "required": bool(pin)}


@route("GET", "/api/config")
def api_config_get(c):
    cfg = load_config()
    return {k: cfg[k] for k in ("devices", "active", "aliases", "pinned", "removed", "watchdog")}


@route("POST", "/api/config")
def api_config_set(c):
    b = c.body
    cfg = load_config()
    with CONFIG_LOCK:
        if "devices" in b:
            devs = []
            for d in (b["devices"] or [])[:12]:
                devs.append({"name": str(d.get("name", ""))[:40] or "Cihaz", "target": validate_target(d.get("target"))})
            cfg["devices"] = devs or cfg["devices"]
        if "active" in b:
            cfg["active"] = validate_target(b["active"])
        if "aliases" in b and isinstance(b["aliases"], dict):
            cfg["aliases"] = {validate_pkg(k): str(v)[:40] for k, v in list(b["aliases"].items())[:500] if str(v).strip()}
        if "pinned" in b and isinstance(b["pinned"], list):
            cfg["pinned"] = [validate_pkg(p) for p in b["pinned"][:60]]
        if "watchdog" in b:
            cfg["watchdog"] = bool(b["watchdog"])
        save_config()
    return {"ok": True}


@route("GET", "/api/activity")
def api_activity(c):
    return {"items": list(ACTIVITY)[:150]}


@route("GET", "/api/host_info")
def api_host_info(c):
    lan_ip = "127.0.0.1"
    host = c.target.split(":")[0]
    for probe in (host, "8.8.8.8"):
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.connect((probe, 5555))
            lan_ip = s.getsockname()[0]
            s.close()
            if lan_ip != "127.0.0.1":
                break
        except OSError:
            pass
    port = os.environ.get("MITV_PANEL_PORT", "8765")
    return {
        "lan_ip": lan_ip,
        "port": port,
        "lan_url": f"http://{lan_ip}:{port}",
        "version": VERSION,
        "app_name": APP_NAME,
        "author": AUTHOR,
        "site_url": SITE_URL,
        "repo_url": REPO_URL,
        "adb": " ".join(ADB) if ADB else None,
        "demo": DEMO,
    }


def _ver_tuple(v: str):
    parts = [int(x) for x in re.findall(r"\d+", v or "0")]
    return tuple(parts) if parts else (0,)


@route("GET", "/api/update_check")
def api_update_check(c):
    force = c.qs.get("force", ["0"])[0] == "1"
    now = time.time()
    if not force and _UPDATE_CACHE["data"] and now - _UPDATE_CACHE["ts"] < 1800:
        return _UPDATE_CACHE["data"]

    latest = None
    release_url = REPO_URL
    status = "unavailable"
    if not DEMO:
        try:
            req = urllib.request.Request(
                f"https://api.github.com/repos/{REPO_SLUG}/releases/latest",
                headers={"User-Agent": f"{APP_NAME}/{VERSION}", "Accept": "application/vnd.github+json"},
            )
            with urllib.request.urlopen(req, timeout=4) as resp:
                rel = json.loads(resp.read().decode("utf-8"))
                tag = (rel.get("tag_name") or "").lstrip("vV").strip()
                if tag:
                    latest = tag
                    release_url = rel.get("html_url") or REPO_URL
        except Exception:
            try:
                req = urllib.request.Request(
                    f"https://raw.githubusercontent.com/{REPO_SLUG}/main/VERSION",
                    headers={"User-Agent": f"{APP_NAME}/{VERSION}"},
                )
                with urllib.request.urlopen(req, timeout=4) as resp:
                    raw_v = resp.read().decode("utf-8").strip().lstrip("vV")
                    if raw_v and re.match(r"^\d+(\.\d+)*$", raw_v):
                        latest = raw_v
            except Exception:
                pass

    if latest:
        status = "update_available" if _ver_tuple(latest) > _ver_tuple(VERSION) else "up_to_date"

    res = {
        "current": VERSION,
        "latest": latest,
        "status": status,
        "repo_url": REPO_URL,
        "release_url": release_url,
        "checked_at": int(now),
    }
    _UPDATE_CACHE["ts"] = now
    _UPDATE_CACHE["data"] = res
    return res


# --------------------------------------------------------------------------
# Bağlantı / durum
# --------------------------------------------------------------------------
@route("POST", "/api/connect")
def api_connect(c):
    action = c.body.get("action", "connect")
    t = c.target
    if action == "disconnect":
        rc, o, e = run_adb(["disconnect", t], timeout=8)
    elif action == "tcpip":
        rc, o, e = run_adb(["tcpip", "5555"], target=t, timeout=10)
    elif action == "pair":
        code = str(c.body.get("code", "")).strip()
        if not re.match(r"^\d{6}$", code):
            raise ApiError("Eşleştirme kodu 6 haneli olmalı")
        rc, o, e = run_adb(["pair", t, code], timeout=15)
    elif action == "kill_server":
        run_adb(["kill-server"], timeout=8)
        rc, o, e = run_adb(["start-server"], timeout=15)
    else:
        rc, o, e = run_adb(["connect", t], timeout=10)
    r = res_dict(rc, o, e)
    r["ok"] = r["ok"] and not re.search(r"(failed|cannot|unable|refused)", r["output"], re.I)
    log_activity(f"ADB {action}: {t} — {r['output'][:80]}", r["ok"], "bağlantı")
    return r


@route("GET", "/api/status")
def api_status(c):
    return get_status(c.target)


@route("GET", "/api/sysinfo")
def api_sysinfo(c):
    t = c.target
    script = r"""
for p in ro.product.model ro.product.manufacturer ro.product.brand ro.product.device ro.build.version.release ro.build.version.sdk ro.build.version.security_patch ro.build.fingerprint ro.build.display.id ro.product.cpu.abi ro.boot.hardware ro.hardware ro.build.type ro.build.date persist.sys.timezone ro.product.locale persist.sys.locale ro.serialno ro.boot.serialno ro.boot.verifiedbootstate ro.boot.flash.locked; do echo "P_$p=$(getprop $p)"; done
echo "KERNEL=$(uname -sr)"
echo "CORES=$(grep -c ^processor /proc/cpuinfo)"
echo "CPU=$(grep -m1 -E 'Hardware|model name' /proc/cpuinfo | cut -d: -f2)"
echo "DATE=$(date '+%Y-%m-%d %H:%M:%S')"
echo "WLAN_IP=$(ip -f inet addr show wlan0 2>/dev/null | grep -oE 'inet [0-9.]+' | cut -d' ' -f2)"
echo "ETH_IP=$(ip -f inet addr show eth0 2>/dev/null | grep -oE 'inet [0-9.]+' | cut -d' ' -f2)"
echo "WLAN_MAC=$(cat /sys/class/net/wlan0/address 2>/dev/null)"
echo "ETH_MAC=$(cat /sys/class/net/eth0/address 2>/dev/null)"
echo "WIFI=$(dumpsys wifi 2>/dev/null | grep -m1 'mWifiInfo')"
echo "DISPLAY=$(dumpsys display 2>/dev/null | grep -oE 'fps=[0-9.]+' | head -n 1)"
echo "WM_SIZE=$(wm size 2>/dev/null | tr '\n' ' ')"
echo "WM_DENSITY=$(wm density 2>/dev/null | tr '\n' ' ')"
echo "NIGHT=$(cmd uimode night 2>/dev/null | head -n 1)"
echo "WEBVIEW=$(dumpsys webviewupdate 2>/dev/null | grep -m1 'Current WebView package')"
echo "GMS=$(dumpsys package com.google.android.gms 2>/dev/null | grep -m1 versionName)"
echo "DNS_MODE=$(settings get global private_dns_mode)"
echo "DNS_SPEC=$(settings get global private_dns_specifier)"
echo "PROXY=$(settings get global http_proxy)"
echo "ADB_TCP=$(getprop service.adb.tcp.port)"
echo "INSTALLED_USER=$(pm list packages -3 2>/dev/null | wc -l)"
echo "INSTALLED_ALL=$(pm list packages 2>/dev/null | wc -l)"
"""
    rc, out, err = run_shell(t, script, timeout=25)
    d = parse_kv(out)
    wifi = d.get("wifi", "")

    def wf(pat):
        m = re.search(pat, wifi)
        return m.group(1).strip() if m else ""

    p = lambda k: d.get("p_" + k, "")
    d_out = {
        "model": p("ro.product.model"), "manufacturer": p("ro.product.manufacturer"), "brand": p("ro.product.brand"),
        "device": p("ro.product.device"), "android": p("ro.build.version.release"), "sdk": p("ro.build.version.sdk"),
        "patch": p("ro.build.version.security_patch"), "fingerprint": p("ro.build.fingerprint"),
        "build": p("ro.build.display.id"), "abi": p("ro.product.cpu.abi"), "hardware": p("ro.hardware") or p("ro.boot.hardware"),
        "build_type": p("ro.build.type"), "timezone": p("persist.sys.timezone"),
        "locale": p("persist.sys.locale") or p("ro.product.locale"), "serial": p("ro.serialno") or p("ro.boot.serialno"),
        "verified_boot": p("ro.boot.verifiedbootstate"), "bootloader_locked": p("ro.boot.flash.locked"),
        "kernel": d.get("kernel", ""), "cores": d.get("cores", ""), "cpu": d.get("cpu", ""), "date": d.get("date", ""),
        "wlan_ip": d.get("wlan_ip", ""), "eth_ip": d.get("eth_ip", ""), "wlan_mac": d.get("wlan_mac", ""), "eth_mac": d.get("eth_mac", ""),
        "ssid": wf(r"SSID:\s*([^,]+)").strip('"'), "rssi": wf(r"RSSI:\s*(-?\d+)"), "link_speed": wf(r"Link speed:\s*(\d+)"),
        "freq": wf(r"Frequency:\s*(\d+)"), "refresh": d.get("display", "").replace("fps=", ""),
        "wm_size": d.get("wm_size", ""), "wm_density": d.get("wm_density", ""), "night": d.get("night", ""),
        "webview": d.get("webview", ""), "gms": d.get("gms", "").replace("versionName=", ""),
        "dns_mode": d.get("dns_mode", ""), "dns_spec": d.get("dns_spec", ""), "proxy": d.get("proxy", ""),
        "adb_tcp": d.get("adb_tcp", ""), "apps_user": to_int(d.get("installed_user")), "apps_all": to_int(d.get("installed_all")),
    }
    return d_out


@route("GET", "/api/perf")
def api_perf(c):
    script = r"""
echo "CPU=$(head -n1 /proc/stat)"
echo "LOAD=$(cut -d' ' -f1-3 /proc/loadavg)"
grep -E '^(MemTotal|MemAvailable|SwapTotal|SwapFree):' /proc/meminfo | tr -s ' ' | sed 's/: /=/;s/ kB//'
for z in /sys/class/thermal/thermal_zone*; do echo "TEMP=$(cat $z/type 2>/dev/null):$(cat $z/temp 2>/dev/null)"; done
awk -F'[: ]+' '/wlan0|eth0/ {rx+=$3; tx+=$11} END {printf "NET_RX=%d\nNET_TX=%d\n", rx, tx}' /proc/net/dev
echo "FREQ=$(cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq 2>/dev/null)"
"""
    rc, out, err = run_shell(c.target, script, timeout=10)
    if rc != 0 and not out:
        raise ApiError(err.strip() or "Ölçüm alınamadı", HTTPStatus.BAD_GATEWAY)
    cpu_total = cpu_idle = 0
    temps, kv = [], {}
    for line in out.splitlines():
        if line.startswith("CPU=cpu"):
            nums = [int(x) for x in line.split("=", 1)[1].split()[1:] if x.isdigit()]
            if len(nums) >= 5:
                cpu_total, cpu_idle = sum(nums[:8]), nums[3] + nums[4]
        elif line.startswith("TEMP="):
            name, _, val = line[5:].partition(":")
            v = to_int(val, -1)
            if v > 0:
                temps.append({"name": name or "zone", "c": round(v / 1000 if v > 1000 else v, 1)})
        elif "=" in line:
            k, v = line.split("=", 1)
            kv[k.strip()] = v.strip()
    mt, ma = to_int(kv.get("MemTotal")) // 1024, to_int(kv.get("MemAvailable")) // 1024
    return {
        "ts": time.time(), "cpu_total": cpu_total, "cpu_idle": cpu_idle, "load": kv.get("LOAD", ""),
        "mem_total": mt, "mem_used": max(mt - ma, 0),
        "swap_total": to_int(kv.get("SwapTotal")) // 1024, "swap_used": max(to_int(kv.get("SwapTotal")) - to_int(kv.get("SwapFree")), 0) // 1024,
        "temps": temps, "net_rx": to_int(kv.get("NET_RX")), "net_tx": to_int(kv.get("NET_TX")),
        "freq_mhz": to_int(kv.get("FREQ")) // 1000,
    }


@route("GET", "/api/processes")
def api_processes(c):
    rc, out, err = run_shell(c.target, "ps -A -o PID,RSS,NAME 2>/dev/null || ps", timeout=12)
    items = []
    for line in out.splitlines()[1:]:
        parts = line.split(None, 2)
        if len(parts) == 3 and parts[0].isdigit() and parts[1].isdigit():
            name = parts[2].strip()
            if "." in name and not name.startswith("["):
                items.append({"pid": int(parts[0]), "rss_mb": round(int(parts[1]) / 1024, 1), "name": name.split(":")[0], "proc": name})
    merged = {}
    for it in items:
        m = merged.setdefault(it["name"], {"name": it["name"], "rss_mb": 0, "pids": []})
        m["rss_mb"] = round(m["rss_mb"] + it["rss_mb"], 1)
        m["pids"].append(it["pid"])
    return {"items": sorted(merged.values(), key=lambda x: -x["rss_mb"])[:60]}


# --------------------------------------------------------------------------
# Kumanda / giriş
# --------------------------------------------------------------------------
@route("POST", "/api/key")
def api_key(c):
    b = c.body
    key = b.get("key", "")
    if b.get("code") is not None:
        key = b["code"]
    rc, o, e = run_shell(c.target, key_script(key, b.get("count", 1), bool(b.get("long"))), timeout=8)
    return res_dict(rc, o, e)


@route("POST", "/api/text")
def api_text(c):
    return send_text(c.target, str(c.body.get("text", "")), bool(c.body.get("enter")))


@route("POST", "/api/tap")
def api_tap(c):
    b = c.body
    if b.get("x2") is not None:
        cmd = f"input swipe {to_int(b.get('x'), 0, 0, 9999)} {to_int(b.get('y'), 0, 0, 9999)} {to_int(b.get('x2'), 0, 0, 9999)} {to_int(b.get('y2'), 0, 0, 9999)} {to_int(b.get('ms'), 250, 50, 3000)}"
    else:
        cmd = f"input tap {to_int(b.get('x'), 0, 0, 9999)} {to_int(b.get('y'), 0, 0, 9999)}"
    rc, o, e = run_shell(c.target, cmd, timeout=8)
    return res_dict(rc, o, e)


@route("POST", "/api/open_url")
def api_open_url(c):
    return run_step(c.target, {"type": "url", "url": c.body.get("url", "")})


@route("POST", "/api/volume")
def api_volume(c):
    stream = to_int(c.body.get("stream"), 3, 0, 10)
    level = to_int(c.body.get("level"), 5, 0, 100)
    rc, o, e = run_shell(c.target, f"cmd media_session volume --stream {stream} --set {level}", timeout=8)
    return res_dict(rc, o, e)


@route("GET", "/api/audio")
def api_audio(c):
    script = "".join(
        f'V=$(cmd media_session volume --stream {s} --get 2>/dev/null); echo "S{s}=$(echo "$V" | grep -oE \'volume is [0-9]+\' | awk \'{{print $3}}\'):$(echo "$V" | grep -oE \'\\.\\.[0-9]+\\]\' | tr -d \'.]\')"; '
        for s in (3, 4, 2, 5, 1))
    rc, out, _ = run_shell(c.target, script, timeout=12)
    d = parse_kv(out)
    names = {"3": "Medya", "4": "Alarm", "2": "Zil", "5": "Bildirim", "1": "Sistem"}
    items = []
    for s, n in names.items():
        cur, _, mx = d.get(f"s{s}", ":").partition(":")
        items.append({"stream": int(s), "name": n, "level": to_int(cur), "max": to_int(mx, 15)})
    return {"streams": items}


@route("GET", "/api/now_playing")
def api_now_playing(c):
    rc, out, _ = run_shell(c.target, "dumpsys media_session 2>/dev/null | grep -E '^\\s+(package=|state=PlaybackState|metadata:)'", timeout=10)
    sessions, cur = [], None
    for line in out.splitlines():
        s = line.strip()
        if s.startswith("package="):
            cur = {"package": s[8:], "state": 0, "title": "", "subtitle": ""}
            sessions.append(cur)
        elif cur is not None and s.startswith("state=PlaybackState"):
            m = re.search(r"state=(\d+)", s[10:])
            cur["state"] = int(m.group(1)) if m else 0
            pos = re.search(r"position=(\d+)", s)
            cur["position"] = int(pos.group(1)) if pos else 0
        elif cur is not None and s.startswith("metadata:"):
            m = re.search(r"description=(.*)$", s)
            if m and m.group(1).strip() != "null":
                parts = [x.strip() for x in m.group(1).split(", ") if x.strip() and x.strip() != "null"]
                cur["title"] = parts[0] if parts else ""
                cur["subtitle"] = parts[1] if len(parts) > 1 else ""
    names = {0: "none", 1: "stopped", 2: "paused", 3: "playing", 6: "buffering", 4: "ff", 5: "rw"}
    for s in sessions:
        s["state_name"] = names.get(s["state"], "other")
    active = next((s for s in sessions if s["state"] in (3, 6)), None) or next((s for s in sessions if s["state"] == 2), None)
    return {"active": active, "sessions": sessions}


# --------------------------------------------------------------------------
# Ekran
# --------------------------------------------------------------------------
@route("GET", "/api/screenshot", raw=True)
def api_screenshot(c):
    rc, out, err = run_adb(["exec-out", "screencap", "-p"], target=c.target, timeout=15, binary=True)
    if rc != 0 or not out.startswith(b"\x89PNG"):
        raise ApiError("Ekran görüntüsü alınamadı", HTTPStatus.BAD_GATEWAY)
    h = c.h
    h.send_response(HTTPStatus.OK)
    h.send_header("Content-Type", "image/png")
    h.send_header("Content-Length", str(len(out)))
    h.send_header("Cache-Control", "no-store")
    h.end_headers()
    h.wfile.write(out)


@route("GET", "/api/stream.mjpeg", raw=True)
def api_stream_mjpeg(c):
    h = c.h
    h.send_response(HTTPStatus.OK)
    h.send_header("Content-Type", "multipart/x-mixed-replace; boundary=frame")
    h.send_header("Cache-Control", "no-store")
    h.end_headers()
    deadline = time.time() + 120
    while time.time() < deadline:
        rc, out, _ = run_adb(["exec-out", "screencap", "-p"], target=c.target, timeout=10, binary=True)
        if rc != 0 or not out.startswith(b"\x89PNG"):
            time.sleep(0.5)
            continue
        try:
            header = (
                b"--frame\r\n"
                b"Content-Type: image/png\r\n"
                + f"Content-Length: {len(out)}\r\n\r\n".encode("ascii")
            )
            h.wfile.write(header + out + b"\r\n")
            h.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            break
        time.sleep(0.25)


@route("GET", "/api/webhook_key")
def api_webhook_key_get(c):
    cfg = load_config()
    key = cfg.get("webhook_key")
    if not key:
        key = secrets.token_urlsafe(18)
        cfg["webhook_key"] = key
        save_config(cfg)
    return {"key": key}


@route("POST", "/api/webhook_key")
def api_webhook_key_regen(c):
    cfg = load_config()
    key = secrets.token_urlsafe(18)
    cfg["webhook_key"] = key
    save_config(cfg)
    return {"key": key}


@route("GET", "/api/webhook", public=True)
def api_webhook(c):
    cfg = load_config()
    expected = cfg.get("webhook_key", "")
    provided = c.qs.get("key", [""])[0]
    if not expected or not provided or not hmac.compare_digest(expected, provided):
        raise ApiError("Geçersiz webhook anahtarı", HTTPStatus.UNAUTHORIZED)
    cmd = c.qs.get("cmd", [""])[0]
    val = c.qs.get("val", [""])[0]
    target = c.target
    if cmd == "key":
        code = KEYEVENTS.get(val)
        if code is None:
            raise ApiError("Bilinmeyen tuş")
        run_shell(target, f"input keyevent {code}", timeout=6)
        return {"ok": True, "cmd": cmd, "val": val}
    if cmd == "macro":
        res = run_macro(target, macro_id=val)
        return {"ok": True, "cmd": cmd, "val": val, "result": res}
    if cmd == "app":
        pkg = validate_pkg(val)
        run_shell(target, f"monkey -p {pkg} -c android.intent.category.LEANBACK_LAUNCHER 1 2>/dev/null || monkey -p {pkg} -c android.intent.category.LAUNCHER 1", timeout=10)
        return {"ok": True, "cmd": cmd, "val": val}
    if cmd == "url":
        if not re.match(r"^https?://", val):
            raise ApiError("Geçerli http/https URL girin")
        run_shell(target, f"am start -a android.intent.action.VIEW -d {shlex.quote(val)}", timeout=8)
        return {"ok": True, "cmd": cmd, "val": val}
    raise ApiError("Bilinmeyen webhook komutu")


@route("GET", "/api/adbkeyboard_status")
def api_adbkeyboard_status(c):
    if DEMO:
        return {"installed": True}
    rc, out, _ = run_shell(c.target, "pm list packages com.android.adbkeyboard", timeout=8)
    return {"installed": "com.android.adbkeyboard" in out}


@route("POST", "/api/install_adbkeyboard")
def api_install_adbkeyboard(c):
    if DEMO:
        return {"ok": True, "output": "Demo modunda ADBKeyboard simüle edildi."}
    url = "https://github.com/senzhk/ADBKeyBoard/raw/master/ADBKeyboard.apk"
    with tempfile.NamedTemporaryFile(suffix=".apk", delete=False) as tmp:
        tmp_path = tmp.name
    try:
        req = urllib.request.Request(url, headers={"User-Agent": f"{APP_NAME}/{VERSION}"})
        with urllib.request.urlopen(req, timeout=25) as resp:
            Path(tmp_path).write_bytes(resp.read())
        rc, out, err = run_adb(["install", "-r", tmp_path], target=c.target, timeout=60)
        if rc != 0:
            raise ApiError((err or out or "Kurulum başarısız").strip(), HTTPStatus.BAD_GATEWAY)
        run_shell(c.target, "ime enable com.android.adbkeyboard/.AdbIME; ime set com.android.adbkeyboard/.AdbIME", timeout=8)
        return {"ok": True, "output": "ADBKeyboard kuruldu ve aktif edildi."}
    finally:
        if os.path.exists(tmp_path):
            os.unlink(tmp_path)


RECORD = {"state": "idle", "path": None, "started": 0, "seconds": 0, "error": "", "target": None}
RECORD_LOCK = threading.Lock()


def record_worker(target, seconds, bitrate):
    remote = "/sdcard/mitv-panel-rec.mp4"
    try:
        run_shell(target, f"rm -f {remote}", timeout=5)
        rc, o, e = run_shell(target, f"screenrecord --time-limit {seconds} --bit-rate {bitrate} {remote}", timeout=seconds + 25)
        RECORD["state"] = "pulling"
        local = str(DATA_DIR / "recording.mp4")
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        rc, o, e = run_adb(["pull", remote, local], target=target, timeout=300)
        run_shell(target, f"rm -f {remote}", timeout=5)
        if rc != 0:
            raise RuntimeError((e or o or "Kayıt çekilemedi").strip())
        RECORD.update(state="done", path=local)
        log_activity("Ekran kaydı tamamlandı", True, "kayıt")
    except Exception as ex:
        RECORD.update(state="error", error=str(ex))
        log_activity(f"Ekran kaydı başarısız: {ex}", False, "kayıt")


@route("POST", "/api/record/start")
def api_record_start(c):
    seconds = to_int(c.body.get("seconds"), 30, 3, 180)
    bitrate = to_int(c.body.get("mbps"), 8, 1, 20) * 1_000_000
    with RECORD_LOCK:
        if RECORD["state"] in ("recording", "pulling"):
            raise ApiError("Zaten bir kayıt sürüyor")
        RECORD.update(state="recording", started=time.time(), seconds=seconds, error="", path=None, target=c.target)
    threading.Thread(target=record_worker, args=(c.target, seconds, bitrate), daemon=True).start()
    return {"ok": True, "seconds": seconds}


@route("POST", "/api/record/stop")
def api_record_stop(c):
    run_shell(c.target, "pkill -2 screenrecord", timeout=6)
    return {"ok": True}


@route("GET", "/api/record/status")
def api_record_status(c):
    r = {k: RECORD[k] for k in ("state", "started", "seconds", "error")}
    r["elapsed"] = int(time.time() - RECORD["started"]) if RECORD["state"] == "recording" else 0
    return r


@route("GET", "/api/record/download", raw=True)
def api_record_download(c):
    if RECORD["state"] != "done" or not RECORD["path"] or not os.path.exists(RECORD["path"]):
        raise ApiError("İndirilecek kayıt yok", HTTPStatus.NOT_FOUND)
    send_file(c.h, RECORD["path"], time.strftime("mitv-kayit-%Y%m%d-%H%M%S.mp4"), "video/mp4")


@route("POST", "/api/display")
def api_display(c):
    b, t = c.body, c.target
    action = b.get("action", "")
    if action == "night":
        mode = b.get("mode", "yes")
        if mode not in ("yes", "no", "auto"):
            raise ApiError("Geçersiz mod")
        cmd = f"cmd uimode night {mode}"
    elif action == "size":
        w, h = to_int(b.get("w"), 0, 0, 8000), to_int(b.get("h"), 0, 0, 8000)
        if w < 480 or h < 270:
            raise ApiError("Geçersiz çözünürlük")
        cmd = f"wm size {w}x{h}" + (f"; wm density {to_int(b.get('dpi'), 0, 80, 800)}" if b.get("dpi") else "")
    elif action == "density":
        cmd = f"wm density {to_int(b.get('dpi'), 320, 80, 800)}"
    elif action == "overscan":
        l, tp, r, bt = (to_int(b.get(k), 0, -200, 200) for k in ("l", "t", "r", "b"))
        cmd = f"wm overscan {l},{tp},{r},{bt}"
    elif action == "reset":
        cmd = "wm size reset; wm density reset; wm overscan reset"
    else:
        raise ApiError("Geçersiz görüntü komutu")
    rc, o, e = run_shell(t, cmd, timeout=10)
    log_activity(f"Görüntü: {action}", rc == 0)
    return res_dict(rc, o, e)


@route("POST", "/api/screensaver")
def api_screensaver(c):
    action = c.body.get("action", "start")
    if action == "start":
        cmd = "am start -n com.android.systemui/.Somnambulator || service call dreams 1"
    elif action == "stop":
        cmd = "service call dreams 2; input keyevent 4"
    else:
        raise ApiError("Geçersiz ekran koruyucu komutu")
    rc, o, e = run_shell(c.target, cmd, timeout=10)
    return res_dict(rc, o, e)


# --------------------------------------------------------------------------
# Ayarlar (genel tablo)
# --------------------------------------------------------------------------
@route("GET", "/api/settings_state")
def api_settings_state(c):
    script = "; ".join(f'echo "{k}=$(settings get {ns} {name})"' for k, (ns, name, _, _) in SETTINGS.items())
    rc, out, _ = run_shell(c.target, script, timeout=15)
    d = parse_kv(out)
    return {k: (v if v != "null" else "") for k, v in d.items()}


@route("POST", "/api/setting")
def api_setting(c):
    key = c.body.get("key")
    if key not in SETTINGS:
        raise ApiError("Bilinmeyen ayar")
    ns, name, kind, opts = SETTINGS[key]
    val = c.body.get("value")
    if kind == "bool":
        val = "1" if val in (True, 1, "1", "true") else "0"
    elif kind == "int":
        val = str(to_int(val, 0, 0, 2147483647))
    elif kind == "float":
        try:
            val = str(round(float(val), 2))
        except (TypeError, ValueError):
            raise ApiError("Geçersiz sayı")
        if not (0 <= float(val) <= 240):
            raise ApiError("Değer aralık dışı")
    elif kind == "enum":
        val = str(val)
        if val not in opts:
            raise ApiError("Geçersiz seçenek")
    rc, o, e = run_shell(c.target, f"settings put {ns} {name} {val}", timeout=8)
    return res_dict(rc, o, e)


@route("POST", "/api/tweaks")
def api_tweaks(c):
    """Eski sürüm uyumluluğu: toplu ayar uygulama."""
    b = c.body
    cmds = []
    if b.get("anim_scale") is not None:
        v = round(float(to_int(float(b["anim_scale"]) * 100, 100, 0, 1000)) / 100, 2)
        cmds += [f"settings put global {n} {v}" for n in ("window_animation_scale", "transition_animation_scale", "animator_duration_scale")]
    for key, field in (("stay_on", "stay_on_while_plugged_in"), ):
        if b.get(key) is not None:
            cmds.append(f"settings put global {field} {to_int(b[key], 0, 0, 7)}")
    if b.get("screen_timeout") is not None:
        cmds.append(f"settings put system screen_off_timeout {to_int(b['screen_timeout'], 300000, 0, 2147483647)}")
    if b.get("font_scale") is not None:
        cmds.append(f"settings put system font_scale {round(float(b['font_scale']), 2)}")
    if not cmds:
        raise ApiError("Uygulanacak ayar yok")
    rc, o, e = run_shell(c.target, "; ".join(cmds), timeout=12)
    return res_dict(rc, o, e)


@route("POST", "/api/open_setting")
def api_open_setting(c):
    act = OPEN_SETTINGS.get(c.body.get("setting", ""))
    if not act:
        raise ApiError("Bilinmeyen ayar")
    rc, o, e = run_shell(c.target, f"am start -a {act}", timeout=10)
    return res_dict(rc, o, e)


@route("POST", "/api/dns")
def api_dns(c):
    mode, spec = c.body.get("mode", "off"), (c.body.get("specifier") or "").strip()
    if mode == "hostname" and spec:
        cmd = f"settings put global private_dns_mode hostname; settings put global private_dns_specifier {shlex.quote(validate_host(spec))}"
    elif mode in ("off", "opportunistic"):
        cmd = f"settings put global private_dns_mode {mode}"
    else:
        raise ApiError("Geçersiz DNS ayarı")
    rc, o, e = run_shell(c.target, cmd, timeout=8)
    log_activity(f"DNS: {mode} {spec}", rc == 0)
    return res_dict(rc, o, e)


@route("POST", "/api/proxy")
def api_proxy(c):
    host, port = (c.body.get("host") or "").strip(), to_int(c.body.get("port"), 0, 0, 65535)
    if not host:
        cmd = "settings put global http_proxy :0"
    else:
        cmd = f"settings put global http_proxy {shlex.quote(validate_host(host) + ':' + str(port))}"
    rc, o, e = run_shell(c.target, cmd, timeout=8)
    return res_dict(rc, o, e)


@route("POST", "/api/timezone")
def api_timezone(c):
    tz = (c.body.get("tz") or "").strip()
    if not re.match(r"^[A-Za-z_]+(/[A-Za-z_+\-0-9]+){0,2}$", tz):
        raise ApiError("Geçersiz saat dilimi (ör: Europe/Istanbul)")
    rc, o, e = run_shell(c.target, f"settings put global auto_time_zone 0; cmd alarm set-timezone {tz} 2>/dev/null || service call alarm 3 s16 {tz}", timeout=10)
    return res_dict(rc, o, e)


@route("GET", "/api/hdmi_cec")
def api_cec_get(c):
    script = "; ".join(f'echo "{k}=$(settings get global {SETTINGS[k][1]})"' for k in ("cec_enabled", "cec_auto_off", "cec_auto_wake", "cec_vol"))
    rc, out, _ = run_shell(c.target, script, timeout=8)
    d = parse_kv(out)
    return {k[4:]: v == "1" for k, v in d.items()}


@route("POST", "/api/hdmi_cec")
def api_cec_set(c):
    b = c.body
    if b.get("action") == "onetouchplay":
        rc, o, e = run_shell(c.target, "cmd hdmi_control onetouchplay 2>&1", timeout=10)
        return res_dict(rc, o, e)
    cmds = []
    for k in ("enabled", "auto_off", "auto_wake", "vol"):
        alias = "vol_ctrl" if k == "vol" else k
        if k in b or alias in b:
            cmds.append(f"settings put global {SETTINGS['cec_' + k][1]} {'1' if (b.get(k) if k in b else b.get(alias)) else '0'}")
    if not cmds:
        raise ApiError("Ayar yok")
    rc, o, e = run_shell(c.target, "; ".join(cmds), timeout=8)
    return res_dict(rc, o, e)


@route("GET", "/api/bluetooth")
def api_bluetooth(c):
    rc, out, err = run_shell(c.target, "dumpsys bluetooth_manager 2>/dev/null | grep -iE 'enabled:|state:|name:|address:|Bonded devices|Battery|connected' | head -n 60", timeout=12)
    state = "bilinmiyor"
    low = out.lower()
    if re.search(r"enabled:\s*true|state:\s*on", low):
        state = "açık"
    elif re.search(r"enabled:\s*false|state:\s*off", low):
        state = "kapalı"
    devices = []
    for m in re.finditer(r"([0-9A-F]{2}(?::[0-9A-F]{2}){5})\s*(?:\[[^\]]*\])?\s*(.*)", out, re.I):
        name = m.group(2).strip()
        if not any(d["address"] == m.group(1) for d in devices):
            devices.append({"address": m.group(1), "name": name})
    batt = re.findall(r"[Bb]attery[^\n0-9]*(\d{1,3})", out)
    return {"state": state, "devices": devices[:12], "battery": batt[:3], "raw": out.strip() or err.strip() or "Bluetooth bilgisi alınamadı"}


@route("POST", "/api/bluetooth")
def api_bluetooth_set(c):
    mode = "enable" if c.body.get("enabled") else "disable"
    rc, o, e = run_shell(c.target, f"svc bluetooth {mode}", timeout=8)
    return res_dict(rc, o, e)


@route("POST", "/api/wifi")
def api_wifi_set(c):
    mode = "enable" if c.body.get("enabled") else "disable"
    rc, o, e = run_shell(c.target, f"svc wifi {mode}", timeout=8)
    return res_dict(rc, o, e)


@route("GET", "/api/net_test")
def api_net_test(c):
    host = validate_host(c.q("host", "1.1.1.1"))
    count = to_int(c.q("count", "4"), 4, 1, 10)
    rc, out, err = run_shell(c.target, f"ping -c {count} -W 2 {host} 2>&1 | tail -n 4", timeout=count * 3 + 6)
    m = re.search(r"(\d+)% packet loss", out)
    avg = re.search(r"= [\d.]+/([\d.]+)/", out)
    return {"ok": rc == 0, "output": out.strip() or err.strip(), "loss": int(m.group(1)) if m else None, "avg_ms": float(avg.group(1)) if avg else None}


@route("GET", "/api/scan_network")
def api_scan_network(c):
    ip = c.q("base") or ""
    if not ip:
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.connect(("8.8.8.8", 80))
            ip = s.getsockname()[0]
            s.close()
        except OSError:
            raise ApiError("Yerel ağ adresi bulunamadı")
    try:
        net = ipaddress.ip_network(ip + "/24", strict=False)
    except ValueError:
        raise ApiError("Geçersiz ağ adresi")
    found = []

    def probe(host):
        try:
            with socket.create_connection((str(host), 5555), timeout=0.5):
                found.append(str(host))
        except OSError:
            pass

    with ThreadPoolExecutor(64) as ex:
        list(ex.map(probe, net.hosts()))
    return {"net": str(net), "devices": sorted(found, key=lambda x: tuple(int(p) for p in x.split(".")))}


# --------------------------------------------------------------------------
# Uygulamalar
# --------------------------------------------------------------------------
@route("GET", "/api/apps")
def api_apps(c):
    t = c.target
    mode = c.q("mode", "user")
    flag = {"user": "-3", "system": "-s", "disabled": "-d", "all": ""}.get(mode, "-3")
    rc, out, err = run_shell(t, f"pm list packages {flag} | sed 's/^package://' | sort", timeout=15)
    if rc != 0:
        raise ApiError(err or "Paket listesi alınamadı", HTTPStatus.BAD_GATEWAY)
    rc2, out_d, _ = run_shell(t, "pm list packages -d | sed 's/^package://'", timeout=10)
    dis = set(out_d.split())
    cfg = load_config()
    apps = [{"pkg": p, "disabled": p in dis} for p in out.split()]
    return {"apps": apps, "aliases": cfg["aliases"], "pinned": cfg["pinned"]}


@route("GET", "/api/app_info")
def api_app_info(c):
    t, pkg = c.target, validate_pkg(c.q("pkg"))
    script = f"""
dumpsys package {pkg} 2>/dev/null | grep -E 'versionName=|versionCode=|firstInstallTime=|lastUpdateTime=|installerPackageName=|targetSdk=|codePath=|^\\s+flags=|: granted=' | head -n 120
echo "BG=$(cmd appops get {pkg} RUN_IN_BACKGROUND 2>/dev/null | head -n 1)"
echo "IDLE=$(dumpsys deviceidle whitelist 2>/dev/null | grep -c {pkg})"
echo "SIZE=$(du -sk $(pm path {pkg} 2>/dev/null | head -n 1 | sed 's/package://;s#/[^/]*$##') 2>/dev/null | cut -f1)"
"""
    rc, out, _ = run_shell(t, script, timeout=20)
    info = {"pkg": pkg, "perms": []}
    for line in out.splitlines():
        s = line.strip()
        for key, name in (("versionName=", "version"), ("firstInstallTime=", "first_install"), ("lastUpdateTime=", "last_update"),
                          ("installerPackageName=", "installer"), ("codePath=", "code_path")):
            if s.startswith(key) and name not in info:
                info[name] = s[len(key):]
        m = re.match(r"versionCode=(\d+)(?:.*targetSdk=(\d+))?", s)
        if m and "version_code" not in info:
            info["version_code"], info["target_sdk"] = m.group(1), m.group(2) or ""
        m = re.match(r"([\w.]+): granted=(true|false)", s)
        if m and not any(p["name"] == m.group(1) for p in info["perms"]):
            info["perms"].append({"name": m.group(1), "granted": m.group(2) == "true"})
        if s.startswith("flags=") and "flags" not in info:
            info["flags"] = s[6:]
        if s.startswith("BG="):
            info["bg_restricted"] = "ignore" in s or "deny" in s
        if s.startswith("IDLE="):
            info["battery_whitelisted"] = to_int(s[5:]) > 0
        if s.startswith("SIZE="):
            info["size_mb"] = round(to_int(s[5:]) / 1024, 1)
    info["system"] = "SYSTEM" in info.get("flags", "")
    return info


@route("POST", "/api/app_action")
def api_app_action(c):
    t, b = c.target, c.body
    pkg = validate_pkg(b.get("pkg", ""))
    action = b.get("action", "")
    cmds = {
        "launch": launch_script(pkg),
        "stop": f"am force-stop {pkg}",
        "disable": f"pm disable-user --user 0 {pkg}",
        "enable": f"pm enable {pkg}",
        "clear_cache": f"pm clear --cache-only {pkg} 2>/dev/null || rm -rf /sdcard/Android/data/{pkg}/cache",
        "clear_data": f"pm clear {pkg}",
        "uninstall": f"pm uninstall --user 0 {pkg}",
        "uninstall_full": f"pm uninstall {pkg}",
        "restore": f"cmd package install-existing {pkg} 2>&1 || pm install-existing {pkg} 2>&1",
        "restrict_bg": f"cmd appops set {pkg} RUN_IN_BACKGROUND ignore",
        "allow_bg": f"cmd appops set {pkg} RUN_IN_BACKGROUND allow",
        "whitelist": f"dumpsys deviceidle whitelist +{pkg}",
        "unwhitelist": f"dumpsys deviceidle whitelist -{pkg}",
        "open_info": f"am start -a android.settings.APPLICATION_DETAILS_SETTINGS -d package:{pkg}",
    }
    cmd = cmds.get(action)
    if action in ("grant", "revoke"):
        perm = b.get("permission", "")
        if not re.match(r"^[a-zA-Z0-9_.]+$", perm):
            raise ApiError("Geçersiz izin")
        cmd = f"pm {action} {pkg} {perm}"
    if not cmd:
        raise ApiError("Geçersiz işlem")
    rc, o, e = run_shell(t, cmd, timeout=25)
    r = res_dict(rc, o, e)
    if action in ("uninstall",) and r["ok"]:
        with CONFIG_LOCK:
            cfg = load_config()
            if pkg not in cfg["removed"]:
                cfg["removed"].append(pkg)
                save_config()
    if action == "restore" and r["ok"]:
        with CONFIG_LOCK:
            cfg = load_config()
            if pkg in cfg["removed"]:
                cfg["removed"].remove(pkg)
                save_config()
    if action not in ("launch", "open_info"):
        log_activity(f"{action}: {pkg}", r["ok"], "uygulama")
    return r


@route("POST", "/api/apps_bulk")
def api_apps_bulk(c):
    action = c.body.get("action", "")
    pkgs = [validate_pkg(p) for p in (c.body.get("pkgs") or [])[:80]]
    if action not in ("disable", "enable", "stop", "clear_cache", "uninstall", "restrict_bg", "restore"):
        raise ApiError("Geçersiz toplu işlem")
    ok = 0
    for p in pkgs:
        class _C:  # küçük bağlam taklidi
            target = c.target
            body = {"pkg": p, "action": action}
        if api_app_action(_C)["ok"]:
            ok += 1
    return {"ok": ok == len(pkgs), "output": f"{ok}/{len(pkgs)} işlem başarılı", "done": ok}


@route("GET", "/api/launchers")
def api_launchers(c):
    t = c.target
    rc, out, _ = run_shell(t, "cmd package query-activities --brief -a android.intent.action.MAIN -c android.intent.category.HOME 2>/dev/null; "
                              "echo CURRENT=$(cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.HOME 2>/dev/null | tail -n 1)", timeout=12)
    items, current = [], ""
    for line in out.splitlines():
        line = line.strip()
        if line.startswith("CURRENT="):
            current = line[8:]
        elif re.match(r"^[\w.]+/[\w.$]+$", line):
            items.append({"component": line, "pkg": line.split("/")[0]})
    return {"items": items, "current": current}


@route("POST", "/api/launcher", public=False)
def api_launcher(c):
    t, b = c.target, c.body
    action = b.get("action", "set")
    google = ("com.google.android.apps.tv.launcherx", "com.google.android.tungsten.setupwraith")
    if action == "set":
        comp = validate_component(b.get("component", ""))
        script = (f"pm enable {comp.split('/')[0]}; cmd package set-home-activity {comp}; "
                  "am start -a android.intent.action.MAIN -c android.intent.category.HOME")
    elif action == "disable_google":
        script = "; ".join(f"pm disable-user --user 0 {p}" for p in google)
    elif action == "enable_google":
        script = "; ".join(f"pm enable {p}" for p in google) + "; cmd package set-home-activity com.google.android.apps.tv.launcherx/.home.HomeActivity; am start -a android.intent.action.MAIN -c android.intent.category.HOME"
    else:
        raise ApiError("Geçersiz ana ekran işlemi")
    rc, o, e = run_shell(t, script, timeout=20)
    log_activity(f"Ana ekran: {action}", rc == 0)
    return res_dict(rc, o, e)


@route("GET", "/api/bloatware")
def api_bloatware(c):
    t = c.target
    _, out_u, _ = run_shell(t, "pm list packages -u | sed 's/^package://'", timeout=15)
    _, out_a, _ = run_shell(t, "pm list packages | sed 's/^package://'", timeout=15)
    _, out_d, _ = run_shell(t, "pm list packages -d | sed 's/^package://'", timeout=12)
    _, out_s, _ = run_shell(t, "pm list packages -s | sed 's/^package://'", timeout=12)
    all_u, active, dis, system = set(out_u.split()), set(out_a.split()), set(out_d.split()), set(out_s.split())
    removed_cfg = set(load_config()["removed"])
    known = {i["pkg"] for i in CURATED_BLOATWARE}

    def state(p):
        if p in dis:
            return "disabled"
        if p in active:
            return "active"
        if p in all_u:
            return "removed"
        return "absent"

    items = [{**i, "state": state(i["pkg"])} for i in CURATED_BLOATWARE]
    extra = [{"pkg": p, "label": p.split(".")[-1], "desc": "Tanımlı olmayan Xiaomi/MIUI sistem paketi. Kaldırmadan önce araştırın.",
              "risk": "bilinmiyor", "state": state(p)} for p in sorted(system) if MIUI_PATTERN.search(p) and p not in known]
    removed = [p for p in removed_cfg if p not in active]
    return {"items": items, "extra": extra, "removed": removed}


# --------------------------------------------------------------------------
# APK / dosya işlemleri
# --------------------------------------------------------------------------
def adb_install(target, path, flags):
    args = ["install", "-r"]
    if flags.get("downgrade"):
        args.append("-d")
    if flags.get("grant"):
        args.append("-g")
    rc, out, err = run_adb(args + [path], target=target, timeout=900)
    r = res_dict(rc, out, err)
    r["ok"] = r["ok"] and "Success" in r["output"]
    return r


@route("POST", "/api/install_apk")
def api_install_apk(c):
    t = validate_target(c.q("target") or load_config()["active"])
    path = read_upload(c.h, 800 * 1024 * 1024)
    try:
        r = adb_install(t, path, {"downgrade": c.q("downgrade") == "1", "grant": c.q("grant") == "1"})
    finally:
        os.unlink(path)
    log_activity(f"APK kurulumu: {c.q('name') or 'apk'} — {r['output'][-60:]}", r["ok"], "kurulum")
    return r


@route("POST", "/api/install_url")
def api_install_url(c):
    url = str(c.body.get("url", "")).strip()
    if not re.match(r"^https?://", url):
        raise ApiError("Geçerli bir http/https adresi girin")
    tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".apk")
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "MiTVPanel/2"})
        with urllib.request.urlopen(req, timeout=30) as resp:
            total = 0
            while True:
                chunk = resp.read(1 << 20)
                if not chunk:
                    break
                total += len(chunk)
                if total > 800 * 1024 * 1024:
                    raise ApiError("Dosya çok büyük")
                tmp.write(chunk)
        tmp.close()
        r = adb_install(c.target, tmp.name, {"downgrade": bool(c.body.get("downgrade")), "grant": bool(c.body.get("grant"))})
    except ApiError:
        raise
    except Exception as ex:
        raise ApiError(f"İndirilemedi: {ex}", HTTPStatus.BAD_GATEWAY)
    finally:
        tmp.close()
        if os.path.exists(tmp.name):
            os.unlink(tmp.name)
    log_activity(f"URL'den APK kurulumu — {r['output'][-60:]}", r["ok"], "kurulum")
    return r


@route("GET", "/api/pull_apk", raw=True)
def api_pull_apk(c):
    t, pkg = c.target, validate_pkg(c.q("pkg"))
    rc, out, _ = run_shell(t, f"pm path {pkg} | sed 's/^package://'", timeout=10)
    paths = [p.strip() for p in out.splitlines() if p.strip().endswith(".apk")]
    if not paths:
        raise ApiError("APK yolu bulunamadı", HTTPStatus.NOT_FOUND)
    if len(paths) == 1:
        local = pull_to_temp(t, paths[0], suffix=".apk")
        send_file(c.h, local, f"{pkg}.apk", "application/vnd.android.package-archive", delete=True)
        return
    zpath = tempfile.NamedTemporaryFile(delete=False, suffix=".zip").name
    try:
        with zipfile.ZipFile(zpath, "w", zipfile.ZIP_STORED) as z:
            for p in paths:
                local = pull_to_temp(t, p, suffix=".apk")
                z.write(local, posixpath.basename(p))
                os.unlink(local)
    except Exception:
        os.unlink(zpath)
        raise
    send_file(c.h, zpath, f"{pkg}-split-apks.zip", "application/zip", delete=True)


LS_RE = re.compile(r"^([\-dlcbps][rwxsStT\-]{9})\S*\s+\d+\s+\S+\s+\S+\s+(\d+)\s+(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})\s+(.*)$")


@route("GET", "/api/files")
def api_files(c):
    path = validate_sdcard_path(c.q("path", "/sdcard"))
    rc, out, err = run_shell(c.target, f"ls -laL {shlex.quote(path)} 2>&1", timeout=15)
    if rc != 0 and not LS_RE.search(out):
        raise ApiError((out or err).strip() or "Klasör okunamadı", HTTPStatus.BAD_GATEWAY)
    entries = []
    for line in out.splitlines():
        m = LS_RE.match(line.rstrip())
        if not m:
            continue
        perms, size, date, tm, name = m.groups()
        if name in (".", ".."):
            continue
        entries.append({"name": name, "is_dir": perms.startswith("d"), "size": int(size), "modified": f"{date} {tm}",
                        "path": posixpath.join(path, name)})
    entries.sort(key=lambda x: (not x["is_dir"], x["name"].lower()))
    return {"path": path, "entries": entries}


@route("GET", "/api/search_files")
def api_search_files(c):
    q = c.q("q").strip()
    if not re.match(r"^[\w .()\-\[\]]{2,60}$", q, re.UNICODE):
        raise ApiError("Arama en az 2 karakter olmalı (harf, rakam, boşluk, . - ( ) [ ])")
    path = validate_sdcard_path(c.q("path", "/sdcard"))
    rc, out, _ = run_shell(c.target, f"find {shlex.quote(path)} -maxdepth 7 -iname {shlex.quote('*' + q + '*')} 2>/dev/null | head -n 120", timeout=30)
    return {"items": [{"path": p, "name": posixpath.basename(p)} for p in out.splitlines() if p.strip()]}


@route("GET", "/api/download_file", raw=True)
def api_download_file(c):
    path = validate_sdcard_path(c.q("path"), allow_root=False)
    inline = c.q("inline") == "1"
    ctype = mimetypes.guess_type(path)[0] or "application/octet-stream"
    if inline:
        _, sz, _ = run_shell(c.target, f"stat -c %s {shlex.quote(path)}", timeout=8)
        if to_int(sz.strip(), 0) > 40 * 1024 * 1024:
            raise ApiError("Önizleme için dosya çok büyük (40 MB üstü)")
        if ctype in ("text/html", "image/svg+xml", "application/xhtml+xml"):
            ctype = "text/plain"
    local = pull_to_temp(c.target, path)
    send_file(c.h, local, posixpath.basename(path), ctype, inline=inline, delete=True)


@route("POST", "/api/upload_file")
def api_upload_file(c):
    t = validate_target(c.q("target") or load_config()["active"])
    dest = validate_sdcard_path(c.q("dir", "/sdcard/Download"))
    name = os.path.basename(c.q("name", "upload.bin")) or "upload.bin"
    path = read_upload(c.h, 4 * 1024 * 1024 * 1024)
    try:
        rc, out, err = run_adb(["push", path, posixpath.join(dest, name)], target=t, timeout=1800)
    finally:
        os.unlink(path)
    log_activity(f"Dosya gönderildi: {name}", rc == 0, "dosya")
    return res_dict(rc, out, err)


@route("POST", "/api/file_op")
def api_file_op(c):
    b, t = c.body, c.target
    op = b.get("op")
    if op == "delete":
        paths = [validate_sdcard_path(p, allow_root=False) for p in (b.get("paths") or [b.get("path")])[:100]]
        rc, o, e = run_shell(t, "rm -rf " + " ".join(shlex.quote(p) for p in paths), timeout=60)
        log_activity(f"{len(paths)} öğe silindi", rc == 0, "dosya")
    elif op == "mkdir":
        rc, o, e = run_shell(t, f"mkdir -p {shlex.quote(validate_sdcard_path(b.get('path'), False))}", timeout=10)
    elif op == "rename":
        src = validate_sdcard_path(b.get("path"), False)
        name = os.path.basename(str(b.get("name", "")).strip())
        if not name:
            raise ApiError("Yeni ad boş olamaz")
        rc, o, e = run_shell(t, f"mv {shlex.quote(src)} {shlex.quote(posixpath.join(posixpath.dirname(src), name))}", timeout=15)
    elif op in ("move", "copy"):
        dest = validate_sdcard_path(b.get("dest"))
        paths = [validate_sdcard_path(p, False) for p in (b.get("paths") or [])[:100]]
        cmd = "mv" if op == "move" else "cp -r"
        rc, o, e = run_shell(t, "; ".join(f"{cmd} {shlex.quote(p)} {shlex.quote(dest + '/')}" for p in paths), timeout=600)
    elif op == "open":
        p = validate_sdcard_path(b.get("path"), False)
        mime = mimetypes.guess_type(p)[0] or "*/*"
        rc, o, e = run_shell(t, f"am start -a android.intent.action.VIEW -d {shlex.quote('file://' + p)} -t {shlex.quote(mime)}", timeout=10)
    else:
        raise ApiError("Geçersiz dosya işlemi")
    return res_dict(rc, o, e)


@route("GET", "/api/storage_hogs")
def api_storage_hogs(c):
    cmd = "du -sm /sdcard/Download/* /sdcard/Movies/* /sdcard/DCIM/* /sdcard/Pictures/* /sdcard/Android/data/* 2>/dev/null | sort -rn | head -n 15"
    rc, out, _ = run_shell(c.target, cmd, timeout=45)
    items = []
    for line in out.splitlines():
        parts = line.split(None, 1)
        if len(parts) == 2 and parts[0].isdigit():
            items.append({"mb": int(parts[0]), "path": parts[1].strip()})
    return {"items": items}


# --------------------------------------------------------------------------
# Terminal / logcat
# --------------------------------------------------------------------------
@route("POST", "/api/shell")
def api_shell(c):
    cmd = (c.body.get("cmd") or "").strip()
    if not cmd:
        raise ApiError("Komut boş")
    rc, out, err = run_shell(c.target, cmd, timeout=to_int(c.body.get("timeout"), 20, 3, 120))
    log_activity(f"shell: {cmd[:60]}", rc == 0, "terminal")
    return {"ok": rc == 0, "output": (out + ("\n" + err if err else "")).rstrip(), "rc": rc}


@route("GET", "/api/logcat")
def api_logcat(c):
    flt = c.q("filter").strip()
    cmd = f"logcat -d -t {to_int(c.q('lines', '150'), 150, 10, 1500)}"
    if flt:
        if not re.match(r"^[\w.:\- ]+$", flt):
            raise ApiError("Geçersiz filtre")
        cmd += f" | grep -i {shlex.quote(flt)}"
    rc, out, err = run_shell(c.target, cmd, timeout=15)
    return {"output": out or err or "(log boş)"}


@route("GET", "/api/logcat_stream", raw=True)
def api_logcat_stream(c):
    level = c.q("level", "V")
    if level not in ("V", "D", "I", "W", "E"):
        level = "V"
    t = c.target
    if not ADB:
        raise ApiError("adb bulunamadı", HTTPStatus.SERVICE_UNAVAILABLE)
    h = c.h
    h.send_response(HTTPStatus.OK)
    h.send_header("Content-Type", "text/event-stream")
    h.send_header("Cache-Control", "no-store")
    h.send_header("X-Accel-Buffering", "no")
    h.end_headers()
    proc = subprocess.Popen(list(ADB) + ["-s", t, "logcat", "-v", "time", "-T", "120", f"*:{level}"],
                            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, errors="replace")
    try:
        for line in proc.stdout:
            h.wfile.write(("data: " + line.rstrip("\n")[:600] + "\n\n").encode("utf-8"))
            h.wfile.flush()
    except (BrokenPipeError, ConnectionResetError, OSError):
        pass
    finally:
        proc.kill()


# --------------------------------------------------------------------------
# Otomasyon: makro, zamanlayıcı, uyku
# --------------------------------------------------------------------------
@route("GET", "/api/macros")
def api_macros_get(c):
    return {"macros": load_config()["macros"]}


@route("POST", "/api/macros")
def api_macros_set(c):
    macros = c.body.get("macros")
    if not isinstance(macros, list) or len(macros) > 60:
        raise ApiError("Geçersiz makro listesi")
    clean = []
    for m in macros:
        steps = [s for s in (m.get("steps") or []) if isinstance(s, dict) and s.get("type")][:60]
        clean.append({"id": re.sub(r"[^\w\-]", "", str(m.get("id") or secrets.token_hex(4)))[:40] or secrets.token_hex(4),
                      "name": str(m.get("name", "Makro"))[:40], "icon": re.sub(r"[^\w\-]", "", str(m.get("icon", "bolt")))[:20], "steps": steps})
    with CONFIG_LOCK:
        load_config()["macros"] = clean
        save_config()
    return {"ok": True}


@route("POST", "/api/macro_run")
def api_macro_run(c):
    if isinstance(c.body.get("steps"), list):
        return run_macro(c.target, steps=c.body["steps"][:60], name=c.body.get("name", "Hızlı komut"))
    return run_macro(c.target, c.body.get("id"))


@route("POST", "/api/macro")
def api_macro_legacy(c):
    return run_macro(c.target, c.body.get("name"))


@route("GET", "/api/schedules")
def api_schedules_get(c):
    return {"schedules": load_config()["schedules"]}


@route("POST", "/api/schedules")
def api_schedules_set(c):
    items = c.body.get("schedules")
    if not isinstance(items, list) or len(items) > 40:
        raise ApiError("Geçersiz zamanlama listesi")
    clean = []
    for s in items:
        if not re.match(r"^([01]\d|2[0-3]):[0-5]\d$", str(s.get("time", ""))):
            raise ApiError("Saat HH:MM biçiminde olmalı")
        clean.append({"id": re.sub(r"[^\w\-]", "", str(s.get("id") or secrets.token_hex(4)))[:40], "name": str(s.get("name", "Görev"))[:40],
                      "time": s["time"], "days": [d for d in (s.get("days") or []) if d in range(7)],
                      "enabled": bool(s.get("enabled", True)), "steps": [x for x in (s.get("steps") or []) if isinstance(x, dict)][:30],
                      "target": validate_target(s["target"]) if s.get("target") else ""})
    with CONFIG_LOCK:
        load_config()["schedules"] = clean
        save_config()
    return {"ok": True}


@route("GET", "/api/sleep_timer")
def api_sleep_get(c):
    left = max(int(SLEEP_TIMER["until"] - time.time()), 0) if SLEEP_TIMER["until"] else 0
    return {"remaining": left, "action": SLEEP_TIMER["action"]}


@route("POST", "/api/sleep_timer")
def api_sleep_set(c):
    mins = to_int(c.body.get("minutes"), 0, 0, 720)
    action = c.body.get("action", "sleep")
    if action not in ("sleep", "poweroff"):
        raise ApiError("Geçersiz eylem")
    if mins <= 0:
        SLEEP_TIMER.update(until=0)
        return {"ok": True, "remaining": 0}
    SLEEP_TIMER.update(until=time.time() + mins * 60, target=c.target, action=action)
    log_activity(f"Uyku zamanlayıcısı kuruldu: {mins} dk", True, "zamanlayıcı")
    return {"ok": True, "remaining": mins * 60}


@route("POST", "/api/system_action")
def api_system_action(c):
    r = system_action(c.target, c.body.get("action", ""))
    log_activity(r["output"], r["ok"], "sistem")
    return r


@route("GET", "/api/watchdog")
def api_watchdog_get(c):
    return {"enabled": load_config().get("watchdog", True)}


@route("POST", "/api/watchdog")
def api_watchdog_set(c):
    with CONFIG_LOCK:
        load_config()["watchdog"] = bool(c.body.get("enabled", True))
        save_config()
    return {"ok": True, "enabled": load_config()["watchdog"]}


# --------------------------------------------------------------------------
# HTTP işleyici
# --------------------------------------------------------------------------
def allowed_host(host_header):
    host = (host_header or "").strip()
    if host.startswith("["):
        host = host[1:].split("]")[0]
    else:
        host = host.rsplit(":", 1)[0] if host.count(":") == 1 else host
    if not host:
        return False
    if host in ("localhost", "mitv.panel") or host.endswith(".local"):
        return True
    extra = [h.strip() for h in os.environ.get("MITV_ALLOWED_HOSTS", "").split(",") if h.strip()]
    if host in extra:
        return True
    try:
        ipaddress.ip_address(host)
        return True
    except ValueError:
        return False


class PanelHandler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "MiTVPanel/2"

    def __init__(self, *args, **kwargs):
        self.extra_headers = []
        super().__init__(*args, directory=str(STATIC_DIR), **kwargs)

    def log_message(self, format, *args):
        pass

    def end_headers(self):
        for k, v in self.extra_headers:
            self.send_header(k, v)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        if not self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def _json(self, data, status=HTTPStatus.OK):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _dispatch_api(self, method, parsed):
        entry = ROUTES.get((method, parsed.path))
        if not entry:
            return self._json({"error": "Bilinmeyen uç nokta"}, HTTPStatus.NOT_FOUND)
        fn, raw, public = entry
        if method == "POST":
            if self.headers.get("X-MiTV") != "1":
                return self._json({"error": "Geçersiz istek kaynağı"}, HTTPStatus.FORBIDDEN)
            origin = self.headers.get("Origin")
            if origin and urllib.parse.urlparse(origin).netloc != self.headers.get("Host"):
                return self._json({"error": "Geçersiz istek kaynağı"}, HTTPStatus.FORBIDDEN)
        if not public and not session_ok(self):
            return self._json({"error": "PIN gerekli", "auth": True}, HTTPStatus.UNAUTHORIZED)
        ctx = Ctx(self, parsed)
        try:
            result = fn(ctx)
            if not raw and result is not None:
                self._json(result)
        except ApiError as e:
            try:
                self._json({"error": e.message, "ok": False}, e.status)
            except OSError:
                pass
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as e:  # sunucu asla çökmesin
            try:
                self._json({"error": f"Sunucu hatası: {e}", "ok": False}, HTTPStatus.INTERNAL_SERVER_ERROR)
            except OSError:
                pass

    def _guard(self):
        if not allowed_host(self.headers.get("Host")):
            self.send_error(HTTPStatus.FORBIDDEN, "Host reddedildi")
            return False
        return True

    def do_GET(self):
        if not self._guard():
            return
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path.startswith("/api/"):
            return self._dispatch_api("GET", parsed)
        if parsed.path == "/":
            self.path = "/index.html"
        return super().do_GET()

    def do_HEAD(self):
        if not self._guard():
            return
        return super().do_HEAD()

    def do_POST(self):
        if not self._guard():
            return
        parsed = urllib.parse.urlparse(self.path)
        if not parsed.path.startswith("/api/"):
            return self._json({"error": "Bilinmeyen uç nokta"}, HTTPStatus.NOT_FOUND)
        return self._dispatch_api("POST", parsed)


class DualStackServer(ThreadingHTTPServer):
    address_family = socket.AF_INET6
    daemon_threads = True
    allow_reuse_address = True

    def server_bind(self):
        try:
            self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
        except OSError:
            pass
        super().server_bind()


class V4Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main():
    load_config()
    threading.Thread(target=background_loop, daemon=True).start()
    port = int(os.environ.get("MITV_PANEL_PORT", "8765"))
    host = os.environ.get("MITV_PANEL_HOST", "::")
    try:
        server = DualStackServer((host, port), PanelHandler)
    except OSError:
        server = V4Server(("0.0.0.0" if host == "::" else host, port), PanelHandler)
    mode = " (DENEME MODU)" if DEMO else ""
    print(f"Mi TV Panel v{VERSION}{mode} çalışıyor: http://localhost:{port}")
    if not ADB:
        print("UYARI: adb bulunamadı. `brew install android-platform-tools` ile kurun.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nKapatılıyor...")
        server.server_close()


if __name__ == "__main__":
    main()
