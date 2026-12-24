# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# İstemciyi kaldır ▸ Ankamon'un bağlantı anahtarı (Windows; son adım). Ankamon'un açık anahtarı (ANKAMON_PUBKEY) yöneticilerin
# anahtar dosyasından (%ProgramData%\ssh\administrators_authorized_keys — katılım betiği yazar) ve hesapların
# .ssh\authorized_keys dosyalarından silinir; anahtar gövdesiyle eşleşir. Dosya yerinde yeniden yazılır: izinleri (yalnız SYSTEM
# ve Yöneticiler — yoksa yönetim servisi dosyayı yok sayar) korunur. Bu bağlantı zaten açık: anahtar silinse de iş biter.
$blob = @(("" + $env:ANKAMON_PUBKEY) -split '\s+' | Where-Object { $_ -clike 'AAAA*' })[0]
if (-not $blob) { [Console]::Error.WriteLine("Ankamon'un anahtarı bilinmiyor; anahtar kaldırılamadı."); exit 2 }
$files = @("$env:ProgramData\ssh\administrators_authorized_keys") +
  @(Get-ChildItem "$env:SystemDrive\Users" -Directory -Force -ErrorAction SilentlyContinue | ForEach-Object { Join-Path $_.FullName '.ssh\authorized_keys' })
$n = 0
foreach ($f in $files) {
  if (-not (Test-Path -LiteralPath $f)) { continue }
  $old = @(Get-Content -LiteralPath $f)
  $new = @($old | Where-Object { -not ((("" + $_) -split '\s+') -ccontains $blob) })
  if ($new.Count -ne $old.Count) { [IO.File]::WriteAllLines($f, [string[]]$new); $n++ }
}
# Katılımın yönetim servisi ayarına eklediği muafiyet (enroll-windows.ps1 Add-AnkamonPenaltyExempt): satırları silinir, dosyanın
# gerisi olduğu gibi kalır. Servis yeniden başlatılmaz (bu bağlantı açık); sonraki başlayışta geçerli olur.
$cfg = "$env:ProgramData\ssh\sshd_config"
if (Test-Path -LiteralPath $cfg) {
  $enc = [Text.Encoding]::GetEncoding(28591)
  $old = [IO.File]::ReadAllText($cfg, $enc)
  $new = $old -replace '(?m)^# Ankamon: yoklamalari engellenmesin\r?\nPerSourcePenaltyExemptList [^\r\n]*\r?\n', ''
  if ($new -cne $old) { [IO.File]::WriteAllText($cfg, $new, $enc) }
}
if ($n) { "Ankamon'un bağlantı anahtarı $n anahtar dosyasından silindi." } else { "Cihazda Ankamon'un bağlantı anahtarı yok." }
