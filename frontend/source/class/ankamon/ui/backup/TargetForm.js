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
 * Kopya yerinin alanları: ağdaki paylaşılan klasör, SFTP sunucusu ya da bu bilgisayara takılı disk (Kopya yeri penceresi ve yeni bilgisayarda
 * «Kopya yerinden al»). «Gözat…» yeri gezdirir; hesap gerekiyorsa sorar, seçileni alanlara yazar (kullanıcı isteği 2026-12-30).
 */
qx.Class.define("ankamon.ui.backup.TargetForm", {
  extend: qx.ui.container.Composite,

  /** @param saved {Map?} kayıtlı kopya yeri (parola gelmez) */
  construct(saved) {
    super(new qx.ui.layout.VBox(10));
    const T = ankamon.ui.backup.Text;
    const tip = text => ankamon.ui.ToolTipPolicy.wrapped(text);
    const smb = new qx.ui.form.RadioButton("Ağdaki paylaşılan klasör").set({ model: "smb", toolTip: tip("Başka bir Windows bilgisayardaki paylaşım ya da ağ diski.") });
    const sftp = new qx.ui.form.RadioButton("SFTP sunucusu").set({ model: "sftp", toolTip: tip("Bilgi işlem sorumlusunun verdiği bir SFTP hesabı varsa bunu seçin.") });
    const disk = new qx.ui.form.RadioButton("Takılı disk").set({ model: "disk", toolTip: tip("Bu bilgisayara takılı USB bellek, harici disk ya da ikinci iç disk. Ankamon'un kurulu olduğu disk listede çıkmaz.") });
    this.__kind = new qx.ui.form.RadioGroup(smb, sftp, disk);
    const kinds = new qx.ui.container.Composite(new qx.ui.layout.HBox(18).set({ alignY: "middle" }));
    kinds.add(new qx.ui.basic.Label("Nerede:"));
    kinds.add(smb);
    kinds.add(sftp);
    kinds.add(disk);
    this.add(kinds);
    this.__saved = saved || null;
    const form = this.__form = new ankamon.ui.Form();
    const label = this.__addressLabel = new qx.ui.basic.Label("");
    const withBrowse = (field, ...rest) => {
      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" }));
      row.add(field, { flex: 1 });
      rest.forEach(w => row.add(w));
      const browse = T.button("Gözat…", "folder", "Klasörleri gezip seçin; adresi ve klasörü sizin yerinize yazar.");
      browse.addListener("execute", () => this.__browse());
      row.add(browse);
      return { row, browse };
    };
    const address = this.__address = new qx.ui.form.TextField((saved && saved.tur !== "disk" && saved.adres) || "");
    const port = this.__port = new qx.ui.form.Spinner(1, (saved && saved.tur === "sftp" && saved.port) || 22, 65535)
      .set({ width: 76, allowGrowX: false, toolTip: tip("Size başka bir sayı verilmediyse değiştirmeyin.") });
    this.__portLabel = new qx.ui.basic.Label("Port");
    this.__addressRow = form.addField("adres", label, withBrowse(address, this.__portLabel, port).row);
    this.__diskLabel = new qx.ui.basic.Label("Disk");
    this.__disk = new qx.ui.form.SelectBox();
    this.__disk.addListener("changeSelection", () => this.__diskNote());
    const again = T.button("", "refresh", "Yenile: diski yeni taktıysanız listeyi yeniden okur.");
    again.addListener("execute", () => this.__loadDisks());
    const diskRow = withBrowse(this.__disk, again);
    this.__diskBrowse = diskRow.browse;
    this.__diskBox = new qx.ui.container.Composite(new qx.ui.layout.VBox(4));
    this.__diskBox.add(diskRow.row);
    this.__diskText = T.label("", { textColor: "app-muted" });
    this.__diskBox.add(this.__diskText);
    // Adresle aynı satırda: ikisi birlikte görünmez, gizli satır boşluk bırakmaz.
    form.add(this.__diskLabel, { row: 0, column: 0 });
    form.add(this.__diskBox, { row: 0, column: 1 });
    const labels = this.__accountLabels = [new qx.ui.basic.Label("Kullanıcı adı"), new qx.ui.basic.Label("Parola")];
    form.addField("kullanici", labels[0], new qx.ui.form.TextField((saved && saved.kullanici) || ""))
      .setToolTip(tip("Bu klasöre yazabilen hesap. Yalnız bu işe ayrılmış bir hesap kullanın."));
    form.addField("parola", labels[1], new qx.ui.form.PasswordField().set({ placeholder: saved && saved.tur !== "disk" ? "kayıtlı parola korunur" : null }));
    form.text("klasor", "Klasör", saved ? saved.klasor : ankamon.ui.backup.FolderBrowser.FOLDER)
      .setToolTip(tip("Yoksa oluşturulur. İçindeki dosyaları elle silmeyin ya da yeniden adlandırmayın."));
    this.add(form);
    if (saved) {
      this.__kind.setSelection([{ smb, sftp, disk }[saved.tur] || smb]);
    }
    this.__kind.addListener("changeSelection", () => {   // önceki yerin klasörü yeni yere taşınmasın
      form.getField("klasor").setValue(saved && saved.tur === this.getKind_() ? saved.klasor : ankamon.ui.backup.FolderBrowser.FOLDER);
      this.__sync();
    });
    this.__sync();
  },

  members: {
    __kind: null,
    __form: null,
    __addressLabel: null,
    __address: null,
    __addressRow: null,
    __port: null,
    __portLabel: null,
    __accountLabels: null,
    __saved: null,
    __disk: null,
    __diskLabel: null,
    __diskBox: null,
    __diskText: null,
    __diskBrowse: null,
    __diskAsked: false,

    getKind_() {
      return this.__kind.getSelection()[0].getModel();
    },

    __sync() {
      const kind = this.getKind_();
      const smb = kind === "smb";
      const f = this.__form;
      const see = (widgets, on) => widgets.forEach(w => w.setVisibility(on ? "visible" : "excluded"));
      see([this.__diskLabel, this.__diskBox], kind === "disk");
      see([this.__addressLabel, this.__addressRow, ...this.__accountLabels, f.getField("kullanici"), f.getField("parola")], kind !== "disk");
      see([this.__portLabel, this.__port], kind === "sftp");
      if (kind === "disk") {
        if (!this.__diskAsked) {
          this.__loadDisks();
        }
        return;
      }
      const tip = text => ankamon.ui.ToolTipPolicy.wrapped(text);
      this.__addressLabel.setValue(smb ? "Paylaşım adresi" : "Sunucu adresi");
      this.__address.set({ placeholder: smb ? "ör. \\\\DEPO-PC\\Yedekler" : "ör. 192.0.2.10",
        toolTip: tip(smb ? "Dosya Gezgini'nin adres çubuğunda görünen adres." : "Sunucunun adı ya da IP adresi.") });
      f.getField("kullanici").setPlaceholder(smb ? "ör. yedek ya da ALAN\\yedek" : "ör. yedek");
    },

    /** Sunucuya takılı diskler. Kayıtlı disk takılı değilse adıyla görünür: hangisinin takılacağı bilinsin. */
    async __loadDisks() {
      const F = ankamon.util.Format;
      this.__diskAsked = true;
      const chosen = this.__chosenDisk();
      const keep = chosen ? chosen.kimlik : this.__saved && this.__saved.tur === "disk" ? this.__saved.adres : null;
      const say = (text, color) => this.__diskText.set({ value: text, textColor: color || "app-muted" });
      say(`${ankamon.ui.JobSpinner.html()} Diskler aranıyor…`);
      this.__diskBrowse.setEnabled(false);
      let disks;
      try {
        disks = (await ankamon.io.Api.post("/restore/disks")).diskler;
      } catch (e) {
        if (!this.isDisposed()) {
          say(qx.bom.String.escape(e.message), "error");
        }
        return;
      }
      if (this.isDisposed()) {
        return;
      }
      this.__disk.removeAll().forEach(item => item.destroy());
      if (keep && !disks.some(d => d.kimlik === keep)) {
        disks.unshift({ kimlik: keep, ad: this.__saved && this.__saved.adres === keep ? this.__saved.disk : "Disk", yok: true });
      }
      disks.forEach(d => {
        const name = d.etiket ? `${d.ad} (${d.etiket})` : d.ad;
        const item = new qx.ui.form.ListItem(d.yok ? `${name} · takılı değil` : [name, F.bytes(d.boyut), d.baglanti, d.bicim].filter(Boolean).join(" · ")).set({ enabled: !d.engel });
        item.setModel(Object.assign({ baslik: name }, d));
        if (d.engel) {
          item.setLabel(`${item.getLabel()} — ${d.engel}`);
        }
        this.__disk.add(item);
      });
      const items = this.__disk.getChildren();
      const pick = items.find(i => i.getModel().kimlik === keep) || items.find(i => !i.getModel().engel);
      this.__disk.setSelection(pick ? [pick] : []);
      this.__disk.setEnabled(items.length > 0);
      this.__diskNote();
    },

    __chosenDisk() {
      const item = this.__disk.getSelection()[0];
      return item && !item.getModel().engel ? item.getModel() : null;
    },

    __diskNote() {
      const d = this.__chosenDisk();
      this.__diskBrowse.setEnabled(!!d && !d.yok);
      const blocked = this.__disk.getChildren().length > 0;
      this.__diskText.set({ textColor: d && !d.yok ? "app-muted" : "app-warn", value: !d
        ? (blocked ? "Takılı disk var, ama kullanılamıyor; nedeni listede yazıyor." : "Başka disk görünmüyor. Diski bu bilgisayara takıp yenile düğmesine basın.")
        : d.yok ? "Bu disk şu an takılı değil. Takıp yenile düğmesine basın."
          : (d.bicim === "FAT32" ? "FAT32 biçimli disk 4 GB'tan büyük dosya alamaz; yedekler büyürse NTFS ya da exFAT gerekir.<br>" : "") +
            "Bilgisayar çalınır ya da yanarsa takılı disk de gider. Ara sıra çıkarıp başka yerde saklayın." });
    },

    /** «Gözat…»: seçilen yeri ve kabul edilen hesabı alanlara yazar. */
    __browse() {
      const v = this.values();
      const d = v.tur === "disk" ? this.__chosenDisk() : null;
      const f = this.__form;
      ankamon.ui.backup.FolderBrowser.open(Object.assign(v, { ad: d ? d.baslik : null }), {
        account: (user, password) => {
          f.getField("kullanici").setValue(user);
          f.getField("parola").setValue(password);
        },
        pick: place => {
          if (v.tur !== "disk") {
            this.__address.setValue(place.adres);
          }
          f.getField("klasor").setValue(place.klasor);
        }
      });
    },

    /** Kopya yerinin parolasından ayrı bir parola alanı ekler (values() içinde gelmez). @return {qx.ui.form.PasswordField} */
    password(key, label, tip) {
      const field = this.__form.password(key, label);
      field.setToolTip(ankamon.ui.ToolTipPolicy.wrapped(tip));
      return field;
    },

    /** @return {Map} {tur, adres, port, kullanici, parola, klasor} */
    values() {
      const f = this.__form;
      const text = key => (f.getField(key).getValue() || "").trim();
      const tur = this.getKind_();
      const place = { tur, port: this.__port.getValue(), klasor: text("klasor") };
      if (tur === "disk") {
        return Object.assign(place, { adres: (this.__chosenDisk() || {}).kimlik || "", kullanici: "", parola: "" });
      }
      return Object.assign(place, { adres: (this.__address.getValue() || "").trim(), kullanici: text("kullanici"), parola: f.getField("parola").getValue() || "" });
    }
  }
});
