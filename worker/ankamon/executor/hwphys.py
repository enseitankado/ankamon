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

"""Cihaza takılı FİZİKSEL disk ve RAM (kullanıcı isteği 2026-12-15): Varlıklar'ın Disk ve RAM sütunlarının kaynağı.

Eski sütunlar işletim sisteminin gördüğü toplamları (lsblk toplamı — USB bellek dahil; /proc/meminfo — tümleşik grafiğin
ve çekirdeğin ayırdığı kısım düşülmüş) gösteriyordu. Burada işletim sistemine göre en doğru kaynak okunur:

  - Linux:   disk → lsblk (ham aygıt boyutu = üreticinin yazdığı kapasite; USB/çıkarılabilir/zram hariç),
             RAM  → dmidecode -t 17 (takılı modüller: boyut, DDR türü, hız); dmidecode yoksa MemTotal'dan yukarı yuvarlanır (tahmin).
  - Windows: disk → Get-PhysicalDisk (yoksa Win32_DiskDrive; USB hariç), RAM → Win32_PhysicalMemory (SMBIOSMemoryType, hız).

Cihaz İLK KEZ yönetilebilir olduğunda bir kez okunur (tasks/device_hwphys); sonuç devices.facts'te phys_* anahtarlarında durur.
"""

from __future__ import annotations

import json
import re
import shlex

from . import ansible_gate, session_family

# Cihaz betiği (Linux, root): satır başına "HS_DISK=ad|bayt|rota|taşıma|çıkarılabilir|model", "HS_RAM=MB|tür|hız|ayarlı hız|üretici",
# "HS_MEMKB=<MemTotal kB>".
LINUX_SCRIPT = r"""
export LC_ALL=C
lsblk -b -d -n -P -o NAME,SIZE,ROTA,TRAN,RM,TYPE,MODEL -e 1,2,7,11 2>/dev/null | while IFS= read -r l; do echo "HS_DISK_RAW=$l"; done
dmidecode -t 17 2>/dev/null | awk -F': ' '
    function flush() {
        if (inmod && size ~ /^[0-9]+ (MB|GB|TB)$/) {
            split(size, a, " ")
            mb = (a[2] == "TB" ? a[1] * 1048576 : a[2] == "GB" ? a[1] * 1024 : a[1])
            print "HS_RAM=" mb "|" type "|" spd "|" cfg "|" mfr
        }
        inmod = 0; size = ""; type = ""; spd = ""; cfg = ""; mfr = ""
    }
    /^Memory Device/ { flush(); inmod = 1 }
    /^$/ { flush() }
    /^\tSize:/ { size = $2 }
    /^\tType:/ { type = $2 }
    /^\tSpeed:/ { spd = $2 }
    /^\tConfigured (Memory|Clock) Speed:/ { cfg = $2 }
    /^\tManufacturer:/ { mfr = $2 }
    END { flush() }'
awk '/^MemTotal/{print "HS_MEMKB=" $2}' /proc/meminfo
"""

WINDOWS_SCRIPT = r"""
$ErrorActionPreference = 'SilentlyContinue'
$disks = @()
$pd = Get-PhysicalDisk
if ($pd) {
    foreach ($d in $pd) { if ("$($d.BusType)" -ne 'USB') { $disks += "HS_DISK=$($d.FriendlyName)|$($d.Size)|$($d.MediaType)|$($d.BusType)" } }
} else {
    foreach ($d in (Get-CimInstance Win32_DiskDrive)) { if ("$($d.InterfaceType)" -ne 'USB') { $disks += "HS_DISK=$($d.Model)|$($d.Size)|$($d.MediaType)|$($d.InterfaceType)" } }
}
$disks
foreach ($m in (Get-CimInstance Win32_PhysicalMemory)) {
    $t = [int]$m.SMBIOSMemoryType; if (-not $t) { $t = [int]$m.MemoryType }
    "HS_RAM=$([int64]($m.Capacity / 1MB))|$t|$($m.Speed)|$($m.ConfiguredClockSpeed)|$($m.Manufacturer)"
}
$cs = Get-CimInstance Win32_ComputerSystem
if ($cs) { "HS_MEMKB=$([int64]($cs.TotalPhysicalMemory / 1KB))" }
"""

# SMBIOS bellek türü sayısı → ad (Windows SMBIOSMemoryType).
_SMBIOS_TYPES = {18: "SDRAM", 19: "SGRAM", 20: "DDR", 21: "DDR2", 24: "DDR3", 26: "DDR4", 27: "LPDDR", 28: "LPDDR2",
                 29: "LPDDR3", 30: "LPDDR4", 34: "DDR5", 35: "LPDDR5"}
# Takılı RAM'in satışta görülen boyutları (GB): dmidecode yokken MemTotal bunlardan eşit ya da büyük en küçüğüne yuvarlanır.
_RAM_SIZES = (1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512)


def body(family: str | None) -> str:
    return WINDOWS_SCRIPT if family == "windows" else LINUX_SCRIPT


def command(family: str | None) -> tuple[str, str | None]:
    """(komut satırı, stdin): ansible_gate.run_one/run'a verilir."""
    if family == "windows":
        return session_family.stdin_command("windows", WINDOWS_SCRIPT)
    return ansible_gate.bash_command(LINUX_SCRIPT, None), None


def _speed(*values: str) -> int | None:
    for v in values:
        m = re.match(r"^\s*(\d+)", v or "")
        if m and int(m.group(1)) > 0:
            return int(m.group(1))
    return None


def _disk_kind(rota: str, tran: str, media: str, model: str) -> str:
    tran, media = (tran or "").lower(), (media or "").lower()
    if tran == "nvme":
        return "NVMe SSD"
    if media == "hdd" or rota == "1":
        return "HDD"
    if media == "ssd" or rota == "0":
        return "SSD"
    if "ssd" in (model or "").lower():
        return "SSD"
    return ""


def parse(output: str, family: str | None) -> dict:
    """Betik çıktısı → phys_* facts. Hiç disk ve RAM okunamadıysa boş sözlük (çağıran başarısız sayar)."""
    disks: list[dict] = []
    rams: list[dict] = []
    mem_kb = 0
    for line in output.splitlines():
        line = line.strip()
        if line.startswith("HS_DISK_RAW="):             # lsblk -P: KEY="değer" çiftleri
            try:
                pairs = dict(p.split("=", 1) for p in shlex.split(line.split("=", 1)[1]) if "=" in p)
            except ValueError:
                continue
            name = pairs.get("NAME", "")
            if pairs.get("TYPE") != "disk" or name.startswith(("zram", "ram", "loop")) or (pairs.get("TRAN") or "").lower() == "usb" \
                    or pairs.get("RM") == "1" or not (pairs.get("SIZE") or "").isdigit():
                continue
            model = (pairs.get("MODEL") or "").strip()
            disks.append({"bytes": int(pairs["SIZE"]), "model": model,
                          "kind": _disk_kind(pairs.get("ROTA", ""), pairs.get("TRAN", ""), "", model)})
        elif line.startswith("HS_DISK="):                # Windows: ad|bayt|medya|veriyolu
            name, size, media, bus = (line.split("=", 1)[1].split("|") + ["", "", "", ""])[:4]
            if size.strip().isdigit() and int(size) > 0:
                disks.append({"bytes": int(size), "model": name.strip(), "kind": _disk_kind("", bus, media, name)})
        elif line.startswith("HS_RAM="):
            mb, typ, spd, cfg, mfr = (line.split("=", 1)[1].split("|") + ["", "", "", "", ""])[:5]
            if mb.strip().isdigit() and int(mb) > 0:
                typ = typ.strip()
                typ = _SMBIOS_TYPES.get(int(typ), "") if typ.isdigit() else ("" if typ.lower() in ("unknown", "other", "") else typ)
                rams.append({"mb": int(mb), "type": typ, "speed": _speed(cfg, spd)})
        elif line.startswith("HS_MEMKB=") and line.split("=", 1)[1].strip().isdigit():
            mem_kb = int(line.split("=", 1)[1])
    facts: dict = {}
    if disks:
        facts["phys_disk_bytes"] = sum(d["bytes"] for d in disks)
        facts["phys_disk_count"] = len(disks)
        facts["phys_disk_model"] = ", ".join(dict.fromkeys(d["model"] for d in disks if d["model"])) or None
        facts["phys_disk_kind"] = next((d["kind"] for d in disks if d["kind"]), None)
    if rams:
        facts["phys_ram_bytes"] = sum(r["mb"] for r in rams) * 1048576
        facts["phys_ram_modules"] = len(rams)
        facts["phys_ram_type"] = next((r["type"] for r in rams if r["type"]), None)
        facts["phys_ram_speed"] = next((r["speed"] for r in rams if r["speed"]), None)
        facts["phys_ram_estimated"] = False
    elif mem_kb > 0:
        # SMBIOS okunamadı (sanal makine, dmidecode yok): işletim sisteminin gördüğü miktar takılı boyuta yuvarlanır.
        gb = mem_kb / 1048576
        facts["phys_ram_bytes"] = int(next((s for s in _RAM_SIZES if s >= gb - 0.001), round(gb))) * 1073741824
        facts["phys_ram_estimated"] = True
    return facts


def store(conn, device_id: int, facts: dict, ts: int) -> None:
    """phys_* anahtarlarını devices.facts'e yazar (diğer anahtarlara dokunmaz); okunmayan alan None olarak yazılır."""
    keys = ("phys_disk_bytes", "phys_disk_count", "phys_disk_model", "phys_disk_kind", "phys_ram_bytes", "phys_ram_modules",
            "phys_ram_type", "phys_ram_speed", "phys_ram_estimated")
    data = {k: facts.get(k) for k in keys}
    data["phys_at"] = ts
    conn.execute("UPDATE devices SET facts = facts || %s::jsonb WHERE id = %s",
                 (json.dumps(data, ensure_ascii=False), device_id))
