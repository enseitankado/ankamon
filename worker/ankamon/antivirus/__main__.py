# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Ankamon — ETAP akıllı tahtaları için merkezi log, izleme ve yönetim sunucusu
# Copyright (C) 2026 Özgür Koca <ozgurkoca@gmail.com>
# https://github.com/enseitankado/ankamon
#
# Bu program özgür yazılımdır: Free Software Foundation tarafından yayımlanan
# GNU Affero Genel Kamu Lisansı'nın 3. sürümü ya da (tercihinize bağlı olarak)
# daha sonraki herhangi bir sürümü koşulları altında yeniden dağıtabilir ve/veya
# değiştirebilirsiniz.
#
# Bu program yararlı olması umuduyla dağıtılmaktadır, ancak HİÇBİR GARANTİSİ
# YOKTUR; satılabilirlik veya belirli bir amaca uygunluk garantisi dahi
# verilmez. Ayrıntılar için GNU Affero Genel Kamu Lisansı'na bakınız.
#
# Bu programla birlikte GNU Affero Genel Kamu Lisansı'nın bir kopyasını (LICENSE
# dosyası) almış olmalısınız. Almadıysanız <https://www.gnu.org/licenses/>
# adresine bakınız.
#
# Bu dosyadan (sınıf, işlev ya da işlev içi kod bloğu dahil) alınan her türlü
# parça da AGPL-3.0-or-later ile lisanslıdır: parçayı kullanan türev eser aynı
# lisansla yayımlanmalı, bu telif/atıf bildirimi ve değişiklik notu
# korunmalıdır; değiştirilmiş sürüm ağ üzerinden hizmet olarak sunulursa
# kullanıcılarına kaynak kodu sunulmalıdır (AGPLv3 madde 4, 5, 7(b) ve 13).

"""Antivirüs süreci (supervisord: antivirus): kuyruk, taramalar, imza güncelleme, karantina istekleri, saklama."""

from __future__ import annotations

import glob
import logging
import os
import random
import select
import shutil
import threading
import time

from .. import activity, db
from ..executor.jobs import _device_access
from . import LEVELS, central, defender, engine, local, pool, quarantine, remote, settings, store
from .device_agent import lesson_now

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("ankamon.antivirus")

TICK = 3
POLL = 8
UPDATE_EVERY = 4 * 3600
UPDATE_RETRY = 1800
RETRY_WAIT = 60            # motor/bellek beklerken kuyruktaki taramanın yeniden denenmesi

_threads: dict[int, threading.Thread] = {}
_not_before: dict[int, float] = {}
_update_now = threading.Event()


class Hold(Exception):
    """Tarama kuyruğa geri döner (ör. ders saati, bellek bekleniyor)."""


def scan_config(conn, scan: dict, opts: dict) -> dict:
    row = conn.execute("SELECT value FROM settings WHERE key = 'lesson_times'").fetchone()
    times = (row["value"] if row else None) or {}
    return {"kind": scan["kind"], "paths": list(scan["paths"] or []), "scan_windows_parts": bool(opts["scan_windows_parts"]),
            "lesson_days": times.get("days") or [], "lessons": [[x["start"], x["end"]] for x in times.get("lessons") or [] if x.get("start") and x.get("end")],
            "engine_version": engine.device_bundle().get("version") or "1.5.5"}


def wanted(conn, scan_id: int, cfg: dict, off_lesson: bool) -> tuple[str | None, int, bool]:
    r = conn.execute("""SELECT s.control, s.level, d.session_username IS NOT NULL AND d.session_username <> '' AS session
                        FROM av_scans s JOIN devices d ON d.id = s.device_id WHERE s.id = %s""", (scan_id,)).fetchone()
    if r is None:
        return "cancel", 1, False      # tarama ya da cihaz silindi
    want = r["control"] if r["control"] in ("pause", "cancel") else None
    if not want and off_lesson and lesson_now(cfg):
        want = "hold"
    return want, r["level"], bool(r["session"])


# ---- Motor seçimi -------------------------------------------------------------------------------------------------

def choose(conn, access, scan: dict, cfg: dict, opts: dict) -> tuple[str, str, dict]:
    """(motor, neden, yoklama). Karma model: küçük dizin ve belleği az cihaz merkezde, tam tarama yerelde."""
    if scan["family"] == "windows":
        return "defender", "Windows cihazda Microsoft Defender kullanılır", {}
    if scan["family"] not in ("linux", None):
        raise remote.RemoteError("Bu işletim sisteminde antivirüs taraması desteklenmiyor.")
    if scan["kind"] == "reference":
        return "central", "Referans taraması: kararı Ankamon verir", {}
    if scan["engine"] == "central":
        return "central", scan["engine_reason"] or "kullanıcı seçti", {}
    sig = engine.signatures()
    if not sig:
        raise Hold("İmzaların indirilmesi bekleniyor.")
    p = local.probe(access, scan["ip"], engine.device_bundle().get("version", ""), sig["version"])
    bad = local.unsuitable(p, opts["min_free_mb"])
    if scan["engine"] == "local":
        if bad and p.get("running") and p.get("scan") == str(scan["id"]):
            bad = ""
        if bad:
            raise remote.RemoteError("Yerel tarama başlatılmadı: " + bad + ".")
        return "local", scan["engine_reason"] or "kullanıcı seçti", p
    if scan["kind"] == "dir":
        central.put_agent(access, scan["ip"])
        store.update(conn, scan["id"], phase="dosyalar sayılıyor")
        central.listing(access, scan, cfg)
        info = central.plan(scan["id"])
        mb = info["bytes"] >> 20
        if info["files"] <= opts["central_max_files"] and mb <= opts["central_max_mb"]:
            return "central", f"küçük dizin ({info['files']} dosya, {mb} MB)", p
        if bad:
            return "central", "yerel tarama yapılamıyor: " + bad, p
        central.cleanup(scan["id"])
        return "local", f"büyük dizin ({info['files']} dosya, {mb} MB)", p
    if bad:
        return "central", "yerel tarama yapılamıyor: " + bad, p
    return "local", "tam tarama", p


# ---- Tarama iş parçacığı ------------------------------------------------------------------------------------------

def scan_worker(scan_id: int) -> None:
    conn = db.connect()
    scan = None
    try:
        scan = store.get(conn, scan_id)
        if not scan:
            return
        opts = settings(conn)
        cfg = scan_config(conn, scan, opts)
        access = _device_access(conn)
        conn.execute("UPDATE av_scans SET status = 'running', note = '', started_at = COALESCE(started_at, now()), heartbeat_at = now() WHERE id = %s", (scan_id,))
        eng, why, p = choose(conn, access, scan, cfg, opts)
        if eng != scan["engine"]:
            store.update(conn, scan_id, engine=eng, engine_reason=why)
        scan = store.get(conn, scan_id)
        {"central": run_central, "local": run_local, "defender": run_defender}[eng](conn, access, scan, cfg, opts, p)
    except Hold as e:
        _not_before[scan_id] = time.monotonic() + RETRY_WAIT
        store.update(conn, scan_id, status="queued", phase="", note=str(e))
    except engine.EngineError as e:
        _not_before[scan_id] = time.monotonic() + RETRY_WAIT
        store.update(conn, scan_id, status="queued", phase="", note=str(e))
    except remote.Unreachable as e:
        store.update(conn, scan_id, status="device_off", phase="", note=f"Cihaza ulaşılamıyor; açılınca kaldığı yerden sürecek. ({e})"[:400])
        _not_before[scan_id] = time.monotonic() + 30
    except remote.RemoteError as e:
        close(conn, scan, "error", str(e))
    except Exception as e:  # noqa: BLE001 — bir taramanın hatası ötekileri durdurmasın
        log.exception("tarama #%s", scan_id)
        try:
            close(conn, scan, "error", f"Beklenmeyen hata: {e}")
        except Exception:  # noqa: BLE001
            log.exception("tarama #%s kapatılamadı", scan_id)
    finally:
        conn.close()


def close(conn, scan: dict, status: str, note: str = "") -> None:
    store.update(conn, scan["id"], status=status, phase="", **({"note": note} if note else {}))
    central.cleanup(scan["id"])
    _not_before.pop(scan["id"], None)
    row = conn.execute("SELECT found FROM av_scans WHERE id = %s", (scan["id"],)).fetchone()
    text = {"done": "bitti", "partial": "yarım kaldı", "error": "hata ile bitti", "cancelled": "iptal edildi"}[status]
    found = (row or {}).get("found") or 0
    activity.record(conn, f"Antivirüs taraması {text}: {scan['name']} — " + (f"{found} zararlı bulundu" if found else "zararlı bulunmadı"),
                    "error" if found or status == "error" else "info", "antivirus")


def run_central(conn, access, scan, cfg, opts, _p) -> None:
    hold = [False]

    def control():
        want, level, session = wanted(conn, scan["id"], cfg, scan["off_lesson"])
        if want == "hold":
            hold[0] = True
            want = "pause"
        return want, level, session
    result = central.run(conn, access, scan, cfg, opts, control)
    if result == "paused":
        if hold[0]:
            raise Hold("Ders saati: ara verildi, ders dışında sürecek.")
        store.update(conn, scan["id"], status="paused", phase="", control=None)
    else:
        close(conn, scan, result)


def run_local(conn, access, scan, cfg, opts, p) -> None:
    sid = scan["id"]
    if not (p.get("running") and p.get("scan") == str(sid)):
        local.start(conn, access, scan, cfg, opts, p)
    sent, fails, crashes, hold, eff = None, 0, 0, False, None
    while True:
        want, level, _session = wanted(conn, sid, cfg, scan["off_lesson"])
        stop = {"pause": "pause", "hold": "pause", "cancel": "cancel"}.get(want or "", "")
        hold = want == "hold"
        scan = store.get(conn, sid)
        if scan is None:
            return
        try:
            if sent != (level, stop, eff):
                local.control(access, scan, level, stop, eff)
                sent = (level, stop, eff)
            state, st = local.poll(conn, access, scan)
            # Ajanın ders/oturum nedeniyle uyguladığı kademe dilimin CPU/IO payına da yansır.
            eff = st.get("level_effective") if st.get("level_effective") in LEVELS else None
            fails = 0
        except remote.Unreachable:
            fails += 1
            if fails >= 3:
                raise
            time.sleep(POLL)
            continue
        if state == "yok":
            raise remote.RemoteError("Cihazdaki tarama dosyaları silinmiş; taramayı yeniden başlatın.")
        if state == "durdu" and not st.get("more"):
            fin = st.get("finished")
            if fin in ("done", "partial", "cancelled"):
                local.finish(conn, access, scan, fin != "cancelled")
                note = ""
                if fin == "partial":
                    note = "Tarama sırasında çıkarılan disk: " + ", ".join(_area_names(scan, st))
                return close(conn, scan, fin, note)
            if fin == "error":
                text = str(st.get("phase", "hata"))[:300]
                local.finish(conn, access, scan, False)
                return close(conn, scan, "error", text)
            if stop:
                local.stop(access, scan)
                if stop == "cancel":
                    local.finish(conn, access, scan, False)
                    return close(conn, scan, "cancelled")
                if hold:
                    raise Hold("Ders saati: ara verildi, ders dışında sürecek.")
                return store.update(conn, sid, status="paused", phase="", control=None)
            crashes += 1
            if crashes > 3:
                raise remote.RemoteError("Cihazdaki tarama birimi art arda durdu.")
            local.start(conn, access, scan, cfg, opts, local.probe(access, scan["ip"], engine.device_bundle().get("version", ""), scan["sig_version"]))
        time.sleep(0.2 if st.get("more") else POLL)


def _area_names(scan, st) -> list[str]:
    return [str(x) for x in st.get("partial_names") or st.get("partial") or []]


def run_defender(conn, access, scan, cfg, opts, _p) -> None:
    sid = scan["id"]
    info = defender.prepare(access, scan["ip"])
    if info.get("error"):
        raise remote.RemoteError(info["error"])
    state, st = defender.poll(conn, access, scan) if scan["files_done"] or scan["sig_version"] else ("yok", {})
    if not (state == "aktif" and st.get("id") == sid):
        defender.start(access, scan, cfg, scan["paths"] if scan["kind"] == "dir" else info["paths"])
    store.update(conn, sid, sig_version=str(info.get("sig", "")), engine_version=str(info.get("engine", "")),
                 note=f"Defender imzası {info['age']} günlük." if int(info.get("age") or 0) > opts["sig_warn_days"] else "")
    sent, fails, idle = None, 0, 0
    while True:
        want, level, _s = wanted(conn, sid, cfg, scan["off_lesson"])
        stop = {"pause": "pause", "hold": "pause", "cancel": "cancel"}.get(want or "", "")
        scan = store.get(conn, sid)
        if scan is None:
            return
        try:
            if sent != (level, stop):
                defender.control(access, scan, level, stop)
                sent = (level, stop)
            time.sleep(POLL)
            state, st = defender.poll(conn, access, scan)
            fails = 0
        except remote.Unreachable:
            fails += 1
            if fails >= 3:
                raise
            time.sleep(POLL)
            continue
        if state == "aktif":
            idle = 0
            continue
        fin = st.get("finished")
        if fin in ("done", "partial", "cancelled", "error"):
            defender.finish(access, scan)
            return close(conn, scan, fin, "Bazı konumlar taranamadı." if fin == "partial" else "Defender taraması çalışmadı." if fin == "error" else "")
        if fin == "paused" or stop:
            if want == "hold":
                raise Hold("Ders saati: ara verildi, ders dışında sürecek.")
            return store.update(conn, sid, status="paused", phase="", control=None)
        # Görev henüz başlamamış olabilir (yavaş cihaz); art arda durmuş görünürse hata.
        idle += 1
        if idle >= 5:
            raise remote.RemoteError("Defender taraması beklenmedik biçimde durdu.")


# ---- Kuyruk -------------------------------------------------------------------------------------------------------

def schedule(conn, opts: dict) -> None:
    for sid in [s for s, t in _threads.items() if not t.is_alive()]:
        _threads.pop(sid).join()
    now = time.monotonic()
    rows = conn.execute(
        """SELECT s.id, s.status, s.control, s.off_lesson, s.kind, s.device_id, d.online AND d.ssh_ok AND d.ip IS NOT NULL AS ready, s.note,
                  s.engine, host(d.ip) AS ip
           FROM av_scans s JOIN devices d ON d.id = s.device_id
           WHERE s.status IN ('queued', 'running', 'paused', 'device_off')
           ORDER BY (s.status IN ('running', 'device_off')) DESC, s.id""").fetchall()
    lesson_cfg = None
    for r in rows:
        if r["id"] in _threads:
            continue
        if r["control"] == "cancel" and r["status"] != "running":
            cancel_idle(conn, r)
            continue
        if r["control"] == "pause" and r["status"] in ("queued", "device_off"):
            conn.execute("UPDATE av_scans SET status = 'paused', control = NULL, note = '' WHERE id = %s", (r["id"],))
            continue
        if r["status"] == "paused":
            if r["control"] != "resume":
                continue
            conn.execute("UPDATE av_scans SET status = 'queued', control = NULL, note = '' WHERE id = %s", (r["id"],))
        if not r["ready"]:
            if r["status"] == "queued" and not r["note"]:
                conn.execute("UPDATE av_scans SET note = 'Cihaz çevrim dışı; açılınca başlayacak.' WHERE id = %s", (r["id"],))
            elif r["status"] == "running":
                # Önceki süreçten kalan, cihazı şimdi kapalı tarama.
                conn.execute("UPDATE av_scans SET status = 'device_off', note = 'Cihaz kapalı; açılınca kaldığı yerden sürecek.' WHERE id = %s", (r["id"],))
            continue
        if _not_before.get(r["id"], 0) > now:
            continue
        if r["off_lesson"] and r["status"] != "running":
            if lesson_cfg is None:
                lesson_cfg = scan_config(conn, {"kind": "", "paths": []}, opts)
            if lesson_now(lesson_cfg):
                conn.execute("UPDATE av_scans SET note = 'Ders dışı saat bekleniyor.' WHERE id = %s AND note <> 'Ders dışı saat bekleniyor.'", (r["id"],))
                continue
        if len(_threads) >= max(1, int(opts["max_parallel"])):
            break
        t = threading.Thread(target=scan_worker, args=(r["id"],), name=f"tarama-{r['id']}", daemon=True)
        _threads[r["id"]] = t
        t.start()


def cancel_idle(conn, r: dict) -> None:
    """Çalışmayan taramanın iptali: cihazdaki kalıntı, ulaşılabiliyorsa temizlenir."""
    conn.execute("""UPDATE av_scans SET status = 'cancelled', control = NULL, finished_at = now(), phase = '', note = '' WHERE id = %s""", (r["id"],))
    central.cleanup(r["id"])
    if r["ready"] and r["engine"] in ("local", "defender"):
        scan = store.get(conn, r["id"])
        access = _device_access(conn)

        def clean():
            try:
                if r["engine"] == "local":
                    remote.run(access, scan["ip"], local._FINISH, str(scan["id"]), timeout=90)
                else:
                    defender.finish(access, scan)
            except (remote.Unreachable, remote.RemoteError) as e:
                log.info("iptal temizliği yapılamadı (#%s): %s", r["id"], e)
        threading.Thread(target=clean, daemon=True).start()


# ---- Yan döngüler -------------------------------------------------------------------------------------------------

def publish_engine(conn, opts: dict) -> None:
    sig = engine.signatures()
    b = engine.device_bundle()
    conn.execute(
        """UPDATE av_engine_state SET engine_version = %s, sig_version = %s, sig_built_at = %s, sig_count = %s, device_bundle = %s,
             central_state = %s, updated_at = now() WHERE id = 1""",
        (b.get("version") or "1.5.5", sig.get("version", ""), sig.get("built"), sig.get("sigs", 0), b.get("version", ""), engine.central.state))
    if sig:
        pool.refresh_counts(conn, sig["version"], b.get("version") or "1.5.5", opts["clean_days"])


def update_loop() -> None:
    """İmza güncelleme taramadan bağımsızdır: birkaç saatte bir ve "İmzaları güncelle" istenince."""
    wait = 5.0
    while True:
        _update_now.wait(wait)
        _update_now.clear()
        try:
            with db.connect() as conn:
                conn.execute("UPDATE av_engine_state SET update_running = true WHERE id = 1")
                before = engine.signatures().get("version", "")
                err = engine.update_signatures()
                after = engine.signatures().get("version", "")
                conn.execute(
                    """UPDATE av_engine_state SET update_running = false, update_error = %s, sig_checked_at = now(),
                         sig_updated_at = CASE WHEN %s THEN now() ELSE sig_updated_at END WHERE id = 1""", (err, after != before and bool(after)))
                if err:
                    log.warning("imza güncelleme: %s", err)
                elif after != before:
                    activity.record(conn, f"Antivirüs imzaları güncellendi ({after})", "info", "antivirus")
                publish_engine(conn, settings(conn))
                wait = UPDATE_RETRY if err else UPDATE_EVERY + random.uniform(0, 1800)
        except Exception:  # noqa: BLE001
            log.exception("imza güncelleme döngüsü")
            wait = UPDATE_RETRY


def side_loop() -> None:
    """Karantina istekleri, cihazdan kaldırma, referans taraması, saklama süresi."""
    last_daily = last_pub = 0.0
    while True:
        try:
            with db.connect() as conn:
                while True:
                    opts = settings(conn)
                    access = _device_access(conn)
                    for f in quarantine.pending(conn):
                        quarantine.run_one(conn, access, f)
                    uninstalls(conn, access)
                    if time.monotonic() - last_pub > 30:
                        last_pub = time.monotonic()
                        publish_engine(conn, opts)
                        reference(conn, opts)
                    if time.monotonic() - last_daily > 6 * 3600:
                        last_daily = time.monotonic()
                        retention(conn, opts)
                    time.sleep(TICK)
        except Exception:  # noqa: BLE001
            log.exception("yan döngü")
            time.sleep(15)


def uninstalls(conn, access) -> None:
    rows = conn.execute(
        """SELECT e.device_id, host(d.ip) AS ip, device_os_family(d.id) AS family FROM av_device_engine e JOIN devices d ON d.id = e.device_id
           WHERE e.request = 'uninstall' AND d.online AND d.ssh_ok AND d.ip IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM av_scans s WHERE s.device_id = e.device_id AND s.status IN ('running', 'paused', 'device_off'))""").fetchall()
    for r in rows:
        try:
            note = local.uninstall(access, r["ip"])
            conn.execute("UPDATE av_device_engine SET request = NULL, bundle_version = '', sig_version = '', note = %s, updated_at = now() WHERE device_id = %s",
                         (note, r["device_id"]))
        except (remote.Unreachable, remote.RemoteError) as e:
            conn.execute("UPDATE av_device_engine SET note = %s, updated_at = now() WHERE device_id = %s", (f"Kaldırma bekliyor: {e}"[:200], r["device_id"]))
            time.sleep(5)


def reference(conn, opts: dict) -> None:
    """Referans cihaz seçiliyse günde bir: yalnız onun sistem dosyaları yeniden taranır, sonuçları öteki cihazlar kullanır."""
    dev = opts["reference_device_id"]
    if not dev or not engine.signatures():
        return
    if conn.execute("SELECT 1 FROM av_scans WHERE kind = 'reference' AND device_id = %s AND created_at > now() - interval '22 hours'", (dev,)).fetchone():
        return
    if conn.execute("SELECT 1 FROM devices WHERE id = %s AND online AND ssh_ok", (dev,)).fetchone():
        store.enqueue(conn, dev, "reference", [], 2, "central", True, "", None, "Ankamon (referans)")


def retention(conn, opts: dict) -> None:
    days = int(opts["retention_days"])
    n = conn.execute("DELETE FROM av_scans WHERE finished_at < now() - make_interval(days => %s)", (days,)).rowcount
    # Karantinadaki ya da henüz karar verilmemiş bulgu silinmez.
    conn.execute("""DELETE FROM av_findings WHERE last_seen_at < now() - make_interval(days => %s)
                    AND status IN ('ignored', 'restored', 'gone')""", (days,))
    conn.execute("DELETE FROM av_pool WHERE verified_at < now() - interval '120 days'")
    pool.prune_inventory(conn)
    alive = {str(r["id"]) for r in conn.execute("SELECT id FROM av_scans WHERE status IN ('queued', 'running', 'paused', 'device_off')").fetchall()}
    for path in glob.glob(central.SCANS + "/*"):
        if os.path.basename(path) not in alive:
            shutil.rmtree(path, ignore_errors=True)
    if n:
        log.info("saklama süresi dolan %d tarama silindi", n)


def main() -> None:
    for d in (engine.DATA, engine.DB, engine.TMP, central.SCANS, pool.INVENTORY):
        os.makedirs(d, mode=0o755 if d in (engine.DATA, engine.DB) else 0o700, exist_ok=True)
    for path in glob.glob(engine.TMP + "/*"):
        os.unlink(path)
    threading.Thread(target=update_loop, name="imza", daemon=True).start()
    threading.Thread(target=side_loop, name="yan", daemon=True).start()
    while True:
        try:
            with db.connect() as conn:
                conn.execute("LISTEN ankamon_antivirus")
                conn.execute("UPDATE av_engine_state SET update_running = false WHERE id = 1")
                while True:
                    schedule(conn, settings(conn))
                    engine.central.tick()
                    if select.select([conn.fileno()], [], [], TICK)[0]:
                        conn.pgconn.consume_input()
                    while (n := conn.pgconn.notifies()) is not None:
                        if n.extra == b"update":
                            _update_now.set()
        except Exception:  # noqa: BLE001
            log.exception("ana döngü")
            time.sleep(5)


if __name__ == "__main__":
    main()
