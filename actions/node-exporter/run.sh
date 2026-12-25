# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

set -eu
export DEBIAN_FRONTEND=noninteractive
PORT="${PORT:-9100}"

apt-get update -q || echo "Uyarı: paket listesi güncellenemedi, mevcut listeyle deneniyor." >&2
# Önerilen paketler bilinçli olarak alınmaz: cihaza sunucu donanımı yığını (ipmitool, openipmi) getirir.
# Lock::Timeout: cihaz o sırada kendini güncelliyorsa (unattended-upgrades) kilidin boşalması beklenir (Ubuntu 24.04 VM, 2026-12-25).
apt-get install -y -o DPkg::Lock::Timeout=300 --no-install-recommends prometheus-node-exporter lm-sensors

DEFAULTS=/etc/default/prometheus-node-exporter
if grep -q '^ARGS=' "$DEFAULTS" 2>/dev/null; then
    sed -i "s|^ARGS=.*|ARGS=\"--web.listen-address=:$PORT\"|" "$DEFAULTS"
else
    echo "ARGS=\"--web.listen-address=:$PORT\"" >> "$DEFAULTS"
fi

yes '' | sensors-detect --auto >/dev/null 2>&1 || true
systemctl restart systemd-modules-load.service lm-sensors.service 2>/dev/null || true

# Fan/pil/anakart sensörleri: anakarttaki donanım izleme yongasının (Super I/O: ITE it87, Nuvoton
# nct6775, Fintek f71882fg) çekirdek sürücüsü yüklenir ve açılışta kendiliğinden yüklenmesi sağlanır
# (/etc/modules-load.d/ankamon-sensors.conf). node_exporter yeniden başlamadan ÖNCE yapılır ki fan devri,
# CMOS pil gerilimi ve anakart sıcaklığı ilk okumadan itibaren sunulsun. Yonga desteklenmiyorsa hiçbir
# şey kalıcı yazılmaz; bu adımın başarısızlığı kurulumu bozmaz. Çıktıdaki "[Super I/O]" satırı
# MetricsApi::coverage'ın "bu cihazda denendi" işaretidir — metni değiştirirken orayı da güncelleyin.
SUPERIO_CONF=/etc/modules-load.d/ankamon-sensors.conf
superio_hwmon() {  # $1 = hwmon adı öneki → bulunan ilk hwmon adı
    for h in /sys/class/hwmon/hwmon*; do
        n=$(cat "$h/name" 2>/dev/null) || continue
        case "$n" in "$1"*) echo "$n"; return 0 ;; esac
    done
    return 1
}
superio_found=""
# Sürücü → hwmon "name" öneki. Desteklemeyen sürücü yüklenmez (ENODEV). 2026-12-21 (kullanıcı isteği: «her donanımda çalışabilecek
# araç»): Nuvoton NCT6683/6686/6687 (Intel, ASRock, MSI kartları) ve eski Winbond W83627 aileleri de denenir.
for pair in it87:it87 nct6775:nct67 nct6683:nct66 f71882fg:f71 w83627ehf:w836; do
    mod=${pair%%:*}; prefix=${pair#*:}
    if chip=$(superio_hwmon "$prefix"); then
        echo "$mod zaten yüklü ($chip)."
        superio_found="$superio_found $mod"
        continue
    fi
    modinfo "$mod" >/dev/null 2>&1 || continue
    if modprobe "$mod" 2>/dev/null && sleep 1 && chip=$(superio_hwmon "$prefix"); then
        echo "$mod yüklendi: $chip yongası bulundu."
        superio_found="$superio_found $mod"
    else
        # Yükleme başarılı olsa bile yonga yoksa modül boşuna kalmasın.
        modprobe -r "$mod" 2>/dev/null || true
    fi
done
# Eski ad (tiha-mon) döneminin dosyası: kalıptan gelen cihazlarda başka anakartın modülünü (ör. AMD
# cihazdan nct6775) taşıyabilir; açılışta "Failed to insert module ... No such device" bırakır. Bu cihazda
# çalışan sürücü zaten yukarıda bulunup yeni dosyaya yazıldığından eski dosya silinir.
if [ -e /etc/modules-load.d/tiha-mon-sensors.conf ]; then
    rm -f /etc/modules-load.d/tiha-mon-sensors.conf
    echo "Eski /etc/modules-load.d/tiha-mon-sensors.conf kaldırıldı."
fi
# İşlemci sıcaklığı (Intel coretemp, AMD k10temp; çoğu sistemde kendiliğinden yüklenir) ve SATA disk sıcaklığı (drivetemp: çekirdeğin
# kendi SMART okuması, Linux 5.6+; NVMe diskler sıcaklığını sürücüsüz verir). Yalnız yongası/diski bulunan sürücü kalıcı yazılır.
extra_found=""
for pair in coretemp:coretemp k10temp:k10temp; do
    mod=${pair%%:*}; prefix=${pair#*:}
    superio_hwmon "$prefix" >/dev/null && continue
    modinfo "$mod" >/dev/null 2>&1 || continue
    if modprobe "$mod" 2>/dev/null && sleep 1 && superio_hwmon "$prefix" >/dev/null; then
        echo "$mod yüklendi (işlemci sıcaklığı)."; extra_found="$extra_found $mod"
    else
        modprobe -r "$mod" 2>/dev/null || true
    fi
done
if ls /sys/class/scsi_disk/* >/dev/null 2>&1 && modinfo drivetemp >/dev/null 2>&1; then
    if superio_hwmon drivetemp >/dev/null || { modprobe drivetemp 2>/dev/null && sleep 1 && superio_hwmon drivetemp >/dev/null; }; then
        echo "drivetemp etkin (SATA disk sıcaklığı)."; extra_found="$extra_found drivetemp"
    else
        modprobe -r drivetemp 2>/dev/null || true
    fi
fi
if [ -n "$superio_found$extra_found" ]; then
    {
        echo "# Ankamon \"Metrik izlemeyi kur\": anakart donanım izleme yongası (fan/pil/anakart sensörleri), işlemci ve disk sıcaklığı sürücüleri."
        for mod in $superio_found $extra_found; do echo "$mod"; done
    } > "$SUPERIO_CONF.tmp"
    chmod 644 "$SUPERIO_CONF.tmp"
    mv "$SUPERIO_CONF.tmp" "$SUPERIO_CONF"
else
    rm -f "$SUPERIO_CONF"  # bu cihazda yüklenemeyen modül açılışa kalmasın
fi
if [ -n "$superio_found" ]; then
    echo "[Super I/O] fan/pil/anakart sensörleri etkin:$superio_found (açılışta yüklenir: $SUPERIO_CONF)."
else
    echo "[Super I/O] desteklenen anakart sensör yongası bulunamadı; fan devri, CMOS pili ve anakart sıcaklığı bu cihazda okunamaz."
fi

systemctl enable prometheus-node-exporter >/dev/null 2>&1
systemctl restart prometheus-node-exporter
systemctl is-active --quiet prometheus-node-exporter
echo "node_exporter :$PORT portunda çalışıyor."

if [ -n "$superio_found" ] && command -v sensors >/dev/null 2>&1; then
    echo
    sensors 2>/dev/null | grep -E '^(it87|nct|f71|w83)|fan[0-9]|Vbat|temp[0-9]' || true
fi
