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
 * Oturumlar sayfasının "Zaman çizelgesi" sekmesi (eski adı "Kullanıcılar"): kullanıcıların hangi cihazda, ne zaman, ne kadar
 * süre oturum açtığını (ve hangilerinin düzgün kapanmadığını) zaman çizelgesinde gösterir.
 *
 * Veri /device-sessions'tan yalnız görünen aralık (iki yanında payla) için istenir; aralık dışına kaydırınca /
 * uzaklaştırınca yenisi yüklenir (bkz. reload, __ensure). Süzme ve özetleme istemcide yapılır.
 *  - Süzgeçler (Cihaz, Kullanıcı, Tür) aralık düğmelerinin satırında; zaman çizelgesini süzer. Eski özet tablosu
 *    (cihaz × kullanıcı × tür) kaldırıldı (kullanıcı isteği 2026-11-23) — süzgeç arayüzü aynı kaldı (__filters).
 *  - "Satırlar" (çizelgede cihazlar / kullanıcılar) aralık şeridinin satırında; bütün onay kutuları (yalnız düzgün kapanmayanlar /
 *    süren oturumlar; gizle: kısa oturumlar, gece saatleri, çevrim içi/dışı) altında tek çerçevede, özet onun altında haplar hâlinde
 *    (kullanıcı isteği 2026-12-26).
 *  - Aralık: hazır düğmeler + çizelgede sürükleme; tekerlek dikey kaydırır, Ctrl+tekerlek yakınlaştırır (bkz. Timeline).
 *    Özet HER ZAMAN görünen aralığa göre hesaplanır (aralığı taşan oturumların yalnız aralık içindeki süresi).
 *  - "Satırlar: Cihazlar" görünümünde cihazın KAPALI olduğu aralıklar satırda gri taralı arka plan
 *    olarak görünür (kurum kapalıyken boşluk ile "kimse oturum açmadı"yı ayırır — bkz. __loadUptime).
 *  - Aynı görünümde her cihaz satırının altında ince bir bar cihazın ağda çevrim içi (yeşil) / çevrim dışı (kırmızı) olduğu
 *    zamanları yazısız gösterir (kullanıcı isteği 2026-12-21). Kaynak ağ tarayıcısı; sunucu yalnız durum değişimlerini aralık
 *    olarak tutar; aralıkta oturumu olmayan kayıtlı cihazın da satırı ve barı vardır (GET /device-presence — bkz. __loadPresence, db/migrations/126_net_presence.sql). Bilgi başlamadan önce bar yok.
 *  - Satırların sırası satır adı sütunundan fareyle sürüklenerek canlı değiştirilir (kullanıcı isteği 2026-12-21); sıra kullanıcı
 *    başına sunucuda, görünüm (cihaz/kullanıcı) ve varlık grubu başına ayrı saklanır (ui_prefs "timeline.rows.<görünüm>.<grup>").
 *    Kaydedilmemiş satırlar kaydedilenlerin ardından ada göre dizilir. Satır sağ menüsünde «Satır sırasını sıfırla».
 *  - «Rapor…»: görünen aralığın çizelgesi ön izlemeli, yazdırılabilir / PDF rapor olarak (bkz. ui.sessions.TimelineReport).
 *  - Çubuğa sağ tıklama süzme
 *    ve (açık cihaz oturumunda, "devices.login" yetkisiyle) oturumu kapat/kilitle menüsü açar.
 *  - Satır (çizelgedeki satır adı) sağ menüsü: süzgece alma; Cihazlar'a kayıtlı olmayan
 *    bilgisayarda ("sessions.hosts" yetkisiyle) onaylı "Bu bilgisayarın kayıtlarını sil".
 *
 * "Düzgün kapanmadı": kapanış mesajı gelmeden cihaz çevrimdışı oldu (offline — elektrik kesintisi,
 * güç düğmesiyle kapatma) ya da kapanmadan yeni oturum açıldı (superseded) ya da web terminal
 * hizmeti yeniden başladı (restart) — bkz. worker/ankamon/tasks/device_sessions.py.
 */
qx.Class.define("ankamon.ui.sessions.Users", {
  extend: qx.ui.tabview.Page,

  /** @param page {ankamon.page.Sessions} */
  construct(page) {
    super("Zaman çizelgesi");
    // Sekme kimliği (sol ağaç yaprağı, hatırlanan sekme) etiketten bağımsız — bkz. ui.Shell PAGES "sessions".
    this.setUserData("key", "timeline");
    this.__page = page;
    this.setLayout(new qx.ui.layout.VBox(6));
    this.setPadding(8);

    // Yerleşim (kullanıcı isteği 2026-12-26): 1) süzgeçler — aralık şeridi, satırlar, süzme kutuları — ve sağda ayrı duran işlev
    // düğmesi (Rapor); 2) bütün onay kutuları tek satırda («Yalnız» neyin gösterileceği, «Gizle» neyin atılacağı); 3) özet; çizelge.
    const U = ankamon.ui.sessions.Users;
    const T = ankamon.ui.sessions.Timeline;
    const prefs = page._user.ui_prefs || {};
    const caption = text => new qx.ui.basic.Label(text).set({ alignY: "middle", textColor: "app-muted" });
    const flow = () => new qx.ui.container.Composite(new qx.ui.layout.Flow(6, 6).set({ alignY: "middle" }));

    this.__ranges = new ankamon.ui.SegmentBar(U.RANGES);
    this.__ranges.addListener("pick", e => this.__pickRange(e.getData()));
    this.__groupBy = this.__select([["device", "Cihazlar"], ["user", "Kullanıcılar"]]).set({ width: 112, alignY: "middle" });
    this.__groupBy.addListener("changeSelection", () => this.__changed());

    // Süzgeçler (eski özet tablosunun Cihaz/Kullanıcı/Tür sütun süzgeçleri — aynı arayüz: getValue/setValue, Base.filterMatch
    // sözdizimi; sağ menüdeki "Yalnız bu …" ve "Oturum geçmişi" bunları ayarlar).
    const KIND = U.KIND;
    const textFilter = (placeholder, hint) => {
      const field = new qx.ui.form.TextField().set({ placeholder, width: 112, liveUpdate: true, toolTipText: hint, alignY: "middle" });
      field.addListener("changeValue", () => this.__filtersChanged());
      return field;
    };
    const kindBox = this.__select([["device", KIND.device], ["webshell", KIND.webshell], ["", "Tüm türler"]]).set({ width: 128, alignY: "middle" });
    kindBox.addListener("changeSelection", () => this.__filtersChanged());
    this.__filters = {
      device: textFilter("Cihaz süz…", "Cihaz (ya da kayıtlı olmayan bilgisayar) adına göre süzer"),
      user: textFilter("Kullanıcı süz…", "Oturumu açan kullanıcıya göre süzer"),
      kind: {
        getValue: () => {
          const k = this.__value(kindBox);
          return k ? `"${KIND[k]}"` : "";
        },
        setValue: v => this.__selectValue(kindBox, Object.keys(KIND).find(k => `"${KIND[k]}"` === v) || "")
      }
    };

    // İşlev düğmesi: simgeli, süzgeçlerden çizgiyle ayrı, satırın en sağında (kullanıcı isteği 2026-12-22, 2026-12-26).
    const report = new qx.ui.form.Button(`<span style="display:inline-flex;align-items:center;gap:6px">${ankamon.ui.IconSet.svg("printer", 15, "display:block")}Rapor…</span>`).set({
      rich: true, padding: [4, 12], allowGrowY: false, alignY: "middle",
      toolTipText: "Görünen aralığın çizelgesini ön izlemeli rapor olarak yazdırın ya da PDF indirin"
    });
    report.addListener("execute", () => this.__openReport());

    const filters = flow();
    filters.add(this.__ranges);
    filters.add(caption("Satırlar:").set({ marginLeft: 8 }));
    filters.add(this.__groupBy);
    filters.add(caption("Süz:").set({ marginLeft: 8 }));
    filters.add(this.__filters.device);
    filters.add(this.__filters.user);
    filters.add(kindBox);
    const topRow = new qx.ui.container.Composite(new qx.ui.layout.HBox(12).set({ alignY: "top" }));
    topRow.add(filters, { flex: 1 });
    topRow.add(new qx.ui.core.Widget().set({ width: 1, height: 26, allowGrowY: false, backgroundColor: "app-border", alignY: "top", marginTop: 2 }));
    topRow.add(report);

    // Onay kutuları. «Yalnız»dakiler birbirini dışlar: süren oturum «düzgün kapanmamış» olamaz.
    // Kutu kendi yazısına yakın, komşusuna uzak: hangi kutunun hangi yazıya ait olduğu bir bakışta anlaşılsın.
    const check = (label, tip, value) => new qx.ui.form.CheckBox(label).set({ value: !!value, gap: 5, marginRight: 10, alignY: "middle", toolTipText: tip });
    this.__badOnly = check("düzgün kapanmayanlar", "Cihaz çevrim dışı kalınca, elektrik kesilince ya da aynı cihazda yeni oturum açılınca biten oturumlar");
    this.__openOnly = check("süren oturumlar", "Şu an açık (kilitli olanlar dahil) oturumlar");
    [[this.__badOnly, this.__openOnly], [this.__openOnly, this.__badOnly]].forEach(([box, other]) => box.addListener("changeValue", e => {
      if (e.getData() && other.getValue()) {
        other.setValue(false); // onun değişimi de çizdirir; aşağıdaki son hâliyle bir kez daha çizer
      }
      this.__changed();
    }));
    this.__shortHide = check(`${U.SHORT_MIN} dk'dan kısalar`, `${U.SHORT_MIN} dakikadan kısa süren (bitmiş) oturumlar çizelgeye ve özete alınmaz`, prefs[U.PREF_HIDE_SHORT] === true);
    this.__shortHide.addListener("changeValue", e => {
      ankamon.page.Base.savePref(page._user, U.PREF_HIDE_SHORT, e.getData() ? true : null);
      this.__changed();
    });
    // Gece saatleri (kullanıcı isteği): varsayılan işaretli; seçim kullanıcı başına sunucuda (yalnız işaret kaldırılınca yazılır).
    const nights = check(`gece saatleri (${T.nightHoursText()})`,
      "Her günün bu saatleri çizelgede gösterilmez; gündüzler yan yana gelir, böylece görünen alan daha verimli kullanılır.", prefs[U.PREF_SHOW_NIGHTS] !== true);
    // Cihazın çevrim içi/dışı barı (kullanıcı isteği 2026-12-24): varsayılan işaretli. İşaretliyken cihaz satırlarının altındaki ağ
    // durumu barı çizilmez ve yalnız bu bar için eklenen (oturumsuz cihaz) satırlar gelmez.
    this.__presenceHide = check("cihaz çevrim içi/dışı zamanları",
      "Cihaz görünümünde her satırın altındaki ince bar: cihazın ağda çevrim içi (yeşil) ve çevrim dışı (kırmızı) olduğu zamanlar.", prefs[U.PREF_SHOW_PRESENCE] !== true);
    this.__presenceHide.addListener("changeValue", e => {
      ankamon.page.Base.savePref(page._user, U.PREF_SHOW_PRESENCE, e.getData() ? null : true);
      this.__loadPresence();
      this.__render();
    });
    this.__groupBy.addListener("changeSelection", () => this.__presenceHide.setEnabled(this.__value(this.__groupBy) === "device"));

    // Ders saati sunumu (kullanıcı isteği 2026-12-31): oturum ipucunda hangi derslere denk geldiği yalnız ETAP eklentisi
    // kuruluysa ve etkinse anlamlıdır (kurum okuldur). Kutu varsayılan işaretli (sunum açık); ETAP yoksa hiç çıkmaz.
    if (U.etapOn()) {
      this.__lessonsCheck = check("ders saatleri",
        "Oturumun üzerine gelince hangi derslere denk geldiği ipucunda gösterilir (ör. «1. ders: 5 dk sonra açıldı»). " +
        "Ders saatleri Sistem ▸ Eklentiler ▸ ETAP ▸ Ders saatleri'nde tanımlanır.", prefs[U.PREF_LESSONS] !== true);
      this.__lessonsCheck.addListener("changeValue", e => {
        ankamon.page.Base.savePref(page._user, U.PREF_LESSONS, e.getData() ? null : true);
        this.__render();
      });
    }

    const checks = flow().set({ padding: [4, 10], decorator: new qx.ui.decoration.Decorator().set({ width: 1, color: "app-border", radius: 7 }) });
    checks.add(caption("Yalnız:"));
    checks.add(this.__badOnly);
    checks.add(this.__openOnly);
    checks.add(caption("Gizle:").set({ marginLeft: 10 }));
    checks.add(this.__shortHide);
    checks.add(nights);
    checks.add(this.__presenceHide);
    if (this.__lessonsCheck) {
      checks.add(this.__lessonsCheck);
    }

    // Kutu boyutu satır içi: Timeline CSS'i sonradan yüklendiğinden etiket genişliği o olmadan
    // ölçülür ve son maddeler kırpılırdı (renkler sınıftan gelir, ölçüyü etkilemez).
    const S = U.STATES;
    const chip = cls => `<span class="tm-legend ${cls}" style="display:inline-block;width:12px;height:12px;` +
      "box-sizing:border-box;border:1px solid;border-radius:2px;vertical-align:-2px;margin:0 4px 0 10px\"></span>";
    // Renk açıklamaları satırda çok yer kaplıyordu (kullanıcı bildirimi): üzerine gelince ipucunda, alt alta.
    const legend = Object.keys(S).map(k => chip("tm-s-" + k) + S[k]).concat(chip("tm-off") + "Cihaz kapalı",
      chip("tm-pr tm-pr-on") + "Alt bar: ağda çevrim içi", chip("tm-pr tm-pr-off") + "Alt bar: ağda çevrim dışı",
      chip("tm-pr tm-pr-blind") + "Alt bar: bilinmiyor (ağ taranmıyordu)")
      .map(line => `<div style="margin:2px 0">${line}</div>`).join("");
    checks.add(caption("ⓘ Renkler").set({
      marginLeft: 6, cursor: "help", toolTip: new qx.ui.tooltip.ToolTip(legend).set({ rich: true, showTimeout: 100 })
    }));

    // Özet ve — kullanıcı satır taşımayı bir kez deneyene ya da ✕'e basana dek — satırların taşınabildiğini söyleyen ipucu.
    this.__summary = new qx.ui.basic.Label("").set({ rich: true, alignY: "middle" });
    const info = new qx.ui.container.Composite(new qx.ui.layout.HBox(10).set({ alignY: "middle" }));
    info.add(this.__summary, { flex: 1 });
    if (prefs[U.PREF_ORDER_HINT] !== true) {
      this.__orderHint = this.__createOrderHint();
      info.add(this.__orderHint);
    }

    this.__timeline = new ankamon.ui.sessions.Timeline();
    this.__timeline.addListener("changeRange", e => {
      if (e.getData().byUser) {
        this.__ranges.select(null); // elle kaydırılan aralık hazır aralıklardan biri değil
      }
      this.__summarize(e.getData());
    });
    this.__timeline.addListener("itemContextmenu", e => this.__itemMenu(e.getData()));
    this.__timeline.addListener("itemClick", e => this.__openShot(e.getData().item));
    // Satır sırası: satır adı sürüklenerek (bkz. Timeline.setOrderable), bırakınca kaydedilir.
    this.__timeline.setOrderable(true);
    this.__timeline.addListener("groupOrder", e => {
      this.__saveOrder(e.getData().order);
      this.__dismissOrderHint();
    });
    this.__timeline.addListener("groupContextmenu", e => {
      const data = e.getData();
      this.__openMenu(this.__groupMenu(data.group), data.event);
    });
    this.__timeline.setNightsHidden(nights.getValue());
    nights.addListener("changeValue", e => {
      this.__timeline.setNightsHidden(e.getData());
      ankamon.page.Base.savePref(page._user, U.PREF_SHOW_NIGHTS, e.getData() ? null : true);
    });

    const lower = new qx.ui.container.Composite(new qx.ui.layout.VBox(6)).set({ paddingTop: 6 });
    lower.add(topRow);
    lower.add(checks);
    lower.add(info);
    lower.add(this.__timeline, { flex: 1 });
    this.add(lower, { flex: 1 });
  },

  statics: {
    /** Tür süzgecinin metinleri. */
    KIND: { device: "Cihaz oturumu", webshell: "Web terminal" },

    /** ui_prefs anahtarı: true = gece saatleri de gösterilsin (varsayılan: gizli). */
    PREF_SHOW_NIGHTS: "timeline.nights.show",

    /** ui_prefs anahtarı: true = cihazların çevrim içi/dışı barı da gösterilsin (varsayılan: gizli). */
    PREF_SHOW_PRESENCE: "timeline.presence.show",

    /** ui_prefs anahtarı: true = SHORT_MIN dakikadan kısa oturumlar gizlensin (varsayılan: gösterilir). */
    PREF_HIDE_SHORT: "timeline.short.hide",
    SHORT_MIN: 5,

    /** ui_prefs anahtarı: true = ders saati sunumu kapalı (varsayılan: açık). Kutu yalnız ETAP etkinken görünür. */
    PREF_LESSONS: "timeline.lessons.hide",

    /** ETAP eklentisi kurulu ve etkin mi (kurum okul sayılır — ders saati sunumu yalnız o zaman anlamlı). */
    etapOn() {
      return !!qx.Class.getByName("ankamonext.etap.Extension") && ankamon.ext.Extensions.enabled("etap");
    },

    /** ui_prefs anahtarı: true = «satırları sürükleyebilirsiniz» ipucu artık gösterilmez (denendi ya da kapatıldı). */
    PREF_ORDER_HINT: "timeline.rows.hintSeen",

    /** Hazır aralıklar (ui.SegmentBar). */
    RANGES: [
      { key: "today", label: "Bugün", tip: "Bugünün ilk oturumundan başlayarak 24 saat" },
      { key: "day", label: "Son 24 saat" },
      { key: "week", label: "Son 7 gün" },
      { key: "days30", label: "Son 30 gün" },
      { key: "month", label: "Bu ay" },
      { key: "all", label: "Tümü", tip: "Süzgece uyan bütün kayıtları kapsayan aralık" }
    ],

    /** ui_prefs anahtarının öneki: satır sırası (dizi: satır anahtarları, yukarıdan aşağı) — ardından "<görünüm>.<grup>". */
    PREF_ROW_ORDER: "timeline.rows.",

    /** Çubuk renkleri (CSS: ui.sessions.Timeline.CSS, sınıf "tm-s-<anahtar>") ve açıklamaları. */
    STATES: {
      ok: "Düzgün kapandı",
      open: "Açık",
      locked: "Açık (kilitli)",
      offline: "Kapanmadı: cihaz çevrimdışı oldu",
      superseded: "Kapanmadı: yeni oturum açıldı",
      web: "Web terminal"
    },

    /** Düzgün kapanmayan oturum mu (bkz. sınıf başı not). */
    isBad(s) {
      // power_loss/network: kontrolsüz kapanış; otomatik kapanma, kapatma, yeniden başlatma düzgün sayılır (bkz. tasks/session_end.py).
      return ["offline", "superseded", "restart", "power_loss", "network"].includes(s.end_reason);
    },

    state(s) {
      if (!s.ended_at) {
        return s.locked ? "locked" : "open";
      }
      if (["offline", "restart", "power_loss", "network"].includes(s.end_reason)) {
        return "offline";
      }
      if (s.end_reason === "superseded") {
        return "superseded";
      }
      return s.kind === "webshell" ? "web" : "ok";
    }
  },

  members: {
    __page: null,
    __filters: null,
    /** "Oturum geçmişi" ile açılan tek cihaz {id, name}: cihaz süzgeci bu adken yalnız onun kayıtları istenir. */
    __onlyDevice: null,
    __groupDevices: null,
    /** Sol menüdeki varlık grubu (0: hepsi) — satır sırası grup başına saklanır. */
    __scopeId: 0,
    __presence: null,
    __presenceLoading: false,
    /** «Cihaz çevrim içi/dışı zamanlarını gizle» kutusu. */
    __presenceHide: null,
    /** Son çizimin satırları (Map anahtar → ad) ve öğeleri: rapor bunlardan kurulur. */
    __lastGroups: null,
    __lastItems: null,
    /** Yüklenen aralık {from, to (sn), only (sorgu kısıtı)}. */
    __loaded: null,
    __seq: 0,
    __limited: false,
    __groupBy: null,
    __ranges: null,
    __badOnly: null,
    __openOnly: null,
    __shortHide: null,
    __orderHint: null,
    __summary: null,
    __timeline: null,
    __sessions: null,
    __shown: null,
    __rows: null,
    __range: null,
    __uptime: null,
    __uptimeLoading: false,
    __updatingOptions: false,
    __framed: false,
    __lessons: null,
    __lessonsAt: 0,
    __lessonsCheck: null,
    __shots: null,

    /** Ekran görüntüleri (bkz. ankamon.ui.sessions.ScreenshotViewer): oturum kayıtlarından bağımsız, çizelgede işaret olarak. */
    async __loadShots() {
      try {
        const shots = (await ankamon.io.Api.get("/screenshots")).screenshots;
        if (JSON.stringify(shots) !== JSON.stringify(this.__shots)) {
          this.__shots = shots;
          if (!this.isDisposed()) {
            this.__render();
          }
        }
      } catch (e) {
        // görüntü listesi okunamazsa çizelge oturumlarla çalışmaya devam eder
      }
    },

    /** Süzgece uyan görüntülerin çizelge öğeleri; satırlar `groups`a eklenir (oturumu olmayan cihaz/kişi de görünsün). */
    __shotItems(groups, byDevice, sessionsOnly) {
      const f = this.__textFilters();
      if (sessionsOnly || !ankamon.page.Base.filterMatch(ankamon.ui.sessions.Users.KIND.device, f.kind)) {
        return [];
      }
      const F = ankamon.util.Format;
      const esc = qx.bom.String.escape;
      const M = ankamon.page.Base.filterMatch;
      return (this.__shots || []).filter(s => M(s.device_name, f.device) && (!f.user || M(s.session_username || "", f.user))).map(s => {
        const group = byDevice ? (s.device_id ? "b" + s.device_id : "h" + s.device_name) : "device:" + (s.session_username || "");
        if (!groups.has(group)) {
          groups.set(group, byDevice ? s.device_name : (s.session_username || "(oturum yok)"));
        }
        return {
          id: "s:" + s.id, group, type: "box", start: new Date(s.taken_at * 1000), content: "📷", className: "tm-shot",
          title: `<b>Ekran görüntüsü</b> · ${esc(s.device_name)}<br>Oturum: ${esc(s.session_username || "yok")}<br>` +
            `${F.dateTime(s.taken_at * 1000)} · çeken: ${esc(s.taken_by)}`
        };
      });
    },

    __shotOf(item) {
      return String(item).startsWith("s:") ? (this.__shots || []).find(s => "s:" + s.id === item) : null;
    },

    /** Çizelgede görüntü işaretine tıklama: kalıcı pencerede normal boyutta. */
    __openShot(item) {
      const shot = this.__shotOf(item);
      if (shot && ankamon.ui.devices.EkranIzlemeKvkk.require(this.__page._user)) {
        ankamon.ui.sessions.ScreenshotViewer.open(shot, this.__page._can("logs.manage"), () => this.__loadShots());
      }
    },

    /** Sunucuda uygulanan kısıtlar: varlık grubu / tek cihaz ve tek kullanıcı + tür. Ötekiler istemcide süzülür. */
    __only() {
      const q = {};
      const user = this.__single("user");
      if (user) {
        q.username = user;
      }
      const kind = this.__single("kind");
      const key = Object.keys(ankamon.ui.sessions.Users.KIND).find(k => ankamon.ui.sessions.Users.KIND[k] === kind);
      if (key) {
        q.kind = key;
      }
      const d = this.__onlyDevice;
      if (d && this.__single("device") === d.name) {
        q.device_ids = String(d.id);
      } else if (this.__groupDevices) {
        q.device_ids = [...this.__groupDevices].join(",") || "0";
      }
      return q;
    },

    /** Görünen aralık (sn); çizelge henüz aralık bildirmediyse son 24 saat. */
    __visible() {
      const r = this.__range;
      const now = Date.now() / 1000;
      return r ? { from: r.start.getTime() / 1000, to: r.end.getTime() / 1000 } : { from: now - 86400, to: now };
    },

    /** Görünen aralığın (iki yanında yarım aralık, en az bir gün payla) oturumlarını yükler. */
    async reload() {
      const seq = ++this.__seq;
      const v = this.__visible();
      const pad = Math.max(86400, (v.to - v.from) / 2);
      const only = this.__only();
      const q = Object.assign({ from: Math.max(0, Math.floor(v.from - pad)), to: Math.ceil(v.to + pad) }, only);
      const data = await ankamon.io.Api.get("/device-sessions?" + new URLSearchParams(q).toString());
      if (seq !== this.__seq || this.isDisposed()) {
        return;
      }
      this.__loaded = { from: q.from, to: q.to, only: JSON.stringify(only) };
      this.__limited = !!data.limited;
      this.__sessions = data.sessions;
      this.__loadShots();
      this.__render();
      this.__loadLessons();
      this.__ensure(); // istek sürerken aralık ya da süzgeç değiştiyse
    },

    /** Görünen aralık ya da kısıt yüklenenin dışına çıktıysa yeniden yükler. */
    __ensure() {
      const c = this.__loaded;
      if (!c) {
        return; // ilk yükleme sayfadan (page.Sessions._refresh)
      }
      const v = this.__visible();
      // Gelecekte kayıt yok: aralığın şimdiyi aşan kısmı için yeniden istenmez.
      if (c.from <= v.from && c.to >= Math.min(v.to, Date.now() / 1000) && c.only === JSON.stringify(this.__only())) {
        return;
      }
      this.reload().catch(e => e.status !== 401 && ankamon.ui.Dialog.error(e));
    },

    /** Sol menüde grubun altından açıldıysa o grubun cihaz kayıtları (Set); null: bütün cihazlar. */
    setGroupDevices(set, id) {
      this.__groupDevices = set;
      if ((id || 0) !== this.__scopeId) {
        this.__scopeId = id || 0;
        this.__presence = null;
        this.__render();
      }
      this.__ensure();
    },

    /** Satır sırasının ui_prefs anahtarı (görünüm ve varlık grubu başına). */
    __orderKey() {
      return ankamon.ui.sessions.Users.PREF_ROW_ORDER + (this.__value(this.__groupBy) === "device" ? "device" : "user") + "." +
        (this.__scopeId || 0);
    },

    /**
     * Sürüklenen sırayı kaydeder: görünen satırlar yeni sırasıyla, ardından kayıtlı olup şu an görünmeyenler (süzgeç/aralık
     * dışındakilerin yeri kaybolmasın). Tercih değeri 16 KB ile sınırlı: sığmayan en alttakiler düşer.
     * @param order {Array} satır anahtarları, yukarıdan aşağı
     */
    __saveOrder(order) {
      const user = this.__page._user;
      const shown = new Set(order);
      const saved = ((user.ui_prefs || {})[this.__orderKey()] || []).filter(k => !shown.has(k));
      const list = order.concat(saved);
      while (list.length && JSON.stringify(list).length > 15000) {
        list.pop();
      }
      ankamon.page.Base.savePref(user, this.__orderKey(), list);
    },

    /** Satırların `order` değeri: kayıtlı sıradakiler önce, öbürleri ardından ada göre. @param groups {Map} anahtar → ad */
    __rowOrder(groups) {
      const saved = (this.__page._user.ui_prefs || {})[this.__orderKey()] || [];
      const rank = new Map(saved.map((k, i) => [k, i]));
      const order = new Map();
      [...groups.entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1]), "tr", { numeric: true }))
        .forEach(([id], i) => order.set(id, rank.has(id) ? rank.get(id) : saved.length + i));
      return order;
    },

    /** Hazır aralık (RANGES) uygulanır ve şeritte seçili görünür. */
    __pickRange(key) {
      const day = 24 * 3600 * 1000;
      const now = new Date();
      const last = ms => this.__timeline.setWindow(new Date(+now - ms), new Date(+now + ms / 50));
      this.__ranges.select(key);
      switch (key) {
        case "today":
          this.__frameToday();
          break;
        case "day":
          last(day);
          break;
        case "week":
          last(7 * day);
          break;
        case "days30":
          last(30 * day);
          break;
        case "month":
          this.__timeline.setWindow(new Date(now.getFullYear(), now.getMonth(), 1), new Date(now.getFullYear(), now.getMonth() + 1, 1));
          break;
        default:
          this.__fitAll().catch(e => ankamon.ui.Dialog.error(e));
      }
    },

    /** Çizelgenin üstünde, satırların taşınabildiğini söyleyen kapatılabilir ipucu (tutamaklar kalıcıdır — ui.sessions.Timeline). */
    __createOrderHint() {
      const S = ankamon.theme.SemanticColor;
      const box = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" })).set({
        padding: [2, 6, 2, 10], allowGrowY: false, alignY: "middle", backgroundColor: S.mix("surface", "primary", 0.12),
        decorator: new qx.ui.decoration.Decorator().set({ radius: 10 }), toolTipText: ankamon.ui.sessions.Timeline.ORDER_HINT
      });
      box.add(new qx.ui.basic.Label("<b>⠿</b> Satırları adından tutup sürükleyerek sıralayabilirsiniz").set({ rich: true, alignY: "middle" }));
      const close = new qx.ui.form.Button("✕").set({ appearance: "atom", padding: [0, 4], cursor: "pointer", alignY: "middle", toolTipText: "Bu ipucunu bir daha gösterme" });
      close.addListener("execute", () => this.__dismissOrderHint());
      box.add(close);
      return box;
    },

    __dismissOrderHint() {
      if (this.__orderHint) {
        this.__orderHint.destroy();
        this.__orderHint = null;
        ankamon.page.Base.savePref(this.__page._user, ankamon.ui.sessions.Users.PREF_ORDER_HINT, true);
      }
    },

    /** Aralığı, süzgeçteki cihaz/kullanıcı/türün BÜTÜN kayıtlarını kapsayacak şekilde ayarlar (yükleme ardından gelir). */
    async __fitAll() {
      const q = Object.assign({ bounds: 1 }, this.__only());
      const b = await ankamon.io.Api.get("/device-sessions?" + new URLSearchParams(q).toString());
      if (this.isDisposed() || b.min === null) {
        return;
      }
      const pad = Math.max(600, (b.max - b.min) / 50);
      this.__framed = true;
      this.__ranges.select("all");
      this.__timeline.setWindow(new Date((b.min - pad) * 1000), new Date((b.max + pad) * 1000));
    },

    /** Ders saatleri (/lesson-times; düzenleyicisi eklentide — ext/etap): en çok dakikada bir yeniden okunur; değişince çizelge yeniden kurulur.
     * Ders saati sunumu kapalıysa (kutu yok ya da işaretsiz) hiç okunmaz. */
    async __loadLessons() {
      if (!this.__lessonsCheck || !this.__lessonsCheck.getValue()) {
        return;
      }
      if (this.__lessonsAt && Date.now() - this.__lessonsAt < 60000) {
        return;
      }
      this.__lessonsAt = Date.now();
      try {
        const value = await ankamon.io.Api.get("/lesson-times");
        if (JSON.stringify(value) !== JSON.stringify(this.__lessons)) {
          this.__lessons = value;
          this.__render();
        }
      } catch (e) {
        // ders saatleri okunamazsa ipucu yalnız ders satırları olmadan gösterilir
      }
    },

    /**
     * Oturumun denk geldiği ders saatleri, ipucunda alt alta (kullanıcı isteği): "1. ders (08:30–09:10):
     * 5 dk sonra açıldı, bitimden 2 dk önce kapandı". Yalnız ders günlerinde; birden çok güne yayılan
     * oturumda satır başına tarih eklenir, çok uzun listeler kısaltılır.
     * @param s {Map} oturum  @param end {Number} bitiş (sn; açık oturumda şimdi)
     * @return {String} HTML ("" — ders tanımlı değilse)
     */
    __lessonLines(s, end) {
      // Ders saati sunumu yalnız ETAP etkinken (kutu var) ve kutu işaretliyken (kullanıcı isteği 2026-12-31).
      if (!this.__lessonsCheck || !this.__lessonsCheck.getValue()) {
        return "";
      }
      const L = this.__lessons;
      if (!L || !L.lessons || !L.lessons.length) {
        return "";
      }
      const F = ankamon.util.Format;
      const esc = qx.bom.String.escape;
      const min = ankamon.util.ClockMinutes.minutes;
      const dur = sec => F.duration(sec);
      const lines = [];
      const day = new Date(s.started_at * 1000);
      day.setHours(0, 0, 0, 0);
      const multiDay = new Date(end * 1000).toDateString() !== day.toDateString();
      for (let d = 0; d < 14 && day.getTime() / 1000 < end; d++, day.setDate(day.getDate() + 1)) {
        const weekday = day.getDay() || 7; // 1=Pzt … 7=Paz
        if (!(L.days || []).includes(weekday)) {
          continue;
        }
        const base = day.getTime() / 1000;
        L.lessons.forEach(l => {
          const ls = base + min(l.start) * 60;
          const le = base + min(l.end) * 60;
          if (s.started_at >= le || end <= ls) {
            return;
          }
          const open = s.started_at > ls ? `${dur(s.started_at - ls)} sonra açıldı` : "başında açıktı";
          let close;
          if (!s.ended_at && end < le) {
            close = "hâlâ açık";
          } else if (end < le) {
            close = `bitimden ${dur(le - end)} önce kapandı`;
          } else {
            close = "sonuna kadar açık kaldı";
          }
          const date = multiDay ? `${day.toLocaleDateString("tr-TR", { day: "2-digit", month: "2-digit" })} · ` : "";
          lines.push(`${date}<b>${esc(l.name)}</b> <span style="opacity:.7">(${l.start}–${l.end})</span>: ${open}, ${close}`);
        });
      }
      if (!lines.length) {
        return "<br><i>Ders saati dışında</i>";
      }
      const MAX = 12;
      const extra = lines.length > MAX ? `<br>… ${lines.length - MAX} ders daha` : "";
      return "<br>" + lines.slice(0, MAX).join("<br>") + extra;
    },

    /**
     * "Oturum geçmişi" (Oturumlar sekmesindeki sağ menü): o kullanıcıyı süzer, satırları cihazlara
     * göre gruplar ve aralığı kullanıcının bütün oturumlarını kapsayacak şekilde ayarlar.
     */
    showUser(username, kind) {
      this.__updatingOptions = true;
      try {
        this.__setFilter("kind", ankamon.ui.sessions.Users.KIND[kind === "webshell" ? "webshell" : "device"]);
        this.__setFilter("user", username);
        this.__setFilter("device", "");
        this.__selectValue(this.__groupBy, "device");
        this.__badOnly.setValue(false);
        this.__openOnly.setValue(false);
      } finally {
        this.__updatingOptions = false;
      }
      this.__render();
      this.__fitAll().catch(e => ankamon.ui.Dialog.error(e));
    },

    /**
     * Cihazlar/Ekranlar sağ menüsü "Oturum geçmişi" (bkz. page.Sessions.openWith): yalnız o cihaz — tür süzgeci boş
     * (web terminal dahil), satırlar kullanıcılara göre, aralık cihazın bütün oturumlarını kapsar.
     * @param device {Map} {id, name}
     */
    showDevice(device) {
      this.__onlyDevice = device;
      this.__updatingOptions = true;
      try {
        this.__setFilter("kind", "");
        this.__setFilter("user", "");
        this.__setFilter("device", device.name);
        this.__selectValue(this.__groupBy, "user");
        this.__badOnly.setValue(false);
        this.__openOnly.setValue(false);
      } finally {
        this.__updatingOptions = false;
      }
      this.__render();
      this.__fitAll().catch(e => ankamon.ui.Dialog.error(e));
    },

    __select(pairs) {
      const box = new qx.ui.form.SelectBox();
      pairs.forEach(([value, label]) => box.add(new qx.ui.form.ListItem(label, null, value)));
      return box;
    },

    __value(box) {
      const item = box.getSelection()[0];
      return item ? item.getModel() : "";
    },

    __selectValue(box, value) {
      const item = box.getSelectables(true).find(i => i.getModel() === value);
      if (item) {
        box.setSelection([item]);
      }
    },

    __deviceKey(s) {
      return s.device_id ? "b" + s.device_id : "h" + (s.host || "");
    },

    /** Sütun süzgecini tek değere (tam eşleşme: "değer") ayarlar; boş değer süzgeci temizler. */
    __setFilter(id, value) {
      this.__filters[id].setValue(value ? `"${value}"` : "");
    },

    /** Cihaz / Kullanıcı / Tür süzgeç metinleri (çizelgeyi süzenler). */
    __textFilters() {
      const get = id => (this.__filters[id].getValue() || "").trim();
      return { device: get("device"), user: get("user"), kind: get("kind") };
    },

    /** Süzgeçte tek değer seçiliyse o değer (ör. hareketler için kullanıcı adı), yoksa null. */
    __single(id) {
      const values = ankamon.page.Base.parseChoices(this.__filters[id].getValue());
      return values && values.length === 1 ? values[0] : null;
    },

    __sessionMatches(s, f) {
      const M = ankamon.page.Base.filterMatch;
      return M(s.device || s.host || "?", f.device) && M(s.username, f.user) &&
        M(ankamon.ui.sessions.Users.KIND[s.kind] || s.kind, f.kind);
    },

    /** Süzgeç değişti: çizelge yeniden çizilir. */
    __filtersChanged() {
      if (this.__updatingOptions) {
        return;
      }
      if (JSON.stringify(this.__textFilters()) !== this.__lastText) {
        this.__render();
        this.__ensure();
      }
    },

    __lastText: null,

    __changed() {
      if (this.__updatingOptions) {
        return;
      }
      this.__render();
    },

    /** Süzgece uyan oturumları çizelgeye verir. */
    __render() {
      if (!this.__sessions) {
        return;
      }
      const F = ankamon.util.Format;
      const S = ankamon.ui.sessions.Users;
      const esc = qx.bom.String.escape;
      const f = this.__textFilters();
      this.__lastText = JSON.stringify(f);
      const kind = /^"[^"|]*"$/.test(f.kind) ? (Object.keys(S.KIND).find(k => `"${S.KIND[k]}"` === f.kind) || "") : "";
      const byDevice = this.__value(this.__groupBy) === "device";
      const badOnly = this.__badOnly.getValue();
      const now = Date.now() / 1000;

      const openOnly = this.__openOnly.getValue();
      const sessionsOnly = badOnly || openOnly; // oturum arayan süzgeç: ekran görüntüsü ve oturumsuz cihaz satırı eklenmez

      this.__shown = this.__sessions.filter(s => (!badOnly || S.isBad(s)) && (!openOnly || !s.ended_at) && this.__sessionMatches(s, f));
      const isShort = s => !!s.ended_at && s.ended_at - s.started_at < S.SHORT_MIN * 60;
      this.__hiddenShort = this.__shortHide.getValue() ? this.__shown.filter(isShort) : [];
      if (this.__hiddenShort.length) {
        this.__shown = this.__shown.filter(s => !isShort(s));
      }

      const groups = new Map();
      const items = this.__shown.map(s => {
        const deviceName = s.device || s.host || "?";
        // Aynı ad iki türde (cihaz kullanıcısı / Ankamon kullanıcısı) farklı kişiler olabilir.
        const userKey = s.kind + ":" + s.username;
        const userName = s.kind === "webshell" && !kind ? `${s.username} (web terminal)` : s.username;
        const group = byDevice ? this.__deviceKey(s) : userKey;
        groups.set(group, byDevice ? deviceName : userName);
        const end = s.ended_at || now;
        const state = S.state(s);
        return {
          id: (s.kind === "webshell" ? "w:" : "b:") + s.id,
          group,
          // Rapor için yazısız ham değerler (vis bilinmeyen alanları yok sayar).
          _label: byDevice ? userName : deviceName,
          _state: state,
          start: new Date(s.started_at * 1000),
          end: new Date(Math.max(end, s.started_at + 1) * 1000),
          content: esc(byDevice ? userName : deviceName),
          className: "tm-s-" + state,
          title: `<b>${esc(s.username)}</b> · ${esc(deviceName)}<br>` +
            `Süre: ${F.duration(end - s.started_at)} (${F.dateTime(s.started_at * 1000)} → ` +
            `${s.ended_at ? F.dateTime(s.ended_at * 1000) : "devam ediyor"})<br>` +
            `${s.kind === "webshell" ? "Web terminal · " : ""}${s.locked ? "Açık (kilitli)" : (s.end_detail || F.sessionEndReason(s.end_reason))}` +
            (s.kind === "webshell" ? "" : this.__lessonLines(s, end))
        };
      });
      items.push(...this.__shotItems(groups, byDevice, sessionsOnly));
      const presence = byDevice && !this.__presenceHide.getValue();
      if (byDevice) {
        if (presence) {
          this.__presenceRows(groups, f, sessionsOnly);
        }
        items.push(...this.__offItems(new Set(groups.keys())));
        if (presence) {
          items.push(...this.__presenceItems(new Set(groups.keys())));
        }
      }
      this.__lastGroups = groups;
      this.__lastItems = items;
      const order = this.__rowOrder(groups);
      // Cihaz görünümünde her satır tek şerit: web terminal çubuğu ve 📷 oturum çubuğunun üstüne biner (bkz. Timeline.assignLanes);
      // satırın altında ince çevrim içi barına yer ayrılır.
      this.__timeline.setData([...groups.entries()].map(([id, content]) => ({ id, content: esc(content), order: order.get(id) })),
        items, byDevice, presence ? ankamon.ui.sessions.Timeline.PRESENCE_ROOM_PX : 0);
      // Satır adları sütununun başlığı: cihaz satırlarında kayıtlı cihazlar dışında, log gönderen ama
      // cihaz olarak eklenmemiş makineler (bilgisayar adıyla) de bulunabildiğinden "Bilgisayar".
      this.__timeline.setGroupHeader(byDevice ? "Bilgisayar" : "Kullanıcı");
      if (!this.__framed) {
        this.__framed = true;
        this.__pickRange("today");
      }
      this.__summarize(this.__timeline.getWindow());
    },

    /**
     * Varsayılan aralık (kullanıcı isteği): 24 saat, bugün ilk oturumu açan en solda. Bugün henüz
     * oturum yoksa son 24 saat. Yalnız ilk veriyle uygulanır — sonraki tazelemeler kullanıcının
     * kaydırdığı/yakınlaştırdığı aralığı bozmaz.
     */
    __frameToday() {
      const day = 24 * 3600 * 1000;
      const midnight = new Date().setHours(0, 0, 0, 0) / 1000;
      const first = Math.min(...this.__shown.map(s => s.started_at).filter(t => t >= midnight));
      if (Number.isFinite(first)) {
        const start = first * 1000 - 10 * 60 * 1000; // çubuğun başı kenara yapışmasın
        this.__timeline.setWindow(new Date(start), new Date(start + day));
      } else {
        this.__timeline.setWindow(new Date(Date.now() - day), new Date(Date.now() + day / 50));
      }
    },

    /**
     * Görünen aralıktaki oturumların özeti (çizelgenin üstündeki satır).
     * @param range {Map|null} {start, end: Date}
     */
    __summarize(range) {
      if (range) {
        this.__range = range;
        this.__ensure();
        this.__loadUptime();
        this.__loadPresence();
      }
      if (!this.__shown || !this.__range) {
        return;
      }
      const F = ankamon.util.Format;
      const S = ankamon.ui.sessions.Users;
      const byDevice = this.__value(this.__groupBy) === "device";
      const from = this.__range.start.getTime() / 1000;
      const to = this.__range.end.getTime() / 1000;
      const now = Date.now() / 1000;

      const inRange = s => !((s.ended_at || now) < from || s.started_at > to);
      const seconds = s => Math.max(0, Math.min(s.ended_at || now, to) - Math.max(s.started_at, from));
      // Özet: çizelgede görünenler (Cihaz/Kullanıcı/Tür süzgeçli).
      let count = 0, total = 0, bad = 0;
      const groupsSeen = new Set();
      this.__shown.filter(inRange).forEach(s => {
        count++;
        total += seconds(s);
        bad += S.isBad(s) ? 1 : 0;
        groupsSeen.add(byDevice ? this.__deviceKey(s) : s.kind + ":" + s.username);
      });

      // Her değer kendi hapında (kullanıcı isteği 2026-12-26: uzun cümle yerine kompakt); yalnız sorun bildirenler renkli.
      const C = ankamon.theme.SemanticColor;
      const pill = (html, tip, role) => `<span title="${qx.bom.String.escape(tip)}" style="display:inline-block;white-space:nowrap;padding:2px 9px;` +
        `margin:0 5px 0 0;border-radius:10px;background:${role ? C.tint(role, 0.13) : C.tint("app-muted", 0.13)}` +
        `${role ? `;color:${C.status(role)}` : ""}">${html}</span>`;
      const period = `<span title="${F.dateTime(from * 1000)} – ${F.dateTime(to * 1000)}" style="opacity:.75;white-space:nowrap;margin-left:3px">` +
        `${this.__periodText(this.__range.start, this.__range.end)}</span>`;
      const parts = [];
      if (count) {
        parts.push(pill(`<b>${count}</b> oturum`, "Görünen aralıktaki, süzgece uyan oturumlar"),
          pill(`<b>${groupsSeen.size}</b> ${byDevice ? "cihaz" : "kullanıcı"}`, byDevice ? "Oturum açılan cihaz" : "Oturum açan kullanıcı"),
          pill(`Toplam <b>${F.duration(total)}</b>`, "Oturumların görünen aralığa düşen sürelerinin toplamı"),
          pill(`Ortalama <b>${F.duration(total / count)}</b>`, "Oturum başına ortalama süre"));
        if (bad) {
          parts.push(pill(`⚠ <b>${bad}</b> düzgün kapanmadı`, "Cihaz çevrim dışı kalınca, elektrik kesilince ya da yeni oturum açılınca biten oturumlar", "error"));
        }
      } else {
        parts.push(pill("Bu aralıkta süzgece uyan oturum yok", "«Tümü» ile bütün kayıtları görebilirsiniz"));
      }
      const short = (this.__hiddenShort || []).filter(inRange).length;
      if (short) {
        parts.push(pill(`${short} kısa oturum gizli`, `${S.SHORT_MIN} dakikadan kısa oturumlar gizlendi («Gizle» kutusu)`));
      }
      if (this.__limited) {
        parts.push(pill("⚠ kayıt sınırı aşıldı", "En eski kayıtlar eksik: aralığı daraltın", "warn"));
      }
      this.__summary.setValue(parts.join("") + period);
    },

    __hiddenShort: null,

    /** Görünen aralık kısa yazılışla: «26 Ara 08:20 – 18:00», gün değişiyorsa ikinci gün de, yıl yalnız bu yıl değilse. */
    __periodText(from, to) {
      const thisYear = new Date().getFullYear();
      const day = d => d.toLocaleDateString("tr-TR", Object.assign({ day: "numeric", month: "short" }, d.getFullYear() === thisYear ? {} : { year: "numeric" }));
      const time = d => d.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
      return `${day(from)} ${time(from)} – ${from.toDateString() === to.toDateString() ? "" : day(to) + " "}${time(to)}`;
    },

    /**
     * Cihazların açık aralıkları (GET /device-uptime — worker'ın loglardan ARTIMLI doldurduğu tablo,
     * her istekte yeniden hesaplanmaz). Görünen aralığın iki yanına birer aralık boyu pay eklenerek
     * çekilir; önbellek görünen aralığı kapsıyor ve 60 sn'den yeniyse yeniden istenmez. Uç yoksa
     * ya da hata verirse çizelge kapalı gölgesi olmadan çalışmaya devam eder.
     */
    async __loadUptime() {
      if (this.__uptimeLoading || !this.__range || this.__value(this.__groupBy) !== "device") {
        return;
      }
      const from = this.__range.start.getTime() / 1000;
      const to = this.__range.end.getTime() / 1000;
      const c = this.__uptime;
      if (c && c.from <= from && c.to >= to && Date.now() - c.at < 60000) {
        return;
      }
      const span = to - from;
      const q = { from: Math.floor(from - span), to: Math.ceil(to + span) };
      this.__uptimeLoading = true;
      try {
        const res = await ankamon.io.Api.get(`/device-uptime?from=${q.from}&to=${q.to}`);
        this.__uptime = { from: q.from, to: q.to, at: Date.now(), devices: res.devices || [] };
      } catch (e) {
        // Uç henüz yoksa / hata: aynı aralık için 60 sn boyunca yeniden denenmez.
        this.__uptime = { from: q.from, to: q.to, at: Date.now(), devices: null };
      } finally {
        this.__uptimeLoading = false;
      }
      if (!this.isDisposed()) {
        this.__render();
      }
    },

    /**
     * Cihaz satırlarına "kapalı" arka plan çubukları: açık aralıkların, çekilen [from, to] (ve
     * şimdi) içindeki tümleyeni. @param groups {Set} çizelgedeki cihaz satır anahtarları
     */
    __offItems(groups) {
      const c = this.__uptime;
      if (!c || !c.devices) {
        return [];
      }
      const now = Date.now() / 1000;
      const to = Math.min(c.to, now);
      const out = [];
      c.devices.forEach(b => {
        const group = b.device_id ? "b" + b.device_id : "h" + (b.host || "");
        if (!groups.has(group)) {
          return;
        }
        // Cihazın ilk log kaydından (since) öncesi bilinmiyor: "kapalı" diye taranmaz.
        let cursor = Math.max(c.from, b.since || 0);
        const gap = (start, end, i) => {
          if (end - start >= 60) {
            out.push({
              id: `off:${group}:${i}`, group, type: "background", className: "tm-off",
              start: new Date(start * 1000), end: new Date(end * 1000)
            });
          }
        };
        (b.up || []).forEach(([start, end], i) => {
          gap(cursor, Math.min(start, to), i);
          cursor = Math.max(cursor, end === null ? to : end);
        });
        gap(cursor, to, "son");
      });
      return out;
    },

    /**
     * Cihazların ağda çevrim içi aralıkları (GET /device-presence — ağ tarayıcısının durum değişimlerinden, bkz. PresenceApi).
     * __loadUptime ile aynı önbellek kuralı: görünen aralık iki yanında birer aralık payla, 60 sn'den yeniyse yeniden istenmez.
     */
    async __loadPresence() {
      if (this.__presenceLoading || !this.__range || this.__value(this.__groupBy) !== "device" || this.__presenceHide.getValue()) {
        return;
      }
      const from = this.__range.start.getTime() / 1000;
      const to = this.__range.end.getTime() / 1000;
      const c = this.__presence;
      if (c && c.from <= from && c.to >= to && Date.now() - c.at < 60000) {
        return;
      }
      const span = to - from;
      const q = { from: Math.max(0, Math.floor(from - span)), to: Math.ceil(to + span) };
      if (this.__groupDevices) {
        q.device_ids = [...this.__groupDevices].join(",") || "0";
      }
      this.__presenceLoading = true;
      try {
        const res = await ankamon.io.Api.get("/device-presence?" + new URLSearchParams(q).toString());
        this.__presence = { from: q.from, to: q.to, at: Date.now(), devices: res.devices || [] };
      } catch (e) {
        this.__presence = { from: q.from, to: q.to, at: Date.now(), devices: null };
      } finally {
        this.__presenceLoading = false;
      }
      if (!this.isDisposed()) {
        this.__render();
      }
    },

    /**
     * Aralıkta oturumu olmayan kayıtlı cihazlar da satır alır (kullanıcı isteği 2026-12-23): çevrim içi/dışı hattı yalnız oturumu
     * olan cihazlarda çiziliyordu, sürekli açık duran cihazın hattı hiç görünmüyordu. Kullanıcı, web terminal ya da «yalnız düzgün
     * kapanmayanlar / süren oturumlar» süzülürken eklenmez (o süzgeçler oturum arar). @param groups {Map} satır anahtarı → ad; yeni satırlar buna eklenir
     */
    __presenceRows(groups, f, sessionsOnly) {
      const c = this.__presence;
      if (!c || !c.devices || sessionsOnly || f.user || f.kind === `"${ankamon.ui.sessions.Users.KIND.webshell}"`) {
        return;
      }
      const matches = ankamon.page.Base.filterMatch;
      c.devices.forEach(d => {
        const key = "b" + d.device_id;
        if (d.device && !groups.has(key) && matches(d.device, f.device) && (!this.__groupDevices || this.__groupDevices.has(d.device_id))) {
          groups.set(key, d.device);
        }
      });
    },

    /**
     * Kayıtlı cihaz satırlarının altındaki ince bar: çevrim içi aralıkları ve aralarındaki çevrim dışı süreler (bilginin başladığı
     * `since`tan önce bar yok). Ağın taranmadığı süre (Ankamon kapalıyken) çevrim dışı değil «bilinmiyor»dur, gri çizilir (kullanıcı
     * isteği 2026-12-29). @param groups {Set} çizelgedeki cihaz satır anahtarları
     */
    __presenceItems(groups) {
      const c = this.__presence;
      if (!c || !c.devices) {
        return [];
      }
      const F = ankamon.util.Format;
      const to = Math.min(c.to, Date.now() / 1000);
      const out = [];
      c.devices.forEach(d => {
        const group = "b" + d.device_id;
        if (!groups.has(group)) {
          return;
        }
        // on: true çevrim içi, false çevrim dışı, null bilinmiyor.
        const add = (start, end, on, i) => {
          if (end - start >= 1) {
            out.push({
              id: `pr:${group}:${i}`, group, type: "background", className: "tm-pr tm-pr-" + (on === null ? "blind" : on ? "on" : "off"), _on: on,
              start: new Date(start * 1000), end: new Date(end * 1000),
              title: `${on === null ? "Bilinmiyor, Ankamon bu sırada ağı taramıyordu" : on ? "Ağda çevrim içi" : "Ağda çevrim dışı"}: ` +
                `${F.dateTime(start * 1000)} → ${F.dateTime(end * 1000)} (${F.duration(end - start)})`
            });
          }
        };
        const push = (start, end, on, i) => {
          if (on) {
            add(start, end, on, i);
            return;
          }
          // Çevrim dışı süreden taranmayan bölümler ayrılır.
          let at = start;
          (d.blind || []).forEach(([a, b], n) => {
            const s = Math.max(at, Math.min(a, end));
            const e = Math.min(b === null ? end : b, end);
            if (e > s) {
              add(at, s, false, `${i}:${n}`);
              add(s, e, null, `${i}:b${n}`);
              at = e;
            }
          });
          add(at, end, false, i);
        };
        let cursor = Math.max(c.from, d.since || 0);
        (d.up || []).forEach(([start, end], i) => {
          const s = Math.min(Math.max(start, cursor), to);
          const e = Math.min(end === null ? to : end, to);
          push(cursor, s, false, "f" + i);
          push(s, e, true, "n" + i);
          cursor = Math.max(cursor, e);
        });
        push(cursor, to, false, "son");
      });
      return out;
    },

    /** «Rapor…»: görünen aralığın çizelgesi, ekrandaki satır sırası ve süzgeçlerle (bkz. ui.sessions.TimelineReport). */
    __openReport() {
      const w = this.__timeline.getWindow();
      if (!w || !this.__lastGroups) {
        ankamon.ui.Dialog.alert("Çizelge henüz yüklenmedi.");
        return;
      }
      const byDevice = this.__value(this.__groupBy) === "device";
      const f = this.__textFilters();
      const items = this.__lastItems || [];
      const ids = this.__timeline.getGroupOrder().filter(id => this.__lastGroups.has(id));
      const sec = d => d.getTime() / 1000;
      const rows = ids.map(id => {
        const mine = items.filter(i => i.group === id);
        return {
          key: id,
          label: this.__lastGroups.get(id),
          bars: mine.filter(i => i._state).map(i => ({ start: sec(i.start), end: sec(i.end), state: i._state, label: i._label })),
          presence: byDevice && !this.__presenceHide.getValue() && id.startsWith("b") ? mine.filter(i => i._on !== undefined)
            .map(i => ({ start: sec(i.start), end: sec(i.end), on: i._on })) : null,
          off: mine.filter(i => i.className === "tm-off").map(i => ({ start: sec(i.start), end: sec(i.end) }))
        };
      });
      const filters = [["Cihaz", f.device], ["Kullanıcı", f.user], ["Tür", f.kind]].filter(p => p[1]).map(p => `${p[0]}: ${p[1]}`);
      if (this.__badOnly.getValue()) {
        filters.push("yalnız düzgün kapanmayanlar");
      }
      if (this.__openOnly.getValue()) {
        filters.push("yalnız süren oturumlar");
      }
      if (this.__shortHide.getValue()) {
        filters.push(`${ankamon.ui.sessions.Users.SHORT_MIN} dakikadan kısalar gizli`);
      }
      ankamon.ui.sessions.TimelineReport.open({
        from: sec(w.start), to: sec(w.end), byDevice, rows,
        rowHeader: byDevice ? "Bilgisayar" : "Kullanıcı",
        filter: filters.join(" · "),
        nightsHidden: this.__timeline.getNightsHidden(),
        states: ankamon.ui.sessions.Users.STATES
      });
    },

    /** Çizelge satır anahtarını (bkz. __groupMenu) süzgece alır. */
    __pickKey(key) {
      if (!key) {
        return;
      }
      if (this.__value(this.__groupBy) === "device") {
        const s = (this.__sessions || []).find(x => this.__deviceKey(x) === key);
        this.__setFilter("device", s ? s.device || s.host : (this.__lastGroups && this.__lastGroups.get(key)) || key.slice(1));
      } else {
        const i = key.indexOf(":");
        this.__updatingOptions = true;
        try {
          this.__setFilter("kind", ankamon.ui.sessions.Users.KIND[key.slice(0, i)] || "");
        } finally {
          this.__updatingOptions = false;
        }
        this.__setFilter("user", key.slice(i + 1));
      }
    },

    /** Çubuğa sağ tıklama menüsü. @param data {Map} {item, event} */
    __itemMenu(data) {
      if (this.__shotOf(data.item)) {
        const open = new qx.ui.menu.Menu();
        open.add(ankamon.ui.DeviceOps.menuButton(ankamon.ui.Shell.ICON.screenshot, "Görüntüyü aç", () => this.__openShot(data.item)));
        this.__openMenu(open, data.event);
        return;
      }
      const s = this.__shown && this.__shown.find(x => (x.kind === "webshell" ? "w:" : "b:") + x.id === data.item);
      if (!s) {
        return;
      }
      const ops = ankamon.ui.DeviceOps;
      const icon = ankamon.ui.Shell.ICON;
      const menu = new qx.ui.menu.Menu();
      menu.add(ops.menuButton(icon.sessions, `Yalnız bu kullanıcı (${s.username})`, () => this.__pickKey(s.kind + ":" + s.username)));
      menu.add(ops.menuButton(icon.devices, `Yalnız bu cihaz (${s.device || s.host})`, () => this.__setFilter("device", s.device || s.host)));
      if (s.kind === "device") {
        menu.add(new qx.ui.menu.Separator());
        menu.add(ops.menuButton(icon.movements, "Oturum hareketleri", () => this.__page.showMovements({
          session: { id: s.id, label: `${s.username} · ${s.device || s.host} · ${ankamon.util.Format.dateTime(s.started_at * 1000)}` },
          username: s.username, device_id: s.device_id, device_name: s.device || s.host
        })));
        menu.add(ops.menuButton(icon.movements, `Bu kullanıcının tüm hareketleri (${s.username})`,
          () => this.__page.showMovements({ username: s.username })));
      }
      // Açık cihaz oturumu: o cihazın canlı ekranı (Ekran ▸ Ekranı göster ile aynı işlev).
      if (s.kind === "device" && !s.ended_at && s.device_id && this.__page._can("screen")) {
        menu.add(new qx.ui.menu.Separator());
        menu.add(ops.menuButton(icon.screen, `Ekranı göster (${s.device || s.host})`,
          () => ops.screen([{ id: s.device_id, label: s.device || s.host }], this.__page._user)));
      }
      if (s.kind === "device" && !s.ended_at && s.device_id && this.__page._can("devices.login")) {
        const device = { id: s.device_id, label: s.device };
        menu.add(new qx.ui.menu.Separator());
        menu.add(ops.menuButton(icon.logout, `Oturumu kapat (${s.username})`,
          () => ops.sessionAction("logout", [device], null, s.username)));
        menu.add(ops.menuButton(icon.lock, `Oturumu kilitle (${s.username})`,
          () => ops.sessionAction("lock", [device], null, s.username)));
      }
      this.__openMenu(menu, data.event);
    },

    __openMenu(menu, event) {
      if (!menu) {
        return;
      }
      menu.addListenerOnce("disappear", () => qx.event.Timer.once(() => menu.destroy(), null, 0));
      menu.openAtPoint({ left: event.pageX, top: event.pageY });
    },

    /**
     * Satır (zaman çizelgesindeki satır adı) sağ menüsü: süzgece alma ve —
     * Cihazlar'a kayıtlı olmayan bilgisayarda (anahtar "h<ad>"), "sessions.hosts" yetkisiyle — kayıtlarını
     * silme. @param key {String} satır anahtarı (cihaz satırlarında "b<id>"/"h<ad>", kullanıcıda "<tür>:<ad>")
     * @return {qx.ui.menu.Menu|null}
     */
    __groupMenu(key, forceDevice) {
      const byDevice = forceDevice || this.__value(this.__groupBy) === "device";
      const ops = ankamon.ui.DeviceOps;
      const icon = ankamon.ui.Shell.ICON;
      const menu = new qx.ui.menu.Menu();
      const prefs = this.__page._user.ui_prefs || {};
      if (!forceDevice && prefs[this.__orderKey()]) {
        menu.add(ops.menuButton("⇅", "Satır sırasını sıfırla (ada göre)", () => {
          ankamon.page.Base.savePref(this.__page._user, this.__orderKey(), null);
          this.__render();
        }));
        menu.add(new qx.ui.menu.Separator());
      }
      if (byDevice) {
        const s = (this.__shown || []).find(x => this.__deviceKey(x) === key);
        const name = s ? s.device || s.host : key.slice(1);
        menu.add(ops.menuButton(icon.devices, `Yalnız bu bilgisayar (${name})`, () => this.__setFilter("device", name)));
        if (key.startsWith("b")) {
          menu.add(ops.menuButton(icon.movements, "Oturum hareketleri", () => this.__page.showMovements(
            { device_id: Number(key.slice(1)), device_name: name, username: this.__single("user") || undefined })));
        }
        if (key.startsWith("h") && this.__page._can("sessions.hosts")) {
          menu.add(new qx.ui.menu.Separator());
          menu.add(ops.menuButton(icon.delete, `Bu bilgisayarın kayıtlarını sil (${key.slice(1)})…`,
            () => this.__deleteHost(key.slice(1))));
        }
      } else {
        const i = key.indexOf(":");
        // "(oturum yok)" satırı: yalnız oturumsuz çekilen ekran görüntülerini taşır, süzülecek bir kullanıcı yoktur.
        if (key.slice(i + 1)) {
          menu.add(ops.menuButton(icon.sessions, `Yalnız bu kullanıcı (${key.slice(i + 1)})`, () => this.__pickKey(key)));
        } else {
          menu.add(ops.menuButton(icon.movements, "Oturumsuz hareketler", () => this.__page.showMovements({ username: "-" })));
        }
        if (key.startsWith("device:") && key.slice(i + 1)) {
          // Cihaz süzgecinde tek kayıtlı cihaz seçiliyse o cihazdaki, değilse bütün cihazlardaki hareketleri.
          const name = this.__single("device");
          const s = name && (this.__sessions || []).find(x => x.device_id && x.device === name);
          menu.add(ops.menuButton(icon.movements, "Oturum hareketleri", () => this.__page.showMovements({
            username: key.slice(i + 1), device_id: s ? s.device_id : undefined, device_name: s ? name : undefined
          })));
        }
      }
      return menu;
    },

    /**
     * Kayıtlı olmayan bilgisayarın oturum ve açık/kapalı kayıtlarını (isteğe bağlı ham loglarını) onay
     * aldıktan sonra siler (DELETE /api/device-hosts — bkz. SessionsApi::deleteHost).
     */
    async __deleteHost(host) {
      const esc = qx.bom.String.escape;
      let count;
      try {
        count = (await ankamon.io.Api.get("/device-sessions?" + new URLSearchParams({ bounds: 1, host }).toString())).host_sessions;
      } catch (e) {
        ankamon.ui.Dialog.error(e);
        return;
      }
      const win = ankamon.ui.Dialog.window("Bilgisayarın kayıtlarını sil", 480);
      win.add(new qx.ui.basic.Label(
        `<b>${esc(host)}</b> Cihazlar'a kayıtlı değil. Bu bilgisayarın <b>${count} oturum kaydı</b> ve açık/kapalı ` +
        "aralıkları kalıcı olarak silinecek; geri alınamaz.<br><br>Bilgisayar hâlâ log gönderiyorsa yalnız bundan " +
        "sonraki oturumları yeniden görünür.").set({ rich: true, wrap: true }));
      const logs = new qx.ui.form.CheckBox("Ham sistem loglarını da sil (Loglar ▸ Sistem logları)");
      win.add(logs);
      const cancel = new qx.ui.form.Button("Vazgeç");
      const ok = new qx.ui.form.Button("Sil");
      let confirmed = false;
      cancel.addListener("execute", () => win.close());
      ok.addListener("execute", () => {
        confirmed = true;
        win.close();
      });
      ankamon.ui.Dialog.buttons(win, [cancel, ok]);
      await new Promise(resolve => {
        win.addListener("close", resolve);
        win.open();
      });
      if (!confirmed) {
        return;
      }
      try {
        const res = await ankamon.io.Api.del("/device-hosts", { host, logs: logs.getValue() });
        this.__uptime = null;   // açık/kapalı aralıkları yeniden çekilsin
        if (this.__single("device") === host) {
          this.__setFilter("device", "");
        }
        await this.__page.refresh();
        ankamon.ui.Toast.show(`<b>${esc(host)}</b>: ${res.sessions} oturum kaydı, ${res.uptime} açık/kapalı aralığı` +
          (logs.getValue() ? `, ${res.logs} log satırı` : "") + " silindi.", { html: true });
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    }
  }
});
