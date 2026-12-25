/*
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi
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

    __kinds: null,

    async _refresh() {
      // Algılama tablosu tür tanımlarından üretilir (çekirdek + eklentiler; yöneticinin sıklık ayarı yansır).
      try {
        this.__kinds = this._can("anomalies.status") || this._can("anomalies.kinds")
          ? (await ankamon.io.Api.get("/device-health")).kinds || null : null;
      } catch (e) {
        this.__kinds = null;
      }
      let sc = null;
      if (this._can("diagnose") && this._can("anomalies.reports")) {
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

    __detectionTable(esc) {
      const kinds = Object.values(this.__kinds || {});
      if (!kinds.length) {
        return "<p>Tablo, sürekli izleme bulgularını görme yetkisi olan kullanıcıya gösterilir.</p>";
      }
      const cell = v => `<td>${esc(v || "—")}</td>`;
      const rows = kinds.sort((a, b) => a.label.localeCompare(b.label, "tr")).map(k =>
        `<tr><td><b>${esc(k.label)}</b></td>${cell(k.detector || k.source_detail)}${cell(k.trigger)}${cell(k.every)}` +
        `${cell(k.delay)}<td>${k.scan ? "Evet" : "Hayır"}</td></tr>`).join("");
      return "<table><tr><th>Anomali</th><th>Algılayıcı (veri nereden)</th><th>Ne tetikler</th><th>Kural sıklığı</th>" +
        `<th>Ne zaman fark edilir</th><th>Denetle'de anlık</th></tr>${rows}</table>`;
    },

    __render(sc) {
      const esc = s => qx.bom.String.escape(String(s ?? ""));
      const days = sc ? sc.interval_days : 7;
      const retry = sc && sc.retry_hours ? sc.retry_hours : 6;
      const badge = (color, text) => `<span class="b" style="background:${color}">${text}</span>`;
      const L = ankamon.page.Diagnose.LEVEL;
      const lv = k => badge(L[k].color, L[k].text);
      const P = ankamon.ui.health.Status.PATH;
      const path = k => badge(P[k].color, P[k].text);
      // Eklentilerin Sağlık sekmelerinin yardım bölümleri (Extensions.addPageTab help — yalnız sekmeye yetkili kullanıcıya).
      const ext = ankamon.ext.Extensions.pageTabs("anomalies")
        .filter(t => t.help && (!t.feature || this._can(t.feature))).map(t => t.help + "\n\n").join("");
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
<p>Bilgisayarlarınızda <b>bir şey bozulmadan önce</b> uyarı verir. Örneğin: disk yıpranıyor, bilgisayar çok ısınıyor,
elektrik gitti, bilgisayar gece açık kaldı. Sonunda da şunu söyler: <b>"Hangi bilgisayara bakmalıyım?"</b></p>
<p>Üstteki sekmeler: <b>Durum</b> (şimdi ne var), <b>Denetle</b> (şimdi baktır), <b>Rapor</b> (eskiden ne oldu),
<b>Bildirimler</b> (telefona haber ver), <b>Yardım</b> (bu sayfa).</p>

<h3>Renkler ne demek?</h3>
<table>
  <tr><td>${lv("bad")}</td><td>Hemen bakın. Bilgisayar bozulmak üzere ya da çok kötü durumda.</td></tr>
  <tr><td>${lv("warn")}</td><td>Acil değil ama gidişat kötü. Bu hafta bir göz atın.</td></tr>
  <tr><td>${lv("info")}</td><td>Bilginiz olsun. Çoğu zaman yapılacak bir şey yoktur.</td></tr>
  <tr><td>${lv("ok")}</td><td>Her şey yolunda.</td></tr>
</table>
<p>Bir bilgisayarın rengi, o bilgisayardaki <b>en kötü</b> sorunun rengidir.</p>

<h3>Durum — şimdi hangi bilgisayarda ne var?</h3>
<ol>
  <li>Üstteki listede her bilgisayar bir satırdır. <b>Kırmızı (Acil) olanlar en üstte</b> durur; önce onlara bakın.</li>
  <li>Bir bilgisayara tıklayın: altta o bilgisayarın sorunları görünür.</li>
  <li>Bir soruna <b>çift tıklayın</b>: sorunun ne olduğu ve ne yapmanız gerektiği yazan bir pencere açılır.</li>
  <li>Sayfa 30 saniyede bir kendiliğinden yenilenir; yenilemek için bir şey yapmanız gerekmez.</li>
</ol>

<h3>Denetle — şimdi baktır</h3>
<p>Beklemek istemezseniz bilgisayarlara hemen baktırabilirsiniz:</p>
<ol>
  <li><b>① Cihazları seç:</b> bakılacak bilgisayarları işaretleyin. <b>Çevrim içi</b> düğmesi açık olanların hepsini seçer
      (kapalı bilgisayara bakılamaz).</li>
  <li><b>② Denetimleri seç:</b> en kolayı <b>Tam denetim</b>'i bırakmaktır; diski, ısıyı, güncellemeleri hepsini kontrol eder.
      Sonra <b>"… denetim yap"</b> düğmesine basın.</li>
  <li><b>③ Sonuçlar:</b> bitince sonuçlar altta listelenir. <b>Yalnız sorunlular</b> kutusu işaretliyse sağlam olanlar gizlenir.</li>
</ol>
<p>Baktırırken bilgisayarlarda <b>hiçbir şey değiştirilmez</b>; yalnızca okunur.</p>

${ext}<h3>Rapor — eskiden neler olmuş?</h3>
<ol>
  <li>Üstten dönemi seçin (son 24 saat, 7 gün, 30 gün…).</li>
  <li>Üst listede hangi bilgisayarda hangi sorun kaç kez olmuş, toplam ne kadar sürmüş görürsünüz.</li>
  <li>Bir satıra tıklayın: altta tek tek olaylar (ne zaman başladı, ne zaman bitti) çıkar. Çift tıklarsanız ayrıntısı açılır.</li>
</ol>

<h3>Sorunlar nasıl ve ne kadar sürede fark edilir?</h3>
<p>Kayıtlar, bir şey olduğu anda değil, sunucuda zamanlayıcıyla çalışan arka plan görevi tarafından yazılır:</p>
<ol>
  <li><b>Veri toplanır:</b> cihazlar log gönderir; Ankamon sensörleri okur, cihazları yoklar, ağı tarar.</li>
  <li><b>Kural bakar:</b> her anomali türünün kuralı kendi sıklığıyla bu veriyi inceler. Kural cihaza bağlanmaz.</li>
  <li><b>Kayıt yazılır:</b> bulunan sorun <b>Durum</b> ve <b>Rapor</b>'da görünür; bildirim kuralı varsa telefona da gider.</li>
</ol>
${this.__detectionTable(esc)}
<p>Süreler yaklaşıktır ve cihazın açık, verisinin gelmekte olduğunu varsayar. Veri gelmeyen cihaz için kayıt oluşmaz.
<b>Denetle</b>'deki anlık yoklama sonucu yalnız ekranda görünür, <b>Rapor</b>'a yazılmaz.</p>

<h3>Bildirimler — sorun olunca telefonunuza haber gelsin</h3>
<p>Ekranın başında durmanız gerekmez; sorun çıkınca telefonunuza mesaj düşer. Bir kez kurmanız yeter:</p>
<ol>
  <li>Telefonunuza <b>ntfy</b> uygulamasını kurun (ücretsiz). Android için <a href="https://play.google.com/store/apps/details?id=io.heckel.ntfy" target="_blank" rel="noopener noreferrer">Google Play</a>,
      iPhone için <a href="https://apps.apple.com/app/ntfy/id1625396347" target="_blank" rel="noopener noreferrer">App Store</a>.</li>
  <li>Burada <b>Öner</b>'e basın, sonra <b>Kaydet</b>'e basın. Kutuya bir <b>konu</b> adı yazılır; bu, mesaj kanalınızın adıdır.</li>
  <li>Telefondaki uygulamada <b>+</b> düğmesine basıp <b>aynı konu adını</b> yazın.</li>
  <li>Burada <b>Deneme gönder</b>'e basın. Telefonunuza mesaj geldiyse kurulum tamamdır.</li>
  <li>Altta <b>Yeni kural</b>'a basın; hangi bilgisayarlar ve hangi sorunlar için haber istediğinizi seçin. Hiçbir sorun
      türü seçmezseniz hepsi için haber gelir. Kural olmadan telefona mesaj gitmez.</li>
</ol>
<p><b>Dikkat:</b> Konu adı bir parola gibidir. Adı bilen herkes mesajları okuyabilir; o yüzden başkalarına vermeyin
ve kolay tahmin edilen bir ad yazmayın. Mesajlar ntfy.sh üzerinden geçer.</p>
<p>Gönderilen mesajların kaydı <b>Gönderilen bildirimler…</b> düğmesindedir. Oradan silmek telefondakini silmez.</p>
<p><b>Açık kalan cihaz</b> uyarısının çalışması için önce çalışma saatlerinizi Sistem ▸ Ayarlar ▸ Kuruluş'a yazın.
Gece bildirim yağmaz; en çok günde 3 mesaj gelir.</p>

<h3>Sık sorulanlar</h3>
<div class="q">Bir bilgisayarda "denetlenemedi — parola reddedildi" yazıyor.</div>
<p>O bilgisayarın yönetici parolası değiştirilmiş. Doğru parolayı biliyorsanız bilgisayara sağ tıklayın ▸
<b>Kullanıcı/oturum ▸ Parola ayarla… ▸ Yönetici hesabı</b> ile yazın. Ankamon ${esc(retry)} saat içinde yeniden dener.</p>
<div class="q">Bir bilgisayar listede hiç yok.</div>
<p>Henüz hiç bakılamamış demektir (hep kapalıydı ya da yeni eklendi). Açın, sonra <b>Denetle</b>'den baktırın.</p>
<div class="q">Sorunu giderdim ama hâlâ kırmızı görünüyor.</div>
<p><b>Denetle</b>'den bilgisayara yeniden baktırın; durum hemen güncellenir.</p>
<div class="q">Ankamon bilgisayarlara ne sıklıkla kendiliğinden bakar?</div>
<p>Her bilgisayara en az ${esc(days)} günde bir, sunucu boş olduğunda. Kapalı bilgisayara açıldığında bakılır.</p>
${now}
<div class="q">"Ulaşılamadı / zaman aşımı" yazıyor.</div>
<p>Bilgisayar o an kapanıyor ya da ağdan düşmüş olabilir. Genellikle sonraki denemede düzelir.
Düzelmezse bilgisayarın ağ kablosuna bakın.</p>

<h3>Ek bilgi</h3>
<ul>
  <li>Bir sorunun ne anlama geldiğini <b>Yardım ▸ Denetim türleri</b> sekmesinde okuyabilirsiniz; Ankamon'un baktığı her şey
      orada listelidir.</li>
  <li>Yönetici olmayan kullanıcılar yalnızca yetkili oldukları sekmeleri ve bilgisayarları görür.</li>
</ul>
</div>`;
    }
  }
});
