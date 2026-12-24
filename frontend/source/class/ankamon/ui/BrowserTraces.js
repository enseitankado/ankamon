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
 * Uygulamanın web sayfası olduğunu ele veren tarayıcı davranışları (kullanıcı isteği 2026-12-24):
 *   - Dosya kabul etmeyen yere bırakılan dosya ya da bağlantı sayfanın yerine açılmaz (Ankamon'dan çıkılıyor, açık pencereler gidiyordu).
 *     Dosya kabul eden alanlar (dosya yöneticisi…) olayı kendileri aldıklarından etkilenmez.
 *   - Ctrl+A arayüzün yazılarını (menü, başlıklar) seçmez. Yazı alanında alanın metnini, içine tıklanmış kopyalanabilir metinde
 *     (hata ayrıntısı, komut çıktısı) o metni, listede satırları seçer.
 *   - Yazı alanında ve seçili metnin üstünde sağ tık tarayıcının Kes/Kopyala/Yapıştır menüsünü açar; qx bütün uygulamada kapatıyordu.
 *
 * Aynı kökenli iframe'lerin (terminal, uzak ekran, Mimari…) içine bırakılan dosya da engellenir; öteki davranışlar onların kendi işidir.
 */
qx.Class.define("ankamon.ui.BrowserTraces", {
  type: "static",

  statics: {
    /** Yazı alanı sayılan <input> türleri. */
    TEXT_INPUT: /^(text|search|url|tel|email|password|number|date|time|datetime-local|month|week)$/,

    __seen: null,

    /** Uygulama açılışında bir kez çağrılır (bkz. Application.main). */
    install() {
      if (this.__seen) {
        return;
      }
      this.__seen = new WeakSet();
      this.__guardDrops(document);
      window.addEventListener("keydown", e => this.__onSelectAll(e)); // kabarcık aşaması: listelerin kendi Ctrl+A'sı önce çalışır
      window.addEventListener("contextmenu", e => {
        if (this.__isEditable(e.target) || this.__onSelection(e)) {
          e.stopPropagation(); // qx görmez: ne engeller ne altındaki sayfanın menüsünü açar
        }
      }, true);
    },

    __guardDrops(doc) {
      if (!doc || this.__seen.has(doc)) {
        return;
      }
      this.__seen.add(doc);
      const guard = e => {
        const files = e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files");
        if (e.defaultPrevented || (!files && this.__isEditable(e.target))) {
          return; // o alan alıyor ya da yazı alanına metin bırakılıyor
        }
        e.preventDefault();
        if (e.dataTransfer) {
          e.dataTransfer.dropEffect = "none";
        }
      };
      doc.defaultView.addEventListener("dragover", guard);
      doc.defaultView.addEventListener("drop", guard);
      // "load" kabarcıklanmaz ama yakalama aşamasında görülür (bkz. ui.CapsLockNotice).
      doc.addEventListener("load", e => this.__guardFrame(e.target), true);
      doc.querySelectorAll("iframe").forEach(frame => this.__guardFrame(frame));
    },

    __guardFrame(el) {
      if (el && el.tagName === "IFRAME") {
        try {
          this.__guardDrops(el.contentDocument);
        } catch (e) {
          // başka kökenin sayfası: erişilemez
        }
      }
    },

    __isEditable(el) {
      return !!el && el.nodeType === 1 && (el.isContentEditable || el.tagName === "TEXTAREA" ||
        (el.tagName === "INPUT" && this.TEXT_INPUT.test(el.type))) && !el.disabled;
    },

    /** Sağ tıklanan nokta seçili bir metnin üstünde mi. */
    __onSelection(e) {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || !String(selection).trim()) {
        return false;
      }
      return Array.from(selection.getRangeAt(0).getClientRects()).some(r =>
        e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom);
    },

    __onSelectAll(e) {
      if (e.defaultPrevented || e.altKey || e.shiftKey || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "a" ||
          this.__isEditable(document.activeElement)) {
        return;
      }
      e.preventDefault();
      const block = this.__selectableAt(window.getSelection().anchorNode);
      if (block) {
        window.getSelection().selectAllChildren(block);
      }
    },

    /** Düğümün içinde bulunduğu, seçilebilir en dıştaki öğe (kabukta seçim kapalıdır). */
    __selectableAt(node) {
      let found = null;
      for (let el = node && (node.nodeType === 1 ? node : node.parentElement); el && el !== document.body; el = el.parentElement) {
        const style = getComputedStyle(el);
        if ((style.userSelect || style.webkitUserSelect) === "none") {
          break;
        }
        found = el;
      }
      return found;
    }
  }
});
