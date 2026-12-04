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
# Yaptıkları: hiçbir şeye dokunmadan önce komutun geçerliliğini sorar (süre, cihaz sayısı, bu bilgisayar zaten eklenmiş mi —
# geçersizse durur); ilk iş uzaktan açmayı (Wake-on-LAN — kapalı ve uykudan) hazırlar; OpenSSH sunucusunu kurar (Ankamon'daki
# paket önbelleğinden, yoksa internetteki depolardan) ve açılışta başlar yapar; Ankamon'un AÇIK anahtarını
# __ANKAMON_SSH_USER__ hesabına ekler (parolaya dokunmaz, betikte gizli bilgi yoktur); güvenlik duvarında 22/tcp'yi açar;
# Ankamon'un yerel CA'sını sistem güven deposuna ve (varsa) tarayıcı NSS depolarına kurar (sertifika uyarısı kalkar); sonunda
# cihazı SSH kimliğiyle Ankamon'a bildirir (yönetici onaylar); bildirim başarılıysa uzaktan açmayı hazır tutan hizmeti kurar.
# Ekranda Windows betiğiyle aynı sade adımlar görünür (kullanıcı isteği 2026-12-03: ev kullanıcısının anlayacağı dil);
# teknik ayrıntı /var/log/ankamon-katilim.log'a yazılır. Kod geçerlilik sonu: __ANKAMON_EXPIRES__
ANKAMON_URL='__ANKAMON_URL__'
PIN='__ANKAMON_PIN__'
SSH_USER='__ANKAMON_SSH_USER__'
PUBKEY='__ANKAMON_PUBKEY__'
CA_URL='__ANKAMON_CA_URL__'       # Ankamon'un yerel CA'sı (pinli HTTPS'ten iner; içerik ayrıca parmak iziyle doğrulanır)
CA_SHA='__ANKAMON_CA_SHA256__'    # CA dosyasının SHA-256'sı — sunucu üretir, doğrulanmış betikle birlikte gelir
APT_URL='__ANKAMON_APT_URL__'     # Ankamon'un Linux paket önbelleği (düz apt depoları: <ID>/<sürüm adı>/<mimari>/)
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

# wget'in --post-data'sı için URL kodlama (çok satırlı değer %0A ile birleşir).
enc() { printf '%s\n' "$1" | sed 's/%/%25/g; s/ /%20/g; s/&/%26/g; s/+/%2B/g; s/=/%3D/g; s/,/%2C/g; s,/,%2F,g' | awk '{ printf "%s%s", (NR > 1 ? "%0A" : ""), $0 }'; }

# Ankamon'a form gönderir (POST /k/<kod>/done, pinli HTTPS): bağımsız değişkenler "ad=değer". Yanıt gövdesi $res'e, HTTP kodu
# $kod'a (wget'te başarı 200, hata 0) yazılır. Bağlantı hatasında $res "curl:"/"wget:" ile başlar ya da boştur.
post_done() {
  if command -v curl >/dev/null 2>&1; then
    n=$#
    while [ "$n" -gt 0 ]; do kv=$1; shift; set -- "$@" --data-urlencode "$kv"; n=$((n - 1)); done
    res=$(curl -sSk --pinnedpubkey "$PIN" -w '\n%{http_code}' -X POST "$@" "$ANKAMON_URL/done" 2>&1)
    kod=$(printf '%s\n' "$res" | tail -n 1)
    res=$(printf '%s\n' "$res" | sed '$d')
  else
    body=
    for kv in "$@"; do body="$body${body:+&}${kv%%=*}=$(enc "${kv#*=}")"; done
    kod=0
    res=$(wget -qO- --content-on-error --no-check-certificate --pinnedpubkey="$PIN" --post-data "$body" "$ANKAMON_URL/done" 2>/dev/null) && kod=200
  fi
}

# Bilgisayarın kartları "ad=mac=w|e" (w kablosuz, e kablolu), virgüllü — ön denetim ve bildirim aynı listeyi gönderir.
collect_macs() {
  out=""
  for d in /sys/class/net/*; do
    n=${d##*/}; [ "$n" = lo ] && continue; [ -e "$d/device" ] || continue
    m=$(cat "$d/address" 2>/dev/null); [ -n "$m" ] || continue
    k=e; { [ -e "$d/wireless" ] || [ -e "$d/phy80211" ]; } && k=w
    # Wi-Fi'nin kalıcı (fabrika) adresi: bağlantı rastgele adres kullanabilir.
    if [ $k = w ] && command -v ethtool >/dev/null 2>&1; then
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

# Paketleri Ankamon'un Linux paket önbelleğinden kurar (kullanıcı isteği 2026-12-04: internete ulaşamayan bilgisayar da katılabilsin;
# sunucuda worker executor'ı aylık zamanlanmış görevle günceller). Bu dağıtım/sürüm/mimari için düz apt deposu varsa önce
# Packages, sonra apt'nin istediği .deb'ler pinli HTTPS'ten geçici dizine iner; apt yalnız bu depoyu görür (sistem depoları ve
# listeleri değişmez), her .deb'i Packages'taki SHA-256 ile doğrular (Packages pinli kanaldan geldiği için güvenilirdir) ve yalnız
# eksik olanları kurar. Depo yoksa ya da kurulum olmazsa 1 döner: çağıran internetteki depolara düşer.
apt_from_ankamon() {
  command -v apt-get >/dev/null 2>&1 && command -v dpkg >/dev/null 2>&1 || return 1
  case "$APT_URL" in https://*) ;; *) return 1 ;; esac
  pkgs=$*
  os_id=$(. /etc/os-release 2>/dev/null; printf '%s' "$ID"); os_cn=$(. /etc/os-release 2>/dev/null; printf '%s' "$VERSION_CODENAME")
  os_ar=$(dpkg --print-architecture 2>/dev/null)
  [ -n "$os_id" ] && [ -n "$os_cn" ] && [ -n "$os_ar" ] || return 1
  base="$APT_URL/$os_id/$os_cn/$os_ar"
  T=$(mktemp -d) || return 1
  if ! fetch "$base/Packages" > "$T/Packages" 2>/dev/null || ! grep -q '^Package: ' "$T/Packages"; then
    log "Ankamon paket önbelleği: $os_id/$os_cn/$os_ar yok"; rm -rf "$T"; return 1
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
  log "Ankamon paket önbelleği ($os_id/$os_cn/$os_ar): $pkgs → $([ $rc = 0 ] && echo kuruldu || echo kurulamadı)"
  rm -rf "$T"
  return $rc
}

# Uzaktan açmayı HAZIR TUTMA (kullanıcı isteği 2026-12-04): katılım başarılı olunca kurulan systemd hizmeti, kablolu kartlarda
# sihirli paketle uyandırmayı açılışta, kapanırken ve uykuya geçerken yeniden açar (bazı sürücüler kapanışta ya da güncellemeden
# sonra sıfırlar; NetworkManager bağlantı ayarı da kendiliğinden geri döner). Böylece BIOS'ta Wake on LAN açık olduğu sürece
# bilgisayar ağdan açılmaya hep hazırdır (BIOS'a yazılımdan dokunulmaz). systemd yoksa 1. adımdaki udev kuralı/NM ayarı kalır.
# Yeniden çalıştırmada dosyalar yenilenir. Kuruldu ise 0 döner.
wol_keeper() {
  command -v systemctl >/dev/null 2>&1 && [ -d /etc/systemd/system ] || return 1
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
  # ethtool ETAP'ta kurulu gelmez: kurulursa ayar ŞİMDİ de geçerli olur (NetworkManager ayarı ancak bir sonraki
  # bağlantıda devreye girer). Kurulamazsa (depo erişimi yok/kilitli) yalnız kalıcı ayar yapılır.
  if ! command -v ethtool >/dev/null 2>&1 && command -v apt-get >/dev/null 2>&1; then
    apt_from_ankamon ethtool || wait_run "Gerekli araç kuruluyor..." apt-get install -y -q ethtool || log "WoL: ethtool kurulamadı"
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

  # Ön denetim (kullanıcı isteği 2026-12-04): kurulumdan ÖNCE komutun geçerliliği sorulur — süresi dolmuş mu, iptal mi, kaç
  # bilgisayar için üretilmiş ve dolmuş mu, bu bilgisayar bu komutla zaten eklenmiş/reddedilmiş mi (EnrollApi::precheck).
  # Eskiden bütün adımlar yapılıp ancak sonda "Bu cihaz bu komutla zaten onaylandı" ya da "süresi dolmuş" deniyordu.
  # Geçersizse hiçbir şey kurulmadan durulur; geçerliyse Ankamon bu bilgisayara yer ayırır (kurulum uzun sürüp kodun süresi
  # arada dolsa da kayıt kabul edilir). Yanıtın ilk satırı karar (OK, ONAYLI, REDDEDILDI, SURESI-DOLDU, DOLDU, GECERSIZ, MAC-YOK).
  macs=$(collect_macs)
  log "Kartlar: $macs"
  now "Komut denetleniyor..."
  post_done "phase=check" "hostname=$host" "family=linux" "macs=$macs"
  clr
  log "Ön denetim: HTTP $kod $(printf '%s' "$res" | tr '\n' '|')"
  karar=$(printf '%s\n' "$res" | head -n 1)
  case "$kod:$karar" in
    200:OK) printf '     \033[90mKomut      : geçerli\033[0m\n' ;;
    200:ONAYLI|200:REDDEDILDI|200:SURESI-DOLDU|200:DOLDU|200:GECERSIZ|200:MAC-YOK)
      renk=33; [ "$karar" = ONAYLI ] && renk=32
      printf '\n'
      printf '%s\n' "$res" | sed '1d' | while IFS= read -r satir; do printf '   \033[%sm%s\033[0m\n' "$renk" "$satir"; done
      [ "$karar" = ONAYLI ] && exit 0
      exit 1 ;;
    *)
      case "$res" in '' | curl:* | wget:*) res="Ankamon'a ulaşılamadı; bu bilgisayarın Ankamon ile aynı ağda olduğunu denetleyin." ;; esac
      [ "$kod" = 200 ] && res="Ankamon'dan beklenmeyen yanıt geldi."
      printf '\n  \033[31mİşlem başlatılamadı: %s\033[0m\n  \033[33mHiçbir değişiklik yapılmadı.\033[0m\n' "$res" >&2
      exit 1 ;;
  esac

  step "Uzaktan açma özelliği hazırlanıyor"
  if wol_setup; then ok "tamam (bilgisayar Ankamon'dan açılabilecek)"
  else warn "bu bilgisayar ağdan açılamıyor (kablolu ağ kartı yok ya da desteklemiyor); önemli değil"; fi
  WOL_WIRED=$wired   # wol_setup kablolu kart bulduysa dolu: katılım sonunda hazır tutma hizmeti kurulur

  step "Gerekli bileşenler kuruluyor"
  if command -v sshd >/dev/null 2>&1 || [ -x /usr/sbin/sshd ]; then
    log "OpenSSH sunucusu zaten kurulu"
  else
    # Önce Ankamon'daki paket önbelleği (yerel ağ, internet gerekmez); yoksa ya da olmazsa internetteki depolar.
    if command -v apt-get >/dev/null 2>&1; then
      apt_from_ankamon openssh-server || wait_run "Kuruluyor..." apt-get install -y -q openssh-server ||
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
  # Kartlar yeniden okunur: 1. adımda ethtool kurulduysa Wi-Fi'nin kalıcı (fabrika) adresi artık okunabilir.
  macs=$(collect_macs)
  log "Kartlar: $macs"
  notify() {
    keys=$(cat /etc/ssh/ssh_host_*_key.pub 2>/dev/null)
    post_done "hostname=$host" "os=$os" "family=linux" "macs=$macs" "hostkeys=$keys"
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
    # Katılım başarılı: uzaktan açmayı hazır tutan hizmet (kablolu kart varsa). Hatası katılımı bozmaz.
    if [ -n "$WOL_WIRED" ]; then
      if wol_keeper; then ok "uzaktan açma her açılışta hazır tutulacak"
      else log "WoL hazır tutma hizmeti kurulamadı (systemd yok ya da hata)"; fi
    fi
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
