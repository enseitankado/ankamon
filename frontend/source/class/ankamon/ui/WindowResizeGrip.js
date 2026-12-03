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
 * Boyutlandırma tutamağı (kullanıcı isteği 2026-12-03): Ankamon'daki boyutlandırılabilir HER pencerenin (Dialog.window,
 * Window'dan türeyen sınıflar, eklentilerin pencereleri) sağ alt köşesinde pencerenin boyutlandırılabildiğini gösteren
 * çapraz çizgili küçük şekil.
 *
 * Uygulama açılışında bir kez kurulur (bkz. Application.main): kökün "windowAdded" olayıyla her pencereye tutamak
 * öğesi (DOM, bileşen değil — düzeni etkilemez) eklenir. Tutamak yalnız sağ ve alt kenarı boyutlandırılabilen
 * (qx MResizable resizableRight/Bottom), büyütülmemiş pencerede görünür; görünüm pencere göründükçe, büyütülünce
 * ve geri alınınca yenilenir. Tutamak fare olaylarını almaz (pointer-events: none): sürükleme qx'in kendi kenar
 * boyutlandırmasıdır. qx köşe bölgesini yalnız kenardan resizeSensitivity (5 px) içinde tanıdığından, işaretçi
 * tutamağın üstündeyken (köşeden GRIP_ZONE px içinde) o pencerenin duyarlılığı geçici olarak büyütülür — tutamağın
 * kendisi tutulup sürüklenebilir; köşe dışında olağan duyarlılık sürer (kaydırma çubuklarıyla çakışmasın).
 */
qx.Class.define("ankamon.ui.WindowResizeGrip", {
  type: "static",

  statics: {
    /** Tutamak kenar uzunluğu ve köşeden uzaklığı (px). */
    SIZE: 12,
    INSET: 2,
    /** İşaretçi köşeden bu kadar px içindeyken köşe boyutlandırması tutar. */
    GRIP_ZONE: 14,
    /** qx'in varsayılan kenar duyarlılığı (MResizable resizeSensitivity). */
    EDGE_SENSITIVITY: 5,
    /** Açık ve koyu temada okunur, nötr gri üç çapraz çizgi. */
    SVG: "<svg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12'>" +
      "<g stroke='rgba(128,128,128,.85)' stroke-width='1.3' stroke-linecap='round'>" +
      "<line x1='11' y1='2' x2='2' y2='11'/><line x1='11' y1='6' x2='6' y2='11'/><line x1='11' y1='10' x2='10' y2='11'/></g></svg>",

    __installed: false,

    install() {
      if (this.__installed) {
        return;
      }
      this.__installed = true;
      const root = qx.core.Init.getApplication().getRoot();
      root.getWindows().forEach(win => this.__attach(win));
      root.addListener("windowAdded", e => this.__attach(e.getData()));
      // Köşe duyarlılığı: kökte capture — pencerenin kendi (MResizable) pointermove dinleyicisinden ÖNCE çalışır.
      root.addListener("pointermove", e => this.__onPointerMove(e), this, true);
    },

    __attach(win) {
      if (!(win instanceof qx.ui.window.Window) || win.getUserData("resizeGrip")) {
        return;
      }
      const grip = new qx.html.Element("div", {
        position: "absolute",
        right: this.INSET + "px",
        bottom: this.INSET + "px",
        width: this.SIZE + "px",
        height: this.SIZE + "px",
        pointerEvents: "none",
        zIndex: 10,
        backgroundImage: `url("data:image/svg+xml,${encodeURIComponent(this.SVG)}")`,
        backgroundRepeat: "no-repeat",
        display: "none"
      });
      grip.setAttribute("data-ankamon", "resize-grip");
      win.getContentElement().add(grip);
      win.setUserData("resizeGrip", grip);
      const sync = () => this.__sync(win);
      ["appear", "maximize", "restore", "minimize"].forEach(type => win.addListener(type, sync));
      sync();
    },

    /** Tutamak yalnız sağ+alt kenarı boyutlandırılabilen, büyütülmemiş pencerede görünür. */
    __sync(win) {
      const grip = win.getUserData("resizeGrip");
      if (!grip || win.isDisposed()) {
        return;
      }
      grip.setStyle("display", this.__resizableCorner(win) ? "block" : "none");
    },

    __resizableCorner(win) {
      return !!(win.getResizableRight && win.getResizableRight() && win.getResizableBottom() && !win.isMaximized());
    },

    __onPointerMove(e) {
      let win = e.getTarget();
      while (win && !(win instanceof qx.ui.window.Window)) {
        win = win.getLayoutParent ? win.getLayoutParent() : null;
      }
      if (!win || !win.getUserData("resizeGrip") || !this.__resizableCorner(win)) {
        return;
      }
      const el = win.getContentElement().getDomElement();
      const rect = el && el.getBoundingClientRect();
      if (!rect) {
        return;
      }
      const inCorner = rect.right - e.getDocumentLeft() < this.GRIP_ZONE && rect.bottom - e.getDocumentTop() < this.GRIP_ZONE &&
        rect.right - e.getDocumentLeft() >= 0 && rect.bottom - e.getDocumentTop() >= 0;
      const wanted = inCorner ? this.GRIP_ZONE : this.EDGE_SENSITIVITY;
      if (win.getResizeSensitivity() !== wanted) {
        win.setResizeSensitivity(wanted);
      }
    }
  }
});
