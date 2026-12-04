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
 * Ağ (Process Hacker'ın "Network" sekmesi gibi — kullanıcı isteği 2026-12-04): cihazın bütün TCP/UDP soketleri,
 * her biri SAHİBİ OLAN SÜREÇLE. Sütunlar: Süreç adı (simgeli), PID, Kullanıcı, Yerel adres/port, Uzak adres/port,
 * Uzak ad (ters DNS, cihazda arka planda çözülür, önbellekli; kapatılabilir), Protokol, Durum, Gönderilen/Alınan
 * ve gönderme/alma hızı (TCP), gönderme/alma kuyruğu, İlk görülme, Komut satırı.
 *
 * Canlı: liste yalnız bu sekme açıkken her güncelleme aralığında gelir (ajan want: "network" — öteki sekmelerde
 * cihaza hiçbir yükü yoktur). Yeni bağlantı yeşil, kapanan bağlantı kaldırılmadan önce kırmızı (bkz.
 * TaskDeviceLink.__onNetwork, ui.taskmgr.NetConnRowRenderer). Üst çubuk: sayaç, dinleyen soketleri / yerel
 * (loopback) bağlantıları göster, uzak adları çözümle (kullanıcı başına saklanır), Bağlantıyı kapat, Sürece git.
 * Sağ menü: Bağlantıyı kapat (Delete), Sürece git (Ayrıntılar), Süreci sonlandır, Özellikler, Kopyala (Ctrl+C),
 * Uzak adresi kopyala. Bağlantı kapatma cihazda ss -K ile (çekirdekte CONFIG_INET_DIAG_DESTROY gerekir; yoksa
 * ajan desteklenmediğini bildirir) ve işlem kaydına yazılır. Linux cihazlar (ajan Python + /proc).
 */
qx.Class.define("ankamon.ui.taskmgr.NetworkTab", {
  extend: ankamon.ui.taskmgr.Tab,

  statics: {
    /** Soket durumu → Türkçe ad (hücrede "Türkçe (ÖZGÜN)" yazılır; UDP bağlantısız soketin durumu boş). */
    STATE: {
      ESTABLISHED: "Kurulu", SYN_SENT: "Bağlanıyor", SYN_RECV: "Bağlantı alınıyor", NEW_SYN_RECV: "Bağlantı alınıyor",
      FIN_WAIT1: "Kapanıyor", FIN_WAIT2: "Kapanıyor", TIME_WAIT: "Kapanış bekleniyor", CLOSE: "Kapalı",
      CLOSE_WAIT: "Karşı taraf kapattı", LAST_ACK: "Son onay bekleniyor", LISTEN: "Dinliyor", CLOSING: "Kapanıyor"
    },
    WILDCARD: ["0.0.0.0", "::"],
    /** Sütunlar (model sırası; 0 gizli kimlik). Bayt ve hız sütunları kopyalamada da biçimlenir. */
    COL: { name: 1, pid: 2, user: 3, lip: 4, lport: 5, rip: 6, rport: 7, rname: 8, proto: 9, state: 10, sent: 11,
      recv: 12, srate: 13, rrate: 14, txq: 15, rxq: 16, seen: 17, cmd: 18 }
  },

  construct(win) {
    super(win, "Ağ", "network");
    const F = ankamon.ui.taskmgr.Fmt;
    const S = win.getSettings();
    const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(10).set({ alignY: "middle" }));
    this.__info = new qx.ui.basic.Label("Bağlantılar yükleniyor…").set({ textColor: "app-muted" });
    bar.add(this.__info, { flex: 1 });
    const check = (label, key, tip, after) => {
      const box = new qx.ui.form.CheckBox(label).set({ value: S[key] !== false, toolTipText: tip });
      box.addListener("changeValue", e => {
        win.setSetting(key, e.getData());
        if (after) {
          after();
        }
      });
      bar.add(box);
      return box;
    };
    this.__listenBox = check("Dinleyen soketler", "netListen", "Bağlantı bekleyen (LISTEN) TCP ve bağlantısız UDP soketlerini de gösterir");
    this.__loopBox = check("Yerel (loopback)", "netLoopback", "Cihazın yalnız kendi içinde kullandığı (127.0.0.1 / ::1) soketleri de gösterir");
    this.__resolveBox = check("Uzak adları çözümle", "netResolve",
      "Uzak adresin adını (ters DNS) cihaz kendi DNS sunucusuna sorar; her adres bir kez sorulur",
      () => win.updateWant());
    this.__closeBtn = this._button("Bağlantıyı kapat", () => this.closeSelected());
    this.__closeBtn.setToolTipText("Seçili TCP bağlantısını cihazda kapatır (Delete)");
    bar.add(this.__closeBtn);
    this.__gotoBtn = this._button("Sürece git", () => {
      const it = this.__items()[0];
      if (it && it.c.pid) {
        this._win.goToDetails(it.link, it.c.pid);
      }
    });
    this.__gotoBtn.setToolTipText("Bağlantının sahibi olan süreci Ayrıntılar sekmesinde seçer");
    bar.add(this.__gotoBtn);
    this.add(bar);

    this.__meta = new Map();
    const C = ankamon.ui.taskmgr.NetworkTab.COL;
    const bytes = new ankamon.ui.taskmgr.NetCellRenderer(v => F.esc(F.transferBytes(v)), true);
    const rate = new ankamon.ui.taskmgr.HeatRenderer(v => this.__rateText(v), 125000);
    const num = new qx.ui.table.cellrenderer.Number();
    const name = new ankamon.ui.taskmgr.NetCellRenderer((v, row) => {
      const meta = row && this.__meta.get(row[0]);
      const glyph = meta ? meta.glyph : "";
      // (+N): soketi paylaşan öteki süreçler; görev yöneticisinin kendi SSH bağlantısı işaretlenir (kapatılamaz).
      const extra = (meta && meta.extra ? ` <span style="opacity:.6">(+${meta.extra})</span>` : "") +
        (meta && meta.c.self ? ' <span style="opacity:.6">— görev yöneticisi bağlantısı</span>' : "");
      return `<span style="display:inline-block;width:20px;text-align:center">${glyph}</span>${F.esc(v)}${extra}`;
    });
    this.__table = this._table([
      { id: "name", label: "Süreç adı", width: 190, renderer: name },
      { id: "pid", label: "PID", width: 70, renderer: num },
      { id: "user", label: "Kullanıcı", width: 110 },
      { id: "lip", label: "Yerel adres", width: 140 },
      { id: "lport", label: "Yerel port", width: 80, renderer: num },
      { id: "rip", label: "Uzak adres", width: 140 },
      { id: "rport", label: "Uzak port", width: 80, renderer: num },
      { id: "rname", label: "Uzak ad", width: 200 },
      { id: "proto", label: "Protokol", width: 75 },
      { id: "state", label: "Durum", width: 190 },
      { id: "sent", label: "Gönderilen", width: 95, renderer: bytes },
      { id: "recv", label: "Alınan", width: 95, renderer: bytes },
      { id: "srate", label: "Gönderme hızı", width: 105, renderer: rate },
      { id: "rrate", label: "Alma hızı", width: 105, renderer: rate },
      { id: "txq", label: "Gönderme kuyruğu", width: 120, renderer: bytes },
      { id: "rxq", label: "Alma kuyruğu", width: 105, renderer: bytes },
      { id: "seen", label: "İlk görülme", width: 90 },
      { id: "cmd", label: "Komut satırı", width: 360 }
    ], "taskmgr.network", new ankamon.ui.table.GroupModel(() => this.update()));
    // GroupModel: başlığa tıklayınca model kendisi dizmez, update() aynı karşılaştırmayla dizer (her tazelemede de).
    this.__table.getSelectionModel().setSelectionMode(qx.ui.table.selection.Model.MULTIPLE_INTERVAL_SELECTION);
    this.__table.setDataRowRenderer(new ankamon.ui.taskmgr.NetConnRowRenderer(row => {
      const meta = this.__meta.get(row[0]);
      return meta ? meta.status : null;
    }));
    this.__table.addListener("keypress", e => {
      const key = e.getKeyIdentifier();
      if (key === "Delete") {
        this.closeSelected();
      } else if (key === "C" && (e.isCtrlPressed() || e.isMetaPressed())) {
        this.__copy(this.__items());
      }
    });
    this.__table.getSelectionModel().addListener("changeSelection", () => this.__syncButtons());
    this._rowMenu(this.__table, id => this.__menu(id));
    this.add(this.__table, { flex: 1 });
    // Sekme gizlenince ajan listeyi göndermez: sekme düğmesindeki sayı eskimesin.
    this.addListener("disappear", () => this.setLabel("Ağ"));
    this.__syncButtons();
    this.__colIndex = C;
  },

  members: {
    __table: null,
    __info: null,
    __listenBox: null,
    __loopBox: null,
    __resolveBox: null,
    __closeBtn: null,
    __gotoBtn: null,
    __meta: null,
    __rows: null,
    __msgAt: 0,
    __colIndex: null,

    /** Seçili satırlar: [{id, link, c}] (seçim sırasıyla). */
    __items() {
      const out = [];
      const tm = this.__table.getTableModel();
      this.__table.getSelectionModel().iterateSelection(r => {
        const id = tm.getValue(0, r);
        const meta = this.__meta.get(id);
        if (meta) {
          out.push({ id, link: meta.link, c: meta.c });
        }
      });
      return out;
    },

    __isListen(c) {
      return c.state === "LISTEN" || c.state === "UNCONN";
    },

    __isLoop(ip) {
      return /^127\./.test(ip) || ip === "::1" || /^::ffff:127\./.test(ip);
    },

    __hasRemote(c) {
      return !!c.rport && !ankamon.ui.taskmgr.NetworkTab.WILDCARD.includes(c.rip);
    },

    /** Kapatılabilir: canlı TCP bağlantısı (dinleyen soket, TIME_WAIT ve görev yöneticisinin kendi SSH'si değil). */
    __closable(c) {
      return /^tcp/.test(c.proto) && !c.gone && !c.self && this.__hasRemote(c) && c.state !== "LISTEN" && c.state !== "TIME_WAIT";
    },

    __stateText(c) {
      if (c.state === "UNCONN") {
        return "";
      }
      const tr = ankamon.ui.taskmgr.NetworkTab.STATE[c.state];
      return tr ? `${tr} (${c.state})` : c.state;
    },

    /** Hız (bayt/sn): 0 → boş (Process Hacker gibi), 1 KB/sn altı bayt olarak. */
    __rateText(v) {
      if (!v) {
        return "";
      }
      return v < 1024 ? Math.round(v) + " B/sn" : ankamon.ui.taskmgr.Fmt.bytesRate(v);
    },

    __endpoint(ip, port) {
      return (ip.includes(":") ? `[${ip}]` : ip) + ":" + port;
    },

    __procName(link, c) {
      const p = c.pid ? link.getModel().procs.get(c.pid) : null;
      if (p) {
        return p.name;
      }
      if (c.pname) {
        return c.pname;
      }
      if (c.pid) {
        return String(c.pid);
      }
      return c.state === "TIME_WAIT" ? "(kapanış bekliyor)" : "(çekirdek / sahipsiz)";
    },

    /** Süreç adının yanındaki simge: pencereli uygulama, sistem süreci, kullanıcı süreci, sahipsiz soket. */
    __glyph(link, c) {
      if (!c.pid) {
        return c.state === "TIME_WAIT" ? "⏳" : "⚙";
      }
      const m = link.getModel();
      if (m.windows.has(c.pid) || m.appOf.has(c.pid)) {
        return "🗔";
      }
      const p = m.procs.get(c.pid);
      return p && p.uid < 1000 ? "⚙" : "◦";
    },

    __syncButtons() {
      const items = this.__items();
      this.__closeBtn.setEnabled(items.some(it => this.__closable(it.c)));
      this.__gotoBtn.setEnabled(items.length > 0 && !!items[0].c.pid);
    },

    /** Kısa işlem iletisi (6 sn) — sonra sayaç geri gelir. */
    __note(text) {
      this.__msgAt = Date.now();
      this.__info.setValue(text);
    },

    /** Pencerenin üst düğmeleri (Görevi sonlandır, Verimlilik modu): seçili bağlantının sahibi olan süreç. */
    selected() {
      const it = this.__items()[0];
      if (!it || !it.c.pid || !it.link.getModel().procs.has(it.c.pid)) {
        return null;
      }
      return { link: it.link, pid: it.c.pid, tree: false, name: this.__procName(it.link, it.c) };
    },

    /** Seçili (kapatılabilir) TCP bağlantılarını onayla kapatır; her biri satırın cihazına ayrı komut (ayrı kayıt). */
    async closeSelected() {
      const F = ankamon.ui.taskmgr.Fmt;
      const all = this.__items();
      const items = all.filter(it => this.__closable(it.c));
      if (!items.length) {
        if (all.length) {
          ankamon.ui.Dialog.alert("Seçili satırlarda kapatılabilecek bir bağlantı yok.<br><br>Yalnız kurulu TCP bağlantıları kapatılabilir; " +
            "dinleyen soketler, UDP soketleri, kapanış bekleyen (TIME_WAIT) bağlantılar ve görev yöneticisinin kendi bağlantısı kapatılamaz.", "Bağlantıyı kapat");
        }
        return;
      }
      const lines = items.slice(0, 8).map(({ link, c }) =>
        `<b>${F.esc(this.__procName(link, c))}</b>${c.pid ? ` (${c.pid})` : ""}: ${F.esc(this.__endpoint(c.lip, c.lport))} → ` +
        `${F.esc(this.__endpoint(c.rip, c.rport))}${this._win.whereHtml(link)}`);
      if (items.length > 8) {
        lines.push(`… ve ${items.length - 8} bağlantı daha`);
      }
      const text = (items.length > 1 ? `${items.length} bağlantı kapatılsın mı?` : "Bağlantı kapatılsın mı?") + "<br><br>" + lines.join("<br>") +
        "<br><br>Bağlantının sahibi olan uygulama bağlantı hatası alır; süren aktarım yarıda kalır. Uygulama yeniden bağlanabilir.";
      if (!(await this._win.confirm(text, "Bağlantıyı kapat"))) {
        return;
      }
      const errors = [];
      let done = 0;
      let lastMsg = "";
      for (const { link, c } of items) {
        try {
          const res = await link.send("netclose", { proto: c.proto, lip: c.lip, lport: c.lport, rip: c.rip, rport: c.rport });
          done++;
          lastMsg = res.msg || "";
        } catch (e) {
          errors.push(`${this.__endpoint(c.lip, c.lport)} → ${this.__endpoint(c.rip, c.rport)}` +
            (this._win.isMulti() ? ` (${link.getDisplay()})` : "") + `: ${e.message}`);
        }
      }
      if (done) {
        this.__note(items.length === 1 ? lastMsg || "Bağlantı kapatıldı." : `${done} bağlantı kapatıldı.`);
      }
      if (errors.length) {
        ankamon.ui.Dialog.error(errors.length === 1 ? new Error(errors[0])
          : { message: `${errors.length} bağlantı kapatılamadı.`, details: errors });
      }
    },

    /** Seçili satırları görünen sütunlarıyla (sekmeyle ayrılmış, başlıklı) panoya kopyalar. */
    __copy(items) {
      if (!items.length) {
        return;
      }
      const F = ankamon.ui.taskmgr.Fmt;
      const C = this.__colIndex;
      const tm = this.__table.getTableModel();
      const cols = this.__table.getTableColumnModel().getVisibleColumns().filter(i => i > 0);
      const byId = new Map((this.__rows || []).map(r => [r[0], r]));
      const plain = (i, v) => {
        if (v === null || v === undefined) {
          return "";
        }
        if ([C.sent, C.recv, C.txq, C.rxq].includes(i)) {
          return F.transferBytes(v);
        }
        if (i === C.srate || i === C.rrate) {
          return this.__rateText(v);
        }
        return String(v);
      };
      const lines = [cols.map(i => tm.getColumnName(i)).join("\t")];
      items.forEach(it => {
        const row = byId.get(it.id);
        if (row) {
          lines.push(cols.map(i => plain(i, row[i])).join("\t"));
        }
      });
      ankamon.util.Clipboard.copy(lines.join("\n")).then(ok =>
        this.__note(ok ? `${lines.length - 1} satır panoya kopyalandı.` : "Panoya kopyalanamadı (tarayıcı izin vermedi)."));
    },

    __menu(id) {
      const meta = this.__meta.get(id);
      if (!meta) {
        return null;
      }
      const { link, c } = meta;
      const items = this.__items();
      const name = this.__procName(link, c);
      const hasProc = !!c.pid && link.getModel().procs.has(c.pid);
      const menu = new qx.ui.menu.Menu();
      this._item(menu, "Bağlantıyı kapat", () => this.closeSelected(), items.some(it => this.__closable(it.c)));
      menu.add(new qx.ui.menu.Separator());
      this._item(menu, "Sürece git", () => this._win.goToDetails(link, c.pid), hasProc);
      this._item(menu, "Süreci sonlandır", () => this._win.endTask(link, c.pid, false, name), hasProc);
      this._item(menu, "Özellikler", () => this._win.showProps(link, c.pid), hasProc);
      menu.add(new qx.ui.menu.Separator());
      this._item(menu, items.length > 1 ? `Kopyala (${items.length} satır)` : "Kopyala", () => this.__copy(items.length ? items : [{ id, link, c }]));
      this._item(menu, "Uzak adresi kopyala", () => ankamon.util.Clipboard.copy(c.rip), this.__hasRemote(c));
      return menu;
    },

    // overridden
    update() {
      if (!this.isSeeable()) {
        return;
      }
      const links = this._links("net");
      if (!links.length) {
        this.__info.setValue(this._win.getSettings().interval ? "Bağlantılar yükleniyor…" : "Güncelleme duraklatıldı.");
        if (this.__rows && this.__rows.length) {
          this.__rows = [];
          this.__meta = new Map();
          this._setRows(this.__table, []);
        }
        this.__syncButtons();
        return;
      }
      const q = this._win.getFilter();
      const showListen = this.__listenBox.getValue();
      const showLoop = this.__loopBox.getValue();
      const now = Date.now();
      const rows = [];
      const meta = new Map();
      const n = { total: 0, tcp: 0, udp: 0, listen: 0, estab: 0, hidden: 0 };
      links.forEach(link => {
        const m = link.getModel();
        const net = m.net;
        const whole = this._win.deviceMatches(link, q);
        const device = link.getDisplay();
        net.conns.forEach(c => {
          const listen = this.__isListen(c);
          if (!c.gone) {
            n.total++;
            n[/^tcp/.test(c.proto) ? "tcp" : "udp"]++;
            n.listen += listen ? 1 : 0;
            n.estab += c.state === "ESTABLISHED" ? 1 : 0;
          }
          if ((!showListen && listen) || (!showLoop && this.__isLoop(c.lip))) {
            n.hidden += c.gone ? 0 : 1;
            return;
          }
          const p = c.pid ? m.procs.get(c.pid) : null;
          const name = this.__procName(link, c);
          const user = p ? p.user : (c.puser || (c.pid || c.state !== "TIME_WAIT" ? c.sockUser : ""));
          const remote = this.__hasRemote(c);
          const rname = remote ? (m.netNames.get(c.rip) || "") : "";
          const state = this.__stateText(c);
          const cmd = p ? p.cmd || "" : "";
          if (q && !whole && ![name, c.pid || "", user, c.lip, c.lport, remote ? c.rip : "", remote ? c.rport : "", rname, c.proto, state, cmd]
            .some(v => String(v).toLowerCase().includes(q))) {
            return;
          }
          const id = this._rowId(link, c.key);
          meta.set(id, {
            link, c, glyph: this.__glyph(link, c), extra: c.pids.length > 1 ? c.pids.length - 1 : 0,
            status: c.gone ? "gone" : (c.isNew && now - c.isNew < net.hold ? "new" : null)
          });
          rows.push([id, name, c.pid || null, user, c.lip, c.lport, remote ? c.rip : "", remote ? c.rport : null, rname,
            c.proto.toUpperCase(), state, c.sent, c.recv, c.srate, c.rrate, c.txq, c.rxq,
            c.seenText, cmd, device]);
        });
      });
      // Sıralama: kullanıcı sütun başlığından seçtiyse o (her tazelemede yeniden uygulanır), yoksa süreç adı,
      // protokol, yerel port (çok cihazda cihaza göre).
      const C = this.__colIndex;
      const tm = this.__table.getTableModel();
      const col = tm.getSortColumnIndex();
      const coll = new Intl.Collator("tr", { numeric: true });
      const empty = v => v === null || v === undefined || v === "";
      // Boş hücreler (ör. dinleyen soketin uzak adresi) her iki yönde de sonda.
      const cmp = (x, y, dir = 1) => {
        if (empty(x) || empty(y)) {
          return empty(x) - empty(y);
        }
        return dir * (typeof x === "number" && typeof y === "number" ? x - y : coll.compare(String(x), String(y)));
      };
      const last = rows.length ? rows[0].length - 1 : 0;
      if (col >= 0) {
        const dir = tm.isSortAscending() ? 1 : -1;
        rows.sort((a, b) => cmp(a[col], b[col], dir) || cmp(a[C.name], b[C.name]) || cmp(a[last], b[last]));
      } else {
        rows.sort((a, b) => cmp(a[C.name], b[C.name]) || cmp(a[C.proto], b[C.proto]) || cmp(a[C.lport], b[C.lport]) ||
          cmp(a[last], b[last]));
      }
      this.__meta = meta;
      this.__rows = rows;
      this._setRows(this.__table, rows);
      const shown = rows.filter(r => meta.get(r[0]).status !== "gone").length;
      const label = `Ağ (${shown})`;
      if (this.getLabel() !== label) {
        this.setLabel(label);
      }
      if (!this.__msgAt || now - this.__msgAt > 6000) {
        this.__info.setValue(`Bağlantılar: ${n.total} (TCP ${n.tcp} · UDP ${n.udp}) · Kurulu ${n.estab} · Dinleyen ${n.listen}` +
          (n.hidden ? ` · ${n.hidden} gizli` : "") + (this._win.isMulti() ? ` · ${links.length} cihaz` : ""));
      }
      this.__syncButtons();
    }
  }
});
