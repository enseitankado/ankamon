# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# İstemciyi kaldır ▸ Ankamon'un bağlantı anahtarı (Windows; son adım). Ankamon'un açık anahtarı (ANKAMON_PUBKEY) yöneticilerin
# anahtar dosyasından (%ProgramData%\ssh\administrators_authorized_keys — katılım betiği yazar) ve hesapların
# .ssh\authorized_keys dosyalarından silinir; anahtar gövdesiyle eşleşir. Dosya yerinde yeniden yazılır: izinleri (yalnız SYSTEM
# ve Yöneticiler — yoksa yönetim servisi dosyayı yok sayar) korunur. Bu bağlantı zaten açık: anahtar silinse de iş biter.
$blob = @(("" + $env:ANKAMON_PUBKEY) -split '\s+' | Where-Object { $_ -clike 'AAAA*' })[0]
if (-not $blob) { [Console]::Error.WriteLine("Ankamon'un anahtarı bilinmiyor; anahtar kaldırılamadı."); exit 2 }
$files = @("$env:ProgramData\ssh\administrators_authorized_keys") +
  @(Get-ChildItem "$env:SystemDrive\Users" -Force -ErrorAction SilentlyContinue | Where-Object { $_.PSIsContainer } | ForEach-Object { Join-Path $_.FullName '.ssh\authorized_keys' })
$n = 0
foreach ($f in $files) {
  if (-not (Test-Path -LiteralPath $f)) { continue }
  $old = @(Get-Content -LiteralPath $f)
  $new = @($old | Where-Object { -not ((("" + $_) -split '\s+') -ccontains $blob) })
  if ($new.Count -ne $old.Count) { [IO.File]::WriteAllLines($f, [string[]]$new); $n++ }
}
# Yalnız Ankamon'un anahtarı için açılmış yönetici anahtar dosyası boş kaldıysa silinir.
$f = "$env:ProgramData\ssh\administrators_authorized_keys"
if ((Test-Path -LiteralPath $f) -and -not ("" + [IO.File]::ReadAllText($f)).Trim()) { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue }
# Katılımın yönetim servisi ayarına eklediği muafiyet (enroll-windows.ps1 Add-AnkamonPenaltyExempt): satırları silinir, dosyanın
# gerisi olduğu gibi kalır. Servis yeniden başlatılmaz (bu bağlantı açık); sonraki başlayışta geçerli olur.
$cfg = "$env:ProgramData\ssh\sshd_config"
if (Test-Path -LiteralPath $cfg) {
  $enc = [Text.Encoding]::GetEncoding(28591)
  $old = [IO.File]::ReadAllText($cfg, $enc)
  # Cihazı başka bir Ankamon da yönetiyorsa listeden yalnız bu Ankamon'un adresi çıkar.
  if ($env:ANKAMON_ORTAK -and $env:ANKAMON_IP) { $old = $old -replace "(?m)^(PerSourcePenaltyExemptList [^\r\n]*),$([regex]::Escape($env:ANKAMON_IP))(?=[,\s])", '$1' -replace "(?m)^(PerSourcePenaltyExemptList )$([regex]::Escape($env:ANKAMON_IP)),", '$1'; [IO.File]::WriteAllText($cfg, $old, $enc) }
  $new = $old
  if (-not $env:ANKAMON_ORTAK) { $new = $old -replace '(?m)^# Ankamon: yoklamalari engellenmesin\r?\nPerSourcePenaltyExemptList [^\r\n]*\r?\n', '' }
  if ($new -cne $old) { [IO.File]::WriteAllText($cfg, $new, $enc) }
}
# Ortak yönetimde OpenSSH ve «önceden vardı» kaydı öteki Ankamon için kalır.
if ($env:ANKAMON_ORTAK) { "Ankamon'un bağlantı anahtarı silindi."; exit 0 }
# Kullanıcının OpenSSH'ını katılım kendi kopyasına çevirdiyse eski hâline döner (ortak/openssh.ps1 «geri»; bağlantı kapandıktan sonra).
$s = AnkSsh-Durum
if ($s.Onceden -and $s.Kopya -and $s.Windows) {
  AnkSsh-Zamanla 'geri' $s
  "Cihazın kendi OpenSSH'ı yaklaşık bir dakika sonra katılımdan önceki hâline dönecek; Ankamon'un kopyası silinecek."
}
# Katılımın «cihazda önceden ne vardı» kaydı: öteki maddeler bitti, artık gerekmez.
$d = Join-Path $env:ProgramData 'Ankamon'
Remove-Item -LiteralPath (Join-Path $d 'onceden.txt') -Force -ErrorAction SilentlyContinue
if ((Test-Path -LiteralPath $d) -and -not @(Get-ChildItem -LiteralPath $d -Force).Count) { Remove-Item -LiteralPath $d -Force -ErrorAction SilentlyContinue }
if ($n) { "Ankamon'un bağlantı anahtarı $n anahtar dosyasından silindi." } else { "Cihazda Ankamon'un bağlantı anahtarı yok." }
exit 0
