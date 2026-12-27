# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# node_exporter ölçümlerini (inputs.prometheus, metric_version = 1) tek ölçüme indirir:
#   metrics, etiketler: device_id, name ve aşağıdaki KEEP_TAGS; alan: value
# Listede olmayan her şey atılır — cihaz başına seri sayısı düşük kalsın diye.

KEEP = {
    "node_load1": True,
    "node_load5": True,
    "node_load15": True,
    "node_cpu_seconds_total": True,
    "node_memory_MemTotal_bytes": True,
    "node_memory_MemAvailable_bytes": True,
    "node_memory_SwapTotal_bytes": True,
    "node_memory_SwapFree_bytes": True,
    "node_filesystem_size_bytes": True,
    "node_filesystem_avail_bytes": True,
    "node_disk_read_bytes_total": True,
    "node_disk_written_bytes_total": True,
    "node_disk_io_time_seconds_total": True,
    "node_network_receive_bytes_total": True,
    "node_network_transmit_bytes_total": True,
    "node_network_up": True,
    "node_hwmon_temp_celsius": True,
    "node_hwmon_fan_rpm": True,
    # İşlemci soğutması (Anomaliler «İşlemci soğutması yetersiz»): paket ısıl kısma sayacı (Intel; çekirdek başına olanı
    # «core» etiketi tutulmadığından seriler karışırdı, alınmaz) ve çekirdek frekansı (yükte düşmesi kısmanın izi).
    "node_cpu_package_throttles_total": True,
    "node_cpu_scaling_frequency_hertz": True,
    # Super I/O (it87/nct6775/f71882fg) gerilimlerinden yalnız CMOS pili (in8 = Vbat) — bkz. apply().
    "node_hwmon_in_volts": True,
    # Disk sıcaklığı: cihazdaki prometheus-node-exporter-collectors zamanlayıcılarının textfile
    # çıktısı (smartmon 15 dk'da bir; SATA'da 194 ya da 190 numaralı öznitelik, NVMe'de nvme_).
    "smartmon_temperature_celsius_raw_value": True,
    "smartmon_airflow_temperature_cel_raw_value": True,
    "nvme_temperature_celsius": True,
    # Dizüstü pili (kullanıcı isteği 2026-12-27): doluluk %, gerilim, tam dolu / tasarım kapasitesi (Linux pilleri Wh ya da Ah verir)
    # ve prize takılı mı. Windows'ta Ankamon'un sensör sunucusu aynı adlarla yazar. Bkz. apply().
    "node_power_supply_capacity": True,
    "node_power_supply_voltage_volt": True,
    "node_power_supply_energy_full": True,
    "node_power_supply_energy_full_design": True,
    "node_power_supply_charge_full": True,
    "node_power_supply_charge_full_design": True,
    "node_power_supply_online": True,
    "node_thermal_zone_temp": True,
    "node_boot_time_seconds": True,
    "node_time_seconds": True,
    "node_procs_running": True,
    "node_timex_offset_seconds": True,
    # Çekirdeğin saat eşitleme bayrağı (1 = NTP ile eşitli) — Anomaliler "NTP eşitlenmemiş" kuralı.
    "node_timex_sync_status": True,
}

KEEP_TAGS = ["device_id", "cpu", "mode", "device", "mountpoint", "fstype", "chip", "sensor", "type", "zone"]

CPU_MODES = ["idle", "user", "system", "iowait"]
SKIP_FSTYPES = ["tmpfs", "devtmpfs", "overlay", "squashfs", "ramfs", "autofs", "fuse.portal", "efivarfs"]
# w836: Winbond W83627EHF/DHG (in8 = VBAT, 2026-12-21). nct6683 burada yok: girişleri etiketlidir, in8 pil değildir.
SUPERIO_CHIPS = ["it87", "nct67", "f71", "w836"]
SKIP_DEV_PREFIXES = ["lo", "veth", "docker", "br-", "virbr", "loop", "ram", "dm-"]

def apply(metric):
    name = metric.name
    if name not in KEEP:
        return None

    value = None
    for field in ("gauge", "counter", "untyped"):
        if field in metric.fields:
            value = metric.fields[field]
            break
    if value == None:
        return None

    tags = metric.tags
    if name == "node_cpu_seconds_total" and tags.get("mode") not in CPU_MODES:
        return None
    if name.startswith("node_filesystem_") and tags.get("fstype") in SKIP_FSTYPES:
        return None
    if name.startswith("node_network_") or name.startswith("node_disk_"):
        device = tags.get("device", "")
        for prefix in SKIP_DEV_PREFIXES:
            if device.startswith(prefix):
                return None

    if name == "node_hwmon_in_volts":
        chip = tags.get("chip", "")
        if tags.get("sensor") != "in8" or not any([c in chip for c in SUPERIO_CHIPS]):
            return None
    # Bağlı olmayan sensör girişleri (ör. it87 temp2 = -70) grafikleri ve en düşük değeri bozmasın.
    if name == "node_hwmon_temp_celsius" and value < -20:
        return None
    # Yalnız bilgisayarın kendi pili (BAT0, CMB0…): kablosuz fare/klavye pilleri de aynı ölçümle gelir (hidpp_battery_0). Priz
    # (AC, ADP1…) yalnız «online»dadır. Etiketi metrics_tag'de "device" sütununa yazılır.
    if name.startswith("node_power_supply_"):
        supply = tags.pop("power_supply") if "power_supply" in tags else ""
        if name != "node_power_supply_online" and not supply.startswith("BAT") and not supply.startswith("CMB"):
            return None
        tags["device"] = supply
    # smartmon disk adını "disk" etiketiyle verir; metrics_tag'de karşılığı "device" sütunu.
    if name.startswith("smartmon_") and "disk" in tags:
        tags["device"] = tags.pop("disk")

    for key in tags.keys():
        if key not in KEEP_TAGS:
            tags.pop(key)
    tags["name"] = name

    metric.name = "metrics"
    metric.fields.clear()
    metric.fields["value"] = float(value)
    return metric
