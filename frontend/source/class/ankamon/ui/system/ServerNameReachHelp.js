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
 * Ayarlar ▸ Ağ ▸ Bilgisayar adı ▸ «Linux cihazlara Ankamon'un adını otomatik tanıt» işaretinin «?» yardım penceresi
 * (kullanıcı isteği 2026-12-09: teknik bilgisi olmayan bir kullanıcının anlayacağı sadelikte). Metin koddaki davranışı anlatır;
 * davranış değişince burası da güncellenir: actions/server-name-hosts/run.sh (yalnız işaretli satır, auto'da önce ağdan sorma,
 * elle yazılmış çakışan satıra dokunmama), worker tasks/server_name_hosts.py (RECHECK_SECONDS 12 sa → «günde iki kez»,
 * RETRY_SECONDS 30 dk → «yarım saat sonra», açılışta yeniden, yalnız açık + yönetilebilir Linux cihaz), page.Settings
 * __addNameReach (ekrandaki sayıların adları).
 */
qx.Class.define("ankamon.ui.system.ServerNameReachHelp", {
  type: "static",

  statics: {
    /** @param name {String} Ankamon'un bilgisayar adı (metindeki örnek; boşsa «Ankamon'un adı» denir). */
    open(name) {
      const win = ankamon.ui.Dialog.window("Linux cihazlara adı tanıtma — ne işe yarar?", 660, { maximizable: true });
      const root = qx.core.Init.getApplication().getRoot().getBounds();
      win.setHeight(Math.min(640, Math.max(420, Math.round((root ? root.height : 800) * 0.8))));
      const html = new qx.ui.embed.Html(this.__html(name)).set({
        overflowX: "hidden", overflowY: "auto", backgroundColor: "surface", textColor: "text-primary-on-surface",
        decorator: new qx.ui.decoration.Decorator().set({ width: 1, color: "app-border", radius: 6 })
      });
      win.add(html, { flex: 1 });
      const close = new qx.ui.form.Button("Kapat");
      close.addListener("execute", () => win.close());
      ankamon.ui.Dialog.buttons(win, [close]);
      win.open();
    },

    __html(name) {
      const n = name ? `<b>${qx.bom.String.escape(name)}</b>` : "Ankamon'un adı";
      return `<style>
        .snrh{font:13px/1.6 sans-serif;padding:4px 14px 14px}
        .snrh h3{font-size:14px;margin:16px 0 6px;padding-bottom:3px;border-bottom:1px solid rgba(128,128,128,.35)}
        .snrh p{margin:6px 0}
        .snrh ul{margin:4px 0;padding-left:20px}
        .snrh li{margin-bottom:3px}
        .snrh table{border-collapse:collapse;width:100%}
        .snrh th,.snrh td{border:1px solid rgba(128,128,128,.3);padding:5px 8px;text-align:left;vertical-align:top}
        .snrh th{background:rgba(128,128,128,.12);font-weight:600;white-space:nowrap;width:140px}
        .snrh .tip{border-left:5px solid #2e8b2e;padding:8px 12px;margin:10px 0 4px;background:rgba(46,139,46,.1);border-radius:3px}
        .snrh .muted{opacity:.7;font-size:12px;margin-top:14px}
        .snrh code{font-family:monospace;font-size:12px;background:rgba(128,128,128,.15);padding:0 3px;border-radius:3px}
      </style><div class="snrh">
      <div class="tip">Bu işaret açıkken Ankamon, kendisini bulamayan Linux cihazlara (akıllı tahtalar dahil) nerede olduğunu
      kendisi öğretir. Böylece o cihazlar Ankamon'a ulaşır ve günlük kayıtlarını (loglarını) gönderebilir.
      <b>Açık bırakmanız önerilir.</b></div>

      <h3>Neden gerekli?</h3>
      <p>Ankamon'un bu ağdaki adı ${n}. Cihazlar Ankamon'u bu adla arar: ağa «${name ? qx.bom.String.escape(name) : "Ankamon"}
      kim?» diye seslenirler, Ankamon da «benim, adresim şu» diye yanıt verir.</p>
      <p>Bazı ağlarda araya giren ağ cihazları bu seslenmeyi engeller. Windows bilgisayarlar Ankamon'u başka bir yoldan yine
      bulur, Linux cihazlar ise bulamaz. Ankamon'u bulamayan cihaz loglarını da gönderemez.</p>

      <h3>Ankamon ne yapar?</h3>
      <p>Telefon rehberine numara kaydetmeye benzer: Ankamon, cihazın kendi küçük adres defterine «${n} şu adreste» diye tek bir
      satır yazar. Cihaz artık kimseye sormadan, defterine bakarak Ankamon'u bulur.</p>
      <ul>
        <li>Her cihazda önce bakar: cihaz Ankamon'u kendi başına bulabiliyorsa hiçbir şey yazmaz.</li>
        <li>Bulamıyorsa o tek satırı yazar.</li>
        <li>Ankamon'un adı ya da adresi değişirse satırı kendisi düzeltir.</li>
        <li>Yalnız kendi yazdığı satıra dokunur. Cihazda başka biri aynı adı başka bir adrese yönlendiren bir satır yazmışsa onu
        değiştirmez, bu ekranda turuncu bir uyarıyla gösterir; o satırı cihazda düzeltmek size kalır.</li>
      </ul>

      <h3>Ne zaman çalışır?</h3>
      <p>Yalnız açık olan ve Ankamon'un yönetebildiği Linux cihazlarda: işareti değiştirdiğinizde birkaç dakika içinde, cihaz
      yeniden açıldığında ve bunların dışında günde iki kez. Kapalı cihazlar açılınca sıraya girer. Windows bilgisayarlara
      dokunulmaz.</p>

      <h3>Ekrandaki sayılar ne anlatır?</h3>
      <table>
        <tr><th>Adı tanıtılan</th><td>Ankamon'un adres defterine satır yazdığı cihazlar.</td></tr>
        <tr><th>Adı ağdan bulan</th><td>Ankamon'u kendisi bulabilen cihazlar; bunlara bir şey yazılmadı.</td></tr>
        <tr><th>Ulaşılamayan</th><td>Ankamon'un o an bağlanamadığı ya da satırı yazamadığı cihazlar; yarım saat sonra yeniden
        dener.</td></tr>
      </table>

      <h3>İşareti kaldırırsam ne olur?</h3>
      <p>Ankamon cihazlara yazdığı satırları siler ve yenisini yazmaz. Ankamon'u kendisi bulamayan cihazlar loglarını
      gönderemez. Ağınızdaki engel kaldırılmadıysa işareti açık bırakın.</p>

      <p class="muted">Bilgi işlem personeli için: satır cihazın <code>/etc/hosts</code> dosyasına
      <code># ankamon-sunucu-adi</code> işaretiyle yazılır. Ağda engellenen, mDNS ad duyurusudur (UDP 5353).</p>
      </div>`;
    }
  }
});
