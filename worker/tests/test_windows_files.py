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
from ankamon.files import bulk, copy, remote  # noqa: E402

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


class CopySkipped(unittest.TestCase):
    """Bilgisayarlar arasında kopyala (kullanıcı isteği 2026-12-20): okunamayan tek dosya işi düşürmez, adı bildirilir."""

    @staticmethod
    def _job(*names):
        return {"names": list(names), "skipped": 0, "skipped_names": [], "note": ""}

    def test_locked_windows_file_is_reported_not_fatal(self):
        job = self._job("ali")
        copy._source_result(job, 1, "tar: ali/NTUSER.DAT: okunamadı\n")  # noqa: SLF001
        self.assertEqual((job["skipped"], job["skipped_names"]), (1, ["ali/NTUSER.DAT"]))

    def test_nothing_readable_or_unknown_error_fails(self):
        with self.assertRaises(remote.RemoteError):
            copy._source_result(self._job("a"), 1, "tar: a: okunamadı")  # noqa: SLF001
        for rc, err in ((2, "tar: write error"), (255, ""), (3, "Kaynak dizin açılamadı."), (2, "")):
            with self.assertRaises(remote.RemoteError, msg=err):
                copy._source_result(self._job("a"), rc, err)  # noqa: SLF001

    def test_gnu_tar_home_with_fuse_mount(self):
        job = self._job("ali")
        copy._source_result(job, 2, "tar: ali/.cache/doc: Cannot stat: Permission denied\n"  # noqa: SLF001
                                    "tar: Exiting with failure status due to previous errors")
        self.assertEqual(job["skipped_names"], ["ali/.cache/doc"])

    def test_full_target_disk_is_fatal(self):
        self.assertIsNone(copy._skipped(copy._TARGET_SKIP, "tar.exe: a/b: Can't write: No space left on device"))  # noqa: SLF001
        self.assertEqual(copy._skipped(copy._TARGET_SKIP, "tar.exe: a/b: Can't create 'a/b'\n"  # noqa: SLF001
                                                          "tar.exe: Error exit delayed from previous errors."), ["a/b"])

    def test_old_bsdtar_link_error_has_no_program_prefix(self):
        err = "k/bag: Can't create '\\\\?\\C:\\h\\k\\bag'\r\ntar.exe: Error exit delayed from previous errors.\r\n"
        self.assertEqual(copy._skipped(copy._TARGET_SKIP, err), ["k/bag"])  # noqa: SLF001
        for fatal in ("tar.exe: Can't open archive: x", "tar.exe: Failed to open '-'", "k/a: Can't write: No space left on device"):
            self.assertIsNone(copy._skipped(copy._TARGET_SKIP, fatal), fatal)  # noqa: SLF001

    def test_names_are_adapted_for_windows(self):
        import subprocess
        import tarfile
        import io
        import tempfile
        if b"GNU tar" not in subprocess.run(["tar", "--version"], capture_output=True, check=False).stdout:
            self.skipTest("GNU tar yok (betik cihazda çalışır; Ankamon konteynerinde BusyBox var)")
        with tempfile.TemporaryDirectory() as d:
            os.mkdir(os.path.join(d, "k"))
            for n in ("saat 10:30.txt", "nokta.", "con.txt", "ğüş.txt", "Ayni", "ayni", "-x"):
                with open(os.path.join(d, "k", n), "w", encoding="utf-8") as f:
                    f.write(n)
            os.mkfifo(os.path.join(d, "k", "boru"))
            res = subprocess.run(["sh", "-c", copy._PACK_FOR_WIN, "sh", d, "k"], capture_output=True, check=False)  # noqa: SLF001
            self.assertEqual(res.returncode, 0, res.stderr)
            names = set(tarfile.open(fileobj=io.BytesIO(res.stdout)).getnames())
        self.assertEqual(names, {"k", "k/saat 10_30.txt", "k/nokta_", "k/con_.txt", "k/ğüş.txt", "k/Ayni", "k/ayni", "k/-x"})
        job = self._job("k")
        copy._source_result(job, 0, res.stderr.decode("utf-8"))  # noqa: SLF001
        self.assertEqual(job["skipped_names"], ["k/boru"])
        self.assertIn("2 ad Windows'a uyarlandı", job["note"])
        self.assertIn("«ayni»", job["note"])


if __name__ == "__main__":
    unittest.main()
