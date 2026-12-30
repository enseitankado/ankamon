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

"""«Ankamon logs» süzgeci: canlıda görülen satırlarla (2026-12-25 incelemesi) neyin kaydedildiği, neyin atlandığı."""

import pathlib
import sys
import unittest
from unittest import mock

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
try:
    import psycopg  # noqa: F401
except ImportError:   # süzgeç veritabanına bağlanmaz; geliştirme makinesinde psycopg olmayabilir
    sys.modules["psycopg"] = sys.modules["psycopg.rows"] = mock.MagicMock()

with mock.patch.dict("os.environ", {"PG_PASSWORD": "x"}):
    from ankamon.logwatch import __main__ as logwatch

PG = "2026-12-24 11:18:52.299 +03 [35648] "
SCRAPE = '2026-12-24T14:33:11Z E! [inputs.prometheus] Error in plugin: '
GET = 'error making HTTP request to "http://192.0.2.9:9100/metrics": Get "http://192.0.2.9:9100/metrics": '


class RulesTest(unittest.TestCase):
    def seen(self, source, *lines):
        watch = logwatch.Watch()
        out = []
        watch.emit = lambda level, src, message, detail="", dedup=True: out.append((level, message, detail))
        watch.on_log({"processname": source}, "\n".join(lines) + "\n")
        return out

    def test_manual_psql_errors_are_not_ankamon_errors(self):
        self.assertEqual(self.seen("postgres", PG + 'app=psql ERROR:  syntax error at or near "gizli" at character 1',
                                   PG + "app=psql STATEMENT:  gizli", "\tFROM tablo"), [])

    def test_application_and_own_script_errors_stay(self):
        for app in ("", "ankamon-dbinit", "TimescaleDB Background Worker Scheduler"):
            got = self.seen("postgres", PG + f'app={app} ERROR:  column "x" does not exist',
                            PG + f"app={app} STATEMENT:  SELECT x")
            self.assertEqual([(g[0], g[1]) for g in got], [("warn", 'ERROR: column "x" does not exist')], app)
            self.assertIn("SELECT x", got[0][2])

    def test_fatal_is_kept_even_for_psql(self):
        self.assertEqual(self.seen("postgres", PG + "app=psql FATAL:  terminating connection")[0][0], "error")

    def test_prefix_without_app_still_works(self):
        self.assertEqual(self.seen("postgres", PG + "ERROR:  deadlock detected")[0][:2], ("warn", "ERROR: deadlock detected"))

    def test_powered_off_device_is_not_an_error(self):
        for why in ("context deadline exceeded (Client.Timeout exceeded while awaiting headers)", "EOF",
                    "dial tcp 192.0.2.9:9100: connect: connection refused", "dial tcp 192.0.2.9:9100: connect: no route to host"):
            self.assertEqual(self.seen("telegraf", SCRAPE + GET + why), [], why)

    def test_other_telegraf_errors_stay(self):
        self.assertEqual(len(self.seen("telegraf", SCRAPE + 'error reading metrics for "http://192.0.2.9:9100/metrics": '
                                                           "text format parsing error in line 3")), 1)
        self.assertEqual(len(self.seen("telegraf", '2026-12-24T14:33:11Z E! [agent] Error writing to outputs.postgresql: EOF')), 1)

    def test_metrics_body_cut_by_powered_off_device_is_not_an_error(self):
        self.assertEqual(self.seen("telegraf", SCRAPE + "error reading body: context deadline exceeded (Client.Timeout or context "
                                                        "cancellation while reading body)"), [])

    def test_waiting_for_postgres_and_manual_login_are_not_errors(self):
        for text in ('role "postgres" does not exist', "the database system is starting up",
                     "the database system is not yet accepting connections"):
            self.assertEqual(self.seen("postgres", PG + "app=[unknown] FATAL:  " + text), [], text)
        self.assertEqual(len(self.seen("postgres", PG + 'app=[unknown] FATAL:  role "ankamon" does not exist')), 1)
        self.assertEqual(len(self.seen("postgres", PG + "app=[unknown] FATAL:  the database system is shutting down")), 1)

    def test_growing_php_pool_is_not_an_error_but_full_pool_is(self):
        head = "[30-Dec-2026 04:31:43] WARNING: [pool www] "
        self.assertEqual(self.seen("php-fpm", head + "seems busy (you may need to increase pm.start_servers, or pm.min/max_spare_servers), "
                                                     "spawning 8 children, there are 0 idle, and 8 total children"), [])
        self.assertEqual(len(self.seen("php-fpm", head + "server reached pm.max_children setting (12), consider raising it")), 1)


if __name__ == "__main__":
    unittest.main()
