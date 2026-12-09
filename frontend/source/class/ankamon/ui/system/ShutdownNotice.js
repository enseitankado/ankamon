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
 * Kontrollü kapatma duyurusu (Sistem ▸ Kapat — kullanıcı isteği 2026-12-09). Alt çubuk /system/stats'ın "shutdown" alanını
 * her saniye take()'e verir (bkz. ui.StatusBar.__pollStats, backend Core\Shutdown::notice):
 * - kapatmayı başlatan oturumda (mine) ilerleme penceresi açılır (ui.system.ShutdownProgress);
 * - öteki açık oturumlarda geri sayımlı uyarı penceresi: kim kapatıyor, neden, kalan süre. Süre dolunca sunucu oturumu
 *   kapatır, sonraki istek 401 alır ve giriş ekranı nedeni söyler (Auth::revokedNotice «shutdown»).
 * Uyarı kapatılırsa son REMIND_SECONDS'ta bir kez daha açılır; kapatmadan vazgeçilirse bunu söyleyip kendiliğinden kapanır.
 */
qx.Class.define("ankamon.ui.system.ShutdownNotice", {
  type: "static",

  statics: {
    REMIND_SECONDS: 30,

    __win: null,
    __text: null,
    __clock: null,
    __timer: null,
    __notice: null,
    __at: 0,
    __shownId: null,
    __closedId: null,
    __remindedId: null,

    /** @param n {Map|null} sunucunun duyurusu {id, phase, seconds_left, by, reason, message, cancellable, mine} */
    take(n) {
      if (!n) {
        this.__notice = null;
        this.__close();
        return;
      }
      if (n.mine) {
        ankamon.ui.system.ShutdownProgress.autoOpen(n.id);
        return;
      }
      this.__notice = n;
      this.__at = Date.now();
      if (["failed", "cancelled"].includes(n.phase)) {
        if (this.__win && this.__shownId === n.id) {
          this.__render();
          qx.event.Timer.once(() => this.__close(), this, 10000);
        }
        return;
      }
      const left = this.__left();
      const remind = left !== null && left <= this.REMIND_SECONDS && this.__remindedId !== n.id;
      if (!this.__win && (this.__closedId !== n.id || remind)) {
        if (remind && this.__closedId === n.id) {
          this.__remindedId = n.id;
        }
        this.__open();
      }
      this.__render();
    },

    /** Sunucunun söylediği kalan süre, son duyurudan bu yana geçenle (sn; geri sayım yoksa null). */
    __left() {
      const n = this.__notice;
      if (!n || n.seconds_left === null || n.seconds_left === undefined) {
        return null;
      }
      return Math.max(0, n.seconds_left - (Date.now() - this.__at) / 1000);
    },

    __open() {
      const D = ankamon.ui.Dialog;
      const win = D.window("Ankamon kapatılıyor", 460);
      win.set({ modal: true, showMinimize: false });
      this.__clock = new qx.ui.basic.Label("").set({ rich: true, alignX: "center", allowGrowX: true, textAlign: "center" });
      this.__text = new qx.ui.basic.Label("").set({ rich: true, wrap: true, allowGrowX: true });
      win.add(this.__clock);
      win.add(this.__text);
      const ok = new qx.ui.form.Button("Tamam");
      ok.addListener("execute", () => win.close());
      D.buttons(win, [ok]);
      win.addListener("close", () => {
        if (this.__notice) {
          this.__closedId = this.__notice.id;
        }
        if (this.__timer) {
          this.__timer.stop();
          this.__timer.dispose();
          this.__timer = null;
        }
        this.__win = null;
      });
      this.__win = win;
      this.__shownId = this.__notice.id;
      // Sunucu saniyede bir yeni değer verir; arada da akıcı saysın.
      this.__timer = new qx.event.Timer(250);
      this.__timer.addListener("interval", () => this.__render());
      this.__timer.start();
      win.open();
    },

    __close() {
      if (this.__win) {
        const n = this.__notice;
        this.__win.close();
        this.__closedId = n ? n.id : this.__closedId;
      }
    },

    __render() {
      const n = this.__notice;
      if (!this.__win || !n) {
        return;
      }
      const esc = qx.bom.String.escape;
      if (["failed", "cancelled"].includes(n.phase)) {
        this.__win.setCaption("Kapatmadan vazgeçildi");
        this.__clock.setValue('<span style="font-size:22px;color:#1e8e3e">✓</span>');
        this.__text.setValue("Ankamon'un kapatılmasından vazgeçildi; çalışmaya devam edebilirsiniz.");
        return;
      }
      const left = this.__left();
      const who = n.by ? `<b>${esc(n.by)}</b>` : "Bir yönetici";
      const reason = n.reason ? `<br>Neden: <b>${esc(n.reason)}</b>` : "";
      if (left !== null && left > 0) {
        const s = Math.ceil(left);
        const mmss = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
        this.__clock.setValue(`<span style="font-size:30px;font-weight:bold;letter-spacing:1px">${mmss}</span>`);
        this.__text.setValue(`${who} Ankamon'u kapatıyor.${reason}<br><br>Süre dolunca oturumunuz kapatılacak: ` +
          "kaydedilmemiş işlerinizi (açık formlar, düzenlemeler) şimdi kaydedin. Ankamon yeniden açıldığında giriş yapabilirsiniz.");
      } else {
        this.__clock.setValue(ankamon.ui.JobSpinner.html("#1a73e8"));
        this.__text.setValue(`${who} Ankamon'u kapatıyor.${reason}<br><br>Süre doldu; oturumunuz kapatılıyor…`);
      }
    }
  }
});
