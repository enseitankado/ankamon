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
 * Ana kabuk: üst başlık, solda ağaç menü (genişliği sürüklenir, ☰ ile katlanır), sayfa yığını ve
 * en altta arka plan işlemleri durum çubuğu.
 *
 * Ağaçta cihaz başına düğüm yoktur — cihaz listesi, seçim ve sağ-tık işlemleri (Web terminal,
 * Komut çalıştır, Kapat/Uyandır) Cihazlar sayfasının kendi grid'inde (satır başı onay kutuları +
 * satır sağ menüsü) yapılır; bkz. page.Devices. Ağaç yalnız sayfalar arasında gezinir.
 *
 * Düğüm "simgeleri" resim değil, etiketin başına eklenen Unicode karakterdir (bkz. ICON):
 * qx.ui.table.cellrenderer.Boolean'da yaşanan sorunla aynı kökten, bu derlenmiş build'de
 * background-image tabanlı simgelerin URL'si yalnızca aynı ikon birden fazla yerde kullanılınca
 * doğru ("/resource/..." önekli) üretiliyor; tek kullanımlı simgeler kırık kalıyor
 * (`@asset(qx/icon/Tango/16/*)` eklemek bundling'i tamamladı ama bu URL hatasını düzeltmedi).
 * Metin tabanlı simge hiçbir kaynağa bağımlı olmadığından her tarayıcıda güvenilir çalışır.
 */
qx.Class.define("ankamon.ui.Shell", {
  extend: qx.ui.container.Composite,

  construct(user) {
    super(new qx.ui.layout.Dock());
    this.__user = user;
    this.setBackgroundColor("app-background");
    ankamon.ui.Shell.mergeExtensionPages();

    const header = this.__createHeader();
    this.add(header, { edge: "north" });
    const desktop = ankamon.ui.desktop.Mode.isDesktop();
    // Kart temasının menüsü ve içerik kartı yalnız Standart modda: masaüstünde gezinme Başlat'ta, sayfalar pencerelerde.
    const taze = ankamon.theme.Registry.isTaze() && !desktop;
    if (desktop || taze) {
      // Kart menülü temalarda üst çubuk yok (kullanıcı isteği 2026-12-20): logo, katlama, profil ve çıkış menü kartında
      // (ui.TazeNav); sekmeler sayfanın kendi sekme çubuğunda. Yol gösterimi gizli de olsa ağaca bağlı kalır.
      header.exclude();
    }

    const split = new qx.ui.splitpane.Pane("horizontal");
    // Genişlik kullanıcı başına sunucuda (users.ui_prefs["nav.width"], bkz. AuthApi::prefs; aşağıdaki
    // changeWidth dinleyicisi).
    const prefs = user.ui_prefs || (user.ui_prefs = {});
    const NAV = ankamon.ui.Shell;
    const navWidth = this.__savedNavWidth();
    // Sağ kenar çizgisi ağaçtan bölmeye taşındı: üstteki arama kutusunun yanında da sürsün (bkz. __createTree).
    this.__navPane = new qx.ui.container.Composite(new qx.ui.layout.VBox()).set({ width: navWidth, backgroundColor: "app-nav",
      decorator: new qx.ui.decoration.Decorator().set({ widthRight: 1, color: "app-border" }) });
    const navTree = this.__createTree();
    const navFilter = this.__createNavFilter(); // üstte menü arama kutusu (kullanıcı isteği 2026-12-10)
    this.__navPane.add(navFilter);
    this.__navPane.add(navTree, { flex: 1 });
    if (!taze) {
      // Boş yere (ve kendi menüsü olmayan satıra) sağ tık: menü ayarları (kullanıcı isteği 2026-12-20).
      this.__navPane.setContextMenu(this.navMenu());
      this.__navFilter.addListener("contextmenu", e => e.stopPropagation());
    }
    if (taze) {
      // «Ankamon Taze»: ağaç gezinmenin modeli olarak kalır ama gizlenir; görünen menü ui.TazeNav'dır.
      navFilter.exclude();
      navTree.exclude();
      // Bölme ayırıcısı kartın arkasıyla aynı zeminde (kenar çizgisi yok).
      this.__navPane.set({ backgroundColor: "app-nav", decorator: null });
      split.setBackgroundColor("app-nav");
      split.getChildControl("splitter").set({ backgroundColor: "app-nav", decorator: null });
      this.__tazeNav = new ankamon.ui.TazeNav(this, user);
      this.__navPane.add(this.__tazeNav, { flex: 1 });
      if (prefs["nav.collapsed"]) {
        this.setNavCollapsed(true);
      }
    }
    this.__stack = new qx.ui.container.Stack().set({ padding: [4, 10, 10, 10] }); // üstte az boşluk (kullanıcı isteği 2026-11-13: görünür alan)
    this.__place = ankamon.ui.Shell.createPlace(this.__stack);
    // flex ÇIPLAK SAYI olarak verilemez (qx.ui.core.Widget.__addHelper options'ı doğrudan
    // setLayoutProperties()'e geçirir, obje bekler) — bare "1" sessizce yok sayılıyordu, Stack
    // hiç flex almıyordu; bu da SplitPane'in dar pencerede navPane+stack toplamını (daralmayan
    // sabit 250 + stack'in kendi doğal genişliği) viewport'tan taşırmasına yol açıyordu.
    // qx.ui.splitpane.Pane.add(widget, flex) kendi sarmalayıcısına sahiptir ve ikinci parametre
    // olarak ÇIPLAK SAYI bekler (genel Widget.add()'ın aksine) — obje verilirse {flex:{flex:N}} gibi
    // çift sarmalanıp flex'i etkisizleştirir (bkz. qx/ui/splitpane/Pane.js: add(widget, flex)).
    split.add(this.__navPane, 0);
    // Grup ekranının alt sekmeleri (Cihazlar | Oturumlar | Sensörler — kullanıcı isteği 2027-01-02): içerik alanının altında durur.
    this.__groupTabs = new ankamon.ui.GroupScreenTabs();
    this.__groupTabs.addListener("pick", e => this.openGroupScreen(this.__groupTabs.getUserData("ankamon.group"), e.getData()));
    const content = new qx.ui.container.Composite(new qx.ui.layout.VBox(0));
    content.add(this.__stack, { flex: 1 });
    content.add(this.__groupTabs);
    if (taze) {
      // Kart temalarında sağdaki bütün sayfalar da menü gibi oval çerçeveli kartta (kullanıcı isteği 2026-12-20).
      this.__stack.setPadding([8, 12, 10, 12]);
      this.getContentElement().addClass("ank-shell ank-page"); // sayfa degradesi (theme.AnkamonSet stage.page)
      ankamon.ui.TazeNav.dressStage(this.__stack);
      const stage = new qx.ui.container.Composite(new qx.ui.layout.Grow()).set({ padding: [6, 6, 6, 2], backgroundColor: "app-nav" });
      stage.add(content);
      split.add(stage, 1);
    } else {
      split.add(content, 1);
    }
    // Ayırıcı bırakılınca SplitPane._finalizeSizes navPane.setWidth() çağırır → changeWidth (pointerup
    // olayı ayırıcının kendi katmanında durdurulur, Pane'e ulaşmaz). Pencere daralınca yalnız yerleşim
    // küçülür, width özelliği değişmez — o yüzden kaydedilmez.
    this.__navPane.addListener("changeWidth", e => {
      const width = e.getData();
      const widthKey = this.__navWidthKey();
      if (width && width !== prefs[widthKey] && !this.__navCollapsed) {
        prefs[widthKey] = width;
        ankamon.io.Api.put("/auth/prefs", { key: widthKey, value: width }).catch(() => {
          // Kalıcılık kaybı önemsiz: bir sonraki sürüklemede yeniden gönderilir.
        });
      }
    });
    split.setUserData("ankamon.defaultSize", this.__defaultNavWidth()); // çizgiye çift tık (bkz. ui.SplitterKeys)
    this.add(split, { edge: "center" });

    const statusBar = new ankamon.ui.StatusBar(user, desktop);
    statusBar.getContentElement().addClass("ankamon-statusbar"); // ekran yayılınca gizlenir (bkz. ui.devices.ScreenFrame.spread)
    if (taze) {
      statusBar.setDecorator(null); // üst çizgi kartların oval çerçevesini kesmesin
      statusBar.getContentElement().addClass("ank-status"); // içindeki satır da aynı zeminde (bkz. TazeNav.dressStage)
    }
    if (desktop) {
      // Masaüstü: menü ağacı gezinmenin modeli olarak kalır (gizli); sayfalar pencerelerde, durum çubuğu görev çubuğunun içinde.
      split.exclude();
      this.__desktop = new ankamon.ui.desktop.Desktop(this, user, statusBar);
      this.add(this.__desktop.getSurface(), { edge: "center" });
    } else {
      this.add(statusBar, { edge: "south" });
    }

    // Bilerek yapılan yeniden yüklemeden (ör. Ayarlar'da tema değişimi) sonra aynı sayfaya dönülür
    // (kullanıcı isteği) — tek seferlik kayıt, okununca silinir; yoksa/izinsizse ağaçtaki ilk sayfa.
    let reopen = null;
    try {
      reopen = sessionStorage.getItem(ankamon.ui.Shell.REOPEN_KEY);
      sessionStorage.removeItem(ankamon.ui.Shell.REOPEN_KEY);
    } catch (e) {
      // sessionStorage erişilemiyor — ilk sayfaya düş.
    }
    this.__startHistory();
    // Tarayıcı yenilenince (F5) en son açık sayfa/sekmeye dönülür (kullanıcı isteği 2026-11-12): ağaçta her seçim
    // sessionStorage'a yazılır (bkz. __rememberNav) — sekmeye özel, sekme kapanınca unutulur.
    let lastNav = null;
    if (!reopen) {
      try {
        lastNav = JSON.parse(sessionStorage.getItem(ankamon.ui.Shell.LAST_NAV_KEY) || "null");
      } catch (e) {
        lastNav = null;
      }
    }
    // Kalkan "Ligler" sayfası (2026-12-17) saklı kalmış olabilir: __openPage onu Oturumlar ▸ Kullanımlar'a yönlendirir.
    const pageOf = id => ankamon.ui.Shell.PAGES.find(p => p.id === (id === "leagues" ? "sessions" : id));
    const reopenPage = reopen && pageOf(reopen);
    const lastPage = lastNav && lastNav.page && pageOf(lastNav.page);
    if (this.__desktop) {
      this.__desktop.start(reopenPage && this.__allowed(reopenPage) ? { page: reopen } : null);
    } else if (reopenPage && this.__allowed(reopenPage)) {
      this.__openPage({ page: reopen });
    } else if (lastPage && this.__allowed(lastPage)) {
      this.__openPage(lastNav);
    } else {
      const first = this.__tree.getRoot().getChildren()[0];
      if (first) {
        this.__tree.setSelection([first]);
      }
    }

    // Cihazlar grid'inin satır menüsündeki "Logları göster" buradan tetiklenir (bkz. page.Devices
    // __rowMenu) — sayfa nesnesine doğrudan referansı olmadığından mesaj veriyoluyla haberleşir.
    qx.event.message.Bus.subscribe(ankamon.ui.Shell.OPEN_LOGS, msg => this.__openLogsForDevice(msg.getData()));
    // StatusBar'ın sağ menüsündeki "Sistem logları"/"Komut logları" buradan tetiklenir — cihaz
    // süzgeci olmadan, yalnız ilgili moda geçer (bkz. __openLogsForDevice'daki cihazlı benzeri).
    qx.event.message.Bus.subscribe(ankamon.ui.Shell.OPEN_LOGS_MODE, msg => this.__openLogsMode(msg.getData()));
    // Sunucuyla bağlantı geri geldi (io.Connection): açık sayfa beklemeden tazelenir (kullanıcı isteği 2026-12-24).
    qx.event.message.Bus.subscribe(ankamon.io.Connection.RESTORED, this.__refreshOpenPage, this);
    // Genel bakış kartları (bkz. page.Dashboard __target) buradan sayfa/pencere açar.
    qx.event.message.Bus.subscribe(ankamon.ui.Shell.OPEN_PAGE, msg => this.__openPage(msg.getData()));
    // Varlık grupları: Varlıklar ▸ <grup> düğümleri sunucudaki gruplarla eşitlenir (açılışta ve grup değişince).
    qx.event.message.Bus.subscribe(ankamon.ui.network.Ops.GROUPS_CHANGED, msg => this.__syncAssetGroups(msg.getData().groups));
    const networkPage = ankamon.ui.Shell.PAGES.find(p => p.id === "network");
    // Üyelik/grup/grup yetkisi bu ya da başka bir oturumda değişti (ui.StatusBar sayacı, kullanıcı isteği 2026-12-07): sol menüdeki
    // grup düğümleri (üye sayısı, Oturumlar/Sensörler koşulları, yetkisi kalkan grup) beklemeden eşitlenir.
    qx.event.message.Bus.subscribe(ankamon.ui.network.Ops.MEMBERSHIP_CHANGED, () => {
      if (this.__allowed(networkPage)) {
        ankamon.io.Api.get("/network/groups")
          .then(data => qx.event.message.Bus.dispatchByName(ankamon.ui.network.Ops.GROUPS_CHANGED, { groups: data.groups || [] }))
          .catch(() => {});
      }
    });
    // Bir varlık açıldı/kapandı (ui.StatusBar imzası, kullanıcı isteği 2026-12-10): grup düğümlerindeki «(çevrim içi/toplam)»
    // sayısı tazelenir. Okuma sürerken gelen değişiklikler birleştirilir (tarama turu art arda yazabilir).
    qx.event.message.Bus.subscribe(ankamon.ui.network.Ops.ONLINE_CHANGED, () => {
      if (this.__allowed(networkPage)) {
        this.__refreshGroupOnlineCounts();
      }
    });
    // Bir cihazdan ilk sensör verisi geldi (ui.StatusBar imzası, kullanıcı isteği 2026-12-24): grubunun ve alt grubunun altında
    // «Sensörler» seçeneği sayfa yenilenmeden oluşur (grup listesindeki sensors sayısı → __groupSig → __groupNode).
    qx.event.message.Bus.subscribe(ankamon.ui.network.Ops.SENSORS_CHANGED, () => {
      if (this.__allowed(networkPage)) {
        this.__refreshGroupOnlineCounts();
      }
    });
    if (this.__allowed(networkPage)) {
      // Hata olsa da eşitlenir (boş): gruba bağlı, bekleyen sayfa (bkz. __pendingNav) yine açılsın.
      // Tazelemelerle aynı sırada (bkz. __refreshGroupOnlineCounts): geç gelen bu ilk yanıt daha yeni listenin üstüne yazmasın.
      const first = this.__groupCountsLoad = { again: false };
      ankamon.io.Api.get("/network/groups").then(data => this.__syncAssetGroups(data.groups || []))
        .catch(() => this.__syncAssetGroups([]))
        .finally(() => {
          this.__groupCountsLoad = null;
          if (first.again && !this.isDisposed()) {
            this.__refreshGroupOnlineCounts();
          }
        });
    } else {
      qx.event.Timer.once(() => this.__syncAssetGroups([]), this, 0);
    }
    // Ekran kutucuğundaki «Otomatik kurulumu açmak için tıklayın» bağlantısı (kullanıcı isteği 2026-12-24).
    ankamon.ui.devices.EkranIzlemeKvkk.listen(user);
    // Yeni katılan istemciler: sahibin ekranında sağ altta biriken bildirimler (kullanıcı isteği 2026-12-01).
    ankamon.ui.network.JoinedClientNotices.start(user);
    // Sekmeli sayfa sekmesini kendisi değiştirince (ör. Disk kullanımı ▸ Özet'te dilime tıklama) ağaçtaki
    // vurgu da o sekmenin yaprağına geçer.
    qx.event.message.Bus.subscribe(ankamon.page.Base.TAB_CHANGED, msg => {
      const { page: widget, tab } = msg.getData();
      if (this.isDisposed()) {
        return;
      }
      if (this.__desktop) {
        this.__desktop.tabChanged(widget, tab); // her pencerenin kendi sekmesi var; ağaç yalnız öndekini izler
        return;
      }
      const place = this.__place;
      const id = Object.keys(place.pages).find(k => place.pages[k] === widget);
      const page = id && ankamon.ui.Shell.PAGES.find(p => p.id === id);
      if (page && place.switch.current() === place.scrolls[id]) {
        // Grubun ekranındaki sayfada (Oturumlar) yaprak o grubundur; verilmezse yol eski sekmede kalıyordu.
        const node = this.__tree.getSelection()[0];
        this.__selectTabLeaf(page, tab, (node && node.getUserData("page") === page && node.getUserData("assetGroup")) || 0);
      }
    });
  },

  statics: {
    /**
     * Sayfaların durduğu yer: Standart modda tek (bütün sayfalar aynı yığında), masaüstünde pencere başına bir tane.
     * @param stack {qx.ui.container.Stack}
     * @param user {Map?} sayfalara verilecek kullanıcı (masaüstünde pencerenin kendi tercih katmanıyla — ui.desktop.PageWindow)
     * @return {Map} {stack, switch, user, pages, scrolls, seen} — son üçü sayfa kimliğine göre
     */
    createPlace(stack, user) {
      // geçişte içerik alanı hiç boş kalmaz (kullanıcı isteği 2026-12-23)
      return { stack, switch: new ankamon.ui.PageSwitch(stack), user: user || null, pages: {}, scrolls: {}, seen: {} };
    },

    /** Düğümün sol menüde görünen karşılığı: yalnız yol gösteriminde duran (pathOnly) sekmede onu taşıyan en yakın görünür düğüm. */
    menuNode(item) {
      let node = item;
      while (node && node.getUserData("pathOnly") && node.getParent()) {
        node = node.getParent();
      }
      return node;
    },

    /** Sol menü yazı ailesi: ankamon-mimari css/app.css --font ile aynı sıra. */
    NAV_FONT_FAMILY: ["Segoe UI Variable Text", "Segoe UI", "system-ui", "-apple-system", "Helvetica Neue", "Noto Sans", "Arial", "sans-serif"],

    /**
     * Eklentilerin sayfalarını (ankamon.ext.Extensions.addPage) PAGES'e katar — ağaç, yol gösterimi, OPEN_PAGE ve
     * sayfa sırası (nav_order) onları çekirdek sayfalarıyla aynı yoldan görür. Üst sayfası olmayan, kökte "Sistem"den
     * önce durur. Bir kez katılan (aynı id) yeniden katılmaz; çekirdek sayfa id'siyle çakışan yok sayılır.
     */
    mergeExtensionPages() {
      const S = ankamon.ui.Shell;
      const E = ankamon.ext.Extensions;
      E.pages().forEach(spec => {
        if (!spec || !spec.id || typeof spec.create !== "function" || S.PAGES.some(p => p.id === spec.id)) {
          return;
        }
        if (spec.icon) {
          S.ICON[spec.id] = spec.icon;
        }
        const system = S.PAGES.findIndex(p => p.id === "system");
        S.PAGES.splice(spec.parent || system < 0 ? S.PAGES.length : system, 0, spec);
      });
      // Sağlık ile Arıza ve servis, eklenti sayfalarının ardında, Sistem'in hemen önünde (kullanıcı isteği 2026-12-20).
      const last = ["anomalies", "arizaservis"].map(id => S.PAGES.find(p => p.id === id)).filter(Boolean);
      S.PAGES = S.PAGES.filter(p => !last.includes(p));
      S.PAGES.splice(S.PAGES.findIndex(p => p.id === "system"), 0, ...last);
      // Eklentilerin çekirdek sayfalarına sekmeleri (Extensions.addPageTab): ağaçta sayfanın sekme yaprağı olur, yetkisi
      // sayfanın features'ına katılır (yalnız o sekmeye yetkili kullanıcı da sayfayı görür). Sayfa başına bir kez sarılır.
      S.PAGES.forEach(page => {
        if (page.__extTabsMerged || !E.pageTabs(page.id).length) {
          return;
        }
        page.__extTabsMerged = true;
        const base = page.tabs;
        page.tabs = () => {
          const list = (typeof base === "function" ? base() : (base || [])).slice();
          E.pageTabs(page.id).forEach(t => {
            let at = t.before ? list.findIndex(x => x.key === t.before || x.label === t.before) : -1;
            if (at < 0) {
              at = list.findIndex(x => x.key === "help");
            }
            list.splice(at < 0 ? list.length : at, 0, { key: t.key, label: t.label, feature: t.feature });
          });
          return list;
        };
        const features = page.features || (page.feature ? [page.feature] : null);
        if (features) {
          E.pageTabs(page.id).forEach(t => {
            if (t.feature && !features.includes(t.feature)) {
              features.push(t.feature);
            }
          });
          page.features = features;
          delete page.feature;
        }
      });
    },

    /**
     * Kayıtlı sırayı uygular: kayıttakiler o sırayla; kayıtta olmayan (yeni sayfa, sekme, grup — ör. sonradan kurulan eklenti)
     * varsayılan sırada kendinden sonra gelen ilk kayıtlının önüne, yoksa sona (kullanıcı isteği 2026-12-04).
     * @param items {Array} varsayılan sırayla
     * @param keyOf {Function} öğe → kayıttaki anahtarı
     * @param saved {String[]} kayıtlı anahtarlar
     */
    mergeOrder(items, keyOf, saved) {
      const byKey = new Map(items.map(item => [keyOf(item), item]));
      const ordered = [...new Set(saved)].filter(key => byKey.has(key)).map(key => byKey.get(key));
      const known = new Set(ordered);
      items.forEach((item, i) => {
        if (!known.has(item)) {
          const next = items.slice(i + 1).find(other => known.has(other));
          ordered.splice(next ? ordered.indexOf(next) : ordered.length, 0, item);
        }
      });
      return ordered;
    },

    /** sessionStorage anahtarı: yeniden yüklemeden sonra açılacak sayfanın kimliği (bkz. construct). */
    REOPEN_KEY: "ankamon.reopenPage",
    /** sessionStorage anahtarı: ağaçta en son seçilen düğüm {page, tab?, group?} — tarayıcı yenilenince açılır. */
    LAST_NAV_KEY: "ankamon.lastNav",

    // Sol menü genişliği (piksel): varsayılan ve kayıtlı değerin uygulanacağı sınırlar.
    NAV_DEFAULT: 250,
    /** Menü yazı boyutu (px, kullanıcı isteği 2026-12-12): A− / A+ ile 1 px adımla; tercih users.ui_prefs["nav.fontSize"]. */
    /**
     * Sayfaların boşta önceden kurulması (bkz. __preloadSoon): kullanıcı bu kadar süre hiçbir şeye dokunmadıysa sıradaki sayfa
     * kurulur; dokunduysa bu kadar sonra yeniden bakılır.
     */
    PRELOAD_IDLE_MS: 3000,
    /**
     * Kurulan sayfanın tuttuğu sürenin kaç katı ara verilir (kullanıcı isteği 2026-12-24). Kurma sırasında fare simgesi ve hover
     * güncellenemez; ara sabit 200 ms iken açılıştan sonraki saniyeler art arda donmalarla geçiyordu.
     */
    PRELOAD_REST: 10,
    /** Menüdeki bir seçim art arda birkaç düğüm seçebilir (klasör → yaprağı → sekmesi): geçmişe bu süre sonunda tek kayıt yazılır. */
    HISTORY_MS: 60,
    /** Masaüstünde Geri'nin geriye doğru bakabildiği kayıt sayısı. */
    TRAIL: 40,
    NAV_FONT_DEFAULT: 13,
    NAV_FONT_MIN: 10,
    NAV_FONT_MAX: 20,
    NAV_MIN: 150,
    NAV_MAX: 600,

    // Metin tabanlı düğüm simgeleri (bkz. sınıf başı not). Boş: belirgin bir simge gerekmiyor.
    ICON: {
      dashboard: "◈", devices: "▭", logs: "▤", sessions: "♙", metrics: "∿", users: "◉", settings: "🎚",
      webshell: "▭", screen: "▣", screenControl: "🖱", reboot: "↻", filemanager: "▦", run: "▸", shutdown: "■", wol: "▲", edit: "✎", delete: "✕",
      info: "ℹ", backup: "⬇", copy: "⧉", distribute: "⇉", collect: "⇇", bulk: "⇄", wakeScreen: "☀", sleepScreen: "☾", screenLock: "🔐", screenUnlock: "🔓", cast: "⇪", logout: "⏏", lock: "🔒", password: "🔑", diagnose: "⚕", system: "⚙", diskusage: "⛁", software: "⬢",
      network: "⇆", subnet: "▫", taskmgr: "☷", anomalies: "✚", backups: "⛃", infra: "⚒",
      screenshot: "📷", keyboard: "⌨", mouse: "🖱", touch: "☝", unlockInput: "🔓", relay: "⇶", relayStop: "⏹", chat: "💬", web: "🌐", webFilter: "🛡", wifi: "📶", movements: "☰", measure: "📊"
    },

    /**
     * Sol menünün 1. ve 2. düzeyindeki HER seçenek simgelidir (kullanıcı isteği 2026-12-23; kart temalarında ui.TazeNav ICONS/
     * TAB_ICONS aynı kuralı SVG ile uygular). Sayfa düğümleri ICON'dan (noIcon yalnız 3. düzey ve altında geçerli); sekme
     * yaprakları buradan ("<sayfa id>:<sekme anahtarı>"); eşlenmemiş sekme TAB_ICON_DEFAULT, varlık grubu GROUP_ICON alır.
     */
    TAB_ICON: {
      "system:Genel": "ℹ", "system:Güncelle": "⟳", "system:Zamanlanmış görevler": "🕑", "system:Eklentiler": "📦",
      "diagnose:metrics": "∿", "diagnose:ahenk": "⚕", "diagnose:mimari": "🏙"
    },
    TAB_ICON_DEFAULT: "▫",
    GROUP_ICON: "📁",
    /** Simge alan en derin menü düzeyi (1 = kök). */
    ICON_DEPTH: 2,

    // Uzaktan işlemler kaldırıldı; işlevi Cihazlar sayfasına ve ağaç sağ menülerine taşındı.
    //
    // "sessions" (Oturumlar): cihazlarda greeter ile oturum açan GERÇEK kullanıcıların kaydı
    // (bkz. page.Sessions) — "users" (Kullanıcılar, Ankamon'un KENDİ arayüz hesapları, yalnız
    // admin) ile KARIŞTIRILMASIN diye bilerek ayrı/farklı adda bir sayfa; "logs" yetkisini paylaşır
    // (log'lardan türetilen veri olduğundan).
    // Buraya eklenen sayfa/alt sayfa/sekme ağaçla birlikte üst başlıktaki yol gösterimine ve açılır listelerine de
    // kendiliğinden girer (bkz. ui.ShellNavPath); sayfaya ayrıca başlık yazılmaz.
    PAGES: [
      // retap: ağaçta zaten seçili düğüme yeniden tıklamak sayfayı yeniler (sayfada "Yenile" düğmesi yok).
      // prefetch: menüde satıra basılınca önceden istenecek adresler — sayfanın _refresh'inin istedikleriyle AYNI (bkz. navPrefetch).
      { id: "dashboard", label: "Genel bakış", feature: "dashboard", retap: true, prefetch: () => ["/dashboard"], create: u => new ankamon.page.Dashboard(u) },
      // Cihazlar (kullanıcı isteği 2026-11-06): altında "Liste" (bu sayfa — liste/ekran seçimi sayfanın içinde, bkz.
      // page.Devices), Sensörler ve eklenti sekmeleri (Ahenk; "diagnose" sayfasının sekmeleri, inline). selfLeaf: sayfanın
      // kendisi ağaçta ilk alt seçenek olarak da durur; Cihazlar'a tıklamak onu seçer (varsayılan seçenek).
      // "Cihazlar" → "Bilgisayarlar" → "Ağ" (kullanıcı isteği 2026-11-09; kimlik "devices" kalır). Ağ envanteri sayfası
      // ("network") onun altında "Ağ" alt menüsü.
      // Ağ ▸ Liste (ağ envanteri, "network") + Ağ ▸ Akıllı Tahtalar (bu sayfa; eski adı "Liste") — kullanıcı isteği 2026-11-09.
      // 2026-11-23 (kullanıcı isteği): "Akıllı Tahtalar" sabit menü değil, bir VARLIK GRUBU. "Ağ" kökünün kendi yaprağı yok
      // (tıklanınca Varlıklar açılır); bu sayfa (araç çubuğu, Liste/Ekranlar) her grubun düğümünde o grubun üyeleriyle açılır
      // (setGroup — cihaz kaydı olmayan üyeler pasif satır, araç çubuğu yalnız yönetilebilirlerde). Bkz. __syncAssetGroups.
      { id: "devices", label: "Ağ", feature: "devices",
        prefetch: nav => (nav.group ? [`/devices?group=${nav.group}`, "/metrics/latest"] : []), create: u => new ankamon.page.Devices(u) },
      // parent: ağaçta o sayfanın düğümünün ALTINDA. Üst sayfa kullanıcıya kapalıysa kökte gösterilir — bkz. __createTree.
      // collapsed: kökte olsa da katlı başlar (uzun sekme listesi menüyü doldurmasın — bkz. __rememberOpen).
      // Sekmeleri ağaçta da (kullanıcı isteği: zaman çizelgesi sol menüden açılsın). key: Oturumlar sekmesinde
      // etiket, Zaman çizelgesinde userData "key" (eski adı "Kullanıcılar" — bkz. ui.sessions.Users).
      // groupScoped (kullanıcı isteği 2026-11-23): kökte değil, her varlık grubunun altında (grupta ≥1 yönetilebilir varlık
      // varsa) — sayfa o grubun cihazlarına süzülür (setGroup). Bkz. __groupNode. 2027-01-02 (kullanıcı isteği): sol menüde
      // görünmez, grubun ekranında alttaki sekmedir (groupScreens, ui.GroupScreenTabs); Sensörler de öyle.
      // defaultTab: Oturumlar düğümüne basınca her zaman Zaman çizelgesi açılır (hatırlanan son sekme değil).
      { id: "sessions", label: "Oturumlar", feature: "logs", collapsed: true, groupScoped: true, noIcon: true, tabsInPathOnly: true,
        create: u => new ankamon.page.Sessions(u),
        defaultTab: "timeline",
        // Zaman çizelgesi ilk alt seçenek (kullanıcı isteği 2026-11-23; sayfadaki sekme sırası da — page.Sessions).
        tabs: [{ key: "timeline", label: "Zaman çizelgesi" }, { key: "Oturumlar", label: "Oturumlar" }, { key: "movements", label: "Hareketler" },
          { key: "chat", label: "Sohbet geçmişi" },
          // Kullanımlar (kullanıcı isteği 2026-12-17): ayrı "Ligler" menüsü (2026-11-06) kalktı; kullanıcı / bilgisayar × kullanım /
          // teneffüs sıralamaları tek ekranda seçilir (ui.sessions.UsageRankings). Eski bağlantılar __openPage'de yönlenir.
          { key: "usage", label: "Kullanımlar" }] },
      // Sağlık: sorun tespiti (SSH denetimi) ile anomaliler (sürekli izleme) tek bölümde — bkz. page.Anomalies,
      // ui.health.Status. Kimlik "anomalies" kalır (nav_order, hatırlanan sekme); features: ikisinden biri yeterli, sekme
      // başına yetki sayfanın içinde. Eski "Bakım ▸ Bakım/Yardım" bağlantıları __openPage'de buraya yönlenir.
      // Etiket "Sağlık" (kullanıcı isteği 2026-11-10).
      // Eklentiler sekme ekleyebilir (Extensions.addPageTab "anomalies"; yetkisi features'a katılır — bkz. mergeExtensionPages).
      // Sekme başına yetki (kullanıcı isteği 2026-12-10): features = sekme yetkileri (herhangi biri sayfayı açar); requires = bulgu
      // yolları (sekme ancak biriyle birlikte — bkz. __tabsOf). Eski "anomalies"/"diagnose" yalnız hangi bulguların görüneceğidir.
      { id: "anomalies", label: "Sağlık", features: ["anomalies.status", "anomalies.reports", "anomalies.history", "anomalies.notify",
        "anomalies.kinds"], collapsed: true, create: u => new ankamon.page.Anomalies(u),
        // defaultTab: Sağlık düğümüne basınca her zaman Durum açılır (kullanıcı isteği 2026-11-24).
        defaultTab: "status",
        prefetch: nav => (nav.can("anomalies.status") ? ["/device-health"] : []),
        // Sekmeleri sol menüde görünmez, yalnız üst yol gösteriminde ve sayfanın sekme çubuğunda (kullanıcı isteği 2026-12-04 —
        // bkz. __buildNode tabsInPathOnly). Eklenti sayfaları da aynı bayrağı verebilir (Extensions.addPage).
        tabsInPathOnly: true,
        // Denetle = eski Denetle + Tara tek sekmede (kullanıcı isteği 2026-11-12; eski "Tarama" kimliği buraya yönlenir).
        tabs: [{ key: "status", label: "Durum", feature: "anomalies.status", requires: ["anomalies", "diagnose"] },
          { key: "reports", label: "Denetle", feature: "anomalies.reports", requires: ["anomalies", "diagnose"] },
          { key: "Geçmiş", label: "Rapor", feature: "anomalies.history", requires: ["anomalies"] },
          { key: "notifications", label: "Bildirimler", feature: "anomalies.notify", requires: ["anomalies"] }, { key: "help", label: "Yardım", requires: ["anomalies", "diagnose"] }] },
      // Bakım: "Sensörler" (Grafana) ve eklenti sekmeleri (ör. Ahenk) — bkz. page.Maintenance. Sorun tespiti raporu
      // "Sağlık"a taşındı. features: herhangi biri yeterli (sekme başına yetki sayfanın içinde). Sensörler ayrı menü öğesi DEĞİL (kullanıcı
      // isteği); eski {page: "metrics"} bağlantıları __openPage'de buraya yönlenir. id "diagnose" kalır
      // (nav_order / nav.open kayıtları). Oturumlar'ın altında (kullanıcı isteği).
      // tabs: sayfanın sekmeleri ağaçta düğümün ALT seçenekleri de (kullanıcı isteği); sayfadaki sekme çubuğu
      // görünür kalır ve ikisi eşzamanlıdır (yaprak → Base.selectTab, sekme → TAB_CHANGED ile ağaç vurgusu).
      // key = sekmenin kimliği — sayfadaki sekmenin userData "key"i ya da etiketiyle AYNI olmalı; feature /
      // admin: o sekmenin yetkisi (sayfanın kendi sekme yetkisiyle aynı). Fonksiyon da olabilir (dinamik liste).
      // features: Sensörler "metrics", eklenti sekmeleri (ör. Ahenk) "diagnose" ister (PAGES sınıf yüklenirken kurulur,
      // eklentiler sonra: liste sabit kalır).
      // Bakım ana menüsü kalktı (kullanıcı isteği 2026-11-06): sekmeleri (Sensörler, Ahenk…) inline — kendi düğümü olmadan
      // doğrudan Cihazlar'ın altında. Cihazlar kullanıcıya kapalıysa kökte kendi düğümüyle ("Sensörler") durur.
      // groupScoped (kullanıcı isteği 2026-11-23): sekmeleri her varlık grubunun altında yaprak — Sensörler (grupta ≥1 cihazdan
      // sensör verisi geldiyse), eklenti sekmeleri/Ahenk (grupta ≥1 akıllı tahta varsa). Bkz. __groupNode.
      { id: "diagnose", label: "Sensörler", features: ["metrics", "diagnose"], groupScoped: true, collapsed: true,
        create: u => new ankamon.page.Maintenance(u),
        prefetch: nav => (nav.tab === "metrics" ? ["/metrics/coverage"].concat(nav.group ? [`/devices?group=${nav.group}`] : []) : []),
        tabs: () => [{ key: "metrics", label: "Sensörler", feature: "metrics", wholeFacility: true }]
          .concat(ankamon.ext.Extensions.maintenanceTabs().map(t => ({ key: t.key, label: t.label, feature: t.feature }))) },
      // Loglar Sistem'in altında (kullanıcı isteği 2026-11-06); Sistem'e yetkisi olmayanlarda kökte (bkz. __createTree).
      // Sekmeleri (Sistem logları / Komut logları) ağaçta alt seçenek DEĞİL (kullanıcı isteği 2026-12-03): yalnız sayfanın sekme
      // çubuğunda; menüden her açılışta Sistem logları (defaultTab). OPEN_LOGS_MODE yine istenen sekmeyi açar (__openLogsPage).
      // Sekme başına yetki (kullanıcı isteği 2026-12-10): Sistem logları "logs.system", Komut logları "logs.command" (page.Logs
      // yalnız yetkili sekmeleri kurar); "logs" Oturumlar'ın yetkisi olarak kalır.
      { id: "logs", label: "Loglar", features: ["logs.system", "logs.command"], parent: "system", noIcon: true,
        create: u => new ankamon.page.Logs(u), defaultTab: "system" },
      // Ağ envanteri: bütün ağların cihazları tek listede (kullanıcı isteği 2026-11-09: ağ başına alt düğüm yok; ağ
      // işlemleri sayfadaki "Ağlar" düğmesinde — bkz. page.Network). Üst menü "Ağ"ın (devices) altında (kullanıcı isteği
      // 2026-11-09); o kullanıcıya kapalıysa kökte.
      // Ağ ▸ Varlıklar (kullanıcı isteği 2026-11-10: eski "Ağ ▸ Liste", simgesiz); first: üst düğümün kendi seçeneğinden
      // (Akıllı Tahtalar) önce. Akıllı Tahtalar listesi buradaki "Akıllı tahta" türlü satırlardan belirlenir (bkz. DevicesApi LISTED).
      // Ağ ▸ Varlıklar = bütün varlıklar (kullanıcı isteği 2026-11-10: "Varlıklar ▸ Tüm Varlıklar" alt düğümü kalktı). Kullanıcının
      // varlık grupları Ağ'ın DOĞRUDAN altında (bkz. __syncAssetGroups); grup seçilince AYNI sayfa o grubun üyelerine süzülür
      // (page.Network setGroup — kendi taraması yok, Varlıklar'dan türer).
      { id: "network", label: "Varlıklar", feature: "network", parent: "devices", first: true, noIcon: true,
        prefetch: nav => ["/network", `/network/devices?network=${nav.network}`, "/network/groups"].concat(nav.can("devices") ? ["/devices?all=1"] : []),
        create: u => new ankamon.page.Network(u) },
      // Ankamon'un kendi bakımı (genel durum, zamanlanmış görevler, eklentiler) — yalnız yönetici.
      // Sistem sayfasının sekmeleri ağaçta da alt seçenek (kullanıcı isteği 2026-11-13); anahtar = sekme etiketi (Base._rememberTab).
      // Servisler, Veritabanı, Yapılandırma (ve Yazılımlar) Altyapı'ya taşındı (kullanıcı isteği 2026-12-03 — aşağıda "infra").
      // Kontrollü kapatma (ui.system.Shutdown; kullanıcı isteği 2026-12-09) artık burada bir sekme değil: profil menüsünde
      // "Ankamon sunucusunu kapat" (kullanıcı isteği 2026-12-17; bkz. ui.profile.UserMenu, ui.system.ShutdownWindow).
      // Sekme başına Görür/Yönetir (kullanıcı isteği 2026-12-10; eskiden yalnız yönetici): page.System yalnız yetkili sekmeleri kurar.
      { id: "system", label: "Sistem", features: ["system.overview", "system.update", "system.schedules", "system.extensions"],
        retap: true, create: u => new ankamon.page.System(u),
        tabs: [["Genel", "system.overview"], ["Güncelle", "system.update"], ["Zamanlanmış görevler", "system.schedules"], ["Eklentiler", "system.extensions"]]
          .map(([label, feature]) => ({ key: label, label, feature })) },
      // Kullanıcılar ve Ayarlar "Sistem"in altında (kullanıcı isteği).
      // Disk kullanımı ve veri silme (eski açılır pencere — kullanıcı isteği: Sistem altında sayfa).
      // Sistem'in alt seçenekleri simgesiz (kullanıcı isteği 2026-11-10: noIcon).
      // Sekmeleri ağaçta alt seçenek DEĞİL (kullanıcı isteği 2026-11-27): yalnız sayfanın solundaki veri türü listesinde (ui.DiskUsageNav).
      // defaultTab: menüden her açılışta Özet (hatırlanan son sekme değil); OPEN_PAGE {diskUsage: mode} yine o sekmeyi açar
      // (page.DiskUsage.openWith).
      // Görür "diskusage", Yönetir (silme, indirme) "logs.manage" — kullanıcı isteği 2026-12-10.
      { id: "diskusage", label: "Disk kullanımı", feature: "diskusage", parent: "system", retap: true, noIcon: true, create: u => new ankamon.page.DiskUsage(u),
        defaultTab: "summary" },
      // Yedekler (kullanıcı isteği 2026-11-12): bütün yedeklemelerin kontrol paneli — plan, son sonuç, Şimdi al, veri
      // depolarının yedek kapsamı (bkz. page.Backups). Dosyaların kendisi Disk kullanımı ▸ Yedekler'de.
      { id: "backups", label: "Yedekler", feature: "backups", parent: "system", retap: true, noIcon: true,
        prefetch: () => ["/backups"], create: u => new ankamon.page.Backups(u) },
      // Altyapı (kullanıcı isteği 2026-12-03): Servisler, Veritabanı, Yapılandırma, Yazılımlar tek menü seçeneğinde sekmeli
      // (bkz. page.Infrastructure). Sekmeleri ağaçta alt seçenek DEĞİL, yalnız sayfanın sekme çubuğunda. Eski {page: "software"} ve
      // {page: "system", tab: Servisler/Veritabanı/Yapılandırma} bağlantıları __openPage'de buraya yönlenir.
      // afterTab: ağaçta Sistem'in sekme yaprakları ARASINDA, "Zamanlanmış görevler"in hemen ardından (Eklentiler'den önce).
      // Sekme başına yetki (kullanıcı isteği 2026-12-10): page.Infrastructure yalnız yetkili sekmeleri kurar.
      { id: "infra", label: "Altyapı", features: ["infra.services", "infra.database", "infra.config", "infra.software"], parent: "system",
        afterTab: "Zamanlanmış görevler", retap: true, noIcon: true, create: u => new ankamon.page.Infrastructure(u) },
      // Kullanıcılar: Hesaplar (yalnız yönetici) + Oturumlar ('logins'): features yöneticide her zaman
      // sağlanır; 'logins' yetkili kullanıcı sayfayı yalnız Oturumlar sekmesiyle görür (bkz. page.Users).
      // Sekmeleri ağaçta alt seçenek DEĞİL (kullanıcı isteği 2026-12-03): yalnız sayfanın sekme çubuğunda; menüden her
      // açılışta Hesaplar (defaultTab — sekme yoksa, ör. yalnız 'logins' yetkilide, sayfanın ilk sekmesi kalır).
      // users.create (kullanıcı isteği 2026-12-07): kullanıcı ekleyebilir yetkisi olan da görür (yalnız Hesaplar ▸ Ekle).
      { id: "users", label: "Kullanıcılar", features: ["logins", "users.create"], parent: "system", noIcon: true, create: u => new ankamon.page.Users(u),
        defaultTab: "users", prefetch: nav => (nav.can("users.create") ? ["/users"].concat(nav.can("network") ? ["/network/groups"] : []) : []) },
      // admin/feature yok: herkese açık (kendi tema tercihini herkes değiştirebilir); öteki bölümler kendi yetkisiyle görünür
      // (kullanıcı isteği 2026-12-22; page.Settings.TABS — sayfa ve ağaç aynı tablodan kurulur). Sistem'i göremeyen kullanıcıda
      // kökte durur (bkz. __createTree). Yalnız teması olan kullanıcıda sekme yok.
      // first: Sistem'in ilk alt seçeneği (kullanıcı isteği 2026-12-20).
      { id: "settings", label: "Ayarlar", parent: "system", first: true, noIcon: true, create: u => new ankamon.page.Settings(u),
        prefetch: nav => (ankamon.page.Settings.TABS.some(tab => tab[1].some(nav.can)) ? ["/settings"] : []),
        // "Ağ" (eski "Ağ arabirimleri" — kullanıcı isteği 2026-11-26; kayıtlı eski sekme anahtarı page.Settings'te eşlenir).
        // "Cihaz güveni" (kullanıcı isteği 2026-12-07): eskiden Cihaz erişimi'nden açılan pencere, artık sekme (ui.devices.SshTrustPanel;
        // eski adı "SSH güveni" — 2026-12-10, kayıtlı eski sekme anahtarı page.Settings'te eşlenir).
        // "Ders saatleri" ETAP eklentisine taşındı (kullanıcı isteği 2026-12-10; Sistem ▸ Eklentiler ▸ ETAP).
        tabs: () => ankamon.page.Settings.TABS.map(([label, features]) => ({ key: label, label, features })) }
    ],
    LOG_KINDS: [
      { label: "Sistem logları", mode: "system" },
      { label: "Komut logları", mode: "command" }
    ],

    // Devices grid'inin satır menüsü ve Genel bakış'ın hata/görev satırları, Loglar sayfasını bir cihaza
    // süzülmüş açmak için bu mesajı yayınlar (payload: device id ya da {deviceId, severity}) — bkz.
    // construct()'taki subscribe ve __openLogsForDevice.
    OPEN_LOGS: "ankamon.openLogs",
    // StatusBar'ın sağ menüsü, Loglar sayfasını cihaz süzgeci olmadan belirli bir modda açmak için
    // bu mesajı yayınlar (payload: "system"|"command") — bkz. __openLogsMode.
    OPEN_LOGS_MODE: "ankamon.openLogsMode",
    // {page: "devices"|"metrics"|"system", ...} sayfayı açar, kalan alanları sayfanın openWith()'ine
    // verir; {diskUsage: "metrics"|"queue"|"backups"|…} ise Disk kullanımı sayfasını o sekmede açar.
    OPEN_PAGE: "ankamon.openPage"
  },

  members: {
    __user: null,
    /** Standart modda bütün sayfaların yeri (bkz. createPlace): seen, kapsamında (grup/ağ) verisi en az bir kez gelmiş sekmelerdir. */
    __place: null,
    /** Masaüstü modu (ui.desktop.Desktop); Standart modda null. */
    __desktop: null,
    __stack: null,
    __tree: null,
    __navPane: null,
    __tazeNav: null,
    __navCollapsed: false,
    __navFilter: null,
    __navHandled: false,
    /** __begin ile başlayıp __open'a verilmemiş geçiş: {page, instant, seen}. */
    __entering: null,
    __preloading: false,
    __preloadTimer: null,
    __onPopState: null,
    __title: null,
    /** Bu sekmenin geçmişindeki yerimiz; geri dönülemeyecek durumda (açık pencere, kilit) aynı yere dönmek için. */
    __historyAt: 0,
    __trail: null,
    __historyTimer: null,
    __historyNav: null,
    /** Sıradaki geçmiş kaydı yeni giriş açmaz, bulunulan girişi günceller (ilk açılış, Geri/İleri ile gelinen sayfa). */
    __historyReplace: true,
    __navTinted: null,
    __navQuery: "",
    __autoFold: null,
    __navOpenSaved: null,
    __navHidden: null,
    __revealing: false,
    __silentTree: false,
    __justSelected: null,
    __sorter: null,
    __navMenu: null,
    __navPath: null,
    __pathOnlyHost: null,
    /** Grup ekranının alt sekmeleri (ui.GroupScreenTabs); masaüstünde her pencerenin kendininki var. */
    __groupTabs: null,
    __groupCountsLoad: null,

    /**
     * Ağaç düğümünün temadan gelen klasör/dosya resmini gizler: düğümde yalnız etiketteki kendi
     * Unicode simgesi kalır (kullanıcı isteği; bkz. ICON). icon=null ile değil child control'ü
     * dışlayarak: tema "opened" durumunda simgeyi kendisi yeniden atıyor, görünürlüğe ise dokunmuyor.
     */
    __hideThemeIcon(item) {
      item.getChildControl("icon").exclude();
    },

    /** Sekme yaprağının simge karakteri (1.–2. düzey; bkz. TAB_ICON): eşlenmemişse sekmenin kendi icon'u ya da varsayılan. */
    __tabIcon(page, tab) {
      const S = ankamon.ui.Shell;
      return S.TAB_ICON[`${page.id}:${tab.key}`] || tab.icon || S.TAB_ICON_DEFAULT;
    },

    __can(feature) {
      return this.__user.is_admin || this.__user.features.includes(feature);
    },

    /** Sayfanın kullanıcıya açık sekmeleri (ağaçtaki alt seçenekler — bkz. PAGES tabs). */
    __tabsOf(page) {
      const tabs = typeof page.tabs === "function" ? page.tabs() : (page.tabs || []);
      // requires: sekme ayrıca bu yetkilerden birini ister (ör. Sağlık sekmeleri bulgu yolunu — bkz. PAGES anomalies).
      return tabs.filter(tab => (tab.admin ? this.__user.is_admin : tab.features ? tab.features.some(f => this.__can(f)) : !tab.feature || this.__can(tab.feature))
        && (!tab.requires || tab.requires.some(f => this.__can(f)))
        // wholeFacility: bütün tesisi gösteren sekme; yalnız bazı varlık gruplarına yetkili kullanıcıda sunucu da reddeder.
        && !(tab.wholeFacility && this.__user.restricted));
    },

    __allowed(page) {
      if (page.admin) {
        return this.__user.is_admin;
      }
      if (page.features) {
        // Sekmeli sayfa, kişinin görebileceği hiçbir sekme yoksa boş açılıyordu (ör. bulgu yetkisi olmadan Sağlık; yetki denetimi 2026-12-24).
        return page.features.some(feature => this.__can(feature)) && !(Array.isArray(page.tabs) && page.tabs.length && !this.__tabsOf(page).length);
      }
      if (!page.feature) {
        return true; // ne admin ne feature: herkese açık sayfa (ör. Ayarlar — bkz. PAGES)
      }
      return this.__can(page.feature);
    },

    /**
     * Sol menünün üstündeki arama kutusu (kullanıcı isteği 2026-12-10): yazdıkça ağaç süzülür, eşleşen klasörler açılır;
     * kutu boşalınca menü kullanıcının önceki açık/kapalı düzenine döner (bkz. __filterTree). Enter ilk eşleşen seçeneği açar,
     * Esc kutuyu boşaltır. Kutu doluyken arka planı grid süzgeçleriyle aynı vurguyu alır (ui.table.ActiveFilterTint) ve
     * yanındaki simge düğmesi aramayı temizler (kullanıcı isteği 2026-12-11).
     */
    __createNavFilter() {
      // İç dolgu az: kutu daha narin görünür (kullanıcı isteği 2026-12-12). Kutu ve yanındaki düğmeler alçak (kullanıcı isteği
      // 2026-12-16): tema en az 32 px veriyordu; yükseklik menü yazı boyutuyla büyür (yazı kırpılmasın — bkz. sync).
      const field = new qx.ui.form.TextField().set({ placeholder: "Menüde ara…", liveUpdate: true, padding: [0, 6], minHeight: 0 });
      // Kutunun yazısı menüyle aynı: aile, boyut (menü boyutu — A−/A+) ve ağırlık (500) — bkz. __styleNavLevels.
      const setFieldFont = () => {
        const navFont = new qx.bom.Font();
        navFont.set({ family: ankamon.ui.Shell.NAV_FONT_FAMILY, size: this.__navFontSize() });
        navFont.setWeight("500");
        field.setFont(navFont);
      };
      setFieldFont();
      field.setToolTipText("Yazdıkça sol menü süzülür ve eşleşen bölümler açılır. Enter ilk eşleşeni açar, Esc aramayı temizler.");
      // Eklenti kancası «nav.search» (kullanıcı isteği 2026-12-22: god mode kelimesi menü arama kutusuna yazılınca tetiklenir):
      // bir eklenti metni üstlenirse kutu boşaltılır, menü süzülmez.
      field.addListener("changeValue", e => {
        const text = (e.getData() || "").trim();
        if (text && ankamon.ext.Extensions.handle("nav.search", text, this)) {
          this.__navHandled = true;
          field.setValue("");
          return;
        }
        this.__filterTree(e.getData() || "");
      });
      field.addListener("keypress", e => {
        const key = e.getKeyIdentifier();
        if (key === "Escape" && field.getValue()) {
          field.setValue("");
          e.stop();
        } else if (key === "Enter") {
          this.__openFirstNavMatch();
        }
      });
      this.__navFilter = field;
      const clear = new qx.ui.form.Button(ankamon.ui.devices.ActionIcons.svg("x", 14)).set({
        width: 28, minWidth: 28, minHeight: 0, padding: 0, center: true, focusable: false, enabled: false,
        toolTipText: "Menü aramasını temizle"
      });
      clear.getChildControl("label").set({ rich: true, width: 14 });
      clear.addListener("execute", () => {
        field.setValue("");
        field.focus();
      });
      field.addListener("changeValue", e => clear.setEnabled(!!e.getData()));
      ankamon.ui.table.ActiveFilterTint.attach(field, { note: "Menü süzülüyor — temizleyince bütün seçenekler görünür." });
      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(3)).set({ margin: [6, 8, 4, 8] });
      row.add(field, { flex: 1 });
      row.add(clear);
      // Menü yazı boyutu: bitişik küçük A− / A+ (kullanıcı isteği 2026-12-12). Sınırda ilgili düğme kapanır; ipucu geçerli boyutu söyler.
      const S = ankamon.ui.Shell;
      const step = (label, delta, tip) => {
        const b = new qx.ui.form.Button(label).set({ width: 26, minWidth: 26, minHeight: 0, padding: [0, 2], center: true, focusable: false });
        b.getChildControl("label").setFont("bold");
        b.setUserData("tip", tip);
        b.addListener("execute", () => this.__setNavFontSize(this.__navFontSize() + delta));
        return b;
      };
      const smaller = step("A−", -1, "Menü yazısını küçült");
      const larger = step("A+", +1, "Menü yazısını büyüt");
      const sync = () => {
        const size = this.__navFontSize();
        smaller.setEnabled(size > S.NAV_FONT_MIN);
        larger.setEnabled(size < S.NAV_FONT_MAX);
        [smaller, larger].forEach(b => b.setToolTipText(`${b.getUserData("tip")} (şimdi ${size} px)`));
        const height = Math.max(24, size + 11);
        [field, clear, smaller, larger].forEach(w => w.set({ height, maxHeight: height }));
        setFieldFont();
      };
      row.add(smaller);
      row.add(larger);
      this.__navFontSync = sync;
      sync();
      return row;
    },

    /** Menü yazı boyutu (px): kayıtlı tercih, sınırlar içinde; yoksa 13. */
    __navFontSize() {
      const S = ankamon.ui.Shell;
      const v = Math.round(Number(((this.__user && this.__user.ui_prefs) || {})["nav.fontSize"]));
      return v >= S.NAV_FONT_MIN && v <= S.NAV_FONT_MAX ? v : S.NAV_FONT_DEFAULT;
    },

    /** A− / A+: boyutu uygular (ağaç ve arama kutusu hemen), kullanıcı başına sunucuda saklar. */
    __setNavFontSize(size) {
      const S = ankamon.ui.Shell;
      size = Math.max(S.NAV_FONT_MIN, Math.min(S.NAV_FONT_MAX, size));
      if (size === this.__navFontSize()) {
        return;
      }
      const prefs = this.__user.ui_prefs || (this.__user.ui_prefs = {});
      prefs["nav.fontSize"] = size;
      ankamon.io.Api.put("/auth/prefs", { key: "nav.fontSize", value: size }).catch(() => {
        // kayıt başarısızsa yalnız kalıcılık kaybolur
      });
      this.__styleNavLevels();
      this.__navFontSync();
    },

    /** Menü araması karşılaştırması: Türkçe küçük harf, aksansız (ç→c, ğ→g, ı→i, ö→o, ş→s, ü→u), tek boşluk. */
    __navFold(text) {
      const plain = { ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u", â: "a", î: "i", û: "u" };
      return String(text || "").toLocaleLowerCase("tr").replace(/[çğıöşüâîû]/g, c => plain[c]).replace(/\s+/g, " ").trim();
    },

    /** Düğümün aranan metni: yol gösterimindeki ad (grup düğümünde sayısız ad) ya da etiket (HTML'siz). */
    __navItemText(item) {
      return item.getUserData("ankamon.navText") || String(item.getLabel() || "").replace(/<[^>]+>/g, "");
    },

    /**
     * Sol menü ağacını arama metnine göre süzer. Eşleşen düğüm ve altındakiler görünür; altında eşleşme olan klasör görünür ve
     * açılır; geri kalan her şey gizlenir. Metin boşalınca gizlenenler geri gelir ve aramanın açtığı klasörler eski hâline
     * döner. Açma/kapama __revealing altında yapılır: kullanıcının katlama tercihi (nav.open) KİRLENMEZ. Ağaç yeniden kurulursa
     * (grup düğümleri — __syncAssetGroups) arama yeniden uygulanır; yeni düğümlerin ilk durumu da ilk değişiklikten önce saklanır.
     */
    __filterTree(query) {
      if (!this.__tree) {
        return;
      }
      const needle = this.__navFold(query);
      this.__navQuery = needle;
      const root = this.__tree.getRoot();
      const wasRevealing = this.__revealing;
      this.__revealing = true;
      try {
        if (!needle) {
          (this.__navHidden || new Set()).forEach(n => !n.isDisposed() && n.setVisibility("visible"));
          (this.__navOpenSaved || new Map()).forEach((open, n) => !n.isDisposed() && n.setOpen(open));
          this.__navHidden = null;
          this.__navOpenSaved = null;
          this.__refreshTazeNav();
          return;
        }
        const saved = this.__navOpenSaved || (this.__navOpenSaved = new Map());
        const hidden = this.__navHidden || (this.__navHidden = new Set());
        const visit = (node, inside) => {
          const isRoot = node === root;
          const hit = !isRoot && this.__navFold(this.__navItemText(node)).includes(needle);
          let below = false;
          (node.getChildren ? node.getChildren() : []).forEach(child => {
            if (visit(child, inside || hit)) {
              below = true;
            }
          });
          if (isRoot) {
            return below;
          }
          if (inside || hit || below) {
            if (hidden.has(node)) {
              node.setVisibility("visible");
              hidden.delete(node);
            }
          } else if (node.getVisibility() !== "excluded") {
            node.setVisibility("excluded");
            hidden.add(node);
          }
          // Sekmeleri yalnız üst yol gösteriminde olan düğüm (tabsInPathOnly) hiç açılmaz; sekmesi eşleşirse kendisi görünür.
          if (node instanceof qx.ui.tree.TreeFolder && node.getChildren().length && !node.getUserData("pathOnlyHost")) {
            if (hit || below) {
              if (!saved.has(node)) {
                saved.set(node, node.getOpen());
              }
              node.setOpen(true);
            } else if (saved.has(node)) {
              node.setOpen(saved.get(node));
            }
          }
          return hit || below;
        };
        visit(root, false);
      } finally {
        this.__revealing = wasRevealing;
      }
      this.__refreshTazeNav();
    },

    /** Menü aramasında Enter: ağaç sırasıyla ilk eşleşen görünür seçenek açılır (sekmesi yol gösteriminde olanın düğümü). */
    __openFirstNavMatch() {
      const needle = this.__navQuery;
      if (!needle || !this.__tree) {
        return;
      }
      // Yalnız yol gösteriminde olan sekme düğümleri (pathOnly) hep gizlidir; eşleşirlerse görünür üst düğümleri açılır.
      const hit = this.__tree.getRoot().getItems(true, true).find(n => n !== this.__tree.getRoot() &&
        (n.getVisibility() !== "excluded" || n.getUserData("pathOnly")) && this.__navFold(this.__navItemText(n)).includes(needle));
      if (hit) {
        // Sekme düğümü seçilir (sayfa o sekmeyle açılır); vurguyu görünür üst düğüm alır (bkz. __markPathOnlyHost).
        this.__reveal(ankamon.ui.Shell.menuNode(hit));
        this.__tree.setSelection([hit]);
      }
    },

    // ---- «Ankamon Taze» sol menüsünün (ui.TazeNav) kullandığı yüzey: model ağaç, davranış aynı yoldan. ----

    /** @return {qx.ui.tree.Tree} gezinme modeli (düğümler, seçim, açık/kapalı durumu). */
    navTree() {
      return this.__tree;
    },

    /** @return {Map|null} grup kimliğinin sunucudan gelen kaydı. */
    navGroup(id) {
      return (this.__groupInfo && this.__groupInfo.get(id)) || null;
    },

    navFontSize() {
      return this.__navFontSize();
    },

    /**
     * Menü araması: gizli arama kutusu üzerinden (aynı süzme kuralları).
     * @return {Boolean} metni bir eklenti üstlendi mi («nav.search» kancası) — çağıran kendi kutusunu boşaltır
     */
    navSearch(text) {
      this.__navHandled = false;
      this.__navFilter.setValue(text);
      return this.__navHandled;
    },

    navSearchOpenFirst() {
      this.__openFirstNavMatch();
    },

    /**
     * Açık sayfa (ağaçtaki seçim) bu düğümün kendisi ya da altında mı. Açık düğüme yeniden tıklanınca katlanıp
     * katlanmayacağına bakılır (kullanıcı isteği 2026-12-25; yerleşik ağaç __installFoldOnRetap, kart menü ui.TazeNav).
     */
    isNavActiveWithin(item) {
      for (let n = this.__tree.getSelection()[0]; n; n = n.getParent()) {
        if (n === item) {
          return true;
        }
      }
      return false;
    },

    /**
     * Açık düğüme yeniden tıklamak onu katlar (kullanıcı isteği 2026-12-25: «Sistem menüsünün ağacı açıkken Sistem'e tekrar
     * tıklarsam katlansın; diğer seçeneklerde de»). Yalnız açık sayfa o düğümün içindeyken: başka sayfadayken açık bir düğüme
     * tıklamak olağan gezinmedir (sayfası açılır). Katlanırken seçim değişmez, sayfa yenilenmez: olaylar ağacın yakalama
     * evresinde durdurulur (seçim ağacın kendi pointerdown/tap dinleyicisinde değişir). Aç/kapa okuna basmak eskisi gibi.
     */
    __installFoldOnRetap() {
      const tree = this.__tree;
      let fold = null;
      const arrow = target => {
        for (let w = target; w && w !== tree; w = w.getLayoutParent && w.getLayoutParent()) {
          if (w instanceof qx.ui.tree.core.FolderOpenButton) {
            return true;
          }
        }
        return false;
      };
      tree.addListener("pointerdown", e => {
        fold = null;
        const item = tree.getTreeItem(e.getTarget());
        if (!item || item === tree.getRoot() || !item.isOpen() || !item.isOpenable() || item.getOpenSymbolMode() === "never"
          || (e.getButton && e.getButton() !== "left") || arrow(e.getTarget()) || !this.isNavActiveWithin(item)) {
          return;
        }
        fold = item;
        e.stopPropagation();
      }, this, true);
      tree.addListener("tap", e => {
        const item = fold;
        fold = null;
        if (!item || (this.__sorter && this.__sorter.justDragged()) || tree.getTreeItem(e.getTarget()) !== item) {
          return;
        }
        e.stopPropagation();
        item.setOpen(false);
      }, this, true);
    },

    /** Menü düğümüne tıklama: seçili değilse seçilir; seçiliyse ağaçtaki «yeniden tıklama» (yenile) davranışı. */
    navActivate(item) {
      if (this.__tree.isSelected(item)) {
        item.fireEvent("tap");
        return;
      }
      this.__reveal(item);
      this.__tree.setSelection([item]);
    },

    /**
     * Menünün boş yerine sağ tık menüsü (kullanıcı isteği 2026-12-20; yazı boyutu eskiden kart menünün profil menüsündeydi): yazı
     * boyutu, tema seçimine geçiş, sürükleyerek değiştirilmiş sırayı geri alma. Yerleşik ağaçta bölmenin sağ menüsüdür.
     */
    navMenu() {
      if (this.__navMenu) {
        return this.__navMenu;
      }
      const S = ankamon.ui.Shell;
      const menu = this.__navMenu = new qx.ui.menu.Menu();
      const item = (label, run) => {
        const b = new qx.ui.menu.Button(label).set({ font: "small", paddingTop: 2, paddingBottom: 2 });
        b.addListener("execute", run);
        menu.add(b);
        return b;
      };
      const step = delta => () => {
        this.__setNavFontSize(this.__navFontSize() + delta);
        this.__refreshTazeNav();
      };
      const larger = item("Menü yazısını büyüt", step(1));
      const smaller = item("Menü yazısını küçült", step(-1));
      menu.addSeparator();
      item("Görünüm temasını değiştir…", () => this.__openPage({ page: "settings", tab: "Görünüm" }));
      const reset = item("Varsayılan menü sırasına dön", () => this.__resetNavOrder());
      menu.addListener("appear", () => {
        larger.setEnabled(this.__navFontSize() < S.NAV_FONT_MAX);
        smaller.setEnabled(this.__navFontSize() > S.NAV_FONT_MIN);
        reset.setEnabled(this.__navOrderKeys().length > 0 || (this.__user.nav_order || []).length > 0);
      });
      return menu;
    },

    /** Seçeneğin menüde görünen kardeşleri (kendisi dahil), sırayla — sürükleyerek sıralama bunların arasındadır. */
    navSiblings(item) {
      return item.getParent().getChildren().filter(n => !n.getUserData("pathOnly") && n.getVisibility() !== "excluded");
    },

    /** Seçeneği kardeşi target'ın önüne/arkasına taşır ve sırayı kullanıcının hesabında saklar. */
    navMove(dragged, target, after) {
      const parent = target.getParent();
      if (dragged === target || dragged.getParent() !== parent) {
        return;
      }
      const order = parent.getChildren().filter(n => n !== dragged);
      order.splice(order.indexOf(target) + (after ? 1 : 0), 0, dragged);
      this.__setChildren(parent, order);
      this.__saveOrder(parent);
      this.__refreshTazeNav();
    },

    /** Sol menüyü simge şeridine katlar / açar; kullanıcı başına kaydedilir (ui_prefs["nav.collapsed"]). */
    setNavCollapsed(collapsed) {
      const prefs = this.__user.ui_prefs || (this.__user.ui_prefs = {});
      this.__navCollapsed = collapsed;
      if (collapsed) {
        const T = ankamon.ui.TazeNav;
        const w = (ankamon.theme.Registry.navSpec() || {}).railText ? T.RAIL_TEXT_WIDTH : T.RAIL_WIDTH;
        this.__navPane.set({ minWidth: w, maxWidth: w, width: w });
      } else {
        this.__navPane.set({ minWidth: null, maxWidth: null, width: this.__savedNavWidth() });
      }
      this.__tazeNav.setCollapsed(collapsed);
      if (!!prefs["nav.collapsed"] !== collapsed) {
        prefs["nav.collapsed"] = collapsed;
        ankamon.io.Api.put("/auth/prefs", { key: "nav.collapsed", value: collapsed }).catch(() => {});
      }
    },

    /** Kart menülü temaların (Ankamon Taze, Ankamon 1…10) genişliği ayrı saklanır; simge şeritli olanların (duo) ayrıca. */
    __navWidthKey() {
      const R = ankamon.theme.Registry;
      return !R.isTaze() ? "nav.width" : (R.navSpec() || {}).duo ? "nav.width.kartSeritli" : "nav.width.kart";
    },

    __defaultNavWidth() {
      const R = ankamon.theme.Registry;
      const T = ankamon.ui.TazeNav;
      return R.isTaze() ? T.PANE_WIDTH + ((R.navSpec() || {}).duo ? T.BAR_WIDTH : 0) : ankamon.ui.Shell.NAV_DEFAULT;
    },

    __savedNavWidth() {
      const NAV = ankamon.ui.Shell;
      return Math.min(NAV.NAV_MAX, Math.max(NAV.NAV_MIN, Number((this.__user.ui_prefs || {})[this.__navWidthKey()]) || this.__defaultNavWidth()));
    },

    __refreshTazeNav() {
      if (this.__tazeNav) {
        this.__tazeNav.scheduleRender();
      }
    },

    __createTree() {
      this.__tree = new ankamon.ui.NavTree().set({
        hideRoot: true,
        // Kök gizliyken birinci düzey klasörlerin (Bakım, Ağ, Sistem) aç/kapa oku yalnız bununla
        // çizilir; katlanabilirlik görünür olsun (kullanıcı isteği — durum __rememberOpen'da saklanır).
        rootOpenClose: true,
        backgroundColor: "app-nav",
        decorator: null // sağ kenar çizgisi bölmede (__navPane — arama kutusunu da kapsar)
      });
      const root = new qx.ui.tree.TreeFolder("root");
      this.__tree.setRoot(root);
      this.__createAutoFold(root);
      // Gizli kök HER ZAMAN açık (2026-11-24, Chrome'da sol menü bomboş): qx kökü yalnız bir öğe seçilince açar
      // (Tree._onChangeSelection); açılışta seçim olmazsa ya da birinci düzeyde klavyeyle ← iki kez basılınca
      // (seçim gizli köke çıkar, sonra kök kapanır) bütün menü görünmez kalıyordu — kökün oku gizli, geri açılamaz.
      root.setOpen(true);
      root.addListener("changeOpen", e => {
        if (!e.getData()) {
          root.setOpen(true);
        }
      });
      this.__tree.addListener("changeSelection", e => {
        const sel = e.getData()[0];
        if (sel === root) {
          const first = root.getChildren()[0];
          this.__tree.setSelection(first ? [first] : []);
        }
      });

      // groupScoped sayfalar sabit yerde değil, her varlık grubunun altında (bkz. __groupNode).
      const allowed = ankamon.ui.Shell.PAGES.filter(page => this.__allowed(page) && !page.groupScoped);
      // Üst sayfa kullanıcıya kapalıysa bir üstündekinin altına; hiçbiri açık değilse kökte (ör. Bakım kapalı → Anomaliler).
      const parentOf = page => {
        for (let id = page.parent; id;) {
          if (allowed.some(p => p.id === id)) {
            return id;
          }
          const up = ankamon.ui.Shell.PAGES.find(p => p.id === id);
          id = up && up.parent;
        }
        return null;
      };
      const childrenOf = id => allowed.filter(child => parentOf(child) === id);
      allowed.filter(page => !parentOf(page)).forEach(page => root.add(this.__buildNode(page, childrenOf)));
      // Bütün seçenekler, her düzeyde kardeşleri arasında sürüklenerek sıralanır (kullanıcı isteği 2026-12-20; ui.NavSorter).
      this.__applyOrder(root);
      this.__createSorter();
      // Aç/kapa oku (Fluent teması satır içi SVG çizer): satır içi SVG yazı taban çizgisine oturup okun aşağı kaymasına yol
      // açıyordu (kullanıcı bildirimi 2026-11-10: kapalı düğümün ▸'si yazının alt kenarına yakın) — ağaçta blok çizilir.
      if (!document.getElementById("ankamon-nav-tree-css")) {
        const style = document.createElement("style");
        style.id = "ankamon-nav-tree-css";
        // Satır ayırıcı (kullanıcı isteği 2026-12-15: «tree menüsünün satırları belli olsun»): her düğümün altında ince çizgi.
        // Sözde öğe — temanın seçili/üzerinde süsünü (CSS sınıfı) bozmaz; yarı saydam gri açık ve koyu temada okunur.
        style.textContent = ".ankamon-nav-tree svg{display:block;width:100%;height:100%}" +
          // Basılı satır: tıklamanın karşılığı hemen görülsün (kullanıcı isteği 2026-12-23).
          ".ankamon-nav-row:active{filter:brightness(.92)}" +
          ".ankamon-nav-row::after{content:'';position:absolute;left:0;right:0;bottom:0;height:1px;" +
          "background:rgba(128,128,128,.22);pointer-events:none}";
        document.head.appendChild(style);
      }
      this.__tree.getContentElement().addClass("ankamon-nav-tree");

      // Seçili düğüm (sayfa + sekme/grup) sekme oturumunda saklanır: tarayıcı yenilenince oraya dönülür (bkz. construct).
      this.__tree.addListener("changeSelection", e => this.__rememberNav(e.getData()[0]));
      this.__tree.addListener("changeSelection", () => this.__tintNavSelection());
      qx.theme.manager.Color.getInstance().addListener("changeTheme", () => qx.event.Timer.once(() => this.__tintNavSelection(), this, 0));
      this.__tree.addListener("changeSelection", e => this.__markPathOnlyHost(e.getData()));
      this.__tree.addListener("changeSelection", () => this.__updateGroupTabs());
      this.__installFoldOnRetap();
      this.__tree.addListener("changeSelection", e => {
        const item = e.getData()[0];
        if (this.__silentTree || !item || !item.getUserData("page")) {
          return;
        }
        this.__enter(item);
      });
      // Varlıklar zaten seçiliyken ona yeniden tıklamak bütün varlıkları gösterir (bkz. __showAllAssets).
      root.getItems(true).filter(n => this.__isAssetsNode(n)).forEach(n => n.addListener("tap", () => this.__showAllAssets(n)));
      // Üst başlıktaki yol gösterimi ağacı izler: yeni sayfa/sekme ağaca girince orada da kendiliğinden görünür.
      this.__navPath.attach(this.__tree, item => {
        this.__reveal(item);
        if (this.__isAssetsNode(item) && this.__tree.isSelected(item)) {
          this.__showAllAssets(item); // seçim değişmez, changeSelection gelmez
          return;
        }
        this.__tree.setSelection([item]);
      });
      // Seviyeye göre yazı: tema yazı tipleri ağaç görününce uygulanmış olur; tema değişince yeniden hesaplanır.
      this.__tree.addListenerOnce("appear", () => this.__styleNavLevels());
      const restyle = () => qx.event.Timer.once(() => this.__styleNavLevels(), this, 0);
      qx.theme.manager.Font.getInstance().addListener("changeTheme", restyle);
      qx.theme.manager.Appearance.getInstance().addListener("changeTheme", restyle);
      return this.__tree;
    },

    /**
     * Seçili menü seçeneğinin arka planı (kullanıcı isteği 2026-12-11: «aktif seçeneğin rengi biraz daha bariz belli olsun»):
     * temanın vurgu rengi (primary) menü zeminine (app-nav) açık temada %26, koyu temada %45 karıştırılır; öğenin kendi
     * backgroundColor'ı tema görünümünü ezer. Önceki seçili öğenin rengi sıfırlanır.
     */
    __tintNavSelection() {
      const prev = this.__navTinted;
      if (prev && !prev.isDisposed()) {
        prev.resetBackgroundColor();
        prev.getChildControl("label").resetTextColor();
      }
      this.__navTinted = null;
      if (this.__tree) {
        this.__keepReadable(this.__tree, "app-nav"); // «Dark» teması ağaca yazı rengi vermiyor, koyu üstüne siyahtı
      }
      const item = this.__tree && ankamon.ui.Shell.menuNode(this.__tree.getSelection()[0]);
      if (!item || item.isDisposed()) {
        return;
      }
      item.syncAppearance(); // seçim durumu görünüme henüz işlenmemiş olabilir
      const C = qx.util.ColorUtil;
      const M = qx.theme.manager.Color.getInstance();
      const rgbOf = (value, fallback) => {
        try {
          return C.stringToRgb(M.resolve(value) || fallback).slice(0, 3);
        } catch (e) {
          return C.cssStringToRgb(fallback).slice(0, 3);
        }
      };
      const bg = rgbOf("app-nav", "#f3f3f3");
      const accent = rgbOf("primary", "#0067c0");
      const dark = (0.2126 * bg[0] + 0.7152 * bg[1] + 0.0722 * bg[2]) / 255 < 0.5;
      // Mobil temada seçili satır mobil listenin etkin öğesi gibi tam vurgu rengi (yazı beyaz — bkz. theme.AppearanceMobile).
      const mix = ankamon.theme.Registry.isTouch() ? 1 : dark ? 0.45 : 0.26;
      const tint = C.rgbToHexString(bg.map((v, i) => Math.round(v * (1 - mix) + accent[i] * mix)));
      item.setBackgroundColor(tint);
      this.__navTinted = item;
      // Satırı degradeyle (Modern, Graydient…) ya da etiketin zeminiyle (Classic) boyayan temada bu zemin örtülür, yazı temanındır.
      const D = item.getDecorator();
      const styles = D ? qx.theme.manager.Decoration.getInstance().resolve(D).getStyles() : {};
      const label = item.getChildControl("label"); // seçili yazı rengini temalar etikete verir
      label.syncAppearance();
      if (!label.getBackgroundColor() && !styles.background && !styles.backgroundImage) {
        this.__keepReadable(label, tint);
      }
    },

    /**
     * Temanın yazısı bu zeminde okunmuyorsa (karşıtlık < 4,5) okunan bir renk verir (2026-12-24): açık temaların seçili menü yazısı
     * beyazdır, yukarıdaki soluk zeminde seçilmiyordu.
     */
    __keepReadable(widget, bg) {
      const S = ankamon.theme.SemanticColor;
      widget.resetTextColor();
      widget.syncAppearance();
      if (S.contrast(widget.getTextColor() || "#000000", bg) < 4.5) {
        widget.setTextColor(S.readableOn(bg));
      }
    },

    /**
     * Ana menü yazısı: Mimari eklentisinin ikinci araç çubuğundaki (şerit) yazı — aynı aile, 13 px (kullanıcı isteği 2026-12-11: 12 px'ten 1 punto
     * büyütüldü), ağırlık 500; eklenti kurulu olmasa da geçerli. Seviyeler: 1. seviye kalın, 3. ve daha derini 1 px küçük (kullanıcı isteği).
     * Renk ve gölge temanın ağaç yazısından korunur.
     */
    __styleNavLevels() {
      const fonts = qx.theme.manager.Font.getInstance();
      const style = (item, depth) => {
        const label = item.getChildControl("label");
        label.resetFont(); // temanın yazısına dön (tema değişmiş olabilir)
        let base = label.getFont() || item.getFont() || "default";
        base = typeof base === "string" ? fonts.resolve(base) : base;
        const font = new qx.bom.Font();
        if (base instanceof qx.bom.Font) {
          ["color", "textShadow"].forEach(key => {
            const value = base.get(key);
            if (value !== null && value !== undefined) {
              font.set(key, value);
            }
          });
        }
        // A− / A+ (kullanıcı isteği 2026-12-12); 3. ve daha derin seviye 1 px küçük. Mobil temada 2 px büyük (dokunmatik).
        const baseSize = this.__navFontSize() + (ankamon.theme.Registry.isTouch() ? 2 : 0);
        font.set({ family: ankamon.ui.Shell.NAV_FONT_FAMILY, size: depth > 2 ? baseSize - 1 : baseSize });
        font.setWeight(depth === 1 ? "bold" : "500");
        label.setFont(font);
      };
      const walk = (parent, depth) => parent.getChildren().forEach(item => {
        style(item, depth);
        item.getContentElement().addClass("ankamon-nav-row"); // satır ayırıcı çizgi (bkz. ankamon-nav-tree-css)
        walk(item, depth + 1);
      });
      walk(this.__tree.getRoot(), 1);
    },

    /**
     * Klasör düğümünün açık/kapalı durumu kullanıcı başına sunucuda (users.ui_prefs["nav.open"] =
     * {sayfa id: bool}, bkz. AuthApi::prefs — menü genişliği "nav.width" ile aynı yol): girişte
     * uygulanır (kayıt yoksa kök klasörler açık, alt klasörler kapalı), kullanıcı katlayıp açtıkça
     * kaydedilir.
     */
    __rememberOpen(folder, id) {
      const prefs = this.__user.ui_prefs || (this.__user.ui_prefs = {});
      const saved = (prefs["nav.open"] || {})[id];
      // Varsayılan (kullanıcı isteği): kök (1. seviye) klasörler açık; 2. seviye klasörler (alt sayfalar —
      // sekmeleri alt seçenek olan Bakım, Loglar, Kullanıcılar, Ayarlar…) kapalı, yani 2'den
      // derin menü seviyeleri katlı başlar.
      const page = ankamon.ui.Shell.PAGES.find(p => p.id === id);
      folder.setOpen(saved === undefined ? !(page && (page.parent || page.collapsed)) : !!saved);
      folder.addListener("changeOpen", e => {
        this.__autoFold.changed(folder, e.getData());
        if (this.__revealing) {
          return; // bkz. __reveal: gezinme için açılış kullanıcı tercihi sayılmaz
        }
        const open = { ...(prefs["nav.open"] || {}), [id]: e.getData() };
        prefs["nav.open"] = open;
        ankamon.io.Api.put("/auth/prefs", { key: "nav.open", value: open }).catch(() => {});
      });
    },

    /** Açılan düğüm menüyü taşırınca eskiden açılmış Oturumlar'ı, yetmezse grupları katlar (bkz. ui.NavAutoFold). */
    __createAutoFold(root) {
      const taze = () => (this.__tazeNav && !this.__navCollapsed ? this.__tazeNav : null);
      this.__autoFold = new ankamon.ui.NavAutoFold({
        root: () => root,
        selection: () => this.__tree.getSelection()[0] || null,
        active: () => !this.__navQuery && !this.__navCollapsed,
        quietly: work => {
          const before = this.__revealing;
          this.__revealing = true;   // kullanıcı tercihi (nav.open) sayılmaz — bkz. __rememberOpen
          try {
            work();
          } finally {
            this.__revealing = before;
          }
        },
        overflow: () => {
          if (taze()) {
            return taze().overflow();
          }
          qx.ui.core.queue.Manager.flush();
          const pane = this.__tree.getChildControl("pane");
          return pane.getBounds() ? pane.getScrollSize().height - pane.getInnerSize().height : 0;
        },
        show: node => {
          if (taze()) {
            taze().showBranch(node);
          } else if (node.getBounds()) {
            const kids = node.getOpen() ? node.getChildren() : [];
            [kids[kids.length - 1], node].filter(Boolean).forEach(n => this.__tree.scrollChildIntoViewY(n, null, true));
          }
        }
      });
    },

    /**
     * Program bir alt düğümü seçerken (Genel bakış bağlantısı, "Logları göster") kapalı üst klasörleri
     * açar ki seçim görünsün; bu açılış kullanıcının katlama tercihi olarak KAYDEDİLMEZ.
     */
    __reveal(item) {
      this.__revealing = true;
      try {
        for (let p = item.getParent(); p && p !== this.__tree.getRoot(); p = p.getParent()) {
          p.setOpen(true);
        }
      } finally {
        this.__revealing = false;
      }
    },

    /**
     * Bir sayfanın ağaç düğümü: alt sayfaları varsa klasör (kendisine tıklamak yine sayfayı açar). Alt sayfalar
     * sekme yapraklarından SONRA, kendi alt sayfalarıyla (iç içe — ör. Bakım ▸ Anomaliler).
     * @param childrenOf {Function} sayfa id → ağaçta altında duracak sayfalar
     */
    __buildNode(page, childrenOf, depth = 1) {
      const S = ankamon.ui.Shell;
      const all = childrenOf(page.id);
      // inline alt sayfa: kendi düğümü yok, sekmeleri doğrudan bu düğümün altında (ör. Cihazlar ▸ Sensörler/Ahenk).
      const children = all.filter(child => !child.inline);
      const inlineTabs = all.filter(child => child.inline).flatMap(child => this.__tabsOf(child).map(tab => ({ page: child, tab })));
      // noIcon: düğüm simgesiz (ICON'daki karakter sağ menüler vb. için kalır) — yalnız 3. düzey ve altında; 1. ve 2. düzey
      // her zaman simgeli (kullanıcı isteği 2026-12-23, bkz. TAB_ICON).
      const label = `${page.noIcon && depth > S.ICON_DEPTH ? "" : S.ICON[page.id] || (depth <= S.ICON_DEPTH ? S.TAB_ICON_DEFAULT : "")} ${page.label}`.trim();
      const tabs = this.__tabsOf(page).map(tab => ({ page, tab }));
      const branch = children.length || tabs.length || inlineTabs.length || page.selfLeaf;
      const node = branch ? new qx.ui.tree.TreeFolder(label) : new qx.ui.tree.TreeFile(label);
      this.__hideThemeIcon(node);
      node.setUserData("page", page);
      // tabsInPathOnly (kullanıcı isteği 2026-12-04 — Sağlık, Arıza ve servis, Demirbaş): sekme yaprakları ağaçta durur ama
      // sol menüde GÖRÜNMEZ — düğüm hep kapalı, aç/kapa oku yok. Yaprakları üst başlıktaki yol gösterimi okur (ui.ShellNavPath:
      // "Ankamon > Sağlık > Durum", Sağlık'a tıklayınca sekmeler listelenir); sekme seçilince soldaki vurgu düğümün kendisinde
      // (bkz. __markPathOnlyHost). Alt sayfası olan düğümde uygulanmaz (alt sayfalar da gizlenirdi).
      const pathOnly = !!page.tabsInPathOnly && !children.length && !page.selfLeaf && (tabs.length || inlineTabs.length) > 0;
      if (pathOnly) {
        this.__sealFolder(node);
      }
      if (page.retap) {
        this.__addRetap(node);
      }
      // first: true alt sayfalar üst düğümün kendi seçeneğinden (selfLeaf) ÖNCE (ör. Ağ ▸ Liste, Akıllı Tahtalar).
      children.filter(child => child.first).forEach(child => node.add(this.__buildNode(child, childrenOf, depth + 1)));
      // underSelf: alt sayfa / satır içi sekme üst düğümün kendi seçeneğinin (selfLeaf) ALTINDA (ör. Ağ ▸ Akıllı Tahtalar ▸
      // Ahenk); o zaman kendi seçeneği de klasör olur (kendisine tıklamak yine sayfayı açar).
      const underSelf = page.selfLeaf ? children.filter(child => child.underSelf && !child.first) : [];
      const underSelfTabs = page.selfLeaf && inlineTabs.some(({ tab }) => tab.underSelf);
      let selfNode = null;
      if (page.selfLeaf) {
        // Sayfanın kendisi ilk alt seçenek (ör. Cihazlar ▸ Liste): üst düğüme tıklamak bunu seçer (bkz. changeSelection).
        const selfLabel = depth + 1 <= S.ICON_DEPTH ? `${S.ICON[page.id] || S.TAB_ICON_DEFAULT} ${page.selfLeaf}` : page.selfLeaf;
        const self = underSelf.length || underSelfTabs ? new qx.ui.tree.TreeFolder(selfLabel) : new qx.ui.tree.TreeFile(selfLabel);
        selfNode = self;
        this.__hideThemeIcon(self);
        self.setUserData("page", page);
        self.setUserData("self", true);
        this.__addRetap(self);
        node.add(self);
        node.setUserData("selfLeaf", self);
        if (self instanceof qx.ui.tree.TreeFolder) {
          this.__rememberOpen(self, `${page.id}.self`);
        }
      }
      // Sekmeler alt seçenek: seçilince sayfa o sekmede açılır; seçiliyken yeniden tıklamak sayfayı yeniler.
      // tab.group: aynı gruptaki sekmeler o adlı bir ara düğümün altında (eklenti sayfaları için; çekirdekte kullanan yok); ara
      // düğüme tıklamak ilk sekmesini açar (selfLeaf gibi vurgu ona geçer).
      const groups = {};
      // afterTab: alt sayfa düğümü bu sayfanın o sekme yaprağının hemen ardında (ör. Sistem ▸ Zamanlanmış görevler, Altyapı,
      // Eklentiler — kullanıcı isteği 2026-11-26). Sekme kullanıcıya kapalıysa alt sayfa olağan yerinde (sonda) kalır.
      const afterTab = children.filter(child => child.afterTab && !child.first && tabs.some(({ tab }) => tab.key === child.afterTab));
      tabs.concat(inlineTabs).forEach(({ page: owner, tab }) => {
        // Yaprağın düzeyi: doğrudan düğümün altında depth+1; kendi seçeneğinin ya da sekme grubunun altında depth+2.
        const leafDepth = depth + (tab.group || (tab.underSelf && selfNode) ? 2 : 1);
        const leaf = new qx.ui.tree.TreeFile(leafDepth <= S.ICON_DEPTH ? this.__tabIcon(owner, tab) + " " + tab.label : tab.label);
        leaf.setUserData("ankamon.navText", tab.label);
        this.__hideThemeIcon(leaf);
        leaf.setUserData("page", owner);
        leaf.setUserData("tab", tab.key);
        if (pathOnly) {
          leaf.setUserData("pathOnly", true);
        }
        this.__addRetap(leaf);
        if (!tab.group) {
          (tab.underSelf && selfNode ? selfNode : node).add(leaf);
          if (owner === page && !tab.underSelf) {
            afterTab.filter(child => child.afterTab === tab.key).forEach(child => node.add(this.__buildNode(child, childrenOf, depth + 1)));
          }
          return;
        }
        let group = groups[tab.group];
        if (!group) {
          group = groups[tab.group] = new qx.ui.tree.TreeFolder(depth + 1 <= S.ICON_DEPTH ? `${S.GROUP_ICON} ${tab.group}` : tab.group);
          group.setUserData("ankamon.navText", tab.group);
          this.__hideThemeIcon(group);
          group.setUserData("page", owner);
          group.setUserData("tab", tab.key);
          group.setUserData("group", true);
          group.setUserData("selfLeaf", leaf);
          node.add(group);
          this.__rememberOpen(group, `${page.id}.${tab.group}`);
        }
        group.add(leaf);
      });
      underSelf.forEach(child => selfNode.add(this.__buildNode(child, childrenOf, depth + 2)));
      children.filter(child => !child.first && !underSelf.includes(child) && !afterTab.includes(child)).forEach(child => node.add(this.__buildNode(child, childrenOf, depth + 1)));
      if (branch && !pathOnly) {
        this.__rememberOpen(node, page.id);
      }
      return node;
    },

    /** Altındakilerin hiçbiri sol menüde görünmeyen düğüm (pathOnly): hep kapalı durur, aç/kapa oku yoktur. */
    __sealFolder(node) {
      node.setUserData("pathOnlyHost", true);
      node.setOpenSymbolMode("never");
      node.setOpen(false);
      node.addListener("changeOpen", e => {
        if (e.getData()) {
          node.setOpen(false); // qx seçimde üst klasörleri açar (Tree._onChangeSelection), __reveal de: hep kapalı kalır
        }
      });
    },

    /**
     * Seçim sol menüde görünmeyen bir sekme yaprağındaysa (tabsInPathOnly — bkz. __buildNode; grup ekranının alt sekmeleri) vurgu
     * menüde görünen en yakın üst düğüme verilir (qx'in seçim görünümü "selected" durumudur); seçim başka yere geçince kaldırılır.
     */
    __markPathOnlyHost(selection) {
      const item = selection[0];
      const host = item && item.getUserData("pathOnly") ? ankamon.ui.Shell.menuNode(item) : null;
      if (this.__pathOnlyHost && this.__pathOnlyHost !== host && !selection.includes(this.__pathOnlyHost) && !this.__pathOnlyHost.isDisposed()) {
        this.__pathOnlyHost.removeState("selected");
      }
      this.__pathOnlyHost = host;
      if (host) {
        host.addState("selected");
      }
    },

    // ---- grup ekranının alt sekmeleri (kullanıcı isteği 2027-01-02) ----

    /**
     * Varlık grubunun ekranındaki sekmeler, çubuktaki sırayla. Oturumlar ve Sensörler yalnız koşulu sağlanınca vardır (bkz.
     * __groupNode: ağaçta düğümü olan sekme burada da vardır, koşul tek yerde durur).
     * @return {Array} [{key, label, icon, tip, page, tab?}] — grup yoksa boş
     */
    groupScreens(group) {
      const info = group && this.navGroup(group);
      if (!info) {
        return [];
      }
      const nodes = this.__groupScreenNodes(group);
      const has = (page, tab) => nodes.some(n => n.getUserData("page").id === page && (!tab || n.getUserData("tab") === tab));
      return [{ key: "devices", label: "Cihazlar", icon: "smartBoard", page: "devices", tip: `${info.name} grubunun cihazları: liste ve ekranlar` }]
        .concat(has("sessions") ? [{ key: "sessions", label: "Oturumlar", icon: ankamon.ui.TazeNav.ICONS.sessions || "history", page: "sessions",
          tip: "Grubun cihazlarında kimin, ne zaman, ne kadar oturum açtığı: zaman çizelgesi, liste, kullanımlar" }] : [])
        .concat(has("diagnose", "metrics") ? [{ key: "metrics", label: "Sensörler", icon: "temperature", page: "diagnose", tab: "metrics",
          tip: "Grubun cihazlarının sıcaklık, işlemci, bellek, disk ve ağ grafikleri" }] : []);
    },

    /** Grup düğümünün menüde görünmeyen, ekranındaki sekmelere karşılık gelen alt düğümleri. */
    __groupScreenNodes(group) {
      const node = this.__tree.getRoot().getItems(true).find(n => n.getUserData("groupSig") && n.getUserData("assetGroup") === group);
      return node ? node.getChildren().filter(n => n.getUserData("pathOnly")) : [];
    },

    /** Sayfa (ve sekmesi) grup ekranının hangi sekmesi; hiçbiri değilse null (ör. Ahenk). */
    groupScreenKey(page, tab) {
      return page === "devices" || page === "sessions" ? page : page === "diagnose" && (tab || "metrics") === "metrics" ? "metrics" : null;
    },

    /**
     * Alt sekmeye basıldı: sayfası aynı grupla açılır. Oturumlar'a dönüşte o grupta en son bakılan iç sekme (ör. Kullanımlar)
     * açılır, ilk gelişte Zaman çizelgesi.
     * @param place {Map?} sayfaların yeri (masaüstünde çubuğun penceresininki — createPlace)
     */
    openGroupScreen(group, key, place = this.__place) {
      const screen = this.groupScreens(group).find(s => s.key === key);
      if (!screen) {
        return;
      }
      const seen = place.seen[screen.page];
      const widget = place.pages[screen.page];
      const tab = screen.tab || (key === "sessions" ? (widget && seen && seen.scope === `g${group}` && widget.currentTab()) || "timeline" : null);
      const nodes = this.__tree.getRoot().getItems(true).filter(n => n.getUserData("assetGroup") === group &&
        n.getUserData("page") && n.getUserData("page").id === screen.page);
      const node = nodes.find(n => (n.getUserData("tab") || null) === tab) || nodes[0];
      if (node && this.__desktop) {
        this.navOpen(node);
      } else if (node && !this.__tree.isSelected(node)) {
        this.__tree.setSelection([node]);
      }
    },

    /** Standart modda alt sekme çubuğu: seçili düğümün grubuna ve sayfasına göre. */
    __updateGroupTabs() {
      const item = this.__tree && this.__tree.getSelection()[0];
      if (!this.__groupTabs || this.__desktop) {
        return;
      }
      const group = (item && item.getUserData("assetGroup")) || 0;
      const key = item && item.getUserData("page") ? this.groupScreenKey(item.getUserData("page").id, item.getUserData("tab")) : null;
      this.__groupTabs.setUserData("ankamon.group", group);
      this.__groupTabs.present(group && key ? this.groupScreens(group) : [], key);
    },

    /** Ağ ▸ Varlıklar düğümü (bütün varlıklar). */
    __isAssetsNode(n) {
      return !!n && !n.getUserData("assetGroup") && !!n.getUserData("page") && n.getUserData("page").id === "network";
    },

    /**
     * Zaten seçili Varlıklar düğümüne yeniden tıklamak (ya da üst yol menüsünden seçmek) BÜTÜN varlıkları gösterir (kullanıcı
     * isteği 2026-12-10): grup düğümünün «Grubu düzenle (Varlıklar'da)…» maddesi sayfayı o gruba süzer ama ağaçta Varlıklar
     * seçili kalır — seçim değişmediğinden changeSelection gelmiyor, sayfa grupta kalıyordu. Varlıklar görünümünün kayıtlı sütun
     * süzgeçleri yine uygulanır (page.Network setGroup).
     */
    __showAllAssets(item) {
      const page = item.getUserData("page");
      const widget = this.__placeOf(page).pages[page.id];
      if (widget && typeof widget.setGroup === "function" && this.__tree.isSelected(item)) {
        widget.setGroup(0);
      }
    },

    /** Yerleşik ağaçta sürükleyerek sıralama (kart menüde ui.TazeNav kendi satırlarıyla aynısını kurar). */
    __createSorter() {
      const tree = this.__tree;
      const paneEl = () => tree.getChildControl("pane").getContentElement().getDomElement();
      this.__sorter = new ankamon.ui.NavSorter({
        scroller: paneEl,
        itemAt: target => {
          for (let w = qx.ui.core.Widget.getWidgetByElement(target); w && w !== tree; w = w.getLayoutParent()) {
            if (w instanceof qx.ui.tree.core.FolderOpenButton) {
              return null;
            }
            if (w instanceof qx.ui.tree.core.AbstractTreeItem) {
              return w;
            }
          }
          return null;
        },
        siblings: item => this.navSiblings(item),
        block: item => [item, item.hasChildrenContainer() ? item.getChildrenContainer() : null]
          .map(w => w && w.isSeeable() ? w.getContentElement().getDomElement() : null),
        commit: (item, target, after) => {
          this.navMove(item, target, after);
          qx.ui.core.queue.Manager.flush();
        },
        done: () => {}
      });
      tree.addListenerOnce("appear", () => this.__sorter.attach(paneEl()));
      // Dokunmatikte kısa sürükleme de "tap" üretir: seçim değişmesin.
      tree.addListener("tap", e => this.__sorter.justDragged() && e.stopPropagation(), this, true);
    },

    /** Düğümün alt seçeneklerini verilen sıraya koyar; seçim ve açık/kapalı durumu korunur. */
    __setChildren(folder, order) {
      const selected = this.__tree.getSelection()[0];
      const [silent, revealing] = [this.__silentTree, this.__revealing];
      this.__silentTree = this.__revealing = true;
      try {
        folder.add(...order); // add() zaten-ebeveynli öğeyi önce oradan söker (sırayla yeniden ekler); sökülen seçim kalkar
        if (selected && this.__tree.getSelection()[0] !== selected) {
          this.__tree.setSelection([selected]);
        }
      } finally {
        this.__silentTree = silent;
        this.__revealing = revealing;
      }
    },

    /** Sıra kaydının anahtarı (ui_prefs): varlık grubunun altı gruba, öteki düğümlerinki sayfaya özel. Kök: nav_order. */
    __orderKey(folder) {
      const group = folder.getUserData("groupSig") && folder.getUserData("assetGroup");
      const part = folder.getUserData("self") ? ".self" : folder.getUserData("group") ? `.${folder.getUserData("tab")}` : "";
      return "nav.children." + (group ? `group.${group}` : (folder.getUserData("page").id + part).replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 60));
    },

    /** Kullanıcının alt seçenek sırası kayıtları (ui_prefs anahtarları). */
    __navOrderKeys() {
      return Object.keys(this.__user.ui_prefs || {}).filter(key => key.startsWith("nav.children."));
    },

    __savedOrder(folder) {
      return (folder === this.__tree.getRoot() ? this.__user.nav_order : (this.__user.ui_prefs || {})[this.__orderKey(folder)]) || [];
    },

    /** Kayıttaki kimlik: kökte sayfa id'si (nav_order biçimi), altta __childKey. */
    __orderId(folder, n) {
      return folder === this.__tree.getRoot() ? n.getUserData("page").id : this.__childKey(n);
    },

    /** Düğümün o anki alt sırasını kullanıcının hesabında saklar (sunucu: users.nav_order / users.ui_prefs). */
    __saveOrder(folder) {
      const order = folder.getChildren().filter(n => !n.getUserData("pathOnly")).map(n => this.__orderId(folder, n));
      // Şu an menüde olmayan kayıtlı seçenek (kapalı eklenti, geçici yetki) yerini korur; silinmiş grup atılır.
      const old = this.__savedOrder(folder);
      old.forEach((key, i) => {
        const gone = key.startsWith("group:") && this.__groupInfo && !this.__groupInfo.has(Number(key.slice(6)));
        if (!gone && !order.includes(key)) {
          order.splice(i > 0 ? order.indexOf(old[i - 1]) + 1 : 0, 0, key);
        }
      });
      if (folder === this.__tree.getRoot()) {
        this.__user.nav_order = order;
        ankamon.io.Api.put("/auth/nav-order", { order }).catch(() => {
          // kayıt başarısızsa yalnız kalıcılık kaybolur
        });
        return;
      }
      const key = this.__orderKey(folder);
      const prefs = this.__user.ui_prefs || (this.__user.ui_prefs = {});
      prefs[key] = order;
      ankamon.io.Api.put("/auth/prefs", { key, value: order }).catch(() => {});
      // Aynı sayfa başka grupların altında da durabilir (Oturumlar): sırası hepsinde aynı.
      this.__tree.getRoot().getItems(true, true).filter(n => n !== folder && n instanceof qx.ui.tree.TreeFolder && n.getChildren().length && this.__orderKey(n) === key)
        .forEach(n => this.__applyOrder(n));
    },

    /**
     * Düğümün ve altındakilerin sırası: varsayılan yerleri (navRank — düğüm ilk görüldüğündeki yeri) üstüne kullanıcının kayıtlı
     * sırası. Sekmeleri yalnız yol gösteriminde olan düğümün altı sıralanmaz.
     */
    __applyOrder(folder) {
      if (!(folder instanceof qx.ui.tree.TreeFolder) || folder.getUserData("pathOnlyHost")) {
        return;
      }
      const kids = folder.getChildren().slice();
      kids.forEach((n, i) => n.getUserData("navRank") === null && n.setUserData("navRank", i));
      const byRank = kids.slice().sort((a, b) => a.getUserData("navRank") - b.getUserData("navRank"));
      const order = ankamon.ui.Shell.mergeOrder(byRank, n => this.__orderId(folder, n), this.__savedOrder(folder));
      if (order.some((n, i) => n !== kids[i])) {
        this.__setChildren(folder, order);
      }
      kids.forEach(n => this.__applyOrder(n));
    },

    /** Sürükleyerek değiştirilmiş bütün sıraları siler, menü varsayılan sırasına döner. */
    __resetNavOrder() {
      this.__navOrderKeys().forEach(key => {
        delete this.__user.ui_prefs[key];
        ankamon.io.Api.put("/auth/prefs", { key, value: null }).catch(() => {});
      });
      this.__user.nav_order = [];
      ankamon.io.Api.put("/auth/nav-order", { order: [] }).catch(() => {});
      this.__applyOrder(this.__tree.getRoot());
      this.__refreshTazeNav();
    },

    /** Alt seçeneğin kalıcı kimliği (sıra kaydı için): grup, sayfanın kendi seçeneği, sekme ya da alt sayfa. */
    __childKey(n) {
      if (n.getUserData("groupSig")) { // grubun altındaki seçenekler de assetGroup taşır
        return "group:" + n.getUserData("assetGroup");
      }
      if (n.getUserData("self")) {
        return "self";
      }
      if (n.getUserData("tab")) {
        return "tab:" + n.getUserData("page").id + ":" + n.getUserData("tab");
      }
      return "page:" + (n.getUserData("page") ? n.getUserData("page").id : n.getLabel());
    },

    // ---- Masaüstü modunun (ui.desktop) kullandığı yüzey: gezinme modeli, yetkiler ve sayfa açma Standart'la aynı yoldan. ----

    /** Menü düğümünü açar; ağaçta seçili olsa da (penceresi kapatılmış ya da küçültülmüş olabilir). */
    navOpen(item) {
      this.__reveal(item);
      this.__silentTree = true;
      this.__tree.setSelection([item]);
      this.__silentTree = false;
      this.__enter(item);
    },

    /** Ağaçtaki seçimi öndeki pencerenin sayfasına taşır (sessizce); tarayıcı başlığı ve geçmişi de onu izler. */
    navFollow({ page, tab, group }) {
      const items = this.__tree.getRoot().getItems(true, true).filter(n => n.getUserData("page") && n.getUserData("page").id === page &&
        (n.getUserData("assetGroup") || 0) === (group || 0) && !n.getUserData("group"));
      const item = (tab && items.find(n => n.getUserData("tab") === tab)) || items.find(n => n.getUserData("self")) ||
        items.find(n => !n.getUserData("tab"));
      if (item && !this.__tree.isSelected(item)) {
        this.__silentTree = true;
        this.__tree.setSelection([item]);
        this.__silentTree = false;
      }
    },

    /** Bkz. OPEN_PAGE. @param data {Map} {page, tab?, group?, …} */
    openPage(data) {
      this.__openPage(data);
    },

    /** @return {Map|null} sayfa tanımı; kullanıcıya kapalıysa null */
    navPage(id) {
      const page = ankamon.ui.Shell.PAGES.find(p => p.id === id);
      return page && this.__allowed(page) ? page : null;
    },

    /** Sayfanın sekmesinin adı (yoksa boş). */
    navTabLabel(page, tab) {
      const found = tab && this.__tabsOf(page).find(t => t.key === tab);
      return found ? found.label : "";
    },

    /** @return {Map[]|null} varlık grupları (henüz yüklenmediyse null) */
    navGroups() {
      return this.__groupInfo ? [...this.__groupInfo.values()] : null;
    },

    /** Menü düğümünün sayfasını, grubu ve sekmesiyle açar (ağaçta seçim değişince; masaüstünde bkz. navOpen). */
    __enter(item) {
      const group = item.getUserData("assetGroup") || 0;
      if (item.getUserData("page").id === "devices" && !group) {
        // "Ağ" kökünün kendi sayfası yok (Akıllı Tahtalar artık grup — 2026-11-23): Varlıklar açılır.
        const assets = item.getChildren ? item.getChildren().find(n => this.__isAssetsNode(n)) : null;
        if (assets) {
          qx.event.Timer.once(() => this.__tree.setSelection([assets]), this, 0);
        } else if (!this.__can("network")) {
          // Cihaz yetkisi var, Varlıklar yetkisi yok: açılacak liste yoktur; boş sayfa yerine nedeni söylenir (yetki denetimi 2026-12-24).
          ankamon.ui.Dialog.alert("Hesabınızda «Varlıklar» listesini görme yetkisi yok; cihazlara bu liste üzerinden ulaşılır. " +
            "Yöneticinizden kullanıcı düzenleme penceresinde bu yetkiyi vermesini isteyin.", "Cihaz listesi kapalı");
        }
        return;
      }
      this.__justSelected = item; // bkz. __addRetap
      qx.event.Timer.once(() => { this.__justSelected = null; }, this, 600);
      // defaultTab (PAGES): sekmesi seçilmeden düğümün kendisine basılınca hatırlanan son sekme değil o sekme açılır.
      const tab = item.getUserData("tab") || (!item.getUserData("selfLeaf") && item.getUserData("page").defaultTab) || null;
      this.__begin(item.getUserData("page"), group, item.getUserData("network"), tab);
      if (item.getUserData("page").id === "network") {
        // "Ağ" kökü: bütün ağlar (0); alt düğüm: o ağ. Sayfa gösterilmeden önce (tek yenileme).
        this.__widget(item.getUserData("page")).setNetwork(item.getUserData("network") || 0);
        this.__widget(item.getUserData("page")).setGroup(0);
      } else {
        // Grup düğümü ve altındakiler (Oturumlar/Ahenk/Sensörler): sayfa o grubun cihazlarına süzülür; sayfa
        // gösterilmeden önce (tek yenileme).
        const widget = this.__widget(item.getUserData("page"));
        if (typeof widget.setGroup === "function") {
          widget.setGroup(group, this.__groupDevices(group), (this.navGroup(group) || {}).name);
        }
      }
      if (tab) {
        // Önce sekme seçilir, sonra sayfa gösterilir: sayfa açılınca doğrudan o sekmeyi yükler (tek yenileme).
        this.__widget(item.getUserData("page")).selectTab(tab);
      }
      const widget = this.__open(item.getUserData("page"));
      const self = item.getUserData("selfLeaf");
      if (self) {
        // Üst düğüm (ör. Cihazlar) = varsayılan alt seçeneği (Liste): vurgu ona geçer, sayfa zaten açıldı.
        qx.event.Timer.once(() => {
          this.__reveal(self);
          this.__silentTree = true;
          this.__tree.setSelection([self]);
          this.__silentTree = false;
        }, this, 0);
      } else if (tab && !item.getUserData("tab")) {
        qx.event.Timer.once(() => this.__selectTabLeaf(item.getUserData("page"), tab, group), this, 0);
      } else if (!tab && this.__tabsOf(item.getUserData("page")).length) {
        // Seçim olayının içinde ağaç seçimi değiştirilemiyor (geri alınıyor): bir sonraki turda.
        qx.event.Timer.once(() => this.__selectTabLeaf(item.getUserData("page"), widget.currentTab(), group), this, 0);
      }
    },

    /**
     * Zaten seçili düğüme tıklamak changeSelection üretmez; "tap" ile yakalanır ve sayfa yenilenir.
     * Seçimi az önce değiştiren tıklamanın kendi tap'i atlanır (changeSelection zaten activate etti).
     */
    __addRetap(leaf) {
      leaf.addListener("tap", () => {
        if (this.__justSelected === leaf) {
          this.__justSelected = null;
          return;
        }
        const page = leaf.getUserData("page");
        const widget = this.__placeOf(page).pages[page.id];
        if (widget && this.__tree.isSelected(leaf)) {
          widget.refresh();
        }
      });
    },

    /** Sunucudaki varlık grupları (id → {id, name, members, devices, smart, sensors}); null: henüz yüklenmedi. */
    __groupInfo: null,
    /** Gruplar yüklenmeden istenen gruba bağlı sayfa (bkz. __openPage) — gruplar gelince açılır. */
    __pendingNav: null,

    /** @return {Array} grubun cihaz kaydı kimlikleri (yönetilebilir üyeler). */
    __groupDevices(id) {
      const g = id && this.__groupInfo && this.__groupInfo.get(id);
      return g ? g.devices || [] : [];
    },

    /**
     * Varlık gruplarının düğümlerini sunucudaki gruplarla eşitler: Ağ düğümünün DOĞRUDAN altında, Varlıklar'ın ardında (ada
     * göre; kullanıcının kayıtlı alt seçenek sırası uygulanır). 2026-11-23 (kullanıcı isteği): grup düğümü Akıllı Tahtalar
     * sayfasını (page.Devices — araç çubuğu, Liste/Ekranlar) o grubun üyeleriyle açar; altında koşullu Oturumlar,
     * Ahenk, Sensörler (bkz. __groupNode). Koşullar (yönetilebilir/akıllı tahta/sensör sayıları) değişince düğüm yeniden kurulur.
     */
    __syncAssetGroups(groups) {
      this.__groupInfo = new Map(groups.map(g => [g.id, g]));
      if (this.__desktop) {
        qx.event.Timer.once(() => !this.isDisposed() && this.__desktop.groupsChanged(), this, 0); // ağaç da eşitlenince
      }
      const network = this.__tree.getRoot().getItems(true).find(n => n.getUserData("page") && n.getUserData("page").id === "network" &&
        !n.getUserData("assetGroup"));
      const folder = network && network.getParent() instanceof qx.ui.tree.TreeFolder && network.getParent() !== this.__tree.getRoot()
        ? network.getParent() : null;
      if (!folder) {
        this.__applyPendingNav();
        return;
      }
      // Alt gruplar (kullanıcı isteği 2026-12-10, göç 095 — yalnız bir düzey): Ağ'ın altına yalnız kök gruplar girer, her kökün
      // alt grupları onun düğümünün içinde (__groupNode). Üstü kullanıcıya görünmeyen alt grup (yetki kalıtılmaz) kökte durur.
      const ids = new Set(groups.map(g => g.id));
      const kids = new Map();
      groups.filter(g => g.parent_id && ids.has(g.parent_id)).forEach(g => kids.set(g.parent_id, (kids.get(g.parent_id) || []).concat([g])));
      const childrenOf = g => (kids.get(g.id) || []).slice().sort((a, b) => a.name.localeCompare(b.name, "tr"));
      const roots = groups.filter(g => !g.parent_id || !ids.has(g.parent_id));
      // Düğüm imzası alt grupları da kapsar: alt grup eklenip silinince ya da değişince üst düğüm yeniden kurulur.
      const sigOf = g => [this.__groupSig(g)].concat(childrenOf(g).map(c => this.__groupSig(c))).join("\u0001");
      const old = folder.getChildren().filter(n => n.getUserData("assetGroup"));
      const have = new Set(old.map(n => n.getUserData("groupSig")));
      const sameList = old.length === roots.length && roots.every(g => have.has(sigOf(g)));
      if (sameList) {
        // Düğümler aynı: yalnız çevrim içi sayısı değişmiş olabilir — etiket yerinde (seçim ve açık/kapalı durumu korunur).
        // Alt grup düğümleri de (kök düğümlerin içinde) tazelenir.
        old.forEach(n => [n].concat(n.getItems ? n.getItems(true) : []).filter(m => m.getUserData("groupSig"))
          .forEach(m => this.__labelGroupNode(m, this.__groupInfo.get(m.getUserData("assetGroup")))));
        this.__applyPendingNav();
        return;
      }
      const selected = this.__tree.getSelection()[0];
      const selectedId = selected && selected.getUserData("assetGroup");
      const selectedPage = selected && selected.getUserData("page");
      const selectedTab = selected && selected.getUserData("tab");
      this.__silentTree = true;
      this.__sorter.cancel(); // sürüklenen satır birazdan yeniden kurulacak
      try {
        old.forEach(n => {
          folder.remove(n);
          n.dispose();
        });
        let at = folder.getChildren().indexOf(network) + 1;
        const devicesPage = ankamon.ui.Shell.PAGES.find(p => p.id === "devices");
        roots.forEach((group, i) => {
          const node = this.__groupNode(group, devicesPage, childrenOf(group));
          node.setUserData("groupSig", sigOf(group));
          // Varsayılan yeri Varlıklar'ın ardı, ada göre (kullanıcının sırası __applyOrder'da).
          node.setUserData("navRank", network.getUserData("navRank") + (i + 1) / (roots.length + 1));
          folder.addAt(node, at++);
        });
        // Seçim geri getirme: seçili grup kök ya da alt grup olabilir (ağacın herhangi bir düzeyinde).
        if (selectedId) {
          const match = folder.getItems(true, true).filter(n => n.getUserData("assetGroup") === selectedId);
          const again = match.find(n => n.getUserData("page") === selectedPage && (n.getUserData("tab") || null) === (selectedTab || null))
            || match.find(n => !n.getUserData("tab") && n.getUserData("groupSig")) || match[0];
          if (again) {
            this.__reveal(again);
            this.__tree.setSelection([again]);
          } else {
            this.__tree.setSelection([network]);
          }
        }
        this.__applyOrder(folder);
        this.__autoFold.reapply();
      } finally {
        this.__silentTree = false;
      }
      this.__styleNavLevels();
      this.__refreshTazeNav();
      this.__updateGroupTabs();
      if (this.__navQuery) {
        this.__filterTree(this.__navFilter.getValue() || ""); // grup düğümleri yeniden kuruldu: menü araması sürüyorsa yeniden uygulanır
      }
      this.__applyPendingNav();
    },

    /** Düğümü yeniden kurmayı gerektiren değerler: ad, üye sayısı ve alt düğüm koşulları. */
    __groupSig(g) {
      return [g.id, g.name, g.members.length, (g.devices || []).length > 0, (g.smart || 0) > 0, (g.sensors || 0) > 0].join("\u0000");
    },

    /**
     * Bir varlık grubunun düğümü (kullanıcı isteği 2026-11-23): kendisi page.Devices'ı o grupla açar; altında — yetki ve koşul
     * sağlanırsa, bu sırayla — Oturumlar (≥1 yönetilebilir varlık, yani cihaz kaydı olan üye), Ahenk
     * ve öteki eklenti sekmeleri (≥1 akıllı tahta), Sensörler (≥1 cihazdan sensör verisi gelmiş). Oturumlar ve Sensörler menüde
     * GÖRÜNMEZ (kullanıcı isteği 2027-01-02): grubun ekranında alttaki sekmelerdir (groupScreens); düğümleri yol gösterimi, Geri
     * düğmesi ve bağlantılar için ağaçta durur (pathOnly). Bütün alt düğümler grubu
     * taşır (assetGroup): seçilince sayfa o grubun cihazlarına süzülür. "Yönetilebilir" = Ankamon'da cihaz kaydı var (anlık SSH
     * durumu değil — akşam tahtalar kapanınca menüler kaybolmasın).
     */
    __groupNode(group, devicesPage, children = []) {
      const S = ankamon.ui.Shell;
      const pageOf = id => S.PAGES.find(p => p.id === id);
      const allowed = p => p && this.__allowed(p);
      const managed = (group.devices || []).length > 0;
      const subs = [];
      const leaf = (page, key, label) => {
        const n = new qx.ui.tree.TreeFile(label);
        this.__hideThemeIcon(n);
        n.setUserData("page", page);
        n.setUserData("tab", key);
        this.__addRetap(n);
        return n;
      };
      // Grubun ekranındaki sekmenin düğümü: menüde görünmez (bkz. yukarıdaki açıklama).
      const screen = n => {
        [n].concat(n.getItems ? n.getItems(true, true) : []).forEach(x => x.setUserData("pathOnly", true));
        n.exclude();
        subs.push(n);
      };
      // Sıra (kullanıcı isteği 2026-11-23): Oturumlar, eklenti sekmeleri (Ahenk…), Sensörler.
      const sessions = pageOf("sessions");
      if (managed && allowed(sessions)) {
        screen(this.__buildNode(sessions, () => [], 3));
      }
      const diag = pageOf("diagnose");
      const diagTabs = allowed(diag) ? this.__tabsOf(diag) : [];
      if ((group.smart || 0) > 0) {
        diagTabs.filter(t => t.key !== "metrics").forEach(t => subs.push(leaf(diag, t.key, t.label)));
      }
      const metrics = diagTabs.find(t => t.key === "metrics");
      if (metrics && (group.sensors || 0) > 0) {
        screen(leaf(diag, metrics.key, metrics.label));
      }
      // Grup adının sağında üye sayısı (kullanıcı isteği 2026-12-07: «Akıllı Tahtalar (63)»); sayı değişince düğüm yeniden kurulur
      // (__groupSig üye sayısını içerir). Üstteki yol gösterimi (ShellNavPath) sayısız adı kullanır. 2026-12-10 (kullanıcı isteği):
      // «Akıllı Tahtalar (41/63)» = çevrim içi/toplam; çevrim içi sayısı değişince yalnız etiket yenilenir (bkz. __labelGroupNode).
      const node = subs.length || children.length ? new qx.ui.tree.TreeFolder("") : new qx.ui.tree.TreeFile("");
      node.setUserData("ankamon.navText", group.name);
      this.__hideThemeIcon(node);
      node.setUserData("page", devicesPage);
      node.setUserData("assetGroup", group.id);
      node.setUserData("memberCount", group.members.length);
      node.setUserData("groupSig", this.__groupSig(group));
      // İpucunun sabit kısımları (üst grup, alt gruplar, eksik alt seçenekler) düğümde saklanır; sayılı kısmı __labelGroupNode
      // her etiket tazelemesinde yeniden yazar.
      const parent = group.parent_id && this.__groupInfo ? this.__groupInfo.get(group.parent_id) : null;
      // 2026-12-15 (kullanıcı isteği): ipucu güncellendi — «yönetilebilir» artık Varlıklar'ın Yönetilebilir sütunuyla aynı
      // anlamda (şu an uzaktan yönetilebilen); cihaz kaydı sayısı ondan ayrı söylenir. Satır satır, kısa cümleler.
      node.setUserData("groupTipPrefix", parent ? `${parent.name} grubunun alt grubu.` : "Varlıklar'da seçilen varlıklardan kurulmuş grup.");
      node.setUserData("groupTipSuffix",
        (children.length ? `\nAlt grupları: ${children.map(c => c.name).join(", ")}` : "") +
        "\nTıklayınca grubun cihazları açılır" +
        (subs.some(n => n.getUserData("pathOnly")) ? "; oturumları ve sensörleri o ekranın altındaki sekmelerdedir." : ".") +
        " Sağ tıkla düzenlenir, alt grup kurulur ya da silinir." +
        " Sürükleyerek menüdeki yeri değiştirilebilir." +
        this.__groupMissingSubsHint(group, { sessions, diag, metrics }));
      this.__labelGroupNode(node, group);
      this.__addRetap(node);
      // Grup işlemleri (gruptan çıkar, yeniden adlandır, sil) Varlıklar'ın grup görünümünde: sağ menüden oraya. Silme
      // buradan da (kullanıcı isteği 2026-11-23) — Varlıklar'daki "Grubu sil…" ile aynı yetki (network.manage).
      const menu = new qx.ui.menu.Menu();
      const edit = new qx.ui.menu.Button("Grubu düzenle (Varlıklar'da)…");
      edit.addListener("execute", () => this.__openPage({ page: "network", group: group.id }));
      menu.add(edit);
      // Alt grup oluştur… (kullanıcı isteği 2026-12-11): Varlıklar'a gitmeden, grubun üyelerinden — yalnız bir grupla sınırlı
      // kullanıcı da kurar (grupta Değiştirme; ui.network.SubgroupCreateWindow, göç 103). Alt grupta madde kapalı, nedeni ipucunda.
      const sub = ankamon.ui.network.SubgroupCreateWindow.nodeButton(group, this.__user);
      if (sub) {
        menu.add(sub);
      }
      // Yeni grup oluştur… (kullanıcı isteği 2026-12-28): grubun üyelerinden bağımsız, boş da kurulabilen grup.
      const fresh = ankamon.ui.network.SubgroupCreateWindow.newButton(group.id, this.__user);
      if (fresh) {
        menu.add(fresh);
      }
      // «İstemci ekle…» (2026-12-20'de eklenmişti) sağ menülerden kalktı (kullanıcı isteği 2026-12-21): grup sayfasının araç
      // çubuğundaki «Ekle» düğmesinde (page.Devices addTool), istemci yine o gruba girer.
      if (this.__user.is_admin || (this.__user.features || []).includes("network.manage")) {
        const del = new qx.ui.menu.Button("Grubu sil…");
        del.addListener("execute", () => this.__deleteAssetGroup(group.id));
        menu.add(del);
      }
      node.setContextMenu(menu);
      subs.forEach(sub => {
        node.add(sub);
        [sub].concat(sub.getItems ? sub.getItems(true) : []).forEach(n => n.setUserData("assetGroup", group.id));
      });
      // Alt gruplar (göç 095, yalnız bir düzey): grubun kendi seçeneklerinin ardında, her biri kendi Oturumlar/Sensörler
      // düğümleriyle; assetGroup'ları kendi id'leri (yukarıdaki döngüden SONRA eklenir — üstün id'si yazılmasın).
      children.forEach(child => node.add(this.__groupNode(child, devicesPage, [])));
      if (children.length || subs.some(n => !n.getUserData("pathOnly"))) {
        this.__rememberOpen(node, `group.${group.id}`);
      } else if (subs.length) {
        this.__sealFolder(node); // menüde altı yok: ok çizilmez
      }
      return node;
    },

    /**
     * Grup düğümünün etiketi ve ipucu: «Ad (çevrim içi/toplam)» (kullanıcı isteği 2026-12-10). Çevrim içi = Varlıklar'ın Durum
     * sütunuyla aynı ölçü (ağda canlı — NetDeviceGroupsApi online; yönetim bağlantısı aranmaz). Sunucu sayıyı vermiyorsa (eski
     * arka uç) yalnız toplam yazılır.
     */
    __labelGroupNode(node, group) {
      const total = group.members.length;
      const online = typeof group.online === "number" ? group.online : null;
      // Grup düğümü simgeli (kullanıcı isteği 2026-12-23; 1.–2. düzey kuralı — bkz. TAB_ICON). ui.TazeNav sayıyı sondaki
      // parantezden okur.
      const label = `${ankamon.ui.Shell.GROUP_ICON} ${group.name} (${online === null ? total : `${online}/${total}`})`;
      if (node.getLabel() !== label) {
        node.setLabel(label);
      }
      // Sayılar Varlıklar'ın sütunlarıyla aynı ölçüde: Durum (çevrim içi = ağda canlı) ve Yönetilebilir (şu an SSH ile root girişi
      // başarılı — NetDeviceGroupsApi manageable). Ankamon'a eklenmiş ama şu an bağlanılamayan cihazlar ayrıca söylenir.
      const added = (group.devices || []).length;
      const manageable = typeof group.manageable === "number" ? group.manageable : null;
      const lines = [`${group.name} — ${node.getUserData("groupTipPrefix") || ""}`, `• ${total} varlık`];
      if (online !== null) {
        lines.push(`• ${online} çevrim içi (ağda açık; Varlıklar ▸ Durum)`);
      }
      if (manageable !== null) {
        lines.push(`• ${manageable} yönetilebilir (Ankamon şu an uzaktan yönetebiliyor; Varlıklar ▸ Yönetilebilir)` +
          (added > manageable ? ` — Ankamon'a eklenmiş ${added - manageable} cihaza şu an bağlanılamıyor` : ""));
      } else {
        lines.push(`• ${added} cihaz Ankamon'a eklenmiş`);
      }
      node.setToolTipText(lines.join("\n") + (node.getUserData("groupTipSuffix") || ""));
    },

    /**
     * Çevrim içi sayılarını ve sensör koşulunu tazeler (bkz. ui.network.Ops.ONLINE_CHANGED, SENSORS_CHANGED): grup listesi yeniden okunur, GROUPS_CHANGED ile düğümler
     * eşitlenir (yalnız sayı değiştiyse etiketler yerinde). Okuma sürerken gelen istek, okuma bitince bir kez daha okutur.
     */
    async __refreshGroupOnlineCounts() {
      if (this.__groupCountsLoad) {
        this.__groupCountsLoad.again = true;
        return;
      }
      const state = this.__groupCountsLoad = { again: false };
      try {
        do {
          state.again = false;
          const data = await ankamon.io.Api.get("/network/groups");
          qx.event.message.Bus.dispatchByName(ankamon.ui.network.Ops.GROUPS_CHANGED, { groups: data.groups || [] });
        } while (state.again);
      } catch (e) {
        // bir sonraki değişiklikte yeniden denenir
      } finally {
        this.__groupCountsLoad = null;
      }
    },

    /**
     * Grup düğümü ipucunun "çıkmayan sekmeler" bölümü (kullanıcı isteği 2026-12-03; 2027-01-02'den beri grubun ekranındaki
     * sekmeler): koşulu sağlanmadığı için görünmeyen Oturumlar / Ahenk (eklenti sekmeleri) / Sensörler ve nedenleri. Yalnız kullanıcının
     * yetkisi olan seçenekler anılır (yetkisizlik ayrıca söylenmez); hepsi görünüyorsa boş dizgi döner.
     */
    __groupMissingSubsHint(group, { sessions, diag, metrics }) {
      const allowed = p => p && this.__allowed(p);
      const lines = [];
      if (!(group.devices || []).length && allowed(sessions)) {
        lines.push("• Oturumlar: gruptaki varlıkların hiçbiri Ankamon'a eklenmemiş. " +
          "Bilgisayarı giriş ekranındaki «İstemci ekle» komutuyla ekleyip onaylayınca kendiliğinden çıkar.");
      }
      const diagTabs = allowed(diag) ? this.__tabsOf(diag).filter(t => t.key !== "metrics") : [];
      if (!(group.smart || 0) && diagTabs.length) {
        lines.push(`• ${diagTabs.map(t => t.label).join(", ")}: grupta akıllı tahta yok.`);
      }
      if (metrics && !(group.sensors || 0)) {
        lines.push(`• ${metrics.label}: grubun cihazlarından henüz sensör verisi gelmedi` +
          ((group.devices || []).length ? "." : " (sensör verisi yalnız Ankamon'a eklenmiş cihazlardan okunur)."));
      }
      return lines.length ? "\n\nGörünmeyen bölümler ve nedeni:\n" + lines.join("\n") : "";
    },

    /**
     * Sol menüdeki grup düğümünün "Grubu sil…" maddesi (kullanıcı isteği 2026-11-23): neyin silinip neyin kaldığını ve
     * dikkat edilecekleri tek mesajda anlatan onaydan sonra DELETE /network/groups/{id} (Varlıklar'daki "Grubu sil…" ile aynı uç), ardından
     * grup listesi yeniden yüklenip GROUPS_CHANGED ile menü ve açık Varlıklar sayfası eşitlenir. Başka hiçbir grupta
     * bulunmayan yönetilebilir cihazların araç çubuklu görünümünün (page.Devices) kaybolacağı kırmızıyla uyarılır.
     */
    async __deleteAssetGroup(id) {
      const group = this.__groupInfo && this.__groupInfo.get(id);
      if (!group) {
        return;
      }
      const esc = qx.bom.String.escape;
      // Alt grupları da silinir (göç 095, CASCADE): onlarınki de sayılır ve adlarıyla söylenir.
      const children = [...this.__groupInfo.values()].filter(g => g.parent_id === id);
      const devices = [...new Set((group.devices || []).concat(...children.map(c => c.devices || [])))];
      const others = [...this.__groupInfo.values()].filter(g => g.id !== id && g.parent_id !== id);
      const orphan = devices.filter(d => !others.some(g => (g.devices || []).includes(d))).length;
      const subs = ["Oturumlar", "Sensörler", "Ahenk / eklenti sekmeleri"].join(", ");
      // Tek, akıcı mesaj (kullanıcı isteği 2026-11-23): başlıklı bölüm (Silinen/Silinmeyen/Olumlu/Olumsuz) yok, olumlu
      // yanlar yazılmaz; yalnız ne silinir, ne kalır ve dikkat edilecekler. Başka grupta olmayan yönetilebilir cihaz uyarısı kırmızı.
      let html = `<b>${esc(group.name)}</b> grubu silinsin mi? Yalnız grup tanımı ve ${group.members.length} varlıkla ` +
        "üyelik bağlantıları silinir; varlıklar Varlıklar listesinde kalır, cihaz kayıtları, loglar, oturum geçmişi, " +
        "sensör verisi, demirbaş kartları ve öteki gruplar silinmez. Grubun sol menüdeki yeri ve ekranındaki bölümler " +
        `(${subs}) kaybolur. İşlem geri alınamaz: grubu yeniden kurmak için varlıkları Varlıklar'da yeniden seçip grup ` +
        "oluşturmak gerekir.";
      if (children.length) {
        html += "<br><br><span style='color:#c5221f'>Alt grupları da silinir: " +
          children.map(c => `<b>${esc(c.name)}</b> (${c.members.length} varlık)`).join(", ") +
          " — üyeleri Varlıklar'da kalır, alt grupların sol menü düğümleri ve yetkileri kalkar.</span>";
      }
      if (orphan > 0) {
        html += "<br><br><span style='color:#c5221f'>Gruptaki " +
          `${orphan} yönetilebilir cihaz başka hiçbir grupta yok: silinince bu cihazların araç çubuklu görünümüne ` +
          "(Liste/Ekranlar, toplu işlemler) sol menüden erişilemez; önce bu cihazları içeren başka bir grup kurun.</span>";
      }
      const D = ankamon.ui.Dialog;
      const win = D.window("Grubu sil", 560);
      win.add(new qx.ui.basic.Label(html).set({ rich: true, wrap: true }));
      let sure = false;
      const cancel = new qx.ui.form.Button("Vazgeç");
      const ok = new qx.ui.form.Button("Grubu sil");
      cancel.addListener("execute", () => win.close());
      ok.addListener("execute", () => {
        sure = true;
        win.close();
      });
      const closed = new Promise(resolve => win.addListener("close", resolve));
      D.buttons(win, [cancel, ok]);
      win.open();
      cancel.focus();
      await closed;
      if (!sure) {
        return;
      }
      try {
        await ankamon.io.Api.del("/network/groups/" + id);
        const selected = this.__tree.getSelection()[0];
        const current = selected && selected.getUserData("assetGroup");
        if (this.__desktop) {
          // Masaüstünde silinen grubun penceresi bunu kendisi söyler (Desktop.groupsChanged), başka pencere açılmaz.
        } else if (group.parent_id && this.__groupInfo.has(group.parent_id)) {
          // Alt grup silindi: etkin grup (seçim) üst grubu olur, o an hangi sayfa açıksa açık olsun (kullanıcı isteği 2026-12-28).
          this.__openPage({ page: "devices", group: group.parent_id });
        } else if (current === id || children.some(c => c.id === current)) {
          this.__openPage({ page: "network" }); // silinen grubun (ya da onunla silinen alt grubunun) görünümü açıktı: Varlıklar
        }
        const data = await ankamon.io.Api.get("/network/groups");
        qx.event.message.Bus.dispatchByName(ankamon.ui.network.Ops.GROUPS_CHANGED, { groups: data.groups || [] });
      } catch (e) {
        D.error(e);
      }
    },

    /**
     * Gruba bağlı sayfa (grup sayfası, Oturumlar, Sensörler/Ahenk) grupsuz istendiyse hangi grubun altında açılacağı:
     * cihaz verildiyse onu içeren grup, değilse ağaçta seçili grup, değilse akıllı tahta grubu (Sensörler için sensör verisi
     * olan), o da yoksa yönetilebilir üyesi olan ilk grup. @return {Integer|null} (gruplar henüz yüklenmediyse null)
     */
    __groupFor(page, data) {
      if (!this.__groupInfo) {
        return null;
      }
      const groups = [...this.__groupInfo.values()];
      const deviceId = (data.device && data.device.id) || (data.movements && data.movements.device_id) || null;
      const holder = deviceId && groups.find(g => (g.devices || []).includes(deviceId));
      if (holder) {
        return holder.id;
      }
      const selected = this.__tree.getSelection()[0];
      const current = selected && selected.getUserData("assetGroup");
      if (current && this.__groupInfo.has(current)) {
        return current;
      }
      const smart = groups.filter(g => (g.smart || 0) > 0);
      const pick = (page.id === "diagnose" && (data.tab || "metrics") === "metrics" ? groups.filter(g => (g.sensors || 0) > 0) : [])
        .concat(smart.filter(g => /akıllı tahta/i.test(g.name)), smart, groups.filter(g => (g.devices || []).length))[0];
      return pick ? pick.id : 0;
    },

    __applyPendingNav() {
      const data = this.__pendingNav;
      if (data) {
        this.__pendingNav = null;
        this.__openPage(data);
      }
    },

    /** Bkz. OPEN_PAGE. Ağaçtaki vurgu da açılan sayfaya taşınır (sessizce — çift yenileme olmasın). */
    __openPage(data) {
      if (this.isDisposed()) {
        return; // oturum kapanıp yeniden açıldı: ileti eski arayüze de ulaşır
      }
      if (data.page === "boards") {
        data = { ...data, page: "devices" }; // eski sayfa kimliği (terim geçişi 2026-11-12) — eklentiler, saklı son sayfa
      }
      if (data.diskUsage) {
        data = { page: "diskusage", tab: data.diskUsage }; // Disk kullanımı sayfası, o sekmede
      }
      if (data.page === "metrics") {
        data = { ...data, page: "diagnose", tab: "metrics" }; // Sensörler: "diagnose" sayfasının sekmesi (Cihazlar altında)
      }
      const oldLeague = ankamon.ui.sessions.UsageRankings.LEGACY_LEAGUE_TABS[data.tab];
      if (data.page === "leagues" || (data.page === "sessions" && oldLeague)) {
        data = { ...data, page: "sessions", tab: "usage", usageView: oldLeague }; // eski Ligler sayfası: Oturumlar ▸ Kullanımlar
      }
      if (data.page === "diagnose" && (!data.tab || data.tab === "diagnose" || data.tab === "help")) {
        data = { ...data, page: "anomalies", tab: data.tab === "help" ? "help" : "reports" }; // sorun tespiti Sağlık'ta
      }
      // Altyapı (2026-12-03): eski Yazılımlar sayfası ve Sistem'in Servisler/Veritabanı/Yapılandırma sekmeleri (saklı son
      // sayfa, Genel bakış kartları, eklentiler).
      if (data.page === "software") {
        data = { ...data, page: "infra", tab: "software" };
      } else if (data.page === "system" && ["Servisler", "Veritabanı", "Yapılandırma", "database"].includes(data.tab)) {
        data = { ...data, page: "infra" };
      }
      const page = ankamon.ui.Shell.PAGES.find(p => p.id === data.page);
      if (!page || !this.__allowed(page)) {
        return;
      }
      // Gruba bağlı sayfa grupsuz istendi (eski bağlantılar, Genel bakış kartları, "Oturum geçmişi"): uygun grubun altında
      // açılır (bkz. __groupFor). Gruplar henüz yüklenmediyse (oturum açılışı) gelince açılır — grup belliyse de (F5, __rememberNav):
      // yoksa sayfa grubun cihazları bilinmeden boş kapsamla açılıyor, ağaçta da seçim olmuyordu.
      if ((page.groupScoped || page.id === "devices") && (!data.group || !this.__groupInfo)) {
        const group = this.__groupFor(page, data);
        if (group === null) {
          this.__pendingNav = data;
          return;
        }
        data = { ...data, group };
      }
      // Alt düğümler de aranır (ör. "Bakım" altındaki "Anomaliler"); kip yaprakları hariç. İstenen
      // sekmenin yaprağı varsa o (ör. Genel bakış ▸ Sensörler → Bakım ▸ Sensörler), yoksa sayfanın düğümü.
      const items = this.__tree.getRoot().getItems(true);
      const inGroup = n => (n.getUserData("assetGroup") || 0) === (data.group || 0) || page.id === "network";
      const leaf = (data.tab && items.find(n => n.getUserData("page") === page && n.getUserData("tab") === data.tab &&
          !n.getUserData("group") && inGroup(n))) ||
        (data.group && items.find(n => n.getUserData("page") === page && n.getUserData("assetGroup") === data.group &&
          !n.getUserData("tab"))) ||
        items.find(n => n.getUserData("page") === page && n.getUserData("self")) ||
        items.find(n => n.getUserData("page") === page && !n.getUserData("tab") && inGroup(n));
      if (leaf) {
        this.__reveal(leaf);
        this.__silentTree = true;
        this.__tree.setSelection([leaf]);
        this.__silentTree = false;
      }
      this.__begin(page, data.group, 0, data.tab);
      if (page.id === "network") {
        this.__widget(page).setGroup(data.group || 0); // {page: "network", group: id} — bkz. page.Network setGroup
      } else if (typeof this.__widget(page).setGroup === "function") {
        this.__widget(page).setGroup(data.group || 0, this.__groupDevices(data.group), (this.navGroup(data.group) || {}).name);
      }
      const widget = this.__open(page);
      if (widget.openWith) {
        widget.openWith(data);
      } else if (data.tab) {
        widget.selectTab(data.tab);
      }
    },

    /** Ağaçta seçilen düğümü LAST_NAV_KEY'e yazar: {page, tab?, group?} (kip/ara grup düğümleri sayfaya düşer). */
    __rememberNav(item) {
      const page = item && item.getUserData("page");
      if (!page) {
        return;
      }
      if (this.__desktop && this.__desktop.isSilent()) {
        return; // geri yüklenen düzende arkadaki pencerenin içeriği yükleniyor: başlık ve geçmiş öndekinin
      }
      const nav = { page: page.id };
      if (item.getUserData("tab") && !item.getUserData("group")) {
        nav.tab = item.getUserData("tab");
      }
      if (item.getUserData("assetGroup")) {
        nav.group = item.getUserData("assetGroup");
      }
      this.__recordHistory(nav);
      this.__showTitle(item, page);
      if (this.__desktop) {
        this.__desktop.noteNav(nav);
      }
      try {
        sessionStorage.setItem(ankamon.ui.Shell.LAST_NAV_KEY, JSON.stringify(nav));
      } catch (e) {
        // sessionStorage erişilemiyor: yenilemede ilk sayfa açılır.
      }
    },

    /**
     * Tarayıcı sekmesinin (kurulu uygulamada görev çubuğunun, geçmiş listesinin) adı açık sayfadır (kullanıcı isteği 2026-12-24):
     * «Zaman çizelgesi · Oturumlar — Ankamon». Birkaç Ankamon sekmesi açıkken hangisinin ne olduğu adından anlaşılır.
     */
    __showTitle(item, page) {
      const group = this.__groupInfo && this.__groupInfo.get(item.getUserData("assetGroup"));
      const text = this.__navItemText(item).replace(/\s*\([^()]*\)\s*$/, "").trim();
      const parts = [item.getUserData("tab") && !item.getUserData("group") ? text : null, page.label, group ? group.name : null];
      this.__title = `${[...new Set(parts.filter(Boolean))].join(" · ")} — Ankamon`;
      document.title = this.__title;
    },

    /** Bağlantı geri gelince açık sayfa yeniden okunur. */
    __refreshOpenPage() {
      if (!this.isDisposed()) {
        this.__places().flatMap(place => Object.values(place.pages))
          .filter(page => page.isSeeable() && ankamon.ui.desktop.Cover.rate(page)).forEach(page => page.refresh());
      }
    },

    /** Sekmeli sayfa açılınca ağaçta o an açık sekmenin yaprağı vurgulanır (sessizce; üst klasör açılır). */
    __selectTabLeaf(page, key, group = 0) {
      const leaf = key && this.__tree.getRoot().getItems(true)
        .find(n => n.getUserData("page") === page && n.getUserData("tab") === key && !n.getUserData("group") &&
          (n.getUserData("assetGroup") || 0) === group);
      if (leaf) {
        this.__reveal(leaf);
        // Az önce açılan klasörün yaprakları henüz yerleşmedi: seçim onu görünür alana kaydırırken
        // konumu okur — önce düzen uygulanır (yoksa "Cannot read properties of null (reading 'left')").
        qx.ui.core.queue.Manager.flush();
        this.__silentTree = true;
        this.__tree.setSelection([leaf]);
        this.__silentTree = false;
      }
    },

    /** Sayfanın duracağı yer (bkz. createPlace). */
    __placeOf(page) {
      return this.__desktop ? this.__desktop.placeOf(page) : this.__place;
    },

    __places() {
      return this.__desktop ? this.__desktop.places() : [this.__place];
    },

    /** Sayfa nesnesini (gerekirse oluşturup yığına ekleyerek) döner; GÖSTERMEZ. */
    __widget(page) {
      const place = this.__placeOf(page);
      let widget = place.pages[page.id];
      if (!widget) {
        widget = page.create(place.user || this.__user);
        place.pages[page.id] = widget;
        // Pencere kısaysa (ör. dizüstü/küçük monitör) sayfa içeriği kesilmesin diye her sayfa bir
        // Scroll'a sarılır: ScrollPane içi Grow düzeni kullanır, içerik sığdığında çocuğu mevcut
        // alana GERDİĞİNDEN (bkz. qx.ui.core.scroll.ScrollPane) Cihazlar/Loglar gibi sayfalardaki
        // flex:1 tablo eskisi gibi kalan alanı doldurmaya devam eder; yalnız gerçekten sığmayınca
        // dikey kaydırma çubuğu belirir.
        const scroll = new qx.ui.container.Scroll();
        scroll.add(widget);
        place.scrolls[page.id] = scroll;
        place.stack.add(scroll);
      }
      return widget;
    },

    /**
     * Sayfa geçişini başlatır; sayfanın grubu, ağı ya da sekmesi DEĞİŞTİRİLMEDEN önce çağrılır (aynı sayfanın içindeki geçişte eski
     * görüntü bu anda alınır). Sayfa aynı kapsamla daha önce açıldıysa beklenmez: son hâliyle görünür, verisi yerinde tazelenir
     * (kullanıcı isteği 2026-12-23) — kapsam değişince sayfa önceki verisini attığından o zaman yeniden beklenir.
     */
    __begin(page, group, network, tab) {
      if (this.__desktop) {
        this.__desktop.aim(page, group || 0, tab || null); // hangi pencerede: aynı sayfa ve grubunki, yoksa yenisi
      }
      const widget = this.__widget(page);
      const place = this.__placeOf(page);
      // Varlıklar'da grup, yüklü listenin süzgecidir (page.Network.setGroup); yalnız ağ değişince liste yeniden okunur.
      const scope = page.id === "network" ? `n${network || 0}` : `g${group || 0}`;
      let seen = place.seen[page.id];
      if (!seen || seen.scope !== scope) {
        seen = place.seen[page.id] = { scope, tabs: new Set() };
      }
      const instant = widget.isReopenInstant() && seen.tabs.has(tab || widget.currentTab() || "");
      place.switch.prepare(place.scrolls[page.id], instant);
      this.__entering = { page, instant, seen };
    },

    /** Sayfayı gösterir ve yeniler. Grubu/sekmesi değişecekse önce __begin çağrılmış olmalıdır. */
    __open(page) {
      const widget = this.__widget(page);
      if (!this.__entering || this.__entering.page !== page) {
        const seen = this.__placeOf(page).seen[page.id];
        const scope = seen ? seen.scope : "g0";
        this.__begin(page, Number(scope.slice(1)), Number(scope.slice(1)));
      }
      const { instant, seen } = this.__entering;
      this.__entering = null;
      const place = this.__placeOf(page);
      if (this.__desktop) {
        this.__desktop.reveal(place); // pencere görünür ve öne gelir; sayfa onun içinde açılır
      }
      place.switch.open(place.scrolls[page.id], instant);
      place.switch.settle(widget.activate(), ok => {
        if (ok) {
          seen.tabs.add(widget.currentTab() || "");
        }
        this.__preloadSoon();
      });
      return widget;
    },

    /**
     * Henüz açılmamış sayfalar, kullanıcı bir şeye dokunmadığı anlarda birer birer arka planda kurulur (kullanıcı isteği
     * 2026-12-23): ilk açılışta gezinmeyi bekleten iş, sayfa bileşenlerinin kurulmasıydı (Pi'de sayfa başına 6–430 ms). Yalnız
     * bileşenler kurulur; veri istenmez, DOM çizilmez. Kurulan sayfanın zamanlayıcıları sayfa görünmeden çalışmaz
     * (page.Base._autoRefresh). İlk çağrı, açılan ilk sayfa hazır olunca gelir.
     */
    __preloadSoon() {
      if (this.__preloading || this.isDisposed() || (navigator.connection && navigator.connection.saveData)) {
        return;
      }
      this.__preloading = true;
      const idle = window.requestIdleCallback || (fn => setTimeout(fn, 50)); // Safari'de requestIdleCallback yok
      const later = ms => {
        this.__preloadTimer = setTimeout(() => idle(step), ms);
      };
      const step = () => {
        if (this.isDisposed()) {
          return;
        }
        const ready = new Set(this.__places().flatMap(place => Object.keys(place.pages)));
        const page = ankamon.ui.Shell.PAGES.find(p => !ready.has(p.id) && this.__allowed(p));
        if (!page) {
          return;
        }
        const wait = ankamon.ui.Shell.PRELOAD_IDLE_MS - ankamon.io.UserActivity.age();
        if (wait > 0) {
          later(wait);
          return;
        }
        const start = performance.now();
        try {
          this.__widget(page);
        } catch (e) {
          // Bu sayfa kurulamıyor: kullanıcı açınca hatasını orada görür. Ötekilerin önceden kurulması da bırakılır.
          console.error(`Sayfa önceden kurulamadı: ${page.id}`, e);
          return;
        }
        // Yerleşim hesabı sonraki turlarda yapılır; süre onları da kapsasın diye iki tur sonra ölçülür.
        setTimeout(() => setTimeout(() => later(Math.max(200, ankamon.ui.Shell.PRELOAD_REST * (performance.now() - start))), 0), 0);
      };
      later(ankamon.ui.Shell.PRELOAD_IDLE_MS);
    },

    /**
     * Menü satırına basıldı (tıklama henüz bitmedi): sayfanın ilk isteyeceği veri şimdiden istenir (kullanıcı isteği
     * 2026-12-23). Basış ile bırakış arasındaki 80–200 ms kazanılır; vazgeçilirse en çok bir okuma boşa gider. Adresler
     * PAGES'teki prefetch'tedir ve sayfanın _refresh'inin istedikleriyle birebir aynı olmalıdır (io.Api.prefetch).
     */
    navPrefetch(item) {
      const page = item.getUserData("page");
      if (page && page.prefetch && !this.__tree.isSelected(item)) {
        const tab = item.getUserData("tab") || page.defaultTab || null;
        page.prefetch({ group: item.getUserData("assetGroup") || 0, network: item.getUserData("network") || 0, tab,
          can: feature => this.__can(feature) }).forEach(path => ankamon.io.Api.prefetch(path));
      }
    },

    /**
     * Tarayıcının (ve telefonun) Geri/İleri düğmesi menüde gezinilen sayfalar arasında dolaşır (kullanıcı isteği 2026-12-23); eskiden
     * Ankamon'dan çıkıyordu. Adres çubuğu değişmez: girişin sayfası history.state'te durur ({ankNav, ankAt}).
     *
     * Kullanıcı bir pencerenin içindeyken Geri önce o pencereyi kapatır, sayfa değişmez (kullanıcı isteği 2026-12-24) — kural Esc ile
     * aynıdır (ui.WindowEscClose.closeForBack). Arkada açık duran, kullanıcının içinde olmadığı pencerelere dokunulmaz.
     */
    __startHistory() {
      const state = history.state;
      this.__historyAt = (state && state.ankAt) || 0;
      this.__trail = new Map((state && state.ankTrail) || []);
      this.__onPopState = e => {
        const to = e.state;
        const from = this.__historyAt;
        const at = (to && to.ankAt) || 0; // 0: Ankamon açılmadan önceki boş giriş
        if (at === from) {
          return; // aşağıdaki geri alma
        }
        if (at < from && !ankamon.io.Api.isClientLocked() && ankamon.ui.WindowEscClose.closeForBack()) {
          history.go(from - at);
          return;
        }
        if (!to || !to.ankNav) {
          return;
        }
        // Açık iletişim kutusunun (yazılmış olabilecek alanlarıyla) ya da kilit ekranının arkasında sayfa değişmez.
        const root = qx.core.Init.getApplication().getRoot();
        if (ankamon.io.Api.isClientLocked() || root.getWindows().some(w => w.getModal() && w.isVisible())) {
          history.go(from - to.ankAt);
          return;
        }
        if (this.__desktop) {
          // Masaüstünde Geri/İleri açık sayfa pencereleri arasında dolaşır; kapatılmış pencere atlanır, yeniden açılmaz. O yönde açık
          // pencere kalmadıysa olduğu yerde durur (yoksa tek basışta Ankamon'dan çıkıyordu, komisyon bulgusu 2026-12-30).
          (to.ankTrail || []).forEach(pair => this.__trail.set(pair[0], pair[1]));
          this.__trail.set(at, to.ankNav);
          let goal = at;
          while (this.__trail.has(goal) && !this.__desktop.hasPage(this.__trail.get(goal))) {
            goal += at < from ? -1 : 1;
          }
          if (goal !== at) {
            history.go((this.__trail.has(goal) ? goal : from) - at);
            return;
          }
          this.__historyAt = at;
          this.__desktop.focusPage(to.ankNav);
          return;
        }
        this.__historyAt = to.ankAt;
        this.__historyReplace = true;
        const gone = to.ankNav.group && this.__groupInfo && !this.__groupInfo.has(to.ankNav.group);
        this.__openPage(gone ? { page: "network" } : to.ankNav); // silinmiş grubun sayfası boş açılmasın: Varlıklar
        // Sayfa artık açılamıyorsa (kalkan yetki) kayıt açık kalan sayfaya döner.
        this.__recordHistory(this.__historyNav || to.ankNav);
      };
      window.addEventListener("popstate", this.__onPopState);
    },

    /** Seçilen düğümü geçmişe yazar (bkz. HISTORY_MS); aynı sayfaya yeni giriş açılmaz. */
    __recordHistory(nav) {
      this.__historyNav = nav;
      clearTimeout(this.__historyTimer);
      this.__historyTimer = setTimeout(() => {
        if (this.isDisposed()) {
          return;
        }
        const replace = this.__historyReplace;
        this.__historyReplace = false;
        const same = history.state && JSON.stringify(history.state.ankNav) === JSON.stringify(this.__historyNav);
        if (!same) {
          this.__historyAt += replace ? 0 : 1;
          const entry = { ankNav: this.__historyNav, ankAt: this.__historyAt };
          if (this.__desktop) {
            // Kayıtların izi: Geri'ye basınca hangi eski kaydın penceresi açık, yenilenen sayfa da bilsin. İlerideki kayıtlar silinir.
            this.__trail = new Map([...this.__trail].filter(pair => pair[0] < this.__historyAt).slice(-ankamon.ui.Shell.TRAIL));
            this.__trail.set(this.__historyAt, this.__historyNav);
            entry.ankTrail = [...this.__trail];
          }
          history[replace ? "replaceState" : "pushState"](entry, "");
        }
      }, ankamon.ui.Shell.HISTORY_MS);
    },

    /**
     * Loglar sayfasını açar, ağaçtaki seçimi de verilen moda taşır (yoksa ağaçta önceki sayfa seçili
     * kalır; ona yeniden tıklamak changeSelection üretmediğinden geri dönülemez hâle gelirdi).
     * @return {ankamon.page.Logs|null}
     */
    __openLogsPage(mode) {
      if (this.isDisposed()) {
        return null;
      }
      const page = ankamon.ui.Shell.PAGES.find(p => p.id === "logs");
      if (!page || !this.__allowed(page)) {
        return null;
      }
      let leaf = null;
      this.__tree.getRoot().getItems(true).forEach(item => {
        if (!leaf && item.getUserData("page") === page && item.getUserData("tab") === mode) {
          leaf = item;
        }
      });
      if (!leaf) {
        // Loglar'ın sekmeleri ağaçta yaprak değil (2026-12-03): vurgu sayfanın kendi düğümüne.
        leaf = this.__tree.getRoot().getItems(true).find(item => item.getUserData("page") === page && !item.getUserData("tab")) || null;
      }
      if (leaf) {
        // Yalnız ağaçtaki vurguyu taşır; sayfanın kendi modu/süzgeci çağıran tarafından kurulur
        // (changeSelection'ın kendi setMode'u ayrıca bir yenileme daha başlatmasın).
        this.__reveal(leaf);
        this.__silentTree = true;
        this.__tree.setSelection([leaf]);
        this.__silentTree = false;
      }
      return this.__open(page);
    },

    /**
     * Bkz. OPEN_LOGS: Sistem logları moduna alır ve verilen cihaza süzer.
     * @param data {Number|Map} cihaz kimliği ya da {deviceId, severity} (ör. Genel bakış'tan "3" = hatalar)
     */
    __openLogsForDevice(data) {
      const opts = typeof data === "object" && data !== null ? data : { deviceId: data };
      const widget = this.__openLogsPage("system");
      if (widget && widget.setDeviceFilter) {
        widget.setDeviceFilter(opts.deviceId, opts.severity);
      }
    },

    /** Bkz. OPEN_LOGS_MODE: cihaz süzgeci olmadan, yalnız verilen moda ("system"|"command") geçer. */
    __openLogsMode(mode) {
      const widget = this.__openLogsPage(mode);
      if (widget && widget.setMode) {
        widget.setMode(mode);
      }
    },

    /** Logonun altındaki "v0.1.0 · abc1234" satırı; bilgi gelene kadar yer kaplamaz. */
    __createBuildStampLabel() {
      const label = new qx.ui.basic.Label().set({
        font: "app-surum-damgasi", textColor: "app-header-text", opacity: 0.75, visibility: "excluded"
      });
      ankamon.io.Api.get("/surum-damgasi").then(stamp => {
        const parts = [stamp.version && `v${stamp.version}`, stamp.commit].filter(Boolean);
        if (!parts.length) {
          return;
        }
        label.setValue(parts.join(" · "));
        if (stamp.built_at) {
          label.setToolTipText(`Derleme: ${new Date(stamp.built_at).toLocaleString("tr-TR")}`);
        }
        label.show();
      }).catch(() => null);
      return label;
    },

    __createHeader() {
      const header = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" })).set({
        padding: [4, 10], // kompakt üst çubuk (kullanıcı isteği 2026-12-12)
        backgroundColor: "app-header"
      });
      // Sol menüyü katlama (kullanıcı isteği 2026-11-10: üst paneli katlayan düğme gibi ok — açıkken sola, katlıyken sağa).
      const arrow = name => ankamon.ui.IconSet.svg(name, 14);
      const LEFT = "angleLeft";
      const RIGHT = "angleRight";
      const fold = new qx.ui.form.Button(arrow(LEFT)).set({ rich: true, center: true, toolTipText: "Menüyü gizle", width: 28, paddingLeft: 4, paddingRight: 4 });
      fold.getChildControl("label").set({ minWidth: 14, minHeight: 14 });
      fold.addListener("execute", () => {
        const show = !this.__navPane.isVisible();
        this.__navPane.setVisibility(show ? "visible" : "excluded");
        fold.set({ label: arrow(show ? LEFT : RIGHT), toolTipText: show ? "Menüyü gizle" : "Menüyü göster" });
      });
      header.add(fold);
      // Logo simgesi: ekran çerçevesi başlık yazısının renginde (temaların koyu/mavi başlık zemininde seçilsin).
      // Tıklanınca geliştiriciye anonim mesaj penceresi (bkz. ui.DeveloperContactWindow).
      const logo = new qx.ui.basic.Label(ankamon.ui.Logo.icon(24, "currentColor", true)).set({
        rich: true, textColor: "app-header-text", cursor: "pointer", toolTipText: "Geliştiriciye yazın: eleştiri, öneri, teşekkür…"
      });
      logo.addListener("tap", () => ankamon.ui.DeveloperContactWindow.open());
      header.add(logo);
      const brand = new qx.ui.container.Composite(new qx.ui.layout.VBox()).set({ backgroundColor: "app-header" });
      // "Ankamon > Bakım > Sensörler": sayfa başlıklarının yerine (bkz. ui.ShellNavPath; ağaçtan beslenir — __createTree).
      this.__navPath = new ankamon.ui.ShellNavPath();
      brand.add(this.__navPath);
      brand.add(this.__createBuildStampLabel());
      header.add(brand);
      header.add(new qx.ui.core.Spacer(), { flex: 1 });
      // Kullanıcı adı tıklanınca menü: Profil…, Oturumu kilitle, Çıkış (kullanıcı isteği 2026-11-27 — ui.profile.UserMenu).
      header.add(new ankamon.ui.profile.UserMenu(this.__user));
      const logout = new qx.ui.form.Button("Çıkış").set({ paddingLeft: 9, paddingRight: 9, font: "small" });
      logout.addListener("execute", async () => {
        await ankamon.io.Api.post("/auth/logout").catch(() => null);
        qx.event.message.Bus.dispatchByName(ankamon.io.Api.UNAUTHORIZED);
      });
      header.add(logout);
      return this.__foldableHeader(header);
    },

    /**
     * Üst panel katlanabilir (kullanıcı isteği: dikey alan). Katlıyken yerinde ince bir şerit ve ortasında "Üst paneli göster"
     * düğmesi kalır; şeride ya da düğmeye tıklayınca panel geri açılır. Durum kullanıcı başına sunucuda kaydedilir ve girişte
     * oradan yüklenir (users.ui_prefs["header.folded"], bkz. AuthApi::prefs ve /auth/me).
     *
     * Oklar SVG (ui.IconSet): "▴/▾" karakterleri bazı temaların yazı tipinde (ör. macOS) neredeyse
     * görünmüyordu (kullanıcı bildirimi). Düğmeler temanın kendi düğme görünümünde: her temada seçilir.
     */
    __foldableHeader(header) {
      const prefs = this.__user.ui_prefs || (this.__user.ui_prefs = {});
      const chevron = (name, size) => ankamon.ui.IconSet.svg(name, size);
      // Simge pointer-events:none (bkz. IconSet.svg): tıklama SVG'ye düşünce bazı temalarda (Bernstein) düğmeye iletilmiyordu.
      const UP = "angleUp";
      const DOWN = "angleDown";
      // rich düğmenin kendisine (Atom) verilir: etikete sonradan verilince boyut düz metne göre ölçülüyor, ok kırpılıyordu.
      const iconButton = (html, tip) => new qx.ui.form.Button(html).set({ rich: true, toolTipText: tip, center: true });
      const hide = iconButton(chevron(UP, 14), "Üst paneli gizle (yerinde kalan şeritten geri açılır)").set({ width: 28, paddingLeft: 4, paddingRight: 4 });
      hide.getChildControl("label").set({ minWidth: 14, minHeight: 14 });
      header.add(hide);
      const strip = new qx.ui.container.Composite(new qx.ui.layout.HBox().set({ alignX: "center", alignY: "middle" })).set({
        backgroundColor: "app-header", padding: [2, 0], cursor: "pointer", toolTipText: "Üst paneli göster"
      });
      const showButton = iconButton(
        `<span style="display:inline-flex;align-items:center;gap:6px">${chevron(DOWN, 16)}` +
        '<span style="font-size:12px;line-height:16px">Üst paneli göster</span></span>', "Üst paneli göster").set({ padding: [1, 12] });
      strip.add(showButton);
      const apply = folded => {
        header.setVisibility(folded ? "excluded" : "visible");
        strip.setVisibility(folded ? "visible" : "excluded");
      };
      const set = folded => {
        apply(folded);
        prefs["header.folded"] = folded;
        ankamon.io.Api.put("/auth/prefs", { key: "header.folded", value: folded }).catch(() => {
          // Kalıcılık kaybı önemsiz: bir sonraki katlamada yeniden gönderilir.
        });
      };
      hide.addListener("execute", () => set(true));
      showButton.addListener("execute", () => set(false));
      strip.addListener("tap", e => {
        if (e.getTarget() === strip) {
          set(false); // şeridin boş yeri; düğmenin kendi tıklaması execute ile
        }
      });
      apply(!!prefs["header.folded"]);
      const box = new qx.ui.container.Composite(new qx.ui.layout.VBox());
      box.add(header);
      box.add(strip);
      return box;
    }
  },

  destruct() {
    qx.event.message.Bus.unsubscribe(ankamon.io.Connection.RESTORED, this.__refreshOpenPage, this);
    window.removeEventListener("popstate", this.__onPopState);
    if (this.__title && document.title === this.__title) {
      document.title = "Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi"; // giriş ekranı
    }
    clearTimeout(this.__historyTimer);
    clearTimeout(this.__preloadTimer);
    if (this.__desktop) {
      this.__desktop.dispose();
    }
    this.__place.switch.dispose();
    this._disposeObjects("__autoFold");
  }
});
