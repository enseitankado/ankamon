# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# İstemci devralma (Linux; kullanıcı kararı 2026-12-27; worker executor/client_takeover.py çalıştırır). ANKAMON_KIP: yokla → yalnız
# listeler; devral → başka Ankamon'ların anahtarlarını siler. Başka Ankamon'un anahtarı: açıklaması TAM olarak «ankamon» (eski sürüm)
# ya da «ankamon:<ad>:<8 onaltılık>» olan ve gövdesi ANKAMON_PUBKEY'den farklı satır. Öteki anahtarlara (kullanıcınınkiler,
# ankamon-tasinabilir@…, ankamon-sunucu-kabugu) dokunulmaz. Bu betik Ankamon'un kendi anahtarıyla açılan oturumda çalışır: eski
# anahtar silinirken yenisinin geçerli olduğu böylece kesindir.
# Çıktı: BASKA=<açıklama>, SILINDI=<satır>, LOG=<hedef>|<adresi>, KILIT=<ad>, BITTI.
set -u
blob=$(printf '%s\n' "${ANKAMON_PUBKEY:-}" | awk '{ print $2 }')
[ -n "$blob" ] || { echo "Ankamon'un anahtarı bilinmiyor." >&2; exit 2; }
P='
function baska(   i, k) {
  if ($1 ~ /^#/) return ""
  k = 0
  for (i = 1; i < NF; i++) if ($i ~ /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp[0-9]+)$/) { k = i; break }
  if (!k || NF != k + 2 || $(k + 1) == b) return ""
  if ($NF == "ankamon" || $NF ~ /^ankamon:[A-Za-z0-9._-]+:[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]$/) return $NF
  return ""
}'
n=0
for h in $( { echo /root; getent passwd 2>/dev/null || cat /etc/passwd; } | awk -F: '/^\/root$/ { print; next } $6 ~ /^\/./ { print $6 }' | sort -u); do
    for f in "$h/.ssh/authorized_keys" "$h/.ssh/authorized_keys2"; do
        [ -f "$f" ] || continue
        l=$(tr -d '\r' < "$f" | awk -v b="$blob" "$P"'{ x = baska(); if (x != "") print x }')
        [ -n "$l" ] || continue
        printf '%s\n' "$l" | sed 's/^/BASKA=/'
        [ "${ANKAMON_KIP:-yokla}" = devral ] || continue
        f=$(readlink -f "$f")
        t=$f.ankamon-$$
        # cp -p: sahibi ve izinleri korunur (yoksa yönetim servisi dosyayı yok sayar).
        cp -p "$f" "$t" && awk -v b="$blob" "$P"'{ s = $0; sub(/\r$/, ""); if (baska() == "") print s }' "$f" > "$t" && mv -f "$t" "$f" ||
            { rm -f "$t"; echo "Anahtar dosyası yazılamadı: $f" >&2; exit 1; }
        command -v restorecon >/dev/null 2>&1 && restorecon "$f" >/dev/null 2>&1
        n=$((n + $(printf '%s\n' "$l" | wc -l)))
    done
done
echo "SILINDI=$n"
hedef=$(sed -n 's/.*target="\([^"]*\)".*/\1/p' /etc/rsyslog.d/90-tiha-remote.conf 2>/dev/null | head -n 1)
[ -z "$hedef" ] || echo "LOG=$hedef|$(getent ahosts "$hedef" 2>/dev/null | awk 'NR == 1 { print $1 }')"
[ -e /etc/systemd/system/ankamon-screen-lock.service ] && echo "KILIT=ekran"
[ -e /etc/systemd/system/ankamon-input-lock.service ] && echo "KILIT=klavye/fare"
[ -e /etc/systemd/system/ankamon-sound-limit.service ] && echo "KILIT=ses sınırı"
[ -e /etc/polkit-1/rules.d/49-ankamon-wifi-off.rules ] && echo "KILIT=Wi-Fi"
for k in /var/lib/ankamon/kilitli-hesaplar/*; do [ -f "$k" ] && echo "KILIT=hesap ${k##*/}"; done
echo BITTI
exit 0
