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
 * Kullanıcı düzenleme penceresindeki "Varlık erişimi" bölümü (varlık grubu yetkileri, göç 066 — bkz.
 * backend Core\AssetGroupScope): "Tüm varlıklar" ya da "Yalnız yetki verilen varlık grupları"; ikincisinde her
 * varlık grubu için Yok / Okuma / Yönetme / Değiştirme seçilir. Kısıtlı kullanıcı yetki verilmemiş grupların
 * varlıklarını ve onlara bağlı hiçbir veriyi (log, ölçüm, anomali, görev, oturum, ekran…) göremez.
 */
qx.Class.define("ankamon.ui.users.AssetGroupAccess", {
  extend: qx.ui.container.Composite,

  statics: {
    LEVELS: [
      [0, "Yok"],
      [1, "Okuma"],
      [2, "Yönetme"],
      [3, "Değiştirme"]
    ],
    LEVEL_HINT: "<b>Okuma</b>: varlıkları, loglarını, ölçümlerini, anomalilerini, raporlarını görür; ekranı yalnız izler.<br>" +
      "<b>Yönetme</b>: Okuma + komut/hazır komut çalıştırma, ekrana müdahale, terminal, dosya yöneticisi, kilit, güç, sohbet.<br>" +
      "<b>Değiştirme</b>: Yönetme + varlık kaydını düzenleme/silme ve grup üyeliğini değiştirme.",

    /** Kullanıcılar grid'i için kısa özet: "Tümü" | "Kod-LAB: Yönetme, …" | "Hiçbir grup". */
    summary(user, groupNames) {
      if (user.is_admin || user.asset_scope !== "groups") {
        return "Tüm varlıklar";
      }
      const grants = user.asset_grants || [];
      if (!grants.length) {
        return "Hiçbir grup (erişim yok)";
      }
      const name = new Map(this.LEVELS);
      return grants.map(g => `${groupNames.get(g.group_id) || "#" + g.group_id}: ${name.get(g.level)}`).join(", ");
    }
  },

  /**
   * @param user {Map} {asset_scope, asset_grants}
   * @param groups {Array} GET /network/groups satırları ({id, name, members})
   * @param limits {Map?} yönetici olmayan ekleyicinin sınırı (GET /users limits — kullanıcı isteği 2026-12-07, users.create):
   *   grants null değilse ekleyici grup kısıtlıdır — "Tüm varlıklar" kapalı, yalnız kendi grupları ve en çok kendi düzeyi seçilir
   */
  construct(user, groups, limits) {
    this.base(arguments, new qx.ui.layout.VBox(4));
    const grants = new Map((user.asset_grants || []).map(g => [g.group_id, g.level]));
    const cap = limits && limits.grants ? new Map(Object.entries(limits.grants).map(([id, level]) => [Number(id), level])) : null;
    // Alt gruplar «Üst / Alt» adıyla, üstlerinin hemen ardında (göç 095; yetki kalıtılmaz — her alt gruba ayrı düzey verilir).
    const Ops = ankamon.ui.network.Ops;
    const all = groups;
    groups = Ops.sortGroups(groups);
    if (cap) {
      groups = groups.filter(g => cap.has(g.id));
    }

    const head = new qx.ui.container.Composite(new qx.ui.layout.HBox(12).set({ alignY: "middle" }));
    head.add(new qx.ui.basic.Label("Varlık erişimi").set({ font: "bold" }));
    this.__all = new qx.ui.form.RadioButton("Tüm varlıklar");
    this.__scoped = new qx.ui.form.RadioButton("Yalnız yetki verilen varlık grupları");
    this.__scoped.set({
      toolTipText: "Kullanıcı, aşağıda yetki verilmemiş grupların varlıklarına ve onlara bağlı hiçbir veriye (log, ölçüm, " +
        "anomali, görev, oturum, ekran görüntüsü, eklenti verisi…) erişemez; bu verilerin işlendiği ekranlarda da görmez. " +
        "Bir varlığın birden çok grubu varsa en yüksek düzey geçerlidir. Gruba sonradan eklenen varlık kendiliğinden kapsanır."
    });
    const radio = new qx.ui.form.RadioGroup(this.__all, this.__scoped);
    radio.setSelection([user.asset_scope === "groups" || cap ? this.__scoped : this.__all]);
    if (cap) {
      this.__all.set({ enabled: false, toolTipText: "Sizin varlık erişiminiz gruplarla sınırlı: yeni kullanıcıya da yalnız kendi " +
        "gruplarınızdan, en çok kendi düzeyinizde erişim verebilirsiniz." });
    }
    head.add(this.__all);
    head.add(this.__scoped);
    const help = new qx.ui.basic.Label("ⓘ").set({ rich: true, toolTipText: this.self(arguments).LEVEL_HINT, cursor: "help" });
    head.add(help);
    this.add(head);

    // Grup başına düzey: iki sütunlu sade ızgara (az sayıda grup beklenir; çoksa kaydırılır).
    const grid = new qx.ui.container.Composite(new qx.ui.layout.Grid(10, 3).setColumnFlex(0, 1));
    this.__boxes = [];
    groups.forEach((g, i) => {
      const count = (g.members || []).length;
      grid.add(new qx.ui.basic.Label(`${qx.bom.String.escape(Ops.groupLabel(g, all))} <span style="opacity:.6">(${count} varlık)</span>`).set({ rich: true }),
        { row: i, column: 0 });
      const box = new qx.ui.form.SelectBox().set({ width: 130 });
      this.self(arguments).LEVELS.filter(([level]) => !cap || level <= cap.get(g.id)).forEach(([level, label]) => {
        const item = new qx.ui.form.ListItem(label);
        item.setModel(level);
        box.add(item);
        if ((grants.get(g.id) || 0) === level) {
          box.setSelection([item]);
        }
      });
      box.setToolTipText(this.self(arguments).LEVEL_HINT);
      grid.add(box, { row: i, column: 1 });
      this.__boxes.push([g.id, box]);
    });
    if (!groups.length) {
      grid.add(new qx.ui.basic.Label("Henüz varlık grubu yok (Ağ ▸ Varlıklar'da grup kurun).").set({ textColor: "text-disabled" }),
        { row: 0, column: 0 });
    }
    // Kullanıcı penceresinde yetki listesi esnek (flex) olduğundan bölüm sıkıştırılmasın: satır sayısına göre sabit
    // yükseklik (en çok ~5 grup görünür, fazlası kaydırılır).
    const rowsHeight = Math.max(1, groups.length) * 32 + 4;
    this.__scroll = new qx.ui.container.Scroll(grid).set({ height: Math.min(164, rowsHeight), minHeight: Math.min(164, rowsHeight) });
    this.add(this.__scroll);
    const sync = () => this.__scroll.setEnabled(this.__scoped.getValue());
    radio.addListener("changeSelection", sync);
    sync();
  },

  members: {
    __all: null,
    __scoped: null,
    __boxes: null,
    __scroll: null,

    /** PATCH /users gövdesine eklenecek alanlar. */
    getValues() {
      return {
        asset_scope: this.__scoped.getValue() ? "groups" : "all",
        asset_grants: this.__boxes
          .map(([groupId, box]) => ({ group_id: groupId, level: box.getSelection()[0].getModel() }))
          .filter(g => g.level > 0)
      };
    }
  }
});
