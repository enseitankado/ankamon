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
 * Arayüzün en altındaki durum çubuğu: "Ankamon logs" — Ankamon çekirdeğinin ve eklentilerinin faydalı/kritik
 * kayıtları: servis hataları ve çökmeleri, darboğazlar (CPU/RAM/disk/veritabanı bağlantıları/log kuyruğu),
 * program hata çıktıları (traceback, PHP istisnası) ve genel olaylar (bkz. worker/ankamon/logwatch). Satırda
 * kaynak servis köşeli parantezde; ayrıntısı olan satırın üzerine gelince ayrıntı (ör. traceback) görünür.
 * Servis kayıtları yalnız yöneticiye gelir (bkz. backend ActivityApi).
 * Varsayılan olarak katlıdır (yalnız başlık satırı); baştaki ok düğmesine ya da başlık çubuğunun
 * herhangi bir yerine tıklamak açar/kapatır. Log şeridi (ok, yazı, liste) yalnız "statusBar.logsVisible" eklenti kancası
 * üstlenilince vardır (bkz. __updateLogsGate); yoksa çubukta yalnız pencereler, paneller ve saat görünür. Açıkken
 * üstteki tutamaç sürüklenerek yüksekliği ayarlanabilir; yükseklik tarayıcının localStorage'ında
 * tutulur (yalnız bu tarayıcıya özgüdür, sunucuya gitmez).
 *
 * /api/activity ucunu artımlı (last_id) yoklar; en yeni satırlar altta birikir. Üst bar sağda MİNİ PANELLER
 * (kullanıcı isteği 2026-11-10; ui.statusbar.MiniPanel): CPU, RAM, Disk, Ağ trafiği (/api/system/stats, 1 sn'de bir;
 * CPU/RAM/Disk Ankamon konteynerinin, RAM önbellek hariç; Ağ ana makinenin tamamı — ipuçları bunu açık söyler),
 * Ağ taraması (/network/state — eskiden Ağ grid'lerinin başındaydı) ve SSH (Ankamon'un dışarıya açtığı bağlantılar —
 * tıklayınca ui.ssh.ActivityWindow). CPU/RAM/Disk/Ağ paneline tıklamak (yalnız yönetici; kullanıcı isteği 2026-12-09)
 * tüketime/kullanıma göre sıralı ayrıntıyı açar (ui.statusbar.ServerUsageWindow). Sağ menüden hangilerinin görüneceği
 * seçilir; panel fareyle sürüklenerek yeri (canlı), sağ kenarından genişliği değiştirilir; düzen kullanıcı başına
 * (ui_prefs "statusbar.panels"). Satırlar tek tek ya da çoklu (Ctrl/Shift) seçilip panoya kopyalanır (sağ menü Kopyala
 * ya da Ctrl+C); sağ menüde Tümünü seç ve Temizle (eskiden başlıktaki ayrı düğmeydi) de var.
 * Eklentilerin süren iş simgeleri (ext.Extensions.addStatusIndicator — ör. antivirüs taraması; kullanıcı isteği 2026-12-10)
 * küçültülmüş pencerelerin sağında, iş yokken gizli; tıklanınca eklentinin sayfası açılır.
 */
qx.Class.define("ankamon.ui.StatusBar", {
  extend: qx.ui.container.Composite,

  statics: {
    /** Sunucu saati gerçek saatten bu kadar (sn) kaymışsa saat uyarı renginde, ipucunda uyarı (kullanıcı isteği 2026-12-24). */
    CLOCK_WARN_SEC: 10,
    STORAGE_KEY: "ankamon.statusbar.height",
    DEFAULT_HEIGHT: 160,
    MIN_HEIGHT: 80,
    MAX_HEIGHT: 500,
    STATS_INTERVAL_MS: 1000,
    USERS_INTERVAL_MS: 15000,
    // Açık sayfa/sekme/pencere bu aralıkla yoklanır; değişmişse hemen bildirilir (bkz. __currentView).
    VIEW_CHECK_MS: 3000,
    // CPU/RAM bu yüzdeyi bu kadar (ms) sürekli AŞARSA kırmızı + ⚠ ile vurgulanır (kullanıcı isteği).
    WARN_PERCENT: 85,
    WARN_SUSTAIN_MS: 10000,
    SCAN_MS: 3000,
    SCAN_FAST_MS: 1000,
    /**
     * Mini paneller: [id, menü adı, varsayılan genişlik, gereken yetki (null: herkes; "admin": yönetici)].
     * Varsayılan sıra bu dizinin sırasıdır.
     */
    PANELS: [
      ["scan", "Ağ taraması", 190, "network"],
      ["ssh", "Uzaktan yönetim bağlantıları", 120, "admin"],
      // Sıcaklıklar ayrı panelde değil, ilgili göstergenin içinde (kullanıcı isteği 2026-12-21): işlemci → CPU, anakart → RAM,
      // disk → Disk; sensörü olmayan yazılmaz (bkz. __tempPart). Geçmiş ve grafikler ayrıntı penceresinin Sıcaklık sekmesinde.
      ["cpu", "CPU", 124, null],
      ["ram", "RAM", 268, null],
      ["disk", "Disk", 240, null],
      ["net", "Ağ trafiği", 262, null]
    ],
    PREFS_KEY: "statusbar.panels",
    /** Panele tıklanınca açılan kaynak kullanımı ayrıntısı (ui.statusbar.ServerUsageWindow; yalnız yönetici) — ipucu satırı. */
    USAGE_HINTS: {
      cpu: "en çok CPU kullanan süreçler ve ana makinenin toplam kullanımı (sıcaklık geçmişi: Sıcaklık sekmesi)",
      ram: "en çok bellek kullanan süreçler ve ana makinenin toplam kullanımı (sıcaklık geçmişi: Sıcaklık sekmesi)",
      disk: "diske en çok okuyup yazan süreçler, veri depolarının kapladığı alan ve ana makinenin disk kullanımı " +
        "(sıcaklık geçmişi: Sıcaklık sekmesi)",
      net: "ağ arabirimlerinin ve bağlantıların trafiği (en yoğun üstte), bağlantı hızına göre doluluk"
    }
  },

  events: {
    /** Sunucunun durumu değişti: {bad: String[], warn: String[]} — boşsa iyi (masaüstü görev çubuğundaki «Sunucu» düğmesi). */
    changeServerState: "qx.event.type.Data"
  },

  /**
   * @param user {Map?} oturum sahibi (panel düzeni ui_prefs'te; yetkiye göre paneller)
   * @param desktop {Boolean?} masaüstü modu: çubuk görev çubuğundaki «Sunucu» düğmesinin açılır kutusudur (paneller alt alta;
   *   pencereler, eklenti göstergeleri ve saat görev çubuğunda — ui.desktop.TaskBar)
   */
  construct(user, desktop = false) {
    super(new qx.ui.layout.VBox());
    this.__desktop = desktop;
    this.__user = user || { ui_prefs: {}, features: [], is_admin: false };
    this.set({
      backgroundColor: "app-nav",
      decorator: new qx.ui.decoration.Decorator().set({ widthTop: 1, color: "app-border" })
    });
    this.__height = this.__loadHeight();

    // Sürükleme tutamacı: yalnız açıkken görünür; yukarı sürükleyince büyür (çubuk en altta).
    this.__grip = new qx.ui.core.Widget().set({
      height: 4, cursor: "ns-resize", backgroundColor: "app-border", visibility: "excluded"
    });
    this.__grip.addListener("pointerdown", this.__onGripDown, this);
    this.add(this.__grip);

    const head = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" })).set({
      padding: [4, 8], cursor: "pointer", minWidth: 0
    });
    // Küçük ok (kullanıcı isteği); yazı sağdaki CPU/RAM ile aynı biçimde (app-mono, app-muted).
    this.__foldButton = new qx.ui.form.Button("▸").set({
      width: 18, height: 18, minWidth: 18, minHeight: 18, allowGrowY: false, padding: 0, toolTipText: "Aç/kapat"
    });
    this.__foldButton.addListener("execute", () => this.__setFolded(!this.__folded));
    head.add(this.__foldButton);
    this.__logsTitle = new qx.ui.basic.Label("Ankamon logs").set({ font: "app-mono", textColor: "app-muted" });
    head.add(this.__logsTitle);
    this.__head = head;
    // Küçültülmüş pencereler (bkz. ui.WindowDock): tıklanınca geri açılır. Boşluğu dolduran şerit (flex, kendi genişliği
    // 0): onlarca pencere küçültülünce düğmeler çubuğu/panelleri sağa, ekran dışına itmez; sığmayanlar "+N" menüsünde.
    // Bütün açık pencereler (bkz. ui.winfleet.WinFleetTracker): "▣ N pencere" — toplu kapat/küçült/döşe, türe göre.
    this.__winFleet = new ankamon.ui.winfleet.WinFleetButton();
    if (!desktop) {
      head.add(this.__winFleet);
    }
    this.__dock = new ankamon.ui.WindowDock();
    head.add(this.__dock, { flex: 1 });
    if (desktop) {
      this.__dock.exclude();
    } else {
      ankamon.ui.winfleet.WinFleetTracker.setBottomWidget(this);
    }
    // Oturum açmış Ankamon kullanıcıları (kullanıcı isteği): sayı + üzerine gelince ayrıntı (bkz. __pollUsers).
    // Varsayılan gizli; bir eklenti "statusBar.usersVisible" kancasıyla açar (bkz. ext.Extensions). Gizliyken
    // de yoklama sürer: bu oturumun durumu (odak, açık sayfa) göstergeyi gören başkalarına bildirilir.
    // Ayrıntı balonda değil, tıklanınca açılan kendiliğinden tazelenen kipli pencerede (kullanıcı isteği 2026-11-24: balon
    // kırpılıyordu) — bkz. ui.LoginPresenceWindow.
    this.__usersLabel = new qx.ui.basic.Label("").set({
      font: "app-mono", textColor: "app-muted", rich: true, marginRight: 12, cursor: "pointer",
      toolTipText: "Bağlı Ankamon kullanıcıları — tıklayın: canlı liste"
    });
    this.__usersLabel.addListener("tap", () => ankamon.ui.LoginPresenceWindow.open());
    head.add(this.__usersLabel);
    // Eklentilerin süren iş simgeleri (ext.Extensions.addStatusIndicator — ör. antivirüs taraması): dönen halka + kısa metin,
    // iş yokken gizli; tıklanınca eklentinin sayfası (kullanıcı isteği 2026-12-10).
    this.__indicators = ankamon.ext.Extensions.statusIndicators().map(spec => this.__createIndicator(head, spec));
    this.__updateUsersVisibility();
    qx.event.message.Bus.subscribe(ankamon.ext.Extensions.CHANGED, this.__updateUsersVisibility, this);
    qx.event.message.Bus.subscribe(ankamon.ext.Extensions.CHANGED, this.__updatePanelGates, this);
    qx.event.message.Bus.subscribe(ankamon.ext.Extensions.CHANGED, this.__updateLogsGate, this);
    // Mini paneller (CPU/RAM/Disk/Ağ trafiği, Ağ taraması, SSH), sağa hizalı — bkz. __buildPanels.
    // minWidth 0: panellerin toplamı (~960 px) çubuğa — dolayısıyla bütün arayüze — en küçük genişlik dayatıyordu; pencere
    // ondan darken arayüz taşıyor, Chrome kök katmanı sağa kaydırıp sol menüyü ekran dışına itiyordu (2026-11-24). Artık
    // dar pencerede sığmayan paneller kırpılır (sağ menüden azaltılabilir).
    this.__panelBox = new qx.ui.container.Composite(desktop ? new qx.ui.layout.VBox(4) : new qx.ui.layout.HBox(4).set({ alignY: "middle" }))
      .set({ minWidth: 0 });
    head.add(this.__panelBox);
    this.__buildPanels();
    // En sağda sunucunun tarihi ve saati (kullanıcı isteği 2026-11-26): /system/stats her saniye sunucu saatini ve saat dilimini
    // verir (bkz. __pollStats); arada tarayıcı saatiyle tıkırdar — tarayıcı saati yanlışsa da sunucunun zamanı görünür.
    this.__clock = new qx.ui.basic.Label("").set({ font: "app-mono", textColor: "app-muted", marginLeft: 8, rich: true });
    head.add(this.__clock);
    this.__clockTimer = new qx.event.Timer(1000);
    this.__clockTimer.addListener("interval", this.__showClock, this);
    this.__clockTimer.start();
    this.add(head);
    // Sağ menü (başlık çubuğunun her yerinde): hangi paneller görünsün, düzeni sıfırla.
    head.setContextMenu(this.__buildPanelMenu());
    // Çubuğun herhangi bir yerine tıklamak da aç/kapat yapar; ok düğmesinin kendi execute'ü zaten
    // çalışır, burada yalnız onun DIŞINDAKİ alana tıklanınca tetiklenir (paneller kendi tıklamasını kullanır).
    head.addListener("tap", e => {
      if (this.__logsAllowed && e.getTarget() !== this.__foldButton && e.getTarget() !== this.__usersLabel &&
          !this.__indicators.some(ind => ind.label === e.getTarget()) &&
          !this.__dock.ownsTarget(e.getTarget()) && e.getTarget() !== this.__winFleet &&
          !qx.ui.core.Widget.contains(this.__panelBox, e.getTarget())) {
        this.__setFolded(!this.__folded);
      }
    });

    // Satırlar seçilebilir (tek, Ctrl ile tek tek, Shift ile aralık) ve panoya kopyalanabilir (sağ menü, Ctrl+C).
    this.__list = new qx.ui.form.List().set({
      font: "app-log", backgroundColor: "surface", visibility: "excluded", selectionMode: "multi", spacing: 0
    });
    this.__list.setContextMenu(this.__buildListMenu());
    // Sağ tıklanan satır seçili değilse yalnız o seçilir (Explorer'daki gibi): tek satır, önce sol tıklamadan
    // kopyalanabilsin. Seçili satıra sağ tıklamak çoklu seçimi korur.
    this.__list.addListener("contextmenu", e => {
      let target = e.getTarget();
      while (target && !(target instanceof qx.ui.form.ListItem)) {
        target = target.getLayoutParent();
      }
      if (target && !this.__list.isSelected(target)) {
        this.__list.setSelection([target]);
      }
    });
    this.__list.addListener("keydown", e => {
      if ((e.isCtrlPressed() || e.isMetaPressed()) && e.getKeyIdentifier() === "C") {
        e.preventDefault();
        this.__copySelected();
      }
    });
    this.add(this.__list, { flex: 1 });

    // Varsayılan: katlı. Akış yine de arka planda yoklanmaya devam eder; açılınca kayıtlar hazır olur.
    this.__setFolded(true);
    this.__updateLogsGate();

    this.__lastId = 0;
    this.__timer = new qx.event.Timer(4000);
    this.__timer.addListener("interval", this.__poll, this);
    this.__poll();
    this.__timer.start();

    this.__statsTimer = new qx.event.Timer(ankamon.ui.StatusBar.STATS_INTERVAL_MS);
    this.__statsTimer.addListener("interval", this.__pollStats, this);
    this.__pollStats();
    this.__statsTimer.start();

    this.__usersTimer = new qx.event.Timer(ankamon.ui.StatusBar.USERS_INTERVAL_MS);
    this.__usersTimer.addListener("interval", this.__pollUsers, this);
    this.__pollUsers();
    this.__usersTimer.start();

    this.__scanTimer = new qx.event.Timer(ankamon.ui.StatusBar.SCAN_MS);
    this.__scanTimer.addListener("interval", this.__pollScan, this);
    this.__updatePanelFeeds();

    this.__viewTimer = new qx.event.Timer(ankamon.ui.StatusBar.VIEW_CHECK_MS);
    this.__viewTimer.addListener("interval", () => {
      if (this.__currentView() !== this.__sentView) {
        this.__pollUsers();
      }
    });
    this.__viewTimer.start();

    // "Aktif" (kullanıcı isteği): sekme görünür + pencere odakta. Olaylar yalnız tetikleyici; durum kısa bir
    // gecikmeyle document.hasFocus() ile okunur — odak iframe'e (Ekranlar, terminal) geçince pencere "blur"
    // alır ama hasFocus() iç çerçeveleri de sayar, yanlışlıkla "pasif" bildirilmez. Değişince hemen gönderilir.
    this.__onFocusChange = () => qx.event.Timer.once(() => {
      if (!this.isDisposed() && this.__isFocused() !== this.__sentFocused) {
        this.__pollUsers();
      }
    }, this, 50);
    window.addEventListener("focus", this.__onFocusChange);
    window.addEventListener("blur", this.__onFocusChange);
    document.addEventListener("visibilitychange", this.__onFocusChange);
  },

  destruct() {
    qx.event.message.Bus.unsubscribe(ankamon.ext.Extensions.CHANGED, this.__updateUsersVisibility, this);
    qx.event.message.Bus.unsubscribe(ankamon.ext.Extensions.CHANGED, this.__updatePanelGates, this);
    qx.event.message.Bus.unsubscribe(ankamon.ext.Extensions.CHANGED, this.__updateLogsGate, this);
    if (this.__timer) {
      this.__timer.stop();
      this.__timer.dispose();
    }
    (this.__indicators || []).forEach(ind => {
      ind.timer.stop();
      ind.timer.dispose();
    });
    if (this.__desktop) {
      this.__winFleet.dispose(); // masaüstünde yerleşime hiç eklenmez
    }
    if (this.__clockTimer) {
      this.__clockTimer.stop();
      this.__clockTimer.dispose();
    }
    if (this.__statsTimer) {
      this.__statsTimer.stop();
      this.__statsTimer.dispose();
    }
    if (this.__usersTimer) {
      this.__usersTimer.stop();
      this.__usersTimer.dispose();
    }
    if (this.__viewTimer) {
      this.__viewTimer.stop();
      this.__viewTimer.dispose();
    }
    if (this.__scanTimer) {
      this.__scanTimer.stop();
      this.__scanTimer.dispose();
    }
    const store = ankamon.ui.ssh.ActivityStore.getInstance();
    store.unsubscribe(this);
    if (this.__onSshChanged) {
      store.removeListener("changed", this.__onSshChanged);
    }
    if (this.__onFocusChange) {
      window.removeEventListener("focus", this.__onFocusChange);
      window.removeEventListener("blur", this.__onFocusChange);
      document.removeEventListener("visibilitychange", this.__onFocusChange);
    }
  },

  members: {
    __list: null,
    __user: null,
    __panelBox: null,
    __panels: null,
    __menuChecks: null,
    __dragPanel: null,
    __dragX: null,
    __dragMoved: false,
    __scanTimer: null,
    __indicators: null,

    /**
     * Bir eklenti göstergesini kurar (bkz. ext.Extensions.addStatusIndicator): gizli etiket + kendi zamanlayıcısı.
     * @return {Map} {spec, label, timer}
     */
    __createIndicator(head, spec) {
      const label = new qx.ui.basic.Label("").set({
        font: "app-mono", textColor: "app-muted", rich: true, marginRight: 12, cursor: "pointer", visibility: "excluded"
      });
      label.addListener("tap", () => {
        try {
          spec.open && spec.open();
        } catch (e) {
          qx.log.Logger.error(this, `Eklenti göstergesi açılamadı: ${spec.key}: ${e}`);
        }
      });
      head.add(label);
      const ind = { spec, label, timer: new qx.event.Timer(Math.max(2000, spec.intervalMs || 5000)), busy: false };
      ind.timer.addListener("interval", () => this.__pollIndicator(ind));
      ind.timer.start();
      this.__pollIndicator(ind);
      return ind;
    },

    /** Göstergenin durumunu eklentiye sorar; iş yoksa (null) ya da yoklama hata verirse simge gizlenir. */
    async __pollIndicator(ind) {
      if (ind.busy || document.hidden) {
        return;
      }
      ind.busy = true;
      let state = null;
      try {
        state = await ind.spec.poll();
      } catch (e) {
        state = null;
      } finally {
        ind.busy = false;
      }
      if (this.isDisposed()) {
        return;
      }
      if (!state || !state.text) {
        ind.label.exclude();
        ind.shown = "";
        return;
      }
      const text = qx.bom.String.escape(String(state.text));
      // Halka her yoklamada yeniden çizilmesin (dönüş takılmasın): yalnız metin değişince.
      if (ind.shown !== text) {
        ind.shown = text;
        ind.label.setValue(ankamon.ui.JobSpinner.label(text));
      }
      // İpucu düz metin: ui.ToolTipPolicy kaçışlar, \n satır böler.
      ind.label.setToolTipText(state.hint ? String(state.hint) : null);
      ind.label.show();
    },
    __scanBusy: false,
    __onSshChanged: null,

    /** Panel bu kullanıcıya açık mı (yetki). */
    __panelAllowed(perm) {
      const u = this.__user;
      if (!perm) {
        return true;
      }
      if (perm === "admin") {
        return !!u.is_admin;
      }
      return !!u.is_admin || (u.features || []).includes(perm);
    },

    /** Kayıtlı düzen: [{id, on, w}] (sıralı); yoksa/eksikse varsayılanlar. */
    __layout() {
      const saved = ((this.__user.ui_prefs || {})[ankamon.ui.StatusBar.PREFS_KEY]) || [];
      const out = [];
      const ids = ankamon.ui.StatusBar.PANELS.map(p => p[0]);
      (Array.isArray(saved) ? saved : []).forEach(entry => {
        if (entry && ids.includes(entry.id) && !out.some(o => o.id === entry.id)) {
          out.push({ id: entry.id, on: entry.on !== false, w: Number(entry.w) || null });
        }
      });
      // Kayıtta olmayan (yeni) panel varsayılan sıradaki önceki panelin arkasına, açık olarak girer.
      ids.forEach((id, i) => {
        if (!out.some(o => o.id === id)) {
          const prev = i > 0 ? out.findIndex(o => o.id === ids[i - 1]) : -1;
          out.splice(prev + 1, 0, { id, on: true, w: null });
        }
      });
      return out;
    },

    __buildPanels() {
      const SB = ankamon.ui.StatusBar;
      this.__panels = {};
      const defs = new Map(SB.PANELS.map(p => [p[0], p]));
      this.__layout().forEach(entry => {
        const [id, title, width, perm] = defs.get(entry.id);
        if (!this.__panelAllowed(perm)) {
          return;
        }
        const panel = new ankamon.ui.statusbar.MiniPanel(id, title, width);
        if (this.__desktop) {
          panel.set({ width: 300, height: 26, cursor: "pointer" }); // açılır kutuda alt alta, sürüklenmez
          panel.setUserData("savedWidth", entry.w); // Standart moddaki genişliği korunur
        } else if (entry.w) {
          panel.setWidth(entry.w);
        }
        panel.setUserData("userOn", entry.on);
        this.__applyPanelGate(panel);
        if (this.__desktop) {
          panel.addListener("tap", () => panel.fireEvent("activate"));
        } else {
          panel.addListener("dragStart", e => this.__onPanelDragStart(panel, e.getData()));
        }
        panel.addListener("resized", () => this.__savePanels());
        panel.addListener("activate", () => this.__onPanelActivate(id));
        this.__panels[id] = panel;
        this.__panelBox.add(panel);
      });
      if (this.__panels.ssh) {
        this.__panels.ssh.setToolTipText("Ankamon'un cihazlara açtığı uzaktan yönetim bağlantıları (açık / son 1 dk'da başlayan). Tıklayın: canlı liste");
      }
      if (this.__panels.scan) {
        this.__panels.scan.setText("Ağ taraması …");
      }
      this.__panelBox.addListener("pointermove", this.__onPanelDragMove, this);
      this.__panelBox.addListener("pointerup", this.__onPanelDragEnd, this);
      this.__panelBox.addListener("losecapture", this.__onPanelDragEnd, this);
    },

    __buildPanelMenu() {
      const menu = new qx.ui.menu.Menu();
      this.__menuChecks = {};
      menu.add(new qx.ui.menu.Button("Alt çubukta gösterilecek paneller").set({ enabled: false }));
      Object.values(this.__panels).forEach(panel => {
        const check = new qx.ui.menu.CheckBox(panel.getTitle());
        check.setValue(panel.getUserData("userOn") !== false);
        check.setVisibility(this.__panelGateOpen(panel.getPanelId()) ? "visible" : "excluded");
        check.addListener("changeValue", e => {
          panel.setUserData("userOn", e.getData());
          this.__applyPanelGate(panel);
          this.__savePanels();
          this.__updatePanelFeeds();
        });
        this.__menuChecks[panel.getPanelId()] = check;
        menu.add(check);
      });
      menu.add(new qx.ui.menu.Separator());
      const reset = new qx.ui.menu.Button("Panel sırasını ve boyutlarını sıfırla").set({
        toolTipText: "Paneller fareyle sürüklenerek taşınır, sağ kenarından sürüklenerek genişletilir/daraltılır"
      });
      reset.addListener("execute", () => {
        ankamon.ui.StatusBar.PANELS.forEach(def => {
          const id = def[0];
          const width = def[2];
          const panel = this.__panels[id];
          if (panel) {
            this.__panelBox.remove(panel);
            this.__panelBox.add(panel);
            panel.setWidth(width);
            panel.setUserData("userOn", true);
            this.__applyPanelGate(panel);
            this.__menuChecks[id].setValue(true);
          }
        });
        ankamon.page.Base.savePref(this.__user, ankamon.ui.StatusBar.PREFS_KEY, null);
        this.__updatePanelFeeds();
      });
      menu.add(reset);
      return menu;
    },

    __savePanels() {
      const value = this.__panelBox.getChildren().map(panel => ({
        id: panel.getPanelId(),
        on: panel.getUserData("userOn") !== false, // kancayla gizli (SSH, kanca kapalı) panelin tercihi korunur
        w: this.__desktop ? panel.getUserData("savedWidth") : panel.getWidth() !== panel.getDefaultWidth() ? panel.getWidth() : null
      }));
      // Yetkisiz olduğu için kurulmamış panellerin kaydı korunur (yetki gelince yeri bilinsin).
      ((this.__user.ui_prefs || {})[ankamon.ui.StatusBar.PREFS_KEY] || []).forEach(entry => {
        if (entry && !this.__panels[entry.id]) {
          value.push(entry);
        }
      });
      ankamon.page.Base.savePref(this.__user, ankamon.ui.StatusBar.PREFS_KEY, value);
    },

    /** Panel sürükleme: işaretçi panel KUTUSUNA yakalanır (panel yer değiştirirken yakalama kopmasın). */
    __onPanelDragStart(panel, e) {
      this.__dragPanel = panel;
      this.__dragX = e.getDocumentLeft();
      this.__dragMoved = false;
      this.__panelBox.capture();
    },

    __onPanelDragMove(e) {
      const panel = this.__dragPanel;
      if (!panel) {
        return;
      }
      const x = e.getDocumentLeft();
      if (!this.__dragMoved && Math.abs(x - this.__dragX) < 4) {
        return;
      }
      if (!this.__dragMoved) {
        this.__dragMoved = true;
        panel.setCursor("grabbing");
        panel.setOpacity(0.7);
      }
      // Canlı yer değiştirme: işaretçinin solundaki son görünür panelin arkasına.
      const children = this.__panelBox.getChildren().filter(c => c !== panel && c.getVisibility() === "visible");
      let before = null;
      for (const child of children) {
        const loc = child.getContentLocation("box");
        if (loc && x < (loc.left + loc.right) / 2) {
          before = child;
          break;
        }
      }
      const all = this.__panelBox.getChildren();
      const current = all.indexOf(panel);
      let target = before ? all.indexOf(before) : all.length;
      if (target > current) {
        target--; // panel çıkınca sıradakiler bir sola kayar
      }
      if (target !== current) {
        this.__panelBox.addAt(panel, target);
      }
    },

    __onPanelDragEnd() {
      const panel = this.__dragPanel;
      if (!panel) {
        return;
      }
      this.__dragPanel = null;
      this.__panelBox.releaseCapture();
      panel.setCursor("grab");
      panel.setOpacity(1);
      if (this.__dragMoved) {
        this.__savePanels();
      } else {
        panel.fireEvent("activate");
      }
    },

    __onPanelActivate(id) {
      if (id === "ssh") {
        ankamon.ui.ssh.ActivityWindow.open();
      } else if (id === "scan") {
        // Tarama kutusuna tıklayınca bütün ağlarda tarama anında başlar (kullanıcı isteği 2026-12-13; bitince çevrim içi cihazların
        // servisleri de taranır). Taramayı başlatma yetkisi yoksa eskisi gibi Ağ ▸ Varlıklar açılır.
        if (this.__canScan()) {
          ankamon.ui.network.Ops.scanNow().then(() => this.__pollScan());
        } else {
          qx.event.message.Bus.dispatchByName(ankamon.ui.Shell.OPEN_PAGE, { page: "network" });
        }
      } else if (ankamon.ui.StatusBar.USAGE_HINTS[id] && this.__user.is_admin) {
        // Kaynak kullanımı ayrıntısı (kullanıcı isteği 2026-12-09): panelin sekmesi, tüketime/kullanıma göre sıralı.
        ankamon.ui.statusbar.ServerUsageWindow.open(this.__user, id);
      }
    },

    /** Kullanıcı ağ taramasını başlatabilir mi (Varlıklar ▸ network.manage). */
    __canScan() {
      const u = this.__user;
      return !!u.is_admin || (u.features || []).includes("network.manage");
    },

    /** Panel ipucu + (yöneticiye) "Tıklayın: …" satırı — ayrıntı penceresi yalnız yöneticiye açık (bkz. backend ServerUsageApi). */
    __usageTip(id, text) {
      const hint = ankamon.ui.StatusBar.USAGE_HINTS[id];
      return this.__user.is_admin && hint ? `${text}\nTıklayın: ${hint}` : text;
    },

    /**
     * Kancalı paneller: SSH paneli yalnız bir eklenti "statusBar.sshVisible" kancasını üstlenirse
     * görünür (kullanıcı isteği 2026-11-24). Kullanıcının panel tercihi (userOn) ayrıca saklanır.
     */
    __panelGateOpen(id) {
      return id !== "ssh" || !!ankamon.ext.Extensions.handle("statusBar.sshVisible");
    },

    __applyPanelGate(panel) {
      const on = panel.getUserData("userOn") !== false && this.__panelGateOpen(panel.getPanelId());
      panel.setVisibility(on ? "visible" : "excluded");
    },

    /** Eklenti durumu değişti (aç/kapa): kancalı panelleri ve menü maddelerini yeniden uygula. */
    /**
     * Log şeridi (ok düğmesi, "Ankamon logs" yazısı, tıklayınca açılan liste) yalnız bir eklenti "statusBar.logsVisible"
     * kancasını üstlenirse görünür ve kullanılır (kullanıcı isteği 2026-11-26); yoksa çubuk katlı kalır, tıklamak açmaz.
     */
    __updateLogsGate() {
      const on = this.__logsAllowed = !!ankamon.ext.Extensions.handle("statusBar.logsVisible");
      this.__foldButton.setVisibility(on ? "visible" : "excluded");
      this.__logsTitle.setVisibility(on ? "visible" : "excluded");
      this.__head.setCursor(on ? "pointer" : "default");
      if (!on && !this.__folded) {
        this.__setFolded(true);
      }
    },

    __updatePanelGates() {
      if (!this.__panels) {
        return;
      }
      Object.values(this.__panels).forEach(panel => {
        this.__applyPanelGate(panel);
        const check = this.__menuChecks && this.__menuChecks[panel.getPanelId()];
        if (check) {
          check.setVisibility(this.__panelGateOpen(panel.getPanelId()) ? "visible" : "excluded");
        }
      });
      this.__updatePanelFeeds();
    },

    __panelOn(id) {
      const panel = this.__panels && this.__panels[id];
      return !!panel && panel.getVisibility() === "visible" && !this.__quiet;
    },

    __desktop: false,
    __quiet: false,

    /** Masaüstünde kutu kapalıyken sunucu durumu 5 sn'de bir okunur, tarama ve bağlantı panelleri yoklanmaz. */
    setQuiet(quiet) {
      if (this.__quiet !== quiet) {
        this.__quiet = quiet;
        this.__statsTimer.setInterval(quiet ? 5000 : ankamon.ui.StatusBar.STATS_INTERVAL_MS);
        this.__updatePanelFeeds();
        if (!quiet) {
          this.__pollStats();
        }
      }
    },

    /** Eklentilerin süren iş göstergeleri (masaüstünde görev çubuğuna taşınır). @return {qx.ui.basic.Label[]} */
    indicatorLabels() {
      return this.__indicators.map(ind => ind.label);
    },

    /** Sunucu saati etiketi (masaüstünde görev çubuğuna taşınır). */
    clockLabel() {
      return this.__clock;
    },

    /** Görünen panellere göre yoklamalar: Ağ taraması (/network/state) ve SSH deposu yalnız panel açıkken. */
    __updatePanelFeeds() {
      if (!this.__scanTimer) {
        return;
      }
      if (this.__panelOn("scan")) {
        if (!this.__scanTimer.getEnabled()) {
          this.__scanTimer.start();
          this.__pollScan();
        }
      } else {
        this.__scanTimer.stop();
      }
      const store = ankamon.ui.ssh.ActivityStore.getInstance();
      if (this.__panelOn("ssh")) {
        if (!this.__onSshChanged) {
          this.__onSshChanged = () => this.__showSsh();
          store.addListener("changed", this.__onSshChanged);
        }
        store.subscribe(this, 3000);
        this.__showSsh();
      } else {
        store.unsubscribe(this);
      }
    },

    /** SSH paneli: açık bağlantı sayısı + son 1 dakikada başlayanlar. */
    __showSsh() {
      const panel = this.__panels.ssh;
      if (!panel) {
        return;
      }
      const store = ankamon.ui.ssh.ActivityStore.getInstance();
      const now = Math.floor(Date.now() / 1000);
      const conns = store.getConnections();
      const open = conns.filter(c => !c.end).length;
      const recent = conns.filter(c => c.start > now - 60).length;
      panel.setText(store.hasFailed() ? "Bağlantı —" : `Bağlantı ${open} · ${recent}/dk`);
    },

    /** Ağ taraması paneli: kısa durum; ipucu tarayıcının tam durumu (bkz. ui.network.Ops.status). */
    async __pollScan() {
      if (this.__scanBusy || !this.__panelOn("scan")) {
        return;
      }
      this.__scanBusy = true;
      let st;
      try {
        st = await ankamon.io.Api.get("/network/state");
      } catch (e) {
        return;
      } finally {
        this.__scanBusy = false;
      }
      const SB = ankamon.ui.StatusBar;
      const state = st.state || {};
      const now = st.now || Date.now() / 1000;
      const s = ankamon.ui.network.Ops.status(state, now);
      let text;
      if (!state.phase) {
        text = "Tarama: başlamadı";
      } else if (state.phase === "sweeping") {
        text = `${ankamon.ui.JobSpinner.html()} Taranıyor %${(state.progress || {}).pct || 0}`;
      } else if (state.phase === "deferred") {
        text = "⏸ Tarama ertelendi";
      } else {
        text = `✓ Tarama ${state.last_at ? ankamon.util.Format.ago(Math.round(state.last_at)) : "—"}`;
      }
      const svc = state.service || {};
      if (svc.phase === "scanning" && svc.total) {
        text += ` · servis ${svc.total - svc.pending}/${svc.total}`;
      }
      this.__panels.scan.setText(text);
      this.__panels.scan.setToolTip(this.__scanTip || (this.__scanTip = new qx.ui.tooltip.ToolTip("").set({ rich: true })));
      this.__scanTip.setLabel(`<b>Ağ taraması</b><br>${s.sweep}` + (s.service ? `<br>${s.service}` : "") +
        (this.__canScan() ? "<br><i>Tıklayınca anında tarama yapılır: bütün ağlar taranır, bitince çevrim içi cihazların açık port ve " +
          "servisleri de taranır (son 1 saatte taranmış olanlar atlanır).</i>" : "<br><i>Tıklayın: Ağ ▸ Varlıklar</i>"));
      const ms = state.phase === "sweeping" ? SB.SCAN_FAST_MS : SB.SCAN_MS;
      if (this.__scanTimer.getInterval() !== ms) {
        this.__scanTimer.setInterval(ms);
      }
    },
    __scanTip: null,
    __timer: null,
    __statsTimer: null,
    __groupsRev: null,
    __onlineSig: null,
    __sensorsSig: null,
    __clock: null,
    __clockTimer: null,
    __clockSkew: null,
    __clockTz: null,
    __clockTip: null,
    __clockCheck: null,
    __clockUptime: null,

    /** Sunucu saati: yanıttaki sunucu zamanından tarayıcı saati farkı (skew) ve saat dilimi; gösterim __showClock. */
    __takeServerTime(s) {
      if (typeof s.server_time !== "number") {
        return;
      }
      this.__clockSkew = s.server_time - Date.now() / 1000;
      this.__clockTz = { name: s.server_tz || "", offset: s.server_tz_offset || 0 };
      this.__clockCheck = s.clock_check || null;
      // Açık kalma süresi: yanıttaki değer + o andan beri geçen (ipucu saniyede bir yenilenir).
      this.__clockUptime = typeof s.host_uptime === "number" ? { sec: s.host_uptime, at: Date.now() / 1000 } : null;
      this.__showClock();
    },

    /**
     * Çubukta yalnız sunucunun saati («10:15»); tam tarih ve saat, saat dilimi, sunucu saatinin gerçek saatten farkı (sunucunun
     * NTP/HTTP ölçümü — ClockCheck), ana makinenin açık kalma süresi ve bu bilgisayarın saat farkı ipucunda (kullanıcı isteği
     * 2026-12-24). Saat dilimi sunucununki: UTC alanlarıyla kaydırılarak. Fark eşiği aşılınca saat uyarı renginde.
     */
    __showClock() {
      if (this.__clockSkew === null || !this.__clock) {
        return;
      }
      const tz = this.__clockTz;
      const at = new Date((Date.now() / 1000 + this.__clockSkew + tz.offset) * 1000);
      const p2 = n => String(n).padStart(2, "0");
      const DAYS = ["Pazar", "Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi"];
      const date = `${p2(at.getUTCDate())}.${p2(at.getUTCMonth() + 1)}.${at.getUTCFullYear()} ${DAYS[at.getUTCDay()]}`;
      const time = `${p2(at.getUTCHours())}:${p2(at.getUTCMinutes())}:${p2(at.getUTCSeconds())}`;
      const off = tz.offset;
      const utc = `UTC${off < 0 ? "−" : "+"}${p2(Math.floor(Math.abs(off) / 3600))}:${p2(Math.floor(Math.abs(off) % 3600 / 60))}`;
      const esc = qx.bom.String.escape;
      const warn = t => `<span style="color:#e8590c;font-weight:600">⚠ ${t}</span>`;
      const fmtSec = v => Math.abs(v) >= 120 ? ankamon.util.Format.span(Math.abs(v)) : `${Math.abs(v).toFixed(Math.abs(v) < 10 ? 1 : 0).replace(".", ",")} sn`;
      const lines = ["<b>Ankamon sunucusunun tarihi ve saati</b>", `${date} <b>${time}</b>`, `Saat dilimi: ${esc(tz.name)} (${utc})`];
      // Sunucu saati gerçek saatten CLOCK_WARN_SEC'ten çok kaymışsa uyarı (loglar, zamanlanmış işler bu saatle çalışır).
      const c = this.__clockCheck;
      let bad = false;
      if (c && typeof c.offset === "number") {
        const when = c.checked_at ? ` · ${ankamon.util.Format.span(Date.now() / 1000 - c.checked_at)} önce` : "";
        if (Math.abs(c.offset) >= ankamon.ui.StatusBar.CLOCK_WARN_SEC) {
          bad = true;
          lines.push(warn(`Sunucunun saati gerçek saatten ${fmtSec(c.offset)} ${c.offset > 0 ? "ileri" : "geri"}`) +
            `<br><span style="opacity:.75">Ölçüm: ${esc(c.source || "")}${when}. Sunucunun saat eşitlemesini (NTP) denetleyin.</span>`);
        } else {
          lines.push(`Gerçek saatle uyumlu (fark ${fmtSec(c.offset)}) <span style="opacity:.75">— ${esc(c.source || "")}${when}</span>`);
        }
      } else if (c && c.checked_at) {
        lines.push(`<span style="opacity:.75">Gerçek saatle karşılaştırılamadı: internet saat sunucusuna ulaşılamadı.</span>`);
      }
      if (this.__clockUptime) {
        const up = this.__clockUptime.sec + (Date.now() / 1000 - this.__clockUptime.at);
        lines.push(`Açık kalma süresi: ${ankamon.util.Format.span(up)} <span style="opacity:.75">(son açılış ` +
          `${ankamon.util.Format.dateTime((Date.now() / 1000 - up) * 1000)})</span>`);
      }
      const skew = Math.round(this.__clockSkew);
      if (Math.abs(skew) >= 30) {
        lines.push(warn(`Bu bilgisayarın saati sunucudan ${fmtSec(skew)} ${skew > 0 ? "geri" : "ileri"}`));
      }
      this.__clock.setValue(`${bad ? "⚠ " : ""}${time.slice(0, 5)}`);
      if (!this.__desktop || bad) {
        this.__clock.setTextColor(bad ? "app-warn" : "app-muted");
      } else {
        this.__clock.setTextColor(ankamon.ui.desktop.Look.colors().fg);
      }
      const tip = `<div style="white-space:nowrap">${lines.join("<br>")}</div>`;
      if (this.__clockTip !== tip) {
        this.__clockTip = tip;
        if (!this.__clock.getToolTip()) {
          // Tek ipucu nesnesi: içerik saniyede bir değişir, görünür ipucu yerinde güncellenir (kapanıp açılmaz).
          this.__clock.setToolTip(new qx.ui.tooltip.ToolTip("").set({ rich: true }));
        }
        this.__clock.getToolTip().setLabel(tip);
      }
    },
    __usersTimer: null,
    __usersLabel: null,
    __dock: null,
    __winFleet: null,
    __onFocusChange: null,
    __sentFocused: null,
    __viewTimer: null,
    __sentView: null,

    /**
     * Bu oturumun o an Ankamon'da baktığı yer (alt çubuk ipucunda "Aktif"in sağında gösterilir): gezinme
     * ağacında seçili düğümün yolu + görünen sayfadaki seçili iç sekmeler + öndeki pencerenin başlığı,
     * ör. "Cihazlar · Web terminal — B Blok - Arge 2". Kabuğa (ui.Shell) bağımlılık olmasın diye
     * görünür widget ağacından okunur: Stack'te gizli sayfalar görünür olmadığından atlanır.
     */
    __currentView() {
      const text = s => String(s || "").replace(/<[^>]*>/g, "").replace(/^[^\p{L}\p{N}]+/u, "").trim();
      const parts = [];
      const walk = w => {
        if (!w.isSeeable()) {
          return;
        }
        if (w instanceof qx.ui.tree.Tree) {
          const path = [];
          for (let item = w.getSelection()[0]; item && item !== w.getRoot(); item = item.getParent()) {
            path.unshift(text(item.getLabel()));
          }
          parts.push(...path.filter(Boolean));
          return;
        }
        if (w instanceof qx.ui.tabview.TabView) {
          const page = w.getSelection()[0];
          if (page && text(page.getLabel())) {
            parts.push(text(page.getLabel()));
          }
        }
        (w._getChildren ? w._getChildren() : []).forEach(child => child instanceof qx.ui.core.Widget && walk(child));
      };
      const shell = this.getLayoutParent();
      if (shell) {
        walk(shell);
      }
      let view = parts.join(" ▸ ");
      const root = qx.core.Init.getApplication().getRoot();
      const win = root.getActiveWindow && root.getActiveWindow();
      if (win && win.isSeeable() && text(win.getCaption())) {
        view += (view ? " · " : "") + text(win.getCaption());
      }
      return view.slice(0, 200);
    },

    /** Kullanıcılar göstergesi yalnız bir eklenti "statusBar.usersVisible" kancasını üstlenirse görünür. */
    __updateUsersVisibility() {
      const visible = ankamon.ext.Extensions.handle("statusBar.usersVisible");
      this.__usersLabel.setVisibility(visible ? "visible" : "excluded");
      if (!visible) {
        ankamon.ui.LoginPresenceWindow.closeIfOpen();
      }
    },

    /** Ankamon sekmesi görünür VE tarayıcı penceresi odakta mı (iç çerçevelerdeki odak dahil). */
    __isFocused() {
      return document.visibilityState === "visible" && document.hasFocus();
    },

    /**
     * Oturum açmış Ankamon kullanıcıları (/api/login-sessions/active): sayı her oturum sahibine; penceredeki (ui.LoginPresenceWindow)
     * ayrıntı (kullanıcı, giriş zamanı, bilgisayar, son etkinlik, açık sayfa) yalnız 'logins' yetkisine (sunucu süzer).
     */
    async __pollUsers() {
      let res;
      // Her yoklama bu oturumun "görünür + odakta" durumunu da bildirir (bkz. LoginSessionsApi::active).
      const focused = this.__isFocused();
      const view = this.__currentView();
      this.__sentFocused = focused;
      this.__sentView = view;
      try {
        res = await ankamon.io.Api.get("/login-sessions/active", { focused: focused ? 1 : 0, view });
      } catch (e) {
        return; // bir sonraki turda yeniden denenir
      }
      this.__usersLabel.setValue(`👤 ${res.users}`);
    },
    __lastId: null,
    __folded: true,
    __height: null,
    __grip: null,
    __foldButton: null,
    __logsTitle: null,
    __head: null,
    __logsAllowed: false,
    __dragStartY: null,
    __dragStartHeight: null,
    __cpuHighSince: null,
    __memHighSince: null,

    __loadHeight() {
      try {
        const v = parseInt(localStorage.getItem(ankamon.ui.StatusBar.STORAGE_KEY), 10);
        if (v && v >= ankamon.ui.StatusBar.MIN_HEIGHT && v <= ankamon.ui.StatusBar.MAX_HEIGHT) {
          return v;
        }
      } catch (e) {
        // localStorage erişilemiyor olabilir (gizli pencere vb.); varsayılana düş.
      }
      return ankamon.ui.StatusBar.DEFAULT_HEIGHT;
    },

    __saveHeight() {
      try {
        localStorage.setItem(ankamon.ui.StatusBar.STORAGE_KEY, String(this.__height));
      } catch (e) {
        // sorun değil — yalnız kalıcılık kaybolur.
      }
    },

    /** Listenin sağ menüsü: seçili satırları kopyala, tümünü seç, Temizle (eskiden başlıktaki düğme). */
    __buildListMenu() {
      const menu = new qx.ui.menu.Menu();
      const copy = new qx.ui.menu.Button("Kopyala").set({ toolTipText: "Seçili satırları panoya kopyalar (Ctrl+C)" });
      copy.addListener("execute", () => this.__copySelected());
      menu.add(copy);
      const all = new qx.ui.menu.Button("Tümünü seç");
      all.addListener("execute", () => this.__list.selectAll());
      menu.add(all);
      menu.add(new qx.ui.menu.Separator());
      const clear = new qx.ui.menu.Button("Temizle");
      clear.addListener("execute", () => this.__list.removeAll().forEach(item => this.__disposeItem(item)));
      menu.add(clear);
      // Kopyala yalnız seçim varken (sağ tıklanan satır kurucudaki "contextmenu" dinleyicisiyle seçilir).
      menu.addListener("appear", () => copy.setEnabled(!this.__list.isSelectionEmpty()));
      // Menü açıkken satırların ayrıntı ipucu (ör. bağlantı listesi) menünün üstünde açılıp Kopyala'yı örtüyordu.
      const tips = qx.ui.tooltip.Manager.getInstance();
      menu.addListener("appear", () => {
        tips.setShowToolTips(false);
        tips.setCurrent(null);
      });
      menu.addListener("disappear", () => tips.setShowToolTips(true));
      return menu;
    },

    /**
     * Seçili satırları (listedeki sırasıyla) panoya kopyalar; ayrıntısı olan satırın ayrıntısı (ör. traceback)
     * altına girintili eklenir.
     */
    __copySelected() {
      const selected = new Set(this.__list.getSelection());
      const lines = [];
      this.__list.getChildren().filter(item => selected.has(item)).forEach(item => {
        lines.push(item.getUserData("ankamon.logText"));
        const detail = item.getUserData("ankamon.logDetail");
        if (detail) {
          lines.push(...String(detail).split("\n").map(line => "    " + line));
        }
      });
      if (lines.length) {
        ankamon.util.Clipboard.copy(lines.join("\n"));
      }
    },

    /** Listeden çıkan satırı (ve varsa ayrıntı ipucunu) bırakır; akış saatlerce açık kalabilir. */
    __disposeItem(item) {
      if (item) {
        const tip = item.getToolTip();
        item.dispose();
        if (tip) {
          tip.dispose();
        }
      }
    },

    __setFolded(folded) {
      this.__folded = folded;
      this.__foldButton.setLabel(folded ? "▸" : "▾");
      this.__list.setVisibility(folded ? "excluded" : "visible");
      this.__grip.setVisibility(folded ? "excluded" : "visible");
      // Katlıyken yükseklik yalnız başlık kadar (null = içeriğe göre otomatik); açıkken kayıtlı değer.
      this.setHeight(folded ? null : this.__height);
      // Açılır açılmaz en güncel satır görünsün; sonraki yoklamayı (4 sn'ye kadar) beklemeye gerek yok.
      if (!folded) {
        this.__scrollToEnd();
      }
    },

    __scrollToEnd() {
      const children = this.__list.getChildren();
      if (children.length) {
        this.__list.scrollChildIntoView(children[children.length - 1]);
      }
    },

    __onGripDown(e) {
      this.__dragStartY = e.getDocumentTop();
      this.__dragStartHeight = this.__height;
      this.__grip.capture();
      this.__grip.addListenerOnce("pointerup", this.__onGripUp, this);
      this.__grip.addListener("pointermove", this.__onGripMove, this);
    },

    __onGripMove(e) {
      // Çubuk pencerenin en altında dock'lu: yukarı sürüklemek (fare yukarı = documentTop küçülür) büyütmeli.
      const dy = this.__dragStartY - e.getDocumentTop();
      this.__height = Math.max(
        ankamon.ui.StatusBar.MIN_HEIGHT,
        Math.min(ankamon.ui.StatusBar.MAX_HEIGHT, this.__dragStartHeight + dy)
      );
      this.setHeight(this.__height);
    },

    __onGripUp() {
      this.__grip.releaseCapture();
      this.__grip.removeListener("pointermove", this.__onGripMove, this);
      this.__saveHeight();
    },

    /**
     * Varlık grubu değişiklik sayacı (göç 083; kullanıcı isteği 2026-12-07): bir varlık bir gruba eklenince/gruptan
     * çıkarılınca, grup ya da kullanıcının grup yetkisi değişince — hangi oturumda olursa olsun — sunucuda ilerler. Değişince
     * MEMBERSHIP_CHANGED yayılır; sol menü, Varlıklar ve grup listeleri hemen tazelenir (yetkili hesap açıksa grid'e anında
     * girer/düşer). İlk okuma yalnız başlangıç değeridir; sayaç yoksa (eski sunucu) null, hiçbir şey yapılmaz.
     * @param rev {Integer|null|undefined}
     */
    __takeGroupsRevision(rev) {
      if (rev === null || rev === undefined) {
        return;
      }
      const changed = this.__groupsRev !== null && rev !== this.__groupsRev;
      this.__groupsRev = rev;
      if (changed) {
        qx.event.message.Bus.dispatchByName(ankamon.ui.network.Ops.MEMBERSHIP_CHANGED, { rev });
      }
    },

    /**
     * Varlıkların çevrim içi durumu imzası (GET /system/stats assets_online_sig — kullanıcı isteği 2026-12-10): bir varlık
     * açılınca/kapanınca değişir; ONLINE_CHANGED yayılır, sol menüdeki grup düğümlerinin «(çevrim içi/toplam)» sayısı tazelenir.
     * İlk okuma yalnız başlangıç değeridir; imza yoksa (Varlıklar yetkisi yok, eski sunucu) hiçbir şey yapılmaz.
     * @param sig {String|null|undefined}
     */
    __takeOnlineSignature(sig) {
      if (sig === null || sig === undefined) {
        return;
      }
      const changed = this.__onlineSig !== null && sig !== this.__onlineSig;
      this.__onlineSig = sig;
      if (changed) {
        qx.event.message.Bus.dispatchByName(ankamon.ui.network.Ops.ONLINE_CHANGED, { sig });
      }
    },

    /**
     * Sensör verisi gelen cihazların imzası (GET /system/stats sensors_sig — kullanıcı isteği 2026-12-24): bir cihazdan ilk sensör
     * verisi gelince değişir; SENSORS_CHANGED yayılır, o cihazın grubunun ve alt grubunun ekranında «Sensörler» sekmesi hemen belirir.
     * İmza yoksa (yetki yok) hiçbir şey yapılmaz.
     * @param sig {String|null|undefined}
     */
    __takeSensorsSignature(sig) {
      if (sig === null || sig === undefined) {
        return;
      }
      // İlk imza da bildirilir: menüdeki grup listesi ondan önce okundu, arada gelen ilk veri yoksa hiç fark edilmezdi.
      const changed = sig !== this.__sensorsSig;
      this.__sensorsSig = sig;
      if (changed) {
        qx.event.message.Bus.dispatchByName(ankamon.ui.network.Ops.SENSORS_CHANGED, { sig });
      }
    },

    /** @param mb {Number} megabayt; 1024'ü geçince GB'a döner. */
    __formatMb(mb) {
      return mb >= 1024 ? (mb / 1024).toFixed(1) + " GB" : Math.round(mb) + " MB";
    },

    /**
     * CPU/RAM bu kadar (WARN_PERCENT) yüzdeyi sürekli (WARN_SUSTAIN_MS) aşarsa kırmızı + ⚠ ile
     * vurgulanır (kullanıcı isteği) — tek bir anlık sıçrama değil, SÜREKLİ yüksek kullanım hedeflenir;
     * __cpuHighSince/__memHighSince ilk eşik üstü anı tutar, altına inince sıfırlanır.
     */
    async __pollStats() {
      let s;
      try {
        s = await ankamon.io.Api.get("/system/stats");
      } catch (e) {
        return; // bir sonraki sn'de yeniden denenir; çubuğu eski değerde bırak.
      }
      this.__takeServerTime(s);
      this.__takeGroupsRevision(s.asset_groups_rev);
      this.__takeOnlineSignature(s.assets_online_sig);
      this.__takeSensorsSignature(s.sensors_sig);
      // Kontrollü kapatma (Sistem ▸ Kapat): öteki oturumlarda geri sayımlı uyarı, başlatanda ilerleme penceresi.
      ankamon.ui.system.ShutdownNotice.take(s.shutdown || null);
      // Yaklaşan yeniden başlatma (eklenti ekleme/silme, güncelleme): başlatan hariç herkese uyarı.
      ankamon.ui.system.RestartNotice.take(s.restart_notice || null);
      // Canlıya yeni sürüm alındıysa açık sayfa eski kodla çalışıyordur: «Yeni sürüm yayında» uyarısı.
      ankamon.ui.system.UpdateNotice.take(s.ui_version || null);
      const F = ankamon.util.Format;
      const now = Date.now();
      const THRESHOLD = ankamon.ui.StatusBar.WARN_PERCENT;
      const SUSTAIN = ankamon.ui.StatusBar.WARN_SUSTAIN_MS;

      this.__cpuHighSince = (s.cpu_percent !== null && s.cpu_percent >= THRESHOLD)
        ? (this.__cpuHighSince || now) : null;
      this.__memHighSince = (s.mem_percent !== null && s.mem_percent >= THRESHOLD)
        ? (this.__memHighSince || now) : null;
      const cpuWarn = this.__cpuHighSince !== null && (now - this.__cpuHighSince) >= SUSTAIN;
      const memWarn = this.__memHighSince !== null && (now - this.__memHighSince) >= SUSTAIN;

      const cpuText = s.cpu_percent === null ? "—" : F.percent(s.cpu_percent);
      const memText = s.mem_percent === null ? "—"
        : `${F.percent(s.mem_percent)} (${this.__formatMb(s.mem_used_mb)}${s.mem_total_mb ? " / " + this.__formatMb(s.mem_total_mb) : ""})`;
      const disk = s.disk_read_mbps === null ? "—" : `↓${s.disk_read_mbps.toFixed(1)} ↑${s.disk_write_mbps.toFixed(1)} MB/sn`;
      // Yön yazıyla da belirtilir (kullanıcı isteği 2026-12-31): Ankamon'a dosya yüklerken trafik sunucuya GELENdir (↓); yalnız ok varken
      // ↑ yanındaki 1–2 Mbit'lik alındı yanıtları yüklemenin hızı sanılıyordu.
      const mbit = v => v.toFixed(v >= 100 ? 0 : 1);
      const net = s.net_rx_mbit === null ? "—" : `↓${mbit(s.net_rx_mbit)} gelen ↑${mbit(s.net_tx_mbit)} giden Mbit/sn`;

      const part = (warn, label, value) => warn
        ? `⚠ <span style="color:#e74c3c;font-weight:bold">${label} ${value}</span>`
        : `${label} ${value}`;
      const P = this.__panels;
      const temps = s.temps || {};
      P.cpu.setText(part(cpuWarn, "CPU", cpuText) + this.__tempPart(temps, "cpu"));
      P.ram.setText(part(memWarn, "RAM", memText) + this.__tempPart(temps, "board"));
      // Doluluk çubuğu (kullanıcı isteği 2026-11-27): yeşilden kırmızıya, kırmızı %75'ten sonra (bkz. MiniPanel.setProgress).
      P.cpu.setProgress(s.cpu_percent);
      P.ram.setProgress(s.mem_percent);
      P.disk.setText(`Disk ${disk}` + this.__tempPart(temps, "disk"));
      P.net.setText(`Ağ ${net}`);

      const warnings = [];
      if (cpuWarn) {
        warnings.push(`CPU %${Math.round(s.cpu_percent)} — ${SUSTAIN / 1000} sn'den uzun süredir %${THRESHOLD} üzerinde`);
      }
      if (memWarn) {
        warnings.push(`RAM %${Math.round(s.mem_percent)} — ${SUSTAIN / 1000} sn'den uzun süredir %${THRESHOLD} üzerinde`);
      }
      const S = ankamon.ui.statusbar.SensorHistory;
      this.fireDataEvent("changeServerState", {
        bad: warnings.slice(),
        warn: [["cpu", "İşlemci"], ["board", "Anakart"], ["disk", "Disk"]].filter(([k]) => typeof temps[k] === "number" && temps[k] >= S.HOT[k])
          .map(([k, name]) => `${name} sıcaklığı ${Math.round(temps[k])} °C`)
      });
      // İpuçları neyin ölçüldüğünü açık söyler (kullanıcı isteği 2026-12-09): CPU/RAM/Disk yalnız Ankamon konteyneri,
      // Ağ ana makinenin tamamı (konteyner ana makinenin ağını kullanır) — bkz. backend SystemApi.
      const warnLine = text => (text ? `\n⚠ ${text}` : "");
      const ncpu = s.ncpu || 1;
      P.cpu.setToolTipText(this.__usageTip("cpu",
        `Ankamon'un (konteynerin) CPU kullanımı — ana makinenin ${ncpu} çekirdeğinin toplamına göre. ` +
        "Ana makinedeki öteki programlar dahil değil." + this.__tempLine(temps, "cpu", "İşlemci sıcaklığı") +
        warnLine(cpuWarn ? warnings[0] : "")));
      const denom = s.mem_limited ? "konteynere ayrılan bellek sınırı" : "ana makinenin toplam belleği";
      P.ram.setToolTipText(this.__usageTip("ram",
        `Ankamon'un (konteynerin) bellek kullanımı, önbellek hariç (kullanılan / ${denom}). ` +
        "Ana makinedeki öteki programlar dahil değil." +
        (s.mem_cache_mb ? `\nAyrıca ${this.__formatMb(s.mem_cache_mb)} önbellek (gerektiğinde kendiliğinden boşaltılır).` : "") +
        (s.mem_estimated ? "\nBu sunucunun çekirdeğinde konteyner bellek sayacı kapalı; değer Ankamon süreçlerinin belleğinden hesaplanır." : "") +
        // Bellek kendi sıcaklığını bildirmez: kutudaki derece ANAKARTIN sıcaklığıdır (kullanıcı isteği 2026-12-21 — ipucunda hatırlatılır).
        this.__tempLine(temps, "board", "Anakart sıcaklığı (kutudaki ° değeri belleğin değil anakartın sıcaklığıdır)") +
        warnLine(memWarn ? warnings[warnings.length - 1] : "")));
      P.disk.setToolTipText(this.__usageTip("disk",
        "Ankamon'un (konteynerin) diske okuma (↓) / yazma (↑) hızı. Ana makinedeki öteki programlar dahil değil." +
        this.__tempLine(temps, "disk", "Disk sıcaklığı")));
      const ifaces = (s.net_ifaces || []).join(", ");
      P.net.setToolTipText(this.__usageTip("net",
        `Ana makinenin bütün ağ kartlarının${ifaces ? " (" + ifaces + ")" : ""} alma (↓ gelen) / gönderme (↑ giden) hızı. ` +
        "Ankamon'a dosya yüklerken gelen, Ankamon'dan cihazlara dosya giderken giden artar. " +
        "Ankamon ana makinenin ağını paylaştığından öteki programların trafiği de dahildir."));
      // SSH panelinin "son 1 dk" sayısı yeni olay gelmese de azalsın.
      if (this.__panelOn("ssh")) {
        this.__showSsh();
      }
    },

    /**
     * Göstergenin içine eklenen sıcaklık (kullanıcı isteği 2026-12-21; önceden ayrı «Sıcaklık» paneliydi): " · 48°C", sıcak sınırını
     * (SensorHistory.HOT) aşınca kırmızı; sensör yoksa boş — değer yalnız varsa yazılır.
     * @param temps {Map} {cpu, disk, board} °C (backend /system/stats "temps")
     */
    __tempPart(temps, kind) {
      const v = temps[kind];
      if (v === null || v === undefined) {
        return "";
      }
      const text = `${Math.round(v)}°C`;
      return " · " + (v >= ankamon.ui.statusbar.SensorHistory.HOT[kind] ? `<span style="color:#e74c3c;font-weight:bold">⚠ ${text}</span>` : text);
    },

    /** İpucunun sıcaklık satırı ("\nİşlemci sıcaklığı: 48 °C"); sensör yoksa boş. */
    __tempLine(temps, kind, label) {
      const v = temps[kind];
      if (v === null || v === undefined) {
        return "";
      }
      const S = ankamon.ui.statusbar.SensorHistory;
      return `\n${label}: ${S.degrees(v)}` + (v >= S.HOT[kind] ? " — sıcak sınırının üstünde" : "");
    },

    async __poll() {
      let data;
      try {
        data = await ankamon.io.Api.get("/activity", this.__lastId ? { after: this.__lastId } : {});
      } catch (e) {
        return;
      }
      if (!data.events.length) {
        return;
      }
      this.__lastId = data.last_id;
      const F = ankamon.util.Format;
      const esc = qx.bom.String.escape;
      data.events.forEach(ev => {
        const text = `${F.dateTime(ev.ts)}  ${ev.source ? `[${ev.source}] ` : ""}${ev.message}`;
        // Sık satır (kullanıcı isteği): temanın liste öğesi iç boşluğu yerine yalnız yatay pay.
        const item = new qx.ui.form.ListItem(text).set({ padding: [0, 6], minHeight: 0 });
        // Yazı tipi etikete verilir: temaların liste öğesi görünümü etiketin yazısını kendisi atar, listeye
        // verilen yazı tipi etikete geçmiyordu (14 px kalıyordu).
        item.getChildControl("label").setFont("app-log");
        item.setUserData("ankamon.logText", text);
        item.setUserData("ankamon.logDetail", ev.detail || null);
        if (ev.detail) {
          // Ayrıntı (traceback, SQL, en çok CPU yiyen süreçler …): satırın üzerine gelince, eş aralıklı yazıyla.
          item.setToolTip(new qx.ui.tooltip.ToolTip(
            `<div style="font-family:monospace;white-space:pre-wrap;max-width:900px">${esc(ev.detail)}</div>`
          ).set({ rich: true, showTimeout: 400 }));
          item.setLabel(item.getLabel() + "  ⓘ");
        }
        // Renk etikete verilir: temaların liste öğesi görünümü etiketin rengini kendisi atar, öğeye verilen
        // textColor etikete geçmiyordu (hata/uyarı satırları renksiz kalıyordu).
        const color = { error: "error", warn: "app-warn" }[ev.level];
        if (color) {
          item.getChildControl("label").setTextColor(color);
        }
        this.__list.add(item);
      });
      // En çok 200 satır tut.
      const extra = this.__list.getChildren().length - 200;
      for (let i = 0; i < extra; i++) {
        this.__disposeItem(this.__list.removeAt(0));
      }
      // Katlıyken de kaydırır: açıkken her zaman en güncel satırda olunur, 4 sn'lik yoklama
      // aralığında ayrıca beklenmez.
      this.__scrollToEnd();
    }
  }
});
