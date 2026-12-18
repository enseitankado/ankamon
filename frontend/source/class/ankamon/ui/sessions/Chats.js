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
 * Oturumlar sayfasının "Sohbet geçmişi" sekmesi: sağ menü "Sohbet"te yazışılan bütün iletiler (bkz. worker screen/chat.py),
 * en yeni üstte; sunucuda sayfalı (ui.table.ServerGrid), sütunlar süzülebilir. Kayıtlar Disk kullanımı ▸ Sohbet geçmişi'nden silinir.
 */
qx.Class.define("ankamon.ui.sessions.Chats", {
  extend: qx.ui.tabview.Page,

  /** @param page {ankamon.page.Sessions} tablo yardımcıları için */
  construct(page) {
    super("Sohbet geçmişi");
    this.setUserData("key", "chat");
    this.setLayout(new qx.ui.layout.VBox(8));
    this.setPadding(8);

    const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
    const refresh = new qx.ui.form.Button("Yenile");
    refresh.addListener("execute", () => this.__grid.load());
    bar.add(refresh);
    this.add(bar);

    this.__columns = [
      { id: "time", label: "Zaman", width: 150 },
      { id: "device", label: "Bilgisayar", width: 190, choices: true },
      { id: "session", label: "Oturum", width: 130, choices: true },
      { id: "direction", label: "Yön", width: 90, choices: true },
      { id: "author", label: "Yazan", width: 130, choices: true },
      { id: "body", label: "İleti" }
    ];
    this.__table = page._createTable(this.__columns, { prefsKey: "chat-history.columns" });
    this.__grid = new ankamon.ui.table.ServerGrid({
      page, owner: this, table: this.__table, columns: this.__columns, url: "/chat/messages",
      sort: { id: "time", asc: false }, noun: "ileti",
      params: () => (this.__groupDevices ? { device_ids: [...this.__groupDevices].join(",") || "0" } : {}),
      cells: m => [
        m.id, ankamon.util.Format.dateTime(m.sent_at * 1000), m.device_name, m.session_username || "",
        m.direction === "out" ? "Ankamon → cihaz" : "Cihaz → Ankamon", m.author, m.body
      ]
    });
    this.add(this.__table, { flex: 1 });
    this.add(this.__grid.pager);
  },

  members: {
    __columns: null,
    __table: null,
    __grid: null,

    /** Sol menüde grubun altından açıldıysa o grubun cihaz kayıtları (Set); null: bütün cihazlar (bkz. page.Sessions setGroup). */
    __groupDevices: null,

    /** Grup değişince süzgeçler grup başına ayrılır (bkz. page.Sessions setGroup, Base.scopeFilters). */
    scopeFilters(scope) {
      ankamon.page.Base.scopeFilters(this.__grid.getFields(), scope);
    },

    setGroupDevices(set) {
      this.__groupDevices = set;
      this.__grid.reset();
    }
  }
});
