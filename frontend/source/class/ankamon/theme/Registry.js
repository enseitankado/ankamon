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
 * Kullanıcının seçebileceği temalar: sunucudaki `users.theme` anahtarı ↔ qx Meta tema sınıfı.
 * Anahtarlar backend AuthApi::THEMES ile birebir eşleşmeli.
 */
qx.Class.define("ankamon.theme.Registry", {
  type: "static",

  statics: {
    THEMES: {
      "blue-light": { theme: ankamon.theme.Theme, label: "Açık (Mavi)" },
      "blue-dark": { theme: ankamon.theme.ThemeBlueDark, label: "Koyu (Mavi)" },
      "green-light": { theme: ankamon.theme.ThemeGreenLight, label: "Açık (Yeşil)" },
      "purple-dark": { theme: ankamon.theme.ThemePurpleDark, label: "Koyu (Mor)" },
      // qooxdoo'nun kendi hazır temaları (yalnız Ankamon'un kabuk renkleri için app-* takma
      // adları eklendi — bkz. ilgili ThemeXxx.js/ColorXxx.js dosyaları).
      "qx-classic": { theme: ankamon.theme.ThemeClassic, label: "Classic (qooxdoo)" },
      "qx-modern": { theme: ankamon.theme.ThemeModern, label: "Modern (qooxdoo)" },
      "qx-simple": { theme: ankamon.theme.ThemeSimple, label: "Simple (qooxdoo)" },
      "qx-indigo": { theme: ankamon.theme.ThemeIndigo, label: "Indigo (qooxdoo)" },
      "qx-indigo-dark": { theme: ankamon.theme.ThemeIndigoDark, label: "Indigo Koyu (qooxdoo)" },
      "qx-tangible-light": { theme: ankamon.theme.ThemeTangibleLight, label: "Tangible Açık (qooxdoo)" },
      "qx-tangible-dark": { theme: ankamon.theme.ThemeTangibleDark, label: "Tangible Koyu (qooxdoo)" },
      // Topluluk temaları (MIT; frontend/themes/ altına gömülü — her birinde VENDORED.txt kaynak/commit
      // bilgisini taşır). Windows tarzı olanlar önce.
      "fluent-light": { theme: ankamon.theme.ThemeFluentLight, label: "Fluent Açık (Windows 11)", fluent: true },
      "fluent-dark": { theme: ankamon.theme.ThemeFluentDark, label: "Fluent Koyu (Windows 11)", fluent: true },
      // macOS ve Linux görünümleri: hazır qooxdoo teması yok — Fluent'ten renk/yazı tipiyle türetildi (bkz. Derive).
      "macos-light": { theme: ankamon.theme.ThemeMacLight, label: "macOS Açık", fluent: true },
      // macOS Açık'ın kopyası + kart görünümlü sol menü (ui.TazeNav; kullanıcı isteği 2026-12-19).
      "ankamon-taze": { theme: ankamon.theme.ThemeTaze, label: "Ankamon Taze", fluent: true, taze: true },
      // Kullanıcının örnek görsellerinden (2026-12-20; bkz. theme.AnkamonSet): ank = AnkamonSet.SPECS numarası.
      "ankamon-1": { ank: 1, label: "Ankamon 1", fluent: true, taze: true },
      "ankamon-2": { ank: 2, label: "Ankamon 2", fluent: true, taze: true },
      "ankamon-3": { ank: 3, label: "Ankamon 3", fluent: true, taze: true },
      "ankamon-4": { ank: 4, label: "Ankamon 4", fluent: true, taze: true },
      "ankamon-5": { ank: 5, label: "Ankamon 5", fluent: true, taze: true },
      "ankamon-6": { ank: 6, label: "Ankamon 6", fluent: true, taze: true },
      "ankamon-7": { ank: 7, label: "Ankamon 7", fluent: true, taze: true },
      "ankamon-8": { ank: 8, label: "Ankamon 8", fluent: true, taze: true },
      "ankamon-9": { ank: 9, label: "Ankamon 9", fluent: true, taze: true },
      "ankamon-10": { ank: 10, label: "Ankamon 10", fluent: true, taze: true },
      "ankamon-11": { ank: 11, label: "Ankamon 11", fluent: true, taze: true },
      "ankamon-12": { ank: 12, label: "Ankamon 12", fluent: true, taze: true },
      "ankamon-13": { ank: 13, label: "Ankamon 13", fluent: true, taze: true },
      "ankamon-14": { ank: 14, label: "Ankamon 14", fluent: true, taze: true },
      "ankamon-15": { ank: 15, label: "Ankamon 15", fluent: true, taze: true },
      "ankamon-16": { ank: 16, label: "Ankamon 16", fluent: true, taze: true },
      "ankamon-17": { ank: 17, label: "Ankamon 17", fluent: true, taze: true },
      "ankamon-18": { ank: 18, label: "Ankamon 18", fluent: true, taze: true },
      "macos-dark": { theme: ankamon.theme.ThemeMacDark, label: "macOS Koyu", fluent: true },
      "gnome-light": { theme: ankamon.theme.ThemeGnomeLight, label: "GNOME Açık (Linux)", fluent: true },
      "gnome-dark": { theme: ankamon.theme.ThemeGnomeDark, label: "GNOME Koyu (Linux)", fluent: true },
      "ubuntu": { theme: ankamon.theme.ThemeUbuntu, label: "Ubuntu (Yaru, Linux)", fluent: true },
      "silverblue": { theme: ankamon.theme.ThemeSilverBlue, label: "Gümüş Mavi (Windows 7 tarzı)" },
      "graydient": { theme: ankamon.theme.ThemeGraydient, label: "Graydient (gri degrade)" },
      "darktheme": { theme: ankamon.theme.ThemeDark, label: "Dark (koyu degrade)" },
      "bernstein": { theme: ankamon.theme.ThemeBernstein, label: "Bernstein (koyu amber)" },
      // qooxdoo Mobile Showcase (Indigo) görünümü — dokunmatik ekran için büyük yazı ve yüksek satırlar (kullanıcı isteği 2026-12-15).
      "mobile": { theme: ankamon.theme.ThemeMobile, label: "Mobil (qooxdoo Mobile Showcase, dokunmatik)", fluent: true, touch: true }
    },
    // Yeni hesapların ve giriş ekranının teması: Ankamon 3 — kullanıcı isteği 2026-12-20 (göç 118).
    DEFAULT: "ankamon-3",

    /** Uygulanan tema dokunmatik (Mobil) mi: grid satırları ve menü yazısı büyür (bkz. page.Base, ui.Shell). */
    isTouch() {
      return !!this.__touch;
    },

    __touch: false,

    /** Uygulanan tema «Ankamon Taze» mi: sol menü ui.TazeNav ile çizilir (tema değişince sayfa yeniden yüklenir). */
    isTaze() {
      return !!this.__taze;
    },

    __taze: false,

    __nav: null,

    /** @return {Object|null} sol menü kartının düzeni (AnkamonSet.SPECS nav); «Ankamon Taze»de null (ui.TazeNav varsayılanı). */
    navSpec() {
      return this.__nav;
    },

    __panel: null,

    /** @return {Object|null} araç çubuklarının temaya özgü renkleri {text, hover, pressed} (AnkamonSet.SPECS panel) */
    panel() {
      return this.__panel;
    },

    __stage: null,

    /**
     * Kart temalarında (isTaze) sağdaki içerik alanının kartı (kullanıcı isteği 2026-12-20: menüyle aynı oval çerçeve). Mimari
     * eklentisi de (iframe) panellerini buna uydurur. @return {Object|null} {rad, bd, sh, bg, page, surface, gradient} — CSS değerleri
     */
    card() {
      if (!this.__taze) {
        return null;
      }
      const vars = Object.assign({}, ankamon.ui.TazeNav.VARS, (this.__nav || {}).vars);
      const stage = this.__stage || {};
      const surface = qx.theme.manager.Color.getInstance().resolve("surface");
      return { rad: vars.rad, bd: stage.bd || vars.bd, sh: vars["card-sh"], bg: stage.bg || surface, page: stage.page || null, surface, gradient: !!stage.bg };
    },

    /**
     * Kullanıcının etkin teması bu tarayıcıda saklanır: sayfa kilitli oturumla yenilenince (F5) sunucu kilit açılana dek hiçbir
     * ayarı vermez, kilit ekranı varsayılan görünümle açılıyordu (kullanıcı isteği 2026-12-20: "kilit ekranı etkin temaya göre
     * oluşturulsun"). Yalnız görünüm bilgisidir. bg/dark: uygulanmış temanın zemini; betik yüklenmeden çizilen açılış ekranı
     * (boot/index.html) bu renkle başlar. Tema uygulandıktan (apply) sonra çağrılır.
     */
    remember(username, key) {
      try {
        localStorage.setItem("ankamon.theme", JSON.stringify({ user: username, theme: key,
          bg: ankamon.theme.SemanticColor.resolve("app-background", "#f3f5f8"), dark: this.isDark() }));
      } catch (e) {
        // saklanamazsa kilit ekranı varsayılan temayla açılır
      }
    },

    /** @return {String|null} kullanıcının bu tarayıcıdaki son etkin teması */
    remembered(username) {
      try {
        const saved = JSON.parse(localStorage.getItem("ankamon.theme") || "null");
        return saved && saved.user === username && this.THEMES[saved.theme] ? saved.theme : null;
      } catch (e) {
        return null;
      }
    },

    /** Verilen anahtara karşılık gelen temayı anında uygular; bilinmeyen/boş anahtar varsayılana düşer. */
    apply(key) {
      const entry = this.THEMES[key] || this.THEMES[this.DEFAULT];
      this.__touch = !!entry.touch;
      this.__taze = !!entry.taze;
      if (entry.fluent) {
        this.__setupFluent();
      }
      const A = ankamon.theme.AnkamonSet;
      this.__nav = entry.ank ? A.SPECS[entry.ank].nav : null;
      this.__stage = entry.ank ? A.SPECS[entry.ank].stage : null;
      this.__panel = (entry.ank && A.SPECS[entry.ank].panel) || null;
      A.applySkin(entry.ank);
      qx.theme.manager.Meta.getInstance().setTheme(entry.ank ? A.theme(entry.ank) : entry.theme);
      this.__paintBrowserBar();
      this.__applyColorScheme();
    },

    /** Uygulanan tema koyu mu: sayfa zemininin parlaklığından. */
    isDark() {
      const rgb = qx.util.ColorUtil.stringToRgb(ankamon.theme.SemanticColor.resolve("app-background", "#ffffff"));
      return (rgb[0] * 299 + rgb[1] * 587 + rgb[2] * 114) / 1000 < 128;
    },

    /**
     * Tarayıcının kendi çizdikleri (kaydırma çubuğu, tarih/saat ve seçim kutusu, otomatik doldurma) temanın düzeninde olur
     * (kullanıcı isteği 2026-12-24): önceden işletim sisteminin tercihine bakıyordu, koyu temada beyaz kaydırma çubuğu kalıyordu.
     * iframe'ler hariç: çerçeve ile içindeki belgenin düzeni farklıysa tarayıcı saydam zemini boyar. İçteki sayfaların düzeni açıktır;
     * temayı izleyen Mimari koyu temada koyudur.
     */
    __applyColorScheme() {
      const scheme = this.isDark() ? "dark" : "light";
      document.documentElement.style.colorScheme = scheme;
      let style = document.getElementById("ankamon-color-scheme");
      if (!style) {
        style = document.head.appendChild(Object.assign(document.createElement("style"), { id: "ankamon-color-scheme" }));
      }
      style.textContent = `iframe{color-scheme:light}iframe[src*="/mimari/"]{color-scheme:${scheme}}`;
      document.documentElement.style.setProperty("--ank-odak", this.__focusColor());
    },

    /** Odak halkasının rengi (bkz. ui.FocusRing): temanın vurgu rengi; zeminlerden birinde seçilmiyorsa (karşıtlık < 3) siyah/beyaz. */
    __focusColor() {
      const S = ankamon.theme.SemanticColor;
      const seen = ["app-background", "app-nav", "surface"].every(bg => S.contrast("primary", bg) >= 3);
      return seen ? S.resolve("primary") : this.isDark() ? "#ffffff" : "#1f1f23";
    },

    /**
     * Tarayıcının/kurulu uygulamanın başlık çubuğu temanın menü rengini alır (kullanıcı isteği 2026-12-23). boot/index.html'deki
     * açık/koyu açılış renkleri kalkar.
     */
    __paintBrowserBar() {
      const metas = [...document.querySelectorAll('meta[name="theme-color"]')];
      const meta = metas.shift() || document.head.appendChild(Object.assign(document.createElement("meta"), { name: "theme-color" }));
      metas.forEach(extra => extra.remove());
      meta.removeAttribute("media");
      meta.content = ankamon.theme.SemanticColor.resolve("app-nav", "#f3f5f8");
    },

    __fluentReady: false,

    /**
     * ville.Fluent görünümünün beklediği ek özellikler (Image.html/clipPath, Atom.iconProps, menü açılış
     * animasyonu, sekme işareti) qooxdoo sınıflarına mixin ile eklenir — yalnız Fluent ilk kez seçildiğinde,
     * bir kez (özgün tema bunu tanımlanırken yapıyordu ve uygulama açılmıyordu; bkz. themes/fluent/VENDORED.txt).
     * Mixin'ler eklendikten sonra başka temaya geçilse de zararsızdır (MMenu yamalı: animasyon yoksa atlar).
     */
    __setupFluent() {
      if (this.__fluentReady) {
        return;
      }
      this.__fluentReady = true;
      qx.Class.include(qx.ui.basic.Image, ville.theme.MImage);
      qx.Class.include(qx.ui.basic.Atom, ville.theme.MEmbed);
      qx.Class.include(qx.ui.menu.AbstractButton, ville.theme.MEmbed);
      qx.Class.include(qx.ui.menu.Menu, ville.theme.MMenu);
      qx.Class.include(qx.ui.tabview.TabView, ville.theme.MTabView);
      this.__pinTabMark();
      this.__useIconSet();
    },

    /** Fluent görünümünün kendi simgeleri (onay işareti, klasör, oklar, pencere kapatma) ortak simge kümesinden (ui.IconSet). */
    __useIconSet() {
      const I = ville.theme.fluent.Image;
      const P = ankamon.ui.IconSet.PATHS;
      const svg = name => `<svg fill="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="${P[name]}"/></svg>`;
      Object.assign(I.SVG, {
        "dismiss": svg("x"), CheckMarkRegular: svg("check"), ChevronRightRegular: svg("angleRight"), ChevronDownRegular: svg("angleDown"),
        ChevronUpRegular: svg("angleUp"), ChevronLeftRegular: svg("angleLeft"), FolderRegular: svg("folder"), FolderOpenRegular: svg("folderOpen"),
        DocumentTextRegular: svg("file"), TableSettingsRegular: svg("adjustments"), "arrowResetRegular": svg("undo")
      });
    },

    /**
     * Fluent sekme çubuğunda seçili sekmenin altındaki renkli çizgi (MTabView dynamicMark) çubuğa sıradan bir parça olarak
     * eklenir; sekme yazısı sonradan değişince yerleşim onu son sekmenin sağına itiyordu (kullanıcı bildirimi 2026-11-30:
     * Wi-Fi Monitör ilk açılışta Yardım'ın sağında mavi çizgi). Yerleşim her çalıştığında çizgi seçili sekmenin altına konur;
     * çubukta yer kaplamaz.
     */
    __pinTabMark() {
      const proto = qx.ui.tabview.TabView.prototype;
      const apply = proto._applyDynamicMark;
      proto._applyDynamicMark = function(mark, old) {
        // Sayfa önceden kurulmuş ama daha çizilmemişken sekme seçilirse animasyonun uygulanacağı öğe yoktur; temanın dinleyicisi
        // hata verip sayfaya geçişi yarıda kesiyordu (2026-12-23). O sırada atlanır: çizgi yerini aşağıdaki yerleşimden alır.
        const add = this.addListener;
        this.addListener = (type, listener, ...rest) => add.call(this, type, type !== "changeSelection" ? listener : e => {
          const drawn = [e.getData()[0], e.getOldData()[0]].every(page => !page || page.getButton().getBounds());
          if (drawn && mark.getContentElement().getDomElement()) {
            listener.call(this, e);
          }
        }, ...rest);
        try {
          apply.call(this, mark, old);
        } finally {
          delete this.addListener;
        }
        const render = mark.renderLayout;
        mark.set({ width: 1, minWidth: 0, allowGrowX: false });
        mark.renderLayout = (left, top, width, height, ...rest) => {
          const page = this.getSelection()[0];
          const bounds = page && page.getButton().getBounds();
          if (bounds) {
            const thick = mark.getHeight() || height;
            return render.call(mark, bounds.left, bounds.top + bounds.height - thick, bounds.width, thick, ...rest);
          }
          return render.call(mark, left, top, width, height, ...rest);
        };
      };
    }
  }
});
