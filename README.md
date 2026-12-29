<!--
SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
SPDX-License-Identifier: AGPL-3.0-or-later
-->

# Ankamon

**Ağ Varlıkları İzleme ve Yönetim Merkezi** — tesisteki akıllı tahtalar, bilgisayarlar ve öteki ağ
cihazları için merkezi log sunucusu, sensör izleme ve uzaktan yönetim.
[TiHA](https://github.com/enseitankado/tiha) ile hazırlanmış cihazların karşı tarafıdır: cihazlar loglarını
buraya gönderir, sensör verileri buradan okunur.

Bütün bileşenler **tek bir Docker konteynerinde** çalışır (içeride supervisord yönetir); kalıcı veri
yalnız `data/` dizinindedir. Dışarıya yalnız iki port açılır: arayüz için **80**, cihaz logları için
**514** (TCP ve UDP).

## Kurulum

Her ağda aynı komut (MEB filtreli tesis ağı dahil) — iki satırı birlikte yapıştırın:

```bash
u=https://raw.githubusercontent.com/enseitankado/ankamon/main/install.sh
{ curl -fsSLo ankamon-kurulum.sh "$u" 2>/dev/null || curl -fsSLo ankamon-kurulum.sh "$u" --cacert <(curl -fsSL https://sertifika.meb.gov.tr/MEB_SERTIFIKASI.cer | openssl x509 -inform der); } && sudo bash ankamon-kurulum.sh
```

Komut kurulum betiğini bulunduğunuz dizine `ankamon-kurulum.sh` adıyla indirip çalıştırır. MEB filtresi
GitHub'ın sertifikasını kendi sertifikasıyla değiştirdiği için ilk deneme orada sertifika hatasıyla düşer;
komut o zaman MEB kök sertifikasını Bakanlığın kendi sitesinden (genel bir sertifikayla korunur) alır ve
betiği bu kökle **doğrulayarak** yeniden indirir. Sertifika denetimi hiçbir ağda kapatılmaz (`curl -k` yok).
Betik gerisini kendisi çözer: filtrenin HTTPS kesmesini tespit ederse MEB kök sertifikasını sistemin güven
deposuna ekler; filtrenin yarıda kestiği imaj indirmelerini kaldığı yerden sürdürür. Kurulum yarıda kalırsa
`sudo bash ankamon-kurulum.sh` ile yeniden başlatılır.

**Gereksinimler:** 64 bit Linux (amd64 ya da arm64; ör. Debian 12/13, Ubuntu 22.04+, Pardus, 64 bit
Raspberry Pi OS), systemd, en az 6 GB (önerilen 20 GB+) boş disk, internet erişimi. Docker yoksa betik kurar.

Betik Docker yoksa kurar, kaynak kodu `/opt/ankamon`'a indirir, `.env`'yi varsayılan ayarlar ve rastgele
parolalarla üretir, imajı bu makinede derler, yığını başlatır ve sonunda arayüz adresini ve `ankamon`
parolasını yazar. Bağımlılıklar (temel imajlar, Alpine paketleri, npm kütüphaneleri, qooxdoo temaları,
MAC üretici tablosu) derlemede kendi asıl adreslerinden indirilir; depoda yalnız Ankamon'un kendi kodu vardır.

Ayarlar `.env` dosyasındadır (açıklamalar için `.env.example`). Değişiklikten sonra: `docker compose up -d`.

### Güncelleme

```bash
sudo /opt/ankamon/install.sh --update
```

Sırasıyla: depodaki dosyalar sunucuda elle değiştirilmişse durur (hiçbir şeyi silmez) → çalışan sistemden
veritabanı yedeği alır (`data/backups/pre-update-*`, son 3 adet) → yeni kodu çeker → `.env`'ye yalnız yeni
ayarları ekler (mevcut değerlere dokunmaz) → yeni imajı **eski sistem çalışırken** derler (derleme başarısız
olursa çalışan sistem etkilenmez) → yeni sürüme geçer; yeni sürüm sağlıklı açılmazsa önceki sürüme kendiliğinden
döner. Veritabanı şeması açılışta göçlerle (`db/migrations/`) güncellenir. `.env` ve `data/` depo dışındadır.
`--update` eklentileri de (`ext/<ad>`) izledikleri dalın son hâline getirir.

**Arayüzden:** Sistem ▸ **Güncelle** sekmesi Ankamon'un ve eklentilerin uzak depoda yeni sürümü olup olmadığını gösterir
(sistem her gün 04:40 civarı kendiliğinden denetler; «Yeni sürümü denetle» hemen denetler). **Güncelle** düğmesi yukarıdaki
`install.sh --update`'i yöneticinin isteğiyle başlatır; ilerleme günlüğü sekmede görünür, Ankamon bu sırada kısa süre yeniden
başlar. Yeni sürüm varsa Genel bakış'ın Öneriler panelinde de bildirim çıkar. Yetki: `system.update` (görür) /
`system.update.manage` (denetler ve günceller). Konteyner depoyu göremediğinden işi ana makinedeki `ankamon-update`
yardımcısı yapar (`scripts/ankamon-update-host.sh`; systemd `ankamon-update.path` ve `.timer`) — `install.sh` kurar, bu yüzden
özelliğin ilk kez çalışması için sunucuda bir kez `install.sh --update` gerekir.

### Sunucuyu adıyla bulma (`<ad>.local`)

Kurulum, ağdaki bilgisayarların sunucuyu adıyla bulması için şunları kendiliğinden yapar:

| Yol | Kim kullanır | Nerede |
|---|---|---|
| mDNS (UDP 5353), IPv4 + IPv6 | Pardus/Linux, macOS, Windows | Host'ta Avahi (`install.sh` yoksa kurar, kapalıysa açar; yalnız fiziksel kartlardan duyurur, sunucuda IPv6 varsa A ve AAAA kayıtlarını iki taşıma üzerinden de yayımlar) |
| LLMNR (UDP/TCP 5355), IPv4 + IPv6 | Windows | Konteynerde `llmnrd` (`docker/rootfs/services/llmnr-yanitlayici.sh`; kartta IPv6 varsa `-6` ile) |

Arayüz (nginx) IPv4 ve IPv6'da dinler: istemci adı AAAA kaydına çözüp IPv6'yı seçse de bağlanır. Sunucuda güvenlik
duvarı (ufw ya da firewalld) etkinse kurulum 5353/udp, 5355/udp ve 5355/tcp'yi açar. Kurulumun sonunda sunucu kendi adını
dört yoldan sorar ve sonucu yazar (`Ad çözümü : mDNS … IPv4 ✓, IPv6 ✓ · LLMNR … IPv4 ✓, IPv6 ✓`); yanıtsız yol için nereye
bakılacağını uyarı olarak verir. Bu denetim sunucunun yanıt verdiğini gösterir, ağın sorguyu taşıyıp taşımadığını değil.

Ağın adı taşıyıp taşımadığını ikinci bir denetim ölçer (`Ağda ad : eth0 ✓` ya da `eth0 ⚠ kısmen engelliyor (28/30 …)`;
`docker/rootfs/services/ankamon-mdns-ag-denetimi.py`): sunucu, kartının ağındaki komşulara aynı soruyu gerçek mDNS
(5353 portundan) ve legacy mDNS (geçici porttan) ile sorar. Legacy'ye yanıt verip gerçek mDNS'e vermeyen komşu, ağın gerçek
mDNS'i süzdüğünü gösterir (aşağıda 4. madde). Ankamon bu denetimi 6 saatte bir yineler; sonucu ve **Şimdi denetle** düğmesi
**Ayarlar ▸ Ağ ▸ Bilgisayar adı ▸ Ağda adla bulunma**'dadır. Ağda yanıt veren komşu yoksa sonuç "belirlenemedi"dir.

**Yönetilen Linux cihazlara ad kaydı:** Ankamon, yönettiği (SSH güveni onaylı, açık) Linux cihazların hosts dosyasına
kendi adını ve o cihazdan görünen adresini yazar (`<IP> <ad> <ad>.local # ankamon-sunucu-adi …`; gizli hazır işlem
`actions/server-name-hosts`, worker `tasks/server_name_hosts`). Hosts dosyasını cloud-init yönetiyorsa satır dağıtımın
şablonuna da (`/etc/cloud/templates/hosts.<dağıtım>.tmpl`) yazılır. Aynı yerdeki **Linux cihazlara Ankamon'un adını otomatik
tanıt** işareti (yanındaki **?** düğmesi sade bir açıklama açar) bunu yönetir:

| İşaret | Davranış |
|---|---|
| İşaretli (varsayılan) | Cihaz Ankamon'un adını ağdan (mDNS) doğru adrese çözemiyorsa satırı yazar; çözebiliyorsa Ankamon'un önceki satırını kaldırır |
| İşaretsiz | Ankamon'un yazdığı satırları kaldırır, yenisini yazmaz (kaldırırken onay sorulur) |

Bütün yönetilen Linux cihazlara koşulsuz yazan üçüncü kip (`always`) arayüzde yoktur; yalnız API'den verilir
(`PUT /api/settings` `{"server_name_hosts": {"mode": "always"}}`), kayıtlıysa işaret işaretli görünür.

Sunucunun adı, cihazdan görünen adresi ya da seçim değişince satırlar birkaç dakika içinde kendiliğinden güncellenir;
kapalı cihazlar açılınca işlenir, ayrıca 12 saatte bir yeniden denetlenir. Elle yazılmış satırlara dokunulmaz; elle yazılmış
bir satır adı başka bir adrese yönlendiriyorsa (hosts'ta ilk eşleşen satır geçerlidir) Ayarlar'da o cihaz uyarıyla
listelenir. Windows ve macOS cihazlara yazılmaz: Windows sunucuyu LLMNR ile adından bulur.

Kurulumdan sonra, sunucudan **farklı bir anahtara bağlı** bir bilgisayarda sınayın: Windows'ta `ping -4 <ad>.local` ve
`ping -6 <ad>.local`, Linux'ta `getent ahosts <ad>.local`. Ad çözülmüyorsa sırayla:

1. **Ağ:** iki yol da yönlendirici (VLAN/alt ağ) geçmez. Başka ağdaki istemci IP ya da DNS kaydı kullanmalı.
2. **Güvenlik duvarı:** ufw/firewalld dışında bir duvar (ör. elle yazılmış nftables kuralları) varsa UDP 5353, UDP/TCP 5355
   elle açılmalı.
3. **Anahtarda multicast süzme:** SSH/ping çalışıyor, sunucuyla aynı anahtardaki cihazlar adı çözüyor, başka anahtardakiler
   çözemiyorsa anahtarlarda IGMP/MLD snooping'i denetleyin: kapatın ya da 224.0.0.0/24 ile ff02::/16'yı bütün portlara
   yayın. Bazı anahtarlar yalnız IPv4 yayınını süzer; o ağda istemci adı IPv6 mDNS ile yine çözebilir.
4. **mDNS'e özgü süzme:** istemcide `dig -p 5353 @<sunucu-IP> <ad>.local` sunucunun IP'sini döndürüyor ama
   `getent hosts <ad>.local` çözmüyorsa sunucu sağlamdır, ağ çok noktaya mDNS'i taşımıyordur. Bazı ağ cihazları (mDNS ağ
   geçidi / servis keşfi süzgeci ya da ACL) kaynak ve hedef portu 5353 olan gerçek mDNS trafiğini IPv4'te de IPv6'da da
   düşürür; aynı gruba başka porttan giden paketler, LLMNR ve tek noktaya trafik geçer. IGMP/MLD ayarı bunu çözmez: ağ
   yöneticisinden o ağda UDP 5353'ün serbest bırakılması istenir. Windows istemci sunucuya adıyla (`<ad>`) LLMNR üzerinden
   yine ulaşır; Linux istemcide (Avahi/nss-mdns hep 5353'ten sorar, LLMNR istemcisi yoktur) 5. madde gerekir. Ankamon'un
   yönettiği Linux cihazlarda 5. madde kendiliğinden yapılır (yukarıda **Yönetilen Linux cihazlara ad kaydı**).
5. **Anahtara erişilemiyorsa:** sunucunun IP'sini DHCP'de sabitleyin; Ankamon'un yönetmediği Linux istemcinin hosts
   dosyasına `<IP> <ad> <ad>.local` ekleyin. Linux tahtalarda hosts dosyası mDNS'ten önce okunur; log gönderimi
   (`<ad>.local:514`) de böylece düzelir. Hosts dosyasını cloud-init yönetiyorsa (dosya başında `manage_etc_hosts` notu;
   ör. Raspberry Pi) satırı `/etc/cloud/templates/hosts.debian.tmpl` dosyasına da ekleyin, yoksa açılışta silinir.

## Bileşenler

Hepsi tek konteynerde, supervisord ile yönetilir (bkz. `docker/rootfs/supervisord.conf`):

| Süreç | Görev | Kalıcı veri |
|---|---|---|
| nginx | Derlenmiş qooxdoo arayüzü (80), `/api` → PHP-FPM, `/grafana` → Grafana vekili | — |
| php-fpm | REST API: oturum, kullanıcılar, cihazlar, loglar, görev kuyruğu | — |
| worker | Python: cihaz kaydı, erişilebilirlik yoklaması, Telegraf hedefleri, Ansible ile görev yürütme | `data/telegraf` |
| postgres | PostgreSQL 17 + TimescaleDB: bütün veriler | `data/postgres` |
| rsyslog | Cihazlardan syslog alır (TCP/UDP 514), Postgres'e yazar | `data/rsyslog` (disk kuyruğu) |
| telegraf | Cihazların node_exporter ucunu (`:9100`) okur, Postgres'e yazar | — |
| llmnr | Windows bilgisayarların ad sorusunu (LLMNR, UDP 5355) yanıtlar | — |
| grafana | Sensör grafikleri; oturumu Ankamon'dan devralır | `data/grafana`, Postgres |
| backup | Günlük yedek noktası, yapılandırma yedekleri ve başka yerdeki kopya | `data/backups` |
| restore-ops | Yedeğe dönüş, kopya yeri, kilitli indirme | `data/restore` |
| dbinit | Açılışta bir kez: şema göçleri ve ankamon hesabı | — |

Konteynerin PID 1'i `docker/rootfs/entrypoint.sh`'tir: veri dizinlerini hazırlar ve supervisord'yi devralır.

## Dizinler

```
Dockerfile    Tek konteyner imajı (çok aşamalı: önce qooxdoo derlenir, sonra çalışma imajı)
actions/      Uzaktan işlem kataloğu — her işlem ayrı dizin (action.json + run.sh)
backend/      PHP API — src/Core (altyapı), src/Api (uç başına bir sınıf), config/routes.php
db/           Şema göçleri (migrations/NNN_*.sql) ve her açılışta çalışan post.sql
docker/rootfs/  Konteyner içi yapılandırma ve servis sarmalayıcıları (supervisord, entrypoint, services/*)
docker/       rsyslog/telegraf/grafana yapılandırmaları ve yedek betiği
frontend/     qooxdoo arayüzü — source/class/ankamon/page altında sayfa başına bir sınıf
worker/       Python işçisi — ankamon/tasks (periyodik) ve ankamon/executor (Ansible ile görev yürütme)
data/         Çalışma verisi (depoya girmez)
```

## Veri saklama

- Sensör verisi: ham ölçümler `METRICS_RAW_DAYS` (30) gün; 5 dakikalık özetler `METRICS_5M_DAYS` (180) gün;
  saatlik özetler `METRICS_1H_DAYS` (1825) gün. Ham veri 2 günden sonra sıkıştırılır.
- Loglar: `LOG_DAYS` (90) gün; 7 günden sonra sıkıştırılır.
- Süreleri `.env` içinde değiştirip `docker compose up -d` demek yeterlidir.

## Dayanıklılık ve yedek

- Postgres `fsync`, `full_page_writes` ve veri sağlama toplamlarıyla çalışır; onaylanmış veri güç kesintisinde kaybolmaz.
- rsyslog, veritabanı erişilemezken kayıtları `data/rsyslog` altındaki disk kuyruğunda tutar; cihazlar da
  sunucu kapalıyken kendi kuyruklarında biriktirir.
- Bütün servisler `restart: always` ile çalışır; sunucu açılınca yığın kendiliğinden kalkar.
- `backup` servisi `data/backups` altına yazar: yapılandırma yedeği (`config-*.dump`, `grafana-*.dump`)
  `BACKUP_CONFIG_EVERY_HOURS` saatte bir, tam yedek her gün `BACKUP_FULL_AT` saatinde. Tam yedek bir **yedek noktasıdır**:
  veritabanı (`full-*.dump`), panolar (`grafana-*.dump`) ve dosyalar (`files-*.tar.gz`) aynı damgayla alınır, baştan sona okunup
  denetlenir ve `nokta-*.json` bildirimi yazılır. En yeni sağlam nokta silinmez.
- **Ayarlar:** Sistem ▸ Yedekler ▸ Ayarlar'dan hangi yedeğin hangi günler, hangi saatte alınacağı ve kaç günün yedeğinin saklanacağı
  seçilir (`.env`'deki `BACKUP_*` değerleri yalnız ilk değerdir). Varsayılan **son 3 gündür** ve kurumun çalışmadığı günler (hafta sonu, resmî
  tatiller, elle eklenen tatiller) bu sayıya girmez: tatil dönüşünde tatil öncesinin yedekleri yerinde durur.
- **Başka yerde kopya:** Sistem ▸ Yedekler'den ağdaki bir paylaşılan klasör, bir SFTP sunucusu ya da bu bilgisayara takılı başka bir disk
  (USB dahil) gösterilir; «Gözat…» klasörü gezdirerek seçtirir. Her yedekten sonra oraya kurtarma parolasıyla kilitli bir kopya gönderilir.
  Aynı diskteki yedek disk bozulmasına karşı korumaz: bunu mutlaka ekleyin ve kurtarma parolasını bu bilgisayardan ayrı bir yerde yazılı
  tutun. Parola kaybolursa kopyalar açılamaz.
- Takılı diskleri ana makinedeki `ankamon-disk` yardımcısı (`scripts/ankamon-disk-host.py`) listeler ve yalnız kopya gönderilirken
  konteynere bağlar; Ankamon'un kurulu olduğu disk listede çıkmaz.

### Yedeğe dönme

Arayüzde **Sistem ▸ Yedekler ▸ Geri dön** (yalnız `ankamon` hesabı). Her şeye ya da yalnız bir eklentinin verisine dönülebilir. Dönmeden
önce şu anki durum da yedeklenir; işlem yarıda kalırsa (elektrik kesintisi dahil) önceki duruma kendiliğinden dönülür.
Disk bozulduğu için şu anki durum yedeklenemiyorsa işlem durur; ikinci denemede çıkan kutu işaretlenerek yine de dönülebilir
(eski veriler 7 gün saklanır).

| Ne oldu? | Ne yapılır? |
|---|---|
| Yanlışlıkla silindi, değiştirildi | Geri dön ▸ yedeği seçin ▸ «Bu yedeğe dön…»; yalnız bir eklentiyse «Yalnız bir eklentinin verisi» |
| Disk ya da bilgisayar bozuldu | Yeni bilgisayara Ankamon kurun, `ankamon` ile girin, Geri dön ▸ «Kopya yerinden al…» ya da indirdiğiniz dosyayla «Yedek dosyasından dön…» |
| Arayüz hiç açılmıyor | Aynı bilgisayara yeniden kurmak `data/` altındaki veriyi silmez: `sudo /opt/ankamon/install.sh`; sonra Geri dön |

Yeni bilgisayarda `ankamon` hesabının o kurulumdaki parolası geçerli kalır; kurtarma parolası yazılırsa cihazlara erişim anahtarı da gelir.

## HTTPS ve ekran yansıtma

Arayüz HTTPS'tedir (`HTTPS_PORT`, varsayılan 443); düz HTTP istekleri HTTPS'e yönlendirilir (yalnız
`/api/health` ve CA indirme HTTP'de kalır). Okulda alan adı olmadığından Ankamon kendi yerel CA'sını üretir
(`data/tls/ca.crt`, 10 yıl); sunucu sertifikası bu CA ile imzalanır ve sunucunun IP adresleri değişince
açılışta kendiliğinden yenilenir. Tarayıcı uyarısını kaldırmak için `http://<sunucu>/ankamon-ca.crt`
dosyasını yönetici bilgisayarına bir kez "Güvenilen kök sertifika yetkilileri" deposuna kurun
(Windows: dosyaya çift tık → Sertifika yükle → Yerel makine; Firefox: Ayarlar → Sertifikalar → İçe aktar).

**Ekranımı yansıt** (yetki: `cast`): Cihazlar sayfasında cihazları işaretleyip **Yansıt** ya da sağ menüden
"Ekranımı yansıt" seçilir; açılan pencerede ekran, pencere ya da sekme seçilip paylaşılır. Görüntü tarayıcıdan
WebRTC (WHIP) ile konteynerdeki [MediaMTX](https://github.com/bluenviron/mediamtx)'e gider, cihazlar onu RTSP ile
okuyup `mpv` ile tam ekran ve en üstte gösterir (yeniden kodlama yok). Cihaz ekranı kapalıysa ya da ekran
koruyucu açıksa uyandırılır, yansıtma bitince eski hâline döner. Cihaza kurulum gerekmez (ETAP 23'te `mpv`
hazır). Gerekenler:

- Yansıtan bilgisayardan sunucunun **8189** (UDP, yoksa TCP) portuna, cihazlardan **8554/TCP** portuna erişim.
- Bant genişliği: her cihaza ayrı akış gider (1–3 Mbit/sn); kablolu ağda sorun olmaz, Wi-Fi'de takılabilir.
- Ses isteğe bağlıdır: Chrome/Edge'de sekme sesi, Windows'ta tüm sistem sesi paylaşılabilir.

## Ağ envanteri

Sol menü **Ağ**: sunucunun bağlı olduğu her fiziksel ağ (alt düğüm) ve o ağda görülmüş bütün cihazlar —
o an kapalı olanlar "Çevrim dışı" olarak kalır. Cihaz kimliği MAC adresidir.

- Tarayıcı: supervisord `netscan` (`worker/ankamon/netscan/`). Varlık ARP ile (`arp-scan`, /21 ≈ 10 sn),
  açık port/servis/OS tahmini `nmap -sV -O` ile cihaz cihaz (24 saatte bir; "Servisleri tara" ile hemen).
  En yaygın 1000 port taranır (`NETSCAN_TOP_PORTS`): bilgisayarların uzaktan masaüstü / sınıf yönetimi
  (NetSupport 5405, WinRM, VNC), veritabanı (MSSQL/PostgreSQL) ve alt-HTTP gibi servislerini yakalar.
- Sıklık yüke göre: boşta 30 sn, yük arttıkça 300 sn'ye kadar; CPU ≥ %85, CPU baskısı (PSI) ≥ %40 ya da
  boş bellek < %10 ise ertelenir. Servis taraması yalnız CPU < %50 iken. Araçlar `nice 19` + `ionice idle`.
  Ayarlar: `NETSCAN_MIN_INTERVAL`, `NETSCAN_MAX_INTERVAL`, `NETSCAN_SERVICE_RESCAN_HOURS`, `NETSCAN_TOP_PORTS`.
- Marka sütunu Wireshark `manuf` tablosundan (IEEE MA-L/MA-M/MA-S, ~58 bin kayıt). Depoda tutulmaz: imaj her
  derlendiğinde wireshark.org'dan güncel hâli indirilir (indirilemezse marka sütunu boş kalır). Cihaz türü
  üretici + açık portlar + nmap cihaz sınıfı + Ankamon cihaz kaydından tahmin edilir; elle de seçilebilir.
- Takma ad: her tarama sonunda boş takma adlar Cihazlar'daki adla ve `net_known_aliases` tablosundaki
  MAC → ad kayıtlarıyla (ör. eski envanterden aktarılmış) doldurulur; elle girilen ad ezilmez.
- Donanım sınıfı (`worker/ankamon/netscan/hwclass.py`): bir MAC'in / anakart modelinin bilinen bir akıllı tahta
  modeline düşüp düşmediği. Bilgiyi eklentiler verir (`ext/<ad>/worker/hw_identity.py`; ör. ankamon-etap eklentisinin
  FATİH tahta sınıfı veritabanı); eklenti yoksa cihazlar "Bu bir akıllı tahtadır" işaretiyle ya da elle eklenir.
- **Ağ paylaşımları**: NetBIOS/SMB portu (139/445) açık cihazlarda, varlık/servis taramasıyla EŞ ZAMANLI
  AYRI bir kanal (`_shares_loop`) `smbclient` ile paylaşımları bulur — önce anonim (guest), reddedilirse
  kayıtlı Samba kimliğiyle (Ayarlar → Samba erişimi). Gezilemeyen `$` sonlu (IPC$, ADMIN$, C$) paylaşımlar
  atlanır. Cihazın alt ağacında portların yanında klasör/🖨 simgesiyle, `\\ad\paylaşım` yoluyla gösterilir;
  sağ menü "Ağ paylaşımlarını tara" ile hemen taranır. Ayar: `NETSCAN_SHARES_RESCAN_HOURS` (vars. 24).
- Yetkiler: `network` (görüntüleme), `network.manage` (ekle/düzenle/sil, ağ adı, tarama).
- **Varlık grupları**: sağ menü "Grup ▸" altında "Gruba ekle ▸", "Gruptan çıkar ▸" (seçili varlıkların üye olduğu gruplar;
  birden çok grupta ise "Bütün gruplarından çıkar") ve "Yeni grup oluştur…". Listenin boş alanına sağ tıklayınca "Varlık ekle…",
  "Ağı tara" ve "Listeyi tazele" gelir. Üyelik, grup ya da grup yetkisi değişince veritabanındaki sayaç
  (`asset_group_revision`, göç 083) ilerler; açık bütün oturumlar onu alt çubuğun saniyelik yoklamasıyla okur ve sol
  menüyü, Varlıklar'ı ve grup listesini hemen tazeler. Gruba yetkili kısıtlı kullanıcının ekranında gruba eklenen
  varlık anında belirir, çıkarılan anında kaybolur.
- Not: nmap port taraması ağdaki saldırı tespit sistemlerinde uyarı üretebilir; gerekirse ağın sağ tık
  menüsünden taraması kapatılabilir.

## Okul ağı notu

Okul ağındaki MEB filtresi bazı HTTPS bağlantılarını (GitHub, Docker Hub, wireshark.org…) kendi kök
sertifikasıyla keser. `install.sh` bunu tespit ederse kökü sistemin güven deposuna ekler (Docker imaj
çekebilsin, git çalışsın). İmaj içinde Alpine paketleri imzalı depolardan HTTP ile kurulur; temalar ve MAC
tablosu yalnız geçici derleme aşamasında MEB köküne güvenilerek indirilir (son imaja bu güven geçmez).

## Eklentiler

Çekirdeğe dokunmadan özellik ekleyen eklentiler ayrı git depolarıdır; `ext/<ad>` altına klonlanıp imaj yeniden derlenir
(yapı ve kancalar: [`ext/README.md`](ext/README.md)). Herkese açık eklenti:

- [ankamon-antivirus](https://github.com/enseitankado/ankamon-antivirus) — cihazlarda zararlı taraması (ClamAV; Windows'ta
  Microsoft Defender), Sağlık ▸ Antivirüs: `git clone https://github.com/enseitankado/ankamon-antivirus ext/antivirus`

## Geliştirme

```bash
docker compose up -d --build          # imajı derle ve başlat
docker compose logs -f                 # bütün süreçlerin günlükleri (supervisord)
```

Yayın akışı: değişiklikleri commit'leyip `main`'e gönderin; kurulu sunucularda `sudo /opt/ankamon/install.sh
--update`. Kuruluma özel hiçbir şey (`.env`, `data/`, okul envanteri, erişim parolaları) depoya girmez —
bkz. `.gitignore`; okul verisi arayüzden ya da veritabanından girilir.

Topluluk temaları `frontend/themes-src/themes.txt`'teki sabit commit'lerden indirilir; ankamon yamaları
`<ad>.patch` dosyalarındadır (indirilen `frontend/themes/` düzenlenmez, depoda da tutulmaz). Arayüzü
konteyner dışında derlemek için önce temaları indirin (host'ta node gerekmez):

```bash
docker run --rm -e OWNER="$(id -u):$(id -g)" -v "$PWD/frontend:/f" \
  -v "$PWD/docker/rootfs/certs/meb-ca.crt:/meb.crt:ro" node:22-alpine sh -c '
    cat /meb.crt >> /etc/ssl/certs/ca-certificates.crt; sed -i s,https://,http://, /etc/apk/repositories
    apk add -q curl patch && sh /f/themes-src/fetch-themes.sh /f/themes-src /f/themes && chown -R "$OWNER" /f/themes'
```

Tek konteynerde bir süreci yeniden başlatmak: `docker compose exec ankamon supervisorctl restart <ad>`
(adlar: postgres, rsyslog, telegraf, grafana, php-fpm, nginx, worker, runner, mediamtx, backup, restore-ops).

Yeni şema değişikliği için `db/migrations/` altına sıradaki numarayla dosya ekleyin; uygulanmış dosyalar
değiştirilmez.

## Kaldırma

```bash
cd /opt/ankamon && sudo docker compose down     # servisleri durdur (veriler data/ altında kalır)
sudo rm -rf /opt/ankamon                          # veriler ve yedekler DAHİL her şeyi sil
```

Silmeden önce yedeği saklamak için Sistem ▸ Yedekler ▸ Geri dön ekranından indirin (ya da başka yerde kopyası olduğunu denetleyin).

## Lisans

Telif hakkı © 2026 Özgür Koca. Bu proje **GNU Affero Genel Kamu Lisansı sürüm 3 veya sonrası
(AGPL-3.0-or-later)** ile lisanslıdır; tam metin için [LICENSE](LICENSE) dosyasına bakınız. Kodun
tamamı ya da herhangi bir parçası (sınıf, işlev, kod bloğu) türev esere alınırsa, türev eser de AGPL
ile yayımlanmalı, telif/atıf bildirimi ve yapılan değişiklikler belirtilmelidir. Değiştirilmiş bir
sürüm ağ üzerinden hizmet olarak sunulursa (ör. bir web paneli olarak), o hizmetin kullanıcılarına
kaynak kodu sunulmalıdır (AGPLv3 madde 13).

Her dosyanın telif/lisans bilgisi [REUSE](https://reuse.software) biçimindedir (dosya başlığındaki
SPDX satırları ya da [REUSE.toml](REUSE.toml)); doğrulama `reuse lint`. Üçüncü taraf parçalar:
Fluent tema yaması (`frontend/themes-src/fluent.patch`, MIT) ve MEB kök sertifikası
(`docker/rootfs/certs/meb-ca.crt`, bkz. [LICENSES/LicenseRef-MEB-CA.txt](LICENSES/LicenseRef-MEB-CA.txt)).
Yeni dosyalar başlıkla oluşturulur: `scripts/ankamon-lisans-basligi.py --ekle <dosya>`.
