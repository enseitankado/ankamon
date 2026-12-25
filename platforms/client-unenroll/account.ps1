# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# İstemciyi kaldır ▸ Ankamon yönetim hesabı (Windows; son adımlardan, bağlantı anahtarından önce). Katılım betiğinin
# (New-AnkamonLocalUser) açtığı yerel yönetici hesabı — adı ANKAMON_USER, açıklaması tam 'Ankamon yonetim hesabi' — ve profili
# silinir. Ankamon bu hesapla bağlı olduğundan iş bağlantı kapandıktan sonra yapılır: SYSTEM olarak bir kez, ~60 sn sonra çalışan
# zamanlanmış görev (Görev Zamanlayıcı COM arabirimi; betik dosyaya yazılmaz, -EncodedCommand ile görevin içindedir — Temp'teki
# dosyayı yetkisiz bir hesap değiştiremesin) hesabı ve profilini siler, sonra kendini siler. Açıklaması farklı hesaba (Ankamon
# açmamış) ve yerleşik Administrator'a (RID 500) dokunulmaz. Windows bazen profil kaydını silip klasör iskeletini bırakır (istemci
# denetimi 2026-12-24): kayıt gittiyse, yolu profil dizininin hemen altındaysa ve başka hesap kullanmıyorsa klasör de silinir (rd
# bağların hedefine girmez, yalnız bağı siler). Hesabın oturumu hâlâ açıksa (Windows 10 22H2, 2026-12-25) profil silinemez: hesaba ait
# işlemler kapatılır; yine de kalırsa görev kendini silmez, sonraki açılışta tamamlar (30 gün sonra Görev Zamanlayıcı onu her hâlde siler).
$ad = "" + $env:ANKAMON_USER
if ($ad -notmatch '^[A-Za-z0-9._-]{1,20}$') { "Ankamon yönetim hesabının adı ($ad) beklenen biçimde değil; hesaba dokunulmadı."; exit 0 }
$acc = Get-WmiObject Win32_UserAccount -Filter "LocalAccount=True AND Name='$ad'" -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $acc) { "Ankamon yönetim hesabı ($ad) bu cihazda yok."; exit 0 }
if ($acc.Description -ne 'Ankamon yonetim hesabi' -or $acc.SID -like '*-500') { "«$ad» hesabını Ankamon açmamış; dokunulmadı."; exit 0 }
$task = 'Ankamon kaldirma - yonetim hesabi'
$body = @'
$ErrorActionPreference = 'Continue'
$pl = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList'
$yol = '__YOL__'
$sil = $false
& net.exe user "__AD__" /delete | Out-Null
Remove-Item -LiteralPath "$env:ProgramData\Microsoft\User Account Pictures\__AD__.dat" -Force -ErrorAction SilentlyContinue
# Hesabı oturum açma ekranından gizleyen kayıt; başka gizli hesap yoksa açtığı anahtarlar da.
$g = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon\SpecialAccounts'
Remove-ItemProperty -LiteralPath "$g\UserList" -Name '__AD__' -ErrorAction SilentlyContinue
foreach ($k in "$g\UserList", $g) {
  $i = Get-Item -LiteralPath $k -ErrorAction SilentlyContinue
  if ($i -and -not $i.ValueCount -and -not $i.SubKeyCount) { Remove-Item -LiteralPath $k -Force -ErrorAction SilentlyContinue }
}
for ($i = 0; $i -lt 9; $i++) {
  $p = Get-WmiObject Win32_UserProfile -Filter "SID='__SID__'" -ErrorAction SilentlyContinue
  if (-not $p) { break }
  # İlk yarım dakika son bağlantının kendi kapanması beklenir (anahtar adımı sürüyor olabilir).
  if ($i -ge 3) {
    foreach ($q in @(Get-WmiObject Win32_Process -ErrorAction SilentlyContinue)) {
      try { if ($q.GetOwnerSid().Sid -eq '__SID__') { $null = $q.Terminate() } } catch { }
    }
  }
  try { $p.Delete() } catch { }
  Start-Sleep -Seconds 10
}
$kok = "$((Get-ItemProperty -LiteralPath $pl).ProfilesDirectory)"
# Hesabın kendi kaydı «başka hesap» sayılmaz: Windows silmeyi yarıda bırakınca o kayıt durur, klasör de kalıyordu (Windows 10, 2026-12-25).
$oz = '__SID__', '__SID__.bak'
$baska = @(Get-ChildItem -LiteralPath $pl | Where-Object { $oz -notcontains $_.PSChildName -and "$($_.GetValue('ProfileImagePath'))" -eq $yol }).Count
if ($yol -and $kok -and (Split-Path -Parent $yol) -eq $kok -and (Split-Path -Leaf $yol) -like '__AD__*' -and -not $baska) {
  $sil = $true
  for ($i = 0; $i -lt 6 -and (Test-Path -LiteralPath $yol); $i++) { if ($i) { Start-Sleep -Seconds 10 }; & cmd.exe /d /c rd /s /q $yol 2>&1 | Out-Null }
  if (-not (Test-Path -LiteralPath $yol)) { foreach ($k in $oz) { Remove-Item -LiteralPath "$pl\$k" -Recurse -Force -ErrorAction SilentlyContinue } }
}
# Windows Server 2012 R2 ortak hesap resimleri klasörünü ilk yeni hesapta açar: katılımdan sonra açılmış ve boşsa o da silinir.
$o = "$kok\Public\AccountPictures"
$k = Get-Item -LiteralPath $o -Force -ErrorAction SilentlyContinue
if (__ZAMAN__ -and $kok -and $k -and $k.CreationTimeUtc.Ticks -ge __ZAMAN__ -and -not @(Get-ChildItem -LiteralPath $o -Force | Where-Object { $_.Name -ne 'desktop.ini' }).Count) {
  & cmd.exe /d /c rd /s /q $o 2>&1 | Out-Null
}
if (-not $sil -or -not (Test-Path -LiteralPath $yol)) { & schtasks.exe /Delete /TN "\__TASK__" /F | Out-Null }
'@
# Yol göreve şimdi yazılır: cihaz iş sürerken yeniden başlatılırsa ikinci çalışmada profil kaydı artık yoktur, klasör kalıyordu
# (istemci denetimi 2026-12-25, Server 2016).
$yol = "$((Get-ItemProperty -LiteralPath "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$($acc.SID)" -ErrorAction SilentlyContinue).ProfileImagePath)"
$f = Get-Item -LiteralPath (Join-Path $env:ProgramData 'Ankamon\onceden.txt') -Force -ErrorAction SilentlyContinue   # katılımın ilk yazdığı dosya
$body = $body.Replace('__ZAMAN__', $(if ($f) { '' + $f.CreationTimeUtc.Ticks } else { '0' })).Replace('__YOL__', $yol.Replace("'", "''")).Replace('__AD__', $ad).Replace('__SID__', $acc.SID).Replace('__TASK__', $task)
$svc = New-Object -ComObject Schedule.Service
$svc.Connect()
$d = $svc.NewTask(0)
$d.RegistrationInfo.Author = 'Ankamon'
$d.Principal.UserId = 'S-1-5-18'
$d.Principal.LogonType = 5
$d.Principal.RunLevel = 1
$d.Settings.DisallowStartIfOnBatteries = $false
$d.Settings.StopIfGoingOnBatteries = $false
$d.Settings.StartWhenAvailable = $true
$d.Settings.ExecutionTimeLimit = 'PT10M'
$d.Settings.DeleteExpiredTaskAfter = 'PT0S'
$son = (Get-Date).AddDays(30).ToString('s')
$t = $d.Triggers.Create(1)
$t.StartBoundary = (Get-Date).AddSeconds(60).ToString('s')
$t.EndBoundary = $son
$t = $d.Triggers.Create(8)   # cihaz iş bitmeden kapatılırsa sonraki açılışta tamamlanır (görev bitince kendini siler)
$t.EndBoundary = $son
$a = $d.Actions.Create(0)
$a.Path = 'powershell.exe'
$a.Arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -EncodedCommand ' +
  [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($body))
$null = $svc.GetFolder('\').RegisterTaskDefinition($task, $d, 6, $null, $null, 5)
"Ankamon yönetim hesabı ($ad) ve profili, bu bağlantı kapandıktan yaklaşık bir dakika sonra silinecek."
