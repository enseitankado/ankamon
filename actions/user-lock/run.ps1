# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# Windows: hesap devre dışı (net user /active:no — parola, PIN/Hello dahil bütün girişler kapanır). Önceki durum
# ProgramData\Ankamon\kilitli-hesaplar\<ad> kaydında (bkz. run.sh). Korunan: RID<1000, bağlanılan hesap.
$ProgressPreference = 'SilentlyContinue'
$K = "$env:ProgramData\Ankamon\kilitli-hesaplar"
$null = New-Item -ItemType Directory -Force $K
$h = 0; $n = 0; $y = 0
$q = @(quser 2>$null | Select-Object -Skip 1 | ForEach-Object { , ($_.Substring(1).Trim() -split '\s+') })
foreach ($u in ($env:KULLANICILAR -split '[\s,]+' | Where-Object { $_ })) {
  $l = Get-LocalUser -Name $u -ErrorAction SilentlyContinue
  if (-not $l) { "– ${u}: bu cihazda yok, atlandı"; $y++; continue }
  $u = $l.Name
  if ([int]($l.SID.Value -split '-')[-1] -lt 1000 -or $u -eq $env:USERNAME -or $u -in 'root', 'etapadmin') {
    "✗ ${u}: korunan hesap, kilitlenmez"; $h++; continue
  }
  $f = Join-Path $K $u
  if ((Test-Path $f) -and (Get-Content -Raw $f) -match [regex]::Escape($l.SID.Value)) {
    "= ${u}: zaten kilitli"
  } else {
    "tarih=$(Get-Date -Format o)`r`nsid=$($l.SID.Value)`r`netkin=$([int]$l.Enabled)" | Set-Content -Encoding UTF8 $f
    $o = net user $u /active:no 2>&1
    if ($LASTEXITCODE) { Remove-Item $f; "✗ ${u}: kilitlenemedi — $o"; $h++; continue }
    "✓ $u kilitlendi (parola, PIN ve diğer girişlerle oturum açamaz)"
  }
  $n++
  $s = @($q | Where-Object { $_[0] -eq $u } | ForEach-Object { $_ | Where-Object { $_ -match '^\d+$' } | Select-Object -First 1 })
  if (-not $s) { continue }
  if ($env:OTURUM -eq 'kapat') {
    foreach ($i in $s) { logoff $i 2>$null }
    "  ${u}: açık oturumu kapatıldı"
  } else { "  ${u}: açık oturumu sürüyor (kapatılmadı); oturum kapanınca yeniden açamaz" }
}
""
"Özet: $n kilitli, $y bu cihazda yoktu, $h kilitlenemedi."
if ($h) { exit 1 }
exit 0
