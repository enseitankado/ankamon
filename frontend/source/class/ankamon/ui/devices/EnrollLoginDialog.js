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
 * kullanıcının bile izleyebileceği sadelikte tutulur (kullanıcı isteği 2026-12-01): tarayıcıdan işletim sistemi tespit edilip
 * YALNIZ o işletim sistemine özgü komut ve adım adım çalıştırma talimatı gösterilir; teknik ayrıntı (OpenSSH, anahtar…) yazılmaz.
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
      const win = ankamon.ui.Dialog.window("Bilgisayarı ekle", 620);
      if (desktop) {
        desktop.add(win);
        win.setShowMinimize(false); // küçültülen pencere kilit ekranının altında kalan alt çubuğa giderdi
      }
      win.set({ contentPadding: 16, layout: new qx.ui.layout.VBox(12), resizable: true, minWidth: 460 });
      const os = this.__detectOs();
      // Mac ve Linux aynı (curl) komutu kullanır; curl yoksa wget satırı. Windows ayrı PowerShell komutu.
      const cmd = os === "windows" ? res.commands.windows : (res.commands.linux || res.commands.linux_wget);

      win.add(label("Bu bilgisayarı Ankamon'a eklemek için aşağıdaki adımları izleyin. Bilgisayarınızın parolasına " +
        "dokunulmaz; işlem bitince bu pencereyi kapatabilirsiniz."));

      if (os === "other" || !cmd) {
        // İşletim sistemi tanınmadı (telefon/tablet ya da bilinmiyor): tüm komutları göster, kullanıcı kendi satırını seçsin.
        win.add(label("Bu işlem bir bilgisayarda (Windows, Mac ya da Linux) yapılır. Eklemek istediğiniz bilgisayarda, " +
          "o bilgisayarın işletim sistemine uygun satırı kopyalayıp çalıştırın.", { textColor: "app-muted" }));
        const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(6)).set({ padding: 10,
          decorator: new qx.ui.decoration.Decorator().set({ width: 1, color: "app-border", radius: 6 }) });
        ankamon.ui.devices.EnrollDialog.addCommands(box, res.commands, res.ssh_user);
        win.add(box);
      } else {
        const osName = os === "windows" ? "Windows" : (os === "mac" ? "Mac" : "Linux");
        win.add(label(`Bu bilgisayarın işletim sistemi: <b>${osName}</b>`, { textColor: "app-muted" }));
        const steps = os === "windows"
          ? ["<b>1.</b> <b>Başlat</b> düğmesine sağ tıklayın; açılan listeden «<b>Terminal (Yönetici)</b>» ya da " +
             "«<b>Windows PowerShell (Yönetici)</b>» seçin. Çıkan izin penceresine <b>Evet</b> deyin.",
             "<b>2.</b> Aşağıdaki satırı <b>Kopyala</b> düğmesiyle alıp açılan koyu renkli pencereye yapıştırın " +
             "(sağ tık ya da Ctrl+V) ve klavyeden <b>Enter</b>'a basın.",
             "<b>3.</b> Birkaç dakika bekleyin; işlem bitince bu bilgisayar Ankamon'a kendiliğinden eklenir."]
          : ["<b>1.</b> Bu bilgisayarda <b>Terminal</b> uygulamasını açın.",
             "<b>2.</b> Aşağıdaki satırı <b>Kopyala</b> düğmesiyle alıp Terminal'e yapıştırın ve <b>Enter</b>'a basın. " +
             "Sorulursa bu bilgisayarın (yönetici) parolasını yazın.",
             "<b>3.</b> Birkaç dakika bekleyin; işlem bitince bu bilgisayar Ankamon'a kendiliğinden eklenir."];
        steps.forEach(s => win.add(label(s)));
        win.add(this.__commandRow(cmd));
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

      win.add(label("Komutu çalıştırdıktan sonra bilgisayar kısa süre içinde kendiliğinden eklenir. Görünmezse yöneticiniz " +
        "Ankamon'daki Varlıklar listesinden onaylayabilir.", { textColor: "app-muted" }));

      // Komut penceresi, cihaz bu komutla katılınca "başarıyla eklendi"ye dönüşür (kullanıcı isteği 2026-12-03).
      // Giriş ekranından (kimliksiz) yoklama: GET /enroll/login/status?code — cihaz ayrıntısı yalnız komutu üreten tarayıcıya gelir.
      let poll = null;
      const stopPoll = () => {
        if (poll) {
          poll.stop();
          poll.dispose();
          poll = null;
        }
      };
      const finish = (caption, headHtml, info, extra) => {
        stopPoll();
        timer.stop();
        win.removeAll();
        win.setCaption(caption);
        win.add(label(headHtml));
        const who = [info && info.name, info && info.ip, info && info.mac].filter(Boolean)
          .map(t => qx.bom.String.escape(t)).join(" · ");
        if (who) {
          win.add(label(who, { textColor: "app-muted" }));
        }
        if (extra) {
          win.add(label(extra, { textColor: "app-muted" }));
        }
        const done = new qx.ui.form.Button("Kapat");
        done.addListener("execute", () => win.close());
        ankamon.ui.Dialog.buttons(win, [done]);
      };
      poll = new qx.event.Timer(4000);
      poll.addListener("interval", () => {
        ankamon.io.Api.get("/enroll/login/status", { code: res.code }).then(st => {
          if (win.isDisposed()) {
            stopPoll();
            return;
          }
          if (st.state === "added") {
            finish("Bilgisayar eklendi", '<b style="font-size:15px">✅ Bilgisayar Ankamon\'a başarıyla eklendi.</b>', st,
              "Artık bu bilgisayarı Ankamon'da yönetebilirsiniz; giriş yaptıktan sonra Varlıklar listesinde görünür.");
          } else if (st.state === "pending") {
            // Komut başka bir bilgisayarda çalıştırıldıysa otomatik onay verilmez (bind_ip): cihaz katıldı, onay bekliyor.
            finish("Cihaz katıldı — onay bekliyor", "<b>Bir cihaz bu komutla katıldı, ancak otomatik onaylanmadı</b> " +
              "(komut büyük olasılıkla başka bir bilgisayarda çalıştırıldı).", st,
              "Yöneticiniz Ankamon'daki Varlıklar listesinden bu cihazı onaylayabilir.");
          }
        }).catch(() => { /* geçici hata / süre doldu: sonraki yoklama ya da süre sayacı */ });
      });
      poll.start();
      win.addListener("close", stopPoll);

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
    },

    /** Tarayıcıdan işletim sistemini kaba tespit: "windows" | "mac" | "linux" | "other" (telefon/tablet/bilinmeyen). */
    __detectOs() {
      const s = ((navigator.userAgent || "") + " " + (navigator.platform || "")).toLowerCase();
      if (/android|iphone|ipad|ipod|mobile/.test(s)) {
        return "other";  // Android UA'sı "linux" içerir; mobil cihazlar katılım için uygun değil, önce elenir.
      }
      if (/windows|win32|win64/.test(s)) {
        return "windows";
      }
      if (/mac os x|macintosh|macintel/.test(s)) {
        return "mac";
      }
      if (/linux|x11/.test(s)) {
        return "linux";
      }
      return "other";
    }
  }
});
