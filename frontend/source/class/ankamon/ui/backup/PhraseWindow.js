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
 * Kurtarma parolası (kullanıcı isteği 2026-12-29): Ankamon'un dışına çıkan yedekleri ve cihazlara erişim anahtarını kilitleyen tek parola.
 * Belirleme/değiştirme, gösterme ve kurtarma kartını yazdırma. Sistem ▸ Yedekler ve Ayarlar ▸ Cihaz güveni aynı pencereyi açar.
 * Yalnız ankamon hesabı; her adım parolasını yeniden sorar (backend Api\RestoreApi).
 */
qx.Class.define("ankamon.ui.backup.PhraseWindow", {
  type: "static",

  statics: {
    MIN: 12,

    /** @param change {Boolean} parola zaten var @param done {Function?} kaydedilince */
    open(change, done) {
      const T = ankamon.ui.backup.Text;
      const D = ankamon.ui.Dialog;
      const win = D.window("Kurtarma parolası", 540);
      win.add(T.label("Bu parola, Ankamon'un dışına çıkan yedekleri ve cihazlara erişim anahtarını kilitler. Bu bilgisayar bozulursa yeni bilgisayarda bu parola istenir."));
      win.add(T.label("<b>Unutursanız:</b>" + T.list([
        "Bu Ankamon çalışıyorsa parolayı bu ekrandan görebilir ya da değiştirebilirsiniz.",
        "Bu bilgisayar da kaybolduysa başka yerdeki kopyalar ve indirdiğiniz yedekler <b>bir daha açılamaz</b>. Parolayı kimse kurtaramaz."
      ])));
      if (change) {
        win.add(T.label("Başka yerdeki kopyalar yeni parolayla yeniden gönderilir; eskiler silinmez ve eski parolayla açılır. <b>Daha önce " +
          "indirdiğiniz dosyalar da eski parolayla açılır</b>: o dosyaları tutuyorsanız eski parolayı da saklayın.", { textColor: "app-warn" }));
      }
      const form = new ankamon.ui.Form();
      const first = form.password("phrase", "Kurtarma parolası", "En az 12 karakter");
      const second = form.password("again", "Parola (yeniden)", "Yeniden yazın");
      const tools = new qx.ui.container.Composite(new qx.ui.layout.HBox(10).set({ alignY: "middle" }));
      const show = new qx.ui.form.CheckBox("Göster");
      show.addListener("changeValue", e => ankamon.ui.PasswordDice.reveal([first, second], e.getData()));
      const dice = T.button("Rastgele", "dice", "16 karakterlik rastgele parola üretir ve gösterir.");
      dice.addListener("execute", () => {
        const value = ankamon.ui.PasswordDice.make(16);
        [first, second].forEach(f => f.setValue(value));
        show.setValue(true);
      });
      tools.add(dice);
      tools.add(show);
      form.addField("tools", "", tools);
      const mine = form.password("password", "ankamon parolanız");
      mine.setToolTip(ankamon.ui.ToolTipPolicy.wrapped("Giriş yaparken kullandığınız parola; kurtarma parolasıyla aynı olmasın."));
      win.add(form);
      const noted = new qx.ui.form.CheckBox("Parolayı yazdım; bu bilgisayardan ayrı bir yerde saklayacağım");
      win.add(noted);
      const status = T.errorLine();
      win.add(status);

      [first, second, mine].forEach(f => f.addListener("changeValue", () => status.exclude()));
      noted.addListener("changeValue", () => status.exclude());

      const save = T.button("Kaydet");
      const print = T.button("Kaydet ve yazdır", "print", "Kaydeder ve parolanın yazılı olduğu kurtarma kartını yazdırır.");
      const cancel = T.button("Vazgeç");
      cancel.addListener("execute", () => win.close());
      const submit = async printing => {
        const phrase = first.getValue() || "";
        const problem = phrase.length < this.MIN ? `Kurtarma parolası en az ${this.MIN} karakter olmalı.`
          : phrase !== (second.getValue() || "") ? "İki parola aynı değil."
          : !mine.getValue() ? "ankamon parolanızı yazın."
          : !printing && !noted.getValue() ? "Önce parolayı yazıp kutuyu işaretleyin." : "";
        if (problem) {
          status.set({ textColor: "error", value: problem, visibility: "visible" });
          return;
        }
        const ok = await T.busy([save, print, cancel], status, "Kaydediliyor…",
          () => ankamon.io.Api.post("/restore/phrase", { phrase, password: mine.getValue() }));
        if (ok === undefined) {
          return;
        }
        ankamon.ui.Toast.show("Kurtarma parolası kaydedildi.");
        if (printing) {
          try {   // kopya yeri de kartta yazsın
            this.print(phrase, (await ankamon.io.Api.post("/restore/phrase/show", { password: mine.getValue() })).target);
          } catch (e) {
            this.print(phrase, null);
          }
        }
        win.close();
        if (done) {
          done();
        }
      };
      save.addListener("execute", () => submit(false));
      print.addListener("execute", () => submit(true));
      D.buttons(win, [cancel, print, save]);
      ankamon.ui.WindowEnterSave.attach(win, save);
      win.open();
    },

    /** Parolanın olup olmadığını kendisi okuyup pencereyi açar (Ayarlar ▸ Cihaz güveni'nden). @param done {Function?} */
    async openFrom(done) {
      const D = ankamon.ui.Dialog;
      try {
        const data = await ankamon.io.Api.get("/backups");
        if (!data.owner) {
          D.alert("Kurtarma parolasını yalnız <b>ankamon</b> hesabı belirler.", "Kurtarma parolası");
          return;
        }
        if (!data.restore.hazir) {
          D.alert("Yedekleme hizmeti yanıt vermiyor. Sistem ▸ Altyapı ▸ Servisler'e bakın.", "Kurtarma parolası");
          return;
        }
        this.open(data.restore.parola.durum === "var", done);
      } catch (e) {
        D.error(e);
      }
    },

    /** Kayıtlı parolayı gösterir (ankamon parolası sorulur). */
    async show() {
      const T = ankamon.ui.backup.Text;
      const D = ankamon.ui.Dialog;
      const password = await D.promptPassword("Kurtarma parolasını görmek için ankamon parolanızı yazın.", "Göster", "Kurtarma parolası");
      if (!password) {
        return;
      }
      try {
        const res = await ankamon.io.Api.post("/restore/phrase/show", { password });
        const win = D.window("Kurtarma parolası", 460);
        win.add(T.label(`<div style="font:600 20px/1.5 ui-monospace,Consolas,monospace;overflow-wrap:anywhere;user-select:text">${T.esc(res.phrase)}</div>`, { selectable: true }));
        win.add(T.label("Yazılı bir kopyasını bu bilgisayardan ayrı, kilitli bir yerde tutun.", { textColor: "app-muted" }));
        const print = T.button("Yazdır", "print");
        print.addListener("execute", () => this.print(res.phrase, res.target));
        const close = T.button("Kapat");
        close.addListener("execute", () => win.close());
        D.buttons(win, [print, close]);
        win.open();
      } catch (e) {
        D.error(e);
      }
    },

    /** Kurtarma kartı: gizli çerçevede yazdırılır, ekranda kalmaz. Yeni bilgisayardaki «Kopya yerinden al» penceresinin sorduğu her şey yazar. */
    print(phrase, target) {
      const T = ankamon.ui.backup.Text;
      const frame = document.createElement("iframe");
      frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
      document.body.appendChild(frame);
      const row = (name, value) => `<tr><td>${name}</td><td><b>${T.esc(value)}</b></td></tr>`;
      const blank = "____________________";
      const place = target && target.tur === "disk" ? row("Takılı disk", target.disk) + row("Klasör", target.klasor)
        : target ? row(target.tur === "smb" ? "Paylaşım adresi" : "Sunucu (SFTP)", target.adres + (target.tur === "sftp" ? `, port ${target.port}` : "")) +
        row("Klasör", target.klasor) + row("Kullanıcı adı", target.kullanici) + row("Bu hesabın parolası", blank)
        : row("Kopya yeri", "henüz yok; belirleyince kartı yeniden yazdırın");
      const doc = frame.contentDocument;
      doc.open();
      doc.write(`<!doctype html><meta charset="utf-8"><title>Ankamon kurtarma kartı</title><style>body{font:15px/1.5 "Segoe UI",system-ui,sans-serif;margin:40px}` +
        `.c{border:2px solid #222;border-radius:10px;padding:22px 26px;max-width:620px}h1{font-size:21px;margin:0 0 12px}td{padding:3px 16px 3px 0;vertical-align:top}` +
        `.p{font:600 22px/1.4 ui-monospace,Consolas,monospace;letter-spacing:.5px;overflow-wrap:anywhere}</style><div class="c"><h1>Ankamon kurtarma kartı</h1><table>` +
        row("Sunucu", window.location.hostname) + row("Tarih", ankamon.util.Format.dateTime(Date.now())) +
        `<tr><td>Kurtarma parolası</td><td class="p">${T.esc(phrase)}</td></tr>` + place + "</table>" +
        "<p>Bilgisayar bozulursa: yeni bilgisayara Ankamon kurun, ankamon hesabıyla girin, Sistem ▸ Yedekler ▸ Geri dön ▸ «Kopya yerinden al…» ile buradaki bilgileri yazın.</p>" +
        "<p>Bu kâğıdı sunucudan ayrı, kilitli bir yerde saklayın.</p></div>");
      doc.close();
      window.setTimeout(() => {
        frame.contentWindow.focus();
        frame.contentWindow.print();
        window.setTimeout(() => frame.remove(), 60000);
      }, 250);
    }
  }
});
