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
 * Kullanıcılar (Windows Görev Yöneticisi gibi): cihazdaki oturumlar (loginctl) — Kullanıcı, Durum, Oturum,
 * CPU/Bellek/Disk/Ağ toplamı (o kullanıcının süreçleri). Satır açılınca kullanıcının en çok kaynak kullanan
 * süreçleri görünür. Eylemler: Bağlantıyı kes (oturumu kilitle — ETAP kilit ekranı), Oturumu kapat. Çok cihazda
 * bütün cihazların oturumları tek tabloda ("Bilgisayar" sütunu); eylem satırın cihazına gider.
 * Ağaç görünümünde (varsayılan, kullanıcı isteği 2026-12-10) açılan oturumun süreçleri üst/alt ilişkisiyle, adlar türün renginde
 * (bkz. ui.taskmgr.ProcessHierarchy).
 */
qx.Class.define("ankamon.ui.taskmgr.UsersTab", {
  extend: ankamon.ui.taskmgr.Tab,

  statics: {
    /** Ağaçta açılan oturumun en çok bu kadar süreci gösterilir (cihaz yönetici hesabı yüzlerce süreç taşır). */
    TREE_MAX: 300
  },

  construct(win) {
    super(win, "Kullanıcılar", "users");
    const F = ankamon.ui.taskmgr.Fmt;
    const H = ankamon.ui.taskmgr.ProcessHierarchy;
    this.__expanded = new Set();
    const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
    // Açılan oturumun süreçleri: ağaçta üst/alt ilişkisiyle (varsayılan), kapatılınca en çok kaynak kullananlar sırasıyla.
    bar.add(H.treeToggle(win, "users", () => this.update()));
    this.__info = new qx.ui.basic.Label("").set({ textColor: "app-muted" });
    bar.add(this.__info, { flex: 1 });
    bar.add(H.legend());
    const canEnd = win.can("devices.login");   // sağ menüdeki oturum işlemleriyle aynı yetki (sunucu: worker screen/taskmgr.py)
    if (canEnd) {
      bar.add(this._button("Bağlantıyı kes", () => this.__session("lock")));
      bar.add(this._button("Oturumu kapat", () => this.__session("logout")));
    }
    this.add(bar);
    const memMax = () => Math.max(1, ...this._win.getLinks().map(l => l.getModel().memTotal || 0)) * 0.5;
    this.__tm = new ankamon.ui.table.GroupModel(() => this.update());
    this.__table = this._table([
      { id: "name", label: "Kullanıcı", width: 260, renderer: new qx.ui.table.cellrenderer.Html() },
      { id: "state", label: "Durum", width: 110 },
      { id: "session", label: "Oturum", width: 170 },
      { id: "cpu", label: "CPU", width: 80, renderer: new ankamon.ui.taskmgr.HeatRenderer(v => F.pct(v), 50) },
      { id: "mem", label: "Bellek", width: 100, renderer: new ankamon.ui.taskmgr.HeatRenderer(v => F.memKb(v), memMax) },
      { id: "disk", label: "Disk", width: 100, renderer: new ankamon.ui.taskmgr.HeatRenderer(v => F.diskRate(v), 5 * 1048576) },
      { id: "net", label: "Ağ", width: 90, renderer: new ankamon.ui.taskmgr.HeatRenderer(v => F.netRate(v), 250000) }
    ], "taskmgr.users", this.__tm);
    this.__table.setDataRowRenderer(new ankamon.ui.table.GroupRowRenderer(row => /^\d+:p:/.test(String(row[0]))));
    this.__table.addListener("cellDbltap", e => this.__toggle(this.__tm.getValue(0, e.getRow())));
    this.__table.addListener("cellTap", e => {
      if (e.getColumn() === 1) {
        this.__toggle(this.__tm.getValue(0, e.getRow()));
      }
    });
    this._rowMenu(this.__table, id => {
      if (!this.__isSession(id)) {
        return null;
      }
      const menu = new qx.ui.menu.Menu();
      this._item(menu, this.__expanded.has(id) ? "Daralt" : "Genişlet", () => this.__toggle(id));
      if (canEnd) {
        menu.add(new qx.ui.menu.Separator());
        this._item(menu, "Bağlantıyı kes", () => this.__session("lock"));
        this._item(menu, "Oturumu kapat", () => this.__session("logout"));
      }
      return menu;
    });
    this.add(this.__table, { flex: 1 });
  },

  members: {
    __table: null,
    __tm: null,
    __info: null,
    __expanded: null,

    /** Oturum satırı mı ("<cihaz>:s:<oturum>"). */
    __isSession(id) {
      return /^\d+:s:/.test(String(id ?? ""));
    },

    __toggle(id) {
      if (!this.__isSession(id)) {
        return;
      }
      if (this.__expanded.has(id)) {
        this.__expanded.delete(id);
      } else {
        this.__expanded.add(id);
      }
      this.update();
    },

    async __session(op) {
      const id = this._selectedId(this.__table);
      const parsed = this.__isSession(id) ? this._parseId(id) : null;
      const link = parsed && parsed.link;
      const s = link ? (link.getModel().users || []).find(u => "s:" + u.id === parsed.id) : null;
      if (!s) {
        ankamon.ui.Dialog.alert("Önce listeden bir kullanıcı oturumu seçin.");
        return;
      }
      const F = ankamon.ui.taskmgr.Fmt;
      if (s.self) {
        ankamon.ui.Dialog.alert("Bu, görev yöneticisinin cihaza kendi bağlantısı. Kapatmak için pencereyi kapatın.");
        return;
      }
      const where = this._win.isMulti() ? ` (${F.esc(link.getDisplay())})` : "";
      const text = op === "logout"
        ? `<b>${F.esc(s.user)}</b> kullanıcısının oturumu${where} kapatılsın mı?<br><br>Kaydedilmemiş veriler kaybolabilir.`
        : `<b>${F.esc(s.user)}</b> kullanıcısının bağlantısı${where} kesilsin (ekran kilitlensin) mi?<br>Oturum açık kalır; cihazda parola ile açılır.`;
      if (!(await ankamon.ui.Dialog.confirm(text, op === "logout" ? "Oturumu kapat" : "Bağlantıyı kes"))) {
        return;
      }
      try {
        await link.send(op, { session: s.id });
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    },

    // overridden
    update() {
      const links = this._links().filter(l => l.getModel().users);
      if (!links.length) {
        return;
      }
      const F = ankamon.ui.taskmgr.Fmt;
      const H = ankamon.ui.taskmgr.ProcessHierarchy;
      const tree = this._win.isTreeMode("users");
      const q = this._win.getFilter();
      const rows = [];
      let sessions = 0;
      const sum = (list, k) => list.reduce((a, p) => a + (p[k] || 0), 0);
      const STATE = { active: "Etkin", online: "Bağlı (arka planda)", closing: "Kapanıyor" };
      links.forEach(link => {
        const m = link.getModel();
        const device = link.getDisplay();
        // Arama: çok cihazda bilgisayar adı ya da kullanıcı adı (tek cihazda eskisi gibi süzülmez).
        const users = !this._win.isMulti() || !q || this._win.deviceMatches(link, q) ? m.users
          : m.users.filter(u => String(u.user).toLowerCase().includes(q));
        sessions += users.length;
        const byUid = new Map();
        m.procs.forEach(p => {
          if (!byUid.has(p.uid)) {
            byUid.set(p.uid, []);
          }
          byUid.get(p.uid).push(p);
        });
        users.forEach(u => {
          const list = byUid.get(u.uid) || [];
          const key = this._rowId(link, "s:" + u.id);
          const open = this.__expanded.has(key);
          const label = `<span style="display:inline-block;width:16px;opacity:.7">${list.length ? (open ? "▾" : "▸") : ""}</span>👤 ` +
            `<b>${F.esc(u.user)}</b> <span style="opacity:.6">(${list.length})</span>`;
          const where = u.self ? "Ankamon bağlantısı (bu pencere)"
            : [u.type === "x11" ? "Masaüstü" : u.type, u.display || u.tty, u.remote ? "uzak: " + u.host : ""].filter(Boolean).join(" · ");
          rows.push([key, label, STATE[u.state] || u.state, `#${u.id} ${where}`, Math.round(sum(list, "cpu") * 10) / 10,
            sum(list, "mem"), sum(list, "disk"), sum(list, "net"), device]);
          if (open) {
            const busier = (a, b) => b.cpu - a.cpu || b.mem - a.mem || a.pid - b.pid;
            const procRow = (p, depth) => [this._rowId(link, "p:" + u.id + ":" + p.pid),
              H.nameHtml(p.name, H.kindOf(p, m), 1 + depth, "", ` <span style="opacity:.6">${p.pid}</span>`),
              F.state(p.state, p.eco), "", p.cpu, p.mem, p.disk, p.net, device];
            if (tree) {
              // Kullanıcının süreçleri üst/alt ilişkisiyle; kardeşler en çok kaynak kullanan önce. Çok kalabalık oturumda (ör. cihaz
              // yönetici hesabı) ilk TREE_MAX satır, kalanı Ayrıntılar'da.
              const nodes = H.flatten(list.map(p => p.pid), m.procs, (a, b) => busier(m.procs.get(a), m.procs.get(b)));
              nodes.slice(0, ankamon.ui.taskmgr.UsersTab.TREE_MAX).forEach(n => rows.push(procRow(m.procs.get(n.pid), n.depth)));
              if (nodes.length > ankamon.ui.taskmgr.UsersTab.TREE_MAX) {
                rows.push([this._rowId(link, "p:" + u.id + ":more"), `<span style="display:inline-block;width:${14 + H.INDENT}px"></span>` +
                  `<span style="opacity:.6">… ${nodes.length - ankamon.ui.taskmgr.UsersTab.TREE_MAX} süreç daha (bütünü Ayrıntılar'da)</span>`,
                  "", "", null, null, null, null, device]);
              }
            } else {
              list.slice().sort(busier).slice(0, 60).forEach(p => rows.push(procRow(p, 0)));
            }
          }
        });
      });
      this.__info.setValue(`${sessions} oturum` + (this._win.isMulti() ? ` · ${links.length} cihaz` : ""));
      this._setRows(this.__table, rows);
    }
  }
});
