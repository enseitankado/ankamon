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

"""Zamanlanmış görev «Mesai dışında açık kalan cihazları bul» (after_hours_scan — kullanıcı isteği 2026-12-20).

Sürekli izleyen «Açık kalan cihaz» denetiminden (after_hours.py) farkı: yapılandırma istemez, seçilen saatte bir kez bakar ve
bulduklarını görev sonucuna yazar (görev bildirimi işaretliyse ntfy ile gider). Açık sayma kuralı ve adlar aynıdır; sürekli
denetimde dışlanmış varlıklar burada da sayılmaz.

Parametreler: hours = "facility" (Ayarlar ▸ Kuruluş'taki çalışma saatleri; mesai içindeyse tarama yapılmaz) | "always" (görevin
çalıştığı an mesai dışı sayılır — çalışma saati girilmemiş tesis için), scope = "all" (bütün varlıklar) | "managed" (yalnız
yönetilen cihazlar). Bulunanlar Sağlık ▸ Rapor'a da yazılır; sürekli denetim etkinse kaydı zaten o tuttuğundan yinelenmez.
"""

from __future__ import annotations

import datetime
import json

from .. import facility_hours
from . import after_hours

NAME_LIMIT = 12


def find_open(assets: list[dict], excluded: set[str], now: datetime.datetime, managed_only: bool = False) -> list[dict]:
    """Şu an açık varlıklar (cihaz başına bir satır), ada göre sıralı; her birine "sources" eklenir."""
    found = []
    for a in assets:
        if a["mac"] in excluded or (managed_only and a["device_id"] is None):
            continue
        sources, _ = after_hours.evidence(a, now, now - after_hours.FRESH)
        if sources:
            found.append(dict(a, sources=sources))
    return sorted(after_hours._one_per_device(found), key=lambda a: a["name"].casefold())


def summary_text(found: list[dict]) -> str:
    if not found:
        return "Mesai dışında açık cihaz yok"
    names = ", ".join(a["name"] for a in found[:NAME_LIMIT])
    more = f" ve {len(found) - NAME_LIMIT} cihaz daha" if len(found) > NAME_LIMIT else ""
    return f"{len(found)} cihaz mesai dışında açık: {names}{more}"


def run(conn, params: dict, say) -> str:
    now = conn.execute("SELECT now() AS now").fetchone()["now"]
    hours = facility_hours.load_work_hours(conn)
    if params.get("hours") != "always":
        if hours is None:
            raise RuntimeError("Çalışma saatleri girilmemiş (Sistem ▸ Ayarlar ▸ Kuruluş).")
        if facility_hours.is_open(hours, now):
            text = f"Mesai içinde; tarama yapılmadı ({facility_hours.describe_work_hours(hours)})"
            say("info", text)
            return text
    watch = after_hours.load_watch(conn)
    found = find_open(conn.execute(after_hours._ASSETS).fetchall(), watch["excluded"], now, params.get("scope") == "managed")
    for a in found:
        ways = ", ".join(after_hours._SOURCE_TEXT.get(s, s) for s in a["sources"])
        say("out", f"{a['name']}  {a['ip'] or ''}  {a['mac']}  ({a['network']}; {ways})")
    if found and not (watch["enabled"] and hours is not None):
        for a in found:
            detail = {"text": f"Zamanlanmış taramada mesai dışında açık bulundu; IP {a['ip'] or '—'}", "mac": a["mac"], "ip": a["ip"],
                      "network": a["network"], "sources": a["sources"], "scheduled_scan": True}
            conn.execute(
                """INSERT INTO anomalies (kind, host, device_id, device_name, started_at, ended_at, detail)
                   VALUES (%s, %s, %s, %s, %s, %s, %s::jsonb) ON CONFLICT (kind, host, started_at) DO NOTHING""",
                (after_hours.KIND, a["mac"], a["device_id"], a["name"], now, now, json.dumps(detail, ensure_ascii=False)))
    return summary_text(found)
