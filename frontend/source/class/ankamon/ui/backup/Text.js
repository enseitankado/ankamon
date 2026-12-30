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

/** Sistem ▸ Yedekler'in ortak metin ve biçim yardımcıları (kullanıcı isteği 2026-12-29). */
qx.Class.define("ankamon.ui.backup.Text", {
  type: "static",

  statics: {
    /** Yedek noktasının nasıl alındığı (docker/backup/yedek_noktasi.py KAYNAKLAR). */
    SOURCE: { plan: "Kendiliğinden", elle: "Elle", "geri-donus": "Geri dönmeden önce" },
    SOURCE_HINT: {
      plan: "Günlük otomatik yedek.",
      elle: "«Şimdi yedekle» ile alındı.",
      "geri-donus": "Bir yedeğe dönülmeden hemen önceki durum. Yanlış yedeğe döndüyseniz buna dönebilirsiniz; 7 gün silinmez."
    },
    /** Yedekleme programının ham iletisi → başlıkta kısa neden; ham hâli Ayrıntılar'da. */
    reason: message => (/no space|disk full|yer (yok|kalmadı|yetersiz)/i.test(message || "") ? "diskte yer kalmadı"
      : "yedek dosyası yazılamadı (ham ileti Ayrıntılar'da)"),

    OWNER_ACTION: "Bunu yalnız ankamon hesabı yapabilir.",
    OWNER_ONLY: "Geri dönme, indirme ve yükleme yalnız ankamon hesabıyla yapılır.",

    esc: value => qx.bom.String.escape(String(value === null || value === undefined ? "" : value)),

    /** epoch saniye → «29.12.2026 03:30» */
    date: seconds => (seconds ? ankamon.util.Format.dateTime(seconds * 1000).replace(/^(\S+ \d+:\d+):\d+/, "$1") : "—"),

    /** «29.12.2026 03:30 (5 saat önce)» */
    dateAgo(seconds) {
      return seconds ? `${this.date(seconds)} (${ankamon.util.Format.ago(seconds)})` : "—";
    },

    /** Damga («20261229-033000») → «29.12.2026 03:30» (sunucu saati). */
    stamp(text) {
      const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})/.exec(text || "");
      return m ? `${m[3]}.${m[2]}.${m[1]} ${m[4]}:${m[5]}` : "—";
    },

    /** Yedek günleri (1=Pzt … 7=Paz). */
    week(days) {
      const key = days.join("");
      const names = ankamon.ui.system.ScheduleEditor.DAYS;
      return key === "1234567" ? "her gün" : key === "12345" ? "hafta içi" : days.map(d => names[d - 1]).join(", ");
    },

    days: seconds => Math.max(1, Math.floor((Date.now() / 1000 - seconds) / 86400)),

    /** Noktanın içeriği: «120 cihaz, 8 kullanıcı». */
    contents(rows) {
      const n = value => Number(value || 0).toLocaleString("tr-TR");
      return rows && rows.devices !== undefined ? `${n(rows.devices)} cihaz, ${n(rows.users)} kullanıcı` : "";
    },

    /** Yazıyla aynı satırda simge. */
    icon: name => ankamon.ui.IconSet.svg(name, 16, "display:inline-block;vertical-align:-3px;margin-right:3px"),

    label(html, props) {
      return new qx.ui.basic.Label(html || "").set(Object.assign({ rich: true, wrap: true, allowGrowX: true }, props || {}));
    },

    /** Kısa açıklama + maddeler. @param items {String[]} hazır HTML */
    list(items, ordered) {
      const tag = ordered ? "ol" : "ul";
      return `<${tag} style="margin:0;padding-left:20px;line-height:1.55">${items.map(i => `<li style="margin:2px 0">${i}</li>`).join("")}</${tag}>`;
    },

    button(label, icon, tip) {
      const text = icon ? `<span style="white-space:nowrap">${this.icon(icon)} ${label}</span>` : label;
      const b = new qx.ui.form.Button(text).set({ rich: true, showToolTipWhenDisabled: true });
      if (tip) {
        b.setToolTip(ankamon.ui.ToolTipPolicy.wrapped(tip));
      }
      return b;
    },

    /** Penceredeki hata satırı: boşken yer kaplamaz. */
    errorLine() {
      const line = this.label("", { textColor: "error", visibility: "excluded", selectable: true });
      line.show_ = text => line.set({ value: this.esc(text), visibility: text ? "visible" : "excluded" });
      return line;
    },

    /**
     * İşlem sürerken pencerenin düğmeleri kapanır; hata pencerede gösterilir. @return {Promise<*|undefined>} başarısızsa undefined
     * @param lock {Boolean?} pencere de kapatılamaz: iş yarıda bırakılamıyorsa kapatmak «vazgeçildi» sanılır (varsayılan evet)
     */
    async busy(buttons, status, message, work, lock = true) {
      let win = lock ? status : null;
      while (win && !(win instanceof qx.ui.window.Window)) {
        win = win.getLayoutParent();
      }
      if (win) {
        win.setAllowClose(false);
      }
      const was = buttons.map(b => b.getEnabled());
      buttons.forEach(b => b.setEnabled(false));
      status.set({ textColor: "app-muted", value: message ? `${ankamon.ui.JobSpinner.html()} ${this.esc(message)}` : "", visibility: message ? "visible" : "excluded" });
      try {
        const result = await work();
        if (!status.isDisposed()) {
          status.exclude();
        }
        return result === undefined ? null : result;
      } catch (e) {
        if (!e.locked && !e.userChanged && !status.isDisposed()) {
          status.set({ textColor: "error", value: this.esc(e.message), visibility: "visible" });
        }
        return undefined;
      } finally {
        if (win && !win.isDisposed()) {
          win.setAllowClose(true);
        }
        buttons.forEach((b, i) => !b.isDisposed() && b.setEnabled(was[i]));
      }
    }
  }
});
