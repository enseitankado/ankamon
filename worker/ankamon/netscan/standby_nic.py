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

"""Kapalı bilgisayarın ağ kartı yanıtı (kullanıcı bildirimi 2026-12-28): uzaktan yönetimli (DASH) Realtek kart, bilgisayar kapalıyken
bekleme gerilimiyle çalışır ve kendi yazılımıyla ağa yanıt verir — aynı MAC'le, çoğu kez BAŞKA bir IP'den. Kapalı tahta bu yüzden
«çevrim içi, Yönetilebilir: Hayır (anahtar)» görünüyor, kayıtlı adresi de kartın adresine dönüyordu.

Karar iki kanıta dayanır (kartta 27 yoklamanın 27'sinde aynı): ping yanıtının TTL'i 128'den büyük (kartın gömülü ağ yazılımı 255; Linux ve
macOS 64, Windows 128) ve DASH kapısı (623/664) açık. Kartın 22'deki davranışı KANIT YAPILMAZ: tek oturum kabul eder; duruma göre
«SSH-2.0-Realtek» başlığı yollar, başlıksız kapatır, susar ya da reddeder. İlk kural yalnız başlıksız kapanmaya bakıyordu, tahta aynı
gün yine «çevrim içi» göründü.
"""

from __future__ import annotations

import fcntl
import logging
import re
import socket
import struct
import subprocess
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager

from . import probe

log = logging.getLogger("ankamon.netscan")

DASH_PORTS = (623, 664)
CONNECT_TIMEOUT = 2.0
# İşletim sistemlerinin en büyük olağan başlangıç TTL'i; aynı ağ parçasında yolda azalmaz.
OS_MAX_TTL = 128
# Kartın SSH başlığı (tasks/device_status bununla «yönetim servisi yok» der).
CARD_BANNER = b"SSH-2.0-Realtek"

_proven: dict[str, str] = {}   # MAC → kart olduğu iki kanıtla görülen IP (bir kanıtın kaybolduğu turda karar korunur)

# linux/sockios.h, linux/if_arp.h
_SIOCDARP, _SIOCSARP = 0x8953, 0x8955
_ATF_COM = 0x02


def _arp_entry(request: int, iface: str, ip: str, mac: str) -> None:
    arpreq = (struct.pack("HH4s8x", socket.AF_INET, 0, socket.inet_aton(ip))
              + struct.pack("H6s8x", 1, bytes.fromhex(mac.replace(":", "")))
              + struct.pack("i", _ATF_COM) + bytes(16) + iface.encode().ljust(16, b"\0"))
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        fcntl.ioctl(sock, request, arpreq)


@contextmanager
def _aimed_at(iface: str, ip: str, mac: str):
    """Süresince bu adrese giden paketler verilen MAC'e gider. Kart, başka bir cihazın adresini kullanıyorsa çekirdeğin ARP kaydı
    ikisi arasında gidip geliyor, yoklama rastgele birine düşüyordu (ölçüldü: 12 denemenin 6'sı). Kayıt kalıcı değildir (çekirdek
    kendi yenileme kurallarını uygular) ve iş bitince silinir; yazılamazsa yoklama olağan yoldan yapılır."""
    try:
        _arp_entry(_SIOCSARP, iface, ip, mac)
    except OSError as exc:
        log.debug("ARP kaydı yöneltilemedi %s → %s: %s", ip, mac, exc)
        yield
        return
    try:
        yield
    finally:
        try:
            _arp_entry(_SIOCDARP, iface, ip, "00:00:00:00:00:00")
        except OSError:
            pass   # kayıt bu arada kendiliğinden düşmüş


def _reply_ttl(ip: str) -> int | None:
    """Ping yanıtının TTL'i; yanıt yoksa None."""
    try:
        out = subprocess.run(["ping", "-n", "-c", "3", "-i", "0.3", "-W", "1", ip], capture_output=True, text=True, timeout=6).stdout
    except (OSError, subprocess.TimeoutExpired):
        return None
    m = re.search(r"\bttl=(\d+)", out)
    return int(m[1]) if m else None


def _dash_port_open(ip: str) -> bool:
    for port in DASH_PORTS:
        try:
            with socket.create_connection((ip, port), timeout=CONNECT_TIMEOUT):
                return True
        except OSError:
            continue
    return False


def looks_standby(ip: str) -> bool | None:
    """Bu adresten yanıt veren, işletim sistemi değil kapalı bilgisayarın ağ kartı mı. None: kanıtlardan yalnız biri görüldü."""
    ttl = _reply_ttl(ip)
    if ttl is not None and ttl <= OS_MAX_TTL:
        return False   # işletim sistemi yanıt veriyor
    dash = _dash_port_open(ip)
    if ttl is None and not dash:
        return False
    return True if ttl is not None and dash else None


def standby_nic_answers(iface: str, ip: str, mac: str) -> bool:
    """looks_standby, yoklama bu MAC'e yöneltilerek. Kanıtlardan biri bu turda kaybolduysa (paket kaybı) önceki kesin karar geçerlidir."""
    with _aimed_at(iface, ip, mac):
        verdict = looks_standby(ip)
    if verdict is None:
        return _proven.get(mac) == ip
    if verdict:
        _proven[mac] = ip
    else:
        _proven.pop(mac, None)
    return verdict


def drop_standby(conn, net: dict, found: dict[str, str], spa: str | None = None) -> list[str]:
    """Taramada yanıt verenlerden kapalı bilgisayarların ağ kartlarını çıkarır (`found` yerinde değişir); çıkarılan MAC'leri döner.

    Yalnız kayıtlı cihazlara bakılır; kendi adresinde yönetilebilen cihaz zaten açıktır, boşuna yoklanmaz.
    Kart, adresi kullanan başka bir cihazın önüne geçmiş olabilir (arp-scan bir adresten yalnız ilk yanıtı alır; vaka: aydınlatma
    anahtarı çalıştığı halde çevrim dışı yazılmıştı): o adreste kayıtlı öteki cihazlara doğrudan kendi MAC'leriyle sorulur."""
    if not found:
        return []
    # Yönetilebilen cihaz da başka adreste görülürse bakılır: kapanışın ilk saniyelerinde son giriş hâlâ taze, kart ise yanıta başlamıştır.
    suspects = [r["mac"] for r in conn.execute(
        """SELECT b.mac::text AS mac, host(b.ip) AS ip,
                  COALESCE(b.ssh_ok AND b.session_checked_at > now() - interval '3 minutes', false) AS manageable
           FROM devices b WHERE b.mac = ANY(%s::macaddr[]) AND NOT b.asset_only""", (list(found),)).fetchall()
        if not r["manageable"] or r["ip"] != found[r["mac"]]]
    if not suspects:
        return []
    with ThreadPoolExecutor(max_workers=16) as pool:
        verdicts = list(pool.map(lambda mac: standby_nic_answers(net["iface"], found[mac], mac), suspects))
    dropped = [mac for mac, standby in zip(suspects, verdicts) if standby]
    for mac in dropped:
        ip = found.pop(mac)
        log.info("kapalı bilgisayarın ağ kartı yanıt veriyor, çevrim içi sayılmadı: %s (%s)", mac, ip)
        for r in conn.execute(
                "SELECT mac::text AS mac FROM net_devices WHERE network_id = %s AND ip = %s AND mac <> %s AND source <> 'self'",
                (net["id"], ip, mac)).fetchall():
            if r["mac"] not in found and probe.arp_ask(net["iface"], ip, r["mac"], spa=spa):
                found[r["mac"]] = ip
                log.info("adres çakışması: %s adresini %s de kullanıyor", ip, r["mac"])
    return dropped
