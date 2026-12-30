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

"""Yabancı blokların kendiliğinden keşfi (kullanıcı isteği 2026-12-23): pasif ARP dinleme + DHCP sunucusu yoklaması.

Pasif ARP: fiziksel arabirimlerde (IPv4 adresi olmasa da — ifaces.physical_up) yalnız ARP çerçeveleri (ETH_P_ARP) okunur;
promiscuous AÇILMAZ, ARP zaten yayındır. Her çerçevenin GÖNDERENİ (sender IP + MAC) bir kanıttır: o adres o bacakta
kullanılıyor. Kayıtlı hiçbir ağın kapsamadığı adres «yabancı» sayılır; bloğu = onu kapsayan, son yoklamada bir DHCP
sunucusunun dağıttığı alt ağ, yoksa adresin /24'ü. Blok ağ listesine girer (store.add_discovered) ve görüldüğü arabirimden
ARP ile taranır (__main__._sweep).

DHCP: nmap broadcast-dhcp-discover (rastgele MAC ile DISCOVER; REQUEST göndermez, adres almaz) her fiziksel arabirimde
düzenli aralıkla çalışır. Teklifler net_dhcp_offers'a yazılır (Varlıklar ▸ Ağlar ipucu); teklif edilen alt ağ bilinmiyorsa
o da bulunan ağ olarak taranır.
"""

from __future__ import annotations

import ipaddress
import logging
import select
import socket
import struct
import subprocess
import threading
import time
import xml.etree.ElementTree as ET

from .probe import log_timeout

log = logging.getLogger("ankamon.netscan")

ETH_P_ARP = 0x0806
# Yabancı sayılmayan adresler: yerel/özel amaçlı bloklar (APIPA, döngü, çoklu yayın, ayrılmış, 0.0.0.0/8).
_IGNORED = [ipaddress.ip_network(n) for n in ("0.0.0.0/8", "127.0.0.0/8", "169.254.0.0/16", "224.0.0.0/4", "240.0.0.0/4")]
# Kendiliğinden taranan bir bloğun en büyük boyu: daha büyük DHCP alt ağı (ör. /16) teklif edilen adresin /20'sine daraltılır.
MAX_AUTO_HOSTS = 4096
DEFAULT_PREFIX = 24
# Bellekte tutulan en çok gönderen kaydı (sahte ARP seli belleği şişirmesin).
_MAX_SEEN = 20000


def parse_arp(frame: bytes) -> tuple[str, str, str] | None:
    """Ethernet çerçevesindeki ARP'nin (gönderen MAC, gönderen IP, hedef IP)'si; IPv4/Ethernet ARP değilse None."""
    if len(frame) < 42 or frame[12:14] != b"\x08\x06":
        return None
    htype, ptype, hlen, plen = struct.unpack("!HHBB", frame[14:20])
    if htype != 1 or ptype != 0x0800 or hlen != 6 or plen != 4:
        return None
    sha = ":".join("%02x" % b for b in frame[22:28])
    spa = socket.inet_ntoa(frame[28:32])
    tpa = socket.inet_ntoa(frame[38:42])
    return sha, spa, tpa


def candidate(ip: str) -> bool:
    """Adres yabancı blok kanıtı olabilir mi (0.0.0.0 — ARP yoklaması —, APIPA, çoklu yayın vb. değil)."""
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return False
    return addr.version == 4 and not any(addr in n for n in _IGNORED) and str(addr) != "255.255.255.255"


def block_for(ip: str, dhcp_cidrs: list) -> ipaddress.IPv4Network:
    """Adresin bloğu: onu kapsayan en dar DHCP alt ağı (MAX_AUTO_HOSTS'a daraltılmış), yoksa /24."""
    addr = ipaddress.ip_address(ip)
    for net in sorted((ipaddress.ip_network(c) for c in dhcp_cidrs), key=lambda n: -n.prefixlen):
        if addr in net:
            return narrow(net, addr)
    return ipaddress.ip_network(f"{ip}/{DEFAULT_PREFIX}", strict=False)


def narrow(net: ipaddress.IPv4Network, around) -> ipaddress.IPv4Network:
    """MAX_AUTO_HOSTS'tan büyük bloğu verilen adresi kapsayan en büyük izinli alt bloğa daraltır."""
    if net.num_addresses <= MAX_AUTO_HOSTS:
        return net
    prefix = 32 - (MAX_AUTO_HOSTS.bit_length() - 1)
    return ipaddress.ip_network(f"{around}/{prefix}", strict=False)


def scan_targets(cidr: str, others: list[str]) -> list[str]:
    """Bloğun taranacak parçaları: içindeki DAHA DAR kayıtlı ağlar çıkarılır (onlar kendi taramalarında; aynı cihaz iki ağ
    arasında gidip gelmesin). Ör. 192.168.0.0/21 − 192.168.0.0/24 → 192.168.1.0/24, 192.168.2.0/23, 192.168.4.0/22."""
    block = ipaddress.ip_network(cidr)
    parts = [block]
    for other in others:
        inner = ipaddress.ip_network(other)
        if inner == block or not inner.subnet_of(block):
            continue
        nxt = []
        for part in parts:
            if inner.subnet_of(part):
                nxt.extend(part.address_exclude(inner))
            elif not part.subnet_of(inner):
                nxt.append(part)
        parts = nxt
    return [str(p) for p in sorted(parts)]


class ArpWatch:
    """Fiziksel arabirimlerde ARP'yi pasif dinler; gönderenleri biriktirir (take() ile alınır).

    Arka iş parçacığında run(); arabirim listesi dakikada bir tazelenir (kart takılıp çıkarılabilir). Kendi MAC'lerimizden
    çıkan ARP sayılmaz."""

    def __init__(self, ifaces_fn, own_macs_fn):
        self._ifaces_fn = ifaces_fn
        self._own_macs_fn = own_macs_fn
        self._lock = threading.Lock()
        self._seen: dict[str, tuple[str, str, float]] = {}   # ip → (mac, arabirim, son görülme)
        self.frames = 0

    def take(self) -> dict[str, tuple[str, str, float]]:
        with self._lock:
            seen, self._seen = self._seen, {}
        return seen

    def run(self) -> None:
        socks: dict[str, socket.socket] = {}
        own: set[str] = set()
        refreshed = 0.0
        while True:
            try:
                if time.monotonic() - refreshed > 60:
                    refreshed = time.monotonic()
                    own = {m.lower() for m in self._own_macs_fn()}
                    want = set(self._ifaces_fn())
                    for name in list(socks):
                        if name not in want:
                            socks.pop(name).close()
                    for name in sorted(want - set(socks)):
                        try:
                            sock = socket.socket(socket.AF_PACKET, socket.SOCK_RAW, socket.htons(ETH_P_ARP))
                            sock.bind((name, 0))
                            sock.setblocking(False)
                            socks[name] = sock
                            log.info("pasif ARP dinleme: %s", name)
                        except OSError as exc:
                            log.warning("pasif ARP dinlenemiyor (%s): %s", name, exc)
                if not socks:
                    time.sleep(30)
                    continue
                by_fd = {s.fileno(): (n, s) for n, s in socks.items()}
                readable, _, _ = select.select(list(by_fd), [], [], 5)
                for fd in readable:
                    name, sock = by_fd[fd]
                    try:
                        frame = sock.recv(64)
                    except OSError:
                        continue
                    arp = parse_arp(frame)
                    if not arp or arp[0] in own or not candidate(arp[1]):
                        continue
                    self.frames += 1
                    with self._lock:
                        if len(self._seen) < _MAX_SEEN or arp[1] in self._seen:
                            self._seen[arp[1]] = (arp[0], name, time.time())
            except Exception:  # noqa: BLE001 — dinleme durmasın
                log.exception("pasif ARP dinleme hatası")
                for sock in socks.values():
                    sock.close()
                socks = {}
                refreshed = 0.0
                time.sleep(10)


# Bilinen DHCP alanları → kısa Türkçe ad (ipucunda bu sırayla; bilinmeyenler nmap'in adıyla sona).
DHCP_FIELDS = [
    ("Server Identifier", "DHCP sunucusu"), ("IP Offered", "Teklif edilen adres"), ("Subnet Mask", "Maske"),
    ("Router", "Geçit"), ("Domain Name Server", "DNS"), ("Domain Name", "Alan adı"), ("Broadcast Address", "Yayın adresi"),
    ("IP Address Lease Time", "Kira süresi"), ("Renewal Time Value", "Yenileme"), ("Rebinding Time Value", "Yeniden bağlama"),
    ("NTP Servers", "NTP"), ("WPAD", "WPAD"), ("TFTP Server Name", "TFTP sunucusu"), ("Bootfile Name", "Önyükleme dosyası"),
]


def parse_dhcp_xml(xml: str) -> list[dict]:
    """nmap -oX çıktısındaki broadcast-dhcp-discover yanıtları: [{alan: değer}] (çok değerli alan virgülle birleşir)."""
    try:
        root = ET.fromstring(xml)
    except ET.ParseError:
        return []
    out = []
    for script in root.iter("script"):
        if script.get("id") != "broadcast-dhcp-discover":
            continue
        for table in script.findall("table"):
            fields: dict[str, str] = {}
            for child in table:
                key = child.get("key") or ""
                if not key:
                    continue
                # Tek değer <elem key=…>, çok değer (ör. birden çok DNS) <table key=…><elem>…</elem>…</table>.
                values = [child.text.strip()] if child.tag == "elem" and child.text else \
                    [e.text.strip() for e in child.iter("elem") if e.text]
                if values:
                    fields[key] = ", ".join(([fields[key]] if key in fields else []) + values)
            if fields.get("DHCP Message Type", "DHCPOFFER") in ("DHCPOFFER", "DHCPACK") and fields.get("Server Identifier"):
                out.append(fields)
    return out


def dhcp_discover(iface: str, timeout: int = 8) -> list[dict]:
    """Arabirimdeki DHCP sunucularının teklifleri (bkz. parse_dhcp_xml). nmap düşük öncelikte; hata → []."""
    cmd = ["nice", "-n", "19", "nmap", "-n", "-e", iface, "--script", "broadcast-dhcp-discover",
           "--script-args", f"broadcast-dhcp-discover.timeout={timeout}s", "-oX", "-"]
    started = time.monotonic()
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout + 40)
    except subprocess.TimeoutExpired:
        log_timeout(f"DHCP yoklaması ({iface})", timeout + 40, started)
        return []
    except (OSError, subprocess.SubprocessError) as exc:
        log.warning("DHCP yoklaması yapılamadı (%s): %s", iface, exc)
        return []
    return parse_dhcp_xml(proc.stdout)


def offer_cidr(fields: dict) -> ipaddress.IPv4Network | None:
    """Teklifin alt ağı: teklif edilen adres (yoksa geçit) + maske."""
    mask = fields.get("Subnet Mask")
    base = fields.get("IP Offered") or (fields.get("Router") or "").split(",")[0].strip()
    if not mask or not base:
        return None
    try:
        return ipaddress.ip_network(f"{base}/{mask}", strict=False)
    except ValueError:
        return None
