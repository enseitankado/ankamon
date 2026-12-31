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

"""Linux ekran başlatma betiği (screen/remote.py _SCRIPT): sahte komutlarla gerçekten çalıştırılır; cihaza bağlanılmaz."""

import os
import re
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from ankamon.screen import remote  # noqa: E402

STUBS = {
    "cat": "echo tty7",                                                    # /sys/class/tty/tty0/active
    "ps": "echo '/usr/lib/xorg/Xorg :0 -auth /var/run/x/:0 vt7'",
    "x11vnc": 'echo "$@" > "$OUT"; echo PORT=5901',
    "xset": ":", "setsid": ":", "ss": ":",
}


class LinuxScreenStartScriptTest(unittest.TestCase):
    def _start(self, xdpyinfo: str, control: bool = False):
        with tempfile.TemporaryDirectory() as d:
            for name, body in {**STUBS, "xdpyinfo": xdpyinfo}.items():
                path = os.path.join(d, name)
                with open(path, "w", encoding="utf-8") as f:
                    f.write("#!/bin/sh\n" + body + "\n")
                os.chmod(path, 0o755)
            env = {"PATH": d + ":/usr/bin:/bin", "OUT": os.path.join(d, "args")}
            run = subprocess.run(["sh", "-c", remote.start_command("thumb", control)], env=env, capture_output=True, text=True, timeout=20)
            with open(env["OUT"], encoding="utf-8") as f:
                return run, f.read()

    def test_reports_port_and_real_size(self):
        run, args = self._start("echo '  dimensions:    1920x1080 pixels (508x286 millimeters)'")
        self.assertEqual((run.returncode, remote.parse_port(run.stdout), remote.parse_dim(run.stdout)), (0, 5901, "1920x1080"), run.stderr)
        self.assertRegex(args, r"-viewonly .*-nonap .*-scale 640/1920 -desktop ankamon-1920x1080")

    def test_screen_opens_when_size_is_unknown(self):
        """xdpyinfo kurulu değil: ölçü bilinmez ama ekran paylaşılır (betik 1 ile bitince köprü «başlatılamadı» diyordu)."""
        for control in (False, True):
            run, args = self._start("exit 127", control)
            self.assertEqual((run.returncode, remote.parse_port(run.stdout), remote.parse_dim(run.stdout)), (0, 5901, None), run.stderr)
            self.assertFalse(re.search(r"-scale|-desktop", args), args)


if __name__ == "__main__":
    unittest.main()
