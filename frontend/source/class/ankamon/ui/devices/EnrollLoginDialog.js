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
 * Giriş ekranı ▸ "İstemci ekle" (kullanıcı isteği 2026-12-01): oturum açmadan, sistem sahibinin (ankamon) parolasıyla 60 dakikalık
 * katılım komutu (POST /enroll/login — backend EnrollApi::createFromLogin). Parola saklanmaz. Komut penceresi, ev hanımı bir
 * kullanıcının bile izleyebileceği sadelikte tutulur (kullanıcı isteği 2026-12-01): YALNIZ bu bilgisayarın işletim sistemine
 * özgü komut ve adım adım çalıştırma talimatı gösterilir; teknik ayrıntı (OpenSSH, anahtar…) yazılmaz.
 * Talimat sunucudan gelir (kullanıcı isteği 2026-12-07, teshis.htm — backend Core/EnrollPlatform::howto): sunucu istek
 * başlıklarından (User-Agent, HTTPS'te Client Hints: Windows sürümü ve mimarisi) hangi talimatın gösterileceğini seçer —
 * Windows 7/8/8.1/10/11'de yönetici penceresini açma yolu farklıdır. İşletim sistemi kesin değilse Windows ve Linux talimatı
 * birlikte gösterilir. Hangi paketin kurulacağına bu tahmin değil, komutun hedefte yaptığı yoklama karar verir.
 * Bu komutla katılan cihaz ayrıca otomatik onaylanır (auto_approve), gerekirse Varlıklar grid'inden elle onaylanır.
 */
qx.Class.define("ankamon.ui.devices.EnrollLoginDialog", {
  type: "static",

  statics: {
    /** @param desktop {qx.ui.window.Desktop?} pencerelerin açılacağı yer (kilit ekranı); verilmezse uygulamanın kökü */
    open(desktop = null) {
      const win = ankamon.ui.Dialog.window("İstemci ekle", 440);
      if (desktop) {
        desktop.add(win);
        win.setShowMinimize(false); // küçültülen pencere kilit ekranının altında kalan alt çubuğa giderdi
      }
      win.set({ contentPadding: 12, layout: new qx.ui.layout.VBox(10), resizable: true });
      const label = (html, extra) => new qx.ui.basic.Label(html).set(Object.assign({ rich: true, wrap: true, selectable: true }, extra));
      win.add(label("Yeni bir bilgisayarı Ankamon'a katmak için <b>60 dakika</b> geçerli bir kurulum komutu verilir. " +
        "Bu komutla eklenen bilgisayar <b>Varlıklar listesine otomatik olarak eklenir</b> (yönetici onayı beklenmez). " +
        "Devam etmek için <b>ankamon</b> kullanıcısının parolasını yazın."));
      const password = new qx.ui.form.PasswordField().set({ placeholder: "ankamon kullanıcısının parolası" });
      const message = label("", { textColor: "error", visibility: "excluded" });
      win.add(password);
      win.add(message);
      const make = new qx.ui.form.Button("Komut üret");
      const close = new qx.ui.form.Button("Kapat");
      close.addListener("execute", () => win.close());
      const submit = async () => {
        if (!make.isEnabled()) {
          return;
        }
        make.setEnabled(false);
        message.exclude();
        try {
          const res = await ankamon.io.Api.post("/enroll/login", { password: password.getValue() || "" });
          if (!win.isDisposed()) {
            win.close();
            this.__show(res, label, desktop);
          }
        } catch (e) {
          if (!win.isDisposed()) {
            message.setValue(qx.bom.String.escape(e.message));
            message.show();
            password.setValue("");
            password.focus();
            make.setEnabled(true);
          }
        }
      };
      make.addListener("execute", submit);
      password.addListener("keypress", e => e.getKeyIdentifier() === "Enter" && submit());
      ankamon.ui.Dialog.buttons(win, [make, close]);
      win.addListenerOnce("appear", () => password.focus());
      win.open();
    },

    __show(res, label, desktop) {
      const win = ankamon.ui.Dialog.window("Bilgisayarı ekle", 640);
      if (desktop) {
        desktop.add(win);
        win.setShowMinimize(false); // küçültülen pencere kilit ekranının altında kalan alt çubuğa giderdi
      }
      win.set({ contentPadding: 16, layout: new qx.ui.layout.VBox(12), resizable: true, minWidth: 460 });
      const esc = qx.bom.String.escape;
      const how = res.howto || { show: ["windows", "linux"], windows: [], linux: [], notes: [] };
      const client = res.client || { family: "unknown", label: "bilinmiyor" };
      const NAMES = { windows: "Windows", linux: "Linux" };

      win.add(label("Bu bilgisayarı Ankamon'a eklemek için aşağıdaki adımları izleyin. Bilgisayarınızın parolasına " +
        "dokunulmaz; işlem bitince bu pencereyi kapatabilirsiniz."));
      // Otomatik ekleme bilgisi (kullanıcı isteği 2026-12-04): ankamon parolasıyla alınan komut auto_approve taşır
      // (EnrollApi::createFromLogin → done otomatik onay); bilgisayar yönetici onayı beklemeden Varlıklar'a girer.
      // Komut bu bilgisayarın adresine bağlıdır (bind_ip): başka bilgisayarda çalıştırılırsa onay yöneticiye kalır.
      const auto = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" })).set({ padding: [8, 10],
        decorator: new qx.ui.decoration.Decorator().set({ width: 1, color: "app-header", radius: 6 }) });
      auto.add(new qx.ui.basic.Label("ℹ").set({ font: "app-title", textColor: "app-header" }));
      auto.add(label("Komut çalışıp bitince bu bilgisayar <b>yönetici onayı beklemeden Ankamon'un Varlıklar listesine " +
        "otomatik olarak eklenir</b> ve Ankamon'dan yönetilebilir olur.", { toolTipText:
        "Ankamon parolasıyla alınan komut otomatik onay taşır. Komut yalnız bu pencereyi açtığınız bilgisayar için geçerlidir; " +
        "başka bir bilgisayarda çalıştırılırsa güvenlik gereği otomatik eklenmez, yönetici Varlıklar listesinden onaylar." }), { flex: 1 });
      win.add(auto);

      // Bir işletim sisteminin talimatı: numaralı adımlar (sunucunun düz metni) + komut satırı.
      const section = (fam, withTitle) => {
        const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(8));
        if (withTitle) {
          box.add(label(`<b>${NAMES[fam]}</b>`));
        }
        (how[fam] || []).forEach((s, i) => box.add(label(`<b>${i + 1}.</b> ${esc(s)}`)));
        if (res.commands[fam]) {
          box.add(this.__commandRow(res.commands[fam]));
        }
        return box;
      };

      if (how.show.length !== 1) {
        // İşletim sistemi kesin tanınmadı (telefon/tablet, metin tarayıcı, Mac ya da bilinmeyen): iki talimat birlikte.
        win.add(label("Bu işlem eklemek istediğiniz bilgisayarda (Windows ya da Linux) yapılır. O bilgisayarın işletim " +
          "sistemine uygun bölümdeki adımları izleyin.", { textColor: "app-muted" }));
        how.show.forEach(fam => win.add(section(fam, true).set({ padding: 10,
          decorator: new qx.ui.decoration.Decorator().set({ width: 1, color: "app-border", radius: 6 }) })));
      } else {
        const fam = how.show[0];
        win.add(label(`Bu bilgisayarın işletim sistemi: <b>${esc(client.label || NAMES[fam])}</b>`, { textColor: "app-muted" }));
        win.add(section(fam, false));
        // Nadiren: tespit yanlışsa ya da başka bir işletim sistemi gerekiyorsa tüm komutlar istenince açılır.
        const moreBox = new qx.ui.container.Composite(new qx.ui.layout.VBox(6)).set({ padding: 10, visibility: "excluded",
          decorator: new qx.ui.decoration.Decorator().set({ width: 1, color: "app-border", radius: 6 }) });
        const more = new qx.ui.form.Button("Başka bir işletim sistemi mi? Tüm komutları göster");
        let built = false;
        more.addListener("execute", () => {
          if (!built) { ankamon.ui.devices.EnrollDialog.addCommands(moreBox, res.commands, res.ssh_user); built = true; }
          moreBox.setVisibility(moreBox.getVisibility() === "excluded" ? "visible" : "excluded");
        });
        win.add(more);
        win.add(moreBox);
      }
      // Notlar (her durumda): komut önce bilgisayarı tanır; açılıştan hemen sonra ilk çalıştırma uzun sürebilir.
      if ((how.notes || []).length) {
        win.add(label(how.notes.map(esc).join("<br>"), { textColor: "app-muted" }));
      }

      const status = label("", { textColor: "app-muted" });
      win.add(status);
      const tick = () => {
        const left = Math.max(0, Math.round(res.expires_at - Date.now() / 1000));
        status.setValue(left ? `Bu komut <b>${Math.ceil(left / 60)} dakika</b> daha geçerli.`
          : "<b>Bu komutun süresi doldu.</b> Giriş ekranından yeniden alın.");
      };
      tick();
      const timer = new qx.event.Timer(5000);
      timer.addListener("interval", tick);
      timer.start();
      win.addListener("close", () => timer.dispose());

      win.add(label("Komutu çalıştırdıktan sonra bilgisayar kısa süre içinde Varlıklar listesine kendiliğinden eklenir. " +
        "Görünmezse yöneticiniz Ankamon'daki Varlıklar listesinden onaylayabilir.", { textColor: "app-muted" }));
      const close = new qx.ui.form.Button("Kapat");
      close.addListener("execute", () => win.close());
      ankamon.ui.Dialog.buttons(win, [close]);
      win.open();
    },

    /** Komut satırı: salt okunur tek satırlık alan + "Kopyala" düğmesi (kullanıcı kod yazmaz, kopyalar). */
    __commandRow(cmd) {
      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      const field = new qx.ui.form.TextField(cmd).set({ readOnly: true, font: "app-mono" });
      row.add(field, { flex: 1 });
      const copy = new qx.ui.form.Button("Kopyala");
      copy.addListener("execute", () => {
        ankamon.util.Clipboard.copy(cmd);
        copy.setLabel("Kopyalandı ✓");
        qx.event.Timer.once(() => !copy.isDisposed() && copy.setLabel("Kopyala"), null, 1500);
      });
      row.add(copy);
      return row;
    }
  }
});
