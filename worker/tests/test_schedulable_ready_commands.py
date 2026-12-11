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

"""KALICI KURAL (kullanıcı isteği 2026-12-11): Komut çalıştır'daki bütün hazır komutlar Zamanlanmış görevler ile de
çalıştırılabilir. Yeni eklenen hazır komut bu denetimden geçmeli; eklentiler yalnız ortak çalışma ağacında (ext/) bulunur.

python3 -m unittest discover -s worker/tests"""

import glob
import json
import os
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

# Sabit komutu olmayan, kendi penceresiyle elle kullanılan işlemler (zamanlanacak bir şey yoktur).
INTERACTIVE = {"disk-editor"}
# Zamanlama penceresinin (ScheduleEditor → DeviceOps.actionForm) sorabildiği parametre türleri.
PARAM_TYPES = {"text", "number", "select", "password"}


def _visible_actions():
    paths = glob.glob(os.path.join(ROOT, "actions", "*", "action.json"))
    paths += glob.glob(os.path.join(ROOT, "ext", "*", "actions", "*", "action.json"))
    for path in sorted(paths):
        with open(path, encoding="utf-8") as f:
            spec = json.load(f)
        if not spec.get("hidden"):
            yield os.path.basename(os.path.dirname(path)), spec


class SchedulableReadyCommands(unittest.TestCase):
    def test_visible_actions_can_be_scheduled(self):
        for action_id, spec in _visible_actions():
            with self.subTest(action=action_id):
                if spec.get("ui"):
                    self.assertIn(action_id, INTERACTIVE, "kendi penceresi olan yeni işlem zamanlanamaz")
                for param in spec.get("params") or []:
                    self.assertIn(param.get("type", "text"), PARAM_TYPES,
                                  f"{param.get('key')}: zamanlama formu bu parametre türünü soramaz")

    def test_extension_ready_commands_define_schedule(self):
        for path in glob.glob(os.path.join(ROOT, "ext", "*", "frontend", "source", "class", "**", "*.js"), recursive=True):
            with open(path, encoding="utf-8") as f:
                source = f.read()
            if "addReadyCommandSource(" in source:
                with self.subTest(file=os.path.relpath(path, ROOT)):
                    self.assertIn("schedule:", source, "eklenti hazır komutu schedule tanımlamalı")

    def test_editor_offers_password_actions(self):
        with open(os.path.join(ROOT, "frontend", "source", "class", "ankamon", "ui", "system", "ScheduleEditor.js"),
                  encoding="utf-8") as f:
            self.assertNotIn("Parola isteyen işlemler zamanlanamaz", f.read())


if __name__ == "__main__":
    unittest.main()
