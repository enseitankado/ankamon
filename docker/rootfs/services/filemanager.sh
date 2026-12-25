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

# Dosya yöneticisi (FileBrowser Quantum): cihazların (sshfs ile bağlanan, bkz. filemanager-bridge.sh)
# kök dizin ağacını sunar. Yalnız 127.0.0.1:8893 dinler; nginx /filemanager/ ile oturum + "filemanager"
# yetkisiyle vekiller ve sabit bir X-Auth-User başlığı geçirir — kimlik/yetki zaten nginx'te denetlendi,
# bu uygulamanın kendi oturum açma ekranına hiç gerek yok (proxy kimlik doğrulaması, ilk istekte
# kullanıcıyı kendiliğinden oluşturur). Veritabanı (tek paylaşılan "ankamon" hesabının tema/dil gibi
# tercihlerini tutar — kullanıcı isteği: bunlar container yeniden oluşturulsa da HATIRLANMALI) /data
# altında kalıcıdır (bkz. /data/postgres, /data/grafana ile aynı yerleşim); önbellek (cacheDir) ise
# sadece performans için, kaybı önemsiz olduğundan /run altında (ephemeral, disk tasarrufu) kalır.
set -eu

APP=/run/ankamon/filemanager-app
DATA=/data/filemanager
THEMES=/opt/ankamon/filemanager/themes
mkdir -p "$APP" "$APP/cache" "$DATA" /run/ankamon/filemanager
# İkili, göreli yoldan (ör. "tmp/") yazdığı şeyleri çalışma dizinine göre konumlandırıyor; konteyner
# imajının kendi dizinini (/opt) kirletmesin diye çalışma dizini de /run altında olsun. Arayüzü de
# çalışma dizinindeki internal/web/dist'ten sunar (2.x imajında ikiliye gömülü değil).
mkdir -p "$APP/internal/web"
ln -sfn /opt/ankamon/filemanager/dist "$APP/internal/web/dist"
ln -sf /opt/ankamon/filemanager/filebrowser "$APP/filebrowser"
rm -f "$APP/http"
# 1.5.x'in BoltDB'si (database.db) 2.x'te SQLite'a bir kez aktarılır: kullanıcılar, tema/koyu kip
# tercihleri. migrateFrom yalnız SQLite henüz yokken verilir (yoksa dosya yokken açılış hata verir);
# eski dosya olduğu gibi kalır.
MIGRATE=
if [ ! -s "$DATA/filebrowser.sqlite" ] && [ -s "$DATA/database.db" ]; then
    MIGRATE="    migrateFrom: \"$DATA/database.db\""
fi
cat > "$APP/config.yaml" <<YAML
http:
  port: 8893
  listen: "127.0.0.1"
  baseURL: "/filemanager"
  # Yalnız nginx'ten gelir (127.0.0.1); istemci adresi nginx'in X-Real-IP/X-Forwarded-For'undan alınır.
  # 2.1.0-stable'dan beri başlıklar yalnız trustedProxies'teki eşten gelirse dikkate alınır (boşsa yok sayılır,
  # etkinlik kaydı ve hatalı giriş sınırı herkesi 127.0.0.1 görür). nginx ve yazma köprüsü (8894) 127.0.0.1'den bağlanır.
  trustProxyHeaders: true
  trustedProxies: ["127.0.0.1"]
  # Kullanılmıyor; açık kalsa /filemanager/dav/ nginx üzerinden erişilebilir olurdu.
  disableWebDAV: true
server:
  # Açılışta/periyodik GitHub sorgusu (okul ağındaki filtre HTTPS'i keser); sürümü imaj belirler.
  disableUpdateCheck: true
  numImageProcessors: 1
  sources:
    - path: "/run/ankamon/filemanager"
      name: "cihazlar"
      config:
        private: true
        defaultPermissions:
          view: true
          download: true
          modify: true
          create: true
          delete: true
  cacheDir: "$APP/cache"
  cacheDirCleanup: true
  database:
    path: "$DATA/filebrowser.sqlite"
$MIGRATE
frontend:
  disableDefaultLinks: true
  disablePWAInstall: true
  styling:
    customCSS: "/opt/ankamon/filemanager/ankamon.css"
    # ankamon Ayarlar'daki temaların karşılıkları (bkz. docker/rootfs/filemanager/themes/*.css —
    # renkler o temaların qooxdoo paletinden). Seçim: dosya yöneticisi → Ayarlar → Profil → Tema;
    # tercih /data/filemanager veritabanında kalıcı. "default" anahtarı, hiç seçim yapılmamışken
    # kullanılan temadır (ankamon'un varsayılanı "Açık (Mavi)"). Koyu temalar FileBrowser'ın kendi koyu
    # kipiyle (kenar çubuğundaki ay simgesi) birlikte kullanılmalı: FileBrowser açık kipte pek çok bileşende
    # sabit beyaz zemin kullanıyor; bunları sürüme bağlı seçicilerle zorlamak güncellemede kırılırdı.
    customThemes:
      default: { description: "Açık (Mavi)", css: "$THEMES/blue-light.css" }
      blue-dark: { description: "Koyu (Mavi) — koyu kiple kullanın", css: "$THEMES/blue-dark.css" }
      green-light: { description: "Açık (Yeşil)", css: "$THEMES/green-light.css" }
      purple-dark: { description: "Koyu (Mor) — koyu kiple kullanın", css: "$THEMES/purple-dark.css" }
      qx-classic: { description: "Classic (qooxdoo)", css: "$THEMES/qx-classic.css" }
      qx-modern: { description: "Modern (qooxdoo)", css: "$THEMES/qx-modern.css" }
      qx-simple: { description: "Simple (qooxdoo)", css: "$THEMES/qx-simple.css" }
      qx-indigo: { description: "Indigo (qooxdoo)", css: "$THEMES/qx-indigo.css" }
      qx-indigo-dark: { description: "Indigo Koyu (qooxdoo) — koyu kiple kullanın", css: "$THEMES/qx-indigo-dark.css" }
      qx-tangible-light: { description: "Tangible Açık (qooxdoo)", css: "$THEMES/qx-tangible-light.css" }
      qx-tangible-dark: { description: "Tangible Koyu (qooxdoo) — koyu kiple kullanın", css: "$THEMES/qx-tangible-dark.css" }
      fluent-light: { description: "Fluent Açık (Windows 11)", css: "$THEMES/fluent-light.css" }
      fluent-dark: { description: "Fluent Koyu (Windows 11) — koyu kiple kullanın", css: "$THEMES/fluent-dark.css" }
      silverblue: { description: "Gümüş Mavi (Windows 7 tarzı)", css: "$THEMES/silverblue.css" }
      graydient: { description: "Graydient (gri degrade)", css: "$THEMES/graydient.css" }
      darktheme: { description: "Dark (koyu degrade) — koyu kiple kullanın", css: "$THEMES/darktheme.css" }
      bernstein: { description: "Bernstein (koyu amber) — koyu kiple kullanın", css: "$THEMES/bernstein.css" }
      macos-light: { description: "macOS Açık", css: "$THEMES/macos-light.css" }
      ankamon-taze: { description: "Ankamon Taze", css: "$THEMES/macos-light.css" }
      ankamon-1: { description: "Ankamon 1", css: "$THEMES/macos-light.css" }
      ankamon-2: { description: "Ankamon 2 — koyu kiple kullanın", css: "$THEMES/macos-dark.css" }
      ankamon-3: { description: "Ankamon 3", css: "$THEMES/macos-light.css" }
      ankamon-4: { description: "Ankamon 4", css: "$THEMES/macos-light.css" }
      ankamon-5: { description: "Ankamon 5", css: "$THEMES/macos-light.css" }
      ankamon-6: { description: "Ankamon 6", css: "$THEMES/macos-light.css" }
      ankamon-7: { description: "Ankamon 7", css: "$THEMES/macos-light.css" }
      ankamon-8: { description: "Ankamon 8 — koyu kiple kullanın", css: "$THEMES/macos-dark.css" }
      ankamon-9: { description: "Ankamon 9", css: "$THEMES/macos-light.css" }
      ankamon-10: { description: "Ankamon 10", css: "$THEMES/macos-light.css" }
      ankamon-11: { description: "Ankamon 11 — koyu kiple kullanın", css: "$THEMES/macos-dark.css" }
      ankamon-12: { description: "Ankamon 12 — koyu kiple kullanın", css: "$THEMES/macos-dark.css" }
      ankamon-13: { description: "Ankamon 13", css: "$THEMES/macos-light.css" }
      ankamon-14: { description: "Ankamon 14", css: "$THEMES/macos-light.css" }
      ankamon-15: { description: "Ankamon 15 — koyu kiple kullanın", css: "$THEMES/macos-dark.css" }
      ankamon-16: { description: "Ankamon 16", css: "$THEMES/macos-light.css" }
      ankamon-17: { description: "Ankamon 17", css: "$THEMES/macos-light.css" }
      ankamon-18: { description: "Ankamon 18", css: "$THEMES/macos-light.css" }
      macos-dark: { description: "macOS Koyu — koyu kiple kullanın", css: "$THEMES/macos-dark.css" }
      gnome-light: { description: "GNOME Açık (Linux)", css: "$THEMES/gnome-light.css" }
      gnome-dark: { description: "GNOME Koyu (Linux) — koyu kiple kullanın", css: "$THEMES/gnome-dark.css" }
      ubuntu: { description: "Ubuntu (Yaru, Linux)", css: "$THEMES/ubuntu.css" }
      filebrowser: { description: "FileBrowser (özgün)", css: "$THEMES/filebrowser.css" }
auth:
  methods:
    password:
      enabled: false
      # 2.x açılışta bu adla yönetici hesabı açar; varsayılan "admin" proxy başlığıyla (X-Auth-User: admin)
      # "admin" adlı bir Ankamon kullanıcısına FileBrowser yöneticiliği verirdi. Hem bu ad hem eski "admin"
      # Ankamon tarafında dosya yöneticisine kapalıdır (bkz. backend AuthApi::filemanager). Eski yeri
      # auth.adminUsername 2.1.0-stable'da kullanımdan kalktı (uyarı basar).
      adminUsername: "ankamon-fb-admin"
    proxy:
      enabled: true
      header: "X-Auth-User"
userDefaults:
  # FileBrowser'ın kendi varsayılanı koyu tema (darkMode: true); sayfa her açılışta önce bu varsayılanla
  # çizildiğinden kullanıcının açık mod tercihi "hatırlanmıyor" gibi görünüyordu. ankamon açık temalı.
  ui:
    darkMode: false
    # Yeni oluşturulan (ilk kez açılan) hesap ankamon'un varsayılan temasıyla başlasın (customThemes.default).
    customTheme: "default"
    # Ankamon'un dili (kullanıcı isteği 2026-12-21; FileBrowser'ın varsayılanı İngilizce). Var olan hesaplar açılışta
    # Ankamon arayüzünün diline eşitlenir (filemanager-open/index.html syncTheme).
    locale: "tr"
  # Dosya izinleri (görme/indirme/değiştirme…) 2.x'te kaynak başına: yukarıda defaultPermissions.
  account:
    permissions:
      api: true
      admin: false
      share: false
      realtime: false
    disableUpdateNotifications: true
YAML

cd "$APP"
exec ./filebrowser -c "$APP/config.yaml"
