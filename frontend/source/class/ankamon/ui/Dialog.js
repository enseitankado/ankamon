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

/** Bilgi, hata, onay ve form pencereleri için ortak yardımcılar (kipsiz, küçültülebilir — bkz. ui.WindowDock). */
qx.Class.define("ankamon.ui.Dialog", {
  type: "static",

  statics: {
    /**
     * Ortalanmış boş pencere açar.
     * @param opts {Map?} {maximizable: true} verilirse pencere büyüt düğmesi kazanır (kullanıcı
     *   elle büyütmedikçe GENE normal/ortalı boyutta açılır — yalnız büyütme İMKANI eklenir).
     *   Varsayılan (verilmezse) önceki davranış: büyütülemez, sabit boyutlu pencere.
     */
    window(caption, width, opts = {}) {
      const win = new qx.ui.window.Window(caption).set({
        showMaximize: !!opts.maximizable,
        allowMaximize: !!opts.maximizable,
        width: width || 420,
        contentPadding: 16,
        layout: new qx.ui.layout.VBox(12)
      });
      // destroy ertelenir: "close" olayında hemen destroy edilirse pencerenin dinleyicileri atılır ve
      // SONRA eklenen "close" dinleyicileri (ör. confirm()'in Promise'i çözen dinleyicisi) hiç
      // çalışmaz — onay penceresi kapanıyor ama arkasındaki işlem (log silme vb.) hiç başlamıyordu.
      win.addListener("close", () => qx.event.Timer.once(() => win.destroy(), null, 0));
      win.addListenerOnce("appear", () => win.center());
      const root = qx.core.Init.getApplication().getRoot();
      if (root.getWindows().some(w => w.isVisible() && w.isModal() && w.getUserData("ankamon.keepModal"))) {
        // qx kipsiz pencereyi kiplinin altına koyar: kipli pencerenin sorduğu soru ya da hata arkada kalıyordu (kullanıcı bildirimi 2027-01-02).
        win.setModal(true);
        win.setUserData("ankamon.keepModal", true);
      }
      root.add(win);
      return win;
    },

    __slimCaptionsInstalled: false,
    __slimTitleFont: null,

    /**
     * Pencere başlıklarını inceltir (kullanıcı isteği: başlıklar iri/kaba durmasın, ekranı ekonomik kullansın):
     * başlık yazısı daha küçük ve narin, başlık çubuğu daha az dolgulu. Yazı tipi doğrudan ayarlandığından
     * (tema appearance'ından bağımsız) bütün temalarda tutarlı çalışır.
     *
     * Uygulama açılışında bir kez çağrılır (bkz. Application.main): qx.ui.window.Window'ın alt öğe kurucusu
     * yamalanır, böylece Ankamon'da açılan HER pencere — Dialog.window, Jobs, DeviceOps, Window'dan türeyen
     * sınıflar (Görev yöneticisi, dosya kopyalama/toplu işlem) ve eklentilerinkiler — açan kod bir şey
     * çağırmadan ince başlıkla doğar (önceden pencere başına çağrılıyordu, bazı pencereler kalın kalmıştı).
     */
    installSlimWindowCaptions() {
      if (this.__slimCaptionsInstalled) {
        return;
      }
      this.__slimCaptionsInstalled = true;
      this.__slimTitleFont = qx.bom.Font.fromConfig({ size: 12, lineHeight: 1.2, family: ["Segoe UI", "system-ui", "sans-serif"] });
      const font = this.__slimTitleFont;
      const proto = qx.ui.window.Window.prototype;
      const create = proto._createChildControlImpl;
      // Masaüstünde pencereyi kapatmak cihazı kapatmakla karışmasın.
      const TIPS = { "minimize-button": "Küçült (görev çubuğunda durur)", "maximize-button": "Ekranı kapla", "restore-button": "Önceki boyut",
        "close-button": "Pencereyi kapat (cihaz kapanmaz)" };
      proto._createChildControlImpl = function (id, hash) {
        const control = create.call(this, id, hash);
        if (id === "captionbar") {
          control.setPadding(3, 8, 3, 10);
        } else if (id === "title") {
          control.set({ font, paddingRight: 10 });
        } else if (TIPS[id] && ankamon.ui.desktop.Mode.isDesktop()) {
          control.setToolTipText(TIPS[id]);
          if (ankamon.theme.Registry.isTouch()) {
            control.set({ minWidth: 44, minHeight: 36, center: true });
          }
        }
        return control;
      };
    },

    /** Pencerenin altına sağa yaslı düğme sırası ekler. */
    buttons(win, buttons) {
      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(8, "right"));
      buttons.forEach(button => row.add(button));
      win.add(row);
      return row;
    },

    /** @return {qx.ui.window.Window} */
    alert(message, caption, opts) {
      const win = this.window(caption || "Bilgi", undefined, opts);
      win.add(new qx.ui.basic.Label(message).set({ rich: true, wrap: true, selectable: true }));
      const ok = new qx.ui.form.Button("Tamam");
      ok.addListener("execute", () => win.close());
      this.buttons(win, [ok]);
      ankamon.ui.WindowFocus.first(win, ok).open();
      return win;
    },

    /**
     * Hata penceresi. API hatalarında (bkz. io.Api) kısa açıklamanın altında tanı ayrıntıları da
     * gösterilir: sunucunun açıklaması, istek, durum kodu, arka uç ve zaman (seçilip kopyalanabilir).
     * @return {qx.ui.window.Window|null} açılan pencere (gösterilmeyen hatada null)
     */
    error(error) {
      if (error && error.locked) {
        // Oturum kilitli (423): kilit ekranı zaten açık; kilit sırasında düşen isteklerin hata pencereleri birikmesin
        // (kullanıcı isteği 2026-11-27 — bkz. ui.profile.IdleLock).
        return null;
      }
      if (error && error.userChanged) {
        // Tarayıcıda başka kullanıcıyla giriş yapıldı (409): Application tek bir bilgi gösterip sekmeyi yeniden yükler.
        return null;
      }
      const esc = qx.bom.String.escape;
      let html = esc(error && error.message ? error.message : String(error));
      if (error && error.details && error.details.length) {
        html += '<div style="margin-top:10px;font-size:11px;line-height:1.5;opacity:.75;font-family:monospace">' +
          error.details.map(line => esc(line)).join("<br>") + "</div>";
      }
      return this.alert(html, "Hata");
    },

    /**
     * Tek satırlık metin ister (ad değiştirme, yeni klasör adı…).
     * @return {Promise<String|null>} girilen (kırpılmış) metin; vazgeçilir ya da boş bırakılırsa null
     */
    prompt(message, value, okLabel, caption) {
      return new Promise(resolve => {
        const win = this.window(caption || "Gir", 420);
        let answer = null;
        win.add(new qx.ui.basic.Label(message).set({ rich: true, wrap: true }));
        const field = new qx.ui.form.TextField(value || "");
        win.add(field);
        const cancel = new qx.ui.form.Button("Vazgeç");
        const ok = new qx.ui.form.Button(okLabel || "Tamam");
        const accept = () => {
          answer = field.getValue() ? field.getValue().trim() || null : null;
          win.close();
        };
        cancel.addListener("execute", () => win.close());
        ok.addListener("execute", accept);
        field.addListener("keypress", e => {
          if (e.getKeyIdentifier() === "Enter") {
            accept();
          }
        });
        win.addListener("close", () => resolve(answer));
        this.buttons(win, [cancel, ok]);
        win.open();
        win.addListenerOnce("appear", () => {
          field.focus();
          field.selectAllText();
        });
      });
    },

    /**
     * Parola ister (kutuda noktalı). Vazgeçilirse null; boş parolayla Tamam'a basılamaz.
     * @return {Promise<String|null>} girilen parola (olduğu gibi, kırpılmadan)
     */
    promptPassword(message, okLabel, caption) {
      return new Promise(resolve => {
        const win = this.window(caption || "Parola", 420);
        let answer = null;
        win.add(new qx.ui.basic.Label(message).set({ rich: true, wrap: true }));
        const field = new qx.ui.form.PasswordField().set({ placeholder: "Parola" });
        field.getContentElement().setAttribute("autocomplete", "off");
        win.add(field);
        const cancel = new qx.ui.form.Button("Vazgeç");
        const ok = new qx.ui.form.Button(okLabel || "Tamam");
        const accept = () => {
          answer = field.getValue() ? field.getValue() : null;
          win.close();
        };
        cancel.addListener("execute", () => win.close());
        ok.addListener("execute", accept);
        field.addListener("keypress", e => {
          if (e.getKeyIdentifier() === "Enter") {
            accept();
          }
        });
        win.addListener("close", () => resolve(answer));
        this.buttons(win, [cancel, ok]);
        win.open();
        win.addListenerOnce("appear", () => field.focus());
      });
    },

    /** İlk odak olumsuz düğmededir: Enter yanlışlıkla onaylamaz (bkz. ui.WindowFocus). opts.title: pencerenin başlığı (yoksa «Onay»); opts.cancelLast: olumsuz düğme sağda (ör. «Kapat»). @return {Promise<Boolean>} */
    confirm(message, okLabel, opts) {
      return new Promise(resolve => {
        const win = this.window((opts && opts.title) || "Onay", undefined, opts);
        if (ankamon.ui.desktop.Mode.isDesktop()) {
          // Cevaplanmamış soru öteki pencerelerin arkasında kaybolmasın: üstte durur, küçülmez (komisyon bulgusu 2026-12-30).
          win.setUserData("ankamon.question", true);
          win.set({ alwaysOnTop: true, allowMinimize: false, showMinimize: false });
          // Fare bastığı yerde kalınca arkadaki pencerenin ipucu sorunun üstünde açılmasın.
          const tips = qx.ui.tooltip.Manager.getInstance();
          tips.resetCurrent();
          tips.setShowToolTips(false);
          win.addListener("close", () => tips.setShowToolTips(!qx.core.Init.getApplication().getRoot().getWindows()
            .some(w => w !== win && w.getUserData("ankamon.question") && w.isVisible())));
        }
        let answer = false;
        win.add(new qx.ui.basic.Label(message).set({ rich: true, wrap: true }));
        // opts.cancelLabel: olumsuz düğmenin etiketi (varsayılan «Vazgeç»; ör. ertelenebilen soruda «Sonra»).
        const cancel = new qx.ui.form.Button((opts && opts.cancelLabel) || "Vazgeç");
        const ok = new qx.ui.form.Button(okLabel || "Evet");
        cancel.addListener("execute", () => win.close());
        ok.addListener("execute", () => {
          answer = true;
          win.close();
        });
        win.addListener("close", () => resolve(answer));
        this.buttons(win, opts && opts.cancelLast ? [ok, cancel] : [cancel, ok]);
        ankamon.ui.WindowFocus.first(win, cancel).open();
      });
    }
  }
});
