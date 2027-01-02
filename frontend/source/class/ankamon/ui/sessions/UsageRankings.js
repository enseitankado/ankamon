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
 * Oturumlar sayfasının "Kullanımlar" sekmesi (kullanıcı isteği 2026-12-17; eskiden ayrı "Ligler" sayfasının dört ekranı): iki
 * seçiciyle dört sıralama tek ekranda —
 *  - Sıralanan: Kullanıcılar | Bilgisayarlar
 *  - Ölçü: Kullanım sıralaması (cihazlarda açık kalınan toplam oturum süresi; /session-league, bkz. backend SessionLeagueApi) |
 *    Teneffüsler (ders aralarında açık kalınan süre; /break-league, bkz. backend BreakLeagueApi). Teneffüsler'de sıralama
 *    ölçütü de seçilir (toplam / oturum açıkken / oturum kapalıyken).
 * Dönem kartlarını ui.sessions.UsageRankingCards çizer. Cihazların yönetici ve sistem hesapları (etapadmin, root) sayılmaz. Görev
 * gereği sürekli açık kalanlar sıralama dışı bırakılabilir (ui.sessions.LeagueExclusions; liste ölçü ve tür başına ayrıdır). Seçimler
 * kullanıcıda saklanır (ui_prefs VIEW_PREF). Sekme göründükçe ve görünürken dakikada bir tazelenir.
 *
 * Teneffüste kullanıcı bazında oturum kapalı süre, cihazı o açılışta oturumunu en son kapatıp giriş ekranında açık bırakan
 * kullanıcıya yazılır; açılıştan beri kimse oturum açmadıysa kimseye yazılmaz (kart altında ayrıca gösterilir).
 */
qx.Class.define("ankamon.ui.sessions.UsageRankings", {
  extend: qx.ui.tabview.Page,

  /** @param page {ankamon.page.Sessions} oturum sahibi (_user) ve yetki denetimi (_can) için */
  construct(page) {
    super("Kullanımlar");
    this.setUserData("key", "usage"); // sol menü yaprağı (ui.Shell PAGES "sessions" tabs)
    this.__page = page;
    this.setLayout(new qx.ui.layout.VBox(8));
    this.setPadding(8);
    const U = ankamon.ui.sessions.UsageRankings;
    const saved = (page._user.ui_prefs || {})[U.VIEW_PREF] || {};

    const bar = new qx.ui.container.Composite(new qx.ui.layout.Flow(8, 6).set({ alignY: "middle" }));
    const refresh = new qx.ui.form.Button("Yenile");
    refresh.addListener("execute", () => this.load());
    bar.add(refresh);
    this.__by = this.__switch(bar, "Sıralanan:", U.BY, saved.by);
    // «Teneffüsler» ölçüsü yalnız ETAP eklentisi kurulu ve etkinken (kurum okuldur); yoksa hiç çıkmaz (kullanıcı isteği 2026-12-31).
    // ETAP kapalıyken kayıtlı ölçü «break» ise __switch bilinmeyen anahtarı seçmez, «Kullanım sıralaması»na düşer.
    const measures = U.etapOn() ? U.MEASURES : U.MEASURES.filter(([k]) => k !== "break");
    this.__measure = this.__switch(bar, "Ölçü:", measures, saved.measure);
    // Sıralama ölçütü yalnız Teneffüsler'de (bkz. __viewChanged).
    this.__sortBox = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
    this.__sortBox.add(new qx.ui.basic.Label("Sırala:").set({ alignY: "middle" }));
    this.__sort = new qx.ui.form.SelectBox().set({ width: 330 });
    U.BREAK_SORTS.forEach(([key, label]) => this.__sort.add(new qx.ui.form.ListItem(label, null, key)));
    if (U.BREAK_SORTS.some(([key]) => key === saved.sort)) {
      this.__sort.setModelSelection([saved.sort]);
    }
    this.__sortBox.add(this.__sort);
    bar.add(this.__sortBox);
    const exclusions = {
      page,
      league: () => this.__isBreak() ? "break" : "session",
      kind: () => this.__isDevices() ? "device" : "user",
      onChange: () => this.load()
    };
    this.__out = ankamon.ui.sessions.LeagueExclusions.toolbar(bar, exclusions);
    // Yazıcı raporu (kullanıcı isteği 2027-01-02): Zaman çizelgesi'ndeki gibi satırın en sağında.
    const report = new qx.ui.form.Button(`<span style="display:inline-flex;align-items:center;gap:6px">${ankamon.ui.IconSet.svg("printer", 15, "display:block")}Rapor…</span>`).set({
      rich: true, padding: [4, 12], allowGrowY: false, alignY: "middle",
      toolTipText: "Sıralamaları ön izlemeli rapor olarak yazdırın; PDF, resim ya da Excel olarak indirin"
    });
    report.addListener("execute", () => ankamon.ui.sessions.UsageReport.open({
      by: this.__isDevices() ? "devices" : "users", measure: this.__isBreak() ? "break" : "usage", sort: this.__sortKey(),
      withExcluded: this.__out.withExcluded(), breaks: U.etapOn(), devices: this.__groupDevices,
      scope: this.__groupDevices === null ? "bütün bilgisayarlar" : this.__groupName || "seçili grup"
    }));
    const top = new qx.ui.container.Composite(new qx.ui.layout.HBox(12).set({ alignY: "top" }));
    top.add(bar, { flex: 1 });
    top.add(report);
    this.add(top);

    const info = new qx.ui.container.Composite(new qx.ui.layout.HBox(16).set({ alignY: "middle" }));
    this.__legend = new qx.ui.basic.Label("").set({ rich: true, allowShrinkX: false });
    info.add(this.__legend);
    this.__status = new qx.ui.basic.Label("").set({ textColor: "app-muted" });
    info.add(this.__status, { flex: 1 });
    this.add(info);

    this.__html = new qx.ui.embed.Html("").set({ overflowY: "auto" });
    this.add(this.__html, { flex: 1 });
    // Kart satırlarına sağ tık: "Sıralama dışı bırak" / "Sıralamaya geri al".
    ankamon.ui.sessions.LeagueExclusions.attachRowMenu(this.__html, exclusions);

    this.__syncControls();
    [this.__by, this.__measure, this.__sort].forEach(w => w.addListener("changeSelection", () => this.__viewChanged()));
    this.addListener("appear", () => {
      this.__shown = true;
      this.load();
    });
    this.addListener("disappear", () => { this.__shown = false; });
    this.__timer = new qx.event.Timer(U.REFRESH_MS);
    this.__timer.addListener("interval", () => this.__shown && this.load());
    this.__timer.start();
  },

  statics: {
    REFRESH_MS: 60000,
    /** Son görünüm {by, measure, sort} — users.ui_prefs anahtarı. */
    VIEW_PREF: "sessions.usage",
    BY: [["users", "Kullanıcılar"], ["devices", "Bilgisayarlar"]],
    MEASURES: [["usage", "Kullanım sıralaması"], ["break", "Teneffüsler"]],

    /** ETAP eklentisi kurulu ve etkin mi (kurum okul sayılır — teneffüs/ders saati sunumu yalnız o zaman anlamlı). */
    etapOn() {
      return !!qx.Class.getByName("ankamonext.etap.Extension") && ankamon.ext.Extensions.enabled("etap");
    },
    BREAK_SORTS: [
      ["total", "Teneffüste açık kaldığı süre (toplam)"],
      ["session", "Teneffüste oturumu açıkken geçen süre"],
      ["nosession", "Teneffüste oturumu kapalı iken geçen süre"]
    ],

    /** Kalkan Ligler sayfasının sekme kimlikleri → görünüm (eski bağlantılar ve saklı son sayfa — bkz. ui.Shell.__openPage). */
    LEGACY_LEAGUE_TABS: {
      "league": { measure: "usage", by: "users" },
      "league.devices": { measure: "usage", by: "devices" },
      "breakLeague.users": { measure: "break", by: "users" },
      "breakLeague": { measure: "break", by: "devices" }
    }
  },

  destruct() {
    this.__timer.stop();
    this.__timer.dispose();
  },

  members: {
    __page: null,
    __by: null,
    __measure: null,
    __sort: null,
    __sortBox: null,
    __out: null,
    __legend: null,
    __status: null,
    __html: null,
    __timer: null,
    __seq: 0,
    __switching: false,

    /** Sekme ekranda mı. isSeeable() kullanılmaz: çizim kuyruğunu boşaltır, sayfa ilk kurulurken (setGroupDevices) sekme
     * çubuğunu yarım çizdirip ilk tıklamada sayfanın açılmasını engelliyordu. */
    __shown: false,

    /** Varlık grubunun cihaz kayıtları (Oturumlar her grubun ekranında sekme); null: bütün cihazlar. */
    __groupDevices: null,
    __groupName: "",

    /** Yan yana düğmelerden biri basılı seçici. @return {qx.ui.form.RadioGroup} (düğmenin userData "key"i = seçenek anahtarı) */
    __switch(bar, label, options, selected) {
      const box = new qx.ui.container.Composite(new qx.ui.layout.HBox(4).set({ alignY: "middle" })).set({ marginRight: 10 });
      box.add(new qx.ui.basic.Label(label).set({ alignY: "middle", marginRight: 4 }));
      const group = new qx.ui.form.RadioGroup().set({ allowEmptySelection: false });
      options.forEach(([key, text]) => {
        // qx ToggleButton'ın "model" özelliği yok (RadioButton'ın var): anahtar userData'da.
        const button = new qx.ui.form.ToggleButton(text);
        button.setUserData("key", key);
        group.add(button);
        box.add(button);
      });
      this.__pick(group, selected);
      bar.add(box);
      return group;
    },

    /** Seçicide anahtarı verilen düğmeyi basar; bilinmeyen/boş anahtar seçimi değiştirmez. */
    __pick(group, key) {
      const button = group.getSelectables(true).find(b => b.getUserData("key") === key);
      if (button) {
        group.setSelection([button]);
      }
    },

    __picked(group) {
      return group.getSelection()[0].getUserData("key");
    },

    __isDevices() {
      return this.__picked(this.__by) === "devices";
    },

    __isBreak() {
      return this.__picked(this.__measure) === "break";
    },

    __sortKey() {
      return this.__sort.getModelSelection().getItem(0) || "total";
    },

    /** Belirli görünümü açar. @param view {Map} {by?, measure?} (bkz. BY, MEASURES) */
    showView(view) {
      this.__switching = true; // iki seçici birden değişir: tek yükleme
      try {
        this.__pick(this.__by, view.by);
        this.__pick(this.__measure, view.measure);
      } finally {
        this.__switching = false;
      }
      this.__viewChanged();
    },

    /** Oturumlar bir varlık grubunun altında açıldı: yalnız o grubun cihazları. @param set {Set|null} cihaz kaydı kimlikleri @param name {String?} grubun adı (rapor) */
    setGroupDevices(set, name) {
      this.__groupName = name || "";
      // Boş grup "0" (hiçbir cihaz): boş değer sunucuda "kapsam yok" sayılır.
      const next = set ? [...set].join(",") || "0" : null;
      if (next === this.__groupDevices) {
        return;
      }
      this.__groupDevices = next;
      if (this.__shown) {
        this.load(); // görünmüyorsa açılınca ("appear") yüklenir
      }
    },

    __viewChanged() {
      if (this.__switching) {
        return;
      }
      this.__syncControls();
      ankamon.page.Base.savePref(this.__page._user, ankamon.ui.sessions.UsageRankings.VIEW_PREF, {
        by: this.__isDevices() ? "devices" : "users",
        measure: this.__isBreak() ? "break" : "usage",
        sort: this.__sortKey()
      });
      if (this.__shown) {
        this.load();
      }
    },

    /** Teneffüsler'e özgü parçalar (sıralama ölçütü, renk açıklaması) yalnız o ölçüde görünür. */
    __syncControls() {
      const isBreak = this.__isBreak();
      this.__sortBox.setVisibility(isBreak ? "visible" : "excluded");
      this.__legend.setVisibility(isBreak ? "visible" : "excluded");
      if (!isBreak) {
        return;
      }
      const C = ankamon.ui.sessions.UsageRankingCards.BREAK_COLORS;
      const dot = c => `<span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${c};vertical-align:middle"></span>`;
      const users = !this.__isDevices();
      this.__legend.setValue(`${dot(C.session)} oturum açık &nbsp; ${dot(C.idle)} ` +
        (users ? "oturum kapalı (çıkışta açık bıraktığı)" : "oturum kapalı (giriş ekranı)"));
      this.__legend.setToolTipText(users
        ? "Kullanıcı bazında: oturum açık = teneffüste kullanıcının kendi oturumu. Oturum kapalı = cihaz giriş " +
          "ekranında açık kalırken, cihazın o açılışında oturumu en son kapatan kullanıcıya yazılan süre (cihazı " +
          "kapatmadan çıkan). Açıldığından beri kimsenin oturum açmadığı cihazın süresi kimseye yazılmaz. " +
          "Cihazların yönetici hesapları sayılmaz."
        : null);
    },

    async load() {
      const seq = ++this.__seq; // seçim değişince süren eski isteğin yanıtı atılır
      const isBreak = this.__isBreak();
      const devices = this.__isDevices();
      const sort = this.__sortKey();
      const withExcluded = this.__out.withExcluded();
      const query = `by=${devices ? "devices" : "users"}` + (isBreak ? `&sort=${sort}` : "") +
        (withExcluded ? "&with_excluded=1" : "") + (this.__groupDevices === null ? "" : `&devices=${this.__groupDevices}`);
      try {
        const data = await ankamon.io.Api.get(`/${isBreak ? "break-league" : "session-league"}?${query}`);
        if (seq !== this.__seq || this.isDisposed()) {
          return;
        }
        this.__out.setInfo(data.excluded);
        const Cards = ankamon.ui.sessions.UsageRankingCards;
        const breaks = data.breaks || [];
        if (!isBreak) {
          this.__html.setHtml(Cards.usage(data.periods || [], { devices, withExcluded }));
        } else if (breaks.length) {
          this.__html.setHtml(Cards.breaks(data.periods || [], { devices, withExcluded, sort, deviceCount: data.devices || 0 }));
        } else {
          // Ders saatleri ekranı eklentide (kullanıcı isteği 2026-12-10: ETAP eklentisine taşındı); çekirdek eklentiyi adıyla
          // anmaz — yer Sistem ▸ Eklentiler.
          this.__html.setHtml('<div style="padding:24px;opacity:.75">Ders saatleri tanımlı olmadığından teneffüsler ' +
            "bilinmiyor. Ders saatleri, Sistem ▸ Eklentiler'de onları kullanan eklentinin «Ders saatleri» sekmesinden " +
            "girilir; ardışık dersler arasındaki boşluklar (teneffüsler, öğle arası) burada sayılır.</div>");
        }
        this.__status.setValue((isBreak
          ? `Teneffüsler: ${breaks.join(", ") || "—"}`
          : "Cihazlarda açık kalınan toplam oturum süresine göre · cihazların yönetici hesapları sayılmaz") +
          " · güncelleme: " + new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" }));
      } catch (e) {
        if (seq === this.__seq && !this.isDisposed()) {
          this.__status.setValue("Yüklenemedi: " + (e.message || e));
        }
      }
    }
  }
});
