# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# Windows: kablolu kartta sihirli paketle uyandırma — kapalı, uyku ve hazırda beklemeden (kullanıcı isteği 2026-12-03).
# Katılım betiği ilk adımda bunu çalıştırır (EnrollApi::wolScript ile gömülür): exit kullanılmaz, hata throw ile.
$ProgressPreference = 'SilentlyContinue'   # NetAdapter ilerleme kayıtları SSH çıktısına CLIXML olarak düşmesin
$n = 0
foreach ($a in @(Get-NetAdapter -Physical | ? { "$($_.PhysicalMediaType) $($_.InterfaceDescription)" -notmatch '802\.11|Wireless|Wi-?Fi|WLAN|Bluetooth' })) {
  $c = 0
  try { Set-NetAdapterPowerManagement -Name $a.Name -WakeOnMagicPacket Enabled -EA Stop } catch {}
  # Sürücü ayarları (varsa): S5WakeOnLan/WakeFromS5 = kapalıyken uyan; ModernStandby = beklemede uyan.
  foreach ($k in '*WakeOnMagicPacket', 'S5WakeOnLan', 'WakeFromS5', '*ModernStandbyWoLMagicPacket', 'EnablePME') {
    $p = Get-NetAdapterAdvancedProperty -Name $a.Name -RegistryKeyword $k -EA SilentlyContinue
    if ($p -and "$($p.RegistryValue)" -ne '1') {
      try { Set-NetAdapterAdvancedProperty -Name $a.Name -RegistryKeyword $k -RegistryValue 1 -NoRestart -EA Stop; $c++ } catch {}
    }
  }
  # Aygıt Yöneticisi: "Bu aygıtın bilgisayarı uyandırmasına izin ver" + "yalnız sihirli paket uyandırabilsin".
  foreach ($w in @(@('MSPower_DeviceWakeEnable', 'Enable'), @('MSNdis_DeviceWakeOnMagicPacketOnly', 'EnableWakeOnMagicPacketOnly'))) {
    Get-CimInstance -Namespace root/wmi -ClassName $w[0] -EA SilentlyContinue |
      ? { $_.InstanceName.StartsWith($a.PnPDeviceID, 'OrdinalIgnoreCase') -and -not $_.($w[1]) } |
      % { Set-CimInstance -InputObject $_ -Property @{ $w[1] = $true } -EA SilentlyContinue }
  }
  $m = (Get-NetAdapterPowerManagement -Name $a.Name -EA SilentlyContinue).WakeOnMagicPacket
  "{0} ({1}, {2}): sihirli paket {3}{4}" -f $a.Name, $a.InterfaceDescription, $a.MacAddress, $m,
    $(if ($c) { "; $c surucu ayari yeniden baslatinca etkin" } else { '' })
  $n++
}
# Hızlı başlatma (hibrit kapatma) çoğu kartta kapalıyken uyandırmayı engeller; Modern Standby'da beklemede ağ açık kalsın.
Set-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Power' HiberbootEnabled 0 -Type DWord -EA SilentlyContinue
powercfg /setacvalueindex SCHEME_CURRENT SUB_NONE CONNECTIVITYINSTANDBY 1 2>&1 | Out-Null
powercfg /setactive SCHEME_CURRENT 2>&1 | Out-Null
$global:LASTEXITCODE = 0
if (-not $n) { throw 'Kablolu ag karti bulunamadi; bu bilgisayar agdan uyandirilamaz.' }
'Tamam: hizli baslatma kapatildi. BIOS ayarlarinda Wake on LAN acik olmalidir.'
