# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# İstemci devralma (Windows; kullanıcı kararı 2026-12-27): kurallar ve çıktı devral.sh ile aynı. «devral» kipinde ayrıca önceki
# Ankamon'un yerel CA'sı (ANKAMON_CA_THUMBPRINT dışındaki Ankamon CA'ları) çıkarılır ve sshd_config'e katılımın yazdığı muafiyet
# listesinde yalnız bu Ankamon'un adresi kalır. Log istemcisinin hedefini katılım betiği zaten değiştirmiştir. PowerShell 2.0 uyumlu.
$b = @(("" + $env:ANKAMON_PUBKEY) -split '\s+')[1]
if (-not $b) { [Console]::Error.WriteLine("Ankamon'un anahtarı bilinmiyor."); exit 2 }
$al = $env:ANKAMON_KIP -eq 'devral'
function Baska-A($s) {
  $m = [regex]::Match("$s", '^(?!\s*#)(?:.*\s)?(?:ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp\d+)\s+(\S+)\s+(ankamon(?::[A-Za-z0-9._-]+:[0-9a-f]{8})?)\s*$')
  if ($m.Success -and $m.Groups[1].Value -cne $b) { $m.Groups[2].Value }
}
$n = 0
$dosyalar = @("$env:ProgramData\ssh\administrators_authorized_keys") +
  @(Get-ChildItem "$env:SystemDrive\Users" -Force -ErrorAction SilentlyContinue | Where-Object { $_.PSIsContainer } | ForEach-Object { Join-Path $_.FullName '.ssh\authorized_keys' })
foreach ($f in $dosyalar) {
  if (-not (Test-Path -LiteralPath $f)) { continue }
  $l = @(Get-Content -LiteralPath $f)
  $kalan = @(); $var = 0
  foreach ($s in $l) { $x = Baska-A $s; if ($x) { "BASKA=$x"; $var++ } else { $kalan += $s } }
  # Dosya yerinde yazılır: izinleri korunur.
  if ($al -and $var) { try { [IO.File]::WriteAllLines($f, [string[]]$kalan); $n += $var } catch { [Console]::Error.WriteLine("Anahtar dosyası yazılamadı: $f"); exit 1 } }
}
"SILINDI=$n"
if ($al) {
  $t = "$env:ANKAMON_CA_THUMBPRINT"
  if ($t) {
    try {
      $d = New-Object Security.Cryptography.X509Certificates.X509Store 'Root', 'LocalMachine'
      $d.Open('ReadWrite')
      foreach ($c in @($d.Certificates)) { if ($c.Subject -like '*CN=Ankamon Yerel CA*' -and $c.Subject -like '*O=Ankamon*' -and $c.Thumbprint -ne $t) { $d.Remove($c) } }
      $d.Close()
    } catch { }
  }
  $c = "$env:ProgramData\ssh\sshd_config"
  if ($env:ANKAMON_IP -and (Test-Path -LiteralPath $c)) {
    $e = [Text.Encoding]::GetEncoding(28591)
    $o = [IO.File]::ReadAllText($c, $e)
    $y = $o -replace '(?m)^(# Ankamon: yoklamalari engellenmesin\r?\nPerSourcePenaltyExemptList )[^\r\n]*', "`${1}$env:ANKAMON_IP"
    if ($y -cne $o) { [IO.File]::WriteAllText($c, $y, $e) }
  }
}
foreach ($k in @(Get-ChildItem "$env:ProgramData\Ankamon\kilitli-hesaplar" -ErrorAction SilentlyContinue)) { "KILIT=hesap $($k.Name)" }
'BITTI'
exit 0
