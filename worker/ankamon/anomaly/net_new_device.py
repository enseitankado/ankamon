# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Ankamon — ETAP akıllı tahtaları için merkezi log, izleme ve yönetim sunucusu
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

"""Anomali: ağa yeni eklenen cihaz (net_new_device) — Ağ ▸ Varlıklar'da o MAC ilk kez görüldü (kullanıcı isteği 2026-11-30).

Kaynak ağ taramasıdır (net_devices.first_seen_at); cihaza bağlanılmaz. Ankamon bir ağı LEARN boyunca (1 hafta) izlemeden
o ağda "yeni cihaz" üretilmez: envanter bu sürede dolar, yoksa ilk günlerde bütün ağ yeni görünürdü. Süre ağ başına işler
(net_networks.created_at) — sonradan eklenen ağ da kendi öğrenme haftasını bekler. Elle eklenen varlıklar ve sunucunun
kendisi sayılmaz; başka ağa geçen cihaz yeni değildir (bir MAC = tek varlık, göç 068).

Kayıt cihaz kaydına değil MAC'e aittir (host = MAC, cihaz kaydı varsa device_id) ve bitmiş doğar (başlangıç = bitiş = ilk
görülme): süren bir sorun değil, bir olaydır; bildirimi bir kez gider (bkz. tasks/ntfy_notify.py EVENT_KINDS). Kapsam
döndürülmez: varlık sonradan silinse de kayıt kalır.
"""

from __future__ import annotations

import datetime

from ..netscan import oui

KIND = "net_new_device"
EVERY = 60
WINDOW = datetime.timedelta(hours=6)
LEARN = datetime.timedelta(days=7)

_NEW = """
SELECT n.mac::text AS mac, host(n.ip) AS ip, n.hostname, n.vendor, n.first_seen_at,
       COALESCE(NULLIF(n.device_type, ''), n.type_auto) AS type,
       COALESCE(NULLIF(n.label, ''), NULLIF(n.hostname, ''), host(n.ip), n.mac::text) AS name,
       COALESCE(NULLIF(w.name, ''), w.cidr::text) AS network,
       (SELECT b.id FROM devices b WHERE b.mac = n.mac OR b.wifi_mac = n.mac ORDER BY b.id LIMIT 1) AS device_id
FROM net_devices n JOIN net_networks w ON w.id = n.network_id
WHERE n.source NOT IN ('self', 'manual') AND n.first_seen_at >= %s AND n.first_seen_at >= w.created_at + %s
ORDER BY n.first_seen_at
"""

# Aynı varlığın adı/IP'si sonradan değişse de olay kaydının metni ilk yazıldığı gibi kalır.
_KNOWN = "SELECT host, started_at FROM anomalies WHERE kind = %s AND started_at >= %s"


def describe(r: dict) -> str:
    """Kaydın ayrıntı metni: ad, IP, MAC, üretici, tür ve ağ; rastgele MAC'te telefon/tablet uyarısı."""
    parts = [p for p in (r["ip"], r["mac"].upper()) if p]
    if r["vendor"]:
        parts.append(r["vendor"])
    if r["hostname"]:
        parts.append(f"ad: {r['hostname']}")
    if r["type"]:
        parts.append(f"tür: {r['type']}")
    text = f"{r['network']} ağında ilk kez görüldü: " + ", ".join(parts)
    if oui.is_random(r["mac"]):
        text += " — rastgele MAC adresi (telefon ya da tablet olabilir; aynı cihaz yeni adresle yeniden yeni görünebilir)"
    return text


def detect(conn, since):
    known = {(k["host"], k["started_at"]) for k in conn.execute(_KNOWN, (KIND, since)).fetchall()}
    found = []
    for r in conn.execute(_NEW, (since, LEARN)).fetchall():
        if (r["mac"], r["first_seen_at"]) in known:
            continue
        found.append({"host": r["mac"], "device_id": r["device_id"], "device_name": r["name"],
                      "started_at": r["first_seen_at"], "ended_at": r["first_seen_at"],
                      "detail": {"mac": r["mac"], "ip": r["ip"], "vendor": r["vendor"], "network": r["network"],
                                 "text": describe(r)}})
    return found, []
