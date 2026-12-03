# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# Windows ekran istemcisi (kullanıcı isteği 2026-12-03): TightVNC hizmetini yalnız 127.0.0.1'de, kimlik doğrulamasız
# (loopback) kurar/yapılandırır. Erişim yalnız Ankamon'un SSH tüneli üzerindendir; ağa açık VNC portu YOKTUR
# (LoopbackOnly=1 + AllowLoopback=1). Linux karşılığı run.sh (x11vnc). Ekran köprüsü tvnserver'ı 5900'de bekler
# (bkz. worker/ankamon/screen/remote.py WIN_VNC_PORT). Kurulum: önce winget, yoksa resmi MSI (sessiz) — URL/SHA
# ortam değişkeniyle (TIGHTVNC_URL / TIGHTVNC_SHA256) sabitlenebilir.

$ErrorActionPreference = 'Stop'

function Set-TightVncConfig {
    # Kimlik doğrulamasız + yalnız loopback: erişim SSH tüneliyle sınırlı olduğundan VNC parolası gerekmez (Linux -nopw gibi).
    foreach ($base in @('HKLM:\SOFTWARE\TightVNC\Server', 'HKLM:\SOFTWARE\WOW6432Node\TightVNC\Server')) {
        if (Test-Path $base) {
            New-ItemProperty -Path $base -Name 'UseVncAuthentication'     -Value 0    -PropertyType DWord -Force | Out-Null
            New-ItemProperty -Path $base -Name 'UseControlAuthentication' -Value 0    -PropertyType DWord -Force | Out-Null
            New-ItemProperty -Path $base -Name 'AllowLoopback'            -Value 1    -PropertyType DWord -Force | Out-Null
            New-ItemProperty -Path $base -Name 'LoopbackOnly'             -Value 1    -PropertyType DWord -Force | Out-Null
            New-ItemProperty -Path $base -Name 'RfbPort'                  -Value 5900 -PropertyType DWord -Force | Out-Null
        }
    }
}

$svc = Get-Service -Name 'tvnserver' -ErrorAction SilentlyContinue
if ($svc) {
    Write-Output 'TightVNC zaten kurulu; yapılandırma güncelleniyor (yalnız loopback, kimlik doğrulamasız).'
    Set-TightVncConfig
    try { Restart-Service -Name 'tvnserver' -Force -ErrorAction Stop } catch { Start-Service -Name 'tvnserver' -ErrorAction SilentlyContinue }
    Write-Output 'TightVNC ekran istemcisi hazır (127.0.0.1:5900).'
    return
}

$installed = $false

# 1) winget (Windows 10/11): sessiz kurulum.
$winget = Get-Command winget -ErrorAction SilentlyContinue
if ($winget) {
    try {
        Write-Output 'TightVNC winget ile kuruluyor…'
        & winget install --id GlavSoft.TightVNC --silent --accept-source-agreements --accept-package-agreements --disable-interactivity | Out-Null
        if (Get-Service -Name 'tvnserver' -ErrorAction SilentlyContinue) { $installed = $true }
    } catch {
        Write-Output "winget başarısız: $($_.Exception.Message)"
    }
}

# 2) Resmi MSI (winget yoksa / başarısızsa; Win7 dahil). URL/SHA ortam değişkeniyle sabitlenebilir.
if (-not $installed) {
    $url = if ($env:TIGHTVNC_URL) { $env:TIGHTVNC_URL }
           elseif ([Environment]::Is64BitOperatingSystem) { 'https://www.tightvnc.com/download/2.8.84/tightvnc-2.8.84-gpl-setup-64bit.msi' }
           else { 'https://www.tightvnc.com/download/2.8.84/tightvnc-2.8.84-gpl-setup-32bit.msi' }
    $msi = Join-Path $env:TEMP 'ankamon-tightvnc.msi'
    Write-Output "TightVNC MSI indiriliyor: $url"
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    try {
        (New-Object Net.WebClient).DownloadFile($url, $msi)
    } catch {
        Invoke-WebRequest -Uri $url -OutFile $msi -UseBasicParsing
    }
    if ($env:TIGHTVNC_SHA256) {
        $have = (Get-FileHash -Path $msi -Algorithm SHA256).Hash
        if ($have -ne $env:TIGHTVNC_SHA256) {
            Remove-Item $msi -Force -ErrorAction SilentlyContinue
            throw "TightVNC MSI SHA256 uyuşmadı (beklenen $($env:TIGHTVNC_SHA256), gelen $have) — kurulum iptal edildi."
        }
    }
    # Sessiz kurulum + MSI özellikleriyle loopback/no-auth yapılandırması (TightVNC belgeli SET_/VALUE_OF_ özellikleri).
    $args = @('/i', "`"$msi`"", '/quiet', '/norestart', 'ADDLOCAL=Server',
        'SERVER_REGISTER_AS_SERVICE=1', 'SERVER_ADD_FIREWALL_EXCEPTION=0',
        'SET_USEVNCAUTHENTICATION=1', 'VALUE_OF_USEVNCAUTHENTICATION=0',
        'SET_USECONTROLAUTHENTICATION=1', 'VALUE_OF_USECONTROLAUTHENTICATION=0',
        'SET_ALLOWLOOPBACK=1', 'VALUE_OF_ALLOWLOOPBACK=1',
        'SET_LOOPBACKONLY=1', 'VALUE_OF_LOOPBACKONLY=1')
    Write-Output 'TightVNC sessizce kuruluyor (yalnız loopback, kimlik doğrulamasız)…'
    $p = Start-Process -FilePath 'msiexec.exe' -ArgumentList $args -Wait -PassThru
    Remove-Item $msi -Force -ErrorAction SilentlyContinue
    if ($p.ExitCode -ne 0) { throw "msiexec başarısız (çıkış $($p.ExitCode))." }
    $installed = $true
}

# Yapılandırmayı pekiştir (winget yolu MSI özelliklerini uygulamaz) + hizmeti başlat.
Set-TightVncConfig
try { Restart-Service -Name 'tvnserver' -Force -ErrorAction Stop } catch { Start-Service -Name 'tvnserver' -ErrorAction SilentlyContinue }

if (Get-Service -Name 'tvnserver' -ErrorAction SilentlyContinue) {
    Write-Output 'TightVNC ekran istemcisi kuruldu ve çalışıyor (127.0.0.1:5900, yalnız SSH tüneli).'
} else {
    throw 'TightVNC kuruldu ama tvnserver hizmeti bulunamadı/başlamadı.'
}
