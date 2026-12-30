# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Hazır komutun cihaz kaydına yazdırdığı değerler (kullanıcı isteği 2026-12-30: grid'lerdeki «Başlatma» sütunu).

Betik, öğrendiği değeri çıktısına makine satırı olarak yazar: `##KAYIT {"record": "<tür>", …}` (runner/stream.py toplar; ham çıktı
penceresinde görünmez). İşlenmesi için action.json'da türün adı bulunmalıdır: "records": ["boot_settings"] — cihazdaki başka bir
komutun çıktısı kayda yazamaz. Kural: betik "teyit edildi" kaydını yalnız cihazdan okuduğu ya da yazıp geri okuduğu değer için
yazar. Görevi başlatan yol önemsizdir (hazır komut, pencere, zamanlanmış görev, eklentinin açtığı görev): hepsi buradan geçer.

Yeni tür: RECORDERS'a işlevi eklenir."""

from __future__ import annotations

import json
import logging

from . import boot_settings

log = logging.getLogger(__name__)

PREFIX = "##KAYIT "
MAX_RECORDS = 50        # cihaz başına bir işte en çok bu kadar kayıt satırı

# tür → fn(conn, cihaz no, görev no, görevin adı, kayıt) → yazıldı mı
RECORDERS = {"boot_settings": boot_settings.record}


def store(conn, device_id: int, job_id: int, source: str, declared, lines) -> None:
    """Hazır komutun kayıt satırlarını sırayla işler. Görevin sonucu önemsizdir: başarısız iş de değeri okumuş olabilir ya da
    «yazılacak» deyip yarıda kalmıştır. Bozuk satır ötekileri, kayıt hatası da görevi bozmaz."""
    allowed = [k for k in declared if k in RECORDERS] if isinstance(declared, list) else []
    written = False
    for line in lines or ():
        try:
            item = json.loads(line[len(PREFIX):])
        except ValueError:
            continue
        if not isinstance(item, dict) or item.get("record") not in allowed:
            continue
        try:
            written = RECORDERS[item["record"]](conn, device_id, job_id, source, item) or written
        except Exception:  # noqa: BLE001 — kayıt hatası görevi bozmasın
            log.exception("hazır komut kaydı yazılamadı: görev #%s cihaz %s", job_id, device_id)
    if written:
        conn.execute("UPDATE netscan_state SET version = version + 1 WHERE id = 1")     # açık grid'ler hemen tazelensin
