# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# Ankamon'a katılım betiği (Windows) — Ankamon sunucusu üretir (backend Api/EnrollApi.php), süreli kodla verilir; komut
# betiğin SHA-256'sını denetler. Yaptıkları: OpenSSH sunucusunu kurar (önce Windows Update; yavaş ağda süre dolarsa
# Ankamon'daki yerel kopyadan — LAN, hızlı); yerel __ANKAMON_SSH_USER__ yönetici hesabını (yoksa bu bilgisayarda üretilen
# rastgele parolayla) açar ve Ankamon'un AÇIK anahtarını ekler (betikte gizli bilgi yoktur); 22/tcp'yi açar; Ankamon'un
# yerel CA'sını güvenilen köklere ekler (tarayıcı sertifika uyarısı kalkar); cihazı bildirir (yönetici onaylar).
# Kod geçerlilik sonu: __ANKAMON_EXPIRES__
$AnkamonUrl = '__ANKAMON_URL__'
$SshUser = '__ANKAMON_SSH_USER__'
$PubKey = '__ANKAMON_PUBKEY__'
$CaUrl = '__ANKAMON_CA_URL__'       # Ankamon'un yerel CA'sı (http; icerik parmak iziyle dogrulanir)
$CaSha = '__ANKAMON_CA_SHA256__'    # CA dosyasinin SHA-256'si — sunucu uretir, betikle birlikte dogrulanmis gelir
$SshZipUrl = '__ANKAMON_SSH_ZIP_URL__'    # Windows OpenSSH kurulum paketi (http; icerik parmak iziyle dogrulanir)
$SshZipSha = '__ANKAMON_SSH_ZIP_SHA256__' # paketin SHA-256'si; bos ise Ankamon kopyasi yok (yalniz Windows Update)
$BindIp = '__ANKAMON_BIND_IP__'           # komutu ureten bilgisayarin adresi (giris ekrani); bos ise bagli degil
$ErrorActionPreference = 'Stop'

# Ilerleme GUI'si: her adim ust tarafta bir ilerleme cubugu (Write-Progress) gosterir, altta temiz bir kontrol listesi
# buyur. Step otomatik numaralar (1..5); Ok yesil onay, Warn sari uyari. Teknik ayrinti kullaniciya gosterilmez.
$script:StepNo = 0
$script:StepTotal = 5
function Step($t) {
  $script:StepNo++
  Write-Progress -Activity "Bu bilgisayar Ankamon'a ekleniyor" -Status ("Adim {0}/{1}: {2}" -f $script:StepNo, $script:StepTotal, $t) -PercentComplete ([int](($script:StepNo - 1) / $script:StepTotal * 100))
  Write-Host ("`n  [{0}/{1}]  {2}" -f $script:StepNo, $script:StepTotal, $t) -ForegroundColor Cyan
}
function Ok($t) { Write-Host ("          " + $t) -ForegroundColor Green }
function Warn($t) { Write-Host ("          " + $t) -ForegroundColor Yellow }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
  Write-Host "Bu islem icin yonetici izni gerekiyor. Lutfen bu pencereyi kapatin; Baslat menusunde 'PowerShell' yazin, uzerine SAG tiklayip 'Yonetici olarak calistir' secin ve komutu yeniden yapistirin." -ForegroundColor Yellow
  return
}

Clear-Host
Write-Host ""
Write-Host "   ==================================================" -ForegroundColor Cyan
Write-Host "              ANKAMON  -  Bilgisayar Ekleme" -ForegroundColor Cyan
Write-Host "   ==================================================" -ForegroundColor Cyan
Write-Host ("     Bilgisayar : {0}" -f $env:COMPUTERNAME) -ForegroundColor Gray
Write-Host "     Lutfen islem tamamlanana kadar bekleyin..." -ForegroundColor Gray

# IP baglama (giris ekrani komutu): komut, onu ureten bilgisayarin adresine baglidir. Komut panodan calinip baska bir
# makinede calistirilirsa bu denetim engeller (asil guvence sunucudadir; done() otomatik onayi ayni adrese baglar).
if ($BindIp -match '^\d{1,3}(\.\d{1,3}){3}$') {
  $localIps = @()
  try { $localIps = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty IPAddress) } catch {}
  if ($localIps.Count -and ($localIps -notcontains $BindIp)) {
    Write-Host ""
    Write-Host "  Bu komut baska bir bilgisayar icin olusturuldu; bu bilgisayarda calistirilamaz." -ForegroundColor Red
    Write-Host "  Lutfen EKLEMEK ISTEDIGINIZ bilgisayarda Ankamon giris ekranindan yeni bir komut alin." -ForegroundColor Yellow
    return
  }
}
try {
  # OpenSSH sunucusu. Normalde Windows'un kendi "OpenSSH.Server" ozelligi Windows Update'ten kurulur; ama yavas agda bu
  # indirme cok uzun surer. Bu yuzden: zaten kuruluysa dokunulmaz; degilse once Windows Update belirli bir sure denenir,
  # bu sure icinde bitmezse (ag yavas) ve Ankamon'da yerel kopya varsa oradan (LAN, hizli) kurulur. Yerel kopya yoksa
  # Windows Update'in bitmesi beklenir. Ankamon'dan inen zip, betige gomulu SHA-256 ile dogrulanir (sahte paket kurulamaz).
  Step "Gerekli bilesenler kuruluyor"
  if (-not (Get-Service -Name sshd -ErrorAction SilentlyContinue)) {
    $capName = Get-WindowsCapability -Online | Where-Object Name -like 'OpenSSH.Server*' | Select-Object -First 1 -ExpandProperty Name -ErrorAction SilentlyContinue
    if ($SshZipSha -match '^[0-9a-fA-F]{64}$') {
      # Yerel kopya var: Windows Update'i en cok 40 sn dene, bitmezse Ankamon kopyasina gec.
      $job = Start-Job -ScriptBlock { param($n) if ($n) { Add-WindowsCapability -Online -Name $n | Out-Null } } -ArgumentList $capName
      if (Wait-Job $job -Timeout 40) {
        Receive-Job $job -ErrorAction SilentlyContinue | Out-Null
        Remove-Job $job -Force -ErrorAction SilentlyContinue
      } else {
        Warn "Internet biraz yavas; dosyalar Ankamon'dan aliniyor (daha hizli). Lutfen bekleyin..."
        Stop-Job $job -ErrorAction SilentlyContinue
        Remove-Job $job -Force -ErrorAction SilentlyContinue
      }
      if (-not (Get-Service -Name sshd -ErrorAction SilentlyContinue)) {
        $zip = Join-Path $env:TEMP 'ankamon-openssh.zip'
        Invoke-WebRequest -Uri $SshZipUrl -OutFile $zip -UseBasicParsing -TimeoutSec 180
        $got = -join ([Security.Cryptography.SHA256]::Create().ComputeHash([IO.File]::ReadAllBytes($zip)) | ForEach-Object { $_.ToString('x2') })
        if ($got -ine $SshZipSha) { throw "Guvenlik dogrulamasi gecemedi; islem guvenlik icin durduruldu. Lutfen yeniden deneyin." }
        $xdir = Join-Path $env:TEMP 'ankamon-openssh-x'
        Remove-Item $xdir -Recurse -Force -ErrorAction SilentlyContinue
        Expand-Archive -Path $zip -DestinationPath $xdir -Force
        $src = (Get-ChildItem $xdir -Directory | Select-Object -First 1).FullName
        $dest = Join-Path $env:ProgramFiles 'OpenSSH'
        if (-not (Test-Path $dest)) { New-Item -ItemType Directory -Path $dest | Out-Null }
        Copy-Item "$src\*" $dest -Recurse -Force
        & (Join-Path $dest 'install-sshd.ps1') | Out-Null
        & (Join-Path $dest 'ssh-keygen.exe') -A | Out-Null   # ana makine anahtarlari (yoksa) uretilsin; sshd baslayabilsin
        $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
        if ($machinePath -notlike "*$dest*") { [Environment]::SetEnvironmentVariable('Path', ($machinePath.TrimEnd(';') + ';' + $dest), 'Machine') }
        Remove-Item $zip, $xdir -Recurse -Force -ErrorAction SilentlyContinue
      }
    } elseif ($capName) {
      # Yerel kopya yok: Windows Update'ten kur (yavas agda uzun surebilir, lutfen bekleyin).
      Add-WindowsCapability -Online -Name $capName | Out-Null
    } else {
      throw "Bu bilgisayar bu islem icin uygun degil. Lutfen Windows guncellemelerini yapip yeniden deneyin."
    }
  }
  Set-Service -Name sshd -StartupType Automatic
  Start-Service sshd
  Ok "tamam"

  Step "Ankamon'un bu bilgisayari yonetmesi icin izin hazirlaniyor"
  if (-not (Get-LocalUser -Name $SshUser -ErrorAction SilentlyContinue)) {
    $b = New-Object byte[] 24
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
    $pw = ConvertTo-SecureString ([Convert]::ToBase64String($b) + 'aA1!') -AsPlainText -Force
    New-LocalUser -Name $SshUser -Password $pw -PasswordNeverExpires -Description 'Ankamon yonetim hesabi' | Out-Null
  }
  $grp = (Get-LocalGroup -SID 'S-1-5-32-544').Name
  if (-not (Get-LocalGroupMember -Group $grp -Member $SshUser -ErrorAction SilentlyContinue)) { Add-LocalGroupMember -Group $grp -Member $SshUser }
  # Yoneticilerin anahtarlari bu dosyadan okunur; izinleri yalniz SYSTEM ve Yoneticiler olmali (yoksa sshd yok sayar).
  $ak = "$env:ProgramData\ssh\administrators_authorized_keys"
  $old = @(if (Test-Path $ak) { Get-Content $ak })
  if ($old -notcontains $PubKey) { [IO.File]::WriteAllLines($ak, [string[]]($old + $PubKey)) }
  icacls $ak /inheritance:r /grant '*S-1-5-32-544:F' /grant '*S-1-5-18:F' | Out-Null
  Ok "tamam"

  # 22/tcp gelen baglanti. ONEMLI: OpenSSH'in Windows Update (FoD) kurulumu 'OpenSSH-Server-In-TCP' kuralini cogu kez
  # yalniz Private/Domain profiline olusturur; makine "Public" agdaysa (okul/is agi cogu kez boyle siniflanir) kural
  # uygulanmaz ve gelen 22 sessizce dusurulur (Ankamon baglanamaz, grid "SSH kapali"). Bu yuzden kurali VAR olsa da
  # TUM profillere (Public dahil) acariz; yoksa tum profillerle olustururuz.
  Step "Ag izinleri ayarlaniyor"
  if (Get-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -ErrorAction SilentlyContinue) {
    Set-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -Enabled True -Profile Any -Action Allow -Direction Inbound -Protocol TCP -LocalPort 22
  } else {
    New-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -DisplayName 'OpenSSH Server (sshd)' -Enabled True -Direction Inbound -Protocol TCP -Action Allow -LocalPort 22 -Profile Any | Out-Null
  }
  Ok "tamam"

  # Ankamon'un yerel CA'sini bu bilgisayarin GUVENILEN KOK deposuna ekler: Edge/Chrome gibi Windows deposunu
  # kullanan tarayicilar Ankamon arayuzune sertifika uyarisi olmadan girer. Indirilen CA, betige gomulu SHA-256 ile
  # dogrulanir (sahte CA kurulamaz). Kendi hatasi katilimi bozmasin diye ayri try/catch icinde.
  Step "Guvenlik sertifikasi taniniyor"
  if ($CaSha -match '^[0-9a-fA-F]{64}$') {
    try {
      $caFile = Join-Path $env:TEMP 'ankamon-ca.crt'
      Invoke-WebRequest -Uri $CaUrl -OutFile $caFile -UseBasicParsing -TimeoutSec 20
      $got = -join ([Security.Cryptography.SHA256]::Create().ComputeHash([IO.File]::ReadAllBytes($caFile)) | ForEach-Object { $_.ToString('x2') })
      if ($got -ieq $CaSha) {
        $store = New-Object Security.Cryptography.X509Certificates.X509Store 'Root', 'LocalMachine'
        $store.Open('ReadWrite')
        $store.Add((New-Object Security.Cryptography.X509Certificates.X509Certificate2 $caFile))
        $store.Close()
        Ok "tamam (Ankamon'a girerken artik uyari cikmayacak)"
      } else {
        Warn "bu adim atlandi (onemli degil; daha sonra da yapilabilir)"
      }
      Remove-Item $caFile -ErrorAction SilentlyContinue
    } catch { Warn "bu adim atlandi (onemli degil; daha sonra da yapilabilir)" }
  } else { Warn "bu adim atlandi (onemli degil; daha sonra da yapilabilir)" }

  Step "Ankamon'a kaydediliyor"
  $macs = (Get-NetAdapter -Physical | ForEach-Object {
    $k = if ($_.PhysicalMediaType -match '802\.11' -or $_.InterfaceDescription -match 'Wireless|Wi-?Fi|WLAN') { 'w' } else { 'e' }
    "$($_.Name -replace '[=,]', '_')=$($_.MacAddress -replace '-', ':')=$k"
  }) -join ','
  $os = (Get-CimInstance Win32_OperatingSystem).Caption
  $keys = ((Get-ChildItem "$env:ProgramData\ssh\ssh_host_*_key.pub" | ForEach-Object { (Get-Content $_.FullName -Raw).Trim() }) -join "`n").Trim()
  # $ankamonGizli: yalniz komut satirinda duran deger; bildirim onunla imzalanir (duz HTTP'de degistirilemesin).
  $h = New-Object Security.Cryptography.HMACSHA256 (,[Text.Encoding]::UTF8.GetBytes($ankamonGizli))
  $sig = -join ($h.ComputeHash([Text.Encoding]::UTF8.GetBytes("$env:COMPUTERNAME`n$os`n$macs`n$keys")) | ForEach-Object { $_.ToString('x2') })
  # Bildirim ayri try/catch: kurulum adimlari (1-4) tamamken yalniz bu son adim basarisizsa (orn. komutun suresi
  # dolmus — 410) sunucunun acik mesajini goster ("(410) Gitti" gibi ham .NET hatasi degil) ve ne yapilacagini soyle.
  try {
    $res = Invoke-RestMethod -Method Post -Uri "$AnkamonUrl/done" -Body @{ hostname = $env:COMPUTERNAME; os = $os; family = 'windows'; macs = $macs; hostkeys = $keys; sig = $sig }
    # Sonuc mesajini SUNUCU verir, duruma gore: giris ekrani komutu otomatik onaylandiysa "Cihaz Ankamon'a eklendi ve
    # artik yonetilebilir"; yonetici onayi gerekiyorsa "Cihaz Ankamon'a bildirildi... yonetici Varlıklar'dan onaylayabilir".
    # Eskiden burada sabit "Yonetici onaylayinca..." cumlesi yazilip otomatik onayla celisiyordu; artik sunucunun mesaji basilir.
    Ok "tamam"
    Write-Progress -Activity "Bu bilgisayar Ankamon'a ekleniyor" -Completed
    Write-Host ""
    Write-Host "   ==================================================" -ForegroundColor Green
    # Sunucu yanitinin ilk satiri sonuc cumlesi, sonrakiler kaydin ozeti (bilgisayar adi, takma ad, MAC); her satir hizali basilir.
    foreach ($satir in (("$res").Trim() -split "`r?`n")) { Write-Host ("   {0}" -f $satir) -ForegroundColor Green }
    Write-Host "   Islem tamamlandi. Bu pencereyi kapatabilirsiniz." -ForegroundColor Green
    Write-Host "   ==================================================" -ForegroundColor Green
  } catch {
    Write-Progress -Activity "Bu bilgisayar Ankamon'a ekleniyor" -Completed
    $body = $null
    if ($_.ErrorDetails -and $_.ErrorDetails.Message) { $body = $_.ErrorDetails.Message.Trim() }
    elseif ($_.Exception.Response) {
      try { $sr = New-Object IO.StreamReader($_.Exception.Response.GetResponseStream()); $body = $sr.ReadToEnd().Trim() } catch {}
    }
    # Sunucunun govde mesaji son kullaniciya uygun Turkce bir aciklamadir; dogrudan gosterilir.
    if (-not $body) { $body = "Son adim tamamlanamadi." }
    Warn $body
    Write-Host "Diger adimlar tamam. Lutfen Ankamon giris ekranindan yeni bir komut alip yeniden calistirin (bu kez cok hizli olacak)." -ForegroundColor Yellow
  }
} catch {
  Write-Progress -Activity "Bu bilgisayar Ankamon'a ekleniyor" -Completed
  Write-Host "`nIslem tamamlanamadi: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host "Lutfen Ankamon giris ekranindan yeni bir komut alip yeniden deneyin." -ForegroundColor Yellow
}
