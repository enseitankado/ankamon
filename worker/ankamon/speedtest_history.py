# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Hız testi geçmişi ve zamanlanmış ölçüm (kullanıcı isteği 2026-12-15).

* record(conn): biten ölçümü speedtest_runs/speedtest_points tablolarına bir kez yazar (PHP Api\\SpeedTestApi::record ile aynı
  kilit ve «started» tekilliği; kim önce okursa o yazar). Pencere kapalıyken zamanlanmış ölçümün de geçmişe girmesi için gerekir.
* run_scheduled(conn, say): Sistem ▸ Zamanlanmış görevler'in «Hız testi» görevi (speedtest_run) — PHP «Testi başlat» ile aynı
  yoldan ölçümü root servise (speedtest.serve) istetir, bitmesini bekler, geçmişe yazar.
* prune(conn): eski koşuların ağ etkinliği verisini boşaltır, çok eski koşuları siler (grafikler zaten SQL'de kovalanır).
"""

from __future__ import annotations

import fcntl
import json
import os
import time

from . import speedtest

LOCK = "/tmp/ankamon-speedtest.lock"   # PHP SpeedTestApi::LOCK ile aynı
KEEP_ACTIVITY_DAYS = 14                 # ağ etkinliği (büyük JSON) bu kadar günden eskiyse silinir
KEEP_DAYS = 730                         # koşular bu kadar günden eskiyse silinir
WAIT_MAX = 900                          # sn; zamanlanmış ölçümün bitmesi için üst süre (PHP STALE_AFTER 600 + pay)
STARTUP_GRACE = 20                      # sn; PHP SpeedTestApi::STARTUP_GRACE
LINK_WAIT = 90                          # sn; hiçbir arabirimde bağlantı yokken beklenen süre (uykudan uyanma, açılış, kablo)


def _open_lock():
    """Kilit dosyası; root (runner) ve nobody (PHP) ortak kullanır. /tmp yapışkan olduğundan çekirdek (fs.protected_regular) başkasının
    oluşturduğu dosyayı O_CREAT ile açmayı root'a da yasaklar: kilidi önce PHP oluşturduysa her zamanlanmış ölçüm «Permission denied»
    ile düşüyordu, önce root oluşturduysa (0644) PHP açamıyordu (log penceresi, 2026-12-30). Var olan dosya bu yüzden O_CREAT'siz
    açılır, yeni oluşturulan herkese yazılabilir yapılır."""
    while True:
        try:
            return os.fdopen(os.open(LOCK, os.O_RDWR), "r+")
        except FileNotFoundError:
            pass
        try:
            fd = os.open(LOCK, os.O_RDWR | os.O_CREAT | os.O_EXCL, 0o666)
        except FileExistsError:   # arada PHP oluşturdu
            continue
        os.fchmod(fd, 0o666)      # umask'tan bağımsız
        return os.fdopen(fd, "r+")


def _read() -> dict:
    try:
        with open(speedtest.STATE, encoding="utf-8") as f:
            state = json.load(f)
    except (OSError, ValueError):
        return {"state": "none", "results": []}
    return state if isinstance(state, dict) else {"state": "none", "results": []}


def _alive(state: dict) -> bool:
    """PHP SpeedTestApi::read ile aynı canlılık kuralı: pid yaşıyor (ya da henüz yazılmadı ve başlangıç payı dolmadı)."""
    pid = int(state.get("pid") or 0)
    age = time.time() - int(state.get("started") or 0)
    alive = os.path.isdir(f"/proc/{pid}") if pid > 0 else age <= STARTUP_GRACE
    return alive and age <= 600


def record(conn) -> bool:
    """Durum dosyasındaki BİTMİŞ ölçümü geçmişe yazar (zaten yazılmışsa dokunmaz). True: yeni kayıt eklendi."""
    with _open_lock() as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        state = _read()
        if state.get("state") != "done" or state.get("recorded") or not state.get("started"):
            return False
        started = int(state["started"])
        ts = int(state.get("finished") or started)
        conn.execute(
            """INSERT INTO speedtest_runs (started, finished, interrupted, target, activity) VALUES (%s, %s, %s, %s::jsonb, %s::jsonb)
               ON CONFLICT DO NOTHING""",
            (started, state.get("finished"), bool(state.get("interrupted")), json.dumps(state.get("target")),
             json.dumps((state.get("activity") or [])[:300])))
        for r in state.get("results") or []:
            if r.get("skipped") or not r.get("name"):
                continue
            conn.execute(
                """INSERT INTO speedtest_points (started, name, ts, kind, ip, link_mbps, duplex, ping_ms, down_mbps, up_mbps, remote_ip, error)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) ON CONFLICT DO NOTHING""",
                (started, r["name"], ts, r.get("kind"), r.get("ip"), r.get("link_mbps"), r.get("duplex"), r.get("ping_ms"),
                 r.get("down_mbps"), r.get("up_mbps"), r.get("remote_ip"), r.get("error")))
        if state.get("state") == "done" and _read().get("started") == state.get("started"):
            state["recorded"] = True
            speedtest.write_state(state)
        return True


def prune(conn) -> None:
    conn.execute("UPDATE speedtest_runs SET activity = NULL WHERE activity IS NOT NULL AND started < extract(epoch FROM now() - %s * interval '1 day')",
                 (KEEP_ACTIVITY_DAYS,))
    conn.execute("DELETE FROM speedtest_runs WHERE started < extract(epoch FROM now() - %s * interval '1 day')", (KEEP_DAYS,))


def _wait_link(say) -> None:
    """Hiçbir arabirimde bağlantı + IPv4 yoksa LINK_WAIT kadar bekler. Sunucu uykudan uyanınca ya da yeni açılınca kaçan ölçüm hemen
    çalışır, ağ kartı ise birkaç saniye sonra bağlanır; ölçüm bu arada boş bitip hata yazıyordu (2026-12-30)."""
    deadline = time.monotonic() + LINK_WAIT
    told = False
    while not any(speedtest.link_info(n)["carrier"] and speedtest.ipv4_of(n) for n in speedtest.interfaces()):
        if time.monotonic() >= deadline:
            return   # ölçüm yine yapılır: arabirim başına neden (kablo yok, adres yok) sonuçta yazar
        if not told:
            told = True
            say("info", "Ağ bağlantısı henüz yok; bağlanması bekleniyor.")
        time.sleep(3)


def _why_empty(results: list) -> str:
    """Hiçbir arabirim ölçülemediyse nedenleri: «eth0: Bağlantı yok (kablo/Wi-Fi bağlı değil)»."""
    return "; ".join(f"{r['name']}: {r['error']}" for r in results if r.get("name") and r.get("error"))


def run_scheduled(conn, say) -> str:
    """Ölçümü başlatır (zaten sürüyorsa onu bekler), bitince geçmişe yazar. Döner: görev özeti."""
    started_here = False
    _wait_link(say)
    with _open_lock() as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        state = _read()
        if not (state.get("state") == "running" and _alive(state)):
            initial = {"state": "running", "started": int(time.time()), "pid": 0, "total": 0, "steps_total": 0, "step": 0, "interfaces": [],
                       "partial": None, "activity": [], "activity_windows": 0, "activity_note": "", "current": None, "current_ip": "",
                       "phase": "start", "phase_label": "Hazırlanıyor", "live": None,
                       "target": {"name": speedtest.TARGET_NAME, "host": speedtest.HOST, "ip": ""}, "results": []}
            speedtest.write_state(initial)   # yer değiştirerek yazar: dosyayı PHP oluşturduysa da yazılabilir (bkz. _open_lock)
            with open(speedtest.REQUEST, "w", encoding="utf-8") as f:
                f.write(str(int(time.time())))
            started_here = True
    say("info", "Hız testi başlatıldı." if started_here else "Bir ölçüm zaten sürüyor; bitmesi bekleniyor.")
    deadline = time.monotonic() + WAIT_MAX
    while time.monotonic() < deadline:
        time.sleep(2)
        state = _read()
        if state.get("state") == "done" or (state.get("state") == "running" and not _alive(state)):
            break
    else:
        raise RuntimeError("Hız testi beklenen sürede bitmedi.")
    if _read().get("state") == "running":   # süreç ölmüş: yarım kalan ölçüm
        state = _read()
        state["state"], state["interrupted"] = "done", True
        speedtest.write_state(state)
    record(conn)
    prune(conn)
    measured = _read().get("results") or []
    results = [r for r in measured if not r.get("skipped") and r.get("down_mbps") is not None]
    if not results:
        why = _why_empty(measured)
        raise RuntimeError("Hız testi hiçbir arabirimde ölçüm veremedi" + (f" ({why})" if why else "") + ".")
    return "; ".join(f"{r['name']}: ↓ {r['down_mbps']:.0f} Mb/s, ↑ {(r.get('up_mbps') or 0):.0f} Mb/s" for r in results)[:500]
