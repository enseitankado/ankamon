<!--
SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
SPDX-License-Identifier: AGPL-3.0-or-later
-->

# Uzaktan işlem kataloğu

Her alt dizin, cihazlarda SSH (root) ile çalıştırılabilen bir hazır işlemdir:

- `action.json` — arayüzde görünen tanım: `title`, `description`, `category`, gereken `feature`
  (`actions` ya da `power`; isteğe bağlı `feature_or`: ikinci yetki atomu, ikisinden biri yeter — ör. eklentinin ekran
  yetkisi, bkz. `Core\Actions::featureFor`), `confirm` (onay istensin mi), `timeout` (saniye) ve `params`.
- `run.sh` — cihazda `bash -s` ile çalışır. `params` içindeki her `key`, betiğe aynı adla ortam
  değişkeni olarak gelir. Çıkış kodu 0 başarı sayılır; çıktı görev sonucunda gösterilir.

Yeni işlem eklemek için yeni bir dizin açmak yeterlidir; API ve worker kataloğu bu dizinden okur
(imaj yeniden derlenmelidir: `docker compose up -d --build api worker`).

`hidden: true`: işlem "Komut çalıştır" listesinde görünmez (kendi sayfasından başlatılır, ör. ahenk-check →
Bakım ▸ Ahenk); görev olarak yine çalıştırılabilir.

`os_match` (büyük/küçük harf duyarsız düzenli ifade, ör. `"etap"`) + isteğe bağlı `os_label` (ör. `"Pardus ETAP"`): işlem
yalnız işletim sistemi adı (Bilgi kartı ▸ İşletim sistemi) eşleşen cihazlar içindir — Komut çalıştır listesinde ve sabit
komut menüsünde hedeflerden biri eşleşmedikçe görünmez; worker adı bilinen, eşleşmeyen cihazı "Atlandı" yazıp çalıştırmaz
(adı henüz bilinmeyen cihazda betik kendisi denetler).

`os_notes` (ör. `[{"os_match": "etap", "text": "Pardus ETAP'ta etapadmin de silinmez."}]`): işletim sistemine özgü ek
açıklama — yalnız hedeflerden birinin işletim sistemi adı eşleşirse açıklamanın sonuna eklenir; başka dağıtımda
görünmez (`description` o dağıtıma özgü ayrıntı içermemeli).

Sıra: hazır komut listelerinde (Komut çalıştır, web terminal, görev yöneticisi, zamanlanmış görevler) işlemler kategoriye,
kategori içinde ada göre dizilir. `listed_after` (ör. `"user-settings-reset"`): işlem aynı kategorideki o işlemin hemen
ardından listelenir (ör. «Kullanıcı ayarlarını geri al», «… varsayılana sıfırla»nın altında); hedef yoksa ya da başka
kategorideyse yok sayılır.

Parametre türleri: `text`, `number`, `select` (`options: [{value, label}]`), `password` (gizli: maskeli
alan; API yanıtlarına ve denetim kaydına `***` yazılır, değer görev bitince jobs.params'tan silinir).
İsteğe bağlı `pattern` (düzenli ifade) + `pattern_error`: değer cihaza gitmeden sunucuda denetlenir.
İsteğe bağlı `default_from`: varsayılan değer sunucudan doldurulur (formda hazır gelir; bulunamazsa `default` kalır —
bkz. `backend/src/Core/Actions.php` serverDefault): `ankamon_mdns_name` → Ankamon'un adı `<ad>.local`,
`ankamon_syslog_port` → Ankamon'un log alma portu (`.env` SYSLOG_PORT, varsayılan 514). Ör. syslog-target.
İsteğe bağlı `account_picker: {list, skip_if?}` (kullanıcı adları `text` alanı): alan boş bırakılıp komut çalıştırılırsa
seçili cihazlardaki kullanıcılar işaretlenebilir listede gösterilir, komut işaretlenenlerin adlarıyla çalışır (ön yüz
`ui.devices.ReadyCommandAccountPicker`; Komut çalıştır, sabit komutlar, görev yöneticisi, web terminal). `list`:
`accounts` (hesap listesi; root ve etapadmin listelenmez), `lockable` (kilit durumlarıyla, user-lock-list) ya da `locked`
(yalnız Ankamon'un kilitlediği hesaplar). `skip_if` (ör. `{"HEDEF": "hepsi"}`): formda bu seçim yapılmışsa liste açılmaz.
Zamanlanmış görevde liste yoktur; ad yazılır.

`tools` (ör. `["ahenk-debug"]`): işlemden önce cihaza taşınacak dış araçlar (eklentinin `worker/tools.json`'u
tanımlar) — sunucuda `/data/tools/<ad>/` altında tutulur, yoksa ilk kullanımda indirilir; GitHub'daki yeni sürümü
Sistem ▸ Zamanlanmış görevler ▸ «Cihaz araçlarını güncelle» (varsayılan günde bir) denetler; cihaza yalnız değişmişse
SFTP ile kopyalanır (bkz. `worker/ankamon/executor/tools.py`; cihazda tanımdaki `remote_dir` altında, ör. `/opt/<araç>/`).

`server_env` (ör. `["screen_client_cache"]`): sunucunun işleme verdiği ortam değişkenleri — uzaktan yönetim bağlantısıyla
(güvenilir kanal) gider. Sağlayıcılar `worker/ankamon/runner/__main__.py` `_SERVER_ENV`'dedir; `screen_client_cache`
vnc-install'a Ankamon'daki ekran istemcisi önbelleğinin depo listesini ve Packages özetlerini verir
(`worker/ankamon/executor/screen_client_cache.py`). `sevenzip` benchmark'a 7-Zip ikililerinin özetlerini
(`executor/sevenzip_cache.py`), `smart` info-smart'a (Linux + Windows) smartmontools'un apt deposu / kurulum paketi
özetlerini verir (`executor/smart_cache.py`; araç cihazda yoksa buradan kurulur, önbelleği aylık zamanlanmış görev
«SMART aracı önbelleğini güncelle» tazeler). Eklenti de sağlayıcı ekleyebilir: `ext/<ad>/worker/job_types.py`
`SERVER_ENV = {ad: fn(aile)}` (çekirdeğin aynı adlı sağlayıcısı önce gelir); ör. Windows eklentisinin `log_client`'ı
syslog-target'ın Windows betiğine log istemcisi (Fluent Bit) paketinin adresini, özetlerini ve süzgecini verir
(`ext/windows/worker/log_client_cache.py`); `hwmon`'u node-exporter'ın Windows betiğine LibreHardwareMonitorLib ve PawnIO
sürücüsü paketlerinin adresini ve özetlerini verir (`ext/windows/worker/hwmon_cache.py`). Eklenti kapalıysa sağlayıcı yoktur,
işlem değişkensiz çalışır.

`records` (ör. `["boot_settings"]`): betiğin cihaz kaydına yazdırabileceği değer türleri (kullanıcı isteği 2026-12-30). Betik değeri
makine satırı olarak yazar — `##KAYIT {"record": "boot_settings", …}`; satır iş çıktısında gösterilmez, tür burada yazılı değilse
yok sayılır. İşi başlatan yol önemsizdir (elle, zamanlanmış görev, eklentinin açtığı görev); başarısız işin satırları da işlenir.
`boot_settings` (`worker/ankamon/executor/boot_settings.py`, tablo `device_boot_settings`, Varlıklar ve gruplarda «Başlatma» sütunu):

| `setting` | `verified` (okundu ya da yazılıp **geri okundu**) | `pending` (birazdan yazılacak) |
|---|---|---|
| `boot_order` | `"devices": ["usb", "disk", …]` — `disk`, `usb`, `network`, `cd`, `other`; denenme sırasıyla, kapalı olan yazılmaz | `"value": "usb"` — `disk`, `usb`, `network`, `disk_network`, `disk_only`, `cd` |
| `wol` | `"value": true` | `"value": true` |
| `timed_power_on` | `"value": {"on": true, "time": "07:45", "days": [1, …, 7], "armed": true}` ya da `{"on": false}` | aynı biçim |

`"state"` bu ikisinden biri ya da `cancelled`dır (araç hiçbir şey yazmadığını söyledi). Betik `verified`'ı yalnız cihazdan okuduğu
değer için yazar: grid'de görünen odur. `pending` yazıp susan iş (bağlantı koptu, doğrulama tutmadı) eski değeri bozmaz, ipucunda
«teyit edilmedi» görünür.

Çıkış kodu `2`: işlem bu cihazda desteklenmiyor (model, ağ kartı ya da dağıtım uygun değil). Elle başlatılan işte olağan hata gibi
görünür; aşağıdaki «Uzaktan açmayı (WoL) açık tut» görevi hata saymaz, o adımı atlanmış yazar. Betik 2'yi başka bir hata için kullanmaz.

`wol_upkeep` (ör. `{"order": 20}`): işlem, «Uzaktan açmayı (WoL) açık tut» varsayılan zamanlanmış görevinin bir adımıdır (kullanıcı
isteği 2026-12-30; göç 146, `worker/ankamon/executor/wol_upkeep.py`). Görev çevrim içi yönetilebilir cihazlarda bu işlemleri `order`
sırasıyla art arda çalıştırır; eklenti kendi adımını aynı anahtarla ekler. `values`: işleme verilen parametreler. `devices` (ör.
`[{"board": "14MB37C1", "bios": "L0.30"}]`): işlem yalnız bu anakart ve BIOS sürümünde çalışır, her modelde önce tek cihazda denenir ve
orada başarısız olursa o tur ötekilere gönderilmez. BIOS'a yazan adımda zorunludur; yalnız gerçek tahtada yazıldıktan sonra ağdan
açıldığı görülmüş modeller yazılır.

Tek bağlantıya sığmayan işlem (ör. bilgisayarı yeniden başlatıp süren kurulum): eklenti bir hazır işlemin cihazdaki yürütmesini
üstlenebilir — `ext/<ad>/worker/job_types.py` `ACTION_RUNNERS = {kimlik: fn(conn, job, hedef, user, password, body=, events=,
run_action=) → {status, rc, output}}`. Form, onay, zamanlama, işletim sistemi süzgeci ve sonuç kaydı çekirdekte kalır;
`run_action(kimlik, değerler, başlarken)` aynı işte başka bir hazır işlemi çalıştırır; sonuçta `"mark": False` bileşen izini
yazdırmaz. Ör. `windows-7-uyum` (`ext/windows/worker/win7_uyum.py`). Uzun adımda çıktı satırı yerine hedefin ara adımı güncellenir
(`executor/target_steps.py`): canlı çıktı penceresi adım çubuğunda gösterir.

İstemcide kalıcı iz bırakan işlem `platforms/client-components.json`'a (ya da eklentinin kataloğuna) bileşen olarak yazılır;
betiği değişince bileşenin sürümü artırılır (bkz. platforms/README.md «İstemci bileşenleri»).
