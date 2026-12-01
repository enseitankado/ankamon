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

"""Özet havuzu (av_pool) ve cihaz özet envanteri.

Havuz: yalnız Ankamon'un kendi özetlediği (gelen baytlardan) ve kendi motoruyla taradığı SİSTEM dosyaları. Karar motor
sürümüne, imza sürümüne ve tarama ayarına bağlıdır:
  - tarama ayarı değiştiyse karar geçersizdir;
  - motor/imza eskiyse karar clean_days boyunca "yeniden taranacak" olarak geçerli sayılır; referans taraması yalnız
    referans cihazdaki kopyayı yeniden tarar, öteki cihazlar sonucu kullanır.

Envanter (/data/antivirus/inventory/<cihaz>.bin): cihazın sistem dosyası özetlerinin sıralı 8 baytlık önekleri; zararlı
çıkan içeriğin hangi cihazlarda bulunduğu buradan aranır. Kullanıcı alanının özetleri tutulmaz.
"""

from __future__ import annotations

import bisect
import glob
import os
import time

from . import engine

INVENTORY = engine.DATA + "/inventory"


def valid_sql() -> str:
    return "settings_key = %(key)s AND verdict = 'clean' AND (sig_version = %(sig)s AND engine_version = %(eng)s" \
           " OR verified_at > now() - make_interval(days => %(days)s))"


def known_blob(conn, sig: str, eng: str, days: int) -> bytes:
    """Cihaza gönderilen doğrulanmış özetler: sıralı 16 baytlık önekler."""
    rows = conn.execute(f"SELECT substring(sha256 FROM 1 FOR 16) AS p FROM av_pool WHERE {valid_sql()}",
                        {"key": engine.SETTINGS_KEY, "sig": sig, "eng": eng, "days": days}).fetchall()
    return b"".join(sorted(bytes(r["p"]) for r in rows))


def lookup(conn, digests: list[bytes]) -> dict[bytes, dict]:
    rows = conn.execute("SELECT * FROM av_pool WHERE sha256 = ANY(%s) AND settings_key = %s",
                        (digests, engine.SETTINGS_KEY)).fetchall()
    return {bytes(r["sha256"]): dict(r) for r in rows}


def usable(entry: dict | None, sig: str, eng: str, days: int, now: float | None = None) -> bool:
    """Karar kullanılabilir mi (bkz. modül başı)."""
    if not entry or entry["verdict"] != "clean" or entry["settings_key"] != engine.SETTINGS_KEY:
        return False
    if entry["sig_version"] == sig and entry["engine_version"] == eng:
        return True
    age = (time.time() if now is None else now) - entry["verified_at"].timestamp()
    return age < days * 86400


def recheck_due(entry: dict | None, digest: bytes, sig: str, eng: str, days: int, now: float | None = None) -> bool:
    """Referans taraması bu içeriği yeniden taramalı mı: bilinmiyor, geçersiz ya da eski imzalı ve süresinin yarısını geçti
    (özete göre yarı–tam süre arasına dağıtılır: yük günlere yayılır, karar dolmadan yenilenir)."""
    if not entry or entry["settings_key"] != engine.SETTINGS_KEY:
        return True
    if entry["sig_version"] == sig and entry["engine_version"] == eng:
        return False
    age = (time.time() if now is None else now) - entry["verified_at"].timestamp()
    return age >= days * 86400 * (0.5 + 0.4 * digest[0] / 255)


def put(conn, digest: bytes, size: int, verdict: str, signature: str, sig: str, eng: str) -> None:
    conn.execute(
        """INSERT INTO av_pool (sha256, size, verdict, signature, engine_version, sig_version, settings_key)
           VALUES (%s, %s, %s, %s, %s, %s, %s)
           ON CONFLICT (sha256) DO UPDATE SET verdict = EXCLUDED.verdict, signature = EXCLUDED.signature,
             engine_version = EXCLUDED.engine_version, sig_version = EXCLUDED.sig_version,
             settings_key = EXCLUDED.settings_key, verified_at = now()""",
        (digest, size, verdict, signature[:200], eng, sig, engine.SETTINGS_KEY))
    if verdict == "bad":
        sightings(conn, digest)


def refresh_counts(conn, sig: str, eng: str, days: int) -> None:
    row = conn.execute(
        f"""SELECT count(*) AS total, count(*) FILTER (WHERE {valid_sql()}) AS valid,
                   count(*) FILTER (WHERE {valid_sql()} AND NOT (sig_version = %(sig)s AND engine_version = %(eng)s)) AS recheck
            FROM av_pool""", {"key": engine.SETTINGS_KEY, "sig": sig, "eng": eng, "days": days}).fetchone()
    conn.execute("UPDATE av_engine_state SET pool_total = %s, pool_valid = %s, pool_recheck = %s WHERE id = 1",
                 (row["total"], row["valid"], row["recheck"]))


# ---- Envanter -----------------------------------------------------------------------------------------------------

def save_inventory(conn, device_id: int, digests) -> None:
    """digests: 32 baytlık özetler (yinelenebilir). Bilinen zararlılarla hemen karşılaştırılır."""
    prefixes = sorted({d[:8] for d in digests})
    os.makedirs(INVENTORY, mode=0o700, exist_ok=True)
    path = f"{INVENTORY}/{device_id}.bin"
    with open(path + ".tmp", "wb") as f:
        f.write(b"".join(prefixes))
    os.replace(path + ".tmp", path)
    have = set(prefixes)
    for r in conn.execute("SELECT sha256 FROM av_pool WHERE verdict = 'bad'").fetchall():
        d = bytes(r["sha256"])
        if d[:8] in have:
            _sighting(conn, d.hex(), device_id)


def sightings(conn, digest: bytes) -> int:
    """Özetin bulunduğu cihazları envanterlerden arar ve yazar; döner: cihaz sayısı."""
    n = 0
    for path in glob.glob(INVENTORY + "/*.bin"):
        try:
            device_id = int(os.path.basename(path)[:-4])
            with open(path, "rb") as f:
                data = f.read()
        except (OSError, ValueError):
            continue
        if contains(data, digest[:8]):
            n += _sighting(conn, digest.hex(), device_id)
    return n


def contains(data: bytes, prefix: bytes) -> bool:
    i = bisect.bisect_left(range(len(data) // 8), prefix, key=lambda k: data[k * 8:k * 8 + 8])
    return data[i * 8:i * 8 + 8] == prefix


def _sighting(conn, sha: str, device_id: int) -> int:
    return conn.execute(
        """INSERT INTO av_hash_sightings (sha256, device_id) SELECT %s, %s WHERE EXISTS (SELECT 1 FROM devices WHERE id = %s)
           ON CONFLICT (sha256, device_id) DO UPDATE SET seen_at = now()""", (sha, device_id, device_id)).rowcount


def prune_inventory(conn) -> None:
    alive = {r["id"] for r in conn.execute("SELECT id FROM devices").fetchall()}
    for path in glob.glob(INVENTORY + "/*.bin"):
        name = os.path.basename(path)[:-4]
        if name.isdigit() and int(name) not in alive:
            os.unlink(path)
