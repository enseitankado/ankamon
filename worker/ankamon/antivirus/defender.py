# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Ankamon — ETAP akıllı tahtaları için merkezi log, izleme ve yönetim sunucusu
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

"""Windows: Microsoft Defender özel taraması (MpCmdRun -Scan -ScanType 3 -DisableRemediation: yalnız bildir).

Tarama SYSTEM hesabıyla bir zamanlanmış görevde sürer (SSH kapansa da devam eder); konumlar sırayla taranır, ilerleme konum
düzeyindedir ve yarıda kalırsa bitmemiş konumdan sürer. Defender'ın dosya düzeyinde duraklatması yoktur. Karantina Defender'ın
kendi karantinasıdır (düzeltmeli tek dosya taraması / -Restore). Ders ve oturum denetimi cihazdaki betikte de yapılır.
"""

from __future__ import annotations

import json

from . import remote, store

DIR = r"C:\ProgramData\Ankamon\av"

# Cihazda çalışan betik: plan.json'daki konumları sırayla tarar; status.json ve out.txt yazar.
_RUNNER = r'''
$d='C:\ProgramData\Ankamon\av'
$plan=Get-Content "$d\plan.json" -Raw -Encoding UTF8 | ConvertFrom-Json
$mp=(Get-ChildItem "$env:ProgramData\Microsoft\Windows Defender\Platform\*\MpCmdRun.exe" -ErrorAction SilentlyContinue | Sort-Object FullName | Select-Object -Last 1).FullName
if(-not $mp){ $mp="$env:ProgramFiles\Windows Defender\MpCmdRun.exe" }
$st=@{id=$plan.id; done=0; total=$plan.paths.Count; area=''; finished=''; found=@(); errors=0; level=0}
if(Test-Path "$d\state.json"){ $o=Get-Content "$d\state.json" -Raw -Encoding UTF8 | ConvertFrom-Json; if($o.id -eq $plan.id){ $st.done=[int]$o.done; $st.errors=[int]$o.errors; $st.found=@($o.found) } }
function Save($f){ $st | ConvertTo-Json -Depth 5 | Set-Content "$d\$f.tmp" -Encoding UTF8; Move-Item "$d\$f.tmp" "$d\$f" -Force }
function Level { $l=[int]$plan.level; if(Test-Path "$d\control.json"){ try{ $c=Get-Content "$d\control.json" -Raw | ConvertFrom-Json; $l=[int]$c.level; $script:stop=$c.stop }catch{} }
  $now=Get-Date; $dow=[int]$now.DayOfWeek; if($dow -eq 0){$dow=7}; $hm=$now.ToString('HH:mm'); $busy=$false
  if($plan.lesson_days -contains $dow){ foreach($x in $plan.lessons){ if($x[0] -le $hm -and $hm -lt $x[1]){ $busy=$true } } }
  if(@(Get-Process explorer -ErrorAction SilentlyContinue).Count){ $busy=$true }
  if($busy -and $l -gt 1){ 1 } else { $l } }
$script:stop=''
while($st.done -lt $st.total){
  $st.level=Level; if($script:stop){ break }
  $p=$plan.paths[$st.done]; $st.area=$p; Save 'status.json'
  if(-not (Test-Path -LiteralPath $p)){ $st.errors++; $st.done++; Save 'state.json'; continue }
  $psi=New-Object Diagnostics.ProcessStartInfo; $psi.FileName=$mp; $psi.UseShellExecute=$false; $psi.RedirectStandardOutput=$true; $psi.CreateNoWindow=$true
  $psi.Arguments='-Scan -ScanType 3 -File "'+$p.TrimEnd('\')+$(if($p.Length -le 3){'\\'}else{''})+'" -DisableRemediation'
  $pr=[Diagnostics.Process]::Start($psi); $task=$pr.StandardOutput.ReadToEndAsync()
  while(-not $pr.WaitForExit(3000)){ $l=Level; $st.level=$l
    try{ $pr.PriorityClass=@('Idle','Idle','Idle','BelowNormal','Normal','Normal')[$l] }catch{}
    Save 'status.json'; if($script:stop){ try{ $pr.Kill() }catch{}; break } }
  if($script:stop){ break }
  $txt=$task.Result; $name=''; $res=$false; $hit=$false
  foreach($line in $txt -split "`r?`n"){
    if($line -match '^\s*Threat\s*:\s*(.+)$'){ $name=$Matches[1].Trim(); $res=$false }
    elseif($line -match '^\s*Resources\s*:'){ $res=$true }
    elseif($res -and $line -match '^\s*(file|containerfile|process|regkey|startup)\s*:\s*_?(.+)$'){ if($Matches[1] -eq 'file'){ $here=($Matches[2].Trim() -split '->')[0]; if(-not @($st.found | Where-Object { $_.path -eq $here -and $_.sig -eq $name }).Count){ $st.found+=@{ path=$here; sig=$name } }; $hit=$true } } }
  # 2: zararlı bulundu YA DA tarama başarısız — bulgu okunamadıysa hata sayılır.
  if($pr.ExitCode -notin 0,2 -or ($pr.ExitCode -eq 2 -and -not $hit)){ $st.errors++ }
  $st.done++; Save 'state.json'
}
$st.finished=if($script:stop -eq 'cancel'){'cancelled'}elseif($script:stop){'paused'}elseif($st.errors -and $st.errors -ge $st.total){'error'}elseif($st.errors){'partial'}else{'done'}
Save 'state.json'; Save 'status.json'
'''

_PLAN = r'''
$out=@{}
$s=Get-MpComputerStatus -ErrorAction SilentlyContinue
if(-not $s -or -not $s.AntivirusEnabled){ $out.error='Microsoft Defender kapalı ya da başka bir antivirüs kullanılıyor.' } else {
  $out.sig=[string]$s.AntivirusSignatureVersion; $out.engine=[string]$s.AMEngineVersion; $out.age=[int]$s.AntivirusSignatureAge
  $sys=$env:SystemDrive+'\'; $p=@("$env:SystemDrive\Users","$env:SystemRoot\Temp")
  Get-CimInstance Win32_LogicalDisk | Where-Object { $_.DriveType -in 2,3 -and ($_.DeviceID+'\') -ne $sys -and $_.FileSystem } | ForEach-Object { $p+=($_.DeviceID+'\') }
  $p+="$env:ProgramData\Microsoft\Windows\Start Menu\Programs\Startup"; $p+=$sys; $out.paths=$p
  try{ $out.rtp=[bool]$s.RealTimeProtectionEnabled }catch{} }
$out | ConvertTo-Json -Compress'''


def _q(text: str) -> str:
    return "'" + text.replace("'", "''") + "'"


def prepare(access, ip: str) -> dict:
    return json.loads(remote.powershell(access, ip, _PLAN, timeout=90).decode("utf-8-sig", "replace").strip())


def start(access, scan: dict, cfg: dict, paths: list[str]) -> None:
    plan = {"id": scan["id"], "paths": paths, "level": scan["level"], "lessons": cfg["lessons"], "lesson_days": cfg["lesson_days"]}
    script = (
        f"$d='{DIR}'; New-Item -ItemType Directory -Force $d | Out-Null\n"
        "icacls $d /inheritance:r /grant '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null\n"
        "Stop-ScheduledTask -TaskName AnkamonAntivirus -ErrorAction SilentlyContinue\n"
        "Remove-Item \"$d\\control.json\",\"$d\\status.json\" -ErrorAction SilentlyContinue\n"
        f"Set-Content \"$d\\plan.json\" -Encoding UTF8 -Value {_q(json.dumps(plan, ensure_ascii=False))}\n"
        f"Set-Content \"$d\\run.ps1\" -Encoding UTF8 -Value {_q(_RUNNER)}\n"
        "$a=New-ScheduledTaskAction -Execute powershell.exe -Argument \"-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `\"$d\\run.ps1`\"\"\n"
        "$s=New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Days 2) -Priority 8\n"
        "Register-ScheduledTask -TaskName AnkamonAntivirus -Action $a -Settings $s -User SYSTEM -RunLevel Highest -Force | Out-Null\n"
        "Start-ScheduledTask -TaskName AnkamonAntivirus")
    remote.powershell_stdin(access, scan["ip"], script, timeout=90)


def poll(conn, access, scan: dict) -> tuple[str, dict]:
    out = remote.powershell(access, scan["ip"], (
        f"$d='{DIR}'; $t=Get-ScheduledTask -TaskName AnkamonAntivirus -ErrorAction SilentlyContinue; "
        "if($t -and $t.State -eq 'Running'){'aktif'}else{'durdu'}; "
        "if(Test-Path \"$d\\status.json\"){Get-Content \"$d\\status.json\" -Raw -Encoding UTF8}"), timeout=60).decode("utf-8-sig", "replace")
    first, _, rest = out.strip().partition("\n")
    try:
        st = json.loads(rest)
    except ValueError:
        st = {}
    if st and st.get("id") != scan["id"]:
        return "yok", {}
    if st:
        for f in st.get("found") or []:
            store.finding(conn, scan, path=str(f.get("path", "")), area="user", package=False, sha256="", size=0, signature=str(f.get("sig", "")))
        store.update(conn, scan["id"], phase="taranıyor (Defender)", area=str(st.get("area", "")), files_total=int(st.get("total") or 0),
                     files_done=int(st.get("done") or 0), found=len(st.get("found") or []), skipped_error=int(st.get("errors") or 0),
                     level_effective=int(st.get("level") or 0) or None,
                     level_reason="ders saati ya da açık oturum" if st.get("level") and st["level"] < scan["level"] else "")
    return first.strip(), st


def control(access, scan: dict, level: int, stop: str = "") -> None:
    data = json.dumps({"level": level, "stop": stop})
    remote.powershell(access, scan["ip"], f"Set-Content '{DIR}\\control.json' -Value {_q(data)}", timeout=60)


def finish(access, scan: dict) -> None:
    remote.powershell(access, scan["ip"], "Unregister-ScheduledTask -TaskName AnkamonAntivirus -Confirm:$false -ErrorAction SilentlyContinue; "
                      f"Remove-Item '{DIR}\\plan.json','{DIR}\\run.ps1','{DIR}\\status.json','{DIR}\\state.json','{DIR}\\control.json' -ErrorAction SilentlyContinue; exit 0",
                      timeout=60)


_MP = ("$mp=(Get-ChildItem \"$env:ProgramData\\Microsoft\\Windows Defender\\Platform\\*\\MpCmdRun.exe\" -ErrorAction SilentlyContinue | "
       "Sort-Object FullName | Select-Object -Last 1).FullName; if(-not $mp){ $mp=\"$env:ProgramFiles\\Windows Defender\\MpCmdRun.exe\" }\n")


def remediate(access, ip: str, path: str) -> dict:
    """Dosyayı Defender'a düzeltmeli taratır: Defender kendi karantinasına alır."""
    out = remote.powershell(access, ip, _MP + (
        f"$f={_q(path)}; if(-not (Test-Path -LiteralPath $f)){{ 'gone'; exit 0 }}\n"
        "& $mp -Scan -ScanType 3 -File $f | Out-Null; Start-Sleep 3; if(Test-Path -LiteralPath $f){ 'kaldi' } else { 'tamam' }"), timeout=300)
    word = out.decode("utf-8-sig", "replace").strip().splitlines()[-1:] or [""]
    return {"tamam": {"ok": True}, "gone": {"ok": False, "code": "gone", "error": "Dosya artık yok."}}.get(
        word[0], {"ok": False, "code": "error", "error": "Defender dosyayı kaldırmadı."})


def restore(access, ip: str, path: str) -> dict:
    out = remote.powershell(access, ip, _MP + (
        f"$f={_q(path)}; & $mp -Restore -FilePath $f | Out-Null; Start-Sleep 2; if(Test-Path -LiteralPath $f){{ 'tamam' }} else {{ 'olmadi' }}"),
        timeout=180)
    ok = out.decode("utf-8-sig", "replace").strip().endswith("tamam")
    return {"ok": ok, "code": "error", "error": "" if ok else "Defender geri yükleyemedi."}
