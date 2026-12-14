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

"""Bildirim kuralının mesaj biçimi: basit (varsayılan) ve ayrıntılı. python3 -m unittest discover -s worker/tests"""

import datetime
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon.tasks import ntfy_anomaly_text as text  # noqa: E402

NOW = datetime.datetime(2026, 12, 14, 12, 0, tzinfo=datetime.timezone.utc)
MIN = datetime.timedelta(minutes=1)
LABELS = {"no_login": "Oturumsuz açık", "power_loss": "Fişten çekme / elektrik kesintisi", "net_new_device": "Ağa yeni eklenen cihaz"}


def row(kind, **extra):
    return {"kind": kind, "label": "Muhasebe-2", "hostname": "muh-pc02", "ip": "10.0.0.5", "location": "A Blok",
            "started_at": NOW - 47 * MIN, "ended_at": None, "detail": {"text": "en az 15 dk oturumsuz"}, **extra}


class MessageStyleTest(unittest.TestCase):
    def test_simple_live(self):
        title, body = text.live_message(row("no_login"), LABELS, text.EXPLAIN, "Okul: ", "kural", now=NOW, style="simple")
        self.assertEqual(title, "Okul: Muhasebe-2 · Oturumsuz açık")
        self.assertEqual(body.split("\n"), ["10.0.0.5 · A Blok", "47 dk önce: en az 15 dk oturumsuz.", "Öneri: Kullanılmıyorsa kapatın."])

    def test_simple_ended_event(self):
        a = row("power_loss", ended_at=NOW - 41 * MIN)
        _, body = text.live_message(a, LABELS, text.EXPLAIN, "", "k", now=NOW, style="simple")
        self.assertIn("47 dk önce, 6 dk sürdü: ", body)

    def test_simple_new_device_title_has_mac_and_no_location(self):
        a = row("net_new_device", label=None, hostname=None, host="a4:5e:60:c1:9b:2f", location="", ended_at=NOW - 47 * MIN)
        title, body = text.live_message(a, LABELS, text.EXPLAIN, "", "k", now=NOW, style="simple")
        self.assertEqual(title, "Ağa yeni eklenen cihaz · a4:5e:60:c1:9b:2f")
        self.assertTrue(body.startswith("10.0.0.5\n47 dk önce görüldü: "))

    def test_detailed_is_unchanged_default(self):
        _, body = text.live_message(row("no_login"), LABELS, text.EXPLAIN, "", "kural", now=NOW)
        for part in ("Ne demek:", "Bakılacak yer:", "Kural: kural"):
            self.assertIn(part, body)

    def test_simple_summary(self):
        rows = [{"device": "PC1", "ip": "1.1.1.1", "location": "", "kind": "no_login", "n": 3}]
        title, body = text.summary_message(rows, LABELS, "Okul: ", "k", NOW - 60 * MIN, NOW, style="simple")
        self.assertEqual(title, "Okul: Anomali özeti: 3 kayıt, 1 cihaz")
        self.assertEqual(body, "• PC1: Oturumsuz açık × 3")


if __name__ == "__main__":
    unittest.main()
