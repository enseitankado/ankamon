/*
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Ankamon — ETAP akıllı tahtaları için merkezi log, izleme ve yönetim sunucusu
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
 * Toplu açılış bildirimi (bkz. ui.winfleet.WinFleetTracker): kısa sürede çok pencere açılınca (ör. bir varlık grubuna
 * toplu işlem) alt çubuktaki "▣ N pencere" düğmesinin üstünde küçük, odak çalmayan bir balon: "N pencere açıldı" +
 * Pencereleri yönet / Hepsini küçült / Hepsini kapat. Pencere değildir (sayılmaz, ESC ile kapanmaz); HIDE_MS sonra
 * kendiliğinden kaybolur, üzerindeyken beklenir. Dalga başına bir kez gösterilir.
 */
qx.Class.define("ankamon.ui.winfleet.WinFleetBurstNotice", {
  type: "static",

  statics: {
    HIDE_MS: 9000,
    __popup: null,
    __label: null,
    __wins: null,
    __timer: null,
    __hover: false,

    /** @param wins {Window[]} bu dalgada açılan (hâlâ açık) pencereler */
    show(wins) {
      const list = (wins || []).filter(w => !w.isDisposed());
      if (list.length < ankamon.ui.winfleet.WinFleetTracker.BURST_COUNT) {
        return;
      }
      this.__wins = list;
      const popup = this.__ensure();
      const kinds = ankamon.ui.winfleet.WinFleetTracker.groups(list);
      const top = [...kinds.entries()].slice(0, 2).map(([k, l]) => `${qx.bom.String.escape(k)} ${l.length}`).join(", ");
      this.__label.setValue(`<b>${list.length} pencere açıldı</b>` + (top ? ` <span style="opacity:.75">(${top}${kinds.size > 2 ? ", …" : ""})</span>` : ""));
      const anchor = ankamon.ui.winfleet.WinFleetTracker.getAnchor();
      popup.show();
      if (anchor) {
        // Bir kez yerleştirilir (canlı izleme yok): düğme pencereler kapanınca gizlenir, canlı izleme boşa konum arar.
        popup.placeToWidget(anchor, false);
      } else {
        const root = qx.core.Init.getApplication().getRoot().getBounds() || { width: window.innerWidth, height: window.innerHeight };
        popup.moveTo(Math.max(8, root.width - 440), Math.max(8, root.height - 110));
      }
      this.__arm();
    },

    isShown() {
      return !!(this.__popup && this.__popup.isVisible());
    },

    hide() {
      if (this.__timer) {
        this.__timer.stop();
        this.__timer = null;
      }
      if (this.__popup) {
        this.__popup.hide();
      }
    },

    __arm() {
      if (this.__timer) {
        this.__timer.stop();
      }
      this.__timer = qx.event.Timer.once(() => {
        this.__timer = null;
        if (this.__hover) {
          this.__arm();
        } else {
          this.hide();
        }
      }, this, this.HIDE_MS);
    },

    __ensure() {
      if (this.__popup) {
        return this.__popup;
      }
      const popup = this.__popup = new qx.ui.popup.Popup(new qx.ui.layout.VBox(6)).set({
        autoHide: false, padding: [8, 10], position: "top-left", offset: [0, 0, 6, 0], maxWidth: 460,
        backgroundColor: "app-nav",
        decorator: new qx.ui.decoration.Decorator().set({ width: 1, color: "app-border", radius: 6 })
      });
      popup.addListener("pointerover", () => {
        this.__hover = true;
      });
      popup.addListener("pointerout", e => {
        if (!qx.ui.core.Widget.contains(popup, e.getRelatedTarget())) {
          this.__hover = false;
        }
      });
      const head = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      this.__label = new qx.ui.basic.Label("").set({ rich: true });
      head.add(this.__label, { flex: 1 });
      const x = new qx.ui.form.Button("×").set({ padding: [0, 6], toolTipText: "Kapat (pencerelere dokunmaz)" });
      x.addListener("execute", () => this.hide());
      head.add(x);
      popup.add(head);
      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(6));
      const act = (label, fn, tip) => {
        const b = new qx.ui.form.Button(label).set({ toolTipText: tip || null });
        b.addListener("execute", () => {
          this.hide();
          fn((this.__wins || []).filter(w => !w.isDisposed()));
        });
        row.add(b);
      };
      const O = ankamon.ui.winfleet.WinFleetOps;
      act("Pencereleri yönet", () => ankamon.ui.winfleet.WinFleetManager.open(),
        `Aranabilir pencere listesi (${ankamon.ui.winfleet.WinFleetTracker.SHORTCUT})`);
      act("Hepsini küçült", w => O.minimize(w), "Bu dalgada açılan pencereleri alt çubuğa küçültür");
      act("Döşe", w => O.tile(w), "Bu dalgada açılan pencereleri ızgaraya yerleştirir");
      act("Hepsini kapat", w => O.close(w), "Bu dalgada açılan pencereleri kapatır (kaydedilmemiş değişiklikte onay)");
      popup.add(row);
      return popup;
    }
  }
});
