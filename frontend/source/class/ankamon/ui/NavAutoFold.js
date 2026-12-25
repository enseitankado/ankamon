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
 * Sol menü uzayınca kendiliğinden katlama (kullanıcı isteği 2026-12-23).
 *
 * Bir düğüm açılıp menü görünür alana sığmaz olunca, sığana dek sırayla katlanır:
 *   1. açık varlık gruplarının altındaki «Oturumlar» düğümleri,
 *   2. yetmezse açık varlık grupları (alt grup üstünden önce).
 * Aynı aşamada en eski açılan önce katlanır; gerekenden fazlası katlanmaz. Az önce açılan düğümün ve seçili sayfanın dalına
 * dokunulmaz: katlanacak bir şey kalmadıysa kaydırma çubuğu çıkar (amaç çubuğu yasaklamak değil, eskiden açılmışları toplamak).
 *
 * Kullanıcının katlama tercihi (ui_prefs "nav.open") değişmez: kendiliğinden katlananlar ayrı tutulur (bu sekmenin
 * oturumunda — yenileyince de katlı kalır), bir düğüm kapatılıp yer açılınca sığdığı kadarı geri açılır, kullanıcı elle
 * açıp kapatınca listeden çıkar. Menü aramasında ve dar (simge) menüde çalışmaz.
 */
qx.Class.define("ankamon.ui.NavAutoFold", {
  extend: qx.core.Object,

  statics: {
    KEY: "ankamon.nav.autoFold"
  },

  /**
   * @param host {Map} {root() → kök düğüm, selection() → seçili düğüm, overflow() → menünün taşan yüksekliği (px; ≤ 0 sığıyor),
   *   active() → şu an çalışsın mı, quietly(iş) → açma/kapamalar kullanıcı tercihi sayılmadan çalıştırır,
   *   show(düğüm) → düğümü görünür alana getirir}
   */
  construct(host) {
    super();
    this.__host = host;
    this.__openedAt = new Map();
    this.__folded = new Set();
    try {
      this.__folded = new Set(JSON.parse(sessionStorage.getItem(ankamon.ui.NavAutoFold.KEY) || "[]"));
    } catch (e) {
      // depolama kapalı ya da bozuk: boş başlanır
    }
  },

  members: {
    __host: null,
    __openedAt: null,
    __folded: null,
    __busy: false,
    __timer: null,
    __frame: 0,

    /** Klasör açıldı ya da kapandı (Shell.__rememberOpen dinleyicisi — programın açtıkları dahil). */
    changed(folder, open) {
      if (this.__busy) {
        return;
      }
      const key = this.__keyOf(folder);
      if (key && this.__folded.delete(key)) {
        this.__save();
      }
      if (open) {
        this.__openedAt.set(this.__idOf(folder), Date.now());
      }
      if (!this.__host.active()) {
        return;
      }
      // Bir tıklama birkaç düğümü açabilir (üst klasörler): son açılan için bir kez. Tarayıcı menünün yeni hâlini boyamadan önce
      // (requestAnimationFrame) ölçülüp katlanır: sonraya kalınca menü önce taşmış boyanıyor, kaydırma çubuğu bir an görünüp
      // kayboluyordu (kullanıcı isteği 2026-12-26). Süre dolunca bir daha bakılır: arka plandaki sekmede çizim beklenmez, açılışta
      // menü ilk seferinde henüz ölçülemeyebilir; menü zaten sığıyorsa ikinci bakış bir şey değiştirmez.
      const run = () => !this.isDisposed() && this.__host.active() && (open ? this.__fit(folder) : this.__restore());
      cancelAnimationFrame(this.__frame);
      clearTimeout(this.__timer);
      this.__frame = requestAnimationFrame(run);
      this.__timer = setTimeout(run, 60);
    },

    /** Grup düğümleri yeniden kuruldu (tercihteki açık/kapalı durumla): kendiliğinden katlanmış olanlar yine katlanır. */
    reapply() {
      const nodes = this.__candidates().flat().filter(n => this.__folded.has(this.__keyOf(n)) && !this.__holdsSelection(n));
      this.__quiet(() => nodes.forEach(n => n.setOpen(false)));
    },

    __quiet(work) {
      this.__busy = true;
      try {
        this.__host.quietly(work);
      } finally {
        this.__busy = false;
      }
    },

    __fit(opened) {
      if (opened.isDisposed()) {
        return;
      }
      for (const stage of [0, 1]) {
        const list = this.__candidates()[stage].filter(n => !this.__within(opened, n) && !this.__holdsSelection(n));
        const at = n => this.__openedAt.get(this.__idOf(n)) || 0;
        list.sort((a, b) => at(a) - at(b));
        for (const node of list) {
          if (this.__host.overflow() <= 0) {
            break;
          }
          if (node.getOpen()) {
            this.__quiet(() => node.setOpen(false));
            this.__folded.add(this.__keyOf(node));
          }
        }
      }
      this.__save();
      // Üsttekiler katlanınca açılan düğüm yukarı kayar; hâlâ taşıyorsa altındakilerle birlikte görünür alana gelir.
      this.__host.overflow();
      this.__host.show(opened);
    },

    /** Yer açıldı: kendiliğinden katlananlar, en son katlanandan başlayarak, menü sığdığı sürece geri açılır. */
    __restore() {
      const all = this.__candidates(true).flat();
      for (const key of [...this.__folded].reverse()) {
        const node = all.find(n => this.__keyOf(n) === key);
        if (!node) {
          continue;   // grup silinmiş ya da üst grubu katlı
        }
        if (this.__host.overflow() > 0) {
          break;
        }
        this.__quiet(() => node.setOpen(true));
        if (this.__host.overflow() > 0) {
          this.__quiet(() => node.setOpen(false));
          this.__host.overflow();
          break;
        }
        this.__folded.delete(key);
      }
      this.__save();
    },

    /**
     * Katlanabilir düğümler: [«Oturumlar»lar, gruplar] — alt gruplar üstlerinden önce. Varsayılan yalnız görünür ve açık olanlar;
     * closed: kapalı olanlar da (geri açma).
     */
    __candidates(closed = false) {
      const sessions = [];
      const groups = [];
      const visit = node => {
        if (!(node instanceof qx.ui.tree.TreeFolder) || node.getUserData("pathOnlyHost")) {
          return;
        }
        if (node.getOpen() || closed || node === this.__host.root()) {
          node.getChildren().forEach(visit);
          const page = node.getUserData("page");
          if (node.getUserData("groupSig")) {
            groups.push(node);
          } else if (node.getUserData("assetGroup") && page && page.id === "sessions") {
            sessions.push(node);
          }
        }
      };
      visit(this.__host.root());
      return [sessions, groups];
    },

    /** Oturumlar arası kimlik: "group.<id>" ya da "group.<id>.sessions"; katlanmayan düğümde null. */
    __keyOf(node) {
      const group = node.getUserData("assetGroup");
      return group ? `group.${group}${node.getUserData("groupSig") ? "" : ".sessions"}` : null;
    },

    __idOf(node) {
      const page = node.getUserData("page");
      return this.__keyOf(node) || (page ? page.id : "");
    },

    /** @return {Boolean} node, ancestor'ın kendisi ya da altında mı */
    __within(node, ancestor) {
      for (let n = node; n; n = n.getParent()) {
        if (n === ancestor) {
          return true;
        }
      }
      return false;
    },

    __holdsSelection(node) {
      const sel = this.__host.selection();
      return !!sel && this.__within(sel, node);
    },

    __save() {
      try {
        sessionStorage.setItem(ankamon.ui.NavAutoFold.KEY, JSON.stringify([...this.__folded]));
      } catch (e) {
        // kalıcılık önemsiz
      }
    }
  },

  destruct() {
    clearTimeout(this.__timer);
    cancelAnimationFrame(this.__frame);
    this.__host = this.__openedAt = this.__folded = null;
  }
});
