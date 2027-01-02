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
 * Sol menünün ağacı. Düz qooxdoo ağacından farkı, menüde görünmeyen düğümlerle (userData "pathOnly": varlık grubu ekranının alt
 * sekmeleri — bkz. ui.GroupScreenTabs) çalışmasıdır: program onları seçebilir (sayfa açılır, yol gösterimi yazar), klavyeyle
 * ↑/↓ ise üzerlerinden atlar. qooxdoo gizli öğenin seçimini sessizce yok sayar.
 */
qx.Class.define("ankamon.ui.NavTree", {
  extend: qx.ui.tree.Tree,

  members: {
    SELECTION_MANAGER: ankamon.ui.NavTreeSelection,

    getNextNodeOf(item, invisible) {
      let node = super.getNextNodeOf(item, invisible);
      while (node && node.getUserData("pathOnly")) {
        node = super.getNextNodeOf(node, invisible);
      }
      return node;
    },

    getPreviousNodeOf(item, invisible) {
      let node = super.getPreviousNodeOf(item, invisible);
      while (node && node.getUserData("pathOnly")) {
        node = super.getPreviousNodeOf(node, invisible);
      }
      return node;
    }
  }
});
