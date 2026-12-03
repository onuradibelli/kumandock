#!/usr/bin/env python3
"""
Sahte `adb` - Mi TV Panel deneme modu (MITV_DEMO=1) için.

Gerçek bir cihaz olmadan panelin tüm özelliklerini denemeyi sağlar. Durum
(ayarlar, paketler, dosya sistemi, ses...) geçici bir JSON dosyasında tutulur.

Ortam değişkenleri:
  MITV_FAKE_STATE     Durum dosyası yolu (varsayılan: <tmp>/mitv_fake_adb/state.json)
  MITV_FAKE_LATENCY=1 Komut başına 100-300 ms rastgele gecikme ekler
"""

import fnmatch
import hashlib
import io
import json
import os
import random
import re
import shlex
import sys
import tempfile
import time

try:
    import fcntl
except ImportError:  # Windows
    fcntl = None

TARGET = "192.168.31.252:5555"
STATE_DIR = os.path.dirname(os.environ.get("MITV_FAKE_STATE") or os.path.join(tempfile.gettempdir(), "mitv_fake_adb", "state.json"))
STATE_FILE = os.environ.get("MITV_FAKE_STATE") or os.path.join(STATE_DIR, "state.json")
BLOBS = os.path.join(STATE_DIR, "blobs")

USER_PKGS = {
    "com.yigitcan.matinee": ("Matinee", "1.4.2", 3.1),
    "com.spotify.tv.android": ("Spotify", "8.9.28", 88.4),
    "com.phlox.tvwebbrowser": ("TV Bro", "2.7.1", 12.6),
    "nextapp.fx": ("FX Dosya", "9.4", 21.0),
    "io.github.dovecoteescapee.byedpi": ("ByeDPI", "1.3", 6.2),
    "com.netflix.ninja": ("Netflix", "8.100", 74.0),
    "com.google.android.youtube.tv": ("YouTube TV", "3.01", 58.3),
    "com.rectv.rectv1": ("RecTV", "2.2", 18.5),
    "com.yablio.sendfilestotv": ("Send Files", "1.0", 9.0),
    "dev.vodik7.atvtoolsserver": ("atvTools", "1.8", 7.3),
}
SYSTEM_PKGS = [
    "android", "com.android.settings", "com.android.systemui", "com.android.providers.media", "com.android.vending",
    "com.google.android.gms", "com.google.android.katniss", "com.google.android.apps.tv.launcherx",
    "com.google.android.tungsten.setupwraith", "com.mitv.tvhome.michannel", "com.mitv.tvhome.oemtab",
    "com.miui.tv.analytics", "com.xiaomi.statistic", "com.xiaomi.mimusic2", "com.mitv.gallery", "com.mitv.videoplayer",
    "com.android.adservices.api", "com.google.android.tvrecommendations", "com.google.android.backdrop",
    "com.google.android.feedback", "com.google.android.partnersetup", "com.mitv.assistant", "com.xiaomi.mitv.service",
    "com.mitv.livetv",
]
SPLIT_PKGS = {"com.spotify.tv.android": 3}
PROCS = [
    ("com.spotify.tv.android", 312000), ("com.google.android.gms.persistent", 198000), ("com.google.android.gms", 150000),
    ("com.yigitcan.matinee", 121000), ("com.android.systemui", 96000), ("com.google.android.katniss:search", 88000),
    ("com.phlox.tvwebbrowser", 70000), ("com.mitv.tvhome.michannel", 52000), ("com.android.vending", 44000),
    ("com.xiaomi.statistic", 21000), ("com.miui.tv.analytics", 19500),
]
PERMS = {
    "com.spotify.tv.android": [("android.permission.INTERNET", True), ("android.permission.RECORD_AUDIO", False),
                               ("android.permission.READ_EXTERNAL_STORAGE", True), ("android.permission.WRITE_EXTERNAL_STORAGE", True)],
}
DEFAULT_SETTINGS = {
    "global:window_animation_scale": "1.0", "global:transition_animation_scale": "1.0", "global:animator_duration_scale": "1.0",
    "global:stay_on_while_plugged_in": "0", "global:private_dns_mode": "opportunistic", "global:private_dns_specifier": "null",
    "global:hdmi_control_enabled": "1", "global:hdmi_control_auto_device_off_enabled": "1",
    "global:hdmi_control_auto_wakeup_enabled": "1", "global:hdmi_control_volume_control_enabled": "0",
    "global:auto_time": "1", "global:auto_time_zone": "1", "global:development_settings_enabled": "1",
    "global:always_finish_activities": "0", "global:encoded_surround_output": "0", "global:http_proxy": "null",
    "system:screen_off_timeout": "900000", "system:font_scale": "1.0", "system:time_12_24": "24",
    "system:show_touches": "0", "system:pointer_location": "0", "system:sound_effects_enabled": "1",
    "secure:screensaver_enabled": "1", "secure:screensaver_activate_on_sleep": "1",
}


def default_fs():
    fs = {}

    def d(p):
        fs[p] = {"d": True, "size": 4096, "m": "2026-11-20 19:12"}

    def f(p, size, m="2026-11-28 21:40"):
        fs[p] = {"d": False, "size": size, "m": m}

    for p in ("/sdcard", "/sdcard/Download", "/sdcard/Movies", "/sdcard/DCIM", "/sdcard/DCIM/Camera", "/sdcard/Pictures",
              "/sdcard/Music", "/sdcard/Documents", "/sdcard/Android", "/sdcard/Android/data", "/sdcard/Android/data/com.spotify.tv.android",
              "/sdcard/Android/data/com.spotify.tv.android/cache", "/sdcard/Android/data/com.netflix.ninja",
              "/sdcard/Android/data/com.netflix.ninja/files", "/sdcard/Download/Altyazılar"):
        d(p)
    f("/sdcard/Download/Çalışma Notları (son).txt", 2310)
    f("/sdcard/Download/it's a test.mp4", 52 * 1024 * 1024)
    f("/sdcard/Download/matinee-1.4.2.apk", 3_300_000)
    f("/sdcard/Download/altyazı ğüşiöç.srt", 84_200)
    f("/sdcard/Download/Film Listesi.pdf", 412_000)
    f("/sdcard/Download/Altyazılar/Dune.Part2.tr.srt", 91_000)
    f("/sdcard/Movies/Inception.2010.1080p.mkv", 2_100 * 1024 * 1024)
    f("/sdcard/Movies/Belgesel 4K.mp4", 880 * 1024 * 1024)
    f("/sdcard/Pictures/Ekran Görüntüsü 1.png", 640_000)
    f("/sdcard/Pictures/wallpaper.jpg", 1_450_000)
    f("/sdcard/DCIM/Camera/IMG_0001.jpg", 2_200_000)
    f("/sdcard/Music/Midnight City.mp3", 8_400_000)
    f("/sdcard/Documents/README.md", 1200)
    f("/sdcard/Android/data/com.spotify.tv.android/cache/a.bin", 310 * 1024 * 1024)
    f("/sdcard/Android/data/com.netflix.ninja/files/d.bin", 140 * 1024 * 1024)
    return fs


def default_state():
    return {
        "settings": dict(DEFAULT_SETTINGS), "disabled": [], "removed": [], "extra_user": [], "vol": {"3": 8, "4": 7, "2": 5, "5": 5, "1": 5},
        "muted": False, "fs": default_fs(), "focus": "com.yigitcan.matinee", "wake": "Awake", "night": "no",
        "wm_size": None, "wm_density": None, "overscan": None, "bt": True, "wifi": True, "playing": True,
        "home": "com.yigitcan.matinee/com.tcltv.sahne.MainActivity", "boot": time.time() - 93_000, "bg": [], "idle": [],
        "granted": {}, "tz": "Europe/Istanbul", "pos": 45_000,
    }


class State:
    def __init__(self):
        os.makedirs(BLOBS, exist_ok=True)
        self.lockf = open(os.path.join(STATE_DIR, "lock"), "a+")
        if fcntl:
            fcntl.flock(self.lockf, fcntl.LOCK_EX)
        try:
            with open(STATE_FILE, encoding="utf-8") as fh:
                self.s = json.load(fh)
        except (OSError, ValueError):
            self.s = default_state()
        self.dirty = False

    def save(self):
        if self.dirty:
            tmp = STATE_FILE + ".tmp"
            with open(tmp, "w", encoding="utf-8") as fh:
                json.dump(self.s, fh, ensure_ascii=False)
            os.replace(tmp, STATE_FILE)
        if fcntl:
            fcntl.flock(self.lockf, fcntl.LOCK_UN)
        self.lockf.close()


ST = None


def mark():
    ST.dirty = True


def all_user():
    return [p for p in list(USER_PKGS) + ST.s["extra_user"] if p not in ST.s["removed"]]


def installed_all(include_removed=False):
    pk = list(USER_PKGS) + ST.s["extra_user"] + SYSTEM_PKGS
    return [p for p in pk if include_removed or p not in ST.s["removed"]]


# ------------------------------------------------------------------ yardımcılar
def blob_path(remote):
    return os.path.join(BLOBS, hashlib.sha1(remote.encode()).hexdigest())


def make_image(w=320, h=180, seed=1, fmt="PNG"):
    from PIL import Image, ImageDraw
    rnd = random.Random(seed)
    img = Image.new("RGB", (w, h))
    dr = ImageDraw.Draw(img)
    c1 = tuple(rnd.randint(30, 220) for _ in range(3))
    c2 = tuple(rnd.randint(30, 220) for _ in range(3))
    for y in range(h):
        t = y / h
        dr.line([(0, y), (w, y)], fill=tuple(int(c1[i] * (1 - t) + c2[i] * t) for i in range(3)))
    dr.ellipse([w * 0.3, h * 0.2, w * 0.7, h * 0.8], outline=(255, 255, 255), width=4)
    buf = io.BytesIO()
    img.save(buf, fmt)
    return buf.getvalue()


def content_for(remote, size):
    bp = blob_path(remote)
    if os.path.exists(bp):
        return open(bp, "rb").read()
    low = remote.lower()
    if low.endswith((".txt", ".md", ".srt")):
        base = f"Mi TV Panel deneme dosyası\n{os.path.basename(remote)}\nTürkçe karakterler: çğıöşü ÇĞİÖŞÜ\n"
        return (base * 4).encode("utf-8")
    if low.endswith(".png"):
        return make_image(seed=len(remote))
    if low.endswith((".jpg", ".jpeg")):
        return make_image(seed=len(remote), fmt="JPEG")
    if low.endswith(".apk"):
        return b"PK\x03\x04" + os.urandom(2048)
    if low.endswith(".pdf"):
        return b"%PDF-1.4\n% fake\n%%EOF\n"
    return random.Random(remote).randbytes(min(size, 4096))


def make_screen():
    import colorsys
    from PIL import Image, ImageDraw, ImageFont
    W, H = 1920, 1080
    t = time.time()
    hue = (t / 60.0) % 1.0

    def hsv(h, s=0.7, v=0.95):
        r, g, b = colorsys.hsv_to_rgb(h % 1.0, s, v)
        return (int(r * 255), int(g * 255), int(b * 255))

    img = Image.new("RGB", (W, H))
    dr = ImageDraw.Draw(img)
    for y in range(H):
        k = y / H
        dr.line([(0, y), (W, y)], fill=(int(12 + 10 * k), int(14 + 16 * k), int(26 + 34 * k)))
    # renkli kenarlar (Ambilight örneklemesi için)
    dr.rectangle([0, 0, 40, H], fill=hsv(hue))
    dr.rectangle([W - 40, 0, W, H], fill=hsv(hue + 0.45))
    dr.rectangle([0, 0, W, 28], fill=hsv(hue + 0.15, 0.8))
    dr.rectangle([0, H - 28, W, H], fill=hsv(hue + 0.6, 0.8))

    def font(sz, bold=True):
        for pth in ("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"):
            try:
                return ImageFont.truetype(pth, sz)
            except OSError:
                pass
        return ImageFont.load_default(size=sz)

    dr.text((110, 70), time.strftime("%H:%M"), fill=(240, 240, 235), font=font(84))
    dr.text((112, 175), time.strftime("%d %B %Y"), fill=(150, 156, 170), font=font(30, False))
    # afiş
    dr.rounded_rectangle([110, 260, 1810, 640], radius=36, fill=hsv(hue + 0.05, 0.75, 0.55))
    dr.rounded_rectangle([110, 260, 1000, 640], radius=36, fill=hsv(hue + 0.08, 0.85, 0.75))
    dr.text((170, 380), "Gece Yarısı Sineması", fill=(255, 255, 255), font=font(64))
    dr.text((172, 470), "Devam et  •  1 sa 12 dk kaldı", fill=(235, 235, 235), font=font(30, False))
    # kartlar
    for i in range(6):
        x = 110 + i * 285
        dr.rounded_rectangle([x, 720, x + 255, 930], radius=24, fill=hsv(hue + i * 0.13, 0.6, 0.8))
        dr.text((x + 22, 880), ["Spotify", "Netflix", "YouTube", "Matinee", "TV Bro", "Ayarlar"][i], fill=(255, 255, 255), font=font(26))
    buf = io.BytesIO()
    img.save(buf, "PNG", compress_level=1)
    return buf.getvalue()


def sort_key_ver(s):
    return s


# ------------------------------------------------------------------ dosya sistemi
def fs_children(path):
    path = path.rstrip("/") or "/"
    out = []
    for p, n in ST.s["fs"].items():
        if p != path and os.path.dirname(p) == path:
            out.append((os.path.basename(p), n))
    return sorted(out, key=lambda x: x[0].lower())


def fs_size(path):
    n = ST.s["fs"].get(path)
    if not n:
        return 0
    if not n["d"]:
        return n["size"]
    return sum(m["size"] for p, m in ST.s["fs"].items() if p.startswith(path + "/") and not m["d"])


def fs_glob(pattern):
    if not any(ch in pattern for ch in "*?["):
        return [pattern] if pattern in ST.s["fs"] else []
    return sorted(p for p in ST.s["fs"] if fnmatch.fnmatchcase(p, pattern))


def fs_remove(path):
    for p in [p for p in ST.s["fs"] if p == path or p.startswith(path + "/")]:
        del ST.s["fs"][p]
    mark()


def fs_copy(src, dst, move=False):
    items = {p: n for p, n in ST.s["fs"].items() if p == src or p.startswith(src + "/")}
    if not items:
        return False
    for p, n in items.items():
        np_ = dst + p[len(src):]
        ST.s["fs"][np_] = dict(n)
        if move:
            del ST.s["fs"][p]
        try:
            if os.path.exists(blob_path(p)):
                import shutil
                shutil.copyfile(blob_path(p), blob_path(np_))
        except OSError:
            pass
    mark()
    return True


# ------------------------------------------------------------------ kabuk
def split_ops(script):
    """Tırnak dışı `;`, satır sonu, `&&`, `||` ile böl. [(komut, işleç)] döndür."""
    parts, buf, q, i = [], "", None, 0
    op_prev = ";"
    while i < len(script):
        ch = script[i]
        if q:
            buf += ch
            if ch == q:
                q = None
        elif ch in "'\"":
            q = ch
            buf += ch
        elif ch == "\\" and i + 1 < len(script):
            buf += ch + script[i + 1]
            i += 1
        elif ch in ";\n":
            parts.append((buf.strip(), op_prev))
            buf, op_prev = "", ";"
        elif script[i:i + 2] in ("&&", "||"):
            parts.append((buf.strip(), op_prev))
            buf, op_prev = "", script[i:i + 2]
            i += 1
        else:
            buf += ch
        i += 1
    parts.append((buf.strip(), op_prev))
    return [(c, o) for c, o in parts if c]


def split_pipe(cmd):
    parts, buf, q = [], "", None
    for ch in cmd:
        if q:
            buf += ch
            if ch == q:
                q = None
        elif ch in "'\"":
            q = ch
            buf += ch
        elif ch == "|":
            parts.append(buf.strip())
            buf = ""
        else:
            buf += ch
    parts.append(buf.strip())
    return parts


def clean_redirs(cmd):
    return re.sub(r"\s*(2>&1|2>/dev/null|>/dev/null)\s*", " ", cmd).strip()


def apply_filter(f, text, rc):
    try:
        a = shlex.split(f)
    except ValueError:
        return text, rc
    if not a:
        return text, rc
    lines = text.splitlines()
    c = a[0]
    if c == "head":
        n = int(a[a.index("-n") + 1]) if "-n" in a else 10
        return "\n".join(lines[:n]) + ("\n" if lines[:n] else ""), rc
    if c == "tail":
        n = int(a[a.index("-n") + 1].lstrip("+")) if "-n" in a else 10
        return "\n".join(lines[-n:]) + ("\n" if lines[-n:] else ""), rc
    if c == "sort":
        if "-rn" in a:
            lines.sort(key=lambda s: -float(re.match(r"\s*(\d+(\.\d+)?)", s).group(1)) if re.match(r"\s*\d", s) else 0)
        else:
            lines.sort()
        return "\n".join(lines) + ("\n" if lines else ""), rc
    if c == "wc":
        return f"{len(lines)}\n", rc
    if c == "grep":
        flags = [x for x in a[1:] if x.startswith("-")]
        pats = [x for x in a[1:] if not x.startswith("-")]
        pat = pats[0] if pats else ""
        ic = any("i" in x for x in flags)
        if any("E" in x or "o" in x for x in flags):
            try:
                rx = re.compile(pat, re.I if ic else 0)
            except re.error:
                return "", 1
            if any("o" in x for x in flags):
                res = [m.group(0) for ln in lines for m in rx.finditer(ln)]
            else:
                res = [ln for ln in lines if rx.search(ln)]
        else:
            res = [ln for ln in lines if (pat.lower() in ln.lower() if ic else pat in ln)]
        if any("v" in x for x in flags):
            res = [ln for ln in lines if ln not in res]
        if any("m" in x and x != "-m1" or x == "-m1" for x in flags) and "-m1" in flags:
            res = res[:1]
        if "-c" in flags:
            return f"{len(res)}\n", 0 if res else 1
        if "-q" in flags:
            return "", 0 if res else 1
        return "\n".join(res) + ("\n" if res else ""), 0 if res else 1
    if c == "sed":
        expr = a[-1]
        if "package:" in expr:
            lines = [ln.replace("package:", "", 1) if ln.startswith("package:") else ln for ln in lines]
        return "\n".join(lines) + ("\n" if lines else ""), rc
    if c in ("cut", "awk", "tr", "tee"):
        return text, rc
    return text, rc


def sh_run(script):
    """Betiği çalıştır, (rc, stdout) döndür."""
    out_all, rc = "", 0
    skip_next = False
    last_rc = 0
    for cmd, op in split_ops(script):
        if op == "&&" and last_rc != 0:
            continue
        if op == "||" and last_rc == 0:
            continue
        stages = split_pipe(clean_redirs(cmd))
        r, o = run_cmd(stages[0])
        for f in stages[1:]:
            o, r = apply_filter(f, o, r)
        out_all += o if o.endswith("\n") or not o else o + "\n"
        last_rc = r
        rc = r
    return rc, out_all


def run_cmd(cmd):
    try:
        a = shlex.split(cmd)
    except ValueError:
        return 2, "sh: syntax error\n"
    if not a:
        return 0, ""
    c, args = a[0], a[1:]
    s = ST.s
    # değişken atama `V=$(...)` gibi kabuk yapıları desteklenmez; kullanıcı terminali için temel komutlar
    if c == "echo":
        return 0, " ".join(args) + "\n"
    if c == "input":
        return cmd_input(args)
    if c == "settings":
        return cmd_settings(args)
    if c == "pm":
        return cmd_pm(args)
    if c == "am":
        return cmd_am(args)
    if c == "cmd":
        return cmd_cmd(args)
    if c == "monkey":
        pkg = args[args.index("-p") + 1] if "-p" in args else ""
        if pkg in installed_all() and pkg not in s["disabled"]:
            s["focus"] = pkg
            mark()
            return 0, "Events injected: 1\n## Network stats: elapsed time=12ms (0ms mobile, 0ms wifi, 12ms not connected)\n"
        return 0, "** No activities found to run, monkey aborted.\n"
    if c == "wm":
        return cmd_wm(args)
    if c == "svc":
        if args[:1] == ["bluetooth"]:
            s["bt"] = args[1] == "enable"
        if args[:1] == ["wifi"]:
            s["wifi"] = args[1] == "enable"
        mark()
        return 0, ""
    if c == "dumpsys":
        if args[:2] == ["deviceidle", "whitelist"]:
            v = args[2] if len(args) > 2 else ""
            if v[:1] == "+":
                s["idle"].append(v[1:])
            elif v[:1] == "-" and v[1:] in s["idle"]:
                s["idle"].remove(v[1:])
            mark()
            return 0, f"Added: {v[1:]}\n" if v[:1] == "+" else ""
        return 0, ""
    if c in ("ime", "pkill", "service", "reboot", "sync"):
        return 0, ""
    if c == "getprop":
        props = {"ro.product.model": "MiTV-AFKR0", "ro.product.manufacturer": "Xiaomi", "ro.build.version.release": "9",
                 "ro.build.version.sdk": "28", "ro.product.device": "once"}
        return 0, props.get(args[0], "") + "\n" if args else "[ro.product.model]: [MiTV-AFKR0]\n"
    if c == "date":
        return 0, time.strftime("%a %b %d %H:%M:%S %Z %Y\n")
    if c == "uname":
        return 0, "Linux\n"
    if c == "id":
        return 0, "uid=2000(shell) gid=2000(shell)\n"
    if c == "whoami":
        return 0, "shell\n"
    if c == "ls":
        return cmd_ls(args)
    if c == "mkdir":
        p = args[-1]
        s["fs"][p] = {"d": True, "size": 4096, "m": time.strftime("%Y-%m-%d %H:%M")}
        mark()
        return 0, ""
    if c == "rm":
        for p in [x for x in args if not x.startswith("-")]:
            fs_remove(p)
        return 0, ""
    if c in ("mv", "cp"):
        paths = [x for x in args if not x.startswith("-")]
        src, dst = paths[0], paths[1]
        if dst.endswith("/"):
            dst = dst.rstrip("/") + "/" + os.path.basename(src)
        elif s["fs"].get(dst, {}).get("d"):
            dst = dst + "/" + os.path.basename(src)
        if not fs_copy(src, dst, move=(c == "mv")):
            return 1, f"{c}: {src}: No such file or directory\n"
        return 0, ""
    if c == "stat":
        p = args[-1]
        if p in s["fs"]:
            return 0, f"{fs_size(p)}\n"
        return 1, f"stat: '{p}': No such file or directory\n"
    if c == "find":
        return cmd_find(args)
    if c == "du":
        return cmd_du(args)
    if c == "screenrecord":
        secs = int(args[args.index("--time-limit") + 1]) if "--time-limit" in args else 5
        time.sleep(min(secs, 3))
        remote = args[-1]
        s["fs"][remote] = {"d": False, "size": 1_200_000, "m": time.strftime("%Y-%m-%d %H:%M")}
        mark()
        return 0, ""
    if c == "ping":
        return cmd_ping(args)
    if c == "logcat":
        return cmd_logcat_d(args)
    if c == "free":
        return 0, "              total        used        free      shared  buff/cache   available\nMem:           1850        1210         120          12         520         610\n"
    if c == "top":
        return 0, "Tasks: 412 total,   2 running\n  PID USER         PR  NI VIRT  RES  SHR S[%CPU] %MEM     TIME+ ARGS\n 1234 u0_a89       20   0 2.1G 312M 120M S  8.4  16.5   2:11.04 com.spotify.tv.android\n"
    if c == "ip":
        return 0, "3: wlan0: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500\n    inet 192.168.31.252/24 brd 192.168.31.255 scope global wlan0\n"
    if c == "cat":
        if args and args[0] == "/proc/uptime":
            return 0, f"{time.time() - s['boot']:.2f} 80000.00\n"
        return 0, ""
    if c == "true":
        return 0, ""
    return 127, f"/system/bin/sh: {c}: not found\n"


def cmd_input(a):
    s = ST.s
    if a[:1] == ["keyevent"]:
        for code in [x for x in a[1:] if x.lstrip("-").isdigit() and not x.startswith("--")]:
            k = int(code)
            if k == 223:
                s["wake"] = "Asleep"
            elif k == 224:
                s["wake"] = "Awake"
            elif k in (85, 126, 127):
                s["playing"] = (not s["playing"]) if k == 85 else (k == 126)
            elif k == 24:
                s["vol"]["3"] = min(15, s["vol"]["3"] + 1)
            elif k == 25:
                s["vol"]["3"] = max(0, s["vol"]["3"] - 1)
            elif k == 164:
                s["muted"] = not s["muted"]
            elif k == 3:
                s["focus"] = s["home"].split("/")[0]
        mark()
    return 0, ""


def cmd_settings(a):
    s = ST.s["settings"]
    if len(a) >= 3 and a[0] == "get":
        return 0, s.get(f"{a[1]}:{a[2]}", "null") + "\n"
    if len(a) >= 4 and a[0] == "put":
        s[f"{a[1]}:{a[2]}"] = a[3]
        mark()
    return 0, ""


def cmd_pm(a):
    s = ST.s
    if not a:
        return 1, ""
    sub = a[0]
    if sub == "list" and a[1:2] == ["packages"]:
        flags = [x for x in a[2:] if x.startswith("-")]
        filt = [x for x in a[2:] if not x.startswith("-")]
        if "-3" in flags:
            pk = all_user()
        elif "-s" in flags:
            pk = [p for p in SYSTEM_PKGS if p not in s["removed"]]
        elif "-d" in flags:
            pk = [p for p in s["disabled"] if p not in s["removed"]]
        elif "-u" in flags:
            pk = installed_all(True)
        else:
            pk = installed_all()
        if filt:
            pk = [p for p in pk if filt[0] in p and p != "com.android.adbkeyboard"]
        return 0, "".join(f"package:{p}\n" for p in pk)
    if sub == "path":
        pkg = a[1]
        if pkg not in installed_all():
            return 1, ""
        n = SPLIT_PKGS.get(pkg, 1)
        out = f"package:/data/app/~~x/{pkg}-1/base.apk\n"
        out += "".join(f"package:/data/app/~~x/{pkg}-1/split_config.{i}.apk\n" for i in range(1, n))
        return 0, out
    pkg = a[-1]
    if sub == "disable-user":
        if pkg not in s["disabled"]:
            s["disabled"].append(pkg)
        mark()
        return 0, f"Package {pkg} new state: disabled-user\n"
    if sub == "enable":
        if pkg in s["disabled"]:
            s["disabled"].remove(pkg)
        mark()
        return 0, f"Package {pkg} new state: enabled\n"
    if sub == "uninstall":
        if pkg not in installed_all():
            return 1, "Failure [DELETE_FAILED_INTERNAL_ERROR]\n"
        s["removed"].append(pkg)
        mark()
        return 0, "Success\n"
    if sub == "clear":
        return 0, "Success\n"
    if sub == "trim-caches":
        return 0, ""
    if sub in ("grant", "revoke"):
        s["granted"].setdefault(a[1], {})[a[2]] = sub == "grant"
        mark()
        return 0, ""
    if sub == "install-existing":
        if pkg in s["removed"]:
            s["removed"].remove(pkg)
            mark()
        return 0, f"Package {pkg} installed for user: 0\n"
    return 1, f"Error: unknown command '{sub}'\n"


def cmd_am(a):
    s = ST.s
    if a[:1] == ["force-stop"]:
        if s["focus"] == a[1]:
            s["focus"] = s["home"].split("/")[0]
            mark()
        return 0, ""
    if a[:1] == ["kill-all"]:
        return 0, ""
    if a[:1] == ["start"]:
        return 0, "Starting: Intent { act=android.intent.action.VIEW }\n"
    if a[:1] == ["broadcast"]:
        return 0, "Broadcast completed: result=0\n"
    return 0, ""


def cmd_cmd(a):
    s = ST.s
    if not a:
        return 1, ""
    if a[0] == "media_session" and "volume" in a:
        st = a[a.index("--stream") + 1] if "--stream" in a else "3"
        if "--set" in a:
            s["vol"][st] = max(0, min(15, int(a[a.index("--set") + 1])))
            mark()
            return 0, ""
        return 0, f"volume is {s['vol'].get(st, 5)} in range [0..15]\n"
    if a[0] == "uimode" and a[1:2] == ["night"]:
        if len(a) > 2:
            s["night"] = a[2]
            mark()
            return 0, f"Night mode: {a[2]}\n"
        return 0, f"Night mode: {s['night']}\n"
    if a[0] == "package":
        if a[1] == "set-home-activity":
            s["home"] = a[2]
            mark()
            return 0, "Success\n"
        if a[1] == "install-existing":
            return cmd_pm(["install-existing", a[-1]])
        if a[1] == "resolve-activity":
            return 0, f"priority=0 preferredOrder=0 match=0x108000\n{s['home']}\n"
        if a[1] == "query-activities":
            return cmd_launchers()
    if a[0] == "appops" and a[1] == "set":
        pkg, op, mode = a[2], a[3], a[4]
        if op == "RUN_IN_BACKGROUND":
            if mode == "ignore" and pkg not in s["bg"]:
                s["bg"].append(pkg)
            elif mode == "allow" and pkg in s["bg"]:
                s["bg"].remove(pkg)
            mark()
        return 0, ""
    if a[0] == "appops" and a[1] == "get":
        return 0, f"RUN_IN_BACKGROUND: {'ignore' if a[2] in s['bg'] else 'allow'}\n"
    if a[0] == "hdmi_control":
        return 0, "One Touch Play sent\n"
    if a[0] == "alarm":
        s["tz"] = a[2] if len(a) > 2 else s["tz"]
        mark()
        return 0, ""
    if a[0] == "notification":
        return 0, ""
    return 0, ""


def cmd_wm(a):
    s = ST.s
    if a[:1] == ["size"]:
        if len(a) > 1:
            s["wm_size"] = None if a[1] == "reset" else a[1]
            mark()
            return 0, ""
        o = f"Physical size: 3840x2160\n" + (f"Override size: {s['wm_size']}\n" if s["wm_size"] else "")
        return 0, o
    if a[:1] == ["density"]:
        if len(a) > 1:
            s["wm_density"] = None if a[1] == "reset" else a[1]
            mark()
            return 0, ""
        o = "Physical density: 640\n" + (f"Override density: {s['wm_density']}\n" if s["wm_density"] else "")
        return 0, o
    if a[:1] == ["overscan"]:
        s["overscan"] = None if a[1] == "reset" else a[1]
        mark()
    return 0, ""


def cmd_ls(a):
    paths = [x for x in a if not x.startswith("-")]
    long = any(x.startswith("-") and "l" in x for x in a)
    p = (paths[0] if paths else "/sdcard").rstrip("/") or "/"
    node = ST.s["fs"].get(p)
    if not node:
        return 1, f"ls: {p}: No such file or directory\n"
    kids = fs_children(p) if node["d"] else [(os.path.basename(p), node)]
    if not long:
        return 0, "".join(n + "\n" for n, _ in kids)
    out = f"total {max(len(kids) * 8, 8)}\n"
    out += f"drwxrwx--x 4 root sdcard_rw 4096 {node['m']} .\n"
    out += f"drwxrwx--x 4 root sdcard_rw 4096 {node['m']} ..\n"
    for n, nd in kids:
        perm = "drwxrwx--x" if nd["d"] else "-rw-rw----"
        out += f"{perm} 2 root sdcard_rw {nd['size']} {nd['m']} {n}\n"
    return 0, out


def cmd_find(a):
    base = a[0]
    pat = a[a.index("-iname") + 1] if "-iname" in a else "*"
    res = [p for p in ST.s["fs"] if (p == base or p.startswith(base.rstrip("/") + "/"))
           and fnmatch.fnmatchcase(os.path.basename(p).lower(), pat.lower())]
    return 0, "".join(p + "\n" for p in sorted(res))


def cmd_du(a):
    paths = []
    for x in a:
        if not x.startswith("-"):
            paths += fs_glob(x)
    out = ""
    for p in paths:
        mb = max(1, round(fs_size(p) / 1048576)) if fs_size(p) else 0
        out += f"{mb}\t{p}\n"
    return 0, out


def cmd_ping(a):
    host = a[-1]
    n = int(a[a.index("-c") + 1]) if "-c" in a else 4
    if host.endswith(".invalid"):
        return 1, f"ping: unknown host {host}\n"
    return 0, (f"--- {host} ping statistics ---\n{n} packets transmitted, {n} received, 0% packet loss, time {n * 1001}ms\n"
               "rtt min/avg/max/mdev = 9.112/10.240/12.331/1.104 ms\n")


LOG_TAGS = ["ActivityManager", "WifiService", "AudioFlinger", "Spotify", "MediaSession", "SurfaceFlinger", "chatty", "libc"]
LOG_MSG = ["Displayed com.spotify.tv.android/.MainActivity: +412ms", "WifiLinkLayerStats: rssi=-52 txRate=433",
           "setStreamVolume stream=3 index=8", "Buffering: 82%", "Skipped 31 frames! The application may be doing too much work",
           "connection reset by peer", "Slow operation: 126ms", "onTrimMemory level=20"]


def log_line(i=0):
    lvl = random.choice("VDIWEWI")
    return f"{time.strftime('%m-%d %H:%M:%S')}.{random.randint(0, 999):03d} {lvl}/{random.choice(LOG_TAGS)}({random.randint(300, 4000):5d}): {random.choice(LOG_MSG)}"


def cmd_logcat_d(a):
    n = int(a[a.index("-t") + 1]) if "-t" in a else 100
    return 0, "".join(log_line() + "\n" for _ in range(min(n, 400)))


def cmd_launchers():
    return 0, ("2 activities found:\ncom.yigitcan.matinee/com.tcltv.sahne.MainActivity\n"
               "com.google.android.apps.tv.launcherx/.home.HomeActivity\n"
               f"CURRENT={ST.s['home']}\n")


# ------------------------------------------------------------------ özel (çok satırlı) betikler
def uptime():
    return time.time() - ST.s["boot"]


def sc_status():
    s = ST.s
    focus = s["focus"]
    vol = s["vol"]["3"]
    t = time.time()
    used = 1180 + int(60 * ((t % 30) / 30))
    return "\n".join([
        f"WAKE={s['wake']}",
        f"FOCUS=  mCurrentFocus=Window{{a1b2c3 u0 {focus}/{focus}.MainActivity}}",
        f"UPTIME={uptime():.2f}",
        f"HOME={s['home']}",
        f"VOL={vol}", "VOL_MAX=15",
        "MEM_TOTAL=1850", f"MEM_AVAIL={1850 - used}", "SWAP_TOTAL=512", "SWAP_FREE=380",
        "DISK_TOTAL=4712", "DISK_USED=2980", "DISK_AVAIL=1732",
        f"TEMP={46000 + int(3000 * ((t % 20) / 20))}",
    ]) + "\n"


def sc_static_props():
    return "MODEL=MiTV-AFKR0\nMFR=Xiaomi\nANDROID=9\nSDK=28\nDEVICE=once\n"


def sc_sysinfo():
    s = ST.s
    props = {
        "ro.product.model": "MiTV-AFKR0", "ro.product.manufacturer": "Xiaomi", "ro.product.brand": "Xiaomi", "ro.product.device": "once",
        "ro.build.version.release": "9", "ro.build.version.sdk": "28", "ro.build.version.security_patch": "2022-05-05",
        "ro.build.fingerprint": "Xiaomi/once/once:9/PTT5.181126.002/V9.6.9.2.0:user/release-keys", "ro.build.display.id": "PTT5.181126.002",
        "ro.product.cpu.abi": "armeabi-v7a", "ro.boot.hardware": "amlogic", "ro.hardware": "amlogic", "ro.build.type": "user",
        "ro.build.date": "Tue May 17 2022", "persist.sys.timezone": s["tz"], "ro.product.locale": "tr-TR", "persist.sys.locale": "tr-TR",
        "ro.serialno": "29412/A1B2C3D4", "ro.boot.serialno": "29412/A1B2C3D4", "ro.boot.verifiedbootstate": "green", "ro.boot.flash.locked": "1",
    }
    lines = [f"P_{k}={v}" for k, v in props.items()]
    size = s["wm_size"] or "3840x2160"
    dens = s["wm_density"] or "640"
    lines += [
        "KERNEL=Linux 4.9.113", "CORES=4", "CPU=Amlogic Meson G12A", f"DATE={time.strftime('%Y-%m-%d %H:%M:%S')}",
        "WLAN_IP=192.168.31.252", "ETH_IP=", "WLAN_MAC=a4:50:46:12:34:56", "ETH_MAC=",
        'WIFI=mWifiInfo SSID: "Salon_5G", BSSID: 3c:46:d8:aa:bb:cc, MAC: a4:50:46:12:34:56, Supplicant state: COMPLETED, RSSI: -52, Link speed: 433Mbps, Frequency: 5180MHz, Net ID: 3',
        "DISPLAY=fps=60.0", f"WM_SIZE=Physical size: 3840x2160 " + (f"Override size: {s['wm_size']} " if s["wm_size"] else ""),
        f"WM_DENSITY=Physical density: 640 " + (f"Override density: {dens} " if s["wm_density"] else ""),
        f"NIGHT=Night mode: {s['night']}", "WEBVIEW=Current WebView package (name, version): (com.google.android.webview, 108.0.5359.128)",
        "GMS=    versionName=22.45.14 (190400-486543258)",
        f"DNS_MODE={s['settings'].get('global:private_dns_mode', 'null')}", f"DNS_SPEC={s['settings'].get('global:private_dns_specifier', 'null')}",
        f"PROXY={s['settings'].get('global:http_proxy', 'null')}", "ADB_TCP=5555",
        f"INSTALLED_USER={len(all_user())}", f"INSTALLED_ALL={len(installed_all())}",
    ]
    return "\n".join(lines) + "\n"


def sc_perf():
    t = time.time()
    busy = int(t * 40) % 100000
    idle = int(t * 160)
    cpu = f"CPU=cpu  {busy + 40000} 120 {busy // 2 + 9000} {idle + 400000} 800 0 300 0 0 0"
    mt, avail = 1894400, 1894400 - int((1180 + 70 * abs(((t % 40) - 20) / 20)) * 1024)
    rx = int(t * 90_000) % 900_000_000 + 120_000_000
    tx = int(t * 14_000) % 90_000_000 + 8_000_000
    return "\n".join([
        cpu, "LOAD=0.62 0.71 0.66", f"MemTotal={mt}", f"MemAvailable={avail}", "SwapTotal=524288", "SwapFree=389000",
        f"TEMP=cpu-thermal:{46000 + int(4000 * ((t % 25) / 25))}", "TEMP=gpu-thermal:44500", "TEMP=ddr-thermal:0",
        f"NET_RX={rx}", f"NET_TX={tx}", f"FREQ={1200000 + 100000 * (int(t) % 4)}",
    ]) + "\n"


def sc_ps():
    rows = ["  PID   RSS NAME", "    1  2400 init", "  612 80000 system_server"]
    pid = 1100
    for name, rss in PROCS:
        pkg = name.split(":")[0]
        if pkg in ST.s["removed"] or pkg in ST.s["disabled"]:
            continue
        pid += 37
        rows.append(f"{pid:5d} {rss + random.randint(-2000, 2000):6d} {name}")
    return "\n".join(rows) + "\n"


def sc_app_info(script):
    m = re.search(r"dumpsys package ([\w.]+)", script)
    pkg = m.group(1) if m else ""
    if pkg not in installed_all(True):
        return "BG=\nIDLE=0\nSIZE=\n"
    system = pkg in SYSTEM_PKGS
    meta = USER_PKGS.get(pkg, (pkg.split(".")[-1], "12.0", 14.0))
    perms = PERMS.get(pkg, [("android.permission.INTERNET", True), ("android.permission.ACCESS_NETWORK_STATE", True),
                            ("android.permission.RECORD_AUDIO", False)])
    out = [
        f"    versionCode={random.Random(pkg).randint(100, 99999)} minSdk=21 targetSdk=33",
        f"    versionName={meta[1]}",
        "    firstInstallTime=2025-03-14 10:21:08", "    lastUpdateTime=2026-10-02 18:44:51",
        "    installerPackageName=" + ("null" if system else "com.android.vending"),
        f"    codePath=/data/app/~~x/{pkg}-1",
        "    flags=[ " + ("SYSTEM HAS_CODE ALLOW_CLEAR_USER_DATA" if system else "HAS_CODE ALLOW_CLEAR_USER_DATA ALLOW_BACKUP") + " ]",
    ]
    granted = ST.s["granted"].get(pkg, {})
    for p, g in perms:
        out.append(f"      {p}: granted={'true' if granted.get(p, g) else 'false'}")
    out += [f"BG=RUN_IN_BACKGROUND: {'ignore' if pkg in ST.s['bg'] else 'allow'}", f"IDLE={1 if pkg in ST.s['idle'] else 0}",
            f"SIZE={int(meta[2] * 1024)}"]
    return "\n".join(out) + "\n"


def sc_media():
    s = ST.s
    pos = int(s["pos"] + (time.time() % 300) * 1000)
    st = 3 if s["playing"] else 2
    return (
        "      package=com.spotify.tv.android\n"
        f"      state=PlaybackState {{state={st}, position={pos}, buffered position=0, speed=1.0, updated=1234, actions=823, custom actions=[], active item id=-1, error=null}}\n"
        "      metadata: size=3, description=Midnight City, M83, Hurry Up, We're Dreaming\n"
        "      package=com.netflix.ninja\n"
        "      state=PlaybackState {state=1, position=0, buffered position=0, speed=0.0, updated=99, actions=0, custom actions=[], active item id=-1, error=null}\n"
        "      metadata: size=0, description=null\n"
    )


def sc_audio():
    v, o = ST.s["vol"], ""
    for st in ("3", "4", "2", "5", "1"):
        o += f"S{st}={v.get(st, 5)}:15\n"
    return o


def sc_settings_state(script):
    out = ""
    for key, ns, name in re.findall(r'echo "(\w+)=\$\(settings get (\w+) (\w+)\)"', script):
        out += f"{key}={ST.s['settings'].get(f'{ns}:{name}', 'null')}\n"
    return out


def sc_bluetooth():
    if not ST.s["bt"]:
        return "  enabled: false\n  state: OFF\n"
    return ("  enabled: true\n  state: ON\n  name: MiTV-AFKR0\nBonded devices:\n"
            "  AA:BB:CC:DD:EE:01 [BR/EDR] Mi Remote\n  AA:BB:CC:DD:EE:02 [LE] Sony WH-1000XM4\n"
            "    Battery level: 78\n    connected: true\n")


def run_shell(script):
    s = script
    if "mWakefulness" in s:
        return 0, sc_status()
    if 'echo "MODEL=' in s:
        return 0, sc_static_props()
    if "P_$p" in s:
        return 0, sc_sysinfo()
    if "/proc/stat" in s:
        return 0, sc_perf()
    if "ps -A -o PID,RSS,NAME" in s:
        return 0, sc_ps()
    if "dumpsys package" in s and "BG=" in s:
        return 0, sc_app_info(s)
    if "dumpsys media_session" in s:
        return 0, sc_media()
    if 'echo "S3=' in s:
        return 0, sc_audio()
    if "settings get" in s and 'echo "' in s and "$(settings get" in s:
        return 0, sc_settings_state(s)
    if "query-activities" in s:
        return cmd_launchers_wrapped()
    if "dumpsys bluetooth_manager" in s:
        return 0, sc_bluetooth()
    if s.startswith("ls -laL"):
        a = shlex.split(clean_redirs(s))
        p = a[-1]
        node = ST.s["fs"].get(p)
        if not node:
            return 1, f"ls: {p}: No such file or directory\n"
        return cmd_ls(["-la", p])
    return sh_run(s)


def cmd_launchers_wrapped():
    return cmd_launchers()


# ------------------------------------------------------------------ adb komutları
def main():
    global ST
    argv = sys.argv[1:]
    target = None
    if argv[:1] == ["-s"]:
        target, argv = argv[1], argv[2:]
    if os.environ.get("MITV_FAKE_LATENCY") == "1":
        time.sleep(random.uniform(0.1, 0.3))
    cmd = argv[0] if argv else ""
    rest = argv[1:]
    out = sys.stdout

    if cmd == "logcat":
        # durum gerekmez; akış
        try:
            n = 0
            while True:
                out.write(log_line() + "\n")
                out.flush()
                time.sleep(0.25)
                n += 1
        except (BrokenPipeError, KeyboardInterrupt):
            return 0
    if cmd == "exec-out" and rest[:1] == ["screencap"]:
        sys.stdout.buffer.write(make_screen())
        sys.stdout.buffer.flush()
        return 0

    os.makedirs(STATE_DIR, exist_ok=True)
    ST = State()
    try:
        if cmd == "devices":
            out.write(f"List of devices attached\n{TARGET}\tdevice\n\n")
        elif cmd == "connect":
            out.write(f"already connected to {rest[0]}\n" if rest else "usage: adb connect\n")
        elif cmd == "disconnect":
            out.write(f"disconnected {rest[0] if rest else 'everything'}\n")
        elif cmd == "pair":
            out.write(f"Successfully paired to {rest[0]} [guid=adb-FAKE]\n")
        elif cmd == "tcpip":
            out.write("restarting in TCP mode port: 5555\n")
        elif cmd in ("kill-server", "start-server"):
            out.write("")
        elif cmd == "reboot":
            ST.s["boot"] = time.time()
            ST.dirty = True
        elif cmd == "shell":
            rc, o = run_shell(" ".join(rest))
            out.write(o)
            out.flush()
            return rc
        elif cmd == "pull":
            remote, local = rest[0], rest[1]
            node = ST.s["fs"].get(remote)
            if node is None and remote.startswith("/data/app/"):
                data = b"PK\x03\x04" + os.urandom(1024)
            elif node is None or node["d"]:
                sys.stderr.write(f"adb: error: remote object '{remote}' does not exist\n")
                return 1
            else:
                data = content_for(remote, node["size"])
            with open(local, "wb") as fh:
                fh.write(data)
            out.write(f"{remote}: 1 file pulled, 0 skipped. 12.3 MB/s ({len(data)} bytes in 0.001s)\n")
        elif cmd == "push":
            local, remote = rest[0], rest[1]
            if not os.path.exists(local):
                sys.stderr.write(f"adb: error: cannot stat '{local}'\n")
                return 1
            data = open(local, "rb").read()
            with open(blob_path(remote), "wb") as fh:
                fh.write(data)
            ST.s["fs"][remote] = {"d": False, "size": len(data), "m": time.strftime("%Y-%m-%d %H:%M")}
            ST.dirty = True
            out.write(f"{local}: 1 file pushed, 0 skipped. {len(data)} bytes\n")
        elif cmd == "install":
            path = rest[-1]
            if not os.path.exists(path):
                sys.stderr.write(f"adb: failed to stat {path}\n")
                return 1
            if "com.example.sideloaded" not in ST.s["extra_user"]:
                ST.s["extra_user"].append("com.example.sideloaded")
                ST.dirty = True
            out.write("Performing Streamed Install\nSuccess\n")
        else:
            sys.stderr.write(f"adb: unknown command {cmd}\n")
            return 1
        out.flush()
        return 0
    finally:
        ST.save()


if __name__ == "__main__":
    sys.exit(main())
