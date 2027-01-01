# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi
# Copyright (C) 2027 Özgür Koca <ozgurkoca@gmail.com>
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

"""Lisans başlığı denetimi (kullanıcı isteği 2027-01-01): GitHub'daki `reuse lint`in reddettiği başlık commit'ten önce burada da
reddedilir; --ekle yalnız eksik satırı yazar. python3 -I worker/tests/test_lisans_basligi.py"""

import os
import subprocess
import sys
import tempfile
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ARAC = os.path.join(REPO, "scripts", "ankamon-lisans-basligi.py")

# REUSE-IgnoreStart — aşağıdaki SPDX dizgileri örnek başlıklardır, bu dosyanın değil.
LISANS = "SPDX-License-Identifier: AGPL-3.0-or-later"
TELIF = "SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>"
BASKASI = "SPDX-FileCopyrightText: 2020 Örnek Proje Yazarları"


class LisansBasligiTest(unittest.TestCase):
    def setUp(self):
        gecici = tempfile.TemporaryDirectory()
        self.addCleanup(gecici.cleanup)
        self.kok = gecici.name
        subprocess.run(["git", "init", "-q", self.kok], check=True)
        self.yaz("LICENSES/MIT.txt", "metin\n")

    def yaz(self, yol, metin):
        tam = os.path.join(self.kok, yol)
        os.makedirs(os.path.dirname(tam), exist_ok=True)
        with open(tam, "w", encoding="utf-8") as fh:
            fh.write(metin)

    def oku(self, yol):
        with open(os.path.join(self.kok, yol), encoding="utf-8") as fh:
            return fh.read()

    def calistir(self, kip, *dosyalar):
        r = subprocess.run([sys.executable, "-I", ARAC, kip, *dosyalar], cwd=self.kok, capture_output=True, text=True)
        return r.returncode, r.stdout + r.stderr

    def reddedilir(self, yol, metin, neden):
        """Denetim nedeniyle reddeder; --ekle dosyaya dokunmaz ve başarılı dönmez."""
        self.yaz(yol, metin)
        for kip in ("--denetle", "--ekle"):
            kod, cikti = self.calistir(kip, yol)
            self.assertEqual(kod, 1, f"{kip} {yol}")
            self.assertIn(neden, cikti)
        self.assertEqual(self.oku(yol), metin)

    def test_dogru_baslik_gecer(self):
        self.yaz("a.sql", f"-- {TELIF}\n-- {LISANS}\nSELECT 1;\n")
        self.yaz("b.py", f"# {LISANS}\n#\n# Copyright (C) 2026 Özgür Koca <ozgurkoca@gmail.com>\n")
        self.yaz("c.js", f"/*\n * {BASKASI}\n * SPDX-License-Identifier: MIT\n */\n")
        self.assertEqual(self.calistir("--denetle", "a.sql", "b.py", "c.js"), (0, ""))

    def test_eksik_telif_satiri_bulunur_ve_eklenir(self):
        """Lisans satırının biçimi neyse telif satırı onunla üstüne girer, dosyanın kalanı değişmez."""
        for yol, once, satir, sonra in (
                ("a.sql", "", "-- {}", "\nSELECT 1;\n"),
                ("b.php", "<?php\n", "// {}", "\n\necho 1;\n"),
                ("c.sh", "#!/bin/sh\n", "# {}", "\necho 1\n"),
                ("d.js", "/*\n", " * {}", "\n * açıklama\n */\nvar a;\n"),
                ("e.css", "", "/* {} */", "\na {}\n"),
                ("f.html", "<!doctype html>\n", "<!-- {} -->", "\n<p>x</p>\n"),
                ("g.md", "<!--\n", "{}", "\n-->\n# x\n")):
            with self.subTest(yol):
                self.yaz(yol, once + satir.replace("{}", LISANS) + sonra)
                kod, cikti = self.calistir("--denetle", yol)
                self.assertEqual((kod, "telif satırı yok" in cikti), (1, True), cikti)
                kod, cikti = self.calistir("--ekle", yol)
                self.assertEqual((kod, cikti), (0, f"telif satırı eklendi: {yol}\n"))
                telif = self.oku(yol)[len(once):].split("\n")[0]
                self.assertRegex(telif, "SPDX-FileCopyrightText: [0-9]{4} Özgür Koca <ozgurkoca@gmail.com>")
                self.assertEqual(self.oku(yol), once + telif + "\n" + satir.replace("{}", LISANS) + sonra)
                self.assertEqual(self.calistir("--denetle", yol), (0, ""))

    def test_yanlis_lisans(self):
        self.reddedilir("a.py", f"# {TELIF}\n# SPDX-License-Identifier: AGPL-3.0-only\n",
                        "lisansı «AGPL-3.0-only», «AGPL-3.0-or-later» olmalı")
        # Metni depoda duran lisans da kendi dosyamızda yanlıştır.
        self.reddedilir("b.py", f"# {TELIF}\n# SPDX-License-Identifier: MIT\n", "lisansı «MIT»")
        self.reddedilir("c.py", f"# {TELIF}\n# SPDX-License-Identifier:\n", "lisansı «»")

    def test_baskasinin_dosyasi(self):
        """Lisansı başka olan telifsiz dosya dışarıdan alınmış olabilir: bizim telifimiz yazılmaz."""
        self.reddedilir("a.js", "// SPDX-License-Identifier: MIT\n", "telif satırı yok")
        self.reddedilir("b.js", f"// {BASKASI}\n// SPDX-License-Identifier: MIT OR Apache-2.0\n",
                        "«Apache-2.0» lisansının metni LICENSES/ altında yok")

    def test_yalin_olmayan_satir_elle_duzeltilir(self):
        self.reddedilir("a.php", f"<?php // {LISANS}\necho 1;\n", "telif satırı yok")

    def test_govdedeki_ornek_baslik(self):
        bas, govde = f"# {TELIF}\n# {LISANS}\n" + "x = 1\n" * 40, 'y = "# SPDX-License-Identifier: Uydurma-1.0"\n'
        self.reddedilir("a.py", bas + govde, "REUSE-Ignore")
        self.yaz("b.py", bas + "# REUSE-Ignore" "Start\n" + govde + "# REUSE-Ignore" "End\n")
        self.assertEqual(self.calistir("--denetle", "b.py"), (0, ""))

    def test_basliksiz_dosya(self):
        self.yaz("a.php", "<?php\n" + "echo 1;\n" * 50)
        self.assertEqual(self.calistir("--denetle", "a.php")[0], 1)
        self.assertEqual(self.calistir("--ekle", "a.php"), (0, "başlık eklendi: a.php\n"))
        self.assertEqual(self.calistir("--denetle", "a.php"), (0, ""))

    def test_reuse_toml_deseni_kokteki_dosyayi_da_kapsar(self):
        self.yaz("a.json", "{}")
        self.assertIn("yorum biçimi bilinmiyor", self.calistir("--denetle", "a.json")[1])
        self.yaz("REUSE.toml", f'# {TELIF}\n# {LISANS}\n[[annotations]]\npath = "**/*.json"\n')
        self.yaz("x/y/b.json", "{}")
        self.assertEqual(self.calistir("--denetle", "a.json", "x/y/b.json", "REUSE.toml"), (0, ""))


if __name__ == "__main__":
    unittest.main()
# REUSE-IgnoreEnd
