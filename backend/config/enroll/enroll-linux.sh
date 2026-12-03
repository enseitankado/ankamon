#!/bin/sh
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

# Ankamon'a katılım betiği (Linux) — Ankamon sunucusu üretir (backend Api/EnrollApi.php), süreli kodla verilir.
# Yaptıkları: OpenSSH sunucusunu kurar ve açılışta başlar yapar; Ankamon'un AÇIK anahtarını __ANKAMON_SSH_USER__ hesabına
# ekler (parolaya dokunmaz, betikte gizli bilgi yoktur); güvenlik duvarında 22/tcp'yi açar; Ankamon'un yerel CA'sını sistem
# güven deposuna ve (varsa) tarayıcı NSS depolarına kurar (sertifika uyarısı kalkar); sonunda cihazı SSH kimliğiyle Ankamon'a
# bildirir (yönetici onaylar). Kod geçerlilik sonu: __ANKAMON_EXPIRES__
ANKAMON_URL='__ANKAMON_URL__'
PIN='__ANKAMON_PIN__'
SSH_USER='__ANKAMON_SSH_USER__'
PUBKEY='__ANKAMON_PUBKEY__'
CA_URL='__ANKAMON_CA_URL__'       # Ankamon'un yerel CA'sı (pinli HTTPS'ten iner; içerik ayrıca parmak iziyle doğrulanır)
CA_SHA='__ANKAMON_CA_SHA256__'    # CA dosyasının SHA-256'sı — sunucu üretir, doğrulanmış betikle birlikte gelir

say() { printf '%s\n' "$*"; }
step() { printf '\n\033[1m▸ %s\033[0m\n' "$*"; }
ok() { printf '  \033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$*"; }
fail() { printf '\n\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }
fetch() {
  if command -v curl >/dev/null 2>&1; then curl -fsSk --pinnedpubkey "$PIN" "$1"; elif command -v wget >/dev/null 2>&1; then wget -qO- --no-check-certificate --pinnedpubkey="$PIN" "$1"; else return 127; fi
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'
  elif command -v openssl >/dev/null 2>&1; then openssl dgst -sha256 "$1" | awk '{print $NF}'
  else echo ""; fi
}

# Ankamon'un yerel CA'sını güven depolarına kurar: bu cihazdaki tarayıcılar Ankamon arayüzüne sertifika uyarısı olmadan
# girer. İndirilen CA betiğe gömülü SHA-256 ile doğrulanır (betik pinli/SHA denetimli kanaldan geldiği için güvenilir kök).
# Sistem deposu çoğu aracı (curl/wget, Electron) kapsar; Chrome/Chromium ve Firefox KENDİ NSS depolarını okur, onlara da
# (certutil varsa) best-effort eklenir. Hiçbir hata katılımı bozmaz.
install_ca() {
  # Boş (sunucu CA'yı okuyamadı) ya da yerine konmamış şablon (altçizgi hex değil): güven adımını atla. Asıl bütünlük
  # denetimi aşağıdaki parmak izi karşılaştırmasıdır.
  case "$CA_SHA" in '' | *[!0-9a-fA-F]*)
    warn "sunucu sertifikası okunamadı; güven adımı atlandı"; return ;;
  esac
  tmp=$(mktemp) || { warn "geçici dosya açılamadı; güven adımı atlandı"; return; }
  if ! fetch "$CA_URL" > "$tmp" 2>/dev/null || [ ! -s "$tmp" ]; then
    warn "sertifika indirilemedi; güven adımı atlandı"; rm -f "$tmp"; return
  fi
  got=$(sha256_of "$tmp")
  if [ -z "$got" ] || [ "$got" != "$(printf '%s' "$CA_SHA" | tr 'A-Z' 'a-z')" ]; then
    warn "sertifika doğrulanamadı (parmak izi tutmadı); güven adımı atlandı"; rm -f "$tmp"; return
  fi

  sysdone=
  if command -v update-ca-certificates >/dev/null 2>&1 && [ -d /usr/local/share/ca-certificates ]; then
    cp "$tmp" /usr/local/share/ca-certificates/ankamon.crt 2>/dev/null &&
      update-ca-certificates >/dev/null 2>&1 && sysdone="sistem güven deposu (update-ca-certificates)"
  elif command -v update-ca-trust >/dev/null 2>&1 && [ -d /etc/pki/ca-trust/source/anchors ]; then
    cp "$tmp" /etc/pki/ca-trust/source/anchors/ankamon.crt 2>/dev/null &&
      update-ca-trust extract >/dev/null 2>&1 && sysdone="sistem güven deposu (update-ca-trust)"
  elif command -v trust >/dev/null 2>&1 && [ -d /etc/ca-certificates/trust-source/anchors ]; then
    cp "$tmp" /etc/ca-certificates/trust-source/anchors/ankamon.crt 2>/dev/null &&
      trust extract-compat >/dev/null 2>&1 && sysdone="sistem güven deposu (trust)"
  fi
  [ -n "$sysdone" ] && ok "$sysdone" || warn "sistem güven deposu bulunamadı (elle kurmanız gerekebilir)"

  # Tarayıcı NSS depoları (best-effort): Chromium ~/.pki/nssdb ve Firefox profilleri (cert9.db). certutil yoksa atlanır.
  if command -v certutil >/dev/null 2>&1; then
    nss=0
    for db in /root/.pki/nssdb /home/*/.pki/nssdb; do
      [ -d "$db" ] || continue
      certutil -d "sql:$db" -D -n "Ankamon Yerel CA" >/dev/null 2>&1
      certutil -d "sql:$db" -A -n "Ankamon Yerel CA" -t "C,," -i "$tmp" >/dev/null 2>&1 && nss=$((nss + 1))
    done
    for prof in /root/.mozilla/firefox/* /home/*/.mozilla/firefox/*; do
      [ -d "$prof" ] && [ -f "$prof/cert9.db" ] || continue
      certutil -d "sql:$prof" -D -n "Ankamon Yerel CA" >/dev/null 2>&1
      certutil -d "sql:$prof" -A -n "Ankamon Yerel CA" -t "C,," -i "$tmp" >/dev/null 2>&1 && nss=$((nss + 1))
    done
    [ "$nss" -gt 0 ] && ok "tarayıcı güven deposu (NSS): $nss profile eklendi"
  fi
  rm -f "$tmp"
}

# Betik `curl … | sh` ile stdin'den okunur: gövde işlevin içinde (sh önce tamamını okur), komutlar stdin'i yemesin diye
# </dev/null ile çalışır (apt-get vb. borudaki betiğin kalanını okuyabilirdi).
main() {
  say "Ankamon'a katılım — $(hostname 2>/dev/null)"

  # Yönetici yetkisi: root değilse betik sudo (yoksa su) ile yeniden çekilip çalıştırılır.
  if [ "$(id -u)" != 0 ]; then
    say "Yönetici (root) yetkisi gerekiyor."
    # Betik önce tamamen alınır: yarım inmiş ya da doğrulanamamış betik root ile çalışmasın.
    body=$(fetch "$ANKAMON_URL") && [ -n "$body" ] || fail "Betik Ankamon'dan yeniden alınamadı."
    if command -v sudo >/dev/null 2>&1; then
      say "sudo parolanız sorulacak:"
      printf '%s\n' "$body" | sudo sh
      exit $?
    fi
    say "sudo yok; root parolası sorulacak (su):"
    f=$(mktemp) || fail "Geçici dosya açılamadı."
    printf '%s\n' "$body" > "$f"; su -c "sh '$f'" </dev/tty; rc=$?
    rm -f "$f"
    exit $rc
  fi
  export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C.UTF-8 DEBIAN_FRONTEND=noninteractive

  step "1/6 OpenSSH sunucusu"
  if command -v sshd >/dev/null 2>&1 || [ -x /usr/sbin/sshd ]; then
    ok "zaten kurulu"
  else
    if command -v apt-get >/dev/null 2>&1; then
      apt-get install -y -q openssh-server >/dev/null 2>&1 || { apt-get update -q >/dev/null 2>&1; apt-get install -y -q openssh-server >/dev/null 2>&1; }
    elif command -v dnf >/dev/null 2>&1; then dnf install -y -q openssh-server >/dev/null 2>&1
    elif command -v yum >/dev/null 2>&1; then yum install -y -q openssh-server >/dev/null 2>&1
    elif command -v zypper >/dev/null 2>&1; then zypper -n -q install openssh-server >/dev/null 2>&1 || zypper -n -q install openssh >/dev/null 2>&1
    elif command -v pacman >/dev/null 2>&1; then pacman -S --noconfirm --needed openssh >/dev/null 2>&1
    elif command -v apk >/dev/null 2>&1; then apk add -q openssh >/dev/null 2>&1
    else fail "Paket yöneticisi bulunamadı; OpenSSH sunucusunu elle kurun ve betiği yeniden çalıştırın."
    fi
    { command -v sshd >/dev/null 2>&1 || [ -x /usr/sbin/sshd ]; } || fail "OpenSSH sunucusu kurulamadı (paket deposuna erişim gerekir)."
    ok "kuruldu"
  fi

  step "2/6 Ankamon'un anahtarı ($SSH_USER)"
  id "$SSH_USER" >/dev/null 2>&1 || fail "Bu bilgisayarda '$SSH_USER' hesabı yok."
  home=$(getent passwd "$SSH_USER" | cut -d: -f6); [ -d "$home" ] || fail "'$SSH_USER' ev dizini yok."
  (
    umask 077
    f=$home/.ssh/authorized_keys
    mkdir -p "$home/.ssh" && touch "$f" || exit 1
    if ! grep -qxF "$PUBKEY" "$f"; then
      [ ! -s "$f" ] || [ -z "$(tail -c 1 "$f")" ] || echo >> "$f"
      printf '%s\n' "$PUBKEY" >> "$f" || exit 1
    fi
    chmod 700 "$home/.ssh"; chmod 600 "$f"; chown "$SSH_USER" "$home/.ssh" "$f"
    command -v restorecon >/dev/null 2>&1 && restorecon -R "$home/.ssh" >/dev/null 2>&1
    :
  ) || fail "Anahtar yazılamadı."
  ok "eklendi (parolaya dokunulmadı)"

  step "3/6 SSH ayarı ($SSH_USER yalnız anahtarla)"
  CFG=/etc/ssh/sshd_config
  if [ -f "$CFG" ] && grep -qiE '^[[:space:]]*Include[[:space:]]+/etc/ssh/sshd_config\.d/' "$CFG"; then
    mkdir -p /etc/ssh/sshd_config.d
    # sshd'de ilk geçen değer geçerlidir: 00- önce okunur.
    printf '# Ankamon katılım betiği — Ankamon SSH anahtarıyla yönetir\nPermitRootLogin prohibit-password\nPubkeyAuthentication yes\n' > /etc/ssh/sshd_config.d/00-ankamon.conf
    ok "/etc/ssh/sshd_config.d/00-ankamon.conf"
  elif [ -f "$CFG" ]; then
    cp -p "$CFG" "$CFG.ankamon-yedek" 2>/dev/null
    sed -i -E 's/^[[:space:]]*#?[[:space:]]*PermitRootLogin[[:space:]].*/PermitRootLogin prohibit-password/; s/^[[:space:]]*#?[[:space:]]*PubkeyAuthentication[[:space:]].*/PubkeyAuthentication yes/' "$CFG"
    grep -qE '^PermitRootLogin prohibit-password' "$CFG" || printf 'PermitRootLogin prohibit-password\n' >> "$CFG"
    ok "$CFG (yedek: $CFG.ankamon-yedek)"
  fi
  ssh-keygen -A >/dev/null 2>&1
  mkdir -p /run/sshd 2>/dev/null
  SSHD=$(command -v sshd || echo /usr/sbin/sshd)
  "$SSHD" -t 2>/dev/null || warn "sshd ayar denetimi uyarı verdi: $("$SSHD" -t 2>&1 | head -n 1)"

  step "4/6 SSH servisi"
  if command -v systemctl >/dev/null 2>&1; then
    for s in ssh sshd; do
      if systemctl list-unit-files "$s.service" 2>/dev/null | grep -q "^$s.service"; then
        systemctl enable "$s.service" >/dev/null 2>&1
        systemctl restart "$s.service" >/dev/null 2>&1 && { ok "$s.service çalışıyor, açılışta başlar"; break; }
      fi
    done
  elif command -v rc-service >/dev/null 2>&1; then
    rc-update add sshd default >/dev/null 2>&1; rc-service sshd restart >/dev/null 2>&1 && ok "sshd çalışıyor"
  else
    service ssh restart >/dev/null 2>&1 || service sshd restart >/dev/null 2>&1 || "$SSHD"
  fi
  # Servis yöneticisi yoksa ya da servis kalkmadıysa sshd doğrudan başlatılır.
  if command -v pgrep >/dev/null 2>&1 && ! pgrep -x sshd >/dev/null 2>&1; then
    "$SSHD" 2>/dev/null && ok "sshd doğrudan başlatıldı (bu sistemde açılışta başlaması elle ayarlanmalı)"
  fi
  if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
    ufw allow 22/tcp >/dev/null 2>&1 && ok "güvenlik duvarı (ufw): 22/tcp açıldı"
  fi
  if command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
    firewall-cmd -q --permanent --add-service=ssh && firewall-cmd -q --reload && ok "güvenlik duvarı (firewalld): ssh açıldı"
  fi
  if command -v ss >/dev/null 2>&1; then
    ss -ltn 2>/dev/null | grep -qE '[:.]22[[:space:]]' && ok "22. port dinleniyor" || warn "22. port dinlenmiyor görünüyor"
  fi

  step "5/6 Ankamon sertifikasına güven"
  install_ca

  step "6/6 Ankamon'a bildirim"
  macs=""
  for d in /sys/class/net/*; do
    n=${d##*/}; [ "$n" = lo ] && continue; [ -e "$d/device" ] || continue
    m=$(cat "$d/address" 2>/dev/null); [ -n "$m" ] || continue
    k=e; { [ -e "$d/wireless" ] || [ -e "$d/phy80211" ]; } && k=w
    # Wi-Fi'nin kalıcı (fabrika) adresi: bağlantı rastgele adres kullanabilir.
    if [ $k = w ] && command -v ethtool >/dev/null 2>&1; then
      p=$(ethtool -P "$n" 2>/dev/null | awk '{print $NF}'); case "$p" in ??:??:??:??:??:??) [ "$p" != 00:00:00:00:00:00 ] && m=$p ;; esac
    fi
    macs="$macs${macs:+,}$n=$m=$k"
  done
  # Fiziksel kart görünmüyorsa (sanal makine/konteyner) sanal arabirimler (köprü/veth/tünel hariç).
  if [ -z "$macs" ]; then
    for d in /sys/class/net/*; do
      n=${d##*/}
      case "$n" in lo|docker*|br-*|virbr*|veth*|tun*|tap*|wg*) continue ;; esac
      m=$(cat "$d/address" 2>/dev/null)
      case "$m" in ??:??:??:??:??:??) [ "$m" != 00:00:00:00:00:00 ] && macs="$macs${macs:+,}$n=$m=e" ;; esac
    done
  fi
  os=$(. /etc/os-release 2>/dev/null; echo "$PRETTY_NAME")
  host=$(hostname 2>/dev/null)
  notify() {
    keys=$(cat /etc/ssh/ssh_host_*_key.pub 2>/dev/null)
    if command -v curl >/dev/null 2>&1; then
      res=$(curl -sSk --pinnedpubkey "$PIN" -w '\n%{http_code}' -X POST --data-urlencode "hostname=$host" --data-urlencode "os=$os" \
            --data-urlencode "family=linux" --data-urlencode "macs=$macs" --data-urlencode "hostkeys=$keys" "$ANKAMON_URL/done" 2>&1)
      kod=$(printf '%s\n' "$res" | tail -n 1)
      res=$(printf '%s\n' "$res" | sed '$d')
    else
      enc() { printf '%s\n' "$1" | sed 's/%/%25/g; s/ /%20/g; s/&/%26/g; s/+/%2B/g; s/=/%3D/g; s/,/%2C/g; s,/,%2F,g' | awk '{ printf "%s%s", (NR > 1 ? "%0A" : ""), $0 }'; }
      kod=0
      res=$(wget -qO- --content-on-error --no-check-certificate --pinnedpubkey="$PIN" \
            --post-data "hostname=$(enc "$host")&os=$(enc "$os")&family=linux&macs=$(enc "$macs")&hostkeys=$(enc "$keys")" "$ANKAMON_URL/done" 2>/dev/null) && kod=200
    fi
  }
  notify
  # Aynı imajdan çıkan bilgisayarlarda SSH kimliği kopyadır: Ankamon isterse bu bilgisayar için yenisi üretilir.
  if [ "$res" = KIMLIK-YENILE ]; then
    d=$(mktemp -d) && mkdir -p "$d/etc/ssh" && ssh-keygen -A -f "$d" >/dev/null 2>&1 && ls "$d"/etc/ssh/ssh_host_*_key >/dev/null 2>&1 && {
      rm -f /etc/ssh/ssh_host_*_key /etc/ssh/ssh_host_*_key.pub; cp -p "$d"/etc/ssh/ssh_host_* /etc/ssh/
      chmod 600 /etc/ssh/ssh_host_*_key; chmod 644 /etc/ssh/ssh_host_*_key.pub
      { systemctl restart ssh || systemctl restart sshd || service ssh restart || service sshd restart || rc-service sshd restart || kill -HUP "$(cat /run/sshd.pid)"; } >/dev/null 2>&1
      ok "bu bilgisayara özel SSH kimliği üretildi"
    }
    rm -rf "$d"
    notify
  fi
  bildirildi=
  [ "$kod" = 200 ] && bildirildi=1
  if [ -n "$bildirildi" ]; then
    # İlk satır sonuç cümlesi, sonrakiler kaydın özeti (bilgisayar adı, takma ad, MAC): her satır hizalı basılır.
    printf '%s\n' "$res" | { IFS= read -r ilk; ok "$ilk"; while IFS= read -r satir; do say "    $satir"; done; }
  else
    warn "Ankamon'a bildirilemedi${res:+ ($res)}; cihazı Ankamon'da Varlıklar ▸ Cihaz ekle ile ekleyebilirsiniz."
  fi
  say ""
  [ -n "$bildirildi" ] && say "Bitti. Yönetici Ankamon'da onaylayınca bu bilgisayar yönetilebilir."
}
main </dev/null
exit $?
