# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# Ankamon — tek konteyner. Bütün bileşenler (PostgreSQL+TimescaleDB, rsyslog, Telegraf, Grafana,
# nginx, PHP-FPM, Python worker+Ansible, MediaMTX) tek imajda; supervisord yönetir. Dışarı açık: 80/443
# (arayüz), 514 (log), 8554 + 8189 (ekran yansıtma: tahtaların RTSP okuması, tarayıcının WebRTC medyası).

# Sunucunun mimarisi (amd64/arm64): docker-compose.yml .env'deki değeri verir (install.sh yazar). Mimariye göre aşama
# seçimi için (bkz. 1d). BuildKit'in TARGETARCH'ı kullanılmaz: eski Docker/Compose ikililerinde boş geliyordu.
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
# Derleme ~1 GB yığın ister (ölçüm 2026-12-02: 768 MB sınırla geçer, 501 MB'ta "heap out of memory"). Node varsayılan sınırı
# RAM'e göre seçer: 1 GB RAM'li sunucuda ~500 MB'ta kalır. Sınır en az 1024 MB yapılır; büyük makinede varsayılan zaten büyüktür.
RUN H=$(node -e 'console.log(Math.round(require("v8").getHeapStatistics().heap_size_limit / 1048576))'); \
    if [ "$H" -lt 1024 ]; then export NODE_OPTIONS="--max-old-space-size=1024"; fi; \
    npx qx compile --target=build \
 && rm -rf compiled/build/transpiled compiled/build/db.json compiled/build/resource-db.json

# ---------------------------------------------------------------- 1b) Dosya yöneticisi (FileBrowser
# Quantum): resmi imajdan yalnız statik ikili + derlenmiş arayüz alınır (bkz. aşağıdaki COPY --from).
# Alpine/musl ile doğrudan uyumlu, bağımlılıksız bir Go ikili — ayrı bir derleme adımı gerekmez.
# Sürüm SABİT (digest ile). 2.1.3-beta: 1.5.x/2.0.x-stable'ı etkileyen güvenlik danışmalarının (symlink ile
# kapsam dışı okuma/yazma, XSS…) hepsini kapatan ilk sürüm; 2.1.x-stable çıkınca ona geçilir. 2.x imajında
# arayüz ikiliye gömülü DEĞİL: ikili çalışma dizinine göre internal/web/dist'i sunar (bkz. filemanager.sh).
FROM gtstef/filebrowser:2.1.3-beta@sha256:c91fbf4b442ba14f5d45f8687b74cf71477e36a1a8118b5d0643522dcf78f73c AS filemanager

# ---------------------------------------------------------------- 1c) Ekran yansıtma aktarıcısı (MediaMTX):
# resmi imajdan yalnız statik Go ikilisi alınır (Alpine deposunda paketi yok). Sürüm sabit tutulur.
FROM bluenviron/mediamtx:1.21.2 AS mediamtx

# ---------------------------------------------------------------- 1d) Antivirüs motoru (ClamAV, GPL-2.0-only; RAR desteği
# libclamunrar ayrı lisanslıdır: UnRAR lisansı). Resmi imajdan (imzasız "_base", sürüm digest ile sabit) çalışan dosyalar
# kendi kitaplıkları ve musl yükleyicisiyle birlikte alınır: çalışma imajının Alpine sürümünden bağımsız çalışır
# (bkz. worker/ankamon/antivirus/engine.py). Alpine deposundaki 1.4.4 bilinen açıkları taşıdığından kullanılmaz.
# ClamAV'ın Alpine (musl) imajı yalnız amd64 için yayımlanıyor; arm64 sunucuda (ör. tek kart bilgisayar) aynı sürümün resmi
# Debian (glibc) imajı kullanılır — dosya yolları aynı, yalnız yükleyici ld-linux-*.so.1 olur (engine.py ikisini de tanır).
# Hangi imajın çekileceğini sunucunun mimarisi (ANKAMON_ARCH) seçer; kullanılmayan aşama hiç indirilmez.
FROM clamav/clamav:1.5.5_base@sha256:548d1393f9623108e24867107d0efe13ff29b9bff6a2a52efe7d9541f8d10a2b AS clamav-kaynak-amd64
FROM clamav/clamav-debian:1.5.5_base@sha256:ef1f3c00021476174e1218ee50b19b5b5c958296525d5e63fc053c9381fff0da AS clamav-kaynak-arm64
FROM clamav-kaynak-${ANKAMON_ARCH} AS clamav
RUN mkdir -p /out/bin /out/lib /out/certs \
 && cp /usr/sbin/clamd /usr/bin/freshclam /out/bin/ \
 && for f in /usr/sbin/clamd /usr/bin/freshclam /usr/lib/libclamunrar.so.12 /usr/lib/libclamunrar_iface.so.12; do \
      ldd "$f" 2>/dev/null | sed -n 's/.*=> \(\/[^ ]*\) .*/\1/p'; done | sort -u | while read -r l; do cp -L "$l" /out/lib/; done \
 && cp -L /usr/lib/libclamunrar.so.12 /usr/lib/libclamunrar_iface.so.12 /out/lib/ \
 && cp -L /usr/lib/libclamunrar_iface.so.12.* /out/lib/ \
 && for l in /lib/ld-musl-*.so.1 /lib/ld-linux-*.so.1; do [ ! -e "$l" ] || cp -L "$l" /out/lib/; done \
 && ls /out/lib/ld-* >/dev/null \
 && cp /etc/clamav/certs/* /out/certs/

# Cihazlara dağıtılan motor paketi (glibc, x86_64): ClamAV'ın resmi .deb'inden yalnız clamd ve kitaplıkları. İndirilen
# paketin özeti doğrulanır; indirilemez ya da özet tutmazsa paket boş kalır (yerel tarama kapalı, merkezi tarama çalışır).
# Ankamon arm64 sunucuda derleniyorsa oradaki strip x86_64 dosyasını tanımaz: paket o zaman küçültülmeden (strip'siz) hazırlanır.
FROM alpine:3.23 AS avdevice
COPY docker/rootfs/certs/meb-ca.crt /tmp/meb-ca.crt
RUN cat /tmp/meb-ca.crt >> /etc/ssl/certs/ca-certificates.crt \
 && sed -i 's|https://|http://|' /etc/apk/repositories \
 && apk add --no-cache curl binutils tar
RUN V=1.5.5; SUM=fff17fb1f8917d1ea1308c9736dabe376077458aba000a5dadcce7193a8c538c; \
    mkdir -p /out /w/p/lib /w/p/certs && cd /w; \
    if curl -fsSL --retry 3 --retry-delay 5 -o c.deb https://github.com/Cisco-Talos/clamav/releases/download/clamav-$V/clamav-$V.linux.x86_64.deb \
       && echo "$SUM  c.deb" | sha256sum -c - \
       && ar x c.deb && mkdir x && tar xf data.tar.* -C x; \
    then cp x/usr/local/sbin/clamd p/ && cp -a x/usr/local/lib/libclam*.so* p/lib/ && cp x/usr/local/etc/certs/* p/certs/ \
      && if [ "$(uname -m)" = x86_64 ]; then strip p/clamd && find p/lib -type f -name '*.so.*' -exec strip --strip-unneeded {} +; fi \
      && printf 'ClamAV %s — GPL-2.0-only, https://www.clamav.net (kaynak: https://github.com/Cisco-Talos/clamav).\nlibclamunrar: UnRAR lisansı (RAR arşivlerini açmak için serbest; RAR sıkıştırmasını yeniden üretmek yasak).\n' "$V" > p/LISANS.txt \
      && tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -czf /out/device-bundle.tar.gz -C p . \
      && printf '{"version":"%s","sha256":"%s","size":%s,"arch":"x86_64"}\n' "$V" "$(sha256sum /out/device-bundle.tar.gz | cut -d' ' -f1)" "$(stat -c %s /out/device-bundle.tar.gz)" > /out/device-bundle.json; \
    else echo "UYARI: ClamAV cihaz paketi hazırlanamadı; yerel tarama kapalı kalacak." >&2; echo '{}' > /out/device-bundle.json; fi

# ---------------------------------------------------------------- 1e) LLMNR yanıtlayıcısı (llmnrd v0.7, GPL-2.0, ayrı program):
# kaynak sürümün commit'iyle indirilir, özeti doğrulanır. İndirilemezse imaj onsuz derlenir (Windows bilgisayarlar adı yalnız
# mDNS/NetBIOS ile bulur — bkz. docker/rootfs/services/llmnr-yanitlayici.sh).
FROM alpine:3.23 AS llmnr
COPY docker/rootfs/certs/meb-ca.crt /tmp/meb-ca.crt
RUN cat /tmp/meb-ca.crt >> /etc/ssl/certs/ca-certificates.crt \
 && sed -i 's|https://|http://|' /etc/apk/repositories \
 && apk add --no-cache curl gcc make musl-dev linux-headers
RUN C=4ac22863fcb053fa416ec9c65eb40a03a316ef14; SUM=ea8c7aee5a8498b1d749c4fc3befaa0b345b8044f5ae708283cb95ac757320dd; \
    mkdir -p /out /w && cd /w; \
    if curl -fsSL --retry 3 --retry-delay 5 -o s.tgz https://github.com/tklauser/llmnrd/archive/$C.tar.gz \
       && echo "$SUM  s.tgz" | sha256sum -c - && tar xzf s.tgz --strip-components=1 && make CFLAGS=-O2 llmnrd; \
    then cp llmnrd COPYING /out/; else echo "UYARI: llmnrd hazırlanamadı; LLMNR yanıtlayıcısı kapalı kalacak." >&2; fi

# ---------------------------------------------------------------- 1f) Windows OpenSSH kurulum paketi (opensshwin):
# Windows istemcilerine sunulan OpenSSH kurulum paketi (PowerShell/Win32-OpenSSH, resmi sürüm). Yavaş ağda Windows'un
# kendi "OpenSSH.Server" özelliğini Windows Update'ten indirmesi çok uzun sürdüğünden, katılım betiği bu yerel kopyayı
# Ankamon'dan (LAN, hızlı) çeker. İndirilen paketin özeti doğrulanır; indirilemez ya da özet tutmazsa paket boş kalır
# (katılım betiği Windows Update'e düşer). Paket OpenSSH/BSD lisanslı, yeniden dağıtımı serbesttir.
FROM alpine:3.23 AS opensshwin
COPY docker/rootfs/certs/meb-ca.crt /tmp/meb-ca.crt
RUN cat /tmp/meb-ca.crt >> /etc/ssl/certs/ca-certificates.crt \
 && sed -i 's|https://|http://|' /etc/apk/repositories \
 && apk add --no-cache curl
RUN V=10.4.0.0p1-Preview; SUM=b67ff8becd203502190ec42ac7787c24c2cd3325ed7700485fe7a1c83d2a7957; \
    mkdir -p /out; cd /tmp; \
    if curl -fsSL --retry 3 --retry-delay 5 -o oss.zip https://github.com/PowerShell/Win32-OpenSSH/releases/download/$V/OpenSSH-Win64.zip \
       && echo "$SUM  oss.zip" | sha256sum -c -; \
    then cp oss.zip /out/OpenSSH-Win64.zip \
      && printf 'Win32-OpenSSH %s — OpenSSH/BSD lisansı, https://github.com/PowerShell/Win32-OpenSSH (yeniden dağıtımı serbest).\n' "$V" > /out/LISANS.txt \
      && printf '{"version":"%s","sha256":"%s","size":%s}\n' "$V" "$SUM" "$(stat -c %s /out/OpenSSH-Win64.zip)" > /out/openssh-win.json; \
    else echo "UYARI: Windows OpenSSH paketi hazırlanamadı; katılımda Windows Update kullanılacak." >&2; echo '{}' > /out/openssh-win.json; fi

# ---------------------------------------------------------------- 2) Çalışma imajı
FROM timescale/timescaledb:2.31.0-pg17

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
      php84-ctype php84-mbstring php84-tokenizer php84-openssl php84-phar php84-curl php84-simplexml \
      grafana telegraf \
      rsyslog rsyslog-pgsql rsyslog-mmutf8fix \
      python3 py3-psycopg py3-yaml ansible-core openssh-client sshpass fping iproute2-ss \
      py3-pip py3-tornado py3-paramiko \
      sshfs openssl \
      arp-scan nmap nmap-nselibs nmap-scripts samba-client \
 && pip install --no-deps --break-system-packages --no-cache-dir webssh \
 && ln -sf /usr/bin/php84 /usr/bin/php \
 && cp /usr/share/zoneinfo/Europe/Istanbul /etc/localtime \
 && rm -f /etc/nginx/http.d/default.conf

# Ekran önizlemesinin paylaşımı: salt izlemede tahta başına tek VNC bağlantısı, Ankamon'da x11vnc -reflect
# ile bütün izleyicilere çoğaltılır (bkz. worker/ankamon/screen/shared_feed.py). Ayrı katman: üstteki büyük
# katmanın önbelleği bozulmasın.
RUN apk add --no-cache x11vnc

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
COPY docker/rootfs/webssh-hook.py /usr/lib/python3.12/site-packages/webssh/ankamon_hook.py
COPY docker/rootfs/webssh-hook-patch.py /tmp/webssh-hook-patch.py
RUN python3 /tmp/webssh-hook-patch.py && rm /tmp/webssh-hook-patch.py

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

# Antivirüs: merkezi motor (kendi kitaplıklarıyla) ve cihaz paketi. "ankamonav": motorun yetkisiz hesabı.
COPY --from=clamav /out /opt/ankamon/antivirus/central
COPY --from=avdevice /out /opt/ankamon/antivirus/device
RUN adduser -S -D -H -h /nonexistent -s /sbin/nologin ankamonav

# Windows katılımı için tamponlanan OpenSSH kurulum paketi (yavaş ağda Windows Update yerine LAN'dan;
# bkz. opensshwin stage, nginx /ankamon-openssh-win64.zip, backend Api/EnrollApi.php sshZipSha).
COPY --from=opensshwin /out /opt/ankamon/openssh

# Yapılandırmalar
COPY docker/rootfs/nginx-default.conf /etc/nginx/http.d/default.conf
COPY docker/rootfs/nginx-filemanager-proxy.conf /etc/nginx/filemanager-proxy.conf
COPY docker/rootfs/nginx-devproxy.conf /etc/nginx/devproxy.conf.in
COPY docker/rootfs/multishell /var/www/multishell
COPY docker/rootfs/screen /var/www/screen
# Tahtaya özel SSH parolası: sshpass çağrılarının önüne geçen süzgeç (bkz. worker executor/board_password.py).
COPY --chmod=755 docker/rootfs/ankamon-sshpass.sh /usr/local/bin/sshpass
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
# Eklentilerin sunucu/worker kısımları (backend/, worker/); yoksa yalnız ext/README.md gelir.
COPY ext /opt/ankamon/ext
COPY --from=frontend /out/manuf.gz /opt/ankamon/worker/ankamon/netscan/manuf.gz
COPY db /opt/ankamon/db
COPY docker/backup /opt/ankamon/backup
COPY --from=frontend /src/compiled/build /var/www/ankamon

RUN chmod +x /opt/ankamon/entrypoint.sh /opt/ankamon/services/*.sh \
 && ln -sf /opt/ankamon/supervisord.conf /etc/supervisord.conf

# Sistem ▸ Yazılımlar: bileşen sürümleri imaj üretilirken bir kez toplanır (bkz. docker/rootfs/software-versions.py).
COPY --from=frontend /out/frontend-versions.json /opt/ankamon/frontend-versions.json
COPY docker/rootfs/software-versions.py /tmp/software-versions.py
RUN python3 /tmp/software-versions.py && rm /tmp/software-versions.py

# Üst çubuktaki sürüm/derleme bilgisi (bkz. docker/rootfs/ankamon-surum-damgasi.py). Köşeli joker: .git yoksa
# (kaynak arşivi) ya da dosyaysa (worktree) derleme kırılmaz; Dockerfile eşleşmeyen COPY olmasın diye kaynakta.
COPY Dockerfile frontend/Manifest.json .gi[t]/HEA[D] .gi[t]/packed-ref[s] .gi[t]/refs/head[s] /tmp/ankamon-surum-kaynak/
COPY docker/rootfs/ankamon-surum-damgasi.py /tmp/ankamon-surum-damgasi.py
RUN python3 /tmp/ankamon-surum-damgasi.py /tmp/ankamon-surum-kaynak /opt/ankamon/surum-damgasi.json \
 && rm -rf /tmp/ankamon-surum-kaynak /tmp/ankamon-surum-damgasi.py

EXPOSE 80 443 514/tcp 514/udp 8554/tcp 8189/udp 8189/tcp
VOLUME /data

ENTRYPOINT ["/opt/ankamon/entrypoint.sh"]
