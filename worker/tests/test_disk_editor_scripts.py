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

"""Disk editörünün cihaz betikleri (actions/disk-editor, disk-editor-apply) çıkarılabilir disklerde (kullanıcı isteği 2026-12-27).
Gerçek diske dokunulmaz: parted, blkid, mkfs… çağrıları bellekteki sahte diske işler. python3 -m unittest discover -s worker/tests"""

import base64
import builtins
import contextlib
import gzip
import io
import json
import os
import re
import signal
import subprocess
import unittest
from types import SimpleNamespace
from unittest import mock

ACTIONS = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "actions")
SECTORS = 30310400   # 15,5 GB


def source(action):
    with open(os.path.join(ACTIONS, action, "run.sh"), encoding="utf-8") as f:
        return re.search(r"<<'ANKAMON_DISK_PY'\n(.*?)\nANKAMON_DISK_PY", f.read(), re.S).group(1)


class FakeStick:
    """/dev/sdb: 15,5 GB USB bellek. table None = bölüm tablosu yok; fs: diskin kendisindeki ya da 1. bölümdeki dosya sistemi."""

    def __init__(self, table=None, fs="vfat", mount="/media/ogretmen/BELLEK", removable=True, automount=False):
        self.table, self.fs, self.removable, self.automount = table, fs, removable, automount
        self.part = (2048, SECTORS - 1) if table else None
        self.mounts = {self.node(): mount} if mount else {}
        self.busy_umount = False
        self.calls, self.rules, self.rule_at = [], {}, []

    def node(self):
        return "/dev/sdb1" if self.table else "/dev/sdb"

    def changed(self):
        """Dosya sistemi/tablo yazıldı: udisks'ten gizlenmemiş belleği masaüstü yeniden bağlar."""
        if self.automount and not self.rules and self.fs and (self.part or not self.table):
            self.mounts[self.node()] = "/media/ogretmen/YENI"

    def parted(self, args):
        if args[:2] == ["unit", "s"] and args[2] == "print":
            if not self.table and self.fs not in ("vfat", "ext4", "ntfs"):
                return 1, "", "Error: /dev/sdb: unrecognised disk label"
            head = f"/dev/sdb:{SECTORS}s:scsi:512:512:{self.table or 'loop'}:Ornek Flash:;"
            rows = [f"1:0s:{SECTORS - 1}s:{SECTORS}s:fat32::;"] if not self.table else [
                f"1:{self.part[0]}s:{self.part[1]}s:{self.part[1] - self.part[0] + 1}s:fat32::;"] if self.part else []
            return 0, "\n".join(["BYT;", head, *rows]), ""
        if args[0] == "mklabel":
            self.table, self.part, self.fs = args[1], None, None
        elif args[0] == "rm":
            self.part, self.old = None, self.fs
        elif args[:3] == ["unit", "s", "mkpart"]:
            self.part = tuple(int(x.rstrip("s")) for x in args[-2:])
            self.fs = getattr(self, "old", None)   # aynı yerde açılan bölümde eski dosya sistemi yeniden görünür
        self.changed()
        return 0, "", ""

    def run(self, args, **_):
        args = list(args)
        self.calls.append(" ".join(args))
        self.rule_at.append(bool(self.rules))
        rc, out, err = self.answer(args[0], args[1:])
        return SimpleNamespace(returncode=rc, stdout=out, stderr=err)

    def answer(self, tool, a):
        if tool == "parted":
            return self.parted([x for x in a if x not in ("-m", "-s", "-a", "none", "/dev/sdb")]) if a != ["-v"] else (0, "parted 3.5", "")
        if tool == "lsblk":
            if "-J" in a:
                child = {"name": "sdb1", "path": "/dev/sdb1", "type": "part", "fstype": self.fs, "label": "BELLEK"}
                disk = {"name": "sdb", "path": "/dev/sdb", "type": "disk", "tran": "usb", "rm": True, "ro": False, "size": SECTORS * 512, "model": "Flash",
                        "vendor": "Ornek", "serial": "ORN-2", "hotplug": True, "fstype": None, "children": [child]}
                if not self.table:
                    disk.update(fstype=self.fs, label="BELLEK" if self.fs else None, children=[], fsused="1000", fsavail="2000")
                return 0, json.dumps({"blockdevices": [disk, {"name": "sdc", "type": "disk", "size": 0, "rm": True}]}), ""
            return 0, "ORN-2" if "SERIAL" in a else " 1       1" if self.removable else " 0       0", ""
        if tool == "blkid":
            return (0, self.fs, "") if self.fs and a[-1] == self.node() else (2, "", "")
        if tool == "findmnt":
            if "-S" in a:
                return 0, self.mounts.get(a[-1], ""), ""
            return 0, "\n".join(f"{s} {t}" for s, t in self.mounts.items()), ""
        if tool == "umount":
            if self.busy_umount:
                return 32, "", "umount: target is busy."
            self.mounts = {s: t for s, t in self.mounts.items() if t != a[0]}
        elif tool == "wipefs":
            self.fs = None
        elif tool.startswith("mkfs."):
            if tool == "mkfs.vfat" and a[-1] == "/dev/sdb" and "-I" not in a:
                return 1, "", "mkfs.vfat: Partitions or virtual mappings on device '/dev/sdb', not making filesystem (use -I to override)"
            self.fs = {"mkfs.vfat": "vfat"}.get(tool, tool[5:])
            self.changed()
        return 0, "", ""


class DiskEditorScripts(unittest.TestCase):
    def execute(self, action, stick, env):
        """Betiğin python kısmını sahte diskle çalıştırır → (çıkış kodu, çıktı)."""
        real_open, out = builtins.open, io.StringIO()

        def fake_open(path, mode="r", *args, **kw):
            path = str(path)
            if path.startswith("/run/udev/"):
                f = io.StringIO()
                f.close = lambda: stick.rules.__setitem__(path, f.getvalue())
                return f
            known = {"/sys/block/sdb/queue/logical_block_size": "512", "/sys/block/sdb/size": str(SECTORS), "/sys/class/block/sdb/dev": "8:16",
                     "/sys/class/block/sdb1/dev": "8:17", "/sys/block/sdb/sdb1/partition": "1", "/proc/swaps": "Filename\n"}
            if path in known:
                return io.StringIO(known[path])
            if path.startswith(("/sys/", "/proc/", "/dev/")):
                raise FileNotFoundError(path)
            return real_open(path, mode, *args, **kw)

        node = lambda p: SimpleNamespace(st_rdev=os.makedev(8, 17 if str(p).endswith("1") else 16))
        real_isfile = os.path.isfile
        patches = [mock.patch.object(subprocess, "run", stick.run), mock.patch("shutil.which", lambda t: "/usr/bin/" + t),
                   mock.patch("builtins.open", fake_open), mock.patch("time.sleep"), mock.patch("os.path.exists", lambda p: True),
                   mock.patch("os.path.isdir", lambda p: True), mock.patch("os.path.isfile", lambda p: p in ("/sys/block/sdb/sdb1/partition",) or real_isfile(p)),
                   mock.patch("os.listdir", lambda p: ["sdb1"] if stick.table and stick.part else []),
                   mock.patch("os.stat", node), mock.patch("os.open", lambda *a: 99), mock.patch("os.close"), mock.patch("os.makedirs"), mock.patch("os.rmdir"),
                   mock.patch("os.unlink", lambda p: stick.rules.pop(p)), mock.patch.object(signal, "signal"), mock.patch.dict(os.environ, env)]
        code = 0
        with contextlib.ExitStack() as stack:
            for p in patches:
                stack.enter_context(p)
            stack.enter_context(contextlib.redirect_stdout(out))
            try:
                exec(compile(source(action), action, "exec"), {"__name__": "disk_betigi"})  # pylint: disable=exec-used
            except SystemExit as e:
                code = e.code or 0
        return code, out.getvalue()

    def scan(self, stick):
        code, out = self.execute("disk-editor", stick, {})
        self.assertEqual(code, 0)
        blob = "".join(l[13:] for l in out.splitlines() if l.startswith("ANKAMON_DISK:"))
        disks = json.loads(gzip.decompress(base64.b64decode(blob)))["disks"]
        self.assertEqual([d["name"] for d in disks], ["sdb"])   # kart takılı olmayan yuva (sdc) listelenmez
        return disks[0]

    def apply(self, stick, *ops):
        spec = {"disk": "/dev/sdb", "serial": "ORN-2", "size": SECTORS * 512, "ops": list(ops)}
        result = self.execute("disk-editor-apply", stick, {"DISK_OPS": base64.b64encode(json.dumps(spec).encode()).decode()})
        self.assertEqual(stick.rules, {})   # geçici kural her durumda kalkar
        return result

    def test_scan_shows_a_file_system_without_partition_table(self):
        for fs, shown in (("vfat", "fat32"), ("exfat", "exfat"), ("iso9660", "iso9660")):   # son ikisini parted tanımaz
            with self.subTest(fs=fs):
                disk = self.scan(FakeStick(fs=fs))
                self.assertEqual((disk["table"], disk["removable"], disk["busy"]), ("loop", True, True))
                self.assertEqual([(p["path"], p["start"], p["end"], p["fs"], p["label"], p["mounts"]) for p in disk["parts"]],
                                 [("/dev/sdb", 0, SECTORS - 1, shown, "BELLEK", ["/media/ogretmen/BELLEK"])])
        disk = self.scan(FakeStick(fs=None, mount=None))
        self.assertEqual((disk["table"], [p["kind"] for p in disk["parts"]]), ("none", ["free"]))
        disk = self.scan(FakeStick(table="msdos"))
        self.assertEqual((disk["table"], [p["path"] for p in disk["parts"]]), ("msdos", ["/dev/sdb1"]))

    def test_whole_disk_is_unmounted_and_formatted(self):
        for old in ("vfat", "exfat"):
            with self.subTest(old=old):
                stick = FakeStick(fs=old)
                expect = {"vfat": "fat32"}.get(old, old)
                code, out = self.apply(stick, {"op": "umount", "start": 0, "fs_expect": expect}, {"op": "format", "start": 0, "fs": "fat32", "label": "ders"})
                self.assertEqual(code, 0, out)
                self.assertIn("mkfs.vfat -I -F 32 -n DERS /dev/sdb", stick.calls)
                self.assertFalse([c for c in stick.calls if c.startswith("sfdisk --no-reread --part-type")])   # tür kodu yazılacak tablo yok

    def test_whole_disk_refuses_partition_operations(self):
        for op in ("delete", "resize", "flag", "name"):
            with self.subTest(op=op):
                stick = FakeStick(mount=None)
                code, out = self.apply(stick, {"op": op, "start": 0, "new_start": 2048, "new_end": 4096, "flag": "boot", "name": "x"})
                self.assertEqual(code, 1)
                self.assertRegex(out, "bölüm tablosu yok|yalnız GPT")
                self.assertFalse([c for c in stick.calls if c.startswith(("wipefs", "mkfs", "sfdisk --no-reread")) or " rm " in c or " set " in c])

    def test_new_table_on_a_mounted_disk_needs_unmount(self):
        for table in (None, "msdos"):
            with self.subTest(table=table):
                stick = FakeStick(table=table)
                code, out = self.apply(stick, {"op": "mklabel", "table": "gpt"})
                self.assertEqual(code, 1)
                self.assertIn("kullanımda", out)
                self.assertNotIn("wipefs -a /dev/sdb", stick.calls)
                code, out = self.apply(stick, {"op": "umount", "start": 2048 if table else 0}, {"op": "mklabel", "table": "gpt"})
                self.assertEqual((code, stick.table), (0, "gpt"), out)
                self.assertLess(stick.calls.index("wipefs -a /dev/sdb"), stick.calls.index("parted -s -a none /dev/sdb mklabel gpt"))

    def test_desktop_does_not_mount_the_stick_between_steps(self):
        ops = [{"op": "umount", "start": 2048}, {"op": "delete", "start": 2048},
               {"op": "create", "start": 2048, "end": SECTORS - 2048, "kind": "primary", "fs": "fat32", "label": ""},
               {"op": "label", "start": 2048, "label": "DERS", "fs_expect": "fat32"}]
        stick = FakeStick(table="msdos", automount=True)
        code, out = self.apply(stick, *ops)
        self.assertEqual(code, 0, out)
        for call, ruled in zip(stick.calls, stick.rule_at):
            if call.startswith(("umount", "mkfs", "fatlabel")) or " mkpart " in call or " rm " in call:
                self.assertTrue(ruled, call)
        # İç diskte kural yazılmaz (masaüstü iç diski kendiliğinden bağlamaz).
        stick = FakeStick(table="msdos", removable=False)
        self.assertEqual(self.apply(stick, *ops[:2])[0], 0)
        self.assertFalse(any(stick.rule_at))

    def test_busy_stick_stops_with_a_plain_message(self):
        stick = FakeStick(table="msdos")
        stick.busy_umount = True
        code, out = self.apply(stick, {"op": "umount", "start": 2048}, {"op": "delete", "start": 2048})
        self.assertEqual(code, 1)
        self.assertIn("/media/ogretmen/BELLEK ayrılamadı", out)
        self.assertFalse([c for c in stick.calls if " rm " in c])

    # İlerleme satırları (kullanıcı isteği 2026-12-28): işlemler ayrı pencerede değil, disk editörünün içinde adım adım gösterilir.
    @staticmethod
    def progress(out):
        return [json.loads(l[7:]) for l in out.splitlines() if l.startswith("##DISK ")]

    def test_progress_lines_name_every_operation_and_step(self):
        code, out = self.apply(FakeStick(table="msdos"), {"op": "umount", "start": 2048}, {"op": "format", "start": 2048, "fs": "fat32", "label": "ders"})
        self.assertEqual(code, 0, out)
        seen = self.progress(out)
        self.assertEqual([(e["i"], e["n"], e["s"]) for e in seen if e["s"] != "step"], [(1, 2, "start"), (1, 2, "ok"), (2, 2, "start"), (2, 2, "ok")])
        steps = [(e["i"], e["t"]) for e in seen if e["s"] == "step"]
        self.assertIn((1, "Ayrılıyor"), steps)
        self.assertIn((2, "Dosya sistemi oluşturuluyor"), steps)

    def test_progress_lines_tell_why_it_stopped(self):
        stick = FakeStick(table="msdos")
        stick.busy_umount = True
        _, out = self.apply(stick, {"op": "umount", "start": 2048}, {"op": "delete", "start": 2048})
        seen = self.progress(out)
        self.assertEqual((seen[-1]["i"], seen[-1]["n"], seen[-1]["s"]), (1, 2, "fail"))
        self.assertIn("ayrılamadı", seen[-1]["t"])
        self.assertFalse([e for e in seen if e["i"] == 2])   # ikinci işlem hiç başlamadı

    def test_percentages_are_read_from_the_tools_own_output(self):
        """Biçimler araçların belgelerinden; çıktı rastgele yerden bölünmüş gelebilir."""
        scope = {}
        code = source("disk-editor-apply")
        exec(compile(code[:code.index("def run_long(")], "ilerleme", "exec"), scope)  # pylint: disable=exec-used
        clock = iter(range(100, 100000, 2))   # açılıştan beri geçen süre
        cases = {
            "e2fsck": ("e2fsck 1.47\nPass 1: Checking inodes\n1 50 100 /dev/sdb1\n1 100 100 /dev/sdb1\n3 1 2 /dev/sdb1\n5 10 10 /dev/sdb1\n", [35, 70, 91, 100], None),
            "resize2fs": ("Begin pass 2 (max = 9)\nRelocating blocks             " + "X" * 10 + "-" * 30 + "\b" * 40 + "X" * 20 + "-" * 20 + "\n", None, None),
            "ntfsresize": ("Relocating needed data ...\n10.50 percent completed\r55.00 percent completed\r100.00 percent completed\nUpdating\n", [10, 55, 100], None),
            "sfdisk": ("Moved 100 from 800 sectors (12.500%, 80.1 MiB/s).\rMoved 800 from 800 sectors (100.000%, 81.0 MiB/s).\n", [12, 100], "80.1 MiB/s")}
        for tool, (text, expect, note) in cases.items():
            for size in (1, 7, len(text)):
                with self.subTest(tool=tool, size=size), mock.patch("time.monotonic", lambda: next(clock)), contextlib.redirect_stdout(io.StringIO()) as out:
                    meter = scope["Meter"]("adım")
                    for i in range(0, len(text), size):
                        meter.feed(text[i:i + size])
                    meter.feed("\n")
                seen = self.progress(out.getvalue())
                self.assertTrue(all(0 <= e["p"] <= 100 for e in seen))
                self.assertEqual([e["p"] for e in seen], sorted(e["p"] for e in seen))
                if expect:
                    self.assertEqual([e["p"] for e in seen], expect)
                if note:
                    self.assertEqual(seen[0]["c"], note)
                self.assertFalse([l for l in meter.lines if "percent" in l or "%" in l or "/dev/" in l], meter.lines)   # ilerleme ham çıktıya karışmaz


if __name__ == "__main__":
    unittest.main()
