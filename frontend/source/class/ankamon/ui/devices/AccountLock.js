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
 * Cihazda kullanıcı hesabı kilidi (kullanıcı isteği 2026-12-03): sağ menü (ve araç çubuğu) Kullanıcı/oturum ▸ Hesabı kilitle…
 * ve Kilitli hesaplar…. Kilitlenen hesap kilit açılana dek parola, PIN, USB anahtarı, QR kod, otomatik oturum ya da SSH ile
 * oturum açamaz; istenirse açık oturumu da kapatılır. İşi hazır işlemler yapar (actions/user-lock, user-unlock,
 * user-lock-list — Linux run.sh; Windows run.ps1 Windows eklentisinde): kilitten önceki durum cihazdaki kilit kaydında tutulur, kilit açılınca
 * geri gelir. Hesap listesi ve kilit durumları her pencere açılışında cihazdan taze okunur (user-lock-list; önbellek yok,
 * Windows'ta da çalışır). "Oturum aç" listesi kilitli hesabı işaretler (worker executor/accounts.py "locked").
 * Yetki: devices.users. Korunan hesaplar (root, etapadmin, Ankamon'un bağlandığı hesap, sistem hesapları) listelenmez;
 * API (JobsApi::UNLOCKABLE_USERS) ve cihaz betiği de reddeder.
 */
qx.Class.define("ankamon.ui.devices.AccountLock", {
  type: "static",

  statics: {
    /** Menü simgeleri (Unicode — bkz. ankamon.ui.Shell.ICON başındaki not). */
    ICON: { lock: "⊘", locked: "🔓" },

    /** Hazır işlem kimlikleri (actions/<kimlik>). */
    LIST_ACTION: "user-lock-list",
    LOCK_ACTION: "user-lock",
    UNLOCK_ACTION: "user-unlock",

    /** Görev bitişi en çok bu kadar beklenir (ms): çok cihazda işlemler sırayla gruplanabilir. */
    WAIT_MS: 240000,

    RED: "#c42b1c",

    __name(device) {
      return device.label || device.hostname || device.ip || "#" + device.id;
    },

    __where(devices) {
      return devices.length > 1 ? `${devices.length} cihaz` : this.__name(devices[0]);
    },

    __accountLabel(acc) {
      const esc = qx.bom.String.escape;
      return acc.full_name && acc.full_name !== acc.name ? `${esc(acc.full_name)} (${esc(acc.name)})` : esc(acc.name);
    },

    /** Kilit tarihi: kilit kaydındaki ISO zaman ya da (Ankamon dışı kilitte) hesabın son kullanma günü. */
    __when(date) {
      if (!date) {
        return "";
      }
      const ms = Date.parse(date);
      if (isNaN(ms)) {
        return date;
      }
      return /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(ms).toLocaleDateString("tr-TR") : ankamon.util.Format.dateTime(ms);
    },

    /** Görevi başlatır, bitmesini bekler. @return {Promise<Array>} job.targets */
    async __runAndWait(body, onProgress) {
      const id = (await ankamon.io.Api.post("/jobs", body)).id;
      const end = Date.now() + this.WAIT_MS;
      while (Date.now() < end) {
        const job = (await ankamon.io.Api.get(`/jobs/${id}`)).job;
        const targets = job.targets || [];
        const done = targets.filter(t => !["queued", "running"].includes(t.status)).length;
        if (onProgress) {
          onProgress(done, targets.length);
        }
        if (done === targets.length) {
          return targets;
        }
        await new Promise(r => setTimeout(r, 700));
      }
      throw new Error("zaman aşımı — İşlemler sayfasından izleyin");
    },

    /** Hedefin çıktısının son anlamlı satırı (hata gösterimi için). */
    __lastLine(text) {
      return String(text || "").split("\n").map(l => l.trim()).filter(Boolean).pop() || "";
    },

    /**
     * Seçili cihazlardaki kilitlenebilir hesaplar ve kilit durumları (hazır işlem user-lock-list).
     * @return {Promise<Array>} cihaz başına {device, accounts: [{name, full_name, state: acik|kilitli|dis, date, session}],
     *   complete} ya da {device, error}
     */
    async states(devices, onProgress) {
      const byId = new Map(devices.map(d => [d.id, d]));
      const targets = await this.__runAndWait({
        type: "action", action: this.LIST_ACTION, device_ids: devices.map(d => d.id), values: {}
      }, onProgress);
      return targets.map(t => {
        const device = byId.get(t.device_id) || { id: t.device_id, label: t.device };
        if (t.status !== "ok") {
          return { device, error: this.__lastLine(t.output) || t.status };
        }
        const accounts = [];
        let total = null;
        String(t.output || "").split("\n").forEach(raw => {
          const f = raw.replace(/\r$/, "").split("\t");
          if (f[0] === "@hesap" && f[1]) {
            accounts.push({ name: f[1], full_name: f[2] || null, state: f[3] || "acik", date: f[4] || "", session: f[5] === "1" });
          } else if (/^@son \d+/.test(f[0])) {
            total = parseInt(f[0].slice(5), 10);
          }
        });
        return { device, accounts, complete: total === accounts.length };
      });
    },

    /** Okunamayan / eksik okunan cihazlar için durum satırı eki. */
    __problems(results) {
      const esc = qx.bom.String.escape;
      const failed = results.filter(r => r.error);
      const partial = results.filter(r => r.accounts && !r.complete);
      const out = [];
      if (failed.length) {
        out.push(`<span style="color:${this.RED}">${failed.length} cihaz okunamadı: ` +
          failed.slice(0, 4).map(r => `${esc(this.__name(r.device))} (${esc(r.error)})`).join(", ") + (failed.length > 4 ? " …" : "") + "</span>");
      }
      if (partial.length) {
        out.push(`<span style="color:${this.RED}">${partial.length} cihazın listesi eksik geldi (çok hesap).</span>`);
      }
      return out.join("<br>");
    },

    /** Süzme kutusu + "Görünenlerin tümü" + kaydırılan liste (bkz. DeviceOps.setPasswords). */
    __listPane(win) {
      const filter = new qx.ui.form.TextField().set({ placeholder: "Süz… (hesap, tam ad ya da cihaz)", liveUpdate: true });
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
      const boxes = [];
      const visible = () => boxes.filter(b => b.getEnabled() && b.getUserData("row").getVisibility() === "visible");
      all.addListener("execute", () => visible().forEach(b => b.setValue(all.getValue())));
      filter.addListener("changeValue", () => {
        const q = (filter.getValue() || "").trim().toLocaleLowerCase("tr");
        boxes.forEach(b => b.getUserData("row").setVisibility(!q || b.getUserData("search").includes(q) ? "visible" : "excluded"));
        all.setValue(visible().length > 0 && visible().every(b => b.getValue()));
      });
      const fit = () => {
        const rootHeight = (qx.core.Init.getApplication().getRoot().getBounds() || { height: 800 }).height;
        win.setMaxHeight(rootHeight - 20);
        scroll.setHeight(Math.min(Math.max(boxes.length, 1) * 26 + 8, 340));
        qx.ui.core.queue.Manager.flush(); // yeni yükseklik uygulanmadan center() eski boyuta göre ortalar
        win.center();
      };
      const clear = () => {
        boxes.length = 0;
        list.removeAll().forEach(w => w.dispose());
        all.setValue(false);
      };
      return { list, boxes, all, fit, clear, chosen: () => boxes.filter(b => b.getValue()) };
    },

    /**
     * Kullanıcı/oturum ▸ Hesabı kilitle…: seçili (çevrimiçi) cihazlardaki hesaplar tek listede (çoklu seçimde ada göre
     * birleşik — bkz. DeviceOps.deleteUsers), kilitlenecekler işaretlenir; "Açık oturumu da kapat" isteğe bağlı.
     */
    async lock(devices, user) {
      if (!devices.length) {
        ankamon.ui.Dialog.alert("Çevrimiçi cihaz yok.");
        return;
      }
      const esc = qx.bom.String.escape;
      const where = this.__where(devices);
      const win = ankamon.ui.Dialog.window(`Hesabı kilitle — ${where}`, 580);
      // PIN, USB anahtarı ve QR kodla giriş ile etapadmin hesabı Pardus ETAP'a özgüdür: yalnız seçimde ETAP varken anılır.
      const etap = ankamon.ui.DeviceOps.etapIn(devices);
      const ways = etap ? "parola, PIN, USB anahtarı ya da QR kodla" : "parolayla ya da başka bir yolla";
      win.add(new qx.ui.basic.Label(`Kilitlenen hesap, kilidi açılana dek <b>${ways}</b> oturum ` +
        "açamaz. Kilidi açmak için: Kullanıcı/oturum ▸ Kilitli hesaplar…").set({ rich: true, wrap: true }));
      // Süren okuma dönen halkayla (KALICI KURAL — ui.JobSpinner).
      const spin = text => ankamon.ui.JobSpinner.label(text);
      const status = new qx.ui.basic.Label(spin(`Hesaplar okunuyor… (0/${devices.length} cihaz)`)).set({ rich: true, wrap: true, textColor: "app-muted" });
      win.add(status);
      const pane = this.__listPane(win);
      const closeSessions = new qx.ui.form.CheckBox("Açık oturumu da kapat (kaydedilmemiş işler kaybolur)");
      win.add(closeSessions);
      const go = new qx.ui.form.Button("Kilitle").set({ enabled: false });
      ankamon.ui.Dialog.buttons(win, [go]);
      win.open();

      let results;
      try {
        results = await this.states(devices, (n, total) => !win.isDisposed() && status.setValue(spin(`Hesaplar okunuyor… (${n}/${total} cihaz)`)));
      } catch (e) {
        if (!win.isDisposed()) {
          status.setValue(`<span style="color:${this.RED}">Hesaplar okunamadı: ${esc(e.message || String(e))}</span>`);
        }
        return;
      }
      if (win.isDisposed()) {
        return;
      }
      // Ada göre birleştir: kaç cihazda var, kaçında Ankamon kilitli, kaçında Ankamon dışında kilitli, kaçında oturumu açık.
      const merged = new Map();
      results.filter(r => r.accounts).forEach(r => r.accounts.forEach(acc => {
        const hit = merged.get(acc.name) || { acc, n: 0, locked: 0, external: 0, sessions: 0 };
        hit.n++;
        hit.locked += acc.state === "kilitli" ? 1 : 0;
        hit.external += acc.state === "dis" ? 1 : 0;
        hit.sessions += acc.session ? 1 : 0;
        merged.set(acc.name, hit);
      }));
      const multi = devices.length > 1;
      const sorted = [...merged.values()].sort((a, b) =>
        (a.acc.full_name || a.acc.name).localeCompare(b.acc.full_name || b.acc.name, "tr"));
      sorted.forEach(({ acc, n, locked, external, sessions }) => {
        const notes = [];
        if (multi) {
          notes.push(`<span style="opacity:.7">${n}/${devices.length} cihazda</span>`);
        }
        if (locked) {
          notes.push(`<span style="color:${this.RED}">🔒 ${locked === n ? "kilitli" : locked + " cihazda kilitli"}</span>`);
        }
        if (external) {
          notes.push(`<span style="opacity:.7">Ankamon dışında kilitli${multi ? " (" + external + " cihazda)" : ""}</span>`);
        }
        if (sessions) {
          notes.push(`<span style="color:#2fa84a">● oturumu açık${multi ? " (" + sessions + " cihazda)" : ""}</span>`);
        }
        const box = new qx.ui.form.CheckBox(this.__accountLabel(acc) + (notes.length ? " — " + notes.join(" · ") : ""))
          .set({ model: acc.name, rich: true, enabled: locked < n });
        box.setUserData("row", box);
        box.setUserData("search", `${acc.name} ${acc.full_name || ""}`.toLocaleLowerCase("tr"));
        box.addListener("changeValue", () => go.setEnabled(pane.chosen().length > 0));
        pane.boxes.push(box);
        pane.list.add(box);
      });
      pane.fit();
      status.setValue((pane.boxes.length
        ? "Kilitlenecek hesapları işaretleyin."
        : `Kilitlenebilecek kullanıcı hesabı bulunamadı (cihaz yönetici hesabı, ${etap ? "etapadmin, " : ""}Ankamon'un bağlandığı hesap ve sistem hesapları listelenmez).`) +
        (this.__problems(results) ? "<br>" + this.__problems(results) : ""));

      go.addListener("execute", async () => {
        const names = pane.chosen().map(b => b.getModel());
        const close = closeSessions.getValue();
        const ok = await ankamon.ui.Dialog.confirm(
          `<b>${esc(where)}</b> üzerinde ${names.length} hesap kilitlensin mi?<br><br>${names.map(n => "• " + esc(n)).join("<br>")}<br><br>` +
          `Kilidi açılana dek bu hesaplar ${ways} oturum açamaz. ` +
          (close ? "<b>Açık oturumları kapatılacak</b>; kaydedilmemiş işler kaybolur."
            : "Açık oturumları kapatılmaz; oturum kapanınca yeniden açılamaz."), "Kilitle");
        if (!ok) {
          return;
        }
        win.close();
        ankamon.ui.DeviceOps.forgetAccounts(devices); // "Oturum aç" listesi kilit işaretini yeniden okusun
        ankamon.ui.Jobs.show(ankamon.io.Api.post("/jobs", {
          type: "action", action: this.LOCK_ACTION, device_ids: devices.map(d => d.id),
          values: { KULLANICILAR: names.join(", "), OTURUM: close ? "kapat" : "koru" }
        }).then(res => res.id), `Hesabı kilitle — ${names.length > 3 ? names.length + " hesap" : names.join(", ")}`);
      });
    },

    /**
     * Kullanıcı/oturum ▸ Kilitli hesaplar…: seçili (çevrimiçi) cihazlardaki kilitli hesaplar, cihaz başına satır (hesap, cihaz,
     * kilit tarihi). Satırdaki "Kilidi aç" tek tıkla o cihazda açar; işaretlenenler topluca açılır. Ankamon dışında kilitlenmiş
     * (süresi dolmuş / devre dışı) hesaplar bilgi için listelenir, önceki durumları bilinmediğinden buradan açılmaz.
     */
    async openLocked(devices, user) {
      if (!devices.length) {
        ankamon.ui.Dialog.alert("Çevrimiçi cihaz yok.");
        return;
      }
      const esc = qx.bom.String.escape;
      const where = this.__where(devices);
      const win = ankamon.ui.Dialog.window(`Kilitli hesaplar — ${where}`, 680, { maximizable: true });
      const status = new qx.ui.basic.Label("").set({ rich: true, wrap: true, textColor: "app-muted" });
      win.add(status);
      const pane = this.__listPane(win);
      const reload = new qx.ui.form.Button("Yenile");
      const unlock = new qx.ui.form.Button("Seçilenlerin kilidini aç").set({ enabled: false });
      ankamon.ui.Dialog.buttons(win, [reload, unlock]);
      win.open();

      let busy = false;
      const spin = text => ankamon.ui.JobSpinner.label(text);
      const load = async (note = "") => {
        busy = true;
        reload.setEnabled(false);
        unlock.setEnabled(false);
        pane.clear();
        status.setValue((note ? note + "<br>" : "") + spin(`Kilit durumları okunuyor… (0/${devices.length} cihaz)`));
        let results;
        try {
          results = await this.states(devices, (n, total) => !win.isDisposed() &&
            status.setValue((note ? note + "<br>" : "") + spin(`Kilit durumları okunuyor… (${n}/${total} cihaz)`)));
        } catch (e) {
          results = null;
          if (!win.isDisposed()) {
            status.setValue(`<span style="color:${this.RED}">Okunamadı: ${esc(e.message || String(e))}</span>`);
          }
        }
        busy = false;
        if (win.isDisposed()) {
          return;
        }
        reload.setEnabled(true);
        if (!results) {
          return;
        }
        const rows = [];
        results.filter(r => r.accounts).forEach(r => r.accounts.filter(a => a.state !== "acik").forEach(acc => rows.push({ device: r.device, acc })));
        rows.sort((a, b) => (a.acc.full_name || a.acc.name).localeCompare(b.acc.full_name || b.acc.name, "tr") ||
          this.__name(a.device).localeCompare(this.__name(b.device), "tr"));
        rows.forEach(row => pane.list.add(this.__lockedRow(row, pane, unlock, list => doUnlock(list, false))));
        pane.fit();
        const mine = rows.filter(r => r.acc.state === "kilitli").length;
        const external = rows.length - mine;
        status.setValue((note ? note + "<br>" : "") + (rows.length
          ? `${mine} hesap Ankamon'ca kilitli` + (external ? `, ${external} hesap Ankamon dışında kilitli/devre dışı (buradan açılmaz)` : "") + "."
          : "Seçili cihazlarda kilitli hesap yok.") +
          (this.__problems(results) ? "<br>" + this.__problems(results) : ""));
      };

      // Açılacak satırlar cihaza göre gruplanır; aynı hesap kümesini açacak cihazlar tek görevde (başka cihazdaki seçilmemiş
      // aynı adlı kilit açılmasın diye her görev yalnız o kümeyi, yalnız o cihazlarda açar).
      const doUnlock = async (list, ask) => {
        if (busy || !list.length) {
          return;
        }
        const perDevice = new Map();
        list.forEach(({ device, acc }) => {
          const hit = perDevice.get(device.id) || { device, names: [] };
          hit.names.push(acc.name);
          perDevice.set(device.id, hit);
        });
        const groups = new Map();
        perDevice.forEach(({ device, names }) => {
          const key = names.sort().join(" ");
          const g = groups.get(key) || { names, devices: [] };
          g.devices.push(device);
          groups.set(key, g);
        });
        if (ask && !await ankamon.ui.Dialog.confirm(`${list.length} kilit açılsın mı?<br><br>` +
          list.map(r => `• ${this.__accountLabel(r.acc)} — ${esc(this.__name(r.device))}`).join("<br>") +
          "<br><br>Hesaplar kilitten önceki durumlarına döner.", "Kilidi aç")) {
          return;
        }
        busy = true;
        reload.setEnabled(false);
        unlock.setEnabled(false);
        pane.boxes.forEach(b => b.getUserData("button") && b.getUserData("button").setEnabled(false));
        status.setValue(spin(`Kilit açılıyor… (${list.length} hesap)`));
        ankamon.ui.DeviceOps.forgetAccounts(devices);
        // Sonuç: cihaz betiğinin hesap başına satırları (✓ açıldı / ✗ açılamadı / – atlandı), cihaz adıyla; özet ve worker'ın
        // "Bitti —" satırı atlanır. Renk hedefin durumundan (Windows çıktısında ✓/✗ işaretleri bozuk gelebiliyor).
        const lines = [];
        for (const g of groups.values()) {
          try {
            const targets = await this.__runAndWait({
              type: "action", action: this.UNLOCK_ACTION, device_ids: g.devices.map(d => d.id), values: { KULLANICILAR: g.names.join(", ") }
            });
            targets.forEach(t => {
              const own = String(t.output || "").split("\n").map(l => l.trim())
                .filter(l => l && !/^(.?zet:|Bitti —|#< CLIXML|<Objs )/.test(l));
              (own.length ? own : [t.status]).forEach(l => lines.push({ ok: t.status === "ok", text: `${t.device}: ${l}` }));
            });
          } catch (e) {
            lines.push({ ok: false, text: `${g.devices.map(d => this.__name(d)).join(", ")}: ${e.message || e}` });
          }
        }
        if (win.isDisposed()) {
          return;
        }
        load(lines.map(l => `<span style="color:${l.ok ? "#2fa84a" : this.RED}">${esc(l.text)}</span>`).join("<br>"));
      };

      reload.addListener("execute", () => load());
      unlock.addListener("execute", () => doUnlock(pane.chosen().map(b => b.getUserData("lockRow")), true));
      load();
    },

    /** Kilitli hesaplar penceresinin bir satırı: işaret kutusu + (Ankamon kilidiyse) "Kilidi aç". */
    __lockedRow(row, pane, unlockButton, unlockNow) {
      const esc = qx.bom.String.escape;
      const { device, acc } = row;
      const mine = acc.state === "kilitli";
      const when = this.__when(acc.date);
      const detail = mine
        ? (when ? `kilit: ${esc(when)}` : "kilitli")
        : (when ? `Ankamon dışında kilitli (hesap süresi ${esc(when)} tarihinde dolmuş)` : "Ankamon dışında devre dışı");
      const box = new qx.ui.form.CheckBox(`<b>${this.__accountLabel(acc)}</b> — ${esc(this.__name(device))} ` +
        `<span style="opacity:.7">· ${detail}${acc.session ? " · ● oturumu açık" : ""}</span>`).set({ rich: true, enabled: mine });
      const line = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      line.add(box, { flex: 1 });
      if (mine) {
        const button = new qx.ui.form.Button(`${this.ICON.locked} Kilidi aç`).set({ padding: [1, 8], toolTipText: "Bu hesabın bu cihazdaki kilidini hemen aç" });
        button.addListener("execute", () => unlockNow([row]));
        line.add(button);
        box.setUserData("button", button);
      } else {
        box.set({
          showToolTipWhenDisabled: true,
          toolTipText: "Ankamon kilitlemediği için önceki durumu bilinmiyor; buradan açılmaz. Cihazda elle açılabilir " +
            "(Linux: chage -E -1 <hesap>, Windows: net user <hesap> /active:yes)."
        });
      }
      box.setUserData("row", line);
      box.setUserData("lockRow", row);
      box.setUserData("search", `${acc.name} ${acc.full_name || ""} ${this.__name(device)}`.toLocaleLowerCase("tr"));
      box.addListener("changeValue", () => unlockButton.setEnabled(pane.chosen().length > 0));
      pane.boxes.push(box);
      return line;
    }
  }
});
