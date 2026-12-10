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
 * Grup görünümünde «Gruptan çıkar» (kullanıcı isteği 2026-12-10): sol menüde bir varlık grubunun düğümü page.Devices'ı o grupla
 * açar; satırın (cihaz kaydı olmayan PASİF satırlar dahil) ve Ekranlar kutucuğunun sağ menüsünde, araç çubuğunda Varlık
 * düğmesinde durur. Varlıklar'daki «Gruptan çıkar ▸»ün bu gruba özgü kısa yolu: aynı uç (PATCH /network/groups/{id} {remove}),
 * aynı yetki (network.manage; kısıtlı kullanıcıda sunucu grup kapsamını denetler) ve aynı anında eşitleme (göç 083 sayacı →
 * ui.network.Ops.MEMBERSHIP_CHANGED — sol menü ve öteki oturumlar). Satırın varlık kimlikleri DevicesApi ?group= yanıtındaki
 * group_assets (kablolu ve kablosuz MAC ayrı varlık olabilir); pasif satırın kimliği varlık kimliğinin eksisidir.
 */
qx.Class.define("ankamon.ui.network.GroupMemberRemoval", {
  type: "static",

  statics: {
    /** Menü etiketi = araç çubuğu anahtarı (ui.devices.ActionBar ITEMS). */
    LABEL: "Gruptan çıkar",

    /** @return {Boolean} kullanıcı grup üyeliğini değiştirebilir mi (Varlıklar'daki gibi network.manage) */
    allowed(user) {
      return !!user && (!!user.is_admin || (user.features || []).includes("network.manage"));
    },

    /** @return {Array} satırların bu gruptaki varlık kimlikleri (tekil) */
    assetIds(rows) {
      return [...new Set(rows.flatMap(r => r.group_assets || (r.passive && r.id < 0 ? [-r.id] : [])))];
    },

    /**
     * Sağ menü maddesi; grup görünümü değilse, yetki ya da satır yoksa null.
     * @param groupId {Integer} sayfanın varlık grubu (0: grupsuz)
     * @param rows {Array} çıkarılacak satırlar (page.Devices cihaz/pasif satırları)
     * @param user {Map} oturum sahibi
     * @param onDone {Function?} çıkarıldıktan sonra (sayfayı tazeler)
     */
    menuButton(groupId, rows, user, onDone) {
      if (!groupId || !rows.length || !this.allowed(user)) {
        return null;
      }
      const label = this.LABEL + (rows.length > 1 ? ` (${rows.length} cihaz)` : "");
      const button = ankamon.ui.DeviceOps.menuButton("⊖", label, () => this.run(groupId, rows, onDone));
      button.setToolTipText("Bu varlık grubundan çıkarır. Varlık Varlıklar'da kalır; yalnız grup üyeliği silinir.");
      button.setEnabled(this.assetIds(rows).length > 0);
      return button;
    },

    /**
     * Onaydan sonra satırları gruptan çıkarır. Grup o anki haliyle okunur: başka oturumda silinmiş grup ya da zaten çıkarılmış
     * varlık için istek gönderilmez.
     */
    async run(groupId, rows, onDone) {
      const Dialog = ankamon.ui.Dialog;
      const esc = qx.bom.String.escape;
      let group;
      try {
        group = ((await ankamon.io.Api.get("/network/groups")).groups || []).find(g => g.id === groupId);
      } catch (e) {
        Dialog.error(e);
        return;
      }
      if (!group) {
        Dialog.alert("Bu varlık grubu artık yok (başka bir oturumda silinmiş olabilir).", this.LABEL);
        return;
      }
      const ids = this.assetIds(rows).filter(id => group.members.includes(id));
      if (!ids.length) {
        Dialog.alert(`Seçili varlıklar artık <b>${esc(group.name)}</b> grubunda değil.`, this.LABEL);
        return;
      }
      const name = r => r.label || r.hostname || r.ip || r.mac || ("#" + Math.abs(r.id));
      const what = rows.length > 1 ? `Seçili ${rows.length} varlık` : `<b>${esc(name(rows[0]))}</b>`;
      const sure = await Dialog.confirm(`${what} <b>${esc(group.name)}</b> grubundan çıkarılsın mı?<br><br>` +
        "Varlıklar'da kalır; yalnız grup üyeliği silinir." +
        (ankamon.ui.network.GroupAutoRules.ofGroup(group)
          ? "<br>Grubun otomatik üyeliği açık: çıkarılan varlık bir daha kendiliğinden eklenmez." : ""), this.LABEL);
      if (!sure) {
        return;
      }
      try {
        await ankamon.io.Api.patch("/network/groups/" + groupId, { remove: ids });
      } catch (e) {
        Dialog.error(e);
        return;
      }
      // Sol menünün sayıları ve öteki oturumlar sunucu sayacıyla (≤1 sn) eşitlenir; bu sayfa hemen tazelenir.
      if (onDone) {
        onDone();
      }
    }
  }
});
