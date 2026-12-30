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

"""Varlık silme (kullanıcı isteği 2026-12-30): geçmiş temizliğinin paralelliği ve ilerleme sayımı (asset_purge.py), silinip ağda duran cihazın
listeye geri gelmemesi (netscan/store.py ▸ _hold_deleted). Veritabanı sahtedir.
PYTHONPATH=worker python3 worker/tests/test_asset_removal.py"""

import datetime
import threading
import time
import unittest
from unittest import mock

from ankamon import asset_purge as purge
from ankamon.netscan import load, store

NOW = datetime.datetime(2026, 12, 30, 12, tzinfo=datetime.timezone.utc)


def sample(cpu=5.0, cpus=12, free=8_000_000_000, **more):
    return {"cpu": cpu, "cpus": cpus, "mem_free": free} | more


class Genislik(unittest.TestCase):
    """Aynı anda kaç zaman parçasının silineceği o anki işlemci ve belleğe bağlıdır."""

    def width(self, busy=False, **s):
        with mock.patch.object(load, "decide", lambda _: {"busy": busy}):
            return purge.width(sample(**s))

    def test_bostaki_makinede_ust_sinir(self):
        self.assertEqual(purge.MAX_PARALLEL, self.width(cpu=0))

    def test_yogunluk_arttikca_daralir(self):
        self.assertEqual(2, self.width(cpu=50))
        self.assertEqual(1, self.width(cpu=95))
        self.assertEqual(1, self.width(cpus=2))

    def test_mesgul_ya_da_bellek_azsa_tek(self):
        self.assertEqual(1, self.width(busy=True))
        self.assertEqual(1, self.width(free=load.SERVICE_MEM - 1))


class Temizlik(unittest.TestCase):
    ROWS = [{"id": 1, "former_id": 71, "name": "Bir", "hostname": "etap-1", "created_at": NOW}, {"id": 2, "former_id": 72, "name": "İki", "hostname": "ETAP-2", "created_at": NOW}]

    def run_(self, steps, slots=3):
        updates = []
        conn = mock.Mock()
        with mock.patch.object(purge, "_plan", lambda c, rows: steps), mock.patch.object(purge, "width", lambda s: slots), \
                mock.patch.object(load, "sample", lambda: {}), mock.patch.object(purge, "_FLUSH_SECONDS", 0), \
                mock.patch.object(purge, "_flush", lambda c, ids, step, done, total, counts: updates.append((step, done, total, {k: tuple(v) for k, v in counts.items()}))):
            purge._purge(conn, self.ROWS)
        return updates, conn

    def test_paralel_ama_sinirli(self):
        running, peak, lock = [0], [0], threading.Lock()

        def work():
            with lock:
                running[0] += 1
                peak[0] = max(peak[0], running[0])
            time.sleep(0.02)
            with lock:
                running[0] -= 1
            return {}
        self.run_([(purge.LOGS, {}, work)] * 12, slots=3)
        self.assertEqual(3, peak[0])

    def test_silinen_satirlar_cihazina_yazilir(self):
        logs, tags = {"etap-1": [1], "ETAP-2": [2]}, {10: [1], 20: [2]}
        updates, conn = self.run_([(purge.LOGS, logs, lambda: {"etap-1": 5, "ETAP-2": 7}), (purge.LOGS, logs, lambda: {"etap-1": 1}),
                                   (purge.METRICS, tags, lambda: {20: 9})], slots=1)
        total = {}
        for *_, counts in updates:
            for i, (n, m) in counts.items():
                total[i] = (total.get(i, (0, 0))[0] + n, total.get(i, (0, 0))[1] + m)
        self.assertEqual({1: (6, 0), 2: (7, 9)}, total)
        self.assertEqual((0, 3), updates[0][1:3])
        self.assertEqual((3, 3), updates[-1][1:3])
        self.assertIn("metrics_tag", conn.execute.call_args[0][0])   # etiketler en sonda silinir

    def test_silinecek_sey_yoksa(self):
        updates, _ = self.run_([])
        self.assertEqual([("", 0, 0, {})], updates)

    def test_ada_gore_plan(self):
        """Loglardaki yazım kayıttakinden büyük/küçük harfle ayrılabilir; başka cihazın adı girmez, silme isteğinden sonraki gün taranmaz."""
        conn = mock.Mock()

        def execute(sql, *args, **kw):
            rows = [{"host": h} for h in ("Etap-1", "etap-1", "etap-2", "etap-10")] if "DISTINCT host" in sql else []
            return mock.Mock(fetchall=lambda: rows)
        conn.execute.side_effect = execute
        day = datetime.timedelta(days=1)
        with mock.patch.object(purge, "_chunks", lambda *a: [(NOW + day, NOW + 2 * day), (NOW - day, NOW)]):
            steps = purge._plan(conn, self.ROWS)
        self.assertEqual([{"Etap-1": [1], "etap-1": [1], "etap-2": [2]}], [s[1] for s in steps])

    def test_uc_denemeden_sonra_birakilir(self):
        sql = []
        conn = mock.Mock()
        conn.execute.side_effect = lambda q, *a: sql.append((q, a)) or mock.Mock(fetchall=lambda: [dict(self.ROWS[0], attempts=3)])
        with mock.patch.object(purge, "_purge", mock.Mock(side_effect=RuntimeError("kilit\nayrıntı"))), self.assertLogs("ankamon.purge", "ERROR"):
            with self.assertRaises(RuntimeError):
                purge.run_once(conn)
        self.assertIn("'failed'", sql[-1][0])
        self.assertEqual("kilit", sql[-1][1][0][0])


class Bekletme(unittest.TestCase):
    MAC = "00:00:5e:00:53:01"

    def hold(self, found, misses=0, network=1, self_macs=()):
        calls = []

        def execute(sql, args=()):
            calls.append((sql.split()[0], args))
            return mock.Mock(fetchall=lambda: [{"mac": self.MAC, "network_id": network, "misses": misses}])
        store._hold_deleted(mock.Mock(execute=execute), {"id": 1}, found, self_macs)
        return found, [c for c in calls[1:]]

    def test_agda_duran_cihaz_eklenmez(self):
        self.assertEqual(({}, []), self.hold({self.MAC: "192.0.2.1"}))

    def test_yeniden_gorulunce_kacirma_sayaci_sifirlanir(self):
        self.assertEqual("UPDATE", self.hold({self.MAC: "192.0.2.1"}, misses=1)[1][0][0])

    def test_agdan_ayrilinca_bekletme_biter(self):
        self.assertEqual("UPDATE", self.hold({}, misses=0)[1][0][0])
        self.assertEqual("DELETE", self.hold({}, misses=store.TOLERATED_MISSES)[1][0][0])

    def test_ankamon_kendi_kartini_saklamaz(self):
        self.assertEqual({self.MAC: "192.0.2.1"}, self.hold({self.MAC: "192.0.2.1"}, self_macs={self.MAC: "192.0.2.1"})[0])


if __name__ == "__main__":
    unittest.main()
