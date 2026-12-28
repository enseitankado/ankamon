<!--
SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
SPDX-License-Identifier: AGPL-3.0-or-later
-->

# İşletim sistemine göre işlevler (platform tanımı)

Ankamon'un cihaz işlevleri — Akıllı Tahtalar sağ menüsü, araç çubuğu ve **Komut çalıştır** (hazır işlemler +
serbest komut) — bugüne dek hedef cihazın Linux (Pardus ETAP / Debian) olduğunu varsayıyordu. Bu dizin o
varsayımı kaldıran TANIMDIR (kullanıcı isteği 2026-11-12):

> İşlevin adı aynı kalır; işlevi yerine getirecek komut / algoritma / kod tabanı hedef cihazın işletim
> sistemi ailesine göre **kendiliğinden** seçilir. Bir ailede uygulaması olmayan işlev o ailedeki cihazlarda
> çalıştırılmaz (menüde devre dışı ya da yalnız destekleyen cihazlara uygulanır, worker "Atlandı" yazar).

## 1. İşletim sistemi aileleri

| Aile | Kapsam | Uzaktan erişim | Betik kabuğu | Hazır işlem betiği |
|---|---|---|---|---|
| `linux` | Debian tabanlılar: Pardus ETAP, Debian, Ubuntu… | SSH | bash | `run.sh` |
| `windows` | Windows 10/11 | OpenSSH Sunucusu | PowerShell | `run.ps1` |
| `macos` | macOS | SSH (Uzaktan Giriş) | bash | `run.macos.sh` |
| `other` | ağ cihazı, gömülü, tanınmayan | — | — | — |

Cihazın ailesi şu sırayla belirlenir (SQL `device_os_family(id)`, göç 052 — PHP ve worker aynı fonksiyonu kullanır):

1. **Elle seçim** — Düzenle ▸ İşletim sistemi (`devices.os_family`),
2. **SSH ile toplanan bilgi** — `facts.os_name` (ör. "Pardus ETAP GNU/Linux 23"),
3. **Ağ taraması tahmini** — Varlıklar'daki `os_guess` (nmap; ör. "Microsoft Windows 10 1709 - 21H2"),
4. hiçbiri yoksa `default_family` (`linux` — Akıllı Tahtalar bugüne dek ETAP'tı).

**İstemci ekleme (katılım) ailesi:** Linux katılımı çekirdektedir; öteki ailelerin katılımını (betik, komut, paket kararı,
talimat) o aileyi sağlayan eklenti verir (`backend/src/Core/EnrollFamilyProviders.php`; kullanıcı isteği 2026-12-10 — Windows:
ankamon-windows). Ailenin `enroll_ext` alanı o eklentinin adıdır: eklenti yüklü değilken ya da kapalıyken bilgisayar yine
tanınır (işletim sistemi tespiti çekirdekte) ve «<enroll_ext> eklentisi Ankamon'da yüklü değil veya etkin değil; bu nedenle
Ankamon'a bir <label> cihazını ekleyemezsiniz» iletisi gösterilir.

## 2. İşlev kataloğu — `catalog.json`

Her işlev: `id`, `title`, `menu` (sağ menü / araç çubuğu madde adları — `DeviceOps.menuButton` anahtarı, cihaz sayısı eki
olmadan), `jobs` (worker görev türleri) ve `impl` (aile → uygulamanın kısa tanımı). `impl`'de adı olmayan aile o işlevi
**desteklemez**. Katalogda hiç geçmeyen menü maddesi / görev türü `unknown_function_families` ailelerinde (Linux) çalışır —
eklentilerin eski maddeleri böylece güvenle Linux'ta kalır. Eklenti kendi işlevlerini `ext/<ad>/platforms.json`'da
(`{"functions": [...]}`, aynı biçim) tanımlar: backend (`Core\Platforms`) ve worker (`ankamon/platforms.py`) kataloğa ekler —
böylece eklentinin menü maddesi ve görev türü (ör. `Core\JobTypes` ile kaydettiği) hangi ailelerde çalıştığını bildirir.

Yeni bir aile için bir işlevi uygulamak:

- **Hazır işlem** (actions/<kimlik>/): o ailenin betiğini ekle (`run.ps1`, `run.macos.sh`). Worker hedefin ailesine göre
  betiği seçer; betiği olmayan ailedeki hedef "Atlandı" olur. `GET /api/actions` her işlemin `platforms` listesini verir.
- **Eklentiden aile eki** (kullanıcı isteği 2026-12-04): eklenti, başka yerde tanımlı (çekirdek) hazır işleme bir ailenin
  betiğini `ext/<ad>/actions/<kimlik>/run.ps1` olarak ekler — bu dizinde `action.json` OLMAZ (yeni işlem değildir). Betik
  önce işlemin kendi dizininde aranır, yoksa ETKİN eklentilerde (`Core\Platforms::actionScript`, worker
  `platforms.action_script`; web terminal ve katılım betiği de aynı yoldan alır). Menü işlevine aile eklemek için
  eklentinin `platforms.json`'unda aynı `id` ile yalnız `impl` verilir: kataloğdaki işleve eklenir, var olan tanım
  ezilmez. Örnek: Windows betikleri (sistem bilgisi, kapat/yeniden başlat, hesap kilidi, WoL hazırlığı) Windows
  eklentisindedir (`ext/windows`); eklenti yoksa bu işlevler Windows cihazlarda devre dışıdır.
- **Serbest komut**: Komut çalıştır penceresinde seçili cihazlarda bulunan HER aile için ayrı komut kutusu açılır
  (Linux/macOS: bash, Windows: PowerShell); her cihaza kendi ailesinin komutu gider.
- **Özel görev türü** (screen_lock, whoami…): worker'daki uygulamayı aileye göre dallandır ve `impl`'e aileyi ekle.
- **Oturum ve hesap işlevleri** (kullanıcı isteği 2026-12-10): Oturumları sorgula (`whoami`), Oturum sütunu yoklaması,
  hesap listesi (`accounts`), Oturumu kapat / kilitle — Linux dışı ailenin betiği eklentide `ext/<ad>/session/<ad>.<uzantı>`
  (`whoami`, `probe`, `accounts`, `logout`, `lock`; worker `platforms.ext_session_script`, çıktı sözleşmesi
  `worker/ankamon/executor/session_family.py`). Hepsi Ansible kapısından, betik uzak komutun standart girdisinden gider.
  Kullanıcı/oturum'un hazır işlemleri (Parola ayarla, Kullanıcı ekle/sil, Hesabı kilitle, Kilitli hesaplar) Linux'ta
  Ansible kapısından çalışır (runner `_GATE_ACTIONS`, `stream.run_gate`); Windows'ta bütün hazır işlemler canlı akar, uzun ya da
  parola taşıyan betik standart girdiden gider (`stream.remote_command`; kullanıcı isteği 2026-12-20). Oturum aç (`session_login`) yalnız Linux: Windows'ta
  oturum hesabın parolası olmadan uzaktan açılamaz.
- **Başarım görünümü** (Ekranlar; kullanıcı isteği 2026-12-20): Linux dışı ailenin ajanı eklentide `ext/<ad>/perf/agent.<uzantı>`
  (worker `platforms.ext_perf_agent`); `screen/perf.py`'deki /proc döngüsünün satırlarını basar, girdi kapanınca çıkar.
- **Dosyalar menüsü** (kullanıcı isteği 2026-12-13: Dosya yöneticisi, Bilgisayarlar arasında kopyala, Dosyaları dağıt/topla,
  Yedekle/Geri al): Linux dışı ailenin betikleri eklentide `ext/<ad>/session/files_<işlem>.ps1` (ortak başlık `files_common.ps1`,
  tar yazıcı `files_tarw.ps1`, yedek `files_backup/restore.ps1`, boyut `homesize.ps1`); çekirdek `files/remote.win_ssh_command`
  bulur. Arayüz yolları POSIX biçimindedir: `/` = sürücüler, `/C:/…` = `C:\…`, sanal `/home` = `C:\Users` (ev dizinleri). Dosya
  yöneticisi sshfs ile (Windows OpenSSH SFTP; kök sürücüleri listeler). Neden kendi tar yazıcısı: `tar.exe` (bsdtar) yol
  bağımsız değişkenlerini ANSI kod sayfasından geçirir (1252'de ş/ğ/ı bozulur) — paketleme (kopyalama kaynağı, toplama, yedek)
  .NET ile UTF-8 pax yazar; açma (`tar --options hdrcharset=UTF-8`) ve `Set-Location` ile çalışır. Komut satırına (cmd.exe
  kabuğunda 8191 karakter) sığmayan betik cihaza `%ProgramData%\Ankamon\fs` altına bir kez yazılır, `-File` ile çalışır
  (İstemciyi kaldır ▸ «Kurulum kayıtları» siler). Windows yedeği profil klasörüdür (`.ankamon-hesap.json` meta `family: windows`);
  geri almada hesap var olmalıdır (parola özeti yedeklenemez; hiç oturum açmadıysa profili oluşturulur), yalnız yönetici geri alır. Windows cihazlar toplu
  dağıtmada köprü (SFTP/curl) kaynağı ya da alıcısı olmaz.

## 3. Uygulama noktaları

- `db/migrations/052_device_os_family.sql` — `devices.os_family`, `device_os_family()`, `device_os_source()`.
- `backend` — `DevicesApi` her cihaza `os_family`, `os_source`, `os_name` ekler; `GET /api/platforms` kataloğu verir;
  `ActionsApi` işlem başına `platforms`.
- `worker/ankamon/platforms.py` — katalog okuma, hedeflerin ailesi, destek denetimi; `runner` desteklenmeyen hedefi
  `skipped` yazar, komut/işlemde aileye göre betik + kabuk seçer (`runner/stream.py` `shell`).
- `frontend ankamon.ui.devices.Platforms` — sağ menü ve araç çubuğu maddelerini seçili cihazların ailesine göre süzer:
  hiçbir cihaz desteklemiyorsa madde devre dışı (ipucu hangi ailede tanımsız olduğunu söyler), kısmen destekliyorsa yalnız
  destekleyen cihazlara uygulanır.

## 4. İstemciyi kaldır — `client-unenroll/`

Varlıklar / Akıllı Tahtalar sağ menüsü «İstemciyi kaldır…» (göç 096) yönetilen istemciyi Ankamon'dan çıkarır: seçilen
Ankamon izleri cihazdan kaldırılır, sonra cihaz kaydı silinir; cihaz standart ağ varlığı olarak kalır ve kendiliğinden
yeniden istemci yapılmaz (`device_unenrolled(mac)`; katılım onayı, Cihaz ekle ve varlığa uzak bağlantı bilgisi girmek engeli
kaldırır).

- `client-unenroll/items.json` — maddeler (kimlik, sıra, `phase` remote/final, varsayılan, uyarı, ipucu, aileye göre ipucu,
  `action`, `env`, `requires_env`); alanların anlamı dosyanın `_comment`'inde. Tek kaynak: backend `Core\ClientUnenrollItems`
  (onay penceresi, görev doğrulaması) ve worker `executor/client_unenroll.py` (yürütme).
- Madde betiği aile ekiyle: `<id>.sh` (Linux), `<id>.ps1` (Windows), `<id>.macos.sh` (macOS). Madde yalnız betiği (ya da
  `action`'ının aile betiği) olan ailelerde sunulur.
- **Eklenti kancası:** etkin eklenti `ext/<ad>/client-unenroll/items.json` ile kendi maddesini ekler, aynı dizine koyduğu
  `<id><ek>` betiğiyle çekirdek maddeye yeni bir aile ekler (ör. Windows ekran izleme programı Windows eklentisinde);
  çekirdekte aynı kimlikli maddenin yalnız `hints`'ine katkı yapar. Çekirdek eklenti adını bilmez.
- Her madde ayrı bir uzaktan yönetim bağlantısıdır: bağlantı anahtarı en son silinir; hesap ve yönetim servisi bağlantı
  kapandıktan ~60 sn sonra çalışacak biçimde ayrık kurulur. Windows betikleri `-EncodedCommand` ile gider (8000 karakter;
  yorumlar gönderilmeden atılır — `worker/tests/test_client_unenroll.py` sığdığını denetler).
- **Kaldırma kilidi** (kullanıcı isteği 2026-12-28): görev sırada ya da çalışırken istemcide başka işlem başlatılamaz, sürenler
  kesilir. Tek kaynak veritabanındaki `device_unenroll_job(cihaz)` işlevidir (göç 139). Backend `Core\ClientUnenrolling` yeni görevi,
  terminali, dosya yöneticisini ve eklentilerin yazan rotalarını 409 ile reddeder; ekran, dosya yöneticisi ve terminal köprüleri
  açık oturumu birkaç saniyede kapatır (ekran kapanış kodu 4032). Worker (`unenroll_lock.py`) cihaza giden bağlantıları sonlandırır ve
  bağlantı kapısına (`docker/rootfs/ankamon-sshpass.sh`) işaret bırakır: kapıdan yalnız kaldırma görevinin kendisi geçer. Kapıdan
  geçmeyen yeni bir bağlantı türü eklenirse aynı işlevi kendisi sormalıdır.
- **Son teyit** (kullanıcı isteği 2026-12-28): `teyit<ek>` madde değildir; seçilen maddelerin izi kaldı mı diye cihaza bakar ve
  `KALDI|<madde>|<ne>` satırları basar (`BILGI|…`: bilgi). Kalan iz için o madde bir kez daha çalıştırılır; yine kalırsa görev
  başarısız olur, kayıt silinmez. Eklenti kendi ailesinin teyidini aynı adla ekler. Yeni madde eklenince teyit betiğine karşılığı da
  yazılır. Bağlantı anahtarı ve yönetim servisi cihazın dışından denetlenir (anahtarla giriş reddedilmeli, servis kapanmalı).

## 5. İstemci bileşenleri — `client-components.json`

İstemciye kurulumda ya da sonradan kurulan, cihazda kalıcı iz bırakan her parçanın (katılım betiği, sensör sunucusu, log
iletimi, ekran istemcisi, uzaktan uyandırma…) sürümü bu katalogdan izlenir (kullanıcı isteği 2026-12-21). Amaç: eski
yöntemle kurulmuş istemciyi hızla bulmak. God mode açıkken cihaz penceresinin «İstemci» sekmesi her parçanın cihazdaki ve
Ankamon'daki sürümünü yan yana gösterir (godmode eklentisi `ComponentsApi` / `IstemciSekmesi`).

- Katalog: çekirdek `platforms/client-components.json` (Linux) + etkin eklentilerin kökündeki `client-components.json`
  (ör. Windows eklentisi). Okuyanlar: backend `Core\ClientComponents`, worker `executor/components.py`.
- Bileşen alanları: `id`, `platform` (aile), `title`, `version` (tamsayı), `date` (YYYY-AA-GG), `files` (kaynak dosyalar;
  katalogdaki `kok`e göre), `sha256` (dosyaların özeti), isteğe bağlı `action` (bileşeni kuran hazır işlem), `remove_action`
  (kaldıran hazır işlem), `packages` (Linux dağıtım paketleri), `third_party` (`id`, `title`, `latest` = Ankamon önbelleğindeki
  index dosyası: `file`, `key`, `date_key` — noktalı yol), `refresh` (güncellemek için ne yapılır — kullanıcıya gösterilir).
- **Sürüm kuralı:** `files`'tan biri değişince sürüm 1 artar, tarih bugün olur:
  `python3 scripts/ankamon-bilesen.py --guncelle` (yalnız denetim: argümansız; eklenti kataloğu için yolunu verin).
  `worker/tests/test_client_components.py` artırılmamış değişikliği yakalar.
- Cihazdaki iz: `action`'ı başarıyla biten hazır işlemden sonra worker «sürüm|tarih|kurulma anı» izini yazar — Linux
  `/var/lib/ankamon/bilesenler/<id>`, Windows `HKLM\SOFTWARE\Ankamon\Bilesenler` `<id>` değeri; `remove_action` izini siler.
  Katılım betikleri kendi izlerini kendileri yazar (`__ANKAMON_BILESEN_SURUM__` / `_TARIH__` / `_TUMU__` yer tutucuları).
- İzler, paket sürümleri (`PAKET=`), cihaz araçlarının sürümleri (`ARAC=`) ve Windows'ta üçüncü taraf ikililerin sürümleri
  (`UCUNCU=`) bilgi kartı okunurken toplanır: `devices.facts.components` = `{marks: {id: {version, date, installed_at}},
  third: {ad: sürüm}}`. «İstemciyi kaldır ▸ Kurulum kayıtları» izleri de siler.
