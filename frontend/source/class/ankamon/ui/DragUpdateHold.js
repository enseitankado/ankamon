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
 * Pencere sürüklenirken veri güncellemeleri bekler (kullanıcı isteği 2026-12-30: canlı veri akan pencere boyutlandırılırken
 * takılıyordu) — bütün pencerelerde, sayfalarda ve eklentilerde kendiliğinden.
 *
 * Tarayıcı tek iş parçacıklıdır: saniyede bir gelen liste ya da akış ekrana yazılırken fare hareketi işlenemez, pencere o süre
 * yerinde sayar (Trafik sekmesinde güçlü bilgisayarda 80 ms, zayıfta 300 ms). Kullanıcı bir pencereyi kenarından ya da başlığından,
 * bir bölmeyi çizgisinden tuttuğu sürece:
 *   - okunan yanıtlar (io.Api.get) isteyene verilmez: istek gider, yanıtı işleyen kod bırakınca çalışır;
 *   - tabloların gövdesi yeniden çizilmez (ui.table.RowDiffPatch), bırakınca son hâliyle bir kez çizilir;
 *   - WebSocket'le akan veri run() ile bekletilir (ör. ui.taskmgr.Connection).
 * Bırakınca pencere yeni ölçüsünü alır, bekleyenler geldikleri sırayla kare başına bir tane işlenir (hepsi birden yeni bir takılma
 * yapmasın). Hatalar ve değiştiren istekler (POST …) hiç bekletilmez.
 */
qx.Class.define("ankamon.ui.DragUpdateHold", {
  type: "static",

  statics: {
    __installed: false,
    __active: false,
    /** Bekleyen işler, geliş sırasıyla: {key, fn} */
    __queue: [],
    __draining: false,

    /** Uygulama açılışında bir kez çağrılır (bkz. Application.main). */
    install() {
      if (this.__installed) {
        return;
      }
      this.__installed = true;
      const self = this;
      const dragging = state => state === "resize" || state === "move";
      const win = qx.ui.window.Window.prototype;
      const { addState, removeState } = win;
      win.addState = function(state) {
        addState.call(this, state);
        if (dragging(state)) {
          self.__active = true;
        }
      };
      win.removeState = function(state) {
        removeState.call(this, state);
        if (dragging(state)) {
          self.__end();
        }
      };
      const split = qx.ui.splitpane.Pane.prototype;
      const down = split._onPointerDown;
      split._onPointerDown = function(e) {
        down.call(this, e);
        if (this._isActiveDragSession()) {
          self.__active = true;
        }
      };
      // Pencere sürüklenirken kapanırsa ya da bırakma kaçarsa (düğme tarayıcının dışında bırakıldı) durum hiç kaldırılmaz: güncellemeler
      // asılı kalmasın diye bırakma ayrıca izlenir.
      ["pointerup", "pointercancel"].forEach(type => window.addEventListener(type, () => this.__end(), true));
      // Yakalama değil: basışta odağı bırakan alanın "blur"u da pencereye uğrar, güncellemeler daha sürükleme başlarken açılırdı.
      window.addEventListener("blur", () => this.__end());
      window.addEventListener("pointermove", e => !e.buttons && this.__end(), true);
    },

    /** Bir pencere ya da bölme çizgisi şu an sürükleniyor mu. */
    isActive() {
      return this.__active;
    },

    /**
     * İşi hemen, sürükleme sürüyorsa bırakınca yapar. Bekleyen varken gelen yeni iş de sıraya girer (veri sırası bozulmaz).
     * @param fn {Function}
     * @param key {Object?} verilirse aynı anahtarlı bekleyen iş yenisiyle değişir (yalnız son hâl uygulanır)
     */
    run(fn, key) {
      if (!this.__active && !this.__queue.length) {
        fn();
        return;
      }
      const same = key && this.__queue.find(job => job.key === key);
      if (same) {
        same.fn = fn;
      } else {
        this.__queue.push({ key, fn });
      }
    },

    /** Söz çözülünce değerini, sürükleme sürüyorsa bırakınca verir; hatası beklemez. */
    settle(promise) {
      return promise.then(value => this.__active || this.__queue.length ? new Promise(resolve => this.run(() => resolve(value))) : value);
    },

    __end() {
      if (this.__active) {
        this.__active = false;
        this.__drain();
      }
    },

    /** Kare başına bir iş: önce pencere yeni ölçüsüyle çizilir. Görünmeyen sekmede kare gelmez, orada beklenmez. */
    __drain() {
      if (this.__draining) {
        return;
      }
      this.__draining = true;
      const next = () => document.hidden ? setTimeout(step, 0) : requestAnimationFrame(() => setTimeout(step, 0));
      const step = () => {
        const job = this.__active ? null : this.__queue.shift();
        if (!job) {
          this.__draining = false; // bitti ya da yeni sürükleme başladı (bırakınca kaldığı yerden)
          return;
        }
        next();
        job.fn();
      };
      next();
    }
  }
});
