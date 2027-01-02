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
 * Oturumlar ▸ Zaman çizelgesi'nin ikinci derece seçenekleri (kullanıcı isteği 2027-01-02: «seçenekler çok karışık, işlev kaybı
 * yaşamadan ekranı rahatlat»). Eskiden çizelgenin üstünde iki sıra hâlinde duran on iki kutu ve seçici «Seçenekler» düğmesinin
 * açtığı panele taşındı; panel kendi başlığı altında gruplanır ve ne yapacağını söyler (eskiden «Gizle» satırında duran kutuların
 * hepsi artık olumlu: «Çizelgede göster»).
 *
 * Kapalı panelde unutulan süzgeç çizelgeyi yanlış okutmasın: varsayılandan ayrılan her süzgeç çizelgenin üstünde ✕'lı bir rozet
 * olur (getChips), düğmede sayısı yazar. Aranan ad (getSearch) cihaz ya da kullanıcı adında geçer; panelde ikisi ayrı ayrı da
 * süzülür ve sağ menülerdeki «Yalnız bu …» bunları doldurur.
 *
 * Gece saatleri, çevrim içi barı, ders saatleri ve kısa oturum seçimi kullanıcı başına sunucuda saklanır (anahtarlar eskisi gibi).
 */
qx.Class.define("ankamon.ui.sessions.TimelineOptions", {
  extend: qx.core.Object,

  events: {
    /** Bir seçenek değişti: "filter" (süzgeç) | "nights" | "presence" | "lessons". */
    change: "qx.event.type.Data"
  },

  /**
   * @param user {Map} oturum sahibi (tercihleri)
   * @param opts {Map} {lessons: Boolean — ders saatleri seçeneği çıksın mı, resetOrder: Function — satır sırasını sıfırlar}
   */
  construct(user, opts) {
    super();
    const O = ankamon.ui.sessions.TimelineOptions;
    const prefs = user.ui_prefs || {};
    this.__user = user;
    this.__opts = opts;
    this.__state = {
      only: "", kind: O.KIND_DEFAULT, device: "", user: "", search: "",
      short: prefs[O.PREF_HIDE_SHORT] === true,
      nights: prefs[O.PREF_SHOW_NIGHTS] === true,
      presence: prefs[O.PREF_SHOW_PRESENCE] === true,
      lessons: !!opts.lessons && prefs[O.PREF_LESSONS] !== true
    };
    this.__createSearch();
    this.__button = new qx.ui.form.Button("").set({
      rich: true, padding: [4, 12], allowGrowY: false, alignY: "middle",
      toolTipText: "Hangi oturumların görüneceği ve çizelgede neyin gösterileceği"
    });
    this.__button.addListener("execute", () => this.__toggle());
    this.__chips = new qx.ui.container.Composite(new qx.ui.layout.Flow(6, 4).set({ alignY: "middle" })).set({ visibility: "excluded" });
    this.__sync();
    ankamon.theme.SemanticColor.onThemeChange(this, () => this.__sync());
  },

  destruct() {
    this.__popup && this.__popup.destroy();
  },

  statics: {
    /** Tür süzgecinin metinleri. */
    KIND: { device: "Cihaz oturumu", webshell: "Web terminal" },
    KIND_DEFAULT: "device",

    /** ui_prefs anahtarı: true = gece saatleri de gösterilsin (varsayılan: gizli). */
    PREF_SHOW_NIGHTS: "timeline.nights.show",
    /** ui_prefs anahtarı: true = cihazların çevrim içi/dışı barı da gösterilsin (varsayılan: gizli). */
    PREF_SHOW_PRESENCE: "timeline.presence.show",
    /** ui_prefs anahtarı: true = SHORT_MIN dakikadan kısa oturumlar gizlensin (varsayılan: gösterilir). */
    PREF_HIDE_SHORT: "timeline.short.hide",
    SHORT_MIN: 5,
    /** ui_prefs anahtarı: true = ders saati sunumu kapalı (varsayılan: açık). Yalnız ETAP etkinken görünür. */
    PREF_LESSONS: "timeline.lessons.hide"
  },

  members: {
    __user: null,
    __opts: null,
    __state: null,
    __search: null,
    __button: null,
    __chips: null,
    __popup: null,
    /** Panelin denetimlerini duruma göre yeniler (panel kurulduysa). */
    __fill: null,
    __filling: false,
    __byDevice: true,

    // ---- çizelgenin okuduğu durum

    /** @param which {String} "bad" (düzgün kapanmayanlar) | "open" (sürenler) */
    isOnly(which) {
      return this.__state.only === which;
    },

    isShortHidden() {
      return this.__state.short;
    },

    isNightsHidden() {
      return !this.__state.nights;
    },

    isPresenceShown() {
      return this.__state.presence;
    },

    isLessonsShown() {
      return this.__state.lessons;
    },

    /** Cihaz ya da kullanıcı adında aranan metin. */
    getSearchText() {
      return this.__state.search.trim();
    },

    /**
     * Cihaz / Kullanıcı / Tür süzgeçleri, page.Base.filterMatch sözdizimiyle ("A" | "B" tam eşleşme) — getValue/setValue.
     * @return {Map} {device, user, kind}
     */
    filters() {
      const K = ankamon.ui.sessions.TimelineOptions.KIND;
      const text = id => ({ getValue: () => this.__state[id], setValue: v => this.__set({ [id]: v || "" }) });
      return {
        device: text("device"),
        user: text("user"),
        kind: {
          getValue: () => (this.__state.kind ? `"${K[this.__state.kind]}"` : ""),
          setValue: v => this.__set({ kind: Object.keys(K).find(k => `"${K[k]}"` === v) || "" })
        }
      };
    },

    /** Yalnız düzgün kapanmayanlar ("bad"), yalnız sürenler ("open") ya da hepsi (""). */
    setOnly(which) {
      this.__set({ only: which || "" });
    },

    clearSearch() {
      this.__set({ search: "" });
    },

    /** Çevrim içi barı yalnız cihaz satırlarında vardır: satırlar kullanıcıya göreyken seçeneği pasif kalır. */
    setByDevice(on) {
      this.__byDevice = on;
      this.__fill && this.__fill();
    },

    /** Raporda yazacak süzgeç açıklamaları. @return {String[]} */
    describe() {
      const s = this.__state;
      const K = ankamon.ui.sessions.TimelineOptions.KIND;
      return [
        s.search.trim() && `Aranan: ${s.search.trim()}`, s.device && `Cihaz: ${s.device}`, s.user && `Kullanıcı: ${s.user}`,
        s.kind && `Tür: ${K[s.kind]}`, s.only === "bad" && "yalnız düzgün kapanmayanlar", s.only === "open" && "yalnız süren oturumlar",
        s.short && `${ankamon.ui.sessions.TimelineOptions.SHORT_MIN} dakikadan kısalar gizli`
      ].filter(Boolean);
    },

    // ---- araç çubuğuna giren parçalar

    getSearch() {
      return this.__search;
    },

    getButton() {
      return this.__button;
    },

    /** Etkin süzgeçlerin ✕'lı rozetleri (süzgeç yoksa yer kaplamaz). */
    getChips() {
      return this.__chips;
    },

    __createSearch() {
      const field = this.__search = new qx.ui.form.TextField().set({
        placeholder: "Cihaz ya da kullanıcı ara…", width: 210, liveUpdate: true, alignY: "middle",
        toolTipText: "Adında bu geçen cihazların ve kullanıcıların oturumları kalır"
      });
      ankamon.ui.table.ActiveFilterTint.attach(field, { note: "Çizelge süzülüyor; temizleyince bütün oturumlar görünür." });
      field.addListener("changeValue", e => this.__set({ search: e.getData() || "" }));
      field.addListener("keypress", e => {
        if (e.getKeyIdentifier() === "Escape" && field.getValue()) {
          field.setValue("");
          e.stop();
        }
      });
    },

    __set(change) {
      const before = JSON.stringify(this.__state);
      Object.assign(this.__state, change);
      if (JSON.stringify(this.__state) === before) {
        return;
      }
      this.__sync();
      const key = Object.keys(change)[0];
      this.fireDataEvent("change", ["nights", "presence", "lessons"].includes(key) ? key : "filter");
    },

    __save(key, value) {
      ankamon.page.Base.savePref(this.__user, key, value);
    },

    /** Varsayılandan ayrılan süzgeçler: [{text, tip?, clear}]. */
    __active() {
      const O = ankamon.ui.sessions.TimelineOptions;
      const s = this.__state;
      const plain = v => v.split("|").map(t => t.trim().replace(/^"(.*)"$/, "$1")).filter(Boolean).join(", ");
      const out = [];
      if (s.only) {
        out.push({ text: s.only === "bad" ? "Yalnız düzgün kapanmayanlar" : "Yalnız süren oturumlar", clear: () => this.__set({ only: "" }) });
      }
      if (s.device) {
        out.push({ text: `Cihaz: ${plain(s.device)}`, clear: () => this.__set({ device: "" }) });
      }
      if (s.user) {
        out.push({ text: `Kullanıcı: ${plain(s.user)}`, clear: () => this.__set({ user: "" }) });
      }
      if (s.kind !== O.KIND_DEFAULT) {
        out.push({ text: s.kind ? `Tür: ${O.KIND[s.kind]}` : "Web terminal oturumları da", clear: () => this.__set({ kind: O.KIND_DEFAULT }) });
      }
      if (s.short) {
        out.push({ text: `${O.SHORT_MIN} dakikadan kısalar gizli`, clear: () => this.__setShort(false) });
      }
      return out;
    },

    __setShort(on) {
      this.__save(ankamon.ui.sessions.TimelineOptions.PREF_HIDE_SHORT, on ? true : null);
      this.__set({ short: on });
    },

    /** Düğme sayısı, rozetler, arama kutusu ve açık panel duruma uydurulur. */
    __sync() {
      const S = ankamon.theme.SemanticColor;
      const active = this.__active();
      const accent = S.resolve("primary", "#1a73e8");
      const count = active.length ? `<span style="display:inline-block;min-width:16px;padding:0 4px;border-radius:8px;text-align:center;font-size:11px;` +
        `line-height:16px;background:${accent};color:${S.readableOn(accent)}">${active.length}</span>` : "";
      this.__button.setLabel(`<span style="display:inline-flex;align-items:center;gap:6px">${ankamon.ui.IconSet.svg("adjustments", 15, "display:block")}` +
        `Seçenekler${count}</span>`);
      if (this.__search.getValue() !== this.__state.search && !(this.__search.getValue() === null && !this.__state.search)) {
        this.__search.setValue(this.__state.search);
      }
      this.__chips.removeAll().forEach(w => w.destroy());
      const fill = S.mix("app-background", "primary", 0.14);
      active.forEach(({ text, clear }) => {
        const chip = new qx.ui.form.Button(`${qx.bom.String.escape(text)} <span style="opacity:.65;margin-left:3px">✕</span>`).set({
          rich: true, appearance: "atom", padding: [2, 9], cursor: "pointer", allowGrowY: false, alignY: "middle", toolTipText: "Bu süzgeci kaldır",
          decorator: new qx.ui.decoration.Decorator().set({ radius: 10, backgroundColor: fill })
        });
        chip.getChildControl("label").setTextColor(S.readableOn(fill));
        // Rozet kendi basışının içinde yok edilmesin: olay bitince.
        chip.addListener("execute", () => qx.event.Timer.once(clear, this, 0));
        this.__chips.add(chip);
      });
      this.__chips.setVisibility(active.length ? "visible" : "excluded");
      this.__fill && this.__fill();
    },

    // ---- panel

    __toggle() {
      const popup = this.__popup || (this.__popup = this.__createPopup());
      if (popup.isVisible()) {
        popup.hide();
        return;
      }
      this.__fill();
      popup.placeToWidget(this.__button, true);
      popup.show();
    },

    __createPopup() {
      const O = ankamon.ui.sessions.TimelineOptions;
      const popup = new qx.ui.popup.Popup(new qx.ui.layout.VBox(6)).set({ padding: [12, 16, 12, 16], position: "bottom-right", width: 370 });
      const title = text => popup.add(new qx.ui.basic.Label(text).set({ font: "bold", marginTop: popup.hasChildren() ? 10 : 0 }));
      const note = text => popup.add(new qx.ui.basic.Label(text).set({ rich: true, wrap: true, textColor: "app-muted", maxWidth: 336 }));
      const guard = run => e => this.__filling || run(e.getData());

      title("Hangi oturumlar");
      const only = new qx.ui.form.RadioGroup();
      const radios = [["", "Hepsi", null],
        ["bad", "Yalnız düzgün kapanmayanlar", "Cihaz çevrim dışı kalınca, elektrik kesilince ya da aynı cihazda yeni oturum açılınca biten oturumlar"],
        ["open", "Yalnız süren oturumlar", "Şu an açık (kilitli olanlar dahil) oturumlar"]].map(([key, label, tip]) => {
        const radio = new qx.ui.form.RadioButton(label).set({ model: key, toolTipText: tip, allowGrowX: false });
        only.add(radio);
        popup.add(radio);
        return radio;
      });
      only.addListener("changeSelection", guard(sel => sel[0] && this.__set({ only: sel[0].getModel() })));
      const kind = new ankamon.ui.SegmentBar([
        { key: "device", label: O.KIND.device, tip: "Cihazın başında açılan oturumlar" },
        { key: "webshell", label: O.KIND.webshell, tip: "Ankamon üzerinden cihazlara açılan web terminal oturumları" },
        { key: "", label: "İkisi de" }]).set({ marginTop: 4 });
      kind.addListener("pick", e => this.__set({ kind: e.getData() }));
      popup.add(kind);
      const check = (label, tip, run) => {
        const box = new qx.ui.form.CheckBox(label).set({ toolTipText: tip, allowGrowX: false });
        box.addListener("changeValue", guard(run));
        popup.add(box);
        return box;
      };
      const short = check(`${O.SHORT_MIN} dakikadan kısa olanları gizle`,
        `${O.SHORT_MIN} dakikadan kısa süren (bitmiş) oturumlar çizelgeye ve özete alınmaz`, on => this.__setShort(on));

      title("Cihazı ve kullanıcıyı ayrı ayrı süz");
      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(8));
      const field = (id, placeholder, tip) => {
        const text = new qx.ui.form.TextField().set({ placeholder, liveUpdate: true, toolTipText: tip, minWidth: 60 });
        ankamon.ui.table.ActiveFilterTint.attach(text);
        text.addListener("changeValue", guard(v => this.__set({ [id]: v || "" })));
        row.add(text, { flex: 1 });
        return text;
      };
      const device = field("device", "Cihaz", "Cihaz (ya da kayıtlı olmayan bilgisayar) adına göre süzer");
      const user = field("user", "Kullanıcı", "Oturumu açan kullanıcıya göre süzer");
      popup.add(row);

      title("Çizelgede göster");
      const nights = check(`Gece saatleri (${ankamon.ui.sessions.Timeline.nightHoursText()})`,
        "Kapalıyken her günün bu saatleri atlanır; gündüzler yan yana gelir, görünen alan daha verimli kullanılır.", on => {
          this.__save(O.PREF_SHOW_NIGHTS, on ? true : null);
          this.__set({ nights: on });
        });
      const presence = check("Cihazın ağda çevrim içi olduğu zamanlar",
        "Satırlar cihaza göreyken her satırın altında ince bir bar: cihaz ağda çevrim içiyken yeşil, çevrim dışıyken kırmızı.", on => {
          this.__save(O.PREF_SHOW_PRESENCE, on ? true : null);
          this.__set({ presence: on });
        });
      // Ders saati sunumu (kullanıcı isteği 2026-12-31): yalnız ETAP eklentisi kurulu ve etkinse anlamlıdır, yoksa çıkmaz.
      const lessons = !this.__opts.lessons ? null : check("Oturumun denk geldiği dersler (ipucunda)",
        "Oturumun üzerine gelince hangi derslere denk geldiği yazar (ör. «1. ders: 5 dk sonra açıldı»). Ders saatleri Sistem ▸ " +
        "Eklentiler ▸ ETAP ▸ Ders saatleri'nde tanımlanır.", on => {
          this.__save(O.PREF_LESSONS, on ? null : true);
          this.__set({ lessons: on });
        });

      note("Satırları adından tutup sürükleyerek sıralayabilirsiniz; sıra size özel saklanır.");

      const foot = new qx.ui.container.Composite(new qx.ui.layout.HBox(8)).set({ marginTop: 8 });
      const reset = new qx.ui.form.Button("Süzgeçleri temizle").set({ toolTipText: "Aramayı ve bütün süzgeçleri kaldırır; «Çizelgede göster» seçimleri kalır" });
      reset.addListener("execute", () => {
        this.__save(O.PREF_HIDE_SHORT, null);
        this.__set({ only: "", device: "", user: "", search: "", kind: O.KIND_DEFAULT, short: false });
      });
      const order = new qx.ui.form.Button("Satır sırasını sıfırla").set({ toolTipText: "Satırlar yeniden ada göre dizilir" });
      order.addListener("execute", () => this.__opts.resetOrder());
      foot.add(reset);
      foot.add(order);
      popup.add(foot);

      this.__fill = () => {
        const s = this.__state;
        const clean = this.__active().length === 0 && !s.search;
        this.__filling = true;
        try {
          only.setSelection([radios.find(r => r.getModel() === s.only)]);
          kind.select(s.kind);
          short.setValue(s.short);
          [[device, s.device], [user, s.user]].forEach(([text, v]) => (text.getValue() || "") !== v && text.setValue(v));
          nights.setValue(s.nights);
          presence.setValue(s.presence);
          presence.setEnabled(this.__byDevice);
          lessons && lessons.setValue(s.lessons);
          reset.setEnabled(!clean);
        } finally {
          this.__filling = false;
        }
      };
      return popup;
    }
  }
});
