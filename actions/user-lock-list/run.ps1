# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# Windows: run.sh ile aynı satır biçimi. dis = Ankamon dışında devre dışı bırakılmış hesap.
$ProgressPreference = 'SilentlyContinue'
$K = "$env:ProgramData\Ankamon\kilitli-hesaplar"
$o = @(quser 2>$null | Select-Object -Skip 1 | ForEach-Object { ($_.Substring(1).Trim() -split '\s+')[0] })
$rows = @(Get-LocalUser | Where-Object { [int]($_.SID.Value -split '-')[-1] -ge 1000 -and $_.Name -ne $env:USERNAME } | ForEach-Object {
  $f = Join-Path $K $_.Name; $d = 'acik'; $t = ''
  if (Test-Path $f) {
    $r = ConvertFrom-StringData (Get-Content -Raw $f)
    if ($r.sid -eq $_.SID.Value) { $d = 'kilitli'; $t = $r.tarih }
  }
  if ($d -eq 'acik' -and -not $_.Enabled) { $d = 'dis' }
  [pscustomobject]@{ s = [int]($d -ne 'acik'); a = $_.Name
    l = "@hesap`t$($_.Name)`t$($_.FullName)`t$d`t$t`t$([int]($o -contains $_.Name))" }
})
$rows | Sort-Object s, a | ForEach-Object { $_.l }
"@son $($rows.Count)"
exit 0
