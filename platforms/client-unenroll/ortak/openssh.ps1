# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# İstemciyi kaldır (Windows): OpenSSH kimin ve nasıl geri alınır — service.ps1 ile key.ps1'in önüne eklenir (worker
# executor/client_unenroll.py _PREFIXES). Kullanıcı kararı 2026-12-24: Ankamon'un kurduğu OpenSSH silinir; Ankamon kurmadıysa
# OpenSSH'a ve önceki kullanıcı yetkilendirmesine dokunulmaz.
#
# Kanıt: katılım betiği hiçbir şey kurmadan ÖNCE %ProgramData%\Ankamon\onceden.txt'ye cihazda ne bulunduğunu yazar. sshd Ankamon'un
# kurduğu yerdeyse (%ProgramFiles%\OpenSSH) ve o klasör kayıttan sonra açılmışsa o kopya Ankamon'undur ($ankSsh.Kopya).
#   sil   : servis önceden yoktu, kopya Ankamon'un → servis, program, PATH satırı, bu kurulumda oluşan sunucu ayarı/anahtarları ve
#           olay günlüğü kaydı silinir.
#   geri  : servis önceden vardı ama katılım onu eski bulup kendi kopyasına çevirdi (Windows'un OpenSSH özelliği yerinde duruyor) →
#           servis yeniden Windows'un sshd'siyle çalışır; Ankamon'un kopyası ve onun ürettiği ek sunucu anahtarları silinir.
#           Kullanıcının sshd_config'i, sunucu anahtarları ve yetkili anahtarları aynen kalır.
#   uyut  : Windows'un kendi SSH sunucusu vardı ama kapalıydı (Server 2025'te hazır gelir; kayıtta «service» yazmaz), katılım açtı →
#           yine Windows'un sshd'siyle, elle başlatılan ve durmuş hâline döner; Ankamon'un kopyası ve ürettiği dosyalar silinir.
#   kapat : kimin kurduğu bilinmiyor (kayıt yok: 2026-12-13'ten önce eklenmiş istemci) → servis durdurulup kapatılır, program kalır.
# sil, geri ve uyut, Windows'un kendi ssh-agent'ını da (kurulum onu kendi kopyasına çevirir) eski hâline döndürür. Servis bu bağlantıyı
# taşıdığından iş ~60 sn sonra SYSTEM olarak bir kez çalışan zamanlanmış görevle yapılır (betik -EncodedCommand ile görevin içinde).
function AnkSsh-Durum {
  $pf = $(if ($env:ProgramW6432) { $env:ProgramW6432 } else { $env:ProgramFiles })
  $r = @{ Dizin = (Join-Path $pf 'OpenSSH'); Kayit = $false; Onceden = $false; Kopya = $false; Zaman = 0; Windows = (Test-Path -LiteralPath "$env:SystemRoot\System32\OpenSSH\sshd.exe") }
  $f = Join-Path $env:ProgramData 'Ankamon\onceden.txt'
  if (Test-Path -LiteralPath $f) {
    $r.Kayit = $true
    $r.Onceden = (@(Get-Content -LiteralPath $f) -join ' ') -match '\bservice\b'
    $k = (Get-Item -LiteralPath $f -Force).CreationTimeUtc; $r.Zaman = $k.Ticks
    $yol = ('' + (Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Services\sshd' -ErrorAction SilentlyContinue).ImagePath).Trim('"')
    $r.Kopya = $yol -eq (Join-Path $r.Dizin 'sshd.exe') -and (Test-Path -LiteralPath $r.Dizin) -and (Get-Item -LiteralPath $r.Dizin -Force).CreationTimeUtc -ge $k
  }
  $r
}
$ankSshOrtak = @'
$ErrorActionPreference = 'Continue'
$kip = '__KIP__'
Stop-Service -Name sshd -Force -ErrorAction SilentlyContinue
if ($kip -ne 'geri' -and $kip -ne 'uyut') {
  if (Get-Command Remove-NetFirewallRule -ErrorAction SilentlyContinue) {
    Remove-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -ErrorAction SilentlyContinue
  } else {
    & netsh.exe advfirewall firewall delete rule name="OpenSSH Server (sshd)" | Out-Null
  }
}
if ($kip -eq 'kapat') { Set-Service -Name sshd -StartupType Disabled -ErrorAction SilentlyContinue }
'@
$ankSshSil = @'


$d = '__DIZIN__'
$z = New-Object DateTime(__ZAMAN__, [DateTimeKind]::Utc)
$sv = 'HKLM:\SYSTEM\CurrentControlSet\Services'
$win = Test-Path -LiteralPath "$env:SystemRoot\System32\OpenSSH\ssh-agent.exe"
$ajan = ('' + (Get-ItemProperty -LiteralPath "$sv\ssh-agent" -ErrorAction SilentlyContinue).ImagePath) -like "*$d\*"
if ($ajan) { Stop-Service -Name ssh-agent -Force -ErrorAction SilentlyContinue }
Get-Process | Where-Object { $_.Path -like "$d\*" } | Stop-Process -Force -ErrorAction SilentlyContinue
if ($kip -eq 'geri') { & sc.exe config sshd binPath= '%SystemRoot%\System32\OpenSSH\sshd.exe' | Out-Null }
elseif ($kip -eq 'uyut') { & sc.exe config sshd binPath= '%SystemRoot%\System32\OpenSSH\sshd.exe' start= demand | Out-Null } else { & sc.exe delete sshd | Out-Null }
if ($ajan -and $win) {
  $anahtarli = @(Get-ChildItem 'Registry::HKEY_USERS\*\Software\OpenSSH\Agent\Keys\*' -ErrorAction SilentlyContinue).Count
  & sc.exe config ssh-agent binPath= '%SystemRoot%\System32\OpenSSH\ssh-agent.exe' start= $(if ($anahtarli) { 'demand' } else { 'disabled' }) | Out-Null
  & sc.exe privs ssh-agent SeImpersonatePrivilege | Out-Null
} elseif ($ajan) { & sc.exe delete ssh-agent | Out-Null }
if ($win) {
  $y = Get-Item -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WINEVT\Publishers\{c4b57d35-0636-4bc3-a262-370f249f9802}' -ErrorAction SilentlyContinue
  if ($y) { foreach ($n in $y.GetValueNames()) { if (('' + $y.GetValue($n)) -like "$d\*") { Set-ItemProperty -LiteralPath $y.PSPath -Name $n -Value '%windir%\system32\openssh\ssh-agent.exe' -Type ExpandString } } }
  # Kayıt defteri anahtarı: Windows'unki eskidir ve kalır; Ankamon'un kurulumu açtıysa silinir (kayıttan sonra değişmiş, değeri
  # ve alt anahtarı yok). Tarih tek başına yetmez: kurulum Windows'unkine de yazar; onun «Agent» alt anahtarı vardır (Server 2025, 2026-12-25).
  $r = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SOFTWARE\OpenSSH')
  if ($r -and -not $r.ValueCount -and -not $r.SubKeyCount) {
    try {
      $n = Add-Type -PassThru -Namespace Ankamon -Name Kayit -MemberDefinition '[DllImport("advapi32.dll", CharSet = CharSet.Unicode)] public static extern int RegQueryInfoKey(IntPtr k, IntPtr a, IntPtr b, IntPtr c, IntPtr d, IntPtr e, IntPtr f, IntPtr g, IntPtr h, IntPtr i, IntPtr j, out long t);'
      $o = [IntPtr]::Zero; $t = [long]0
      if (-not $n::RegQueryInfoKey($r.Handle.DangerousGetHandle(), $o, $o, $o, $o, $o, $o, $o, $o, $o, $o, [ref]$t) -and [DateTime]::FromFileTimeUtc($t) -ge $z) {
        $r.Close(); Remove-Item -LiteralPath 'HKLM:\SOFTWARE\OpenSSH' -Recurse -Force -ErrorAction SilentlyContinue
      }
    } catch { }
  }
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
# sshd.pid yalnız çalışan servisin numarasıdır, her başlayışta yeniden yazılır: tarihine bakılmaz (saati kurulumdan sonra geri alınan
# cihazda «önceden varmış» görünüp klasörüyle birlikte kalıyordu; Server 2012 R2, 2026-12-25).
Get-ChildItem -LiteralPath $s -Force -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq 'sshd.pid' -or ($_.Name -match '^(sshd_config|ssh_host_.+|logs)$' -and $_.CreationTimeUtc -ge $z) } |
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
$g = Get-Item -LiteralPath $s -Force -ErrorAction SilentlyContinue
if ($g -and $g.CreationTimeUtc -ge $z -and -not @(Get-ChildItem -LiteralPath $s -Force).Count) { Remove-Item -LiteralPath $s -Force -ErrorAction SilentlyContinue }
if ($kip -eq 'geri' -or $kip -eq 'uyut') {
  # Katılım, izin yalnız Windows'un sshd'sine verilmişse programdan bağımsız yapıyor: o hâline döner.
  if (Get-Command Get-NetFirewallRule -ErrorAction SilentlyContinue) {
    Get-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -ErrorAction SilentlyContinue | Get-NetFirewallApplicationFilter | Where-Object { $_.Program -eq 'Any' } |
      Set-NetFirewallApplicationFilter -Program '%SystemRoot%\system32\OpenSSH\sshd.exe' -ErrorAction SilentlyContinue
    # Windows 11 24H2 / Server 2025'ten beri Windows'un kendi izni yalnız özel ağdadır; katılım bütün ağlara açıyor.
    if ($kip -eq 'uyut' -and [int](Get-WmiObject Win32_OperatingSystem).BuildNumber -ge 26100) { Set-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -Profile Private -ErrorAction SilentlyContinue }
  }
  if ($kip -eq 'geri' -and (Get-WmiObject Win32_Service -Filter "Name='sshd'").StartMode -eq 'Auto') { Start-Service -Name sshd -ErrorAction SilentlyContinue }
}
'@
function AnkSsh-Zamanla([string]$Kip, $Durum) {
  $svc = New-Object -ComObject Schedule.Service
  $svc.Connect()
  $task = 'Ankamon kaldirma - yonetim servisi'
  $body = $ankSshOrtak + $(if ($Kip -ne 'kapat') { $ankSshSil }) + "`n& schtasks.exe /Delete /TN `"\$task`" /F | Out-Null`n"
  $body = $body.Replace('__KIP__', $Kip).Replace('__DIZIN__', $Durum.Dizin).Replace('__ZAMAN__', '' + $Durum.Zaman)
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
  $null = $d.Triggers.Create(8)   # cihaz iş bitmeden kapatılırsa sonraki açılışta tamamlanır (görev bitince kendini siler)
  $a = $d.Actions.Create(0)
  $a.Path = 'powershell.exe'
  $a.Arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -EncodedCommand ' +
    [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($body))
  $null = $svc.GetFolder('\').RegisterTaskDefinition($task, $d, 6, $null, $null, 5)
}
