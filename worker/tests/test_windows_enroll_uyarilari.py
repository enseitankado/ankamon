# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Windows katılımında gereksiz uyarılar (kullanıcı isteği 2026-12-27): sshd hesap kısıtlaması yalnız Ankamon'un hesabını
gerçekten dışarıda bırakıyorsa söylenir; log istemcisi, eski log sunucusuna ulaşılamıyorken de sınırlı sürede durdurulur. Betiklerdeki
işlevler ayıklanıp sahte hizmetle çalıştırılır; Windows eklentisi ya da pwsh yoksa atlanır.
python3 -m unittest discover -s worker/tests"""

import json
import os
import shutil
import subprocess
import tempfile
import unittest

_EXT = os.path.join(os.environ.get("EXT_DIR") or os.path.join(os.path.dirname(__file__), "..", "..", "ext"), "windows")
_ENROLL = os.path.join(_EXT, "enroll", "enroll-windows.ps1")
_LOG = os.path.join(_EXT, "actions", "syslog-target", "run.ps1")
_KALDIR = os.path.join(_EXT, "client-unenroll", "logs.ps1")


def _oku(yol: str) -> str:
    with open(yol, encoding="utf-8-sig") as f:
        return f.read()


def _islev(metin: str, ad: str) -> str:
    """Betikteki üst düzey işlev: tanım satırından, satır başındaki kapanış ayracına dek."""
    bas = metin.index(f"function {ad}")
    return metin[bas:metin.index("\n}\n", bas) + 3]


def _pwsh(govde: str) -> str:
    with tempfile.NamedTemporaryFile("w", suffix=".ps1", encoding="utf-8-sig", delete=False) as f:
        f.write(govde)
    try:
        p = subprocess.run(["pwsh", "-NoProfile", "-NonInteractive", "-File", f.name], capture_output=True, text=True, timeout=120)
    finally:
        os.unlink(f.name)
    if p.returncode or p.stderr:
        raise AssertionError(p.stdout + p.stderr)
    return p.stdout


@unittest.skipUnless(os.path.isfile(_ENROLL) and shutil.which("pwsh"), "Windows eklentisi ya da pwsh yok")
class SshdHesapKisitlamasi(unittest.TestCase):
    # (sshd_config, engelleyen kural); hesap root, gruplar administrators + Yöneticiler, Ankamon'un adresi 192.0.2.10.
    ORNEKLER = [
        ("Port 22\nAllowUsers vmlab root\nForceCommand x\nMatch User root\n  ForceCommand none\nMatch Group administrators\n  X y", ""),
        ("AllowUsers vmlab", "AllowUsers"),
        ("AllowUsers vmlab\nAllowUsers ROOT", ""),
        ("AllowUsers ro*", ""),
        ("AllowUsers r?ot # not", ""),
        ("AllowUsers rootx", "AllowUsers"),
        ("#AllowUsers vmlab\nPort 22", ""),
        ("DenyUsers root", "DenyUsers"),
        ("DenyUsers misafir", ""),
        ("AllowUsers root\nDenyUsers root", "DenyUsers"),
        ('AllowGroups administrators "openssh users"', ""),
        ('AllowGroups "openssh users"', "AllowGroups"),
        ("AllowGroups yöneticiler", ""),
        ("DenyGroups administrators", "DenyGroups"),
        ("AllowUsers root@192.0.2.*", ""),
        ("AllowUsers root@198.51.100.7", "AllowUsers"),
        ("DenyUsers root@198.51.100.7", ""),
        ("AllowUsers root@192.0.2.0/24", "AllowUsers"),
        ("DenyUsers root@192.0.2.0/24", "DenyUsers"),
        ("Match User vmlab\n  AllowUsers vmlab", ""),
        ("Match User root,vmlab\n  AllowUsers vmlab", "AllowUsers"),
        ("AllowUsers vmlab\nMatch Group administrators\n  AllowUsers root", ""),
        ("Match User *,!root\n  DenyUsers *", ""),
        ("Match all\n  DenyUsers root", "DenyUsers"),
    ]

    def test_only_a_blocking_rule_is_reported(self):
        veri = json.dumps([a for a, _ in self.ORNEKLER])
        out = _pwsh(_islev(_oku(_ENROLL), "Get-AnkamonSshdHesapEngeli") + f"\n$v = @'\n{veri}\n'@ | ConvertFrom-Json\n"
                    "foreach ($a in $v) { '[' + (Get-AnkamonSshdHesapEngeli ($a -split \"`n\") 'root' @('administrators', 'Yöneticiler') '192.0.2.10') + ']' }")
        self.assertEqual(list(zip((a for a, _ in self.ORNEKLER), out.split())), [(a, f"[{b}]") for a, b in self.ORNEKLER])

    def test_finding_reaches_the_short_screen(self):
        # Debug'sız kodda yalnız «elle» geçen bulgular sonda gösterilir (Show-Findings).
        satir = [x for x in _oku(_ENROLL).splitlines() if "hesap kisitlamasi (" in x]
        self.assertEqual(len(satir), 1)
        self.assertRegex(satir[0], r"if \(\$engel\) \{ Bulgu .*\belle\b")


@unittest.skipUnless(os.path.isfile(_LOG) and shutil.which("pwsh"), "Windows eklentisi ya da pwsh yok")
class LogIstemcisiDurdurma(unittest.TestCase):
    # Sahte hizmet: durdurma emrinden sonra Oldur çağrılmadan (ya da $yavas değilse hemen) Stopped olmaz.
    SAHTE = """
$ErrorActionPreference = 'Stop'
$ankHizmet = 'AnkamonLogIletici'; $global:iz = @(); $global:durum = $ilk
$global:hizmet = New-Object psobject
$hizmet | Add-Member ScriptProperty Status { $global:durum }
$hizmet | Add-Member ScriptMethod Stop { $global:iz += 'dur'; $global:durum = if ($yavas) { 'StopPending' } else { 'Stopped' } }
$hizmet | Add-Member ScriptMethod WaitForStatus { param($d, $s) $global:iz += "bekle$([int]$s.TotalSeconds)"; if ($global:durum -ne $d) { throw 'zaman' } }
function Get-Service { $global:hizmet }
function Get-WmiObject { [pscustomobject]@{ ProcessId = 4242 } }
function Get-Process { param($Id) [pscustomobject]@{ Id = $Id; ProcessName = $surec } }
function Stop-Process { param([switch]$Force, [Parameter(ValueFromPipeline = $true)]$p) process { $global:iz += "oldur$($p.Id)"; if (-not $inatci) { $global:durum = 'Stopped' } } }
function AnkLog-Calistir($d, $a) { $global:iz += "$d $($a[0])"; @(0, '') }
"""

    def _dene(self, ilk="Running", yavas=False, surec="fluent-bit", inatci=False):
        ps = lambda b: "$true" if b else "$false"  # noqa: E731
        out = _pwsh(f"$ilk = '{ilk}'; $yavas = {ps(yavas)}; $surec = '{surec}'; $inatci = {ps(inatci)}\n" + self.SAHTE
                    + _islev(_oku(_LOG), "AnkLog-Durdur") + "\n$c = @(try { AnkLog-Durdur } catch { \"HATA $_\" })\n"
                    "($iz -join ',') + '|' + ($c -join ',')")
        return out.strip().split("|")

    def test_graceful_stop_kills_nothing(self):
        self.assertEqual(self._dene(), ["dur,bekle15", ""])
        self.assertEqual(self._dene(ilk="Stopped"), ["", ""])

    def test_slow_stop_ends_the_process(self):
        # Kurtarma ayarı süreç sonlandırılmadan ÖNCE kaldırılır (yoksa hizmet bir dakika sonra kendiliğinden yeniden başlatılırdı).
        self.assertEqual(self._dene(yavas=True), ["dur,bekle15,sc.exe failure,oldur4242,bekle15", ""])

    def test_other_process_is_never_killed(self):
        iz, hata = self._dene(yavas=True, surec="svchost")
        self.assertNotIn("oldur", iz)
        self.assertIn("HATA", hata)

    def test_unstoppable_service_aborts_the_change(self):
        self.assertIn("HATA", self._dene(yavas=True, inatci=True)[1])

    def test_no_unbounded_stop_service(self):
        for yol in (_LOG, _KALDIR):
            kod = "\n".join(x for x in _oku(yol).splitlines() if not x.lstrip().startswith("#"))
            self.assertNotIn("Stop-Service", kod, yol)
        kod = _oku(_LOG)
        self.assertLess(kod.index("AnkLog-Durdur }"), kod.index("sc.exe @('failure', $ankHizmet, 'reset=', '86400'"))


if __name__ == "__main__":
    unittest.main()
