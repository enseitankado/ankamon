# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi
# Copyright (C) 2026 Özgür Koca <ozgurkoca@gmail.com>
# https://github.com/enseitankado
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

"""Windows ekranında RDP gölge (RDP Shadow) ana yol, UltraVNC yedek (kullanıcı isteği 2026-12-27). Cihaz betiğinin komutu
(remote.shadow_command — gömülü C# cmd.exe sınırına sığmaz, stdin'den gider), köprünün yedeğe düşme kararı (rdp_shadow.open)
ve screen_rdp ayarı. Araştırma/ölçüm: ankamon-dev/hafiza/ankamon-ekran-rdp-golge.md.
python3 -m unittest discover -s worker/tests"""

import asyncio
import base64
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

os.environ.setdefault("PLATFORMS_DIR", os.path.join(ROOT, "platforms"))
from ankamon.screen import rdp_shadow, remote  # noqa: E402


def _ext_script():
    """Gerçek ext/windows/screen/shadow-davet.ps1 (ayrı depo; yoksa sına atla)."""
    p = os.path.join(ROOT, "ext", "windows", "screen", "shadow-davet.ps1")
    return p if os.path.exists(p) else None


class ShadowCommandTest(unittest.TestCase):
    def test_bootstrap_fits_and_script_goes_via_stdin(self):
        script = _ext_script()
        if not script:
            self.skipTest("ext/windows yok (ayrı depo)")
        for control, want in ((True, "[int]'1'"), (False, "[int]'0'")):
            cmd, stdin = remote.shadow_command(script, "windows", "Ab3dE6gH", control)
            # Komut satırı yalnız küçük önyükleyici (cmd.exe 8191 sınırı); betiğin kendisi stdin'den.
            self.assertLess(len(cmd), 8191)
            self.assertIn("-EncodedCommand", cmd)
            self.assertTrue(stdin.endswith(b"\n"))
            body = base64.b64decode(stdin.strip()).decode("utf-8")
            self.assertIn("Ab3dE6gH", body)          # NLA parolası betiğe gömülü (komut satırında değil)
            self.assertNotIn("Ab3dE6gH", cmd)         # ...ve önyükleyicide/komut satırında asla
            self.assertIn(want, body)                 # @KONTROL@ dolduruldu
            self.assertNotIn("@PW@", body)
            self.assertNotIn("@KONTROL@", body)
            self.assertIn("1257B580", body)           # RpcShadow2 arabirim GUID'i
            # Satır başı yorumlar atıldı (betik küçülür) ve here-string sonu sütun 0'da kaldı (PowerShell şartı).
            self.assertFalse(any(ln.lstrip().startswith("#") for ln in body.splitlines()))
            self.assertIn("'@", body.splitlines())

    def test_rejects_odd_password(self):
        with tempfile.NamedTemporaryFile("w", suffix=".ps1", delete=False) as f:
            f.write("'@PW@'\n")
        try:
            with self.assertRaises(ValueError):
                remote.shadow_command(f.name, "windows", "a'; evil", False)
        finally:
            os.unlink(f.name)

    def test_shadow_script_sibling_lookup(self):
        with tempfile.TemporaryDirectory() as d:
            start = os.path.join(d, "start.ps1")
            open(start, "w").close()
            self.assertIsNone(remote.shadow_script(start))       # kardeş yok → None (RDP yolu denenmez)
            shadow = os.path.join(d, "shadow-davet.ps1")
            open(shadow, "w").close()
            self.assertEqual(remote.shadow_script(start), shadow)


class FakeProc:
    def __init__(self, out=b"", code=0):
        self._out, self.returncode = out, code

    async def communicate(self, data=None):
        return self._out, b""

    def kill(self):
        self.returncode = self.returncode or -9


class FallbackTest(unittest.TestCase):
    """rdp_shadow.open: davet alınamazsa None döner (çağıran UltraVNC'ye düşer) ve golge-rdp hiç başlatılmaz."""

    def _open(self, davet_out: bytes):
        calls = []

        async def fake_exec(*argv, **kw):
            calls.append(argv)
            return FakeProc(davet_out)

        with tempfile.TemporaryDirectory() as d:
            open(os.path.join(d, "start.ps1"), "w").close()
            with open(os.path.join(d, "shadow-davet.ps1"), "w") as f:
                f.write("'gölge'\n")   # içerik önemsiz; exec zaten sahte
            start = os.path.join(d, "start.ps1")
            with mock.patch("asyncio.create_subprocess_exec", fake_exec):
                handle = asyncio.run(rdp_shadow.open(
                    start, "windows", "ankrdp@192.0.2.20", {"PATH": "/bin", "SSHPASS": "x"},
                    ["sshpass", "-e", "ssh"], "Ab3dE6gH", False))
        return handle, calls

    def test_no_session_falls_back(self):
        handle, calls = self._open(b"SESSION=none\nGOLGE=yok\nSEBEP=oturum acik degil\n")
        self.assertIsNone(handle)
        self.assertEqual(len(calls), 1)                      # yalnız davet SSH'ı; ssh -L / golge-rdp YOK
        self.assertNotIn("/usr/local/bin/golge-rdp", [a[0] for a in calls])

    def test_missing_invite_falls_back(self):
        handle, calls = self._open(b"SESSION=active ali\nGOLGE=tamam\n")   # RDPINVITE yok
        self.assertIsNone(handle)
        self.assertEqual(len(calls), 1)

    def test_no_shadow_script_returns_none(self):
        with tempfile.TemporaryDirectory() as d:
            start = os.path.join(d, "start.ps1")
            open(start, "w").close()                         # shadow-davet.ps1 yok
            handle = asyncio.run(rdp_shadow.open(
                start, "windows", "ankrdp@192.0.2.20", {"PATH": "/bin"},
                ["sshpass", "-e", "ssh"], "Ab3dE6gH", False))
        self.assertIsNone(handle)

    def test_val_parses_lines(self):
        text = "SESSION=active ali\nRDPTARGET=192.0.2.20:49721\nRDPINVITE=QUJD\nGOLGE=tamam\n"
        self.assertEqual(rdp_shadow._val(text, "RDPTARGET="), "192.0.2.20:49721")
        self.assertEqual(rdp_shadow._val(text, "RDPINVITE="), "QUJD")
        self.assertEqual(rdp_shadow._val(text, "YOK="), "")


class SettingTest(unittest.TestCase):
    """screen_rdp ayarı (varsayılan kapalı): yalnız açıkken RDP yolu denenir."""

    def _enabled(self, value):
        from ankamon.screen import __main__ as screen_main

        class Conn:
            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False

            def execute(self, sql, params=None):
                assert params == (screen_main.SCREEN_RDP_KEY,), params
                return mock.Mock(fetchone=lambda: value)

        with mock.patch.object(screen_main.db, "connect", return_value=Conn()):
            return screen_main._rdp_enabled()

    def test_default_off_and_on(self):
        self.assertFalse(self._enabled(None))               # kayıt yok → kapalı
        self.assertFalse(self._enabled({"value": False}))
        self.assertTrue(self._enabled({"value": True}))


class SharedFeedWiringTest(unittest.TestCase):
    """shared_feed.start RDP yolu için local_upstream/extra_procs ile çoğaltıcıyı doğrudan golge-rdp'ye bağlar ve golge-rdp
    çıkınca yayını kapatır (tam akış x11vnc gerektirir; burada kaynak kodu sözleşmesi doğrulanır)."""

    def test_source_has_local_upstream_branch(self):
        from ankamon.screen import shared_feed
        with open(shared_feed.__file__, encoding="utf-8") as f:
            src = f.read()
        self.assertIn("local_upstream", src)
        self.assertIn("_watch_upstream", src)
        self.assertIn("self._extra_procs", src)


class PwshParseTest(unittest.TestCase):
    """shadow-davet.ps1 gerçek PowerShell ayrıştırıcısında (pwsh varsa) sözdizimi hatasız mı — VM'den önce ucuz denetim."""

    def test_script_parses(self):
        pwsh = shutil.which("pwsh")
        script = _ext_script()
        if not pwsh or not script:
            self.skipTest("pwsh ya da ext/windows yok")
        code = ("$ErrorActionPreference='Stop'; $t=[System.Management.Automation.PSParser]::Tokenize("
                "(Get-Content -Raw -LiteralPath '" + script + "'), [ref]$null); "
                "if ($Error.Count) { exit 1 } 'TAMAM'")
        out = subprocess.run([pwsh, "-NoProfile", "-NonInteractive", "-Command", code],
                             capture_output=True, text=True, timeout=60)
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertIn("TAMAM", out.stdout)


if __name__ == "__main__":
    unittest.main()
