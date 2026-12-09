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
 * Varlık grubunun otomatik üyelik kuralları (kullanıcı isteği 2026-12-09; sunucu: NetDeviceGroupsApi::autoRules, göç 092).
 *
 * Grup oluştur penceresinde işaretlilerin hepsi aynı türdense (ör. hepsi «Akıllı tahta») iki onay kutusu sunulur:
 *   - Markaya göre: işaretlilerin markalarından (Marka (MAC), bir ya da birkaç) her varlık gruba eklenir; türe bakılmaz
 *     (yalnız türü Varlıklar'da elle grubun türünden başka seçilmiş varlık eklenmez — elle seçilen tür otomatik kuralları ezer).
 *   - Türe göre: türü grubun türü olan varlık eklenir. Marka da seçiliyse hem marka hem tür aranır; yalnız tür seçiliyse markaya
 *     bakılmaz. Bir varlığın türü Varlıklar'da grubun türüne çevrilince o an gruba girer, otomatik eklenmiş üyenin türü
 *     değişince çıkar.
 * İşaretliler karışık türdeyse ama hepsi tek markadansa yalnız «markaya göre» sunulur (eski tek marka kuralı). Gruptan elle
 * çıkarılan varlık hiçbir kuralla bir daha otomatik eklenmez. Grup ▾ ▸ Otomatik üyelik… aynı kutuları var olan grup için açar.
 *
 * Kural nesnesi: {vendors: [marka…] | null, type_rule: Boolean} ya da null (kapalı). Varlık nesneleri Varlıklar'ın satırları
 * (device_type = Varlıklar'daki tür: elle seçilen, yoksa otomatik; device_type_manual = elle seçilen; vendor; mac).
 */
qx.Class.define("ankamon.ui.network.GroupAutoRules", {
  type: "static",

  statics: {
    /** Marka listesinde gösterilen en çok ad; fazlası «ve N marka daha» (tam liste ipucunda). */
    VENDORS_SHOWN: 3,

    /** Varlıkların yarıdan çoğunun türü; yoksa null (sunucuda ankamon_group_majority_type). */
    majorityType(devices) {
      const counts = new Map();
      devices.forEach(d => {
        const t = (d && d.device_type) || "";
        counts.set(t, (counts.get(t) || 0) + 1);
      });
      return [...counts].find(([t, n]) => t && n * 2 > devices.length)?.[0] || null;
    },

    /** Varlıkların hepsinin türü aynıysa o tür; boş ya da karışıksa null. */
    commonType(devices) {
      const types = [...new Set(devices.map(d => (d && d.device_type) || ""))];
      return types.length === 1 && types[0] ? types[0] : null;
    },

    /** Varlıkların boş olmayan markaları (Marka (MAC)), alfabetik. */
    vendorsOf(devices) {
      return [...new Set(devices.map(d => (d && d.vendor) || "").filter(Boolean))].sort((a, b) => a.localeCompare(b, "tr"));
    },

    /** Kural açık mı (en az biri). */
    active(rules) {
      return !!rules && (!!(rules.vendors && rules.vendors.length) || !!rules.type_rule);
    },

    /** Grubun şu anki kuralı (GET /network/groups satırı) ya da null. */
    ofGroup(group) {
      const rules = group ? { vendors: group.auto_vendors || null, type_rule: !!group.auto_type_rule } : null;
      return this.active(rules) ? rules : null;
    },

    /**
     * Varlık bu kurallara uyuyor mu (dışlama ayrıca; sunucuda ankamon_group_auto_match). groupType: grubun türü (türe göre
     * kuralda aranan; yalnız markaya göre kuralda elle seçilmiş farklı türü dışarıda bırakan).
     */
    matches(d, rules, groupType) {
      if (!d || !d.mac || !this.active(rules)) {
        return false;
      }
      if (rules.vendors && rules.vendors.length && !rules.vendors.includes(d.vendor || "")) {
        return false;
      }
      if (rules.type_rule) {
        return !!groupType && (d.device_type || "") === groupType;
      }
      const manual = d.device_type_manual || "";
      return !groupType || !manual || manual === groupType;
    },

    /** «A», «A ve B», «A, B ve 3 marka daha» (HTML kaçışlı). */
    vendorsHtml(vendors) {
      const esc = qx.bom.String.escape;
      const shown = vendors.slice(0, this.VENDORS_SHOWN).map(v => `<b>${esc(v)}</b>`);
      const rest = vendors.length - shown.length;
      if (rest > 0) {
        return shown.join(", ") + ` ve ${rest} marka daha`;
      }
      return shown.length > 1 ? shown.slice(0, -1).join(", ") + " ve " + shown[shown.length - 1] : shown[0] || "";
    },

    /**
     * Kuralın ne yaptığını anlatan HTML (Grup oluştur ve Otomatik üyelik pencerelerinde kutular değiştikçe yenilenir).
     * @param rules {Map|null} kural
     * @param groupType {String|null} grubun türü
     * @param count {Integer|null} şu an eklenecek varlık sayısı (null: gösterme)
     * @param existing {Boolean} var olan grup («en çok»: daha önce elle çıkarılanlar sayılmadı)
     */
    describe(rules, groupType, count, existing) {
      const esc = qx.bom.String.escape;
      if (!this.active(rules)) {
        return existing
          ? "Otomatik üyelik kapalı: grup yalnız elle eklenen varlıklardan oluşur; daha önce otomatik eklenenler grupta kalır."
          : "Otomatik üyelik kapalı: grup yalnız işaretli varlıklardan oluşur; sonradan bulunan varlıklar kendiliğinden eklenmez.";
      }
      const type = groupType ? `«${esc(groupType)}»` : "";
      const vendors = rules.vendors && rules.vendors.length ? this.vendorsHtml(rules.vendors) : "";
      let text;
      if (vendors && !rules.type_rule) {
        text = `<b>Yalnız markaya göre:</b> ${vendors} markalı her varlık — yönetilebilir olsun olmasın, türüne bakılmadan — ` +
          "gruba eklenir; ağda yeni bulunanlar da bulundukları an girer." +
          (type ? ` Yalnız türü Varlıklar'da elle ${type} dışında bir şey seçilmiş varlık eklenmez (elle seçilen tür otomatik ` +
            "kuralları ezer)." : "");
      } else if (vendors) {
        text = `<b>Marka ve tür birlikte:</b> hem ${vendors} markalı hem türü ${type} olan her varlık eklenir. Bu markadan bir ` +
          `varlığın türünü Varlıklar'da ${type} yaparsanız o an gruba girer; otomatik eklenmiş bir varlığın türü başka bir şeye ` +
          "çevrilirse gruptan çıkar.";
      } else {
        text = `<b>Yalnız türe göre:</b> markasına bakılmadan türü ${type} olan her varlık eklenir. Bir varlığın türünü ` +
          `Varlıklar'da ${type} yaparsanız o an gruba girer; otomatik eklenmiş bir varlığın türü başka bir şeye çevrilirse ` +
          "gruptan çıkar.";
      }
      if (count !== null && count !== undefined) {
        text += existing ? ` Şu an gruba girecek en çok <b>${count}</b> varlık var.` : ` Şu an <b>${count}</b> varlık daha eklenecek.`;
      }
      return text + " Gruptan elle çıkardığınız bir varlık hiçbir durumda bir daha otomatik eklenmez.";
    },

    /** Grup notu ve menü için kısa özet (HTML): «Vestel markalı ve «Akıllı tahta» türündeki» … ya da "" (kapalı). */
    summaryHtml(group) {
      const rules = this.ofGroup(group);
      if (!rules) {
        return "";
      }
      const esc = qx.bom.String.escape;
      const type = group.auto_type ? `«${esc(group.auto_type)}» türündeki` : "";
      const vendors = rules.vendors ? this.vendorsHtml(rules.vendors) + " markalı" : "";
      const what = rules.type_rule ? [vendors, type].filter(Boolean).join(" ve ") : vendors;
      return `${what} her varlık bulunduğu an gruba eklenir` + (!rules.type_rule && group.auto_type
        ? ` (türü Varlıklar'da elle «${esc(group.auto_type)}» dışında bir şey seçilmiş olanlar hariç)` : "");
    },

    /** Menü maddesi için kuralın kısa adı: «marka», «tür», «marka + tür» ya da "". */
    shortName(group) {
      const rules = this.ofGroup(group);
      return !rules ? "" : [rules.vendors ? "marka" : "", rules.type_rule ? "tür" : ""].filter(Boolean).join(" + ");
    },

    /**
     * Kural kutularını container'a ekler. opts:
     *   members {Array} grubun (ya da kurulacak grubun) varlıkları — marka ve tür bunlardan
     *   all {Iterable} Varlıklar'ın bütün satırları (sayı için)
     *   current {Map|null} var olan kural (kutuların ilk durumu)
     *   existing {Boolean} var olan grup (Grup ▾ ▸ Otomatik üyelik…)
     * @return {Map|null} {get(): kural|null, changed(): Boolean} — sunulacak kural yoksa (tür ve marka belirsiz) açıklama
     *   satırı eklenir ve null döner
     */
    build(container, opts) {
      const esc = qx.bom.String.escape;
      const members = opts.members || [];
      const memberIds = new Set(members.map(d => d.id));
      const current = this.active(opts.current) ? opts.current : null;
      // Tür: Grup oluştur'da işaretlilerin hepsinin türü; var olan grupta üyelerin yarıdan çoğunun türü (sunucu da öyle hesaplar).
      const type = opts.existing ? this.majorityType(members) : this.commonType(members);
      const memberVendors = this.vendorsOf(members);
      // Yalnız üyelerin markaları seçilebilir (sunucu denetler).
      const vendors = memberVendors;
      const vendorOk = vendors.length === 1 || (vendors.length > 1 && !!type);
      if (!type && !vendorOk && !current) {
        container.add(new qx.ui.basic.Label(opts.existing
          ? "Otomatik üyelik, grubun üyelerinin yarıdan çoğu aynı türde ya da hepsi aynı markadan olduğunda açılabilir."
          : "Otomatik üyelik seçenekleri, işaretlilerin hepsi aynı türde (ör. hepsi akıllı tahta) ya da aynı markadan olduğunda " +
            "sunulur.").set({ rich: true, wrap: true, textColor: "app-muted", marginTop: 6 }));
        return null;
      }
      const head = type && !opts.existing ? `Otomatik üyelik — işaretlilerin hepsi «${esc(type)}»:` : "Otomatik üyelik:";
      container.add(new qx.ui.basic.Label(`<b>${head}</b>`).set({ rich: true, marginTop: 8 }));
      const brand = new qx.ui.form.CheckBox(vendors.length > 1
        ? `Markaya göre: bu ${vendors.length} markadaki varlıklar otomatik eklensin`
        : `Markaya göre: ${vendors[0] || "aynı marka"} markalı varlıklar otomatik eklensin`).set({
        value: !!(current && current.vendors), enabled: vendorOk || !!(current && current.vendors) });
      brand.setToolTipText(vendors.length ? "Marka (MAC): " + vendors.join(", ") : "Üyelerin Marka (MAC) bilgisi yok.");
      const byType = new qx.ui.form.CheckBox(type ? `Türe göre: «${type}» türündeki varlıklar otomatik eklensin`
        : "Türe göre (üyelerin çoğu aynı türde değil)").set({
        value: !!(current && current.type_rule), enabled: !!type || !!(current && current.type_rule) });
      byType.setToolTipText(type ? "Varlıklar'daki tür (elle seçilen, yoksa otomatik bulunan)."
        : "Türe göre kural için üyelerin yarıdan çoğu aynı türde olmalı.");
      container.add(brand);
      container.add(byType);
      if (vendors.length > 1) {
        container.add(new qx.ui.basic.Label("Markalar: " + vendors.map(v => esc(v)).join(", "))
          .set({ rich: true, wrap: true, textColor: "app-muted", marginLeft: 22 }));
      }
      const note = new qx.ui.basic.Label("").set({ rich: true, wrap: true, textColor: "app-muted", marginTop: 4 });
      container.add(note);
      // Grubun türü sunucudaki gibi: kural kaydedilince üyelerin yarıdan çoğunun türü (ankamon_group_majority_type).
      const majority = this.majorityType(members);
      const groupType = () => majority;
      const get = () => {
        const rules = { vendors: brand.getValue() ? vendors : null, type_rule: byType.getValue() };
        return this.active(rules) ? rules : null;
      };
      // Bir kez diziye: çağıranlar Map.values() yineleyicisi verir, her tazelemede yayılınca ilkinden sonra boş kalıyordu
      // (kutu işaretlenince «Şu an 0 varlık daha eklenecek»; sınamada bulundu).
      const all = [...(opts.all || [])];
      const refresh = () => {
        const rules = get();
        const count = rules ? all.filter(d => !memberIds.has(d.id) && this.matches(d, rules, groupType(rules))).length : null;
        note.setValue(this.describe(rules, groupType(rules), count, !!opts.existing));
      };
      brand.addListener("changeValue", refresh);
      byType.addListener("changeValue", refresh);
      refresh();
      const key = r => JSON.stringify(r ? [r.vendors || null, !!r.type_rule] : null);
      return { get, changed: () => key(get()) !== key(current) };
    },

    /**
     * Grup ▾ ▸ Otomatik üyelik… penceresi. @return {Promise} kural (Map), null (kapatıldı) ya da undefined (vazgeçildi /
     * değişiklik yok)
     */
    ask(group, members, all, canEnable) {
      return new Promise(resolve => {
        const win = ankamon.ui.Dialog.window(`Otomatik üyelik: ${group.name}`, 480);
        let answer;
        const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(4));
        win.add(box);
        const rules = this.build(box, { members, all, current: this.ofGroup(group), existing: true });
        if (rules && !canEnable) {
          box.add(new qx.ui.basic.Label("Otomatik üyeliği yalnız bütün varlıkları görebilen kullanıcı açabilir; yalnız kapatabilirsiniz.")
            .set({ rich: true, wrap: true, textColor: "#d93025" }));
        }
        const cancel = new qx.ui.form.Button("Vazgeç");
        const ok = new qx.ui.form.Button("Kaydet").set({ enabled: !!rules });
        cancel.addListener("execute", () => win.close());
        ok.addListener("execute", () => {
          if (rules.changed()) {
            const next = rules.get();
            if (next && !canEnable) {
              ankamon.ui.Dialog.alert("Otomatik üyeliği yalnız bütün varlıkları görebilen kullanıcı açabilir.");
              return;
            }
            answer = next;
          }
          win.close();
        });
        win.addListener("close", () => resolve(answer));
        ankamon.ui.Dialog.buttons(win, [cancel, ok]);
        win.open();
      });
    }
  }
});
