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
 * Kullanıcı hazır komutlarında ad kutusu BOŞ bırakılınca açılan kullanıcı seçme penceresi (kullanıcı isteği 2026-12-10): seçili
 * cihazlardaki kullanıcılar işaretlenebilir listede (çoklu seçimde ada göre birleşik, her kullanıcının kaç cihazda olduğu
 * yazılır), komut işaretlenenlerin adlarıyla çalışır. Ad yazılırsa pencere açılmaz: komut eskisi gibi yazılan adlarla çalışır.
 *
 * Hangi alan: action.json params[].account_picker = {list, skip_if?}
 *  - list "accounts": hesap listesi görevi (DeviceOps.accountsOf — Kullanıcı/oturum ▸ Kullanıcı sil… ve Parola ayarla…
 *    pencereleriyle aynı kaynak ve önbellek); cihaz yönetimi için korunan hesaplar (PROTECTED) listelenmez — API
 *    (JobsApi::UNDELETABLE_USERS / ADMIN_ACCOUNTS) ve cihaz betikleri de reddeder ya da ayrı yetki ister.
 *  - list "lockable": kilit durumlarıyla (ui.devices.AccountLock.states — Hesabı kilitle… penceresiyle aynı; Windows'ta da
 *    çalışır). Korunan hesapları cihaz betiği listelemez; her cihazında zaten Ankamon'ca kilitli olan soluk.
 *  - list "locked": yalnız kilitli hesaplar (Kilitli hesaplar… penceresiyle aynı); Ankamon dışında kilitlenmiş olan soluk
 *    (önceki durumu bilinmediğinden buradan açılmaz).
 *  - skip_if {ANAHTAR: değer}: formda bu seçim yapılmışsa adlar zaten yok sayılır, liste açılmaz (ör. Kullanıcı ayarlarını
 *    sıfırla ▸ «Cihazdaki bütün kullanıcılar»).
 * Adlar virgülle birleştirilir (Kullanıcı sil… / Parola ayarla… / Hesabı kilitle… gibi; Windows hesap adında boşluk olabilir).
 * Adı virgül içeren ya da alanın biçim kuralına (pattern) uymayan hesap soluk gösterilir: sunucu reddederdi.
 *
 * Kullananlar: Komut çalıştır (DeviceOps.run), parametre penceresi (DeviceOps.runReadyAction — sabit komutlar, görev
 * yöneticisi) ve web terminalin Hazır komutlar menüsü (ui.ssh.TerminalActions). Zamanlanmış görevde liste yoktur (cihazlar
 * çalışma anında belli olur): orada ad yazılır.
 */
qx.Class.define("ankamon.ui.devices.ReadyCommandAccountPicker", {
  type: "static",

  statics: {
    /** Listede gösterilmeyen, cihaz yönetimi için korunan hesaplar ("accounts" listesi; bkz. JobsApi). */
    PROTECTED: ["root", "etapadmin"],

    /** Ad kutusunun boşken görünen ipucu (DeviceOps.actionForm). */
    PLACEHOLDER: "Boş bırakırsanız cihazdaki kullanıcılar listelenir, oradan seçersiniz",

    RED: "#c42b1c",

    /** Hesap listesinden doldurulabilen alan (action.json "account_picker") ya da null. */
    param(action) {
      if (!action || action.extEntry) {
        return null;
      }
      return (action.params || []).find(p => p && p.account_picker && p.account_picker.list) || null;
    },

    /** Ad kutusu boş ve liste açılmalı mı (skip_if seçimi yapılmışsa adlar yok sayılır: açılmaz). */
    needed(action, values) {
      const p = this.param(action);
      if (!p || String((values || {})[p.key] || "").trim()) {
        return false;
      }
      return !Object.entries(p.account_picker.skip_if || {}).some(([key, value]) => (values || {})[key] === value);
    },

    /**
     * Gerekirse kullanıcı seçtirir.
     * @param action {Map} /api/actions öğesi
     * @param devices {Array} komutun çalışacağı cihazlar
     * @param values {Map} formun değerleri
     * @return {Promise<Map|null>} değerler (ad kutusu boşsa seçilen adlarla dolu); pencere kapatılırsa null
     */
    complete(action, devices, values) {
      if (!this.needed(action, values) || !(devices || []).length) {
        return Promise.resolve(values);
      }
      return new Promise(resolve => this.__open(action, devices, values, resolve));
    },

    __deviceName(device) {
      return device.label || device.hostname || device.ip || "#" + device.id;
    },

    __accountLabel(acc) {
      const esc = qx.bom.String.escape;
      return acc.full_name && acc.full_name !== acc.name ? `${esc(acc.full_name)} (${esc(acc.name)})` : esc(acc.name);
    },

    /**
     * Cihazların kullanıcıları, ada göre birleşik. @return {Promise<Map>} {rows: [{acc, n, locked, external, sessions}],
     * failed: [cihaz adı: neden]}
     */
    async __load(mode, targets, onProgress) {
      const merged = new Map();
      const failed = [];
      const add = (acc, flags = {}) => {
        const hit = merged.get(acc.name) || { acc, n: 0, locked: 0, external: 0, sessions: 0 };
        hit.n++;
        hit.locked += flags.locked ? 1 : 0;
        hit.external += flags.external ? 1 : 0;
        hit.sessions += flags.session ? 1 : 0;
        merged.set(acc.name, hit);
      };
      if (mode === "accounts") {
        let done = 0;
        const results = await Promise.allSettled(targets.map(d => ankamon.ui.DeviceOps.accountsOf(d).finally(() => onProgress(++done))));
        results.forEach((r, i) => {
          if (r.status === "rejected") {
            failed.push(`${this.__deviceName(targets[i])}: ${(r.reason && r.reason.message) || r.reason}`);
            return;
          }
          (r.value || []).filter(acc => acc && acc.name && !this.PROTECTED.includes(acc.name)).forEach(acc => add(acc));
        });
      } else {
        // Kilit durumları (actions/user-lock-list): korunan hesapları cihaz betiği zaten listelemez.
        const results = await ankamon.ui.devices.AccountLock.states(targets, n => onProgress(n));
        results.forEach(r => {
          if (r.error) {
            failed.push(`${this.__deviceName(r.device)}: ${r.error}`);
            return;
          }
          if (!r.complete) {
            failed.push(`${this.__deviceName(r.device)}: liste eksik geldi (çok hesap)`);
          }
          r.accounts.forEach(acc => add(acc, { locked: acc.state === "kilitli", external: acc.state === "dis", session: acc.session }));
        });
      }
      const rows = [...merged.values()].sort((a, b) =>
        (a.acc.full_name || a.acc.name).localeCompare(b.acc.full_name || b.acc.name, "tr"));
      return { rows, failed };
    },

    /**
     * Listedeki satır: {html, enabled, why} — why: soluk satırın ipucu. "locked" listesinde kilidi olmayan hesap null (gösterilmez).
     */
    __row(mode, row, total, nameOk) {
      const { acc, n, locked, external, sessions } = row;
      const multi = total > 1;
      const notes = [];
      if (multi) {
        notes.push(`<span style="opacity:.7">${n}/${total} cihazda</span>`);
      }
      let enabled = true;
      let why = null;
      if (mode === "lockable") {
        if (locked) {
          notes.push(`<span style="color:${this.RED}">🔒 ${locked === n ? "kilitli" : locked + " cihazda kilitli"}</span>`);
        }
        if (external) {
          notes.push(`<span style="opacity:.7">Ankamon dışında kilitli${multi ? " (" + external + " cihazda)" : ""}</span>`);
        }
        enabled = locked < n;
        why = enabled ? null : "Bu hesap zaten kilitli.";
      } else if (mode === "locked") {
        if (!locked && !external) {
          return null;
        }
        if (locked) {
          notes.push(`<span style="color:${this.RED}">🔒 ${multi ? locked + " cihazda kilitli" : "kilitli"}</span>`);
        }
        if (external) {
          notes.push(`<span style="opacity:.7">Ankamon dışında kilitli${multi ? " (" + external + " cihazda)" : ""}</span>`);
        }
        enabled = locked > 0;
        why = enabled ? null : "Bu hesabı Ankamon kilitlemedi; önceki durumu bilinmediği için buradan açılmaz.";
      }
      if (mode !== "accounts" && sessions) {
        notes.push(`<span style="color:#2fa84a">● oturumu açık${multi ? " (" + sessions + " cihazda)" : ""}</span>`);
      }
      if (enabled && !nameOk) {
        enabled = false;
        why = "Bu hesabın adı bu komutla kullanılamıyor (izin verilmeyen bir işaret içeriyor).";
      }
      return { html: this.__accountLabel(acc) + (notes.length ? " — " + notes.join(" · ") : ""), enabled, why };
    },

    async __open(action, devices, values, resolve) {
      const esc = qx.bom.String.escape;
      const P = ankamon.ui.devices.Platforms;
      const Catalog = ankamon.ui.devices.ReadyCommandCatalog;
      const param = this.param(action);
      const mode = param.account_picker.list;
      // Yalnız komutun çalışacağı cihazlar okunur (işletim sistemi uymayanı worker zaten atlar; ör. Linux'a özgü Kullanıcı
      // ayarlarını sıfırla'da Windows cihazın hesapları sorulmaz).
      const fams = Catalog.platforms(action);
      let targets = devices.filter(d => fams.includes(P.familyOf(d)) && (!d.os_name || Catalog.osFits(action, [d])));
      if (!targets.length) {
        targets = devices;
      }
      const total = targets.length;
      let rx = null;
      try {
        rx = param.pattern ? new RegExp(param.pattern, "u") : null;
      } catch (e) {
        rx = null;
      }

      let settled = false;
      const finish = result => {
        if (!settled) {
          settled = true;
          resolve(result);
        }
      };
      const win = ankamon.ui.Dialog.window(`${action.title} — kullanıcı seçin`, 560);
      win.addListener("close", () => finish(null));
      win.add(new qx.ui.basic.Label(`Kullanıcı adı yazılmadı. <b>${esc(action.title)}</b> komutunun uygulanacağı kullanıcıları ` +
        "aşağıdaki listeden işaretleyin." + (total > 1 ? ` Liste ${total} cihazdaki kullanıcılardan oluşur; her kullanıcının kaç ` +
          "cihazda olduğu yanında yazar." : "")).set({ rich: true, wrap: true }));
      const spin = text => ankamon.ui.JobSpinner.label(text);
      const status = new qx.ui.basic.Label(spin(`Kullanıcılar okunuyor… (0/${total} cihaz)`)).set({ rich: true, wrap: true, textColor: "app-muted" });
      win.add(status);
      const filter = new qx.ui.form.TextField().set({ placeholder: "Süz… (kullanıcı adı ya da tam ad)", liveUpdate: true });
      // Dolu süzgeç kutusu vurgu tonuna boyanır (kullanıcı isteği 2026-11-26, bkz. ui.table.ActiveFilterTint).
      ankamon.ui.table.ActiveFilterTint.attach(filter);
      const all = new qx.ui.form.CheckBox("Görünenlerin tümü");
      const top = new qx.ui.container.Composite(new qx.ui.layout.HBox(10).set({ alignY: "middle" }));
      top.add(filter, { flex: 1 });
      top.add(all);
      win.add(top);
      const list = new qx.ui.container.Composite(new qx.ui.layout.VBox(4));
      const scroll = new qx.ui.container.Scroll(list).set({ height: 60, minHeight: 96 });
      win.add(scroll, { flex: 1 });
      win.add(new qx.ui.basic.Label("Cihazın yönetimi için korunan hesaplar (cihaz yönetici hesapları, sistem hesapları) listede yok.")
        .set({ rich: true, wrap: true, textColor: "app-muted" }));
      const cancel = new qx.ui.form.Button("Vazgeç");
      cancel.addListener("execute", () => win.close());
      const go = new qx.ui.form.Button("Çalıştır").set({ enabled: false });
      ankamon.ui.Dialog.buttons(win, [cancel, go]);
      win.open();

      const boxes = [];
      const chosen = () => boxes.filter(b => b.getEnabled() && b.getValue()).map(b => b.getModel());
      const visible = () => boxes.filter(b => b.getEnabled() && b.getVisibility() === "visible");
      const update = () => {
        const k = chosen().length;
        go.set({ enabled: k > 0, label: k ? `Çalıştır (${k} kullanıcı)` : "Çalıştır" });
      };
      all.addListener("execute", () => visible().forEach(b => b.setValue(all.getValue())));
      filter.addListener("changeValue", () => {
        const q = (filter.getValue() || "").trim().toLocaleLowerCase("tr");
        boxes.forEach(b => b.setVisibility(!q || b.getUserData("search").includes(q) ? "visible" : "excluded"));
        all.setValue(visible().length > 0 && visible().every(b => b.getValue()));
      });

      let loaded;
      try {
        loaded = await this.__load(mode, targets, n => !win.isDisposed() && status.setValue(spin(`Kullanıcılar okunuyor… (${n}/${total} cihaz)`)));
      } catch (e) {
        if (!win.isDisposed()) {
          status.setValue(`<span style="color:${this.RED}">Kullanıcılar okunamadı: ${esc(e.message || String(e))}</span>`);
        }
        return;
      }
      if (win.isDisposed()) {
        return;
      }
      loaded.rows.forEach(row => {
        // Virgül adları ayırır: virgüllü ad iki ad sayılırdı. Baştaki/sondaki boşluk sunucuda kırpılır.
        const name = row.acc.name;
        const shown = this.__row(mode, row, total, !name.includes(",") && name.trim() === name && (!rx || rx.test(name)));
        if (!shown) {
          return;
        }
        const box = new qx.ui.form.CheckBox(shown.html).set({ model: row.acc.name, rich: true, enabled: shown.enabled });
        if (shown.why) {
          box.set({ toolTipText: shown.why, showToolTipWhenDisabled: true });
        }
        box.setUserData("search", `${row.acc.name} ${row.acc.full_name || ""}`.toLocaleLowerCase("tr"));
        box.addListener("changeValue", update);
        boxes.push(box);
        list.add(box);
      });
      const rootHeight = (qx.core.Init.getApplication().getRoot().getBounds() || { height: 800 }).height;
      win.setMaxHeight(rootHeight - 20);
      scroll.setHeight(Math.min(Math.max(boxes.length, 1) * 26 + 8, 340));
      qx.ui.core.queue.Manager.flush(); // yeni yükseklik uygulanmadan center() eski boyuta göre ortalar
      win.center();
      const pick = { accounts: "Komutun uygulanacağı kullanıcıları işaretleyin.", lockable: "Kilitlenecek kullanıcıları işaretleyin.",
        locked: "Kilidi açılacak kullanıcıları işaretleyin." };
      const none = { accounts: "Listelenecek kullanıcı bulunamadı.", lockable: "Kilitlenebilecek kullanıcı bulunamadı.",
        locked: "Seçili cihazlarda Ankamon'un kilitlediği hesap yok." };
      const failed = loaded.failed;
      status.setValue((boxes.length ? pick[mode] || pick.accounts : none[mode] || none.accounts) + (failed.length
        ? `<br><span style="color:${this.RED}">${failed.length} cihazın kullanıcıları okunamadı: ` +
          failed.slice(0, 3).map(esc).join(", ") + (failed.length > 3 ? " …" : "") + "</span>" : ""));
      update();
      if (boxes.length) {
        filter.focus();
      }

      go.addListener("execute", async () => {
        const names = chosen();
        if (!names.length) {
          return;
        }
        if (action.confirm) {
          const where = devices.length > 1 ? `<b>${devices.length} cihazda</b>` : `<b>${esc(this.__deviceName(devices[0]))}</b> cihazında`;
          const shown = names.slice(0, 20).map(n => "• " + esc(n)).join("<br>") + (names.length > 20 ? `<br>… ve ${names.length - 20} kullanıcı daha` : "");
          const ok = await ankamon.ui.Dialog.confirm(`<b>${esc(action.title)}</b> ${where} şu ${names.length} kullanıcı için ` +
            `çalıştırılsın mı?<br><br>${shown}`, "Çalıştır");
          if (!ok || win.isDisposed()) {
            return;
          }
        }
        // Kullanıcı sil/kilitle/kilidini aç sonrası "Oturum aç" ve pencerelerdeki hesap listeleri cihazdan yeniden okunsun.
        ankamon.ui.DeviceOps.forgetAccounts(devices);
        finish(Object.assign({}, values, { [param.key]: names.join(", ") }));
        win.close();
      });
    }
  }
});
