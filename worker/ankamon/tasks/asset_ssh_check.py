# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Varlıklar'a giren cihaz hemen yönetilebilir mi (kullanıcı isteği 2026-11-26).

Eskiden yalnız akıllı tahta türündeki varlıklara (netscan store.devices_from_devices), log gönderenlere ya da elle eklenenlere
cihaz kaydı açılıyordu; SSH ile yönetilebilen başka bir bilgisayar Varlıklar'da hep «Yönetilebilir: Hayır» kalıyordu. Bu görev
worker'ın hızlı döngüsünde (10 sn) yöneticinin henüz karar vermediği çevrim içi varlıkları alır: 22. port açıksa SSH kimliğini okur ve YALNIZ
Ankamon'un anahtarıyla girişi dener. Ortak root parolası bilinmeyen cihaza ASLA gönderilmez (kullanıcı isteği 2026-11-30: ağa
takılan sahte bir SSH sunucusu parolayı öğrenebiliyordu). Cihaz kaydı açılmaz; onay bekleyenlere yazılır
(device_enroll_requests, source 'scan') — yönetici onaylayınca yönetilir. Sonuç net_devices.ssh_checked_at/ssh_check'e yazılır
(göç 067): aynı varlık günde bir kezden sık denenmez.

Kullanıcı isteği 2026-12-09 (yeni kurulumda yönetim servisi açık modem «onayınızı bekliyor» diye listelenmiş, onaylanınca
Ankamon ona ortak parolayla girmeyi denemeye başlamıştı):
- Yalnız bilgisayar türündeki varlıklar sorulur (SQL device_scan_enroll_type_ok, göç 091; elle seçilen tür geçerli). Türü
  sonradan uymaz olan varlığın bekleyen isteği silinir.
- Cihaz yönetici parolası tanımlı değilse süreç HİÇ işlemez: Windows görünen varlık için Windows hesabının, ötekiler için
  Linux hesabının parolası gerekir (ssh_trust.admin_access). İkisi de yoksa görev hiçbir varlığa bakmaz.

Cihaz kaydı olmak onaylı olmak değildir (kullanıcı bildirimi 2026-12-29): akıllı tahta sanılan varlığa kayıt kendiliğinden açılır.
Kaydı olan atlandığı için böyle bilgisayar ne onaylı ne «onay bekliyor»du, «Hayır (onaysız)» diye asılı kalıyordu. Artık yalnız
KARARI verilmiş kayıt (onaylı ya da izni kapatılmış — device_ssh_trust.approved_at) atlanır.

İşletim sistemi başlıktan doğrulanır: MAC önekine bakıp «Linux (Pardus ETAP)» sanılan Windows bilgisayarın isteği Windows olarak açılır,
Linux parolası ona gitmez. Windows hesabı tanımlı değilse istek açılmaz, nedeni yazılır (NO_WINDOWS_ACCOUNT; arayüzde
SshTrustApi::APPROVAL_STATE_SQL).

Ağ değiştiren cihazın kaydının IP'si tarama sonunda güncellenir (fill_device_ips), session_probe yeni çevrim içi olan kaydı
beklemeden yoklar (bkz. session_probe._fresh).
"""

from __future__ import annotations

import logging
import socket
from concurrent.futures import ThreadPoolExecutor

from .. import activity, ssh_trust
from ..executor import ansible_gate
from ..executor.jobs import _device_access
from ..netscan import standby_nic

log = logging.getLogger(__name__)

BATCH = 16
RECHECK = "1 day"
# Yönetim servisi yanıt veren ama isteği açılmamış kayıtlı cihaz (servisi sonradan açıldı) bir gün bekletilmez.
RECHECK_KNOWN = "10 minutes"
# net_devices.ssh_check: Windows bilgisayar, ama Ayarlar ▸ Cihaz erişimi'nde Windows yönetici hesabının parolası yok.
NO_WINDOWS_ACCOUNT = "no_windows_account"


def _banner(ip: str) -> str | None:
    """Yönetim servisinin başlığı (geciken cihazda ""); servis yoksa ya da yanıt veren kapalı bilgisayarın ağ kartıysa None."""
    try:
        with socket.create_connection((ip, 22), timeout=1.5) as sock:
            sock.settimeout(3)
            try:
                data = sock.recv(128)
            except OSError:
                return ""
    except OSError:
        return None
    return None if not data or data.startswith(standby_nic.CARD_BANNER) else data.decode("ascii", "replace")


def _scan(ip: str, windows_ok: bool = True) -> tuple[str | None, list[str], bool]:
    """Yönetim servisi ve kimliği (kimlik doğrulamasız). Döner: (sonuç, anahtarlar, başlığı Windows mu); sonuç "closed" | "denied" |
    NO_WINDOWS_ACCOUNT, None = denenecek."""
    banner = _banner(ip)
    if banner is None:
        return "closed", [], False
    windows = "windows" in banner.lower()
    if windows and not windows_ok:
        return NO_WINDOWS_ACCOUNT, [], True
    keys = ssh_trust.keyscan(ip)
    return (None if keys else "denied"), keys, windows


def _check_keys(rows: list[dict], user: str) -> dict:
    """Anahtarla giriş denemesi — tek Ansible çalıştırması, SSH güveni süzgecinden (executor/ansible_gate; kullanıcı isteği
    2026-12-09). Yalnız anahtarla denenir (ANKAMON_SSH_PROBE — bkz. docker/rootfs/ankamon-sshpass.sh): bilinmeyen cihaza
    parola GİTMEZ ("-" süzgeçte anahtar kipinin parola yer tutucusu). Döner: id → "ok"|"denied"."""
    res = ansible_gate.run([{"id": r["id"], "ip": r["ip"]} for r in rows], user, "-", command="true", timeout=10,
                           connect_timeout=5, extra_env={"ANKAMON_SSH_PROBE": "1"}, forks=8)
    return {r["id"]: ("ok" if res[r["id"]]["rc"] == 0 else "denied") for r in rows}


_EFFECTIVE_TYPE = "COALESCE(NULLIF(d.device_type, ''), d.type_auto)"


def run(conn) -> None:
    conn.execute(
        f"""DELETE FROM device_enroll_requests r
            WHERE r.source = 'scan' AND r.status = 'pending'
              AND NOT EXISTS (SELECT 1 FROM net_devices d WHERE d.mac::text = ANY (r.macs)
                                AND device_scan_enroll_type_ok({_EFFECTIVE_TYPE}))""")
    # Başka yoldan karara bağlanan cihazın (cihaza özel parola girildi, izni kapatıldı) tarama isteği asılı kalmasın.
    conn.execute(
        """DELETE FROM device_enroll_requests r
            WHERE r.source = 'scan' AND r.status = 'pending'
              AND EXISTS (SELECT 1 FROM devices b JOIN device_ssh_trust t ON t.device_id = b.id
                           WHERE (b.mac::text = ANY (r.macs) OR b.wifi_mac::text = ANY (r.macs))
                             AND t.approved_at > r.updated_at)""")
    linux_ok = bool(ssh_trust.admin_access(conn, None)[1])
    windows_ok = bool(ssh_trust.admin_access(conn, "windows")[1])
    if not (linux_ok or windows_ok):
        return
    rows = conn.execute(
        f"""SELECT d.id, host(d.ip) AS ip, d.mac::text AS mac, COALESCE(NULLIF(d.hostname, ''), d.label, '') AS hostname,
                   COALESCE(d.os_guess, '') AS os
            FROM net_devices d
            WHERE d.online AND d.ip IS NOT NULL AND d.mac IS NOT NULL AND d.source <> 'self'
              -- Yalnız ARP'de görünen, IP ile ulaşılamayan varlık denenmez (göç 135).
              AND NOT net_visible_only(d.network_id, d.ip, d.source, d.ip_reach)
              AND device_scan_enroll_type_ok({_EFFECTIVE_TYPE})
              AND CASE WHEN device_os_family_of(d.os_guess) = 'windows' THEN %(windows)s ELSE %(linux)s END
              AND (d.ssh_checked_at IS NULL OR d.ssh_checked_at < now() - interval '{RECHECK}'
                   OR (d.ssh_check = '{NO_WINDOWS_ACCOUNT}' AND %(windows)s)
                   OR (d.ssh_checked_at < now() - interval '{RECHECK_KNOWN}'
                       AND EXISTS (SELECT 1 FROM devices k WHERE d.mac IN (k.mac, k.wifi_mac) AND NOT k.asset_only AND k.ssh_ok)
                       AND NOT EXISTS (SELECT 1 FROM device_enroll_requests q WHERE d.mac::text = ANY (q.macs)
                                          AND q.status IN ('pending', 'rejected'))))
              -- Kararı verilmiş cihaz (onaylı ya da izni kapatılmış) sorulmaz; yalnız kaydının olması karar değildir.
              AND NOT EXISTS (SELECT 1 FROM devices b JOIN device_ssh_trust t ON t.device_id = b.id
                               WHERE d.mac IN (b.mac, b.wifi_mac) AND NOT b.asset_only
                                 AND (t.auth <> 'none' OR t.approved_at IS NOT NULL))
              -- «İstemciyi kaldır» ile çıkarılan cihaz (göç 096): yönetim servisi açık kalsa da yeniden onaya sorulmaz.
              AND NOT device_unenrolled(d.mac)
            ORDER BY d.ssh_checked_at NULLS FIRST, d.first_seen_at DESC
            LIMIT {BATCH}""", {"windows": windows_ok, "linux": linux_ok}
    ).fetchall()
    if not rows:
        return
    user, _ = _device_access(conn)
    with ThreadPoolExecutor(max_workers=min(8, len(rows))) as pool:
        scans = list(pool.map(lambda r: (r, *_scan(r["ip"], windows_ok)), rows))
    to_try = [r for r, state, _, _ in scans if state is None]
    tried = _check_keys(to_try, user) if to_try else {}
    results = [(r, state or tried[r["id"]], keys, windows) for r, state, keys, windows in scans]
    for r, res, keys, windows in results:
        conn.execute("UPDATE net_devices SET ssh_checked_at = now(), ssh_check = %s WHERE id = %s", (res, r["id"]))
        os_name, family = (r["os"] if "windows" in r["os"].lower() else "Windows", "windows") if windows else (r["os"], None)
        if windows:
            # Daha önce yanlış aileyle açılmış istek düzelir: onaylanınca Windows hesabı kullanılsın, Linux parolası gitmesin.
            conn.execute("""UPDATE device_enroll_requests SET os = %s, family = 'windows'
                             WHERE %s = ANY(macs) AND source = 'scan' AND status IN ('pending', 'rejected') AND family IS DISTINCT FROM 'windows'""",
                         (os_name[:120], r["mac"]))
        if res == "closed" or not keys:
            continue
        # Cihaz kaydı açılmaz: yönetici onaylar (Sistem ▸ Ayarlar ▸ Cihaz güveni). Reddedilen yeniden sorulmaz.
        updated = conn.execute(
            """UPDATE device_enroll_requests SET ip = %s, host_keys = %s, key_ok = %s, hostname = COALESCE(NULLIF(%s, ''), hostname),
                      updated_at = now()
                WHERE %s = ANY(macs) AND status IN ('pending', 'rejected') AND source = 'scan' RETURNING id""",
            (r["ip"], keys, res == "ok", r["hostname"], r["mac"])).fetchone()
        if updated:
            continue
        conn.execute(
            """INSERT INTO device_enroll_requests (source, hostname, os, family, macs, ip, host_keys, key_ok)
               VALUES ('scan', %s, %s, %s, %s, %s, %s, %s)""",
            (r["hostname"], os_name[:120], family, [r["mac"]], r["ip"], keys, res == "ok"))
        activity.record(conn, f"Yönetim servisi açık yeni cihaz onay bekliyor: {r['mac']} ({r['ip']})")
