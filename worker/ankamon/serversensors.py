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

"""Ankamon sunucusunun sıcaklık sensörleri (kullanıcı isteği 2026-12-20): işlemci, disk ve anakart.

Kaynak çekirdeğin /sys/class/hwmon (yedek: /sys/class/thermal) dizinleridir: konteyner ana makinenin çekirdeğini paylaştığından
ana makinenin sensörleri doğrudan okunur, ek yetki ya da program gerekmez. Sensör sürücüleri ana makinede yüklenir (install.sh
configure_sensors: lm-sensors, drivetemp, coretemp/k10temp …); sürücüsü olmayan ya da sanal makinede ilgili değer None kalır.

- tick(): connwatch döngüsünde SAMPLE_SECONDS'ta bir OUT dosyasına yazar — alt çubuğun Sıcaklık paneli (backend SystemApi)
  ve kaynak kullanımı penceresinin Sıcaklık sekmesi (ServerUsageApi::sensors) okur.
- Geçmiş: worker tasks/server_sensors.py dakikada bir server_sensor_history tablosuna yazar (göç 119).
"""

import json
import logging
import os
import re
import time

HWMON = "/sys/class/hwmon"
THERMAL = "/sys/class/thermal"
OUT = "/run/ankamon/server-usage/sensors.json"
SAMPLE_SECONDS = 10.0
# Bağlı olmayan sensör girişleri 0, eksi ya da 127/128 °C gösterir: makul aralık dışı değer sayılmaz.
MIN_C, MAX_C = 1.0, 120.0
ERROR_LOG_EVERY = 600

_CPU = re.compile(r"^(coretemp|k10temp|k8temp|zenpower|via_cputemp|cpu[\w-]*|soc[\w-]*|x86_pkg_temp|bcm2835_thermal|scpi_sensors)$", re.I)
_DISK = re.compile(r"^(drivetemp|nvme)", re.I)
# Anakart sayılmayanlar: pil, ekran kartı, ağ kartı, SFP modülü, güç kaynağı.
_OTHER = re.compile(r"^(BAT|iwl|ath|mt7|rtw|amdgpu|radeon|nouveau|nvidia|i915|xe$|r8169|mlx|bnxt|ixgbe|igb|tg3|sfp|corsair|ucsi|hidpp)", re.I)
_CPU_LABEL = re.compile(r"^(Package id|Tctl|Tdie)", re.I)
_BOARD_LABEL = re.compile(r"(SYSTIN|M/?B\b|Motherboard|Mainboard|Board|System|Ambient)", re.I)
_CPU_ON_BOARD = re.compile(r"(CPU|PECI|Core)", re.I)
# Anakartı en iyi temsil eden sürücü önce: kartın izleme yongası, sonra ACPI/yonga seti.
_BOARD_CHIPS = (re.compile(r"^(nct|it8|f71|w83|asus|dell|hp|thinkpad|sch5|lm[789]|emc|adt|gigabyte)", re.I),
                re.compile(r"^(acpitz|rp1_adc|pch)", re.I))

log = logging.getLogger("ankamon.serversensors")


def _read(path: str) -> str:
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            return f.read().strip()
    except OSError:
        return ""


def _celsius(path: str) -> float | None:
    try:
        value = int(_read(path)) / 1000.0
    except ValueError:
        return None
    return round(value, 1) if MIN_C <= value <= MAX_C else None


def _number(text: str) -> int:
    return int(re.sub(r"\D", "", text) or 0)


def _kind(chip: str) -> str:
    if _CPU.match(chip):
        return "cpu"
    if _DISK.match(chip):
        return "disk"
    return "other" if _OTHER.match(chip) else "board"


def _disk_name(directory: str) -> str:
    """hwmon dizininin diski: «sda · Samsung SSD 870» (drivetemp: SCSI aygıtı, nvme: denetleyici)."""
    device = os.path.join(directory, "device")
    model = re.sub(r"\s+", " ", _read(os.path.join(device, "model")))
    try:
        block = sorted(os.listdir(os.path.join(device, "block")))[0]
    except (OSError, IndexError):
        m = re.search(r"/(nvme\d+)/", os.path.realpath(device) + "/")
        block = m.group(1) if m else ""
    return " · ".join(x for x in (block, model) if x) or "Disk"


def read_sensors(hwmon: str = HWMON, thermal: str = THERMAL) -> list[dict]:
    """Okunabilen bütün sıcaklıklar: [{id, kind: cpu|disk|board|other, chip, label, value, main}]. id yeniden başlatmada
    değişmesin diye hwmon numarasını değil sürücü adını (diskte disk adını) taşır. main: diskin kendi sıcaklığı (NVMe ek
    algılayıcıları hariç)."""
    out: list[dict] = []
    used: set[str] = set()
    try:
        names = sorted(os.listdir(hwmon), key=_number)
    except OSError:
        names = []
    for name in names:
        directory = os.path.join(hwmon, name)
        chip = _read(os.path.join(directory, "name"))
        try:
            inputs = sorted((f for f in os.listdir(directory) if re.match(r"^temp\d+_input$", f)), key=_number)
        except OSError:
            continue
        kind = _kind(chip)
        disk = _disk_name(directory) if kind == "disk" else ""
        for item in inputs:
            value = _celsius(os.path.join(directory, item))
            if value is None:
                continue
            part = item[:-len("_input")]
            label = _read(os.path.join(directory, part + "_label"))
            base = f"{disk.split(' · ')[0] if disk else chip}:{label or part}"
            ident, n = base, 2
            while ident in used:
                ident, n = f"{base}#{n}", n + 1
            used.add(ident)
            main = True
            if disk:
                main = label in ("", "Composite")
                text = disk if main else f"{disk} ({label})"
            else:
                text = label or (chip if len(inputs) == 1 else f"{chip} {part}")
            out.append({"id": ident[:80], "kind": kind, "chip": chip, "label": text[:80], "value": value, "main": main})
    if not any(s["kind"] == "cpu" for s in out):
        # hwmon'da işlemci yok: ısı bölgelerinden (ör. bazı ARM kartları).
        try:
            zones = sorted((z for z in os.listdir(thermal) if z.startswith("thermal_zone")), key=_number)
        except OSError:
            zones = []
        for zone in zones:
            chip = _read(os.path.join(thermal, zone, "type"))
            value = _celsius(os.path.join(thermal, zone, "temp"))
            if value is not None and re.search(r"cpu|soc|x86_pkg", chip, re.I):
                out.append({"id": f"{chip}:{zone}"[:80], "kind": "cpu", "chip": chip, "label": chip[:80], "value": value, "main": True})
    return out


def _peak(items: list[dict]) -> float | None:
    return max((s["value"] for s in items), default=None)


def summary(sensors: list[dict]) -> dict:
    """Alt çubuğun üç değeri: işlemci (paket sıcaklığı, yoksa en sıcak çekirdek), en sıcak disk, anakart."""
    cpus = [s for s in sensors if s["kind"] == "cpu"]
    board = [s for s in sensors if s["kind"] == "board"]
    cpu = _peak([s for s in cpus if _CPU_LABEL.match(s["label"])])
    if cpu is None:
        cpu = _peak(cpus)
    if cpu is None:
        cpu = _peak([s for s in board if _CPU_ON_BOARD.search(s["label"])])
    plain = [s for s in board if not _CPU_ON_BOARD.search(s["label"])]
    pools = [[s for s in plain if _BOARD_LABEL.search(s["label"])]]
    pools += [[s for s in plain if chips.match(s["chip"])] for chips in _BOARD_CHIPS]
    pools.append(plain)
    return {"cpu": cpu, "disk": _peak([s for s in sensors if s["kind"] == "disk" and s["main"]]),
            "board": next((pool[0]["value"] for pool in pools if pool), None)}


_last_at = 0.0
_last_error_at = 0.0
_vm: dict | None | bool = False   # False: henüz bakılmadı

# Sanal makine üreticileri (DMI sys_vendor / product_name / board_vendor içinde aranır) → gösterilecek ad.
_VM_VENDORS = (("qemu", "QEMU/KVM"), ("kvm", "KVM"), ("vmware", "VMware"), ("virtualbox", "VirtualBox"), ("innotek", "VirtualBox"),
               ("xen", "Xen"), ("parallels", "Parallels"), ("bochs", "Bochs"), ("bhyve", "bhyve"), ("proxmox", "Proxmox (KVM)"),
               ("google compute", "Google Cloud"), ("amazon ec2", "Amazon EC2"), ("openstack", "OpenStack"),
               ("digitalocean", "DigitalOcean"), ("hetzner", "Hetzner Cloud"), ("virtual machine", "Hyper-V"))


def detect_vm(dmi: str = "/sys/class/dmi/id", cpuinfo: str = "/proc/cpuinfo", hypervisor: str = "/sys/hypervisor/type",
              dt: str = "/proc/device-tree/compatible") -> dict | None:
    """Ankamon sunucusu sanal makinede mi (kullanıcı isteği 2026-12-22: Sıcaklık sekmesi sensörlerin neden okunamadığını söyler).
    Konteyner içinden de görülen ipuçları: DMI üretici/ürün adı, işlemcinin «hypervisor» bayrağı (x86), Xen'in /sys/hypervisor'ı,
    ARM'da QEMU «virt» aygıt ağacı. Döner: {"kind": ad} ya da None (gerçek donanım ya da anlaşılamadı)."""
    dmi_text = " ".join(_read(os.path.join(dmi, name)) for name in ("sys_vendor", "product_name", "board_vendor", "chassis_vendor")).lower()
    # Hyper-V: üretici «Microsoft Corporation», ürün «Virtual Machine» (Surface gibi gerçek Microsoft donanımı bu adı taşımaz).
    for key, name in _VM_VENDORS:
        if key in dmi_text:
            return {"kind": name}
    xen = _read(hypervisor)
    if xen:
        return {"kind": xen.capitalize()}
    if "linux,dummy-virt" in _read(dt).replace("\0", " "):
        return {"kind": "QEMU (ARM)"}
    try:
        with open(cpuinfo, encoding="utf-8", errors="replace") as f:
            for line in f:
                if line.startswith("flags") and " hypervisor" in line:
                    return {"kind": "sanal makine"}
    except OSError:
        pass
    return None


def vm_info() -> dict | None:
    """detect_vm, bir kez (donanım çalışırken değişmez)."""
    global _vm
    if _vm is False:
        try:
            _vm = detect_vm()
        except Exception:  # noqa: BLE001
            _vm = None
    return _vm


def tick() -> None:
    """connwatch döngüsünden çağrılır; SAMPLE_SECONDS'ta bir ölçer, hata fırlatmaz."""
    global _last_at, _last_error_at
    now = time.time()
    if 0 <= now - _last_at < SAMPLE_SECONDS:
        return
    _last_at = now
    try:
        sensors = read_sensors()
        os.makedirs(os.path.dirname(OUT), exist_ok=True)
        tmp = OUT + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump({"ts": now, **summary(sensors), "sensors": sensors, "vm": vm_info()}, f, ensure_ascii=False,
                      separators=(",", ":"))
        os.chmod(tmp, 0o644)
        os.replace(tmp, OUT)
    except Exception:  # noqa: BLE001 — bağlantı izleyici düşmesin
        if now - _last_error_at >= ERROR_LOG_EVERY:
            _last_error_at = now
            log.exception("sıcaklık sensörleri okunamadı")
