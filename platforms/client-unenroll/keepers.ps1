# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# İstemciyi kaldır ▸ Hazır tutma hizmetleri (Windows): katılım betiğinin (Install-AnkamonWolKeeper, Install-AnkamonSshKeeper)
# \Ankamon\ klasörüne kaydettiği iki zamanlanmış görev ve %ProgramData%\Ankamon'daki betikleri silinir. Görev Zamanlayıcı'nın
# COM arabirimiyle (ScheduledTasks komutları Windows 10 1511'de yok). Klasörde başka görev kalmadıysa (ör. Windows eklentisinin
# kayıt defteri yedeği kalır) klasör, %ProgramData%\Ankamon boşaldıysa o da silinir.
$svc = New-Object -ComObject Schedule.Service
$svc.Connect()
$folder = $null
try { $folder = $svc.GetFolder('\Ankamon') } catch {}
$n = 0
foreach ($t in @('Ankamon WoL hazir tutma', 'Ankamon SSH izni hazir tutma')) {
  if ($folder) { try { $folder.DeleteTask($t, 0); $n++ } catch {} }
}
$d = Join-Path $env:ProgramData 'Ankamon'
foreach ($f in @('wol-hazir-tut.ps1', 'ssh-izni-hazir-tut.ps1')) {
  $p = Join-Path $d $f
  if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Force; $n++ }
}
if ($folder -and -not $folder.GetTasks(1).Count) { try { $svc.GetFolder('\').DeleteFolder('Ankamon', 0) } catch {} }
if ((Test-Path -LiteralPath $d) -and -not @(Get-ChildItem -LiteralPath $d -Force).Count) { Remove-Item -LiteralPath $d -Force }
if ($n) { 'Uzaktan açma ayarını ve yönetim bağlantısının güvenlik duvarı iznini hazır tutan görevler kaldırıldı.' }
else { 'Cihazda hazır tutma görevi yok.' }
