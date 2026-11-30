# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Varlıklar'a giren cihaz hemen yönetilebilir mi (kullanıcı isteği 2026-11-26).

Eskiden yalnız akıllı tahta türündeki varlıklara (netscan store.devices_from_devices), log gönderenlere ya da elle eklenenlere
cihaz kaydı açılıyordu; SSH ile yönetilebilen başka bir bilgisayar Varlıklar'da hep «Yönetilebilir: Hayır» kalıyordu. Bu görev
worker'ın hızlı döngüsünde (10 sn) cihaz kaydı OLMAYAN çevrim içi varlıkları alır: 22. port açıksa SSH kimliğini okur ve YALNIZ
Ankamon'un anahtarıyla girişi dener. Ortak root parolası bilinmeyen cihaza ASLA gönderilmez (kullanıcı isteği 2026-11-30: ağa
takılan sahte bir SSH sunucusu parolayı öğrenebiliyordu). Cihaz kaydı açılmaz; onay bekleyenlere yazılır
(device_enroll_requests, source 'scan') — yönetici onaylayınca yönetilir. Sonuç net_devices.ssh_checked_at/ssh_check'e yazılır
(göç 067): aynı varlık günde bir kezden sık denenmez.

Kaydı OLAN cihazlar burada değil: ağ değiştiren cihazın kaydının IP'si tarama sonunda güncellenir (fill_device_ips),
session_probe yeni çevrim içi olan kaydı beklemeden yoklar (bkz. session_probe._fresh).
"""

from __future__ import annotations

import logging
import os
import socket
import subprocess
from concurrent.futures import ThreadPoolExecutor

from .. import activity, ssh_trust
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


def _check(ip: str, user: str) -> tuple[str, list[str]]:
    """Yalnız anahtarla denenir (ANKAMON_SSH_PROBE — bkz. docker/rootfs/ankamon-sshpass.sh): bilinmeyen cihaza parola GİTMEZ."""
    if not _port_open(ip):
        return "closed", []
    keys = ssh_trust.keyscan(ip)
    if not keys:
        return "denied", []
    cmd = ["sshpass", "-e", "ssh", *_SSH_OPTS, "-o", "ConnectTimeout=5", f"{user}@{ip}", "true"]
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "SSHPASS": "-", "ANKAMON_SSH_PROBE": "1"}
    try:
        proc = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=env, timeout=10)
    except subprocess.TimeoutExpired:
        return "denied", keys
    return ("ok" if proc.returncode == 0 else "denied"), keys


def run(conn) -> None:
    rows = conn.execute(
        f"""SELECT d.id, host(d.ip) AS ip, d.mac::text AS mac, COALESCE(NULLIF(d.hostname, ''), d.label, '') AS hostname,
                   COALESCE(d.os_guess, '') AS os
            FROM net_devices d
            WHERE d.online AND d.ip IS NOT NULL AND d.mac IS NOT NULL AND d.source <> 'self'
              AND (d.ssh_checked_at IS NULL OR d.ssh_checked_at < now() - interval '{RECHECK}')
              AND NOT EXISTS (SELECT 1 FROM devices b WHERE d.mac IN (b.mac, b.wifi_mac))
            ORDER BY d.ssh_checked_at NULLS FIRST, d.first_seen_at DESC
            LIMIT {BATCH}"""
    ).fetchall()
    if not rows:
        return
    user, _ = _device_access(conn)
    with ThreadPoolExecutor(max_workers=min(8, len(rows))) as pool:
        results = list(pool.map(lambda r: (r, *_check(r["ip"], user)), rows))
    for r, res, keys in results:
        conn.execute("UPDATE net_devices SET ssh_checked_at = now(), ssh_check = %s WHERE id = %s", (res, r["id"]))
        if res == "closed" or not keys:
            continue
        # Cihaz kaydı açılmaz: yönetici onaylar (Ayarlar ▸ Cihaz erişimi ▸ SSH güveni). Reddedilen yeniden sorulmaz.
        updated = conn.execute(
            """UPDATE device_enroll_requests SET ip = %s, host_keys = %s, key_ok = %s, hostname = COALESCE(NULLIF(%s, ''), hostname),
                      updated_at = now()
                WHERE %s = ANY(macs) AND status IN ('pending', 'rejected') AND source = 'scan' RETURNING id""",
            (r["ip"], keys, res == "ok", r["hostname"], r["mac"])).fetchone()
        if updated:
            continue
        conn.execute(
            """INSERT INTO device_enroll_requests (source, hostname, os, macs, ip, host_keys, key_ok)
               VALUES ('scan', %s, %s, %s, %s, %s, %s)""", (r["hostname"], r["os"][:120], [r["mac"]], r["ip"], keys, res == "ok"))
        activity.record(conn, f"SSH'i açık yeni cihaz onay bekliyor: {r['mac']} ({r['ip']})")
