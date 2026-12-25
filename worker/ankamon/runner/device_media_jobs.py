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

"""Runner dalları: ekran görüntüsü, giriş kilidi, ekran aktarımı, ev dizini boyutları, yönetici parolası.

Hepsi cihaz başına bağımsız kısa işlerdir: cihazlar PARALEL çalışır (whoami deseni); SSH iş parçacıklarında,
`conn`'a dokunan her şey ana iş parçacığında sırayla (tek bağlantı paylaşılmaz). Veritabanı gereken işler kendi
bağlantısını açar.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed

from .. import db, platforms
from ..executor import (auto_client_enroll, device_password, homesize, inputlock, ntfy, open_url, relay, removable_backup, screenshot,
                        ssh_key_jobs, target_steps, whoami)
from ..executor.jobs import _device_access, _write_one
from . import stream

TYPES = ("screenshot", "input_lock", "relay_start", "relay_stop", "home_sizes",
         "password_status", "password_verify", "password_change", "open_url", "ntfy_test",
         "ssh_key_install", "ssh_root_rotate", "ssh_login_test", "ssh_hostkey_renew", "ssh_key_recovery", "ssh_key_restore",
         "auto_client_enroll", "client_install", "client_update",
         # Yedekle/Geri al ▸ Taşınabilir Disk (kullanıcı isteği 2026-12-22; bkz. executor/removable_backup.py).
         "removable_test", "removable_install", "removable_remove", "removable_status")

# Çıktısı JSON olan görevlerde canlı pencereye yazılmaz (arayüz okur, pencere açılmaz).
_QUIET = ("home_sizes", "password_status", "removable_status")


def parallel(conn, job, targets, names, results, work, after=None, quiet=None) -> None:
    """Hedefleri paralel yürütür (eşzamanlılık konteynerin boşluğuna göre — whoami.dynamic_concurrency): work(hedef) →
    {status, rc, output}; sonuç bitene dek canlı pencereye satır satır yazılır (quiet: çıktısı JSON olan görev — yazılmaz,
    arayüz okur), job_targets'a kaydedilir; after(hedef, sonuç) başarılı hedefte çağrılır. Eklentilerin toplu görev türleri
    de (job_types.py JOB_RUNNERS) bunu kullanır."""
    if quiet is None:
        quiet = job["type"] in _QUIET
    n = max(1, min(whoami.dynamic_concurrency(), len(targets)))
    with ThreadPoolExecutor(max_workers=n) as pool:
        futures = {pool.submit(work, t): t for t in targets}
        for future in as_completed(futures):
            t = futures[future]
            result = future.result()
            ev = stream.Events(conn, job["id"], t["device_id"])
            if not quiet and not result.get("streamed"):   # streamed: satırlar iş sürerken yazıldı (bkz. live_say)
                for line in (result.get("output") or "").splitlines():
                    if line.strip() and not (job["type"] == "input_lock" and line.startswith("I")):
                        ev.add("out", line)
            ev.add("ok" if result["status"] == "ok" else "fail", "Tamam." if result["status"] == "ok" else "Başarısız.")
            ev.close()
            _write_one(conn, job, t["device_id"], result, names.get(t["device_id"], ""))
            results[t["device_id"]] = result
            if after and result["status"] == "ok":
                after(t, result)


_parallel = parallel


def live_say(conn, job, device_id: int):
    """İş sürerken satırı canlı çıktıya HEMEN yazan say(metin) ve kapatıcı (kullanıcı isteği 2026-12-25: «İstemci kur» dakikalar
    sürer, pencere yalnız «çalışıyor…» gösteriyordu). İş sonucuna "streamed": True konur ki parallel satırları yinelemesin;
    say'den geçmemiş sonuç satırları finish'te yazılır. Son satır hedefin ara adımıdır da (job_targets.progress — /api/jobs/{id};
    «Ankamon istemcisi ekle» penceresi satırda gösterir). Hedefin kendi bağlantısıyla (own_conn) kullanılır."""
    ev = stream.Events(conn, job["id"], device_id)
    steps = target_steps.TargetSteps(conn, job["id"], device_id, 1)
    said: set[str] = set()

    def say(text: str) -> None:
        said.add(text)
        ev.add("out", text)
        ev.flush()
        steps.step(text.strip(), index=0)

    def finish(result: dict) -> dict:
        for line in (result.get("output") or "").splitlines():
            if line.strip() and line not in said:
                ev.add("out", line)
        ev.close()
        return {**result, "streamed": True}
    return say, finish


def own_conn(fn):
    """Veritabanı da gereken iş: iş parçacığı kendi bağlantısıyla çalışır, hata cihazı başarısız sayar."""
    def run(t):
        conn = db.connect()
        try:
            return fn(conn, t)
        except Exception as e:  # noqa: BLE001 — bir cihazın hatası diğerlerini düşürmesin
            return {"status": "failed", "rc": None, "output": f"Hata: {e}"}
        finally:
            conn.close()
    return run


def run(conn, job, targets, names, results) -> None:
    params = job["params"] or {}
    kind = job["type"]
    if kind == "ntfy_test":
        # Cihazsız: sonuç görev durumu ve bildirim geçmişi.
        cfg = ntfy.config(conn)
        if not cfg["topic"]:
            raise RuntimeError("Konu adı kaydedilmemiş.")
        if not ntfy.send_logged(conn, cfg, None, "Deneme", "Ankamon deneme bildirimi",
                                "Bu konuya abonesiniz: Ankamon bildirimleri telefonunuza ulaşıyor.", tags=["white_check_mark"]):
            last = conn.execute("SELECT error FROM ntfy_messages ORDER BY id DESC LIMIT 1").fetchone()
            raise RuntimeError(last["error"] if last else "Gönderilemedi.")
        return
    if kind in ("ssh_key_recovery", "ssh_key_restore"):
        # Cihazsız (ssh_trust); kurtarma parolası görev bitince silinir (scrub).
        fn = ssh_key_jobs.recovery_save if kind == "ssh_key_recovery" else ssh_key_jobs.recovery_load
        fn(params.get("new") or "")
        return
    if kind in ("client_install", "client_update", "auto_client_enroll"):
        # «İstemci kur» / «İstemci güncelle» hazır komutları (kullanıcı isteği 2026-12-25; executor/client_lifecycle.py, aileye özel
        # kod client_linux.py ve Windows eklentisinde) ve eski birleşik «İstemci kur & güncelle» (auto_client_enroll: otomatik istemci
        # yapma görevi, eski zamanlamalar). Cihaz yönetici hesapları sırayla denenir; params.account/new: bir kereliğine verilen
        # hesap (bitince scrub siler), params.method: Windows kanalı. Her adım canlı çıktıya hemen yazılır.
        from ..executor import client_lifecycle

        def client_work(c, t):
            say, finish = live_say(c, job, t["device_id"])
            if kind == "client_install":
                return finish(client_lifecycle.install(c, t, params, say))
            if kind == "client_update":
                return finish(client_lifecycle.update(c, t, params, say))
            return finish(auto_client_enroll.work(c, t, update=bool(params.get("update")), params=params, say=say))
        _parallel(conn, job, targets, names, results, own_conn(client_work))
        return
    user, password = _device_access(conn)
    if not password:
        raise RuntimeError("Cihaz yönetici parolası tanımlı değil (Sistem ▸ Ayarlar ▸ Cihaz erişimi).")

    if kind == "screenshot":
        taken_by = job["username"] or "?"
        _parallel(conn, job, targets, names, results,
                  own_conn(lambda c, t: screenshot.take(c, t, user, password, taken_by)))
    elif kind == "open_url":
        url = params.get("url", "")
        # Linux: xdg-open + F11 (X oturumu); Windows: kullanıcının oturumunda zamanlanmış görev (bkz. executor/open_url_windows.py).
        families = platforms.families(conn, [t["device_id"] for t in targets])
        _parallel(conn, job, targets, names, results,
                  lambda t: open_url.open_site(t, user, password, url, families.get(t["device_id"], "linux")))
    elif kind == "input_lock":
        input_device, lock = params.get("device", ""), bool(params.get("lock", True))
        _parallel(conn, job, targets, names, results, lambda t: inputlock.apply(t, user, password, input_device, lock),
                  after=lambda t, r: inputlock.store(conn, t["device_id"], inputlock.parse(r["output"])))
    elif kind == "relay_start":
        def fan_out(work):
            done = {}
            _parallel(conn, job, targets, names, done, work)
            results.update(done)
            return done
        relay.start(conn, int(params["source_device_id"]), targets, params.get("stream", ""), job["username"] or "?",
                    user, password, fan_out)
    elif kind == "relay_stop":
        # Sırayla: durdurma aynı satırlara dokunabilir (seçimde hem kaynak hem hedef olabilir).
        for t in targets:
            result = relay.stop(conn, t, user, password)
            ev = stream.Events(conn, job["id"], t["device_id"])
            for line in (result.get("output") or "").splitlines():
                ev.add("out", line)
            ev.add("ok" if result["status"] == "ok" else "fail", "Tamam." if result["status"] == "ok" else "Başarısız.")
            ev.close()
            _write_one(conn, job, t["device_id"], result, names.get(t["device_id"], ""))
            results[t["device_id"]] = result
    elif kind in ("ssh_key_install", "ssh_root_rotate", "ssh_login_test", "ssh_hostkey_renew"):
        work = {"ssh_key_install": ssh_key_jobs.job_install, "ssh_root_rotate": ssh_key_jobs.rotate_root,
                "ssh_login_test": ssh_key_jobs.test_login,
                "ssh_hostkey_renew": ssh_key_jobs.renew_hostkey}[kind]
        _parallel(conn, job, targets, names, results, own_conn(lambda c, t: work(c, t, user, password)))
    elif kind == "home_sizes":
        fams = platforms.families(conn, [t["device_id"] for t in targets])
        off = platforms.disabled_extensions(conn)
        _parallel(conn, job, targets, names, results, lambda t: homesize.query(t, user, password, fams[t["device_id"]], off))
    elif kind == "password_status":
        _parallel(conn, job, targets, names, results, lambda t: device_password.status(t, user, password))
    elif kind in ("removable_test", "removable_install", "removable_remove", "removable_status"):
        # Yedekle/Geri al ▸ Taşınabilir Disk (kullanıcı isteği 2026-12-22; bkz. executor/removable_backup.py).
        off = platforms.disabled_extensions(conn)
        by = job["username"] or "?"
        if kind == "removable_remove":
            work = own_conn(lambda c, t: removable_backup.remove(c, t, user, password, params, off))
        elif kind == "removable_status":
            work = own_conn(lambda c, t: removable_backup.status(c, t, user, password, off))
        else:
            mode = "test" if kind == "removable_test" else "install"
            work = own_conn(lambda c, t: removable_backup.install_or_test(c, t, user, password, params, mode, by, off))
        _parallel(conn, job, targets, names, results, work)
    elif kind == "password_verify":
        account, current = params.get("account", ""), params.get("current", "")
        _parallel(conn, job, targets, names, results,
                  own_conn(lambda c, t: device_password.verify(c, t, user, password, account, current)))
    elif kind == "password_change":
        account, current, new = params.get("account", ""), params.get("current", ""), params.get("new", "")
        _parallel(conn, job, targets, names, results,
                  own_conn(lambda c, t: device_password.change(c, t, user, password, account, current, new)))
    else:
        raise RuntimeError(f"Bilinmeyen görev türü: {kind}")


def scrub(conn, job) -> None:
    """Yönetici parolası görevlerinin parolaları görev bitince silinir (bkz. JobsApi::adminPasswordJob)."""
    removable_backup.scrub(conn, job)
    # Türden bağımsız: tek kullanımlık parola taşıyan her görev (eklentininkiler dahil) bu iki anahtarı kullanır.
    if {"current", "new"} & set(job["params"] or {}):
        conn.execute("UPDATE jobs SET params = params - 'current' - 'new' WHERE id = %s", (job["id"],))
