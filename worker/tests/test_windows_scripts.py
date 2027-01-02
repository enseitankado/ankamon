# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Windows eklentisi betikleri: PowerShell'in hazır takma adları işlevlerden ÖNCE çözülür — aynı adlı yardımcı işlev yerine takma ad
çalışır (vaka 2026-12-20: «Rd» adlı işlev yerine Remove-Item çağrıldı). Eklenti kurulu değilse atlanır."""

import glob
import os
import re
import unittest

_EXT = os.path.join(os.environ.get("EXT_DIR") or os.path.join(os.path.dirname(__file__), "..", "..", "ext"), "windows")
# PowerShell 5.1'in değiştirilemeyen/hazır takma adları (Get-Alias).
_ALIASES = set("""% ? h r ac asnp cat cd cfs chdir clc clear clhy cli clp cls clv cnsn compare copy cp cpi cpp curl cvpa dbp del diff dir
dnsn ebp echo epal epcsv epsn erase etsn exsn fc fhx fl foreach ft fw gal gbp gc gci gcb gcm gcs gdr ghy gi gjb gl gm gmo gp gps gpv group
gsn gsnp gsv gtz gu gv gwmi history icm iex ihy ii ipal ipcsv ipmo ipsn irm ise iwmi iwr kill lp ls man md measure mi mount move mp mv nal
ndr ni nmo npssc nsn nv ogv oh popd ps pushd pwd rbp rcjb rcsn rd rdr ren ri rjb rm rmdir rmo rni rnp rp rsn rsnp rujb rv rvpa rwmi sajb
sal saps sasv sbp sc scb select set shcm si sl sleep sls sort sp spjb spps spsv start stz sujb sv swmi tee trcm type wget where wjb
write""".split())


@unittest.skipUnless(os.path.isdir(_EXT), "Windows eklentisi yok")
class WindowsScripts(unittest.TestCase):
    def test_function_names_do_not_shadow_aliases(self):
        bad = []
        for path in glob.glob(os.path.join(_EXT, "**", "*.ps1"), recursive=True):
            with open(path, encoding="utf-8-sig") as f:
                for name in re.findall(r"^\s*function\s+([\w-]+)", f.read(), re.M | re.I):
                    if name.lower() in _ALIASES:
                        bad.append(f"{os.path.relpath(path, _EXT)}: {name}")
        self.assertEqual(bad, [])

    def test_basic_scripts_parse_on_powershell_2(self):
        """Windows 7 / Server 2008 R2'de de çalışması gereken betiklerde PowerShell 3 söz dizimi olmamalı: betiğin tamamı
        ayrıştırılamaz (sınama 2026-12-24: cihaz kuruluyor ama «Yönetilebilir: Hayır» kalıyordu)."""
        for rel in ("enroll/enroll-windows.ps1", "session/eski_windows.ps1", "session/facts.ps1", "session/diagnose.ps1", "session/probe.ps1",
                    "session/probe_oturum.ps1", "session/probe_acilis.ps1", "session/probe_ayrinti.ps1",
                    "session/whoami.ps1", "session/accounts.ps1", "actions/syslog-target/run.ps1", "actions/wake-on-lan/run.ps1"):
            path = os.path.join(_EXT, rel)
            if not os.path.isfile(path):
                continue
            with open(path, encoding="utf-8-sig") as f:
                bad = [n for n, line in enumerate((re.sub(r"\s# .*", "", x) for x in f), 1) if not line.lstrip().startswith("#")
                       and re.search(r"\s-(notin|in|shl|shr)\s|\sforeach\s*\([^)]*\)\s*\{[^{}]*\}\s*\|", line)]
            self.assertEqual(bad, [], rel)

    def test_service_path_is_not_written_quoted_with_sc(self):
        """Windows PowerShell yerel komuta giden bağımsız değişkendeki tırnakları düşürür: `sc.exe config … binPath= "`"<yol>`""` boşluklu
        yolu tırnaksız kaydeder, yol sonra «C:\\Program» okunur (vaka 2026-12-26: yeniden ekleme düşüyordu)."""
        bad = []
        for path in glob.glob(os.path.join(_EXT, "**", "*.ps1"), recursive=True):
            with open(path, encoding="utf-8-sig") as f:
                bad += [f"{os.path.relpath(path, _EXT)}:{n}" for n, line in enumerate(f, 1) if not line.lstrip().startswith("#")
                        and re.search(r"\bsc(\.exe)?\s+(config|create)\b.*binPath=\s*(\"`\"|\$)", line, re.I)]
        self.assertEqual(bad, [])

    def test_light_probe_loads_no_module(self):
        """30 sn'de bir çalışan yoklama yalnız WMI okur; uyumluluk bölümü de sürüm denetiminin içindedir (kullanıcı isteği 2026-12-26:
        modül yükleyen komutlar yavaş dizüstünde yoklamayı 20 sn'lik sınırın üstüne çıkarıyordu)."""
        session = os.path.join(_EXT, "session")
        if not os.path.isfile(os.path.join(session, "probe_oturum.ps1")):
            self.skipTest("Windows eklentisi yok")

        def code(name):
            with open(os.path.join(session, name), encoding="utf-8-sig") as f:
                return [x for x in f.read().splitlines() if x.strip() and not x.lstrip().startswith("#")]
        self.assertEqual(code("probe.ps1"), ["exit 0"])
        light = "\n".join(code("probe_oturum.ps1"))
        self.assertNotRegex(light, r"Get-(Cim|Net|Command|Disk|ScheduledTask|PnpDevice)|^\s*exit\b")
        compat = code("eski_windows.ps1")
        self.assertRegex(compat[0], r"^if \(\$PSVersionTable\.PSVersion\.Major -lt 3 -or .*OSVersion\.Version -lt \[version\]'6\.2'\) \{$")
        self.assertEqual(compat[-1], "}")


if __name__ == "__main__":
    unittest.main()
