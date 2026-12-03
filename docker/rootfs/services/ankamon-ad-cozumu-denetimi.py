#!/usr/bin/env python3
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

"""Sunucunun kendi adı ağdan çözülüyor mu? mDNS (<ad>.local) ve LLMNR (<ad>) sorgusunu IPv4 ve IPv6 üzerinden, verilen
her ağ kartında gönderir; yanıt gelip gelmediğini yazar. install.sh kurulum sonunda çağırır (konteynerde, host ağında).

Kullanım: ankamon-ad-cozumu-denetimi.py <ad> <kart> [<kart> ...]
Çıktı (her yol için bir satır): "<yol> <ok|yok> <kart|-> <yanıt veren adres|->", yol ∈ mdns4 mdns6 llmnr4 llmnr6.
mDNS sorgusu kaynak portu 5353 olmadığından "eski tek yönlü" (legacy unicast) sorgudur: yanıt doğrudan bize döner.
"""
import random
import socket
import struct
import sys

YOLLAR = (
    ("mdns4", socket.AF_INET, "224.0.0.251", 5353, 1, True),
    ("mdns6", socket.AF_INET6, "ff02::fb", 5353, 28, True),
    ("llmnr4", socket.AF_INET, "224.0.0.252", 5355, 1, False),
    ("llmnr6", socket.AF_INET6, "ff02::1:3", 5355, 28, False),
)


def sorgu(ad: str, qtype: int) -> tuple[int, bytes]:
    tid = random.randint(1, 65535)
    msg = struct.pack(">HHHHHH", tid, 0, 1, 0, 0, 0)
    for parca in ad.split("."):
        msg += bytes([len(parca)]) + parca.encode()
    return tid, msg + b"\x00" + struct.pack(">HH", qtype, 1)


def dene(ad: str, kart: str, aile: int, hedef: str, port: int, qtype: int) -> str | None:
    """Yanıt veren adres ya da None."""
    s = socket.socket(aile, socket.SOCK_DGRAM)
    try:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_BINDTODEVICE, kart.encode())
        s.settimeout(1.5)
        tid, msg = sorgu(ad, qtype)
        if aile == socket.AF_INET6:
            s.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_MULTICAST_IF, socket.if_nametoindex(kart))
            s.sendto(msg, (hedef, port, 0, socket.if_nametoindex(kart)))
        else:
            s.sendto(msg, (hedef, port))
        while True:
            veri, adres = s.recvfrom(4096)
            # Kimlik eşleşsin ve en az bir yanıt kaydı (ANCOUNT) olsun.
            if len(veri) >= 12 and struct.unpack(">H", veri[:2])[0] in (tid, 0) and struct.unpack(">H", veri[6:8])[0] > 0:
                return adres[0].split("%")[0]
    except OSError:
        return None
    finally:
        s.close()


def main() -> int:
    if len(sys.argv) < 3:
        print(__doc__.strip().splitlines()[3], file=sys.stderr)
        return 2
    ad, kartlar = sys.argv[1], sys.argv[2:]
    for yol, aile, hedef, port, qtype, mdns in YOLLAR:
        sonuc = None
        for kart in kartlar:
            sonuc = dene(ad + ".local" if mdns else ad, kart, aile, hedef, port, qtype)
            if sonuc:
                print(yol, "ok", kart, sonuc)
                break
        if not sonuc:
            print(yol, "yok", "-", "-")
    return 0


if __name__ == "__main__":
    sys.exit(main())
