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
 * «Alt grup oluştur…» (kullanıcı isteği 2026-12-11): bir kök varlık grubunun üyelerinden alt grup kurar — Varlıklar'a gitmeden.
 * Varlık erişimi yalnız bir grupla sınırlı kullanıcı Varlıklar'ın grup görünümüne bağlı kalmadan da kurabilsin diye: sol menüde
 * grup düğümünün sağ menüsünde (grubun bütün üyeleri listelenir) ve grup sayfasında satırın/Ekranlar kutucuğunun sağ menüsünde,
 * araç çubuğunda Varlık düğmesinde (seçili satırlar işaretli gelir) durur. Varlıklar ▸ Grup ▾ ▸ «İşaretlilerden alt grup oluştur…»
 * aynı ucu kullanır (POST /network/groups {parent_id}).
 * Yetki: network.manage (Varlıklar: Yönetir) ve grupta Değiştirme — kısıtlı kullanıcı alt grupta kendisine Değiştirme yetkisi alır
 * (NetDeviceGroupsApi::createDeviceGroup, göç 103). Yalnız bir alt düzey (göç 095); varlıklar üst grupta da kalır.
 */
qx.Class.define("ankamon.ui.network.SubgroupCreateWindow", {
  type: "static",

  statics: {
    /** Menü etiketi = araç çubuğu anahtarı (ui.devices.ActionBar ITEMS). */
    LABEL: "Alt grup oluştur…",

    /** Son okunan grup listesi (ui.network.Ops.GROUPS_CHANGED): madde üst grubu ve yetkiyi beklemeden bilsin. */
    __groups: null,

    /** @return {Boolean} kullanıcının yetki atomu var mı (grup düzeyindeki yetkiyi sunucu ayrıca denetler) */
    allowed(user) {
      return !!user && (!!user.is_admin || (user.features || []).includes("network.manage"));
    },

    /** @return {String|null} madde neden kapalı; açıksa null (grup bilinmiyorsa da null — sunucu denetler) */
    blockedReason(group) {
      if (!group) {
        return null;
      }
      if (group.parent_id) {
        return "Bu zaten bir alt grup: alt grubun altına grup açılamaz (yalnız bir alt düzey).";
      }
      if (group.can_modify === false) {
        return "Bu grupta «Değiştirme» yetkiniz yok. Alt grubu, grupta Değiştirme yetkisi olan kullanıcı kurar " +
          "(Kullanıcılar ▸ varlık grubu yetkileri).";
      }
      return null;
    },

    /**
     * Sol menüdeki grup düğümünün sağ menü maddesi (grubun bütün üyeleri listelenir); yetki atomu yoksa null.
     * @param group {Map} GET /network/groups satırı
     */
    nodeButton(group, user) {
      if (!this.allowed(user)) {
        return null;
      }
      const button = new qx.ui.menu.Button(this.LABEL);
      this.__explain(button, group, `«${group.name}» grubunun üyelerinden seçtiklerinizle bu grubun altında alt grup kurar. ` +
        "Alt grup sol menüde bu grubun altında görünür; varlıklar bu grupta da kalır.");
      button.addListener("execute", () => this.open(group.id));
      return button;
    },

    /**
     * Grup sayfasının (page.Devices) satır/kutucuk sağ menüsü maddesi: seçili satırlar işaretli gelir. Grup görünümü değilse, yetki
     * ya da satır yoksa null.
     * @param groupId {Integer} sayfanın varlık grubu (0: grupsuz)
     * @param rows {Array} seçili satırlar (cihaz/pasif satırları; varlık kimlikleri group_assets'te)
     */
    menuButton(groupId, rows, user) {
      if (!groupId || !rows.length || !this.allowed(user)) {
        return null;
      }
      const ids = ankamon.ui.network.GroupMemberRemoval.assetIds(rows);
      const label = this.LABEL + (rows.length > 1 ? ` (${rows.length} cihaz)` : "");
      const button = ankamon.ui.DeviceOps.menuButton("⊕", label, () => this.open(groupId, ids));
      const group = (this.__groups || []).find(g => g.id === groupId);
      this.__explain(button, group, "Seçili varlıklarla bu grubun altında alt grup kurar (pencerede başka üyeler de işaretlenebilir). " +
        "Varlıklar bu grupta da kalır.");
      return button;
    },

    __explain(button, group, tip) {
      const reason = this.blockedReason(group);
      button.setEnabled(!reason);
      button.setShowToolTipWhenDisabled(true);
      button.setToolTipText(reason || tip);
    },

    /**
     * Pencereyi açar: grup ve üyeleri o anki haliyle okunur.
     * @param groupId {Integer} üst (kök) grup
     * @param preselect {Array?} işaretli gelecek varlık kimlikleri (net_devices.id)
     */
    async open(groupId, preselect = []) {
      const Dialog = ankamon.ui.Dialog;
      let group;
      let assets;
      try {
        const [groupData, deviceData] = await Promise.all([
          ankamon.io.Api.get("/network/groups"),
          ankamon.io.Api.get("/network/devices", { network: 0 })
        ]);
        this.__groups = groupData.groups || [];
        group = this.__groups.find(g => g.id === groupId);
        const byId = new Map((deviceData.devices || []).map(d => [d.id, d]));
        assets = group ? group.members.map(id => byId.get(id)).filter(Boolean) : [];
      } catch (e) {
        Dialog.error(e);
        return;
      }
      if (!group) {
        Dialog.alert("Bu varlık grubu artık yok (başka bir oturumda silinmiş olabilir).", this.LABEL);
        return;
      }
      const reason = this.blockedReason(group);
      if (reason) {
        Dialog.alert(reason, this.LABEL);
        return;
      }
      if (!assets.length) {
        Dialog.alert(`<b>${qx.bom.String.escape(group.name)}</b> grubunda alt gruba alınabilecek varlık yok.`, this.LABEL);
        return;
      }
      this.__show(group, assets, new Set(preselect));
    },

    __show(group, assets, preselect) {
      const esc = qx.bom.String.escape;
      const Ops = ankamon.ui.network.Ops;
      const win = ankamon.ui.Dialog.window(`${this.LABEL.replace("…", "")} — ${group.name}`, 520);
      win.add(new qx.ui.basic.Label(`<b>${esc(group.name)}</b> grubunun altında, aşağıda işaretlediğiniz varlıklardan alt grup ` +
        "kurulur. Varlıklar bu grupta da kalır; alt grubun altına grup açılamaz.").set({ rich: true, wrap: true }));
      const name = new qx.ui.form.TextField("").set({ placeholder: "Alt grup adı" });
      win.add(name);

      const tools = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" }));
      const filter = new qx.ui.form.TextField("").set({ placeholder: "Süz…" });
      const checkShown = new qx.ui.form.Button("Görünenleri işaretle");
      const clear = new qx.ui.form.Button("İşaretleri kaldır");
      tools.add(filter, { flex: 1 });
      tools.add(checkShown);
      tools.add(clear);
      win.add(tools);

      const list = new qx.ui.container.Composite(new qx.ui.layout.VBox(2));
      const scroll = new qx.ui.container.Scroll(list).set({ height: 300, minHeight: 120 });
      win.add(scroll, { flex: 1 });
      const count = new qx.ui.basic.Label("").set({ rich: true });
      win.add(count);

      const sorted = assets.slice().sort((a, b) => String(Ops.deviceName(a) || "").localeCompare(String(Ops.deviceName(b) || ""), "tr"));
      const boxes = sorted.map(asset => {
        const extra = [asset.ip, asset.device_type].filter(Boolean).map(v => esc(String(v))).join(" · ");
        const dot = `<span style="color:${asset.online ? "#1e8e3e" : "#9aa0a6"}" title="${asset.online ? "Çevrim içi" : "Çevrim dışı"}">●</span>`;
        const box = new qx.ui.form.CheckBox(`${dot} ${esc(String(Ops.deviceName(asset) || "#" + asset.id))}` +
          (extra ? ` <span style="opacity:.65">${extra}</span>` : ""));
        box.getChildControl("label").setRich(true);
        box.setUserData("asset", asset);
        box.setUserData("text", [Ops.deviceName(asset), asset.ip, asset.mac, asset.hostname, asset.device_type]
          .filter(Boolean).join(" ").toLocaleLowerCase("tr"));
        box.setValue(preselect.has(asset.id));
        box.addListener("changeValue", () => update());
        list.add(box);
        return box;
      });
      const checked = () => boxes.filter(b => b.getValue()).map(b => b.getUserData("asset"));
      const update = () => {
        count.setValue(`<b>${checked().length}</b> / ${boxes.length} varlık işaretli`);
      };
      filter.addListener("input", () => {
        const q = (filter.getValue() || "").trim().toLocaleLowerCase("tr");
        boxes.forEach(b => b.setVisibility(!q || b.getUserData("text").includes(q) ? "visible" : "excluded"));
      });
      checkShown.addListener("execute", () => boxes.forEach(b => {
        if (b.isVisible()) {
          b.setValue(true);
        }
      }));
      clear.addListener("execute", () => boxes.forEach(b => b.setValue(false)));
      update();

      const cancel = new qx.ui.form.Button("Vazgeç");
      const ok = new qx.ui.form.Button("Oluştur");
      let busy = false;
      const accept = async () => {
        const value = (name.getValue() || "").trim();
        if (!value) {
          name.focus();
          return;
        }
        const members = checked();
        if (!members.length) {
          ankamon.ui.Dialog.alert("Alt gruba girecek en az bir varlık işaretleyin.", this.LABEL);
          return;
        }
        if (busy) {
          return;
        }
        busy = true;
        ok.setEnabled(false);
        try {
          const res = await ankamon.io.Api.post("/network/groups", { name: value, ids: members.map(a => a.id), parent_id: group.id });
          win.close();
          await this.__afterCreate(res.id);
        } catch (e) {
          ankamon.ui.Dialog.error(e);
        } finally {
          busy = false;
          ok.setEnabled(true);
        }
      };
      cancel.addListener("execute", () => win.close());
      ok.addListener("execute", accept);
      name.addListener("keypress", e => {
        if (e.getKeyIdentifier() === "Enter") {
          accept();
        }
      });
      ankamon.ui.Dialog.buttons(win, [cancel, ok]);
      // open()'dan önce: "appear" open() içinde eşzamanlı tetiklenir (bkz. page.Network __askGroupName).
      win.addListenerOnce("appear", () => name.focus());
      win.open();
    },

    /** Sol menü yeni alt grupla beklemeden eşitlenir ve alt grubun sayfası açılır (sayaçla eşitlenmeyi beklemez). */
    async __afterCreate(id) {
      try {
        const groups = (await ankamon.io.Api.get("/network/groups")).groups || [];
        qx.event.message.Bus.dispatchByName(ankamon.ui.network.Ops.GROUPS_CHANGED, { groups });
        qx.event.message.Bus.dispatchByName(ankamon.ui.Shell.OPEN_PAGE, { page: "devices", group: id });
      } catch (e) {
        // Grup kuruldu; sol menü sunucu sayacıyla (göç 083) kendiliğinden eşitlenir.
      }
    }
  },

  defer(statics) {
    qx.event.message.Bus.subscribe(ankamon.ui.network.Ops.GROUPS_CHANGED, msg => {
      statics.__groups = (msg.getData() || {}).groups || null;
    });
  }
});
