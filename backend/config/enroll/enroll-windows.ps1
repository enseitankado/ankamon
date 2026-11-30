# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# Ankamon'a katılım betiği (Windows) — Ankamon sunucusu üretir (backend Api/EnrollApi.php), süreli kodla verilir; komut
# betiğin SHA-256'sını denetler. Yaptıkları: OpenSSH sunucusunu kurar; yerel __ANKAMON_SSH_USER__ yönetici hesabını (yoksa
# bu bilgisayarda üretilen rastgele parolayla) açar ve Ankamon'un AÇIK anahtarını ekler (betikte gizli bilgi yoktur);
# 22/tcp'yi açar; cihazı bildirir (yönetici onaylar). Kod geçerlilik sonu: __ANKAMON_EXPIRES__
$AnkamonUrl = '__ANKAMON_URL__'
$SshUser = '__ANKAMON_SSH_USER__'
$PubKey = '__ANKAMON_PUBKEY__'
$ErrorActionPreference = 'Stop'

function Step($t) { Write-Host "`n> $t" -ForegroundColor Cyan }
function Ok($t) { Write-Host "  + $t" -ForegroundColor Green }
function Warn($t) { Write-Host "  ! $t" -ForegroundColor Yellow }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
  Write-Host "Yonetici yetkisi gerekiyor: PowerShell'i 'Yonetici olarak calistir' ile acip komutu yeniden yapistirin." -ForegroundColor Yellow
  return
}

Write-Host "Ankamon'a katilim - $env:COMPUTERNAME"
try {
  Step "1/4 OpenSSH sunucusu"
  $cap = Get-WindowsCapability -Online | Where-Object Name -like 'OpenSSH.Server*' | Select-Object -First 1
  if ($cap -and $cap.State -ne 'Installed') { Add-WindowsCapability -Online -Name $cap.Name | Out-Null; Ok "kuruldu" } else { Ok "zaten kurulu" }
  Set-Service -Name sshd -StartupType Automatic
  Start-Service sshd
  Ok "sshd calisiyor, acilista baslar"

  Step "2/4 $SshUser hesabi"
  if (-not (Get-LocalUser -Name $SshUser -ErrorAction SilentlyContinue)) {
    $b = New-Object byte[] 24
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
    $pw = ConvertTo-SecureString ([Convert]::ToBase64String($b) + 'aA1!') -AsPlainText -Force
    New-LocalUser -Name $SshUser -Password $pw -PasswordNeverExpires -Description 'Ankamon yonetim hesabi' | Out-Null
    Ok "hesap acildi (rastgele parola)"
  } else { Ok "hesap var (parolaya dokunulmadi)" }
  $grp = (Get-LocalGroup -SID 'S-1-5-32-544').Name
  if (-not (Get-LocalGroupMember -Group $grp -Member $SshUser -ErrorAction SilentlyContinue)) { Add-LocalGroupMember -Group $grp -Member $SshUser }
  Ok "$grp grubunda"
  # Yoneticilerin anahtarlari bu dosyadan okunur; izinleri yalniz SYSTEM ve Yoneticiler olmali (yoksa sshd yok sayar).
  $ak = "$env:ProgramData\ssh\administrators_authorized_keys"
  $old = @(if (Test-Path $ak) { Get-Content $ak })
  if ($old -notcontains $PubKey) { [IO.File]::WriteAllLines($ak, [string[]]($old + $PubKey)) }
  icacls $ak /inheritance:r /grant '*S-1-5-32-544:F' /grant '*S-1-5-18:F' | Out-Null
  Ok "Ankamon'un anahtari eklendi"

  Step "3/4 Guvenlik duvari"
  if (-not (Get-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -DisplayName 'OpenSSH Server (sshd)' -Enabled True -Direction Inbound -Protocol TCP -Action Allow -LocalPort 22 | Out-Null
  } else { Enable-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' }
  Ok "22/tcp acik"

  Step "4/4 Ankamon'a bildirim"
  $macs = (Get-NetAdapter -Physical | ForEach-Object {
    $k = if ($_.PhysicalMediaType -match '802\.11' -or $_.InterfaceDescription -match 'Wireless|Wi-?Fi|WLAN') { 'w' } else { 'e' }
    "$($_.Name -replace '[=,]', '_')=$($_.MacAddress -replace '-', ':')=$k"
  }) -join ','
  $os = (Get-CimInstance Win32_OperatingSystem).Caption
  $keys = ((Get-ChildItem "$env:ProgramData\ssh\ssh_host_*_key.pub" | ForEach-Object { (Get-Content $_.FullName -Raw).Trim() }) -join "`n").Trim()
  # $ankamonGizli: yalniz komut satirinda duran deger; bildirim onunla imzalanir (duz HTTP'de degistirilemesin).
  $h = New-Object Security.Cryptography.HMACSHA256 (,[Text.Encoding]::UTF8.GetBytes($ankamonGizli))
  $sig = -join ($h.ComputeHash([Text.Encoding]::UTF8.GetBytes("$env:COMPUTERNAME`n$os`n$macs`n$keys")) | ForEach-Object { $_.ToString('x2') })
  $res = Invoke-RestMethod -Method Post -Uri "$AnkamonUrl/done" -Body @{ hostname = $env:COMPUTERNAME; os = $os; family = 'windows'; macs = $macs; hostkeys = $keys; sig = $sig }
  Ok $res
  Write-Host "`nBitti. Yonetici Ankamon'da onaylayinca bu bilgisayar yonetilebilir." -ForegroundColor Green
} catch {
  Write-Host "`nHata: $($_.Exception.Message)" -ForegroundColor Red
}
