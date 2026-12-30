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
 * Ekran önizlemelerinin ortak sayfası (kullanıcı isteği 2026-12-20): bir tarayıcı sekmesinde /screen/ iframe'i TEK'tir. Ağ ▸
 * Varlıklar'ın Ekranlar görünümü ile varlık gruplarının Ekranlar görünümü ayrı page.Devices örnekleridir; eskiden her biri kendi
 * iframe'ini kuruyor, iki listede de bulunan cihaza iki ayrı bağlantı açılıyordu. Şimdi görünen sayfa iframe'i devralır:
 * Element.moveBefore ile YENİDEN YÜKLENMEDEN taşınır, iframe içindeki kutucuklar (görüntü, bağlantı, son kare) korunur —
 * aynı cihaz her listede aynı nesnedir (bkz. screen/index.html parked, "tm-hello"). moveBefore'u bilmeyen tarayıcıda iframe
 * taşınırken yeniden yüklenir; yine tek kopyadır.
 *
 * Yetki: kutucuk yalnız sahibin gönderdiği listeden (sunucunun bu kullanıcıya verdiği cihazlar) çizilir ve her akış bağlantısı
 * sunucuda oturum + varlık grubu yetkisiyle denetlenir (nginx auth_request → AuthApi::screen; açık akışlar worker
 * screen/scope_guard.py). Farklı kullanıcılar ve sekmeler aynı cihazın tek yayınını sunucuda paylaşır (worker screen/shared_feed.py).
 */
qx.Class.define("ankamon.ui.devices.ScreenFrame", {
  type: "static",

  statics: {
    __iframe: null,
    __owner: null,

    /** @return {Element|null} iframe — yalnız o an sahibi olan sayfaya. */
    element(owner) {
      return this.__owner === owner ? this.__iframe : null;
    },

    /** @return {Object|null} iframe'i o an gösteren sayfa */
    owner() {
      return this.__owner;
    },

    /** iframe, menüden başka sayfaya geçilirken ekranda tutulan eski sayfada mı duruyor (bkz. ui.PageSwitch). */
    isOnHeldPage() {
      return !!(this.__iframe && this.__iframe.closest("." + ankamon.ui.PageSwitch.HELD));
    },

    /**
     * Sayfa görünür oldu: iframe'i onun kabına alır. Önceki sahibe screenFrameLost() ile haber verilir.
     * @param owner {Object} screenFrameLost() işlevi olan sayfa
     * @param host {Element} iframe'in konacağı, belgeye bağlı öğe
     * @param url {String} ilk yüklemenin (ya da yeniden yükleme gerekirse onun) adresi
     */
    claim(owner, host, url) {
      const previous = this.__owner;
      this.__owner = owner;
      if (previous && previous !== owner) {
        previous.screenFrameLost();
      }
      let el = this.__iframe;
      if (el && el.isConnected && typeof host.moveBefore === "function") {
        try {
          if (el.parentNode !== host) {
            host.moveBefore(el, null);
          }
          // Yükleme sürüyorsa ileti kaybolur; sayfa hazır olunca "tm-ready"yi zaten yeni sahibe gönderir.
          el.contentWindow.postMessage({ type: "tm-hello" }, window.location.origin);
          return;
        } catch (e) {
          // taşınamadı: aşağıda yeniden kurulur
        }
      }
      if (el) {
        el.remove();
      }
      el = this.__iframe = document.createElement("iframe");
      // "allow=fullscreen": kutucuktaki tam ekran düğmesi iframe içinden ancak bu izinle çalışır.
      el.setAttribute("allow", "fullscreen");
      el.setAttribute("allowfullscreen", "");
      el.style.cssText = "border:0;width:100%;height:100%;display:block";
      el.src = url;
      host.appendChild(el);
    },

    /** Sayfa yok ediliyor: sahibiyse iframe (ve bütün akışları) kapanır. */
    release(owner) {
      if (this.__owner === owner) {
        if (this.__iframe) {
          this.spread(this.__iframe, false);
          this.__iframe.remove();
        }
        this.__iframe = this.__owner = null;
      }
    },

    /**
     * Ekran sayfasının iframe'ini bütün tarayıcı penceresine yayar ya da yerine döndürür ("tm-spread": kutucukta Müdahale —
     * kullanıcı isteği 2026-12-13 — ya da tam ekran). Sınıf !important ile uygulanır: qooxdoo yerleşimi iframe'in konum/boyutunu
     * satır içi stille yeniden yazar. Kart temalarının içerik alanına çizdiği oval çerçeve (ui.TazeNav.dressStage — bütün
     * içeriğin üstünde durur) ve alttaki durum çubuğu yayılmışken gizlenir: ekranın üstünde görünüyorlardı (kullanıcı isteği
     * 2026-12-20; durum çubuğu ayrı bir yığılma bağlamında olduğundan z-index yetmez).
     */
    spread(el, on) {
      if (!document.getElementById("ankamon-screen-expanded-css")) {
        const style = document.createElement("style");
        style.id = "ankamon-screen-expanded-css";
        style.textContent = ".ankamon-screen-expanded { position: fixed !important; left: 0 !important; top: 0 !important; " +
          "width: 100vw !important; height: 100vh !important; height: 100dvh !important; max-width: none !important; max-height: none !important; " +
          "z-index: 2147483000 !important; background: #000; }" +
          "html.ankamon-screen-spread .ank-stage::after { display: none !important; }" +
          "html.ankamon-screen-spread .ankamon-statusbar { visibility: hidden !important; }" +
          "html.ankamon-screen-spread .ankamon-statusbar * { visibility: inherit !important; }";
        document.head.appendChild(style);
      }
      if (el) {
        el.classList.toggle("ankamon-screen-expanded", on);
        // Masaüstünde sayfa bir penceredir: yayılan ekranın penceresi ötekilerin ve görev çubuğunun üstüne çıkar.
        const win = ankamon.ui.desktop.Mode.isDesktop() && ankamon.ui.desktop.Cover.windowOf(qx.ui.core.Widget.getWidgetByElement(el.parentNode));
        if (win && !win.isDisposed()) {
          on && win.setActive(true);
          on ? win.setZIndex(460000) : win.setZIndex(100000);
          on || win.setActive(true); // pencere yöneticisi sırayı yeniden kurar
        }
      }
      document.documentElement.classList.toggle("ankamon-screen-spread", on);
    }
  }
});
