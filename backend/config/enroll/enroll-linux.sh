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
# Yaptıkları: önce bilgisayarı yoklar (dağıtım/sürüm, paket biçimi ve ön yüzü, paket yöneticisinin mimarisi, libc, init —
# teshis.htm) ve hiçbir şeye dokunmadan komutun geçerliliğini sorar (süre, cihaz sayısı, bu bilgisayar zaten eklenmiş mi);
# Ankamon yoklama olgularından hangi paketin, Ankamon'daki hangi depodan kurulacağını söyler (ya da teşhis kesin değilse /
# sistem desteklenmiyorsa durdurur). Sonra uzaktan açmayı (Wake-on-LAN) hazırlar; OpenSSH sunucusunu kurar (Ankamon'daki
# paket önbelleğinden — apt, dnf/yum/zypper, apk, pacman — yoksa internetteki depolardan) ve açılışta başlar yapar (systemd ya
# da OpenRC); Ankamon'un AÇIK anahtarını __ANKAMON_SSH_USER__ hesabına ekler (parolaya dokunmaz, betikte gizli bilgi yoktur);
# güvenlik duvarında 22/tcp'yi açar; Ankamon'un yerel CA'sını güven depolarına kurar; cihazı SSH kimliğiyle Ankamon'a bildirir
# (yönetici onaylar); bildirim başarılıysa uzaktan açmayı hazır tutan hizmeti kurar.
# Yalnız POSIX sh (bash, python, perl varsayılmaz: CentOS 7'de python yok, Alpine'de bash yok); curl ya da (busybox) wget.
# Ekranda Windows betiğiyle aynı sade görünüm: debug'lı kodda bütün adımlar ve durumlar, değilse tek ilerleme satırı ve sonuç
# (kullanıcı isteği 2026-12-25). Teknik ayrıntı iki durumda da /var/log/ankamon-katilim.log'a yazılır.
# Komut satırı betiği SHA-256'sıyla doğrular ve önüne gizli değeri ("G=…") ekler: Ankamon'a gidenler onunla imzalanır (HMAC).
# Kod geçerlilik sonu: __ANKAMON_EXPIRES__
ANKAMON_URL='__ANKAMON_URL__'
PIN='__ANKAMON_PIN__'
SSH_USER='__ANKAMON_SSH_USER__'
PUBKEY='__ANKAMON_PUBKEY__'
CA_URL='__ANKAMON_CA_URL__'       # Ankamon'un yerel CA'sı (düz HTTP; içerik parmak iziyle doğrulanır)
CA_SHA='__ANKAMON_CA_SHA256__'    # CA dosyasının SHA-256'sı — sunucu üretir, doğrulanmış betikle birlikte gelir
APT_URL='__ANKAMON_APT_URL__'     # Ankamon'un deb önbelleği (pinli HTTPS; asıl depo adresi ön denetimden — DEPO)
PKG_URL='__ANKAMON_PKG_URL__'     # Ankamon'un rpm/apk/pacman önbelleği (düz HTTP; paketleri dağıtımın imzası korur)
# Bu betiğin sürümü ve tarihi (platforms/client-components.json «katilim»; kullanıcı isteği 2026-12-21): başarıda cihaza iz yazılır.
BILESEN_SURUM='__ANKAMON_BILESEN_SURUM__'
BILESEN_TARIH='__ANKAMON_BILESEN_TARIH__'
GIZLI=${G:-}
unset G
LOG=/var/log/ankamon-katilim.log
STEP=0
STEPS=6
# Debug kodu (Ankamon istemcisi ekle ▸ Debug; kullanıcı isteği 2026-12-25): dolu → adımlar, durumlar ve bulgular ekrana yazılır;
# boş → ekranda tek ilerleme satırı, sonda sonuç ve yalnız elle iş isteyen uyarılar.
AYRINTI='__ANKAMON_DEBUG__'
[ "$AYRINTI" = 1 ] || AYRINTI=

# Ekran: adım başlığı (camgöbeği), yeşil "tamam", sarı uyarı, aynı satırda güncellenen durum (now). Teknik ayrıntı log()'a.
say() { printf '%s\n' "$*"; }
log() { printf '%s  %s\n' "$(date '+%F %T' 2>/dev/null)" "$*" >> "$LOG" 2>/dev/null; }
step() {
  STEP=$((STEP + 1)); log "=== Adım $STEP: $*"
  if [ -n "$AYRINTI" ]; then printf '\n  \033[36m[%d/%d]  %s\033[0m\n' "$STEP" "$STEPS" "$*"; else ilerle 0; fi
}
# Tek ilerleme satırı (debug'sız kod): yüzde adımdan ve süren işte geçen saniyeden ($1) gelir, geri gitmez.
ILERI=0
ilerle() {
  il_p=0
  [ "$STEP" -eq 0 ] || il_p=$(((STEP - 1) * 100 / STEPS + $1 * 16 / ($1 + 20)))
  [ "$il_p" -le "$ILERI" ] || ILERI=$il_p
  il_s=; [ "$1" -lt 3 ] || il_s="($1 sn)"
  il_b=; il_i=0
  while [ "$il_i" -lt 20 ]; do
    if [ $((il_i * 5)) -lt "$ILERI" ]; then il_b="$il_b#"; else il_b="$il_b."; fi
    il_i=$((il_i + 1))
  done
  printf '\r  Ankamon istemcisi kuruluyor  \033[36m[%s]\033[0m %3d%%  %-10s' "$il_b" "$ILERI" "$il_s"
}
now() { if [ -n "$AYRINTI" ]; then printf '\r          \033[90m%-64s\033[0m' "$*"; else ilerle 0; fi; }
clr() { printf '\r%76s\r' ''; }
ok() { [ -n "$AYRINTI" ] || { log "$*"; return 0; }; clr; printf '          \033[32m%s\033[0m\n' "$*"; }
warn() { [ -n "$AYRINTI" ] || { log "uyarı: $*"; return 0; }; clr; printf '          \033[33m%s\033[0m\n' "$*"; }
# Teşhis çıktısı (kullanıcı isteği 2026-12-11): info = mevcut durum / yapılan iş, bulgu = yönetimi bozan (bozacak) bir durum.
# Bulgular sonda yeniden listelenir ve Ankamon'a bildirilir: daha önce eklenmiş bilgisayarda neyin bozulduğu anlaşılsın.
BULGULAR=
COZULMEDI=   # elle düzeltme isteyen bulgular (satır satır)
ESKI=
info() { log "durum: $*"; [ -n "$AYRINTI" ] || return 0; clr; printf '          \033[90m- %s\033[0m\n' "$*"; }
bulgu() {
  log "BULGU: $*"
  [ -z "$AYRINTI" ] || { clr; printf '          \033[33m! %s\033[0m\n' "$*"; }
  BULGULAR="$BULGULAR${BULGULAR:+
}$*"
  # Elle düzeltme isteyen bulgu çözülmemiş sayılır: sondaki mesaj "yönetilebilir" demesin.
  case "$*" in *\ elle\ *|*hâlâ*|*denetlenmeli*|*kalıcı\ izin*) COZULMEDI="$COZULMEDI${COZULMEDI:+
}$*" ;; esac
}
# Daha önce eklenmiş bilgisayarda eksik olan şey bir bulgudur, ilk eklemede olağandır: eksikse "$1" ya da "$2".
eksik() { if [ -n "$ESKI" ]; then bulgu "$1"; else info "$2"; fi; }
ozet() {
  if [ -z "$AYRINTI" ]; then
    [ -n "$COZULMEDI" ] || return 0
    printf '\n  \033[33mElle düzeltilmesi gerekenler:\033[0m\n'
    printf '%s\n' "$COZULMEDI" | while IFS= read -r satir; do printf '    \033[33m! %s\033[0m\n' "$satir"; done
  elif [ -n "$BULGULAR" ]; then
    printf '\n  \033[33mBu bilgisayarda dikkat edilen durumlar:\033[0m\n'
    printf '%s\n' "$BULGULAR" | while IFS= read -r satir; do printf '    \033[33m! %s\033[0m\n' "$satir"; done
  elif [ -n "$ESKI" ] && [ -z "${BASKA:-}" ]; then
    printf '\n  \033[90mBu bilgisayarda yönetimi engelleyen bir ayar bulunamadı. Sorun büyük olasılıkla ağ tarafındadır\n  (adres değişikliği, kablo, ağ filtresi) ya da bilgisayar o sırada kapalı veya uykudaydı.\033[0m\n'
  fi
}
fail() {
  clr; log "HATA: $*"
  ozet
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
    if [ -n "$AYRINTI" ]; then now "$msg ($s sn)"; else ilerle "$s"; fi
    sleep 1; s=$((s + 1))
  done
  wait "$pid"
}
has() { command -v "$1" >/dev/null 2>&1; }

# Ankamon'dan düz HTTP ile indirir (içerik çağıranda özetle ya da paket imzasıyla doğrulanır). Zaman aşımı 5 dk.
http_get() {
  if has curl; then curl -fsSL --max-time 300 "$1"; elif has wget; then wget -qO- -T 300 "$1"; else return 127; fi
}
# Pinli HTTPS (yalnız deb önbelleği: Packages'taki özetler her .deb'i doğrular, Packages da bu kanaldan gelir). Eski curl
# (--pinnedpubkey yok) ya da busybox wget'te başarısız olur: çağıran internetteki depolara düşer.
fetch() {
  if has curl; then curl -fsSk --max-time 300 --pinnedpubkey "$PIN" "$1"; elif has wget; then wget -qO- -T 300 --no-check-certificate --pinnedpubkey="$PIN" "$1"; else return 127; fi
}

sha_hex() {
  if has sha256sum; then sha256sum | cut -c1-64
  elif has openssl; then openssl dgst -sha256 | sed 's/^.*= *//'
  fi
}
sha256_of() { sha_hex < "$1"; }

# HMAC-SHA256 (stdin: ileti, anahtar: $GIZLI — 32 onaltılık karakter; çıktı onaltılık). Yalnız sh aritmetiği ve sha256sum:
# anahtar baytları ipad/opad (0x36/0x5c) ile XOR'lanıp sekizlik kaçışla printf'e verilir, iç özet baytlara çevrilip dış
# özete katılır (Ankamon'da hash_hmac('sha256', ileti, gizli) ile aynı; dash, busybox ash ve bash'te sınandı).
hmac() {
  _k=$GIZLI; _i=; _o=; _n=0
  while [ -n "$_k" ]; do
    _c=${_k%"${_k#?}"}; _k=${_k#?}
    case $_c in
      [0-9]) _v=$((48 + _c)) ;;
      a) _v=97 ;; b) _v=98 ;; c) _v=99 ;; d) _v=100 ;; e) _v=101 ;; f) _v=102 ;;
      *) return 1 ;;
    esac
    _x=$((_v ^ 54)); _i="$_i\\$((_x / 64))$((_x / 8 % 8))$((_x % 8))"
    _x=$((_v ^ 92)); _o="$_o\\$((_x / 64))$((_x / 8 % 8))$((_x % 8))"
    _n=$((_n + 1))
  done
  while [ "$_n" -lt 64 ]; do _i="${_i}6"; _o="$_o\\134"; _n=$((_n + 1)); done
  _h=$({ printf "$_i"; cat; } | sha_hex)
  _b=
  while [ -n "$_h" ]; do
    _p=${_h%"${_h#??}"}; _h=${_h#??}; _x=$((0x$_p))
    _b="$_b\\$((_x / 64))$((_x / 8 % 8))$((_x % 8))"
  done
  { printf "$_o"; printf "$_b"; } | sha_hex
}

# wget'in --post-data'sı için URL kodlama (çok satırlı değer %0A ile birleşir).
enc() { printf '%s\n' "$1" | sed 's/%/%25/g; s/ /%20/g; s/&/%26/g; s/+/%2B/g; s/=/%3D/g; s/,/%2C/g; s,/,%2F,g' | awk '{ printf "%s%s", (NR > 1 ? "%0A" : ""), $0 }'; }

# Ankamon'a form gönderir (POST /k/<kod>/done, düz HTTP — içerik imzalı): bağımsız değişkenler "ad=değer". Sunucu yanit=satir
# ile hep 200 döner, ilk satır "KOD <durum>": durum $kod'a (bağlantı hatasında 0), kalan gövde $res'e yazılır.
post_done() {
  out=
  if has curl; then
    n=$#
    while [ "$n" -gt 0 ]; do kv=$1; shift; set -- "$@" --data-urlencode "$kv"; n=$((n - 1)); done
    out=$(curl -sS --max-time 300 -X POST --data-urlencode "yanit=satir" "$@" "$ANKAMON_URL/done" 2>>"$LOG")
  else
    body=yanit=satir
    for kv in "$@"; do body="$body&${kv%%=*}=$(enc "${kv#*=}")"; done
    out=$(wget -qO- -T 300 --post-data "$body" "$ANKAMON_URL/done" 2>>"$LOG")
  fi
  case "$out" in
    "KOD "*) kod=$(printf '%s\n' "$out" | head -n 1 | cut -c5-); res=$(printf '%s\n' "$out" | sed '1d') ;;
    *) kod=0; res= ;;
  esac
}

# Bilgisayarın kartları "ad=mac=w|e" (w kablosuz, e kablolu), virgüllü — ön denetim ve bildirim aynı listeyi gönderir.
collect_macs() {
  out=""
  for d in /sys/class/net/*; do
    n=${d##*/}; [ "$n" = lo ] && continue; [ -e "$d/device" ] || continue
    m=$(cat "$d/address" 2>/dev/null); [ -n "$m" ] || continue
    k=e; { [ -e "$d/wireless" ] || [ -e "$d/phy80211" ]; } && k=w
    # Wi-Fi'nin kalıcı (fabrika) adresi: bağlantı rastgele adres kullanabilir.
    if [ $k = w ] && has ethtool; then
      p=$(ethtool -P "$n" 2>/dev/null | awk '{print $NF}'); case "$p" in ??:??:??:??:??:??) [ "$p" != 00:00:00:00:00:00 ] && m=$p ;; esac
    fi
    out="$out${out:+,}$n=$m=$k"
  done
  # Fiziksel kart görünmüyorsa (sanal makine/konteyner) sanal arabirimler (köprü/veth/tünel hariç).
  if [ -z "$out" ]; then
    for d in /sys/class/net/*; do
      n=${d##*/}
      case "$n" in lo|docker*|br-*|virbr*|veth*|tun*|tap*|wg*) continue ;; esac
      m=$(cat "$d/address" 2>/dev/null)
      case "$m" in ??:??:??:??:??:??) [ "$m" != 00:00:00:00:00:00 ] && out="$out${out:+,}$n=$m=e" ;; esac
    done
  fi
  printf '%s' "$out"
}

# Yoklama (teshis.htm "Linux yoklama imzaları"): dağıtım + sürüm /etc/os-release'ten (lsb_release çoğu imajda yok); paket
# biçimi ID/ID_LIKE aile tablosundan, düşük seviye araçla (dpkg/rpm/apk/pacman) doğrulanır — çelişirse "celiski" (Debian'a
# kurulmuş rpm aracı yanıltmaz); ön yüz aile + araç varlığından (CentOS 7: yum, Fedora 41+: dnf5, SUSE: zypper); paket
# mimarisi paket yöneticisinin kendisinden (uname -m çekirdeğinkidir: 64 bit çekirdek + 32 bit kullanıcı alanı yanıltır);
# libc (musl/glibc), init (systemd/OpenRC), indirici. Sonuç: P_* değişkenleri ve FACTS ("anahtar=değer" satırları).
probe() {
  P_ID=; P_LIKE=; P_VER=; P_CN=; P_NAME=
  if [ -r /etc/os-release ]; then
    osr=$( . /etc/os-release 2>/dev/null; printf '%s\n' "$ID" "$ID_LIKE" "${VERSION_ID:-$BUILD_ID}" "$VERSION_CODENAME" "$PRETTY_NAME")
    { read -r P_ID; read -r P_LIKE; read -r P_VER; read -r P_CN; read -r P_NAME; } <<ANKAMON_OSR_EOF
$osr
ANKAMON_OSR_EOF
  fi
  fam=
  for w in $P_ID $P_LIKE; do
    case $w in
      debian|ubuntu|raspbian|pardus|linuxmint|kali|pop|elementary|zorin|deepin|devuan|mx) fam=${fam:-deb} ;;
      rhel|fedora|centos|almalinux|rocky|ol|amzn|suse|opensuse|opensuse-leap|opensuse-tumbleweed|sles|sled|mageia|openmandriva) fam=${fam:-rpm} ;;
      alpine) fam=${fam:-apk} ;;
      arch|archarm|manjaro|endeavouros|garuda) fam=${fam:-pacman} ;;
    esac
  done
  tools=
  for t in dpkg rpm apk pacman; do has "$t" && tools="$tools $t"; done
  if [ -n "$fam" ]; then
    case "$fam" in deb) want=dpkg ;; *) want=$fam ;; esac
    case " $tools " in *" $want "*) P_FMT=$fam ;; *) P_FMT=celiski ;; esac
  else
    set -- $tools
    if [ $# -gt 1 ]; then P_FMT=celiski
    elif [ "$1" = dpkg ]; then P_FMT=deb
    elif [ -n "$1" ]; then P_FMT=$1
    else P_FMT=yok; fi
  fi
  P_FE=; P_ARCH=
  case $P_FMT in
    deb) has apt-get && P_FE=apt; P_ARCH=$(dpkg --print-architecture 2>/dev/null) ;;
    rpm)
      case " $P_ID $P_LIKE " in *suse*) has zypper && P_FE=zypper ;; esac
      if [ -z "$P_FE" ]; then
        if has dnf5; then P_FE=dnf5; elif has dnf; then P_FE=dnf; elif has yum; then P_FE=yum; elif has zypper; then P_FE=zypper; fi
      fi
      P_ARCH=$(rpm --eval '%{_arch}' 2>/dev/null) ;;
    apk) P_FE=apk; P_ARCH=$(apk --print-arch 2>/dev/null) ;;
    pacman)
      P_FE=pacman; P_ARCH=$(pacman-conf Architecture 2>/dev/null | head -n 1)
      case "$P_ARCH" in ''|auto) P_ARCH=$(uname -m) ;; esac ;;
  esac
  if ls /lib/ld-musl-* >/dev/null 2>&1; then P_LIBC=musl
  else P_LIBC=$(getconf GNU_LIBC_VERSION 2>/dev/null | tr 'A-Z' 'a-z'); fi
  if [ -d /run/systemd/system ]; then P_INIT=systemd
  elif [ -d /run/openrc ] || has openrc; then P_INIT=openrc
  else P_INIT=$(cat /proc/1/comm 2>/dev/null); fi
  if has curl; then P_DL=curl
  elif has wget; then
    if wget --help 2>&1 | grep -qi busybox; then P_DL=busybox-wget; else P_DL=wget; fi
  else P_DL=; fi
  FACTS=$(printf 'id=%s\nlike=%s\nver=%s\ncn=%s\nname=%s\nfmt=%s\nfe=%s\nparch=%s\nlibc=%s\ninit=%s\ndl=%s\nkern=%s' \
    "$P_ID" "$P_LIKE" "$P_VER" "$P_CN" "$P_NAME" "$P_FMT" "$P_FE" "$P_ARCH" "$P_LIBC" "$P_INIT" "$P_DL" "$(uname -m)")
}

# --- Paket kurulumu: önce Ankamon'daki önbellek (ön denetimin DEPO'su; yerel ağ, internet gerekmez), olmazsa internet. ---
# Önbelleği sunucuda worker aylık zamanlanmış görevle günceller (executor/linux_pkg_cache.py, linux_pkg_cache_multi.py).
# İşlevler önbellekten kurduysa 0, depo yoksa ya da kurulum olmazsa 1 döner.

# deb: düz apt deposu. Önce Packages, sonra apt'nin istediği .deb'ler pinli HTTPS'ten geçici dizine iner; apt yalnız bu
# depoyu görür (sistem depoları ve listeleri değişmez), her .deb'i Packages'taki SHA-256 ile doğrular (Packages pinli kanaldan
# geldiği için güvenilirdir) ve yalnız eksik olanları kurar.
apt_from_ankamon() {
  has apt-get && has dpkg || return 1
  case "$DEPO" in https://*/ankamon-apt/*) ;; *) return 1 ;; esac
  pkgs=$*
  base=$DEPO
  T=$(mktemp -d) || return 1
  if ! fetch "$base/Packages" > "$T/Packages" 2>/dev/null || ! grep -q '^Package: ' "$T/Packages"; then
    log "Ankamon paket önbelleği: $base alınamadı"; rm -rf "$T"; return 1
  fi
  printf 'deb [trusted=yes] file:%s ./\n' "$T" > "$T/sources.list"
  mkdir -p "$T/lists/partial" "$T/archives/partial"
  set -- -o Dir::Etc::SourceList="$T/sources.list" -o Dir::Etc::SourceParts=/nonexistent -o Dir::State::Lists="$T/lists" \
    -o Dir::Cache::Archives="$T/archives" -o APT::Get::List-Cleanup=0 -o DPkg::Lock::Timeout=120 -o Dpkg::Options::=--force-confold
  rc=1
  if apt-get "$@" -q update >> "$LOG" 2>&1; then
    # Kurulacaklar (benzetim): yalnız onların .deb'leri Ankamon'dan indirilir. Inst satırı "Inst ad[:mimari] [eski] (sürüm
    # kaynak [mimari]) [ek]": ad + sürüm + mimariyle (parantez İÇİNDEN; sondaki "[]" eki mimari değildir) eşlenir — Pardus
    # amd64 deposunda aynı adlı i386 kaydı da vardır (Multi-Arch: same kitaplıklar; ETAP'ta wine yüzünden i386 kurulu),
    # yalnız adla eşlemek yanlış .deb'i seçerdi. Önerilenler (Recommends) önbellekte yok: kurulmaz (gerekli değiller).
    need=$(apt-get "$@" -s --no-install-recommends install $pkgs 2>>"$LOG" | awk '/^Inst / {
      n = $2; sub(/:.*/, "", n); p = $0; sub(/^[^(]*\(/, "", p); sub(/\).*/, "", p)
      v = p; sub(/ .*/, "", v); a = p; sub(/.*\[/, "", a); sub(/\].*/, "", a); print n "|" v "|" a }')
    ok_dl=1
    for p in $need; do
      fn=$(awk -v want="$p" 'BEGIN { RS = "" } {
        pk = ve = ar = fl = ""; k = split($0, L, "\n")
        for (i = 1; i <= k; i++) {
          if (L[i] ~ /^Package: /) pk = substr(L[i], 10); else if (L[i] ~ /^Version: /) ve = substr(L[i], 10)
          else if (L[i] ~ /^Architecture: /) ar = substr(L[i], 15); else if (L[i] ~ /^Filename: /) fl = substr(L[i], 11)
        }
        if (pk "|" ve "|" ar == want) { print fl; exit } }' "$T/Packages")
      case "$fn" in ''|*..*|/*) log "Ankamon paket önbelleği: $p için dosya yok"; ok_dl=; break ;; esac
      now "İndiriliyor: ${p%%|*}"
      fetch "$base/$fn" > "$T/$fn" 2>/dev/null || { log "Ankamon paket önbelleği: $fn indirilemedi"; ok_dl=; break; }
    done
    if [ -n "$ok_dl" ]; then
      wait_run "Kuruluyor..." apt-get "$@" -q -y --no-install-recommends install $pkgs && rc=0
    fi
  fi
  log "Ankamon paket önbelleği ($base): $pkgs → $([ $rc = 0 ] && echo kuruldu || echo kurulamadı)"
  rm -rf "$T"
  return $rc
}

# rpm (dnf/dnf5/yum/zypper): Ankamon'daki süzülmüş rpm-md deposu geçici bir depo tanımıyla, YALNIZ o depo açık kurulur.
# Paketler dağıtımın kendi imzasını taşır: depo gpgcheck=1 ile eklenir, anahtarlar sistemdeki depo tanımlarının file://
# anahtarlarıdır (zypper rpm veritabanındaki dağıtım anahtarlarını kullanır) — yolda değiştirilmiş paket kurulmaz. Depo
# tanımı iş bitince silinir.
rpm_from_ankamon() {
  case "$DEPO" in http://*/ankamon-pkg/rpm/*) ;; *) return 1 ;; esac
  rc=1
  if [ "$P_FE" = zypper ]; then
    T=$(mktemp -d) || return 1
    printf '[ankamon-onbellek]\nname=Ankamon paket onbellegi\nbaseurl=%s\nenabled=1\nautorefresh=1\ntype=rpm-md\ngpgcheck=1\nrepo_gpgcheck=0\npkg_gpgcheck=1\npriority=1\n' "$DEPO" > "$T/ankamon-onbellek.repo"
    wait_run "Hazırlanıyor..." zypper -n --reposd-dir "$T" refresh &&
      wait_run "Kuruluyor..." zypper -n --reposd-dir "$T" install --no-recommends "$@" && rc=0
    zypper -n --reposd-dir "$T" clean >> "$LOG" 2>&1
    rm -rf "$T"
  else
    keys=$(sed -n 's/^gpgkey[[:space:]]*=[[:space:]]*//p' /etc/yum.repos.d/*.repo 2>/dev/null | tr ' ,' '\n\n' | grep '^file://' | sort -u | tr '\n' ' ')
    [ -n "$keys" ] || keys=$(for k in /etc/pki/rpm-gpg/RPM-GPG-KEY-*; do [ -f "$k" ] && printf 'file://%s ' "$k"; done)
    R=/etc/yum.repos.d/ankamon-onbellek.repo
    printf '[ankamon-onbellek]\nname=Ankamon paket onbellegi\nbaseurl=%s\nenabled=0\ngpgcheck=1\nrepo_gpgcheck=0\ngpgkey=%s\npriority=1\nmetadata_expire=0\nskip_if_unavailable=1\n' "$DEPO" "$keys" > "$R" || return 1
    case "$P_FE" in
      dnf5) wait_run "Kuruluyor..." dnf5 -y --repo=ankamon-onbellek --setopt=install_weak_deps=False install "$@" && rc=0 ;;
      dnf) wait_run "Kuruluyor..." dnf -y --disablerepo='*' --enablerepo=ankamon-onbellek --setopt=install_weak_deps=False install "$@" && rc=0 ;;
      yum) wait_run "Kuruluyor..." yum -y --disablerepo='*' --enablerepo=ankamon-onbellek install "$@" && rc=0 ;;
    esac
    rm -f "$R"
  fi
  log "Ankamon paket önbelleği ($DEPO): $* → $([ $rc = 0 ] && echo kuruldu || echo kurulamadı)"
  return $rc
}

# apk (Alpine): Ankamon'daki depo üst deponun İMZALI APKINDEX'ini aynen taşır; apk onu /etc/apk/keys ile doğrular. Yalnız bu
# depo açık (sistemin depo listesi okunmaz, değişmez). apk adrese mimariyi kendisi ekler.
apk_from_ankamon() {
  case "$DEPO" in http://*/ankamon-pkg/apk/*) ;; *) return 1 ;; esac
  r=${DEPO%/}; r=${r%/*}
  rc=1
  wait_run "Kuruluyor..." apk add -q --no-cache --repositories-file /dev/null --repository "$r" "$@" && rc=0
  log "Ankamon paket önbelleği ($r): $* → $([ $rc = 0 ] && echo kuruldu || echo kurulamadı)"
  return $rc
}

# pacman (Arch): geçici pacman.conf'ta yalnız Ankamon deposu; veritabanı imzasız (DatabaseOptional) ama her paket
# dağıtımın imzasıyla (archlinux-keyring) doğrulanır (SigLevel Required). Geçici veritabanı iş bitince silinir.
pacman_from_ankamon() {
  case "$DEPO" in http://*/ankamon-pkg/pacman/*) ;; *) return 1 ;; esac
  c=$(mktemp) || return 1
  printf '[options]\nArchitecture = auto\nSigLevel = Required DatabaseOptional\nLocalFileSigLevel = Optional\n[ankamon]\nServer = %s\n' "${DEPO%/}" > "$c"
  rc=1
  wait_run "Kuruluyor..." pacman --config "$c" -Sy --noconfirm --needed "$@" && rc=0
  rm -f "$c" /var/lib/pacman/sync/ankamon.db /var/lib/pacman/sync/ankamon.db.sig
  log "Ankamon paket önbelleği ($DEPO): $* → $([ $rc = 0 ] && echo kuruldu || echo kurulamadı)"
  return $rc
}

# İnternetteki depolardan (bilgisayarın kendi depo ayarıyla).
install_from_internet() {
  case "$P_FE" in
    apt) wait_run "Kuruluyor..." apt-get install -y -q -o DPkg::Lock::Timeout=120 "$@" ||
         { wait_run "Paket listesi güncelleniyor..." apt-get update -q; wait_run "Kuruluyor..." apt-get install -y -q -o DPkg::Lock::Timeout=120 "$@"; } ;;
    dnf5) wait_run "Kuruluyor..." dnf5 install -y -q "$@" ;;
    dnf) wait_run "Kuruluyor..." dnf install -y -q "$@" ;;
    yum) wait_run "Kuruluyor..." yum install -y -q "$@" ;;
    zypper) wait_run "Kuruluyor..." zypper -n -q install "$@" ;;
    apk) wait_run "Kuruluyor..." apk add -q "$@" || { wait_run "Paket listesi güncelleniyor..." apk update -q; wait_run "Kuruluyor..." apk add -q "$@"; } ;;
    pacman) wait_run "Kuruluyor..." pacman -S --noconfirm --needed "$@" || wait_run "Kuruluyor..." pacman -Sy --noconfirm --needed "$@" ;;
    *) return 1 ;;
  esac
}

install_pkgs() {
  case "$PAKET" in
    deb/*) apt_from_ankamon "$@" && return 0 ;;
    rpm/*) rpm_from_ankamon "$@" && return 0 ;;
    apk/*) apk_from_ankamon "$@" && return 0 ;;
    pacman/*) pacman_from_ankamon "$@" && return 0 ;;
  esac
  install_from_internet "$@" || return 1
  # Kaldırma, Ankamon'un kurduğu paketleri bu satırdan tanır (pkg_track.ENROLL_FN); yazılmadığında kalıyorlardı (Arch, 2026-12-25).
  log "İnternetteki depolar: $* → kuruldu"
}

# Uzaktan açmayı HAZIR TUTMA (kullanıcı isteği 2026-12-04): katılım başarılı olunca kurulan systemd hizmeti, kablolu kartlarda
# sihirli paketle uyandırmayı açılışta, kapanırken ve uykuya geçerken yeniden açar (bazı sürücüler kapanışta ya da güncellemeden
# sonra sıfırlar; NetworkManager bağlantı ayarı da kendiliğinden geri döner). Böylece BIOS'ta Wake on LAN açık olduğu sürece
# bilgisayar ağdan açılmaya hep hazırdır (BIOS'a yazılımdan dokunulmaz). systemd yoksa 1. adımdaki udev kuralı/NM ayarı kalır.
# Yeniden çalıştırmada dosyalar yenilenir. Kuruldu ise 0 döner.
wol_keeper() {
  has systemctl && [ -d /etc/systemd/system ] && [ "$P_INIT" = systemd ] || return 1
  K=/usr/local/sbin/ankamon-wol-hazir-tut
  mkdir -p /usr/local/sbin || return 1
  cat > "$K" <<'ANKAMON_WOL_EOF' || return 1
#!/bin/sh
# Ankamon: kablolu kartlarda Wake-on-LAN'ı (sihirli paket) hazır tutar. Katılım betiği yazdı; çalıştıran:
# ankamon-wol-hazir-tut.service (açılış: start, kapanış: stop) ve systemd uyku kancası (sleep). $1: start|stop|sleep
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
for d in /sys/class/net/*; do
  i=${d##*/}
  [ -e "$d/device" ] || continue
  { [ -e "$d/wireless" ] || [ -e "$d/phy80211" ]; } && continue
  if command -v ethtool >/dev/null 2>&1; then
    case "$(ethtool "$i" 2>/dev/null | awk -F: '/Supports Wake-on/ {gsub(/[ \t]/, "", $2); print $2}')" in
      *g*) ethtool -s "$i" wol g 2>/dev/null && logger -t ankamon-wol "$i: Wake-on-LAN hazır ($1)" 2>/dev/null ;;
    esac
  fi
  # NetworkManager bağlantı ayarı (yalnız açılışta: kapanışta/uykuda NetworkManager durmuş olabilir).
  if [ "$1" = start ] && command -v nmcli >/dev/null 2>&1; then
    con=$(nmcli -g GENERAL.CONNECTION device show "$i" 2>/dev/null)
    if [ -n "$con" ] && [ "$(nmcli -g 802-3-ethernet.wake-on-lan connection show "$con" 2>/dev/null)" != magic ]; then
      nmcli connection modify "$con" 802-3-ethernet.wake-on-lan magic 2>/dev/null
    fi
  fi
done
exit 0
ANKAMON_WOL_EOF
  chmod 755 "$K"
  cat > /etc/systemd/system/ankamon-wol-hazir-tut.service <<'ANKAMON_WOL_EOF' || return 1
# Ankamon katılım betiği: uzaktan açmayı (Wake-on-LAN) açılışta ve kapanırken hazır tutar.
[Unit]
Description=Ankamon - Wake-on-LAN'i acilista ve kapanirken hazir tut
After=network.target NetworkManager.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/local/sbin/ankamon-wol-hazir-tut start
ExecStop=/usr/local/sbin/ankamon-wol-hazir-tut stop

[Install]
WantedBy=multi-user.target
ANKAMON_WOL_EOF
  for sd in /usr/lib/systemd/system-sleep /lib/systemd/system-sleep; do
    [ -d "$sd" ] || continue
    printf '%s\n' '#!/bin/sh' '# Ankamon katılım betiği: uykuya geçerken Wake-on-LAN hazır kalsın.' \
      '[ "$1" = pre ] && /usr/local/sbin/ankamon-wol-hazir-tut sleep' 'exit 0' > "$sd/ankamon-wol" && chmod 755 "$sd/ankamon-wol"
    break
  done
  systemctl daemon-reload >> "$LOG" 2>&1
  systemctl enable ankamon-wol-hazir-tut.service >> "$LOG" 2>&1 || return 1
  systemctl restart ankamon-wol-hazir-tut.service >> "$LOG" 2>&1
  log "WoL hazır tutma hizmeti kuruldu (ankamon-wol-hazir-tut.service)"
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
  # ethtool çoğu dağıtımda (ETAP dahil) kurulu gelmez: kurulursa ayar ŞİMDİ de geçerli olur (NetworkManager ayarı ancak bir
  # sonraki bağlantıda devreye girer). Kurulamazsa (depo erişimi yok/kilitli) yalnız kalıcı ayar yapılır.
  if ! has ethtool; then
    install_pkgs ethtool || log "WoL: ethtool kurulamadı"
  fi
  n=0
  for d in /sys/class/net/*; do
    i=${d##*/}
    [ -e "$d/device" ] || continue
    { [ -e "$d/wireless" ] || [ -e "$d/phy80211" ]; } && continue
    done_i=
    if has ethtool; then
      sup=$(ethtool "$i" 2>/dev/null | awk -F: '/Supports Wake-on/ {gsub(/[ \t]/, "", $2); print $2}')
      log "WoL $i: kartın desteği '${sup:-?}'"
      case "$sup" in *g*) ethtool -s "$i" wol g >> "$LOG" 2>&1 && done_i=1 ;; esac
    fi
    if has nmcli; then
      con=$(nmcli -g GENERAL.CONNECTION device show "$i" 2>/dev/null)
      if [ -n "$con" ] && nmcli connection modify "$con" 802-3-ethernet.wake-on-lan magic >> "$LOG" 2>&1; then
        done_i=1; log "WoL $i: NetworkManager bağlantısı '$con' → magic"
      fi
    fi
    [ -n "$done_i" ] && n=$((n + 1))
  done
  if [ "$n" -gt 0 ] && ! has nmcli && has ethtool && [ -d /etc/udev/rules.d ]; then
    printf '%s\n' '# Ankamon katılım betiği: kablolu kartta sihirli paketle uyandırma (Wake-on-LAN), açılışta ve kart takılınca' \
      "ACTION==\"add\", SUBSYSTEM==\"net\", KERNEL!=\"lo\", RUN+=\"$(command -v ethtool) -s %k wol g\"" > /etc/udev/rules.d/81-ankamon-wol.rules
    log "WoL: /etc/udev/rules.d/81-ankamon-wol.rules yazıldı"
  fi
  [ "$n" -gt 0 ]
}

# Ankamon'un yerel CA'sını güven depolarına kurar: bu cihazdaki tarayıcılar Ankamon arayüzüne sertifika uyarısı olmadan
# girer. İndirilen CA betiğe gömülü SHA-256 ile doğrulanır (betik SHA denetimli komutla geldiği için güvenilir kök; taşıt
# düz HTTP olsa da sahte CA kurulamaz). Sistem deposu çoğu aracı (curl/wget, Electron) kapsar; Chrome/Chromium ve Firefox
# KENDİ NSS depolarını okur, onlara da (certutil varsa) best-effort eklenir. Hiçbir hata katılımı bozmaz. Kuruldu ise 0 döner.
install_ca() {
  # Boş (sunucu CA'yı okuyamadı) ya da yerine konmamış şablon (altçizgi hex değil): güven adımını atla. Asıl bütünlük
  # denetimi aşağıdaki parmak izi karşılaştırmasıdır.
  case "$CA_SHA" in '' | *[!0-9a-fA-F]*)
    log "CA: sunucu sertifikası okunamadı"; return 1 ;;
  esac
  tmp=$(mktemp) || return 1
  if ! http_get "$CA_URL" > "$tmp" 2>/dev/null || [ ! -s "$tmp" ]; then
    log "CA: indirilemedi"; rm -f "$tmp"; return 1
  fi
  got=$(sha256_of "$tmp")
  if [ -z "$got" ] || [ "$got" != "$(printf '%s' "$CA_SHA" | tr 'A-Z' 'a-z')" ]; then
    log "CA: parmak izi tutmadı"; rm -f "$tmp"; return 1
  fi

  for c in /usr/local/share/ca-certificates/ankamon.crt /etc/pki/ca-trust/source/anchors/ankamon.crt \
           /etc/ca-certificates/trust-source/anchors/ankamon.crt /etc/pki/trust/anchors/ankamon.crt; do
    [ -f "$c" ] || continue
    if [ "$(sha256_of "$c")" = "$got" ]; then info "Güvenlik sertifikası zaten tanınıyor."
    else info "Güvenlik sertifikası değişmiş; yenisi tanıtılıyor."; fi
  done
  sysdone=
  if has update-ca-certificates && [ -d /usr/local/share/ca-certificates ]; then
    cp "$tmp" /usr/local/share/ca-certificates/ankamon.crt 2>/dev/null &&
      update-ca-certificates >> "$LOG" 2>&1 && sysdone="update-ca-certificates"
  elif has update-ca-trust && [ -d /etc/pki/ca-trust/source/anchors ]; then
    cp "$tmp" /etc/pki/ca-trust/source/anchors/ankamon.crt 2>/dev/null &&
      update-ca-trust extract >> "$LOG" 2>&1 && sysdone="update-ca-trust"
  elif has trust && [ -d /etc/ca-certificates/trust-source/anchors ]; then
    cp "$tmp" /etc/ca-certificates/trust-source/anchors/ankamon.crt 2>/dev/null &&
      trust extract-compat >> "$LOG" 2>&1 && sysdone="trust"
  elif has update-ca-certificates && [ -d /etc/pki/trust/anchors ]; then
    # openSUSE
    cp "$tmp" /etc/pki/trust/anchors/ankamon.crt 2>/dev/null &&
      update-ca-certificates >> "$LOG" 2>&1 && sysdone="update-ca-certificates (suse)"
  fi
  log "CA: sistem güven deposu: ${sysdone:-bulunamadı}"

  # Tarayıcı NSS depoları (best-effort): Chromium ~/.pki/nssdb ve Firefox profilleri (cert9.db). certutil yoksa atlanır.
  nss=0
  if has certutil; then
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

# 22. port dinleniyor mu (ss yoksa netstat, o da yoksa çekirdeğin tablosu: /proc/net/tcp{,6}'da yerel adres ":0016", durum
# 0A = LISTEN) — systemd soket etkinleştirmesinde (ssh.socket) sshd süreci ilk bağlantıya dek olmayabilir, bu yüzden port bakılır.
sshd_up() {
  if has ss; then ss -ltn 2>/dev/null | grep -qE '[:.]22[[:space:]]'
  elif has netstat; then netstat -ltn 2>/dev/null | grep -qE '[:.]22[[:space:]]'
  elif [ -r /proc/net/tcp ]; then awk '$2 ~ /:0016$/ && $4 == "0A" { f = 1 } END { exit !f }' /proc/net/tcp /proc/net/tcp6 2>/dev/null
  elif has pgrep; then pgrep -x sshd >/dev/null 2>&1
  else return 0; fi
}

# SSH hizmetini (ssh/sshd) etkinleştirip yeniden başlatır: systemd, OpenRC (Alpine), yoksa service; olmazsa sshd doğrudan.
restart_sshd() {
  if [ "$P_INIT" = systemd ] && has systemctl; then
    for s in ssh sshd; do
      if systemctl list-unit-files "$s.service" 2>/dev/null | grep -q "^$s.service"; then
        systemctl enable "$s.service" >> "$LOG" 2>&1
        systemctl restart "$s.service" >> "$LOG" 2>&1 && { log "$s.service çalışıyor"; break; }
      fi
    done
  elif has rc-service; then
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

# --- Teşhis: her şey DEĞİŞTİRİLMEDEN ÖNCE incelenir (kullanıcı isteği 2026-12-11) -------------------------------------

# Ekran paylaşım programı (x11vnc) katılımdan ÖNCE kuruluysa işaretlenir: istemci kaldırılırken kaldırılmaz (kullanıcı isteği
# 2026-12-13). Yeniden katılımda (Ankamon izi varsa) işaret yenilenmez: programı o zaman Ankamon kurmuş olabilir.
ekran_teshis() {
  if [ ! -e /etc/ankamon-x11vnc-onceden ] && [ ! -e /etc/ssh/sshd_config.d/00-ankamon.conf ] && [ ! -e /etc/ssh/sshd_config.ankamon-yedek ]; then
    if has x11vnc; then echo ekran > /etc/ankamon-x11vnc-onceden 2>/dev/null; fi
  fi
  [ -e /etc/ankamon-x11vnc-onceden ] && info "Ekran paylaşım programı zaten kurulu; istemci kaldırılırken kaldırılmaz."
  return 0
}

# Katılımdan önce var olan bileşenler (Ankamon'a bildirilir; bkz. EnrollApi::done "onceden").
onceden_listesi() {
  l=
  [ -e /etc/ssh/ankamon-ssh-onceden ] && l=service
  [ -e /etc/ankamon-x11vnc-onceden ] && l="${l:+$l,}screen_program"
  printf '%s' "$l"
}

# Yönetim servisinin sistemdeki durumu; kapatılmış/engellenmişse engel burada kaldırılır (başlatma 3. adımda).
servis_teshis() {
  if ! { has sshd || [ -x /usr/sbin/sshd ]; }; then
    eksik "Yönetim servisi bu bilgisayardan kaldırılmıştı; yeniden kuruluyor." "Yönetim servisi yüklü değil; kuruluyor."
    return
  fi
  info "Yönetim servisi zaten yüklü."
  # Katılımdan ÖNCE zaten çalışan/açılışta başlayan servis işaretlenir: istemci kaldırılırken kapatılmaz (kullanıcı isteği
  # 2026-12-13). Yeniden katılımda (Ankamon izi varsa) işaret yenilenmez: servisi o zaman Ankamon başlatmış olabilir.
  if [ ! -e /etc/ssh/ankamon-ssh-onceden ] && [ ! -e /etc/ssh/sshd_config.d/00-ankamon.conf ] && [ ! -e /etc/ssh/sshd_config.ankamon-yedek ]; then
    if sshd_up || { has systemctl && { systemctl is-enabled -q ssh.service || systemctl is-enabled -q sshd.service || systemctl is-enabled -q ssh.socket; } 2>/dev/null; }; then
      echo servis > /etc/ssh/ankamon-ssh-onceden 2>/dev/null
    fi
  fi
  if [ -e /etc/ssh/sshd_not_to_be_run ]; then
    bulgu "Yönetim servisi bir işaret dosyasıyla devre dışı bırakılmıştı; işaret kaldırıldı."
    rm -f /etc/ssh/sshd_not_to_be_run
  fi
  if [ "$P_INIT" = systemd ] && has systemctl; then
    u=
    for s in ssh sshd; do
      systemctl list-unit-files "$s.service" 2>/dev/null | grep -q "^$s.service" && { u=$s; break; }
    done
    [ -n "$u" ] || { bulgu "Yönetim servisinin sistem tanımı yok; bilgisayar açılınca kendiliğinden başlamayabilir."; return; }
    en=$(systemctl is-enabled "$u.service" 2>/dev/null); ac=$(systemctl is-active "$u.service" 2>/dev/null)
    sock=
    { systemctl is-active -q "$u.socket" && systemctl is-enabled -q "$u.socket"; } 2>/dev/null && sock=1
    log "servis $u: etkin=$en çalışma=$ac soket=${sock:-0}"
    case "$en" in
      masked*)
        bulgu "Yönetim servisi engellenmişti (başlatılması tümüyle kapatılmıştı); engel kaldırıldı."
        systemctl unmask "$u.service" "$u.socket" >> "$LOG" 2>&1 ;;
      disabled)
        [ -n "$sock" ] || bulgu "Yönetim servisi devre dışı bırakılmıştı (bilgisayar açılınca başlamıyordu); etkinleştiriliyor." ;;
    esac
    case "$ac" in
      active) info "Yönetim servisi şu an çalışıyor." ;;
      failed) bulgu "Yönetim servisi hata vererek durmuştu; yeniden başlatılacak." ;;
      *) if [ -n "$sock" ]; then info "Yönetim servisi bağlantı gelince başlayacak biçimde hazır."
         else bulgu "Yönetim servisi çalışmıyordu; başlatılacak."; fi ;;
    esac
  else
    if has rc-update && ! rc-update show default 2>/dev/null | grep -q sshd; then
      eksik "Yönetim servisi devre dışı bırakılmıştı (bilgisayar açılınca başlamıyordu); etkinleştiriliyor." \
        "Yönetim servisi açılışta başlayacak biçimde ayarlanıyor."
    fi
    if sshd_up; then info "Yönetim servisi şu an çalışıyor."
    else eksik "Yönetim servisi çalışmıyordu; başlatılacak." "Yönetim servisi başlatılacak."; fi
  fi
}

# Yönetim servisinin geçerli ayarı (sshd -T: dosyaların toplam etkisi). Yönetimi engelleyen her ayar söylenir; 22 numaralı
# bağlantı noktası ve anahtar dosyasının yeri için gereken ek satırlar EKLE_PORT / EKLE_ANAHTAR ile bildirilir.
# OpenSSH 10.x anahtar sözcükleri «Port», «AuthorizedKeysFile» diye büyük harfle yazar, eskisi küçük: küçüğe çevrilir (Fedora 45,
# Arch; 2026-12-25). Çevrilmeyince her cihazda «başka bağlantı noktasında dinliyordu» uyarısı çıkıyor, gerçek kısıtlar görülmüyordu.
sshd_ayari() { "$SSHD" -T "$@" 2>/dev/null | awk '{ $1 = tolower($1); print }'; }

ayar_teshis() {
  EKLE_PORT=; EKLE_ANAHTAR=
  if ! "$SSHD" -t >> "$LOG" 2>&1; then
    bulgu "Yönetim servisinin ayar dosyasında hata var; servis bu yüzden başlamıyor olabilir (ayrıntı $LOG dosyasında)."
    return
  fi
  T=$(sshd_ayari -C "user=$SSH_USER,host=localhost,addr=127.0.0.1")
  [ -n "$T" ] || T=$(sshd_ayari)
  [ -n "$T" ] || return
  if ! printf '%s\n' "$T" | grep -qx 'port 22'; then
    bulgu "Yönetim servisi başka bir bağlantı noktasında dinliyordu ($(printf '%s\n' "$T" | sed -n 's/^port //p' | tr '\n' ' ' | sed 's/ $//')); Ankamon'un kullandığı 22 ekleniyor."
    EKLE_PORT=1
  fi
  if [ "$SSH_USER" = root ]; then
    case "$(printf '%s\n' "$T" | sed -n 's/^permitrootlogin //p')" in
      no|forced-commands-only) bulgu "Cihaz yönetici hesabıyla uzaktan giriş kapatılmıştı; Ankamon'un anahtarıyla girişe açılıyor." ;;
    esac
  fi
  printf '%s\n' "$T" | grep -qx 'pubkeyauthentication no' && bulgu "Anahtarla uzaktan giriş kapatılmıştı; açılıyor."
  if ! printf '%s\n' "$T" | grep '^authorizedkeysfile ' | grep -q '\.ssh/authorized_keys'; then
    bulgu "Yönetim anahtarının okunduğu dosyanın yeri değiştirilmişti; olağan yeri de ekleniyor."
    EKLE_ANAHTAR=1
  fi
  yasak=
  if printf '%s\n' "$T" | grep -q '^denyusers ' && printf '%s\n' "$T" | sed -n 's/^denyusers //p' | tr ' ' '\n' | grep -qx "$SSH_USER"; then yasak=1; fi
  if printf '%s\n' "$T" | grep -q '^allowusers ' && ! printf '%s\n' "$T" | sed -n 's/^allowusers //p' | tr ' ' '\n' | sed 's/@.*//' | grep -qx "$SSH_USER"; then yasak=1; fi
  gruplar=" $(id -nG "$SSH_USER" 2>/dev/null) "
  for g in $(printf '%s\n' "$T" | sed -n 's/^denygroups //p'); do case "$gruplar" in *" $g "*) yasak=1 ;; esac; done
  if printf '%s\n' "$T" | grep -q '^allowgroups '; then
    izinli=
    for g in $(printf '%s\n' "$T" | sed -n 's/^allowgroups //p'); do case "$gruplar" in *" $g "*) izinli=1 ;; esac; done
    [ -n "$izinli" ] || yasak=1
  fi
  [ -z "$yasak" ] || bulgu "Yönetim servisi ayarında cihaz yönetici hesabı yasaklanmış. Bu kısıt değiştirilmedi; elle kaldırılmalı."
}

# Ayar yazıldıktan sonra: giriş gerçekten açıldı mı (başka bir satır hâlâ eziyor olabilir).
ayar_dogrula() {
  T=$(sshd_ayari -C "user=$SSH_USER,host=localhost,addr=127.0.0.1")
  if printf '%s\n' "$T" | grep -qx 'pubkeyauthentication no' ||
     { [ "$SSH_USER" = root ] && printf '%s\n' "$T" | grep -qxE 'permitrootlogin (no|forced-commands-only)'; }; then
    bulgu "Yönetim servisinde giriş hâlâ kapalı görünüyor: ayar dosyalarında bunu ezen bir satır var, elle düzeltilmeli."
  fi
}

# Bu bilgisayarda anahtarı bulunan BAŞKA Ankamon'lar (kullanıcı kararı 2026-12-27): açıklaması tam olarak «ankamon» (eski sürüm) ya da
# «ankamon:<ad>:<kimlik>» olan, gövdesi bu Ankamon'unkinden farklı satırlar; virgüllü. Kural platforms/client-takeover/devral.sh ile aynı.
baska_ankamon() {
  for bh in $( { echo /root; awk -F: '$6 ~ /^\/./ { print $6 }' /etc/passwd; } | sort -u); do
    for bf in "$bh/.ssh/authorized_keys" "$bh/.ssh/authorized_keys2"; do
      [ -f "$bf" ] && tr -d '\r' < "$bf"
    done
  done | awk -v b="$(printf '%s' "$PUBKEY" | awk '{ print $2 }')" '
    /^[ \t]*#/ { next }
    { k = 0; for (i = 1; i < NF; i++) if ($i ~ /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp[0-9]+)$/) { k = i; break }
      if (!k || NF != k + 2 || $(k + 1) == b || g[$NF]) next
      if ($NF == "ankamon" || $NF ~ /^ankamon:[A-Za-z0-9._-]+:[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]$/) {
        g[$NF] = 1; printf "%s%s", (n++ ? "," : ""), $NF } }'
}

# Ankamon'un anahtarı ve dosya izinleri ($home belli olduktan sonra, anahtar yazılmadan önce). Yönetim servisi ev dizini,
# .ssh ya da anahtar dosyası başkalarınca yazılabiliyorsa / yabancı sahipliyse anahtarı SESSİZCE yok sayar.
anahtar_teshis() {
  f=$home/.ssh/authorized_keys
  if [ ! -f "$f" ]; then
    eksik "Ankamon'un yönetim anahtarı silinmişti (anahtar dosyası yoktu); yeniden ekleniyor." "Ankamon'un yönetim anahtarı ekleniyor."
  elif ! grep -qF "$(printf '%s' "$PUBKEY" | awk '{ print $2 }')" "$f"; then
    if [ -n "$BASKA" ]; then info "Ankamon'un yönetim anahtarı ekleniyor."; else
    eksik "Ankamon'un yönetim anahtarı silinmiş ya da Ankamon'un anahtarı değişmişti; yeniden ekleniyor." "Ankamon'un yönetim anahtarı ekleniyor."; fi
  elif grep -qxF "$(printf '%s' "$PUBKEY" | awk '{ print $1, $2 }') ankamon" "$f"; then
    info "Ankamon'un yönetim anahtarı zaten tanımlı."   # eski sürümün adsız açıklaması; satır aşağıda yenilenir
  elif ! grep -qxF "$PUBKEY" "$f"; then
    bulgu "Ankamon'un yönetim anahtarı dosyada değiştirilmişti (kısıt eklenmiş ya da satır bozulmuş); doğrusu ekleniyor."
  else
    info "Ankamon'un yönetim anahtarı zaten tanımlı."
  fi
  bozuk=
  for p in "$home" "$home/.ssh" "$f"; do
    [ -e "$p" ] || continue
    [ -z "$(find "$p" -prune \( -perm -020 -o -perm -002 \) 2>/dev/null)" ] || bozuk=1
    sahip=$(stat -c %U "$p" 2>/dev/null)
    case "$sahip" in ''|root|"$SSH_USER") ;; *) bozuk=1; chown "$SSH_USER" "$p" 2>/dev/null ;; esac
  done
  if [ -n "$bozuk" ]; then
    bulgu "Yönetim anahtarının dosya izinleri yanlıştı (yönetim servisi anahtarı yok sayıyordu); düzeltildi."
    chmod go-w "$home" 2>/dev/null
  fi
  if has lsattr && has chattr && [ -f "$f" ] && lsattr "$f" 2>/dev/null | awk '{ print $1 }' | grep -q i; then
    bulgu "Anahtar dosyası değiştirilemez olarak kilitlenmişti; kilit kaldırıldı."
    chattr -i "$f" >> "$LOG" 2>&1
  fi
}

# Hesabın kendisi ve erişim engelleme dosyası: yalnız söylenir, değiştirilmez.
hesap_teshis() {
  son=$(awk -F: -v u="$SSH_USER" '$1 == u { print $8 }' /etc/shadow 2>/dev/null)
  if [ -n "$son" ] && [ "$son" -le $(($(date +%s) / 86400)) ] 2>/dev/null; then
    bulgu "Cihaz yönetici hesabının süresi dolmuş; uzaktan giriş bu yüzden reddedilir. Elle düzeltilmeli."
  fi
  # Kilitli (parolası "!" ile başlayan) hesap: PAM'siz sshd anahtarı bile reddeder (Debian/Raspberry Pi OS'ta UsePAM açıktır,
  # sorun olmaz). Yönetici (root) hesabı parolasız-kilitli olabilir; parola AÇILMAZ, yalnız "kilitli" işareti "parola yok"
  # (*) olur: parolayla giriş yine imkânsız, anahtarla giriş çalışır.
  kilit=$(awk -F: -v u="$SSH_USER" '$1 == u { print $2 }' /etc/shadow 2>/dev/null)
  case "$kilit" in
    '!'*)
      if "$(command -v sshd || echo /usr/sbin/sshd)" -T 2>/dev/null | grep -qx 'usepam no'; then
        if has usermod && usermod -p '*' "$SSH_USER" >> "$LOG" 2>&1; then
          bulgu "Cihaz yönetici hesabı kilitliydi (yönetim servisi PAM kullanmadığından anahtarı da reddederdi); parola açılmadan, yalnız anahtarla girişe uygun hale getirildi."
        else
          bulgu "Cihaz yönetici hesabı kilitli; yönetim servisi bu yüzden anahtarı reddedebilir. Elle düzeltilmeli."
        fi
      fi ;;
  esac
  case "$(awk -F: -v u="$SSH_USER" '$1 == u { print $7 }' /etc/passwd)" in
    */nologin|*/false) bulgu "Cihaz yönetici hesabında komut çalıştırma kapatılmış; elle açılmalı." ;;
  esac
  if grep -qiE '^[[:space:]]*(sshd|ALL)[[:space:]]*:' /etc/hosts.deny 2>/dev/null; then
    bulgu "Erişim engelleme listesinde (/etc/hosts.deny) yönetim bağlantısını engelleyebilecek bir satır var; denetlenmeli."
  fi
}

# Güvenlik duvarı: engelliyorsa söylenir ve izin eklenir.
duvar_ayarla() {
  duvar=
  if has ufw && ufw status 2>/dev/null | grep -q "Status: active"; then
    duvar=ufw
    if ufw status 2>/dev/null | grep -qE '^(22(/tcp)?|OpenSSH|SSH)[[:space:]]+(ALLOW|LIMIT)'; then
      info "Güvenlik duvarı açık ve yönetim bağlantısına zaten izin veriyor."
    else
      eksik "Güvenlik duvarı yönetim bağlantısını engelliyordu; izin eklendi." "Güvenlik duvarına yönetim bağlantısı izni eklendi."
      ufw allow 22/tcp >> "$LOG" 2>&1 || bulgu "Güvenlik duvarına izin eklenemedi; elle eklenmeli."
    fi
  fi
  if has firewall-cmd && firewall-cmd --state >/dev/null 2>&1; then
    duvar=firewalld
    if firewall-cmd -q --query-service=ssh >/dev/null 2>&1 || firewall-cmd -q --query-port=22/tcp >/dev/null 2>&1; then
      info "Güvenlik duvarı açık ve yönetim bağlantısına zaten izin veriyor."
    else
      eksik "Güvenlik duvarı yönetim bağlantısını engelliyordu; izin eklendi." "Güvenlik duvarına yönetim bağlantısı izni eklendi."
      { firewall-cmd -q --permanent --add-service=ssh && firewall-cmd -q --reload; } >> "$LOG" 2>&1 ||
        bulgu "Güvenlik duvarına izin eklenemedi; elle eklenmeli."
    fi
  fi
  # ufw/firewalld dışındaki elle yazılmış kurallar.
  if [ -z "$duvar" ] && has iptables; then
    r=$(iptables -S INPUT 2>/dev/null)
    engel=
    printf '%s\n' "$r" | grep -qE -- '--dport 22 .*-j (DROP|REJECT)' && engel=1
    if printf '%s\n' "$r" | grep -qE '^-P INPUT (DROP|REJECT)' || printf '%s\n' "$r" | grep -qE '^-A INPUT -j (DROP|REJECT)'; then
      printf '%s\n' "$r" | grep -qE -- '--dport(s)? ([0-9]+,)*22(,[0-9]+)* .*-j ACCEPT' || engel=1
    fi
    # Kabul kuralı engelden önceyse engel yoktur (önceki çalıştırmada eklenen izin).
    [ "$(printf '%s\n' "$r" | grep -E -- '(--dport 22 .*-j (ACCEPT|DROP|REJECT))' | head -n 1 | grep -c ACCEPT)" = 1 ] && engel=
    if [ -n "$engel" ]; then
      duvar=iptables
      bulgu "Güvenlik duvarı kuralları yönetim bağlantısını engelliyordu; geçici izin eklendi. Bilgisayar yeniden açılınca engel dönebilir: kalıcı izin kuralları yazan kişi ya da programca verilmeli."
      iptables -I INPUT -p tcp --dport 22 -j ACCEPT >> "$LOG" 2>&1 || bulgu "Güvenlik duvarına izin eklenemedi; elle eklenmeli."
    fi
  fi
  if [ -z "$duvar" ] && has nft; then
    n=$(nft list ruleset 2>/dev/null)
    if printf '%s\n' "$n" | grep -qE 'hook input .*policy drop' && ! printf '%s\n' "$n" | grep -qE 'dport (22|ssh|\{[^}]*(22|ssh)[ ,}]).*accept'; then
      duvar=nft
      bulgu "Güvenlik duvarı (nftables) gelen bağlantıları engelliyor; yönetim bağlantısı (22) için izin elle eklenmeli."
    fi
  fi
  # Başarısız giriş denemelerini engelleyen program Ankamon'un adresini yasaklamış olabilir.
  if has fail2ban-client; then
    a=${ANKAMON_URL#http://}; a=${a%%/*}; a=${a%:*}
    ip=$(getent hosts "$a" 2>/dev/null | awk '{ print $1; exit }'); ip=${ip:-$a}
    for j in sshd ssh; do
      if fail2ban-client status "$j" 2>/dev/null | grep 'Banned IP' | tr ' \t' '\n\n' | grep -qxF "$ip"; then
        bulgu "Saldırı engelleme programı Ankamon sunucusunu yasaklamıştı; yasak kaldırıldı."
        fail2ban-client set "$j" unbanip "$ip" >> "$LOG" 2>&1
      fi
    done
  fi
  [ -n "$duvar" ] || info "Yönetim bağlantısını engelleyen bir güvenlik duvarı görülmedi."
}

# Uzaktan açma ayarının mevcut durumu.
wol_teshis() {
  has ethtool || return 0
  for d in /sys/class/net/*; do
    i=${d##*/}
    [ -e "$d/device" ] || continue
    { [ -e "$d/wireless" ] || [ -e "$d/phy80211" ]; } && continue
    w=$(ethtool "$i" 2>/dev/null)
    printf '%s\n' "$w" | grep -qE 'Supports Wake-on:.*g' || continue
    if printf '%s\n' "$w" | grep -qE '^[[:space:]]*Wake-on:.*g'; then info "Uzaktan açma ayarı zaten açık."
    else eksik "Uzaktan açma ayarı kapanmıştı; yeniden açılıyor." "Uzaktan açma ayarı açılıyor."; fi
  done
}

# Betik `… | sh` ile stdin'den okunur: gövde işlevin içinde (sh önce tamamını okur), komutlar stdin'i yemesin diye
# </dev/null ile çalışır (apt-get vb. borudaki betiğin kalanını okuyabilirdi).
main() {
  # Yönetici yetkisini komut satırı sağlar (root değilse sudo, o da yoksa doas); buraya root olmadan gelinmez.
  if [ "$(id -u)" != 0 ]; then
    say "Bu işlem için cihaz yönetici yetkisi gerekiyor. Önce «su -» yazıp cihaz yönetici hesabına geçin, sonra komutu yeniden yapıştırın."
    exit 1
  fi
  case "$GIZLI" in
    ????????????????????????????????) ;;
    *) say "Komut eksik kopyalanmış görünüyor; Ankamon giriş ekranından yeni bir komut alın."; exit 1 ;;
  esac
  PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
  # Satırın tamamına bakılır: CentOS 7'de C.UTF-8 yok ama «es_EC.utf8» var (2026-12-25).
  if locale -a 2>/dev/null | grep -qiE '^C\.utf-?8$'; then LC_ALL=C.UTF-8; else LC_ALL=C; fi
  DEBIAN_FRONTEND=noninteractive
  export PATH LC_ALL DEBIAN_FRONTEND
  : >> "$LOG" 2>/dev/null; chmod 600 "$LOG" 2>/dev/null
  # Bu bilgisayar daha önce eklenmiş mi (eksik olan şeyler o zaman "silinmiş/kapatılmış" diye söylenir).
  if grep -q 'Bildirim: KOD 200' "$LOG" 2>/dev/null || [ -f /etc/ssh/sshd_config.d/00-ankamon.conf ] ||
     [ -f /etc/ssh/sshd_config.ankamon-yedek ] || [ -f /usr/local/sbin/ankamon-wol-hazir-tut ] ||
     [ -f /usr/local/share/ca-certificates/ankamon.crt ] || [ -f /etc/pki/ca-trust/source/anchors/ankamon.crt ] ||
     [ -f /etc/ca-certificates/trust-source/anchors/ankamon.crt ] || [ -f /etc/pki/trust/anchors/ankamon.crt ]; then
    ESKI=1
  fi
  host=$(uname -n 2>/dev/null)
  probe
  os=$P_NAME
  log "Katılım başladı: $host, $os, betik sürümü $BILESEN_SURUM ($BILESEN_TARIH)"
  log "Yoklama: $(printf '%s' "$FACTS" | tr '\n' ' ')"

  if [ -n "$AYRINTI" ]; then
    printf '\n   \033[36m==================================================\033[0m\n'
    printf '   \033[36m             ANKAMON  -  Bilgisayar Ekleme\033[0m\n'
    printf '   \033[36m==================================================\033[0m\n'
    printf '     \033[90mBilgisayar : %s\033[0m\n' "$host"
    printf '     \033[90mBetik      : sürüm %s (%s)\033[0m\n' "$BILESEN_SURUM" "$BILESEN_TARIH"   # kullanıcı isteği 2026-12-30
    printf '     \033[90mLütfen işlem tamamlanana kadar bekleyin (birkaç dakika sürebilir)...\033[0m\n'
  else
    printf '\n'
  fi

  # Ön denetim (kullanıcı isteği 2026-12-04) + teşhis (2026-12-07): kurulumdan ÖNCE komutun geçerliliği sorulur ve yoklama
  # olguları gönderilir (EnrollApi::precheck). Yanıtın ilk satırı karar (OK, ONAYLI, REDDEDILDI, SURESI-DOLDU, DOLDU, GECERSIZ,
  # MAC-YOK, DESTEKSIZ, BELIRSIZ); OK'de PAKET (paket anahtarı), DEPO (Ankamon'daki önbellek deposu ya da -) ve SISTEM
  # (bilgisayarın tanımı). Geçersizse hiçbir şey kurulmadan durulur; geçerliyse Ankamon bu bilgisayara yer ayırır.
  macs=$(collect_macs)
  log "Kartlar: $macs"
  now "Bilgisayar tanınıyor ve komut denetleniyor..."
  BASKA=$(baska_ankamon)
  [ -z "$BASKA" ] || FACTS=$(printf '%s\nbaska=%s' "$FACTS" "$BASKA")
  sig=$(printf 'check\n%s\n%s\n%s' "$host" "$macs" "$FACTS" | hmac)
  post_done "phase=check" "hostname=$host" "family=linux" "macs=$macs" "facts=$FACTS" "sig=$sig"
  clr
  log "Ön denetim: KOD $kod $(printf '%s' "$res" | tr '\n' '|')"
  karar=$(printf '%s\n' "$res" | head -n 1)
  SISTEM=$(printf '%s\n' "$res" | sed -n 's/^SISTEM //p' | head -n 1)
  case "$kod:$karar" in
    200:OK)
      PAKET=$(printf '%s\n' "$res" | sed -n 's/^PAKET //p' | head -n 1)
      DEPO=$(printf '%s\n' "$res" | sed -n 's/^DEPO //p' | head -n 1)
      if [ -n "$AYRINTI" ]; then
        [ -n "$SISTEM" ] && printf '     \033[90mSistem     : %s\033[0m\n' "$SISTEM"
        printf '     \033[90mKomut      : geçerli\033[0m\n'
      fi
      log "Paket: ${PAKET:--} — depo: ${DEPO:--}" ;;
    200:ONAYLI|200:REDDEDILDI|200:SURESI-DOLDU|200:DOLDU|200:GECERSIZ|200:MAC-YOK|200:DESTEKSIZ|200:BELIRSIZ|200:BASKA-ANKAMON)
      renk=33; [ "$karar" = ONAYLI ] && renk=32
      printf '\n'
      printf '%s\n' "$res" | sed '1d; /^SISTEM /d' | while IFS= read -r satir; do printf '   \033[%sm%s\033[0m\n' "$renk" "$satir"; done
      if [ "$karar" = DESTEKSIZ ] || [ "$karar" = BELIRSIZ ]; then
        # Teşhis kesin değil ya da sistem desteklenmiyor: hiçbir şey kurulmaz, olgular gösterilir (yöneticiye iletilir).
        printf '\n   \033[90mBilgisayar  : %s\033[0m\n' "${SISTEM:-?}"
        printf '   \033[90mTeşhis bilgileri:\033[0m\n'
        printf '%s\n' "$FACTS" | while IFS= read -r satir; do printf '     \033[90m%s\033[0m\n' "$satir"; done
      fi
      [ "$karar" = ONAYLI ] && exit 0
      exit 1 ;;
    *)
      case "$kod" in
        0) res="Ankamon'a ulaşılamadı; bu bilgisayarın Ankamon ile aynı ağda olduğunu denetleyin." ;;
        200) res="Ankamon'dan beklenmeyen yanıt geldi." ;;
      esac
      printf '\n  \033[31mİşlem başlatılamadı: %s\033[0m\n  \033[33mHiçbir değişiklik yapılmadı.\033[0m\n' "$res" >&2
      exit 1 ;;
  esac

  if [ -n "$BASKA" ]; then
    # Sorulmaz, yalnız söylenir (kullanıcı kararı 2026-12-27); debug'sız kodda sonuç satırında yazar.
    info "Bu bilgisayarı şu an başka bir Ankamon yönetiyor ($(printf '%s' "$BASKA" | sed 's/ankamon:\([^:,]*\):[0-9a-f]*/\1/g; s/,/, /g')); yönetim bu Ankamon'a geçiyor."
    info "Öncekinin erişimi, bu Ankamon yeni anahtarla girebildiğini görünce kaldırılır. Öteki SSH anahtarlarına dokunulmaz."
  elif [ -n "$ESKI" ] && [ -n "$AYRINTI" ]; then printf '\n  Bu bilgisayar daha önce eklenmiş: yönetimi neyin bozduğu denetlenerek yeniden hazırlanıyor.\n'; fi

  step "Uzaktan açma özelliği hazırlanıyor"
  wol_teshis
  if [ -n "$ESKI" ] && [ "$P_INIT" = systemd ] && [ ! -f /etc/systemd/system/ankamon-wol-hazir-tut.service ]; then
    info "Uzaktan açmayı hazır tutan hizmet yok; kayıt tamamlanınca kurulacak."
  fi
  if wol_setup; then ok "tamam (bilgisayar Ankamon'dan açılabilecek)"
  else warn "bu bilgisayar ağdan açılamıyor (kablolu ağ kartı yok ya da desteklemiyor); önemli değil"; fi
  WOL_WIRED=$wired   # wol_setup kablolu kart bulduysa dolu: katılım sonunda hazır tutma hizmeti kurulur

  step "Gerekli bileşenler kuruluyor"
  servis_teshis
  ekran_teshis
  if ! { has sshd || [ -x /usr/sbin/sshd ]; }; then
    [ -n "$P_FE" ] || fail "Bu bilgisayarda program kurma aracı bulunamadı."
    case "$P_FMT" in pacman) ssh_pkg=openssh ;; *) ssh_pkg=openssh-server ;; esac
    install_pkgs "$ssh_pkg"
    if [ "$P_FE" = zypper ] && ! { has sshd || [ -x /usr/sbin/sshd ]; }; then install_from_internet openssh && log "İnternetteki depolar: openssh → kuruldu"; fi
    { has sshd || [ -x /usr/sbin/sshd ]; } || fail "Gerekli bileşen kurulamadı (Ankamon'da bu sistem için paket yok ve bilgisayar internete erişemiyor)."
    info "Yönetim servisi kuruldu."
  fi
  ok "tamam"

  step "Ankamon'un bu bilgisayarı yönetmesi için izin hazırlanıyor"
  id "$SSH_USER" >/dev/null 2>&1 || fail "Bu bilgisayarda cihaz yönetici hesabı yok."
  home=$(getent passwd "$SSH_USER" 2>/dev/null | cut -d: -f6)
  [ -n "$home" ] || home=$(awk -F: -v u="$SSH_USER" '$1 == u { print $6 }' /etc/passwd)
  [ -d "$home" ] || fail "Cihaz yönetici hesabının ev dizini yok."
  hesap_teshis
  anahtar_teshis
  (
    umask 077
    f=$home/.ssh/authorized_keys
    mkdir -p "$home/.ssh" && touch "$f" || exit 1
    if ! grep -qxF "$PUBKEY" "$f"; then
      # Bu Ankamon'un eski açıklamalı ya da bozulmuş satırı yenisiyle değişir.
      t=$(mktemp) && { grep -vF "$(printf '%s' "$PUBKEY" | awk '{ print $2 }')" "$f" > "$t"; cat "$t" > "$f"; rm -f "$t"; }
      [ ! -s "$f" ] || [ -z "$(tail -c 1 "$f")" ] || echo >> "$f"
      printf '%s\n' "$PUBKEY" >> "$f" || exit 1
    fi
    chmod 700 "$home/.ssh"; chmod 600 "$f"; chown "$SSH_USER" "$home/.ssh" "$f"
    has restorecon && restorecon -R "$home/.ssh" >/dev/null 2>&1
    :
  ) || fail "İzin anahtarı yazılamadı."
  log "Anahtar $home/.ssh/authorized_keys içinde (parolaya dokunulmadı)"
  # SSH ayarı: $SSH_USER yalnız anahtarla girer.
  CFG=/etc/ssh/sshd_config
  ls /etc/ssh/ssh_host_*_key >/dev/null 2>&1 ||
    eksik "Yönetim servisinin kimlik dosyaları silinmişti; yeniden üretildi (yönetici bu bilgisayarı yeniden onaylamak zorunda kalabilir)." \
      "Yönetim servisinin kimlik dosyaları üretiliyor."
  ssh-keygen -A >> "$LOG" 2>&1
  mkdir -p /run/sshd 2>/dev/null
  SSHD=$(command -v sshd || echo /usr/sbin/sshd)
  ayar_teshis
  if [ -f "$CFG" ] && grep -qiE '^[[:space:]]*Include[[:space:]]+/etc/ssh/sshd_config\.d/' "$CFG"; then
    mkdir -p /etc/ssh/sshd_config.d
    d=/etc/ssh/sshd_config.d/00-ankamon.conf
    if [ ! -f "$d" ]; then
      eksik "Ankamon'un yönetim servisi ayarı silinmişti; yeniden yazıldı." "Yönetim servisi ayarı yazılıyor."
    fi
    # Önceki çalıştırmanın eklediği satırlar korunur (yoksa ikinci çalıştırma onları geri alırdı).
    grep -qx 'Port 22' "$d" 2>/dev/null && EKLE_PORT=1
    grep -q '^AuthorizedKeysFile ' "$d" 2>/dev/null && EKLE_ANAHTAR=1
    # sshd'de ilk geçen değer geçerlidir: 00- önce okunur.
    {
      printf '# Ankamon katılım betiği — Ankamon SSH anahtarıyla yönetir\nPermitRootLogin prohibit-password\nPubkeyAuthentication yes\n'
      [ -z "$EKLE_PORT" ] || printf 'Port 22\n'
      [ -z "$EKLE_ANAHTAR" ] || printf 'AuthorizedKeysFile .ssh/authorized_keys .ssh/authorized_keys2\n'
    } > "$d"
    log "$d yazıldı"
  elif [ -f "$CFG" ]; then
    cp -p "$CFG" "$CFG.ankamon-yedek" 2>/dev/null
    sed -i -E 's/^[[:space:]]*#?[[:space:]]*PermitRootLogin[[:space:]].*/PermitRootLogin prohibit-password/; s/^[[:space:]]*#?[[:space:]]*PubkeyAuthentication[[:space:]].*/PubkeyAuthentication yes/' "$CFG"
    grep -qE '^PermitRootLogin prohibit-password' "$CFG" || sed -i '1i PermitRootLogin prohibit-password' "$CFG"
    [ -z "$EKLE_PORT" ] || sed -i '1i Port 22' "$CFG"
    [ -z "$EKLE_ANAHTAR" ] || sed -i '1i AuthorizedKeysFile .ssh/authorized_keys .ssh/authorized_keys2' "$CFG"
    log "$CFG düzenlendi (yedek: $CFG.ankamon-yedek)"
  fi
  "$SSHD" -t >> "$LOG" 2>&1 || log "UYARI: sshd ayar denetimi uyarı verdi"
  ayar_dogrula
  now "Başlatılıyor..."
  restart_sshd || fail "Yönetim servisi başlatılamadı (bilgisayarı yeniden başlatmak çoğu kez sorunu çözer)."
  info "Yönetim servisi başlatıldı ve bağlantı bekliyor."
  ok "tamam"

  step "Ağ izinleri ayarlanıyor"
  duvar_ayarla
  ok "tamam"

  step "Güvenlik sertifikası tanınıyor"
  if install_ca; then ok "tamam (Ankamon'a girerken artık uyarı çıkmayacak)"
  else warn "bu adım atlandı (önemli değil; daha sonra da yapılabilir)"; fi

  step "Ankamon'a kaydediliyor"
  # Kartlar yeniden okunur: 1. adımda ethtool kurulduysa Wi-Fi'nin kalıcı (fabrika) adresi artık okunabilir.
  macs=$(collect_macs)
  log "Kartlar: $macs"
  notify() {
    keys=$(cat /etc/ssh/ssh_host_*_key.pub 2>/dev/null)
    sig=$(printf '%s\n%s\n%s\n%s' "$host" "$os" "$macs" "$keys" | hmac)
    post_done "hostname=$host" "os=$os" "family=linux" "macs=$macs" "hostkeys=$keys" "sig=$sig" \
      "yeniden=${ESKI:-0}" "bulgular=$BULGULAR" "onceden=$(onceden_listesi)"
    log "Bildirim: KOD $kod $(printf '%s' "$res" | tr '\n' '|')"
  }
  notify
  # Aynı imajdan çıkan bilgisayarlarda SSH kimliği kopyadır: Ankamon isterse bu bilgisayar için yenisi üretilir.
  if [ "$res" = KIMLIK-YENILE ]; then
    d=$(mktemp -d) && mkdir -p "$d/etc/ssh" && ssh-keygen -A -f "$d" >/dev/null 2>&1 && ls "$d"/etc/ssh/ssh_host_*_key >/dev/null 2>&1 && {
      rm -f /etc/ssh/ssh_host_*_key /etc/ssh/ssh_host_*_key.pub; cp -p "$d"/etc/ssh/ssh_host_* /etc/ssh/
      chmod 600 /etc/ssh/ssh_host_*_key; chmod 644 /etc/ssh/ssh_host_*_key.pub
      { systemctl restart ssh || systemctl restart sshd || service ssh restart || service sshd restart || rc-service sshd restart || kill -HUP "$(cat /run/sshd.pid)"; } >/dev/null 2>&1
      bulgu "Bu bilgisayarın yönetim kimliği başka bir bilgisayarla aynıydı (kopya kurulum); bu bilgisayara yenisi üretildi."
    }
    rm -rf "$d"
    notify
  fi
  if [ "$kod" = 200 ]; then
    ok "tamam"
    # Sürüm izi: God mode ▸ İstemci sekmesi cihaza hangi katılım betiğinin kurulum yaptığını buradan okur (hatası katılımı bozmaz).
    { mkdir -p /var/lib/ankamon/bilesenler && printf '%s|%s|%s\n' "$BILESEN_SURUM" "$BILESEN_TARIH" "$(date +%s)" \
        > /var/lib/ankamon/bilesenler/katilim && chmod 644 /var/lib/ankamon/bilesenler/katilim; } 2>/dev/null || true
    # Katılım başarılı: uzaktan açmayı hazır tutan hizmet (kablolu kart varsa). Hatası katılımı bozmaz.
    if [ -n "$WOL_WIRED" ]; then
      if wol_keeper; then ok "uzaktan açma her açılışta hazır tutulacak"
      else info "Uzaktan açmayı hazır tutan hizmet bu sistemde kurulamadı (önemli değil)."; fi
    fi
    if [ -z "$AYRINTI" ]; then
      # Tek satırlık sonuç: sunucu yanıtının ilk satırı (eklendi / yönetici onayı bekliyor) ve varsa elle yapılacaklar.
      STEP=$((STEPS + 1)); ilerle 0; printf '\n'
      printf '  \033[32m%s\033[0m\n' "$(printf '%s\n' "$res" | head -n 1)"
      ozet
      return 0
    fi
    ozet
    printf '\n   \033[32m==================================================\033[0m\n'
    # Sunucu yanıtının ilk satırı sonuç cümlesi (otomatik onay / yönetici onayı bekliyor), sonrakiler kaydın özeti.
    printf '%s\n' "$res" | while IFS= read -r satir; do printf '   \033[32m%s\033[0m\n' "$satir"; done
    if [ -n "$COZULMEDI" ]; then
      printf '   \033[33mDikkat: yukarıda "elle düzeltilmeli" diye işaretlenen durumlar çözülmedi; bilgisayar bunlar giderilene kadar yönetilemeyebilir.\033[0m\n'
    fi
    printf '   \033[32mİşlem tamamlandı. Bu pencereyi kapatabilirsiniz.\033[0m\n'
    printf '   \033[32m==================================================\033[0m\n'
  else
    # Sunucunun açıklaması (Türkçe, son kullanıcıya uygun) varsa o; bağlantı hatası gösterilmez.
    [ "$kod" = 0 ] && res="Ankamon'a ulaşılamadı."
    [ -n "$res" ] || res="Son adım tamamlanamadı."
    clr
    ozet
    printf '          \033[33m%s\033[0m\n' "$res"
    say "Diğer adımlar tamam. Lütfen Ankamon giriş ekranından yeni bir komut alıp yeniden çalıştırın (bu kez çok hızlı olacak)."
  fi
}
main </dev/null
exit $?
