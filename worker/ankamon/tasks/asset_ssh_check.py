# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Varlıklar'a giren cihaz hemen yönetilebilir mi (kullanıcı isteği 2026-11-26).

Eskiden yalnız akıllı tahta türündeki varlıklara (netscan store.devices_from_devices), log gönderenlere ya da elle eklenenlere
cihaz kaydı açılıyordu; SSH ile yönetilebilen başka bir bilgisayar Varlıklar'da hep «Yönetilebilir: Hayır» kalıyordu. Bu görev
worker'ın hızlı döngüsünde (10 sn) cihaz kaydı OLMAYAN çevrim içi varlıkları alır: 22. port açıksa Ayarlar ▸ SSH erişimi
bilgileriyle bir kez root girişi dener; başarılıysa cihaz kaydı açar (source 'scan') — device_status ve session_probe onu
hemen yoklar, «Yönetilebilir» Evet olur. Sonuç net_devices.ssh_checked_at/ssh_check'e yazılır (göç 067): aynı varlık
günde bir kezden sık denenmez, parola denemesi cihazda kilitlenme/gürültü yaratmaz.

Kaydı OLAN cihazlar burada değil: ağ değiştiren cihazın kaydının IP'si tarama sonunda güncellenir (fill_device_ips),
session_probe yeni çevrim içi olan kaydı beklemeden yoklar (bkz. session_probe._fresh).
"""

from __future__ import annotations

import logging
import os
import socket
import subprocess
from concurrent.futures import ThreadPoolExecutor

from .. import activity
from ..executor.jobs import _device_access
from ..executor.session_probe import _SSH_OPTS

log = logging.getLogger(__name__)

BATCH = 16
RECHECK = "1 day"


def _port_open(ip: str) -> bool:
    try:
        with socket.create_connection((ip, 22), timeout=1.5):
            return True
    except OSError:
        return False


def _check(ip: str, user: str, password: str) -> str:
    if not _port_open(ip):
        return "closed"
    cmd = ["sshpass", "-e", "ssh", *_SSH_OPTS, "-o", "ConnectTimeout=5", f"{user}@{ip}", "true"]
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "SSHPASS": password}
    try:
        proc = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=env, timeout=10)
    except subprocess.TimeoutExpired:
        return "denied"
    return "ok" if proc.returncode == 0 else "denied"


def run(conn) -> None:
    rows = conn.execute(
        f"""SELECT d.id, host(d.ip) AS ip, d.mac::text AS mac FROM net_devices d
            WHERE d.online AND d.ip IS NOT NULL AND d.mac IS NOT NULL AND d.source <> 'self'
              AND (d.ssh_checked_at IS NULL OR d.ssh_checked_at < now() - interval '{RECHECK}')
              AND NOT EXISTS (SELECT 1 FROM devices b WHERE d.mac IN (b.mac, b.wifi_mac))
            ORDER BY d.ssh_checked_at NULLS FIRST, d.first_seen_at DESC
            LIMIT {BATCH}"""
    ).fetchall()
    if not rows:
        return
    user, password = _device_access(conn)
    if not password:
        return
    with ThreadPoolExecutor(max_workers=min(8, len(rows))) as pool:
        results = list(pool.map(lambda r: (r, _check(r["ip"], user, password)), rows))
    created = 0
    for r, res in results:
        conn.execute("UPDATE net_devices SET ssh_checked_at = now(), ssh_check = %s WHERE id = %s", (res, r["id"]))
        if res != "ok":
            continue
        new = conn.execute(
            """INSERT INTO devices (mac, ip, label, hostname, source)
               SELECT d.mac, d.ip, COALESCE(NULLIF(d.label, ''), k.label, ''), NULLIF(d.hostname, ''), 'scan'
               FROM net_devices d LEFT JOIN net_known_aliases k ON k.mac = d.mac
               WHERE d.id = %s AND NOT EXISTS (SELECT 1 FROM devices b WHERE d.mac IN (b.mac, b.wifi_mac))
               RETURNING id""", (r["id"],)).fetchone()
        if new:
            created += 1
            activity.record(conn, f"Yeni yönetilebilir cihaz (SSH ile root girişi başarılı): {r['mac']} ({r['ip']})")
    if created:
        # Varlıklar listesi sürümü: arayüz birkaç saniye içinde yeni kaydı (Yönetilebilir) görsün.
        conn.execute("UPDATE netscan_state SET version = version + 1 WHERE id = 1")
        log.info("SSH ile yönetilebilen %d varlık için cihaz kaydı açıldı", created)
