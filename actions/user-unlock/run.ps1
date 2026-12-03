# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# Windows: Ankamon'un kilitlediği hesabı kilitten önceki durumuna getirir (kilitten önce etkinse net user /active:yes).
$ProgressPreference = 'SilentlyContinue'
$K = "$env:ProgramData\Ankamon\kilitli-hesaplar"
$h = 0; $n = 0; $y = 0
foreach ($u in ($env:KULLANICILAR -split '[\s,]+' | Where-Object { $_ })) {
  $f = Join-Path $K $u
  if (-not (Test-Path $f)) { "– ${u}: Ankamon'un kilitlediği bir hesap değil (kilit kaydı yok), dokunulmadı"; $y++; continue }
  $r = ConvertFrom-StringData (Get-Content -Raw $f)
  $l = Get-LocalUser -Name $u -ErrorAction SilentlyContinue
  if (-not $l -or $l.SID.Value -ne $r.sid) {
    Remove-Item $f; "– ${u}: hesap artık yok ya da yeniden açılmış, eski kilit kaydı silindi"; $y++; continue
  }
  $not = ''
  if ($r.etkin -eq '1') {
    $o = net user $l.Name /active:yes 2>&1
    if ($LASTEXITCODE) { "✗ ${u}: kilidi açılamadı — $o"; $h++; continue }
  } else { $not = ' (kilitten önce de devre dışıydı, öyle bırakıldı)' }
  Remove-Item $f
  "✓ $($l.Name) kilidi açıldı$not"
  $n++
}
""
"Özet: $n açıldı, $y atlandı, $h açılamadı."
if ($h) { exit 1 }
exit 0
