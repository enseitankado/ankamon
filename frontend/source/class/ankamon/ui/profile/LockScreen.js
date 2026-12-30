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
 * Oturum kilit ekranı (kullanıcı isteği 2026-11-27): bütün arayüzü (pencereler ve içlerindeki ekran/terminal çerçeveleri dahil)
 * opak bir katmanla örter ve kullanıcının parolasını ister. Asıl güvenlik sunucudadır (Core\SessionLock — kilitliyken bütün API
 * ve vekil uçları reddedilir, açık WebSocket'ler kesilir); bu katman yalnız görünüm ve klavye/fare yalıtımıdır.
 *
 * Görünüm etkin temadan gelir (kullanıcı isteği 2026-12-20): renkler temanın adlandırılmış renkleri, kart temalarında çerçeve,
 * köşe, gölge ve zemin menü/içerik kartıyla aynı (theme.Registry.card), asıl düğme temanın vurgu renginde — bkz. __dress.
 *
 * Olaylar: "unlocked" (kilit kalktı — burada ya da başka sekmede), "closed" (oturum kapandı: çıkış ya da çok sayıda hatalı
 * parola; veri {revoked, message} ya da null).
 */
qx.Class.define("ankamon.ui.profile.LockScreen", {
  extend: qx.ui.container.Composite,

  events: {
    unlocked: "qx.event.type.Event",
    closed: "qx.event.type.Data"
  },

  construct() {
    super(new qx.ui.layout.Canvas());
    // Pencerelerin (WindowManager ~1e5), menülerin ve ipuçlarının üstünde.
    this.set({ backgroundColor: "app-background", zIndex: 30000000 });

    const card = new qx.ui.container.Composite(new qx.ui.layout.VBox(12)).set({
      width: 370, allowGrowX: false, allowGrowY: false, padding: 28, backgroundColor: "surface"
    });
    card.getContentElement().addClass("ank-lock-card");
    card.add(new qx.ui.basic.Label(ankamon.ui.Logo.svg(52)).set({ rich: true, textColor: "text", alignX: "center" }));
    this.__title = new qx.ui.basic.Label("").set({ rich: true, alignX: "center", textColor: "text" });
    card.add(this.__title);
    this.__reason = new qx.ui.basic.Label("").set({ rich: true, wrap: true, allowGrowX: true, textColor: "app-muted" });
    card.add(this.__reason);
    this.__password = new qx.ui.form.PasswordField().set({ placeholder: "Parola" });
    this.__password.getContentElement().setAttribute("autocomplete", "current-password");
    card.add(this.__password);
    this.__message = new qx.ui.basic.Label("").set({ textColor: "error", rich: true, wrap: true, visibility: "excluded" });
    card.add(this.__message);
    // Hatalı parola beklemesi (kullanıcı isteği 2026-12-07; giriş ekranıyla aynı sayaç — bkz. ui.PasswordRetryWait): süre dolana kadar
    // Kilidi aç kapalı ve kalan süre saniye saniye yazar; sayfa yenilenirse süre sunucunun kilit bilgisinden (retry_after) gelir.
    this.__waitLine = new qx.ui.basic.Label("").set({ rich: true, wrap: true, visibility: "excluded", textColor: "app-muted" });
    card.add(this.__waitLine);
    this.__unlockButton = new qx.ui.form.Button("Kilidi aç");
    this.__unlockButton.getContentElement().addClass("ank-lock-main");
    card.add(this.__unlockButton);
    this.__wait = new ankamon.ui.PasswordRetryWait(left => {
      const clock = ankamon.ui.PasswordRetryWait.clock(left);
      this.__unlockButton.set({ enabled: false, label: `Bekleyin (${clock})` });
      this.__waitLine.setValue(`Çok sayıda hatalı deneme yapıldı. Güvenlik için yeniden denemeden önce <b>${clock}</b> bekleyin ` +
        "(her yeni hatalı denemede bekleme süresi iki katına çıkar).");
      this.__waitLine.show();
    }, () => {
      this.__unlockButton.set({ enabled: true, label: "Kilidi aç" });
      this.__waitLine.setValue("Bekleme süresi doldu — yeniden deneyebilirsiniz.");
    });
    const logout = new qx.ui.form.Button("Çıkış yap (başka kullanıcıyla gir)");
    card.add(logout);
    // İstemci ekleme (kullanıcı isteği 2026-12-01; giriş ekranındakiyle aynı): oturum kilidini açmaz. Yalnız elle kilitlemede
    // görünür; zaman aşımı kilidinde gizlidir (kullanıcı isteği 2026-12-25, bkz. open).
    const enroll = this.__enrollButton = new qx.ui.form.Button("İstemci ekle…").set({
      toolTipText: "Yeni bir bilgisayarı Ankamon'a katmak için kurulum komutu verir (istemci ekleme yetkisi olan bir kullanıcının parolası sorulur)"
    });
    enroll.addListener("execute", () => ankamon.ui.devices.EnrollLoginDialog.open(this.__desktop));
    card.add(enroll);
    const center = new qx.ui.container.Composite(new qx.ui.layout.HBox().set({ alignX: "center", alignY: "middle" }));
    center.add(card);
    center.getContentElement().addClass("ank-page"); // degradeli temada zemin de degrade; altında app-background opak kalır (theme.AnkamonSet stage.page)
    this.add(center, { edge: 0 });
    // Kilit ekranının pencereleri kendi masaüstünde: uygulamanın pencereleri katmanın altında kalır, klavye yalıtımı bozulmaz.
    this.__desktop = new qx.ui.window.Desktop(new qx.ui.window.Manager());
    this.__desktop.setZIndex(20);
    const toggle = () => {
      const open = this.openWindows().length > 0;
      this.__desktop.setVisibility(open ? "visible" : "excluded");
    };
    this.__desktop.addListener("windowAdded", e => {
      this.__desktop.show();
      e.getData().addListener("changeVisibility", () => qx.event.Timer.once(toggle, this, 0));
    });
    this.__desktop.addListener("windowRemoved", () => qx.event.Timer.once(toggle, this, 0));
    this.__desktop.exclude();
    this.add(this.__desktop, { edge: 0 });

    this.__unlockButton.addListener("execute", this.__submit, this);
    this.__password.addListener("keypress", e => {
      if (e.getKeyIdentifier() === "Enter") {
        this.__submit();
      }
    });
    logout.addListener("execute", async () => {
      await ankamon.io.Api.post("/auth/logout").catch(() => null);
      this.fireDataEvent("closed", null);
    });
    this.addListener("appear", () => this.__password.focus());

    // Başka sekmede kilit açıldıysa (aynı oturum çerezi) ya da oturum kapandıysa burada da anlaşılır.
    this.__timer = new qx.event.Timer(5000);
    this.__timer.addListener("interval", this.__poll, this);

    // Klavye yalıtımı: katman açıkken arkadaki bileşenlere (ESC ile pencere kapatma dahil) tuş gitmez.
    this.__keyGuard = e => {
      const el = this.getContentElement().getDomElement();
      if (this.isVisible() && el && !el.contains(e.target)) {
        e.stopPropagation();
        e.preventDefault();
        this.__password.focus();
      }
    };
  },

  destruct() {
    this._disposeObjects("__timer", "__wait");
    window.removeEventListener("keydown", this.__keyGuard, true);
  },

  statics: {
    /** Zaman aşımıyla kendiliğinden kilitlenme (Core\SessionLock nedenleri). */
    AUTO_REASONS: ["idle", "idle_server"],

    REASON_TEXT: {
      manual: "Oturum kilitlendi.",
      idle: "Arayüz bir süre kullanılmadığı için oturum kilitlendi (ekran zaman aşımı).",
      idle_server: "Arayüz bir süre kullanılmadığı için oturum sunucu tarafından kilitlendi (ekran zaman aşımı).",
      // Bir yönetici bu oturumu uzaktan kilitledi (SessionLock::lockUserSessions, kullanıcı isteği 2026-12-25).
      admin: "Oturumunuz bir yönetici tarafından kilitlendi."
    }
  },

  members: {
    __title: null,
    __reason: null,
    __password: null,
    __message: null,
    __waitLine: null,
    __wait: null,
    __unlockButton: null,
    __enrollButton: null,
    __timer: null,
    __keyGuard: null,
    __desktop: null,

    /** Kilit ekranında açık pencereler (İstemci ekle). */
    openWindows() {
      return this.__desktop.getWindows().filter(w => !w.isDisposed() && w.isVisible());
    },

    /** ESC'nin kapatacağı pencerelerin sahibi (ui.WindowEscClose). */
    getDesktop() {
      return this.__desktop;
    },

    __busy: false,

    /**
     * Kartı ve asıl düğmeyi etkin temaya göre giydirir. Her açılışta yeniden: tema, ekran oluşturulduktan sonra değişmiş olabilir.
     * Adlandırılmış renkler (zemin, yüzey, yazı) tema değişince kendiliğinden güncellenir; burada yalnız CSS ile verilenler var.
     */
    __dress() {
      const color = name => qx.theme.manager.Color.getInstance().resolve(name);
      const c = ankamon.theme.Registry.card() ||
        { rad: "10px", bd: color("app-border"), sh: "0 8px 30px rgba(0,0,0,.18)", bg: color("surface"), gradient: false };
      const main = color("primary");
      let css = `.ank-lock-card{border-radius:${c.rad}!important;box-shadow:${c.sh};background:${c.bg}!important;outline:1px solid ${c.bd};outline-offset:-1px}`;
      // Vurgu rengi tanımlamayan temalarda (qooxdoo'nun hazır temaları) düğme temanın kendi görünümünde kalır.
      if (main !== "primary") {
        const rgb = qx.util.ColorUtil.stringToRgb(main);
        // Vurgu rengi açıksa düğme yazısı koyu (ör. koyu temaların açık mavisi): okunurluk.
        const ink = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) > 130 ? "#111111" : "#ffffff";
        const on = ".ank-lock-main:not([aria-disabled=true])";
        css += `${on}{background:${main}!important;border-color:${main}!important}${on} *{color:${ink}!important}${on}:hover{filter:brightness(1.08)}`;
      }
      if (c.gradient) {
        // Fluent her kapsayıcıya yüzey rengini basar: degrade kartta bu katmanlar saydamlaşır (bkz. ui.TazeNav.dressStage).
        const s = qx.util.ColorUtil.stringToRgb(c.surface).join(", ");
        css += [`rgb(${s})`, c.surface.toLowerCase(), c.surface.toUpperCase()]
          .map(v => `.ank-lock-card [style*="${v}"]:not([class*=button]):not([class*=textfield])`).join(",") + "{background-color:transparent!important}";
      }
      let style = document.getElementById("ankamon-lock-css");
      if (!style) {
        style = document.createElement("style");
        style.id = "ankamon-lock-css";
        document.head.appendChild(style);
      }
      style.textContent = css;
    },

    /** @param info {Map} {username, full_name, reason, failures_left} — sunucunun kilit bilgisi */
    open(info) {
      this.__dress();
      info = info || {};
      const esc = qx.bom.String.escape;
      // Zaman aşımı kilidinde (kullanıcı isteği 2026-12-25) yalnız parola sorulur: kullanıcı adı ve «İstemci ekle» gösterilmez.
      const auto = ankamon.ui.profile.LockScreen.AUTO_REASONS.includes(info.reason);
      this.__enrollButton.setVisibility(auto ? "excluded" : "visible");
      const name = auto ? "" : info.full_name || info.username || "";
      this.__title.setValue(`<div style="font-size:17px;font-weight:600;text-align:center">🔒 Oturum kilitli</div>` +
        (name ? `<div style="text-align:center;opacity:.8;margin-top:4px">${esc(name)}` +
          (info.username && info.full_name ? ` <span style="opacity:.7">(${esc(info.username)})</span>` : "") + "</div>" : ""));
      this.__reason.setValue(esc(ankamon.ui.profile.LockScreen.REASON_TEXT[info.reason] || "Oturum kilitlendi.") +
        " Devam etmek için parolanızı girin.");
      this.__showMessage(info.failures_left !== undefined && info.failures_left < 5
        ? `Kalan deneme: ${info.failures_left}` : null);
      this.__password.setValue("");
      // Sunucuda süren hatalı parola beklemesi (sayfa yenilendiyse ya da başka sekmede denendiyse) burada da geri sayılır.
      this.__waitLine.exclude();
      if (info.retry_after > 0) {
        this.__wait.start(info.retry_after);
      } else if (this.__wait.isWaiting()) {
        this.__wait.stop();
        this.__unlockButton.set({ enabled: true, label: "Kilidi aç" });
      }
      ankamon.io.Api.setClientLocked(true);
      const root = qx.core.Init.getApplication().getRoot();
      if (this.getLayoutParent() !== root) {
        // Masaüstünde kökün alt dolgusunda görev çubuğu durur: kilit onu da örter.
        const M = ankamon.ui.desktop.Mode;
        root.add(this, { left: 0, top: 0, right: 0, bottom: M.isDesktop() ? -M.barHeight() : 0 });
      }
      this.show();
      window.addEventListener("keydown", this.__keyGuard, true);
      this.__timer.start();
      qx.event.Timer.once(() => this.__password.focus(), this, 50);
    },

    /** Katmanı kaldırır (olay yayınlamaz). */
    dismiss() {
      this.__desktop.getWindows().slice().forEach(w => w.close());
      this.__timer.stop();
      this.__wait.stop();
      this.__unlockButton.set({ enabled: true, label: "Kilidi aç" });
      this.__waitLine.exclude();
      window.removeEventListener("keydown", this.__keyGuard, true);
      ankamon.io.Api.setClientLocked(false);
      const parent = this.getLayoutParent();
      if (parent) {
        parent.remove(this);
      }
    },

    __showMessage(text) {
      this.__message.setValue(text ? qx.bom.String.escape(text) : "");
      this.__message.setVisibility(text ? "visible" : "excluded");
    },

    async __submit() {
      if (this.__busy || this.__wait.isWaiting()) {
        return; // bekleme sürüyor: sunucu zaten reddederdi
      }
      const password = this.__password.getValue() || "";
      if (!password) {
        this.__showMessage("Parolanızı girin.");
        return;
      }
      this.__busy = true;
      this.__unlockButton.setEnabled(false);
      this.__waitLine.exclude();
      try {
        await ankamon.io.Api.post("/auth/unlock", { password });
        ankamon.io.UserActivity.touch();
        this.__wait.stop();
        this.__unlockButton.set({ label: "Kilidi aç" });
        this.dismiss();
        this.fireEvent("unlocked");
      } catch (e) {
        this.__password.setValue("");
        if (e.status === 401) {
          this.fireDataEvent("closed", e.revoked ? { revoked: true, message: e.message } : null);
        } else {
          const wait = ankamon.ui.PasswordRetryWait.seconds(e);
          const left = e.data && e.data.failures_left;
          // Süre ayrı satırda geri sayılır; iletinin süre cümlesi yinelenmesin.
          this.__showMessage(wait ? (e.status === 429 ? "Parola denenmedi." : "Parola hatalı.") +
            (left !== undefined ? ` Kalan deneme: ${left} — sonra güvenlik için oturum kapatılır.` : "")
            : e.message || String(e));
          if (wait) {
            this.__wait.start(wait);
          }
        }
      } finally {
        this.__busy = false;
        this.__unlockButton.setEnabled(!this.__wait.isWaiting());
        if (this.isVisible() && !this.openWindows().length) {
          this.__password.focus();
        }
      }
    },

    async __poll() {
      try {
        const state = await ankamon.io.Api.get("/auth/lock");
        if (state && !state.locked) {
          // Kilit başka yerde açıldı: sayaç sıfırlanmazsa bu sekme birkaç saniye sonra yeniden kilitliyordu.
          ankamon.io.UserActivity.touch();
          this.dismiss();
          this.fireEvent("unlocked");
        }
      } catch (e) {
        if (e.status === 401) {
          this.fireDataEvent("closed", e.revoked ? { revoked: true, message: e.message } : null);
        }
      }
    }
  }
});
