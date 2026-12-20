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


if __name__ == "__main__":
    unittest.main()
