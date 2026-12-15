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
    with open(LOCK, "a+") as lock:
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
            with open(speedtest.STATE, "w", encoding="utf-8") as f:
                json.dump(state, f, ensure_ascii=False)
        return True


def prune(conn) -> None:
    conn.execute("UPDATE speedtest_runs SET activity = NULL WHERE activity IS NOT NULL AND started < extract(epoch FROM now() - %s * interval '1 day')",
                 (KEEP_ACTIVITY_DAYS,))
    conn.execute("DELETE FROM speedtest_runs WHERE started < extract(epoch FROM now() - %s * interval '1 day')", (KEEP_DAYS,))


def run_scheduled(conn, say) -> str:
    """Ölçümü başlatır (zaten sürüyorsa onu bekler), bitince geçmişe yazar. Döner: görev özeti."""
    started_here = False
    with open(LOCK, "a+") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        state = _read()
        if not (state.get("state") == "running" and _alive(state)):
            initial = {"state": "running", "started": int(time.time()), "pid": 0, "total": 0, "steps_total": 0, "step": 0, "interfaces": [],
                       "partial": None, "activity": [], "activity_windows": 0, "activity_note": "", "current": None, "current_ip": "",
                       "phase": "start", "phase_label": "Hazırlanıyor", "live": None,
                       "target": {"name": speedtest.TARGET_NAME, "host": speedtest.HOST, "ip": ""}, "results": []}
            with open(speedtest.STATE, "w", encoding="utf-8") as f:
                json.dump(initial, f, ensure_ascii=False)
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
        with open(speedtest.STATE, "w", encoding="utf-8") as f:
            json.dump(state, f, ensure_ascii=False)
    record(conn)
    prune(conn)
    results = [r for r in (_read().get("results") or []) if not r.get("skipped") and r.get("down_mbps") is not None]
    if not results:
        raise RuntimeError("Hız testi hiçbir arabirimde ölçüm veremedi.")
    return "; ".join(f"{r['name']}: ↓ {r['down_mbps']:.0f} Mb/s, ↑ {(r.get('up_mbps') or 0):.0f} Mb/s" for r in results)[:500]
