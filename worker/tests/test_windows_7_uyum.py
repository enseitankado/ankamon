# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""«Windows 7 uyumluluk paketini kur» (kullanıcı isteği 2026-12-27; ext/windows/worker/win7_uyum.py, win7_uyum_cache.py): eksik paket
kararı, engeller, kurucunun günlüğünün izlenmesi (yeniden başlatma, kopma, açık oturum, dondurma, yarım bırakma), paket önbelleği ve
çekirdeğin ACTION_RUNNERS kancası. Cihaza ve ağa bağlanılmaz.
python3 -m unittest discover -s worker/tests"""

import json
import os
import re
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
EXT = os.path.join(ROOT, "ext", "windows")
sys.path.insert(0, os.path.join(ROOT, "worker"))

HAVE_EXT = os.path.isfile(os.path.join(EXT, "worker", "win7_uyum.py"))
if HAVE_EXT:
    sys.path.insert(0, os.path.join(EXT, "worker"))
    import win7_uyum as w7  # noqa: E402
    import win7_uyum_cache as cache  # noqa: E402


def _read(*parts):
    with open(os.path.join(*parts), encoding="utf-8") as fh:
        return fh.read()


CLEAN = {"nt": "6.1.7601", "ad": "Microsoft Windows 7 Professional", "sp": "1", "mimari": "x64", "ps": "2.0", "net": "0", "ucrt": "0", "kb": "",
         "bos": "20000", "modul": "yok", "pil": "", "gorev": "0", "acilis": "b10"}


class Rows:
    def __init__(self, rows):
        self.rows = rows

    def fetchone(self):
        return self.rows[0] if self.rows else None

    def fetchall(self):
        return self.rows


class Conn:
    def __init__(self, rows=None):
        self.rows = [{"ip": "192.0.2.10"}] if rows is None else rows

    def execute(self, *_a, **_k):
        return Rows(self.rows)


class Events:
    def __init__(self):
        self.lines = []

    def add(self, kind, text):
        self.lines.append((kind, text))

    def flush(self):
        pass


@unittest.skipUnless(HAVE_EXT, "Windows eklentisi yüklü değil")
class Decision(unittest.TestCase):
    def test_clean_machine_needs_everything_but_sp1(self):
        self.assertEqual(w7.missing(CLEAN), ["ssu", "sha2", "ucrt", "net48", "wmf"])

    def test_rtm_machine_gets_sp1_first(self):
        self.assertEqual(w7.missing({**CLEAN, "sp": "0", "nt": "6.1.7600"})[0], "sp1")

    def test_ready_machine_needs_nothing(self):
        ready = {**CLEAN, "ps": "5.1", "net": "528049", "ucrt": "1", "kb": "KB4474419"}
        self.assertEqual(w7.missing(ready), [])     # yalnız güncelleme altyapısı eksikse dokunulmaz

    def test_blocks(self):
        need = w7.missing(CLEAN)
        self.assertIsNone(w7.blocked(CLEAN, need))
        self.assertIn("yalnız Windows 7", w7.blocked({**CLEAN, "nt": "10.0.19045", "ad": "Windows 10"}, need))
        self.assertIn("boş alan", w7.blocked({**CLEAN, "bos": "3000"}, need))
        self.assertIn("KB2506143", w7.blocked({**CLEAN, "kb": "KB2506143", "ps": "3.0"}, need))
        self.assertIn("pilde", w7.blocked({**CLEAN, "pil": "30"}, need))
        self.assertIsNone(w7.blocked({**CLEAN, "pil": "90"}, need))

    def test_plan_rule_matches_device_script(self):
        text = _read(w7.HERE, "kurucu.ps1")
        for part in ("KB4490628", "KB4474419", "528040", "[version]'5.1'"):
            self.assertIn(part, text)
        for key in cache.PINNED:
            self.assertTrue(re.search(rf"function Adim_{key}\b", text), key)


@unittest.skipUnless(HAVE_EXT, "Windows eklentisi yüklü değil")
class Flow(unittest.TestCase):
    """call() yerine senaryo: her «izle» çağrısı sıradaki satır listesini verir."""

    def play(self, watches, facts=None, values=None, clock_step=1.0, action=None):
        ev = Events()
        conn = Conn()
        r = w7.Runner(conn, {"id": 1, "params": {"values": values or {"ISLEVLER": "yok"}}}, {"device_id": 7, "ip": "192.0.2.10"}, "root", "x", "", ev,
                      action or (lambda *_a: self.fail("başka işlem çalıştırılmamalı")))
        r.live = lambda text, force=False: self.live.append(text)
        self.live, self.calls = [], []
        watches = iter(watches)

        def call(mode, on_line, timeout, **env):
            self.calls.append((mode, env))
            status = "ok"
            if mode == "bak":
                lines = [f"@W7|{k}|{v}" for k, v in (facts or CLEAN).items()]
            elif mode == "basla":
                lines = ["@W7|basladi|1"]
            elif mode == "izle":
                lines = next(watches)
                if lines is None:
                    status, lines = "unreachable", []
            else:
                lines = ["@W7|temiz|1"]
            for x in lines:
                on_line(x)
            return {"status": status, "output": "", "errors": []}
        r.call = call
        now = [0.0]

        def clock():
            now[0] += clock_step
            return now[0]
        with mock.patch.object(w7.time, "sleep"), mock.patch.object(w7.time, "monotonic", clock), \
                mock.patch.object(w7.cache, "ensure", lambda need, arch, say: {k: {"file": k, "sha256": "0" * 64, "size": 1} for k in need}):
            res = r.run()
        self.ev = [t for _k, t in ev.lines]
        return res

    def test_two_reboots_then_done(self):
        res = self.play([
            ["@W7|acilis|b10", "@W7S|0|adim|1/9|Paketler", "@W7S|1|nabiz|5 / 9 MB", "@W7S|2|yeniden|b10|Bilgisayar yeniden başlatılıyor."],
            None, None,
            ["@W7|acilis|b11", "@W7S|3|out|Yeniden başlatma: yapıldı.", "@W7S|4|adim|6/9|.NET", "@W7S|5|yeniden|b11|Bilgisayar yeniden başlatılıyor."],
            None,
            ["@W7|acilis|b12", "@W7S|6|bitti|0|Windows 7 uyumluluk paketi hazır."]])
        self.assertEqual((res["status"], res["mark"]), ("ok", True))
        self.assertIn("Adım 6/9: .NET", self.ev)
        self.assertNotIn("5 / 9 MB", self.ev)               # nabız kaydedilmez…
        self.assertIn("5 / 9 MB", self.live)                # …ama canlı gösterilir
        self.assertEqual([e["W7U_SATIR"] for m, e in self.calls if m == "izle"], [0, 3, 3, 3, 6, 6])
        self.assertFalse([t for t in self.ev if "Bağlantı koptu" in t])
        self.assertEqual(self.calls[-1][0], "temizle")

    def test_unexpected_disconnect_resumes(self):
        res = self.play([["@W7|acilis|b10", "@W7S|0|adim|1/9|Paketler"], None, ["@W7|acilis|b10", "@W7S|1|bitti|0|Hazır."]])
        self.assertEqual(res["status"], "ok")
        self.assertTrue([t for t in self.ev if "Bağlantı koptu" in t])

    def test_restart_news_arriving_after_the_restart(self):
        # Kopma yüzünden «yeniden» satırı bilgisayar açıldıktan sonra okunur; ardından uzun sessizlik yanlış hata vermemeli (2026-12-27).
        res = self.play([["@W7|acilis|b10", "@W7S|0|bekle|Oturum açık."], None, ["@W7|acilis|b11", "@W7S|1|yeniden|b10|Başlatılıyor."],
                         ["@W7|acilis|b11", "@W7S|2|adim|6/9|.NET"]] + [["@W7|acilis|b11"]] * 20 + [["@W7|acilis|b11", "@W7S|3|bitti|0|Hazır."]],
                        clock_step=60)
        self.assertEqual((res["status"], res["mark"]), ("ok", True))
        self.assertTrue([t for t in self.ev if "oturum kapandıysa" in t])

    def test_second_restart_in_one_connection_is_not_a_disconnect(self):
        # Bir bağlantı ilk yeniden başlatmadan ikincisinin haberine dek sürer: kopma, ikinci yeniden başlatmadır (görüldü 2026-12-27).
        res = self.play([["@W7|acilis|b10", "@W7S|0|yeniden|b10|x"], None, ["@W7|acilis|b11", "@W7S|1|adim|6/9|.NET", "@W7S|2|yeniden|b11|x"],
                         ["@W7|acilis|b11"], None, ["@W7|acilis|b12"], None, ["@W7|acilis|b12", "@W7S|3|bitti|0|Hazır."]])
        self.assertEqual(res["status"], "ok")
        self.assertFalse([t for t in self.ev if "Bağlantı koptu" in t])

    def test_restart_countdown_is_not_a_dead_installer(self):
        # Yeniden başlatmadan önceki 60 sn'lik uyarıda kurucu bitmiştir; açılış kimliği yazılmamış haber de aynı sayılır.
        for news in ("b10|Başlatılıyor.", "Başlatılıyor."):
            res = self.play([["@W7|acilis|b10", "@W7S|0|yeniden|" + news], ["@W7|acilis|b10", "@W7|durdu|1"], None,
                             ["@W7|acilis|b11", "@W7S|1|bitti|0|Hazır."]])
            self.assertEqual(res["status"], "ok")
            self.assertIn("Başlatılıyor.", self.ev)

    def test_slow_task_start_after_boot_is_not_dead(self):
        res = self.play([["@W7|acilis|b10", "@W7S|0|yeniden|b10|x"], None, ["@W7|acilis|b11", "@W7|durdu|1"], ["@W7|acilis|b11", "@W7S|1|bitti|0|Hazır."]])
        self.assertEqual(res["status"], "ok")

    def test_ignored_restart_request_is_reported(self):
        res = self.play([["@W7|acilis|b10", "@W7S|0|yeniden|b10|Başlatılıyor."]] + [["@W7|acilis|b10"]] * 20, clock_step=60)
        self.assertEqual(res["status"], "failed")
        self.assertIn("uymadı", res["output"])

    def test_failure_is_reported(self):
        res = self.play([["@W7|acilis|b10", "@W7S|0|bitti|1|.NET Framework 4.8: diskte yer kalmadı"]])
        self.assertEqual(res["status"], "failed")
        self.assertIn("diskte yer kalmadı", res["output"])

    def test_frozen_disk_is_named(self):
        res = self.play([["@W7|acilis|b10", "@W7S|0|yeniden|b10|x"], None, ["@W7|acilis|b11", "@W7|yok|1"]])
        self.assertEqual(res["status"], "failed")
        self.assertIn("dondurma", res["output"])

    def test_manual_restart_is_not_marked_installed(self):
        res = self.play([["@W7|acilis|b10", "@W7S|0|elle|Yeniden başlatın."]])
        self.assertEqual((res["status"], res["mark"]), ("ok", False))
        self.assertIn("Yarım", res["output"])

    def test_open_session_wait_ends(self):
        res = self.play([["@W7|acilis|b10", "@W7S|0|bekle|Oturum açık."]] + [["@W7|acilis|b10"]] * 40, clock_step=60)
        self.assertEqual((res["status"], res["mark"]), ("ok", False))

    def test_dead_installer(self):
        res = self.play([["@W7|acilis|b10", "@W7S|0|adim|2/9|x", "@W7|durdu|1"]])
        self.assertIn("beklenmedik biçimde durdu", res["output"])

    def test_lost_for_good(self):
        res = self.play([["@W7|acilis|b10", "@W7S|0|adim|2/9|x"]] + [None] * 60, clock_step=60)
        self.assertEqual(res["status"], "unreachable")

    def test_running_installer_is_only_watched(self):
        res = self.play([["@W7|acilis|b10", "@W7S|0|bitti|0|Hazır."]], facts={**CLEAN, "gorev": "4"})
        self.assertEqual(res["status"], "ok")
        self.assertNotIn("basla", [m for m, _e in self.calls])

    def test_ready_machine_changes_nothing(self):
        facts = {**CLEAN, "ps": "5.1", "net": "528049", "ucrt": "1", "kb": "KB4474419", "modul": w7.Runner._module_sha()}
        res = self.play([], facts=facts)
        self.assertEqual(res["status"], "ok")
        self.assertEqual([m for m, _e in self.calls], ["bak"])

    def test_extras_run_and_failure_is_named(self):
        ran = []

        def action(name, values, on_start):
            on_start(name)
            ran.append(name)
            return name, {"status": "failed" if name == "node-exporter" else "ok", "output": "neden"}
        res = self.play([["@W7|acilis|b10", "@W7S|0|bitti|0|Hazır."]], values={"ISLEVLER": "hepsi"}, action=action)
        self.assertEqual(ran, ["syslog-target", "node-exporter", "vnc-install"])
        self.assertEqual(res["status"], "failed")
        self.assertIn("node-exporter", res["output"])


@unittest.skipUnless(HAVE_EXT, "Windows eklentisi yüklü değil")
class Cache(unittest.TestCase):
    def test_pins(self):
        for key, archs in cache.PINNED.items():
            self.assertEqual(set(archs), {"x64", "x86"})
            for name, url, sha, size, _member in archs.values():
                self.assertRegex(sha, r"^[0-9a-f]{64}$", key)
                self.assertGreater(size, 0)
                self.assertRegex(name, r"^[a-z0-9.-]+$")
                self.assertRegex(url, r"^https?://download\.(microsoft|windowsupdate)\.com/")

    def test_wrong_hash_is_rejected_and_good_file_kept(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.object(cache, "DATA_DIR", d):
            def bad(_url, path, _label, _say):
                with open(path, "wb") as fh:
                    fh.write(b"sahte")
            with mock.patch.object(cache, "_download", bad), self.assertRaises(RuntimeError):
                cache.ensure(["ucrt"], "x64")
            self.assertFalse([f for f in os.listdir(d) if f.endswith(".msu")])
            import hashlib
            pins = {"ucrt": {"x64": ("u.msu", "http://x", hashlib.sha256(b"sahte").hexdigest(), 5, None)}}
            with mock.patch.object(cache, "PINNED", pins):
                with mock.patch.object(cache, "_download", bad):
                    self.assertEqual(cache.ensure(["ucrt"], "x64")["ucrt"]["size"], 5)
                with mock.patch.object(cache, "_download", side_effect=AssertionError):
                    cache.ensure(["ucrt"], "x64")      # hazır paket yeniden inmez
            self.assertIn("u.msu", json.loads(_read(d, "index.json"))["files"])

    def test_scheduled_task_downloads_nothing_without_windows_7(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.object(cache, "DATA_DIR", d), \
                mock.patch.object(cache, "ensure", side_effect=AssertionError):
            self.assertEqual(cache.tools_part(Conn([]), lambda _m: None), (None, []))

    def test_scheduled_task_keeps_both_architectures_ready(self):
        # Mimari cihaz kaydında yoktur; Service Pack 1 (0,5-0,9 GB) yalnız komut isteyince iner.
        asked = []
        with tempfile.TemporaryDirectory() as d, mock.patch.object(cache, "DATA_DIR", d), \
                mock.patch.object(cache, "ensure", side_effect=lambda need, arch, say: asked.append((arch, "sp1" in need))):
            self.assertEqual(cache.tools_part(Conn([{"?column?": 1}]), lambda _m: None)[1], [])
        self.assertEqual(asked, [("x64", False), ("x86", False)])


@unittest.skipUnless(HAVE_EXT, "Windows eklentisi yüklü değil")
class Definition(unittest.TestCase):
    def setUp(self):
        self.spec = json.loads(_read(w7.HERE, "action.json"))

    def test_only_offered_on_old_windows(self):
        rx = re.compile(self.spec["os_match"], re.I)
        for name in ("Microsoft Windows 7 Professional", "Microsoft Windows Server 2008 R2 Standard", "Windows Embedded Standard"):
            self.assertTrue(rx.search(name), name)
            self.assertTrue(re.search(cache.OLD_WINDOWS, name, re.I), name)
        for name in ("Microsoft Windows 10 Pro", "Microsoft Windows Server 2012 R2 Standard", "Microsoft Windows 8.1 Pro"):
            self.assertFalse(rx.search(name), name)

    def test_restarting_options_need_power_permission(self):
        options = {o["value"]: o.get("feature") for o in self.spec["params"][0]["options"]}
        self.assertEqual(options, {"bos": "power", "zorla": "power", "elle": None})
        self.assertEqual({o["value"] for o in self.spec["params"][1]["options"]}, set(w7.EXTRAS))

    def test_device_scripts_stay_powershell_2_compatible(self):
        bad = re.compile(r"\[ordered\]|\[pscustomobject\]|\s-(not)?in\s|::new\(|ConvertTo-Json|Get-CimInstance|Get-ScheduledTask\b|\.CopyTo\(", re.I)
        for name in ("run.ps1", "kurucu.ps1"):
            for no, line in enumerate(_read(w7.HERE, name).splitlines(), 1):
                if not line.strip().startswith("#") and "PSModulePath" not in line:
                    self.assertIsNone(bad.search(line), f"{name}:{no}: {line.strip()}")

    def test_module_path_is_shared(self):
        from ankamon import platforms
        self.assertIn(platforms.POWERSHELL_MODULES, platforms.POWERSHELL_UTF8)
        self.assertIn(platforms.POWERSHELL_MODULES, platforms.POWERSHELL_BOOT)
        self.assertIn(r"Ankamon\Moduller", platforms.POWERSHELL_MODULES)
        self.assertIn(r"Ankamon\Moduller\AnkamonWin7", _read(w7.HERE, "run.ps1"))


class CoreScripts(unittest.TestCase):
    def test_open_url_address_is_not_overwritten(self):
        """$U (sınıf) ile $u (adres) PowerShell'de aynı değişkendir: «Web sitesi aç» bütün Windows'larda düşüyordu (2026-12-27)."""
        from ankamon.executor import open_url_windows as ou
        names = [n for n in re.findall(r"^\$(\w+) = ", ou._INNER, re.M)]
        self.assertFalse([n for n in names if any(m != n and m.lower() == n.lower() for m in names)])
        self.assertEqual(ou._INNER.count("Start-Process $adres"), 2)

    @unittest.skipUnless(HAVE_EXT, "Windows eklentisi yüklü değil")
    def test_module_covers_every_used_command(self):
        """Ankamon'un kullandığı görev, güvenlik duvarı ve bağlantı komutlarının hepsi uyum modülünde olmalı: yeni eklenen komut Windows 7'yi
        sessizce bozmasın. Katılım betiği ve bilgi toplama (facts, probe) kendi eski Windows yolunu kullanır. Sürüm kapısıyla Windows 7'de
        biten betiğin ya da işlevin (ör. RDP gölge daveti, Windows 8.1+) kapıdan sonrası sayılmaz; kapı kalkar ya da aşağı inerse sınama yine düşer."""
        module = set(re.findall(r"^function ([A-Z][a-z]+-\w+)", _read(w7.HERE, "AnkamonWin7.psm1"), re.M))
        used = re.compile(r"\b((?:Get|Set|New|Remove|Start|Stop|Enable|Disable|Register|Unregister)-(?:ScheduledTask\w*|NetFirewall\w+|NetTCP\w+|NetUDP\w+))\b")
        paths = [os.path.join(d, f) for base in (os.path.join(ROOT, "worker", "ankamon"), EXT) for d, _s, fs in os.walk(base) for f in fs
                 if f.endswith((".ps1", ".py")) and "windows-7-uyum" not in d and os.sep + "." not in d[len(base):] and "enroll" not in d
                 and os.sep + "tests" not in d[len(base):]]       # sınamalar cihaza gitmez
        gate = re.compile(r"^\s*if \(\$v\.Major -lt 6 -or \(\$v\.Major -eq 6 -and \$v\.Minor -lt [2-9]\)\) \{.*\b(?:exit 0|return) \}\s*$", re.M)
        missing = {}
        for p in paths:
            for name in used.findall("\n".join(x for x in gate.split(_read(p), maxsplit=1)[0].splitlines() if not x.lstrip().startswith("#"))):
                if name not in module:
                    missing.setdefault(name, os.path.relpath(p, ROOT))
        self.assertEqual(missing, {})


if __name__ == "__main__":
    unittest.main()
