#!/usr/bin/env python3
"""
Duman testi: sunucuyu MITV_DEMO=1 ile boş bir portta başlatır, tüm /api
uç noktalarını ve güvenlik kontrollerini sınar.

Kullanım:  python3 tools/smoke_test.py
"""

import http.client
import http.server
import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RESULTS = []
H = {"X-MiTV": "1"}


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


PORT = free_port()
COVERED = set()


def req(method, path, body=None, headers=None, raw_body=None, host=None, cookie=None, read=True):
    h = dict(H) if method == "POST" else {}
    h.update(headers or {})
    if host:
        h["Host"] = host
    if cookie:
        h["Cookie"] = cookie
    data = raw_body
    if body is not None:
        data = json.dumps(body).encode()
        h["Content-Type"] = "application/json"
    conn = http.client.HTTPConnection("127.0.0.1", PORT, timeout=60)
    conn.request(method, path, body=data, headers=h)
    r = conn.getresponse()
    if not read:
        return r, conn
    payload = r.read()
    conn.close()
    COVERED.add((method, urllib.parse.urlparse(path).path))
    return r, payload


def jreq(method, path, body=None, **kw):
    r, p = req(method, path, body, **kw)
    try:
        return r.status, json.loads(p.decode("utf-8")), r
    except ValueError:
        return r.status, p, r


def check(name, cond, detail=""):
    RESULTS.append((name, bool(cond), detail))


def expect(name, method, path, body=None, status=200, keys=(), pred=None, **kw):
    try:
        st, data, r = jreq(method, path, body, **kw)
    except Exception as e:  # noqa
        check(name, False, f"istisna: {e!r}")
        return None
    ok = st == status
    miss = [k for k in keys if not isinstance(data, dict) or k not in data]
    if miss:
        ok = False
    if ok and pred:
        try:
            ok = bool(pred(data))
        except Exception as e:  # noqa
            ok, miss = False, [f"pred hatası {e!r}"]
    check(name, ok, "" if ok else f"HTTP {st} eksik={miss} gövde={str(data)[:160]}")
    return data


def start_server():
    tmp = tempfile.mkdtemp(prefix="mitv_smoke_")
    env = dict(os.environ, MITV_DEMO="1", MITV_PANEL_PORT=str(PORT), MITV_DATA_DIR=os.path.join(tmp, "data"),
               MITV_FAKE_STATE=os.path.join(tmp, "fake", "state.json"), MITV_PANEL_HOST="127.0.0.1")
    p = subprocess.Popen([sys.executable, str(ROOT / "server.py")], env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    for _ in range(60):
        try:
            st, _, _ = jreq("GET", "/api/auth/state")
            if st == 200:
                return p, tmp
        except OSError:
            time.sleep(0.2)
    p.kill()
    raise SystemExit("Sunucu başlamadı:\n" + (p.stdout.read() if p.stdout else ""))


def serve_apk_url():
    d = tempfile.mkdtemp()
    open(os.path.join(d, "t.apk"), "wb").write(b"PK\x03\x04" + b"0" * 500)

    class Q(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *a, **k):
            super().__init__(*a, directory=d, **k)

        def log_message(self, *a):
            pass

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Q)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def run_tests():
    q = urllib.parse.quote
    # ---- Genel / yapılandırma
    expect("auth/state", "GET", "/api/auth/state", keys=("required", "ok", "version"), pred=lambda d: d["demo"] is True)
    expect("config GET", "GET", "/api/config", keys=("devices", "active", "aliases", "pinned"))
    expect("config POST", "POST", "/api/config", {"devices": [{"name": "Salon", "target": "192.168.31.252:5555"}], "aliases": {"com.spotify.tv.android": "Müzik"}, "pinned": ["com.spotify.tv.android"]}, keys=("ok",))
    expect("config kalıcı", "GET", "/api/config", pred=lambda d: d["aliases"].get("com.spotify.tv.android") == "Müzik")
    expect("host_info", "GET", "/api/host_info", keys=("lan_url", "version"))
    expect("activity", "GET", "/api/activity", keys=("items",))
    expect("connect", "POST", "/api/connect", {"action": "connect"}, keys=("ok", "output"))
    expect("connect pair", "POST", "/api/connect", {"action": "pair", "code": "123456"}, keys=("ok",))
    expect("connect pair hatalı kod", "POST", "/api/connect", {"action": "pair", "code": "12"}, status=400)
    expect("watchdog GET", "GET", "/api/watchdog", keys=("enabled",))
    expect("watchdog POST", "POST", "/api/watchdog", {"enabled": True}, keys=("ok",))
    # ---- Durum
    st = expect("status", "GET", "/api/status", keys=("connected", "model", "mem_total", "disk_total", "focus_pkg", "wake", "vol", "latency_ms"),
                pred=lambda d: d["connected"] and d["mem_total"] > 0 and d["model"] and d["vol_max"] == "15")
    expect("sysinfo", "GET", "/api/sysinfo", keys=("model", "android", "wlan_ip", "ssid", "kernel"),
           pred=lambda d: d["ssid"] == "Salon_5G" and d["link_speed"] == "433" and d["apps_user"] > 3)
    p1 = expect("perf", "GET", "/api/perf", keys=("cpu_total", "mem_total", "temps", "net_rx"), pred=lambda d: d["cpu_total"] > 0 and d["temps"])
    expect("processes", "GET", "/api/processes", keys=("items",), pred=lambda d: d["items"] and d["items"][0]["rss_mb"] >= d["items"][-1]["rss_mb"])
    expect("audio", "GET", "/api/audio", keys=("streams",), pred=lambda d: len(d["streams"]) == 5 and d["streams"][0]["max"] == 15)
    expect("now_playing", "GET", "/api/now_playing", keys=("active", "sessions"),
           pred=lambda d: d["active"]["package"] == "com.spotify.tv.android" and d["active"]["title"] == "Midnight City" and d["active"]["state_name"] == "playing")
    # ---- Kumanda
    expect("key", "POST", "/api/key", {"key": "down", "count": 3}, keys=("ok",), pred=lambda d: d["ok"])
    expect("key long", "POST", "/api/key", {"key": "center", "long": True}, pred=lambda d: d["ok"])
    expect("key code", "POST", "/api/key", {"code": 85}, pred=lambda d: d["ok"])
    expect("key bilinmeyen", "POST", "/api/key", {"key": "yok"}, status=400)
    expect("now_playing duraklatıldı", "GET", "/api/now_playing", pred=lambda d: d["active"]["state_name"] == "paused")
    expect("text ascii", "POST", "/api/text", {"text": "merhaba dunya", "enter": True}, pred=lambda d: d["ok"])
    expect("text Türkçe", "POST", "/api/text", {"text": "çğıöşü İstanbul"}, keys=("ok", "warning"))
    expect("tap", "POST", "/api/tap", {"x": 100, "y": 200}, pred=lambda d: d["ok"])
    expect("swipe", "POST", "/api/tap", {"x": 100, "y": 200, "x2": 400, "y2": 200, "ms": 300}, pred=lambda d: d["ok"])
    expect("open_url", "POST", "/api/open_url", {"url": "https://example.com"}, pred=lambda d: d["ok"])
    expect("open_url hatalı", "POST", "/api/open_url", {"url": "javascript:1"}, status=400)
    expect("volume set", "POST", "/api/volume", {"level": 11}, pred=lambda d: d["ok"])
    expect("volume doğrulama", "GET", "/api/audio", pred=lambda d: d["streams"][0]["level"] == 11)
    expect("volume geçersiz sayı", "POST", "/api/volume", {"level": "abc"}, pred=lambda d: d["ok"])
    expect("tap geçersiz sayı", "POST", "/api/tap", {"x": "abc", "y": None}, pred=lambda d: d["ok"])
    expect("sunucu hâlâ yaşıyor", "GET", "/api/status", keys=("connected",))
    # ---- Ekran
    r, png = req("GET", "/api/screenshot")
    check("screenshot png", r.status == 200 and png.startswith(b"\x89PNG") and len(png) > 5000, f"HTTP {r.status} {len(png)} bayt")
    expect("record start", "POST", "/api/record/start", {"seconds": 3, "mbps": 4}, keys=("ok",))
    expect("record çifte başlatma", "POST", "/api/record/start", {"seconds": 3}, status=400)
    done = None
    for _ in range(40):
        st_, d, _ = jreq("GET", "/api/record/status")
        if d.get("state") in ("done", "error"):
            done = d
            break
        time.sleep(0.5)
    check("record status → done", done and done["state"] == "done", str(done))
    r, vid = req("GET", "/api/record/download")
    check("record download", r.status == 200 and len(vid) > 100 and "mitv-kayit" in r.getheader("Content-Disposition", ""), f"HTTP {r.status}")
    expect("record stop", "POST", "/api/record/stop", {}, keys=("ok",))
    expect("display night", "POST", "/api/display", {"action": "night", "mode": "yes"}, pred=lambda d: d["ok"])
    expect("display size", "POST", "/api/display", {"action": "size", "w": 1920, "h": 1080, "dpi": 320}, pred=lambda d: d["ok"])
    expect("display size doğrulama", "GET", "/api/sysinfo", pred=lambda d: "1920x1080" in d["wm_size"])
    expect("display density", "POST", "/api/display", {"action": "density", "dpi": 400}, pred=lambda d: d["ok"])
    expect("display overscan", "POST", "/api/display", {"action": "overscan", "l": 1, "t": 2, "r": 3, "b": 4}, pred=lambda d: d["ok"])
    expect("display reset", "POST", "/api/display", {"action": "reset"}, pred=lambda d: d["ok"])
    expect("display geçersiz boyut", "POST", "/api/display", {"action": "size", "w": "abc", "h": 10}, status=400)
    expect("display geçersiz eylem", "POST", "/api/display", {"action": "x"}, status=400)
    expect("screensaver start", "POST", "/api/screensaver", {"action": "start"}, pred=lambda d: d["ok"])
    expect("screensaver stop", "POST", "/api/screensaver", {"action": "stop"}, pred=lambda d: d["ok"])
    # ---- Ayarlar
    expect("settings_state", "GET", "/api/settings_state", keys=("stay_on", "font_scale", "cec_enabled", "time_24"), pred=lambda d: d["font_scale"] == "1.0")
    expect("setting font_scale", "POST", "/api/setting", {"key": "font_scale", "value": 1.15}, pred=lambda d: d["ok"])
    expect("setting kalıcı", "GET", "/api/settings_state", pred=lambda d: d["font_scale"] == "1.15")
    expect("setting bool", "POST", "/api/setting", {"key": "show_touches", "value": True}, pred=lambda d: d["ok"])
    expect("setting enum hatalı", "POST", "/api/setting", {"key": "surround", "value": "9"}, status=400)
    expect("setting bilinmeyen", "POST", "/api/setting", {"key": "rm -rf", "value": 1}, status=400)
    expect("setting float geçersiz", "POST", "/api/setting", {"key": "font_scale", "value": "abc"}, status=400)
    expect("tweaks", "POST", "/api/tweaks", {"anim_scale": "0.5", "stay_on": "0", "screen_timeout": "900000", "font_scale": "1.0"}, pred=lambda d: d["ok"])
    expect("open_setting", "POST", "/api/open_setting", {"setting": "wifi"}, pred=lambda d: d["ok"])
    expect("open_setting bilinmeyen", "POST", "/api/open_setting", {"setting": "x"}, status=400)
    expect("dns", "POST", "/api/dns", {"mode": "hostname", "specifier": "dns.adguard-dns.com"}, pred=lambda d: d["ok"])
    expect("dns doğrulama", "GET", "/api/sysinfo", pred=lambda d: d["dns_spec"] == "dns.adguard-dns.com" and d["dns_mode"] == "hostname")
    expect("dns enjeksiyon", "POST", "/api/dns", {"mode": "hostname", "specifier": "a; reboot"}, status=400)
    expect("proxy set", "POST", "/api/proxy", {"host": "192.168.1.5", "port": 8080}, pred=lambda d: d["ok"])
    expect("proxy clear", "POST", "/api/proxy", {"host": ""}, pred=lambda d: d["ok"])
    expect("timezone", "POST", "/api/timezone", {"tz": "Europe/Istanbul"}, pred=lambda d: d["ok"])
    expect("timezone hatalı", "POST", "/api/timezone", {"tz": "x; id"}, status=400)
    expect("hdmi_cec GET", "GET", "/api/hdmi_cec", keys=("enabled", "auto_off", "auto_wake", "vol"))
    expect("hdmi_cec POST", "POST", "/api/hdmi_cec", {"enabled": False, "vol_ctrl": True}, pred=lambda d: d["ok"])
    expect("hdmi_cec doğrulama", "GET", "/api/hdmi_cec", pred=lambda d: d["enabled"] is False and d["vol"] is True)
    expect("hdmi_cec onetouchplay", "POST", "/api/hdmi_cec", {"action": "onetouchplay"}, pred=lambda d: d["ok"])
    expect("bluetooth GET", "GET", "/api/bluetooth", keys=("state", "devices", "raw"), pred=lambda d: d["state"] == "açık" and any(x["name"] for x in d["devices"]))
    expect("bluetooth POST", "POST", "/api/bluetooth", {"enabled": False}, pred=lambda d: d["ok"])
    expect("bluetooth kapalı", "GET", "/api/bluetooth", pred=lambda d: d["state"] == "kapalı")
    expect("wifi", "POST", "/api/wifi", {"enabled": True}, pred=lambda d: d["ok"])
    expect("net_test", "GET", "/api/net_test?host=1.1.1.1&count=3", keys=("ok", "loss", "avg_ms"), pred=lambda d: d["loss"] == 0 and d["avg_ms"] > 0)
    expect("net_test enjeksiyon", "GET", "/api/net_test?host=" + q("a;b"), status=400)
    expect("scan_network", "GET", "/api/scan_network?base=127.0.0.1", keys=("net", "devices"))
    # ---- Uygulamalar
    a = expect("apps user", "GET", "/api/apps?mode=user", keys=("apps", "aliases", "pinned"), pred=lambda d: any(x["pkg"] == "com.spotify.tv.android" for x in d["apps"]))
    expect("apps system", "GET", "/api/apps?mode=system", pred=lambda d: len(d["apps"]) > 10)
    expect("apps all", "GET", "/api/apps?mode=all", pred=lambda d: len(d["apps"]) > 20)
    expect("app_info", "GET", "/api/app_info?pkg=com.spotify.tv.android", keys=("version", "perms", "size_mb"),
           pred=lambda d: d["version"] == "8.9.28" and d["perms"] and d["size_mb"] > 50 and d["system"] is False)
    expect("app_info sistem", "GET", "/api/app_info?pkg=com.mitv.gallery", pred=lambda d: d["system"] is True)
    expect("app_info geçersiz", "GET", "/api/app_info?pkg=a;b", status=400)
    for act in ("launch", "stop", "clear_cache", "clear_data", "whitelist", "unwhitelist", "restrict_bg", "allow_bg", "open_info"):
        expect(f"app_action {act}", "POST", "/api/app_action", {"pkg": "com.phlox.tvwebbrowser", "action": act}, pred=lambda d: d["ok"])
    expect("app_action grant", "POST", "/api/app_action", {"pkg": "com.spotify.tv.android", "action": "grant", "permission": "android.permission.RECORD_AUDIO"}, pred=lambda d: d["ok"])
    expect("app_info izin verildi", "GET", "/api/app_info?pkg=com.spotify.tv.android", pred=lambda d: any(p["name"].endswith("RECORD_AUDIO") and p["granted"] for p in d["perms"]))
    expect("app_action disable", "POST", "/api/app_action", {"pkg": "com.rectv.rectv1", "action": "disable"}, pred=lambda d: d["ok"])
    expect("apps disabled", "GET", "/api/apps?mode=disabled", pred=lambda d: any(x["pkg"] == "com.rectv.rectv1" for x in d["apps"]))
    expect("app_action enable", "POST", "/api/app_action", {"pkg": "com.rectv.rectv1", "action": "enable"}, pred=lambda d: d["ok"])
    expect("app_action geçersiz", "POST", "/api/app_action", {"pkg": "x", "action": "format"}, status=400)
    expect("app_action pkg enjeksiyon", "POST", "/api/app_action", {"pkg": "a;reboot", "action": "stop"}, status=400)
    expect("apps_bulk", "POST", "/api/apps_bulk", {"action": "disable", "pkgs": ["com.mitv.gallery", "com.mitv.videoplayer"]}, keys=("done",), pred=lambda d: d["done"] == 2)
    expect("apps_bulk geçersiz", "POST", "/api/apps_bulk", {"action": "wipe", "pkgs": []}, status=400)
    expect("launchers", "GET", "/api/launchers", keys=("items", "current"), pred=lambda d: len(d["items"]) == 2 and "matinee" in d["current"])
    expect("launcher set", "POST", "/api/launcher", {"action": "set", "component": "com.google.android.apps.tv.launcherx/.home.HomeActivity"}, pred=lambda d: d["ok"])
    expect("launcher değişti", "GET", "/api/launchers", pred=lambda d: "launcherx" in d["current"])
    expect("launcher disable_google", "POST", "/api/launcher", {"action": "disable_google"}, pred=lambda d: d["ok"])
    expect("launcher enable_google", "POST", "/api/launcher", {"action": "enable_google"}, pred=lambda d: d["ok"])
    expect("launcher geçersiz", "POST", "/api/launcher", {"action": "set", "component": "a b"}, status=400)
    b = expect("bloatware", "GET", "/api/bloatware", keys=("items", "extra", "removed"), pred=lambda d: any(i["state"] == "disabled" for i in d["items"]) and d["extra"])
    expect("bloatware uninstall", "POST", "/api/app_action", {"pkg": "com.mitv.tvhome.michannel", "action": "uninstall"}, pred=lambda d: d["ok"])
    expect("bloatware removed listesi", "GET", "/api/bloatware",
           pred=lambda d: "com.mitv.tvhome.michannel" in d["removed"] and next(i for i in d["items"] if i["pkg"] == "com.mitv.tvhome.michannel")["state"] == "removed")
    expect("bloatware restore", "POST", "/api/app_action", {"pkg": "com.mitv.tvhome.michannel", "action": "restore"}, pred=lambda d: d["ok"])
    expect("bloatware restore sonrası", "GET", "/api/bloatware", pred=lambda d: "com.mitv.tvhome.michannel" not in d["removed"])
    # ---- APK
    r, zbytes = req("GET", "/api/pull_apk?pkg=com.spotify.tv.android")
    check("pull_apk split → zip", r.status == 200 and zbytes[:2] == b"PK" and r.getheader("Content-Type") == "application/zip", f"HTTP {r.status} {r.getheader('Content-Type')}")
    r, abytes = req("GET", "/api/pull_apk?pkg=com.phlox.tvwebbrowser")
    check("pull_apk tek", r.status == 200 and "apk" in r.getheader("Content-Disposition", ""), f"HTTP {r.status}")
    big = b"PK\x03\x04" + os.urandom(3 * 1024 * 1024)
    expect("install_apk (akış 3MB)", "POST", "/api/install_apk?name=t.apk&downgrade=1&grant=1", raw_body=big, headers={"Content-Type": "application/octet-stream"}, pred=lambda d: d["ok"])
    expect("install_apk boş", "POST", "/api/install_apk", raw_body=b"", status=400, headers={"Content-Type": "application/octet-stream"})
    expect("apps kurulum sonrası", "GET", "/api/apps?mode=user", pred=lambda d: any(x["pkg"] == "com.example.sideloaded" for x in d["apps"]))
    srv = serve_apk_url()
    expect("install_url", "POST", "/api/install_url", {"url": f"http://127.0.0.1:{srv.server_address[1]}/t.apk"}, pred=lambda d: d["ok"])
    expect("install_url hatalı", "POST", "/api/install_url", {"url": "ftp://x"}, status=400)
    srv.shutdown()
    # ---- Dosyalar
    f = expect("files /sdcard", "GET", "/api/files?path=/sdcard", keys=("path", "entries"),
               pred=lambda d: d["entries"][0]["is_dir"] and any(e["name"] == "Download" for e in d["entries"]))
    dl = expect("files Download", "GET", "/api/files?path=" + q("/sdcard/Download"), keys=("entries",),
                pred=lambda d: {"Çalışma Notları (son).txt", "it's a test.mp4"} <= {e["name"] for e in d["entries"]})
    expect("files dışarı yol", "GET", "/api/files?path=" + q("/sdcard/../data"), status=400)
    expect("files olmayan klasör", "GET", "/api/files?path=/sdcard/yok", status=502)
    expect("search_files", "GET", "/api/search_files?q=" + q("test"), keys=("items",), pred=lambda d: any("it's a test" in i["name"] for i in d["items"]))
    expect("search_files hatalı", "GET", "/api/search_files?q=" + q("a;b"), status=400)
    for name in ("Çalışma Notları (son).txt", "it's a test.mp4"):
        for inline in ("0", "1"):
            r, data = req("GET", "/api/download_file?inline=" + inline + "&path=" + q("/sdcard/Download/" + name))
            cd = r.getheader("Content-Disposition", "")
            if inline == "1" and name.endswith(".mp4"):  # 52 MB > 40 MB önizleme sınırı
                check(f"download_file {name} inline büyük dosya reddedilir", r.status == 400, f"HTTP {r.status}")
                continue
            check(f"download_file {name} inline={inline}", r.status == 200 and len(data) > 10 and "filename*=UTF-8''" in cd, f"HTTP {r.status} cd={cd[:90]}")
    r, data = req("GET", "/api/download_file?path=" + q("/sdcard/Pictures/Ekran Görüntüsü 1.png") + "&inline=1")
    check("download_file png önizleme", r.status == 200 and data[:4] == b"\x89PNG" and r.getheader("Content-Type") == "image/png", f"HTTP {r.status}")
    expect("download_file kök", "GET", "/api/download_file?path=/sdcard", status=400)
    expect("download_file olmayan", "GET", "/api/download_file?path=/sdcard/yok.txt", status=502)
    up = os.urandom(2 * 1024 * 1024)
    expect("upload_file (akış)", "POST", "/api/upload_file?dir=" + q("/sdcard/Download") + "&name=" + q("yüklenen dosya.bin"), raw_body=up,
           headers={"Content-Type": "application/octet-stream"}, pred=lambda d: d["ok"])
    expect("upload doğrulama", "GET", "/api/files?path=/sdcard/Download", pred=lambda d: any(e["name"] == "yüklenen dosya.bin" and e["size"] == len(up) for e in d["entries"]))
    r, back = req("GET", "/api/download_file?path=" + q("/sdcard/Download/yüklenen dosya.bin"))
    check("upload → download aynı içerik", back == up, f"{len(back)} != {len(up)}")
    expect("file_op mkdir", "POST", "/api/file_op", {"op": "mkdir", "path": "/sdcard/Yeni Klasör"}, pred=lambda d: d["ok"])
    expect("file_op copy", "POST", "/api/file_op", {"op": "copy", "paths": ["/sdcard/Download/Çalışma Notları (son).txt"], "dest": "/sdcard/Yeni Klasör"}, pred=lambda d: d["ok"])
    expect("file_op rename", "POST", "/api/file_op", {"op": "rename", "path": "/sdcard/Yeni Klasör/Çalışma Notları (son).txt", "name": "o'zel not.txt"}, pred=lambda d: d["ok"])
    expect("file_op move", "POST", "/api/file_op", {"op": "move", "paths": ["/sdcard/Yeni Klasör/o'zel not.txt"], "dest": "/sdcard/Documents"}, pred=lambda d: d["ok"])
    expect("file_op sonuç", "GET", "/api/files?path=/sdcard/Documents", pred=lambda d: any(e["name"] == "o'zel not.txt" for e in d["entries"]))
    expect("file_op open", "POST", "/api/file_op", {"op": "open", "path": "/sdcard/Movies/Belgesel 4K.mp4"}, pred=lambda d: d["ok"])
    expect("file_op delete", "POST", "/api/file_op", {"op": "delete", "paths": ["/sdcard/Yeni Klasör", "/sdcard/Documents/o'zel not.txt"]}, pred=lambda d: d["ok"])
    expect("file_op delete sonrası", "GET", "/api/files?path=/sdcard", pred=lambda d: not any(e["name"] == "Yeni Klasör" for e in d["entries"]))
    expect("file_op kök silme", "POST", "/api/file_op", {"op": "delete", "paths": ["/sdcard"]}, status=400)
    expect("file_op geçersiz", "POST", "/api/file_op", {"op": "format"}, status=400)
    expect("storage_hogs", "GET", "/api/storage_hogs", keys=("items",), pred=lambda d: d["items"] and d["items"][0]["mb"] >= d["items"][-1]["mb"])
    # ---- Terminal
    expect("shell", "POST", "/api/shell", {"cmd": "echo merhaba"}, keys=("ok", "output", "rc"), pred=lambda d: d["output"] == "merhaba")
    expect("shell hatalı komut", "POST", "/api/shell", {"cmd": "yokkomut"}, keys=("ok",), pred=lambda d: d["ok"] is False and d["rc"] == 127)
    expect("shell boş", "POST", "/api/shell", {"cmd": ""}, status=400)
    expect("logcat", "GET", "/api/logcat?lines=40", keys=("output",), pred=lambda d: len(d["output"].splitlines()) >= 20)
    expect("logcat filtre", "GET", "/api/logcat?filter=wifi", keys=("output",))
    expect("logcat geçersiz filtre", "GET", "/api/logcat?filter=" + q("a;b"), status=400)
    r, conn = req("GET", "/api/logcat_stream?level=W", read=False)
    lines = []
    t0 = time.time()
    while len(lines) < 3 and time.time() - t0 < 10:
        ln = r.fp.readline().decode("utf-8", "replace")
        if ln.startswith("data:"):
            lines.append(ln)
    conn.close()
    COVERED.add(("GET", "/api/logcat_stream"))
    check("logcat_stream SSE ≥3 satır", len(lines) >= 3 and r.getheader("Content-Type") == "text/event-stream", f"{len(lines)} satır")
    # ---- Otomasyon
    m = expect("macros GET", "GET", "/api/macros", keys=("macros",), pred=lambda d: any(x["id"] == "cinema" for x in d["macros"]))
    macros = m["macros"] + [{"id": "test", "name": "Deneme", "icon": "bolt", "steps": [{"type": "key", "key": "up"}, {"type": "wait", "ms": 100}, {"type": "text", "text": "x"},
                                                                                       {"type": "launch", "pkg": "com.spotify.tv.android"}, {"type": "volume", "level": 4},
                                                                                       {"type": "shell", "cmd": "echo hi"}, {"type": "url", "url": "https://a.b"}, {"type": "system", "action": "trim_cache"}]}]
    expect("macros POST", "POST", "/api/macros", {"macros": macros}, keys=("ok",))
    expect("macro_run", "POST", "/api/macro_run", {"id": "test"}, keys=("ok", "results"), pred=lambda d: d["ok"] and len(d["results"]) == 8)
    expect("macro_run hızlı adımlar", "POST", "/api/macro_run", {"steps": [{"type": "key", "key": "home"}], "name": "x"}, pred=lambda d: d["ok"])
    expect("macro_run bilinmeyen", "POST", "/api/macro_run", {"id": "yok"}, status=404)
    expect("macro legacy", "POST", "/api/macro", {"name": "night"}, pred=lambda d: d["ok"])
    expect("macro_run hatalı adım", "POST", "/api/macro_run", {"steps": [{"type": "key", "key": "yok"}]}, pred=lambda d: d["ok"] is False)
    expect("schedules POST", "POST", "/api/schedules", {"schedules": [{"id": "s1", "name": "Gece", "time": "23:30", "days": [0, 1, 2], "steps": [{"type": "key", "key": "sleep"}]}]}, keys=("ok",))
    expect("schedules GET", "GET", "/api/schedules", keys=("schedules",), pred=lambda d: d["schedules"][0]["time"] == "23:30")
    expect("schedules hatalı saat", "POST", "/api/schedules", {"schedules": [{"time": "25:99"}]}, status=400)
    expect("sleep_timer set", "POST", "/api/sleep_timer", {"minutes": 30}, pred=lambda d: d["remaining"] == 1800)
    expect("sleep_timer get", "GET", "/api/sleep_timer", keys=("remaining",), pred=lambda d: 1700 < d["remaining"] <= 1800)
    expect("sleep_timer iptal", "POST", "/api/sleep_timer", {"minutes": 0}, pred=lambda d: d["remaining"] == 0)
    for act in ("trim_cache", "ram_boost", "sleep", "wakeup", "reboot", "recovery", "bootloader", "poweroff"):
        expect(f"system_action {act}", "POST", "/api/system_action", {"action": act}, pred=lambda d: d["ok"])
    expect("system_action geçersiz", "POST", "/api/system_action", {"action": "rm"}, status=400)
    expect("activity dolu", "GET", "/api/activity", pred=lambda d: len(d["items"]) > 5)

    # ---- Güvenlik
    r, _ = req("POST", "/api/key", raw_body=b'{"key":"up"}', headers={"X-MiTV": ""})
    check("güvenlik: X-MiTV olmadan POST → 403", r.status == 403, f"HTTP {r.status}")
    r, _ = req("POST", "/api/shell", raw_body=b'{"cmd":"id"}', headers={"X-MiTV": "1", "Origin": "http://evil.example", "Content-Type": "text/plain"})
    check("güvenlik: yabancı Origin → 403", r.status == 403, f"HTTP {r.status}")
    r, _ = req("GET", "/api/status", host="evil.example")
    check("güvenlik: Host evil.example (API) → 403", r.status == 403, f"HTTP {r.status}")
    r, _ = req("GET", "/", host="evil.example:8765")
    check("güvenlik: Host evil.example (statik) → 403", r.status == 403, f"HTTP {r.status}")
    r, _ = req("GET", "/", host="192.168.1.20:8765")
    check("güvenlik: LAN IP Host → 200", r.status == 200, f"HTTP {r.status}")
    r, _ = req("GET", "/api/status", host="localhost:8765")
    check("güvenlik: localhost Host → 200", r.status == 200, f"HTTP {r.status}")
    expect("güvenlik: hedef enjeksiyonu", "GET", "/api/status?target=" + q("x;reboot"), status=400)
    r, body = req("GET", "/index.html")
    check("statik index.html", r.status in (200, 404), f"HTTP {r.status}")
    r, _ = req("GET", "/api/yok")
    check("bilinmeyen uç nokta → 404", r.status == 404, f"HTTP {r.status}")
    r, _ = req("POST", "/api/key", raw_body=b"{bozuk json")
    check("bozuk JSON → 400 (çökmez)", r.status == 400, f"HTTP {r.status}")
    expect("hâlâ yaşıyor", "GET", "/api/status", keys=("connected",))

    # ---- PIN
    st_, d, r = jreq("POST", "/api/auth/set_pin", {"pin": "12"})
    check("PIN çok kısa → 400", st_ == 400, f"HTTP {st_}")
    st_, d, r = jreq("POST", "/api/auth/set_pin", {"pin": "4321"})
    cookie = (r.getheader("Set-Cookie") or "").split(";")[0]
    check("PIN ayarla", st_ == 200 and d.get("required") and cookie.startswith("mitv_auth="), f"HTTP {st_} {d} {cookie[:20]}")
    st_, d, _ = jreq("GET", "/api/status")
    check("PIN: çerezsiz → 401", st_ == 401 and d.get("auth") is True, f"HTTP {st_}")
    st_, d, _ = jreq("GET", "/api/auth/state")
    check("PIN: auth/state public + ok=false", st_ == 200 and d["required"] and not d["ok"], str(d))
    st_, d, _ = jreq("POST", "/api/auth/login", {"pin": "0000"})
    check("PIN: yanlış → 401", st_ == 401, f"HTTP {st_}")
    st_, d, r = jreq("POST", "/api/auth/login", {"pin": "4321"})
    c2 = (r.getheader("Set-Cookie") or "").split(";")[0]
    check("PIN: login → 200 + çerez", st_ == 200 and c2.startswith("mitv_auth="), f"HTTP {st_}")
    st_, d, _ = jreq("GET", "/api/status", cookie=c2)
    check("PIN: çerezli → 200", st_ == 200 and d.get("connected"), f"HTTP {st_}")
    r, _ = req("GET", "/api/screenshot")
    check("PIN: screenshot çerezsiz → 401", r.status == 401, f"HTTP {r.status}")
    st_, d, r = jreq("POST", "/api/auth/set_pin", {"pin": ""}, cookie=c2)
    check("PIN kapat", st_ == 200 and not d.get("required"), f"HTTP {st_}")
    st_, d, _ = jreq("GET", "/api/status")
    check("PIN kapalı: çerezsiz → 200", st_ == 200, f"HTTP {st_}")


def main():
    proc, tmp = start_server()
    try:
        run_tests()
    finally:
        proc.terminate()
        try:
            proc.wait(5)
        except subprocess.TimeoutExpired:
            proc.kill()
    sys.path.insert(0, str(ROOT))
    os.environ["MITV_DEMO"] = "1"
    import server  # noqa
    missing = sorted(set(server.ROUTES) - COVERED)
    for m in missing:
        check(f"kapsam: {m[0]} {m[1]}", False, "test edilmedi")
    ok = sum(1 for _, o, _ in RESULTS if o)
    for name, o, detail in RESULTS:
        if not o:
            print(f"  ✗ {name}: {detail}")
    print(f"\n{ok}/{len(RESULTS)} test geçti; {len(server.ROUTES)} uç nokta, {len(server.ROUTES) - len(missing)} kapsandı")
    sys.exit(0 if ok == len(RESULTS) else 1)


if __name__ == "__main__":
    main()
