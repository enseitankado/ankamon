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
 * Giriş ekranı ▸ "İstemci ekle" (kullanıcı isteği 2026-12-01): oturum açmadan 60 dakikalık katılım komutu (POST /enroll/login —
 * backend EnrollApi::createFromLogin). İstemci ekleme yetkisi ankamon dışında birine de verilmişse kullanıcı adı ve parola birlikte,
 * verilmemişse yalnız ankamon parolası sorulur (kullanıcı isteği 2026-12-25; GET /enroll/login ask_username). Varlık erişimi
 * gruplarla sınırlı kullanıcının birden çok grubu varsa grup da sorulur. «Debug» işaretlenirse komutun betiği ayrıntılı çıktı verir
 * (kullanıcı isteği 2026-12-26). Parola saklanmaz. Komut penceresi, ev hanımı bir
 * kullanıcının bile izleyebileceği sadelikte tutulur (kullanıcı isteği 2026-12-01): YALNIZ bu bilgisayarın işletim sistemine
 * özgü komut ve adım adım çalıştırma talimatı gösterilir; teknik ayrıntı (OpenSSH, anahtar…) yazılmaz.
 * Talimat sunucudan gelir (kullanıcı isteği 2026-12-07, teshis.htm — backend Core/EnrollPlatform::howto): sunucu istek
 * başlıklarından (User-Agent, HTTPS'te Client Hints: Windows sürümü ve mimarisi) hangi talimatın gösterileceğini seçer —
 * Windows 7/8/8.1/10/11'de yönetici penceresini açma yolu farklıdır. İşletim sistemi kesin değilse Windows ve Linux talimatı
 * birlikte gösterilir. Hangi paketin kurulacağına bu tahmin değil, komutun hedefte yaptığı yoklama karar verir.
 * Bu komutla katılan cihaz ayrıca otomatik onaylanır (auto_approve), gerekirse Varlıklar grid'inden elle onaylanır.
 *
 * Canlı izleme (kullanıcı isteği 2026-12-07, 2026-12-11): komut penceresi WATCH_MS'de bir katılımın durumunu sorar
 * (POST /enroll/login/watch — yalnız bu tarayıcıya verilen izleme değeriyle, backend EnrollApi::loginWatch). Komut istemcide
 * çalıştığı sezilir sezilmez komut penceresi kapanır, «Bilgisayar ekleniyor» penceresi açılır; başarıyla eklenince sunucu
 * komutu iptal eder ve o pencere «<istemci> başarıyla eklendi» görünümüne döner.
 */
qx.Class.define("ankamon.ui.devices.EnrollLoginDialog", {
  type: "static",

  statics: {
    WATCH_MS: 1500,
    /** Kullanıcı adının sorulup sorulmayacağı bu sürede öğrenilemezse pencere beklemeden açılır (sunucu gerekirse yine ister). */
    ASK_MS: 1500,
    /** Pencere açılmadan sunucuya soruluyor (bkz. open): düğmeye üst üste basılınca ikinci pencere açılmaz. */
    __opening: false,

    /** @param desktop {qx.ui.window.Desktop?} pencerelerin açılacağı yer (kilit ekranı); verilmezse uygulamanın kökü */
    async open(desktop = null) {
      if (this.__opening) {
        return;
      }
      this.__opening = true;
      let ask = false;
      try {
        const answer = await Promise.race([ankamon.io.Api.get("/enroll/login"),
          new Promise(resolve => setTimeout(() => resolve(null), this.ASK_MS))]);
        ask = !!(answer && answer.ask_username);
      } catch (e) {
        ask = false; // sunucu kullanıcı adı isterse yanıtında söyler (need_username)
      } finally {
        this.__opening = false;
      }
      const win = ankamon.ui.Dialog.window("İstemci ekle", 440);
      if (desktop) {
        desktop.add(win);
        win.setShowMinimize(false); // küçültülen pencere kilit ekranının altında kalan alt çubuğa giderdi
      }
      win.set({ contentPadding: 12, layout: new qx.ui.layout.VBox(10), resizable: true });
      const label = (html, extra) => new qx.ui.basic.Label(html).set(Object.assign({ rich: true, wrap: true, selectable: true }, extra));
      win.add(label("Yeni bir bilgisayarı Ankamon'a katmak için <b>60 dakika</b> geçerli bir kurulum komutu verilir. " +
        "Bu komutla eklenen bilgisayar <b>Varlıklar listesine otomatik olarak eklenir</b> (yönetici onayı beklenmez)."));
      const who = label("");
      const username = new qx.ui.form.TextField().set({ placeholder: "Kullanıcı adı" });
      const password = new qx.ui.form.PasswordField();
      const groupLabel = label("İstemcinin ekleneceği varlık grubu:", { visibility: "excluded" });
      const group = new qx.ui.form.SelectBox().set({ visibility: "excluded" });
      const debug = ankamon.ui.devices.EnrollDialog.debugBox();   // kullanıcı isteği 2026-12-26
      const message = label("", { textColor: "error", visibility: "excluded" });
      const showUsername = on => {
        ask = on;
        username.setVisibility(on ? "visible" : "excluded");
        password.setPlaceholder(on ? "Parola" : "ankamon kullanıcısının parolası");
        who.setValue(on ? "Devam etmek için <b>istemci ekleme yetkisi olan</b> bir Ankamon kullanıcısının adını ve parolasını yazın."
          : "Devam etmek için <b>ankamon</b> kullanıcısının parolasını yazın.");
      };
      showUsername(ask);
      [who, username, password, groupLabel, group, debug, message].forEach(widget => win.add(widget));
      // Birden çok grupta yetkisi olan kısıtlı kullanıcı: sunucu grup listesiyle yanıt verir, parola yeniden yazılmaz.
      const showGroups = groups => {
        group.removeAll().forEach(item => item.dispose());
        groups.forEach(g => group.add(new qx.ui.form.ListItem(g.name, null, g.id)));
        groupLabel.show();
        group.show();
      };
      username.addListener("input", () => { // listelenen gruplar önceki kullanıcınındır
        groupLabel.exclude();
        group.exclude();
      });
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
          const body = { password: password.getValue() || "", debug: !!debug.getValue() };
          if (ask) {
            body.username = (username.getValue() || "").trim();
          }
          const picked = group.isVisible() ? group.getSelection()[0] : null;
          if (picked) {
            body.group_id = picked.getModel();
          }
          const res = await ankamon.io.Api.post("/enroll/login", body);
          if (!win.isDisposed()) {
            win.close();
            this.__show(res, label, desktop);
          }
        } catch (e) {
          if (!win.isDisposed()) {
            message.setValue(qx.bom.String.escape(e.message));
            message.show();
            make.setEnabled(true);
            const data = e.data || {};
            if (Array.isArray(data.groups)) {
              showGroups(data.groups);
              group.focus();
              return;
            }
            if (data.need_username) {
              showUsername(true); // yetki, pencere açıldıktan sonra verilmiş
            }
            password.setValue("");
            (ask && !(username.getValue() || "").trim() ? username : password).focus();
          }
        }
      };
      make.addListener("execute", submit);
      username.addListener("keypress", e => e.getKeyIdentifier() === "Enter" && password.focus());
      password.addListener("keypress", e => e.getKeyIdentifier() === "Enter" && submit());
      ankamon.ui.Dialog.buttons(win, [make, close]);
      win.addListenerOnce("appear", () => (ask ? username : password).focus());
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
      const NAMES = { windows: "Windows", linux: "Linux", macos: "macOS" };
      // Katılımı eklentide olan aile (kullanıcı isteği 2026-12-10 — Windows: Windows eklentisi) eklentisi yüklü değilse ya da
      // kapalıysa komutu yoktur; sunucu nedenini verir (backend EnrollFamilyProviders::missing → howto.missing).
      const missing = how.missing || {};
      const missingOf = fam => (!res.commands[fam] && missing[fam]) || "";
      const blocked = how.show.length === 1 ? missingOf(how.show[0]) : "";
      const missingBox = text => {
        const box = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" })).set({ padding: [8, 10],
          decorator: new qx.ui.decoration.Decorator().set({ width: 1, color: "error", radius: 6 }) });
        box.add(new qx.ui.basic.Label("⚠").set({ font: "app-title", textColor: "error" }));
        box.add(label(`<b>${esc(text)}</b>`, { textColor: "error" }), { flex: 1 });
        return box;
      };

      if (blocked) {
        // Bu bilgisayar tanındı ama ailesinin katılımı Ankamon'da yok: adım ve komut yerine yalnız neden (tespit yanlışsa
        // aşağıdaki «Tüm komutları göster» öbür işletim sistemlerininkini açar).
        win.add(label("Bu bilgisayar şu an Ankamon'a eklenemiyor."));
      } else {
        win.add(label("Bu bilgisayarı Ankamon'a eklemek için aşağıdaki adımları izleyin."));
      }
      // Otomatik ekleme bilgisi (kullanıcı isteği 2026-12-04): giriş ekranından alınan komut auto_approve taşır
      // (EnrollApi::createFromLogin → done otomatik onay); bilgisayar yönetici onayı beklemeden Varlıklar'a girer.
      // Komut bu bilgisayarın adresine bağlıdır (bind_ip): başka bilgisayarda çalıştırılırsa onay yöneticiye kalır.
      const auto = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" })).set({ padding: [8, 10],
        decorator: new qx.ui.decoration.Decorator().set({ width: 1, color: "app-header", radius: 6 }) });
      auto.add(new qx.ui.basic.Label("ℹ").set({ font: "app-title", textColor: "app-header" }));
      auto.add(label("Komut çalışıp bitince bu bilgisayar <b>yönetici onayı beklemeden Ankamon'un Varlıklar listesine " +
        "otomatik olarak eklenir</b> ve Ankamon'dan yönetilebilir olur.", { toolTipText:
        "Giriş ekranından alınan komut otomatik onay taşır. Komut yalnız bu pencereyi açtığınız bilgisayar için geçerlidir; " +
        "başka bir bilgisayarda çalıştırılırsa güvenlik gereği otomatik eklenmez, yönetici Varlıklar listesinden onaylar." }), { flex: 1 });
      if (!blocked) {
        win.add(auto);
      }

      // Bir işletim sisteminin talimatı: numaralı adımlar (sunucunun düz metni) + komut satırı; komutu yoksa nedeni.
      const section = (fam, withTitle) => {
        const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(8));
        if (withTitle) {
          box.add(label(`<b>${esc(NAMES[fam] || fam)}</b>`));
        }
        (how[fam] || []).forEach((s, i) => box.add(label(`<b>${i + 1}.</b> ${esc(s)}`)));
        if (res.commands[fam]) {
          box.add(this.__commandRow(res.commands[fam]));
        } else if (missingOf(fam)) {
          box.add(missingBox(missingOf(fam)));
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
        win.add(label(`Bu bilgisayarın işletim sistemi: <b>${esc(client.label || NAMES[fam] || fam)}</b>`, { textColor: "app-muted" }));
        win.add(section(fam, false));
      }

      const status = label("", { textColor: "app-muted" });
      win.add(status);
      const tick = () => {
        const left = Math.max(0, Math.round(res.expires_at - Date.now() / 1000));
        status.setValue(left ? `Bu komut <b>${Math.ceil(left / 60)} dakika</b> daha geçerli.` +
          (res.debug ? " Debug açık: komut, adımlarını ekrana ayrıntılı yazar." : "")
          : "<b>Bu komutun süresi doldu.</b> Giriş ekranından yeniden alın.");
      };
      tick();
      const timer = new qx.event.Timer(this.WATCH_MS);
      timer.addListener("interval", tick);
      timer.start();
      win.addListener("close", () => timer.dispose());
      // Komut istemcide çalıştığı sezilir sezilmez (kullanıcı isteği 2026-12-11) bu pencere kapanır, ekleniyor/eklendi
      // penceresi açılır.
      const stopWatch = this.__watch(res, w => {
        stopWatch();
        win.close();
        this.__progressWindow(res, w, label, desktop);
      });
      win.addListener("close", () => stopWatch());

      const close = new qx.ui.form.Button("Kapat");
      close.addListener("execute", () => win.close());
      ankamon.ui.Dialog.buttons(win, [close]);
      win.open();
    },

    /**
     * Katılımın durumunu WATCH_MS'de bir sorar; komut sezilince (waiting/expired dışı her durum) her yanıtı onState'e verir.
     * @return {Function} izlemeyi durdurur
     */
    __watch(res, onState) {
      if (!res.watch) {
        return () => {};
      }
      let asking = false;
      let done = false;
      const timer = new qx.event.Timer(this.WATCH_MS);
      const stop = () => {
        if (!done) {
          done = true;
          timer.stop();
          qx.event.Timer.once(() => timer.dispose(), null, 0);
        }
      };
      timer.addListener("interval", async () => {
        if (asking || done) {
          return;
        }
        asking = true;
        try {
          const w = await ankamon.io.Api.post("/enroll/login/watch", { code: res.code, watch: res.watch });
          if (!done && w.state !== "waiting" && w.state !== "expired") {
            onState(w);
          } else if (!done && w.state === "expired") {
            stop();
          }
        } catch (e) {
          stop(); // komut bulunamadı (sunucu yenilendi vb.): izleme durur, pencere ekranda kalır
        } finally {
          asking = false;
        }
      });
      timer.start();
      return stop;
    },

    /** Ekleniyor / eklendi penceresi: ilk durumla açılır, sonuç kesinleşene dek izlemeyi sürdürür. */
    __progressWindow(res, first, label, desktop) {
      const win = ankamon.ui.Dialog.window("Bilgisayar ekleniyor", 520);
      if (desktop) {
        desktop.add(win);
        win.setShowMinimize(false);
      }
      win.set({ contentPadding: 16, layout: new qx.ui.layout.VBox(12), resizable: true, minWidth: 420 });
      const progress = label("");
      win.add(progress);
      const close = new qx.ui.form.Button("Kapat");
      close.addListener("execute", () => win.close());
      ankamon.ui.Dialog.buttons(win, [close]);
      let stop = () => {};
      const show = w => {
        if (win.isDisposed()) {
          return;
        }
        if (w.state === "approved" || w.state === "rejected") {
          stop();
        }
        this.__progress(win, progress, w, label);
      };
      stop = this.__watch(res, show);
      win.addListener("close", () => stop());
      show(first);
      win.open();
    },

    /**
     * İzleme yanıtını pencereye yansıtır. approved: pencerenin bütün içeriği başarı görünümüyle değişir (komut sunucuda iptal edildi).
     * @param w {Map} POST /enroll/login/watch yanıtı ({state, hostname, system, reason, device}); reason: desteklenmeme nedeni
     *   (ör. «… eklentisi Ankamon'da yüklü değil veya etkin değil …» — backend EnrollApi::precheck)
     */
    __progress(win, progress, w, label) {
      const esc = qx.bom.String.escape;
      const host = w.hostname ? `<b>${esc(w.hostname)}</b>` : "Bilgisayar";
      const text = {
        fetched: ankamon.ui.JobSpinner.label("Komut bilgisayarda çalışmaya başladı…"),
        checked: ankamon.ui.JobSpinner.label(`${host} tanındı, kurulum sürüyor…`),
        pending: `<b>ⓘ</b> ${host} Ankamon'a bildirildi, ancak komut başka bir bilgisayarda çalıştırıldığından güvenlik gereği ` +
          "otomatik eklenmedi. Yönetici Varlıklar listesinden onaylayınca eklenir.",
        rejected: `<b>✕</b> ${host} için katılım yönetici tarafından reddedildi.`,
        unsupported: w.reason
          ? `<b>✕</b> ${host}${w.system ? " (" + esc(w.system) + ")" : ""}: <b>${esc(w.reason)}</b> Kurulum yapılmadı.`
          : `<b>✕</b> ${host} desteklenmiyor${w.system ? " (" + esc(w.system) + ")" : ""}; kurulum yapılmadı. Ayrıntı ` +
            "komutun çalıştığı pencerede yazıyor."
      }[w.state];
      if (w.state !== "approved") {
        progress.setValue(text || "");
        progress.setVisibility(text ? "visible" : "excluded");
        return;
      }
      const d = w.device || {};
      const name = d.name || d.hostname || "Bilgisayar";
      win.setCaption("İstemci eklendi");
      win.removeAll().forEach(child => child.dispose());
      const head = new qx.ui.container.Composite(new qx.ui.layout.HBox(12).set({ alignY: "middle" }));
      head.add(new qx.ui.basic.Label("✓").set({ font: "app-title", textColor: "app-header" }));
      head.add(label(`<b>${esc(name)}</b> başarıyla Ankamon'a eklendi.`, { font: "app-title" }), { flex: 1 });
      win.add(head);
      const rows = [["Takma ad", d.name], ["Bilgisayar adı", d.hostname], ["IP adresi", d.ip], ["MAC adresi", d.mac],
        ["Kablosuz MAC", d.wifi_mac && d.wifi_mac !== d.mac ? d.wifi_mac : ""]].filter(row => row[1]);  // qx derleyicisi [, v] desenini ayrıştıramıyor
      if (rows.length) {
        win.add(label(rows.map(([k, v]) => `${k}: <b>${esc(v)}</b>`).join("<br>")));
      }
      win.add(label("Bilgisayar Varlıklar listesinde ve artık Ankamon'dan yönetilebilir. Kullanılan kurulum komutu iptal edildi; " +
        "başka bir bilgisayarda çalışmaz. Yeni bir bilgisayar eklemek için giriş ekranından yeni komut alın.", { textColor: "app-muted" }));
      const close = new qx.ui.form.Button("Kapat");
      close.addListener("execute", () => win.close());
      ankamon.ui.Dialog.buttons(win, [close]);
      qx.ui.core.queue.Manager.flush();
      win.center();
      close.focus();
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
