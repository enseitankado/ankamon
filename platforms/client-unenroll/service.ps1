# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# İstemciyi kaldır ▸ Uzaktan yönetim servisi (Windows; son adımlardan, bağlantı anahtarından önce). Güvenlik duvarı iznini yerinde
# tutan görev (\Ankamon\Ankamon SSH izni hazir tutma — izni saatte bir geri eklerdi) hemen silinir. Servisin kendisi bu bağlantıyı
# taşıdığından iş bağlantı kapandıktan sonra yapılır: SYSTEM olarak bir kez, ~60 sn sonra çalışan zamanlanmış görev (betik
# -EncodedCommand ile görevin içinde; bkz. account.ps1) sshd'yi durdurup kapatır (Disabled), katılımın açtığı gelen bağlantı
# kuralını (OpenSSH-Server-In-TCP) siler ve kendini siler. Program dosyaları kaldırılmaz: kopyanın Ankamon'un mu, kullanıcının mı
# kurduğu güvenle ayırt edilemez.
$svc = New-Object -ComObject Schedule.Service
$svc.Connect()
try { $svc.GetFolder('\Ankamon').DeleteTask('Ankamon SSH izni hazir tutma', 0) } catch {}
if (-not (Get-Service -Name sshd -ErrorAction SilentlyContinue)) { 'Cihazda yönetim servisi yok.'; exit 0 }
$task = 'Ankamon kaldirma - yonetim servisi'
$body = @'
$ErrorActionPreference = 'Continue'
Stop-Service -Name sshd -Force -ErrorAction SilentlyContinue
Set-Service -Name sshd -StartupType Disabled -ErrorAction SilentlyContinue
if (Get-Command Remove-NetFirewallRule -ErrorAction SilentlyContinue) {
  Remove-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -ErrorAction SilentlyContinue
} else {
  & netsh.exe advfirewall firewall delete rule name="OpenSSH Server (sshd)" | Out-Null
}
& schtasks.exe /Delete /TN "\__TASK__" /F | Out-Null
'@
$body = $body.Replace('__TASK__', $task)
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
'Yönetim servisi bu bağlantı kapandıktan yaklaşık bir dakika sonra durdurulup kapatılacak, güvenlik duvarı izni silinecek.'
