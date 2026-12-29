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
 * Yedeğe dönmeden önceki onay (kullanıcı isteği 2026-12-29): ne geri dönecek (her şey ya da tek eklentinin verisi), ne kaybolacak. Kutu
 * işaretlenmeden ve ankamon parolası yazılmadan başlamaz; ilk odak Vazgeç'tedir.
 */
qx.Class.define("ankamon.ui.backup.ConfirmWindow", {
  type: "static",

  statics: {
    /**
     * @param point {Map} yedek noktası {damga, alindi, satirlar, eklentiler, yabanci?, anahtar?}
     * @param source {String} yerel | acilan
     * @param sections {Map[]} /api/backups ▸ sections
     * @param phrase {String?} getirilirken yazılan kurtarma parolası (yeni bilgisayarda erişim anahtarını açar)
     * @param last {Map?} son geri dönüşün sonucu: şu anki durum yedeklenemediği için durduysa «yine de dön» kutusu açılır
     */
    open(point, source, sections, phrase, last) {
      const T = ankamon.ui.backup.Text;
      const D = ankamon.ui.Dialog;
      const when = T.esc(T.stamp(point.damga));
      const win = D.window("Yedeğe dön", 580);
      // Yalnız bu yedekte olanlar (yerel yedek adıyla, getirilmiş yedek başlığıyla bildirir): olmayanın verisi silinip yerine bir şey konmazdı.
      const inside = point.eklentiler || [];
      const restorable = sections.filter(s => s.key && s.restorable && (inside.includes(s.key) || inside.includes(s.title)));
      const needsPhrase = point.yabanci && point.anahtar && !phrase;

      const all = new qx.ui.form.RadioButton("Her şey").set({ model: "hepsi" });
      const one = new qx.ui.form.RadioButton("Yalnız bir eklentinin verisi").set({ model: "one", enabled: restorable.length > 0 && !point.yabanci, showToolTipWhenDisabled: true });
      if (point.yabanci) {
        one.setToolTipText("Bu yedek başka bir Ankamon'dan; cihaz numaraları farklı olduğundan yalnız «Her şey» geri getirilebilir.");
      } else if (!restorable.length) {
        one.setToolTipText("Bu yedekte tek başına geri getirilebilecek eklenti verisi yok.");
      }
      const group = new qx.ui.form.RadioGroup(all, one);
      const pick = new qx.ui.form.SelectBox().set({ minWidth: 190, enabled: false });
      restorable.forEach(s => pick.add(new qx.ui.form.ListItem(s.title, null, s.key)));
      const scope = new qx.ui.container.Composite(new qx.ui.layout.HBox(14).set({ alignY: "middle" }));
      [new qx.ui.basic.Label("Ne geri dönsün?"), all, one, pick].forEach(w => scope.add(w));
      win.add(scope);
      const text = T.label("");
      win.add(text);
      const understood = new qx.ui.form.CheckBox("");
      win.add(understood);
      const stuck = !!last && last.evre === "hata" && !!(last.sonuc || {}).yedeksiz_olur;
      const unsafe = new qx.ui.form.CheckBox("Şu anki durum yedeklenemezse de dön").set({ visibility: "excluded" });
      unsafe.setToolTip(ankamon.ui.ToolTipPolicy.wrapped("Son denemede şu anki veriler okunamadığı için durulmuştu; disk ya da veritabanı bozuk olabilir. " +
        "İşaretlerseniz yine de dönülür. Şu anki veriler listeye yedek olarak girmez, yalnız 7 gün bu bilgisayarda ayrıca saklanır."));
      win.add(unsafe);
      const form = new ankamon.ui.Form();
      if (needsPhrase) {
        form.password("phrase", "Kurtarma parolası", "boş bırakılırsa cihazlara erişim anahtarı gelmez")
          .setToolTip(ankamon.ui.ToolTipPolicy.wrapped("Bu yedek alındığında geçerli olan kurtarma parolası. Eski Ankamon'un cihazlara erişim anahtarı bununla açılır."));
      }
      const password = form.password("password", "ankamon parolanız");
      win.add(form);
      const status = T.errorLine();
      win.add(status);

      const go = T.button("Yedeğe dön", "undo");
      const cancel = T.button("Vazgeç");
      cancel.addListener("execute", () => win.close());
      const section = () => (group.getSelection()[0] === one ? restorable.find(s => s.key === pick.getSelection()[0].getModel()) : null);
      const ready = () => {
        const ok = understood.getValue() && !!password.getValue();
        go.setEnabled(ok);
        go.setToolTipText(ok ? null : "Önce kutuyu işaretleyin ve parolanızı yazın.");
      };
      const sync = () => {
        const s = section();
        pick.setEnabled(!!s);
        win.setCaption(s ? `${s.title} verisini geri getir` : "Yedeğe dön");
        text.setValue(s ? this.__one(s, when) : this.__all(point, when));
        understood.setLabel(s ? `${s.title} verisinin şu anki hâlinin silineceğini anladım` : `${T.stamp(point.damga)} tarihinden sonraki değişikliklerin gideceğini anladım`);
        understood.setValue(false);
        unsafe.setVisibility(stuck && !s ? "visible" : "excluded");
        unsafe.setValue(false);
        go.setLabel(`<span style="white-space:nowrap">${T.icon("undo")} ${s ? "Geri getir" : "Yedeğe dön"}</span>`);
        ready();
      };
      group.addListener("changeSelection", sync);
      pick.addListener("changeSelection", sync);
      understood.addListener("changeValue", ready);
      password.addListener("input", ready);
      password.addListener("changeValue", ready);
      sync();

      go.addListener("execute", async () => {
        const s = section();
        const res = await T.busy([go, cancel], status, "Başlatılıyor…", () => ankamon.io.Api.post("/restore/start", {
          source, stamp: point.damga, scope: s ? s.key : "hepsi", password: password.getValue(), without_safety: !s && !!unsafe.getValue(),
          phrase: phrase || (needsPhrase ? form.getField("phrase").getValue() || "" : "")
        }));
        if (res !== undefined) {
          win.close();
          ankamon.ui.backup.RestoreProgress.open(true);
        }
      });
      D.buttons(win, [cancel, go]);
      ankamon.ui.WindowFocus.first(win, cancel).open();
    },

    __all(point, when) {
      const T = ankamon.ui.backup.Text;
      const missing = (point.eksik || []).map(T.esc).join(", ");
      return `<b style="font-size:15px">${when} tarihli yedeğe dönülecek</b>` +
        (T.contents(point.satirlar) ? ` <span style="opacity:.75">(${T.contents(point.satirlar)})</span>` : "") + "<br>" + T.list([
          "Şu anki durum yedeklenir. Yedeklenemezse işlem durur, hiçbir şey değişmez.",
          "Bu tarihten sonra eklenen ve değiştirilen <b>her şey gider</b>: cihazlar, kullanıcılar, ayarlar, loglar, ölçümler.",
          point.yabanci ? "Bundan sonra eski Ankamon'daki kullanıcılarla girilir. <b>ankamon</b> hesabının parolası şimdiki gibi kalır."
            : "Herkesin parolası şimdiki gibi kalır. O tarihten sonra kapattığınız ya da sildiğiniz kullanıcılar kapalı gelir; yetkiler o tarihteki hâline döner.",
          "Bekleyen görevler iptal edilir; cihazlarda çalıştırılmaz.",
          "Ankamon birkaç dakika kapalı kalır, bütün oturumlar kapanır."
        ].concat(point.yabanci ? ["Eski Ankamon hâlâ çalışıyorsa kapatın; iki Ankamon aynı cihazları yönetmesin."] : [])
          .concat(missing ? [`Bu bilgisayarda kurulu olmayan eklentiler: ${missing}. Verileri kaybolmaz; eklenti kurulunca görünür.`] : []), true);
    },

    __one(s, when) {
      const T = ankamon.ui.backup.Text;
      const name = T.esc(s.title);
      return `<b style="font-size:15px">${name} verisi ${when} tarihli yedekten geri getirilecek</b><br>` + T.list([
        "Şu anki durum yedeklenir.",
        `${name} verisinin şu anki hâli silinir, yedekteki hâli yerine konur.` + (s.with.length ? ` Ona bağlı olduğundan <b>${s.with.map(T.esc).join(", ")}</b> verisi de birlikte döner.` : ""),
        "Ankamon'un kalanı ve öteki eklentiler değişmez.",
        "Artık kayıtlı olmayan cihazlara bağlı satırların cihaz bağı boş kalır ya da satır gelmez."
      ], true);
    }
  }
});
