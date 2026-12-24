# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi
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

"""Kontrollü kapatma yürütücüsü — supervisord programı "shutdown-ops" (root). Ayrıntı: paket belgesi (__init__)."""

from __future__ import annotations

import json
import logging
import os
import pwd
import re
import time

from .. import db
from . import REQ_DIR, STATE_DIR, dbsteps, services
from . import status as status_mod
from .status import Status

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("ankamon.shutdown")

START_FILE = REQ_DIR + "/start.json"
CANCEL_FILE = REQ_DIR + "/cancel"
SKIP_FILE = REQ_DIR + "/skip"  # süren görevleri beklemeyi bırak (ShutdownApi::skipWait)
READY_FILE = STATE_DIR + "/ready"
BACKUP_STATUS = "/run/ankamon/backup-status.json"

JOBS_WAIT_SECONDS = 300      # «Süren görevlerin bitmesini bekle»: en çok 5 dk, bitmeyenler yarıda kalır
UNLOCK_WAIT_SECONDS = 120    # görev beklenmese de kilit açma görevleri bu kadar beklenir
BACKUP_WAIT_SECONDS = 3 * 3600
COUNTDOWN_MAX = 900

BACKUP_KINDS = (("backup_config", "config", "Yapılandırma yedeği"),
                ("backup_full", "full", "Tam veritabanı yedeği"),
                ("backup_files", "files", "Dosya yedeği"))


class Aborted(Exception):
    """Kapatma servisler durmadan önce durdu: phase "cancelled" (kullanıcı vazgeçti) ya da "failed" (adım başarısız)."""

    def __init__(self, phase: str, message: str):
        super().__init__(message)
        self.phase = phase


def fmt(seconds: float) -> str:
    s = max(0, int(round(seconds)))
    if s < 60:
        return f"{s} sn"
    m, s = divmod(s, 60)
    return f"{m} dk {s} sn" if s else f"{m} dk"


def cancelled() -> bool:
    return os.path.exists(CANCEL_FILE)


def check_cancel() -> None:
    if cancelled():
        raise Aborted("cancelled", "Kapatmadan vazgeçildi; Ankamon çalışmayı sürdürüyor.")


def prepare_dirs() -> None:
    nobody = pwd.getpwnam("nobody")
    os.makedirs(REQ_DIR, exist_ok=True)
    os.chown(REQ_DIR, nobody.pw_uid, nobody.pw_gid)
    os.chmod(REQ_DIR, 0o700)
    os.makedirs(STATE_DIR, exist_ok=True)
    os.chmod(STATE_DIR, 0o755)


def read_request() -> dict | None:
    """start.json'u alır ve siler; biçimi bozuksa yok sayar (yazan backend Core\\Shutdown::start)."""
    try:
        with open(START_FILE, encoding="utf-8") as f:
            req = json.load(f)
    except FileNotFoundError:
        return None
    except (OSError, ValueError) as e:
        log.warning("bozuk kapatma isteği: %s", e)
        req = None
    try:
        os.remove(START_FILE)
    except FileNotFoundError:
        pass
    if not isinstance(req, dict) or not re.fullmatch(r"[a-f0-9]{16,64}", str(req.get("id", ""))):
        return None
    req["countdown"] = max(0, min(COUNTDOWN_MAX, int(req.get("countdown") or 0)))
    opts = req.get("options") if isinstance(req.get("options"), dict) else {}
    req["options"] = {k: bool(opts.get(k)) for k in ("notify", "wait_jobs", "unlock", "backup_config", "backup_full",
                                                     "backup_files", "poweroff")}
    return req


def build_steps(opts: dict, power: bool, locks: dict) -> list[tuple[str, str]]:
    steps = []
    if opts["notify"]:
        steps.append(("notify", "Açık oturumlara geri sayımlı uyarı"))
    steps.append(("sessions", "Oturumları kapat, girişi engelle"))
    steps.append(("schedulers", "Zamanlanmış görevleri ve ağ taramasını durdur"))
    if opts["unlock"] and (locks["screen"] or locks["input"]):
        steps.append(("unlock", "Ankamon'un koyduğu ekran ve giriş kilitlerini aç"))
    if opts["wait_jobs"]:
        steps.append(("jobs", "Süren görevlerin bitmesini bekle"))
    steps += [(key, label) for key, _, label in BACKUP_KINDS if opts[key]]
    steps += [("services", "Servisleri durdur"), ("database", "Veritabanını temiz kapat"), ("sync", "Diske yazmayı tamamla")]
    if opts["poweroff"] and power:
        steps.append(("power", "Bilgisayarı kapat"))
    return steps


def countdown(st: Status, conn, req: dict) -> None:
    if not st.has("notify"):
        return
    keep = req.get("session") or ""
    others = dbsteps.other_sessions(conn, keep)
    if not others or not req["countdown"]:
        st.step("notify", "skipped", "Başka açık oturum yok" if not others else "Geri sayım süresi verilmedi")
        return
    ends = time.time() + req["countdown"]
    st.data["countdown_ends_at"] = ends
    st.phase("countdown", f"Açık oturumlara geri sayım: kapatma {fmt(req['countdown'])} sonra başlayacak.")
    st.step("notify", "running", f"{others} açık oturum · {fmt(req['countdown'])}")
    while time.time() < ends:
        check_cancel()
        time.sleep(0.5)
    st.step("notify", "done", f"{others} açık oturum uyarıldı")


def take_skip() -> bool:
    """Yönetici «Beklemeden sürdür» dedi mi (dosya tek kullanımlık)."""
    try:
        os.remove(SKIP_FILE)
        return True
    except FileNotFoundError:
        return False


def wait_jobs(st: Status, conn, key: str, only: list[int] | None, limit: int) -> list[dict]:
    """Görevler bitene, süre dolana ya da yönetici beklemeyi bırakana dek bekler; bitmeyenleri döner."""
    deadline = time.time() + limit
    while True:
        check_cancel()
        open_ = dbsteps.open_jobs(conn, only)
        if not open_ or time.time() >= deadline:
            return open_
        if take_skip():
            log.info("görev beklemesi yönetici isteğiyle bırakıldı (%d görev)", len(open_))
            st.data["wait_skipped"] = True
            return open_
        names = ", ".join(j["title"] for j in open_[:3]) + (" …" if len(open_) > 3 else "")
        left = f"(en çok {fmt(deadline - time.time())} daha)"
        st.detail(key, f"{len(open_)} görev sürüyor: {names} {left}", public=f"{len(open_)} görev sürüyor {left}")
        time.sleep(1)


def read_backup_status() -> dict:
    try:
        with open(BACKUP_STATUS, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def backups(st: Status, conn, req: dict) -> None:
    chosen = [(key, kind, label) for key, kind, label in BACKUP_KINDS if st.has(key)]
    if not chosen:
        return
    if services.programs().get("backup") != "RUNNING":
        st.step(chosen[0][0], "failed", "Yedekleme servisi (backup) çalışmıyor")
        raise Aborted("failed", "Yedekleme servisi (backup) çalışmıyor; yedek alınamadı. Kapatma durduruldu, Ankamon çalışmayı "
                                "sürdürüyor. Servisi Sistem ▸ Altyapı ▸ Servisler'den başlatın ya da yedeği seçmeden yeniden deneyin.")
    request_id = "kapat-" + req["id"][:16]
    t0 = time.time()
    dbsteps.request_backups(conn, [kind for _, kind, _ in chosen], request_id)
    st.data["message"] = "Yedekler alınıyor…"
    for key, _, _ in chosen:
        st.step(key, "running" if key == chosen[0][0] else "pending", "Yedekleme servisi isteği alıyor (en çok 10 sn)…")
    deadline = t0 + BACKUP_WAIT_SECONDS
    finished: set[str] = set()
    # İsteğin alındığı an: türün sonucu ancak bundan sonra yazıldıysa bu isteğindir. backup.sh isteği aldıktan sonra türleri
    # sırayla alır, zamanlanmış yedeklerini ise ondan sonra ve en az 10 sn önceki turda — o sırada biten zamanlanmış bir yedek
    # bu isteğin sonucu sanılmaz (sanılsaydı servisler asıl istenen döküm sürerken durdurulurdu).
    consumed_at = None
    while True:
        check_cancel()
        if consumed_at is None and not dbsteps.backup_request_pending(conn):
            consumed_at = time.time()
        bs = read_backup_status()
        for key, kind, label in chosen:
            if key in finished or consumed_at is None:
                continue
            res = bs.get(kind) or {}
            if bs.get("running") == kind:
                st.data["message"] = f"{label} alınıyor…"
                st.step(key, "running", f"Sürüyor ({fmt(time.time() - t0)})")
            elif (res.get("at") or 0) >= consumed_at - 2 and bs.get("running") != kind:
                finished.add(key)
                if res.get("ok"):
                    st.step(key, "done", res.get("message") or "Alındı")
                else:
                    st.step(key, "failed", res.get("message") or "Alınamadı")
                    raise Aborted("failed", f"{label} alınamadı: {res.get('message') or 'bilinmeyen hata'}. Kapatma durduruldu, "
                                            "Ankamon çalışmayı sürdürüyor. Yedek sorununu giderin ya da yedeği seçmeden yeniden deneyin.")
        if bs.get("request") == request_id:
            for key, kind, label in chosen:
                if key not in finished:  # türün sonucu bu isteğe ait değil (çok hızlı bitip kaçtıysa) — sonuca göre
                    res = bs.get(kind) or {}
                    if not res.get("ok"):
                        st.step(key, "failed", res.get("message") or "Alınamadı")
                        raise Aborted("failed", f"{label} alınamadı. Kapatma durduruldu, Ankamon çalışmayı sürdürüyor.")
                    st.step(key, "done", res.get("message") or "Alındı")
            return
        if time.time() >= deadline:
            raise Aborted("failed", f"Yedekler {fmt(BACKUP_WAIT_SECONDS)} içinde bitmedi. Kapatma durduruldu, Ankamon çalışmayı sürdürüyor.")
        time.sleep(1)


def stop_services(st: Status, conn) -> None:
    order = services.service_order(services.programs())
    st.step("services", "running", f"{len(order)} servis durdurulacak")
    for i, name in enumerate(order, 1):
        st.detail("services", f"Durduruluyor ({i}/{len(order)}): {name}")
        if not services.stop(name):
            st.warn(f"{name} servisi durdurulamadı (supervisord süresi doldu).")
        st.data["stopped"].append(name)
        st.save()
        if name == "runner":
            n = dbsteps.fail_open_jobs(conn)
            if n:
                st.warn(f"{n} görev bitmeden durdu (görev geçmişinde «Ankamon kapatıldığı için yarıda kaldı»).")
    st.step("services", "done", f"{len(order)} servis durduruldu")


def run(req: dict) -> None:
    opts = req["options"]
    by = req.get("by") or {}
    keep = req.get("session") or ""
    conn = db.connect()
    locks = dbsteps.lock_counts(conn)
    power = services.power_available()
    st = Status(req, build_steps(opts, power, locks), power)
    if opts["poweroff"] and not power:
        st.data["warnings"].append("Ana makinedeki yardımcı (ankamon-hostctl) güç kapatmayı desteklemiyor: Ankamon durdurulacak, "
                                   "bilgisayarı siz kapatacaksınız (yardımcı için sunucuda: sudo ./install.sh --update).")
    st.save()
    log.info("kapatma başladı: %s (%s)", by.get("username"), json.dumps(opts))
    try:
        countdown(st, conn, req)
        st.phase("running", "Oturumlar kapatılıyor…")

        st.step("sessions", "running")
        n = dbsteps.revoke_sessions(conn, keep, by.get("name") or by.get("username") or "")
        st.step("sessions", "done", f"{n} oturum kapatıldı" if n else "Kapatılacak başka oturum yoktu")

        st.step("schedulers", "running")
        states = services.programs()
        for name in services.SCHEDULERS:
            if states.get(name) in ("RUNNING", "STARTING", "BACKOFF"):
                services.stop(name)
                st.data["stopped"].append(name)
        st.step("schedulers", "done", "Yeni görev ve tarama başlamayacak")

        unlock_ids: list[int] = []
        if st.has("unlock"):
            st.data["message"] = "Cihaz kilitleri açılıyor…"
            st.step("unlock", "running", f"{locks['screen']} ekran kilidi, {locks['input']} cihazda giriş kilidi")
            unlock_ids = dbsteps.queue_unlock_jobs(conn, by.get("id"))
            if not st.has("jobs"):
                left = wait_jobs(st, conn, "unlock", unlock_ids, UNLOCK_WAIT_SECONDS)
                failed = conn.execute("SELECT count(*) AS n FROM job_targets WHERE job_id = ANY(%s) AND status <> 'ok'",
                                      (unlock_ids,)).fetchone()["n"]
                st.step("unlock", "warn" if left or failed else "done",
                        f"{failed} cihazda açılamadı (çevrimdışı olabilir)" if failed else "Kilitler açıldı")

        if st.has("jobs"):
            st.data["message"] = "Süren görevler bekleniyor…"
            st.step("jobs", "running")
            left = wait_jobs(st, conn, "jobs", None, JOBS_WAIT_SECONDS)
            st.step("jobs", "warn" if left else "done",
                    ("Beklemeden sürdürüldü; " if st.data.get("wait_skipped") else
                     f"{fmt(JOBS_WAIT_SECONDS)} içinde bitmedi; ") + f"{len(left)} görev servisler dururken yarıda kalacak"
                    if left else "Süren görev yok")
            if st.has("unlock"):
                failed = conn.execute("SELECT count(*) AS n FROM job_targets WHERE job_id = ANY(%s) AND status <> 'ok'",
                                      (unlock_ids,)).fetchone()["n"]
                st.step("unlock", "warn" if failed else "done",
                        f"{failed} cihazda açılamadı (çevrimdışı olabilir)" if failed else "Kilitler açıldı")

        backups(st, conn, req)
        check_cancel()
    except Aborted as e:
        abort(st, conn, e.phase, str(e))
        return
    except Exception as e:  # noqa: BLE001 — servisler durmadan önceki her hata kapatmayı durdurur
        log.exception("kapatma adımı başarısız")
        abort(st, conn, "failed", f"Kapatma durduruldu, Ankamon çalışmayı sürdürüyor: {e}")
        return

    # Dönüşü olmayan kısım: servisler, veritabanı, sync, güç.
    st.phase("stopping", "Servisler durduruluyor…", cancellable=False)
    try:
        stop_services(st, conn)
        dbsteps.audit(conn, by, "system.shutdown.complete", "Ankamon", {
            "reason": req.get("reason") or "", "options": opts, "started_at": st.data["started_at"],
            "steps": {s["key"]: s["state"] for s in st.data["steps"]}, "warnings": st.data["warnings"]})
        st.data["message"] = "Veritabanı kapatılıyor…"
        st.step("database", "running", "API durduruluyor")
        services.stop("php-fpm")
        st.data["stopped"].append("php-fpm")
        st.detail("database", "Denetim noktası (CHECKPOINT)")
        try:
            conn.execute("CHECKPOINT")
        except Exception as e:  # noqa: BLE001
            log.warning("CHECKPOINT: %s", e)
        conn.close()
        st.detail("database", "PostgreSQL durduruluyor")
        services.stop("postgres")
        st.data["stopped"].append("postgres")
        state = services.cluster_state()
        if state == "shut down":
            st.step("database", "done", "Temiz kapandı (pg_controldata: shut down)")
        else:
            st.step("database", "warn", f"Kapanış durumu: {state or 'okunamadı'} — açılışta kendini kurtarır")
            st.warn("Veritabanı temiz kapanmadı; açılışta WAL kurtarması yapılacak (veri kaybı beklenmez).")
        st.step("sync", "running")
        os.sync()
        st.step("sync", "done", "Bekleyen yazmalar diske aktarıldı")
    except Exception as e:  # noqa: BLE001
        log.exception("servisler durdurulurken hata")
        st.warn(f"Servisler durdurulurken hata: {e}")

    if st.has("power"):
        st.data["message"] = "Bilgisayar kapatılıyor…"
        st.step("power", "running", "Ana makineye kapatma isteği gönderildi")
        st.data["power"]["requested"] = True
        res = services.request_poweroff()
        st.data["power"]["result"] = res
        if res == "ok":
            st.step("power", "done", "Ana makine kapanıyor")
            st.phase("poweroff", "Ankamon kapandı; bilgisayar kapanıyor.")
            log.info("kapatma bitti: bilgisayar kapanıyor")
            return
        st.step("power", "failed", res)
        st.warn(f"Bilgisayar kapatılamadı: {res}.")
    st.phase("done", "Ankamon güvenle durduruldu.")
    log.info("kapatma bitti: Ankamon durduruldu (bilgisayar açık)")


def abort(st: Status, conn, phase: str, message: str) -> None:
    """Servisler durmadan önce durdu: durdurulan programları geri başlatır; giriş ve görevler yeniden açılır."""
    for name in reversed(st.data["stopped"]):
        services.start(name)
    st.data["stopped"] = []
    for s in st.data["steps"]:
        if s["state"] in ("pending", "running"):
            s["state"] = "skipped" if s["state"] == "pending" else "failed" if phase == "failed" else "skipped"
    st.phase(phase, message)
    try:
        dbsteps.audit(conn, st.data["by"], "system.shutdown.cancelled" if phase == "cancelled" else "system.shutdown.failed",
                      "Ankamon", {"message": message})
        conn.close()
    except Exception:  # noqa: BLE001
        pass
    log.info("kapatma durdu (%s): %s", phase, message)


def recover() -> None:
    """Yürütücü kapatmanın ortasında yeniden başladıysa (çöktü): durdurduğu programları geri başlatır, kapatmayı başarısız sayar."""
    data = status_mod.read()
    if not data or data.get("phase") not in ("countdown", "running", "stopping"):
        return
    for name in reversed(data.get("stopped") or []):
        services.start(name)
    data["stopped"] = []
    Status.from_data(data).phase(
        "failed", "Kapatma yürütücüsü yeniden başladı; kapatma yarıda kaldı ve durdurulan servisler yeniden başlatıldı.")
    log.warning("yarım kalan kapatma başarısız sayıldı")


def main() -> None:
    prepare_dirs()
    for path in (START_FILE, CANCEL_FILE, SKIP_FILE):
        try:
            os.remove(path)
        except FileNotFoundError:
            pass
    recover()
    # Hazır bayrağı: backend isteği yalnız yürütücü varken kabul eder (Core\Shutdown::ready — veritabanını bekleyen ya da hiç
    # açılmamış yürütücüye yazılan istek kimse almadan kalırdı).
    with open(READY_FILE, "w", encoding="ascii") as f:
        f.write(f"{os.getpid()}\n")
    os.chmod(READY_FILE, 0o644)
    log.info("kontrollü kapatma yürütücüsü hazır")
    while True:
        req = read_request()
        if req:
            for path in (CANCEL_FILE, SKIP_FILE):
                try:
                    os.remove(path)
                except FileNotFoundError:
                    pass
            run(req)
        time.sleep(0.5)


if __name__ == "__main__":
    main()
