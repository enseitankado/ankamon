# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# Ankamon — tek konteyner. Bütün bileşenler (PostgreSQL+TimescaleDB, rsyslog, Telegraf, Grafana,
# nginx, PHP-FPM, Python worker+Ansible, MediaMTX) tek imajda; supervisord yönetir. Dışarı açık: 80/443
# (arayüz), 514 (log), 8554 + 8189 (ekran yansıtma: tahtaların RTSP okuması, tarayıcının WebRTC medyası).

# Sunucunun mimarisi (amd64/arm64): docker-compose.yml .env'deki değeri verir (install.sh yazar). Mimariye göre aşama
# seçimi gerektiğinde kullanılır (FROM <aşama>-${ANKAMON_ARCH}). BuildKit'in TARGETARCH'ı kullanılmaz: eski Docker/Compose
# ikililerinde boş geliyordu.
ARG ANKAMON_ARCH=amd64

# ---------------------------------------------------------------- 1) Arayüzü derle (qooxdoo)
FROM node:24-alpine AS frontend
WORKDIR /src
# Dış kaynaklar (temalar, MAC üretici tablosu) bu GEÇİCİ aşamada kendi asıl adreslerinden indirilir.
# Okul ağındaki MEB filtresi GitHub/wireshark.org HTTPS'ini kendi kökü ile keser: o kök YALNIZ bu
# aşamada güvenilir sayılır (son imaja geçmez); filtresiz ağlarda zararsızdır. apk depoları HTTP
# (paketler imzalı).
COPY docker/rootfs/certs/meb-ca.crt /tmp/meb-ca.crt
RUN cat /tmp/meb-ca.crt >> /etc/ssl/certs/ca-certificates.crt \
 && sed -i 's|https://|http://|' /etc/apk/repositories \
 && apk add --no-cache curl patch
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
# Topluluk qooxdoo temaları (MIT): themes-src/themes.txt'teki sabit commit'lerden + ankamon yamaları.
COPY frontend/themes-src ./themes-src
RUN sh themes-src/fetch-themes.sh themes-src themes
# Ağ envanterinin MAC üretici tablosu (Wireshark manuf). İndirilemezse boş kalır (üretici adı görünmez,
# tarama çalışır); derleme durmaz.
RUN mkdir -p /out \
 && if curl -fsSL --retry 3 --retry-delay 5 https://www.wireshark.org/download/automated/data/manuf -o /tmp/manuf; \
    then gzip -9c /tmp/manuf > /out/manuf.gz; \
    else echo "UYARI: manuf indirilemedi; MAC üretici adları boş kalacak." >&2; : > /out/manuf.gz; fi
# taskset: sanal makinede derleyiciyi tek çekirdeğe sabitlemek için (bkz. aşağıdaki derleme adımı). Kurulamazsa yalnız yavaş derlenir.
RUN apk add --no-cache util-linux-misc || echo "UYARI: taskset kurulamadı; arayüz sanal makinede daha uzun sürede derlenir." >&2
COPY frontend/Manifest.json frontend/compile.json frontend/ext-libs.js ./
COPY frontend/source ./source
# Eklentiler (ext/<ad>/, public depoda yok — bkz. ext/README.md): arayüz kısımları derlemeye katılır.
COPY ext ./ext
RUN node ext-libs.js ext
# Oturum zaman çizelgesi (ui.sessions.Timeline): vis-timeline'ın bağımlılıkları gömülü standalone
# derlemesi qooxdoo kaynağı olarak eklenir; sekme ilk açıldığında yüklenir (bkz. @asset).
RUN mkdir -p source/resource/ankamon/vis \
 && cp node_modules/vis-timeline/standalone/umd/vis-timeline-graph2d.min.js \
       node_modules/vis-timeline/styles/vis-timeline-graph2d.min.css \
       node_modules/vis-timeline/LICENSE.md source/resource/ankamon/vis/
# Sözdizimi renklendirme (SSH etkinliği ▸ komut penceresi — ui.ssh.CommandView): highlight.js (BSD-3-Clause,
# https://highlightjs.org) hazır tarayıcı derlemesi (bash/python/json … yaygın diller gömülü) + açık/koyu stil.
RUN mkdir -p source/resource/ankamon/hljs \
 && cp node_modules/@highlightjs/cdn-assets/highlight.min.js \
       node_modules/@highlightjs/cdn-assets/styles/github.min.css \
       node_modules/@highlightjs/cdn-assets/styles/github-dark.min.css \
       node_modules/@highlightjs/cdn-assets/LICENSE source/resource/ankamon/hljs/
# Grid yazdır/dışa aktar (ui.table.GridExport — bütün grid'lerin sütun düğmesi menüsü): PDF için pdfmake (MIT,
# https://pdfmake.github.io; gömülü Roboto Türkçe harfleri içerir), Excel (.xlsx) için ExcelJS (MIT,
# https://github.com/exceljs/exceljs) hazır tarayıcı derlemeleri. Yalnız ilk dışa aktarmada yüklenir.
RUN mkdir -p source/resource/ankamon/pdfmake source/resource/ankamon/exceljs \
 && cp node_modules/pdfmake/build/pdfmake.min.js node_modules/pdfmake/build/vfs_fonts.js \
       node_modules/pdfmake/LICENSE source/resource/ankamon/pdfmake/ \
 && cp node_modules/exceljs/dist/exceljs.min.js node_modules/exceljs/LICENSE source/resource/ankamon/exceljs/
# Sistem ▸ Yazılımlar için ön yüz kütüphanelerinin sürümleri ve MAC üretici tablosunun indirildiği gün.
RUN node -e 'const v = p => require("/src/node_modules/" + p + "/package.json").version; \
      const fs = require("fs"); const m = fs.statSync("/out/manuf.gz"); \
      fs.writeFileSync("/out/frontend-versions.json", JSON.stringify({ qooxdoo: v("@qooxdoo/framework"), \
        "vis-timeline": v("vis-timeline"), "highlight.js": v("@highlightjs/cdn-assets"), \
        pdfmake: v("pdfmake"), exceljs: v("exceljs"), node: process.versions.node, \
        manuf: m.size > 0 ? m.mtime.toISOString().slice(0, 10) : "" }))'
# Derleyicinin iki yavaş işi kapatılır (kullanıcı isteği 2026-12-29; 12 çekirdekli makinede ölçüldü):
# 1. Arayüzü yazdıktan SONRA bütün sınıfları yeniden tarayıp TypeScript/belge tanımları için veri tabanı çıkarması: Ankamon
#    kullanmaz. `--typescript` verilirse yine çalışır.
# 2. Küçültmenin «compress» dönüşümleri: 89 sn yerine 45 sn, inen dosya yalnız ~%1 büyür (gzip 1,87 → 1,89 MB). Boşluk/yorum
#    atma ve ad kısaltma sürer.
# Derleyici sürümü değişip satırlar bulunamazsa derleme durmaz, yalnız o iş geri gelir.
RUN f=node_modules/@qooxdoo/framework/lib/compiler/index.js; \
    sed -i -e 's/await this\.\(__P_[0-9_]*\)(null);/if (this.argv.typescript) { await this.\1(null); }/' \
           -e '/^ *compress: {$/{N;N;s/compress: {\n *sequences: false\n *}/compress: false/;}' "$f"; \
    [ "$(grep -c 'if (this.argv.typescript) { await this' "$f")" = 1 ] && [ "$(grep -c '^ *compress: false,$' "$f")" = 1 ] \
      || echo "UYARI: derleyicideki yavaş adımlar bulunamadı; derleme çalışır ama daha uzun sürer." >&2
# Derleme ~1 GB yığın ister (ölçüm 2026-12-02: 768 MB sınırla geçer, 501 MB'ta "heap out of memory"). Node varsayılan sınırı
# RAM'e göre seçer: 1 GB RAM'li sunucuda ~500 MB'ta kalır. Sınır en az 1024 MB yapılır; büyük makinede varsayılan zaten büyüktür.
# Sanal makinede derleyici tek çekirdeğe sabitlenir: on binlerce küçük dosya işleminde iş parçacıklarının çekirdekler arası
# uyandırması orada çok pahalıdır (sürenin %80'i çekirdek modunda geçiyordu). Tek sınıf değişikliğinde sınıfları işleme 55 → 9 sn.
# Fiziksel makinede sabitlenmez.
# Yalnız değişen sınıflar yeniden işlenir: önceki BAŞARILI derlemenin ara dosyaları (transpiled + db.json) derleme önbelleğinde
# durur. Derleyici bir sınıfı ancak kaynağın zaman damgası kayıttakiyle birebir aynıysa atlar; yazılan paket ve kaynak dosyaları
# her seferinde sıfırdan üretilir. Derleyici ya da ayarı değişince (anahtar) ve önbellekle derleme düşerse baştan derlenir.
RUN --mount=type=cache,id=ankamon-arayuz-ara,target=/ara,sharing=locked \
    H=$(node -e 'console.log(Math.round(require("v8").getHeapStatistics().heap_size_limit / 1048576))'); \
    if [ "$H" -lt 1024 ]; then export NODE_OPTIONS="--max-old-space-size=1024"; fi; \
    A=$(cat package-lock.json compile.json node_modules/@qooxdoo/framework/lib/compiler/index.js | sha256sum | cut -c1-32); \
    sabit=""; if grep -q '^flags.* hypervisor' /proc/cpuinfo; then sabit="taskset -c $(($(nproc) - 1))"; $sabit true 2>/dev/null || sabit=""; fi; \
    mkdir -p compiled/build; onbellek=0; \
    if [ "$(cat /ara/anahtar 2>/dev/null)" = "$A" ]; then cp -a /ara/transpiled /ara/db.json compiled/build/ && onbellek=1; fi; \
    echo "arayüz ara dosyaları: $onbellek, sabitleme: ${sabit:-yok}"; \
    $sabit npx qx compile --target=build \
      || { [ "$onbellek" = 1 ] && echo "Ara dosyalarla derlenemedi, baştan derleniyor." && rm -rf compiled && $sabit npx qx compile --target=build; } \
      || exit 1; \
    rm -rf /ara/anahtar /ara/transpiled /ara/db.json \
 && cp -a compiled/build/transpiled compiled/build/db.json /ara/ && printf '%s' "$A" > /ara/anahtar \
 && rm -rf compiled/build/transpiled compiled/build/db.json compiled/build/resource-db.json
# Arayüz sürümü: derlenen dosyaların (eklentilerinkiler dahil) içerik özeti. Açılış sayfasına ve sunucuya yazılır; canlıya yeni
# sürüm alınınca açık sayfalar farkı görüp «Yeni sürüm yayında» uyarısı verir (bkz. ui.system.UpdateNotice, Api\SystemApi).
# Yalnız içerik değişince değişir: arayüze dokunmayan bir güncellemede kimse uyarılmaz.
RUN cd compiled/build \
 && S=$(find . -type f ! -name '*.map' -exec sha256sum {} + | LC_ALL=C sort | sha256sum | cut -c1-16) \
 && sed -i "s|<meta charset=\"utf-8\">|&<meta name=\"ankamon-arayuz\" content=\"$S\">|" index.html ankamon/index.html \
 && grep -q "content=\"$S\"" index.html && grep -q "content=\"$S\"" ankamon/index.html \
 && printf '%s' "$S" > /out/arayuz-surumu.txt

# ---------------------------------------------------------------- 1b) Dosya yöneticisi (FileBrowser
# Quantum): resmi imajdan yalnız statik ikili + derlenmiş arayüz alınır (bkz. aşağıdaki COPY --from).
# Alpine/musl ile doğrudan uyumlu, bağımlılıksız bir Go ikili — ayrı bir derleme adımı gerekmez.
# Sürüm SABİT (digest ile). Kararlı (-stable) kanal izlenir: 2.1.0-stable, 2.1.3-beta'da açık kalan güvenlik
# danışmalarını (GHSA-jg32/gfgm yüksek; 823x, 2546, hfvf orta; 892f düşük — symlink ile kapsam dışı yazma/okuma,
# API jetonu yetki yükseltmesi) kapatır. 2.2.x-beta (cgo'suz yeniden yapı, «yükseltmeden önce veritabanını
# yedekleyin» uyarılı) atlandı; Dependabot -stable etiketini yalnız yeni -stable sürümlerle günceller.
# 2.x imajında arayüz ikiliye gömülü DEĞİL: ikili çalışma dizinine göre internal/web/dist'i sunar (bkz. filemanager.sh).
FROM gtstef/filebrowser:2.1.1-stable@sha256:a4b5a66f29307f288f38e418a0bf0ed0bd28b47f0993131339d84de07550022b AS filemanager

# ---------------------------------------------------------------- 1c) Ekran yansıtma aktarıcısı (MediaMTX):
# resmi imajdan yalnız statik Go ikilisi alınır (Alpine deposunda paketi yok). Sürüm sabit tutulur.
FROM bluenviron/mediamtx:1.22.1 AS mediamtx

# ---------------------------------------------------------------- 1d) LLMNR yanıtlayıcısı (llmnrd v0.7, GPL-2.0, ayrı program):
# kaynak sürümün commit'iyle indirilir, özeti doğrulanır. İndirilemezse imaj onsuz derlenir (Windows bilgisayarlar adı yalnız
# mDNS/NetBIOS ile bulur — bkz. docker/rootfs/services/llmnr-yanitlayici.sh). İkili musl'e dinamik bağlıdır: bu aşamanın
# Alpine'i, çalışma imajının (timescaledb etiketinin taşıdığı Alpine) musl sürümünden YENİ olmamalı (3.24 ve 3.25: musl 1.2.6).
FROM alpine:3.25 AS llmnr
COPY docker/rootfs/certs/meb-ca.crt /tmp/meb-ca.crt
RUN cat /tmp/meb-ca.crt >> /etc/ssl/certs/ca-certificates.crt \
 && sed -i 's|https://|http://|' /etc/apk/repositories \
 && apk add --no-cache curl gcc make musl-dev linux-headers
RUN C=4ac22863fcb053fa416ec9c65eb40a03a316ef14; SUM=ea8c7aee5a8498b1d749c4fc3befaa0b345b8044f5ae708283cb95ac757320dd; \
    mkdir -p /out /w && cd /w; \
    if curl -fsSL --retry 3 --retry-delay 5 -o s.tgz https://github.com/tklauser/llmnrd/archive/$C.tar.gz \
       && echo "$SUM  s.tgz" | sha256sum -c - && tar xzf s.tgz --strip-components=1 && make CFLAGS=-O2 llmnrd; \
    then cp llmnrd COPYING /out/; else echo "UYARI: llmnrd hazırlanamadı; LLMNR yanıtlayıcısı kapalı kalacak." >&2; fi

# ---------------------------------------------------------------- 2) Çalışma imajı
FROM timescale/timescaledb:2.32.3-pg17

# Okul ağındaki filtre HTTPS'i kendi sertifikasıyla keser; depolar HTTP üzerinden kullanılır
# (paketler imzalı olduğundan bütünlük apk tarafından doğrulanır). pip/composer kullanılmaz.
# apk upgrade: taban imajın kendi paketleri (ör. libexpat) imaj yeniden yayımlanana dek eski kalır.
# Taban imajın eski Go ile derlenmiş, ankamon'un kullanmadığı araçları (gosu → su-exec kullanılır,
# timescaledb-tune/parallel-copy) silinir: güvenlik taramasındaki açıkların çoğu bunlardaydı.
RUN sed -i 's|https://|http://|' /etc/apk/repositories \
 && apk upgrade --no-cache \
 && rm -f /usr/local/bin/gosu /usr/local/bin/timescaledb-tune /usr/local/bin/timescaledb-parallel-copy \
 && apk add --no-cache \
      bash tzdata curl supervisor su-exec \
      nginx \
      php84 php84-fpm php84-pdo php84-pdo_pgsql php84-opcache php84-session \
      php84-ctype php84-zip php84-mbstring php84-tokenizer php84-openssl php84-phar php84-curl php84-simplexml \
      grafana telegraf \
      rsyslog rsyslog-pgsql rsyslog-mmutf8fix \
      python3 py3-psycopg py3-yaml ansible-core openssh-client sshpass fping iproute2-ss \
      py3-pip py3-tornado py3-paramiko \
      sshfs openssl \
      arp-scan nmap nmap-nselibs nmap-scripts samba-client py3-impacket \
 && pip install --no-deps --break-system-packages --no-cache-dir webssh \
 && ln -sf /usr/bin/php84 /usr/bin/php \
 && cp /usr/share/zoneinfo/Europe/Istanbul /etc/localtime \
 && rm -f /etc/nginx/http.d/default.conf

# Ekran önizlemesinin paylaşımı: salt izlemede tahta başına tek VNC bağlantısı, Ankamon'da x11vnc -reflect
# ile bütün izleyicilere çoğaltılır (bkz. worker/ankamon/screen/shared_feed.py). Ayrı katman: üstteki büyük
# katmanın önbelleği bozulmasın.
RUN apk add --no-cache x11vnc

# Yabancı blok keşfi (kullanıcı isteği 2026-12-23; worker netscan/discovery.py): pasif ARP dinleyicisi Python AF_PACKET ile
# çalışır, DHCP yoklaması nmap'in broadcast-dhcp-discover betiğiyle (nmap-scripts yukarıda). tcpdump yakalanan ARP/DHCP
# trafiğini yerinde doğrulamak için (ör. `tcpdump -ni eth0 arp or port 67`). Ayrı katman: üstteki büyük katman bozulmasın.
RUN apk add --no-cache tcpdump

# Yedeklerin başka yerdeki kopyası ve şifreli indirme (kullanıcı isteği 2026-12-29; worker/ankamon/restorepoint): ağ paylaşımı (SMB) ve
# SFTP'yi çekirdek bağı olmadan tek araçla taşır, crypt katmanı kilitler. MIT lisanslı; ~115 MB (pxe eklentisi de bunu kullanır).
RUN apk add --no-cache rclone

# webssh'in kendi eşzamanlılık hatasını düzeltir (bkz. dosyanın başındaki açıklama) — /multishell/'in
# aynı anda birden çok terminal açması bu olmadan arada bir "Websocket authentication failed" veriyordu.
COPY docker/rootfs/webssh-race-fix.py /tmp/webssh-race-fix.py
RUN python3 /tmp/webssh-race-fix.py && rm /tmp/webssh-race-fix.py
# Web terminal penceresindeki A−/A+ için canlı yazı boyutu (oturumu koparmadan) — bkz. dosyanın açıklaması.
COPY docker/rootfs/webssh-fontsize-patch.py /tmp/webssh-fontsize-patch.py
RUN python3 /tmp/webssh-fontsize-patch.py && rm /tmp/webssh-fontsize-patch.py
# Web terminalde Kopyala / Yapıştır (sağ tık menüsü, üst çubuk düğmeleri, Ctrl+Shift+C/V) — kullanıcı isteği 2026-11-27.
COPY docker/rootfs/webssh-clipboard-patch.py /tmp/webssh-clipboard-patch.py
RUN python3 /tmp/webssh-clipboard-patch.py && rm /tmp/webssh-clipboard-patch.py
# Web terminal oturumlarının açılış/kapanışını webshell_sessions tablosuna yazan kanca (Oturumlar sayfası).
COPY docker/rootfs/webssh-hook.py /tmp/webssh-hook.py
COPY docker/rootfs/webssh-hook-patch.py /tmp/webssh-hook-patch.py
RUN python3 /tmp/webssh-hook-patch.py && rm /tmp/webssh-hook-patch.py /tmp/webssh-hook.py
# Sistem ▸ Sunucu kabuğu: /hostshell/ konumunda bağlantıyı host'a sunucudaki anahtarla zorlar (bkz. dosyanın açıklaması).
COPY docker/rootfs/webssh-hostshell-patch.py /tmp/webssh-hostshell-patch.py
RUN python3 /tmp/webssh-hostshell-patch.py && rm /tmp/webssh-hostshell-patch.py

# noVNC (tarayıcıdaki VNC istemcisi, canlı tahta ekranı): yalnız istemci JS dosyaları alınır. Paketin
# bağımlılığı websockify (+numpy…) gerekmez — akışı kendi SSH köprümüz taşır (worker/ankamon/screen).
RUN cd /tmp && apk fetch --no-cache -q novnc \
 && tar -xzf novnc-*.apk usr/share/novnc 2>/dev/null \
 && mkdir -p /var/www/screen/novnc \
 && cp -r usr/share/novnc/core usr/share/novnc/vendor /var/www/screen/novnc/ \
 && mkdir -p /opt/ankamon && ls novnc-*.apk | sed 's/^novnc-//; s/\.apk$//' > /opt/ankamon/novnc.version \
 && rm -rf /tmp/novnc-*.apk /tmp/usr

# Dosya yöneticisi (FileBrowser Quantum) ikili + derlenmiş arayüzü.
COPY --from=filemanager --chmod=755 /home/filebrowser/filebrowser /opt/ankamon/filemanager/filebrowser
COPY --from=filemanager /home/filebrowser/internal/web/dist /opt/ankamon/filemanager/dist

# Ekran yansıtma aktarıcısı (bkz. docker/rootfs/services/mediamtx.sh).
COPY --from=mediamtx --chmod=755 /mediamtx /opt/ankamon/mediamtx/mediamtx

# LLMNR yanıtlayıcısı ve lisansı (bkz. docker/rootfs/services/llmnr-yanitlayici.sh).
COPY --from=llmnr /out /opt/ankamon/llmnr

# Eklentilerin sunucu/worker kısımları (backend/, worker/); yoksa yalnız ext/README.md gelir.
COPY ext /opt/ankamon/ext

# Eklentilerin imaj kurulum betikleri (ext/<ad>/image-setup.sh): eklentiye özgü paket/derleme (ör. ext/windows — Windows
# ekranı "RDP gölge"/RDP Shadow için FreeRDP + golge-rdp; +~28 MiB, FreeRDP Apache-2.0, libvncserver GPL-2.0+). Çekirdek her
# betiği derleme sırasında çalıştırır; eklenti yoksa hiçbir ek paket gelmez (28 MiB yalnız Windows eklentisi kuruluyken).
# Betik başarısızsa derleme durur (bozuk eklenti yakalanır). Eklentiye özgü çalışma zamanı araçları böyle gelir; çekirdek sade kalır.
# Çekirdek kodundan ÖNCE gelir: yalnız eklentiler değişince yinelenir (kurulumlar ~1 dk sürüyor); betikler çekirdeğin
# /opt/ankamon/app ve worker dosyalarına dayanamaz.
RUN for s in /opt/ankamon/ext/*/image-setup.sh; do [ -f "$s" ] || continue; echo "ext image-setup: $s"; sh "$s" || exit 1; done

# Yapılandırmalar
COPY docker/rootfs/nginx-default.conf /etc/nginx/http.d/default.conf
COPY docker/rootfs/nginx-filemanager-proxy.conf /etc/nginx/filemanager-proxy.conf
COPY docker/rootfs/nginx-devproxy.conf /etc/nginx/devproxy.conf.in
COPY docker/rootfs/multishell /var/www/multishell
COPY docker/rootfs/screen /var/www/screen
# Tahtaya özel SSH parolası: sshpass çağrılarının önüne geçen süzgeç (bkz. worker executor/board_password.py).
COPY --chmod=755 docker/rootfs/ankamon-sshpass.sh /usr/local/bin/sshpass
# Ansible (cihaz işleri, worker/ankamon/executor/ansible_gate.py): ssh'i süzgeçten geçen sarmalayıcı + konteyner geneli ayar.
COPY --chmod=755 docker/rootfs/ankamon-ansible-ssh.sh /usr/local/bin/ankamon-ansible-ssh
COPY docker/rootfs/ansible.cfg /etc/ansible/ansible.cfg
COPY docker/rootfs/cast /var/www/cast
COPY docker/rootfs/filemanager-open /var/www/filemanager-open
COPY docker/rootfs/filemanager/ankamon.css /opt/ankamon/filemanager/ankamon.css
COPY docker/rootfs/filemanager/themes /opt/ankamon/filemanager/themes
COPY docker/rootfs/php-fpm.conf /etc/php84/php-fpm.conf
COPY docker/rootfs/php.ini /etc/php84/conf.d/zz-ankamon.ini
COPY docker/rsyslog/rsyslog.conf /etc/ankamon/rsyslog.conf
COPY docker/rootfs/telegraf.conf /etc/ankamon/telegraf.conf
COPY docker/telegraf/reshape.star /etc/ankamon/reshape.star
COPY docker/grafana/provisioning /etc/ankamon/grafana/provisioning
COPY docker/grafana/dashboards /etc/ankamon/grafana/dashboards
RUN sed -i 's#/etc/grafana/dashboards#/etc/ankamon/grafana/dashboards#' \
      /etc/ankamon/grafana/provisioning/dashboards/ankamon.yml

# Uygulama, worker, göçler, yedek, hazır işlemler
COPY docker/rootfs/supervisord.conf /opt/ankamon/supervisord.conf
COPY docker/rootfs/entrypoint.sh /opt/ankamon/entrypoint.sh
COPY docker/rootfs/services /opt/ankamon/services
# MEB filtresinin HTTPS kesme kökü (CN=fatihca → MEB-CERT-ACI): yalnız dış araç güncelleyicisi
# (worker/ankamon/executor/tools.py) GitHub API bağlantısında kullanır; sistem güven deposuna eklenmez.
COPY docker/rootfs/certs /opt/ankamon/certs
COPY backend /opt/ankamon/app
COPY actions /opt/ankamon/app/actions
# İşletim sistemine göre işlev tanımı (PHP Core\Platforms ve worker ankamon/platforms.py okur — bkz. platforms/README.md).
COPY platforms /opt/ankamon/app/platforms
COPY worker /opt/ankamon/worker
COPY --from=frontend /out/manuf.gz /opt/ankamon/worker/ankamon/netscan/manuf.gz
COPY db /opt/ankamon/db
COPY docker/backup /opt/ankamon/backup
COPY --from=frontend /src/compiled/build /var/www/ankamon

RUN chmod +x /opt/ankamon/entrypoint.sh /opt/ankamon/services/*.sh \
 && ln -sf /opt/ankamon/supervisord.conf /etc/supervisord.conf

# Eklentilerin dosya yöneticisi betikleri (ext/<ad>/filemanager/*.js) tek dosyada: nginx FileBrowser sayfasına ekler
# (bkz. nginx-default.conf location /filemanager/). Eklenti yoksa dosya yalnız açıklama satırıdır.
RUN { echo "/* Ankamon eklentilerinin dosya yöneticisi betikleri (ext/<ad>/filemanager/*.js) — imaj derlenirken birleşir. */"; \
      for f in /opt/ankamon/ext/*/filemanager/*.js; do [ -f "$f" ] || continue; printf '\n;/* %s */\n' "${f#/opt/ankamon/}"; cat "$f"; done; \
    } > /var/www/filemanager-open/ankamon-fb-ext.js

# Eklentilerin ekran (canlı önizleme) betikleri: ext/<ad>/screen/tile-icons.js tek dosyada birleşir — iframe (index.html)
# window.registerTileIcons ile bu çizicileri alır ve alt bara eklenti simgesi ekler (ör. mikrofon/kamera). pages/
# altındaki sayfalar (ör. mic.html, cam.html ve betikleri) /var/www/screen'e kopyalanır (avWindow /screen/<ad>.html açar).
# Eklenti yoksa ankamon-screen-ext.js yalnız açıklama satırıdır (iframe yine yükler, çizici kaydedilmez). Çekirdek mic/cam bilmez.
RUN { echo "/* Ankamon eklentilerinin ekran kutucuk simgesi betikleri (ext/<ad>/screen/tile-icons.js) — imaj derlenirken birleşir. */"; \
      for f in /opt/ankamon/ext/*/screen/tile-icons.js; do [ -f "$f" ] || continue; printf '\n;/* %s */\n' "${f#/opt/ankamon/}"; cat "$f"; done; \
    } > /var/www/screen/ankamon-screen-ext.js \
 && for d in /opt/ankamon/ext/*/screen/pages; do [ -d "$d" ] || continue; cp -a "$d"/. /var/www/screen/; done

# Sistem ▸ Yazılımlar: bileşen sürümleri imaj üretilirken bir kez toplanır (bkz. docker/rootfs/software-versions.py).
COPY --from=frontend /out/frontend-versions.json /opt/ankamon/frontend-versions.json
COPY docker/rootfs/software-versions.py /tmp/software-versions.py
RUN python3 /tmp/software-versions.py && rm /tmp/software-versions.py
# Arayüz sürümü (bkz. 1. aşama): açık sayfalara «Yeni sürüm yayında» uyarısı için Api\SystemApi okur.
COPY --from=frontend /out/arayuz-surumu.txt /opt/ankamon/arayuz-surumu.txt

# Üst çubuktaki sürüm/derleme bilgisi (bkz. docker/rootfs/ankamon-surum-damgasi.py). Köşeli joker: .git yoksa
# (kaynak arşivi) ya da dosyaysa (worktree) derleme kırılmaz; Dockerfile eşleşmeyen COPY olmasın diye kaynakta.
COPY Dockerfile frontend/Manifest.json .gi[t]/HEA[D] .gi[t]/packed-ref[s] .gi[t]/refs/head[s] /tmp/ankamon-surum-kaynak/
COPY docker/rootfs/ankamon-surum-damgasi.py /tmp/ankamon-surum-damgasi.py
RUN python3 /tmp/ankamon-surum-damgasi.py /tmp/ankamon-surum-kaynak /opt/ankamon/surum-damgasi.json \
 && rm -rf /tmp/ankamon-surum-kaynak /tmp/ankamon-surum-damgasi.py

EXPOSE 80 443 514/tcp 514/udp 8554/tcp 8189/udp 8189/tcp
VOLUME /data

ENTRYPOINT ["/opt/ankamon/entrypoint.sh"]
