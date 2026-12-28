# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# Son teyit (kullanıcı isteği 2026-12-28; worker executor/client_unenroll.py verify_body): kaldırıldı denen maddelerin izi cihazda
# duruyor mu. Yalnız okur. ANKAMON_MADDELER: başarıyla biten maddelerin kimlikleri. Çıktı: "KALDI|<madde>|<ne kaldı>" ve "BILGI|<metin>".
# Bilerek bırakılan (Ankamon'dan önce kurulu program, başka sunucuya giden log ayarı) iz sayılmaz.
set -u
var() { case " ${ANKAMON_MADDELER:-} " in *" $1 "*) return 0 ;; esac; return 1; }
kaldi() { printf 'KALDI|%s|%s\n' "$1" "$2"; }
dosya() { m=$1; shift; for f in "$@"; do [ -e "$f" ] && kaldi "$m" "$f"; done; return 0; }
paket_var() { command -v dpkg-query >/dev/null 2>&1 && [ "$(dpkg-query -W -f='${db:Status-Status}' "$1" 2>/dev/null)" = installed ]; }

if var screen; then
    pgrep -f '^x11vnc .*-localhost -once' >/dev/null 2>&1 && kaldi screen "çalışan ekran izleme süreci"
    dosya screen /run/ankamon-cast /run/ankamon-relay /etc/ssh/sshd_config.d/90-ankamon-screen.conf
fi
if var screen_program && [ ! -e /etc/ankamon-x11vnc-onceden ] && paket_var x11vnc; then
    # Kaldırılınca başka paketler de gidecekse betik programı bilerek bırakır.
    [ -n "$(apt-get -s purge x11vnc 2>/dev/null | awk '/^Purg /{print $2}' | grep -vx -e x11vnc -e x11vnc-data)" ] \
        || kaldi screen_program "ekran paylaşım programı kurulu"
fi
if var logs && [ -e /etc/rsyslog.d/90-tiha-remote.conf ]; then
    hedef=$(sed -n 's/.*target="\([^"]*\)".*/\1/p' /etc/rsyslog.d/90-tiha-remote.conf | head -n 1 | LC_ALL=C tr '[:upper:]' '[:lower:]')
    gelen=${SSH_CONNECTION:-}
    for a in ${ANKAMON_NAMES:-} ${ANKAMON_IP:-} ${gelen%% *}; do
        [ -n "$hedef" ] && [ "$hedef" = "$a" ] && { kaldi logs "log yönlendirme ayarı"; break; }
    done
fi
if var sensors; then
    paket_var prometheus-node-exporter && kaldi sensors "metrik izleme programı kurulu"
    dosya sensors /etc/modules-load.d/ankamon-sensors.conf /etc/modules-load.d/tiha-mon-sensors.conf
fi
if var hosts && grep -qF -e '# ankamon-sunucu-adi' -e '# ankamon sunucusu:' /etc/hosts 2>/dev/null; then
    kaldi hosts "/etc/hosts içindeki ad kaydı"
fi
if var locks; then
    dosya locks /etc/systemd/system/ankamon-screen-lock.service /etc/systemd/system/ankamon-input-lock.service \
        /etc/systemd/system/ankamon-sound-limit.service /etc/polkit-1/rules.d/49-ankamon-wifi-off.rules
fi
if var accounts && [ -n "$(ls -A /var/lib/ankamon/kilitli-hesaplar 2>/dev/null)" ]; then
    kaldi accounts "kilitli hesap: $(echo $(ls -1 /var/lib/ankamon/kilitli-hesaplar))"
fi
if var keepers; then
    dosya keepers /etc/systemd/system/ankamon-wol-hazir-tut.service /usr/local/sbin/ankamon-wol-hazir-tut \
        /usr/lib/systemd/system-sleep/ankamon-wol /etc/udev/rules.d/81-ankamon-wol.rules
fi
if var ca; then
    for f in /usr/local/share/ca-certificates/ankamon.crt /etc/pki/ca-trust/source/anchors/ankamon.crt \
             /etc/ca-certificates/trust-source/anchors/ankamon.crt /etc/pki/trust/anchors/ankamon.crt; do
        [ -f "$f" ] || continue
        # Ortak yönetimde başka bir Ankamon'un sertifikasına dokunulmaz.
        [ -n "${ANKAMON_ORTAK:-}" ] && [ "$(sha256sum "$f" | cut -d' ' -f1)" != "${ANKAMON_CA_SHA256:-}" ] && continue
        kaldi ca "$f"
    done
fi
if var files; then
    dosya files /var/log/ankamon-katilim.log /etc/modules.ankamon-yedek
fi
# Hiçbir maddenin tanımadığı Ankamon hizmeti: hata değil, raporda bilgi.
if [ -z "${ANKAMON_ORTAK:-}" ]; then
    kalan=
    for f in /etc/systemd/system/ankamon-*.service /etc/systemd/system/ankamon-*.timer; do
        [ -e "$f" ] || continue
        case ${f##*/} in
            ankamon-screen-lock.*|ankamon-input-lock.*|ankamon-sound-limit.*|ankamon-wol-hazir-tut.*) ;;
            *) kalan="$kalan ${f##*/}" ;;
        esac
    done
    [ -z "$kalan" ] || printf 'BILGI|%s\n' "Cihazda kalan başka Ankamon hizmetleri:$kalan"
fi
