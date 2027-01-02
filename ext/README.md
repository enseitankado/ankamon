<!--
SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
SPDX-License-Identifier: AGPL-3.0-or-later
-->

# Eklentiler

Bu dizin Ankamon'a çekirdek koda dokunmadan özellik ekleyen eklentiler içindir. Her eklenti
`ext/<ad>/` altında **ayrı bir git deposudur** (ör. private bir GitHub deposu) ve bu depoya girmez
(`.gitignore`: `/ext/*`). Eklenti yoksa Ankamon aynen derlenir ve çalışır.

Kurulum: eklenti deposunu bu dizine klonlayıp imajı yeniden derleyin.

```sh
git clone <eklenti deposu> ext/<ad>
docker compose up -d --build
```

**Arayüzden:** Sistem ▸ Eklentiler hem yüklü eklentileri kartlar hâlinde listeler (sürüm, etkinlik, lisans, yüklenme tarihi, boyut)
hem de eklentiyi yönetir: «Eklenti yükle…» eklentinin `.zip` dosyasını (kökünde `extension.json`, `frontend/`, `backend/`, `worker/`
ya da `actions/` olan; GitHub «Download ZIP» arşivi de olur) doğrulayıp kurar, «Kaldır» eklenti dizinini siler. İkisi de imajı
(`install.sh --yerel`) yeniden derler ve konteyneri yeniden başlatır; adımlar kapatılamaz bir pencerede ilerleme çubuğuyla izlenir,
işlemi yapan hariç bağlı kullanıcılar yeniden başlamadan ~20 sn önce uyarılır. Derleme ya da açılış başarısız olursa değişiklik geri
alınır. Eklentinin ayarları ve veritabanı verileri silinmez. Gerek: ana makinedeki `ankamon-update` yardımcısı
(`sudo ./install.sh --update` bir kez kurar).

`extension.json` isteğe bağlı olarak `version`, `author` ve `license` (SPDX kimliği ya da «Ticari») alanlarını taşıyabilir;
kartlarda gösterilir (lisans yoksa `REUSE.toml` ya da `LICENSE` başlığından çıkarılır).
Kart görünümü için iki alan daha eklentinin kendisinde tanımlanır: `summary` (kartta kırpılmadan gösterilen kısa açıklama; en çok
iki cümle, yaklaşık 120 karakter — uzun `description` ayarlar penceresinde görünür) ve `badge` (kartın sol üstündeki rozetin
yazısı, 1–3 harf; ör. Antivirüs = `AV`). Tanımlanmazsa kart açıklamanın ilk cümlesini ve ad başharfini kullanır.

`description` ayarlar penceresinin üstünde görünür: eklentinin temel işini lise öğrencisinin anlayacağı sade bir dille 1–3 cümlede
söyler (kullanıcı isteği 2026-12-18). Yetki adları, menü yolları, veri ve önbellek ayrıntıları, kurulum boyutları buraya yazılmaz;
eklentinin kendi README'sine yazılır. «Değişiklikten sonra sayfayı yenileyin» de yazılmaz: eklentinin ön yüz sınıfı
(`ankamonext.<ad>.Extension`) varsa, «Etkin» değişip Kaydet'e basılınca sayfa kendiliğinden yenilenir (menü, sekme ve kancalar
yalnız açılışta kurulur). Ayar etiketi (`settings[].label`) uzunsa formda iki satıra iner; sondaki parantezli açıklama soluk yazılır.
`checkbox` ayarının metni kutunun sağında, formun bütün genişliğindedir.

## Yapı

Her kısım isteğe bağlıdır.

```
ext/<ad>/
├── frontend/                      qooxdoo kütüphanesi
│   ├── Manifest.json              "provides": { "namespace": "ankamonext.<ad>", "class": "source/class" }
│   └── source/class/ankamonext/<ad>/Extension.js
├── backend/
│   ├── routes.php                 config/routes.php biçiminde rota dizisi döndürür
│   ├── boot.php                   (isteğe bağlı) her istekte bir kez yüklenir — genel kanca kaydı için
│   └── src/…                      AnkamonExt\<Ad>\… sınıfları (src/ altındaki yola göre yüklenir)
├── worker/
│   ├── tasks.py                   TASKS = [run(conn) tanımlayan modüller]
│   ├── job_hooks.py               JOB_DONE / JOB_FINISHED = {hazır işlem id: fn}
│   ├── job_types.py               JOB_TYPES = {görev türü: fn(conn, job, hedef)}, JOB_RUNNERS, ACTION_RUNNERS (runner)
│   ├── anomaly_rules.py           RULES = [sürekli izleme kuralları] (tür adları anomaly_kinds.json'da)
│   ├── device_probes.py           cihaz yoklamalarına parçalar (ACCOUNT_PROBES, SESSION_PARTS, FACT_PARTS)
│   ├── hw_identity.py             donanım sınıfı sağlayıcısı (MAC/anakart → bilinen akıllı tahta modeli)
│   ├── device_identity.py         kilit ekranı kimlik satırları (ROWS)
│   └── tools.json                 cihazlara taşınan dış araçlar
├── actions/<id>/                  hazır işlemler (action.json + run.sh)
├── db/migrations/*.sql            eklentinin tabloları (ext:<ad>:<dosya> olarak bir kez)
├── features.php, feature_deps.php eklentinin yetkileri
├── supervisor.conf                eklentinin kendi süreç(ler)i ([program:<ad>])
├── services.json                  Sistem ▸ Servisler'deki açıklaması, yönetilebilir mi
├── software.json                  Sistem ▸ Yazılımlar satırları
├── platforms.json                 işletim sistemine göre işlevleri ({"functions": [...]}, catalog.json biçimi)
├── anomaly_kinds.json             Sağlık türleri (etiket, açıklama, düzey, öneri)
├── files-exclude.conf             dosya yedeğinin dışında kalan yollar (/data altına göre)
├── filemanager/*.js               dosya yöneticisi (FileBrowser) sayfasına eklenen betikler
└── extension.json                 Ayarlar ▸ Eklentiler (başlık, açıklama, ayarlar)
```

- **Arayüz:** derleme `frontend/`'i kütüphane olarak ekler (bkz. `frontend/ext-libs.js`).
  Oturum açılınca `ankamonext.<ad>.Extension.init({ user, app })` bir kez çağrılır.
  Çekirdeğe `ankamon.ext.Extensions.on(kanca, işleyici)` ile bağlanılır; kancaların listesi o sınıfın
  belgesindedir. İşleyici `true` döndürürse çekirdek kendi varsayılan davranışını atlar.
  Eklentinin durumu değişip kanca yanıtları farklılaşınca `ankamon.ext.Extensions.changed()` çağrılır;
  sürekli görünen öğeler (ör. alt çubuk) kancaları yeniden sorar.
- **API:** `backend/routes.php` rotaları çekirdek rotalarının ardına eklenir; erişim düzeyleri aynıdır
  (bkz. `Core\Router`). Yetki denetimi sunucuda yapılır, arayüzde gizlemek koruma değildir.
- **Backend başlatma:** `backend/boot.php` varsa her istekte rotalardan önce bir kez yüklenir; rota
  tanımlamayan genel kancalara geri çağrı bağlamak içindir (ör. `Core\Audit::setPolicy(...)` ile denetim
  kaydı ilkesi). Çekirdek kancaları istekte başlık ekleme (`ankamon.ext.Extensions.handle("api.headers", …)`,
  bkz. arayüz `io.Api`) gibi hep genel adlıdır; kanca hiçbir eklentiyi adıyla anmaz.
- **Worker:** `worker/tasks.py`'deki görevler çekirdek periyodik görevleriyle aynı turda çalışır.
  Eklentinin `worker/` dizini import yoluna eklenir.
- **Kendi süreci:** `supervisor.conf` (`[program:<ad>]`, çekirdek `supervisord.conf` `[include]` ile okur; "Ankamon logs" için
  `stdout/stderr_events_enabled=true`). Python süreci `python3 -m ankamon_<ad>` adıyla çalışırsa SSH etkinliği penceresinde
  kaynak `<ad>` görünür; dosya içeriği ya da kullanıcı dosya yolları taşıyan SSH çağrılarının çıktısı kaydedilmesin diye süreç
  `ANKAMON_SSH_NOCAPTURE=1` verir. `services.json` `{program: {description, controllable, locked_reason?}}` Sistem ▸
  Servisler'de gösterir/yönetir; `software.json` `[{category, name, role, version | version_file, service, url}]` Sistem ▸
  Yazılımlar'a satır ekler (`version_file`: eklentinin çalışırken yazdığı JSON'un `version` alanı).
- **Görev türü:** sunucuda `backend/boot.php`'den `Core\JobTypes::add(tür, spec, zamanlama adı?)` — `spec(Request, user)`
  JobsApi::spec biçiminde `[yetki, başlık, parametreler, cihaz gerekir mi]` döndürür (elle görev ve zamanlanmış görev aynı
  denetimden geçer); worker'da `worker/job_types.py` `JOB_TYPES = {tür: fn(conn, job, hedef) → {status, rc, output}}`.
  Hangi işletim sistemlerinde çalıştığı `platforms.json`'da (`"jobs": [tür]`). Zamanlanabilen türün formunu eklentinin hazır
  komutu verir (`schedule` — aşağıda). Hedefleri birlikte yürüten tür (ör. kaynağı bir kez okuyup hedeflere paralel yazma):
  `JOB_RUNNERS = {tür: fn(conn, job, hedefler, adlar, sonuçlar)}` — çekirdeğin `runner.device_media_jobs.parallel`
  yardımcısıyla (eşzamanlılık konteynerin boşluğuna göre; her hedefin sonucunu yazar). Sunucuda hedef süzgeci:
  `JobTypes::add(..., ['targets' => fn(cihazlar, parametreler) → cihazlar])` (ör. kaynak cihaz hedef olmaz).
- **Cihaz başka bir sistemle açık:** `backend/boot.php`'den `Core\ForeignSystem::add(fn() → [mac => {text, hint}])` — cihaz şu an
  kendi işletim sistemi dışında bir sistemle çalışıyorsa «Yönetilebilir» hücresi «Hayır (<text>)» yazar, ipucu `hint` olur.
- **Cihaz bir süreçten geçiyor:** `Core\DeviceState::add('<simge>', fn() → [mac => metin])` — Ekranlar kutucuğunun ortasında, görüntünün
  yerine simge ve durum yazısı (ör. ağdan kurulum). Simgeler `docker/rootfs/screen/index.html` `STATE_ICON`'dadır.
- **Cihaz yoklamalarına parça:** `worker/device_probes.py` — `ACCOUNT_PROBES = [{marker, shell, fact, parse(metin, ad_re) →
  (özet, {hesap: bayraklar})}]` hesap listesi betiğine eklenir (özet `devices.facts.<fact>`'e, bayraklar — pin/pw_change/admin —
  hesap öğelerine); `SESSION_PARTS = [{script, shutdown?(çıktı)}]` 30 sn'lik oturum yoklamasına (shutdown: otomatik kapanma
  geri sayımı; betik eklentinin kendi ekran kilidi açıkken `L 1` yazarsa cihaz «Kilitli» görünür); `UNLOCK_PARTS = [{script}]`
  Ekran ▸ «Kilidi aç» betiğine (eklentinin kendi ekran kilidini açar, açtıysa `was=1` yapar); `FACT_PARTS = [{script, keys:
  {SATIR_ADI: fact_anahtarı}}]` donanım bilgisine (`KEY=değer` satırları). Betikler `exit` etmemeli, `UNLOCK_PARTS` dışındakiler
  read-only olmalı; parça eklenti devre dışıyken de çalışır (gösterim arayüzde süzülür).
- **Eklentinin kendi ekran kilidi:** `ankamon.executor.screenlock.scripts_in(klasör)` çekirdeğin kilit ekranını (bekçi + pencere) eklentinin
  cihazdaki klasöründen çalışacak biçimde verir; yazılar `info.json` `title` / `sub` ile değişir (örnek: ankamon-okul, teneffüs kilidi).
- **Donanım sınıfı:** `worker/hw_identity.py` — `lookup(mac)`, `dedicated_oui(mac)`, `resolve(mac, anakart)`, `os_label(mac)`,
  `OS_LABELS`; ağ keşfi MAC'in akıllı tahta olup olmadığına, `devices.etap`/`net_devices.etap` değerine ve tahtanın OS
  tahminine bununla karar verir (bkz. worker `netscan/hwclass.py`). Eklenti devre dışıyken sorulmaz.
- **Sağlık türleri:** `anomaly_kinds.json` `{tür: {label, description, level, scan, source, source_detail, every, advice}}`
  Sağlık kataloğu, Durum/Geçmiş ve ntfy bildirimleri için; kuralları `worker/anomaly_rules.py` `RULES`. Bulgu cihazın arızasından
  değil başındaki kişinin davranışından doğuyorsa (açık bırakma, fiş/kablo çekme…) türe `"user_behavior": true` yazılır:
  Sağlık ▸ Rapor'daki «Kullanıcı davranışları» süzgeci bu alanla çalışır (kalıcı kural, kullanıcı isteği 2026-12-29).
- **Yedek bildirimi (zorunlu; kalıcı kural, kullanıcı isteği 2026-12-29):** `backup.json` eklentinin tuttuğu kullanıcı verisini
  bildirir; Sistem ▸ Yedekler ▸ Geri dön ekranında o eklentinin verisi tek başına son yedek noktasına bununla döndürülür:
  `{"tables": ["…"], "dirs": ["…"], "after": ["<eklenti>"], "settings": ["…"], "skip": {"<tablo>": "neden", "dirs": "neden"}}`.
  `tables` eklentinin göçlerinin kurduğu tablolar; `dirs` `/data/ext/<ad>` altındaki dosya/dizin adları; `after` kayıtları bu
  eklentininkilere bağlı olduğu eklenti (o döndürülürken bu da birlikte döner — ör. arizaservis → demirbas); `skip` bilerek
  dışarıda bırakılanlar, nedeniyle. Eklentinin `ext.<ad>.*` ayarları kendiliğinden girer; başka adla yazdığı ayar varsa `settings`'e yazılır. Verisi yoksa da dosya boş dizilerle
  yazılır. Kendi yedek ya da kayıt dosyası üreten eklenti onları `"copies": [{"key": "paketler", "title": "…", "dir": "yedekler", "about": "…",
  "optional": false}]` ile bildirir (kullanıcı isteği 2026-12-30): `/data/ext/<ad>/<dir>` Sistem ▸ Yedekler ▸ Harici disk'te seçilebilir olur, takılı
  diske kendiliğinden gönderilir ve oradan geri konur; başka kod gerekmez. `optional`: çok yer kaplayan, kullanıcı seçmedikçe gönderilmeyen.
  Denetim: `python3 scripts/ankamon-yedek-bildirimi-denetimi.py` (canlıya alırken de çalışır, eksikte durur).
- **Veri ve yedek:** eklentinin dosyaları `/data/ext/<ad>` altında (dosya yedeğine girer); yedek dışı kalacak yollar
  `files-exclude.conf`'ta (`<yol><TAB><neden>`, yol `/data`'ya göre, ör. `ext/<ad>/cache`) — `backup.sh` atlar, Sistem ▸
  Yedekler tabloda gösterir.
- **Kimliksiz HTTP dosyaları:** `/data/ext/<ad>/http/<yol>` nginx'te `/ankamon-ext/<ad>/<yol>` olarak düz HTTP'de de sunulur
  (kullanıcı isteği 2026-12-10; en çok iki düzey yol, her parça harf/rakamla başlar — gizli ve çalışma dosyaları sunulmaz,
  dizin listesi ve sembolik bağ yok). Yalnız herkese açık olabilecek dosya (özgür yazılım paketi vb.) konur; bütünlüğünü
  kullanan taraf doğrular (ör. katılım betiğine gömülü SHA-256). Dizin yedek dışıysa `files-exclude.conf`'a yazılır.
- **İstemci ekleme (katılım) ailesi:** Linux katılımı çekirdektedir; Linux dışı bir işletim sistemi ailesinin katılımını eklenti
  `backend/boot.php`'den `Core\EnrollFamilyProviders::add(aile, [...])` ile verir — `ext` (eklenti adı; etkin değilse kayıt
  yok sayılır), `template` (betik şablonu), `url_suffix` (ör. `.ps1`; nginx `/k/<kod>.ps1` → `os=windows`), `placeholders(base)`
  (aileye özgü yer tutucular; çekirdeğinkiler önce gelir), `command(url, sha256, gizli)` (tek satırlık komut), `decide(olgular)`
  (paket kararı — çekirdek `EnrollPlatform::decide` biçimi), `howto(istemci)` (adımlar), `repo(anahtar, base)` (paket adresi).
  İşletim sistemi tespiti (istek başlıkları, yoklama olguları, sistem adı) çekirdekte kalır. Platform kataloğunda ailenin
  `enroll_ext` alanı eklentinin adıdır: eklenti yüklü değilken/kapalıyken bilgisayar yine tanınır ve «<enroll_ext> eklentisi
  Ankamon'da yüklü değil veya etkin değil; bu nedenle Ankamon'a bir <aile> cihazını ekleyemezsiniz» iletisi giriş ekranı ▸
  İstemci ekle, metin tarayıcı sayfası, yöneticinin katılım komutu penceresi ve betiğin kendisinde gösterilir. Örnek:
  ankamon-windows (`backend/src/Enroll/WindowsEnroll.php`).
- **Dosya yöneticisi:** `filemanager/*.js` imaj derlenirken `ankamon-fb-ext.js`'te birleşir, FileBrowser sayfasına eklenir.
  Hızlı işlemler kartına eylem: `window.__ankamonFbActions.push({icon, label, hint, visible(), run()})`; görünürlük değişince
  `document.dispatchEvent(new Event("ankamon-fb-actions"))`.
- **Hazır işlemler:** `actions/<id>/action.json` + `run.sh` (çekirdek actions/ ile aynı biçim; id'ler geneldir,
  eklentiye özgü önek kullanın). `worker/job_hooks.py`: `JOB_DONE = {id: fn}` işlem 'ok' bitince,
  `JOB_FINISHED = {id: fn}` betik cihazda bittiğinde (başarısız olsa da; fn'e sonuç da verilir) çağrılır —
  büyük sonuçlar cihazdaki dosyadan okunup eklentinin tablosuna yazılır.
  Cihazın BIOS başlatma ayarını (açılış sırası, ağdan uyandırma, saatle açılma) okuyan ya da değiştiren işlem, teyit ettiği değeri
  `action.json` `"records"` ve `##KAYIT` satırıyla bildirir; Varlıklar'daki «Başlatma» sütunu bundan dolar (bkz. `actions/README.md`).
- **Dış araçlar:** `worker/tools.json` — tek dosyalı araç (`repo`, `branch`, `file`, `remote_dir`) ya da
  `"kind": "archive"` ile çok dosyalı araç (`sources: [{repo, ref: "release"|<dal>, include, dest?}]`): sunucu
  günde en çok bir kez sürüm denetler, cihaza yalnız değişince SFTP ile koyar (`action.json` `"tools"`).
- **Yetkiler:** `features.php` (anahtar → açıklama) ve `feature_deps.php` (alt → üst) çekirdek kataloğuyla
  birleşir; kullanıcılara Kullanıcılar penceresinden verilir. Rotada erişim düzeyi olarak kullanılır.
- **Cihazlar sağ menüsü / araç çubuğu:** `ankamon.ext.Extensions.addDeviceMenu({build, bar})` — madde grid
  satırı ve ekran kutucuğu menüsüne eklenir; `bar` verilirse araç çubuğunda düğme olur (`mirror`: maddenin alt
  menüsü düğmenin menüsüdür). `parent` çekirdek grubuna (ör. "Komut çalıştır") koyar; `after` o grupta (`parent` yoksa
  ana menüde) bir kardeşin hemen ardına — ad listesi verilirse menüde bulunan ilkinin —, `parentOnly` grup yoksa
  maddeyi hiç eklemez (aynı maddenin ikinci bir gruptaki kopyası için);
  `platforms` (+ `platformsNote`: uyan cihaz yokken kapalı maddenin ipucu) işletim sistemine göre. `assetMenu: true`
  maddeyi Varlıklar'ın satır menüsüne de koyar; `barOnly: true` sağ menülerin hiçbirine koymaz, madde yalnız araç
  çubuğunda durur (çubuk menüyü `Extensions.forBar` içinde kurar; ör. Wi-Fi — sağ menü = çubuk kuralının istisnası).
- **BIOS ayarları:** `ankamon.ext.Extensions.addBiosProvider({modelOf(device), items, reason(device), supported(), narrow?})` — anakartın
  BIOS ayarlarını uzaktan değiştiren hazır işlemleri Yönet ▸ BIOS/Setup alt menüsüne koyar (menü çekirdektedir, eklentiler paylaşır).
  Sonuç sade bir pencerede görünür: işlem adımlarını ve sonucu `##BIOSEKRAN {json}` satırıyla bildirir
  (biçimi: `frontend/source/class/ankamon/ui/devices/BiosSetupResultWindow.js`).
- **Varlıklar / grup sayfası görünümü:** `ankamon.ext.Extensions.addAssetView({key, label, icon, tip, tabs(ctx), open(tabId,
  ctx, update), roomMenu?(room, ctx)})` — görünüm bölümüne (Liste | Ekranlar | …) bir düğme ekler. Görünüm Ekranlar'ın
  kutucuklarını (aynı iframe, bağlantı, seçim ve sağ menü) eklentinin verdiği bir planın salonlarına yerleştirir: `tabs`
  sekmeleri (ör. binalar) verir, `open` seçilen sekmenin katlarını `update({floors: [{id, title, image, w, h, rooms: [{key,
  label, x, y, w, h, ids}]}], note?})` ile (değiştikçe yeniden) gönderir ve `{close()}` döndürür; katlar yukarıdan aşağıya
  verildiği sırada dizilir. Kutucuğu olmayan salona sağ tık `roomMenu`'yü açar. Seçim `devices.planView` /
  `network.planView` tercihinde kalır (ör. Mimari — kullanıcı isteği 2026-12-22).
- **Cihazlar sütunu ve Cihaz ayrıntıları:** `addDeviceColumn({column, after?, value(device), boardsOnly?})` grid'e sütun;
  `addAssetInfoRows({rows(asset)})` Genel tablosuna satır; `addDeviceDetailsSection({create(device, user, plain)})` Cihaz
  bilgileri altına bölüm (cihaza uygun değilse null); `addFactsRows({section: "system", rows(facts)})` Bilgi kartına satır.
- **İşletim sistemine özgü hazır işlem:** `action.json` `"os_match"` (+ `"os_label"`) ve `"os_notes"` — bkz. `actions/README.md`
  (ör. yalnız Pardus ETAP'ta anlamlı işlemler başka dağıtımda listelenmez).

- **Hazır komutlar:** `ankamon.ext.Extensions.addReadyCommandSource({name, list(user)})` — `list` eklentinin hazır
  komutlarını döndürür (`[{id, label, category, hint, platforms?, os_match?, run(devices, user), schedule?}]`; `category` var
  olan bir kategoriyse komut oraya girer, `os_match` işletim sistemi adı süzgecidir); Komut çalıştır
  penceresinde listelenir, Komut menüsüne sabitlenebilir (sağ menü Komut çalıştır ▸ ve araç çubuğu Komut düğmesi) ve
  `schedule` ({matches(jobRequest), form(box, jobRequest)}) verilirse Sistem ▸ Zamanlanmış görevler'de zamanlanır.
  Sunucuda bir hazır işlemin görev isteğine ek doğrulama `backend/boot.php`'den `Core\Actions::addJobCheck(id, fn)`
  ile bağlanır (JobsApi::spec — elle görev ve zamanlanmış görev kaydı aynı denetimden geçer); denetim `os_match` +
  `os_label` döndürürse o görev yalnız adı eşleşen işletim sistemlerinde çalışır.
- **Etkinlik:** `extension.json` ayarlarındaki `enabled` alanının `default`'u, ayar hiç kaydedilmemişken geçerlidir (alan yoksa
  eklenti etkindir). Eklenti kendi kodunda ayrı bir varsayılan kullanmaz: `Extensions::active('<ad>')` / `ankamon.ext.active(conn,
  "<ad>")`. Kapalı eklentinin hazır işlemi ve görev türü çalıştırılmaz; eklenti kapatılırken ya da kaldırılırken ona bağlı
  zamanlanmış görevler kendiliğinden bulunup kullanıcı uyarılır (`Core\ExtensionSchedules` — eklentide kod gerekmez).

- **Alt çubuk simgesi:** `ankamon.ext.Extensions.addStatusIndicator({key, poll(), open(), intervalMs?})` — eklentinin
  süren işi (ör. antivirüs taraması): `poll()` `{text, hint?}` ya da `null` döndürür; doluyken alt çubukta dönen halka ve
  kısa metin görünür, tıklanınca `open()` (ör. `ui.Shell.OPEN_PAGE` ile eklentinin sekmesi). Sekme gizliyken sorulmaz.

- **Profil menüsü maddesi:** `ankamon.ext.Extensions.addUserMenuItem({key, label, run(user), visible?(user)})` — kullanıcı adına
  tıklanınca açılan menüde Çıkış'ın üstüne madde ekler (ör. destek penceresi). `visible` yalnız görünürlüktür, yetki sunucuda denetlenir.

- **Genel bakış önerisi:** `ankamon.ext.Extensions.addRecommendation({key, load()})` — Genel bakış ▸ Öneriler'e satır. `load()`
  koşul tutunca `{level: "info"|"warn", title, text, hint?, action?}` (biçim `Api\RecommendationsApi` ile aynı), tutmayınca `null` döndürür.

- **Çekirdek sayfasına sekme:** `ankamon.ext.Extensions.addPageTab(sayfa, {key, label, feature, before?, help?, create(page)})`
  — şimdilik `"anomalies"` (Sağlık). Sekme yetkili kullanıcıda kurulur; ağaç yaprağı ve sayfanın görünürlüğü (yalnız bu
  sekmeye yetkili kullanıcı da sayfayı görür) kendiliğinden gelir; `help` Sağlık ▸ Yardım ▸ Kılavuz'a eklenen HTML bölümü.

- **Sol menü sayfası:** `ankamon.ext.Extensions.addPage({id, label, icon, feature, parent?, tabs?, create(user)})` —
  `ui.Shell` PAGES biçimi; `create` bir `ankamon.page.Base` döndürür. `parent` yoksa sayfa kökte "Sistem"den önce durur;
  ağaç, üst yol gösterimi ve sekme yaprakları çekirdek sayfalarındaki gibi kendiliğinden gelir.

- **Wi-Fi Monitör güvenilir listesi:** `ankamon.ext.Extensions.addWifiTrustedAction({label, hint, run(rows)})` — pencerenin
  düğme satırına düğme; `run` işaretli kayıtlarla (`{id, kind, value, label, device_id, device_name}`) çağrılır.
- **Ekran köprüsü yolları:** `worker/screen_routes.py` içinde `ROUTES(lookup, ssh_opts)` → `[(desen, handler, kwargs), …]`
  ekran köprüsüne (`/screen/ws/...`, tornado) WebSocket yolu ekler; eklentinin `worker/` dizini import yoluna eklenir.
  Bkz. worker `ankamon.ext.screen_routes` (örnek: ankamon-wifi, `/screen/ws/wifi/<id>`).
- **Cihaz kimliği satırları (kilit ekranı):** `worker/device_identity.py` içinde `ROWS(conn, device_ids)` →
  `{device_id: [[ad, değer], …]}` — Ekranı kilitle'de cihazın kilit ekranındaki kimlik bilgisine satır eklenir (kod adının
  altına; boş değerler atlanır). Bkz. worker `ankamon.ext.device_identity_rows`.
- **Ayarın çekirdekten dolması:** `extension.json` ayarında `"default_from": "organization.name"` — alan boşken çekirdek ayarının
  değeri gösterilir ve `Core\Extensions::setting` onu döndürür (ör. Ayarlar ▸ Kuruluş); aynı değer kaydedilirse izlemeyi sürdürür.

Yeni bir eklenti noktası gerekirse çekirdeğe **genel** bir kanca eklenir. Kanca hiçbir eklentiyi
adıyla anmaz.
