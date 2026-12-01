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
 * Giriş ekranı ▸ "İstemci ekle" (kullanıcı isteği 2026-12-01): oturum açmadan, sistem sahibinin (ankamon) parolasıyla 15 dakikalık
 * ve tek cihazlık katılım komutu (POST /enroll/login — backend EnrollApi::createFromLogin). Komutun kendisi ve açıklaması
 * "Ankamon'a katılım komutu" penceresiyle aynıdır (ui.devices.EnrollDialog). Parola saklanmaz.
 */
qx.Class.define("ankamon.ui.devices.EnrollLoginDialog", {
  type: "static",

  statics: {
    open() {
      const win = ankamon.ui.Dialog.window("İstemci ekle", 440);
      win.set({ contentPadding: 12, layout: new qx.ui.layout.VBox(10), resizable: true });
      const label = (html, extra) => new qx.ui.basic.Label(html).set(Object.assign({ rich: true, wrap: true, selectable: true }, extra));
      win.add(label("Yeni bir bilgisayarı Ankamon'a katmak için <b>15 dakika</b> geçerli, <b>tek bilgisayarlık</b> bir kurulum komutu " +
        "verilir. Devam etmek için <b>ankamon</b> kullanıcısının parolasını yazın."));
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
            this.__show(res, label);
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

    __show(res, label) {
      const win = ankamon.ui.Dialog.window("Ankamon'a katılım komutu", 760);
      win.set({ contentPadding: 12, layout: new qx.ui.layout.VBox(10), resizable: true, minWidth: 460 });
      win.add(ankamon.ui.devices.EnrollDialog.intro(res.ssh_user));
      const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(6)).set({
        padding: 10, decorator: new qx.ui.decoration.Decorator().set({ width: 1, color: "app-border", radius: 6 })
      });
      const status = label("");
      box.add(status);
      ankamon.ui.devices.EnrollDialog.addCommands(box, res.commands, res.ssh_user);
      win.add(box);
      win.add(label("Komutu çalıştırdıktan sonra cihaz onay bekler: Ankamon'a giriş yapıp <b>Ayarlar ▸ Cihaz erişimi ▸ SSH güveni…</b> " +
        "penceresinden onaylayın.", { textColor: "app-muted" }));
      const tick = () => {
        const left = Math.max(0, Math.round(res.expires_at - Date.now() / 1000));
        status.setValue(left ? `<b>Kod ${qx.bom.String.escape(res.code)}</b> — ${Math.ceil(left / 60)} dk daha geçerli ` +
          `(${ankamon.util.Format.dateTime(res.expires_at * 1000)}'e kadar) · tek bilgisayarlık`
          : "<b>Bu komutun süresi doldu.</b> Giriş ekranından yeniden alın.");
      };
      tick();
      const timer = new qx.event.Timer(5000);
      timer.addListener("interval", tick);
      timer.start();
      win.addListener("close", () => timer.dispose());
      const close = new qx.ui.form.Button("Kapat");
      close.addListener("execute", () => win.close());
      ankamon.ui.Dialog.buttons(win, [close]);
      win.open();
    }
  }
});
