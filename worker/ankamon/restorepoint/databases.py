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

"""Geri dönüşün veritabanı işleri: yan veritabanına yükleme, etkisizleştirme, ad takası (kullanıcı isteği 2026-12-29).

Canlı veritabanının üstüne yazılmaz. Döküm yan veritabanına (ankamon_geri, grafana_geri) yüklenir; TimescaleDB'nin yolu budur: dökümdeki
sürümle eklentiyi kur → pre_restore → yükle → post_restore → eklentiyi yükselt. Sonra adlar değişir: ankamon→ankamon_onceki,
ankamon_geri→ankamon. Geri alma aynı adları ters çevirir; hangi adımda kalındığına değil, var olan adlara bakar (yinelenebilir).
"""

from __future__ import annotations

import logging
import os
import re
import subprocess
import tempfile
import time

import psycopg
from psycopg import sql
from psycopg.rows import dict_row

from .. import config
from . import Cancelled, RestoreError

log = logging.getLogger("ankamon.restorepoint")

SWAPPED = {"ankamon": "ankamon", "grafana": "grafana"}   # veritabanı → sahibi
SIDE = "ankamon_yan"                                      # tek eklenti dönüşünde kaynak


def connect(name: str, **kw) -> psycopg.Connection:
    return psycopg.connect(config.PG_DSN, dbname=name, autocommit=True, row_factory=dict_row, application_name="ankamon-geri-donus", **kw)


def names() -> set[str]:
    """Kullanılabilen veritabanları. Silinmesi yarıda kalan (datconnlimit = -2) sayılmaz: bağlanılamaz, yalnız yeniden silinebilir."""
    with connect("postgres") as c:
        return {r["datname"] for r in c.execute("SELECT datname FROM pg_database WHERE datconnlimit <> -2")}


def size(name: str = "ankamon") -> int:
    with connect("postgres") as c:
        return int(c.execute("SELECT pg_database_size(%s) AS n", (name,)).fetchone()["n"])


def drop(name: str) -> None:
    """Bağlantıya kapalı ya da silinmesi yarıda kalmış olanı da siler; o yüzden önce ALTER DATABASE denenmez (yarım kalanda hata verir)."""
    with connect("postgres") as c:
        c.execute(sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(sql.Identifier(name)))


def _env() -> dict:
    info = psycopg.conninfo.conninfo_to_dict(config.PG_DSN)
    return {**os.environ, "PGHOST": str(info.get("host", "127.0.0.1")), "PGPORT": str(info.get("port", 5432)),
            "PGUSER": str(info.get("user", "ankamon")), "PGPASSWORD": str(info.get("password", "")), "PGAPPNAME": "ankamon-geri-donus"}


def timescale_version(dump: str) -> str | None:
    """Dökümün alındığı TimescaleDB sürümü (dökümün içindeki _timescaledb_catalog.metadata); eklenti yoksa None."""
    r = subprocess.run(["pg_restore", "-a", "-n", "_timescaledb_catalog", "-t", "metadata", "-f", "-", dump],
                       capture_output=True, text=True, errors="replace", timeout=600)
    m = re.search(r"^timescaledb_version\t([0-9][0-9A-Za-z.-]*)\t", r.stdout, re.M)
    return m.group(1) if m else None


def check_timescale(dump: str) -> str | None:
    version = timescale_version(dump)
    if version:
        with connect("postgres") as c:
            if not c.execute("SELECT 1 FROM pg_available_extension_versions WHERE name = 'timescaledb' AND version = %s", (version,)).fetchone():
                raise RestoreError("Bu yedek daha yeni bir Ankamon'dan. Önce bu Ankamon'u güncelleyin.")
    return version


def load_side(dump: str, name: str, owner: str = "ankamon", light: bool = False, cancel=lambda: None) -> None:
    """Dökümü yeni bir veritabanına yükler. light: log ve ölçüm verisi (hypertable parçaları) alınmaz — tek eklenti için gerekmez."""
    version = check_timescale(dump)
    drop(name)
    with connect("postgres") as c:
        # template0: template1 eski kurulumlarda TimescaleDB'nin eski sürümünü taşıyor.
        c.execute(sql.SQL("CREATE DATABASE {} TEMPLATE template0 ENCODING 'UTF8' OWNER {}").format(sql.Identifier(name), sql.Identifier(owner)))
    if version:
        with connect(name) as c:
            c.execute(sql.SQL("CREATE EXTENSION timescaledb VERSION {}").format(sql.Literal(version)))
        with connect(name) as c:
            c.execute("SELECT timescaledb_pre_restore()")
    with tempfile.NamedTemporaryFile("w+", suffix=".liste") as toc:
        args = ["pg_restore", "-d", name, "--exit-on-error"]
        if light:
            listing = subprocess.run(["pg_restore", "-l", dump], capture_output=True, text=True, check=True, timeout=600).stdout
            toc.write("\n".join(line for line in listing.splitlines() if " TABLE DATA _timescaledb_internal " not in line) + "\n")
            toc.flush()
            args += ["-L", toc.name]
        run_cancellable([*args, dump], "Yedek yüklenemedi", cancel)
    if version:
        with connect(name) as c:
            c.execute("SELECT timescaledb_post_restore()")
        with connect(name) as c:   # yeni oturumun ilk komutu olmalı
            c.execute("ALTER EXTENSION timescaledb UPDATE")
    with connect(name) as c:
        c.execute("ANALYZE")


def run_cancellable(args: list[str], what: str, cancel) -> None:
    with tempfile.TemporaryFile("w+") as err:
        p = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=err, env=_env())
        try:
            while p.poll() is None:
                cancel()
                time.sleep(0.5)
        except Cancelled:
            p.terminate()
            p.wait()
            raise
        if p.returncode:
            err.seek(0)
            lines = [x for x in err.read().splitlines() if x.strip()]
            raise RestoreError(f"{what}.", detail=(lines or ["bilinmeyen hata"])[0])


def migrations(name: str) -> list[str]:
    with connect(name) as c:
        return [r["name"] for r in c.execute("SELECT name FROM schema_migrations")]


def count_check(name: str, expected: dict) -> None:
    """Dökümden hemen sonra sayılmış satırlarla karşılaştırır: döküm sürerken silinen/eklenen kadar oynayabilir, boş gelemez."""
    with connect(name) as c:
        for table in ("users", "devices"):
            want = int(expected.get(table) or 0)
            got = c.execute(sql.SQL("SELECT count(*) AS n FROM {}").format(sql.Identifier(table))).fetchone()["n"]
            if (want and not got) or (table == "users" and not got):
                raise RestoreError("Yüklenen yedek beklenen kayıtları içermiyor.")


def secrets_readable(name: str, cred_key: str) -> tuple[int, int]:
    """(çözülemeyen, toplam) cihaza özel şifreli parola: anahtar yedekle uyuşmuyorsa kullanıcıya söylenir."""
    bad = total = 0
    with connect(name) as c:
        for row in c.execute("SELECT root_secret, login_secret FROM device_ssh_trust WHERE root_secret IS NOT NULL OR login_secret IS NOT NULL").fetchall():
            for value in filter(None, row.values()):
                total += 1
                try:
                    c.execute("SELECT pgp_sym_decrypt(%s, %s)", (value, cred_key))
                except psycopg.Error:
                    bad += 1
    return bad, total


def _keep_accounts(c, now: list[dict], same_server: bool) -> int:
    """Hesapların şimdiki durumu geri dönüşle bozulmaz: ankamon'un parolası hep (eski parola unutulmuşsa sahibi dışarıda kalmasın); aynı
    sunucuda herkesin parolası, üstelik o tarihten sonra kapatılmış ya da silinmiş hesaplar kapalı gelir (işten ayrılan eski parolasıyla
    giremesin). Döner: kapalı bırakılan hesap sayısı."""
    for u in now:
        if u["username"] == "ankamon":
            c.execute("UPDATE users SET password_hash = %s, is_active = true WHERE username = 'ankamon'", (u["password_hash"],))
        elif same_server:
            c.execute("UPDATE users SET password_hash = %s WHERE id = %s AND username <> 'ankamon'", (u["password_hash"], u["id"]))
    if not same_server:
        return 0
    active = [u["id"] for u in now if u["is_active"]]
    return c.execute("UPDATE users SET is_active = false WHERE is_active AND username <> 'ankamon' AND NOT id = ANY(%s::int[])", (active,)).rowcount


def neutralise(name: str, who: str = "", ip: str = "", target: str = "", same_server: bool = True, damaged: bool = False) -> dict:
    """Geri dönen veritabanı gerçek cihazlarda eski işleri başlatmasın: bekleyen/süren görevler kapanır, geçmiş zamanlamalar yeniden
    hesaplanır, «cihaz açılınca» görevleri durdurulur, oturumlar düşer. Hesaplar için _keep_accounts. damaged: şimdiki veritabanı bozuk olabilir."""
    unread = False
    try:
        with connect("ankamon") as live:
            accounts = live.execute("SELECT id, username, password_hash, is_active FROM users").fetchall()
    except psycopg.Error:
        if not damaged:
            raise
        log.exception("şimdiki hesaplar okunamadı; yedektekiler geçerli olacak")
        accounts, same_server, unread = [], False, True
    note = "Yedeğe dönüldüğü için iptal edildi"
    with connect(name) as c, c.transaction():
        c.execute("UPDATE job_targets SET status = 'failed', finished_at = now(), output = COALESCE(NULLIF(output, ''), %s)"
                  " WHERE status IN ('queued', 'running')", (note,))
        jobs = c.execute("UPDATE jobs SET status = 'failed', finished_at = now(), summary = %s WHERE status IN ('queued', 'running')", (note,)).rowcount
        c.execute("UPDATE user_schedules SET run_requested = false WHERE run_requested")
        c.execute("UPDATE user_schedules SET next_run_at = NULL WHERE next_run_at <= now() + interval '1 hour'")   # worker sonraki zamanı hesaplar
        waiting = c.execute("UPDATE user_schedules SET enabled = false WHERE enabled AND repeat = 'when_online'").rowcount
        c.execute("UPDATE user_schedule_runs SET notify_pending = false WHERE notify_pending")
        c.execute("DELETE FROM settings WHERE key = 'backup_run'")
        c.execute("DELETE FROM sessions")
        # Canlıdaki denetim kaydı geri dönüşle birlikte gider; dönülen veritabanı da kimin döndürdüğünü bilsin.
        c.execute("INSERT INTO audit_log (user_id, username, action, target, detail, ip) VALUES ((SELECT id FROM users WHERE username = %s), %s,"
                  " 'backups.restore', %s, '{}'::jsonb, NULLIF(%s, ''))", (who, who, target, ip))
        closed = _keep_accounts(c, accounts, same_server)
        others = c.execute("SELECT count(*) AS n FROM users WHERE is_active AND username <> 'ankamon'").fetchone()["n"]
    return {"gorev": jobs, "zamanlama": waiting, "kapali_hesap": closed, "hesap": others, "hesap_okunamadi": unread}


# ------------------------------------------------------------------ ad takası

def _rename(pairs: list[tuple[str, str]]) -> None:
    """Hepsi tek işlemde. Önce bağlantı kapatılır ve oturumlar kesilir; TimescaleDB'nin arka plan işçileri hemen yeniden bağlanmaya çalışır."""
    try:
        _rename_all(pairs)
    except BaseException:   # adlar değişmediyse eskisi bağlantıya kapalı kalmasın: Ankamon bir daha açılamazdı
        for old in {old for old, _ in pairs} & names():
            _allow(old)
        raise


def _allow(name: str, allow: bool = True) -> None:
    with connect("postgres") as c:
        c.execute(sql.SQL("ALTER DATABASE {} WITH ALLOW_CONNECTIONS {}").format(sql.Identifier(name), sql.SQL("true" if allow else "false")))


def _rename_all(pairs: list[tuple[str, str]]) -> None:
    with connect("postgres") as c:
        for old, _ in pairs:
            _allow(old, False)
        for attempt in range(20):
            c.execute("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = ANY(%s) AND pid <> pg_backend_pid()", ([p[0] for p in pairs],))
            time.sleep(0.5)
            try:
                with c.transaction():
                    for old, new in pairs:
                        c.execute(sql.SQL("ALTER DATABASE {} RENAME TO {}").format(sql.Identifier(old), sql.Identifier(new)))
                break
            except psycopg.errors.ObjectInUse:
                if attempt == 19:
                    raise RestoreError("Veritabanının açık oturumları kapatılamadı.") from None
    for _, new in pairs:
        _allow(new)


def swap_in(databases: list[str]) -> None:
    """Önce drop_previous(strict=True) çağrılmış olmalı: geri alma <ad>_onceki'yi bu işin bıraktığını varsayar."""
    present = names()
    pairs = []
    for db in databases:
        if db in present:
            pairs.append((db, f"{db}_onceki"))
        pairs.append((f"{db}_geri", db))
    _rename(pairs)


def swap_back() -> None:
    """Önceki adlar varsa geri konur; yoksa takas hiç olmamıştır. Yan veritabanları silinir."""
    present = names()
    for db in SWAPPED:
        if f"{db}_onceki" in present:
            drop(f"{db}_iptal")
            pairs = [(db, f"{db}_iptal")] if db in present else []
            _rename([*pairs, (f"{db}_onceki", db)])
        elif db in present:   # takastan hemen önce kesilmiş olabilir
            _allow(db)
    drop_side()


def drop_side() -> None:
    for name in (SIDE, *(f"{db}_{suffix}" for db in SWAPPED for suffix in ("geri", "iptal"))):
        drop(name)


def drop_previous(strict: bool = False) -> None:
    for db in SWAPPED:
        try:
            drop(f"{db}_onceki")
        except psycopg.Error:
            if strict:
                raise
            log.exception("önceki veritabanı silinemedi: %s", db)


def keep_previous() -> None:
    """Şu anki durum yedeklenemeden dönüldüyse eski veritabanı bir süre ayrı adla, bağlantıya kapalı durur (engine.KEEP_DAYS)."""
    present = names()
    for db in SWAPPED:
        if f"{db}_onceki" in present:
            drop(f"{db}_saklanan")
            _rename([(f"{db}_onceki", f"{db}_saklanan")])
            _allow(f"{db}_saklanan", False)


def drop_kept() -> None:
    for db in SWAPPED:
        drop(f"{db}_saklanan")


def leftovers() -> bool:
    """Biten işten kalmış önceki ya da yan veritabanı var mı (silinmesi yarıda kalmış olabilir)."""
    wanted = [SIDE, *(f"{db}_{suffix}" for db in SWAPPED for suffix in ("onceki", "geri", "iptal"))]
    with connect("postgres") as c:
        return c.execute("SELECT 1 FROM pg_database WHERE datname = ANY(%s) LIMIT 1", (wanted,)).fetchone() is not None
