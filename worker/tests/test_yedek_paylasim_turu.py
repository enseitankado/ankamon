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

"""Yedek gezgini (Sistem ▸ Yedekler ▸ Gözat…) SMB kökünde paylaşım türünü ayırır: yazıcı paylaşımları klasör sanılıp yanlışlıkla
yedek yeri seçilmesin (kullanıcı isteği 2026-12-31). Burada yalnız tür-ayırma yardımcısı (_printer_shares) sınanır; smbclient sahtedir."""

import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

from ankamon.restorepoint import folders


class PaylasimTuru(unittest.TestCase):
    def _ara(self, shares, names, *, parola="obsc", kullanici="yedek"):
        """probe._smb_list ve lockbox.reveal sahtelenerek _printer_shares çağrılır; _smb_list'e giden kimlik de yakalanır."""
        gelen = {}

        def sahte_smb_list(ip, user, password):
            gelen["ip"], gelen["user"], gelen["password"] = ip, user, password
            return shares, None

        target = {"sunucu": "DEPO-PC", "kullanici": kullanici, "parola": parola}
        with mock.patch("ankamon.netscan.probe._smb_list", sahte_smb_list), \
                mock.patch.object(folders.lockbox, "reveal", lambda t: "sifre"):
            sonuc = folders._printer_shares(target, names)
        return sonuc, gelen

    def test_yalniz_listedeki_yazicilar_doner(self):
        shares = [
            {"name": "Belgeler", "stype": "disk"},
            {"name": "HP_LaserJet", "stype": "printer"},
            {"name": "GizliYazici", "stype": "printer"},   # listede yok → dönmez
        ]
        sonuc, _ = self._ara(shares, ["Belgeler", "HP_LaserJet"])
        self.assertEqual(sonuc, ["HP_LaserJet"])

    def test_disk_paylasimi_yazici_sayilmaz(self):
        shares = [{"name": "Ortak", "stype": "disk"}, {"name": "Arsiv", "stype": "disk"}]
        sonuc, _ = self._ara(shares, ["Ortak", "Arsiv"])
        self.assertEqual(sonuc, [])

    def test_buyuk_kucuk_harf_duyarsiz_eslesme(self):
        shares = [{"name": "Yazici1", "stype": "printer"}]
        sonuc, _ = self._ara(shares, ["yazici1"])   # rclone farklı harfle vermiş olabilir
        self.assertEqual(sonuc, ["Yazici1"])

    def test_gercek_kullanici_kimligi_gecer(self):
        _, gelen = self._ara([{"name": "A", "stype": "printer"}], ["A"], kullanici="yedek")
        self.assertEqual(gelen["user"], "yedek")
        self.assertEqual(gelen["password"], "sifre")

    def test_guest_kimligi_anonime_cevrilir(self):
        _, gelen = self._ara([{"name": "A", "stype": "disk"}], ["A"], kullanici="guest")
        self.assertIsNone(gelen["user"])   # konuk → smbclient -N (anonim)

    def test_tur_okunamazsa_bos_doner_gerileme_yok(self):
        def patla(*a, **k):
            raise RuntimeError("smbclient yok")

        with mock.patch("ankamon.netscan.probe._smb_list", patla), \
                mock.patch.object(folders.lockbox, "reveal", lambda t: "sifre"):
            self.assertEqual(folders._printer_shares({"sunucu": "X", "kullanici": "y", "parola": "p"}, ["A"]), [])

    def test_parolasiz_hedefte_reveal_cagrilmaz(self):
        # parola boşsa lockbox.reveal çağrılmamalı (boş girdide hata verir); anonim denenir.
        def reveal_patla(t):
            raise AssertionError("boş parolada reveal çağrılmamalı")

        gelen = {}

        def sahte(ip, user, password):
            gelen["password"] = password
            return [{"name": "A", "stype": "disk"}], None

        with mock.patch("ankamon.netscan.probe._smb_list", sahte), \
                mock.patch.object(folders.lockbox, "reveal", reveal_patla):
            folders._printer_shares({"sunucu": "X", "kullanici": "guest"}, ["A"])
        self.assertIsNone(gelen["password"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
