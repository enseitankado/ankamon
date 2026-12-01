/*
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Ankamon — ETAP akıllı tahtaları için merkezi log, izleme ve yönetim sunucusu
 * Copyright (C) 2026 Özgür Koca <ozgurkoca@gmail.com>
 * https://github.com/enseitankado/ankamon
 *
 * Bu program özgür yazılımdır: Free Software Foundation tarafından yayımlanan
 * GNU Affero Genel Kamu Lisansı'nın 3. sürümü ya da (tercihinize bağlı olarak)
 * daha sonraki herhangi bir sürümü koşulları altında yeniden dağıtabilir ve/veya
 * değiştirebilirsiniz.
 *
 * Bu program yararlı olması umuduyla dağıtılmaktadır, ancak HİÇBİR GARANTİSİ
 * YOKTUR; satılabilirlik veya belirli bir amaca uygunluk garantisi dahi
 * verilmez. Ayrıntılar için GNU Affero Genel Kamu Lisansı'na bakınız.
 *
 * Bu programla birlikte GNU Affero Genel Kamu Lisansı'nın bir kopyasını (LICENSE
 * dosyası) almış olmalısınız. Almadıysanız <https://www.gnu.org/licenses/>
 * adresine bakınız.
 *
 * Bu dosyadan (sınıf, işlev ya da işlev içi kod bloğu dahil) alınan her türlü
 * parça da AGPL-3.0-or-later ile lisanslıdır: parçayı kullanan türev eser aynı
 * lisansla yayımlanmalı, bu telif/atıf bildirimi ve değişiklik notu
 * korunmalıdır; değiştirilmiş sürüm ağ üzerinden hizmet olarak sunulursa
 * kullanıcılarına kaynak kodu sunulmalıdır (AGPLv3 madde 4, 5, 7(b) ve 13).
 */

/**
 * Sağlık ▸ Yardım ▸ Kılavuz (bkz. page.Anomalies): Sağlık bölümünün her sekmesini, ekrandaki sekme/düğme/sütun adlarıyla
 * adım adım anlatır (kullanıcı isteği 2026-11-26: "Sağlık ▸ Yardım içeriğini kodun son haline göre yeniden yaz").
 * Takvim değerleri sabit yazılmaz — /api/diagnose'un schedule alanından (yöneticinin ayarı ya da sunucunun .env'i:
 * DIAGNOSE_INTERVAL_DAYS, DIAGNOSE_RETRY_HOURS) ve şu an denetlenemeyen cihazlardan okunur. Düzey ve yol rozetleri
 * ekrandakilerle aynı kaynaktan (page.Diagnose.LEVEL, ui.health.Status.PATH). Denetimlerin tek tek listesi burada
 * tekrarlanmaz: Yardım ▸ Denetim türleri (ui.health.Catalog — sürekli izleme türleri koddan, SSH başlıkları SSH_GROUPS).
 * Kodda karşılığı olmayan iddia yazılmaz; bir sekmenin düğmesi/sütunu değişirse buradaki adı da değiştirilir.
 */
qx.Class.define("ankamon.page.MaintenanceHelp", {
  extend: ankamon.page.Base,

  construct(user) {
    super(user, null);
    this._actions.exclude();
    this.__html = new qx.ui.embed.Html("").set({
      overflowX: "hidden", overflowY: "auto", backgroundColor: "surface", textColor: "text-primary-on-surface",
      decorator: new qx.ui.decoration.Decorator().set({ width: 1, color: "app-border", radius: 4 })
    });
    this.add(this.__html, { flex: 1 });
    this.__html.setHtml(this.__render(null));
  },

  members: {
    __html: null,

    async _refresh() {
      let sc = null;
      if (this._can("diagnose")) {
        try {
          sc = (await ankamon.io.Api.get("/diagnose")).schedule;
        } catch (e) {
          sc = null; // kılavuz takvim bilgisi olmadan da okunur
        }
      }
      if (!this.isDisposed()) {
        this.__html.setHtml(this.__render(sc));
      }
    },

    __render(sc) {
      const esc = s => qx.bom.String.escape(String(s ?? ""));
      const days = sc ? sc.interval_days : 7;
      const retry = sc && sc.retry_hours ? sc.retry_hours : 6;
      const early = Math.round(days * 0.85 * 10) / 10;
      const badge = (color, text) => `<span class="b" style="background:${color}">${text}</span>`;
      const L = ankamon.page.Diagnose.LEVEL;
      const lv = k => badge(L[k].color, L[k].text);
      const P = ankamon.ui.health.Status.PATH;
      const path = k => badge(P[k].color, P[k].text);
      let now = "";
      if (sc) {
        now = `<div class="v"><span class="t">Şu an</span>${esc(sc.devices)} kayıtlı cihaz; ` +
          (sc.never_scanned ? `${esc(sc.never_scanned)} cihaz henüz hiç uzak bağlantıyla denetlenmedi (açık olduklarında sırayla denetlenir). ` : "") +
          (sc.failing && sc.failing.length
            ? `son denemesi başarısız olan: <b>${esc(sc.failing.join(", "))}</b> — ${esc(retry)} saatte bir yeniden denenir.`
            : "son denemesi başarısız olan cihaz yok.") + "</div>";
      }
      return `<div class="mh">
<style>
.mh{font:13px/1.6 sans-serif;padding:6px 18px 24px;max-width:1000px}
.mh h3{font-size:15px;margin:22px 0 6px;padding-bottom:3px;border-bottom:1px solid rgba(128,128,128,.35)}
.mh h4{font-size:13px;margin:14px 0 4px}
.mh table{border-collapse:collapse;width:100%;margin:4px 0}
.mh th,.mh td{border:1px solid rgba(128,128,128,.3);padding:5px 8px;text-align:left;vertical-align:top}
.mh th{background:rgba(128,128,128,.12);font-weight:600;white-space:nowrap}
.mh ul,.mh ol{margin:4px 0;padding-left:22px}
.mh li{margin:2px 0}
.mh .b{display:inline-block;min-width:62px;padding:0 8px;border-radius:10px;color:#fff;font-weight:600;text-align:center;font-size:12px}
.mh .v{border-left:5px solid rgba(128,128,128,.55);background:rgba(128,128,128,.08);padding:8px 12px;margin:10px 0;border-radius:3px}
.mh .v .t{display:block;font-weight:700;margin-bottom:2px}
.mh .q{font-weight:700;margin-top:10px}
.mh code{font-size:12px}
</style>

<h3>Sağlık ne işe yarar?</h3>
<p><b>Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi</b>'nin Sağlık bölümü, cihazlarda arızaya dönüşmeden önce fark edilmesi gereken donanım, yazılım ve ağ sorunlarını bulur ve
"hangi cihazda ne yapmam gerekiyor?" sorusunu cevaplar. Sol menüde <b>Sağlık</b>'a basınca her zaman <b>Durum</b>
açılır; sekmeler (<b>Durum, Denetle, Geçmiş, Bildirimler, Yardım</b>) sol menüde Sağlık'ın altında da durur. Sayfa
açıkken 30 saniyede bir kendiliğinden tazelenir; ayrıca <i>Yenile</i> düğmesi yoktur.</p>

<h3>Bulgular nereden gelir? (Yol sütunu)</h3>
<table>
  <tr><th>Yol</th><th>Nasıl bakılır</th><th>Ne zaman</th><th>Ne üretir</th></tr>
  <tr><td>${path("watch")}<br>${path("watchOther")}</td>
    <td><b>Sürekli izleme.</b> Ankamon cihaza <b>bağlanmaz</b>: cihazın gönderdiği loglardan, cihazın 9100 portundan
    okuduğu ölçümlerden ya da daha önce toplanmış bilgiden çıkarır. Logdan beslenmeyen kurallarda (ör. sensör ölçümü,
    ETAP sunucusu kaydı) Yol <i>İzleme</i> yazar.</td>
    <td>Sürekli; kurala göre dakikada bir ya da birkaç dakikada bir (her kuralın sıklığı Denetim türleri'nde).</td>
    <td>Başlangıcı ve bitişi olan kayıt: ne zaman başladı, sürüyor mu, ne zaman bitti.</td></tr>
  <tr><td>${path("ssh")}</td>
    <td><b>SSH denetimi.</b> Ankamon cihaza root olarak SSH ile girer, yalnız okuma yapan komutlarla ölçer
    (cihazda hiçbir şey değiştirilmez).</td>
    <td>Her cihaz en az ${esc(days)} günde bir kendiliğinden; istenince <b>Denetle</b> sekmesinden.</td>
    <td>Denetim anının fotoğrafı: o an diskin, servislerin, güncellemelerin durumu.</td></tr>
</table>
<p>Sürekli izleme gelip geçen olayları iyi görür (ağ kopması, kaba kuvvet girişimi, sıcaklık yükselmesi, elektrik
kesintisi, oturumsuz açık kalma); uzak bağlantı ise ancak cihaza girince görülenleri (SMART, bekleyen güncellemeler,
başarısız servisler, boş alan). Aynı soruya iki ayrı cevap verilmesin diye sürekli ölçülebilenler (BIOS pili, saat
eşitlemesi) yalnız sürekli izlemede bakılır. Cihaz kapalıyken sürekli izleme kayıtları kalır (ağ kopması gibi
bazıları bağlantı gelince geriye dönük yazılır); uzak bağlantı denetimi ise cihaz açılınca yapılır.</p>

<h3>Düzeyler</h3>
<table>
  <tr><td>${lv("bad")}</td><td>Hemen ilgilenilmeli: arıza yakın ya da cihaz ciddi biçimde etkileniyor.</td></tr>
  <tr><td>${lv("warn")}</td><td>Henüz arıza yok ama kötüye gidiyor ya da performansı düşürüyor.</td></tr>
  <tr><td>${lv("info")}</td><td>Bilinmesi yararlı; işlem gerekmeyebilir (ör. yeniden başlatma bekliyor, sensör okunamadı).</td></tr>
  <tr><td>${lv("ok")}</td><td>Bakılan hiçbir başlıkta sorun bulunmadı.</td></tr>
</table>
<p>Cihazın durumu en kötü bulgusudur. Her sürekli izleme türünün düzeyi Denetim türleri'nde yazar (yönetici
değiştirebilir); uzak bağlantı bulgularının düzeyi ölçülen değere göre belirlenir.</p>

<h3>Durum — şu an hangi cihazda ne var?</h3>
<ol>
  <li>Üstteki satır özeti verir: kaç cihazda acil / dikkat gerektiren bulgu olduğu, cihaz sayısı ve son güncelleme
      zamanı. Soldaki <b>ⓘ Bulgular nereden gelir?</b> yazısının üzerine gelince iki yolun kısa açıklaması çıkar.</li>
  <li>Üst tabloda her cihaz bir satırdır, varsayılan sıra Acil → Dikkat → Sorun yok:
    <ul>
      <li><b>Durum</b> — en kötü düzey ve o düzeydeki bulgular (ör. "Acil: SMART hatası").</li>
      <li><b>Bulgular</b> — iki yolun bütün bulguları düzeyleriyle; hiç ya da son kez denetlenemeyen cihazda
          "Uzak bağlantı: hiç denetlenmedi / denetlenemedi" eki.</li>
      <li><b>Son denetim / bulgu</b> — son uzak bağlantı denetimi ya da sürekli izlemenin en yeni bulgusu: 1 günden
          yeniyse "az önce", "12 dk önce", "3 saat önce"; eskiyse yalnız tarih.</li>
      <li><b>Açık mı</b> ve <b>Bulgu</b> (sayı) sütunları gizlidir; sütun başlığının menüsünden açılır.</li>
    </ul></li>
  <li>Bir cihazı seçin: alttaki tabloda yalnız onun bulguları görünür (seçim yokken boştur) — <b>Düzey, Bulgu, Yol,
      Kaynak, Nasıl bakıldı, Sıklık, Zaman, Ayrıntı</b>. Uzak bağlantı bulgularından burada yalnız Acil ve Dikkat
      olanlar gösterilir; Bilgi düzeyindekiler Denetle ▸ ③ Sonuçlar'dadır.</li>
  <li>Bulguya çift tıklayın: satırın bütün ayrıntısı (öneri, kaynak, nasıl ve ne sıklıkla bakıldığı) pencerede açılır.</li>
  <li>Sütun başlığına tıklamak sıralar, başlıktaki kutu süzer (elle yazın ya da ▾ ile hazır listeden seçin). Üst
      tablonun süzgeci ve sıralaması hatırlanır. İki tablo arasındaki kalın çubuk sürüklenerek boylar ayarlanır.</li>
</ol>

<h3>Denetle — cihazlara şimdi bakmak</h3>
<p>Seçtiğiniz cihazlara seçtiğiniz denetimlerle o an bakar; sonuçlar aynı sekmenin altındadır. Bölümler arasındaki
çubuklar sürüklenebilir; son seçimleriniz ve bölme boyları hatırlanır.</p>
<h4>① Cihazları seç</h4>
<ul>
  <li><b>Ara</b> kutusu ad, konum ya da IP ile süzer. <b>Tümü / Çevrim içi / Hiçbiri</b> yalnız listede görünen cihazlara uygulanır.</li>
  <li>Liste her zaman Durum'a göre sıralıdır: çevrim içi cihazlar önce. Altta kaç cihazın seçili olduğu ve kaçının
      çevrim dışı olduğu yazar — kapalı cihaz taranamaz. İlk kullanımda çevrim içi cihazlar seçili gelir.</li>
</ul>
<h4>② Denetimleri seç ve tara</h4>
<ul>
  <li><b>Tam denetim (disk sağlığı, sıcaklık, boş alan, güncellemeler, servisler…)</b> — haftalık otomatik uzak
      bağlantı denetiminin aynısı; yalnız açık cihazlarda yapılır.</li>
  <li>Altında anlık yoklanabilen sürekli izleme denetimleri sıralanır. Satır sonundaki <b>▸</b> açıklamayı açar.
      Anlık yoklama kuralın küçük betiğini SSH ile cihazda o an çalıştırır; sonucu kayıt olarak saklanmaz.</li>
  <li>Düğme seçime göre "<b>7 cihazda 3 denetim yap</b>" gibi yazar; basınca tarama başlar, düğme <i>Taranıyor…</i> olur.</li>
  <li><b>İlerleme:</b> düğmenin yanındaki ince çubuk yalnız biten cihaz sayısıyla değil, her cihazın içindeki ara
      adımlarla da (bağlanma, donanım bilgisi, disk sağlığı, çekirdek günlüğü, güncellemeler, sensörler,
      değerlendirme…) yumuşak biçimde ilerler ve geri gitmez. Yanındaki yazı ne yapıldığını söyler, ör.
      "Taranıyor: 2 / 7 cihaz tamamlandı… A2-4 — Disk sağlığı (SMART) okunuyor (3/11) · +2 cihaz". Anlık yoklamada
      adım "&lt;denetim adı&gt; yoklanıyor" diye yazar. Bitince özet çıkar: "3 cihazda 4 anomali bulundu" ya da
      "Anomali bulunmadı", ulaşılamayan cihaz sayısıyla. İlerleme ve özet yalnız o oturumda buradan başlattığınız
      taramada görünür.</li>
</ul>
<h4>③ Sonuçlar</h4>
<ul>
  <li>Üst satır uzak bağlantı denetim raporlarını yönetir: <b>Rapor</b> seçicisi ve süren denetimin ilerlemesi ("Denetleniyor: …" —
      ② ile aynı ara adımlı gösterim).</li>
  <li><b>Rapor</b> seçicisinde önce <b>Son durum — tüm cihazlar</b> gelir: denetlenmiş her cihazın en son denetimi,
      hangi taramada yapılmış olursa olsun. Altında tek tek taramalar (en yeni 30): tarih, <i>otomatik</i> ya da
      <i>elle: kullanıcı</i>, cihaz sayısı, denetlenemeyen sayısı.</li>
  <li>Tablo üç kaynağı birlikte gösterir: seçili raporun tam denetim sonuçları, son anlık yoklama ve şu an süren
      sürekli izleme bulguları. Sütunlar: <b>Cihaz, Denetim, Sonuç, Ayrıntı, Kaynak, Zaman</b>. <b>Kaynak</b>
      sonucun nereden geldiğini yazar (uzak bağlantı, Ankamon'un topladığı sensör ölçümleri ya da cihazın gönderdiği loglar).</li>
  <li><b>Sonuç</b>: tam denetimde Acil / Dikkat / Bilgi / Sorun yok, Ulaşılamadı, Sırada, Denetleniyor; anlık
      yoklamada Var / Yok / Taranamadı; sürekli izlemede Sürüyor.</li>
  <li><b>Yalnız sorunlular</b> (varsayılan işaretli) sorunsuz satırları gizler. Satıra çift tıklayın: satırın tamamı
      (öneri dahil) pencerede.</li>
</ul>

<h3>Antivirüs — cihazlarda zararlı taraması</h3>
<ul>
<li><b>Nereden başlatılır?</b> Bu sekmede <b>Tarama başlat…</b>, cihazın sağ menüsünde <b>Dosyalar ▸ Antivirüs taraması…</b>, dosya yöneticisinde soldaki
 kart ya da sağ tık menüsü (seçili öğeler ya da görüntülenen klasör), <b>Sistem ▸ Zamanlanmış görevler</b>.</li>
<li><b>Nerede taranır?</b> Küçük dizin ve belleği az cihaz <b>merkezde</b> (dosyalar şifreli bağlantıyla Ankamon'a akar, cihaza kurulum yok); büyük dizin ve tam
 tarama <b>cihazda</b> (motor ve imzalar Ankamon'dan dağıtılır, ağsız ve yalnız okuma yetkili birimde çalışır); Windows'ta <b>Microsoft Defender</b>.</li>
<li><b>Sıra (tam tarama):</b> kullanıcı dosyaları, takılı ve ek diskler, geçici yerler, çalışan süreçler, başlangıç yerleri (cron, systemd, autostart, /usr/local),
 paket dışı sistem dosyaları, en son paket dosyaları. Bağlı olmayan disk bağlanmaz, ağ paylaşımı taranmaz.</li>
<li><b>Durumlar:</b> Sırada, Sürüyor, Duraklatıldı, Cihaz kapandı (açılınca kaldığı dosyadan sürer), Yarım (tarama sürerken disk çıkarıldı), Bitti, Hata, İptal edildi.
 Cihaz başına tek tarama. Ankamon ya da bu sayfa kapansa da cihazdaki tarama sürer.</li>
<li><b>Kaynak kullanımı:</b> beş kademe, çalışırken değişir; ders saatinde ya da açık oturumda «Çok düşük»e iner. Yerel taramada bellek (yaklaşık 1–1,2 GB)
 kademeyle azalmaz; yeterli boş bellek yoksa yerel tarama başlamaz.</li>
<li><b>Bulunursa:</b> dosyaya dokunulmaz, bildirilir. <b>Karantinaya al</b> onaylıdır ve geri alınır; sistem paketine ait dosyada ayrıca uyarılır. Dosya taramadan
 sonra değiştiyse karantinaya alınmaz. <b>Hangi cihazlarda?</b> aynı içeriğin görüldüğü cihazları listeler.</li>
<li><b>Özet havuzu:</b> Ankamon'un kendi taradığı sistem dosyaları başka cihazda yeniden taranmaz. Yeni imza çıkınca karar belirlenen gün boyunca «yeniden taranacak»
 olarak geçerlidir; yalnız <b>referans cihazdaki</b> kopya yeniden taranır. Kullanıcı dosyalarının özetleri havuza girmez.</li>
<li><b>Sınırlar:</b> 100 MB üstü dosya, parolalı arşiv ve okunamayan dosya taranmaz, ayrı sayılır. «Zararlı bulunmadı» cihazın temiz olduğunu kanıtlamaz (2022
 ölçümünde tespit yaklaşık %60). Tamamen ele geçirilmiş cihaz yanlış bilgi verebilir.</li>
</ul>

<h3>Geçmiş — sürekli izleme kayıtları</h3>
<ol>
  <li>Üstteki <b>Rapor dönemi</b>ni seçin: Son 24 saat, Son 7 gün, Son 30 gün (varsayılan), Son 90 gün, Son 1 yıl, Tümü.</li>
  <li>Üst tablo cihaz × bulgu özetidir: <b>Cihaz, Anomali, Sayı, Toplam süre, En uzun, Son başlangıç, Şu an</b>.
      Başlığın ve hücrenin üzerine gelince ne anlama geldiği yazar. Toplam süre döneme kırpılır.</li>
  <li>Bir özet satırı seçin: alt tablo o cihazın o bulgusuna süzülür; seçim kalkınca bütün kayıtlar görünür.
      Süzgeçler saklanmaz: sekmeye her girişte bütün sütunların süzgeci temizdir.</li>
  <li>Alt tablo tek tek kayıtlardır: <b>Cihaz, Bulgu, Durum</b> (Sürüyor / Bitti)<b>, Kaynak, Başlangıç, Bitiş, Süre,
      Ayrıntı</b>. Satıra çift tıklayın: kaydın tamamı ve "Bu bulgu nedir?" açıklaması.</li>
</ol>
<p>Kayıtlar cihaz ya da logları silinse de kalır. Zaman içindeki ölçüm grafikleri (sıcaklık, işlemci, bellek, disk,
ağ) varlık grubunun altındaki <b>Sensörler</b>'dedir.</p>

<h3>Bildirimler — telefona ntfy bildirimi</h3>
<ol>
  <li><b>ntfy konusu</b>: <b>Sunucu</b> (varsayılan https://ntfy.sh) ve <b>Konu</b> girin; <b>Öner</b> kuruluş adı ve
      kodundan kısa bir konu üretir. <b>Kaydet</b>, sonra telefondaki ntfy uygulamasında ▸ + ▸ aynı konuya abone olun
      ve <b>Deneme gönder</b>. Konu adı parola gibidir: bilen herkes bildirimleri okuyabilir; kısa konu için uyarı çıkar.</li>
  <li><b>Kurallar</b> ▸ <b>Yeni kural</b> (ya da satırı seçip <b>Düzenle</b> / <b>Sil</b>). Pencerede:
    <ul>
      <li><b>Ne zaman gönderilsin</b>: <i>Anomali başlayınca</i> (her yeni kayıt için hemen) ya da <i>Düzenli özet</i>
          (seçilen aralıkta süren kayıtlar cihaz ve tür başına sayılarak tek bildirimde).</li>
      <li><b>Tekrar sınırı</b> (anlık gönderimde): aynı bilgisayar + aynı türde ne sıklıkla bildirim gidebileceği;
          yeni kuralda varsayılan <b>Aynı bilgisayar + tür: 1 günde bir</b>. Özette bunun yerine <b>Özet sıklığı</b>
          (varsayılan 3 saatte bir). <b>Saatte en çok</b>: kuralın bir saatte gönderebileceği en çok bildirim.</li>
      <li>① <b>Bilgisayarlar</b>: <b>Tüm cihazlar (ileride eklenecekler dahil)</b> yeni kuralda işaretli gelir; kural
          sonradan Ankamon'a eklenen cihazları da kendiliğinden kapsar. İşareti kaldırırsanız listeden en az bir
          bilgisayar seçmelisiniz.</li>
      <li>② <b>Anomali türleri</b>: hiçbiri işaretli değilse bütün türler (ileride eklenecekler dahil).</li>
    </ul></li>
  <li>Kurallar tablosunda <b>Bilgisayarlar</b> ve <b>Anomali türleri</b> tek öğede adı, birden çoğunda sayıyı yazar
      ("12 bilgisayar", "5 anomali türü", "Tüm cihazlar", "Tüm türler"); hücrenin üzerine gelince tam liste çıkar.</li>
  <li>Bildirim ayrıntılıdır: cihaz (takma ad · bilgisayar adı · IP), konum, sorun, ne zaman başladığı, ölçüm /
      ayrıntı, ne demek olduğu, öneri, Ankamon'da bakılacak yer ve kural adı. Özet bildirimi dönemi ve cihaz başına
      tür × sayıyı listeler. Bu metin seçilen ntfy sunucusuna gönderilir.</li>
  <li><b>Ağa yeni eklenen cihaz</b> türü tek bir bilgisayara bağlı değildir: kuralda bu tür işaretliyse ① Bilgisayarlar
      seçimi ne olursa olsun ağda ilk kez görülen her cihaz için bir bildirim gider. Ankamon bir ağı <b>1 hafta</b>
      izledikten sonra çalışır; ilk hafta bulunan cihazlar "yeni" sayılmaz. Genel bakış ▸ Öneriler'deki düğme bu kuralı
      hazır doldurulmuş açar.</li>
  <li><b>Gönderilen bildirimler</b>: <b>Zaman, Kural, Cihaz, Başlık, Metin, Durum</b> (Gönderildi / Hata); <b>Seçilenleri sil</b>,
      <b>Tümünü sil</b> yalnız buradaki kaydı siler, telefona ulaşmış bildirimi değil.</li>
</ol>

<h3>Yardım</h3>
<ul>
  <li><b>Kılavuz</b> — bu sayfa.</li>
  <li><b>Denetim türleri</b> — Ankamon'un baktığı bütün denetimler: <b>Denetim, Yol, Kaynak, Sıklık, Bulgu düzeyi,
      Anlık taranır, Nasıl bakılır, Ne arar</b>. Eklentilerin denetimleri adının yanında eklenti adıyla görünür.
      Satıra çift tıklayın: bütün ayrıntı. Yönetici aynı pencerede sürekli izleme türünün <b>Sıklık</b>, <b>Bulgu
      düzeyi</b> ve <b>Anlık taranır</b> ayarını, uzak bağlantı satırlarında otomatik denetim aralığını (gün; bütün
      başlıklar için ortak) değiştirir; değiştirilen değerin yanında "(ayarlı)" yazar, <b>Varsayılana dön</b> geri alır.</li>
</ul>

<h3>Uzak bağlantı denetimi ne zaman yapılır?</h3>
<table>
  <tr><th>Elle</th><td><b>Denetle</b> ▸ ② <i>Tam denetim</i> seçili cihazları (açık olanların hepsi için ①'de <b>Çevrim içi</b>)
    denetler (aynı anda kaç cihaz: sunucunun boş işlemci/belleğine göre). <b>Sistem ▸ Zamanlanmış
    görevler</b>'den belli zamanlara da kurulabilir.</td></tr>
  <tr><th>Otomatik</th><td>Her cihaz <b>en az ${esc(days)} günde bir</b> kendiliğinden denetlenir. Saat cihaz başına
    işler: son başarılı denetimden ~${esc(early)} gün geçince sunucu boştayken (düşük işlemci yükü, yeterli boş bellek,
    az ağ trafiği) denetlenir; ${esc(days)} gün dolunca eşikler gevşer, bir gün daha geçerse sunucu meşgul olsa da
    denetlenir. Aralığı yönetici Denetim türleri'nden değiştirir.</td></tr>
  <tr><th>Neden çoğu otomatik<br>tarama 1-2 cihazlık?</th><td>Otomatik tarama yalnız zamanı gelen cihazları kapsar ve
    cihazlar farklı günlerde açıldığından zamanları farklıdır. "Son durum — tüm cihazlar" hepsini birlikte gösterir.</td></tr>
  <tr><th>Kapalı cihaz</th><td>Denetlenemez; açıldığı ilk uygun anda denetlenir.</td></tr>
  <tr><th>Denetlenemeyen cihaz</th><td>Bağlanılamayan cihaz (ör. "SSH parolası reddedildi") <b>${esc(retry)} saatte bir</b>
    yeniden denenir; düzelene dek Durum'da "Uzak bağlantı: denetlenemedi", raporda <i>Bağlanılamadı</i> görünür.</td></tr>
</table>
${now}

<h3>Uzak bağlantı denetimi nasıl çalışır?</h3>
<ul>
  <li>Ankamon her cihaza root olarak <b>tek bir SSH bağlantısı</b> açar (cihaz başına birkaç saniye) ve yalnız okuma
      yapan komutlar çalıştırır: donanım bilgisi, disk SMART değerleri, son 7 günün çekirdek günlüğü, donanım
      sensörleri, disk doluluğu, paket durumu. <b>Cihazda hiçbir şey değiştirilmez</b>; güncelleme listesi bile
      yenilenmez (<code>apt update</code> çalıştırılmaz), cihazdaki mevcut liste okunur.</li>
  <li>Toplanan donanım bilgisi cihazın Bilgi kartını da tazeler.</li>
  <li>Bazı denetimler cihazı diğerleriyle kıyaslar (RAM, disk boyutu, son 24 saatin işlemci sıcaklığı); sıcaklık
      Ankamon'un sürekli topladığı ölçümlerden hesaplanır. Başlıkların ve eşiklerin listesi: <b>Denetim türleri</b>.</li>
  <li>Raporlar veritabanında saklanır, kendiliğinden silinmez; eskileri <b>Sistem ▸ Disk kullanımı ▸ Bakım
      raporları</b>'ndan silinebilir.</li>
</ul>

<h3>Kim neyi görür?</h3>
<ul>
  <li>Sürekli izleme (Log / İzleme bulguları, Geçmiş, Bildirimler) ve uzak bağlantı denetimi (tam denetim, raporlar)
      ayrı yetkilerdir; kullanıcı yalnız yetkili olduğu yolu ve sekmeleri görür. Bildirim kuralını değiştirmek ayrıca
      bildirim yetkisi, denetim ayarlarını değiştirmek yöneticilik ister.</li>
  <li>Yalnız belirli varlık gruplarına yetkili kullanıcılar Sağlık'ın bütün sekmelerinde yalnız o grupların cihazlarını görür.</li>
</ul>

<h3>Sık karşılaşılan durumlar</h3>
<div class="q">Bir cihaz hep "denetlenemedi — SSH parolası reddedildi" görünüyor.</div>
<p>Ankamon cihaza genel root parolasıyla (Ayarlar ▸ SSH erişimi) giremiyor: o cihazda root parolası değiştirilmiş.
Cihazın şu anki root parolasını biliyorsanız cihazın sağ menüsünden <b>Oturumlar ▸ Parola ayarla… ▸ Yönetici
hesapları</b> ile kaydedin; Ankamon o cihaza bundan sonra bu parolayla girer ve bir sonraki denemede (en geç
${esc(retry)} saat içinde ya da hemen <b>Denetle</b>'den) durum düzelir.</p>
<div class="q">"SSH ile ulaşılamadı / zaman aşımı".</div>
<p>Cihaz o anda ağdan düşmüş ya da kapanıyor olabilir; bir sonraki denemede genellikle düzelir. Sürüyorsa cihazın ağ
bağlantısını ve SSH servisini denetleyin.</p>
<div class="q">Bir cihaz raporda hiç yok.</div>
<p>O cihaz henüz hiç denetlenmedi (hep kapalıydı ya da yeni eklendi). Açıkken <b>Denetle</b>'den hemen denetlenebilir.</p>
<div class="q">Bulguyu giderdim, Durum hâlâ eski.</div>
<p>Uzak bağlantı bulgusu denetim anının durumudur: <b>Denetle</b>'den yeniden denetleyin, sonuç Durum'a ve "Son durum"a
hemen yansır. Sürekli izleme bulgusu ise koşul ortadan kalkınca kuralın bir sonraki turunda kendiliğinden biter.</p>
<div class="q">Denetle ▸ ②'de bir denetim türü yok.</div>
<p>Yalnız cihazda anlık yoklaması olan ve <i>Anlık taranır</i> ayarı açık türler listelenir (Denetim türleri ▸ Anlık
taranır sütunu). Tam denetim seçeneği yalnız uzak bağlantı denetimi yetkisi olanlara görünür.</p>
</div>`;
    }
  }
});
