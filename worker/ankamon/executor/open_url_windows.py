# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi
# Copyright (C) 2026 Özgür Koca <ozgurkoca@gmail.com>
# https://github.com/enseitankado/ankamon
#
# Bu program özgür yazılımdır: Free Software Foundation tarafından yayımlanan
# GNU Affero Genel Kamu Lisansı'nın 3. sürümü ya da (tercihinize bağlı olarak)
# daha sonraki herhangi bir sürümü koşulları altında yeniden dağıtabilir ve/veya
# değiştirebilirsiniz.
#
# Bu program yararlı olması umuduyla dağıtılmaktadır, ancak HİÇBİR GARANTİSİ
# YOKTUR; satılabilirlik veya belirli bir amaca uygunluk garantisi dahi
# verilmez. Ayrıntılar için GNU Affero Genel Kamu Lisansı'na bakınız.
#
# Bu programla birlikte GNU Affero Genel Kamu Lisansı'nın bir kopyasını (LICENSE
# dosyası) almış olmalısınız. Almadıysanız <https://www.gnu.org/licenses/>
# adresine bakınız.
#
# Bu dosyadan (sınıf, işlev ya da işlev içi kod bloğu dahil) alınan her türlü
# parça da AGPL-3.0-or-later ile lisanslıdır: parçayı kullanan türev eser aynı
# lisansla yayımlanmalı, bu telif/atıf bildirimi ve değişiklik notu
# korunmalıdır; değiştirilmiş sürüm ağ üzerinden hizmet olarak sunulursa
# kullanıcılarına kaynak kodu sunulmalıdır (AGPLv3 madde 4, 5, 7(b) ve 13).

"""Sağ menü "Web sitesi aç" — Windows (kullanıcı isteği 2026-12-04): oturum açmış kullanıcının varsayılan tarayıcısında, tam ekran.

SSH oturumu (OpenSSH, root) oturum 0'da çalışır, kullanıcının masaüstüne pencere açamaz. Bu yüzden:
  1. Etkileşimli oturumun sahibi bulunur (Win32_ComputerSystem.UserName; yoksa explorer.exe'nin sahibi). Yoksa işlem yapılmaz
     (Linux'taki gibi "açık oturum yok").
  2. Tek seferlik zamanlanmış görev o kullanıcı adına "yalnız oturum açıkken" (LogonType Interactive — parola gerekmez, kullanıcının
     kendi oturumunda, kısıtlı yetkiyle) kaydedilir ve hemen başlatılır; görev betiği %ProgramData%\\Ankamon\\web-ac\\<görev>\\ac.ps1
     (yalnız o kullanıcıya okuma izni eklenir; Users yazamaz). Adres betiğe değil komut satırına base64 olarak gider (PowerShell
     Unicode tırnakları da tırnak sayar — adresin kod olarak yorumlanmasına yer yok).
  3. Kullanıcı oturumundaki betik: Start-Process <adres> (varsayılan tarayıcı), yeni ön plan penceresi tarayıcının olunca (ya da
     tarayıcı zaten öndeyse ~3 sn sonra; ön plan kilidi pencereyi öne getirmediyse en son başlayan tarayıcının ana penceresi)
     pencere öne alınır ve tarayıcının kendi tam ekranı için F11 gönderilir. Pencere ekranı zaten tamamen kaplıyorsa F11 basılmaz
     (yoksa tam ekrandan çıkardı). F11 YALNIZ öndeki pencerenin tarayıcı süreci olduğu doğrulanınca gönderilir — başka bir
     uygulamanın (ör. sunum) tam ekranı değiştirilmez. Tarayıcı adları: bilinen liste + kullanıcının https varsayılanı (UserChoice).
  4. Görev biter (çıkış kodu sonucu söyler), kaydı ve betik dizini silinir; önceki yarıda kalmış çalıştırmaların artıkları da.
Konsol penceresi: Windows Terminal varsayılan konsolsa "-WindowStyle Hidden" pencereyi gizlemez; bu yüzden (1809+) betik
conhost.exe içinde başlatılır, gizlenmeden önce bir an görünebilir.

Komut satırı sınırı (cmd.exe 8191 karakter; -EncodedCommand betiği ~2,7 katına çıkarır, uzun adresle aşılıyordu): komut satırında
yalnız küçük bir önyükleyici gider, betiğin kendisi SSH'nin standart girdisinden base64 olarak okunur ($input — Ansible'ın Windows
SSH bağlantısının da kullandığı yol). Gerçek Windows cihazda sınanmadı (2026-12-04): betikler pwsh ayrıştırıcısıyla denetlendi.
"""

from __future__ import annotations

import base64

from .. import platforms
from .accounts import _ssh

# Komut satırındaki önyükleyici: standart girdideki base64 betiği (UTF-8) açıp çalıştırır — kod sayfasından bağımsız.
_BOOT = "$s = $input | Out-String; iex ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($s)))"

# Kullanıcının oturumunda çalışan betik (zamanlanmış görev). Çıkış kodları: 0 F11 gönderildi, 10 zaten tam ekrandı, 11 tarayıcı
# penceresi bulunamadı/öne getirilemedi (F11 gönderilmedi), 12 tarayıcı başlatılamadı, 13 yerel çağrılar kısıtlı (yalnız açıldı).
# DİKKAT: dış betikte tek tırnaklı here-string içine gömülür — hiçbir satır '@ ile başlamamalı; satır başı # yorum sayılıp atılır.
_INNER = r"""
param([string]$b)
# Ad $u OLMAZ: PowerShell harf büyüklüğü ayırmaz, aşağıdaki $U (sınıf) adresi eziyordu (2026-12-27).
$adres = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b))
try {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -Namespace AnkamonWebAc -Name U -MemberDefinition @"
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
[DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
[DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool f);
[DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
[DllImport("user32.dll")] public static extern void keybd_event(byte v, byte s, uint f, UIntPtr e);
public struct RECT { public int L, T, R, B; }
"@
} catch {
  # Kısıtlı dil kipi (AppLocker/WDAC): yerel çağrı yok — site yine açılır, tam ekran yapılamaz.
  try { Start-Process $adres } catch { exit 12 }
  exit 13
}
$U = [AnkamonWebAc.U]
$names = @('chrome', 'msedge', 'firefox', 'opera', 'brave', 'vivaldi', 'iexplore', 'browser', 'chromium', 'librewolf', 'waterfox', 'whale', 'yandex')
try {
  $prog = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice' -ErrorAction Stop).ProgId
  $cmd = (Get-ItemProperty "Registry::HKEY_CLASSES_ROOT\$prog\shell\open\command" -ErrorAction Stop).'(default)'
  if ($cmd -match '([^\\"]+)\.exe') { $names += $Matches[1].ToLower() }
} catch {}
$mySession = (Get-Process -Id $PID).SessionId
function Own($h) {
  [uint32]$q = 0
  [void]$U::GetWindowThreadProcessId($h, [ref]$q)
  try { (Get-Process -Id $q -ErrorAction Stop).ProcessName.ToLower() } catch { '' }
}
function Front($h) {
  if ($U::IsIconic($h)) { [void]$U::ShowWindow($h, 9) }
  $f = $U::GetForegroundWindow()
  if ($f -eq $h) { return $true }
  # Ön plan kilidi: öndeki pencerenin iş parçacığına geçici bağlanılarak öne alınır.
  [uint32]$q = 0
  $t = $U::GetWindowThreadProcessId($f, [ref]$q)
  $me = $U::GetCurrentThreadId()
  [void]$U::AttachThreadInput($me, $t, $true)
  [void]$U::BringWindowToTop($h)
  [void]$U::SetForegroundWindow($h)
  [void]$U::AttachThreadInput($me, $t, $false)
  Start-Sleep -Milliseconds 300
  return ($U::GetForegroundWindow() -eq $h)
}
$before = $U::GetForegroundWindow()
try { Start-Process $adres } catch { exit 12 }
$win = [IntPtr]::Zero
$t0 = Get-Date
while (((Get-Date) - $t0).TotalSeconds -lt 12) {
  Start-Sleep -Milliseconds 300
  $fg = $U::GetForegroundWindow()
  # Yeni tarayıcı penceresi öne geldi; tarayıcı zaten öndeyse (yeni sekme) 3 sn sonra o pencere.
  if ($fg -ne [IntPtr]::Zero -and (Own $fg) -in $names -and ($fg -ne $before -or ((Get-Date) - $t0).TotalSeconds -gt 3)) { $win = $fg; break }
}
if ($win -eq [IntPtr]::Zero) {
  $p = Get-Process -Name $names -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $mySession -and $_.MainWindowHandle -ne [IntPtr]::Zero } |
    Sort-Object StartTime -Descending | Select-Object -First 1
  if (-not $p) { exit 11 }
  $win = $p.MainWindowHandle
}
# Sayfa açılmaya başlasın: erken basılan tuşu ilk açılıştaki tarayıcı kaçırır (Linux'taki gibi).
Start-Sleep -Milliseconds 2500
if (-not (Front $win)) {
  # Son çare: Alt tuşu dokunuşu bu süreci "son girdiyi alan" yapar, SetForegroundWindow'a izin verilir.
  $U::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
  $U::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
  if (-not (Front $win)) { exit 11 }
}
$r = New-Object AnkamonWebAc.U+RECT
[void]$U::GetWindowRect($win, [ref]$r)
$s = [Windows.Forms.Screen]::FromHandle($win).Bounds
# Ekranı tamamen kaplıyorsa zaten tam ekran (büyütülmüş pencere görev çubuğunu kaplamaz; otomatik gizlenen görev çubuğunda
# büyütülmüş pencere de tam ekran sayılır — F11 basılmaz).
if ($r.L -le $s.Left -and $r.T -le $s.Top -and $r.R -ge $s.Right -and $r.B -ge $s.Bottom) { exit 10 }
[Windows.Forms.SendKeys]::SendWait('{F11}')
exit 0
"""

# SSH (oturum 0, root) tarafı. Son satır "@sonuc <kod|yok|zaman|hata> [kullanıcı]" — Python iletisini kurar (betik kısa kalsın).
_OUTER = r"""
$ProgressPreference = 'SilentlyContinue'
try { __UTF8__ } catch {}
$who = (Get-CimInstance Win32_ComputerSystem).UserName
if (-not $who) {
  $p = Get-CimInstance Win32_Process -Filter "Name='explorer.exe' or Name='rs-shell.exe'" | Select-Object -First 1
  if ($p) { $o = Invoke-CimMethod -InputObject $p -MethodName GetOwner; if ($o.User) { $who = "$($o.Domain)\$($o.User)" } }
}
if (-not $who) { '@sonuc yok'; exit 0 }
$tp = '\Ankamon\'
$d = Join-Path $env:ProgramData 'Ankamon\web-ac'
# Önceki yarıda kalmış çalıştırmaların artıkları (SSH bağlantısı koptuysa finally çalışmamış olabilir).
Get-ScheduledTask -TaskPath $tp -ErrorAction SilentlyContinue | Where-Object { $_.TaskName -like 'Ankamon-WebAc-*' -and $_.State -ne 'Running' } |
  Unregister-ScheduledTask -Confirm:$false -ErrorAction SilentlyContinue
Get-ChildItem $d -Directory -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -lt (Get-Date).AddMinutes(-10) } |
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
$n = 'Ankamon-WebAc-' + [guid]::NewGuid().ToString('N')
$w = Join-Path $d $n
$null = New-Item -ItemType Directory -Force $w
$f = Join-Path $w 'ac.ps1'
Set-Content -LiteralPath $f -Encoding UTF8 -Value @'
__INNER__
'@
$null = icacls $w /grant "${who}:(OI)(CI)RX"
$arg = "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$f`" __URL__"
$exe = 'powershell.exe'
if ([Environment]::OSVersion.Version.Build -ge 17763 -and (Test-Path "$env:windir\System32\conhost.exe")) { $arg = "powershell.exe $arg"; $exe = 'conhost.exe' }
try {
  $a = New-ScheduledTaskAction -Execute $exe -Argument $arg
  $pr = New-ScheduledTaskPrincipal -UserId $who -LogonType Interactive -RunLevel Limited
  $s = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 2)
  $null = Register-ScheduledTask -TaskName $n -TaskPath $tp -Action $a -Principal $pr -Settings $s -Force
  Start-ScheduledTask -TaskName $n -TaskPath $tp
  # 267011 (0x41303) henüz çalışmadı, 267009 (0x41301) çalışıyor; sonra kullanıcı betiğinin çıkış kodu.
  $end = (Get-Date).AddSeconds(45)
  do {
    Start-Sleep -Milliseconds 500
    $rc = (Get-ScheduledTaskInfo -TaskName $n -TaskPath $tp).LastTaskResult
    $st = (Get-ScheduledTask -TaskName $n -TaskPath $tp).State
  } while (($rc -eq 267011 -or $rc -eq 267009 -or $st -eq 'Running' -or $st -eq 'Queued') -and (Get-Date) -lt $end)
  if ($rc -eq 267011 -or $rc -eq 267009) {
    Stop-ScheduledTask -TaskName $n -TaskPath $tp -ErrorAction SilentlyContinue
    "@sonuc zaman $who"
  } else { "@sonuc $rc $who" }
} catch {
  "Hata: $($_.Exception.Message)"
  "@sonuc hata $who"
} finally {
  Unregister-ScheduledTask -TaskName $n -TaskPath $tp -Confirm:$false -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $w -Recurse -Force -ErrorAction SilentlyContinue
}
"""

# @sonuc kodu → (durum, ileti). Linux'taki gibi: tam ekran yapılamasa da site açıldıysa başarılı sayılır.
_RESULTS = {
    "0": ("ok", "Açıldı ({who} oturumu, varsayılan tarayıcı): tam ekran."),
    "10": ("ok", "Açıldı ({who} oturumu, varsayılan tarayıcı): tarayıcı zaten tam ekrandaydı."),
    "11": ("ok", "Site açıldı ({who} oturumu), tam ekran yapılamadı: tarayıcı penceresi bulunamadı ya da öne getirilemedi."),
    "13": ("ok", "Site açıldı ({who} oturumu), tam ekran yapılamadı: PowerShell yerel çağrıları kısıtlı (Constrained Language)."),
    "12": ("failed", "Site açılamadı: varsayılan tarayıcı başlatılamadı ({who} oturumu)."),
    "yok": ("ok", "Bu cihazda açık oturum yok; site açılmadı."),
    "zaman": ("failed", "Site açılamadı: kullanıcı oturumundaki görev zamanında bitmedi ({who} oturumu)."),
    "hata": ("failed", "Site açılamadı: kullanıcı oturumunda görev oluşturulamadı ({who} oturumu)."),
}


def _compact(script: str) -> str:
    """Girinti ve satır başı yorumları atılır (gömülü here-string'lerin içeriği de — C# ve betik buna dayanıklı)."""
    return "\n".join(s for s in (line.strip() for line in script.splitlines()) if s and not s.startswith("#"))


def command(url: str) -> tuple[str, bytes]:
    """SSH komut satırı (önyükleyici, -EncodedCommand) ve uzak komutun standart girdisine yazılacak betik (base64)."""
    script = _compact(_OUTER).replace("__UTF8__", platforms.POWERSHELL_UTF8).replace("__INNER__", _compact(_INNER)).replace(
        "__URL__", base64.b64encode(url.encode("utf-8")).decode("ascii"))
    return platforms.powershell_command(_BOOT), base64.b64encode(script.encode("utf-8")) + b"\n"


def open_site(device: dict, user: str, password: str, url: str) -> dict:
    """Döner: {"status", "rc", "output"} (bkz. accounts._ssh)."""
    cmd, stdin = command(url)
    res = _ssh(device, user, password, cmd, timeout=75, stdin=stdin)
    if res["status"] != "ok" and res.get("rc") in (None, 5, 255):
        return res
    lines = [line.strip() for line in (res.get("output") or "").splitlines() if line.strip()]
    last = next((line for line in reversed(lines) if line.startswith("@sonuc ")), None)
    if last is None:
        return {"status": "failed", "rc": res.get("rc"), "output": "\n".join(lines) or "Windows betiği sonuç vermedi."}
    parts = last.split(" ", 2)
    code, who = parts[1], (parts[2] if len(parts) > 2 else "?")
    status, text = _RESULTS.get(code, ("failed", f"Site açılamadı: kullanıcı oturumundaki görev {code} koduyla bitti ({{who}} oturumu)."))
    extra = [line for line in lines if not line.startswith("@sonuc ")]
    return {"status": status, "rc": res.get("rc"), "output": "\n".join(extra + [text.format(who=who)])}
