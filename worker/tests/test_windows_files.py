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

"""Windows'ta Dosyalar menüsü (kullanıcı isteği 2026-12-13): komut satırı sınırı, yol/ad denetimi, toplama yardımcıları ve Windows
yedeğinin hesap bilgisi. Cihaza bağlanılmaz."""
from __future__ import annotations

import base64
import glob
import json
import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

_ROOT = os.path.join(os.path.dirname(__file__), "..", "..")
os.environ.setdefault("PLATFORMS_DIR", os.path.join(_ROOT, "platforms"))
os.environ["EXT_DIR"] = os.path.join(_ROOT, "ext")

from ankamon import platforms  # noqa: E402
from ankamon.executor import home_restore, session_family  # noqa: E402
from ankamon.files import bulk, remote  # noqa: E402

WIN = {"ip": "10.0.0.5", "user": "root", "password": "x", "family": "windows", "disabled": frozenset()}


@unittest.skipUnless(os.path.isdir(os.path.join(_ROOT, "ext", "windows", "session")), "Windows eklentisi yok")
class WindowsFiles(unittest.TestCase):
    def test_every_script_fits_command_line(self):
        # cmd.exe kabuğunda komut satırı 8191 karakter: sığmayan betik cihaza yazılır (-File ile çalışır); ssh yapılmaz (_stage sahte).
        env = {"ANKAMON_YOL": "/C:/Users/ean/Desktop", "ANKAMON_ADLAR": json.dumps(["ödev ğış.docx"] * 3)}
        staged = []
        with mock.patch.object(remote, "_stage", lambda access, name, code: staged.append(name)):
            for op in ("list", "delete", "rename", "mkdir", "size", "pack", "unpack", "users", "revert", "kill",
                       "distribute", "collect_list", "collect_pack", "remove", "backup", "restore", "homesize"):
                if op == "homesize":
                    continue
                cmd, _ = remote.win_ssh_command(WIN, op, env)
                self.assertLess(len(cmd[-1]), 8191, op)
        self.assertTrue(any(n.startswith("files_pack_") for n in staged), staged)
        self.assertTrue(all(n.endswith(".ps1") for n in staged))

    def test_name_check(self):
        for bad in ("a:b", "a/b", "a|b", "x.", "x ", "", "..", "a*"):
            with self.assertRaises(remote.RemoteError):
                remote.check_win_name(bad)
        self.assertEqual(remote.check_win_name("ödev ğış (1).docx"), "ödev ğış (1).docx")

    def test_collect_helpers(self):
        self.assertEqual(bulk._tar_rel(WIN, "/C:/Users/ean/Desktop"), "Users/ean/Desktop")
        self.assertEqual(bulk._tar_rel({"family": "linux"}, "/home/ean/Masaüstü"), "home/ean/Masaüstü")
        row = {"targets": [{"dir": "/C:/Users/ean/Desktop"}]}
        self.assertEqual(bulk._failed_path(WIN, "Users/ean/Desktop/a.txt", row), "/C:/Users/ean/Desktop/a.txt")
        self.assertEqual(bulk._failed_path({"family": "linux"}, "home/ean/a", row), "/home/ean/a")

    def test_windows_backup_meta(self):
        meta = {"format": 1, "family": "windows", "username": "Konferans Salonu", "gecos": "Konferans", "home": "C:\\Users\\Konferans Salonu"}
        got = home_restore._validate_meta(meta)
        self.assertEqual((got["uid"], got["groups"], got["shadow"]), (0, [], ""))
        for field, value in (("home", "C:\\Windows"), ("username", "a/b"), ("home", "C:\\Users\\..\\x")):
            with self.assertRaises(home_restore.HomeRestoreRefused):
                home_restore._validate_meta(dict(meta, **{field: value}))

    def test_ext_catalog_has_windows(self):
        with open(os.path.join(_ROOT, "ext", "windows", "platforms.json"), encoding="utf-8") as f:
            by_id = {fn["id"]: fn for fn in json.load(f)["functions"]}
        for fid in ("files", "home_backup"):
            self.assertIn("windows", by_id[fid]["impl"], fid)


if __name__ == "__main__":
    unittest.main()
