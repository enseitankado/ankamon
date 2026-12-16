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

"""Donanım taraması: Cihaz ayrıntıları ▸ Donanım sekmesinin ve Varlıklar donanım sütunlarının canlı okuması (kullanıcı isteği
2026-12-15/16): fiziksel disk ve RAM, işlemci ve fiziksel çekirdek, donanım modeli, BIOS, seri no, kablolu ve kablosuz ağ kartı.

Disk ham aygıt boyutudur (USB/çıkarılabilir hariç), RAM takılı modüllerdir (SMBIOS okunamazsa MemTotal'dan tahmin). Betikler
actions/hardware-scan'dedir; burada ayrıştırılır ve devices.facts'e birleştirilir. Kullananlar: hazır komut / «Güncelle»
(runner), günlük tarama (tasks/hardware_spread), ilk okuma (tasks/device_hwphys).
"""

from __future__ import annotations

import json
import re
import shlex

from .. import activity, platforms
from . import ansible_gate, hwfacts, netif, session_family
from .jobs import _action_dir, _device_access

# Cihaz betikleri «Donanım değişikliklerini tara» hazır işleminindir (actions/hardware-scan/run.sh; Windows: Windows eklentisinin
# ext/windows/actions/hardware-scan/run.ps1'i) — hazır komut, günlük tarama, ilk okuma ve «Güncelle» düğmesi AYNI betiği çalıştırır.
ACTION = "hardware-scan"

# devices.facts'e "HS_F_<anahtar>" satırlarıyla gelen alanlar (anlamları executor/hwfacts.py ile aynı).
_TEXT_KEYS = ("product", "cpu_model", "bios_vendor", "bios_version", "bios_date", "serial", "board_serial",
              "wifi_mac", "wifi_chip", "wifi_driver", "wifi_bands", "eth_chip")
_INT_KEYS = ("cpu_cores", "cpu_phys_cores", "eth_speed_mbps", "eth_max_mbps")
# Ağ kartları okunabildiyse (HS_NET) bunlar boşsa da yazılır: sökülen kart / çekilen kablo eski değerle kalmasın.
_NET_KEYS = ("wifi_mac", "wifi_chip", "wifi_driver", "eth_chip", "eth_speed_mbps", "eth_max_mbps")
_DISK_KEYS = ("phys_disk_bytes", "phys_disk_count", "phys_disk_model", "phys_disk_kind")
_RAM_KEYS = ("phys_ram_bytes", "phys_ram_modules", "phys_ram_type", "phys_ram_speed", "phys_ram_estimated")
# Değişince «donanım değişikliği» sayılan alanlar → görünen ad (bağlantı hızı gibi anlık değerler sayılmaz).
_WATCHED = {"product": "Donanım modeli", "serial": "Seri no", "cpu_model": "İşlemci", "cpu_phys_cores": "Fiziksel çekirdek",
            "phys_ram_bytes": "RAM", "phys_ram_modules": "RAM modülü", "phys_disk_bytes": "Disk", "phys_disk_model": "Disk modeli",
            "bios_version": "BIOS sürümü", "eth_chip": "Kablolu ağ kartı", "wifi_chip": "Wi-Fi kartı", "wifi_mac": "Wi-Fi MAC"}

# SMBIOS bellek türü sayısı → ad (Windows SMBIOSMemoryType).
_SMBIOS_TYPES = {18: "SDRAM", 19: "SGRAM", 20: "DDR", 21: "DDR2", 24: "DDR3", 26: "DDR4", 27: "LPDDR", 28: "LPDDR2",
                 29: "LPDDR3", 30: "LPDDR4", 34: "DDR5", 35: "LPDDR5"}
# Takılı RAM'in satışta görülen boyutları (GB): dmidecode yokken MemTotal bunlardan eşit ya da büyük en küçüğüne yuvarlanır.
_RAM_SIZES = (1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512)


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
    fields: dict = {}
    net = False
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
        elif line == "HS_NET=1":
            net = True
        elif line.startswith("HS_F_") and "=" in line:
            key, value = line[5:].split("=", 1)
            value = value.strip()
            if key in _INT_KEYS and value.isdigit() and int(value) > 0:
                fields[key] = int(value)
            elif key in _TEXT_KEYS and value and value.lower() not in hwfacts._DMI_PLACEHOLDERS:
                fields[key] = value[:200]
    facts: dict = dict(fields)
    if net:
        facts.update({k: fields.get(k) for k in _NET_KEYS})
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


def merge(old: dict, facts: dict) -> tuple[dict, list[str]]:
    """(yazılacak anahtarlar, değişiklik metinleri). Okunamayan alan eldeki değeri SİLMEZ (ağ kartları hariç, bkz. _NET_KEYS)."""
    data = {k: v for k, v in facts.items() if v is not None or k in _NET_KEYS}
    if "phys_disk_bytes" in facts:
        data.update({k: facts.get(k) for k in _DISK_KEYS})
    if "phys_ram_bytes" in facts:
        if facts.get("phys_ram_estimated") and old.get("phys_ram_estimated") is False:
            for k in _RAM_KEYS:     # modül ayrıntısıyla okunmuş kayıt tahminle ezilmez
                data.pop(k, None)
        else:
            data.update({k: facts.get(k) for k in _RAM_KEYS})

    def text(key, value):
        if key == "phys_ram_bytes":
            return f"{round(value / 1073741824)} GB"
        if key == "phys_disk_bytes":
            return f"{round(value / 1e9)} GB"
        return str(value)

    changes = []
    for key, label in _WATCHED.items():
        before, after = old.get(key), data.get(key, old.get(key))
        if before in (None, "") or before == after:
            continue
        changes.append(f"{label}: {text(key, before)} → {text(key, after) if after not in (None, '') else 'yok'}")
    return data, changes


def store(conn, device_id: int, facts: dict, ts: int) -> list[str]:
    """Okunan değerleri devices.facts'e birleştirir (diğer anahtarlara dokunmaz). Döner: donanım değişiklikleri."""
    row = conn.execute("SELECT facts FROM devices WHERE id = %s", (device_id,)).fetchone()
    data, changes = merge((row or {}).get("facts") or {}, facts)
    data["phys_at"] = data["hw_scan_at"] = ts
    conn.execute("UPDATE devices SET facts = facts || %s::jsonb, wifi_mac = COALESCE(%s::macaddr, wifi_mac) WHERE id = %s",
                 (json.dumps(data, ensure_ascii=False), netif.permanent_mac(data.get("wifi_mac")), device_id))
    return changes


def record_changes(conn, device_id: int, changes: list[str]) -> None:
    if not changes:
        return
    row = conn.execute("SELECT COALESCE(NULLIF(label, ''), hostname, host(ip)) AS name FROM devices WHERE id = %s",
                       (device_id,)).fetchone()
    activity.record(conn, f"Donanım değişikliği — {(row or {}).get('name') or device_id}: " + "; ".join(changes))


def script(family: str, disabled=frozenset()) -> str | None:
    """Ailenin tarama betiği (hazır işlemin kendi dizini, yoksa etkin eklenti); yoksa None."""
    path = platforms.action_script(_action_dir(ACTION), family, disabled)
    if path is None:
        return None
    with open(path, encoding="utf-8-sig") as f:
        return f.read()


def scan(conn, devices: list[dict], ts: int) -> dict[int, list[str] | None]:
    """Cihazları ([{id, ip}]) okur ve saklar. Döner: cihaz → değişiklikler; okunamayan cihaz None. Betiği olmayan ailedeki
    cihaz sonuçta yer almaz."""
    out: dict[int, list[str] | None] = {}
    families = platforms.families(conn, [d["id"] for d in devices])
    disabled = platforms.disabled_extensions(conn)
    for family in sorted(set(families.values())):
        body = script(family, disabled)
        if body is None:
            continue
        hosts = [dict(d) for d in devices if families[d["id"]] == family]
        # Komut yürütücüsüyle aynı erişim: anahtarlı/parolalı cihaz ayrımını (Windows hesabı dahil) SSH güveni süzgeci yapar.
        user, password = _device_access(conn)
        if family == "windows":
            cmd, stdin = session_family.stdin_command("windows", body)
        else:
            cmd, stdin = ansible_gate.bash_command(body, None), None
        results = ansible_gate.run(hosts, user, password, command=cmd, stdin=stdin, timeout=90, connect_timeout=8,
                                   forks=min(len(hosts), 10))
        for host in hosts:
            res = results.get(host["id"], {})
            facts = parse(res.get("stdout") or "", family) if res.get("rc") == 0 else {}
            if not facts:
                out[host["id"]] = None
                continue
            out[host["id"]] = store(conn, host["id"], facts, ts)
            record_changes(conn, host["id"], out[host["id"]])
    return out
