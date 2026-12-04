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

"""Ağ, sunucunun adını (gerçek mDNS) taşıyor mu? — Ayarlar ▸ Ağ ▸ Bilgisayar adı'ndaki "Ağda adla bulunma" durumu.

services/ankamon-mdns-ag-denetimi.py her kartta komşulara aynı soruyu gerçek mDNS ve legacy yoluyla sorar (bkz. o dosya);
sonuç settings.server_name_network'e yazılır: {checked_at, ifaces: [{iface, addr, status, legacy, real, filtered_count,
filtered}], requested_at?}. Denetim CHECK_EVERY_SECONDS'ta bir, arayüzdeki "Şimdi denetle" isteğinde (requested_at >
checked_at; POST /api/settings/name-check) ise hızlı turda (≤10 sn) çalışır. Durum değişince Ankamon logs'a bir kayıt düşer.
"""

from __future__ import annotations

import json
import logging
import subprocess
import time

from .. import activity

log = logging.getLogger(__name__)

SCRIPT = "/opt/ankamon/services/ankamon-mdns-ag-denetimi.py"
CHECK_EVERY_SECONDS = 6 * 3600
# Denetim kart başına ~3 sn bekler; çok kartlı sunucuda bile bu sürede biter.
TIMEOUT_SECONDS = 60

STATUS_TEXT = {
    "tasiyor": "ad duyurularını taşıyor",
    "kismen": "ad duyurularını kısmen engelliyor",
    "suzuyor": "ad duyurularını engelliyor",
    "belirsiz": "belirlenemedi (yanıt veren cihaz yok)",
}


def _load(conn) -> dict:
    row = conn.execute("SELECT value FROM settings WHERE key = 'server_name_network'").fetchone()
    value = row["value"] if row else None
    return value if isinstance(value, dict) else {}


def _summary(result: dict) -> dict[str, str]:
    return {i.get("iface", ""): i.get("status", "") for i in result.get("ifaces") or []}


def run(conn) -> None:
    current = _load(conn)
    checked = int(current.get("checked_at") or 0)
    requested = int(current.get("requested_at") or 0)
    if requested <= checked and time.time() - checked < CHECK_EVERY_SECONDS:
        return
    try:
        out = subprocess.run(["python3", SCRIPT, "--json"], capture_output=True, text=True, timeout=TIMEOUT_SECONDS,
                             check=True).stdout
        result = json.loads(out)
    except (OSError, subprocess.SubprocessError, ValueError) as exc:
        log.warning("ağ ad denetimi çalıştırılamadı: %s", exc)
        # Hatada her turda yeniden denenmesin: denetim zamanı ilerler, istek karşılanmış sayılır.
        result = {"checked_at": int(time.time()), "ifaces": [], "error": str(exc)[:300]}
    if requested:
        result["requested_at"] = requested
    conn.execute(
        """INSERT INTO settings (key, value) VALUES ('server_name_network', %s::jsonb)
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()""",
        (json.dumps(result, ensure_ascii=False),))
    before, after = _summary(current), _summary(result)
    if after and before != after:
        text = ", ".join(f"{iface} {STATUS_TEXT.get(status, status)}" for iface, status in sorted(after.items()))
        level = "warn" if any(s in ("suzuyor", "kismen") for s in after.values()) else "info"
        activity.record(conn, f"Ağda adla bulunma: {text}"[:200], level, "worker")
