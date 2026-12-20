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

"""Oturum geçmişinin yoklamadan beslenmesi (tasks/device_sessions.from_probe): oturum yaşının okunması."""

import unittest

from ankamon.executor import session_probe


def _session(name, active="yes", age=None, cls="user"):
    return "\n".join(["S", f"Name={name}", f"Class={cls}", f"Active={active}", "LockedHint=no"] + ([f"Age={age}"] if age is not None else []))


class SessionAge(unittest.TestCase):
    def test_active_user(self):
        out = _session("lightdm", "no", 9000, "greeter") + "\n" + _session("ali", age=120) + "\nM On"
        self.assertEqual(session_probe.parse(out), ("ali", False))
        self.assertEqual(session_probe.session_age(out, "ali"), 120)

    def test_oldest_session_of_same_user(self):
        out = _session("pi", age=40) + "\n" + _session("pi", "no", 900)
        self.assertEqual(session_probe.session_age(out, "pi"), 900)

    def test_missing_or_invalid(self):
        self.assertIsNone(session_probe.session_age(_session("ali"), "ali"))
        self.assertIsNone(session_probe.session_age(_session("ali", age=-5), "ali"))   # cihazın saati geri alınmış
        self.assertIsNone(session_probe.session_age("", None))


if __name__ == "__main__":
    unittest.main()
