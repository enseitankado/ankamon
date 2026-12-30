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
 * Sağlık ▸ Yardım ▸ Denetim türleri (eski ayrı "Denetimler" sekmesi; kullanıcı isteğiyle Yardım'ın içinde): Ankamon'un
 * cihazlara baktığı BÜTÜN denetimler tek tabloda — hangi yoldan (sürekli izleme / SSH denetimi), hangi kaynaktan, nasıl ve
 * ne sıklıkla bakıldığı, bulgu düzeyi ve anlık taranıp taranamadığı. Metinler uzun: satıra çift tıklayınca hepsi bir
 * pencerede okunur ve yönetici sıklık / bulgu düzeyi / anlık taranır ayarlarını değiştirir (bkz. ui.health.CheckTypeWindow).
 *
 * Sürekli izleme denetimleri anomali kurallarıdır (tür bilgileri backend AnomaliesApi::kinds + eklentilerin
 * anomaly_kinds.json'u, yönetici ayarları uygulanmış; /api/device-health "kinds"). SSH denetiminin başlıkları
 * worker/ankamon/executor/diagnose.py'deki gruplardır (aşağıda SSH_GROUPS — oradaki gruplar değişirse burası da güncellenir).
 * Pil gerilimi ve saat eşitlemesi SSH denetiminde değil, sürekli izlemededir (aynı soruya iki ayrı cevap verilmesin).
 */
qx.Class.define("ankamon.ui.health.Catalog", {
  extend: qx.ui.tabview.Page,

  /** @param page {ankamon.page.Anomalies} */
  construct(page) {
    super("Denetim türleri");
    this.setUserData("key", "catalog");
    this.__page = page;
    this.setLayout(new qx.ui.layout.VBox(8));
    this.setPadding(8);
    this.add(new qx.ui.basic.Label(
      "Ankamon'un cihazlara baktığı bütün denetimler. <b>Log / İzleme</b> yolu (sürekli izleme) cihaza bağlanmaz: cihazın " +
      "gönderdiği loglardan, Ankamon'un cihazdan okuduğu ölçümlerden ya da daha önce toplanmış verilerden kendiliğinden çıkarılır. " +
      "<b>Uzak bağlantı</b> yolu (uzak bağlantı denetimi) cihaza uzaktan yönetim bağlantısıyla girip yalnız okuma yapan komutlarla ölçer (cihazda hiçbir şey değiştirilmez). " +
      "<b>Satıra çift tıklayın</b>: bütün ayrıntı" + (page._can("anomalies.kinds.manage") ? " ve ayarlar (sıklık, bulgu düzeyi, anlık taranır; uzak bağlantıda otomatik denetim aralığı; " +
        "<b>Açık kalan cihaz</b>'da denetlenecek varlıklar)." : ".")
    ).set({ rich: true, wrap: true, allowGrowX: true }));
    this.__columns = [
      { id: "check", label: "Denetim", width: 200 },
      { id: "path", label: "Yol", width: 120 },
      { id: "source", label: "Kaynak", width: 110 },
      { id: "every", label: "Sıklık", width: 150 },
      { id: "level", label: "Bulgu düzeyi", width: 110 },
      { id: "scan", label: "Anlık taranır", width: 100 },
      { id: "how", label: "Nasıl bakılır", width: 360 },
      { id: "what", label: "Ne arar" }
    ];
    this.__table = page._createTable(this.__columns, { prefsKey: "health.catalog.columns" });
    this.__filters = page._addColumnFilters(this.__table, this.__columns, () => this.__apply(),
      { rows: () => (this.__rows || []).map(r => r.cells) });
    this.__table.setToolTipText("Çift tıklayın: bütün ayrıntı" + (page._can("anomalies.kinds.manage") ? " ve ayarlar" : ""));
    this.__table.addListener("cellDbltap", e => {
      const id = this.__table.getTableModel().getValue(0, e.getRow());
      const row = (this.__rows || []).find(x => x.cells[0] === id);
      if (row) {
        // Ayarlar Denetim türleri «Yönetir»iyle (kullanıcı isteği 2026-12-10; önceden yalnız yönetici); varlık erişimi
        // gruplarla sınırlı hesapta değil (ayar bütün tesisi etkiler — sunucunun kinds_editable'ı).
        ankamon.ui.health.CheckTypeWindow.open(row.meta, this.__editable, () => page.refresh());
      }
    });
    this.add(this.__table, { flex: 1 });
    this.__count = new qx.ui.basic.Label("").set({ textColor: "app-muted" });
    this.add(this.__count);
  },

  statics: {
    /**
     * SSH denetiminin başlıkları, olası düzeyleri ve eşikleri (bkz. worker executor/diagnose.py — g = "…" grupları ve
     * evaluate()'teki eşikler, CASE_WARN_C, APT_LISTS_STALE_DAYS, CPU_INFO_PCT). Eşik değişirse burası da güncellenir.
     */
    SSH_GROUPS: [
      ["Donanım kapasitesi", "Dikkat / Bilgi", "RAM ve disk boyutu bütün cihazların ortalamasının %20'den fazla altındaysa Dikkat (kıyas için en az 2 cihazın donanım bilgisi gerekir; okunamazsa Bilgi)."],
      ["Disk sağlığı (SMART)", "Acil / Dikkat / Bilgi", "Acil: diskin kendi sağlık testi geçemedi, okunamayan (bekleyen) sektör, yeniden atanmış sektör ya da düzeltilemeyen hata, eşiği aşan öznitelik, son 7 günde işletim sisteminin bildirdiği disk (G/Ç) hataları; SSD kalan ömrü %10'un altında. Dikkat: SSD kalan ömrü %30'un altında, disk sıcaklığı 60 °C ve üstü, diskin zamanında yanıt vermediği anlar (Windows), cihaza takılan USB bellek / harici diskteki G/Ç hataları (cihazın kendi diski değil; çoğu, bellek güvenle kaldırılmadan çıkarılınca olur). SMART ya da (Windows'ta) olay günlüğü okunamazsa Bilgi."],
      ["İşlemci sıcaklığı", "Acil / Dikkat / Bilgi", "Son 24 saatin sıcaklık ölçümleri (Ankamon'un sürekli topladığı ölçümlerden): ortalama bütün cihazların ortalamasından %20'den fazla yüksekse Dikkat, en yüksek değer 90 °C ve üstüyse Acil; son 7 günde ısı yüzünden işlemcinin yavaşlatılması Dikkat, bilgisayarın aşırı ısınıp kendini kapatması (Windows) Acil. Ölçüm yoksa ya da Windows'ta hız sınırlamasının nedeni belli değilse Bilgi. (Ani yükselmeler ayrıca sürekli izlemede: İşlemci sıcaklığı yüksek.)"],
      ["Soğutma ve kasa", "Acil / Dikkat / Bilgi", "Daha önce dönen işlemci fanı duruyorsa (0 RPM) Acil; kasa içi sıcaklık (şu an ya da son 24 saatte en yüksek) 50 °C ve üstüyse Dikkat. Anakart sensör sürücüsü (Super I/O) yüklü değilse ya da sensör okunamazsa Bilgi."],
      ["Boş disk alanı", "Acil / Dikkat", "Sistem diskinde (Linux'ta kök dosya sistemi, Windows'ta C:) boş alan %5'in altında Acil, %15'in altında Dikkat; Linux'ta dosya sayısı sınırı (inode) %90 ve üstü dolu Dikkat."],
      ["Yazılım güncellemeleri", "Dikkat / Bilgi", "Bekleyen (güvenlik dahil) güncelleme varsa Dikkat. Linux: cihazdaki paket listesi 7 günden eskiyse Bilgi (liste yenilenmez, cihazdaki okunur). Windows: Windows Update kapalıysa ya da Windows sürümü 10'dan eskiyse Dikkat; son arama 14 günden eskiyse ya da Windows 10 kuruluysa (desteği bitti) Bilgi. Windows'un son aramasının sonucu okunur, yeni arama yapılmaz; virüs tanımları sayılmaz."],
      ["Sistem çalışma koşulları", "Acil / Dikkat / Bilgi", "Acil: kök dosya sistemi salt-okunur (Linux), son 7 günde 3 ve üstü mavi ekran (Windows). Dikkat: RAM yaklaşık 4 GB'tan az, 8 GB'tan az RAM'de takas alanı / disk belleği yok, mekanik disk (HDD), son 7 günde bellek yetersizliği, başarısız servisler; Linux'ta yarım kalmış paket kurulumu ve 15 dk yük ortalamasının iş parçacığı sayısını aşması; Windows'ta mavi ekran ve disk denetimi (chkdsk) bekleyen sistem diski. Bilgi: son 15 dk ortalama işlemci kullanımı %80 ve üstü, yeniden başlatma bekliyor, 30 günden uzun süredir açık."]
    ],
    SSH_HOW: "Ankamon cihaz yönetici hesabıyla tek bir uzaktan yönetim bağlantısı açar, yalnız okuma yapan komutlar çalıştırır (Linux cihazda birkaç saniye, Windows cihazda çoğunlukla 10 saniye – 1 dakika)."
  },

  members: {
    __page: null,
    __columns: null,
    __table: null,
    __filters: null,
    __rows: null,
    __count: null,
    __editable: false,

    /** @param health {Map} GET /api/device-health yanıtı (kinds, paths, ssh_every, ssh_interval_days, ssh_interval_default) */
    setData(health) {
      this.__editable = !!health.kinds_editable;
      const P = ankamon.ui.health.Status.PATH;
      const text = ankamon.ui.health.Status.levelText;
      const paths = health.paths || [];
      const rows = [];
      // Yöneticinin değiştirdiği değerlerin yanında "(ayarlı)".
      const mark = (k, field, value) => value + ((k.overridden || []).includes(field) ? " (ayarlı)" : "");
      if (paths.includes("watch")) {
        Object.entries(health.kinds || {}).forEach(([kind, k]) => {
          const origin = k.origin ? ` (${k.origin} eklentisi)` : "";
          // Yapılandırılması gereken tür (Açık kalan cihaz): yapılandırılmadan çalışmaz — adın yanında yazar.
          const unset = k.configurable && !k.configured ? " (yapılandırılmamış)" : "";
          const cells = [kind, k.label + origin + unset, ankamon.ui.health.Status.pathText("watch", k.source || "Log"), k.source || "Log", mark(k, "every_s", k.every || ""),
            mark(k, "level", text(k.level || "warn")), mark(k, "scan", k.scan ? "Evet" : "Hayır"), k.source_detail || "", k.description || ""];
          rows.push({ cells, meta: { type: "watch", kind, k, check: cells[1], path: cells[2], source: cells[3], how: cells[7], what: cells[8] } });
        });
      }
      if (paths.includes("ssh")) {
        const days = health.ssh_interval_days;
        const def = health.ssh_interval_default;
        const every = (health.ssh_every || "Haftada bir + elle") + (days !== def ? " (ayarlı)" : "");
        ankamon.ui.health.Catalog.SSH_GROUPS.forEach(([group, level, what]) => {
          const cells = ["ssh:" + group, group, P.ssh.text, "Uzak bağlantı denetimi", every, level, "Evet", ankamon.ui.health.Catalog.SSH_HOW, what];
          rows.push({ cells, meta: { type: "ssh", group, level, check: group, path: cells[2], source: cells[3], how: cells[7],
            what, days, daysDefault: def } });
        });
      }
      this.__rows = rows;
      this.__apply();
    },

    __apply() {
      if (!this.__rows) {
        return;
      }
      const filters = this.__columns
        .map((column, index) => ({ index: index + 1, text: ((this.__filters[column.id] || { getValue: () => "" }).getValue() || "").toLowerCase().trim() }))
        .filter(f => f.text);
      const shown = this.__rows.filter(({ cells }) => filters.every(f => ankamon.page.Base.filterMatch(cells[f.index], f.text)));
      this.__table.getTableModel().setData(shown.map(r => r.cells));
      this.__count.setValue(`${shown.length} / ${this.__rows.length} denetim türü`);
    }
  }
});
