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

"""Hazır işlemlerin Linux cihaza kurduğu paketlerin kaydı (yetki/istemci denetimi 2026-12-24): İstemciyi kaldır iz bırakmasın.

Log sunucusunu ayarla, cihazda yoksa rsyslog'u; Metrik izlemeyi kur prometheus-node-exporter ile lm-sensors'ı; ekran izleme x11vnc'yi
kurar. Kaldırırken «bu paketi Ankamon mu kurdu, zaten var mıydı» bilinmediğinden paketler cihazda kalıyordu. action.json'da
"tracks_packages": true olan işlemin betiği wrap() ile sarılır: öncesi ve sonrası kurulu paket listesi karşılaştırılır, yeni gelenler
/var/lib/ankamon/kurulan-paketler dosyasına (satır başına bir ad) yazılır. Kaldırma betikleri (platforms/client-unenroll) REMOVE_FN'deki
işlevlerle YALNIZ bu kayıttaki paketleri, yalnız kayıt dışı bir paketi de götürmeyecekse kaldırır. Kayıttan önce kurulmuş
istemcilerde dosya yoktur: paketlere dokunulmaz.

Paket yöneticisi apt olmayan dağıtımda (Fedora, openSUSE, Alpine…) apt-get çağrısı «command not found» yerine nedeni söyler; gereken
program zaten kuruluysa betik apt-get'e hiç uğramaz ve çalışır."""

RECORD = "/var/lib/ankamon/kurulan-paketler"

_LIST = "dpkg-query -W -f='${Package} ${db:Status-Status}\\n' 2>/dev/null | awk '$2 == \"installed\" { print $1 }' | LC_ALL=C sort -u"

_HEAD = """command_not_found_handle() {
    if [ "$1" = apt-get ]; then
        echo "Bu işlem cihaza paket kurar; paket kurulumu yalnız Debian tabanlı sistemlerde (Pardus, Debian, Ubuntu…) desteklenir. Bu cihaz: $(. /etc/os-release 2>/dev/null; echo "${PRETTY_NAME:-bilinmeyen dağıtım}")." >&2
    else
        echo "$1: komut bulunamadı" >&2
    fi
    return 127
}
ankamon_paketler() { """ + _LIST + """; }
ankamon_once=$(ankamon_paketler)
(
"""

_TAIL = """
)
ankamon_rc=$?
if [ -n "$ankamon_once" ]; then
    ankamon_yeni=$(LC_ALL=C comm -13 <(printf '%s\\n' "$ankamon_once") <(ankamon_paketler))
    if [ -n "$ankamon_yeni" ]; then
        mkdir -p """ + RECORD.rsplit("/", 1)[0] + """
        { cat """ + RECORD + """ 2>/dev/null; printf '%s\\n' "$ankamon_yeni"; } | LC_ALL=C sort -u > """ + RECORD + """.yeni \\
            && mv -f """ + RECORD + """.yeni """ + RECORD + """
    fi
fi
exit "$ankamon_rc"
"""

# ankamon_paket_kaldir <ad…>: kayıttaki bu paketler; ankamon_paket_artik: kayıttakilerden artık hiçbir şeyin gerektirmedikleri + kaydın
# güncellenmesi (kurulu kalmayan satırlar düşer, boşalan dosya silinir).
REMOVE_FN = """ANKAMON_KAYIT=""" + RECORD + """
ankamon_apt() { DEBIAN_FRONTEND=noninteractive apt-get -q -o DPkg::Lock::Timeout=300 "$@"; }
ankamon_purge() {
    digerleri=$(ankamon_apt -s purge "$@" 2>/dev/null | awk '/^(Purg|Remv) / { print $2 }' | grep -vxF -f "$ANKAMON_KAYIT")
    if [ -n "$digerleri" ]; then
        echo "Bırakıldı: $* (kaldırılırsa şunlar da giderdi: $(echo $digerleri))."
        return 1
    fi
    ankamon_apt -y purge "$@" >/dev/null 2>&1 && echo "Ankamon'un kurduğu paket kaldırıldı: $*."
}
ankamon_paket_kaldir() {
    [ -s "$ANKAMON_KAYIT" ] && command -v apt-get >/dev/null 2>&1 || return 0
    for p in "$@"; do
        grep -qxF -- "$p" "$ANKAMON_KAYIT" || continue
        [ "$(dpkg-query -W -f='${db:Status-Status}' "$p" 2>/dev/null)" = installed ] && ankamon_purge "$p"
    done
    return 0
}
ankamon_paket_artik() {
    [ -e "$ANKAMON_KAYIT" ] && command -v apt-get >/dev/null 2>&1 || return 0
    for tur in 1 2 3; do
        artik=$(ankamon_apt -s autoremove 2>/dev/null | awk '/^(Remv|Purg) / { print $2 }' | grep -xF -f "$ANKAMON_KAYIT")
        [ -n "$artik" ] && ankamon_purge $artik || break
    done
    """ + _LIST + """ | grep -xF -f "$ANKAMON_KAYIT" > "$ANKAMON_KAYIT.yeni"
    if [ -s "$ANKAMON_KAYIT.yeni" ]; then mv -f "$ANKAMON_KAYIT.yeni" "$ANKAMON_KAYIT"; else rm -f "$ANKAMON_KAYIT.yeni" "$ANKAMON_KAYIT"; fi
    return 0
}
"""


def wrap(body: str) -> str:
    """Paket kuran Linux betiğini kayıt tutan kabukla sarar; betiğin çıkış kodu korunur."""
    return _HEAD + body + _TAIL


def for_action(spec: dict, family: str, body: str) -> str:
    """action.json'da tracks_packages varsa ve hedef Linux ise wrap(body), değilse body."""
    return wrap(body) if family == "linux" and spec.get("tracks_packages") else body
