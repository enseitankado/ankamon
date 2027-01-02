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
 * Yönet ▸ BIOS/Setup (kullanıcı isteği 2027-01-02): uzaktan değiştirilebilen BIOS ayarlarının tek alt menüsü. Maddeler, anakartı tanıyan
 * eklentilerden gelir (Extensions.addBiosProvider); çekirdek hiçbirini adıyla bilmez. Önceden her eklenti kendi «BIOS/UEFI Setup» maddesini
 * ekliyordu, aynı cihazda biri «desteklenmiyor» diyen iki madde görünüyordu.
 *  - Araç çubuğundaki Yönet düğmesi sağ menünün Yönet grubunu yansıttığı için ikisinde de, ayrıca Varlıklar'ın satır menüsünde görünür.
 *  - Seçimdeki cihazların hiçbiri tanınmıyorsa madde kapalı durur, «(desteklenmiyor)» yazar ve nedenini söyler.
 *  - Seçimde ayrı eklentilerin tanıdığı cihazlar varsa maddeler donanım adıyla ayrılır.
 *  - Sonuç ham çıktı yerine BiosSetupResultWindow'da görünür.
 */
qx.Class.define("ankamon.ui.devices.BiosSetupMenu", {
  type: "static",

  statics: {
    LABEL: "BIOS/Setup",
    __providers: [],

    /** Extensions.addBiosProvider'ın gövdesi: ilk kayıtta menü maddesi de kaydolur. */
    register(spec) {
      if (!this.__providers.length) {
        // platforms "*": tanınmayan cihazda da görünsün, nedenini kendisi söylesin.
        ankamon.ext.Extensions.addDeviceMenu({ parent: "Yönet", parentOnly: true, platforms: "*", readOnly: false, assetMenu: true,
          build: (device, devices, user) => this.menuItem(devices, user) });
      }
      this.__providers.push(spec);
    },

    /** @return {Map|null} {provider, model}: cihazın anakartını tanıyan eklenti ve tanıdığı model */
    find(device) {
      for (const provider of this.__providers) {
        const model = provider.modelOf(device);
        if (model) {
          return { provider, model };
        }
      }
      return null;
    },

    /** @return {Boolean} kullanıcı hazır komut çalıştırabilir mi */
    allowed(user) {
      return !!user && (user.is_admin || (user.features || []).includes("actions"));
    },

    /** @return {qx.ui.menu.Button|null} yetki yoksa null */
    menuItem(devices, user) {
      if (!this.allowed(user) || !devices.length) {
        return null;
      }
      const groups = new Map();       // eklenti → tanıdığı cihazlar
      devices.forEach(d => {
        const hit = this.find(d);
        if (hit) {
          groups.set(hit.provider, (groups.get(hit.provider) || []).concat([{ device: d, model: hit.model }]));
        }
      });
      if (!groups.size) {
        const item = this.__button(`${this.LABEL} (desteklenmiyor)`);
        item.setUserData("ankamon.menuKey", this.LABEL);
        const why = this.__providers.map(p => p.reason(devices[0])).find(Boolean) || "Bu cihazda BIOS ayarları uzaktan değiştirilemiyor.";
        return this.__disable(item, `${why} Desteklenenler: ${this.__providers.flatMap(p => p.supported()).join(", ")}.`);
      }
      const menu = new qx.ui.menu.Menu();
      if (groups.size === 1) {
        const [[provider, known]] = groups;
        this.__fill(menu, provider, known, devices.length, user);
      } else {
        groups.forEach((known, provider) => {
          const sub = new qx.ui.menu.Menu();
          this.__fill(sub, provider, known, devices.length, user);
          menu.add(this.__button(`${[...new Set(known.map(k => k.model.name))].join(", ")} (${known.length} cihaz)`, null, sub));
        });
      }
      return this.__button(this.LABEL, null, menu);
    },

    __fill(menu, provider, known, total, user) {
      provider.items.forEach(entry => {
        if (!entry) {
          menu.add(new qx.ui.menu.Separator());
          return;
        }
        const [action, label, feature] = entry;
        const fit = known.filter(k => k.model.has.includes(feature)).map(k => k.device);
        const item = this.__button(label + (!fit.length ? " (desteklenmiyor)" : total > 1 ? ` (${fit.length} cihaz)` : ""),
          () => this.run(action, fit, user));
        if (!fit.length) {
          item.setUserData("ankamon.menuKey", label);
          this.__disable(item, `Bu ayar ${known[0].model.name} anakartta henüz desteklenmiyor.`);
        } else if (fit.length < total) {
          item.setToolTipText(`Seçili ${total} cihazın ${fit.length} tanesinde uygulanır; ötekilerin anakartı bu ayarı desteklemiyor.`);
        }
        menu.add(item);
      });
    },

    __button(label, handler, submenu) {
      return ankamon.ui.DeviceOps.menuButton(ankamon.ui.Shell.ICON.system, label, handler, submenu);
    },

    __disable(item, text) {
      item.set({ enabled: false, toolTipText: text, showToolTipWhenDisabled: true });
      return item;
    },

    /**
     * BIOS hazır komutunu çalıştırır: parametre penceresi ya da onay, sonra sade sonuç penceresi.
     * @param id {String} actions/<id>
     * @param devices {Array} hedef cihazlar
     * @param preset {Map?} DeviceOps.runReadyAction preset'i; verilirse pencere açılmaz ve onay sorulmaz (seçim çağıranda yapıldı)
     */
    async run(id, devices, user, preset = null) {
      let action;
      try {
        action = ((await ankamon.io.Api.get("/actions")).actions || []).find(a => a.id === id);
      } catch (e) {
        ankamon.ui.Dialog.error(e);
        return;
      }
      if (!action) {
        ankamon.ui.Dialog.alert("Bu hazır komut şu an kullanılamıyor (yetkiniz yok ya da eklenti güncel değil).");
        return;
      }
      const hit = devices.length ? this.find(devices[0]) : null;
      if (hit && hit.provider.narrow) {
        action = hit.provider.narrow(action, devices);
      }
      if (preset) {
        action = Object.assign({}, action, { confirm: false });
      }
      const title = action.title + (preset && preset.label ? ` (${preset.label})` : "");
      await ankamon.ui.DeviceOps.runReadyAction(action, devices, user, preset, job => ankamon.ui.devices.BiosSetupResultWindow.show(job, title));
    }
  }
});
