# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Ankamon sunucusunun sıcaklık geçmişi (kullanıcı isteği 2026-12-20): her turda (60 sn) okunan sensörler server_sensor_history
tablosuna yazılır; alt çubuk ▸ kaynak kullanımı penceresi ▸ Sıcaklık sekmesi çizer. «cpu», «disk», «board» kimlikli satırlar alt
çubuktaki üç özet değerdir, «s:» ile başlayanlar tek tek sensörler. KEEP_DAYS'ten eski kayıt silinir."""

from .. import serversensors

KEEP_DAYS = 90
SUMMARY_LABELS = {"cpu": "İşlemci", "disk": "Disk (en sıcak)", "board": "Anakart"}


def run(conn) -> None:
    sensors = serversensors.read_sensors()
    if not sensors:
        return
    rows = [(key, key, SUMMARY_LABELS[key], value) for key, value in serversensors.summary(sensors).items() if value is not None]
    rows += [("s:" + s["id"], s["kind"], s["label"], s["value"]) for s in sensors]
    for row in rows:
        conn.execute(
            """INSERT INTO server_sensor_history (ts, sensor, kind, label, value)
               VALUES (extract(epoch FROM date_trunc('minute', now()))::bigint, %s, %s, %s, %s) ON CONFLICT DO NOTHING""", row)
    conn.execute("DELETE FROM server_sensor_history WHERE ts < extract(epoch FROM now() - %s * interval '1 day')", (KEEP_DAYS,))
