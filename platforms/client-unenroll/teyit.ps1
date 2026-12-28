# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# Son teyit (kullanıcı isteği 2026-12-28; bkz. teyit.sh): kaldırıldı denen maddelerin izi cihazda duruyor mu. Yalnız okur. Windows
# eklentisinin teyit.ps1'i bunun arkasına eklenir ve $var, $kaldi, $gorev işlevlerini kullanır. PowerShell 2.0'da da çalışır.
$ErrorActionPreference = 'SilentlyContinue'
$maddeler = @(("" + $env:ANKAMON_MADDELER) -split '\s+')
$var = { param($m) $maddeler -contains $m }
$kaldi = { param($m, $ne) "KALDI|$m|$ne" }
$zamanlayici = New-Object -ComObject Schedule.Service
$zamanlayici.Connect()
$gorev = { param($klasor, $ad) try { $null = $zamanlayici.GetFolder($klasor).GetTask($ad); $true } catch { $false } }
$veri = Join-Path $env:ProgramData 'Ankamon'
if (& $var 'keepers') {
  foreach ($t in 'Ankamon WoL hazir tutma', 'Ankamon SSH izni hazir tutma') { if (& $gorev '\Ankamon' $t) { & $kaldi 'keepers' "zamanlanmış görev: $t" } }
  foreach ($f in 'wol-hazir-tut.ps1', 'ssh-izni-hazir-tut.ps1') { if (Test-Path -LiteralPath (Join-Path $veri $f)) { & $kaldi 'keepers' (Join-Path $veri $f) } }
}
if (& $var 'ca') {
  $iz = ("" + $env:ANKAMON_CA_THUMBPRINT).ToUpper()
  $depo = New-Object Security.Cryptography.X509Certificates.X509Store 'Root', 'LocalMachine'
  $depo.Open('ReadOnly')
  if (@($depo.Certificates | Where-Object { $iz -and $_.Thumbprint -eq $iz }).Count) { & $kaldi 'ca' 'güvenilen kök sertifikalarda Ankamon sertifikası' }
  $depo.Close()
}
if (& $var 'accounts') {
  $k = @(Get-ChildItem -LiteralPath (Join-Path $veri 'kilitli-hesaplar') | Where-Object { -not $_.PSIsContainer } | ForEach-Object { $_.Name })
  if ($k.Count) { & $kaldi 'accounts' ("kilitli hesap: " + ($k -join ', ')) }
}
if (& $var 'files') {
  if (Test-Path -LiteralPath (Join-Path $veri 'fs')) { & $kaldi 'files' (Join-Path $veri 'fs') }
  if (Test-Path -LiteralPath 'HKLM:\SOFTWARE\Ankamon\Bilesenler') { & $kaldi 'files' 'HKLM\SOFTWARE\Ankamon\Bilesenler' }
}
