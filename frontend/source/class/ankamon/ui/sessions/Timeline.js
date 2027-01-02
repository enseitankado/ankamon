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
 * vis-timeline (https://github.com/visjs/vis-timeline, Apache-2.0/MIT) sarmalayıcısı: satırlar
 * (cihaz ya da kullanıcı) ve başlangıç/bitişli çubuklar (oturumlar); fare tekerleği/sürükleme ile
 * yakınlaştırma-kaydırma kütüphanenin kendisinden gelir.
 *
 * Kütüphane derlemede node_modules'tan resource/ankamon/vis/'e kopyalanır (bkz. Dockerfile) ve
 * yalnız bu bileşen ilk kez ekrana geldiğinde yüklenir — diğer sayfaların açılışını ağırlaştırmaz.
 *
 * Gece saatlerini gizleme (setNightsHidden): her günün NIGHT_HOURS aralığı eksenden çıkarılır (vis
 * "hiddenDates", günlük tekrar) — gündüz blokları yan yana gelir, gün başları (07:00) koyu çizgiyle
 * ayrılır; geceye taşan çubuklar o kısmı görünmeden çizilir.
 *
 * Dikey kaydırma çubuğu sağdadır (kullanıcı isteği 2026-12-01): vis onu satır adlarının soluna koyar; o çubuk gizlenir, yerine
 * çizelgenin sağ kenarına SCROLLBAR_PX genişliğinde bir çubuk çizilir (bkz. __syncScrollbar; tarayıcının kendi çubuğu
 * değil: Firefox onun genişletilmesine izin vermez). Satırlar sığıyorsa görünmez.
 *
 * Satır sırası (kullanıcı isteği 2026-12-21): satırlar `order` alanına göre dizilir (setData'ya verilen satırlarda). setOrderable(true)
 * iken soldaki satır adı fareyle (dokunmatikte parmakla) tutulup sürüklenir; satırlar sürükleme SIRASINDA yer değiştirir (vis
 * groupEditable.order). Bırakınca "groupOrder" olayı yeni sırayı verir; kaydetmek çağıranın işidir. Sürükleme sürerken gelen setData
 * bekletilir (tazeleme satırı elden almasın); kenara yaklaşınca liste kendiliğinden kayar. Esc sürüklemeyi başladığı sıraya döndürür.
 * Satırların taşınabildiği ilk bakışta anlaşılsın diye (kullanıcı isteği 2026-12-26) her satır adının başında noktalı tutamak,
 * sütun başlığında ⇅ vardır; ikisinin de ipucu ne yapılacağını söyler (ORDER_HINT).
 *
 * İnce alt bar (kullanıcı isteği 2026-12-21): arka plan öğesi (type "background") className "tm-pr tm-pr-on|tm-pr-off|tm-pr-blind" ile satırın
 * ALTINDA PRESENCE_PX yüksekliğinde renkli şerit olarak çizilir (yazısız; bkz. CSS). Satırlara bu yer setData'nın `barPx`
 * argümanıyla ayrılır.
 *
 * Olaylar: "changeRange" {start, end: Date, byUser} (kullanıcı kaydırma/yakınlaştırmayı bitirince — byUser — ya da
 * setWindow/fit ile), "itemContextmenu" {item: öğe kimliği, event: DOM olayı}, "groupContextmenu"
 * {group: satır kimliği, event: DOM olayı} (soldaki satır adına sağ tıklama), "groupOrder" {order: satır kimlikleri, yukarıdan
 * aşağı} (satır sürükleyip bırakınca).
 *
 * @asset(ankamon/vis/*)
 */
qx.Class.define("ankamon.ui.sessions.Timeline", {
  extend: qx.ui.core.Widget,

  events: {
    changeRange: "qx.event.type.Data",
    itemContextmenu: "qx.event.type.Data",
    itemClick: "qx.event.type.Data",
    groupContextmenu: "qx.event.type.Data",
    groupOrder: "qx.event.type.Data"
  },

  construct() {
    super();
    this.setMinHeight(160);
    this.addListenerOnce("appear", () => this.__init());
    // vis kendi kabının boyutunu yalnız pencere yeniden boyutlanınca okur; qooxdoo yerleşimi
    // (bölme sürükleme, sekme değişimi) değişince elle yeniden çizdirilir.
    this.addListener("resize", () => qx.event.Timer.once(() => this.__timeline && this.__timeline.redraw(), this, 0));
  },

  statics: {
    __loading: null,

    /**
     * "Gece saatlerini gizle" açıkken çizelgede gösterilmeyen saat aralığı: her gün `from`:00'dan
     * ertesi gün `to`:00'a (yerel saat).
     */
    NIGHT_HOURS: { from: 18, to: 7 },

    /** Sağdaki dikey kaydırma çubuğunun genişliği (px). */
    SCROLLBAR_PX: 18,

    /** Satırın tek şeridinin ve her ek şeridin yüksekliği (px; tema/CSS ile ölçüldü — bkz. assignLanes). */
    ROW_PX: 31,
    LANE_PX: 28,

    /** Satırın altındaki ince durum barının (çevrim içi / dışı) yüksekliği ve satıra eklenen yer (px). */
    PRESENCE_PX: 6,
    PRESENCE_ROOM_PX: 9,

    /** Satır adlarının ve sütun başlığının ipucu (setOrderable açıkken). */
    ORDER_HINT: "Sırayı değiştirmek için adından tutup yukarı ya da aşağı sürükleyin (Esc: vazgeç)",

    /** Satır adları sütununun en az genişliği (px); başlık (ör. «Bilgisayar») daha genişse ona göre açılır. */
    LABEL_MIN_PX: 110,

    /**
     * Ctrl+tekerlek yalnız zaman eksenini ölçekler, satır yükseklikleri değişmez (kullanıcı isteği 2026-11-23). vis'in kendi
     * yığması (stack: true) çubukların PİKSEL çakışmasına bakar: uzaklaşınca kısa oturumlar üst üste biniyor, satırlar 29 px'ten
     * 116 px'e büyüyordu; satır yüksekliği yalnız görünen çubuklara göre de hesaplanıyordu. Bunun yerine şeritler GERÇEK zaman
     * çakışmasından, bütün veri üzerinden bir kez atanır (item.subgroup "l<n>", stack: false + stackSubgroups) ve her satırın
     * etiketine en çok şerit sayısına göre sabit en az yükseklik verilir (vis group.style → --tm-row-min → .vis-inner) — yakınlaştırma ve
     * görünen aralık satır yüksekliğini değiştirmez. Arka plan öğeleri (cihaz kapalı) şeritsiz, bütün satırı kaplar.
     *
     * Satırlar 2–3 şerit yüksekliğe çıkıyordu (kullanıcı isteği 2026-11-27, "bazı satırlar çift bazıları 3 satır"): süresiz ekran
     * görüntüsü simgesi (type "box", 📷) oturum çubuğunun içine düştüğünden çakışma sayılıp ayrı şeride iniyordu; cihaz görünümünde
     * de web terminal oturumu aynı cihazın açık oturumuyla çakışıp şerit açıyordu (cihaz oturumları kendi aralarında çakışmaz).
     * Artık 📷 hiç şerit açmaz (hep ilk şeritte, çubuğun üstünde çizilir — CSS z-index); singleLane (cihaz görünümü) verilirse
     * bütün öğeler tek şerittedir, web terminal çubuğu oturum çubuğunun üstüne biner. Kullanıcı görünümünde aynı kişinin aynı anda
     * birden çok cihazdaki oturumu gerçek eşzamanlılıktır; orada şeritler kalır.
     * @param groups {Array} {id, content} — style eklenir  @param items {Array} {group, start, end?, type?} — subgroup eklenir
     * @param singleLane {Boolean?} her satır tek şerit (cihaz görünümü)
     * @param barPx {Number?} her satırın altına ince bar için eklenecek yer (px)
     */
    assignLanes(groups, items, singleLane, barPx) {
      const T = ankamon.ui.sessions.Timeline;
      const byGroup = new Map();
      const laned = i => i.type !== "background" && i.type !== "box";
      items.filter(i => !laned(i) && i.type !== "background").forEach(i => {
        i.subgroup = "l0";
      });
      items.filter(laned).forEach(i => {
        if (singleLane) {
          i.subgroup = "l0";
          return;
        }
        if (!byGroup.has(i.group)) {
          byGroup.set(i.group, []);
        }
        byGroup.get(i.group).push(i);
      });
      const lanesOf = new Map();
      byGroup.forEach((list, group) => {
        list.sort((a, b) => a.start - b.start);
        const ends = [];
        list.forEach(i => {
          const start = +i.start;
          const end = +(i.end || i.start);
          let lane = ends.findIndex(e => e <= start);
          if (lane < 0) {
            lane = ends.length;
            ends.push(end);
          } else {
            ends[lane] = end;
          }
          i.subgroup = "l" + lane;
        });
        lanesOf.set(group, ends.length);
      });
      // En az yükseklik .vis-label'ın KENDİSİNE değil iç kutusuna (.vis-inner) verilir (bkz. CSS --tm-row-min): vis satır
      // yüksekliğini dom.inner.clientHeight ile çubukların yüksekliğinden hesaplar ve aynı değeri hem etikete hem çubuk
      // satırına (.vis-group) satır içi height olarak yazar (Group._didResize/_applyGroupHeight). Etiketteki min-height
      // bu hesaba girmiyordu: çubukları alçak satırda etiket min-height'a büyüyor, sağdaki satır büyümüyordu — her satır
      // birkaç piksel kayıyor, aşağı inildikçe bilgisayar adları kendi satırlarından uzaklaşıyordu (kullanıcı isteği
      // 2026-11-27). İç kutuya verilen en az yükseklik ölçüme girer, iki taraf hep aynı yüksekliği alır.
      groups.forEach(g => {
        g.style = `--tm-row-min: ${T.ROW_PX + (Math.max(1, lanesOf.get(g.id) || 1) - 1) * T.LANE_PX + (barPx || 0)}px`;
      });
    },

    /** NIGHT_HOURS'u kısa metin olarak verir: "18:00–07:00". */
    nightHoursText() {
      const H = ankamon.ui.sessions.Timeline.NIGHT_HOURS;
      const hh = h => String(h).padStart(2, "0") + ":00";
      return hh(H.from) + "–" + hh(H.to);
    },

    /** Kütüphaneyi (bir kez) yükler. @return {Promise} */
    load() {
      if (!this.__loading) {
        const rm = qx.util.ResourceManager.getInstance();
        qx.bom.Stylesheet.includeFile(rm.toUri("ankamon/vis/vis-timeline-graph2d.min.css"));
        qx.bom.Stylesheet.createElement(this.CSS);
        const loader = new qx.util.DynamicScriptLoader([rm.toUri("ankamon/vis/vis-timeline-graph2d.min.js")]);
        // start() yalnız qx.promise açıkken Promise döndürür; olaylar her durumda gelir.
        this.__loading = new Promise((resolve, reject) => {
          loader.addListenerOnce("ready", () => resolve());
          loader.addListenerOnce("failed", e => {
            this.__loading = null;
            reject(new Error(String(e.getData())));
          });
          loader.start();
        });
      }
      return this.__loading;
    },

    /**
     * Oturum durumu sınıfları (bkz. ui.sessions.Users.STATES) ve uygulama temasına uyum: satır adları ile saat ekseni temanın yazı
     * rengini alır, çizgiler iki zeminde de okunan yarı saydam gridir (vis'in sabit koyu grisi koyu temada görünmüyordu — 2026-12-26).
     */
    CSS: `
      .vis-timeline { border-color: #dadce0; font-family: inherit; font-size: 12px; }
      .tm-mount .vis-labelset .vis-label, .tm-mount .vis-time-axis .vis-text { color: inherit; }
      .tm-mount .vis-time-axis .vis-text { opacity: .8; }
      .tm-mount .vis-timeline, .tm-mount .vis-timeline .vis-panel, .tm-mount .vis-labelset .vis-label, .tm-mount .vis-foreground .vis-group,
      .tm-mount .vis-time-axis .vis-grid.vis-major { border-color: rgba(128,134,139,.5); }
      .tm-mount .vis-time-axis .vis-grid.vis-minor { border-color: rgba(128,134,139,.25); }
      .vis-item { border-radius: 3px; border-width: 1px; font-size: 11px; }
      .vis-item.vis-selected { box-shadow: 0 0 0 2px #1a73e8; }
      .vis-item .vis-item-content { padding: 1px 4px; }
      .vis-labelset .vis-label .vis-inner { padding: 4px 8px; box-sizing: border-box; min-height: var(--tm-row-min, 0px);
        min-width: var(--tm-label-min, 0px); }
      .tm-mount .vis-panel.vis-vertical-scroll { scrollbar-width: none; }
      .tm-mount .vis-panel.vis-vertical-scroll::-webkit-scrollbar { display: none; }
      .tm-vscroll { position: absolute; right: 0; box-sizing: border-box; background: #f1f3f4; border: 1px solid #dadce0;
        touch-action: none; }
      .tm-vthumb { position: absolute; left: 2px; right: 2px; border-radius: 7px; background: #9aa0a6; }
      .tm-vthumb:hover, .tm-vscroll.tm-dragging .tm-vthumb { background: #5f6368; }
      .tm-group-header { position: absolute; top: 0; left: 0; z-index: 2; box-sizing: border-box;
        align-items: flex-end; padding: 0 8px 4px; font-weight: bold; overflow: hidden; white-space: nowrap; }
      .vis-item.tm-s-ok, .tm-legend.tm-s-ok { background: #ceead6; border-color: #34a853; color: #0d652d; }
      .vis-item.tm-s-open, .tm-legend.tm-s-open { background: #d2e3fc; border-color: #1a73e8; color: #174ea6; }
      .vis-item.tm-s-locked, .tm-legend.tm-s-locked { background: #e9defc; border-color: #8430ce; color: #5e1d99; }
      .vis-item.tm-s-offline, .tm-legend.tm-s-offline { background: #fad2cf; border-color: #d93025; color: #a50e0e; }
      .vis-item.tm-s-superseded, .tm-legend.tm-s-superseded { background: #feefc3; border-color: #f29900; color: #8a4d00; }
      .vis-item.tm-s-web, .tm-legend.tm-s-web { background: #e8eaed; border-color: #80868b; color: #3c4043; }
      .vis-item.vis-range.tm-s-web { z-index: 2; }
      .vis-item.vis-background.tm-off { background: repeating-linear-gradient(135deg,
        rgba(95,99,104,.16) 0 6px, rgba(95,99,104,.08) 6px 12px); }
      .tm-legend.tm-off { background: rgba(95,99,104,.22); border-color: #9aa0a6; }
      .vis-item.vis-box.tm-shot { background: #fff; border: 1px solid #1a73e8; color: #1a73e8; cursor: pointer; z-index: 3; }
      .vis-item.vis-box.tm-shot:hover { background: #1a73e8; color: #fff; }
      .vis-item.vis-box.tm-shot .vis-item-content { box-sizing: border-box; min-width: 22px; height: 18px; padding: 0; line-height: 16px;
        text-align: center; font-size: 12px; }
      .vis-item.vis-dot.tm-shot, .vis-item.vis-line.tm-shot { display: none; }
      .tm-nights-hidden .vis-grid.vis-vertical.vis-major { border-left: 2px solid #80868b; }
      .vis-item.vis-background.tm-pr { background: none; }
      .vis-item.vis-background.tm-pr::after { content: ""; position: absolute; left: 0; right: 0; bottom: 1px; height: 6px;
        border-radius: 1px; }
      .vis-item.vis-background.tm-pr-on::after, .tm-legend.tm-pr-on { background: #34a853; border-color: #34a853; }
      .vis-item.vis-background.tm-pr-off::after, .tm-legend.tm-pr-off { background: #ee675c; border-color: #ee675c; }
      .vis-item.vis-background.tm-pr-blind::after, .tm-legend.tm-pr-blind { background: #b8bec6; border-color: #b8bec6; }
      .tm-legend.tm-pr { height: 6px !important; vertical-align: 2px !important; }
      .tm-orderable .vis-labelset .vis-label, .tm-orderable .vis-labelset .vis-label.draggable { cursor: grab; }
      .tm-orderable .vis-labelset .vis-label:hover { background: rgba(26,115,232,.06); }
      .tm-orderable .vis-labelset .vis-label .vis-inner::before { content: ""; display: inline-block; width: 8px; height: 13px;
        margin: 0 7px 0 -3px; vertical-align: -2px; opacity: .45; background: radial-gradient(circle, currentColor 1.1px, transparent 1.5px)
        0 0 / 4px 4.33px; }
      .tm-orderable .vis-labelset .vis-label:hover .vis-inner::before { opacity: 1; color: #1a73e8; }
      .tm-orderable .tm-group-header { cursor: help; }
      .tm-orderable .tm-group-header::after { content: "⇅"; margin-left: 6px; font-weight: normal; opacity: .65; }
      .tm-orderable .vis-labelset .vis-label.vis-group-is-dragging { cursor: grabbing !important; background: rgba(26,115,232,.14);
        box-shadow: inset 3px 0 0 #1a73e8; }
      .vis-foreground .vis-group.vis-group-is-dragging { background: rgba(26,115,232,.06); }
      .tm-legend { display: inline-block; width: 12px; height: 12px; border-radius: 2px;
        border: 1px solid; vertical-align: -2px; margin: 0 4px 0 10px; }
    `,

    /** Eksen etiketleri Türkçe (kütüphanenin gömülü moment'i yalnız İngilizce ay adı bilir). */
    __label(date, scale, major) {
      const d = date.toDate ? date.toDate() : new Date(date);
      const f = opts => d.toLocaleString("tr-TR", opts);
      if (major) {
        switch (scale) {
          case "millisecond": case "second": case "minute":
            return f({ day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
          case "hour":
            return f({ day: "numeric", month: "long", year: "numeric", weekday: "long" });
          case "weekday": case "day": case "week":
            return f({ month: "long", year: "numeric" });
          case "month":
            return f({ year: "numeric" });
          default:
            return "";
        }
      }
      switch (scale) {
        case "millisecond": case "second":
          return f({ hour: "2-digit", minute: "2-digit", second: "2-digit" });
        case "minute": case "hour":
          return f({ hour: "2-digit", minute: "2-digit" });
        case "weekday":
          return f({ day: "numeric", weekday: "short" });
        case "day": case "week":
          return f({ day: "numeric", month: "short" });
        case "month":
          return f({ month: "short" });
        default:
          return f({ year: "numeric" });
      }
    }
  },

  members: {
    __timeline: null,
    __ready: false,
    __items: null,
    __groups: null,
    __pending: null,
    __pendingWindow: null,
    __pendingFit: false,
    __header: "",
    __headerEl: null,
    __labelMin: 0,
    __mount: null,
    __scroller: null,
    __thumb: null,
    __nightsHidden: false,
    __orderable: false,
    __dragStart: null,
    __autoScroll: null,

    /**
     * Satır adları sürüklenerek sıralanabilsin mi (bkz. sınıf başı not). Kütüphane yüklenmeden çağrılırsa ilk çizimde uygulanır.
     * @param on {Boolean}
     */
    setOrderable(on) {
      this.__orderable = !!on;
      if (this.__timeline) {
        this.__timeline.setOptions({ groupEditable: { order: this.__orderable, add: false, remove: false } });
        this.__timeline.dom.root.classList.toggle("tm-orderable", this.__orderable);
      }
    },

    /** Satır sürükleniyor mu (tazeleme o sırada veriyi değiştirmesin). */
    isDragging() {
      return !!(this.__timeline && this.__timeline.itemSet.groupTouchParams.isDragging);
    },

    /** @return {Array} satır kimlikleri, ekrandaki sırayla (yukarıdan aşağı) */
    getGroupOrder() {
      return this.__groups ? this.__groups.getIds({ order: "order" }) : [];
    },

    /**
     * Sürüklemenin yardımcıları: başladığı sıra (Esc ile dönülür) ve kenarda kendiliğinden kaydırma. vis'in kendi sürüklemesi
     * yalnız satırların yerini değiştirir; liste uzunsa görünmeyen satıra varılamıyordu.
     */
    __bindGroupDrag() {
      const root = this.__timeline.dom.root;
      const left = this.__timeline.dom.left;
      left.addEventListener("pointerdown", () => {
        if (this.__orderable) {
          this.__dragStart = this.getGroupOrder().map(id => [id, this.__groups.get(id).order]);
        }
      }, true);
      const stopScroll = () => {
        clearInterval(this.__autoScroll);
        this.__autoScroll = null;
      };
      root.addEventListener("pointermove", e => {
        if (!this.isDragging()) {
          stopScroll();
          return;
        }
        const box = this.__timeline.dom.centerContainer.getBoundingClientRect();
        const edge = 28;
        const dir = e.clientY < box.top + edge ? -1 : e.clientY > box.bottom - edge ? 1 : 0;
        stopScroll();
        if (dir) {
          this.__autoScroll = setInterval(() => {
            if (!this.isDragging() || this.isDisposed()) {
              stopScroll();
              return;
            }
            this.__scrollTo(-this.__timeline.props.scrollTop + dir * 14);
          }, 40);
        }
      });
      root.addEventListener("pointerup", stopScroll);
      this.__onKey = e => {
        if (e.key !== "Escape" || !this.isDragging() || !this.__dragStart) {
          return;
        }
        e.stopPropagation();
        // Başlangıç sırasına dön ve sürüklemeyi bitir: vis tutulan satırı bırakınca ("group" boş) olay vermez, kaydedilmez.
        const params = this.__timeline.itemSet.groupTouchParams;
        const group = params.group;
        params.group = null;
        params.isDragging = false;
        if (group) {
          group.dom.label.classList.remove("vis-group-is-dragging");
          group.dom.foreground.classList.remove("vis-group-is-dragging");
        }
        this.__groups.update(this.__dragStart.map(([id, order]) => ({ id, order })));
        this.__dragStart = null;
        stopScroll();
        this.__applyPending();
      };
      document.addEventListener("keydown", this.__onKey, true);
    },

    __onKey: null,

    /** Sürükleme sırasında bekletilen veriyi (tazeleme) uygular. */
    __applyPending() {
      qx.event.Timer.once(() => {
        if (this.__pending && this.__timeline && !this.isDisposed() && !this.isDragging()) {
          const p = this.__pending;
          this.__pending = null;
          this.setData(p.groups, p.items, p.singleLane, p.barPx);
        }
      }, this, 0);
    },

    /**
     * Gece saatlerini (NIGHT_HOURS) çizelgeden çıkarır ya da geri getirir. Kütüphane yüklenmeden
     * çağrılırsa ilk çizimde uygulanır.
     * @param on {Boolean}
     */
    setNightsHidden(on) {
      this.__nightsHidden = !!on;
      if (!this.__timeline) {
        return;
      }
      this.__timeline.setOptions({ hiddenDates: this.__hiddenDates() });
      this.__timeline.dom.root.classList.toggle("tm-nights-hidden", this.__nightsHidden);
      if (this.__ready) {
        // Görünen aralığın ucu gizli saate düştüyse kütüphane onu kaydırır: özet yeni aralıkla.
        this.__fireRange();
      }
    },

    /** @return {Boolean} gece saatleri gizli mi (bkz. setNightsHidden) */
    getNightsHidden() {
      return this.__nightsHidden;
    },

    /** vis "hiddenDates" seçeneği: günlük tekrarlanan tek gece aralığı (kapalıyken boş). */
    __hiddenDates() {
      if (!this.__nightsHidden) {
        return [];
      }
      const H = ankamon.ui.sessions.Timeline.NIGHT_HOURS;
      // Herhangi bir günün aralığı örnek verilir; kütüphane her güne yayar (repeat: "daily").
      return [{ start: new Date(2000, 0, 1, H.from), end: new Date(2000, 0, H.from > H.to ? 2 : 1, H.to), repeat: "daily" }];
    },

    /**
     * Satır adları sütununun başlığı (ör. "Bilgisayar", "Kullanıcı"): eksen satırının solundaki boş köşeye
     * yazılır; her yeniden çizimde sütunun genişliğine/eksenin yüksekliğine uydurulur. Sütun en az başlık kadar geniştir: kısa
     * bilgisayar adlarında («PC-1») başlık kırpılıyordu (kullanıcı isteği 2026-12-23).
     */
    setGroupHeader(text) {
      this.__header = text || "";
      this.__placeHeader();
    },

    __placeHeader() {
      if (!this.__timeline || this.isDisposed()) {
        return;
      }
      const left = this.__timeline.dom.leftContainer;   // .vis-panel.vis-left (dom.left içindeki içerik kutusu)
      if (!this.__headerEl) {
        this.__headerEl = document.createElement("div");
        this.__headerEl.className = "tm-group-header";
        this.__timeline.dom.root.appendChild(this.__headerEl);
      }
      if (this.__headerEl.textContent !== this.__header || !this.__labelMin) {
        this.__headerEl.textContent = this.__header;
        this.__headerEl.title = this.__orderable ? ankamon.ui.sessions.Timeline.ORDER_HINT : "";
        // Başlığın kendi genişliği (kabının genişliğinden bağımsız): sütun ona göre açılır, çizelge bir kez yeniden çizilir.
        Object.assign(this.__headerEl.style, { width: "max-content", display: "flex" });
        const min = Math.max(ankamon.ui.sessions.Timeline.LABEL_MIN_PX, this.__headerEl.offsetWidth + 4);
        if (this.__headerEl.offsetWidth && min !== this.__labelMin) {
          this.__labelMin = min;
          this.__timeline.dom.root.style.setProperty("--tm-label-min", min + "px");
          this.__timeline.redraw();
        }
      }
      // Sekme gizliyken (ör. sayfa açılışında Kullanıcılar sekmesi seçili değilken) çizim boyutsuz
      // yapılır: eksen yerleşene dek kısa aralıklarla yeniden ölçülür.
      const top = parseFloat(left.style.top) || 0;   // vis panelin yerini satır içi stille verir
      if (!top && this.__header) {
        qx.event.Timer.once(this.__placeHeader, this, 250);
      }
      Object.assign(this.__headerEl.style, {
        width: left.offsetWidth + "px",
        height: top + "px",
        display: this.__header && left.offsetWidth >= ankamon.ui.sessions.Timeline.LABEL_MIN_PX / 2 ? "flex" : "none"      // satır yokken sütun da yok
      });
    },

    /** vis'in kabını ve sağdaki kaydırma çubuğunu içerik öğesine yerleştirir. @return {Element} vis'in kabı */
    __buildMount() {
      const root = this.getContentElement().getDomElement();
      this.__mount = document.createElement("div");
      this.__mount.className = "tm-mount";
      // vis kabına position: relative yazar: boyut inset ile değil genişlik/yükseklikle verilir.
      Object.assign(this.__mount.style, { width: "100%", height: "100%" });
      this.__scroller = document.createElement("div");
      this.__scroller.className = "tm-vscroll";
      Object.assign(this.__scroller.style, { width: ankamon.ui.sessions.Timeline.SCROLLBAR_PX + "px", display: "none" });
      this.__thumb = document.createElement("div");
      this.__thumb.className = "tm-vthumb";
      this.__scroller.appendChild(this.__thumb);
      root.append(this.__mount, this.__scroller);
      this.__bindScrollbar();
      return this.__mount;
    },

    /** Satırları dikeyde `top` pikseline kaydırır (vis sınırları kendisi uygular). */
    __scrollTo(top) {
      this.__timeline._setScrollTop(-top);
      this.__timeline._redraw();
    },

    /** Çubuğun fare/dokunma davranışı: tutamak sürüklenir, boş yere basınca bir ekran boyu kayar, tekerlek çalışır. */
    __bindScrollbar() {
      const bar = this.__scroller;
      let grab = null;
      bar.addEventListener("pointerdown", e => {
        if (e.button !== 0 || !this.__timeline) {
          return;
        }
        e.preventDefault();
        const props = this.__timeline.props;
        const box = this.__thumb.getBoundingClientRect();
        if (e.target !== this.__thumb) {
          this.__scrollTo(-props.scrollTop + (e.clientY < box.top ? -1 : 1) * props.centerContainer.height);
          return;
        }
        grab = { y: e.clientY, from: -props.scrollTop };
        bar.setPointerCapture(e.pointerId);
        bar.classList.add("tm-dragging");
      });
      bar.addEventListener("pointermove", e => {
        const room = bar.clientHeight - this.__thumb.offsetHeight;
        if (grab && room > 0) {
          this.__scrollTo(grab.from + (e.clientY - grab.y) * -this.__timeline.props.scrollTopMin / room);
        }
      });
      const release = () => {
        grab = null;
        bar.classList.remove("tm-dragging");
      };
      bar.addEventListener("pointerup", release);
      bar.addEventListener("pointercancel", release);
      bar.addEventListener("wheel", e => {
        e.preventDefault();
        this.__scrollTo(-this.__timeline.props.scrollTop + e.deltaY * (e.deltaMode ? 40 : 1));
      }, { passive: false });
    },

    /** Sağdaki çubuğun boyutunu ve tutamağın yerini çizelgeye uydurur (her çizimden sonra). */
    __syncScrollbar() {
      if (!this.__timeline || this.isDisposed()) {
        return;
      }
      const props = this.__timeline.props;
      const view = props.centerContainer.height;
      const max = -props.scrollTopMin;
      const needed = view > 0 && max > 1;
      this.__mount.style.width = needed ? `calc(100% - ${ankamon.ui.sessions.Timeline.SCROLLBAR_PX}px)` : "100%";
      this.__scroller.style.display = needed ? "block" : "none";
      if (!needed) {
        return;
      }
      this.__scroller.style.top = (parseFloat(this.__timeline.dom.leftContainer.style.top) || 0) + "px";
      this.__scroller.style.height = view + "px";
      const track = this.__scroller.clientHeight;
      const size = Math.max(Math.min(36, track), track * view / (view + max));
      this.__thumb.style.height = size + "px";
      this.__thumb.style.top = (track - size) * -props.scrollTop / max + "px";
    },

    /**
     * Satırları ve çubukları verir. Var olan kimlikler yerinde güncellenir, artık olmayanlar
     * silinir — kullanıcının yakınlaştırdığı aralık ve kaydırma konumu korunur.
     * @param groups {Array} [{id, content, title?}]  @param items {Array} vis öğeleri
     */
    setData(groups, items, singleLane, barPx) {
      ankamon.ui.sessions.Timeline.assignLanes(groups, items, singleLane, barPx);
      if (this.__orderable) {
        groups.forEach(g => {
          g.title = ankamon.ui.sessions.Timeline.ORDER_HINT;
        });
      }
      if (!this.__timeline || this.isDragging()) {
        // Sürükleme sürerken gelen veri bırakınca uygulanır.
        this.__pending = { groups, items, singleLane, barPx };
        return;
      }
      this.__sync(this.__groups, groups);
      this.__sync(this.__items, items);
    },

    /** Görünen aralığı ayarlar. @param start {Date} @param end {Date} */
    setWindow(start, end) {
      if (!this.__ready) {
        this.__pendingWindow = [start, end];
        this.__pendingFit = false;
        return;
      }
      this.__timeline.setWindow(start, end, { animation: false });
      this.__fireRange();
    },

    /** Aralığı, görünen bütün çubukları kapsayacak şekilde ayarlar. */
    fit() {
      if (!this.__ready) {
        this.__pendingFit = true;
        this.__pendingWindow = null;
        return;
      }
      if (this.__items.length) {
        this.__timeline.fit({ animation: false });
      }
      this.__fireRange();
    },

    /** @return {Map|null} {start, end: Date} — kütüphane henüz yüklenmediyse bekleyen aralık */
    getWindow() {
      if (this.__ready) {
        const w = this.__timeline.getWindow();
        return { start: w.start, end: w.end };
      }
      return this.__pendingWindow ? { start: this.__pendingWindow[0], end: this.__pendingWindow[1] } : null;
    },

    __sync(dataSet, rows) {
      const ids = new Set(rows.map(r => r.id));
      dataSet.remove(dataSet.getIds().filter(id => !ids.has(id)));
      dataSet.update(rows);
    },

    __fireRange(byUser = false) {
      const w = this.__timeline.getWindow();
      this.fireDataEvent("changeRange", { start: w.start, end: w.end, byUser });
    },

    async __init() {
      try {
        await ankamon.ui.sessions.Timeline.load();
      } catch (e) {
        this.getContentElement().getDomElement().textContent = "Zaman çizelgesi kütüphanesi yüklenemedi.";
        return;
      }
      const label = ankamon.ui.sessions.Timeline.__label;
      this.__items = new vis.DataSet();
      this.__groups = new vis.DataSet();
      const now = Date.now();
      this.__timeline = new vis.Timeline(this.__buildMount(), this.__items, this.__groups, {
        height: "100%",
        // Şeritler zaman çakışmasından atanır (bkz. assignLanes): vis'in piksel çakışmasına göre yığması kapalı.
        stack: false,
        stackSubgroups: true,
        orientation: { axis: "top", item: "top" },
        // Satır sırası `order` alanından (bkz. setOrderable); sürüklemede iki satırın değeri takas edilir.
        groupOrder: "order",
        groupOrderSwap: (a, b) => {
          const v = a.order;
          a.order = b.order;
          b.order = v;
        },
        groupEditable: { order: this.__orderable, add: false, remove: false },
        // Tekerlek dikey kaydırır, Ctrl+tekerlek yakınlaştırır/uzaklaştırır (kullanıcı isteği; vis: zoomKey basılı değilken
        // tekerlek verticalScroll'a gider).
        verticalScroll: true,
        horizontalScroll: false,
        zoomKey: "ctrlKey",
        showCurrentTime: true,
        zoomMin: 5 * 60 * 1000,
        hiddenDates: this.__hiddenDates(),
        zoomMax: 3 * 365 * 24 * 3600 * 1000,
        margin: { item: { horizontal: 0, vertical: 4 }, axis: 4 },
        tooltip: { followMouse: true, overflowMethod: "cap", delay: 150 },
        locale: "tr",
        locales: { tr: { current: "şimdi", time: "saat", deleteSelected: "Seçileni sil" } },
        format: {
          minorLabels: (date, scale) => label(date, scale, false),
          majorLabels: (date, scale) => label(date, scale, true)
        }
      });
      // Soldaki çubuk gizli: vis satır adlarının yanında ona yer ayırmasın (değeri yeniden boyutlanınca yine ölçüp yazar).
      Object.defineProperty(this.__timeline.props, "scrollbarWidth", { get: () => 0, set: () => {} });
      this.__timeline.dom.root.classList.toggle("tm-nights-hidden", this.__nightsHidden);
      this.__timeline.dom.root.classList.toggle("tm-orderable", this.__orderable);
      this.__bindGroupDrag();
      this.__timeline.on("groupDragged", () => {
        const start = (this.__dragStart || []).map(([id]) => id);
        const order = this.getGroupOrder();
        this.__dragStart = null;
        if (order.join("\u0000") !== start.join("\u0000")) {
          this.fireDataEvent("groupOrder", { order });
        }
        this.__applyPending();
      });
      this.__timeline.on("changed", () => qx.event.Timer.once(this.__syncScrollbar, this, 0));
      this.__timeline.on("rangechanged", props => {
        if (props.byUser) {
          this.__fireRange(true);
        }
      });
      this.__timeline.on("click", props => {
        if (props.item !== null && props.item !== undefined) {
          this.fireDataEvent("itemClick", { item: props.item, event: props.event });
        }
      });
      this.__timeline.on("contextmenu", props => {
        if (props.item !== null && props.item !== undefined) {
          props.event.preventDefault();
          this.fireDataEvent("itemContextmenu", { item: props.item, event: props.event });
        } else if (props.what === "group-label" && props.group !== null && props.group !== undefined) {
          props.event.preventDefault();
          this.fireDataEvent("groupContextmenu", { group: props.group, event: props.event });
        }
      });
      // vis ilk çiziminde aralığı kendisi belirler (veriye sığdırır) ve ondan önce verilen aralığı
      // ezer; bekleyen aralık (yoksa son 7 gün) bu yüzden ilk "changed"den SONRA uygulanır.
      const applyPending = () => {
        this.__timeline.off("changed", applyPending);
        this.__ready = true;
        if (this.__pendingFit) {
          this.fit();
        } else if (this.__pendingWindow) {
          this.setWindow(...this.__pendingWindow);
        } else {
          this.setWindow(new Date(now - 7 * 24 * 3600 * 1000), new Date(now + 3600 * 1000));
        }
        this.__pendingFit = false;
        this.__pendingWindow = null;
      };
      this.__timeline.on("changed", applyPending);
      // "changed" çizim bitmeden gelir (panel konumları henüz yazılmamış): ölçüm bir tur sonra.
      this.__timeline.on("changed", () => qx.event.Timer.once(this.__placeHeader, this, 0));
      if (this.__pending) {
        this.setData(this.__pending.groups, this.__pending.items, this.__pending.singleLane, this.__pending.barPx);
        this.__pending = null;
      }
    }
  },

  destruct() {
    clearInterval(this.__autoScroll);
    if (this.__onKey) {
      document.removeEventListener("keydown", this.__onKey, true);
    }
    if (this.__timeline) {
      this.__timeline.destroy();
    }
    this.__timeline = this.__items = this.__groups = null;
    this.__mount = this.__scroller = this.__thumb = null;
  }
});
