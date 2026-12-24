# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# İstemciyi kaldır ▸ Uzaktan yönetim servisi (Windows; son adımlardan, bağlantı anahtarından önce). Güvenlik duvarı iznini yerinde
# tutan görev (\Ankamon\Ankamon SSH izni hazir tutma — izni saatte bir geri eklerdi) hemen silinir. Servisi Ankamon kurduysa program da
# silinir, önceden varsa dokunulmaz, bilinmiyorsa yalnız kapatılır: karar ve iş ortak/openssh.ps1'de (bu betiğin önüne eklenir).
$svc = New-Object -ComObject Schedule.Service
$svc.Connect()
try { $svc.GetFolder('\Ankamon').DeleteTask('Ankamon SSH izni hazir tutma', 0) } catch {}
if (-not (Get-Service -Name sshd -ErrorAction SilentlyContinue)) { 'Cihazda yönetim servisi yok.'; exit 0 }
$s = AnkSsh-Durum
if ($s.Onceden) {
  "Yönetim servisi (OpenSSH) Ankamon'dan önce de vardı; ona ve yetkilendirmelerine dokunulmadı (yalnız Ankamon'un anahtarı silinir)."
} elseif ($s.Kayit -and $s.Windows) {
  AnkSsh-Zamanla 'uyut' $s
  "Windows'un kendi SSH sunucusu, bu bağlantı kapandıktan yaklaşık bir dakika sonra Ankamon'dan önceki kapalı hâline dönecek; Ankamon'un OpenSSH kopyası silinecek."
} elseif ($s.Kopya) {
  AnkSsh-Zamanla 'sil' $s
  "Ankamon'un kurduğu OpenSSH, bu bağlantı kapandıktan yaklaşık bir dakika sonra programıyla birlikte silinecek; güvenlik duvarı izni de kaldırılacak."
} else {
  AnkSsh-Zamanla 'kapat' $s
  "Yönetim servisi bu bağlantı kapandıktan yaklaşık bir dakika sonra durdurulup kapatılacak, güvenlik duvarı izni silinecek. OpenSSH programını kimin kurduğu bu cihazda kayıtlı değil; program silinmedi."
}
exit 0
