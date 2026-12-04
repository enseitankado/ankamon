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

import json
from concurrent.futures import ThreadPoolExecutor, as_completed

from .. import db, platforms
from ..executor import accounts, device_password, eta_kisit_webfilter, etap_pin_copy, homesize, inputlock, ntfy, open_url, relay, screenshot, ssh_key_jobs, whoami
from ..executor.jobs import _device_access, _write_one
from . import stream

TYPES = ("screenshot", "input_lock", "relay_start", "relay_stop", "home_sizes",
         "password_status", "password_verify", "password_change", "open_url", "ntfy_test",
         "webfilter_status", "webfilter_apply", "etap_pin_scan", "etap_pin_copy",
         "ssh_key_install", "ssh_root_rotate", "ssh_hostkey_renew", "ssh_key_recovery", "ssh_key_restore")

# Çıktısı JSON olan görevlerde canlı pencereye yazılmaz (arayüz okur, pencere açılmaz).
_QUIET = ("home_sizes", "password_status", "webfilter_status", "etap_pin_scan")


def _parallel(conn, job, targets, names, results, work, after=None) -> None:
    n = max(1, min(whoami.dynamic_concurrency(), len(targets)))
    with ThreadPoolExecutor(max_workers=n) as pool:
        futures = {pool.submit(work, t): t for t in targets}
        for future in as_completed(futures):
            t = futures[future]
            result = future.result()
            ev = stream.Events(conn, job["id"], t["device_id"])
            if job["type"] not in _QUIET:
                for line in (result.get("output") or "").splitlines():
                    if line.strip() and not (job["type"] == "input_lock" and line.startswith("I")):
                        ev.add("out", line)
            ev.add("ok" if result["status"] == "ok" else "fail", "Tamam." if result["status"] == "ok" else "Başarısız.")
            ev.close()
            _write_one(conn, job, t["device_id"], result, names.get(t["device_id"], ""))
            results[t["device_id"]] = result
            if after and result["status"] == "ok":
                after(t, result)


def _own_conn(fn):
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
    user, password = _device_access(conn)
    if not password:
        raise RuntimeError("SSH parolası tanımlı değil (Ayarlar → SSH erişimi).")

    if kind == "screenshot":
        taken_by = job["username"] or "?"
        _parallel(conn, job, targets, names, results,
                  _own_conn(lambda c, t: screenshot.take(c, t, user, password, taken_by)))
    elif kind == "open_url":
        url = params.get("url", "")
        # Linux: xdg-open + F11 (X oturumu); Windows: kullanıcının oturumunda zamanlanmış görev (bkz. executor/open_url_windows.py).
        families = platforms.families(conn, [t["device_id"] for t in targets])
        _parallel(conn, job, targets, names, results,
                  lambda t: open_url.open_site(t, user, password, url, families.get(t["device_id"], "linux")))
    elif kind == "webfilter_status":
        _parallel(conn, job, targets, names, results, lambda t: eta_kisit_webfilter.read_status(t, user, password))
    elif kind == "webfilter_apply":
        mode, deny, allow = params.get("mode", ""), params.get("denylist"), params.get("allowlist")
        _parallel(conn, job, targets, names, results,
                  lambda t: eta_kisit_webfilter.apply(t, user, password, mode, deny, allow))
    elif kind in ("etap_pin_scan", "etap_pin_copy"):
        _etap_pins(conn, job, targets, names, results, params, user, password)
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
    elif kind in ("ssh_key_install", "ssh_root_rotate", "ssh_hostkey_renew"):
        work = {"ssh_key_install": ssh_key_jobs.job_install, "ssh_root_rotate": ssh_key_jobs.rotate_root,
                "ssh_hostkey_renew": ssh_key_jobs.renew_hostkey}[kind]
        _parallel(conn, job, targets, names, results, _own_conn(lambda c, t: work(c, t, user, password)))
    elif kind == "home_sizes":
        _parallel(conn, job, targets, names, results, lambda t: homesize.query(t, user, password))
    elif kind == "password_status":
        _parallel(conn, job, targets, names, results, lambda t: device_password.status(t, user, password))
    elif kind == "password_verify":
        account, current = params.get("account", ""), params.get("current", "")
        _parallel(conn, job, targets, names, results,
                  _own_conn(lambda c, t: device_password.verify(c, t, user, password, account, current)))
    elif kind == "password_change":
        account, current, new = params.get("account", ""), params.get("current", ""), params.get("new", "")
        _parallel(conn, job, targets, names, results,
                  _own_conn(lambda c, t: device_password.change(c, t, user, password, account, current, new)))
    else:
        raise RuntimeError(f"Bilinmeyen görev türü: {kind}")


def _etap_pins(conn, job, targets, names, results, params, user, password) -> None:
    """Yönet ▸ PIN anahtarları (bkz. executor/etap_pin_copy.py): kaynak BİR KEZ okunur, değerleri yalnız bu işlevin belleğinde
    kalır (görev parametresine/çıktısına girmez); hedefler paralel taranır ya da yazılır."""
    source_id = int(params.get("source_device_id") or 0)
    source = etap_pin_copy.source_device(conn, source_id)
    src, error = etap_pin_copy.read_source(source, user, password) if source else (None, "Kaynak tahta bulunamadı.")
    if error:
        _parallel(conn, job, targets, names, results, lambda t: {"status": "failed", "rc": None, "output": error})
        return
    try:
        if job["type"] == "etap_pin_scan":
            salt = etap_pin_copy.new_salt()
            hashes = etap_pin_copy.source_hashes(src, salt)
            summary = json.dumps(etap_pin_copy.source_summary(src), ensure_ascii=False)
            _parallel(conn, job, targets, names, results,
                      lambda t: {"status": "ok", "rc": 0, "output": summary} if t["device_id"] == source_id
                      else etap_pin_copy.scan_target(t, user, password, salt, hashes))
            return
        exact = bool(params.get("exact"))
        incoming = etap_pin_copy.selection(src, params.get("names"), exact)
        if not incoming:
            _parallel(conn, job, targets, names, results,
                      lambda t: {"status": "failed", "rc": None, "output": "Seçilen anahtarlar kaynak tahtada yok."})
            return
        overwrite = bool(params.get("overwrite"))
        _parallel(conn, job, targets, names, results,
                  lambda t: {"status": "ok", "rc": 0, "output": "Kaynak tahta: dokunulmadı."} if t["device_id"] == source_id
                  else etap_pin_copy.write_target(t, user, password, incoming, overwrite, exact),
                  after=lambda t, r: accounts.invalidate(conn, t["device_id"]))  # ETAP hesapları özeti yeniden okunsun
        incoming.clear()
    finally:
        src["keys"].clear()


def scrub(conn, job) -> None:
    """Yönetici parolası görevlerinin parolaları görev bitince silinir (bkz. JobsApi::adminPasswordJob)."""
    if job["type"] in ("password_verify", "password_change", "ssh_key_recovery", "ssh_key_restore"):
        conn.execute("UPDATE jobs SET params = params - 'current' - 'new' WHERE id = %s", (job["id"],))
