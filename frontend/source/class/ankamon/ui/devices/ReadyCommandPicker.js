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
 * Hazır komut AÇILIR LİSTESİ (kullanıcı isteği 2026-12-07): düğme seçilen komutu gösterir ("Kategori ▸ Komut  [L W]"); basınca
 * açılan katmanda arama kutusu + kategori ağacı (klasör = kategori, altında komutları — ağaç yapısı korunur, renk yok). Komut
 * çalıştır penceresi (ui.DeviceOps.run) ve görev yöneticisinin Yeni görev çalıştır penceresi (ui.taskmgr.TaskDialogs.runTask) aynı
 * bileşeni kullanır; liste ui.devices.ReadyCommandCatalog'dan gelir (web terminal menüsüyle aynı).
 *
 * Arama (kullanıcı isteği 2026-12-04): kategori, ad ve açıklamada Türkçe büyük/küçük harf duyarsız; yazdıkça eşleşmeyen komutlar ve
 * boş kalan kategoriler gizlenir. Enter ilk eşleşeni seçer, ↓ ağaca geçer, Esc önce aramayı temizler sonra listeyi kapatır (Esc
 * keypress'te durdurulur: pencereyi kapatan ui.WindowEscClose da keypress dinler). Ağaçta yalnız gezinmek (ok tuşları) seçmez —
 * tıklama ya da Enter seçer.
 */
qx.Class.define("ankamon.ui.devices.ReadyCommandPicker", {
  extend: qx.ui.form.Button,

  events: {
    /** Seçilen komut değişti; veri: model (ReadyCommandCatalog öğesi) ya da null. */
    changeChoice: "qx.event.type.Data"
  },

  /**
   * @param groups {Array} ReadyCommandCatalog.groups çıktısı
   * @param user {Map} oturum sahibi (★ sabit işareti için)
   * @param emptyText {String?} seçim yokken düğmenin metni
   */
  construct(groups, user, emptyText = "— Hazır komut seçin —") {
    super("");
    this.set({ center: false, allowGrowX: true, padding: [3, 8],
      toolTipText: "Hazır komut listesini açar: kategorilere ayrılmış ve aranabilir. Bir komuta tıklayın ya da Enter'a basın." });
    this.__user = user;
    this.__emptyText = emptyText;
    this.__leaves = [];
    this.__folders = new Map();
    this.__build(groups);
    this.addListener("execute", this.__toggle, this);
    this.addListener("disappear", () => this.__popup.hide());
    this.__render();
  },

  destruct() {
    // Katman köke eklidir: düğmeyle (pencere kapanınca) birlikte yok edilir.
    if (this.__popup) {
      this.__popup.destroy();
    }
    this.__popup = this.__leaves = this.__folders = null;
  },

  members: {
    __user: null,
    __emptyText: null,
    __leaves: null,
    __folders: null,
    __tree: null,
    __search: null,
    __found: null,
    __popup: null,
    __chosen: null,
    __hiddenAt: 0,

    /** @return {Map|null} seçili komutun modeli */
    getChoice() {
      return (this.__chosen && this.__chosen.getUserData("ankamon.model")) || null;
    },

    /** @return {Integer} listedeki komut sayısı */
    getCount() {
      return this.__leaves.length;
    },

    /** Çekirdek hazır işlemi kimliğiyle seçer (pencere bir komut seçili açılırken); yoksa seçim değişmez. */
    choose(actionId) {
      const leaf = this.__leaves.find(l => l.getUserData("ankamon.model").id === actionId);
      if (leaf) {
        leaf.getParent().setOpen(true);
        this.__commit(leaf);
      }
    },

    /** Seçimi kaldırır. */
    clear() {
      this.__commit(null);
    },

    /** Seçili satırın ve düğmenin metnini yeniden yazar (★ sabitleme değişince). */
    refresh() {
      if (this.__chosen) {
        this.__chosen.setLabel(this.__chosen.getUserData("ankamon.itemText")());
      }
      this.__render();
    },

    __build(groups) {
      const Catalog = ankamon.ui.devices.ReadyCommandCatalog;
      const P = ankamon.ui.devices.Platforms;
      const fold = s => String(s || "").toLocaleLowerCase("tr");
      const noIcon = item => item.getChildControl("icon").exclude(); // ui.Shell gibi: tema klasör/dosya resmi yok
      const tree = this.__tree = new qx.ui.tree.Tree().set({ hideRoot: true, rootOpenClose: true, selectionMode: "single",
        openMode: "tap", minHeight: 160, height: 340 });
      const root = new qx.ui.tree.TreeFolder("");
      root.setOpen(true);
      tree.setRoot(root);
      groups.forEach(({ category, items }) => {
        const folder = new qx.ui.tree.TreeFolder("");
        noIcon(folder);
        folder.getChildControl("label").set({ rich: true });
        this.__folders.set(category, folder);
        root.add(folder);
        items.forEach(({ title, model }) => {
          const text = () => Catalog.itemText(this.__user, title, model);
          const leaf = new qx.ui.tree.TreeFile(text()).set({ toolTipText: P.lettersHint(Catalog.platforms(model)) });
          noIcon(leaf);
          leaf.setUserData("ankamon.model", model);
          leaf.setUserData("ankamon.category", category);
          leaf.setUserData("ankamon.itemText", text);
          leaf.setUserData("ankamon.search", fold([category, title, Catalog.description(model)].join(" ")));
          // Seçili komuta yeniden tıklamak seçimi kaldırır (Komut çalıştır penceresinde serbest komuta dönüş yolu).
          leaf.addListener("tap", () => this.__commit(this.__chosen === leaf ? null : leaf));
          folder.add(leaf);
          this.__leaves.push(leaf);
        });
      });
      // Kategori klasörünün adında komut sayısı; tek kategori varsa açık başlar, yoksa kapalı (kategoriler bir bakışta görünsün).
      this.__folders.forEach((folder, category) => {
        folder.setLabel(`<b>${qx.bom.String.escape(category)}</b> <span style="opacity:.75">(${folder.getChildren().length})</span>`);
        folder.setOpen(this.__folders.size === 1);
      });
      const total = this.__leaves.length;
      const search = this.__search = new qx.ui.form.TextField().set({ placeholder: "Hazır komut ara (ad, kategori, açıklama)…",
        liveUpdate: true, toolTipText: "Yazdıkça liste süzülür. Enter ilk eşleşen komutu seçer, ↓ listeye geçer, Esc aramayı temizler / listeyi kapatır." });
      const found = this.__found = new qx.ui.basic.Label(`${total} komut`).set({ textColor: "app-muted", minWidth: 70, textAlign: "right" });
      const popup = this.__popup = new qx.ui.popup.Popup(new qx.ui.layout.VBox(4)).set({ padding: 6, autoHide: true });
      const head = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" }));
      head.add(search, { flex: 1 });
      head.add(found);
      popup.add(head);
      popup.add(tree, { flex: 1 });
      // Katman düğmeye tıklanınca autoHide ile kapanır; aynı tıklama onu yeniden açmasın.
      popup.addListener("disappear", () => { this.__hiddenAt = Date.now(); });
      const visible = () => this.__leaves.filter(l => l.getVisibility() === "visible");
      search.addListener("changeValue", () => {
        const words = fold(search.getValue()).split(/\s+/).filter(Boolean);
        this.__leaves.forEach(l => l.setVisibility(words.every(w => l.getUserData("ankamon.search").includes(w)) ? "visible" : "excluded"));
        this.__folders.forEach(folder => {
          const any = folder.getChildren().some(l => l.getVisibility() === "visible");
          folder.setVisibility(any ? "visible" : "excluded");
          if (words.length && any) {
            folder.setOpen(true);
          }
        });
        const shown = visible().length;
        found.set({ value: words.length ? `${shown} / ${total} komut` : `${total} komut`,
          textColor: words.length && !shown ? "app-warn" : "app-muted" });
        const sel = tree.getSelection()[0];
        if (sel && sel.getVisibility() !== "visible") {
          tree.resetSelection(); // yalnız katmandaki vurgu; seçilmiş komut aramayla değişmez
        }
      });
      search.addListener("keypress", e => {
        const key = e.getKeyIdentifier();
        const lit = tree.getSelection()[0];
        const first = (lit && lit.getVisibility() === "visible" && lit.getUserData("ankamon.model") && lit) || visible()[0];
        if (key === "Enter") {
          e.stop();
          if (first) {
            this.__commit(first);
          }
        } else if (key === "Down") {
          e.stop();
          if (first) {
            first.getParent().setOpen(true);
            tree.setSelection([first]);
          }
          tree.focus();
        } else if (key === "Escape") {
          e.stop();
          if (search.getValue()) {
            search.setValue("");
          } else {
            this.__close();
          }
        }
      });
      tree.addListener("keypress", e => {
        const key = e.getKeyIdentifier();
        const sel = tree.getSelection()[0];
        if (key === "Enter" && sel) {
          e.stop();
          if (sel.getUserData("ankamon.model")) {
            this.__commit(sel);
          } else {
            sel.setOpen(!sel.isOpen());
          }
        } else if (key === "Escape") {
          e.stop();
          this.__close();
        }
      });
    },

    __toggle() {
      if (this.__popup.isVisible()) {
        this.__popup.hide();
        return;
      }
      if (Date.now() - this.__hiddenAt <= 250) {
        return;
      }
      const bounds = this.getBounds();
      this.__popup.setWidth(Math.max(bounds ? bounds.width : 0, 460));
      const chosen = this.__chosen;
      if (chosen && chosen.getVisibility() === "visible") {
        chosen.getParent().setOpen(true);
        this.__tree.setSelection([chosen]);
      }
      this.__popup.placeToWidget(this, true);
      this.__popup.show();
      qx.event.Timer.once(() => {
        this.__search.focus();
        const sel = this.__tree.getSelection()[0];
        if (sel) {
          this.__tree.scrollChildIntoView(sel);
        }
      }, this, 30);
    },

    __close() {
      this.__popup.hide();
      this.focus();
    },

    __commit(leaf) {
      const changed = this.__chosen !== (leaf || null);
      this.__chosen = leaf || null;
      if (leaf) {
        this.__tree.setSelection([leaf]);
      } else {
        this.__tree.resetSelection();
      }
      this.__popup.hide();
      this.__render();
      if (changed) {
        this.fireDataEvent("changeChoice", this.getChoice());
      }
    },

    __render() {
      const c = this.__chosen;
      this.setLabel((c ? `${c.getUserData("ankamon.category")} ▸ ${c.getUserData("ankamon.itemText")()}` : this.__emptyText) + "   ▾");
    }
  }
});
