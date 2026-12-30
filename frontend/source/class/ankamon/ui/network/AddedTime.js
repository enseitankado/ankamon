/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * «Eklenme zamanı» sütunu (kullanıcı isteği 2026-12-30): varlığın Ankamon'da ilk kez kimlik aldığı an. Varlıklar ve grup grid'leri aynı
 * değeri buradan alır; kaynak satırın added_at alanıdır (backend NetworkApi, DevicesApi). Silinip yeniden bulunan varlık yeni kimlik
 * alır, zamanı da yenilenir.
 */
qx.Class.define("ankamon.ui.network.AddedTime", {
  type: "static",

  statics: {
    /** Grid sütunu; değeri text(row), ipucu cellHint(row), sıralaması sortValue(row). */
    column() {
      return { id: "added", label: "Eklenme zamanı", width: 150,
        hint: "Varlığın Ankamon'a ilk kez kaydedildiği tarih ve saat" };
    },

    /** Hücre: «gg.aa.yyyy ss:dd»; saniyesi ipucundadır. */
    text(row) {
      const at = this.sortValue(row);
      return at ? new Date(at * 1000).toLocaleString("tr-TR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
    },

    cellHint(row) {
      const at = this.sortValue(row);
      return at ? `Ankamon'a eklendi: ${ankamon.util.Format.dateTime(at * 1000)} (${ankamon.util.Format.ago(at)})\n\n` +
        "Varlık silinip yeniden bulunursa yeni kayıt sayılır, bu zaman da yenilenir." : null;
    },

    /** Zaman sırası: hücre metni gün.ay ile başladığından metin olarak sıralanamaz. @return {Integer} epoch saniye, bilinmiyorsa 0 */
    sortValue(row) {
      return Number(row && row.added_at) || 0;
    }
  }
});
