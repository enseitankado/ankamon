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

"""Sorun tespiti: seçilen cihazları denetler (runner PARALEL çalıştırır — whoami.dynamic_concurrency), cihaz başına bulgu listesi üretir.

Arayüz: "Sorun tespiti" sayfası (frontend page/Diagnose.js — Cihazlar grid'inin kendisinden türetilmiş).
Görev türü "diagnose" (bkz. runner, backend JobsApi). Her cihaza TEK SSH turu: hwfacts.SCRIPT (donanım
+ SMART — Bilgi kartıyla aynı; sonuç devices.facts'e de yazılır, önbellek tazelenir) + CHECK_SCRIPT (ek
sistem denetimleri). Filo karşılaştırmaları (RAM/disk ortalaması, sıcaklık ortalaması) veritabanından:
kayıtlı TÜM cihazların son donanım bilgisi ve son 24 saatin sensör verisi — yalnız seçilenler değil.

Linux dışı aileler (kullanıcı isteği 2026-12-30: sorun kontrolü Windows istemcilerde de): betik ve değerlendirme eklentide —
ext/<ad>/worker/diagnose_family.py (bkz. family_module). Aynı görev, aynı rapor biçimi, aynı otomatik takvim.

Bulgu düzeyleri: ok (sorun yok), info (bilgi), warn (dikkat), bad (acil). Cihazın genel düzeyi en kötü
bulgusudur. Sonuç job_targets.output'a JSON olarak yazılır: {"level", "checks": [{group, title, level,
detail, advice}], "collected_at"}.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import time

from .. import ext, platforms
from . import hwfacts, session_family, target_steps

# Kernel günlüğü SON 7 GÜNDEN okunur (yalnız bu açılıştan değil): disk takılıp cihaz yeniden
# başlatılınca hata kanıtı önceki açılışta kalır — yine de görünmeli.
# "Başarısız servisler" denetiminde sayılmayan servisler (kullanıcı isteği): openipmi sunucu donanımı
# (IPMI) içindir, cihazlarda BMC olmadığından her açılışta başarısız görünür — sorun değildir.
_IGNORED_UNITS = {"openipmi.service"}

_IO_RE = r"I/O error|ata[0-9.]+: (failed command|exception)|EXT4-fs error|link is slow to respond|Buffer I/O error|blk_update_request"
# Disk G/Ç hatası satırları cihazın KENDİ diski ile cihaza takılan USB bellek / harici disk diye ayrılır (kullanıcı
# bildirimi 2026-11-09: B-ELK.ATL3'te "6 disk G/Ç hatası … sdb1" Acil görünüp SATA kablosu önerilmişti; sdb1 düzgün
# çıkarılmadan sökülen FAT/exFAT USB bellekti — "device offline error … lost async page write"). Aygıt adı (sda/sdb)
# açılıştan açılışa değişir (USB bellek takılıyken açılınca sda olabiliyor), bu yüzden ayrım HER AÇILIŞIN kendi çekirdek
# günlüğünden yapılır ("Linux version" satırı yeni açılış): o açılışta "scsi hostN: usb-storage" ile bağlanan ya da
# "Attached SCSI removable disk" denen aygıt ve exFAT birimi USB'dir. FAT tek başına kanıt DEĞİL: cihazın kendi
# diskindeki EFI bölümü (sda1) de FAT'tır. Kanıtı olmayan her satır (ataN, kök disk…) cihazın diski sayılır.
# Çıktı: dahili sayı, dahili son satır, USB sayı, USB son satır, hatalı bellek(ler)in kimliği (alt alta; ";" ayraçlı). LC_ALL=C şart: Türkçe yerelde tolower("I")
# "ı" verir ve "I/O error" hiç eşleşmezdi.
_IO_AWK = r"""
function flush(  i, l, d, x) {
  for (i = 1; i <= n; i++) {
    l = L[i]; d = ""
    if (match(l, /sd[a-z]+/)) d = substr(l, RSTART, RLENGTH)
    if (d != "" && usb[d]) {
      uc++; us = l; x = describe(d)
      if (x != "" && index(";" devs ";", ";" x ";") == 0) devs = (devs == "" ? x : devs ";" x)
    } else { ic++; is = l }
  }
  n = 0; split("", usb); split("", uh); split("", dport); split("", dhost); split("", lab)
  split("", vid); split("", man); split("", prod); split("", ser); split("", smod); split("", hport)
}
# Bellek kimliği: üretici/ürün (USB, yoksa SCSI modeli), USB kimliği, seri no, birim adı (udisksd bağlama yolu).
function describe(d,  p, h, name, out, v) {
  p = dport[d]; h = dhost[d]
  name = man[p]; if (prod[p] != "") name = (name == "" ? prod[p] : name " " prod[p])
  if (name == "" && smod[h] != "") name = smod[h]
  out = (name == "" ? "USB bellek" : name)
  if (vid[p] != "") out = out ", USB kimliği " vid[p]
  if (ser[p] != "") out = out ", seri no " ser[p]
  v = lab[d]
  if (v != "") out = out (v ~ /^[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}$|^[0-9a-fA-F-]{32,36}$/ ? ", etiketsiz birim (UUID " v ")" : ", birim adı \"" v "\"")
  return out
}
function after(s, key,  i) { i = index(s, key); return i ? substr(s, i + length(key)) : "" }
/kernel: Linux version / { flush() }
/ usb [0-9]+-[0-9.]+: New USB device found, idVendor=/ {
  if (match($0, / usb [0-9]+-[0-9.]+:/)) { pp = substr($0, RSTART + 5, RLENGTH - 6)
    v1 = after($0, "idVendor="); v1 = substr(v1, 1, 4); v2 = after($0, "idProduct="); v2 = substr(v2, 1, 4); vid[pp] = v1 ":" v2 }
}
/ usb [0-9]+-[0-9.]+: (Manufacturer|Product|SerialNumber): / {
  if (match($0, / usb [0-9]+-[0-9.]+:/)) { pp = substr($0, RSTART + 5, RLENGTH - 6)
    if ($0 ~ /: Manufacturer: /) man[pp] = after($0, ": Manufacturer: ")
    else if ($0 ~ /: Product: /) prod[pp] = after($0, ": Product: ")
    else ser[pp] = after($0, ": SerialNumber: ") }
}
/scsi host[0-9]+: usb-storage/ {
  if (match($0, /scsi host[0-9]+/)) { hh = substr($0, RSTART + 9, RLENGTH - 9); uh[hh] = 1
    pp = after($0, ": usb-storage "); sub(/:.*/, "", pp); hport[hh] = pp }
}
/ scsi [0-9]+:[0-9]+:[0-9]+:[0-9]+: Direct-Access / {
  if (match($0, / scsi [0-9]+:/)) { hh = substr($0, RSTART + 6, RLENGTH - 7); m = after($0, "Direct-Access")
    sub(/ +PQ: .*/, "", m); gsub(/  +/, " ", m); sub(/^ +/, "", m); smod[hh] = m }
}
/ sd [0-9]+:[0-9]+:[0-9]+:[0-9]+: \[sd[a-z]+\]/ {
  h = ""
  if (match($0, / sd [0-9]+:/)) h = substr($0, RSTART + 4, RLENGTH - 5)
  if (match($0, /\[sd[a-z]+\]/)) { d = substr($0, RSTART + 1, RLENGTH - 2); dhost[d] = h
    if ((h in uh) || $0 ~ /removable/) { usb[d] = 1; dport[d] = hport[h] } }
}
/exFAT-fs \(sd[a-z]+/ { if (match($0, /\(sd[a-z]+/)) usb[substr($0, RSTART + 1, RLENGTH - 1)] = 1 }
/udisksd.*Mounted \/dev\/sd[a-z]+[0-9]* at / {
  if (match($0, /\/dev\/sd[a-z]+/)) { d = substr($0, RSTART + 5, RLENGTH - 5); v = after($0, " at ")
    sub(/ on behalf of .*/, "", v); sub(/\.$/, "", v); sub(/.*\//, "", v); lab[d] = v }
}
/ kernel: / && tolower($0) ~ re { L[++n] = $0 }
END { flush(); print ic + 0; print is; print uc + 0; print us; print devs }
"""
CHECK_SCRIPT = r"""
export LC_ALL=C
echo "DG_FAILED_UNITS=$(systemctl --failed --no-legend --plain 2>/dev/null | awk '{print $1}' | paste -sd, -)"
k=$(journalctl -k --since "-7 days" -q --no-pager 2>/dev/null)
j=$(journalctl --since "-7 days" -q --no-pager _TRANSPORT=kernel + SYSLOG_IDENTIFIER=udisksd 2>/dev/null)
[ -n "$j" ] || j=$k
io=$(printf '%s\n' "$j" | LC_ALL=C awk -v re="$(printf '%s' '__IO__' | LC_ALL=C tr 'A-Z' 'a-z')" '__AWK__')
echo "DG_IO_ERRORS=$(printf '%s\n' "$io" | sed -n 1p)"
echo "DG_IO_SAMPLE=$(printf '%s\n' "$io" | sed -n 2p | cut -c1-200)"
echo "DG_USB_IO_ERRORS=$(printf '%s\n' "$io" | sed -n 3p)"
echo "DG_USB_IO_SAMPLE=$(printf '%s\n' "$io" | sed -n 4p | cut -c1-200)"
echo "DG_USB_IO_DEVICES=$(printf '%s\n' "$io" | sed -n 5p | cut -c1-400)"
echo "DG_OOM=$(printf '%s\n' "$k" | grep -ciE 'out of memory|oom-kill')"
echo "DG_THROTTLE=$(printf '%s\n' "$k" | grep -ciE 'temperature above threshold|clock throttled')"
echo "DG_ROOT_RO=$(awk '$2=="/"{split($4,o,","); print (o[1]=="ro")?1:0; exit}' /proc/mounts)"
echo "DG_INODE_PCT=$(df -Pi / 2>/dev/null | awk 'NR==2{gsub("%","",$5); print $5}')"
echo "DG_NTP_SYNC=$(timedatectl show -p NTPSynchronized --value 2>/dev/null)"
echo "DG_REBOOT_REQUIRED=$([ -f /var/run/reboot-required ] && echo 1 || echo 0)"
echo "DG_LOAD15=$(awk '{print $3}' /proc/loadavg)"
echo "DG_DPKG_BROKEN=$(dpkg --audit 2>/dev/null | grep -c '^ ')"
echo "DG_SWAP=$(swapon --show=NAME --noheadings 2>/dev/null | paste -sd, -)"
# Güncellemesi gelen paketler: cihazdaki MEVCUT paket listesinden (apt update ÇALIŞTIRILMAZ — tarama ağa
# bağlı kalmasın, MEB filtresinde takılmasın). Listenin yaşı ayrıca bildirilir: eskiyse sayı eksik olabilir.
u=$(apt list --upgradable 2>/dev/null | grep -F '[upgradable from')
echo "DG_UPG_COUNT=$(printf '%s' "$u" | grep -c .)"
echo "DG_UPG_SECURITY=$(printf '%s\n' "$u" | grep -c -- '-security')"
echo "DG_UPG_SAMPLE=$(printf '%s\n' "$u" | cut -d/ -f1 | head -n 8 | paste -sd, -)"
echo "DG_APT_LISTS_AT=$(find /var/lib/apt/lists -maxdepth 1 -name '*Packages*' -printf '%T@\n' 2>/dev/null | sort -n | tail -n 1 | cut -d. -f1)"
# Donanım sensörleri (hwmon): her satır "DGS <yonga> <dosya> <ham değer> <etiket>" — fan devri, gerilimler
# (CMOS pili), Super I/O ve ACPI sıcaklıkları. Super I/O sürücüsü yüklü değilse fan/pil satırı çıkmaz
# (bkz. actions/node-exporter, Super I/O adımı).
for h in /sys/class/hwmon/hwmon*; do
  n=$(cat "$h/name" 2>/dev/null)
  for f in "$h"/fan*_input "$h"/in*_input "$h"/temp*_input; do
    [ -r "$f" ] || continue
    b=${f%_input}
    echo "DGS $n $(basename "$f") $(cat "$f" 2>/dev/null) $(cat "${b}_label" 2>/dev/null | tr ' ' '_')"
  done
done
# O anki en çok işlemci kullanan süreçler (1 sn'lik örnek — top'un 2. turu): "DGP %cpu komut".
top -b -n 2 -d 1 -o %CPU -w 200 2>/dev/null | awk '/^top -/{n++} n==2 && /^ *PID/{p=1; next} n==2 && p && c<3 {c++; print "DGP", $9, $12}'
# Saat sapması için: açılıştan beri geçen süre ve cihazın saati — EN SONDA (yukarıdaki komutlar birkaç sn
# sürer; sunucu saati SSH döner dönmez alınır, bkz. _ssh DG_SERVER_EPOCH) ki fark gerçek sapmayı versin.
echo "DG_UPTIME=$(cut -d. -f1 /proc/uptime)"
echo "DG_EPOCH=$(date +%s)"
""".replace("__IO__", _IO_RE).replace("__AWK__", _IO_AWK)

# Ara adımlar (kullanıcı isteği 2026-11-26: Denetle ▸ ② Tara ilerlemesi cihaz içindeki adımları da yansıtsın — bkz.
# target_steps): cihaz betiği her bölümün başında "@@STEP <sıra> <ad>" basar, _ssh onu job_targets.progress'e yazar ve
# çıktıdan ayıklar. Bağlantı (0) ve değerlendirme (son) sunucu tarafında. Çapa bulunamazsa (hwfacts betiği değişirse)
# o işaret konmaz — sıra numarası yazıldığından sonraki adımlar kaymaz.
_STEP_MARK = "@@STEP "
_STEPS = [
    (None, "Bağlanılıyor"),
    ("", "Donanım bilgisi okunuyor"),
    ("# SMART:", "Disk sağlığı (SMART) okunuyor"),
    ("# --- Bilgi kartı", "Disk bölümleri ve UEFI okunuyor"),
    ('echo "DG_FAILED_UNITS', "Başarısız servisler denetleniyor"),
    ('k=$(journalctl -k', "Çekirdek günlüğü taranıyor (son 7 gün)"),
    ('echo "DG_ROOT_RO', "Sistem durumu denetleniyor"),
    ("u=$(apt list", "Bekleyen güncellemeler sayılıyor"),
    ("for h in /sys/class/hwmon", "Donanım sensörleri okunuyor"),
    ("top -b -n 2", "İşlemci kullanımı örnekleniyor"),
    (None, "Bulgular değerlendiriliyor"),
]
STEP_COUNT = len(_STEPS)


def family_module(family: str | None, disabled=frozenset()):
    """Linux dışı ailenin sorun tespiti: kapalı olmayan bir eklentinin worker/diagnose_family.py modülü; yoksa None (işlev o ailede
    yok). Modül: FAMILY (aile adı), SESSION_SCRIPT (ext/<ad>/session/ betiğinin adı — hwfacts satırları + DG_/DGS/DGP satırları +
    "@@STEP <sıra> <ad>" işaretleri), STEPS (adım adları; ilki bağlantı, sonuncusu değerlendirme), TIMEOUT (sn), HISTORY (history'ye
    ek seçenekler) ve evaluate(core, device_id, facts, output, fl, hist) → bulgular; core bu modüldür (ortak denetimler)."""
    for name, mod in ext.modules("diagnose_family.py"):
        if name not in disabled and getattr(mod, "FAMILY", None) == family and callable(getattr(mod, "evaluate", None)):
            return mod
    return None


def supported(family: str | None, disabled=frozenset()) -> bool:
    """Bu ailede sorun tespiti yapılabilir mi (Linux: çekirdek; öteki aileler: etkin bir eklentinin modülü)."""
    return (family or "linux") == "linux" or family_module(family, disabled) is not None


def step_count(family: str | None = None, disabled=frozenset()) -> int:
    mod = None if (family or "linux") == "linux" else family_module(family, disabled)
    return len(mod.STEPS) if mod else STEP_COUNT


def _with_steps(script: str) -> str:
    for index, (anchor, text) in enumerate(_STEPS):
        if anchor is None:
            continue
        line = f'echo "{_STEP_MARK}{index} {text}"\n'
        if anchor == "":
            script = line + script
            continue
        pos = script.find("\n" + anchor)
        if pos >= 0:
            script = script[:pos + 1] + line + script[pos + 1:]
    return script


SCRIPT = _with_steps(hwfacts.script() + CHECK_SCRIPT)

LEVELS = ["ok", "info", "warn", "bad"]

# Super I/O (anakart donanım izleme yongası) hwmon adları — fan devri, CMOS pili ve anakart sıcaklığı
# yalnız bunlardan gelir (bkz. backend Core/DeviceSensors.php).
_SUPERIO = ("it87", "it86", "nct6", "f71", "w836")

# Kasa içi (anakart/ortam) sıcaklığı — Super I/O temp1, yoksa ACPI termal bölge.
CASE_WARN_C = 50
# Paket listesi (apt update) bu kadar gün yenilenmemişse "bekleyen güncelleme" sayısı eksik olabilir.
APT_LISTS_STALE_DAYS = 7
# Son 15 dakikanın ortalama işlemci kullanımı bu yüzdeyi aşarsa bilgi verilir.
CPU_INFO_PCT = 80
GIB = 1024 ** 3


def _on_step(steps, rest: str) -> None:
    index, _, text = rest.partition(" ")
    if steps and index.isdigit():
        steps.step(text, index=int(index))


def _ssh(device: dict, user: str, password: str, timeout: int = 60, steps=None, remote: tuple[str, bytes] | None = None) -> dict:
    """Denetim betiğini cihazda çalıştırır. remote: Linux dışı ailenin (komut, standart girdi) çifti; verilmezse Linux betiği."""
    if not device.get("ip"):
        return {"status": "unreachable", "rc": None, "output": "Cihazın IP adresi yok."}
    # Betik hesabın oturum kabuğunda DEĞİL bash/sh'ta çalışır (kullanıcı isteği 2026-12-29): oturum kabuğu zsh olan cihazda eşleşmeyen
    # ilk joker (TPM yongası yokken /sys/class/tpm/tpm[0-9]*) bütün betiği kesiyor, cihaz hiç denetlenemeyip «ulaşılamadı» yazılıyordu.
    cmd = ["sshpass", "-e", "ssh", *hwfacts._SSH_OPTS, "-o", "ConnectTimeout=8",
           f"{user}@{device['ip']}", remote[0] if remote else platforms.posix_command(SCRIPT)]
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "SSHPASS": password}
    if steps:
        steps.step(_STEPS[0][1], index=0)
    try:
        rc, stdout, stderr = target_steps.marked_run(cmd, env=env, timeout=timeout, marker=_STEP_MARK,
                                                     on_marker=lambda rest: _on_step(steps, rest),
                                                     **({"input_bytes": remote[1]} if remote else {}))
    except subprocess.TimeoutExpired:
        return {"status": "failed", "rc": None, "output": f"Zaman aşımı ({timeout} sn) — cihaz yanıt vermiyor."}
    if rc == 5:
        return {"status": "unreachable", "rc": 5, "output": "Uzaktan yönetim bağlantısında parola reddedildi."}
    if rc != 0:
        err = stderr.decode("utf-8", "replace").strip()
        if remote:
            err = session_family.error_text(err)   # PowerShell'in CLIXML hata akışı okunur satırlara çevrilir
        return {"status": "unreachable", "rc": rc, "output": err or f"bağlantı çıkış kodu {rc}"}
    # Sunucunun saati SSH döner dönmez (cihazın DG_EPOCH'u betiğin son satırı): fark = saat sapması.
    return {"status": "ok", "rc": 0,
            "output": stdout.decode("utf-8", "replace") + f"\nDG_SERVER_EPOCH={int(time.time())}\n"}


def dg_values(output: str) -> dict[str, str]:
    """Betiğin "DG_<ANAHTAR>=değer" satırları."""
    return dict(line.split("=", 1) for line in output.splitlines() if line.startswith("DG_") and "=" in line)


def dg_int(values: dict, key: str) -> int | None:
    return int(values[key]) if values.get(key, "").strip().isdigit() else None


def _top(output: str) -> list[list[str]]:
    """DGP satırları → [[%işlemci, süreç], …]."""
    return [line.split(None, 2)[1:] for line in output.splitlines()
            if line.startswith("DGP ") and len(line.split(None, 2)) == 3]


def _extra(output: str) -> dict:
    values = dg_values(output)
    num = lambda k: dg_int(values, k)  # noqa: E731
    try:
        load15 = float(values.get("DG_LOAD15", ""))
    except ValueError:
        load15 = None
    split = lambda k: [x for x in values.get(k, "").strip().split(",") if x]  # noqa: E731
    return {
        "failed_units": [u for u in split("DG_FAILED_UNITS") if u not in _IGNORED_UNITS],
        "io_errors": num("DG_IO_ERRORS"),
        "io_sample": values.get("DG_IO_SAMPLE", "").strip() or None,
        "usb_io_errors": num("DG_USB_IO_ERRORS"),
        "usb_io_sample": values.get("DG_USB_IO_SAMPLE", "").strip() or None,
        "usb_io_devices": [x.strip() for x in values.get("DG_USB_IO_DEVICES", "").split(";") if x.strip()],
        "oom": num("DG_OOM"),
        "throttle": num("DG_THROTTLE"),
        "root_ro": num("DG_ROOT_RO"),
        "inode_pct": num("DG_INODE_PCT"),
        "ntp_sync": values.get("DG_NTP_SYNC", "").strip() or None,
        "uptime": num("DG_UPTIME"),
        "epoch": num("DG_EPOCH"),
        "server_epoch": num("DG_SERVER_EPOCH"),
        "reboot_required": num("DG_REBOOT_REQUIRED"),
        "load15": load15,
        "dpkg_broken": num("DG_DPKG_BROKEN"),
        "swap": split("DG_SWAP"),
        "upg_count": num("DG_UPG_COUNT"),
        "upg_security": num("DG_UPG_SECURITY"),
        "upg_sample": split("DG_UPG_SAMPLE"),
        "apt_lists_at": num("DG_APT_LISTS_AT"),
        "sensors": _sensors(output),
        "top": _top(output),
    }


def _sensors(output: str) -> dict:
    """DGS satırları → {"superio": bool, "fans": {sensor: rpm}, "vbat": V|None, "case": [(kaynak, °C)]}."""
    fans, vbat, case, superio = {}, None, [], False
    for line in output.splitlines():
        parts = line.split()
        if len(parts) < 4 or parts[0] != "DGS":
            continue
        chip, sensor, raw = parts[1], parts[2].replace("_input", ""), parts[3]
        label = parts[4].lower() if len(parts) > 4 else ""
        try:
            value = int(raw)
        except ValueError:
            continue
        sio = chip.startswith(_SUPERIO)
        superio = superio or sio
        if sio and sensor.startswith("fan"):
            fans[sensor] = value
        elif sio and sensor.startswith("in") and ("bat" in label or (not label and sensor == "in8")):
            vbat = value / 1000
        elif sensor.startswith("temp") and 0 < value <= 120000:
            # Super I/O temp1 = anakart üzerindeki termal diyot; acpitz = ACPI kasa/ortam bölgesi.
            if sio and sensor == "temp1":
                case.append(("anakart", value / 1000))
            elif chip == "acpitz":
                case.append(("ACPI", value / 1000))
    return {"superio": superio, "fans": fans, "vbat": vbat, "case": case}


def history(conn, device_id: int, acpi_zones: bool = True) -> dict:
    """Cihazın sensör geçmişi (veritabanı): fan başına bugüne dek en yüksek devir (fan "bağlı mı" —
    hiç dönmemiş giriş boştur), son 24 saatte kasa içi en yüksek sıcaklık, son 15 dk işlemci kullanımı.
    acpi_zones: ACPI termal bölgeleri kasa içi sayılsın mı (Windows'ta sayılmaz: dizüstülerde o bölge işlemcinin kendisidir)."""
    bid = str(device_id)
    fans = {r["sensor"]: float(r["mx"] or 0) for r in conn.execute(
        """SELECT t.sensor, greatest(max(h.max), (SELECT max(m.value) FROM metrics m WHERE m.tag_id = t.tag_id
                                                   AND m.time > now() - interval '2 hours')) AS mx
           FROM metrics_tag t LEFT JOIN metrics_1h h USING (tag_id)
           WHERE t.device_id = %s AND t.name = 'node_hwmon_fan_rpm'
           GROUP BY t.sensor, t.tag_id""", (bid,)).fetchall()}
    case = conn.execute(
        """SELECT max(m.value) AS mx FROM metrics m JOIN metrics_tag t USING (tag_id)
           WHERE t.device_id = %s AND t.name = 'node_hwmon_temp_celsius' AND m.time > now() - interval '24 hours'
             AND m.value > 0 AND m.value <= 120
             AND ((t.sensor = 'temp1' AND t.chip ~ '(it87|nct6|f71|w836)') OR (%s AND t.chip LIKE 'thermal_thermal_zone%%'))""",
        (bid, acpi_zones)).fetchone()
    cpu = conn.execute(
        """SELECT 1 - avg(idle_rate) AS cpu FROM (
               SELECT t.cpu, (max(m.value) - min(m.value)) / NULLIF(extract(epoch FROM max(m.time) - min(m.time)), 0) AS idle_rate
               FROM metrics m JOIN metrics_tag t USING (tag_id)
               WHERE t.device_id = %s AND t.name = 'node_cpu_seconds_total' AND t.mode = 'idle'
                 AND m.time > now() - interval '15 minutes'
               GROUP BY t.cpu) per_cpu""", (bid,)).fetchone()
    return {
        "fans": fans,
        "case_max24": float(case["mx"]) if case and case["mx"] is not None else None,
        "cpu15": max(0.0, min(100.0, float(cpu["cpu"]) * 100)) if cpu and cpu["cpu"] is not None else None,
    }


# Son 24 saatte cihaz başına işlemci sıcaklığı: her ölçüm anında CPU algılayıcılarının en yükseği,
# bunların ortalaması ve tepesi. CPU algılayıcısı (coretemp/k10temp/zenpower) olmayan cihazda tüm
# sıcaklık serilerine (termal bölgeler) düşülür. Fiziksel olmayan değerler (≤0, >120) atılır.
_TEMP_SQL = """
WITH s AS (
    SELECT t.device_id, m.time, m.value,
           (t.chip ~* '(coretemp|k10temp|zenpower)') AS cpu
    FROM metrics m JOIN metrics_tag t USING (tag_id)
    WHERE t.name IN ('node_hwmon_temp_celsius', 'node_thermal_zone_temp')
      AND m.time > now() - interval '24 hours' AND m.value > 0 AND m.value <= 120
), pick AS (
    SELECT device_id, bool_or(cpu) AS has_cpu FROM s GROUP BY device_id
), per_time AS (
    SELECT s.device_id, s.time, max(s.value) AS v
    FROM s JOIN pick USING (device_id)
    WHERE s.cpu OR NOT pick.has_cpu
    GROUP BY s.device_id, s.time
)
SELECT device_id, avg(v) AS avg24, max(v) AS max24, count(*) AS n FROM per_time GROUP BY device_id
"""


def fleet(conn) -> dict:
    """Karşılaştırma tabanı: kayıtlı TÜM cihazların son bilinen RAM/disk kapasitesi ve 24 sa sıcaklığı."""
    mem, disk = [], []
    for row in conn.execute("SELECT facts FROM devices").fetchall():
        f = row["facts"] or {}
        if f.get("mem_total_bytes"):
            mem.append(f["mem_total_bytes"])
        if f.get("disk_total_bytes"):
            disk.append(f["disk_total_bytes"])
    temps = {str(r["device_id"]): {"avg": float(r["avg24"]), "max": float(r["max24"]), "n": r["n"]}
             for r in conn.execute(_TEMP_SQL).fetchall()}
    avg = lambda xs: sum(xs) / len(xs) if xs else None  # noqa: E731
    return {
        "mem_avg": avg(mem), "mem_n": len(mem),
        "disk_avg": avg(disk), "disk_n": len(disk),
        "temp_avg": avg([t["avg"] for t in temps.values()]), "temp_n": len(temps),
        "temps": temps,
    }


def _gb(v) -> str:
    return f"{v / GIB:.1f} GB".replace(".", ",")


# Koşullar bölümünün başlığı (Yardım ▸ Denetim türleri'ndeki adla aynı).
CONDITIONS = "Sistem çalışma koşulları"
# Aşırı ısınma bulgularının ortak önerisi.
HEAT_ADVICE = ("Soğutucu ve fan tozlanmış, termal macun kurumuş ya da fan arızalı/yavaş olabilir: cihazın içini "
               "temizletin, fanın döndüğünü kontrol edin, gerekirse termal macunu yenileyin.")


def adder(checks: list[dict]):
    """add(bölüm, başlık, düzey, bulgu, öneri=None) — bulguyu listeye ekler."""
    def add(group, title, level, detail, advice=None):
        checks.append({"group": group, "title": title, "level": level, "detail": detail, "advice": advice})
    return add


# ---- işletim sisteminden bağımsız denetimler: Linux'un evaluate'i ve eklentilerin diagnose_family modülleri kullanır ----

def hardware_checks(checks: list[dict], facts: dict, fl: dict) -> None:
    """Donanım kapasitesi — filo ortalamasından %20+ düşük RAM ve disk."""
    add = adder(checks)
    g = "Donanım kapasitesi"
    for key, avg_key, n_key, label, advice in (
        ("mem_total_bytes", "mem_avg", "mem_n", "RAM",
         "RAM yükseltmesi önerilir: tarayıcı, EBA ve video gibi uygulamalar bu cihazda belirgin biçimde yavaş çalışır."),
        ("disk_total_bytes", "disk_avg", "disk_n", "Disk kapasitesi",
         "Daha büyük bir SSD ile değiştirmeyi planlayın: güncellemeler, önbellek ve kullanıcı dosyaları için alan çabuk daralır."),
    ):
        val, avg, n = facts.get(key), fl[avg_key], fl[n_key]
        if not val:
            add(g, label, "info", "Okunamadı.")
        elif n < 2 or not avg:
            add(g, label, "info", f"{_gb(val)} — karşılaştırma için en az 2 cihazın donanım bilgisi gerekir.")
        elif val < 0.8 * avg:
            add(g, label, "warn", f"{_gb(val)}; cihazların ortalaması {_gb(avg)} — ortalamanın %{round(100 - 100 * val / avg)} altında.", advice)
        else:
            add(g, label, "ok", f"{_gb(val)} (cihazların ortalaması {_gb(avg)}).")


def smart_checks(checks: list[dict], facts: dict, unreadable_advice: str) -> None:
    """Disk sağlığı: SMART alanları (bkz. hwfacts._SMART_FIELDS)."""
    add = adder(checks)
    g = "Disk sağlığı (SMART)"
    health = facts.get("smart_health")
    realloc, pending, uncorr = facts.get("smart_reallocated"), facts.get("smart_pending"), facts.get("smart_uncorrectable")
    life, stemp, hours = facts.get("smart_life_left_pct"), facts.get("smart_temp_c"), facts.get("smart_power_on_hours")
    if health is None and hours is None:
        add(g, "SMART", "info", "Okunamadı (smartctl yok ya da disk SMART desteklemiyor).",
            unreadable_advice)
    else:
        if health == "failed":
            add(g, "Genel sağlık testi", "bad", "Disk kendi sağlık testinden GEÇEMEDİ — arıza yakın.",
                "Önce önemli verileri yedekleyin, ardından diski HEMEN değiştirin.")
        if pending:
            add(g, "Bekleyen (okunamayan) sektör", "bad", f"{pending} sektör okunamıyor.",
                "Disk yüzeyinde aktif bozulma var: verileri yedekleyin ve diski değiştirin.")
        worn = [f"{realloc} yeniden atanmış sektör" if realloc else None,
                f"{uncorr} düzeltilemeyen hata" if uncorr else None]
        worn = [w for w in worn if w]
        # SMART hata sayaçları ve eşiği aşan öznitelikler acildir (kullanıcı kararı, 2026-11-05):
        # sıfırdan büyük sayaç diskin kendi kaydettiği hatadır, beklemeden ele alınır.
        if worn:
            add(g, "Yıpranma işaretleri", "bad", ", ".join(worn) + ".",
                "Disk SMART hatası kaydetmiş: önemli verileri hemen yedekleyin ve diskin değişimini planlayın; "
                "sayılar artıyorsa diski beklemeden değiştirin.")
        failing = facts.get("smart_failing")
        if failing:
            add(g, "Eşiği aşan SMART öznitelikleri", "bad", f"{failing}.",
                "Disk, üreticinin arıza eşiğini aşan değer bildirdi: verileri yedekleyin ve diski değiştirin.")
        if life is not None and life < 30:
            add(g, "SSD kalan ömrü", "bad" if life < 10 else "warn", f"%{life}.",
                "SSD yazma ömrünün sonuna yaklaşıyor; değişimini planlayın.")
        if stemp is not None and stemp >= 60:
            add(g, "Disk sıcaklığı", "warn", f"{stemp} °C.", "Kasa içi havalandırmayı kontrol edin.")
        if not any(c["group"] == g and c["level"] in ("warn", "bad") for c in checks):
            parts = [f"{hours:,} saat çalışmış".replace(",", ".") if hours is not None else None,
                     f"kalan ömür %{life}" if life is not None else None]
            add(g, "SMART", "ok", "Sağlıklı" + (" — " + ", ".join(p for p in parts if p) if any(parts) else "") + ".")


def heat_checks(checks: list[dict], device_id: int, facts: dict, fl: dict) -> None:
    """İşlemci sıcaklığı — son 24 saat ortalaması, filo ortalamasından %20+ yüksek ya da tehlikeli düzey."""
    add = adder(checks)
    g = "İşlemci sıcaklığı"
    t = fl["temps"].get(str(device_id))
    if not t:
        cur = facts.get("cpu_temp_c")
        add(g, "Son 24 saat", "info",
            "Sensör verisi yok (cihaz kapalıydı ya da \"Metrik izlemeyi kur\" yapılmamış)"
            + (f"; şu an {cur} °C." if cur else "."))
    else:
        avg = fl["temp_avg"]
        detail = f"ortalama {t['avg']:.1f} °C, en yüksek {t['max']:.0f} °C".replace(".", ",", 1)
        if fl["temp_n"] >= 2 and avg and t["avg"] > 1.2 * avg:
            add(g, "Son 24 saat", "warn",
                f"{detail}; cihazların ortalaması {avg:.1f} °C — %{round(100 * t['avg'] / avg - 100)} daha sıcak.".replace(".", ",", 1),
                HEAT_ADVICE)
        elif t["max"] >= 90:
            add(g, "Son 24 saat", "bad", f"{detail} — tehlikeli düzey.", HEAT_ADVICE)
        else:
            add(g, "Son 24 saat", "ok",
                detail + (f" (cihazların ortalaması {avg:.1f} °C)".replace(".", ",", 1) if fl["temp_n"] >= 2 and avg else "") + ".")


def cooling_checks(checks: list[dict], facts: dict, sens: dict, hist: dict, no_fan: tuple) -> None:
    """Soğutma ve donanım sensörleri (Super I/O): fan, kasa içi sıcaklık. no_fan: anakart yongası okunamıyorsa fan bulgusunun
    (düzey, bulgu, öneri) üçlüsü."""
    add = adder(checks)
    g = "Soğutma ve kasa"
    if not sens["superio"]:
        add(g, "İşlemci fanı", *no_fan)
    else:
        cur_temp = facts.get("cpu_temp_c")
        temp_note = f" İşlemci şu an {cur_temp} °C." if cur_temp else ""
        stopped, running, unknown = [], [], []
        for sensor, rpm in sorted(sens["fans"].items()):
            seen = hist["fans"].get(sensor, 0)
            if rpm > 0:
                running.append(f"{sensor}: {rpm} RPM")
            elif seen > 0:
                stopped.append(f"{sensor}: 0 RPM (daha önce {seen:.0f} RPM dönüyordu)")
            else:
                unknown.append(sensor)   # hiç dönmemiş giriş: büyük olasılıkla fan bağlı değil
        if stopped:
            add(g, "Fan durmuş", "bad", "; ".join(stopped) + "." + temp_note,
                "Fan dönmüyor: işlemci aşırı ısınıp cihaz kendini kapatabilir ya da kalıcı hasar görebilir. Cihazı "
                "kapatın; fanın toz/kıl ile sıkışmadığını ve kablosunun takılı olduğunu kontrol edin, gerekirse fanı değiştirin.")
        elif running:
            add(g, "İşlemci fanı", "ok", ", ".join(running) + ".")
        else:
            add(g, "İşlemci fanı", "info",
                "Hiçbir fan girişinde devir okunmadı ve geçmişte de dönme kaydı yok." + temp_note,
                "Fan bu girişe bağlı olmayabilir (bazı cihazlarda devir sinyali yoktur); emin olmak için fanın döndüğünü "
                "yerinde kontrol edin.")
    case_now = max(sens["case"], key=lambda c: c[1]) if sens["case"] else None
    case_max = hist["case_max24"]
    if case_now or case_max is not None:
        parts = [f"şu an {case_now[1]:.0f} °C ({case_now[0]})" if case_now else None,
                 f"son 24 saatte en yüksek {case_max:.0f} °C" if case_max is not None else None]
        detail = ", ".join(p for p in parts if p) + "."
        peak = max([v for v in (case_now[1] if case_now else None, case_max) if v is not None])
        if peak >= CASE_WARN_C:
            add(g, "Kasa içi sıcaklık", "warn", detail,
                "Kasa içi sıcak: havalandırma ızgaraları tıkalı, fan(lar) zayıf ya da cihaz güneş/kalorifer gibi bir ısı "
                "kaynağına yakın olabilir. Arkasındaki hava boşluğunu, toz birikimini ve fanları kontrol edin.")
        else:
            add(g, "Kasa içi sıcaklık", "ok", detail)
    else:
        add(g, "Kasa içi sıcaklık", "info", "Kasa içi sıcaklık sensörü okunamadı.")


def low_ram_check(checks: list[dict], facts: dict) -> None:
    """Güncel masaüstüne yetmeyen RAM."""
    add = adder(checks)
    g = CONDITIONS
    mem = facts.get("mem_total_bytes")
    if mem and mem < 3.8 * GIB:
        add(g, "Düşük RAM", "warn", f"{_gb(mem)} — güncel tarayıcı ve masaüstü için yetersiz.",
            "En az 8 GB önerilir; geçici çözüm olarak açık sekme/uygulama sayısını sınırlayın.")


def hdd_check(checks: list[dict], facts: dict) -> None:
    """Sistem diski mekanik."""
    add = adder(checks)
    g = CONDITIONS
    if facts.get("disk_rotational") == 1:
        add(g, "Mekanik disk (HDD)", "warn", "Açılış, oturum açma ve uygulama başlatma belirgin biçimde yavaş.",
            "SSD'ye geçiş bu cihazda en büyük hız kazancını sağlar.")


def cpu_use_check(checks: list[dict], hist: dict, top_processes: list | None, advice: str) -> None:
    """Son 15 dakikanın işlemci kullanımı."""
    add = adder(checks)
    g = CONDITIONS
    if hist["cpu15"] is not None and hist["cpu15"] >= CPU_INFO_PCT:
        top = ", ".join(f"{cmd} %{round(float(pct))}" for pct, cmd in top_processes or [] if pct.replace(".", "", 1).isdigit())
        add(g, "Yüksek işlemci kullanımı", "info",
            f"Son 15 dakikada ortalama %{hist['cpu15']:.0f}." + (f" Şu an en çok kullananlar: {top}." if top else ""),
            advice)


def nothing_wrong_check(checks: list[dict]) -> None:
    """Koşullar bölümünde bulgu yoksa «sorun yok» satırı."""
    add = adder(checks)
    g = CONDITIONS
    if not any(c["group"] == g for c in checks):
        add(g, "Genel", "ok", "Sistemi zorlayan bir koşul bulunmadı.")


def evaluate(device_id: int, facts: dict, extra: dict, fl: dict, hist: dict | None = None) -> list[dict]:
    """Linux cihazın bulguları."""
    checks: list[dict] = []
    add = adder(checks)

    # 1) Donanım kapasitesi
    hardware_checks(checks, facts, fl)

    # 2) Disk sağlığı — SMART + son 7 günün çekirdek disk hataları
    g = "Disk sağlığı (SMART)"
    smart_checks(checks, facts, "\"smartmontools\" paketini kurun; sanal ya da USB disklerde SMART okunamayabilir.")
    if extra.get("io_errors"):
        add(g, "Çekirdek disk hataları (son 7 gün)", "bad",
            f"{extra['io_errors']} disk G/Ç hatası kaydı. Son: {extra['io_sample'] or '—'}",
            "Disk bir süre yanıt vermemiş (cihaz donmuş ya da uzaktan yönetim bağlantısına cevap vermemiş olabilir). SMART temiz olsa bile "
            "SATA kablosu/bağlantısı, güç beslemesi ya da disk denetleyicisi sorunlu olabilir: kabloyu yeniden "
            "takın ya da değiştirin; tekrarlarsa diski değiştirin.")
    if extra.get("usb_io_errors"):
        # Cihazın diskiyle ilgisi yok (bkz. _IO_AWK) ama bellekteki dosyalar bozulmuş olabilir: Dikkat (kullanıcı isteği
        # 2026-11-09; önce Bilgi'ydi). Bellek kimliği ve birim adı günlükten (çekirdek USB satırları + udisksd).
        devs = extra.get("usb_io_devices") or []
        which = f" ({'; '.join(devs)})" if devs else ""
        add(g, "USB bellek / harici disk hataları (son 7 gün)", "warn",
            f"Cihaza takılan çıkarılabilir diskte{which} {extra['usb_io_errors']} G/Ç hatası kaydı; cihazın kendi diski "
            f"değil. Son: {extra['usb_io_sample'] or '—'}",
            "USB bellek ya da harici disk, yazma sürerken (ör. dosya kopyalandıktan hemen sonra) çıkarılmış. "
            "Kullanıcılara belleği çıkarmadan önce \"Güvenli kaldır\"ı hatırlatın; bellekteki son kopyalanan dosyalar "
            "bozulmuş olabilir. Hep aynı bellekte ya da aynı USB girişinde tekrarlıyorsa bellek ya da giriş arızalı olabilir.")

    # 3) İşlemci sıcaklığı
    g = "İşlemci sıcaklığı"
    heat_checks(checks, device_id, facts, fl)
    if extra.get("throttle"):
        add(g, "Isıdan yavaşlatma", "warn", f"Son 7 günde {extra['throttle']} kez işlemci aşırı ısındığı için yavaşlatılmış.", HEAT_ADVICE)

    # 3b) Soğutma ve kasa
    hist = hist or {"fans": {}, "case_max24": None, "cpu15": None}
    sens = extra.get("sensors") or {"superio": False, "fans": {}, "vbat": None, "case": []}
    no_fan = ("info", "Anakartın donanım izleme yongası (Super I/O) sürücüsü yüklü değil; fan devri ve CMOS pili okunamıyor.",
              "Komut çalıştır → hazır işlemlerden \"Metrik izlemeyi kur (fan/pil/anakart sensörleri dahil)\" komutunu bu cihaza uygulayın.")
    cooling_checks(checks, facts, sens, hist, no_fan)

    # BIOS (CMOS) pili burada denetlenmez: sürekli izlemede (anomali "BIOS pili zayıf", Ankamon'un 60 sn'de bir okuduğu
    # ölçümden) — aynı soruya iki ayrı cevap verilmesin (Cihaz sağlığı ▸ Denetimler).

    # 4) Boş disk alanı — toplamın %15'inin altı
    g = "Boş disk alanı"
    total, free = facts.get("root_total_bytes"), facts.get("root_free_bytes")
    if total and free is not None:
        pct = 100 * free / total
        detail = f"{_gb(free)} boş / {_gb(total)} (%{pct:.0f})."
        advice = ("Gereksiz dosyaları temizleyin: eski çekirdekler ve paketler (apt autoremove, apt clean), kullanıcıların "
                  "İndirilenler/Masaüstü klasörlerindeki büyük dosyalar, çöp kutuları, sistem günlükleri.")
        if pct < 5:
            add(g, "Kök dosya sistemi (/)", "bad", detail + " Sistem güncellemeleri ve oturum açma başarısız olabilir.", advice)
        elif pct < 15:
            add(g, "Kök dosya sistemi (/)", "warn", detail, advice)
        else:
            add(g, "Kök dosya sistemi (/)", "ok", detail)
    else:
        add(g, "Kök dosya sistemi (/)", "info", "Okunamadı.")
    if extra.get("inode_pct") is not None and extra["inode_pct"] >= 90:
        add(g, "Dosya sayısı sınırı (inode)", "warn", f"%{extra['inode_pct']} dolu — yer olsa bile yeni dosya oluşturulamayabilir.",
            "Çok sayıda küçük dosya üreten önbellek/geçici klasörleri temizleyin.")

    # 5) Linux'u zorlayan donanım/yazılım koşulları
    g = "Yazılım güncellemeleri"
    upg = extra.get("upg_count")
    lists_at = extra.get("apt_lists_at")
    lists_days = (int(time.time()) - lists_at) // 86400 if lists_at else None
    stale = (f" Paket listesi en son {lists_days} gün önce yenilenmiş; gerçek sayı daha fazla olabilir."
             if lists_days is not None and lists_days >= APT_LISTS_STALE_DAYS else "")
    if upg:
        sec = extra.get("upg_security") or 0
        names = extra.get("upg_sample") or []
        more = f" ve {upg - len(names)} paket daha" if upg > len(names) else ""
        add(g, "Bekleyen güncellemeler", "warn",
            f"{upg} paketin güncellemesi var" + (f" ({sec} güvenlik güncellemesi)" if sec else "") +
            (f": {', '.join(names)}{more}." if names else ".") + stale,
            "Hazır komutlardaki \"Sistem güncelleme\" ile güncelleyin; güvenlik güncellemelerini bekletmeyin.")
    elif upg == 0:
        add(g, "Paketler güncel", "ok" if not stale else "info",
            "Güncellemesi bekleyen paket yok." + stale,
            "Paket listesini yenilemek için \"Sistem güncelleme\" çalıştırın." if stale else None)

    g = CONDITIONS
    mem = facts.get("mem_total_bytes")
    low_ram_check(checks, facts)
    if mem and mem < 8 * GIB and not extra.get("swap"):
        add(g, "Takas alanı yok", "warn", "RAM dolunca uygulamalar uyarısız kapanır.",
            "zram (sıkıştırılmış RAM takası) ya da bir takas dosyası etkinleştirin.")
    hdd_check(checks, facts)
    if extra.get("root_ro"):
        add(g, "Salt-okunur dosya sistemi", "bad", "Kök dosya sistemi salt-okunur bağlı — genellikle disk hatası sonrası koruma.",
            "Cihazı yeniden başlatıp dosya sistemi denetimi (fsck) yaptırın; tekrarlıyorsa diski değiştirin.")
    if extra.get("oom"):
        add(g, "Bellek yetersizliği (son 7 gün)", "warn", f"{extra['oom']} kez bellek bittiği için çekirdek uygulama sonlandırmış.",
            "RAM yükseltin ya da takas (zram) ayarını gözden geçirin.")
    if extra.get("failed_units"):
        add(g, "Başarısız servisler", "warn", ", ".join(extra["failed_units"]),
            "Gereksizse devre dışı bırakın (systemctl disable), gerekliyse günlüğünü inceleyin (journalctl -u <servis>).")
    if extra.get("dpkg_broken"):
        add(g, "Yarım kalmış paket kurulumu", "warn", f"{extra['dpkg_broken']} paket yarım kalmış — güncellemeler çalışmaz.",
            "Cihazda \"dpkg --configure -a\" çalıştırın.")
    # Saat eşitlemesi burada denetlenmez: sürekli izlemede ("NTP eşitlenmemiş" ölçümden, "Cihaz saati yanlış" loglardan).
    cores = facts.get("cpu_cores")
    if extra.get("load15") is not None and cores and extra["load15"] > cores:
        add(g, "Sürekli yüksek yük", "warn", f"Son 15 dk yük ortalaması {extra['load15']:.2f} ({cores} iş parçacığı).",
            "Arka planda takılı ya da ağır bir uygulama olabilir; Web terminalden \"top\" ile inceleyin.")
    cpu_use_check(checks, hist, extra.get("top"), "Takılı kalmış ya da ağır bir uygulama olabilir; gereksizse kapatın (Web terminal → top).")
    if extra.get("reboot_required"):
        add(g, "Yeniden başlatma bekliyor", "info", "Kurulan güncellemelerin etkinleşmesi için yeniden başlatma gerekiyor.")
    up = facts.get("uptime_seconds")
    if up and up > 30 * 86400:
        add(g, "Uzun süredir açık", "info", f"{up // 86400} gündür yeniden başlatılmamış.",
            "Bellek sızıntılarını ve bekleyen güncellemeleri temizlemek için ara sıra yeniden başlatın.")
    nothing_wrong_check(checks)
    return checks


def run(conn, device: dict, user: str, password: str, steps: target_steps.TargetSteps | None = None) -> dict:
    """Tek cihazı denetler. Döner: {"status", "rc", "output"} — output bulguların JSON'u (başarılıysa).
    steps verilirse ara adımlar job_targets.progress'e yazılır (bkz. _STEPS). device["family"] / device["disabled"]: işletim sistemi
    ailesi ve kapalı eklentiler (runner)."""
    family, disabled = device.get("family") or "linux", device.get("disabled") or frozenset()
    if family != "linux":
        return _run_family(conn, device, user, password, family, disabled, steps)
    res = _ssh(device, user, password, steps=steps)
    if res["status"] != "ok":
        return res
    if steps:
        steps.step(_STEPS[-1][1], index=len(_STEPS) - 1)
    now = int(time.time())
    facts = hwfacts.parse(res["output"])
    hwfacts.store(conn, device["device_id"], facts, now)
    return _report(evaluate(device["device_id"], facts, _extra(res["output"]), fleet(conn), history(conn, device["device_id"])), now)


def _run_family(conn, device: dict, user: str, password: str, family: str, disabled, steps) -> dict:
    """Linux dışı aile: eklentinin betiği standart girdiden gider (komut satırına sığmaz), değerlendirmesi de eklentidedir."""
    mod = family_module(family, disabled)
    body = session_family.script_body(mod.SESSION_SCRIPT, family, disabled) if mod else None
    if body is None:
        return {"status": "skipped", "rc": None, "output": platforms.unsupported_text("Sorun tespiti", family)}
    remote = platforms.powershell_agent(session_family.powershell_payload(body)) if session_family.is_powershell(family) else \
        (session_family.BASH_COMMAND, session_family.bash_payload(body).encode("utf-8"))
    res = _ssh(device, user, password, timeout=mod.TIMEOUT, steps=steps, remote=remote)
    if res["status"] != "ok":
        return res
    if steps:
        steps.step(mod.STEPS[-1], index=len(mod.STEPS) - 1)
    now = int(time.time())
    facts = hwfacts.parse(res["output"])
    if not facts.get("os_name"):   # betik yarıda kesildi: boş bilgiyle eldeki donanım bilgisinin üstüne yazma
        return {"status": "failed", "rc": 0, "output": "Cihazdan denetim bilgisi okunamadı."}
    hwfacts.store(conn, device["device_id"], facts, now)
    hist = history(conn, device["device_id"], **getattr(mod, "HISTORY", {}))
    return _report(mod.evaluate(sys.modules[__name__], device["device_id"], facts, res["output"], fleet(conn), hist), now)


def _report(checks: list[dict], now: int) -> dict:
    level = max((c["level"] for c in checks), key=LEVELS.index, default="ok")
    return {"status": "ok", "rc": 0,
            "output": json.dumps({"level": level, "checks": checks, "collected_at": now}, ensure_ascii=False)}
