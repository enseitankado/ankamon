# SPDX-FileCopyrightText: 2026 Özgür Koca
# SPDX-License-Identifier: AGPL-3.0-or-later

# Disklerin SMART verisini oku (Windows; bkz. action.json — Linux karşılığı run.sh). Cihazdaki bütün disklerin SMART verisini
# smartctl.exe (smartmontools) ile okur. smartmontools kurulu değilse Ankamon'un önbelleğinden (nginx
# http://<Ankamon>/ankamon-smart/windows/smartmontools-setup.exe; Sistem ▸ Zamanlanmış görevler ▸ «SMART aracı önbelleğini güncelle»,
# ayda bir) çekilip SHA-256 özetiyle doğrulanarak sessiz kurulur (NSIS /S). Önceki kurulum Program Files\smartmontools altındaysa ve
# önbellekteki sürümden eskiyse güncellenir; başka yerdeki (kullanıcının kendi) kuruluma dokunulmaz.
# Ortam (worker executor/smart_cache.py): ANKAMON_SMART_SHA256, ANKAMON_SMART_SURUM, ANKAMON_SMART_PORT, ANKAMON_SMART_YOL.
# Çıkış kodu: 0 okundu (sağlıksız disk bulunsa da — sonuç metindedir), 1 araç kurulamadı ya da hiçbir disk okunamadı.
# Not: yerel komutların stderr çıktısı PowerShell 5.1'de 'Stop' tercihiyle hata sayıldığından hata tercihi 'Continue' bırakılır.
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'
if ($PSVersionTable.PSVersion.Major -lt 3) { Write-Output 'PowerShell 3.0+ gerekir (Windows 7: WMF 3.0+).'; exit 1 }

function Find-Smartctl {
    foreach ($d in @($env:ProgramW6432, $env:ProgramFiles, ${env:ProgramFiles(x86)})) {
        if ($d) {
            $p = Join-Path $d 'smartmontools\bin\smartctl.exe'
            if (Test-Path -LiteralPath $p) { return $p }
        }
    }
    $c = Get-Command smartctl.exe -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c) { return $c.Source }
    return $null
}

function Get-SmartctlVersion([string]$exe) {
    $l = ''
    try { $l = (& $exe --version 2>&1 | Select-Object -First 1) } catch { return $null }
    if ("$l" -match 'smartctl\s+(\d+(?:\.\d+)+)') { return [version]$Matches[1] }
    return $null
}

$sc = Find-Smartctl
$kur = $false
if ($sc) {
    $cur = Get-SmartctlVersion $sc
    Write-Output ("smartctl kurulu: $sc" + $(if ($cur) { " (sürüm $cur)" } else { '' }))
    # Yalnız Ankamon'un kurduğu yerdeki (Program Files\smartmontools) kopya önbellekteki sürümle güncel tutulur.
    $ankamonYeri = $false
    foreach ($pf in @($env:ProgramW6432, $env:ProgramFiles, ${env:ProgramFiles(x86)})) {
        if ($pf -and ($sc -like (Join-Path $pf 'smartmontools\*'))) { $ankamonYeri = $true }
    }
    if ($ankamonYeri -and $cur -and $env:ANKAMON_SMART_SURUM -and $env:ANKAMON_SMART_SHA256) {
        try {
            if ($cur -lt [version]$env:ANKAMON_SMART_SURUM) {
                Write-Output "Ankamon önbelleğinde daha yeni sürüm var ($env:ANKAMON_SMART_SURUM); güncelleniyor…"
                $kur = $true
            }
        } catch { }
    }
} else {
    Write-Output 'smartctl (smartmontools) kurulu değil; Ankamon önbelleğinden kuruluyor…'
    $kur = $true
}

if ($kur) {
    $guncelleme = [bool]$sc
    $kurulduMu = $false
    if (-not $env:ANKAMON_SMART_SHA256) {
        Write-Output "Ankamon'un SMART aracı önbelleğinde Windows paketi yok. Sistem ▸ Zamanlanmış görevler ▸ «SMART aracı önbelleğini güncelle» görevini çalıştırın (ankamon hesabı)."
    } else {
        $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
        if (-not $isAdmin) {
            Write-Output 'Kurulum için yönetici yetkisi gerekir (SSH hesabı yönetici olmalı).'
        } else {
            $a = ($env:SSH_CONNECTION -split ' ')[0]
            if ($a -match ':') { $a = "[$a]" }
            $port = if ($env:ANKAMON_SMART_PORT) { $env:ANKAMON_SMART_PORT } else { '80' }
            $yol = if ($env:ANKAMON_SMART_YOL) { $env:ANKAMON_SMART_YOL } else { '/ankamon-smart' }
            $url = "http://${a}:${port}${yol}/windows/smartmontools-setup.exe"
            $d = Join-Path $env:TEMP ('ankamon-smart-' + [guid]::NewGuid().ToString('N'))
            New-Item -ItemType Directory -Force -Path $d | Out-Null
            try {
                $setup = Join-Path $d 'smartmontools-setup.exe'
                $wc = New-Object Net.WebClient
                $wc.Proxy = $null   # Ankamon yerel ağdadır; cihazın vekil sunucusu üzerinden gidilmez
                $wc.DownloadFile($url, $setup)
                $s = (Get-FileHash -Algorithm SHA256 -LiteralPath $setup).Hash.ToLower()
                if ($s -ne $env:ANKAMON_SMART_SHA256.ToLower()) {
                    Write-Output "İndirilen kurulum paketinin SHA-256 özeti Ankamon'un bildirdiğiyle tutmadı; kurulum yapılmadı."
                } else {
                    Write-Output "Kurulum paketi Ankamon önbelleğinden alındı (sürüm $env:ANKAMON_SMART_SURUM); sessiz kuruluyor…"
                    $p = Start-Process -FilePath $setup -ArgumentList '/S' -Wait -PassThru
                    if ($p.ExitCode -ne 0) { Write-Output "Kurulum çıkış kodu: $($p.ExitCode)" } else { $kurulduMu = $true }
                }
            } catch {
                Write-Output ("smartmontools Ankamon'dan indirilemedi ya da kurulamadı ($url): " + $_.Exception.Message)
            } finally { Remove-Item -LiteralPath $d -Recurse -Force -ErrorAction SilentlyContinue }
        }
    }
    $yeni = Find-Smartctl
    if ($yeni) {
        $sc = $yeni
        if ($kurulduMu) { Write-Output ("smartctl " + $(if ($guncelleme) { 'güncellendi' } else { 'kuruldu' }) + ": $sc (sürüm $(Get-SmartctlVersion $sc))") }
    } elseif (-not $sc) {
        Write-Output 'HATA: smartmontools kurulamadı.'
        exit 1
    } else {
        Write-Output 'Güncelleme yapılamadı; kurulu sürümle devam ediliyor.'
    }
}
Write-Output ''

# Disk listesi: "/dev/sda -d ata # /dev/sda, ATA device" — yorumdan önceki kısım smartctl'ye aynen verilecek bağımsız değişkenlerdir.
$scan = @(& $sc --scan 2>$null | ForEach-Object { ("$_" -replace '#.*$', '').Trim() } | Where-Object { $_ })
if ($scan.Count -eq 0) {
    Write-Output 'SMART okunabilen disk bulunamadı (sanal makine ya da SMART sunmayan disk olabilir).'
    exit 0
}

$ozet = @()
$okunan = 0
foreach ($satir in $scan) {
    $parts = @($satir -split '\s+')
    $dev = $parts[0]
    $rest = @()
    if ($parts.Count -gt 1) { $rest = @($parts[1..($parts.Count - 1)]) }
    $out = @(& $sc -i -H -A @rest $dev 2>&1 | ForEach-Object { "$_" })
    $rc = $LASTEXITCODE
    Write-Output ("══════ $dev " + $(if ($rest.Count) { '(' + ($rest -join ' ') + ') ' } else { '' }) + '══════')
    $out | Where-Object { $_ -notmatch '^(smartctl \d|Copyright \(C\))' -and $_.Trim() -ne '' } |
        ForEach-Object { $_ -replace '^=== START OF (.*) ===$', '-- $1 --' }
    Write-Output ''
    # smartctl çıkış kodu bit maskesidir: bit0 komut satırı, bit1 aygıt açılamadı → okunamadı.
    if (($rc -band 3) -ne 0) {
        $ozet += ('{0,-12} {1,-30} {2,-11} {3,-8} {4,-10} {5}' -f $dev, '-', 'OKUNAMADI', '-', '-', '⚠ aygıt açılamadı ya da SMART sunmuyor')
        continue
    }
    $okunan++
    $text = $out -join "`n"
    $model = '-'; $saglik = 'bilinmiyor'; $sicak = '-'; $saat = '-'
    if ($text -match '(?m)^(?:Device Model|Model Number|Product):\s*(.+?)\s*$') { $model = $Matches[1] }
    if ($text -match '(?m)(?:overall-health self-assessment test result|SMART Health Status):\s*(\S+)') { $saglik = $Matches[1] }
    if ($text -match '(?m)^\s*(?:194|190)\s+\S+\s+(?:\S+\s+){7}(\d+)') { $sicak = $Matches[1] + ' °C' }
    elseif ($text -match '(?m)^Temperature:\s+(\d+)') { $sicak = $Matches[1] + ' °C' }
    elseif ($text -match '(?m)^Current Drive Temperature:\s+(\d+)') { $sicak = $Matches[1] + ' °C' }
    if ($text -match '(?m)^\s*9\s+Power_On_Hours\s+(?:\S+\s+){7}(\d+)') { $saat = $Matches[1] + ' sa' }
    elseif ($text -match '(?m)^Power On Hours:\s+([\d,\.]+)') { $saat = ($Matches[1] -replace '[,\.]', '') + ' sa' }
    $uyari = ''
    if (($rc -band 8) -ne 0 -or $saglik -match '(?i)fail') { $uyari = '⚠ DİSK ARIZALI (SMART sağlık testi başarısız)' }
    elseif (($rc -band 16) -ne 0) { $uyari = '⚠ bir öznitelik eşiğin altında' }
    elseif (($rc -band 32) -ne 0) { $uyari = '⚠ bir öznitelik geçmişte eşiğin altına düşmüş' }
    elseif (($rc -band 64) -ne 0) { $uyari = '⚠ aygıt hata günlüğünde kayıt var' }
    elseif (($rc -band 128) -ne 0) { $uyari = '⚠ kendi kendine sınama günlüğünde hata var' }
    $ozet += ('{0,-12} {1,-30} {2,-11} {3,-8} {4,-10} {5}' -f $dev, $model.Substring(0, [Math]::Min(30, $model.Length)), $saglik, $sicak, $saat, $uyari)
}

Write-Output '══════ ÖZET ══════'
Write-Output ('{0,-12} {1,-30} {2,-11} {3,-8} {4,-10} {5}' -f 'DİSK', 'MODEL', 'SAĞLIK', 'SICAKLIK', 'ÇALIŞMA', 'UYARI')
$ozet | ForEach-Object { Write-Output $_ }
Write-Output "$okunan/$($scan.Count) disk okundu."
if ($okunan -gt 0) { exit 0 } else { exit 1 }
