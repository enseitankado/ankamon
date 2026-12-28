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

# İstemciyi kaldır ▸ Ankamon'un bağlantı anahtarı (Linux; son adımlardan). Ankamon'un açık anahtarı (ANKAMON_PUBKEY — katılım
# betiği ve worker executor/ssh_key_jobs.install_key ekler) bütün hesapların authorized_keys dosyalarından silinir: anahtar
# gövdesiyle eşleşir, satırın seçenekleri ya da açıklaması farklı olsa da. Katılımın yazdığı sshd_config.d/00-ankamon.conf
# kaldırılır; katılım sshd_config'i doğrudan düzenlediyse (Include satırı olmayan sürümler) yedeği yalnız aradaki fark Ankamon'un
# iki satırıysa (PermitRootLogin, PubkeyAuthentication) geri konur, yoksa bırakılır. Yeni ayar sshd -t ile doğrulanmazsa eskisi
# geri konur. Yönetim servisi yeniden yüklenir: süren bağlantılar (bu betiğinki dahil) kopmaz.
set -u
blob=$(printf '%s\n' "${ANKAMON_PUBKEY:-}" | awk '{ for (i = 1; i < NF; i++) if ($i ~ /^(ssh-|ecdsa-|sk-)/) { print $(i + 1); exit } }')
[ -n "$blob" ] || { echo "Ankamon'un anahtarı bilinmiyor; anahtar kaldırılamadı." >&2; exit 2; }
n=0
for h in /root $(getent passwd 2>/dev/null | awk -F: '$6 ~ /^\// { print $6 }' | sort -u); do
    for f in "$h/.ssh/authorized_keys" "$h/.ssh/authorized_keys2"; do
        [ -f "$f" ] && grep -qF -- "$blob" "$f" || continue
        t=$(mktemp "$f.XXXXXX") || continue
        awk -v b="$blob" '{ for (i = 1; i <= NF; i++) if ($i == b) next; print }' "$f" > "$t"
        chmod --reference="$f" "$t" 2>/dev/null
        chown --reference="$f" "$t" 2>/dev/null
        mv -f "$t" "$f"
        command -v restorecon >/dev/null 2>&1 && restorecon "$f" >/dev/null 2>&1
        n=$((n + 1))
    done
done
if [ "$n" -gt 0 ]; then
    echo "Ankamon'un bağlantı anahtarı $n anahtar dosyasından silindi."
else
    echo "Cihazda Ankamon'un bağlantı anahtarı yok."
fi

# Cihazı başka bir Ankamon da yönetiyor: yönetim servisi ayarı onun da işine yarar, yerinde kalır (kullanıcı kararı 2026-12-27).
[ -z "${ANKAMON_ORTAK:-}" ] || exit 0
D=/etc/ssh/sshd_config.d/00-ankamon.conf
CFG=/etc/ssh/sshd_config
geri=$(mktemp -d)
degisti=
if [ -e "$D" ]; then
    cp -p "$D" "$geri/"
    rm -f "$D"
    degisti=1
fi
if [ -e "$CFG.ankamon-yedek" ] && [ -e "$CFG" ]; then
    fark='^[[:space:]]*#?[[:space:]]*(PermitRootLogin|PubkeyAuthentication)[[:space:]]'
    if [ "$(grep -vE "$fark" "$CFG")" = "$(grep -vE "$fark" "$CFG.ankamon-yedek")" ]; then
        cp -p "$CFG" "$geri/sshd_config"
        cp -p "$CFG.ankamon-yedek" "$CFG"
        rm -f "$CFG.ankamon-yedek"
        degisti=1
    else
        echo "Yönetim servisi ayarı katılımdan sonra başka değişiklikler de görmüş; katılım öncesi yedeği ($CFG.ankamon-yedek) bırakıldı."
    fi
fi
if [ -n "$degisti" ]; then
    if command -v sshd >/dev/null 2>&1 || [ -x /usr/sbin/sshd ]; then
        if ! "$(command -v sshd || echo /usr/sbin/sshd)" -t >/dev/null 2>&1; then
            [ -e "$geri/00-ankamon.conf" ] && cp -p "$geri/00-ankamon.conf" "$D"
            [ -e "$geri/sshd_config" ] && cp -p "$CFG" "$CFG.ankamon-yedek" && cp -p "$geri/sshd_config" "$CFG"
            rm -rf "$geri"
            echo "Yönetim servisinin yeni ayarı doğrulanamadı; Ankamon'un ayarı geri kondu." >&2
            exit 1
        fi
    fi
    systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null || service ssh reload >/dev/null 2>&1 \
        || kill -HUP "$(cat /run/sshd.pid 2>/dev/null)" 2>/dev/null || true
    echo "Katılımda yazılan yönetim servisi ayarı kaldırıldı."
fi
rm -rf "$geri"
# Katılımın «yönetim servisi önceden de vardı» işareti: servis maddesi (varsa) bundan önce çalışıp okudu, artık gereksiz.
# Ubuntu SSH'yi soketle açar (ssh.socket açık, ssh.service kapalı); katılım ssh.service'i de açılışta başlar yapıyor. Bağı o kurduysa
# (işaret dosyasıyla aynı dakikalarda oluşmuş) eski hâline döner: çalışan servis durmaz, soket açık kalır (istemci denetimi 2026-12-24).
isaret=/etc/ssh/ankamon-ssh-onceden
bag=/etc/systemd/system/multi-user.target.wants/ssh.service
if [ -e "$isaret" ] && [ -L "$bag" ] && systemctl is-enabled --quiet ssh.socket 2>/dev/null; then
    t=$(stat -c %Y "$isaret")
    f=$(($(stat -c %Y "$bag") - t))
    if [ "${f#-}" -le 300 ]; then
        # Bağlar doğrudan silinir: «systemctl disable», /etc/rc?.d bağlarını da çevirir (onlara katılım dokunmuyor).
        rm -f "$bag"
        ad=/etc/systemd/system/sshd.service
        if [ -L "$ad" ]; then f=$(($(stat -c %Y "$ad") - t)); [ "${f#-}" -gt 300 ] || rm -f "$ad"; fi
        systemctl daemon-reload >/dev/null 2>&1
        echo "Yönetim servisinin açılış ayarı katılımdan önceki hâline döndü (ssh.socket)."
    fi
fi
# Katılım, cihazda olmayan türdeki sunucu anahtarını da üretiyor (Ubuntu 20.04'te ssh_host_dsa_key): işaretle aynı dakikalarda oluşan
# anahtar silinir. Katılım önce işareti yazar, sonra anahtar üretir: işaretten az önce oluşmuş anahtar cihazındır (Arch, eksik türü
# açılışta kendisi üretiyor; 2026-12-25). Cihazın başka anahtarı yoksa (yeni kurulmuş sistem) ya da ayarda adı geçiyorsa dokunulmaz.
# ssh_host_key: CentOS 7'nin OpenSSH'ının SSH-1 anahtarı. Saati geri alınmış cihazda kendi anahtarları işaretten çok sonra görünebilir.
if [ -e "$isaret" ]; then
    t=$(stat -c %Y "$isaret")
    eski=
    yeni=
    for k in /etc/ssh/ssh_host_*_key /etc/ssh/ssh_host_key; do
        [ -f "$k" ] || continue
        f=$(($(stat -c %Y "$k") - t))
        if [ "$f" -ge 0 ] && [ "$f" -le 300 ]; then yeni="$yeni $k"; else eski=1; fi
    done
    [ -z "$eski" ] || for k in $yeni; do
        grep -qsiE "^[[:space:]]*HostKey[[:space:]]+\"?$k" /etc/ssh/sshd_config /etc/ssh/sshd_config.d/*.conf && continue
        rm -f "$k" "$k.pub"
        echo "Katılım sırasında üretilen sunucu anahtarı silindi: ${k##*/}"
    done
fi
rm -f /etc/ssh/ankamon-ssh-kurdu "$isaret" /etc/ankamon-x11vnc-onceden
