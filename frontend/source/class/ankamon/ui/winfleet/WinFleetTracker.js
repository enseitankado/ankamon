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
 * Pencere filosu izleyicisi (kullanıcı isteği 2026-11-26): bir varlık grubuna toplu uygulanan işlem ya da ayrı ayrı
 * açılışlar onlarca/yüzlerce pencere açabiliyor. Ankamon'daki HER qx.ui.window.Window (sayfalar, Dialog, Jobs,
 * DeviceOps, eklentiler) burada kendiliğinden izlenir: her pencere kurucusunda köke eklendiğinden (qx Window kurucusu
 * root.add) kökün "windowAdded"/"windowRemoved" olayları tek ekleme noktasıdır — pencere açan kodlara dokunulmaz.
 *
 * "Açık pencere" = görünür ya da kullanıcı tarafından küçültülmüş (qx'te küçültülen pencere yalnız gizlenir; "minimize"
 * olayıyla işaretlenir, "appear"/"close" ile işaret kalkar). Yönetici penceresi gibi filonun kendi pencereleri
 * win.setUserData("ankamon.winfleet.ignore", true) ile dışarıda kalır.
 *
 * Değişiklikler ertelenmiş tek bildirimle (CHANGED mesajı) yayılır: yüzlerce pencere aynı anda açılıp kapanırken
 * dinleyiciler (alt çubuk düğmesi, yönetici penceresi) bir kez çalışır.
 *
 * Toplu açılış: BURST_WINDOW_MS içinde BURST_COUNT ya da daha çok pencere açılırsa açılış dalgası bitince bir kez
 * ui.winfleet.WinFleetBurstNotice gösterilir ("N pencere açıldı — Pencereleri yönet").
 *
 * Kısayol: Alt+Shift+W yönetici penceresini açar/kapatır (bkz. SHORTCUT).
 */
qx.Class.define("ankamon.ui.winfleet.WinFleetTracker", {
  type: "static",

  statics: {
    /** Bu mesaj, açık pencere kümesi değişince (ertelenmiş, toplu) yayılır. */
    CHANGED: "ankamon.winfleet.changed",
    BURST_COUNT: 8,
    BURST_WINDOW_MS: 1000,
    /** Dalga bu kadar süre durunca bildirim gösterilir (sayı dalganın tamamını kapsasın). */
    BURST_SETTLE_MS: 500,
    SHORTCUT: "Alt+Shift+W",

    __installed: false,
    __open: null, // Set<Window> — açılış sırasıyla
    __notify: null,
    __opens: null, // son açılışların zamanları (dalga algısı)
    __burstStart: 0,
    __burstTimer: null,
    __anchor: null, // alt çubuktaki düğme (bildirim onun üstünde açılır)
    __bottom: null, // çalışma alanının altını belirleyen bileşen (alt çubuk)

    install() {
      if (this.__installed) {
        return;
      }
      this.__installed = true;
      this.__open = new Set();
      this.__opens = [];
      this.__notify = new qx.util.DeferredCall(() => qx.event.message.Bus.dispatchByName(this.CHANGED, this.count()));
      const root = qx.core.Init.getApplication().getRoot();
      root.getWindows().forEach(w => this.__watch(w));
      root.addListener("windowAdded", e => this.__watch(e.getData()));
      root.addListener("windowRemoved", e => this.__drop(e.getData()));
      document.addEventListener("keydown", e => {
        if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.code === "KeyW") {
          e.preventDefault();
          e.stopPropagation();
          ankamon.ui.winfleet.WinFleetManager.toggle();
        }
      }, true);
    },

    /** Alt çubuk: çalışma alanının altı (döşeme/basamaklama pencereleri çubuğun üstünde tutar). */
    setBottomWidget(widget) {
      this.__bottom = widget;
    },

    /** Toplu açılış bildiriminin dayanacağı bileşen (alt çubuktaki pencere düğmesi). */
    setAnchor(widget) {
      this.__anchor = widget;
    },

    getAnchor() {
      const a = this.__anchor;
      return a && !a.isDisposed() && a.isSeeable() ? a : null;
    },

    /** Pencerelerin yerleşebileceği alan (kök, alt çubuk hariç): {left, top, width, height}. */
    workArea() {
      const root = qx.core.Init.getApplication().getRoot();
      const b = root.getBounds() || { width: window.innerWidth, height: window.innerHeight };
      if (ankamon.ui.desktop.Mode.isDesktop()) {
        // Görev çubuğunun boyu sabit: tarayıcı boyu değişirken çubuğun yeni yeri beklenmez.
        return { left: 0, top: 0, width: b.width, height: b.height - ankamon.ui.desktop.Mode.barHeight() };
      }
      let height = b.height;
      const bottom = this.__bottom;
      if (bottom && !bottom.isDisposed() && bottom.isSeeable()) {
        const loc = bottom.getContentLocation("box");
        if (loc && loc.top > 100) {
          height = Math.min(height, loc.top);
        }
      }
      return { left: 0, top: 0, width: b.width, height };
    },

    /** @return {qx.ui.window.Window[]} açık pencereler (açılış sırasıyla) */
    list() {
      return [...this.__open].filter(w => !w.isDisposed());
    },

    count() {
      return this.__open ? this.__open.size : 0;
    },

    isMinimized(win) {
      return !win.isVisible() && !!win.getUserData("ankamon.winfleet.minimized");
    },

    /** Pencerenin türü: açık verilen (userData "ankamon.windowKind") ya da başlığın "—", "–", "-", ":" ya da " (" öncesi. */
    kindOf(win) {
      const given = win.getUserData("ankamon.windowKind");
      if (given) {
        return String(given);
      }
      const caption = String(win.getCaption() || "").trim();
      const head = caption.split(/\s+[—–-]\s+|:\s+|\s+\(/)[0].trim() || "Pencere";
      return ankamon.ui.WindowDock.KIND_ALIASES[head] || head;
    },

    /** @return {Map<String, Window[]>} türe göre, kalabalık tür önce */
    groups(wins) {
      const byKind = new Map();
      (wins || this.list()).forEach(w => {
        const k = this.kindOf(w);
        if (!byKind.has(k)) {
          byKind.set(k, []);
        }
        byKind.get(k).push(w);
      });
      return new Map([...byKind.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], "tr")));
    },

    __watch(win) {
      if (!win || win.getUserData("ankamon.winfleet.watched")) {
        return;
      }
      win.setUserData("ankamon.winfleet.watched", true);
      win.addListener("changeVisibility", () => this.__sync(win));
      // qx minimize() önce gizler, sonra "minimize" yayar: işaret gizlenmeden ÖNCE konur ki küçültme "kapandı + yeniden
      // açıldı" sayılmasın (toplu küçültme yanlışlıkla toplu açılış bildirimi doğurmasın). Küçültme başka bir
      // dinleyicice durdurulursa (pencere görünür kalır) işaret kaldırılır.
      win.addListener("beforeMinimize", () => {
        win.setUserData("ankamon.winfleet.minimized", true);
        qx.event.Timer.once(() => {
          if (!win.isDisposed() && win.isVisible()) {
            win.setUserData("ankamon.winfleet.minimized", null);
          }
        }, this, 0);
      });
      win.addListener("minimize", () => this.__sync(win));
      win.addListener("close", () => {
        win.setUserData("ankamon.winfleet.minimized", null);
        this.__sync(win);
      });
      this.__sync(win);
    },

    __drop(win) {
      if (this.__open.delete(win)) {
        this.__notify.schedule();
      }
    },

    __sync(win) {
      if (win.isDisposed() || win.getUserData("ankamon.winfleet.ignore")) {
        this.__drop(win);
        return;
      }
      if (win.isVisible()) {
        win.setUserData("ankamon.winfleet.minimized", null);
      }
      const open = win.isVisible() || !!win.getUserData("ankamon.winfleet.minimized");
      if (open === this.__open.has(win)) {
        return;
      }
      if (open) {
        this.__open.add(win);
        this.__countOpen(win);
      } else {
        this.__open.delete(win);
      }
      this.__notify.schedule();
    },

    /** Saklanan düzen açılırken toplu açılış bildirimi çıkmaz (ui.desktop.Session). */
    mute(on) {
      this.__muted = on;
    },
    __muted: false,

    /** Yeni açılış: son BURST_WINDOW_MS içinde BURST_COUNT açılış → dalga; durulunca bir kez bildirim. */
    __countOpen(win) {
      const now = Date.now();
      win.setUserData("ankamon.winfleet.openedAt", now);
      if (this.__muted) {
        return;
      }
      const opens = this.__opens;
      opens.push(now);
      while (opens.length && now - opens[0] > this.BURST_WINDOW_MS) {
        opens.shift();
      }
      if (!this.__burstStart && opens.length >= this.BURST_COUNT) {
        this.__burstStart = opens[0];
      }
      if (this.__burstStart) {
        if (this.__burstTimer) {
          this.__burstTimer.stop();
        }
        this.__burstTimer = qx.event.Timer.once(() => {
          this.__burstTimer = null;
          const since = this.__burstStart;
          this.__burstStart = 0;
          const opened = this.list().filter(w => (w.getUserData("ankamon.winfleet.openedAt") || 0) >= since);
          ankamon.ui.winfleet.WinFleetBurstNotice.show(opened);
        }, this, this.BURST_SETTLE_MS);
      }
    }
  }
});
