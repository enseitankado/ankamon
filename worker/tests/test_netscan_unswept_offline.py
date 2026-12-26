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

"""Taranmayan ağdaki kayıtların çevrim dışına çekilmesi (netscan store.mark_unswept_offline, kullanıcı bildirimi 2026-12-27):
sunucu bir ağdan ayrılınca ya da ağın taraması kapanınca o ağın cihazları son hallerinde «çevrim içi» donmaz."""

import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

from ankamon.netscan import store  # noqa: E402


class FakeConn:
    def __init__(self, returned):
        self.returned, self.calls = returned, []

    def execute(self, sql, args=()):
        self.calls.append((" ".join(sql.split()), args))
        rows = self.returned if sql.lstrip().startswith("UPDATE net_devices") else []
        return mock.Mock(fetchall=lambda: rows, fetchone=lambda: rows[0] if rows else None)


class UnsweptOfflineTest(unittest.TestCase):
    def run_mark(self, returned, swept=({"id": 7}, {"id": 9})):
        conn = FakeConn(returned)
        with mock.patch.object(store.activity, "record") as record:
            count = store.mark_unswept_offline(conn, list(swept))
        return count, conn, [c.args[1] for c in record.call_args_list]

    def test_nothing_stale(self):
        count, conn, lines = self.run_mark([])
        self.assertEqual(count, 0)
        self.assertEqual(lines, [])
        self.assertFalse(any("netscan_state" in sql for sql, _ in conn.calls))   # arayüz boşuna tazelenmez

    def test_swept_networks_and_grace_passed(self):
        _count, conn, _lines = self.run_mark([])
        sql, args = conn.calls[0]
        self.assertEqual(args, ([7, 9], store.UNOBSERVED_MINUTES))
        self.assertIn("NOT (d.source = 'self' AND n.attached)", sql)   # sunucunun bağlı ağdaki kendi kartı açık kalır
        self.assertIn("state_changed_at = COALESCE(d.last_seen_at, now())", sql)   # durum son görüldüğü anda değişmiş sayılır

    def test_one_line_per_network_with_reason(self):
        gone = {"cidr": "192.0.2.0/24", "attached": False, "scan_enabled": True}
        off = {"cidr": "198.51.100.0/24", "attached": True, "scan_enabled": False}
        count, conn, lines = self.run_mark([off, gone, gone])
        self.assertEqual(count, 3)
        self.assertEqual(lines, ["Ağ: 192.0.2.0/24 taranmıyor (sunucu bu ağa bağlı değil) — 2 cihaz çevrim dışı sayıldı",
                                 "Ağ: 198.51.100.0/24 taranmıyor (ağın taraması kapalı) — 1 cihaz çevrim dışı sayıldı"])
        self.assertTrue(any("netscan_state" in sql for sql, _ in conn.calls))   # arayüz listeyi tazeler


if __name__ == "__main__":
    unittest.main()
