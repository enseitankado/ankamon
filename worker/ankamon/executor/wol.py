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

"""Wake-on-LAN sihirli paketi (uzaktan uyandırma).

Sihirli paket yerel ağ yayınıyla (broadcast) gider; konteyner host ağını kullandığından fiziksel ağa ulaşır
(bkz. docker-compose.yml network_mode). Sunucu birden çok ağa bağlı olabilir (cihaz + idari ağ): paket,
cihazın bilinen IP'sinin düştüğü yerel ağın arabirimine BAĞLANARAK (SO_BINDTODEVICE) o ağın kendi yayın
adresine (maske arabirimden) ve 255.255.255.255'e gönderilir — varsayılan rotanın arabirimine değil.
IP bilinmiyorsa ya da hiçbir yerel ağa düşmüyorsa bağlı her ağa ayrı ayrı gönderilir.
"""

from __future__ import annotations

import ipaddress
import logging
import socket

from ..netscan import ifaces

log = logging.getLogger(__name__)


def _magic(mac: str) -> bytes:
    raw = bytes.fromhex(mac.replace(":", "").replace("-", ""))
    return b"\xff" * 6 + raw * 16


def _nets() -> list[tuple[str, ipaddress.IPv4Network]]:
    return [(n["iface"], ipaddress.ip_network(n["cidr"])) for n in ifaces.networks()]


def _off_network(ip: str | None, nets: list) -> bool:
    """Cihazın son bilinen adresi sunucunun bağlı olduğu ağların hiçbirinde değil mi (IP ya da ağ bilinmiyorsa hüküm yok)."""
    try:
        return bool(ip and nets) and not any(ipaddress.ip_address(ip) in net for _, net in nets)
    except ValueError:
        return False


def _targets(ip: str | None, nets: list | None = None) -> list[tuple[str | None, str]]:
    """[(arabirim, yayın adresi)] — bağlı her ağ; cihazın bilinen IP'sinin ağı önce.

    Yalnız kayıttaki IP'nin ağına göndermek yetmez: IP eskiyebilir (DHCP, kablo başka porta/VLAN'a). 2026-11-13'te
    «B Blok - Arge 1»in kaydı eski 10.255.187.x IP'sini taşıyordu, tahta 192.168.23.x'teydi: paket yalnız eth1'e gitti,
    tahta uyanmadı; bütün ağlara gönderilince uyandı. Sihirli paket yalnız MAC'i eşleşen kartı uyandırır, öteki ağlara
    gitmesi zararsızdır."""
    nets = _nets() if nets is None else nets
    if ip:
        try:
            addr = ipaddress.ip_address(ip)
            nets = sorted(nets, key=lambda n: addr not in n[1])
        except ValueError:
            pass
    if not nets:  # arabirim okunamadı: eski davranış (varsayılan rotadan genel yayın)
        return [(None, "255.255.255.255")]
    return [(iface, str(net.broadcast_address)) for iface, net in nets]


def wake(mac: str, ip: str | None) -> tuple[bool, str]:
    """Verilen MAC'e sihirli paket gönderir. (başarı, ileti) döner.

    mac her zaman KABLOLU kartın MAC'idir (devices.mac); kablosuz MAC (devices.wifi_mac, göç 043) kullanılmaz:
    kapalı cihazda Wi-Fi kartı ağa bağlı değildir, Wi-Fi WoL cihazlarda genelde desteklenmez.

    Cihaz sunucunun bağlı olmadığı bir ağda kayıtlıysa paket yine gönderilir (kayıttaki IP eskimiş olabilir) ama iş başarısız
    sayılır (kullanıcı bildirimi 2026-12-29): paket yönlendiriciden geçmez, «gönderildi» yazması yanıltıyordu. Son satır nedendir,
    bildirimde görünür (arayüz ui.DeviceOps.__watchToastJob) ve cihaza göre değişmez."""
    if not mac:
        return False, "Bu cihazın kablolu MAC adresi kayıtlı değil; uyandırma gönderilemez."
    try:
        packet = _magic(mac)
    except ValueError:
        return False, f"Geçersiz MAC adresi: {mac}"

    sent = []
    nets = _nets()
    for iface, broadcast in _targets(ip, nets):
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
            if iface:
                try:
                    sock.setsockopt(socket.SOL_SOCKET, socket.SO_BINDTODEVICE, iface.encode())
                except OSError as exc:
                    log.warning("WoL arabirime bağlanamadı (%s): %s", iface, exc)
                    continue
            for address in dict.fromkeys((broadcast, "255.255.255.255")):
                for port in (9, 7):
                    try:
                        sock.sendto(packet, (address, port))
                        sent.append(f"{address}:{port}" + (f" ({iface})" if iface else ""))
                    except OSError as exc:
                        log.warning("WoL gönderilemedi (%s %s): %s", iface or "-", address, exc)
    if sent and _off_network(ip, nets):
        return False, (f"Cihazın son adresi {ip}; paket yalnız sunucunun bağlı olduğu ağlara çıktı: " + ", ".join(sent) + "\n"
                       "Sunucu cihazın son görüldüğü ağa bağlı değil; uyandırma paketi oraya ulaşmaz.")
    if sent:
        return True, "Sihirli paket gönderildi: " + ", ".join(sent)
    return False, "Sihirli paket gönderilemedi."
