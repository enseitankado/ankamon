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

"""Anomaliler: cihazda zararlı bulundu (av_malware) ve antivirüs imzaları eski (av_signature_old) — kullanıcı isteği 2026-12-01.

Kaynak antivirüs taramalarıdır (ankamon/antivirus); cihaza bağlanılmaz. Kayıt metni dış bildirime (ntfy) de gidebileceğinden
dosya yolu ve kullanıcı adı İÇERMEZ: yalnız sayı ve imza adları.
"""

from __future__ import annotations

import datetime
from types import SimpleNamespace

_MALWARE = """
SELECT d.id AS device_id, COALESCE(NULLIF(d.hostname, ''), host(d.ip), d.id::text) AS host,
       COALESCE(NULLIF(d.label, ''), d.hostname, host(d.ip)) AS name, min(f.first_seen_at) AS started_at,
       count(*) FILTER (WHERE f.status IN ('reported', 'quarantining')) AS open,
       CASE WHEN bool_or(f.status IN ('reported', 'quarantining')) THEN NULL
            ELSE max(COALESCE(f.decided_at, f.last_seen_at)) END AS ended_at,
       count(*) AS total, (array_agg(DISTINCT f.signature))[1:4] AS sigs
FROM av_findings f JOIN devices d ON d.id = f.device_id
GROUP BY d.id, date_trunc('day', f.first_seen_at)
"""


def _malware(conn, _since):
    found = []
    for r in conn.execute(_MALWARE).fetchall():
        text = f"{r['total']} zararlı dosya bulundu ({', '.join(r['sigs'] or [])})"
        text += f"; {r['open']} bulgu karar bekliyor" if r["open"] else "; hepsine karar verildi"
        found.append({"host": r["host"], "device_id": r["device_id"], "device_name": r["name"], "started_at": r["started_at"],
                      "ended_at": r["ended_at"], "detail": {"text": text, "count": r["total"], "open": r["open"]}})
    return found, []


def _signature_old(conn, _since):
    st = conn.execute("SELECT sig_built_at, update_error FROM av_engine_state WHERE id = 1").fetchone()
    cfg = conn.execute("SELECT value FROM settings WHERE key = 'antivirus'").fetchone()
    days = int(((cfg["value"] if cfg else None) or {}).get("sig_warn_days") or 3)
    now = datetime.datetime.now(datetime.timezone.utc)
    found = []
    due = st["sig_built_at"] + datetime.timedelta(days=days) if st and st["sig_built_at"] else None
    stale = due is not None and due < now
    if stale:
        age = (now - st["sig_built_at"]).days
        found.append({"host": "ankamon", "device_id": None, "device_name": "Ankamon", "started_at": due, "ended_at": None,
                      "detail": {"text": f"Antivirüs imzaları {age} günlük" + (f": {st['update_error']}" if st["update_error"] else "")}})
    for r in conn.execute("SELECT started_at, detail FROM anomalies WHERE kind = 'av_signature_old' AND ended_at IS NULL").fetchall():
        if not stale or r["started_at"] != due:
            found.append({"host": "ankamon", "device_id": None, "device_name": "Ankamon", "started_at": r["started_at"],
                          "ended_at": now, "detail": r["detail"]})
    return found, []


RULES = [SimpleNamespace(KIND="av_malware", EVERY=60, detect=_malware),
         SimpleNamespace(KIND="av_signature_old", EVERY=900, detect=_signature_old)]
