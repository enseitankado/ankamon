/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Envanter numara kilitleri (kullanıcı isteği 2026-12-17; backend Core\EnvanterNumaraKilidi, göç 115): Mimari ▸ Dosya
 * şeridinde kilitlenen demirbaş ya da tesis envanter numarası kutuda salt okunur görünür. Asıl ret sunucudadır; burası
 * kullanıcıya baştan söyler. Durum GET /network/locations yanıtındaki "kilitler"den gelir.
 */
qx.Class.define("ankamon.util.EnvanterNumaraKilidi", {
  type: "static",

  statics: {
    ADLAR: { demirbas_no: "Demirbaş numaraları", tesis_envanter_no: "Tesis envanter numaraları" },

    /** Değer tesis envanter no mu (serbest metin konum kilide girmez; SQL tesis_envanter_no_bicimi ile aynı kural)? */
    tesisEnvanterNo(deger) {
      return /^([0-9]+\.[0-9]+\.[0-9]+\.)?[0-9]+\.[KB]?[0-9]+\.[0-9]+[A-Z]?$/i.test(String(deger || "").trim());
    },

    /** Kilit yürürlükteyse "Demirbaş numaraları kilitli (17.12.2026 14:05, ad). …", değilse boş. */
    metin(kilitler, kilit) {
      const k = kilitler && kilitler[kilit];
      if (!k || !k.kilitli) {
        return "";
      }
      const ne = k.degisti ? new Date(k.degisti * 1000).toLocaleString("tr-TR", { dateStyle: "short", timeStyle: "short" }) : "";
      const kim = [ne, k.degistiren].filter(Boolean).join(", ");
      return `${this.ADLAR[kilit]} kilitli${kim ? ` (${kim})` : ""}: bu numara değiştirilemez. Kilit Mimari ▸ Dosya şeridinden açılır.`;
    },

    /** Dolu numaranın kutusunu kilitler (kutu tıklanmaz, ipucu nedenini söyler). Dönüş: kilitlendi mi. */
    kutuyuKilitle(kutu, kilitler, kilit) {
      const metin = this.metin(kilitler, kilit);
      if (!metin || kutu.isDisposed()) {
        return false;
      }
      kutu.set({ enabled: false, showToolTipWhenDisabled: true, toolTipText: `🔒 ${metin}` });
      return true;
    }
  }
});
