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
 * Sistem ▸ Yedekler ▸ Geri dön (kullanıcı isteği 2026-12-29): dönülebilecek bütün yedekler tek listede — bu bilgisayardakiler, yalnız başka
 * yerdekiler ve yeni bilgisayara getirilmiş/yüklenmiş olanlar. Her şey ya da tek eklentinin verisi döndürülebilir (ui.backup.ConfirmWindow).
 */
qx.Class.define("ankamon.ui.backup.RestoreTab", {
  extend: qx.ui.tabview.Page,

  /** @param page {ankamon.page.Backups} */
  construct(page) {
    super("Geri dön");
    this.setUserData("key", "restore");
    this.__page = page;
    this.__phrases = {};
    this.__rows = [];
    this.set({ layout: new qx.ui.layout.VBox(8), padding: 8 });
    const T = ankamon.ui.backup.Text;
    this.__last = T.label("", { visibility: "excluded", selectable: true });
    this.add(this.__last);
    this.add(T.label("Bir yedek seçin. Dönmeden önce şu anki durum da yedeklenir; pişman olursanız ona dönebilirsiniz."));
    this.__owner = T.label(T.OWNER_ONLY, { textColor: "app-muted", visibility: "excluded" });
    this.add(this.__owner);

    const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(8));
    this.__go = T.button("Bu yedeğe dön…", "undo");
    this.__go.addListener("execute", () => this.__restore());
    this.__get = T.button("İndir", "download");
    this.__get.addListener("execute", () => this.__download());
    this.__file = T.button("Yedek dosyasından dön…", "upload");
    this.__file.addListener("execute", () => ankamon.ui.backup.UploadWindow.open((stamp, phrase) => this.fetched_(stamp, phrase)));
    this.__away = T.button("Kopya yerinden al…", "server");
    this.__away.addListener("execute", () => ankamon.ui.backup.SourceWindow.open(page, this.__data.restore, (stamp, phrase) => this.fetched_(stamp, phrase)));
    [this.__go, this.__get, this.__file, this.__away].forEach(b => bar.add(b));
    this.add(bar);

    const S = ankamon.theme.SemanticColor;
    const hint = key => row => (this.__rows[row[0]] || {})[key] || null;
    this.__table = page._createTable([
      { id: "at", label: "Yedek", width: 140 },
      { id: "state", label: "Durum", width: 150, choices: true, cellHint: hint("stateHint") },
      { id: "how", label: "Nasıl alındı", width: 145, choices: true, cellHint: hint("howHint") },
      { id: "where", label: "Nerede", width: 170, choices: true, cellHint: hint("whereHint") },
      { id: "size", label: "Boyut", width: 80 },
      { id: "contents", label: "İçindekiler" }
    ], { prefsKey: "backups.points.columns", filterable: true });
    const paint = new qx.ui.table.cellrenderer.Conditional();
    paint.addRegex("^Bozuk", null, S.live("bad"), null, null);
    paint.addRegex("^Sağlam", null, S.live("ok"), null, null);
    this.__table.getTableColumnModel().setDataCellRenderer(this.__table.getTableModel().getColumnIndexById("state"), paint);
    this.__table.getSelectionModel().addListener("changeSelection", () => this.__sync());
    this.__table.addListener("cellDbltap", () => this.__go.getEnabled() && this.__restore());
    this.__table.addListener("cellContextmenu", () => this.__menu());
    this.add(this.__table, { flex: 1 });
    this.__empty = T.label("", { textColor: "app-muted", visibility: "excluded" });
    this.add(this.__empty);
    this.__sync();
  },

  members: {
    __page: null,
    __data: null,
    __rows: null,
    __phrases: null,
    __last: null,
    __owner: null,
    __go: null,
    __get: null,
    __file: null,
    __away: null,
    __table: null,
    __empty: null,
    __packing: false,

    /** @param data {Map} GET /api/backups */
    show_(data) {
      const T = ankamon.ui.backup.Text;
      const F = ankamon.util.Format;
      const keep = this.__chosen();   // __rows değişmeden: tablo eski listenin sırasını taşıyor
      this.__data = data;
      const copies = (data.restore.kopya || {}).noktalar || [];
      const away = new Set(copies.map(c => c.damga));
      const local = data.points || [];
      const here = new Set(local.map(p => p.damga));
      const place = data.restore.hedef ? data.restore.hedef.yer : "";
      const titles = data.sections.map(s => s.title);
      const row = (p, source, where, whereHint) => {
        const checked = p.saglam !== undefined;
        return { point: p, source, where, whereHint, how: T.SOURCE[p.kaynak] || (source === "kopya" ? "—" : T.SOURCE.plan), howHint: T.SOURCE_HINT[p.kaynak] || null,
          state: source === "kopya" ? "Getirilince denetlenir" : p.saglam ? "Sağlam" : "Bozuk",
          stateHint: source === "kopya" ? "Bu yedek yalnız başka yerde duruyor; dönmek için önce bu bilgisayara getirilir." : p.saglam ? "Yedek açılıp denetlendi."
            : `Yedek okunamadı; dönülemez. ${p.ileti || ""}`, usable: source === "kopya" || !checked || !!p.saglam };
      };
      const opened = (data.restore.acilan || []).map(p => row(Object.assign({ eksik: (p.eklentiler || []).filter(t => !titles.includes(t)) }, p), "acilan",
        "Buraya getirildi", "Kopya yerinden ya da dosyadan alındı. Kullanılmazsa 24 saat sonra silinir."));
      this.__rows = opened.concat(
        local.map(p => row(p, "yerel", away.has(p.damga) ? "Burada ve başka yerde" : "Bu bilgisayarda", away.has(p.damga) ? `Bu bilgisayarda ve ${place}` : null)),
        copies.filter(c => !here.has(c.damga)).map(c => row(c, "kopya", "Başka yerde", place))
      ).sort((a, b) => (a.point.damga < b.point.damga ? 1 : -1));

      this.__table.getTableModel().setData(this.__rows.map((r, i) => [i, T.stamp(r.point.damga), r.state, r.how, r.where,
        F.bytes(r.point.boyut || 0), T.contents(r.point.satirlar)]));
      const again = keep ? this.__rows.findIndex(r => r.point.damga === keep.point.damga && r.source === keep.source) : -1;
      if (again < 0) {
        this.__table.getSelectionModel().resetSelection();
      } else {
        const model = this.__table.getTableModel();
        for (let i = 0; i < model.getRowCount(); i++) {
          if (model.getValue(0, i) === again) {
            this.__table.getSelectionModel().setSelectionInterval(i, i);
          }
        }
      }
      this.__empty.set({ value: "Henüz dönülebilecek yedek yok. İlk yedek alınınca burada görünür.", visibility: this.__rows.length ? "excluded" : "visible" });
      this.__owner.setVisibility(data.owner ? "excluded" : "visible");
      this.__lastText(data.restore.son);
      this.__sync();
    },

    /** Son geri dönüşün sonucu bir hafta görünür: pencere yeniden girişte kapandığından sonuç burada okunur. */
    __lastText(last) {
      const T = ankamon.ui.backup.Text;
      const show = last && last.bitti && Date.now() / 1000 - last.bitti < 7 * 86400 && last.evre !== "vazgecildi";
      this.__last.setVisibility(show ? "visible" : "excluded");
      if (!show) {
        return;
      }
      const ok = last.evre === "bitti";
      const r = last.sonuc || {};
      this.__last.setToolTipText(ok || !last.ayrinti ? null : last.ayrinti);
      this.__last.setValue(`<span style="color:${ankamon.theme.SemanticColor.status(ok ? "ok" : "warn")}">${T.icon(ok ? "check" : "warning")}</span> ` +
        `${T.date(last.bitti)}: ${ok ? (last.kapsam === "hepsi" ? `${T.stamp(last.damga)} tarihli yedeğe dönüldü.` : `${T.esc(last.baslik)} verisi ${T.stamp(last.damga)} tarihli yedekten geri getirildi.`) : `Yedeğe dönülemedi, önceki durum korundu. Neden: ${T.esc(last.ileti)}${last.ayrinti ? " (ham ileti ipucunda)" : ""}`}` +
        (ok && r.kapali_hesap ? ` ${r.kapali_hesap} kullanıcı kapalı geldi.` : "") +
        (ok && r.gorev ? ` ${r.gorev} bekleyen görev iptal edildi.` : "") +
        (ok && r.okunamayan_parola ? ` ${r.okunamayan_parola} kayıtlı parola okunamıyor; ilgili ayarlarda yeniden girin.` : "") +
        (ok && r.yeni_sunucu && !r.anahtar ? " Cihazlara erişim anahtarı gelmedi; cihazlara erişimi yeniden tanımlayın." : ""));
    },

    __chosen() {
      let row = null;
      this.__table.getSelectionModel().iterateSelection(i => {
        row = row || this.__rows[this.__table.getTableModel().getValue(0, i)];
      });
      return row;
    },

    __sync() {
      const T = ankamon.ui.backup.Text;
      const row = this.__chosen();
      const owner = !!(this.__data && this.__data.owner);
      const why = !owner ? T.OWNER_ONLY : !this.__data.restore.hazir ? "Yedekleme hizmeti yanıt vermiyor. Sistem ▸ Altyapı ▸ Servisler'e bakın."
        : this.__data.restoring ? "Şu an bir yedeğe dönülüyor." : !row ? "Önce listeden bir yedek seçin." : !row.usable ? row.stateHint : "";
      this.__go.set({ enabled: !why, toolTipText: why || "Seçili yedeğe dönmek için onay penceresini açar." });
      const ready = owner && this.__data.restore.hazir && !this.__data.restoring;
      this.__get.set({ enabled: ready && !!row && row.usable && row.source !== "kopya" && !this.__packing, toolTipText: why
        || (row.source === "kopya" ? "Bu yedek başka yerde duruyor; önce «Bu yedeğe dön…» ile getirin."
          : "Yedeği tek dosya olarak indirir. Dosya kurtarma parolasıyla kilitlidir; yeni bilgisayarda bu dosyayla geri dönülür.") });
      this.__file.set({ enabled: ready, toolTipText: ready ? "Daha önce indirdiğiniz .ankamon dosyasını yükler." : why });
      this.__away.set({ enabled: ready, toolTipText: ready ? "Başka yerdeki kopyaları listeler. Yeni bilgisayara geçerken kullanılır." : why });
    },

    __menu() {
      const row = this.__chosen();
      if (!row || !this.__data.owner) {
        this.__table.setContextMenu(null);
        return;
      }
      const menu = new qx.ui.menu.Menu();
      const item = (label, icon, enabled, fn) => {
        const b = new qx.ui.menu.Button(`${ankamon.ui.backup.Text.icon(icon)} ${label}`).set({ enabled });
        b.addListener("execute", fn);
        menu.add(b);
      };
      item("Bu yedeğe dön…", "undo", this.__go.getEnabled(), () => this.__restore());
      item("İndir", "download", this.__get.getEnabled(), () => this.__download());
      if (row.source === "acilan") {
        item("Listeden kaldır", "trash", true, async () => {
          try {
            await ankamon.io.Api.del(`/restore/opened?stamp=${encodeURIComponent(row.point.damga)}`);
          } catch (e) {
            ankamon.ui.Dialog.error(e);
          }
          this.__page.refresh();
        });
      }
      this.__table.setContextMenu(menu);
    },

    __restore() {
      const row = this.__chosen();
      if (row.source === "kopya") {
        this.__fetchThenConfirm(row);
        return;
      }
      this.__confirm(row);
    },

    __confirm(row) {
      ankamon.ui.backup.ConfirmWindow.open(row.point, row.source, this.__data.sections, this.__phrases[row.point.damga] || null, this.__data.restore.son);
    },

    async __fetchThenConfirm(row) {
      const T = ankamon.ui.backup.Text;
      const D = ankamon.ui.Dialog;
      const stamp = row.point.damga;
      if (!await D.confirm(`${T.stamp(stamp)} tarihli yedek yalnız başka yerde duruyor (${ankamon.util.Format.bytes(row.point.boyut)}). Önce bu bilgisayara getirilsin mi?`, "Getir")) {
        return;
      }
      const win = D.window("Yedek getiriliyor", 420);
      const text = T.label(`${ankamon.ui.JobSpinner.html()} Getiriliyor…`);
      win.add(text);
      let gone = false;
      win.addListener("close", () => {
        gone = true;
      });
      win.open();
      try {
        await ankamon.io.Api.post("/restore/fetch", { set: this.__data.restore.kopya.set, stamp });
        await ankamon.ui.backup.SourceWindow.wait(stamp, percent => !gone && text.setValue(`${ankamon.ui.JobSpinner.html()} Getiriliyor… %${percent}`), () => gone);
        if (!gone) {
          win.close();
          this.fetched_(stamp, null);
        }
      } catch (e) {
        if (!gone) {
          win.close();
          D.error(e);
        }
      }
    },

    /** Getirilen ya da yüklenen yedek listeye girince onay penceresi açılır. */
    async fetched_(stamp, phrase) {
      if (phrase) {
        this.__phrases[stamp] = phrase;
      }
      await this.__page.refresh();
      const row = this.__rows.find(r => r.source === "acilan" && r.point.damga === stamp);
      if (row) {
        this.__confirm(row);
      }
    },

    async __download() {
      const row = this.__chosen();
      if (!row || this.__packing) {
        return;
      }
      if (this.__data.restore.parola.durum !== "var") {
        ankamon.ui.backup.PhraseWindow.open(false, async () => {
          await this.__page.refresh();
          this.__download();
        });
        return;
      }
      const toast = ankamon.ui.Toast.show("Yedek dosyası hazırlanıyor…", { kind: "info", sticky: true });
      this.__packing = true;
      this.__sync();
      try {
        const { file } = await ankamon.io.Api.post("/restore/package", { source: row.source, stamp: row.point.damga });
        ankamon.ui.DiskUsageTab.download(`/api/restore/package?file=${encodeURIComponent(file)}`, file);
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      } finally {
        ankamon.ui.Toast.hideToast(toast);
        this.__packing = false;
        if (!this.isDisposed()) {
          this.__sync();
        }
      }
    }
  }
});
