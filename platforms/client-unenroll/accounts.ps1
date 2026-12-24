# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# İstemciyi kaldır ▸ Ankamon'un kilitlediği hesaplar (Windows): hazırlık. Kayıt dizinindeki hesaplar (satır sonuyla ayrılır:
# adda boşluk olabilir) Windows eklentisinin user-unlock betiğine verilir; o betik bunun ARKASINA eklenir (items.json "action").
$k = Join-Path $env:ProgramData 'Ankamon\kilitli-hesaplar'
$adlar = @(Get-ChildItem -LiteralPath $k -ErrorAction SilentlyContinue | Where-Object { -not $_.PSIsContainer } | ForEach-Object { $_.Name })
if (-not $adlar.Count) {
  Remove-Item -LiteralPath $k -Force -ErrorAction SilentlyContinue
  "Ankamon'un kilitlediği hesap yok."
  exit 0
}
$env:KULLANICILAR = $adlar -join "`n"
