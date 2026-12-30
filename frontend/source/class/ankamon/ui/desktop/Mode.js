/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Görünüm modu (kullanıcı isteği 2026-12-29): «Standart (varsayılan)» — solda menü, sağda sayfa — ya da «Desktop (masaüstü)» — simgeler,
 * pencereler, görev çubuğu, Başlat menüsü. Mod temadan ayrıdır: hangi tema seçilirse seçilsin geçerli kalır; kullanıcının hesabında saklanır
 * (users.ui_prefs["ui.mode"]). Oturum açılırken bir kez okunur (Application.__start), değişince sayfa yeniden yüklenir.
 */
qx.Class.define("ankamon.ui.desktop.Mode", {
  type: "static",

  statics: {
    KEY: "ui.mode",
    /** Desktop'u en az bir kez kullanmış kişi: Standart'ın kullanıcı menüsünde geçiş maddesi yalnız onda görünür. */
    USED_KEY: "desktop.used",

    MODES: [
      ["standard", "Standart (varsayılan)", "Menü solda durur, seçilen sayfa sağda tek başına açılır."],
      ["desktop", "Desktop (masaüstü)", "Sayfalar pencerelerde açılır: masaüstü simgeleri, görev çubuğu ve Başlat menüsü."]
    ],

    __on: false,

    /** Oturum açıldı: kullanıcının modu geçerli olur (arayüz kurulmadan önce). */
    start(user) {
      this.__on = this.of(user) === "desktop";
    },

    /** Oturum kapandı (giriş ekranı). */
    stop() {
      this.__on = false;
    },

    isDesktop() {
      return this.__on;
    },

    of(user) {
      return (user.ui_prefs || {})[this.KEY] === "desktop" ? "desktop" : "standard";
    },

    /** Görev çubuğunun yüksekliği (px); dokunmatik temada parmakla basılacak kadar. */
    barHeight() {
      return ankamon.theme.Registry.isTouch() ? 48 : 40;
    },

    /**
     * Modu değiştirir ve sayfayı yeniden yükler. Açık terminal ya da kaydedilmemiş form varsa önce sorulur.
     * @param page {String?} yeniden yüklenince açılacak sayfa (yoksa en son açık olan)
     * @param back {String?} geri dönüş yolu; verilirse canlı iş olmasa da sorulur ve soruda yazar
     * @return {Promise<Boolean>} false: vazgeçildi ya da kaydedilemedi
     */
    async change(user, mode, page, back) {
      const question = (mode === "desktop" ? "Masaüstü görünümüne geçilsin mi?" : "Standart görünüme geçilsin mi?") + (back ? `<br><br>${back}` : "");
      if (!await (back && !this.liveText() ? ankamon.ui.Dialog.confirm(question, "Geç") : this.confirmLeave(question, "Geç"))) {
        return false;
      }
      try {
        await ankamon.io.Api.put("/auth/prefs", { key: this.KEY, value: mode === "desktop" ? "desktop" : null });
        if (mode === "desktop") {
          await ankamon.io.Api.put("/auth/prefs", { key: this.USED_KEY, value: true });
        }
      } catch (e) {
        ankamon.ui.Dialog.error(e);
        return false;
      }
      this.reload(page);
      return true;
    },

    /** Programın kendi başlattığı yeniden yükleme: tarayıcının «sayfadan ayrılınsın mı» sorusu çıkmaz (bkz. ui.desktop.Session). */
    reload(page) {
      if (page) {
        try {
          sessionStorage.setItem(ankamon.ui.Shell.REOPEN_KEY, page);
        } catch (e) {
          // sessionStorage yoksa ilk sayfa açılır
        }
      }
      this.leaving = true;
      window.location.reload();
    },

    /** Sayfa programın kendi isteğiyle yenileniyor. */
    leaving: false,

    /** Kapanacak canlı işler: {terminal, screen, form} sayıları (küçültülmüş pencereler dahil). */
    liveWork() {
      const count = { terminal: 0, screen: 0, form: 0 };
      ankamon.ui.winfleet.WinFleetTracker.list().forEach(win => {
        const live = win.getUserData("ankamon.live");
        if (live in count) {
          count[live]++;
        } else if (ankamon.ui.WindowEscClose.isDirty(win)) {
          count.form++;
        }
      });
      return count;
    },

    /** «2 terminal ve 1 kaydedilmemiş form»; canlı iş yoksa boş. */
    liveText() {
      const { terminal, screen, form } = this.liveWork();
      const parts = [terminal && `${terminal} terminal`, screen && `${screen} uzak ekran`, form && `${form} kaydedilmemiş form`].filter(Boolean);
      return parts.length > 1 ? parts.slice(0, -1).join(", ") + " ve " + parts[parts.length - 1] : parts[0] || "";
    },

    /**
     * Cihazı kapatan ya da yeniden başlatan işin sorusu: hangi grubun hangi cihazı. Grup, öndeki sayfa penceresinden okunur.
     * @param rest {String} sorunun devamı («kapatılsın mı?»)
     */
    deviceQuestion(devices, rest) {
      const esc = qx.bom.String.escape;
      const names = devices.map(d => esc(d.label || d.hostname || d.ip || "#" + d.id));
      const win = qx.core.Init.getApplication().getRoot().getActiveWindow();
      const group = win && !win.isDisposed() && win.getUserData("ankamon.page") === "devices" ? `<b>${esc(win.getCaption())}</b>: ` : "";
      if (names.length === 1) {
        return `${group}<b>${names[0]}</b> ${rest}`;
      }
      const more = names.length - 5;
      return `${group}<b>${names.length} cihaz</b> ${rest}<br><br>${names.slice(0, 5).join(", ")}${more > 0 ? ` ve ${more} cihaz daha` : ""}`;
    },

    /** Canlı iş varsa sayısıyla sorar. @return {Promise<Boolean>} devam edilsin mi */
    async confirmLeave(question, yes) {
      const text = this.liveText();
      return !text || ankamon.ui.Dialog.confirm(`${question}<br><br><b>${text}</b> kapanacak. Cihazlarda çalışan toplu komutlar sürer.`, yes);
    }
  }
});
