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
# Yaptıkları: ilk iş uzaktan açmayı (Wake-on-LAN — kapalı ve uykudan) hazırlar; OpenSSH sunucusunu kurar ve açılışta başlar
# yapar; Ankamon'un AÇIK anahtarını __ANKAMON_SSH_USER__ hesabına ekler (parolaya dokunmaz, betikte gizli bilgi yoktur);
# güvenlik duvarında 22/tcp'yi açar; Ankamon'un yerel CA'sını sistem güven deposuna ve (varsa) tarayıcı NSS depolarına kurar
# (sertifika uyarısı kalkar); sonunda cihazı SSH kimliğiyle Ankamon'a bildirir (yönetici onaylar).
# Ekranda Windows betiğiyle aynı sade adımlar görünür (kullanıcı isteği 2026-12-03: ev kullanıcısının anlayacağı dil);
# teknik ayrıntı /var/log/ankamon-katilim.log'a yazılır. Kod geçerlilik sonu: __ANKAMON_EXPIRES__
ANKAMON_URL='__ANKAMON_URL__'
PIN='__ANKAMON_PIN__'
SSH_USER='__ANKAMON_SSH_USER__'
PUBKEY='__ANKAMON_PUBKEY__'
CA_URL='__ANKAMON_CA_URL__'       # Ankamon'un yerel CA'sı (pinli HTTPS'ten iner; içerik ayrıca parmak iziyle doğrulanır)
CA_SHA='__ANKAMON_CA_SHA256__'    # CA dosyasının SHA-256'sı — sunucu üretir, doğrulanmış betikle birlikte gelir
LOG=/var/log/ankamon-katilim.log
STEP=0
STEPS=6

# Ekran: adım başlığı (camgöbeği), yeşil "tamam", sarı uyarı, aynı satırda güncellenen durum (now). Teknik ayrıntı log()'a.
say() { printf '%s\n' "$*"; }
log() { printf '%s  %s\n' "$(date '+%F %T' 2>/dev/null)" "$*" >> "$LOG" 2>/dev/null; }
step() { STEP=$((STEP + 1)); printf '\n  \033[36m[%d/%d]  %s\033[0m\n' "$STEP" "$STEPS" "$*"; log "=== Adım $STEP: $*"; }
now() { printf '\r          \033[90m%-64s\033[0m' "$*"; }
clr() { printf '\r%76s\r' ''; }
ok() { clr; printf '          \033[32m%s\033[0m\n' "$*"; }
warn() { clr; printf '          \033[33m%s\033[0m\n' "$*"; }
fail() {
  clr; log "HATA: $*"
  printf '\n  \033[31mİşlem tamamlanamadı: %s\033[0m\n' "$*" >&2
  printf '  \033[33mLütfen Ankamon giriş ekranından yeni bir komut alıp yeniden deneyin.\033[0m\n' >&2
  printf '  Sorun sürerse yöneticiye şu dosyayı iletin: %s\n' "$LOG" >&2
  exit 1
}
# Uzun süren komut arka planda; beklerken geçen süre gösterilir (kullanıcı betiğin kilitlendiğini sanmasın). Çıktı log'a.
wait_run() {
  msg=$1; shift
  log "\$ $*"
  "$@" >> "$LOG" 2>&1 &
  pid=$!; s=0
  while kill -0 "$pid" 2>/dev/null; do
    now "$msg ($s sn)"
    sleep 1; s=$((s + 1))
  done
  wait "$pid"
}
fetch() {
  if command -v curl >/dev/null 2>&1; then curl -fsSk --pinnedpubkey "$PIN" "$1"; elif command -v wget >/dev/null 2>&1; then wget -qO- --no-check-certificate --pinnedpubkey="$PIN" "$1"; else return 127; fi
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'
  elif command -v openssl >/dev/null 2>&1; then openssl dgst -sha256 "$1" | awk '{print $NF}'
  else echo ""; fi
}

# Uzaktan açma (Wake-on-LAN; kullanıcı isteği 2026-12-03 — katılımın ilk işi): kablolu kartlarda sihirli paketle uyandırma
# şimdi (ethtool) ve kalıcı olarak açılır — NetworkManager varsa bağlantı ayarıyla (802-3-ethernet.wake-on-lan magic; ETAP/
# Pardus), yoksa udev kuralıyla (açılışta ethtool). Sihirli paketle uyandırma kartta açıkken uykudan uyandırma da çalışır
# (sürücü aygıtın uyandırma iznini birlikte açar). BIOS'taki Wake on LAN ayarına dokunulmaz. Kart yoksa 1 döner.
wol_setup() {
  wired=
  for d in /sys/class/net/*; do
    [ -e "$d/device" ] || continue
    { [ -e "$d/wireless" ] || [ -e "$d/phy80211" ]; } && continue
    wired=1
  done
  [ -n "$wired" ] || { log "WoL: kablolu ağ kartı yok"; return 1; }
  # ethtool ETAP'ta kurulu gelmez: kurulursa ayar ŞİMDİ de geçerli olur (NetworkManager ayarı ancak bir sonraki
  # bağlantıda devreye girer). Kurulamazsa (depo erişimi yok/kilitli) yalnız kalıcı ayar yapılır.
  if ! command -v ethtool >/dev/null 2>&1 && command -v apt-get >/dev/null 2>&1; then
    wait_run "Gerekli araç kuruluyor..." apt-get install -y -q ethtool || log "WoL: ethtool kurulamadı"
  fi
  n=0
  for d in /sys/class/net/*; do
    i=${d##*/}
    [ -e "$d/device" ] || continue
    { [ -e "$d/wireless" ] || [ -e "$d/phy80211" ]; } && continue
    done_i=
    if command -v ethtool >/dev/null 2>&1; then
      sup=$(ethtool "$i" 2>/dev/null | awk -F: '/Supports Wake-on/ {gsub(/[ \t]/, "", $2); print $2}')
      log "WoL $i: kartın desteği '${sup:-?}'"
      case "$sup" in *g*) ethtool -s "$i" wol g >> "$LOG" 2>&1 && done_i=1 ;; esac
    fi
    if command -v nmcli >/dev/null 2>&1; then
      con=$(nmcli -g GENERAL.CONNECTION device show "$i" 2>/dev/null)
      if [ -n "$con" ] && nmcli connection modify "$con" 802-3-ethernet.wake-on-lan magic >> "$LOG" 2>&1; then
        done_i=1; log "WoL $i: NetworkManager bağlantısı '$con' → magic"
      fi
    fi
    [ -n "$done_i" ] && n=$((n + 1))
  done
  if [ "$n" -gt 0 ] && ! command -v nmcli >/dev/null 2>&1 && command -v ethtool >/dev/null 2>&1 && [ -d /etc/udev/rules.d ]; then
    printf '%s\n' '# Ankamon katılım betiği: kablolu kartta sihirli paketle uyandırma (Wake-on-LAN), açılışta ve kart takılınca' \
      "ACTION==\"add\", SUBSYSTEM==\"net\", KERNEL!=\"lo\", RUN+=\"$(command -v ethtool) -s %k wol g\"" > /etc/udev/rules.d/81-ankamon-wol.rules
    log "WoL: /etc/udev/rules.d/81-ankamon-wol.rules yazıldı"
  fi
  [ "$n" -gt 0 ]
}

# Ankamon'un yerel CA'sını güven depolarına kurar: bu cihazdaki tarayıcılar Ankamon arayüzüne sertifika uyarısı olmadan
# girer. İndirilen CA betiğe gömülü SHA-256 ile doğrulanır (betik pinli/SHA denetimli kanaldan geldiği için güvenilir kök).
# Sistem deposu çoğu aracı (curl/wget, Electron) kapsar; Chrome/Chromium ve Firefox KENDİ NSS depolarını okur, onlara da
# (certutil varsa) best-effort eklenir. Hiçbir hata katılımı bozmaz. Kuruldu ise 0 döner; ayrıntılar log'a.
install_ca() {
  # Boş (sunucu CA'yı okuyamadı) ya da yerine konmamış şablon (altçizgi hex değil): güven adımını atla. Asıl bütünlük
  # denetimi aşağıdaki parmak izi karşılaştırmasıdır.
  case "$CA_SHA" in '' | *[!0-9a-fA-F]*)
    log "CA: sunucu sertifikası okunamadı"; return 1 ;;
  esac
  tmp=$(mktemp) || return 1
  if ! fetch "$CA_URL" > "$tmp" 2>/dev/null || [ ! -s "$tmp" ]; then
    log "CA: indirilemedi"; rm -f "$tmp"; return 1
  fi
  got=$(sha256_of "$tmp")
  if [ -z "$got" ] || [ "$got" != "$(printf '%s' "$CA_SHA" | tr 'A-Z' 'a-z')" ]; then
    log "CA: parmak izi tutmadı"; rm -f "$tmp"; return 1
  fi

  sysdone=
  if command -v update-ca-certificates >/dev/null 2>&1 && [ -d /usr/local/share/ca-certificates ]; then
    cp "$tmp" /usr/local/share/ca-certificates/ankamon.crt 2>/dev/null &&
      update-ca-certificates >> "$LOG" 2>&1 && sysdone="update-ca-certificates"
  elif command -v update-ca-trust >/dev/null 2>&1 && [ -d /etc/pki/ca-trust/source/anchors ]; then
    cp "$tmp" /etc/pki/ca-trust/source/anchors/ankamon.crt 2>/dev/null &&
      update-ca-trust extract >> "$LOG" 2>&1 && sysdone="update-ca-trust"
  elif command -v trust >/dev/null 2>&1 && [ -d /etc/ca-certificates/trust-source/anchors ]; then
    cp "$tmp" /etc/ca-certificates/trust-source/anchors/ankamon.crt 2>/dev/null &&
      trust extract-compat >> "$LOG" 2>&1 && sysdone="trust"
  fi
  log "CA: sistem güven deposu: ${sysdone:-bulunamadı}"

  # Tarayıcı NSS depoları (best-effort): Chromium ~/.pki/nssdb ve Firefox profilleri (cert9.db). certutil yoksa atlanır.
  nss=0
  if command -v certutil >/dev/null 2>&1; then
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
  fi
  log "CA: tarayıcı NSS depoları: $nss"
  rm -f "$tmp"
  [ -n "$sysdone" ] || [ "$nss" -gt 0 ]
}

# 22. port dinleniyor mu (ss yoksa sshd süreci var mı) — systemd soket etkinleştirmesinde (ssh.socket) sshd süreci
# ilk bağlantıya dek olmayabilir, bu yüzden önce port bakılır.
sshd_up() {
  if command -v ss >/dev/null 2>&1; then ss -ltn 2>/dev/null | grep -qE '[:.]22[[:space:]]'
  elif command -v pgrep >/dev/null 2>&1; then pgrep -x sshd >/dev/null 2>&1
  else return 0; fi
}

# SSH hizmetini (ssh/sshd) etkinleştirip yeniden başlatır; servis yöneticisi yoksa sshd doğrudan. Çalışıyorsa 0.
restart_sshd() {
  if command -v systemctl >/dev/null 2>&1; then
    for s in ssh sshd; do
      if systemctl list-unit-files "$s.service" 2>/dev/null | grep -q "^$s.service"; then
        systemctl enable "$s.service" >> "$LOG" 2>&1
        systemctl restart "$s.service" >> "$LOG" 2>&1 && { log "$s.service çalışıyor"; break; }
      fi
    done
  elif command -v rc-service >/dev/null 2>&1; then
    rc-update add sshd default >> "$LOG" 2>&1; rc-service sshd restart >> "$LOG" 2>&1
  else
    service ssh restart >> "$LOG" 2>&1 || service sshd restart >> "$LOG" 2>&1
  fi
  sleep 1
  if ! sshd_up; then
    "$SSHD" >> "$LOG" 2>&1 && log "sshd doğrudan başlatıldı (açılışta başlaması elle ayarlanmalı)"
    sleep 1
  fi
  sshd_up
}

# Betik `curl … | sh` ile stdin'den okunur: gövde işlevin içinde (sh önce tamamını okur), komutlar stdin'i yemesin diye
# </dev/null ile çalışır (apt-get vb. borudaki betiğin kalanını okuyabilirdi).
main() {
  # Yönetici yetkisi: root değilse betik sudo (yoksa su) ile yeniden çekilip çalıştırılır.
  if [ "$(id -u)" != 0 ]; then
    say "Bu işlem için yönetici izni gerekiyor."
    # Betik önce tamamen alınır: yarım inmiş ya da doğrulanamamış betik root ile çalışmasın.
    body=$(fetch "$ANKAMON_URL") && [ -n "$body" ] || fail "Ankamon'a ulaşılamadı."
    if command -v sudo >/dev/null 2>&1; then
      say "Lütfen bilgisayara giriş parolanızı yazın (yazarken ekranda görünmez) ve Enter'a basın:"
      printf '%s\n' "$body" | sudo sh
      exit $?
    fi
    say "Lütfen yönetici (root) parolasını yazın (yazarken ekranda görünmez) ve Enter'a basın:"
    f=$(mktemp) || fail "Geçici dosya açılamadı."
    printf '%s\n' "$body" > "$f"; su -c "sh '$f'" </dev/tty; rc=$?
    rm -f "$f"
    exit $rc
  fi
  export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C.UTF-8 DEBIAN_FRONTEND=noninteractive
  : >> "$LOG" 2>/dev/null; chmod 600 "$LOG" 2>/dev/null
  host=$(hostname 2>/dev/null)
  os=$(. /etc/os-release 2>/dev/null; echo "$PRETTY_NAME")
  log "Katılım başladı: $host, $os"

  printf '\n   \033[36m==================================================\033[0m\n'
  printf '   \033[36m             ANKAMON  -  Bilgisayar Ekleme\033[0m\n'
  printf '   \033[36m==================================================\033[0m\n'
  printf '     \033[90mBilgisayar : %s\033[0m\n' "$host"
  printf '     \033[90mLütfen işlem tamamlanana kadar bekleyin...\033[0m\n'

  step "Uzaktan açma özelliği hazırlanıyor"
  if wol_setup; then ok "tamam (bilgisayar Ankamon'dan açılabilecek)"
  else warn "bu bilgisayar ağdan açılamıyor (kablolu ağ kartı yok ya da desteklemiyor); önemli değil"; fi

  step "Gerekli bileşenler kuruluyor"
  if command -v sshd >/dev/null 2>&1 || [ -x /usr/sbin/sshd ]; then
    log "OpenSSH sunucusu zaten kurulu"
  else
    if command -v apt-get >/dev/null 2>&1; then
      wait_run "Kuruluyor..." apt-get install -y -q openssh-server ||
        { wait_run "Paket listesi güncelleniyor..." apt-get update -q; wait_run "Kuruluyor..." apt-get install -y -q openssh-server; }
    elif command -v dnf >/dev/null 2>&1; then wait_run "Kuruluyor..." dnf install -y -q openssh-server
    elif command -v yum >/dev/null 2>&1; then wait_run "Kuruluyor..." yum install -y -q openssh-server
    elif command -v zypper >/dev/null 2>&1; then wait_run "Kuruluyor..." zypper -n -q install openssh-server || wait_run "Kuruluyor..." zypper -n -q install openssh
    elif command -v pacman >/dev/null 2>&1; then wait_run "Kuruluyor..." pacman -S --noconfirm --needed openssh
    elif command -v apk >/dev/null 2>&1; then wait_run "Kuruluyor..." apk add -q openssh
    else fail "Bu bilgisayarda program kurma aracı bulunamadı."
    fi
    { command -v sshd >/dev/null 2>&1 || [ -x /usr/sbin/sshd ]; } || fail "Gerekli bileşen kurulamadı (bilgisayarın internete erişimi gerekir)."
  fi
  ok "tamam"

  step "Ankamon'un bu bilgisayarı yönetmesi için izin hazırlanıyor"
  id "$SSH_USER" >/dev/null 2>&1 || fail "Bu bilgisayarda '$SSH_USER' hesabı yok."
  home=$(getent passwd "$SSH_USER" | cut -d: -f6); [ -d "$home" ] || fail "'$SSH_USER' hesabının ev dizini yok."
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
  ) || fail "İzin anahtarı yazılamadı."
  log "Anahtar $home/.ssh/authorized_keys'e eklendi (parolaya dokunulmadı)"
  # SSH ayarı: $SSH_USER yalnız anahtarla girer.
  CFG=/etc/ssh/sshd_config
  if [ -f "$CFG" ] && grep -qiE '^[[:space:]]*Include[[:space:]]+/etc/ssh/sshd_config\.d/' "$CFG"; then
    mkdir -p /etc/ssh/sshd_config.d
    # sshd'de ilk geçen değer geçerlidir: 00- önce okunur.
    printf '# Ankamon katılım betiği — Ankamon SSH anahtarıyla yönetir\nPermitRootLogin prohibit-password\nPubkeyAuthentication yes\n' > /etc/ssh/sshd_config.d/00-ankamon.conf
    log "/etc/ssh/sshd_config.d/00-ankamon.conf yazıldı"
  elif [ -f "$CFG" ]; then
    cp -p "$CFG" "$CFG.ankamon-yedek" 2>/dev/null
    sed -i -E 's/^[[:space:]]*#?[[:space:]]*PermitRootLogin[[:space:]].*/PermitRootLogin prohibit-password/; s/^[[:space:]]*#?[[:space:]]*PubkeyAuthentication[[:space:]].*/PubkeyAuthentication yes/' "$CFG"
    grep -qE '^PermitRootLogin prohibit-password' "$CFG" || printf 'PermitRootLogin prohibit-password\n' >> "$CFG"
    log "$CFG düzenlendi (yedek: $CFG.ankamon-yedek)"
  fi
  ssh-keygen -A >> "$LOG" 2>&1
  mkdir -p /run/sshd 2>/dev/null
  SSHD=$(command -v sshd || echo /usr/sbin/sshd)
  "$SSHD" -t >> "$LOG" 2>&1 || log "UYARI: sshd ayar denetimi uyarı verdi"
  now "Başlatılıyor..."
  restart_sshd || fail "Uzaktan erişim hizmeti başlatılamadı (bilgisayarı yeniden başlatmak çoğu kez sorunu çözer)."
  ok "tamam"

  step "Ağ izinleri ayarlanıyor"
  if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
    ufw allow 22/tcp >> "$LOG" 2>&1 && log "ufw: 22/tcp açıldı"
  fi
  if command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
    firewall-cmd -q --permanent --add-service=ssh >> "$LOG" 2>&1 && firewall-cmd -q --reload >> "$LOG" 2>&1 && log "firewalld: ssh açıldı"
  fi
  ok "tamam"

  step "Güvenlik sertifikası tanınıyor"
  if install_ca; then ok "tamam (Ankamon'a girerken artık uyarı çıkmayacak)"
  else warn "bu adım atlandı (önemli değil; daha sonra da yapılabilir)"; fi

  step "Ankamon'a kaydediliyor"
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
  log "Kartlar: $macs"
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
    log "Bildirim: HTTP $kod $(printf '%s' "$res" | tr '\n' '|')"
  }
  notify
  # Aynı imajdan çıkan bilgisayarlarda SSH kimliği kopyadır: Ankamon isterse bu bilgisayar için yenisi üretilir.
  if [ "$res" = KIMLIK-YENILE ]; then
    d=$(mktemp -d) && mkdir -p "$d/etc/ssh" && ssh-keygen -A -f "$d" >/dev/null 2>&1 && ls "$d"/etc/ssh/ssh_host_*_key >/dev/null 2>&1 && {
      rm -f /etc/ssh/ssh_host_*_key /etc/ssh/ssh_host_*_key.pub; cp -p "$d"/etc/ssh/ssh_host_* /etc/ssh/
      chmod 600 /etc/ssh/ssh_host_*_key; chmod 644 /etc/ssh/ssh_host_*_key.pub
      { systemctl restart ssh || systemctl restart sshd || service ssh restart || service sshd restart || rc-service sshd restart || kill -HUP "$(cat /run/sshd.pid)"; } >/dev/null 2>&1
      log "bu bilgisayara özel SSH kimliği üretildi"
    }
    rm -rf "$d"
    notify
  fi
  if [ "$kod" = 200 ]; then
    ok "tamam"
    printf '\n   \033[32m==================================================\033[0m\n'
    # Sunucu yanıtının ilk satırı sonuç cümlesi (otomatik onay / yönetici onayı bekliyor), sonrakiler kaydın özeti.
    printf '%s\n' "$res" | while IFS= read -r satir; do printf '   \033[32m%s\033[0m\n' "$satir"; done
    printf '   \033[32mİşlem tamamlandı. Bu pencereyi kapatabilirsiniz.\033[0m\n'
    printf '   \033[32m==================================================\033[0m\n'
  else
    # Sunucunun açıklaması (Türkçe, son kullanıcıya uygun) varsa o; bağlantı hatası (curl:/wget: ...) gösterilmez.
    case "$res" in '' | curl:* | wget:*) res="Ankamon'a ulaşılamadı." ;; esac
    warn "$res"
    say "Diğer adımlar tamam. Lütfen Ankamon giriş ekranından yeni bir komut alıp yeniden çalıştırın (bu kez çok hızlı olacak)."
  fi
}
main </dev/null
exit $?
