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
 * "Ankamon istemcisi ekle" penceresi (eski adı "Ankamon'a katılım komutu"; ad: kullanıcı isteği 2026-12-21; pencere: kullanıcı
 * isteği 2026-11-24): ağda görünen ama Ankamon'un yönetemediği bir
 * bilgisayarda çalıştırılacak TEK komut. Komut Ankamon'dan süreli bir betik çeker (bkz. backend Api/EnrollApi.php): yönetici
 * değilse sudo ister, OpenSSH'i kurar, Ankamon'un açık anahtarını ekler (parola taşımaz), cihazı bildirir; cihaz ikinci bir
 * onay beklemeden doğrudan eklenir (kullanıcı isteği 2026-12-12; backend create → auto_approve). Otomatik onay herhangi bir
 * nedenle başarısız olursa istek Sistem ▸ Ayarlar ▸ Cihaz güveni'nde (ui.devices.SshTrustPanel) bekler. Kod süreli ve cihaz sayısı sınırlıdır; iptal edilebilir.
 *
 * Açıkken 5 sn'de bir tazelenir: betiği kaç kez çekildiği ve katılan cihazlar canlı görünür.
 */
qx.Class.define("ankamon.ui.devices.EnrollDialog", {
  extend: qx.core.Object,

  statics: {
    __instance: null,
    DURATIONS: [[15, "15 dakika"], [60, "1 saat"], [240, "4 saat"], [1440, "24 saat"]],

    /** Komutun ne yaptığını anlatan metin (giriş ekranındaki "İstemci ekle" de kullanır — ui.devices.EnrollLoginDialog). */
    intro(sshUser) {
      // Kısa metin (kullanıcı isteği 2026-12-12); betik ayrıntıları ve onay: komutu çalıştıran bilgisayar ikinci onay beklemeden eklenir.
      return new qx.ui.basic.Label("Ağda görünen ama Ankamon'un yönetemediği bir bilgisayarı Ankamon'a eklemek için o bilgisayarda bir " +
        "<b>terminal</b> açıp aşağıdaki komutu yazın. Komut gerekli güvenli yönetim servisini etkinleştirir ve güvenlik anahtarını kurar.")
        .set({ rich: true, wrap: true, selectable: true });
    },

    /**
     * Eklentisi yüklü olmayan ya da kapalı olan işletim sisteminin satırı (kullanıcı isteği 2026-12-10: Windows katılımı
     * Windows eklentisinde): komut yerine sunucunun iletisi (backend Core/EnrollFamilyProviders::missing), uyarı renginde.
     * @param title {String} satır başlığı (ör. "Windows")
     * @param text {String} sunucunun düz metin iletisi
     */
    missingRow(title, text) {
      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" }));
      row.add(new qx.ui.basic.Label(qx.bom.String.escape(title)).set({ rich: true, width: 180 }));
      row.add(new qx.ui.basic.Label("⚠ " + qx.bom.String.escape(text)).set({ rich: true, wrap: true, selectable: true,
        textColor: "error" }), { flex: 1 });
      return row;
    },

    /**
     * Komut satırları (Linux, Windows) ve Kopyala düğmeleri.
     * @param missing {Map?} komutu verilemeyen aileler: aile → ileti (eklentisi yok/kapalı; backend EnrollFamilyProviders)
     */
    addCommands(box, commands, sshUser, missing = null) {
      const line = (title, cmd, tip) => {
        if (!cmd) {
          return;
        }
        const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" }));
        row.add(new qx.ui.basic.Label(title).set({ width: 180, toolTipText: tip }));
        const field = new qx.ui.form.TextField(cmd).set({ readOnly: true, font: "app-mono", toolTipText: tip });
        field.addListener("focusin", () => field.selectAllText());
        row.add(field, { flex: 1 });
        const copy = new qx.ui.form.Button("Kopyala");
        copy.addListener("execute", async () => {
          await ankamon.util.Clipboard.copy(cmd);
          copy.setLabel("Kopyalandı ✓");
          qx.event.Timer.once(() => !copy.isDisposed() && copy.setLabel("Kopyala"), null, 1500);
        });
        row.add(copy);
        box.add(row);
      };
      // Tek Linux satırı (2026-12-07): curl yoksa wget'i kendisi seçer; root değilse sudo, o da yoksa doas — ikisi de yoksa
      // önce «su -» denmesini söyler. Pardus/Debian/Ubuntu, RHEL ailesi, Fedora, openSUSE, Alpine, Arch.
      line("Linux", commands.linux, "Terminale yapıştırın. curl ya da wget ile çalışır; terminal cihaz yönetici hesabında değilse sudo (ya da doas) " +
        "parolası sorulur. Debian/Ubuntu/Pardus, RHEL/AlmaLinux/Rocky/CentOS, Fedora, openSUSE, Alpine ve Arch'ta çalışır.");
      line("Windows (cmd / PowerShell)", commands.windows, "Komut İstemi'ni ya da PowerShell'i \"Yönetici olarak çalıştır\" ile " +
        "açıp yapıştırın (aynı satır ikisinde de çalışır). Windows 8 / Server 2012 ve sonrası. " +
        `Windows'ta '${sshUser}' adlı yerel yönetici hesabı (yoksa) rastgele parolayla açılır.`);
      // Katılımı eklentide olan ama eklentisi yüklü olmayan/kapalı aileler (ör. Windows): komut yok, neden yazılır.
      const NAMES = { windows: "Windows", macos: "macOS" };
      Object.entries(missing || {}).forEach(([fam, text]) => {
        if (!commands[fam] && text) {
          box.add(ankamon.ui.devices.EnrollDialog.missingRow(NAMES[fam] || fam, text));
        }
      });
    },

    /** Kullanıcı istemci ekleyebilir mi (backend EnrollApi::allowed; asıl denetim sunucuda). */
    allowed(user) {
      const features = (user && user.features) || [];
      return !!user && (!!user.is_admin || features.includes("devices.enroll") || features.includes("devices.manage"));
    },

    /** «İstemci ekle…» sağ menü maddesi; yetki yoksa null. @param groupId {Integer?} açık varlık grubu (hedef olarak seçili gelir) */
    menuButton(user, groupId) {
      return this.allowed(user)
        ? ankamon.ui.DeviceOps.menuButton(ankamon.ui.Shell.ICON.add || "＋", "İstemci ekle…", () => this.open(groupId)) : null;
    },

    /** @param groupId {Integer?} istemcinin ekleneceği varlık grubu (pencerede değiştirilebilir) */
    open(groupId) {
      const W = ankamon.ui.devices.EnrollDialog;
      if (!W.__instance || W.__instance.isDisposed()) {
        W.__instance = new W();
      }
      W.__instance.setGroup(groupId || 0);
      W.__instance.__win.open();
      W.__instance.__win.setActive(true);
      return W.__instance;
    }
  },

  construct() {
    super();
    const win = this.__win = ankamon.ui.Dialog.window("Ankamon istemcisi ekle", 760);
    win.set({ contentPadding: 12, layout: new qx.ui.layout.VBox(10), resizable: true, minWidth: 460 });
    this.__body = new qx.ui.container.Composite(new qx.ui.layout.VBox(10));
    win.add(this.__body, { flex: 1 });
    const close = new qx.ui.form.Button("Kapat");
    close.addListener("execute", () => win.close());
    ankamon.ui.Dialog.buttons(win, [close]);
    this.__timer = new qx.event.Timer(5000);
    this.__timer.addListener("interval", () => this.__load(false));
    this.__timer.start();
    win.addListener("close", () => this.dispose());
    this.__load(true);
  },

  destruct() {
    this.__timer.stop();
    this.__timer.dispose();
    if (ankamon.ui.devices.EnrollDialog.__instance === this) {
      ankamon.ui.devices.EnrollDialog.__instance = null;
    }
  },

  members: {
    __win: null,
    __body: null,
    __timer: null,
    __sig: null,
    __minutes: 60,
    __uses: 1,
    __group: 0,
    __last: null,

    /** Hedef varlık grubu (pencere zaten açıksa yeniden çizilir). */
    setGroup(id) {
      if (id !== this.__group) {
        this.__group = id;
        if (this.__last) {
          this.__render(this.__last);
        }
      }
    },

    async __load(force) {
      let res;
      try {
        res = await ankamon.io.Api.get("/enroll");
      } catch (e) {
        if (force && !this.isDisposed()) {
          this.__body.removeAll().forEach(w => w.dispose());
          this.__body.add(new qx.ui.basic.Label(qx.bom.String.escape(e.message || String(e))).set({ rich: true, textColor: "error" }));
        }
        return;
      }
      if (this.isDisposed()) {
        return;
      }
      // Yalnız değişince yeniden çiz (seçili metin / odak kaybolmasın).
      const sig = JSON.stringify(res);
      if (!force && sig === this.__sig) {
        return;
      }
      this.__sig = sig;
      this.__last = res;
      this.__render(res);
    },

    /** Pencereyi satırın sığacağı genişliğe açar (ekranı aşmadan); daraltmaz. */
    __fitWidth(row) {
      const win = this.__win;
      if (this.isDisposed() || row.isDisposed() || win.isDisposed()) {
        return;
      }
      if (!win.isVisible()) {
        win.addListenerOnce("appear", () => qx.event.Timer.once(() => this.__fitWidth(row), this, 0));
        return;
      }
      qx.ui.core.queue.Manager.flush();
      // Sığmayan satır kabının içinde kalmaz: qooxdoo onu en küçük genişliğine çekip kabın dışına taşırır (ölçüsü istediğine
      // eşit görünür). Taşma, satırın istediği/aldığı genişlik ile kabın genişliği arasındaki farktır.
      const bounds = row.getBounds();
      const hint = row.getSizeHint();
      const parent = row.getLayoutParent();
      const room = parent && parent.getBounds();
      if (!bounds || !hint || !room) {
        return;
      }
      const overflow = Math.max(hint.width, bounds.width) - room.width;
      if (overflow <= 0) {
        return;
      }
      const max = qx.bom.Viewport.getWidth() - 24;
      const width = Math.min(max, ((win.getBounds() || {}).width || 0) + overflow + 4);
      if (width > ((win.getBounds() || {}).width || 0)) {
        win.setWidth(width);
        qx.event.Timer.once(() => !win.isDisposed() && win.center(), this, 0);
      }
    },

    __render(res) {
      const esc = qx.bom.String.escape;
      const F = ankamon.util.Format;
      const body = this.__body;
      body.removeAll().forEach(w => w.dispose());
      const label = (html, extra = {}) => new qx.ui.basic.Label(html).set(Object.assign({ rich: true, wrap: true, selectable: true }, extra));

      body.add(ankamon.ui.devices.EnrollDialog.intro(res.ssh_user));

      const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      bar.add(new qx.ui.basic.Label("Geçerlilik:"));
      const dur = new qx.ui.form.SelectBox().set({ width: 110 });
      ankamon.ui.devices.EnrollDialog.DURATIONS.forEach(([m, text]) => {
        const item = new qx.ui.form.ListItem(text, null, m);
        dur.add(item);
        if (m === this.__minutes) {
          dur.setSelection([item]);
        }
      });
      dur.addListener("changeSelection", e => (this.__minutes = e.getData()[0].getModel()));
      bar.add(dur);
      bar.add(new qx.ui.basic.Label("Cihaz sayısı:"));
      const uses = new qx.ui.form.Spinner(1, this.__uses, 200).set({ width: 70, toolTipText: "Bu komutla en çok kaç bilgisayar katılabilir" });
      uses.addListener("changeValue", e => (this.__uses = e.getData()));
      bar.add(uses);
      // Hedef grup (kullanıcı isteği 2026-12-20): grup sayfasından açılınca o grup seçili gelir; varlık erişimi gruplarla sınırlı
      // kullanıcı yalnız kendi gruplarını görür ve birini seçmek zorundadır.
      const groups = res.groups || [];
      if (groups.length) {
        bar.add(new qx.ui.basic.Label("Grup:"));
        const pick = new qx.ui.form.SelectBox().set({ minWidth: 160, toolTipText: "Eklenen istemci bu varlık grubuna konur" });
        const options = (res.group_required ? [] : [{ id: 0, name: "(grup yok)" }]).concat(groups);
        options.forEach(g => {
          const item = new qx.ui.form.ListItem(g.name, null, g.id);
          pick.add(item);
          if (g.id === this.__group) {
            pick.setSelection([item]);
          }
        });
        this.__group = pick.getSelection()[0].getModel();
        pick.addListener("changeSelection", e => (this.__group = e.getData()[0].getModel()));
        bar.add(pick);
      }
      const blocked = res.group_required && !groups.length;
      const make = new qx.ui.form.Button(res.tokens.length ? "Yeni komut üret" : "Komut üret");
      make.addListener("execute", async () => {
        make.setEnabled(false);
        try {
          await ankamon.io.Api.post("/enroll", { minutes: this.__minutes, max_uses: this.__uses, group_id: this.__group || null });
          await this.__load(true);
        } catch (e) {
          ankamon.ui.Dialog.error(e);
          make.setEnabled(true);
        }
      });
      bar.add(make);
      if (res.can_approve) {
        const trust = new qx.ui.form.Button("Onay bekleyenler…");
        trust.addListener("execute", () => ankamon.ui.devices.SshTrustPanel.show());
        bar.add(trust);
      }
      body.add(bar);
      // Düğme satırı (grup seçimi ve «Onay bekleyenler…» ile) 760 px'e sığmayınca sağdaki düğmeler pencere kenarında kesiliyordu
      // (kullanıcı isteği 2026-12-21): pencere satırın istediği genişliğe kendiliğinden açılır.
      qx.event.Timer.once(() => this.__fitWidth(bar), this, 0);
      if (blocked) {
        make.setEnabled(false);
        body.add(label("Varlık erişiminiz gruplarla sınırlı ve hiçbir grupta Yönetme yetkiniz yok: istemci ekleyemezsiniz. " +
          "Yöneticiden bir varlık grubunda Yönetme yetkisi isteyin.", { textColor: "error" }));
      }

      res.tokens.forEach(t => {
        const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(6)).set({
          padding: 10, decorator: new qx.ui.decoration.Decorator().set({ width: 1, color: "app-border", radius: 6 })
        });
        const left = Math.max(0, t.expires_at - Math.floor(Date.now() / 1000));
        box.add(label(`<b>Kod ${esc(t.code)}</b> — ${left >= 3600 ? Math.floor(left / 3600) + " sa " : ""}${Math.ceil(left % 3600 / 60)} dk ` +
          `daha geçerli (${F.dateTime(t.expires_at * 1000)}'e kadar) · ${t.uses}/${t.max_uses} cihaz katıldı · betik ${t.fetches} kez çekildi` +
          (t.group ? ` · grup: ${esc(t.group)}` : "") +
          (t.created_by ? ` · üreten: ${esc(t.created_by)}` : "")));
        ankamon.ui.devices.EnrollDialog.addCommands(box, t.commands, res.ssh_user, res.missing);
        if (t.requests.length) {
          const STATUS = { pending: "onay bekliyor", approved: "onaylandı", rejected: "reddedildi" };
          box.add(label("<b>Bildiren cihazlar:</b><br>" + t.requests.map(j =>
            `• ${esc(j.hostname || j.ip || "")} (${esc(j.ip || "")}, ${esc(j.mac || "")}${j.os ? ", " + esc(j.os) : ""}) — ` +
            `${STATUS[j.status]}, ${F.dateTime(j.at * 1000)}`).join("<br>")));
        }
        const revoke = new qx.ui.form.Button("Kodu iptal et").set({ allowGrowX: false, toolTipText: "Bu komut artık betik çekemez" });
        revoke.addListener("execute", async () => {
          await ankamon.io.Api.post("/enroll/revoke", { code: t.code });
          this.__load(true);
        });
        box.add(revoke);
        body.add(box);
      });
    }
  }
});
