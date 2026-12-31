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
 * Kopya yeri ▸ «Gözat…» (kullanıcı isteği 2026-12-30): ağdaki bilgisayarları, paylaşımlarını ve klasörlerini, SFTP sunucusunun ya da takılı
 * diskin klasörlerini gezer; seçilen yeri çağırana verir. Karşı taraf hesap isterse ayrı pencerede sorulur ve doğruysa çağırana da bildirilir.
 * Klasörleri sunucu listeler (backend Api\RestoreApi folders/hosts); hiçbir şey kaydedilmez.
 */
qx.Class.define("ankamon.ui.backup.FolderBrowser", {
  extend: qx.core.Object,

  statics: {
    /** Yerin kendisi seçilince (paylaşımın ya da diskin en üstü) kopyalar dağılmasın: bu adla klasör açılır. */
    FOLDER: "Ankamon-Yedek",

    /**
     * @param target {Map} {tur: smb | sftp | disk, adres, port, kullanici, parola, ad?: diskin adı}
     * @param on {Map} {account: (kullanici, parola) — hesap kabul edildi, pick: ({adres, klasor}) — klasör seçildi}
     */
    open(target, on) {
      return new ankamon.ui.backup.FolderBrowser(target, on);
    }
  },

  construct(target, on) {
    super();
    this.__target = Object.assign({}, target);
    this.__account = target.adres ? this.__host(target.adres) : null;
    this.__on = on;
    const T = ankamon.ui.backup.Text;
    const D = ankamon.ui.Dialog;
    const win = this.__win = D.window({ smb: "Paylaşılan klasör seç", sftp: "Sunucudan klasör seç", disk: "Diskten klasör seç" }[target.tur], 560);
    const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" }));
    this.__up = T.button("Yukarı", "arrowUp", "Bir üst klasör");
    this.__up.addListener("execute", () => this.__goUp());
    bar.add(this.__up);
    this.__where = T.label("", { alignY: "middle", selectable: true });
    bar.add(this.__where, { flex: 1 });
    this.__search = new qx.ui.form.TextField().set({ placeholder: "Listede ara", liveUpdate: true, width: 130, allowGrowX: false });
    this.__search.addListener("changeValue", () => this.__fill());
    bar.add(this.__search);
    win.add(bar);
    this.__list = new qx.ui.form.List().set({ height: 290, selectionMode: "single" });
    this.__list.addListener("dblclick", () => this.__enter());
    this.__list.addListener("keypress", e => {
      if (e.getKeyIdentifier() === "Enter") {
        this.__enter();
      } else if (e.getKeyIdentifier() === "Backspace" && this.__up.getEnabled()) {
        this.__goUp();
      }
    });
    this.__list.addListener("changeSelection", () => this.__sync());
    win.add(this.__list, { flex: 1 });
    this.__note = T.label("", { textColor: "app-muted" });
    win.add(this.__note);
    this.__chosen = T.label("");
    win.add(this.__chosen);
    this.__create = T.button("Yeni klasör…", "folder", "Bulunduğunuz yerde yeni bir klasör açar.");
    this.__create.addListener("execute", () => this.__createFolder());
    this.__pick = T.button("Bu klasörü seç", "check");
    this.__pick.addListener("execute", () => this.__choose());
    const cancel = T.button("Vazgeç");
    cancel.addListener("execute", () => win.close());
    D.buttons(win, [this.__create, cancel, this.__pick]);
    win.addListener("close", () => {
      this.__gone = true;
    });
    ankamon.ui.WindowFocus.first(win, this.__list).open();
    this.__load("");
  },

  members: {
    __target: null,
    __on: null,
    __win: null,
    __up: null,
    __where: null,
    __search: null,
    __list: null,
    __note: null,
    __chosen: null,
    __create: null,
    __pick: null,
    __gone: false,
    __seq: 0,
    __path: "",
    /** hosts: ağdaki bilgisayarlar | shares: bir bilgisayarın paylaşımları | folders */
    __mode: "hosts",
    __items: [],

    /** Adresteki bilgisayar: "\\DEPO-PC\Yedekler" → "DEPO-PC". */
    __host(address) {
      return String(address || "").replace(/^smb:/i, "").replace(/^[\\/]+/, "").split(/[\\/]/)[0].toLowerCase();
    },

    /** Klasörleri ister. Değişen sunucu kimliği onaylatılır; onaysız hiçbir hesap bilgisi gönderilmez (sunucu tarafı durdurur). */
    async __ask(path, create, account) {
      const D = ankamon.ui.Dialog;
      const send = extra => ankamon.io.Api.post("/restore/folders", { target: Object.assign({ klasor: "" }, this.__target, account, extra), path, create: create || "" });
      try {
        return await send({});
      } catch (e) {
        const password = (account || this.__target).parola;
        if (!(e.data && e.data.code === "hostkey" && password)) {
          throw e;
        }
        if (!await D.confirm(`${qx.bom.String.escape(e.message)}<br><br>Bu yeni kimliği onaylıyor musunuz?`, "Onayla ve bağlan")) {
          throw new Error("Bağlanılmadı: sunucunun yeni kimliği onaylanmadı.");
        }
        const result = await send({ kimlik_onay: true });
        this.__target.kimlik_onay = true;
        return result;
      }
    },

    /** @param select {String?} listelenince seçilecek ad */
    async __load(path, create, select) {
      const seq = ++this.__seq;
      const late = () => this.__gone || seq !== this.__seq;
      const hosts = !this.__target.adres;
      this.__busy(hosts ? "Ağdaki bilgisayarlar listeleniyor…" : this.__target.tur === "disk" ? "Disk açılıyor…" : "Klasörler listeleniyor…");
      try {
        if (hosts) {
          const res = await ankamon.io.Api.get(`/restore/hosts?kind=${this.__target.tur}`);
          if (!late()) {
            this.__show("hosts", "", res.hosts.map(h => ({ value: h.ip, label: h.name || h.ip, note: h.name ? h.ip : "" })));
          }
          return;
        }
        let res;
        try {
          res = await this.__ask(path, create);
        } catch (e) {
          if (late() || !e.data || !(e.data.code === "giris" || e.data.code === "hostkey")) {
            throw e;
          }
          res = await this.__login(path, create, e);
          if (!res) {   // vazgeçildi
            throw e;
          }
        }
        if (!late()) {
          this.__target.adres = res.adres;
          const yazicilar = new Set(res.yazicilar || []);   // yazıcı paylaşımları klasör değil; simgesi ayrı, seçilemez (kullanıcı isteği 2026-12-31)
          this.__show(res.paylasim ? "shares" : "folders", res.yol, res.klasorler.map(name => ({ value: name, label: name, yazici: yazicilar.has(name) })), select);
          if (res.fazla) {
            this.__note.setValue(`Çok fazla klasör var; ilk ${res.klasorler.length} tanesi gösteriliyor.`);
          }
        }
      } catch (e) {
        if (late() || e.locked || e.userChanged) {
          return;
        }
        if (create) {   // klasör açılamadı: liste yerinde kalsın, nedeni altında yazsın
          await this.__load(path);
        } else {
          this.__path = path;
          this.__items = [];
          this.__list.removeAll();
          this.__where.setValue(`<b>${qx.bom.String.escape(hosts ? "Ağdaki bilgisayarlar" : this.__place(this.__target.adres, path))}</b>`);
          this.__up.setEnabled(this.__canGoUp());
        }
        if (!this.__gone) {
          this.__note.set({ textColor: "error", value: qx.bom.String.escape(e.message) });
        }
      }
    },

    __busy(text) {
      this.__list.removeAll();
      this.__list.add(new qx.ui.form.ListItem(text).set({ enabled: false, textColor: "app-muted" }));
      this.__note.setValue("");
      this.__chosen.setValue("");
      [this.__up, this.__create, this.__pick, this.__search].forEach(w => w.setEnabled(false));
    },

    __show(mode, path, items, select) {
      this.__mode = mode;
      this.__path = path;
      this.__items = items;
      this.__search.resetValue();
      this.__fill(select);
      this.__note.set({ textColor: "app-muted", value: {
        hosts: this.__target.tur === "smb" ? "Ağda dosya paylaşımı açık görünen bilgisayarlar. Aradığınız yoksa «Vazgeç» deyip adresini elle yazın."
          : "Ağda uzaktan erişimi açık görünen bilgisayarlar. Aradığınız yoksa «Vazgeç» deyip adresini elle yazın.",
        shares: "Bu bilgisayarın paylaşılan klasörleri. Birine çift tıklayıp içine girin.",
        folders: "Klasörün içine girmek için çift tıklayın."
      }[mode] });
      this.__up.setEnabled(this.__canGoUp());
      this.__search.setEnabled(true);
      this.__create.setEnabled(mode === "folders");
      this.__sync();
      this.__list.focus();
    },

    __fill(select) {
      const esc = qx.bom.String.escape;
      const wanted = (this.__search.getValue() || "").trim().toLocaleLowerCase("tr");
      const shown = this.__items.filter(i => !wanted || `${i.label} ${i.note || ""}`.toLocaleLowerCase("tr").includes(wanted));
      const iconStyle = "display:inline-block;vertical-align:-3px;margin-right:6px;opacity:.75";
      this.__list.removeAll();
      shown.forEach(i => {
        const icon = ankamon.ui.IconSet.svg(this.__mode === "hosts" ? "computer" : i.yazici ? "printer" : "folder", 15, iconStyle);
        const ek = i.yazici ? ` <span style="opacity:.6">(yazıcı)</span>` : (i.note ? ` <span style="opacity:.65">${esc(i.note)}</span>` : "");
        this.__list.add(new qx.ui.form.ListItem(icon + esc(i.label) + ek, null, i.value).set({ rich: true, enabled: !i.yazici }));   // yazıcı paylaşımı seçilemez
      });
      const picked = select && this.__list.getChildren().find(c => c.getModel() === select);
      if (picked) {
        this.__list.setSelection([picked]);
        this.__list.scrollChildIntoView(picked);
      }
      if (!shown.length) {
        const text = this.__items.length ? "Aramaya uyan yok" : { hosts: "Ağda böyle bir bilgisayar görünmüyor", shares: "Paylaşılan klasör yok", folders: "İçinde başka klasör yok" }[this.__mode];
        this.__list.add(new qx.ui.form.ListItem(text).set({ enabled: false, textColor: "app-muted" }));
      }
    },

    __selected() {
      const item = this.__list.getSelection()[0];
      return item && item.getEnabled() ? item.getModel() : null;
    },

    __child(name) {
      return this.__path === "" || this.__path === "/" ? this.__path + name : `${this.__path}/${name}`;
    },

    /** Yerin kullanıcıya gösterilen yazısı. */
    __place(address, path) {
      const { tur, ad } = this.__target;
      if (tur === "smb") {
        return address + (path ? "\\" + path.replace(/\//g, "\\") : "");
      }
      return `${tur === "disk" ? ad || "Disk" : address} ▸ ${path || (tur === "disk" ? "en üst" : "hesabın kendi klasörü")}`;
    },

    __canGoUp() {
      const { tur, adres } = this.__target;
      return tur === "disk" ? this.__path !== "" : !!adres;
    },

    __goUp() {
      const { tur, adres } = this.__target;
      const cut = this.__path.lastIndexOf("/");
      if (this.__path && this.__path !== "/") {
        this.__load(cut > 0 ? this.__path.slice(0, cut) : cut === 0 ? "/" : "");
      } else if (tur === "sftp" && this.__path === "" && this.__mode === "folders") {   // ev klasöründen sunucunun köküne
        this.__load("/");
      } else {
        const share = tur === "smb" && /^[\\/]*[^\\/]+[\\/]+[^\\/]/.test(adres);
        this.__target.adres = share ? "\\\\" + this.__host(adres) : "";
        this.__load("");
      }
    },

    __enter() {
      const name = this.__selected();
      if (!name) {
        return;
      }
      const t = this.__target;
      if (this.__mode === "hosts") {
        if (this.__account !== null && this.__account !== name.toLowerCase()) {   // bir bilgisayarın hesabı başka bilgisayara gönderilmez
          Object.assign(t, { kullanici: "", parola: "", kimlik_onay: false });
        }
        this.__account = name.toLowerCase();
        t.adres = t.tur === "smb" ? `\\\\${name}` : name;
        this.__load("");
      } else if (this.__mode === "shares") {
        t.adres = `\\\\${this.__host(t.adres)}\\${name}`;
        this.__load("");
      } else {
        this.__load(this.__child(name));
      }
    },

    /** Eldeki hesabın ait olduğu bilgisayar; hesap adres yazılmadan girildiyse null (ilk seçilen bilgisayarda denenir). */
    __account: null,

    /** «Bu klasörü seç» neyi seçecek: listede seçili klasör, yoksa içinde bulunulan. @return {Map|null} {adres, klasor} */
    __choice() {
      const name = this.__selected();
      if (this.__mode === "folders") {
        const path = name ? this.__child(name) : this.__path;
        return { adres: this.__target.adres, klasor: path === "" || path === "/" ? path + this.constructor.FOLDER : path };
      }
      return this.__mode === "shares" && name ? { adres: `\\\\${this.__host(this.__target.adres)}\\${name}`, klasor: this.constructor.FOLDER } : null;
    },

    __sync() {
      const T = ankamon.ui.backup.Text;
      const { adres } = this.__target;
      this.__where.setValue(`<b>${T.esc(this.__mode === "hosts" ? "Ağdaki bilgisayarlar" : this.__place(adres, this.__path))}</b>`);
      const choice = this.__choice();
      this.__pick.setEnabled(!!choice);
      this.__chosen.setValue(choice ? `Yedekler şuraya konacak: <b>${T.esc(this.__place(choice.adres, choice.klasor))}</b>` : "");
    },

    __choose() {
      const choice = this.__choice();
      if (choice) {
        this.__win.close();
        if (this.__target.tur === "smb" && !this.__target.kullanici) {   // hesap sormadı: parolasız paylaşım
          this.__on.account("guest", "");
        }
        this.__on.pick(choice);
      }
    },

    async __createFolder() {
      const name = await ankamon.ui.Dialog.prompt("Yeni klasörün adı", "", "Oluştur", "Yeni klasör");
      if (name && name.trim() && !this.__gone) {
        this.__load(this.__path, name.trim(), name.trim());
      }
    },

    /** Hesap sorar; doğru girilene ya da vazgeçilene dek açık kalır. @return {Promise<Map|null>} klasör listesi */
    __login(path, create, error) {
      return new Promise(resolve => {
        const T = ankamon.ui.backup.Text;
        const D = ankamon.ui.Dialog;
        const t = this.__target;
        const host = t.tur === "smb" ? this.__host(t.adres) : t.adres;
        const win = D.window("Kullanıcı adı ve parola", 440);
        win.add(T.label(`<b>${T.esc(host)}</b> bilgisayarında yedeklerin konacağı klasöre yazabilen hesabı girin.`));
        const form = new ankamon.ui.Form();
        const user = form.text("kullanici", "Kullanıcı adı", t.kullanici, t.tur === "smb" ? "ör. yedek ya da ALAN\\yedek" : "ör. yedek");
        const password = form.password("parola", "Parola");
        win.add(form);
        const status = T.errorLine();
        win.add(status);
        if (t.kullanici) {   // yazılmış hesapla denendi ve kabul edilmedi
          status.show_(error.message);
        }
        const ok = T.button("Bağlan", "check");
        const cancel = T.button("Vazgeç");
        cancel.addListener("execute", () => win.close());
        let result = null;
        ok.addListener("execute", async () => {
          const account = { kullanici: (user.getValue() || "").trim(), parola: password.getValue() || "" };
          if (!account.kullanici || !account.parola) {
            status.show_("Kullanıcı adını ve parolayı yazın.");
            return;
          }
          const res = await T.busy([ok, cancel], status, "Bağlanılıyor…", () => this.__ask(path, create, account));
          if (res !== undefined) {
            Object.assign(t, account);
            this.__account = this.__host(t.adres);
            this.__on.account(account.kullanici, account.parola);
            result = res;
            win.close();
          }
        });
        win.addListenerOnce("close", () => resolve(result));
        D.buttons(win, [cancel, ok]);
        ankamon.ui.WindowEnterSave.attach(win, ok);
        ankamon.ui.WindowFocus.first(win, t.kullanici ? password : user).open();
      });
    }
  }
});
