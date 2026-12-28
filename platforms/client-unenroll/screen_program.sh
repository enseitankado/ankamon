# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# İstemciyi kaldır ▸ Ekran paylaşım programı (Linux): actions/vnc-install'un kurduğu x11vnc paketi kaldırılır. Katılımdan önce de
# kuruluysa (katılım betiği işaretledi) dokunulmaz; başka bir paket ona bağlıysa (kaldırma onu da götürecekse) bırakılır — lm-sensors'taki ölçüt
# (actions/node-exporter-remove).
set -u
export DEBIAN_FRONTEND=noninteractive
# Program katılımdan önce de kuruluydu: Ankamon'un kurmadığı programa dokunulmaz (normalde madde hiç sunulmaz; bu ikinci güvence).
if [ -e /etc/ankamon-x11vnc-onceden ]; then
    # İşaret burada silinmez: kaldırma yarıda kalıp yeniden denenirse program Ankamon'unmuş gibi kaldırılırdı. En son key.sh siler.
    echo "Ekran paylaşım programı katılımdan önce de kuruluydu; kaldırılmadı."
    exit 0
fi
if ! command -v dpkg >/dev/null 2>&1; then
    if command -v x11vnc >/dev/null 2>&1; then
        echo "Bu sistemde program kaldırma desteklenmiyor (yalnız Debian tabanlı sistemler); elle kaldırılmalı." >&2
        exit 1
    fi
    echo "Ekran paylaşım programı kurulu değil."
    exit 0
fi
if ! dpkg -s x11vnc >/dev/null 2>&1; then
    echo "Ekran paylaşım programı kurulu değil."
    exit 0
fi
others=$(apt-get -s purge x11vnc 2>/dev/null | awk '/^Purg /{print $2}' | grep -vx -e x11vnc -e x11vnc-data || true)
if [ -n "$others" ]; then
    echo "Ekran paylaşım programı bırakıldı: kaldırılırsa şu paketler de giderdi: $(echo $others)."
    exit 0
fi
paketler=x11vnc
dpkg -s x11vnc-data >/dev/null 2>&1 && paketler="x11vnc x11vnc-data"
if ! apt-get purge -y -q -o DPkg::Lock::Timeout=300 $paketler >/dev/null; then
    echo "Ekran paylaşım programı kaldırılamadı." >&2
    exit 1
fi
echo "Ekran paylaşım programı kaldırıldı."
