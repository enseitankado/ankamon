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

"""Oturum yoklamasının disk bölümü (executor/netif.py; kullanıcı isteği 2026-12-27): dahili diskler SB/SV, takılı USB diskler UB/UV
satırlarıyla gelir; Ekranlar alt barı disk başına simge çizer. python3 -m unittest discover -s worker/tests"""

import os
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon.executor import netif  # noqa: E402

# lsblk'nin verdiği aygıtlar: SATA disk, USB bellek, boş kart okuyucu yuvası ve disk sayılmayanlar.
DISKS = """NAME="sda" TRAN="sata" TYPE="disk" SIZE="128035676160" VENDOR="ATA     " MODEL="ORNEK SSD 128" SERIAL="ORN-1" RM="0" ROTA="0"
NAME="sdb" TRAN="usb" TYPE="disk" SIZE="15518924800" VENDOR="Ornek   " MODEL="Flash \\"X\\"" SERIAL="ORN-2" RM="1" ROTA="1"
NAME="sdc" TRAN="usb" TYPE="disk" SIZE="0" VENDOR="Kart    " MODEL="Okuyucu" SERIAL="" RM="1" ROTA="1"
NAME="sr0" TRAN="sata" TYPE="rom" SIZE="1073741312" VENDOR="Ornek   " MODEL="DVD" SERIAL="" RM="1" ROTA="1"
NAME="zram0" TRAN="" TYPE="disk" SIZE="4096000000" VENDOR="" MODEL="" SERIAL="" RM="0" ROTA="0"
NAME="fd0" TRAN="" TYPE="disk" SIZE="4096" VENDOR="" MODEL="" SERIAL="" RM="1" ROTA="1"
NAME="mmcblk0boot0" TRAN="mmc" TYPE="disk" SIZE="4194304" VENDOR="" MODEL="" SERIAL="" RM="0" ROTA="0"
"""
PARTS = {
    "sda": """NAME="sda" TYPE="disk" SIZE="128035676160" LABEL="" FSTYPE="" MOUNTPOINT="" FSUSED="" FSAVAIL=""
NAME="sda1" TYPE="part" SIZE="536870912" LABEL="EFI" FSTYPE="vfat" MOUNTPOINT="/boot/efi" FSUSED="6291456" FSAVAIL="530579456"
NAME="sda2" TYPE="part" SIZE="127496355840" LABEL="kok" FSTYPE="ext4" MOUNTPOINT="/" FSUSED="40000000000" FSAVAIL="80000000000"
""",
    "sdb": 'NAME="sdb" TYPE="disk" SIZE="15518924800" LABEL="BELLEK" FSTYPE="vfat" MOUNTPOINT="/media/x" FSUSED="1000" FSAVAIL="2000"\n',
}


def disk(**fields):
    base = {"NAME": "sda", "TRAN": "sata", "TYPE": "disk", "SIZE": "1000", "VENDOR": "ATA     ", "MODEL": "M", "SERIAL": "S", "RM": "0",
            "ROTA": "1", **fields}
    return "SB " + " ".join(f'{k}="{v}"' for k, v in base.items())


class NetifDisksTest(unittest.TestCase):
    def probe(self):
        """Betiğin kendisi: PATH'in başındaki sahte lsblk ile çalıştırılır (gerçek diske bakılmaz)."""
        with tempfile.TemporaryDirectory() as tmp:
            for name, text in {"DISKS": DISKS, **PARTS}.items():
                with open(os.path.join(tmp, name), "w", encoding="utf-8") as f:
                    f.write(text)
            fake = os.path.join(tmp, "lsblk")
            with open(fake, "w", encoding="utf-8") as f:
                f.write(f'#!/bin/sh\ncase "$1" in -dnP) cat {tmp}/DISKS ;; *) for a; do :; done; cat "{tmp}/${{a#/dev/}}" 2>/dev/null ;; esac\n')
            os.chmod(fake, 0o755)
            block = netif.SCRIPT[netif.SCRIPT.index("command -v lsblk"):]
            return subprocess.run(["sh", "-c", block], env={"PATH": tmp + ":" + os.environ.get("PATH", "/usr/bin:/bin")},
                                  capture_output=True, text=True, timeout=30, check=True).stdout

    def test_script_reports_internal_and_usb_disks(self):
        out = self.probe()
        self.assertEqual([x.split(" ")[0] for x in out.splitlines() if x[1] == "B"], ["SB", "UB", "UB"])
        for name in ("sr0", "zram0", "fd0", "mmcblk0boot0"):
            self.assertNotIn(name, out)
        data = netif.parse(out)
        self.assertEqual(data["ifaces"], [])
        self.assertEqual([d["name"] for d in data["disks"]], ["sda"])
        self.assertEqual([d["name"] for d in data["usb"]], ["sdb"])   # boş kart okuyucu yuvası sayılmaz
        sda = data["disks"][0]
        self.assertEqual((sda["kind"], sda["size"], sda["vendor"], sda["model"], sda["serial"]), ("ssd", 128035676160, "", "ORNEK SSD 128", "ORN-1"))
        self.assertEqual([(p["name"], p["fs"], p["mount"], p["used"], p["avail"]) for p in sda["parts"]],
                         [("sda1", "vfat", "/boot/efi", 6291456, 530579456), ("sda2", "ext4", "/", 40000000000, 80000000000)])
        self.assertEqual([p["name"] for p in data["usb"][0]["parts"]], ["sdb"])   # bölüm tablosu olmayan bellek
        self.assertNotIn("kind", data["usb"][0])

    def test_disk_kinds(self):
        def kind(**fields):
            return netif.parse(disk(**fields))["disks"][0]["kind"]
        self.assertEqual(kind(), "hdd")
        self.assertEqual(kind(ROTA="0"), "ssd")
        self.assertEqual(kind(ROTA=""), "")
        self.assertEqual(kind(NAME="nvme0n1", TRAN="nvme", ROTA="0"), "nvme")
        self.assertEqual(kind(NAME="mmcblk0", TRAN="mmc", ROTA="0", CARD="MMC"), "mmc")
        self.assertEqual(kind(NAME="mmcblk1", TRAN="mmc", ROTA="0", CARD="SD"), "sd")
        self.assertEqual(kind(NAME="vda", TRAN="virtio", VENDOR="0x1af4", MODEL=""), "virtual")
        self.assertEqual(kind(MODEL="VBOX HARDDISK"), "virtual")
        self.assertEqual(kind(NAME="PhysicalDrive0", TRAN="", MODEL="Msft Virtual Disk"), "virtual")

    def test_sessions_and_interfaces_are_not_disturbed(self):
        from ankamon.executor import session_probe
        out = "S\nName=ogretmen\nClass=user\nActive=yes\nLockedHint=no\nNI eno1|ethernet|up|1|00:00:5e:00:53:01|1000|e1000e|\n" + disk()
        self.assertEqual(session_probe.parse(out), ("ogretmen", False))
        data = netif.parse(out)
        self.assertEqual([i["name"] for i in data["ifaces"]], ["eno1"])
        self.assertEqual([d["name"] for d in data["disks"]], ["sda"])

    def test_nothing_read_is_none(self):
        self.assertIsNone(netif.parse(""))
        self.assertNotIn("disks", netif.parse("NI eno1|ethernet|up|1|00:00:5e:00:53:01|1000|e1000e|"))


if __name__ == "__main__":
    unittest.main()
