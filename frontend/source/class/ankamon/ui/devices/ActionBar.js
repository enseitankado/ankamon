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
 * Cihazlar sayfasının üstündeki araç çubuğu: sağ menü işlevleri simgeli düğmeler olarak.
 *
 * TEK KAYNAK sağ menüdür: düğmenin her basışında menü, o anki seçimle baştan kurulur (getMenu) ve maddeler gruplara
 * dağıtılır. Yetki, cihaz durumuna göre devre dışı bırakma, çoklu seçim ve işleyiciler menüden gelir; çubukta işlev
 * kodu yoktur. GROUPS'ta adı geçmeyen yeni menü maddesi "Diğer" düğmesinde kendiliğinden görünür.
 * Menüye eklenen, değişen ya da çıkan her madde için burada GROUPS/ITEMS da gözden geçirilir (kalıcı kural).
 *
 * Düğme: simgeye basmak grubun birincil işini yapar (primary yoksa, menuOnly ise ya da o an uygulanamıyorsa menüyü açar); ▾ aynı
 * türdeki bütün işleri açar. Güç gibi tek basışta tehlikeli işlerde bilerek primary yoktur.
 *
 * Çubuğun başında görünüm bölümü (addViewControls): ne gösterildiğini seçer, menüden gelmez. Çubuk sayfanın üstünde
 * ayrı bir panel görünür (bkz. __panel): kendi zemini, çerçevesi ve gölgesi vardır, işler ayırıcılarla kümelenir.
 */
qx.Class.define("ankamon.ui.devices.ActionBar", {
  extend: qx.ui.container.Composite,

  statics: {
    /** Kapalı düğme: yazı rengi tam kalır, yalnız bu opaklık uygulanır (temanın soluk yazısıyla çarpılınca okunmuyordu). */
    OFF_OPACITY: 0.42,

    /**
     * Düğmeler, soldan sağa. noSelection: hiç cihaz seçili değilken de çalışan maddeler. single: yalnız TEK cihaz
     * seçiliyken kullanılabilir; single: "primary" → yalnız birincil madde (ve extra maddeleri) tek cihazda, menünün
     * geri kalanı çoklu seçimde de (Ekran düğmesi: Ekranı göster tek cihaz; çoklu izleme Ekranlar sekmesindedir).
     * mirror: düğmenin menüsü sağ menüdeki o grubun alt menüsünün AYNISIDIR (alt menüler dahil, sıra korunur) —
     * KALICI KURAL (kullanıcı, 2026-11-05): sağ menü ↔ araç çubuğu senkron: "Yönet" ↔ Yönet düğmesi, "Ekran" ↔ Ekran
     * düğmesi (+ Ekranı göster). Menüye eklenen madde düğmede kendiliğinden görünür. extra: aynanın başına eklenen,
     * menünün başka yerindeki maddeler. Güç düğmesi Yönet'teki uyandırma maddelerinin kısayoludur (Kilit düğmesi 2026-12-09'da
     * Yönet ▸ Kilit alt menüsüne alındı).
     */
    GROUPS: [
      // Sıra sağ menüyle aynı: Yönet, Ekran, Komut (kullanıcı isteği 2026-12-31).
      // Bilgisayarı kullan Yönet'ten Ekran'a taşındı, Yönet ▸ Ekranı göster kalktı (kullanıcı isteği 2026-12-13).
      // Simge (kullanıcı isteği 2026-11-26): kaydırıcılar — alt menü uzaktan kumanda, ekran/giriş kilitleri, ses, web filtresi,
      // Görev yöneticisi ve Sohbet gibi "denetim" işleri (fare simgesi yalnız uzaktan kumandayı anlatıyordu).
      // Yönet de menuOnly (kullanıcı isteği 2026-11-27): düğme tek başına iş yapmaz, alt seçenekleri açar.
      { id: "manage", label: "Yönet", icon: "adjustments", mirror: "Yönet", menuOnly: true },
      // single: true — kullanıcı isteği (2026-11-05): "Ekran düğmesi yalnızca tek cihaz seçili olduğunda kullanılabilir olsun";
      // Yansıt maddeleri bu düğmede birleşti, çoklu cihazda yansıtma/aktarma sağ menü "Ekran" grubundan yapılır.
      // Kullanıcı kararı (2026-11-05, iki istek çelişince soruldu): çoklu seçimde de açık — yansıt/görüntü al/aktar çoklu
      // cihazda; yalnız Ekranı göster tek cihaz seçiliyken (single: "primary").
      // menuOnly (kullanıcı isteği 2026-11-11): Ekran, Komut ve Dosyalar düğmesine basmak birincil işi çalıştırmaz, alt
      // seçenekleri açar (birincil yine menünün başında).
      { id: "watch", label: "Ekran", icon: "deviceDesktop", primary: "Ekranı göster", single: "primary", mirror: "Ekran",
        extra: ["Ekranı göster"], menuOnly: true },
      // Ayrı "Kilit" düğmesi kalktı (kullanıcı isteği 2026-12-09): maddeleri (ekran/giriş kilitleri, Oturumu kilitle) Yönet ▸ Kilit
      // alt menüsünde — Yönet sağ menünün aynası olduğundan alt menü düğmede kendiliğinden görünür (bkz. DeviceOps.menu locks).
      { id: "command", label: "Komut", icon: "terminal2", primary: "Hazır / Serbest komut çalıştır", sep: true, menuOnly: true },
      // Sağ menüdeki grup "Kullanıcılar" → "Oturumlar" (kullanıcı isteği, 2026-11-09) → "Kullanıcı/oturum" (2026-12-03: Hesabı
      // kilitle…, Kilitli hesaplar… eklendi); düğme de aynı adla.
      { id: "users", label: "Kullanıcı/oturum", icon: "users" },
      { id: "files", label: "Dosyalar", icon: "folders", primary: "Dosya yöneticisi", menuOnly: true },
      // "Web sitesi" düğmesi kalktı (kullanıcı isteği 2026-12-04): "Web sitesi aç…" Ekran ve Yönet menülerinde (aynalar).
      // "Wi-Fi" düğmesi ankamon-wifi eklentisinden gelir (yüklü ve etkinse — Extensions.addDeviceMenu bar). Maddeleri 2026-12-11'den
      // beri yalnız burada (barOnly — kullanıcı isteği: sağ menülerden kalktı; sağ menü = çubuk kuralının bilinçli istisnası).
      // extra Kilit (kullanıcı isteği 2026-12-21): Yönet ▸ Kilit alt menüsünün bir kopyası Güç'ün altında da (Güç maddelerinin ardında).
      { id: "power", label: "Güç", icon: "power", sep: true, extra: ["Kilit"] },
      // Görevler ve Sohbet düğmeleri Yönet'e, Bilgi düğmesi "Varlık"a (eski "Kayıt") taşındı (kullanıcı isteği 2026-11-26):
      // Varlık ▸ Bilgi kartı, Logları göster, Grup ▸ (Gruptan çıkar…), Düzenle, Sil, İstemciyi kaldır…, Varlık ekle…
      // («Cihaz ekle…» adı «Varlık ekle…» oldu ve madde yalnız bu düğmede — sağ menüden kalktı; kullanıcı isteği 2026-12-21).
      { id: "record", label: "Varlık", icon: "edit", noSelection: ["Varlık ekle…"] },
      { id: "other", label: "Diğer", icon: "dots" }
    ],

    /** Alt menüsü düğmelere dağıtılan üst maddeler → içindeki bilinmeyen maddenin grubu. */
    CONTAINERS: { "Komut çalıştır": "command", "Yönet": "manage", "Ekran": "watch", "Kullanıcı/oturum": "users", "Dosyalar": "files",
      "Ses kontrolü": "manage" },

    /** Menü maddesi → grup (menüdeki etiket, cihaz sayısı eki olmadan — bkz. DeviceOps.menuButton). */
    ITEMS: {
      "Ekran": "watch",   // yalnız KVKK onayı beklerken yaprak (ankamon.consentGate — bkz. DeviceOps.menu)
      "Ekranı göster": "watch", "Ekran görüntüsü al": "watch", "Bilgisayarı kullan": "watch",
      "Ekranı uyandır": "power", "Ekranı uyut": "power",
      "Ekranı kilitle": "watch", "Ekran kilidini aç": "watch",
      "Ekranımı yansıt": "watch", "Ekranı başka bilgisayara aktar…": "watch", "Ekran aktarımını durdur": "watch",
      "Görev yöneticisi": "manage", "Sohbet": "manage",
      "Bilgisayarı aç (WoL)": "power", "Bilgisayarı kapat": "power", "Bilgisayarı yeniden başlat": "power",
      "Bilgi kartı": "record", "Logları göster": "record",
      "Düzenle": "record", "Sil": "record", "İstemciyi kaldır…": "record", "Varlık ekle…": "record",
      // Grup sayfalarında kendi düğmesi var («Ekle» — page.Devices), çubukta yinelenmez.
      "İstemci ekle…": "hidden",
      // Grup ▸ Gruptan çıkar, Alt grup oluştur…, Yeni grup oluştur… (kullanıcı isteği 2026-12-30 — DeviceOps.groupMenuButton): sağ
      // menüdeki alt menü Varlık düğmesinde de alt menü olarak durur.
      "Grup": "record",
      // Seçim düğmesi kalktı (kullanıcı isteği, 2026-11-05): işaretleme Ctrl+A / satır kutuları; bu maddeler çubukta yok.
      "Tümünü işaretle": "hidden", "İşaretleri kaldır": "hidden"
    },

    /** Menüde tek cihaza uygulanan maddeler: çoklu seçimde her cihaz için ayrı açılır (pencere başına cihaz). Görev
     * yöneticisi ve Sohbet (2026-11-23) çoklu seçimde tek pencerede bütün cihazlarladır, burada değil. */
    // "Düzenle" yok: çoklu seçimde sağ menünün kendisi toplu düzenleme penceresini açar (ui.network.DeviceBulkEdit).
    PER_DEVICE: ["Bilgisayarı kullan", "Dosya yöneticisi"],
    PER_DEVICE_CONFIRM: 6,

    /**
     * Panel görünümü (zemin, çerçeve, gölge) — bu çubuk ve yanındaki başka çubuklar (ör. ui.network.AssetToolbar) aynı
     * görünsün diye ortak. Zemin temanın yüzey renginden biraz koyu (koyu temada açık). Temalarda parçanın kendi arka plan
     * rengi süslemenin (decorator) renginin önüne geçer: renk parçaya verilir. @return {Map} düğme renkleri {hover, pressed, text}
     */
    panelLook(widget) {
      const mgr = qx.theme.manager.Color.getInstance();
      const name = ["surface", "background"].find(n => mgr.isDynamic(n));
      const rgb = qx.util.ColorUtil.cssStringToRgb(mgr.resolve(name || "#ffffff")).slice(0, 3);
      const light = (rgb[0] * 299 + rgb[1] * 587 + rgb[2] * 114) / 1000 >= 128;
      const shade = amount => `rgb(${rgb.map(c => Math.round(light ? c * (1 - amount) : c + (255 - c) * amount)).join(",")})`;
      // Yazı rengi de buradan: temaların araç çubuğu yazı rengi koyu zeminde koyu kalabiliyor (Liste ve Başarım okunmuyordu).
      widget.set({
        backgroundColor: shade(0.055),
        decorator: new qx.ui.decoration.Decorator().set({
          width: 1, color: "app-border", radius: 8,
          shadowHorizontalLength: 0, shadowVerticalLength: 2, shadowBlurRadius: 7,
          shadowColor: light ? "rgba(0,0,0,0.16)" : "rgba(0,0,0,0.45)"
        })
      });
      widget.getContentElement().addClass("ank-panel"); // zemini, köşeyi ve gölgeyi temanın skin'i değiştirebilir (theme.AnkamonSet)
      return ankamon.theme.Registry.panel() || { hover: shade(0.13), pressed: shade(0.2), text: light ? "#242424" : "#f2f2f2" };
    },

    /** Düz panel düğmesi (panelLook renkleriyle): yalnız üzerine gelince ya da basılıyken renklenir. */
    flattenTool(button, colors, decorator) {
      // Kenar boşluğu sıfır: bazı temalar (Simple) düğme başına 10 piksel ekliyor, çubuk sığmıyordu.
      button.set({ decorator, backgroundColor: "transparent", margin: 0, showToolTipWhenDisabled: true });
      button.getChildControl("label").setTextColor(colors.text);
      const paint = color => {
        if (!button.getUserData("ankamon.checked")) {
          button.setBackgroundColor(color);
        }
      };
      button.addListener("pointerover", () => button.getEnabled() && paint(colors.hover));
      button.addListener("pointerout", () => paint("transparent"));
      button.addListener("pointerdown", () => button.getEnabled() && paint(colors.pressed));
      button.addListener("pointerup", () => button.getEnabled() && paint(colors.hover));
    },

    /**
     * Panel düğmesinin içeriği: simge + altında küçük yazı. Yazıdaki "\n" satır böler (uzun etiket düğmeyi genişletmesin).
     * @param lines {Integer?} yazıya ayrılan en az satır sayısı — iki satırlı çubukta tek satırlı düğmelerin simgeleri hizalı kalsın
     */
    toolHtml(iconSvg, label, lines = 1) {
      return `${iconSvg}` +
        `<div style="margin-top:2px;font-size:11px;line-height:13px;text-align:center;white-space:nowrap;min-height:${13 * lines}px">` +
        `${qx.bom.String.escape(label).replace(/\n/g, "<br>")}</div>`;
    },

    /** Görünüm düğmesine bitişik ▾ kulakçığının içeriği; marks: ▾'nin üstündeki küçük simgeler (yoksa yeri boş kalır, çubuk oynamaz). */
    arrowHtml(marks) {
      return `<div style="display:flex;flex-direction:column;align-items:center;line-height:12px">` +
        `<div style="height:24px;display:flex;flex-direction:column;justify-content:center">${marks}</div>` +
        `<div style="font-size:11px;line-height:13px">▾</div></div>`;
    }
  },

  /**
   * @param getMenu {Function} (cihaz, cihazlar) → qx.ui.menu.Menu|null: sağ menüyü kurar
   * @param getSelected {Function} () → seçili cihazlar
   * @param config {Map?} groups/items/containers/perDevice (eklenti araç çubuğu); getAll: () → tüm cihazlar (verilirse
   *   durum yazısı üç satır: "● N çevrim içi (k seçili)" / "● M çevrim dışı (j seçili)" / "T toplam"; ipucunda ayrıntı);
   *   getListed: () → listede görünen bütün satırlar (cihaz kaydı olmayan pasif varlıklar dahil; verilirse sayılar
   *   bunlardan — grid'in Durum sütunuyla aynı —, ipucu kaçının yönetilebilir cihaz olduğunu söyler);
   *   getCounts: () → {total, shown, filtered, tip} | null: çubuğun sağında Toplam / Süzülen / Seçili sayıları (Varlıklar ve grup
   *   sayfaları — kullanıcı isteği 2026-12-30: grid'in altındaki sayı satırı kalktı). filtered: süzgeç açık mı; tip: ipucu satırları (HTML)
   */
  construct(getMenu, getSelected, config) {
    super(new qx.ui.layout.Flow(1, 2).set({ alignY: "middle" }));
    this.__getMenu = getMenu;
    this.__getSelected = getSelected;
    // Grup/madde eşlemesi: varsayılan çekirdek statikleri (Cihazlar araç çubuğu). Bir eklenti, bu çubuğu yeniden
    // yazmadan kendi sağ menüsüne dayalı bir araç çubuğu kurabilsin diye grupları/maddeleri config ile geçebilir
    // (her grup kendi iconSvg'sini de verebilir — bkz. __svgIcon; örnek: ankamonext.ahenk.AhenkBar).
    const Bar = ankamon.ui.devices.ActionBar;
    config = config || {};
    this.__groups = config.groups || Bar.GROUPS;
    this.__items = config.items || Bar.ITEMS;
    this.__containers = config.containers || Bar.CONTAINERS;
    if (!config.groups) {
      // Eklenti düğmeleri (ankamon.ext.Extensions.addDeviceMenu bar): "Diğer"den önce; mirror'lu düğmenin alt menüsü
      // kapsayıcı sayılır (maddeleri "Diğer"e düşmez).
      const extra = ankamon.ext.Extensions.deviceBarGroups();
      if (extra.length) {
        const other = this.__groups.findIndex(g => g.id === "other");
        this.__groups = this.__groups.slice();
        this.__groups.splice(other < 0 ? this.__groups.length : other, 0, ...extra);
        this.__containers = Object.assign({}, this.__containers);
        this.__items = Object.assign({}, this.__items);
        extra.forEach(g => {
          if (g.mirror) {
            this.__containers[g.mirror] = g.id;
          } else if (g.primary) {
            this.__items[g.primary] = g.id;
          }
          // Eklentinin ayrı kaydettiği öteki maddeleri de bu düğmede ("Diğer"e düşmez).
          (g.items || []).forEach(k => {
            this.__items[k] = g.id;
          });
        });
      }
    }
    this.__perDevice = config.perDevice || Bar.PER_DEVICE;
    this.__getAll = config.getAll || null;
    this.__getListed = config.getListed || null;
    this.__getCounts = config.getCounts || null;
    this.__widgets = new Map();
    this.__tools = [];
    this.__arrowed = new Set();
    this.set({ padding: [3, 6], margin: [6, 8, 8, 8] });
    this.__applyPanel();
    ankamon.ui.ToolbarKeys.attach(this, "Seçili varlıklara uygulanan işler");
    this.__build();
    this.__count = new qx.ui.basic.Label("").set({ rich: true, textColor: "app-muted", alignY: "middle", marginLeft: 6 });
    this.add(this.__count);
    this.addListener("resize", this.__queueSeparators, this);
    this.refresh();
    // Ekran izleme onayı verildi ya da geri alındı: Ekran düğmesi alt menü ile onay bölümüne yönlendirme arasında geçer.
    qx.event.message.Bus.subscribe(ankamon.ui.devices.EkranIzlemeKvkk.CHANGED, this.__onScreenConsent, this);
  },

  destruct() {
    qx.event.message.Bus.unsubscribe(ankamon.ui.devices.EkranIzlemeKvkk.CHANGED, this.__onScreenConsent, this);
    if (this.__open) {
      this.__dropMenu(this.__open);
    }
    // Bekleyen ayırıcı düzeni yok edilmiş çubukta çalışmasın (sayfa kapanınca "after dispose" hatası veriyordu).
    if (this.__separatorTimer) {
      this.__separatorTimer.dispose();
      this.__separatorTimer = null;
    }
  },

  members: {
    __getMenu: null,
    __getSelected: null,
    __groups: null,
    __items: null,
    __containers: null,
    __perDevice: null,
    __getAll: null,
    __getListed: null,
    __getCounts: null,
    __counts: null,
    __countsKey: null,
    __totals: null,
    __widgets: null,
    __count: null,
    __open: null,
    __stateKey: null,
    __colors: null,
    __flatDecorator: null,
    __separators: null,
    __separatorTimer: null,
    __tools: null,
    /** ▾ düğmesi yer tutan gruplar: olası menülerinden (bkz. __build) ya da bir kez gerekmişse. */
    __arrowed: null,
    __iconOnly: false,
    __fullWidth: 0,
    __selectedCount: 0,

    /**
     * Panel görünümü: sayfadan ayrı dursun diye zemin temanın yüzey renginden biraz koyu (koyu temada açık), çerçeve ve
     * gölge var. Temalarda parçanın kendi arka plan rengi süslemenin (decorator) renginin önüne geçer: renk parçaya verilir.
     * Tema değişince sayfa yeniden yüklenir; renkler bir kez hesaplanır.
     */
    __applyPanel() {
      this.__colors = ankamon.ui.devices.ActionBar.panelLook(this);
    },

    /** Panel düğmesi düz: yalnız üzerine gelince ya da basılıyken renklenir (temanın kutulu görünümü panelde kalabalık duruyordu). */
    __flatten(button) {
      const flat = this.__flatDecorator || (this.__flatDecorator = new qx.ui.decoration.Decorator().set({ radius: 5 }));
      ankamon.ui.devices.ActionBar.flattenTool(button, this.__colors, flat);
    },

    /** Kümeleri ayıran ince dikey çizgi. */
    __separator() {
      const line = new qx.ui.core.Widget().set({
        width: 1, height: 40, allowGrowY: false, alignY: "middle", backgroundColor: "app-border", marginLeft: 3, marginRight: 3
      });
      (this.__separators || (this.__separators = [])).push(line);
      return line;
    },

    __queueSeparators() {
      if (!this.__separatorTimer) {
        this.__separatorTimer = qx.event.Timer.once(() => {
          this.__separatorTimer = null;
          if (this.isDisposed()) {
            return;
          }
          if (this.__fitLabels()) {
            this.__queueSeparators();   // düğmeler yeniden yerleşsin, ayırıcılar ona göre bakılsın
          } else {
            this.__tidySeparators();
          }
        }, this, 30);
      }
    },

    /** Durum yazısı. Simge kipinde yer açmak için seçim yoksa gizli, varsa yalnız sayı (ayrıntı ipucunda). */
    __showCount() {
      const n = this.__selectedCount;
      const t = this.__totals;
      if (t) {
        // Seçim düğmesinin yerine (kullanıcı isteği, 2026-11-05): kaç cihaz çevrim içi / dışı ve bunlardan kaçı seçili.
        // İki satır alt alta (kullanıcı isteği 2026-11-24): küçük yazı, dar satır aralığı — çubuk yükselmez.
        const sel = k => (k ? ` <span style="font-weight:bold">(${k} seçili)</span>` : "");
        const on = `<span style="color:#1e8e3e">●</span>`;
        const off = `<span style="color:#9aa0a6">●</span>`;
        const lines = this.__iconOnly
          ? [`${on} ${t.on}${t.onSel ? ` (${t.onSel})` : ""}`, `${off} ${t.off}${t.offSel ? ` (${t.offSel})` : ""}`]
          : [`${on} ${t.on} çevrim içi${sel(t.onSel)}`, `${off} ${t.off} çevrim dışı${sel(t.offSel)}`];
        // Üçüncü satır toplam (kullanıcı isteği 2026-11-26): yazı başı noktalarla hizalı (görünmez nokta), 3 × 12 px
        // satır panel düğmesinin (simge + yazı) yüksekliğini aşmaz — çubuk yükselmez.
        const total = t.on + t.off;
        lines.push(`<span style="visibility:hidden">●</span> ${this.__iconOnly ? total : `${total} toplam`}`);
        const value = `<div style="font-size:11px;line-height:12px;white-space:nowrap">${lines.join("<br>")}</div>`;
        const chosen = t.onSel + t.offSel;
        this.__count.set({
          value, visibility: "visible",
          toolTipText: `Toplam ${t.on + t.off} cihaz: ${t.on} çevrim içi, ${t.off} çevrim dışı` +
            (t.managed !== t.on + t.off ? ` — ${t.managed} tanesi yönetilebilir cihaz (araç çubuğu işlemleri yalnız bunlara uygulanır)` : "") +
            (chosen ? ` — ${chosen} seçili (${t.onSel} çevrim içi, ${t.offSel} çevrim dışı)` : "")
        });
        return;
      }
      if (this.__getCounts) {
        this.__showCounts(this.__counts, n);
        return;
      }
      const text = n ? `${n} seçili` : "Seçim yok";
      this.__count.set({
        value: this.__iconOnly ? String(n) : text,
        visibility: this.__iconOnly && !n ? "excluded" : "visible",
        toolTipText: n ? `${n} cihaz seçili` : "Cihaz seçili değil"
      });
    },

    /** Toplam / Süzülen / Seçili alt alta: üç satır düğmenin yüksekliğini aşmaz, simge kipinde de aynı kalır (dar yer kaplar). */
    __showCounts(counts, chosen) {
      const c = counts || { total: "–", shown: "–" };   // liste daha okunmadı: yer tutar, çubuk oynamaz
      const accent = `color:${ankamon.theme.SemanticColor.status("info")};font-weight:bold`;
      const row = (label, value, style) => `<span>${label}</span><span style="text-align:right;${style}">${value}</span>`;
      this.__count.set({
        value: `<div style="display:inline-grid;grid-template-columns:auto auto;column-gap:7px;font-size:11px;line-height:13px;` +
          `font-variant-numeric:tabular-nums;white-space:nowrap">${row("Toplam", c.total, "")}` +
          `${row("Süzülen", c.shown, c.filtered ? accent : "")}${row("Seçili", chosen, chosen ? "font-weight:bold" : "")}</div>`,
        visibility: "visible",
        toolTipText: !counts ? "Liste yükleniyor" : [`Toplam: ${c.total} varlık`,
          `Süzülen: ${c.shown} varlık` + (c.filtered ? " (sütun süzgeçlerine uyanlar)" : " (süzgeç yok, hepsi listede)"),
          `Seçili: ${chosen} varlık`].concat(c.tip || []).join("<br>")
      });
    },

    __registerTool(button, icon) {
      button.setUserData("ankamon.fullLabel", button.getLabel());
      button.setUserData("ankamon.iconLabel", icon);
      this.__tools.push(button);
    },

    /**
     * Yazılarla tek satıra sığmayan çubuk yalnız simge gösterir: işlev adı ipucunda kalır, düğmeler satır satır sarılmaz.
     * Yer açılınca yazılar döner. @return {Boolean} kip değişti mi
     */
    __fitLabels() {
      const bounds = this.getBounds();
      if (!bounds) {
        return false;
      }
      const insets = this.getInsets();
      const inner = bounds.width - insets.left - insets.right;
      let wrapped = false;
      if (!this.__iconOnly) {
        const shown = this.getChildren().filter(w => w.getVisibility() !== "excluded");
        this.__fullWidth = shown.reduce((sum, w) => sum + w.getSizeHint().width + w.getMarginLeft() + w.getMarginRight() + 1, 0);
        const first = shown[0].getBounds();
        wrapped = !!first && shown.some(w => w.getBounds() && w.getBounds().top >= first.top + first.height);
      }
      // Geçiş ölçüye değil gerçek sarılmaya bakar; dönüşte küçük pay: seçim sayısı uzayınca kip gidip gelmesin.
      const iconOnly = this.__iconOnly ? inner < this.__fullWidth + 4 : wrapped;
      if (iconOnly === this.__iconOnly) {
        return false;
      }
      this.__iconOnly = iconOnly;
      this.__tools.forEach(button => {
        button.setLabel(button.getUserData(iconOnly ? "ankamon.iconLabel" : "ankamon.fullLabel"));
        button.setMinWidth(iconOnly ? 34 : 46);
      });
      this.__showCount();
      return true;
    },

    /** Çubuk sarılınca satır başına ya da sonuna düşen ayırıcı gizlenir. Yeri korunur: yerleşim değişmez, boyut döngüsü olmaz. */
    __tidySeparators() {
      // Az yetkili kullanıcıda çubukta tek küme kalabilir: hiç ayırıcı kurulmamışsa liste yoktur (null).
      const lines = this.__separators || [];
      if (!lines.length) {
        return;
      }
      const shown = this.getChildren().filter(w => w.isVisible() || lines.includes(w));
      lines.forEach(line => {
        const at = shown.indexOf(line);
        const own = line.getBounds();
        const prev = (shown[at - 1] || line).getBounds();
        const next = (shown[at + 1] || line).getBounds();
        if (own && prev && next) {
          const edge = at === 0 || prev.top + prev.height <= own.top || next.top >= own.top + own.height;
          line.setVisibility(edge ? "hidden" : "visible");
        }
      });
    },

    /**
     * Çubuğun başına görünüm bölümü ekler. @param items {Array} [{id, label, icon, tip, group?, modes?}]: group verilenler aynı anda
     * biri seçili iki durumlu, verilmeyenler açılıp kapanan düğmedir. modes (ui.network.AssetViewModes) verilen düğme son kullanılan
     * görünüm biçimiyle açar, simgesi o biçimindir; öteki biçimler bitişiğindeki ▾ kulakçığındadır (kullanıcı isteği 2026-12-31: «Liste»).
     * @param onChange {Function} (id, açık mı)
     * @return {Map} id → düğme (setValue, setEnabled)
     */
    addViewControls(items, onChange) {
      const mgr = qx.theme.manager.Color.getInstance();
      const accent = ["primary", "background-selected"].find(n => mgr.isDynamic(n)) || "#0067c0";
      const buttons = new Map();
      const radio = new qx.ui.form.RadioGroup();
      const [r, g, b] = qx.util.ColorUtil.cssStringToRgb(mgr.resolve(accent));
      const onAccent = (r * 299 + g * 587 + b * 114) / 1000 >= 130 ? "#111111" : "white";   // koyu temaların vurgusu açık: beyaz okunmaz
      // Temaların "basılı" görünümü çoğunda belirgin değil (kullanıcı bildirimi): seçili düğme her temada dolu renkli, yazısı beyaz.
      // Kapalı düğme (Liste görünümünde Sensörler) değerini korur ama seçili görünmez.
      const paint = button => {
        const on = button.getValue() && button.getEnabled();
        button.setUserData("ankamon.checked", on);
        button.setBackgroundColor(on ? accent : "transparent");
        button.setOpacity(button.getEnabled() ? 1 : ankamon.ui.devices.ActionBar.OFF_OPACITY);
        button.getChildControl("label").setTextColor(on ? onAccent : this.__colors.text);
      };
      // Alt seçenekler (parent verilenler — kullanıcı isteği 2026-12-21: Sensörler ve Başarım Ekranlar'ın alt seçeneği): çubukta
      // ayrı düğme değil, üst düğmenin hemen sağındaki ▾ düğmesinin menüsünde işaretli madde. Üst düğmeye sağ tıklayınca da açılır.
      // Dönen Map'te yine kendi id'leriyle durur (setValue/getValue/setEnabled — menü maddesi): sayfaların kodu değişmez.
      const subsOf = id => items.filter(i => i.parent === id);
      let at = 0;
      items.filter(item => !item.parent).forEach(item => {
        const icon = this.__svgIcon(item);
        const html = ankamon.ui.devices.ActionBar.toolHtml(icon, item.label);
        const button = item.group ? new qx.ui.toolbar.RadioButton(html) : new qx.ui.toolbar.CheckBox(html);
        button.set({ rich: true, show: "label", center: true, padding: [4, 3], minWidth: 46, toolTipText: item.tip });
        this.__flatten(button);
        this.__registerTool(button, icon);
        if (item.group) {
          radio.add(button);
        }
        button.addListener("changeValue", e => {
          paint(button);
          onChange(item.id, e.getData());
        });
        button.addListener("changeEnabled", () => paint(button));
        // Görünüm bölümü işlerden önce gelir: sırayla başa.
        this.addAt(button, at++);
        buttons.set(item.id, button);
        paint(button);
        if (item.modes) {
          this.addAt(this.__modeArrow(button, item), at++);
        }
        const subs = subsOf(item.id);
        if (subs.length) {
          const arrow = this.__subOptions(button, item, subs, buttons, onChange);
          this.addAt(arrow, at++);
        }
      });
      this.addAt(this.__separator(), at);
      return buttons;
    },

    /** Görünüm biçimlerinin ▾ kulakçığı. Düğmenin simgesi ve ipucu, tıklanınca uygulanacak (son kullanılan) biçimi izler. */
    __modeArrow(button, item) {
      const arrow = new ankamon.ui.devices.ViewModeArrow(() => item.modes.menu(() => button.setValue(true), button.getValue())).set({
        label: ankamon.ui.devices.ActionBar.arrowHtml(""), rich: true, show: "label", center: true, padding: [4, 1], minWidth: 16, marginLeft: -1,
        toolTipText: `${item.label} görünümleri: büyük ve küçük simgeler, döşe, liste, içerik, ayrıntılar; sıralama`
      });
      this.__flatten(arrow);
      button.addListener("contextmenu", e => {
        e.stop();
        arrow.openMenu();
      });
      const show = () => {
        const mode = item.modes.current();
        const icon = this.__svgIcon({ icon: mode.icon });
        button.setUserData("ankamon.fullLabel", ankamon.ui.devices.ActionBar.toolHtml(icon, item.label));
        button.setUserData("ankamon.iconLabel", icon);
        button.setLabel(button.getUserData(this.__iconOnly ? "ankamon.iconLabel" : "ankamon.fullLabel"));
        button.setToolTipText(`${item.tip}. Son kullandığınız görünümle açılır: ${mode.label}. Başka görünüm için yanındaki ▾`);
      };
      item.modes.addListener("changeMode", show);
      show();
      return arrow;
    },

    /**
     * Görünüm düğmesinin alt seçenekleri (kullanıcı isteği 2026-12-21): düğmeye bitişik dar ▾ düğmesi, menüsünde işaretlenen
     * maddeler. Maddelerin hepsi kapalıysa (ör. Liste görünümünde kutucuklara ait seçenekler) ▾ da kapalıdır. ▾ düğmesinin
     * yazısı açık alt seçeneklerin simgelerini gösterir: menüyü açmadan hangilerinin açık olduğu görülür.
     * @return {qx.ui.toolbar.MenuButton} ▾ düğmesi
     */
    __subOptions(owner, item, subs, buttons, onChange) {
      const menu = new qx.ui.menu.Menu();
      const arrow = new qx.ui.toolbar.MenuButton("", null, menu).set({
        rich: true, show: "label", center: true, padding: [4, 1], minWidth: 16, marginLeft: -1, showArrow: false   // ▾ etikette
      });
      this.__flatten(arrow);
      // Maddeler kurulurken (menüye eklenince changeEnabled) sync çağrılabilir: önce tanımlanır, liste sonra dolar.
      const checks = [];
      const sync = () => {
        const usable = checks.some(c => c.check.getEnabled());
        const on = checks.filter(c => c.check.getValue());
        // Açık alt seçeneklerin simgeleri ▾'nin üstünde küçük (çubuğun yüksekliği değişmez); kapalıyken soluk.
        const marks = on.map(c => ankamon.ui.devices.ActionIcons.svg(c.sub.icon, 12)).join("");
        arrow.setLabel(ankamon.ui.devices.ActionBar.arrowHtml(marks));
        arrow.setEnabled(usable);
        arrow.setOpacity(usable ? 1 : ankamon.ui.devices.ActionBar.OFF_OPACITY);
        const state = checks.map(c => `${c.sub.label}: ${c.check.getValue() ? "açık" : "kapalı"}`).join(", ");
        arrow.setToolTipText(usable
          ? `${item.label} seçenekleri (${state})`
          : `${item.label} seçenekleri (${state}) — yalnız ${item.label} görünümünde kullanılabilir`);
      };
      subs.forEach(sub => {
        const check = new qx.ui.menu.CheckBox(sub.label).set({ toolTipText: sub.tip, showToolTipWhenDisabled: true });
        check.addListener("changeValue", e => {
          sync();
          onChange(sub.id, e.getData());
        });
        check.addListener("changeEnabled", () => sync());
        menu.add(check);
        buttons.set(sub.id, check);
        checks.push({ sub, check });
      });
      arrow.set({ showToolTipWhenDisabled: true });
      owner.setContextMenu(menu);
      sync();
      return arrow;
    },

    /**
     * Seçimden bağımsız iş düğmesi (ör. grup sayfalarında «Ekle» — kullanıcı isteği 2026-12-20): görünüm bölümünden sonra,
     * cihaz işlerinden önce. @param spec {Map} {label, icon, tip, handler, at: çubuktaki sırası}
     */
    addTool(spec) {
      const icon = this.__svgIcon(spec);
      const button = new qx.ui.toolbar.Button(ankamon.ui.devices.ActionBar.toolHtml(icon, spec.label))
        .set({ rich: true, show: "label", center: true, padding: [4, 3], minWidth: 46, toolTipText: spec.tip });
      this.__flatten(button);
      this.__registerTool(button, icon);
      button.addListener("execute", () => spec.handler());
      this.addAt(button, spec.at || 0);
      this.addAt(this.__separator(), (spec.at || 0) + 1);
      return button;
    },

    /**
     * Sağ menü bu çubuk için: eklentilerin yalnız araç çubuğunda duran maddeleri de girer (Extensions.addDeviceMenu barOnly —
     * kullanıcı isteği 2026-12-11: Wi-Fi sağ menüden kalktı, çubuktaki Wi-Fi düğmesinde duruyor). Çubuğun her menü kuruluşu
     * buradan geçer.
     */
    __menuFor(device, devices) {
      return ankamon.ext.Extensions.forBar(() => this.__getMenu(device, devices));
    },

    /** Yetkiye göre var olan düğmeler: sentetik çevrimiçi ve çevrimdışı cihazın menülerinden. */
    __build() {
      const present = new Set();
      [true, false].forEach(online => {
        const probe = { id: 0, online, facts: {}, label: "" };
        const menu = this.__menuFor(probe, [probe, Object.assign({}, probe, { id: -1 })]);
        if (menu) {
          const groups = this.__collect(menu);
          groups.forEach((leaves, id) => leaves.length && present.add(id));
          this.__groups.filter(g => g.mirror && groups.containers[g.mirror]).forEach(g => present.add(g.id));
          this.__groups.filter(g => this.__wantsArrow(g, this.__leaves(g, groups, false, 2))).forEach(g => this.__arrowed.add(g.id));
          this.__dropMenu(menu);
        }
      });
      this.__groups.filter(g => present.has(g.id)).forEach(group => this.__addButton(group));
    },

    /** Grup/öğe simgesi: eklenti kendi tam <svg> dizgesini (iconSvg) verebilir; yoksa ortak simge kümesinden ada göre. */
    __svgIcon(spec) {
      return spec.iconSvg || ankamon.ui.devices.ActionIcons.svg(spec.icon);
    },

    __addButton(group) {
      if (group.sep) {
        this.add(this.__separator());
      }
      const box = new qx.ui.container.Composite(new qx.ui.layout.HBox(0).set({ alignY: "middle" }));
      box.setBackgroundColor("transparent");   // temanın "widget" zemini panelde kutu gibi görünüyordu
      const icon = this.__svgIcon(group);
      const html = ankamon.ui.devices.ActionBar.toolHtml(icon, group.label);
      const main = new qx.ui.toolbar.Button(html).set({ rich: true, show: "label", center: true, padding: [4, 3], minWidth: 46 });
      const arrow = new qx.ui.toolbar.Button("▾").set({ show: "label", padding: [4, 1], minWidth: 12, toolTipText: `${group.label}: tüm seçenekler` });
      this.__flatten(main);
      this.__registerTool(main, icon);
      this.__flatten(arrow);
      main.addListener("execute", () => this.__pressMain(group, main));
      arrow.addListener("execute", () => this.__openMenu(group, arrow));
      box.add(main);
      box.add(arrow);
      this.add(box);
      this.__widgets.set(group.id, { box, main, arrow });
    },

    /** Menü → {grup kimliği → yapraklar}. Üst madde alt menüsüyle dağıtılır; alt menülü yaprak (ör. Oturum aç) olduğu gibi kalır. */
    __collect(menu) {
      const groups = new Map();
      groups.containers = {};   // kapsayıcı adı → alt menüsü (mirror grupları için, bkz. __leaves)
      const push = (id, leaf) => groups.set(id, (groups.get(id) || []).concat([leaf]));
      const key = item => item.getUserData("ankamon.menuKey") || "";
      const walk = (target, fallback) => target.getChildren().forEach(item => {
        // noBar: eklentinin yalnız sağ menüde duran maddesi (Extensions.addDeviceMenu noBar — ör. Termal ▸).
        if (!(item instanceof qx.ui.menu.Button) || item.getUserData("ankamon.noBar")) {
          return;
        }
        const name = key(item);
        if (item.getMenu() && this.__containers[name]) {
          groups.containers[name] = item.getMenu();
          walk(item.getMenu(), this.__containers[name]);
        } else if (item.getMenu() && item.getUserData("ankamon.extGroup")) {
          // Eklentinin sağ menüde kendi grubu (ör. "Wi-Fi ▸" — DeviceOps.managedDeviceMenuBody): maddeleri eklentinin
          // düğmesine (bar items/primary) dağıtılır, grubun kendisi düğme olmaz.
          walk(item.getMenu(), fallback);
        } else {
          // Aynı madde iki alt menüde olabilir (Ekranı uyandır: Yönet ve Ekran); Güç düğmesinde bir kez görünür.
          const id = this.__items[name] || fallback || "other";
          if (!this.__items[name] || !(groups.get(id) || []).some(l => key(l) === name)) {
            push(id, item);
          }
        }
      });
      walk(menu, null);
      // Yetkisi olmayan birincil yoksa düğme de yok; noSelection maddeleri seçimsiz durumda süzülür (bkz. __leaves).
      return groups;
    },

    __onScreenConsent() {
      if (!this.isDisposed()) {
        this.__stateKey = null;   // seçim değişmedi ama menü değişti
        this.refresh();
      }
    },

    /** Seçim boşken yalnız noSelection maddeleri çalışır: sentetik kayıt üzerinde başka madde sunulmaz. */
    __leaves(group, groups, none, count) {
      let leaves = groups.get(group.id) || [];
      if (!group.mirror && group.extra) {
        // Başka grupta duran maddeler (ör. Kilit ▸ Oturumu kilitle): grubun kendi maddelerinin ardına eklenir.
        const all = [...groups.values()].flat();
        const extra = group.extra.map(k => all.find(l => l.getUserData("ankamon.menuKey") === k)).filter(l => l && !leaves.includes(l));
        leaves = leaves.concat(extra);
      }
      if (group.mirror) {
        const box = groups.containers && groups.containers[group.mirror];
        const gate = !box && (groups.get(group.id) || []).find(l => l.getUserData("ankamon.consentGate"));
        if (gate) {
          return none ? [] : [gate];   // KVKK onayı yok: düğme alt menü açmaz, onay bölümüne götürür (kullanıcı isteği 2026-12-23)
        }
        const own = box ? box.getChildren().filter(item => item instanceof qx.ui.menu.Button) : [];
        // extra (ör. Ekranı göster): tek cihaz şartlı birincilse çoklu seçimde konmaz.
        const single = group.single !== "primary" || count === 1;
        const all = [...groups.values()].flat();
        const extra = single ? (group.extra || []).map(k => all.find(l => l.getUserData("ankamon.menuKey") === k)).filter(Boolean) : [];
        // Aynı adlı madde (ör. Ekranı göster hem Yönet'te hem Ekran'da) bir kez gösterilir.
        // Çoklu seçimde extra konmadığında aynanın kopyası da konmaz (tek cihaz kuralı korunur).
        const keys = new Set(group.extra || []);
        leaves = extra.concat(own.filter(l => !extra.includes(l) && !keys.has(l.getUserData("ankamon.menuKey"))));
      }
      return none ? leaves.filter(l => (group.noSelection || []).includes(l.getUserData("ankamon.menuKey"))) : leaves;
    },

    __current() {
      const selected = this.__getSelected();
      const devices = this.__targets(selected);
      const anchor = devices.find(b => b.online) || devices[0] || { id: 0, online: false, facts: {}, label: "" };
      return { devices, none: !devices.length, menu: this.__menuFor(anchor, selected.length ? selected : [anchor]) };
    },

    /**
     * İşlemlerin uygulandığı cihazlar. Seçimdeki istemci olmayan varlıklar (passive) yalnız uyandırma ve tek seçimde elle girişli Web
     * terminal içindir (kullanıcı istekleri 2026-12-29; bkz. ui.DeviceOps.selectionTargets): yanlarında istemci varken «tek cihaz»
     * kuralına ve cihaz başına açılan pencerelere sayılmazlar.
     */
    __targets(selected) {
      const managed = selected.filter(b => !b.passive);
      return managed.length ? managed : selected;
    },

    /** Sağdaki sayıları tazeler (getCounts): süzgeç değişince düğmeler ve menüler yeniden kurulmaz. */
    refreshCounts(selected = this.__getSelected()) {
      if (!this.__getCounts) {
        return;
      }
      const counts = this.__getCounts();
      const chosen = selected.total ?? selected.length;   // işaretlilerin tamamı (istemci olmayanlar da)
      const key = JSON.stringify([counts, chosen]);
      if (key !== this.__countsKey) {
        this.__countsKey = key;
        this.__counts = counts;
        this.__selectedCount = chosen;
        this.__showCount();
      }
    },

    /** Seçim ya da seçili cihazların durumu değiştiyse düğmelerin etkinliğini ve sayıyı tazeler. */
    refresh() {
      const selected = this.__getSelected();
      const devices = this.__targets(selected);
      this.refreshCounts(selected);
      const all = this.__getAll ? this.__getAll() : null;
      if (all) {
        const chosen = new Set(devices.map(b => b.id));
        // Çevrim içi = ağda canlı (alive — Akıllı Tahtalar Durum sütunuyla aynı; SSH erişimi ayrı "Yönetilebilir").
        const isOn = b => !!(b.alive ?? b.online);
        // Sayılar listede görünen bütün satırlardan (kullanıcı isteği 2026-11-24: Kod-LAB gibi yalnız pasif üyeli grupta
        // "0 / 0" yazıyordu, grid 12 çevrim içi gösterirken); seçim sayıları yalnız cihazlardan (işlemler onlara uygulanır).
        const listed = this.__getListed ? this.__getListed() : all;
        const online = listed.filter(isOn);
        this.__totals = { on: online.length, off: listed.length - online.length, managed: all.length,
          onSel: all.filter(b => isOn(b) && chosen.has(b.id)).length, offSel: all.filter(b => !isOn(b) && chosen.has(b.id)).length };
      }
      // Yönetilebilirlik de anahtarda (kullanıcı isteği 2026-12-04): SSH girişi düşen/dönen cihazda düğmeler tazelensin.
      // selected.total: çubuğa girmeyen işaretli varlıklar da sayılır (DeviceOps.selectionTargets) — tek seçim isteyen iş ona bağlıdır.
      const key = JSON.stringify([this.__totals, selected.total, selected.map(b => [b.id, b.online, b.alive, b.session_username, b.session_locked, b.screen_locked, b.input_locks,
        b.display_state, b.relay_source, b.relay_is_source, b.manageable, b.ssh_login_failing, b.ssh_slow, b.ssh_auth, b.ssh_identity_changed, (b.foreign_system || {}).text])]);
      if (key === this.__stateKey) {
        return;
      }
      this.__stateKey = key;
      // Seçilenlerin hepsi açık ama yönetilemiyorsa (page.Devices.sshBlocked; menü gövdesi onları kapalı sayar — ui.DeviceOps.sshView)
      // kapalı düğmenin ipucu nedenini söyler (kullanıcı isteği 2026-12-04, vaka b8:27:eb:c3:a5:90).
      const blocked = devices.map(b => ankamon.page.Devices.sshBlocked(b));
      const blockedTip = devices.length && blocked.every(Boolean)
        ? `seçili ${devices.length > 1 ? "cihazların hiçbiri" : "cihaz"} şu an yönetilemiyor (Yönetilebilir: ${[...new Set(blocked)].join(", ")}) — ` +
          "cihaz açık ama Ankamon uzaktan yönetim bağlantısı kuramıyor; bu işler yapılamaz. Nedeni Yönetilebilir hücresinin ipucunda; giriş bilgileri " +
          "Cihaz ayrıntıları ▸ Uzak bağlantı'dan düzeltilir."
        : null;
      const cur = this.__current();
      const groups = cur.menu ? this.__collect(cur.menu) : new Map();
      this.__groups.forEach(group => {
        const w = this.__widgets.get(group.id);
        if (!w) {
          return;
        }
        const leaves = this.__leaves(group, groups, cur.none, devices.length);
        // single: true → düğmenin tamamı tek cihazda; "primary" → menü çoklu seçimde de açılır, birincil yalnız tek cihazda.
        const single = !group.single || group.single === "primary" || devices.length === 1;
        const on = single && leaves.some(l => l.getEnabled());
        const arrowOn = this.__wantsArrow(group, leaves);
        [[w.main, on], [w.arrow, on && arrowOn]].forEach(([b, enabled]) => {
          b.setEnabled(enabled);
          b.setOpacity(enabled ? 1 : ankamon.ui.devices.ActionBar.OFF_OPACITY);
        });
        // Tek maddeli grup (ör. Demirbaş): alt menü yok, ana düğme o maddeyi çalıştırır (kullanıcı isteği 2026-12-13). Alt menüsü
        // cihazın durumuna göre gelip giden grupta (ör. Kullanıcı/oturum: kapalı cihazda tek madde kalır) ▾ kaybolmaz, pasifleşir:
        // yoksa sağındaki düğmeler ötelenip geri geliyordu (kullanıcı isteği 2026-12-26).
        const sole = this.__sole(group, leaves);
        if (arrowOn) {
          this.__arrowed.add(group.id);
        }
        w.arrow.setVisibility(this.__arrowed.has(group.id) ? "visible" : "excluded");
        // Birincil madde zengin ipucu taşıyorsa (userData "ankamon.menuHint", HTML — ör. Ahenk ▸ ETAP kontrol)
        // düğmede de o gösterilir; yoksa (seçim yokken madde de yok) grubun sabit hint'i (HTML, eklenti verir).
        // Düz toolTipText tek satırdır, uzun açıklama sığmaz.
        const primary = group.primary && leaves.find(l => l.getUserData("ankamon.menuKey") === group.primary);
        const rich = (primary && primary.getUserData("ankamon.menuHint")) || group.hint;
        if (group.single === "primary" && devices.length > 1 && !sole) {
          w.main.setToolTip(null);
          w.main.setToolTipText(`${group.label}: seçenekler (${group.primary} yalnız tek cihaz seçiliyken)`);
        } else if (!single) {
          w.main.setToolTip(null);
          w.main.setToolTipText(`${group.label}: yalnız tek cihaz seçiliyken`);
        } else if (!on && blockedTip) {
          w.main.setToolTip(null);
          w.main.setToolTipText(`${group.label}: ${blockedTip}`);
        } else if (rich) {
          w.tip = w.tip || new qx.ui.tooltip.ToolTip().set({ rich: true, maxWidth: 460 });
          w.tip.setLabel(rich);
          w.main.setToolTip(w.tip);
        } else {
          w.main.setToolTip(null);
          w.main.setToolTipText(this.__tip(group, leaves));
        }
      });
      if (cur.menu) {
        this.__dropMenu(cur.menu);
      }
      this.__queueSeparators();
      this.__selectedCount = this.__getCounts ? selected.total ?? selected.length : selected.length;
      this.__showCount();
    },

    __tip(group, leaves) {
      const primary = !group.menuOnly && group.primary && leaves.find(l => l.getUserData("ankamon.menuKey") === group.primary);
      const sole = this.__sole(group, leaves);
      if (sole) {
        return (sole.getUserData("ankamon.consentGate") && sole.getToolTipText()) || sole.getUserData("ankamon.menuKey") || group.label;
      }
      return primary && primary.getEnabled() ? group.primary : `${group.label}: seçenekler`;
    },

    /** Grubun şu anki maddeleriyle ▾ (alt seçenekler) bir işe yarıyor mu. */
    __wantsArrow(group, leaves) {
      const sole = this.__sole(group, leaves);
      return leaves.length > 1 || (leaves.length > 0 && !sole && (!!group.menuOnly || !group.primary));
    },

    /** Grubun tek ve alt menüsüz maddesi (menuOnly ve birincili olmayan gruplarda; KVKK onayı bekleyen Ekran'da hep); yoksa null. */
    __sole(group, leaves) {
      if (leaves.length === 1 && leaves[0].getUserData("ankamon.consentGate")) {
        return leaves[0];
      }
      return !group.menuOnly && !group.primary && leaves.length === 1 && !leaves[0].getMenu() ? leaves[0] : null;
    },

    __pressMain(group, button) {
      const cur = this.__current();
      const groups = cur.menu ? this.__collect(cur.menu) : new Map();
      const leaves = this.__leaves(group, groups, cur.none, cur.devices.length);
      // menuOnly: düğme yalnız alt seçenekleri açar (bkz. GROUPS).
      const primary = !group.menuOnly && group.primary && leaves.find(l => l.getUserData("ankamon.menuKey") === group.primary && l.getEnabled());
      if (primary && !primary.getMenu()) {
        this.__run(primary, cur.devices);
        this.__dropMenu(cur.menu);
        return;
      }
      const sole = this.__sole(group, leaves);
      if (sole && sole.getEnabled()) {
        this.__run(sole, cur.devices);
        this.__dropMenu(cur.menu);
        return;
      }
      this.__show(leaves, cur, button);
    },

    __openMenu(group, button) {
      const cur = this.__current();
      const groups = cur.menu ? this.__collect(cur.menu) : new Map();
      this.__show(this.__leaves(group, groups, cur.none, cur.devices.length), cur, button);
    },

    /** Yaprakları kendi menülerinden alıp düğmenin altında açar; PER_DEVICE maddeleri çoklu seçimde her cihaza uygulanır. */
    __show(leaves, cur, button) {
      if (this.__open) {
        const old = this.__open;
        qx.event.Timer.once(() => this.__dropMenu(old), null, 0);
      }
      const dropdown = new qx.ui.menu.Menu();
      leaves.forEach(leaf => {
        leaf.getLayoutParent().remove(leaf);
        const key = leaf.getUserData("ankamon.menuKey");
        if (cur.devices.length > 1 && this.__perDevice.includes(key)) {
          const each = ankamon.ui.DeviceOps.menuButton(leaf.getUserData("ankamon.menuIcon"), `${key} (${cur.devices.length} cihaz)`,
            () => this.__runEach(key, cur.devices));
          each.setEnabled(leaf.getEnabled());
          each.setUserData("ankamon.menuKey", key);
          dropdown.add(each);
          leaf.destroy();
        } else {
          dropdown.add(leaf);
        }
      });
      if (cur.menu) {
        this.__dropMenu(cur.menu);
      }
      this.__open = dropdown;
      dropdown.setOpener(button);
      dropdown.open();
    },

    /** Birincil işi çalıştırır; tek cihazlık madde çoklu seçimde her cihaz için. */
    __run(leaf, devices) {
      const key = leaf.getUserData("ankamon.menuKey");
      if (devices.length > 1 && this.__perDevice.includes(key)) {
        this.__runEach(key, devices);
      } else {
        leaf.execute();
      }
    },

    async __runEach(key, devices) {
      const Bar = ankamon.ui.devices.ActionBar;
      if (devices.length > Bar.PER_DEVICE_CONFIRM &&
          !await ankamon.ui.Dialog.confirm(`"${qx.bom.String.escape(key)}" <b>${devices.length} cihaz</b> için ayrı ayrı açılsın mı?`, "Aç")) {
        return;
      }
      devices.forEach(device => {
        const menu = this.__menuFor(device, [device]);
        if (!menu) {
          return;
        }
        const leaf = [...this.__collect(menu).values()].flat().find(l => l.getUserData("ankamon.menuKey") === key);
        // Tek cihazda alt menülü madde (Dosya yöneticisi ▸ diskler): alt menünün varsayılan maddesi çalışır.
        const item = leaf && leaf.getMenu() ? leaf.getMenu().getChildren().find(c => c.getUserData("ankamon.defaultItem")) : leaf;
        if (item && item.getEnabled()) {
          item.execute();
        }
        this.__dropMenu(menu);
      });
    },

    /** Menüyü ve alt menülerini kaldırır (aynı olay turunda değil: çalışan işleyici kendi düğmesini yok etmesin). */
    __dropMenu(menu) {
      const destroy = target => {
        if (target.isDisposed()) {
          return;
        }
        target.getChildren().slice().forEach(child => {
          if (child.getMenu && child.getMenu()) {
            destroy(child.getMenu());
          }
          child.destroy();
        });
        target.destroy();
      };
      qx.event.Timer.once(() => destroy(menu), null, 0);
    }
  }
});
