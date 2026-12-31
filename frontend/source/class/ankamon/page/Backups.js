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
 * Sistem ▸ Yedekler (kullanıcı isteği 2026-11-12; yeniden düzenlendi 2026-12-29): yedeklemenin ve geri dönmenin merkezi ekranı.
 *  - Durum: son sağlam yedek, başka yerdeki kopya, kurtarma parolası, her eklentinin verisi yedekte mi (ui.backup.StatusTab).
 *  - Geri dön: dönülebilecek yedekler; her şey ya da tek eklentinin verisi, dosyadan ya da kopya yerinden (ui.backup.RestoreTab).
 *  - Harici disk: bu bilgisayara takılı diskler ve bunlardaki yedekleme noktaları (ui.backup.DiskTab; kullanıcı isteği 2026-12-30).
 *  - Kurallar: hangi yedek ne sıklıkla alınır, kaç gün saklanır, hangi günler sayılmaz (ui.backup.SettingsTab; kullanıcı isteği 2026-12-30).
 *  - Türlerin son sonuçları ve veri depoları «Ayrıntılar…»da (ui.backup.DetailsWindow).
 * Veri tutan her eklenti ext/<ad>/backup.json ile buraya bağlanır (ext/README.md «Yedek bildirimi»).
 * Yetki: "backups" görür, "backups.manage" planı değiştirir ve yedek aldırır; geri dönme, indirme ve kopya yeri yalnız ankamon hesabıyla
 * (backend Api\BackupsApi, Api\RestoreApi).
 */
qx.Class.define("ankamon.page.Backups", {
  extend: ankamon.page.Base,

  statics: {
    POLL_MS: 5000
  },

  construct(user) {
    super(user, "Yedekler");
    this.__status = new ankamon.ui.backup.StatusTab(this);
    this.__restore = new ankamon.ui.backup.RestoreTab(this);
    this.__disk = new ankamon.ui.backup.DiskTab(this);
    this.__settings = new ankamon.ui.backup.SettingsTab(this);
    const T = ankamon.ui.backup.Text;
    const strip = this.__strip = new qx.ui.container.Composite(new qx.ui.layout.HBox(12).set({ alignY: "middle" }))
      .set({ padding: [8, 12], backgroundColor: "surface", visibility: "excluded" });
    strip.add(new qx.ui.basic.Label(`${ankamon.ui.JobSpinner.html()} <b>Bir yedeğe dönülüyor.</b>`).set({ rich: true }));
    const look = T.button("İlerlemeyi göster");
    look.addListener("execute", () => ankamon.ui.backup.RestoreProgress.open(this.__data && this.__data.owner));
    strip.add(look);
    this.add(strip);
    this.__tabs = new qx.ui.tabview.TabView();
    this.__tabs.add(this.__status);
    this.__tabs.add(this.__restore);
    this.__tabs.add(this.__disk);
    this.__tabs.add(this.__settings);
    this.add(this.__tabs, { flex: 1 });
    this.__changed = () => this.refresh();
    qx.event.message.Bus.subscribe("ankamon.backup.changed", this.__changed);
    this.__timer = this._autoRefresh(this.constructor.POLL_MS);
  },

  destruct() {
    qx.event.message.Bus.unsubscribe("ankamon.backup.changed", this.__changed);
    this.__timer.stop();
    this.__timer.dispose();
  },

  members: {
    __strip: null,
    __tabs: null,
    __status: null,
    __restore: null,
    __disk: null,
    __settings: null,
    __timer: null,
    __data: null,
    __changed: null,

    canManage() {
      return this._can("backups.manage");
    },

    /** Son okunan GET /api/backups yanıtı. */
    getData_() {
      return this.__data;
    },

    /** Harici diskten getirilen yedek: Geri dön sekmesinde onay penceresi açılır. */
    restoreFetched_(stamp) {
      this.__tabs.setSelection([this.__restore]);
      this.__restore.fetched_(stamp, null);
    },

    /** Shell OPEN_PAGE: {tab: "restore" | "disk" | "settings"} → o sekme; {target: true} → Kopya yeri penceresi (öneriden). */
    async openWith(opts) {
      this.__tabs.setSelection([{ restore: this.__restore, disk: this.__disk, settings: this.__settings }[opts.tab] || this.__status]);
      if (opts.target) {
        await this.refresh();
        if (this.__data && this.__data.owner && this.__data.restore.hazir) {
          ankamon.ui.backup.TargetWindow.open(this.__data.restore, () => this.refresh());
        }
      }
    },

    async _refresh() {
      const data = await ankamon.io.Api.get("/backups");
      // Pencere gizlenmiş olsa da sürdüğü görünür; o sırada yedek alınmaz, başka yedeğe dönülmez.
      data.restoring = await ankamon.ui.backup.RestoreProgress.resume(data.owner);
      if (this.isDisposed()) {
        return;
      }
      this.__data = data;
      this.__strip.setVisibility(data.restoring && !ankamon.ui.backup.RestoreProgress.isOpen() ? "visible" : "excluded");
      this.__status.show_(data);
      this.__restore.show_(data);
      this.__disk.show_();
      this.__settings.show_(data);
      ankamon.ui.backup.DetailsWindow.show_(data);
    }
  }
});
