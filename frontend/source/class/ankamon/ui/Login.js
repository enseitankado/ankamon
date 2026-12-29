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

/** Giriş ekranı. Başarılı girişte "login" olayı yayınlar. */
qx.Class.define("ankamon.ui.Login", {
  extend: qx.ui.container.Composite,

  events: {
    login: "qx.event.type.Event"
  },

  construct() {
    super(new qx.ui.layout.HBox(20).set({ alignX: "center", alignY: "middle" }));
    this.setBackgroundColor("app-background");
    this.getContentElement().addClass("ank-page"); // degradeli temada zemin de degrade (theme.AnkamonSet stage.page)

    const card = new qx.ui.container.Composite(new qx.ui.layout.VBox(12)).set({
      width: 370,
      allowGrowX: false,
      allowGrowY: false,
      padding: 28,
      backgroundColor: "surface",
      decorator: new qx.ui.decoration.Decorator().set({ radius: 10, width: 1, color: "app-border" })
    });

    card.add(new qx.ui.basic.Label(ankamon.ui.Logo.revealSvg(60)).set({ rich: true, textColor: "text", alignX: "center" }));
    card.add(new qx.ui.basic.Label(ankamon.ui.Login.SLOGAN).set({ textColor: "app-muted", alignX: "center" }));
    // Oturum açmadan görülen durum şeridi: çevrim içi / çevrim dışı yönetilebilir cihaz (ipucunda yönetilemeyenlerle
    // birlikte toplam) ve son otomatik taramalarda
    // acil sorunlu cihaz sayısı (yalnız sayılar — bkz. backend LoginStatusApi).
    this.__status = new qx.ui.basic.Label("").set({
      rich: true, wrap: true, allowGrowX: true, visibility: "excluded", textColor: "text", marginBottom: 6
    });
    card.add(this.__status);

    // Yönetici oturumu kapattıysa nedeni (bkz. setNotice): kartın üstünde, girişten önce okunur.
    this.__notice = new qx.ui.basic.Label("").set({
      rich: true, wrap: true, allowGrowX: true, visibility: "excluded", padding: [10, 12],
      backgroundColor: "#fff4e5", textColor: "#7a4100",
      decorator: new qx.ui.decoration.Decorator().set({ radius: 6, width: 1, color: "#f0b35b" })
    });
    card.add(this.__notice);

    this.__username = new qx.ui.form.TextField().set({ placeholder: "Kullanıcı adı" });
    this.__password = new qx.ui.form.PasswordField().set({ placeholder: "Parola" });
    this.__message = new qx.ui.basic.Label("").set({ textColor: "error", rich: true, wrap: true, visibility: "excluded" });
    this.__waitLine = new qx.ui.basic.Label("").set({ rich: true, wrap: true, visibility: "excluded", textColor: "app-muted" });
    this.__button = new qx.ui.form.Button("Giriş yap");

    card.add(this.__username);
    card.add(this.__password);
    card.add(this.__message);
    card.add(this.__waitLine);
    card.add(this.__button);
    // Oturum açmadan istemci ekleme (kullanıcı isteği 2026-12-01, 2026-12-25): ankamon parolasıyla ya da — ankamon dışında yetkili kullanıcı
    // varsa — istemci ekleme yetkisi olan kullanıcının adı ve parolasıyla (bkz. ui.devices.EnrollLoginDialog).
    const enroll = new qx.ui.form.Button("İstemci ekle…").set({
      toolTipText: "Yeni bir bilgisayarı Ankamon'a katmak için kurulum komutu verir (istemci ekleme yetkisi olan bir kullanıcının parolası sorulur)"
    });
    enroll.addListener("execute", () => ankamon.ui.devices.EnrollLoginDialog.open());
    card.add(enroll);
    // AGPLv3 madde 13: ağ üzerinden kullanan herkese (oturum açmadan da) kaynak koda ulaşma yolu sunulur.
    // Değiştirilmiş sürümü çalıştıran, bu bağlantıyı kendi kaynak koduna çevirmelidir; kaldırılmaz.
    card.add(new qx.ui.basic.Label(ankamon.ui.Login.agplKaynakBaglantisi()).set({
      rich: true, textColor: "app-muted", alignX: "center", marginTop: 4
    }));
    this.add(card);

    this.__button.addListener("execute", this.__submit, this);
    [this.__username, this.__password].forEach(field => {
      field.addListener("keypress", e => {
        if (e.getKeyIdentifier() === "Enter") {
          this.__submit();
        }
      });
    });
    // Hatalı parola beklemesi (kullanıcı isteği 2026-12-07; bkz. ui.PasswordRetryWait): süre dolana kadar Giriş yap kapalı, kalan
    // süre saniye saniye yazar. Süre kullanıcı adıyla tarayıcıda saklanır: o adla sayfa yenilense de geri sayım sürer.
    this.__wait = new ankamon.ui.PasswordRetryWait(left => {
      this.__button.set({ enabled: false, label: `Bekleyin (${ankamon.ui.PasswordRetryWait.clock(left)})` });
      this.__waitLine.setValue(`Çok sayıda hatalı deneme yapıldı. Güvenlik için yeniden denemeden önce <b>${ankamon.ui.PasswordRetryWait.clock(left)}</b> ` +
        "bekleyin (her yeni hatalı denemede bekleme süresi iki katına çıkar).");
      this.__waitLine.show();
    }, () => {
      this.__button.set({ enabled: true, label: "Giriş yap" });
      this.__waitLine.setValue("Bekleme süresi doldu — yeniden deneyebilirsiniz.");
    });
    this.__username.set({ liveUpdate: true });
    this.__username.addListener("changeValue", () => this.__resumeWait());
    this.addListenerOnce("appear", () => this.__username.focus());
    // Giriş ekranı açık kaldıkça dakikada bir tazelenir.
    this.__timer = new qx.event.Timer(60000);
    this.__timer.addListener("interval", this.__loadStatus, this);
    this.addListener("appear", () => {
      this.__loadStatus();
      this.__checkShutdown();
      this.__timer.start();
    });
    this.addListener("disappear", () => this.__timer.stop());
  },

  destruct() {
    this._disposeObjects("__timer", "__wait");
  },

  statics: {
    /** Giriş ekranındaki slogan (logonun altında). */
    SLOGAN: "Ağ Varlıkları İzleme ve Yönetim Merkezi",

    /** Bu kurulumun kaynak kodu (AGPLv3 madde 13 bildirimi); değiştirilmiş sürümde kendi deponuzu yazın. */
    ANKAMON_KAYNAK_KODU_URL: "https://github.com/enseitankado/ankamon",

    /** Giriş kartının dipnotu: lisans adı + kaynak kodu bağlantısı (yeni sekmede). */
    agplKaynakBaglantisi() {
      const url = qx.bom.String.escape(ankamon.ui.Login.ANKAMON_KAYNAK_KODU_URL);
      return `<div style="font-size:10.5px;opacity:.65;text-align:center">Özgür yazılım · AGPL-3.0-or-later · ` +
        `<a href="${url}" target="_blank" rel="noopener" style="color:inherit">Kaynak kodu</a></div>`;
    },

    /** Sorun hücresinin ince çizgi simgeleri (24×24, rengi currentColor'dan). */
    ICON: {
      ok: "check",
      urgent: "warning"
    },

    /**
     * Durum şeridinin bir hücresi: üstte küçük renk noktası (ya da ince simge) + sayı, altta soluk küçük
     * açıklama. Yazı temanın rengini alır; renk yalnız nokta/simgede (ve acil sorunda sayıda) — narin
     * görünüm, açık/koyu temalarda okunur.
     */
    statusCell(color, count, label, title, icon) {
      const esc = qx.bom.String.escape;
      const mark = icon
        ? ankamon.ui.IconSet.svg(icon, 15, `display:block;color:${color}`)
        : `<span style="width:7px;height:7px;border-radius:50%;background:${color};box-shadow:0 0 0 3px ${color}26"></span>`;
      return `<div title="${esc(title)}" style="flex:1 1 0;min-width:0;padding:9px 6px;text-align:center">` +
        `<div style="display:flex;align-items:center;justify-content:center;gap:7px;height:22px">${mark}` +
        (count === null ? "" : `<span style="font-size:19px;font-weight:500;line-height:1;` +
          `font-variant-numeric:tabular-nums${icon ? `;color:${color}` : ""}">${count}</span>`) +
        `</div><div style="font-size:11px;opacity:.6;margin-top:3px;white-space:nowrap">${esc(label)}</div></div>`;
    },

    /** Hücreleri ince çerçeveli tek şeritte, aralarında saç çizgisiyle; altında isteğe bağlı dipnot. */
    statusStrip(cells, note) {
      const line = "rgba(128,128,128,.22)";
      return `<div style="display:flex;border:1px solid ${line};border-radius:10px">` +
        cells.join(`<div style="flex:none;width:1px;margin:10px 0;background:${line}"></div>`) + "</div>" +
        (note ? `<div style="font-size:10.5px;opacity:.5;text-align:center;margin-top:6px">${qx.bom.String.escape(note)}</div>` : "");
    }
  },

  members: {
    __notice: null,

    /**
     * Oturumun neden kapatıldığı (kullanıcı isteği 2026-11-26): "Parolanız bir yönetici (ankamon) tarafından değiştirildi…"
     * — sunucunun 401 iletisi (Auth::revokedNotice). Yeni girişte gizlenir.
     */
    setNotice(text) {
      this.__notice.setValue(`<b>⚠ Oturumunuz kapatıldı</b><br>${qx.bom.String.escape(String(text || ""))}`);
      this.__notice.show();
    },

    /**
     * Kontrollü kapatma sürüyorsa (Sistem ▸ Kapat) giriş ekranı baştan söyler — giriş zaten reddedilir (503). Durum nginx'ten
     * oturumsuz okunur (/shutdown-status): PHP durmuş olsa da çalışır. Oturumu kapatılmışsa (setNotice) o ileti yeter.
     */
    async __checkShutdown() {
      const restore = await ankamon.ui.backup.RestoreProgress.loginNotice();
      if (restore && !this.isDisposed() && !this.__notice.isVisible()) {
        this.__notice.setValue(restore);
        this.__notice.show();
        return;
      }
      const r = await ankamon.ui.system.ShutdownProgress.fetchStatus();
      const d = r.ok ? r.data : null;
      if (!d || !ankamon.ui.system.ShutdownProgress.ACTIVE.includes(d.phase) || this.__notice.isVisible()) {
        return;
      }
      const text = ["poweroff", "done"].includes(d.phase)
        ? "Ankamon kapatıldı. Yeniden açıldığında giriş yapabilirsiniz."
        : "Ankamon şu an bakım için kapatılıyor; giriş yapılamaz. Yeniden açıldığında giriş yapabilirsiniz.";
      this.__notice.setValue(`<b>⚠ Ankamon kapatılıyor</b><br>${text}`);
      this.__notice.show();
    },

    __username: null,
    __password: null,
    __message: null,
    __waitLine: null,
    __wait: null,
    __button: null,
    __status: null,
    __timer: null,

    async __loadStatus() {
      let d;
      try {
        d = await ankamon.io.Api.get("/login-status");
      } catch (e) {
        this.__status.exclude(); // durum satırı girişi engellemez; sunucu yanıt vermezse gizlenir
        return;
      }
      const S = ankamon.ui.Login;
      const when = d.scanned_at ? "son otomatik tarama: " + ankamon.util.Format.dateTime(d.scanned_at * 1000) : "";
      const urgent = d.urgent > 0;
      // Sayılar yalnız yönetilebilir cihazlardan; ipucu yönetilemeyenlerle birlikte toplamı da verir (kullanıcı isteği 2026-12-09,
      // LoginStatusApi). Eski sunucu all_* göndermezse ipucu eskisi gibi kalır.
      const total = (all, label) => (all === undefined ? "" : ` Yönetilemeyenlerle birlikte (Varlıklar'daki bütün cihazlar) ${label}: ${all}.`);
      this.__status.setValue(S.statusStrip([
        S.statusCell("#1e8e3e", d.online, "çevrim içi cihaz", `Ankamon'un yönetebildiği cihazlardan şu an açık ve yanıt veren: ` +
          `${d.online}.` + total(d.all_online, "çevrim içi")),
        S.statusCell("#9aa0a6", d.offline, "çevrim dışı cihaz", `Ankamon'un yönetebildiği cihazlardan kapalı ya da yanıt vermeyen: ` +
          `${d.offline}.` + total(d.all_offline, "çevrim dışı")),
        S.statusCell(urgent ? "#d93025" : "#1e8e3e", urgent ? d.urgent : null, urgent ? "acil sorunlu cihaz" : "acil sorun yok",
          "Son otomatik sorun tespiti taramasında acil sorun bulunan cihaz sayısı", urgent ? S.ICON.urgent : S.ICON.ok)
      ], when));
      this.__status.show();
    },

    /** Yazılan kullanıcı adı için saklanmış bekleme varsa geri sayımı sürdürür; başka ada geçilince durdurur. */
    __resumeWait() {
      const W = ankamon.ui.PasswordRetryWait;
      const left = W.stored(this.__username.getValue());
      if (left > 0) {
        this.__wait.start(left);
      } else if (this.__wait.isWaiting()) {
        this.__wait.stop();
        this.__button.set({ enabled: true, label: "Giriş yap" });
        this.__waitLine.exclude();
      }
    },

    async __submit() {
      if (this.__wait.isWaiting() || !this.__button.getEnabled()) {
        return; // bekleme sürüyor (ya da istek yolda): sunucu zaten reddederdi
      }
      const W = ankamon.ui.PasswordRetryWait;
      const username = this.__username.getValue() || "";
      this.__button.setEnabled(false);
      this.__message.exclude();
      this.__waitLine.exclude();
      try {
        await ankamon.io.Api.post("/auth/login", {
          username,
          password: this.__password.getValue() || ""
        });
        W.forget();
        this.fireEvent("login");
      } catch (e) {
        // Bekleme bilgisi ayrı satırda geri sayılır; sunucunun iletisindeki süre cümlesi yinelenmesin.
        const wait = W.seconds(e);
        this.__message.setValue(qx.bom.String.escape(wait ? String(e.message).replace(/\s*(Çok sayıda hatalı|Güvenlik için).*$/, "")
          || "Çok sayıda hatalı parola denemesi." : e.message));
        this.__message.show();
        this.__password.setValue("");
        this.__password.focus();
        if (wait) {
          W.store(username, wait);
          this.__wait.start(wait);
        }
      } finally {
        if (!this.__wait.isWaiting()) {
          this.__button.setEnabled(true);
        }
      }
    }
  }
});
