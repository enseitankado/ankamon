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
 * Pencere filosu toplu işlemleri (bkz. ui.winfleet.WinFleetTracker): kapat, küçült, geri getir, büyüt, öne getir,
 * döşe (ızgara), basamakla, yan yana / alt alta hizala, yalnız bu pencereleri göster.
 *
 * Yüzlerce pencerede arayüz donmasın diye işlemler CHUNK'lık parçalarla, her parça ayrı animasyon karesinde
 * uygulanır (qx yerleşimi kareler arasında boşaltılır, tarayıcı çizer ve olayları işler).
 *
 * Kapatma kuralı ESC ile aynıdır (ui.WindowEscClose.isDirty): kaydedilmemiş değişikliği olan pencereler için tek onay
 * sorulur; vazgeçilirse yalnız onlar açık kalır. Kapatılamayan (allowClose: false) pencereye dokunulmaz; pencerenin
 * kendi beforeClose koruması (ör. süren toplu işlem) geçerli kalır.
 */
qx.Class.define("ankamon.ui.winfleet.WinFleetOps", {
  type: "static",

  statics: {
    CHUNK: 20,
    /** Basamaklamada her pencerenin kayma miktarı (px). */
    CASCADE_STEP: 26,

    __alive(wins) {
      return (wins || []).filter(w => w && !w.isDisposed());
    },

    /** list'in her öğesine fn'i parça parça uygular. @return {Promise} */
    inChunks(list, fn, size) {
      const step = size || this.CHUNK;
      return new Promise(resolve => {
        let i = 0;
        const run = () => {
          const end = Math.min(i + step, list.length);
          for (; i < end; i++) {
            try {
              fn(list[i], i);
            } catch (e) {
              console.warn("winfleet:", e);
            }
          }
          if (i < list.length) {
            window.requestAnimationFrame(run);
          } else {
            resolve();
          }
        };
        run();
      });
    },

    /** Kapat (bkz. sınıf notu). Küçültülmüş pencereler de kapanır. @return {Promise} */
    async close(wins) {
      let list = this.__alive(wins).filter(w => w.isAllowClose());
      const dirty = list.filter(w => ankamon.ui.WindowEscClose.isDirty(w));
      if (dirty.length) {
        const caption = w => qx.bom.String.escape(this.caption(w));
        const names = dirty.slice(0, 5).map(caption).join("<br>") +
          (dirty.length > 5 ? `<br>… ve ${dirty.length - 5} pencere daha` : "");
        const ok = await ankamon.ui.Dialog.confirm(
          `${dirty.length} pencerede kaydedilmemiş değişiklikler var:<br><br>${names}<br><br>` +
          "Bunlar da kaydedilmeden kapatılsın mı? (Vazgeç: bu pencereler açık kalır, ötekiler kapanır.)", "Hepsini kapat");
        if (!ok) {
          list = list.filter(w => !dirty.includes(w));
        }
      }
      // qx close() gizli (küçültülmüş) pencerede hiçbir şey yapmaz: önce görünür yapılır (aynı adımda kapandığından
      // ekrana çizilmez). Kendi beforeClose koruması kapanmayı durdurursa pencere yeniden küçültülür.
      return this.inChunks(list, w => {
        if (w.isDisposed()) {
          return;
        }
        const hidden = !w.isVisible();
        if (hidden) {
          w.show();
        }
        w.close();
        if (hidden && !w.isDisposed() && w.isVisible()) {
          w.minimize();
        }
      });
    },

    minimize(wins) {
      return this.inChunks(this.__alive(wins).filter(w => w.isVisible() && !w.getUserData("ankamon.question")), w => {
        w.set({ showMinimize: true, allowMinimize: true });
        w.minimize();
      });
    },

    /** Küçültülmüşü geri açar (küçültülmeden önce büyütülmüşse yine büyütülmüş — bkz. ui.WindowDock). */
    restore(wins) {
      return this.inChunks(this.__alive(wins).filter(w => !w.isVisible()), w => this.__restoreOne(w));
    },

    __restoreOne(win) {
      if (win.isVisible()) {
        return;
      }
      if (ankamon.ui.desktop.Mode.isDesktop()) {
        ankamon.ui.desktop.WindowArea.restore(win);
        return;
      }
      win.restore();
      if (win.getUserData("ankamon.dock.maximized")) {
        win.maximize();
      }
    },

    /** Büyüt: yalnız büyütülebilen (allowMaximize) pencereler; küçültülmüşler önce açılır. */
    maximize(wins) {
      return this.inChunks(this.__alive(wins).filter(w => w.isAllowMaximize()), w => {
        if (!w.isVisible()) {
          w.restore();
        }
        w.maximize();
      });
    },

    /** Öne getirir (küçültülmüşse açar); listenin sonuncusu en önde ve etkin. */
    bringToFront(wins) {
      const list = this.__alive(wins);
      return this.inChunks(list, (w, i) => {
        this.__restoreOne(w);
        // Zaten etkin olan da yükseltilir: yoksa ondan önce yükseltilenler üstünde kalır, etkinlik de onlara geçerdi.
        w.getLayoutParent() && w.getLayoutParent().getWindowManager().bringToFront(w);
        if (i === list.length - 1) {
          w.setActive(true);
        }
      });
    },

    /** Yalnız bu pencereler görünür: ötekiler küçültülür, bunlar geri açılır. */
    async showOnly(wins) {
      const keep = new Set(this.__alive(wins));
      const others = ankamon.ui.winfleet.WinFleetTracker.list().filter(w => !keep.has(w));
      await this.minimize(others);
      return this.bringToFront([...keep]);
    },

    /**
     * Yerleştirilecek pencereler: görünenler; hiç görünen yoksa hepsi (küçültülmüşler açılır). Büyütülmüş pencere
     * normal boyuta alınır (yerleşim sol/üst koordinatla yapılır).
     */
    __arrangeable(wins) {
      const list = this.__alive(wins);
      const shown = list.filter(w => w.isVisible());
      return shown.length ? shown : list;
    },

    /** Pencereyi verilen yere ve boyuta koyar (bkz. __place). */
    place(win, left, top, width, height) {
      this.__place(win, left, top, width, height);
    },

    /** Döşenen pencere: masaüstünde yeri oranıyla saklanır, tarayıcı boyu değişince döşeme bozulmaz (ui.desktop.WindowArea). */
    __placeCell(win, a, left, top, width, height) {
      if (!ankamon.ui.desktop.Mode.isDesktop()) {
        this.__place(win, left, top, width, height);
        return;
      }
      this.__restoreOne(win);
      if (win.isMaximized()) {
        win.restore();
      }
      ankamon.ui.desktop.WindowArea.pin(win, [(left - a.left) / a.width, (top - a.top) / a.height, width / a.width, height / a.height]);
    },

    __place(win, left, top, width, height) {
      if (!win.isVisible()) {
        win.restore();
      }
      if (win.isMaximized()) {
        win.restore();
      }
      const props = {};
      if (width !== null) {
        props.width = Math.max(1, Math.round(width));
      }
      if (height !== null) {
        props.height = Math.max(1, Math.round(height));
      }
      // Pencerenin kendi en küçük boyutu hücreden büyükse (çok sayıda pencere döşenince) pencereler üst üste binmesin:
      // en küçük boyut hücreye geçici indirilir, özgün değer saklanır; pencere yeniden o boyuta ya da üstüne
      // yerleştirilince (basamakla, yan yana vb.) geri verilir.
      const saved = win.getUserData("winfleet.min");
      const orig = saved || [win.getMinWidth(), win.getMinHeight()];
      const fits = (props.width === undefined || orig[0] === null || props.width >= orig[0])
        && (props.height === undefined || orig[1] === null || props.height >= orig[1]);
      if (fits) {
        if (saved) {
          win.set({ minWidth: saved[0], minHeight: saved[1] });
          win.setUserData("winfleet.min", null);
        }
      } else {
        if (!saved) {
          win.setUserData("winfleet.min", orig);
        }
        if (props.width !== undefined && orig[0] !== null && props.width < orig[0]) {
          props.minWidth = props.width;
        }
        if (props.height !== undefined && orig[1] !== null && props.height < orig[1]) {
          props.minHeight = props.height;
        }
      }
      win.set(props);
      win.moveTo(Math.round(left), Math.round(top));
    },

    /** Döşe: alan oranına göre sütun/satır ızgarası, her pencere bir hücre. */
    tile(wins) {
      const list = this.__arrangeable(wins);
      const n = list.length;
      if (!n) {
        return Promise.resolve();
      }
      const a = ankamon.ui.winfleet.WinFleetTracker.workArea();
      // Masaüstünde pencereler bütün sayfaları taşır: dar sütun yerine 2×2, 3×2 (komisyon bulgusu 2026-12-30).
      const cols = Math.max(1, Math.ceil(Math.sqrt(ankamon.ui.desktop.Mode.isDesktop() ? n : n * a.width / Math.max(1, a.height))));
      const rows = Math.ceil(n / cols);
      const ch = a.height / rows;
      return this.inChunks(list, (w, i) => {
        const r = Math.floor(i / cols);
        // Son satırda eksik hücre kalırsa o satırın pencereleri genişler (boşluk kalmaz).
        const inRow = r === rows - 1 ? n - r * cols : cols;
        const width = a.width / inRow;
        this.__placeCell(w, a, a.left + (i % cols) * width, a.top + r * ch, width, ch);
      });
    },

    /** Yan yana: her pencere tam yükseklikte bir sütun. */
    sideBySide(wins) {
      const list = this.__arrangeable(wins);
      if (ankamon.ui.desktop.Mode.isDesktop() && list.length > 3) {
        return this.tile(list); // üçten çok pencerenin yan yana sütunları okunmaz
      }
      if (ankamon.ui.desktop.Mode.isDesktop()) {
        const left = w => (w.getBounds() || { left: 0 }).left;
        list.sort((x, y) => left(x) - left(y)); // elle kurulan sol/sağ yer değiştirmez
      }
      const a = ankamon.ui.winfleet.WinFleetTracker.workArea();
      const cw = a.width / Math.max(1, list.length);
      return this.inChunks(list, (w, i) => this.__placeCell(w, a, a.left + i * cw, a.top, cw, a.height));
    },

    /** Alt alta: her pencere tam genişlikte bir satır. */
    stacked(wins) {
      const list = this.__arrangeable(wins);
      const a = ankamon.ui.winfleet.WinFleetTracker.workArea();
      const rh = a.height / Math.max(1, list.length);
      return this.inChunks(list, (w, i) => this.__placeCell(w, a, a.left, a.top + i * rh, a.width, rh));
    },

    /**
     * Basamakla: pencereler kendi boyutlarında (en az 480×300 — döşemeden sonra küçük kalmasınlar —, en çok alanın
     * %70'i), her biri öncekinin sağ altına kayar; alanın dibine varınca yeni basamak dizisi biraz sağdan başlar. Sırası korunur, sonuncusu en önde.
     */
    cascade(wins) {
      const list = this.__arrangeable(wins);
      const a = ankamon.ui.winfleet.WinFleetTracker.workArea();
      const step = this.CASCADE_STEP;
      const maxW = Math.round(a.width * 0.7);
      const maxH = Math.round(a.height * 0.7);
      const perRun = Math.max(1, Math.floor((a.height - Math.min(maxH, 300)) / step));
      return this.inChunks(list, (w, i) => {
        const hint = w.getBounds() || w.getSizeHint();
        const page = !!w.getUserData("ankamon.page"); // masaüstünde döşenmiş sayfa penceresi küçük kalmasın
        const width = Math.min(Math.max(hint.width || 0, page ? maxW : 480), maxW);
        const height = Math.min(Math.max(hint.height || 0, page ? maxH : 300), maxH);
        const run = Math.floor(i / perRun);
        const k = i % perRun;
        let left = a.left + run * step * 3 + k * step;
        let top = a.top + k * step;
        left = left + width > a.left + a.width ? (left % Math.max(1, a.width - width)) : left;
        top = Math.min(top, a.top + Math.max(0, a.height - height));
        w.setUserData("ankamon.snap", null);
        this.__place(w, left, top, width, height);
        w.getLayoutParent() && w.getLayoutParent().getWindowManager().bringToFront(w);
      });
    },

    caption(win) {
      const caption = String(win.getCaption() || "Pencere");
      return caption.length > 70 ? caption.slice(0, 69) + "…" : caption;
    }
  }
});
