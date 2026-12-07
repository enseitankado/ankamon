# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# Ankamon'a katılım betiği (Windows) — Ankamon sunucusu üretir (backend Api/EnrollApi.php), süreli kodla verilir; komut
# betiğin SHA-256'sını denetler (cmd.exe'de ve PowerShell'de aynı satır). Yaptıkları: önce bilgisayarı yoklar (yapı numarası,
# istemci/sunucu, gerçek mimari, PowerShell/.NET — teshis.htm) ve hiçbir şeye dokunmadan komutun geçerliliğini sorar (süre,
# cihaz sayısı, bu bilgisayar zaten eklenmiş mi); Ankamon yoklama olgularından hangi OpenSSH paketinin kurulacağını söyler
# (ya da sistem desteklenmiyorsa — Windows 7 / Server 2008 R2, PowerShell 3 / .NET 4.5 öncesi — ya da teşhis kesin değilse
# durdurur). Sonra uzaktan açmayı (Wake-on-LAN) hazırlar; OpenSSH sunucusunu kurar (Ankamon'daki bu mimariye uygun yerel kopya
# varsa ondan — LAN, saniyeler; yoksa Windows Update) ve başlamazsa kendisi onarır; yerel __ANKAMON_SSH_USER__ yönetici
# hesabını (yoksa bu bilgisayarda üretilen rastgele parolayla) açar ve Ankamon'un AÇIK anahtarını ekler (betikte gizli bilgi
# yoktur); 22/tcp'yi açar; Ankamon'un yerel CA'sını güvenilen köklere ekler; cihazı bildirir (yönetici onaylar); bildirim
# başarılıysa uzaktan açmayı her açılışta hazır tutan zamanlanmış görevi kurar.
# İKİ BÖLÜM: bu üst bölüm (yoklama + ön denetim) PowerShell 2.0'da da ayrıştırılıp çalışır (Windows 7'de de olguları gösterip
# "desteklenmiyor" diyebilsin); kurulum adımları aşağıdaki tek tırnaklı metin içindedir ve yalnız ön denetim OK derse çalışır
# (PowerShell 3+ söz dizimi orada serbest; PowerShell 2.0 o metni hiç ayrıştırmaz).
# Ekranda yalnız sade adımlar görünür (kullanıcı isteği 2026-12-03); teknik ayrıntı diske yazılmaz (bkz. Log).
# Betik yeniden çalıştırılmaya dayanıklıdır: yapılmış adım hata vermeden geçilir.
# Kod geçerlilik sonu: __ANKAMON_EXPIRES__
$AnkamonUrl = '__ANKAMON_URL__'
$SshUser = '__ANKAMON_SSH_USER__'
$PubKey = '__ANKAMON_PUBKEY__'
$CaUrl = '__ANKAMON_CA_URL__'       # Ankamon'un yerel CA'sı (http; icerik parmak iziyle dogrulanir)
$CaSha = '__ANKAMON_CA_SHA256__'    # CA dosyasinin SHA-256'si — sunucu uretir, betikle birlikte dogrulanmis gelir
# Ankamon'daki Windows OpenSSH paketleri: mimari -> (adres, SHA-256). Sunucu ureter, betikle birlikte dogrulanmis gelir; on
# denetimin sectigi mimarinin paketi yoksa Windows Update kullanilir.
$SshZips = __ANKAMON_SSH_ZIPS__
$BindIp = '__ANKAMON_BIND_IP__'           # komutu ureten bilgisayarin adresi (giris ekrani); bos ise bagli degil
$ErrorActionPreference = 'Stop'

# Ilerleme GUI'si: ust tarafta ilerleme cubugu (Write-Progress -Id 1; indirmede alt cubuk -Id 2), altta temiz bir kontrol
# listesi. Step otomatik numaralar; Ok yesil onay, Warn sari uyari, Now ayni satirda guncellenen durum (yuzde, sure).
# Ekrana yalniz ev kullanicisinin anlayacagi cumleler yazilir (ASCII: eski konsol yazi tiplerinde Turkce harf bozulur).
$script:StepNo = 0
$script:StepTotal = 6
$script:Activity = "Bu bilgisayar Ankamon'a ekleniyor"
function Step($t) {
  $script:StepNo++
  Write-Progress -Id 1 -Activity $script:Activity -Status ("Adim {0}/{1}: {2}" -f $script:StepNo, $script:StepTotal, $t) -PercentComplete ([int](($script:StepNo - 1) / $script:StepTotal * 100))
  Write-Host ("`n  [{0}/{1}]  {2}" -f $script:StepNo, $script:StepTotal, $t) -ForegroundColor Cyan
  Log "=== Adim $($script:StepNo): $t"
}
function Now($t) { Write-Host -NoNewline ("`r          " + $t.PadRight(64)) -ForegroundColor Gray }
function Done() { Write-Host ("`r" + (' ' * 76) + "`r") -NoNewline }
function Ok($t) { Done; Write-Host ("          " + $t) -ForegroundColor Green }
function Warn($t) { Done; Write-Host ("          " + $t) -ForegroundColor Yellow }

# Teknik ayrinti (komut ciktilari, hata ayrintilari) diske YAZILMAZ (kullanici istegi 2026-12-04: katilim-kaydi.txt
# olusturulmasin); yalniz sorun ayiklarken, komuttan once $env:ANKAMON_KATILIM_AYRINTI = 1 verilirse ekrana basilir.
# Onceki surumlerin biraktigi kayit dosyasi silinir.
Remove-Item (Join-Path $env:ProgramData 'Ankamon\katilim-kaydi.txt') -Force -ErrorAction SilentlyContinue
function Log($t) { if ($env:ANKAMON_KATILIM_AYRINTI) { Write-Host ("      | " + "$t".TrimEnd()) -ForegroundColor DarkGray } }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
  Write-Host "Bu islem icin yonetici izni gerekiyor. Lutfen bu pencereyi kapatin; Baslat menusunde 'cmd' ya da 'PowerShell' yazin, uzerine SAG tiklayip 'Yonetici olarak calistir' secin ve komutu yeniden yapistirin." -ForegroundColor Yellow
  return
}

Clear-Host
Write-Host ""
Write-Host "   ==================================================" -ForegroundColor Cyan
Write-Host "              ANKAMON  -  Bilgisayar Ekleme" -ForegroundColor Cyan
Write-Host "   ==================================================" -ForegroundColor Cyan
Write-Host ("     Bilgisayar : {0}" -f $env:COMPUTERNAME) -ForegroundColor Gray
Write-Host "     Lutfen islem tamamlanana kadar bekleyin (birkac dakika surebilir; pencereyi kapatmayin)..." -ForegroundColor Gray

# IPv4 adresleri: Get-NetIPAddress (Windows 8+), yoksa WMI (Windows 7 / PowerShell 2.0).
function Get-AnkamonIPv4 {
  if (Get-Command Get-NetIPAddress -ErrorAction SilentlyContinue) {
    return @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | ForEach-Object { $_.IPAddress })
  }
  @(Get-WmiObject Win32_NetworkAdapterConfiguration -Filter 'IPEnabled=True' -ErrorAction SilentlyContinue | ForEach-Object { $_.IPAddress } | Where-Object { $_ -match '^\d{1,3}(\.\d{1,3}){3}$' })
}

# IP baglama (giris ekrani komutu): komut, onu ureten bilgisayarin adresine baglidir. Komut panodan calinip baska bir
# makinede calistirilirsa bu denetim engeller (asil guvence sunucudadir; done() otomatik onayi ayni adrese baglar).
if ($BindIp -match '^\d{1,3}(\.\d{1,3}){3}$') {
  $localIps = @()
  try { $localIps = @(Get-AnkamonIPv4) } catch {}
  if ($localIps.Count -and ($localIps -notcontains $BindIp)) {
    Write-Host ""
    Write-Host "  Bu komut baska bir bilgisayar icin olusturuldu; bu bilgisayarda calistirilamaz." -ForegroundColor Red
    Write-Host "  Lutfen EKLEMEK ISTEDIGINIZ bilgisayarda Ankamon giris ekranindan yeni bir komut alin." -ForegroundColor Yellow
    return
  }
}

# Bilgisayarin kartlari "ad=mac=w|e" (w kablosuz, e kablolu), virgullu — on denetim ve bildirim ayni listeyi gonderir.
# Get-NetAdapter (Windows 8+), yoksa WMI'nin fiziksel kartlari (Windows 7 / PowerShell 2.0).
function Get-AnkamonMacs {
  if (Get-Command Get-NetAdapter -ErrorAction SilentlyContinue) {
    return (@(Get-NetAdapter -Physical | ForEach-Object {
      $k = if ($_.PhysicalMediaType -match '802\.11' -or $_.InterfaceDescription -match 'Wireless|Wi-?Fi|WLAN') { 'w' } else { 'e' }
      "$($_.Name -replace '[=,]', '_')=$($_.MacAddress -replace '-', ':')=$k"
    }) -join ',')
  }
  (@(Get-WmiObject Win32_NetworkAdapter -Filter 'PhysicalAdapter=True' -ErrorAction SilentlyContinue | Where-Object { $_.MACAddress } | ForEach-Object {
    $k = if ("$($_.Name) $($_.NetConnectionID)" -match 'Wireless|Wi-?Fi|WLAN|802\.11') { 'w' } else { 'e' }
    $n = if ($_.NetConnectionID) { $_.NetConnectionID } else { $_.Name }
    "$($n -replace '[=,]', '_')=$($_.MACAddress)=$k"
  }) -join ',')
}

# Yoklama (teshis.htm "Windows yoklama imzalari"): gorunen ad ProductName'den DEGIL yapi numarasindan (Windows 11'de
# ProductName hala "Windows 10" der — adi sunucu tablosundan verir); istemci/sunucu ProductType'tan (ayni yapi numarasi
# ikisinde de var); gercek mimari PROCESSOR_ARCHITEW6432 oncelikli (64 bit Windows'ta 32 bit PowerShell x86 der); PowerShell
# surumu; .NET 4 Release (378389+ = 4.5: TLS 1.2 ve zip acma); curl.exe (1803+). Satirlar "anahtar=deger".
function Get-AnkamonFacts {
  $cv = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
  $ptype = ''
  try { $ptype = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\ProductOptions').ProductType } catch {}
  $arch = $env:PROCESSOR_ARCHITECTURE
  if ($env:PROCESSOR_ARCHITEW6432) { $arch = $env:PROCESSOR_ARCHITEW6432 }
  $net = 0
  try { $net = [int](Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full').Release } catch {}
  $dver = $cv.DisplayVersion
  if (-not $dver) { $dver = $cv.ReleaseId }
  $curl = '0'
  if (Test-Path (Join-Path $env:SystemRoot 'System32\curl.exe')) { $curl = '1' }
  $v = $PSVersionTable.PSVersion
  @("build=$($cv.CurrentBuildNumber)", "ubr=$($cv.UBR)", "ptype=$ptype", "dver=$dver", "edition=$($cv.EditionID)", "arch=$arch",
    "ps=$($v.Major).$($v.Minor)", "net=$net", "curl=$curl", "name=$($cv.ProductName)", "kern=$env:PROCESSOR_ARCHITECTURE") -join "`n"
}

# $ankamonGizli: yalniz komut satirinda duran deger; Ankamon'a gidenler onunla imzalanir (duz HTTP'de degistirilemesin).
function Get-AnkamonSig($Text) {
  $h = New-Object Security.Cryptography.HMACSHA256 (,[Text.Encoding]::UTF8.GetBytes("$ankamonGizli"))
  -join ($h.ComputeHash([Text.Encoding]::UTF8.GetBytes($Text)) | ForEach-Object { $_.ToString('x2') })
}

# Ankamon'a form gonderir (POST /k/<kod>/done, duz HTTP — icerik imzali). PowerShell 2.0'da da calisir (Invoke-RestMethod
# yok); vekil sunucu kullanilmaz (Ankamon ayni yerel agdadir), zaman asimi 5 dk (acilistan hemen sonraki ilk calistirma
# yavas olabilir). yanit=satir: sunucu hep 200 doner, ilk satir "KOD <durum>". Doner: @{ Code = durum; Lines = satirlar }.
function Send-AnkamonForm($Fields) {
  $Fields['yanit'] = 'satir'
  $pairs = @()
  foreach ($k in $Fields.Keys) { $pairs += ([Uri]::EscapeDataString([string]$k) + '=' + [Uri]::EscapeDataString([string]$Fields[$k])) }
  $data = [Text.Encoding]::UTF8.GetBytes(($pairs -join '&'))
  $req = [Net.HttpWebRequest]::Create("$AnkamonUrl/done")
  $req.Method = 'POST'
  $req.ContentType = 'application/x-www-form-urlencoded'
  $req.Proxy = $null
  $req.Timeout = 300000
  $req.ReadWriteTimeout = 300000
  $s = $req.GetRequestStream()
  try { $s.Write($data, 0, $data.Length) } finally { $s.Close() }
  $res = $req.GetResponse()
  try { $body = (New-Object IO.StreamReader($res.GetResponseStream(), [Text.Encoding]::UTF8)).ReadToEnd() } finally { $res.Close() }
  $lines = @(($body.Trim()) -split "`r?`n")
  if ($lines[0] -notmatch '^KOD (\d+)$') { throw "Ankamon'dan beklenmeyen yanit geldi." }
  @{ Code = [int]$matches[1]; Lines = @($lines | Select-Object -Skip 1) }
}

# On denetim (kullanici istegi 2026-12-04) + teshis (2026-12-07): kurulumdan ONCE komutun gecerliligi sorulur ve yoklama
# olgulari gonderilir (EnrollApi::precheck). Yanitin ilk satiri karar (OK, ONAYLI, REDDEDILDI, SURESI-DOLDU, DOLDU, GECERSIZ,
# MAC-YOK, DESTEKSIZ, BELIRSIZ); OK'de PAKET (win/<mimari>), DEPO, SISTEM (bilgisayarin tanimi). Gecersizse hicbir sey
# kurulmadan durulur; gecerliyse Ankamon bu bilgisayara yer ayirir (kurulum uzun surup kodun suresi dolsa da kayit kabul edilir).
Now "Bilgisayar taniniyor ve komut denetleniyor..."
try {
  $facts = Get-AnkamonFacts
  $m = Get-AnkamonMacs
  $chk = Send-AnkamonForm @{ phase = 'check'; hostname = $env:COMPUTERNAME; family = 'windows'; macs = $m; facts = $facts; sig = (Get-AnkamonSig "check`n$env:COMPUTERNAME`n$m`n$facts") }
} catch {
  Log "On denetim hatasi: $($_.Exception.Message)"
  Done
  Write-Host "`n  Islem baslatilamadi: Ankamon'a ulasilamadi; bu bilgisayarin Ankamon ile ayni agda oldugunu denetleyin." -ForegroundColor Red
  Write-Host "  Hicbir degisiklik yapilmadi." -ForegroundColor Yellow
  return
}
Log "On denetim: KOD $($chk.Code) $($chk.Lines -join ' | ')"
Done
$karar = ''
if ($chk.Lines.Count) { $karar = "$($chk.Lines[0])".Trim() }
$sistem = ''
$paket = ''
foreach ($satir in $chk.Lines) {
  if ($satir -match '^SISTEM (.*)$') { $sistem = $matches[1] }
  if ($satir -match '^PAKET (.*)$') { $paket = $matches[1] }
}
if ($chk.Code -ne 200 -or $karar -ne 'OK') {
  $known = 'ONAYLI', 'REDDEDILDI', 'SURESI-DOLDU', 'DOLDU', 'GECERSIZ', 'MAC-YOK', 'DESTEKSIZ', 'BELIRSIZ'
  $color = 'Yellow'
  if ($karar -eq 'ONAYLI') { $color = 'Green' }
  if ($chk.Code -eq 200 -and $known -contains $karar) { $msg = @($chk.Lines | Select-Object -Skip 1 | Where-Object { $_ -notmatch '^SISTEM ' }) }
  elseif ($chk.Lines.Count) { $msg = @($chk.Lines) }
  else { $msg = @("Ankamon'dan beklenmeyen yanit geldi; hicbir degisiklik yapilmadi.") }
  Write-Host ""
  foreach ($satir in $msg) { Write-Host ("   {0}" -f $satir) -ForegroundColor $color }
  if ($karar -eq 'DESTEKSIZ' -or $karar -eq 'BELIRSIZ') {
    # Sistem desteklenmiyor ya da teshis kesin degil: hicbir sey kurulmaz, olgular gosterilir (yoneticiye iletilir).
    Write-Host ""
    Write-Host ("   Bilgisayar  : {0}" -f $sistem) -ForegroundColor Gray
    Write-Host "   Teshis bilgileri:" -ForegroundColor Gray
    foreach ($satir in ($facts -split "`n")) { Write-Host ("     {0}" -f $satir) -ForegroundColor Gray }
  }
  return
}
if ($sistem) { Write-Host ("     Sistem     : {0}" -f $sistem) -ForegroundColor Gray }
Write-Host "     Komut      : gecerli" -ForegroundColor Gray

# Sunucunun sectigi paket (win/<mimari>): bu mimarinin Ankamon kopyasi varsa o kurulur, yoksa Windows Update.
$SshZipUrl = ''
$SshZipSha = ''
$zipArch = ($paket -replace '^win/', '')
if ($SshZips.ContainsKey($zipArch)) { $SshZipUrl = $SshZips[$zipArch][0]; $SshZipSha = $SshZips[$zipArch][1] }
Log "Paket: $paket ($SshZipUrl)"

# --- Kurulum adimlari (PowerShell 3+; yalniz on denetim OK dediyse calisir) ---
$AnkamonKurulum = @'
# Ankamon'dan (LAN) dosya indirir; her ~0,25 sn yuzde ve MB gosterir (kullanici islemin kilitlendigini sanmasin).
# Eskiden Invoke-WebRequest kullaniliyordu: Windows PowerShell 5.1'de kendi ilerleme cubugu indirmeyi kat kat yavaslatir ve
# sistem vekil sunucusu (WPAD) aramasi baslangici geciktirir. Burada vekil kullanilmaz (Ankamon ayni yerel agdadir).
function Save-AnkamonFile($Url, $OutFile, $What) {
  $req = [Net.HttpWebRequest]::Create($Url)
  $req.Proxy = $null
  $req.Timeout = 300000
  $req.ReadWriteTimeout = 300000
  $res = $req.GetResponse()
  $total = [long]$res.ContentLength
  $in = $res.GetResponseStream()
  $fs = [IO.File]::Create($OutFile)
  try {
    $buf = New-Object byte[] 262144
    $got = [long]0
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $next = 0
    while (($n = $in.Read($buf, 0, $buf.Length)) -gt 0) {
      $fs.Write($buf, 0, $n)
      $got += $n
      if ($sw.ElapsedMilliseconds -ge $next -and $What) {
        $next = $sw.ElapsedMilliseconds + 250
        $pct = if ($total -gt 0) { [int]($got * 100 / $total) } else { 0 }
        $txt = if ($total -gt 0) { "{0}  %{1}  ({2:N1} / {3:N1} MB)" -f $What, $pct, ($got / 1MB), ($total / 1MB) } else { "{0}  ({1:N1} MB)" -f $What, ($got / 1MB) }
        Write-Progress -Id 2 -ParentId 1 -Activity $What -Status $txt -PercentComplete $pct
        Now $txt
      }
    }
    Log ("Indirildi: {0} ({1:N0} bayt, {2:N1} sn)" -f $Url, $got, ($sw.ElapsedMilliseconds / 1000))
  } finally {
    $fs.Close(); $in.Close(); $res.Close()
    if ($What) { Write-Progress -Id 2 -ParentId 1 -Activity $What -Completed }
  }
}

function Get-FileSha($Path) {
  -join ([Security.Cryptography.SHA256]::Create().ComputeHash([IO.File]::ReadAllBytes($Path)) | ForEach-Object { $_.ToString('x2') })
}

# Dosyayi yalniz SYSTEM ve Yoneticiler gorebilsin (sahibi Yoneticiler, devralma kapali). sshd, ana makine anahtarina ya da
# administrators_authorized_keys'e baska hesaplarin erisebildigini gorurse calismaz ("Failed to start service"):
# %ProgramData%\ssh dizini "Authenticated Users" okumasini devrettigi icin ssh-keygen'in urettigi anahtarlar boyle kalabiliyordu.
function Set-AnkamonPrivateAcl($Path) {
  $admins = New-Object Security.Principal.SecurityIdentifier 'S-1-5-32-544'
  $system = New-Object Security.Principal.SecurityIdentifier 'S-1-5-18'
  $acl = New-Object Security.AccessControl.FileSecurity
  $acl.SetOwner($admins)
  $acl.SetAccessRuleProtection($true, $false)
  foreach ($sid in $system, $admins) { $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($sid, 'FullControl', 'Allow'))) }
  Set-Acl -Path $Path -AclObject $acl
}

# Kurulu sshd.exe'nin yolu (hizmet kaydindan); hizmet yoksa $null.
function Get-SshdExe {
  $svc = Get-CimInstance Win32_Service -Filter "Name='sshd'" -ErrorAction SilentlyContinue
  if (-not $svc -or -not $svc.PathName) { return $null }
  $p = $svc.PathName.Trim()
  if ($p.StartsWith('"')) { return $p.Substring(1, $p.IndexOf('"', 1) - 1) }
  return ($p -split ' ')[0]
}

# Hizmeti baslatip 20 sn'ye kadar "Running" olmasini bekler; olursa $true.
function Start-AnkamonSshd {
  try {
    Set-Service -Name sshd -StartupType Automatic
    Start-Service -Name sshd
    (Get-Service -Name sshd).WaitForStatus('Running', [TimeSpan]::FromSeconds(20))
    return $true
  } catch {
    Log "sshd baslatilamadi: $($_.Exception.Message)"
    return $false
  }
}

# sshd'nin calisamamasinin bilinen nedenlerini giderir: eksik ayar dosyasi ve ana makine anahtarlari, fazla acik anahtar
# izinleri. Teknik ayrinti (22. kapiyi tutan program, sshd -t, OpenSSH olay gunlugu) yalniz Log ile (bkz. ANKAMON_KATILIM_AYRINTI).
function Repair-AnkamonSshd($Exe) {
  $ErrorActionPreference = 'Continue'   # sshd -t / ssh-keygen stderr'i betigi durdurmasin
  $dir = Split-Path $Exe
  $sshDir = Join-Path $env:ProgramData 'ssh'
  if (-not (Test-Path $sshDir)) { New-Item -ItemType Directory -Path $sshDir -Force | Out-Null }
  $cfg = Join-Path $sshDir 'sshd_config'
  $def = Join-Path $dir 'sshd_config_default'
  if (-not (Test-Path $cfg) -and (Test-Path $def)) { Copy-Item $def $cfg; Log "sshd_config varsayilandan olusturuldu" }
  if (-not (Get-ChildItem $sshDir -Filter 'ssh_host_*_key' -ErrorAction SilentlyContinue)) {
    Push-Location $sshDir
    try { Log ((& (Join-Path $dir 'ssh-keygen.exe') -A 2>&1) | Out-String) } catch { Log "ssh-keygen: $($_.Exception.Message)" } finally { Pop-Location }
  }
  foreach ($k in @(Get-ChildItem $sshDir -Filter 'ssh_host_*_key' -ErrorAction SilentlyContinue) + @(Get-Item (Join-Path $sshDir 'administrators_authorized_keys') -ErrorAction SilentlyContinue)) {
    try { Set-AnkamonPrivateAcl $k.FullName } catch { Log "izin duzeltilemedi: $($k.FullName): $($_.Exception.Message)" }
  }
  $fix = Join-Path $dir 'FixHostFilePermissions.ps1'
  if (Test-Path $fix) { try { Log ((& $fix -Confirm:$false *>&1) | Out-String) } catch { Log "FixHostFilePermissions: $($_.Exception.Message)" } }
  try {
    $l = Get-NetTCPConnection -LocalPort 22 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($l) { Log ("22. kapiyi dinleyen: {0} (pid {1})" -f (Get-Process -Id $l.OwningProcess -ErrorAction SilentlyContinue).ProcessName, $l.OwningProcess) }
  } catch {}
  try { Log ("sshd -t: " + ((& $Exe -t 2>&1) | Out-String)) } catch { Log "sshd -t: $($_.Exception.Message)" }
  try { Get-WinEvent -LogName 'OpenSSH/Operational' -MaxEvents 5 -ErrorAction SilentlyContinue | ForEach-Object { Log "olay: $($_.TimeCreated) $($_.Message)" } } catch {}
}

# Ankamon'daki OpenSSH paketini (bu bilgisayarin mimarisine uygun: Win64, Win32 ya da ARM64) indirip kurar (Program
# Files\OpenSSH). install-sshd.ps1 var olan sshd hizmetini silip yenisini kaydeder; ciktisi ekrana basilmaz.
function Install-AnkamonOpenSsh {
  $zip = Join-Path $env:TEMP 'ankamon-openssh.zip'
  Save-AnkamonFile $SshZipUrl $zip "Dosyalar Ankamon'dan indiriliyor"
  if ((Get-FileSha $zip) -ine $SshZipSha) { throw "Guvenlik dogrulamasi gecemedi; islem guvenlik icin durduruldu. Lutfen yeniden deneyin." }
  Now "Kuruluyor..."
  $xdir = Join-Path $env:TEMP 'ankamon-openssh-x'
  Remove-Item $xdir -Recurse -Force -ErrorAction SilentlyContinue
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [IO.Compression.ZipFile]::ExtractToDirectory($zip, $xdir)   # Expand-Archive'den cok hizli, ilerleme cubugu yok
  $src = (Get-ChildItem $xdir -Directory | Select-Object -First 1).FullName
  $dest = Join-Path $env:ProgramFiles 'OpenSSH'
  if (Get-Service -Name sshd -ErrorAction SilentlyContinue) { Stop-Service -Name sshd -Force -ErrorAction SilentlyContinue }
  if (-not (Test-Path $dest)) { New-Item -ItemType Directory -Path $dest | Out-Null }
  Copy-Item "$src\*" $dest -Recurse -Force
  Log ((& (Join-Path $dest 'install-sshd.ps1') *>&1) | Out-String)
  $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  if ($machinePath -notlike "*$dest*") { [Environment]::SetEnvironmentVariable('Path', ($machinePath.TrimEnd(';') + ';' + $dest), 'Machine') }
  Remove-Item $zip, $xdir -Recurse -Force -ErrorAction SilentlyContinue
  return (Join-Path $dest 'sshd.exe')
}

# Windows Update'ten (FoD; Windows 10 1809 / Server 2019 ve sonrasi) kurar; arka planda calisirken her saniye gecen sureyi
# gosterir (yavas agda dakikalar surebilir).
function Install-WindowsOpenSsh {
  if (-not (Get-Command Get-WindowsCapability -ErrorAction SilentlyContinue)) {
    throw "Ankamon'da bu bilgisayara uygun kurulum paketi yok ve bu Windows surumu gerekli bileseni Windows Update'ten kuramiyor. Lutfen Ankamon yoneticisine bildirin."
  }
  Now "Windows Update'e baglaniliyor..."
  $capName = Get-WindowsCapability -Online | Where-Object { $_.Name -like 'OpenSSH.Server*' } | Select-Object -First 1 -ExpandProperty Name
  if (-not $capName) { throw "Bu bilgisayar bu islem icin uygun degil. Lutfen Windows guncellemelerini yapip yeniden deneyin." }
  $job = Start-Job -ScriptBlock { param($n) Add-WindowsCapability -Online -Name $n | Out-Null } -ArgumentList $capName
  $sw = [Diagnostics.Stopwatch]::StartNew()
  while (-not (Wait-Job $job -Timeout 1)) {
    $s = [int]$sw.Elapsed.TotalSeconds
    Write-Progress -Id 2 -ParentId 1 -Activity "Windows Update" -Status ("Indiriliyor... {0} dk {1:00} sn" -f [int][Math]::Floor($s / 60), ($s % 60))
    Now ("Windows Update'ten indiriliyor... {0} dk {1:00} sn (internet hizina bagli)" -f [int][Math]::Floor($s / 60), ($s % 60))
  }
  Write-Progress -Id 2 -ParentId 1 -Activity "Windows Update" -Completed
  try { Receive-Job $job -ErrorAction Stop | Out-Null } finally { Remove-Job $job -Force -ErrorAction SilentlyContinue }
  Log ("Windows Update kurulumu {0:N0} sn" -f $sw.Elapsed.TotalSeconds)
}

# Yerel yonetici hesabi: Get-LocalUser/New-LocalUser (PowerShell 5.1), yoksa ADSI (Windows 8 / 8.1 / Server 2012 / 2012 R2
# ve PowerShell 5.0'li Windows 10 1507/1511: yerel hesap komutlari yok). Hesap varsa dokunulmaz (parolasi degismez).
# [ADSI]::Exists hesap yokken $false DONMEZ, 0x800708AD (NERR_UserNotFound, "Kullanici adi bulunamadi") firlatir: o hata
# "hesap yok" demektir, digerleri yukari iletilir (kullanici bildirimi 2026-12-07, LGOGRETMEN - Windows 10 1511 / PS 5.0;
# Konferans Salonu'nda da ayni).
function New-AnkamonLocalUser($Name) {
  if (Get-Command Get-LocalUser -ErrorAction SilentlyContinue) {
    if (Get-LocalUser -Name $Name -ErrorAction SilentlyContinue) { return }
  } else {
    try { if ([ADSI]::Exists("WinNT://$env:COMPUTERNAME/$Name,user")) { return } }
    catch { if ($_.Exception.InnerException.ErrorCode -ne -2147022675) { throw } }
  }
  $b = New-Object byte[] 24
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  $plain = [Convert]::ToBase64String($b) + 'aA1!'
  if (Get-Command New-LocalUser -ErrorAction SilentlyContinue) {
    New-LocalUser -Name $Name -Password (ConvertTo-SecureString $plain -AsPlainText -Force) -PasswordNeverExpires -Description 'Ankamon yonetim hesabi' | Out-Null
  } else {
    # Once hesap olusur (Windows varsayilan bayraklari UF_SCRIPT | UF_NORMAL_ACCOUNT ile), sonra "parola suresi dolmaz"
    # bayragi mevcut bayraklara EKLENIR: UserFlags'i ilk kayitta dogrudan 0x10000 yapmak varsayilanlari silip SetInfo'yu
    # "parametre yanlis" ile dusurebilir.
    $u = ([ADSI]"WinNT://$env:COMPUTERNAME").Create('User', $Name)
    $u.SetPassword($plain)
    $u.Put('Description', 'Ankamon yonetim hesabi')
    $u.SetInfo()
    $u.Put('UserFlags', ([int]$u.Get('UserFlags') -bor 0x10000))   # ADS_UF_DONT_EXPIRE_PASSWD
    $u.SetInfo()
  }
}

# Uzaktan acma (Wake-on-LAN) hazirligi: hazir islem wake-on-lan'in Windows betigi (Windows eklentisi saglar, EnrollApi bu
# betige gomer; eklenti yoksa adim "tamamlanamadi" gecer). Hata katilimi bozmaz.
# Yerel komutlarin (powercfg) stderr'i Stop altinda Windows PowerShell 5.1'de sonlandirici hata olur: burada Continue.
function Enable-AnkamonWol {
  $ErrorActionPreference = 'Continue'
__ANKAMON_WOL_PS1__
}

# Uzaktan acmayi HAZIR TUTMA (kullanici istegi 2026-12-04): katilim basarili olunca kurulan zamanlanmis gorev (SYSTEM)
# yukaridaki WoL ayarlarini her acilista, her gun ve kapanis baslarken yeniden uygular. Surucu/Windows guncellemesi kartin
# uyandirma ayarlarini sifirlarsa ya da hizli baslatma yeniden acilirsa kendiliginden duzelir; boylece BIOS'ta Wake on LAN
# acik oldugu surece bilgisayar agdan acilmaya hep hazirdir (BIOS ayarina yazilimdan dokunulmaz). Gorev dosyasini yalniz
# SYSTEM ve Yoneticiler degistirebilir (SYSTEM olarak calistigi icin). Yeniden calistirmada gorev ve dosya yenilenir.
function Install-AnkamonWolKeeper {
  $dir = Join-Path $env:ProgramData 'Ankamon'
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $file = Join-Path $dir 'wol-hazir-tut.ps1'
  $body = "# Ankamon: uzaktan acma (Wake-on-LAN) ayarlarini hazir tutar. Katilim betigi yazdi; calistiran zamanlanmis gorev:`r`n" +
          "# \Ankamon\Ankamon WoL hazir tutma (SYSTEM; acilista, her gun, kapanis baslarken).`r`n" + ${function:Enable-AnkamonWol}.ToString()
  [IO.File]::WriteAllText($file, $body, (New-Object Text.UTF8Encoding $true))
  Set-AnkamonPrivateAcl $file
  # Son tetikleyici: kapanis/yeniden baslatma basladi (System gunlugu, User32 1074); en son ayar kapanmadan once de yazilsin.
  Register-AnkamonSystemTask 'Ankamon WoL hazir tutma' $file `
    "Ankamon: ag kartinin uzaktan acma (Wake-on-LAN) ayarlarini acilista, her gun ve kapanirken yeniden uygular." `
    @('boot', 'daily 12:00', 'event <QueryList><Query Id="0" Path="System"><Select Path="System">*[System[Provider[@Name=''User32''] and EventID=1074]]</Select></Query></QueryList>')
}

# Hazir tutma gorevlerini (SYSTEM, en yuksek yetki, \Ankamon\ klasoru) Gorev Zamanlayici'nin COM arabirimiyle kaydeder;
# ayni adli gorev varsa yenilenir. ScheduledTasks komutlari (New-ScheduledTaskTrigger...) kullanilmaz: Windows 10 1511'in
# (LGOGRETMEN, 2026-12-07) WMI saglayicisinda tetikleyici yontemleri yok ("NewTriggerByStartup yontemi bulunamadi");
# COM arabirimi her surumde ayni calisir. $Triggers: 'boot' (acilista), 'daily SS:dd' (her gun), 'hourly' (saatte bir,
# suresiz), 'event <XML sorgu>' (olay gunlugu kaydi).
function Register-AnkamonSystemTask([string]$Name, [string]$File, [string]$Description, [string[]]$Triggers) {
  $svc = New-Object -ComObject Schedule.Service
  $svc.Connect()
  $d = $svc.NewTask(0)
  $d.RegistrationInfo.Author = 'Ankamon'
  $d.RegistrationInfo.Description = $Description
  $d.Principal.UserId = 'S-1-5-18'
  $d.Principal.LogonType = 5                      # TASK_LOGON_SERVICE_ACCOUNT
  $d.Principal.RunLevel = 1                       # TASK_RUNLEVEL_HIGHEST
  $d.Settings.DisallowStartIfOnBatteries = $false
  $d.Settings.StopIfGoingOnBatteries = $false
  $d.Settings.StartWhenAvailable = $true
  $d.Settings.ExecutionTimeLimit = 'PT5M'
  $now = Get-Date
  foreach ($t in $Triggers) {
    $kind, $arg = $t -split ' ', 2
    switch ($kind) {
      'boot'   { $null = $d.Triggers.Create(8) }  # TASK_TRIGGER_BOOT
      'daily'  { $x = $d.Triggers.Create(2); $x.DaysInterval = 1; $x.StartBoundary = $now.Date.Add([TimeSpan]::Parse($arg)).ToString('s') }
      'hourly' { $x = $d.Triggers.Create(1); $x.StartBoundary = $now.ToString('s'); $x.Repetition.Interval = 'PT1H' }
      'event'  { $x = $d.Triggers.Create(0); $x.Subscription = $arg }
      default  { throw "Register-AnkamonSystemTask: bilinmeyen tetikleyici '$t'" }
    }
  }
  $a = $d.Actions.Create(0)                       # TASK_ACTION_EXEC
  $a.Path = 'powershell.exe'
  $a.Arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$File`""
  $null = (Get-AnkamonTaskFolder $svc).RegisterTaskDefinition($Name, $d, 6, $null, $null, 5)   # TASK_CREATE_OR_UPDATE
}

function Get-AnkamonTaskFolder($svc) {
  try { $svc.GetFolder('\Ankamon') } catch { $svc.GetFolder('\').CreateFolder('Ankamon') }
}

# 22/tcp (OpenSSH) gelen baglanti kurali: yoksa olusturulur; kapali, engelleyici ya da yalniz bazi profillerdeyse tum
# profillere (Public dahil) acilir. Katilimin 4. adimi ve SSH izni hazir tutma gorevi (Install-AnkamonSshKeeper) bunu kullanir.
function Set-AnkamonSshFirewall {
  $r = Get-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -ErrorAction SilentlyContinue
  if (-not $r) {
    New-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -DisplayName 'OpenSSH Server (sshd)' -Enabled True -Direction Inbound -Protocol TCP -Action Allow -LocalPort 22 -Profile Any | Out-Null
  } elseif ("$($r.Enabled)" -ne 'True' -or "$($r.Action)" -ne 'Allow' -or "$($r.Profile)" -ne 'Any') {
    Set-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -Enabled True -Profile Any -Action Allow -Direction Inbound -Protocol TCP -LocalPort 22
  }
}

# 22/tcp iznini HAZIR TUTMA (kullanici istegi 2026-12-07, LGOGRETMEN): katilimda Windows Guvenlik Duvari hizmeti kapaliysa
# kural olusturulamaz (4. adim). Guvenlik duvari sonradan acilirsa (Windows Update, grup ilkesi, kullanici) gelen 22
# dusurulur ve Ankamon baglanamaz; grup ilkesi kurali sonradan kapatabilir de. Bu gorev (SYSTEM; acilista ve saatte bir)
# guvenlik duvari calisiyorsa kurali yerinde tutar, kapaliyken hicbir sey yapmaz. Katilim basarili olunca her bilgisayara
# kurulur; yeniden calistirmada gorev ve dosya yenilenir.
function Install-AnkamonSshKeeper {
  $dir = Join-Path $env:ProgramData 'Ankamon'
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $file = Join-Path $dir 'ssh-izni-hazir-tut.ps1'
  $body = "# Ankamon: guvenlik duvari acikken uzaktan yonetim (OpenSSH, 22/tcp) gelen baglanti iznini yerinde tutar. Katilim`r`n" +
          "# betigi yazdi; calistiran zamanlanmis gorev: \Ankamon\Ankamon SSH izni hazir tutma (SYSTEM; acilista ve saatte bir).`r`n" +
          "`$ErrorActionPreference = 'Continue'`r`n" +
          "`$fw = Get-Service -Name MpsSvc -ErrorAction SilentlyContinue`r`n" +
          "if (`$fw -and `$fw.Status -eq 'Running') {" + ${function:Set-AnkamonSshFirewall}.ToString() + "}`r`n"
  [IO.File]::WriteAllText($file, $body, (New-Object Text.UTF8Encoding $true))
  Set-AnkamonPrivateAcl $file
  Register-AnkamonSystemTask 'Ankamon SSH izni hazir tutma' $file `
    "Ankamon: guvenlik duvari acikken uzaktan yonetim (OpenSSH, 22/tcp) gelen baglanti iznini acilista ve saatte bir yerinde tutar." `
    @('boot', 'hourly')
}

try {
  # Ilk is (kullanici istegi 2026-12-03): bilgisayar ileride Ankamon'dan acilabilsin — kapaliyken, uykuda ya da hazirda
  # beklemedeyken. Kablolu kart yoksa (yalniz Wi-Fi) uyari verilir, katilim surer.
  Step "Uzaktan acma ozelligi hazirlaniyor"
  $script:WolWired = $true
  try {
    Log ((Enable-AnkamonWol *>&1) | Out-String)
    Ok "tamam (bilgisayar Ankamon'dan acilabilecek)"
  } catch {
    # Hazir tutma gorevi yalniz bu adim basariliysa kurulur (6. adim): ayar hic uygulanamadiysa (kablolu kart yok, WoL betigi
    # yok — Windows eklentisi kurulu degil — ya da baska hata) her acilista ayni hatayi veren gorev birakilmaz.
    $script:WolWired = $false
    Log "WoL: $($_.Exception.Message)"
    if ($_.Exception.Message -like 'Kablolu*') { Warn "kablolu ag karti yok; bu bilgisayar agdan acilamaz (onemli degil)" }
    else { Warn "bu adim tamamlanamadi (onemli degil)" }
  }

  # OpenSSH sunucusu. Zaten calisiyorsa dokunulmaz. Ankamon'da bu mimariye uygun yerel kopya varsa DOGRUDAN ondan kurulur
  # (yerel ag, saniyeler): eskiden once 40 sn Windows Update denenip bekleniyordu; yarida birakilan Windows Update kurulumu da
  # arka planda surup ayni hizmeti yeniden kaydedebiliyor, sshd'yi baslamaz hale getirebiliyordu. Yerel kopya yoksa Windows
  # Update. Hizmet baslamazsa: onar (Repair-AnkamonSshd) → yeniden dene → olmadiysa Ankamon kopyasiyla temiz kurulum.
  Step "Gerekli bilesenler kuruluyor"
  $haveZip = $SshZipSha -match '^[0-9a-fA-F]{64}$'
  $fresh = $false
  $exe = Get-SshdExe
  if ($exe -and -not (Test-Path $exe)) { Log "sshd hizmeti var ama dosyasi yok: $exe"; $exe = $null }
  if (-not $exe) {
    if ($haveZip) { $exe = Install-AnkamonOpenSsh } else { Install-WindowsOpenSsh; $exe = Get-SshdExe }
    $fresh = $true
  }
  if (-not $exe) { throw "Gerekli bilesen kurulamadi." }
  Now "Baslatiliyor..."
  # Ana makine anahtarlari ve izinler her durumda denetlenir (ucuz); sonra baslat.
  Repair-AnkamonSshd $exe
  $running = Start-AnkamonSshd
  if (-not $running -and $haveZip -and -not ($fresh -and $exe -like "$env:ProgramFiles*")) {
    # Bozuk ya da yarim kalmis kurulum (orn. onceki denemeden): Ankamon kopyasiyla temiz kurulum.
    Now "Onariliyor..."
    Log "Temiz kurulum deneniyor (onceki: $exe)"
    $exe = Install-AnkamonOpenSsh
    Repair-AnkamonSshd $exe
    $running = Start-AnkamonSshd
  }
  if (-not $running) {
    Repair-AnkamonSshd $exe   # son durum (ANKAMON_KATILIM_AYRINTI verilmisse ekrana)
    throw "Uzaktan erisim hizmeti baslatilamadi (bilgisayari yeniden baslatmak cogu kez sorunu cozer)."
  }
  Ok "tamam"

  Step "Ankamon'un bu bilgisayari yonetmesi icin izin hazirlaniyor"
  New-AnkamonLocalUser $SshUser
  # Yoneticiler grubunun adi dile gore degisir (Administrators / Yoneticiler): SID'den cozulur (Get-LocalGroup PowerShell 5.1'de).
  $grp = ((New-Object Security.Principal.SecurityIdentifier 'S-1-5-32-544').Translate([Security.Principal.NTAccount]).Value -split '\\')[-1]
  # Uyelik onceden SORULMAZ: Get-LocalGroupMember, grupta cozumlenemeyen (silinmis/Azure AD) bir hesap varsa sessizce bos
  # doner; betik yeniden calistirilinca "zaten uye" hatasiyla duruyordu (YAPAYZEKAOGRETM, 2026-12-04). Eklemeyi deneriz;
  # "zaten uye" basaridir. Hata turune bakilir, iletiye degil (Turkce Windows'ta ileti farklidir). Add-LocalGroupMember
  # olmayan surumde (PowerShell 3/4) dogrudan net.exe yoluna gecilir.
  try { Add-LocalGroupMember -Group $grp -Member $SshUser -ErrorAction Stop }
  catch {
    if ("$($_.FullyQualifiedErrorId) $($_.Exception.GetType().Name)" -notmatch 'MemberExists') {
      # Yedek yol: net.exe (eski yerel hesap API'si). Stop altinda Windows PowerShell 5.1 yerel komutun stderr'ini
      # (1378 "zaten uye" dahil) sonlandirici hataya cevirir: alt kapsamda Continue. Olcu cikis kodu degil, grubun listesi.
      $err = $_
      $inGroup = & {
        $ErrorActionPreference = 'Continue'
        $null = & net.exe localgroup $grp $SshUser /add 2>&1
        [bool](& net.exe localgroup $grp 2>$null | Where-Object { "$_".Trim() -ieq $SshUser })
      }
      if (-not $inGroup) { throw $err }
    }
  }
  # Yoneticilerin anahtarlari bu dosyadan okunur; izinleri yalniz SYSTEM ve Yoneticiler olmali (yoksa sshd yok sayar).
  $ak = "$env:ProgramData\ssh\administrators_authorized_keys"
  $old = @(if (Test-Path $ak) { Get-Content $ak })
  if ($old -notcontains $PubKey) { [IO.File]::WriteAllLines($ak, [string[]]($old + $PubKey)) }
  Set-AnkamonPrivateAcl $ak
  Ok "tamam"

  # 22/tcp gelen baglanti. ONEMLI: OpenSSH'in Windows Update (FoD) kurulumu 'OpenSSH-Server-In-TCP' kuralini cogu kez
  # yalniz Private/Domain profiline olusturur; makine "Public" agdaysa (okul/is agi cogu kez boyle siniflanir) kural
  # uygulanmaz ve gelen 22 sessizce dusurulur (Ankamon baglanamaz, grid "SSH kapali"). Bu yuzden kurali VAR olsa da
  # TUM profillere (Public dahil) acariz; yoksa tum profillerle olustururuz.
  # Windows Guvenlik Duvari hizmeti (MpsSvc) calismiyorsa NetSecurity komutlari ona ulasamaz: 1753 "Son nokta
  # eslestiricisinden kullanilabilecek baska hicbir son nokta yok" (kullanici bildirimi 2026-12-07, LGOGRETMEN - Windows 10
  # 1511). Hizmet kapaliyken Windows gelen baglantiyi suzmez: kural gerekmez, katilim surer. Hizmet calisiyorsa hata
  # gercektir ve yukari iletilir. Guvenlik duvari sonradan acilirsa izni katilim sonunda kurulan gorev ekler
  # (Install-AnkamonSshKeeper).
  Step "Ag izinleri ayarlaniyor"
  $script:FwSkipped = $false
  try {
    Set-AnkamonSshFirewall
    Ok "tamam"
  } catch {
    $fw = Get-Service -Name MpsSvc -ErrorAction SilentlyContinue
    if ($fw -and $fw.Status -eq 'Running') { throw }
    $script:FwSkipped = $true
    Log ("Guvenlik duvari: {0} (MpsSvc: {1})" -f $_.Exception.Message, $(if ($fw) { "$($fw.Status), $($fw.StartType)" } else { 'yok' }))
    Warn "Windows guvenlik duvari kapali, ayar gerekmedi (baska bir guvenlik programi varsa Ankamon'a izin vermesi gerekebilir)"
  }

  # Ankamon'un yerel CA'sini bu bilgisayarin GUVENILEN KOK deposuna ekler: Edge/Chrome gibi Windows deposunu
  # kullanan tarayicilar Ankamon arayuzune sertifika uyarisi olmadan girer. Indirilen CA, betige gomulu SHA-256 ile
  # dogrulanir (sahte CA kurulamaz). Kendi hatasi katilimi bozmasin diye ayri try/catch icinde.
  Step "Guvenlik sertifikasi taniniyor"
  if ($CaSha -match '^[0-9a-fA-F]{64}$') {
    try {
      $caFile = Join-Path $env:TEMP 'ankamon-ca.crt'
      Save-AnkamonFile $CaUrl $caFile $null
      if ((Get-FileSha $caFile) -ieq $CaSha) {
        $store = New-Object Security.Cryptography.X509Certificates.X509Store 'Root', 'LocalMachine'
        $store.Open('ReadWrite')
        $store.Add((New-Object Security.Cryptography.X509Certificates.X509Certificate2 $caFile))
        $store.Close()
        Ok "tamam (Ankamon'a girerken artik uyari cikmayacak)"
      } else {
        Log "CA parmak izi tutmadi"
        Warn "bu adim atlandi (onemli degil; daha sonra da yapilabilir)"
      }
      Remove-Item $caFile -ErrorAction SilentlyContinue
    } catch { Log "CA: $($_.Exception.Message)"; Warn "bu adim atlandi (onemli degil; daha sonra da yapilabilir)" }
  } else { Warn "bu adim atlandi (onemli degil; daha sonra da yapilabilir)" }

  Step "Ankamon'a kaydediliyor"
  $macs = Get-AnkamonMacs
  $os = (Get-CimInstance Win32_OperatingSystem).Caption
  $keys = ((Get-ChildItem "$env:ProgramData\ssh\ssh_host_*_key.pub" | ForEach-Object { (Get-Content $_.FullName -Raw).Trim() }) -join "`n").Trim()
  $sig = Get-AnkamonSig "$env:COMPUTERNAME`n$os`n$macs`n$keys"
  # Bildirim ayri try/catch: kurulum adimlari tamamken yalniz bu son adim basarisizsa (orn. komutun suresi dolmus — 410)
  # sunucunun acik mesajini goster ve ne yapilacagini soyle. Sonuc mesajini SUNUCU verir, duruma gore: giris ekrani komutu
  # otomatik onaylandiysa "Cihaz Ankamon'a eklendi ve artik yonetilebilir"; yonetici onayi gerekiyorsa "...onaylayabilir".
  $res = $null
  try { $res = Send-AnkamonForm @{ hostname = $env:COMPUTERNAME; os = $os; family = 'windows'; macs = $macs; hostkeys = $keys; sig = $sig } }
  catch { Log "Bildirim hatasi: $($_.Exception.Message)" }
  if ($res -and $res.Code -eq 200) {
    Ok "tamam"
    # Katilim basarili: uzaktan acmayi hazir tutan gorev (kablolu kart varsa). Hatasi katilimi bozmaz.
    if ($script:WolWired) {
      try { Install-AnkamonWolKeeper; Ok "uzaktan acma her acilista hazir tutulacak" }
      catch { Log "WoL hazir tutma: $($_.Exception.Message)"; Warn "uzaktan acmayi hazir tutma gorevi kurulamadi (onemli degil)" }
    }
    # Guvenlik duvarinda 22/tcp iznini hazir tutan gorev (her bilgisayarda). Hatasi katilimi bozmaz; guvenlik duvari
    # kapaliyken (4. adim atlandi) kullaniciya soylenir, cunku o zaman guvenlik duvari acilinca izni yalniz bu gorev ekler.
    try {
      Install-AnkamonSshKeeper
      if ($script:FwSkipped) { Ok "guvenlik duvari sonradan acilirsa Ankamon'un izni kendiliginden eklenecek" }
    } catch {
      Log "SSH izni hazir tutma: $($_.Exception.Message)"
      if ($script:FwSkipped) { Warn "guvenlik duvari sonradan acilirsa Ankamon baglanamayabilir (izin gorevi kurulamadi)" }
    }
    Write-Progress -Id 1 -Activity $script:Activity -Completed
    Log "Bildirildi: $($res.Lines -join ' | ')"
    Write-Host ""
    Write-Host "   ==================================================" -ForegroundColor Green
    # Sunucu yanitinin ilk satiri sonuc cumlesi, sonrakiler kaydin ozeti (bilgisayar adi, takma ad, MAC); her satir hizali basilir.
    foreach ($satir in $res.Lines) { Write-Host ("   {0}" -f $satir) -ForegroundColor Green }
    Write-Host "   Islem tamamlandi. Bu pencereyi kapatabilirsiniz." -ForegroundColor Green
    Write-Host "   ==================================================" -ForegroundColor Green
  } else {
    Write-Progress -Id 1 -Activity $script:Activity -Completed
    # Sunucunun govde mesaji son kullaniciya uygun Turkce bir aciklamadir; dogrudan gosterilir.
    $body = "Son adim tamamlanamadi."
    if ($res -and $res.Lines.Count) { $body = ($res.Lines -join ' ') }
    Warn $body
    Write-Host "Diger adimlar tamam. Lutfen Ankamon giris ekranindan yeni bir komut alip yeniden calistirin (bu kez cok hizli olacak)." -ForegroundColor Yellow
  }
} catch {
  Write-Progress -Id 2 -ParentId 1 -Activity " " -Completed
  Write-Progress -Id 1 -Activity $script:Activity -Completed
  Done
  Log "HATA: $($_.Exception.Message)`n$($_.ScriptStackTrace)"
  Write-Host "`nIslem tamamlanamadi: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host "Lutfen Ankamon giris ekranindan yeni bir komut alip yeniden deneyin." -ForegroundColor Yellow
}
'@
Invoke-Expression $AnkamonKurulum
