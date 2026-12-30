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

"""Sunucunun adını yönetilen Linux cihazların hosts dosyasına yazar (kullanıcı isteği 2026-12-04).

Neden: bazı ağlar gerçek mDNS'i (UDP 5353→5353) süzer; Linux'ta Avahi/nss-mdns hep 5353'ten sorar ve LLMNR istemcisi yoktur,
bu yüzden cihaz Ankamon'u ne <ad> ne <ad>.local ile bulur; TiHA'nın log hedefi <ad>.local:514'e de loglar gitmez (2026-12-03
ölçümü; ağın durumu: tasks/server_name_network). İş cihazda actions/server-name-hosts/run.sh ile yapılır (işaretli tek satır,
cloud-init şablonu, elle yazılmış çakışan satır uyarısı — ayrıntı o dosyada).

Kip settings.server_name_hosts.mode (Ayarlar ▸ Ağ ▸ Bilgisayar adı): auto (vars.: cihaz <ad>.local'i ağdan bulamıyorsa yaz,
buluyorsa Ankamon'un satırını kaldır) | always | off (Ankamon'un yazdığını kaldır). Cihaz başına durum devices.facts
.server_name_hosts = {key, status, addr, conflict, at, msg}; key = "<kip>|<sunucunun o cihaza bakan adresi>|<adlar>".
Cihaz yeniden işlenir: key değişince (bilgisayar adı Ayarlar'dan değişti, sunucunun adresi değişti, kip değişti), cihaz
yeniden açılınca (device_power_probes.booted_at — açılış betikleri hosts'u yeniden yazabilir), RECHECK_SECONDS'ta bir ve
başarısız denemeden RETRY_SECONDS sonra. Kapalı kipte yalnız satırı yazılmış cihazlara bağlanılır.
"""

from __future__ import annotations

import json
import logging
import os
import re
import socket
import time

from .. import activity
from .. import ssh_trust
from ..executor import ansible_gate
from ..executor.cast import server_address
from ..executor.jobs import _action_dir, _device_access

log = logging.getLogger(__name__)

ACTION = "server-name-hosts"
MODES = ("auto", "always", "off")
HOSTCTL_CURRENT = "/data/hostctl/current"   # host yardımcısının yazdığı güncel ad (backend NetifControl::HOSTCTL_CURRENT)
NAME_RE = re.compile(r"^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$")
RECHECK_SECONDS = 12 * 3600
RETRY_SECONDS = 1800
BATCH = 30            # tur başına en çok cihaz (Ansible 20 paralel; auto kipinde cihaz mDNS yanıtını ≤8 sn bekler)
TIMEOUT_SECONDS = 60
_WRITTEN = ("yazildi", "guncel")
# Cihaz kapandı ya da ağdan düştü («çevrim içi» bilgisi birkaç dakika geriden gelir): arıza değildir, RETRY_SECONDS sonra yeniden denenir.
_GONE_RE = re.compile(r"timed out|zaman aşımı|unreachable|no route to host|connection (?:refused|reset|closed)|could not be sent|bağlanılamadı\.$|"
                      r"failed to connect to the host via ssh:?\s*$", re.I)
_STATE_RE = re.compile(r"^DURUM=(\w+) ADRES=(\S+) CAKISMA=([01])\s*$", re.M)


def server_name() -> str | None:
    """Sunucunun güncel adı: host yardımcısının dosyası (Ayarlar'dan değişince hemen), yoksa konteynerin adı."""
    try:
        with open(HOSTCTL_CURRENT, encoding="utf-8") as f:
            name = f.readline().strip().lower()
    except OSError:
        name = ""
    name = name or socket.gethostname().strip().lower()
    return name if NAME_RE.match(name) else None


def mode_of(conn) -> str:
    row = conn.execute("SELECT value FROM settings WHERE key = 'server_name_hosts'").fetchone()
    value = row["value"] if row else None
    mode = value.get("mode") if isinstance(value, dict) else None
    return mode if mode in MODES else "auto"


def _due(dev: dict, key: str, mode: str, now: int) -> bool:
    state = dev["state"] if isinstance(dev["state"], dict) else None
    if mode == "off":
        # Yalnız Ankamon'un satır yazdığı cihazlar (kaldırılacak); öbürlerine bağlanmaya gerek yok.
        return bool(state) and (state.get("status") in _WRITTEN or (state.get("status") == "failed" and
                                state.get("key", "").startswith("off|") and now - int(state.get("at") or 0) > RETRY_SECONDS))
    if not state or state.get("key") != key:
        return True
    at = int(state.get("at") or 0)
    if state.get("status") == "failed":
        return now - at > RETRY_SECONDS
    booted = dev["booted_at"]
    return (booted is not None and booted.timestamp() > at) or now - at > RECHECK_SECONDS


def _gone(status: str | None, msg: str) -> bool:
    """Başarısızlık cihazın o anda ulaşılamaz oluşundan mı (giriş reddi ve onay eksikliği değil)."""
    return status in ("unreachable", "timeout") and "permission denied" not in msg.lower() and (not msg or bool(_GONE_RE.search(msg)))


def _store(conn, device_id: int, state: dict) -> None:
    conn.execute("UPDATE devices SET facts = facts || jsonb_build_object('server_name_hosts', %s::jsonb) WHERE id = %s",
                 (json.dumps(state, ensure_ascii=False), device_id))


def run(conn) -> None:
    name = server_name()
    if not name:
        return
    names = f"{name} {name}.local"
    mode = mode_of(conn)
    # Yalnız onaylı cihaz (SSH güveni; kullanıcı isteği 2026-12-09) — bağlantı Ansible ile süzgeçten geçer (executor/ansible_gate).
    devices = conn.execute(
        f"""SELECT d.id, host(d.ip) AS ip, d.facts->'server_name_hosts' AS state,
                  (SELECT max(p.booted_at) FROM device_power_probes p WHERE p.device_id = d.id) AS booted_at
           FROM devices d
           WHERE d.online AND d.ssh_ok AND d.ip IS NOT NULL AND device_os_family(d.id) = 'linux'
             AND {ssh_trust.approved_sql("d")}
           ORDER BY d.id""").fetchall()
    now = int(time.time())
    due: dict[str, list[dict]] = {}   # sunucunun cihaza bakan adresi → cihazlar (adres cihaza ortam değişkeniyle gider)
    count = 0
    for dev in devices:
        try:
            addr = server_address(dev["ip"])
        except OSError:
            continue
        key = f"{mode}|{addr}|{names}"
        if _due(dev, key, mode, now):
            was_failed = isinstance(dev["state"], dict) and dev["state"].get("status") == "failed"
            due.setdefault(addr, []).append({"id": dev["id"], "ip": dev["ip"], "key": key, "was_failed": was_failed})
            count += 1
            if count >= BATCH:
                break
    if not due:
        return
    user, password = _device_access(conn)
    if not password:
        return
    with open(os.path.join(_action_dir(ACTION), "run.sh"), encoding="utf-8") as f:
        script = f.read()

    # Ankamon logs'a yalnız değişiklik düşer ("guncel"/"mdns" her yeniden doğrulamada tekrarlanır).
    changes = {"yazildi": 0, "kaldirildi": 0}
    failed: list[str] = []   # "#<cihaz>: neden" — tek kayıtta toplanır, ayrıntıda gösterilir
    for addr, hosts in due.items():
        env = {"ANKAMON_NAMES": names, "ANKAMON_MODE": mode, "ANKAMON_IP": addr}
        results = ansible_gate.run([{"id": h["id"], "ip": h["ip"]} for h in hosts], user, password, body=script, env=env,
                              timeout=TIMEOUT_SECONDS)
        for h in hosts:
            res = results.get(h["id"], {})
            output = res.get("output") or ""
            m = _STATE_RE.search(output)
            # ssh'in "Warning: Permanently added … to the list of known hosts." satırı hata değil (UserKnownHostsFile=/dev/null).
            msg = "\n".join(line for line in output.splitlines()
                            if not line.startswith("DURUM=") and "Permanently added" not in line)[-500:]
            if res.get("status") == "ok" and m:
                state = {"key": h["key"], "status": m.group(1), "addr": m.group(2), "conflict": m.group(3) == "1",
                         "at": now, "msg": msg}
                if state["status"] in changes:
                    changes[state["status"]] += 1
            else:
                # Yeniden deneme (30 dk'da bir) aynı uyarıyı yinelemesin: yalnız yeni düşen cihaz sayılır/loglanır.
                if _gone(res.get("status"), msg):
                    log.info("cihaz #%s ulaşılamıyor, hosts kaydı sonra yazılacak: %s", h["id"], msg[:200])
                elif not h["was_failed"]:
                    failed.append(f"#{h['id']}: {msg[:200] or 'neden bildirilmedi'}")
                state = {"key": h["key"], "status": "failed", "addr": addr, "conflict": False, "at": now,
                         "msg": msg or "Cihaza bağlanılamadı."}
            _store(conn, h["id"], state)

    parts = []
    if changes["yazildi"]:
        parts.append(f"{changes['yazildi']} cihaza yazıldı")
    if changes["kaldirildi"]:
        parts.append(f"{changes['kaldirildi']} cihazdan kaldırıldı")
    if failed:
        parts.append(f"{len(failed)} cihazda yazılamadı")
    if parts:
        activity.record(conn, f"Sunucu adı ({name}) hosts kaydı: " + ", ".join(parts), "warn" if failed else "info",
                        "worker", "\n".join(failed))
