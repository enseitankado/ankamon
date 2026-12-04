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

"""Ağ gerçek mDNS'i (kaynak ve hedef portu 5353) taşıyor mu? Sunucunun her kartında, son görülen komşulara (ARP tablosu)
aynı soruyu iki yoldan sorar: (1) gerçek mDNS — 5353 portundan çok noktaya, yanıt da çok noktaya 5353'e gelir; (2) legacy —
geçici porttan, yanıt doğrudan bize gelir. Soru komşunun adresinin ters kaydıdır (PTR <d>.<c>.<b>.<a>.in-addr.arpa; Avahi
çalışan her cihaz kendi adresininkini yanıtlar) ve servis listesi (_services._dns-sd._udp.local). Legacy'ye yanıt veren
komşudan gerçek mDNS yanıtı gelmiyorsa aradaki ağ cihazı mDNS'i süzüyordur (2026-12-03 ölçümü: kaynak portu 5353 olan
paketler IPv4 ve IPv6'da düşüyor; LLMNR, legacy mDNS ve tek noktaya trafik geçiyor). O ağdaki Linux istemciler sunucuyu
adıyla (<ad>, <ad>.local) bulamaz: Avahi/nss-mdns hep 5353'ten sorar, LLMNR istemcileri yoktur. Ankamon bunun için
yönettiği Linux cihazların hosts dosyasına adını yazar (worker tasks/server_name_hosts, Ayarlar ▸ Ağ ▸ Bilgisayar adı).

Kullanım: ankamon-mdns-ag-denetimi.py [--json] [<kart> ...]   (kart verilmezse IPv4 adresli bütün fiziksel kartlar)
Çıktı (kart başına bir satır): "ag <kart> <adres> <durum> legacy=<n> gercek=<n> suzulen=<ip,ip,…|->"
durum: tasiyor (legacy'ye yanıt veren her komşudan gerçek mDNS yanıtı da geldi) | kismen | suzuyor (hiçbirinden gelmedi) |
belirsiz (yanıt veren komşu yok). --json: {"checked_at": <unix>, "ifaces": [{iface, addr, status, legacy, real,
filtered_count, filtered (ilk 20)}]}
Konteynerde host ağında çalışır (install.sh, worker); root gerekmez: 5353 Avahi'yle SO_REUSEADDR ile paylaşılır.
"""
import fcntl
import json
import os
import random
import select
import socket
import struct
import sys
import time

MDNS_GRUP = "224.0.0.251"
MDNS_PORT = 5353
EN_COK_KOMSU = 64          # kart başına sorulan komşu (paket sayısı 2 × bu)
BEKLEME_SN = 3.0           # yanıt bekleme süresi
SIOCGIFADDR, SIOCGIFNETMASK = 0x8915, 0x891B
SUZULEN_LISTE_SINIRI = 20  # çıktıda gösterilen süzülen adres sayısı


def _ioctl_ip(kart: str, istek: int) -> str | None:
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            return socket.inet_ntoa(fcntl.ioctl(s.fileno(), istek, struct.pack("256s", kart.encode()[:15]))[20:24])
        except OSError:
            return None


def fiziksel_kartlar() -> list[str]:
    """IPv4 adresi olan, açık fiziksel kartlar (lo, Docker köprüleri ve veth hariç)."""
    out = []
    for kart in sorted(os.listdir("/sys/class/net")):
        if kart == "lo" or kart.startswith(("docker", "br-", "veth")) or not os.path.exists(f"/sys/class/net/{kart}/device"):
            continue
        if _ioctl_ip(kart, SIOCGIFADDR):
            out.append(kart)
    return out


def kendi_adreslerim() -> set[str]:
    return {a for k in os.listdir("/sys/class/net") if (a := _ioctl_ip(k, SIOCGIFADDR))}


def komsular(kart: str, haric: set[str]) -> list[str]:
    """ARP tablosunda o kartta çözülmüş (tamamlanmış) komşu IPv4 adresleri."""
    out = []
    try:
        with open("/proc/net/arp", encoding="ascii") as f:
            satirlar = f.read().splitlines()[1:]
    except OSError:
        return out
    for satir in satirlar:
        p = satir.split()
        if len(p) >= 6 and p[5] == kart and int(p[2], 16) & 0x2 and p[3] != "00:00:00:00:00:00" and p[0] not in haric:
            out.append(p[0])
    random.shuffle(out)
    return out[:EN_COK_KOMSU]


def _soru(ad: str, kimlik: int) -> bytes:
    msg = struct.pack(">HHHHHH", kimlik, 0, 1, 0, 0, 0)
    for parca in ad.split("."):
        msg += bytes([len(parca)]) + parca.encode()
    return msg + b"\x00" + struct.pack(">HH", 12, 1)  # PTR, IN


def _alt_agda(ip: str, adres: str, maske: str) -> bool:
    a, b, m = (struct.unpack(">I", socket.inet_aton(x))[0] for x in (ip, adres, maske))
    return a & m == b & m


def denetle(kart: str, kendi: set[str]) -> dict:
    adres = _ioctl_ip(kart, SIOCGIFADDR)
    maske = _ioctl_ip(kart, SIOCGIFNETMASK) or "255.255.255.0"
    sonuc = {"iface": kart, "addr": adres or "", "status": "belirsiz", "legacy": 0, "real": 0, "filtered_count": 0,
             "filtered": []}
    if not adres:
        return sonuc
    hedefler = komsular(kart, kendi)
    adlar = [".".join(reversed(ip.split("."))) + ".in-addr.arpa" for ip in hedefler] + ["_services._dns-sd._udp.local"]

    gercek = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    legacy = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        # Gerçek mDNS: 5353'e bağlanır (Avahi de SO_REUSEADDR ile bağlı; ikimiz de çok noktaya gelenleri alırız).
        gercek.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        gercek.bind(("", MDNS_PORT))
        gercek.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, socket.inet_aton(MDNS_GRUP) + socket.inet_aton(adres))
        for s in (gercek, legacy):
            s.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton(adres))
            s.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 255)
        legacy.bind((adres, 0))
        kimlik = random.randint(1, 65535)
        for ad in adlar:
            gercek.sendto(_soru(ad, 0), (MDNS_GRUP, MDNS_PORT))
            legacy.sendto(_soru(ad, kimlik), (MDNS_GRUP, MDNS_PORT))
            time.sleep(0.01)
        yanit = {gercek: set(), legacy: set()}
        son = time.monotonic() + BEKLEME_SN
        while (kalan := son - time.monotonic()) > 0:
            hazir, _, _ = select.select([gercek, legacy], [], [], kalan)
            for s in hazir:
                veri, (ip, _port) = s.recvfrom(9000)
                # Yalnız yanıtlar (QR biti), en az bir kayıtla; kendi adreslerimiz ve başka kartın alt ağı sayılmaz.
                if len(veri) < 12 or not veri[2] & 0x80 or struct.unpack(">H", veri[6:8])[0] == 0:
                    continue
                if ip in kendi or not _alt_agda(ip, adres, maske):
                    continue
                if s is legacy and struct.unpack(">H", veri[:2])[0] not in (kimlik, 0):
                    continue
                yanit[s].add(ip)
    except OSError as exc:
        sonuc["error"] = str(exc)
        return sonuc
    finally:
        gercek.close()
        legacy.close()

    L, R = yanit[legacy], yanit[gercek]
    suzulen = sorted(L - R, key=lambda ip: socket.inet_aton(ip))
    sonuc.update(legacy=len(L), real=len(R), filtered_count=len(suzulen), filtered=suzulen[:SUZULEN_LISTE_SINIRI])
    if not L and not R:
        sonuc["status"] = "belirsiz"
    elif not suzulen:
        sonuc["status"] = "tasiyor"
    elif not R:
        sonuc["status"] = "suzuyor"
    else:
        sonuc["status"] = "kismen"
    return sonuc


def main() -> int:
    args = sys.argv[1:]
    as_json = "--json" in args
    kartlar = [a for a in args if a != "--json"] or fiziksel_kartlar()
    kendi = kendi_adreslerim()
    sonuclar = [denetle(k, kendi) for k in kartlar]
    if as_json:
        print(json.dumps({"checked_at": int(time.time()), "ifaces": sonuclar}, ensure_ascii=False))
    else:
        for r in sonuclar:
            print("ag", r["iface"], r["addr"] or "-", r["status"], f"legacy={r['legacy']}", f"gercek={r['real']}",
                  f"suzulen_sayi={r['filtered_count']}", "suzulen=" + (",".join(r["filtered"]) or "-"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
