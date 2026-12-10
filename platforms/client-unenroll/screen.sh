# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# İstemciyi kaldır ▸ Ekran izleme servisi (Linux). Ankamon'un ekran işlevleri cihazda kalıcı süreç bırakmaz, hepsi uzaktan
# yönetim bağlantısıyla o an başlatılır (worker screen/remote.py, chat.py, taskmgr.py, audio.py; executor/cast.py, relay.py):
# süren olanlar kapatılır ve vnc-install'un yönetim servisine yazdığı yerel tünel izni kaldırılır. pkill desenleri satır başına
# çapalı: yoksa bu betiği taşıyan "bash -c …" satırı da eşleşir ve bağlantı kendini öldürür (bkz. executor/cast.py _STOP).
set -u
kapat() { pkill -f "$1" 2>/dev/null && echo "$2"; return 0; }
kapat '^x11vnc .*-localhost -once' "Süren ekran izleme bağlantısı kapatıldı."
kapat '^parec -d @DEFAULT_MONITOR@ --format=s16le' "Süren ses dinleme kapatıldı."
kapat "^python3 -u -c import base64,sys;exec.compile.base64.b64decode.sys.argv.1..,.ankamon-chat" "Sohbet penceresi kapatıldı."
kapat "^python3 -u -c import base64,sys;exec.compile.base64.b64decode.sys.argv.1..,.ankamon-taskmgr" "Görev yöneticisi bağlantısı kapatıldı."
for d in /run/ankamon-cast /run/ankamon-relay; do
    [ -d "$d" ] || continue
    [ -s "$d/pid" ] && pkill -TERM -g "$(cat "$d/pid")" 2>/dev/null
    pkill -f "^sh $d/run.sh" 2>/dev/null
    pkill -f "^python3 $d/cover.py" 2>/dev/null
    rm -rf "$d"
    case $d in *cast) echo "Yansıtma durduruldu." ;; *) echo "Ekran aktarımı durduruldu." ;; esac
done
pkill -f '^mpv .*--x11-name=ankamon-cast' 2>/dev/null
C=/etc/ssh/sshd_config.d/90-ankamon-screen.conf
if [ -e "$C" ]; then
    rm -f "$C"
    if sshd -t 2>/dev/null; then
        systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null || true
    fi
    echo "Ekran izleme için yönetim servisinde açılan yerel tünel izni kaldırıldı."
fi
echo "Ekran izleme servisi kaldırıldı."
