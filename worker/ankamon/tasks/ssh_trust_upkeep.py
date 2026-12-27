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

"""SSH güveni bakımı (kullanıcı isteği 2026-11-30; bkz. ankamon/ssh_trust.py, göç 072):
  1. süzgecin dosyaları (sync),
  2. onaylı ama kimliği bilinmeyen çevrimiçi cihazın SSH kimliği ilk görüşte sabitlenir (giriş yapılmadan, ssh-keyscan),
  3. sabitlenmiş kimlik ara sıra denetlenir: cihaz başka kimlik gösteriyorsa pending_host_keys (yönetici onaylar),
  4. parolaya izinli cihaza anahtar kurulur; anahtarla giriş doğrulanınca cihaz anahtara geçer (parola bir daha gitmez) —
     «Onaylı cihazlar otomatik olarak eklenir» açıkken (varsayılan; kullanıcı isteği 2026-12-21) bunu katılım betiğinin tamamıyla
     ve bütün cihaz yönetici hesaplarıyla tasks/auto_client_enroll yapar, burada atlanır,
  5. ilk kez onaylanan cihazın SSH kimliği yenilenir (hostkey_renew_due, göç 073; kullanıcı isteği 2026-12-01),
  6. anahtara geçmiş ama oturum yoklaması tutmayan cihazda anahtar sınanır; cihaz reddediyorsa key_error'a KEY_REJECTED
     notu yazılır (kullanıcı isteği 2026-12-07).
Her turda az sayıda cihaz; SSH gerektirenler iş parçacığında.
"""

from __future__ import annotations

import logging
from concurrent.futures import ThreadPoolExecutor

from .. import activity, ssh_trust
from ..executor import client_takeover, ssh_key_jobs
from ..executor.jobs import _device_access
from . import auto_client_enroll

log = logging.getLogger(__name__)
BATCH = 8
# key_error'un bu notla başlaması = cihaz Ankamon'un anahtarını reddediyor. Genel bakış ▸ Öneriler (RecommendationsApi
# sshKeyRejected) bu öneki arar: metni değiştirirsen orayı da değiştir.
KEY_REJECTED = "Anahtar reddediliyor"
# executor/client_lifecycle.LOGIN_REFUSED: kurulumdan sonra giriş reddedildi (yalnız silinmesi burada, _key_check).
LOGIN_REFUSED = "Yönetim girişi reddediliyor"


def run(conn) -> None:
    ssh_trust.ensure_keys()
    _pin(conn)
    _verify(conn)
    ssh_trust.sync(conn)
    _upgrade(conn)
    _take_over(conn)
    _renew_first(conn)
    _key_check(conn)


def _scan(rows) -> list:
    with ThreadPoolExecutor(max_workers=BATCH) as pool:
        return list(pool.map(lambda r: (r, ssh_trust.keyscan(r["ip"])), rows))


def _pin(conn) -> None:
    rows = conn.execute(
        """SELECT t.device_id, host(b.ip) AS ip FROM device_ssh_trust t JOIN devices b ON b.id = t.device_id
            WHERE t.auth <> 'none' AND cardinality(t.host_keys) = 0 AND b.ssh_ok AND b.ip IS NOT NULL
              AND (t.scanned_at IS NULL OR t.scanned_at < now() - interval '1 minute')
            ORDER BY t.scanned_at NULLS FIRST LIMIT %s""", (BATCH,)).fetchall()
    for r, keys in _scan(rows) if rows else ():
        conn.execute(
            """UPDATE device_ssh_trust SET scanned_at = now(), host_keys = %s,
                      host_keys_at = CASE WHEN cardinality(%s::text[]) > 0 THEN now() END WHERE device_id = %s""",
            (keys, keys, r["device_id"]))


def _verify(conn) -> None:
    # Giriş tutmuyorsa (yoklama bayat) 2 dk'da, tutuyorsa 1 saatte bir.
    rows = conn.execute(
        """SELECT t.device_id, t.host_keys, t.pending_host_keys, host(b.ip) AS ip,
                  COALESCE(NULLIF(b.label, ''), b.hostname, host(b.ip)) AS name
             FROM device_ssh_trust t JOIN devices b ON b.id = t.device_id
            WHERE t.auth <> 'none' AND cardinality(t.host_keys) > 0 AND b.ssh_ok AND b.ip IS NOT NULL
              AND (t.scanned_at IS NULL OR t.scanned_at < now() - CASE
                   WHEN b.session_checked_at > now() - interval '3 minutes' THEN interval '1 hour' ELSE interval '2 minutes' END)
            ORDER BY t.scanned_at NULLS FIRST LIMIT %s""", (BATCH,)).fetchall()
    for r, keys in _scan(rows) if rows else ():
        if not keys:
            conn.execute("UPDATE device_ssh_trust SET scanned_at = now() WHERE device_id = %s", (r["device_id"],))
            continue
        pending = [] if ssh_trust.same_identity(r["host_keys"], keys) else keys
        conn.execute(
            """UPDATE device_ssh_trust SET scanned_at = now(), pending_host_keys = %s,
                      pending_at = CASE WHEN cardinality(%s::text[]) = 0 THEN NULL ELSE COALESCE(pending_at, now()) END
                WHERE device_id = %s""", (pending, pending, r["device_id"]))
        if pending and not r["pending_host_keys"]:
            activity.record(conn, f"Cihaz yönetim kimliği değişti, bağlanılmıyor (onay bekliyor): {r['name']} ({r['ip']})", "warn")


def _upgrade(conn) -> None:
    if auto_client_enroll.enabled(conn):
        return   # otomatik istemci ekleme yapar (katılım betiği + bütün hesaplar)
    rows = conn.execute(
        """SELECT t.device_id, host(b.ip) AS ip, COALESCE(NULLIF(b.label, ''), b.hostname, host(b.ip)) AS name
             FROM device_ssh_trust t JOIN devices b ON b.id = t.device_id
            WHERE t.auth = 'password' AND cardinality(t.host_keys) > 0 AND cardinality(t.pending_host_keys) = 0
              AND b.ssh_ok AND b.ip IS NOT NULL AND COALESCE(device_os_family(b.id), 'linux') = 'linux'
              AND (t.key_tried_at IS NULL OR t.key_tried_at < now() - interval '1 hour') AND t.key_error NOT LIKE %s
            ORDER BY t.key_tried_at NULLS FIRST LIMIT %s""", (ssh_key_jobs.OTHER_ANKAMON + "%", BATCH)).fetchall()
    if not rows:
        return
    user, password = _device_access(conn)
    targets = [{**r, **ssh_key_jobs.login_of(conn, r["device_id"])} for r in rows]
    with ThreadPoolExecutor(max_workers=BATCH) as pool:
        for r, res in pool.map(lambda r: (r, ssh_key_jobs.install_key(r, user, password, protect=True)), targets):
            ssh_key_jobs.store_install(conn, r["device_id"], res)
            if res["status"] == "ok":
                activity.record(conn, f"Anahtarla girişe geçti: {r['name']} ({r['ip']})")
    ssh_trust.sync(conn)


def _take_over(conn) -> None:
    """Önceki Ankamon'un izleri, bu Ankamon'un anahtarıyla girilerek silinir (executor/client_takeover; göç 138); olmazsa 2 dk sonra yine."""
    rows = conn.execute(
        """SELECT t.device_id, t.takeover_from, host(b.ip) AS ip, device_os_family(b.id) AS family,
                  COALESCE(NULLIF(b.label, ''), b.hostname, host(b.ip)) AS name
             FROM device_ssh_trust t JOIN devices b ON b.id = t.device_id
            WHERE t.takeover_due AND t.auth = 'key' AND cardinality(t.host_keys) > 0 AND cardinality(t.pending_host_keys) = 0
              AND b.ip IS NOT NULL AND COALESCE(device_os_family(b.id), 'linux') IN ('linux', 'windows')
              AND (t.takeover_tried_at IS NULL OR t.takeover_tried_at < now() - interval '2 minutes')
            ORDER BY t.takeover_tried_at NULLS FIRST LIMIT 2""").fetchall()
    for r in rows:
        conn.execute("UPDATE device_ssh_trust SET takeover_tried_at = now() WHERE device_id = %s", (r["device_id"],))
        try:
            client_takeover.take_over(conn, dict(r))
        except Exception:  # noqa: BLE001 — bir cihazın hatası bakım turunu durdurmasın
            log.exception("istemci devralma: cihaz %s", r["device_id"])


def _renew_first(conn) -> None:
    """Anahtara geçmiş cihazda (yenileme bağlantısı anahtarla kurulur); tutmazsa 10 dk sonra yine denenir."""
    conn.execute("""UPDATE device_ssh_trust SET hostkey_renew_due = false
                     WHERE hostkey_renew_due AND COALESCE(device_os_family(device_id), 'linux') <> 'linux'""")
    rows = conn.execute(
        """SELECT t.device_id, host(b.ip) AS ip, COALESCE(NULLIF(b.label, ''), b.hostname, host(b.ip)) AS name
             FROM device_ssh_trust t JOIN devices b ON b.id = t.device_id
            WHERE t.hostkey_renew_due AND t.auth = 'key' AND cardinality(t.host_keys) > 0 AND cardinality(t.pending_host_keys) = 0
              AND b.ssh_ok AND b.ip IS NOT NULL AND COALESCE(device_os_family(b.id), 'linux') = 'linux'
              AND (t.hostkey_renew_tried_at IS NULL OR t.hostkey_renew_tried_at < now() - interval '10 minutes')
            ORDER BY t.hostkey_renew_tried_at NULLS FIRST LIMIT 2""").fetchall()
    if not rows:
        return
    user, password = _device_access(conn)
    if user != "root":
        return
    for r in rows:
        conn.execute("UPDATE device_ssh_trust SET hostkey_renew_tried_at = now() WHERE device_id = %s", (r["device_id"],))
        res = ssh_key_jobs.renew_hostkey(conn, dict(r), user, password)
        if res["status"] == "ok":
            activity.record(conn, f"İlk onayda cihaz yönetim kimliği yenilendi: {r['name']} ({r['ip']})")
        else:
            log.warning("SSH kimliği yenilenemedi (%s): %s", r["ip"], res["output"][:200])


def _key_check(conn) -> None:
    """Anahtarı reddeden cihazı bulur (kullanıcı isteği 2026-12-07, vaka etap-8ac2b4). İmajı yenilenen tahtada
    /root/.ssh/authorized_keys imajdakine döner ve Ankamon'un anahtarı silinir. SSH kimliği ise imajdan gelir ve birçok
    tahtada aynıdır; bu yüzden «kimlik değişti» uyarısı da çıkmaz. Sonuç: cihaz anahtar kipinde kalır, parola tasarım
    gereği gönderilmez, «Yönetilebilir» Hayır (anahtar) olur ve kendiliğinden düzelmez. Oturum yoklaması 3 dakikadır
    tutmuyorsa anahtarla (parola göndermeden) 10 dakikada bir sınanır. Windows'ta yalnız not yazılır (LOGIN_REFUSED). Ret notu SSH güveni penceresinde (Not), Cihaz
    ayrıntıları ▸ Uzak bağlantı'da ve Öneriler'de görünür. Çaresi yöneticinin «Parolaya izin ver» demesidir: _upgrade
    anahtarı yeniden kurar ve notu siler. Giriş yeniden tutarsa (anahtar elle eklendi) not burada silinir."""
    conn.execute(
        """UPDATE device_ssh_trust t SET key_error = '' FROM devices b
            WHERE b.id = t.device_id AND t.auth = 'key' AND (t.key_error LIKE %s OR t.key_error LIKE %s OR t.key_error LIKE %s)
              AND b.ssh_ok AND b.session_checked_at > now() - interval '3 minutes'""", (KEY_REJECTED + "%", LOGIN_REFUSED + "%", ssh_key_jobs.OTHER_ANKAMON + "%"))
    rows = conn.execute(
        """SELECT t.device_id, t.key_error, host(b.ip) AS ip, device_os_family(b.id) AS family
             FROM device_ssh_trust t JOIN devices b ON b.id = t.device_id
            WHERE t.auth = 'key' AND cardinality(t.host_keys) > 0 AND cardinality(t.pending_host_keys) = 0
              AND b.online AND b.ssh_ok AND b.ip IS NOT NULL AND COALESCE(device_os_family(b.id), 'linux') IN ('linux', 'windows')
              AND (b.session_checked_at IS NULL OR b.session_checked_at < now() - interval '3 minutes')
              AND (t.key_tried_at IS NULL OR t.key_tried_at < now() - interval '10 minutes')
            ORDER BY t.key_tried_at NULLS FIRST LIMIT %s""", (BATCH,)).fetchall()
    if not rows:
        return
    user = _device_access(conn)[0] or "root"
    with ThreadPoolExecutor(max_workers=BATCH) as pool:
        for r, res in pool.map(lambda r: (r, ssh_key_jobs.test_key(dict(r), user)), rows):
            if res["status"] == "ok":
                error = ""
            elif r["key_error"].startswith(ssh_key_jobs.OTHER_ANKAMON):
                error = None   # nedeni biliniyor; üstüne yazılırsa otomatik kurulum yeniden denerdi
            elif "Permission denied" in res["output"] and r["family"] == "windows":
                # Otomatik kurulumu tetiklemeyen önek: Windows'ta ret kendiliğinden yeniden kurulumla sonuçlanmaz.
                error = f"{LOGIN_REFUSED}: bilgisayar yeniden kurulmuş ya da yönetimi başka bir Ankamon'a geçmiş olabilir."
            elif "Permission denied" in res["output"]:
                error = (f"{KEY_REJECTED}: cihazın imajı yenilenmiş ya da yönetimi başka bir Ankamon'a geçmiş olabilir. «Parolaya izin ver» denirse anahtar ortak "
                         "parolayla yeniden kurulur.")
            else:
                error = None  # kapanıyor, zaman aşımı…: karar verilmez
            conn.execute("UPDATE device_ssh_trust SET key_tried_at = now(), key_error = COALESCE(%s, key_error) WHERE device_id = %s",
                         (error, r["device_id"]))
