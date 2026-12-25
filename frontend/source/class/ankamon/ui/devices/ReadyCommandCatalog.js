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
 * Hazır komut listesinin TEK kaynağı (kullanıcı isteği 2026-12-07: web terminalin Hazır komutlar menüsü Komut çalıştır
 * penceresindeki listeyle aynı olsun). Çekirdeğin hazır işlemleri (/api/actions — "actions" yetkisi varsa) ve eklentilerin hazır
 * komutları (ankamon.ext.Extensions.readyCommands — ör. TiHA adımları) aynı sırayla, aynı kategorilerle; hedef cihazların hiçbirinin
 * işletim sisteminde tanımlı olmayan komut listelenmez (kullanıcı isteği 2026-12-01/04). Komut çalıştır (ui.DeviceOps.run) ve web
 * terminal (ui.ssh.TerminalActions) listeyi buradan kurar: biri değişince öteki de değişir.
 *
 * Liste öğesi: {title, model} — model /api/actions öğesi ya da {extEntry} (eklenti komutu).
 */
qx.Class.define("ankamon.ui.devices.ReadyCommandCatalog", {
  type: "static",

  statics: {
    /**
     * Kataloğu yükler. /api/actions alınamazsa hata fırlatır (çağıran gösterir); eklenti kaynağının hatası listeyi boşaltmaz.
     * @param devices {Array} hedef cihazlar
     * @param user {Map} oturum sahibi (yetkiler ve eklenti komutları buna göre)
     * @return {Promise<Map>} {actions, extEntries, groups: [{category, items: [{title, model}]}]}
     */
    async load(devices, user) {
      const canActions = user.is_admin || (user.features || []).includes("actions");
      const actions = canActions ? ((await ankamon.io.Api.get("/actions")).actions || []) : [];
      // Çekirdeğin «İstemci kur» / «İstemci güncelle» / «İstemciyi kaldır» hazır komutları (kullanıcı isteği 2026-12-22): eklenti
      // komutlarıyla aynı şekilde (extEntry) kataloğa girer, onların önünde durur (ui.devices.ClientLifecycleCommands).
      const extEntries = ankamon.ui.devices.ClientLifecycleCommands.entries(user)
        .concat(await ankamon.ext.Extensions.readyCommands(user).catch(() => []));
      await ankamon.ui.devices.Platforms.load().catch(() => {});
      return { actions, extEntries, groups: this.groups(actions, extEntries, devices) };
    },

    /**
     * Kategori sırasıyla gruplar (kategoriler ilk görüldükleri sırada; önce çekirdek işlemleri, sonra eklenti komutları). Eklenti
     * komutu var olan bir kategoriyi bildirirse (ör. TiHA adımları — kullanıcı isteği 2026-12-20) o kategorinin sonuna girer.
     * @return {Array} [{category, items: [{title, model}]}]
     */
    groups(actions, extEntries, devices) {
      const P = ankamon.ui.devices.Platforms;
      const present = P.counts(devices).map(([f]) => f);
      const out = new Map();
      const add = (category, title, model) => {
        if (!present.some(f => this.platforms(model).includes(f)) || !this.osFits(model, devices)) {
          return;
        }
        if (!out.has(category)) {
          out.set(category, []);
        }
        out.get(category).push({ title, model });
      };
      actions.forEach(a => add(a.category, a.title, a));
      extEntries.forEach(e => add(e.category || "Eklenti", e.label, { extEntry: e }));
      return [...out].map(([category, items]) => ({ category, items }));
    },

    /** Komutun tanımlı olduğu işletim sistemi aileleri. */
    platforms(model) {
      return (model.extEntry || model).platforms || ["linux"];
    },

    /**
     * Komutun işletim sistemi ADI süzgeci (action.json "os_match": büyük/küçük harf duyarsız düzenli ifade — ör. yalnız
     * Pardus ETAP'ta anlamlı işlemler, kullanıcı isteği 2026-12-07): hedeflerden en az birinin os_name'i eşleşmiyorsa komut
     * listede/menüde görünmez. Süzgeci olmayan komut her zaman uyar. Worker da adı bilinen, eşleşmeyen cihazı atlar.
     * @param model {Map} hazır işlem ya da sabit kaydı (os_match taşıyabilir)
     */
    osFits(model, devices) {
      const pattern = (model.extEntry || model).os_match;
      if (!pattern) {
        return true;
      }
      let rx;
      try {
        rx = new RegExp(pattern, "i");
      } catch (e) {
        return true;
      }
      return (devices || []).some(d => rx.test(d.os_name || ""));
    },

    /**
     * Komutun açıklaması (arama, ipucu, çalıştırma penceresi). action.json "os_notes": [{os_match, text}] — işletim sistemine
     * özgü ek not (ör. Pardus ETAP'ta etapadmin'e dokunulmadığı): yalnız hedeflerden birinin os_name'i eşleşirse açıklamanın
     * sonuna eklenir (kullanıcı isteği 2026-12-07: başka dağıtımda ETAP ayrıntısı görünmesin). devices verilmezse yalnız temel.
     */
    description(model, devices = null) {
      const base = (model.extEntry ? model.extEntry.hint : model.description) || "";
      const notes = model.extEntry || !devices ? [] : (model.os_notes || [])
        .filter(n => n && n.text && this.osFits({ os_match: n.os_match }, devices)).map(n => n.text);
      return [base, ...notes].filter(Boolean).join(" ");
    },

    /** Komut menüsüne sabitleme kaydı (ui.devices.ReadyCommandPins). */
    pinEntry(model) {
      return model.extEntry
        ? { key: model.extEntry.key, label: model.extEntry.label, platforms: model.extEntry.platforms || null,
          os_match: model.extEntry.os_match || null }
        : { key: "action:" + model.id, label: model.title, platforms: model.platforms || null, os_match: model.os_match || null };
    },

    /** Liste satırının metni: sabitse başında ★, sağda işletim sistemi harfleri (L/W/M — anlamı ipucunda). */
    itemText(user, title, model) {
      const P = ankamon.ui.devices.Platforms;
      return `${ankamon.ui.devices.ReadyCommandPins.isPinned(user, this.pinEntry(model).key) ? "★ " : ""}${title}  [${P.letters(this.platforms(model))}]`;
    }
  }
});
