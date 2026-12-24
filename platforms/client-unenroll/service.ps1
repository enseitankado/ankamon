# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# İstemciyi kaldır ▸ Uzaktan yönetim servisi (Windows; son adımlardan, bağlantı anahtarından önce). Güvenlik duvarı iznini yerinde
# tutan görev (\Ankamon\Ankamon SSH izni hazir tutma — izni saatte bir geri eklerdi) hemen silinir. Servisin kendisi bu bağlantıyı
# taşıdığından iş bağlantı kapandıktan sonra yapılır: SYSTEM olarak bir kez, ~60 sn sonra çalışan zamanlanmış görev (betik
# -EncodedCommand ile görevin içinde; bkz. account.ps1).
#
# OpenSSH'ı Ankamon kurduysa program da silinir, Ankamon kurmadıysa hiçbir şeyine dokunulmaz (kullanıcı kararı 2026-12-24). Kanıt:
# katılım betiği OpenSSH'ı kurmadan ÖNCE %ProgramData%\Ankamon\onceden.txt'ye cihazda ne bulunduğunu yazar. Kayıt varsa, içinde
# servis yoksa, sshd Ankamon'un kurduğu yerdeyse (%ProgramFiles%\OpenSSH) ve o klasör kayıttan sonra açılmışsa program Ankamon'undur:
#   servis, program klasörü, PATH satırı, sunucunun bu kurulumda oluşan ayarı/anahtarları ve olay günlüğü kaydı silinir; Windows'un
#   kendi ssh-agent'ı (kurulum onu kendi kopyasına çevirir) eski hâline döner. Yöneticilerin anahtar dosyasında Ankamon'unkinden
#   başka anahtar varsa o dosya kalır.
# Kayıt yoksa (2026-12-13'ten önce eklenmiş istemci) kimin kurduğu bilinemez: servis yalnız durdurulup kapatılır, program kalır.
$svc = New-Object -ComObject Schedule.Service
$svc.Connect()
try { $svc.GetFolder('\Ankamon').DeleteTask('Ankamon SSH izni hazir tutma', 0) } catch {}
if (-not (Get-Service -Name sshd -ErrorAction SilentlyContinue)) { 'Cihazda yönetim servisi yok.'; exit 0 }
$pf = $(if ($env:ProgramW6432) { $env:ProgramW6432 } else { $env:ProgramFiles })
$dizin = Join-Path $pf 'OpenSSH'
$kayit = Join-Path $env:ProgramData 'Ankamon\onceden.txt'
$yol = ('' + (Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Services\sshd').ImagePath).Trim('"')
$bizim = $false; $zaman = 0
if (Test-Path -LiteralPath $kayit) {
  if ((@(Get-Content -LiteralPath $kayit) -join ' ') -match '\bservice\b') {
    "Yönetim servisi (OpenSSH) Ankamon'dan önce de vardı; ona ve yetkilendirmelerine dokunulmadı (yalnız Ankamon'un anahtarı silinir)."; exit 0
  }
  $k = (Get-Item -LiteralPath $kayit -Force).CreationTimeUtc
  $bizim = $yol -eq (Join-Path $dizin 'sshd.exe') -and (Test-Path -LiteralPath $dizin) -and (Get-Item -LiteralPath $dizin -Force).CreationTimeUtc -ge $k
  $zaman = $k.Ticks
}
$task = 'Ankamon kaldirma - yonetim servisi'
$duvar = @'
$ErrorActionPreference = 'Continue'
Stop-Service -Name sshd -Force -ErrorAction SilentlyContinue
if (Get-Command Remove-NetFirewallRule -ErrorAction SilentlyContinue) {
  Remove-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -ErrorAction SilentlyContinue
} else {
  & netsh.exe advfirewall firewall delete rule name="OpenSSH Server (sshd)" | Out-Null
}
'@
$kapat = @'

Set-Service -Name sshd -StartupType Disabled -ErrorAction SilentlyContinue
'@
$sil = @'

$d = '__DIZIN__'
$z = New-Object DateTime(__ZAMAN__, [DateTimeKind]::Utc)
$sv = 'HKLM:\SYSTEM\CurrentControlSet\Services'
$win = Test-Path -LiteralPath "$env:SystemRoot\System32\OpenSSH\ssh-agent.exe"
$ajan = ('' + (Get-ItemProperty -LiteralPath "$sv\ssh-agent" -ErrorAction SilentlyContinue).ImagePath) -like "*$d\*"
if ($ajan) { Stop-Service -Name ssh-agent -Force -ErrorAction SilentlyContinue }
Get-Process | Where-Object { $_.Path -like "$d\*" } | Stop-Process -Force -ErrorAction SilentlyContinue
& sc.exe delete sshd | Out-Null
if ($ajan -and $win) {
  $anahtarli = @(Get-ChildItem 'Registry::HKEY_USERS\*\Software\OpenSSH\Agent\Keys\*' -ErrorAction SilentlyContinue).Count
  & sc.exe config ssh-agent binPath= '%SystemRoot%\System32\OpenSSH\ssh-agent.exe' start= $(if ($anahtarli) { 'demand' } else { 'disabled' }) | Out-Null
  & sc.exe privs ssh-agent SeImpersonatePrivilege | Out-Null
} elseif ($ajan) { & sc.exe delete ssh-agent | Out-Null }
if ($win) {
  $y = Get-Item -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WINEVT\Publishers\{c4b57d35-0636-4bc3-a262-370f249f9802}' -ErrorAction SilentlyContinue
  if ($y) { foreach ($n in $y.GetValueNames()) { if (('' + $y.GetValue($n)) -like "$d\*") { Set-ItemProperty -LiteralPath $y.PSPath -Name $n -Value '%windir%\system32\openssh\ssh-agent.exe' -Type ExpandString } } }
} else {
  & wevtutil.exe um "$d\openssh-events.man" 2>&1 | Out-Null
  Remove-Item -Path "$env:SystemRoot\System32\winevt\Logs\OpenSSH%4*.evtx" -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath 'HKLM:\SOFTWARE\OpenSSH' -Recurse -Force -ErrorAction SilentlyContinue
}
$o = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SYSTEM\CurrentControlSet\Control\Session Manager\Environment', $true)
$p = '' + $o.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
$q = @($p -split ';' | Where-Object { $_.TrimEnd('\') -ne $d }) -join ';'
if ($q -and $q -ne $p) { $o.SetValue('Path', $q, $o.GetValueKind('Path')) }
$o.Close()
for ($i = 0; $i -lt 6 -and (Test-Path -LiteralPath $d); $i++) { if ($i) { Start-Sleep -Seconds 10 }; & cmd.exe /d /c rd /s /q $d 2>&1 | Out-Null }
$s = "$env:ProgramData\ssh"
Get-ChildItem -LiteralPath $s -Force -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^(sshd_config|sshd\.pid|ssh_host_.+|logs)$' -and $_.CreationTimeUtc -ge $z } |
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
$g = Get-Item -LiteralPath $s -Force -ErrorAction SilentlyContinue
if ($g -and $g.CreationTimeUtc -ge $z -and -not @(Get-ChildItem -LiteralPath $s -Force).Count) { Remove-Item -LiteralPath $s -Force -ErrorAction SilentlyContinue }
'@
$son = @'

& schtasks.exe /Delete /TN "\__TASK__" /F | Out-Null
'@
$body = ($duvar + $(if ($bizim) { $sil } else { $kapat }) + $son).Replace('__TASK__', $task).Replace('__DIZIN__', $dizin).Replace('__ZAMAN__', "$zaman")
$d = $svc.NewTask(0)
$d.RegistrationInfo.Author = 'Ankamon'
$d.Principal.UserId = 'S-1-5-18'
$d.Principal.LogonType = 5
$d.Principal.RunLevel = 1
$d.Settings.DisallowStartIfOnBatteries = $false
$d.Settings.StopIfGoingOnBatteries = $false
$d.Settings.StartWhenAvailable = $true
$d.Settings.ExecutionTimeLimit = 'PT10M'
$t = $d.Triggers.Create(1)
$t.StartBoundary = (Get-Date).AddSeconds(60).ToString('s')
$a = $d.Actions.Create(0)
$a.Path = 'powershell.exe'
$a.Arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -EncodedCommand ' +
  [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($body))
$null = $svc.GetFolder('\').RegisterTaskDefinition($task, $d, 6, $null, $null, 5)
if ($bizim) {
  "Ankamon'un kurduğu OpenSSH, bu bağlantı kapandıktan yaklaşık bir dakika sonra programıyla birlikte silinecek; güvenlik duvarı izni de kaldırılacak."
} else {
  "Yönetim servisi bu bağlantı kapandıktan yaklaşık bir dakika sonra durdurulup kapatılacak, güvenlik duvarı izni silinecek. OpenSSH programını kimin kurduğu bu cihazda kayıtlı değil; program silinmedi."
}
