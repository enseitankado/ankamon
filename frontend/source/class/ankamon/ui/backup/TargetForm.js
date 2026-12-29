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

/** Kopya yerinin alanları: ağdaki paylaşılan klasör ya da SFTP sunucusu (Kopya yeri penceresi ve yeni bilgisayarda «Kopya yerinden al»). */
qx.Class.define("ankamon.ui.backup.TargetForm", {
  extend: qx.ui.container.Composite,

  /** @param saved {Map?} kayıtlı kopya yeri (parola gelmez) */
  construct(saved) {
    super(new qx.ui.layout.VBox(10));
    const T = ankamon.ui.backup.Text;
    const tip = text => ankamon.ui.ToolTipPolicy.wrapped(text);
    const smb = new qx.ui.form.RadioButton("Ağdaki paylaşılan klasör").set({ model: "smb", toolTip: tip("Başka bir Windows bilgisayardaki paylaşım ya da ağ diski.") });
    const sftp = new qx.ui.form.RadioButton("SFTP sunucusu").set({ model: "sftp", toolTip: tip("Bilgi işlem sorumlusunun verdiği bir SFTP hesabı varsa bunu seçin.") });
    this.__kind = new qx.ui.form.RadioGroup(smb, sftp);
    const kinds = new qx.ui.container.Composite(new qx.ui.layout.HBox(18).set({ alignY: "middle" }));
    kinds.add(new qx.ui.basic.Label("Nerede:"));
    kinds.add(smb);
    kinds.add(sftp);
    this.add(kinds);
    const form = this.__form = new ankamon.ui.Form();
    const label = this.__addressLabel = new qx.ui.basic.Label("");
    form.addField("adres", label, new qx.ui.form.TextField((saved && saved.adres) || ""));
    this.__portLabel = new qx.ui.basic.Label("Port");
    form.addField("port", this.__portLabel, new qx.ui.form.Spinner(1, (saved && saved.tur === "sftp" && saved.port) || 22, 65535)
      .set({ allowGrowX: false, toolTip: tip("Size başka bir sayı verilmediyse değiştirmeyin.") }));
    form.text("kullanici", "Kullanıcı adı", saved && saved.kullanici).setToolTip(tip("Bu klasöre yazabilen hesap. Yalnız bu işe ayrılmış bir hesap kullanın."));
    form.password("parola", "Parola", saved ? "kayıtlı parola korunur" : null);
    form.text("klasor", "Klasör", saved ? saved.klasor : "Ankamon-Yedek")
      .setToolTip(tip("Yoksa oluşturulur. İçindeki dosyaları elle silmeyin ya da yeniden adlandırmayın."));
    this.add(form);
    if (saved && saved.tur === "sftp") {
      this.__kind.setSelection([sftp]);
    }
    this.__kind.addListener("changeSelection", () => this.__sync());
    this.__sync();
  },

  members: {
    __kind: null,
    __form: null,
    __addressLabel: null,
    __portLabel: null,

    __sync() {
      const smb = this.__kind.getSelection()[0].getModel() === "smb";
      const f = this.__form;
      const tip = text => ankamon.ui.ToolTipPolicy.wrapped(text);
      this.__addressLabel.setValue(smb ? "Paylaşım adresi" : "Sunucu adresi");
      f.getField("adres").set({ placeholder: smb ? "ör. \\\\DEPO-PC\\Yedekler" : "ör. 192.0.2.10",
        toolTip: tip(smb ? "Dosya Gezgini'nin adres çubuğunda görünen adres." : "Sunucunun adı ya da IP adresi.") });
      f.getField("kullanici").setPlaceholder(smb ? "ör. yedek ya da ALAN\\yedek" : "ör. yedek");
      [this.__portLabel, f.getField("port")].forEach(w => w.setVisibility(smb ? "excluded" : "visible"));
    },

    /** Kopya yerinin parolasından ayrı bir parola alanı ekler (values() içinde gelmez). @return {qx.ui.form.PasswordField} */
    password(key, label, tip) {
      const field = this.__form.password(key, label);
      field.setToolTip(ankamon.ui.ToolTipPolicy.wrapped(tip));
      return field;
    },

    /** @return {Map} {tur, adres, port, kullanici, parola, klasor} */
    values() {
      const v = this.__form.values();
      return { tur: this.__kind.getSelection()[0].getModel(), adres: v.adres, port: v.port, kullanici: v.kullanici, parola: this.__form.getField("parola").getValue() || "", klasor: v.klasor };
    }
  }
});
