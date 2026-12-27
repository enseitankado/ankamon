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
 * Aynı kaydın penceresi bir tane açılır (kullanıcı isteği 2026-12-27: araç çubuğundaki «Demirbaş» ve sağ menüdeki «Cihaz ayrıntıları»
 * her basışta aynı pencereden bir tane daha açıyordu): pencere açıksa öne gelir, küçültülmüşse geri açılır (ui.winfleet.WinFleetOps).
 * Pencere sunucudan veri beklerken ikinci basış da yenisini başlatmaz.
 */
qx.Class.define("ankamon.ui.SingleWindow", {
  type: "static",

  statics: {
    /** anahtar → açık pencere */
    __windows: new Map(),
    /** anahtar → açılmakta olan pencere (Promise) */
    __opening: new Map(),

    /** Bu anahtarın penceresi açıksa öne getirir. @return {qx.ui.window.Window|null} */
    front(key) {
      const win = this.__windows.get(key);
      if (!win || win.isDisposed()) {
        return null;
      }
      ankamon.ui.winfleet.WinFleetOps.bringToFront([win]);
      return win;
    },

    /**
     * Pencereyi açar ya da açık olanı öne getirir.
     * @param key {String|null} kaydın anahtarı ("device:12"); null: her çağrıda yeni pencere
     * @param create {Function} () → pencere (ya da Promise'i); açılamadıysa null
     * @return {Promise<qx.ui.window.Window|null>}
     */
    open(key, create) {
      if (key === null) {
        return Promise.resolve(create());
      }
      const open = this.front(key);
      if (open) {
        return Promise.resolve(open);
      }
      if (!this.__opening.has(key)) {
        this.__opening.set(key, Promise.resolve(create()).then(win => {
          if (win) {
            this.__windows.set(key, win);
            win.addListener("close", () => this.__windows.get(key) === win && this.__windows.delete(key));
          }
          return win || null;
        }).finally(() => this.__opening.delete(key)));
      }
      return this.__opening.get(key);
    }
  }
});
