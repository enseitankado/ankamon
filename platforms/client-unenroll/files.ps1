# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# İstemciyi kaldır ▸ Kurulum kayıtları ve yedek dosyaları (Windows): Dosyalar menüsünün cihaza yazdığı betikler
# (%ProgramData%\Ankamon\fs) ve dağıtma/geri alma/toplama geçici dosyaları silinir; %ProgramData%\Ankamon boşaldıysa o da.
$n = 0
$d = Join-Path $env:ProgramData 'Ankamon'
$fs = Join-Path $d 'fs'
if (Test-Path -LiteralPath $fs) { Remove-Item -LiteralPath $fs -Recurse -Force -ErrorAction SilentlyContinue; $n++ }
foreach ($p in @('ankamon-dagit-*', 'ankamon-geri-*', 'ankamon-topla-*')) {
  Get-ChildItem -Path (Join-Path $env:TEMP $p) -Force -ErrorAction SilentlyContinue | ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue; $n++ }
}
# Bileşen sürüm izleri (kullanıcı isteği 2026-12-21; worker executor/components.py).
if (Test-Path -LiteralPath 'HKLM:\SOFTWARE\Ankamon\Bilesenler') { Remove-Item -LiteralPath 'HKLM:\SOFTWARE\Ankamon\Bilesenler' -Recurse -Force -ErrorAction SilentlyContinue; $n++ }
# «Log göndermeyi dene» işleminin Uygulama günlüğüne kaydettiği olay kaynağı.
try { if ([Diagnostics.EventLog]::SourceExists('Ankamon')) { [Diagnostics.EventLog]::DeleteEventSource('Ankamon'); $n++ } } catch { }
if ((Test-Path -LiteralPath $d) -and -not @(Get-ChildItem -LiteralPath $d -Force).Count) { Remove-Item -LiteralPath $d -Force }
if ($n) { 'Dosyalar menüsünün cihazdaki betikleri ve geçici dosyaları silindi.' } else { 'Cihazda silinecek dosya izi yok.' }
exit 0
