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

"""Sohbet, Windows (kullanıcı isteği 2026-12-20): köprü eklentinin ajanını ve pencere betiğini gömer; girdi ASCII gider."""

import base64
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from ankamon import platforms  # noqa: E402
from ankamon.screen import chat  # noqa: E402


class WindowsChat(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        d = os.path.join(self.tmp.name, "windows", "chat")
        os.makedirs(d)
        with open(os.path.join(d, "agent.ps1"), "w", encoding="utf-8") as f:
            f.write("$a='__OPTS__'; $w='__WINDOW__'")
        with open(os.path.join(d, "window.ps1"), "w", encoding="utf-8") as f:
            f.write("'pencere şğı'")
        self.old = (os.environ.get("EXT_DIR"), platforms._catalog)
        os.environ["EXT_DIR"] = self.tmp.name
        platforms._catalog = {"families": {"windows": {"label": "Windows", "shell": "powershell", "script": "run.ps1"}},
                              "functions": [{"id": "chat", "impl": {"linux": "x", "windows": "y"}}]}

    def tearDown(self):
        platforms._catalog = self.old[1]
        if self.old[0] is None:
            os.environ.pop("EXT_DIR")
        else:
            os.environ["EXT_DIR"] = self.old[0]
        self.tmp.cleanup()

    def test_agent_embeds_window_and_opts(self):
        cmd, head = chat._windows_agent({}, "windows", {"reply": True, "size": "medium", "font": 0})
        self.assertIn("powershell", cmd)
        script = base64.b64decode(b"".join(head.split(b"\n"))).decode()
        self.assertNotIn("__", script)
        self.assertIn(base64.b64encode("'pencere şğı'".encode()).decode(), script)

    def test_disabled_extension(self):
        self.assertIsNone(chat._windows_agent({"ext_off": frozenset({"windows"})}, "windows", {}))

    def test_agent_input_is_ascii(self):
        written = []
        hub = chat.Hub(1, None, [])
        hub.proc = type("P", (), {"returncode": None, "stdin": type("S", (), {
            "is_closing": lambda s: False, "write": lambda s, b: written.append(b)})()})()
        hub._write_agent({"t": "msg", "text": "şğı"})
        self.assertTrue(written[0].isascii())


if __name__ == "__main__":
    unittest.main()
