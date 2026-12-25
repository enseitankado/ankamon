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
 * Cihaz ayrıntıları ▸ Uzak bağlantı (kullanıcı isteği 2026-12-01): yönetilebilirliği «Hayır» olan cihaza (cihaz kaydı olmayan varlık
 * dahil) özel uzak kullanıcı adı ve parola; yalnız yönetici. Parola geri okunmaz. Kaydetmek cihazı onaylar: Ankamon SSH kimliğini
 * kaydeder, bu hesapla girer; Linux'ta kendi anahtarını (gerekirse sudo ile root'a) kurup anahtara geçer ve girilen bilgiyi siler
 * (backend SshTrustApi::saveLogin, worker tasks/ssh_trust_upkeep). 2026-12-22: girilen bilgi anahtara geçince silinmez (kullanıcı isteği:
 * cihaza özel parola varsa ortak hesaplar denenmez; Cihaz güveni ▸ Cihaza özel parola).
 */
qx.Class.define("ankamon.ui.network.DeviceLoginPanel", {
  extend: qx.ui.container.Composite,

  /** @param device {Map|null} cihaz kaydı @param asset {Map|null} ağ envanteri satırı @param onSaved {Function?} */
  construct(device, asset, onSaved) {
    super(new qx.ui.layout.VBox(6));
    this.__deviceId = device ? device.id : null;
    this.__assetId = asset ? asset.id : null;
    this.__onSaved = onSaved;
    this.add(new qx.ui.basic.Label("Uzak bağlantı (yalnız bu cihaz)").set({ font: "bold", marginTop: 6 }));
    this.add(new qx.ui.basic.Label("Cihaz genel parolayı kabul etmiyorsa buraya o cihazda geçerli, yönetici yetkili bir hesabın adını ve " +
      "parolasını yazın. Kaydedince cihaz güvenilir sayılır ve Ankamon birkaç dakika içinde bağlanmayı dener. Linux'ta kendi " +
      "anahtarını kurar; bundan sonra parola yalnız anahtar geçmez olursa kullanılır (bu cihazda ortak hesaplar denenmez).")
      .set({ rich: true, wrap: true, textColor: "app-muted" }));
    const form = this.__form = new ankamon.ui.Form();
    form.text("user", "Kullanıcı adı", "", "cihazdaki yönetici hesabının adı");
    form.password("password", "Parola", "o hesabın parolası");
    // Tarayıcı kendiliğinden doldurmasın ve kaydetmeyi önermesin. Metin kutusuna "new-password" verilmez: tarayıcı onu parola
    // alanı sayıp kaydetmeyi önerir (bkz. ui.PasswordSavePolicy — parola kutusunu o yönetir).
    form.getField("user").getContentElement().setAttribute("autocomplete", "off");
    this.add(form);
    const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" }));
    this.__save = new qx.ui.form.Button("Bağlantı bilgisini kaydet");
    this.__save.addListener("execute", this.__submit, this);
    ankamon.ui.WindowEnterSave.attach(this, this.__save); // Enter bu bölümü kaydeder, pencereyi değil
    row.add(this.__save);
    this.__clear = new qx.ui.form.Button("Bilgiyi sil").set({ visibility: "excluded",
      toolTipText: "Kayıtlı kullanıcı adı ve parolayı siler; cihaz onaysıza döner." });
    this.__clear.addListener("execute", this.__remove, this);
    row.add(this.__clear);
    this.add(row);
    this.__status = new qx.ui.basic.Label("").set({ rich: true, wrap: true, selectable: true });
    this.add(this.__status);
    this.__timer = new qx.event.Timer(5000);
    this.__timer.addListener("interval", this.__load, this);
    this.__timer.start();
    this.__load();
  },

  destruct() {
    this._disposeObjects("__timer");
  },

  members: {
    __deviceId: null,
    __assetId: null,
    __onSaved: null,
    __form: null,
    __save: null,
    __clear: null,
    __status: null,
    __timer: null,
    __filled: false,

    async __load() {
      if (!this.__deviceId || (this.__filled && !this.isSeeable())) {
        return;
      }
      let s;
      try {
        s = await ankamon.io.Api.get(`/ssh-trust/devices/${this.__deviceId}/login`);
      } catch (e) {
        return;
      }
      if (this.isDisposed()) {
        return;
      }
      if (!this.__filled) {
        this.__filled = true;
        this.__form.getField("user").setValue(s.user || "");
      }
      this.__form.getField("password").setPlaceholder(s.password_set ? "kayıtlı (değiştirmek için yazın)" : "o hesabın parolası");
      this.__clear.setVisibility(s.password_set ? "visible" : "excluded");
      const esc = ankamon.ui.ToolTipPolicy.escapeText.bind(ankamon.ui.ToolTipPolicy);
      let text;
      if (s.auth === "none") {
        text = "Durum: cihaz onaysız, Ankamon bağlanmıyor.";
      } else if (s.identity_changed) {
        text = "Durum: cihaz yönetim kimliği değişmiş, bağlanılmıyor. Önce Sistem ▸ Ayarlar ▸ Cihaz güveni sekmesinden yeni cihaz yönetim kimliğini kabul edin.";
      } else if (s.connected) {
        text = "Durum: <b>bağlandı</b> (" + (s.auth === "key" ? "anahtarla" : s.password_set ? "bu cihaza özel bilgiyle" : "genel parolayla") + ").";
      } else if (!s.ssh_ok) {
        text = "Durum: cihaz kapalı ya da yönetim servisi yanıt vermiyor; açılınca denenecek.";
      } else if (!s.identity_known) {
        text = "Durum: cihazın kimliği kaydediliyor…";
      } else {
        text = "Durum: " + (s.auth === "key" ? "anahtarla girilemedi." : "bağlantı bekleniyor ya da giriş kabul edilmedi.");
      }
      // Anahtar kipinde de: cihaz anahtarı reddediyorsa nedeni ve çaresi (worker ssh_trust_upkeep._key_check, 2026-12-07).
      if (s.key_error && (s.auth === "password" || (s.auth === "key" && !s.connected))) {
        text += "<br>Son deneme: " + esc(s.key_error);
      }
      this.__status.setValue(text);
    },

    async __submit() {
      const values = this.__form.values();
      this.__save.setEnabled(false);
      try {
        const res = await ankamon.io.Api.post("/ssh-trust/login", Object.assign(
          this.__deviceId ? { device_id: this.__deviceId } : { asset_id: this.__assetId },
          { user: (values.user || "").trim(), password: this.__form.getField("password").getValue() || "" }));
        this.__deviceId = res.id;
        this.__form.getField("password").setValue("");
        await this.__load();
        if (this.__onSaved) {
          this.__onSaved();
        }
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      } finally {
        if (!this.isDisposed()) {
          this.__save.setEnabled(true);
        }
      }
    },

    async __remove() {
      const ok = await ankamon.ui.Dialog.confirm("Bu cihaza özel kullanıcı adı ve parola silinsin mi? Cihaz onaysıza döner; genel parolayla " +
        "bağlanılması için Sistem ▸ Ayarlar ▸ Cihaz güveni sekmesinden yeniden izin verilir.", "Sil");
      if (!ok) {
        return;
      }
      try {
        await ankamon.io.Api.post("/ssh-trust/login", { device_id: this.__deviceId, clear: true });
        this.__form.getField("user").setValue("");
        await this.__load();
        if (this.__onSaved) {
          this.__onSaved();
        }
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    }
  }
});
