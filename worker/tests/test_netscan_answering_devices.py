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

"""Taramanın kaçırdığı ama yönetim/ölçüm bağlantısına yanıt veren cihaz (netscan store._missed_but_answering, kullanıcı isteği
2026-12-29): görülmüş sayılır; adresi başka karta geçmişse ya da yanıt vermiyorsa sayılmaz."""

import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

from ankamon.netscan import store  # noqa: E402

KABLO, WIFI, DIGER = "00:00:5e:00:53:01", "00:00:5e:00:53:02", "00:00:5e:00:53:03"
ADRES = "192.0.2.10"


class FakeConn:
    def __init__(self, devices):
        self.devices, self.calls = devices, 0

    def execute(self, _sql, _args=()):
        self.calls += 1
        return mock.Mock(fetchall=lambda: self.devices)


def varlik(online=True, ip=ADRES):
    return {"id": 1, "ip": ip, "online": online, "source": "scan", "misses": 0}


class MissedButAnsweringTest(unittest.TestCase):
    def bul(self, existing, found, devices=({"mac": KABLO, "wifi_mac": WIFI, "ip": ADRES},)):
        conn = FakeConn(list(devices))
        return store._missed_but_answering(conn, existing, found), conn

    def test_answering_device_counts_as_seen(self):
        self.assertEqual(self.bul({KABLO: varlik()}, {})[0], {KABLO: ADRES})

    def test_wifi_card_of_answering_device(self):
        self.assertEqual(self.bul({WIFI: varlik()}, {})[0], {WIFI: ADRES})

    def test_silent_device_is_not_rescued(self):
        self.assertEqual(self.bul({KABLO: varlik()}, {}, devices=())[0], {})

    def test_other_address_is_not_proof(self):
        self.assertEqual(self.bul({KABLO: varlik(ip="192.0.2.99")}, {})[0], {})

    def test_address_taken_by_another_card(self):
        self.assertEqual(self.bul({KABLO: varlik()}, {DIGER: ADRES})[0], {})

    def test_already_offline_device_stays_offline(self):
        found, conn = self.bul({KABLO: varlik(online=False)}, {})
        self.assertEqual(found, {})
        self.assertEqual(conn.calls, 0)   # kaçan çevrim içi cihaz yoksa sorgu da yok

    def test_seen_device_needs_no_query(self):
        found, conn = self.bul({KABLO: varlik()}, {KABLO: ADRES})
        self.assertEqual((found, conn.calls), ({}, 0))


if __name__ == "__main__":
    unittest.main()
