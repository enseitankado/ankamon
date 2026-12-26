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
 * Ekranlar kutucuğunun ve ekran penceresinin alt barındaki disk ve USB simgelerinin sağ menüsü (kullanıcı isteği 2026-12-27;
 * docker/rootfs/screen/index.html "tm-diskmenu"): Disklerin SMART verisini oku, Sıcaklık ve disk sağlığı, Disk editörü.
 *
 * Kendi işlevi yoktur: maddeler hazır komutların kendisidir (ReadyCommandCatalog — cihazın işletim sisteminde tanımlı olmayan ve yetki
 * yetmeyen komut görünmez), DeviceOps.runReadyAction ile çalışır. Tıklanan disk komutun isteğe bağlı DISK parametresine yazılır
 * (actions/info-smart, actions/info-sensors); disk editörü o disk seçili açılır.
 */
qx.Class.define("ankamon.ui.devices.DiskIconMenu", {
  type: "static",

  statics: {
    /** Menüdeki hazır komutlar (sırasıyla) ve simgeleri («Ankamon Simge» yazı tipindeki karakterler). */
    COMMANDS: { "info-smart": "▤", "info-sensors": "⚕", "disk-editor": "⛁" },

    __menu: null,
    __asked: 0,

    /** Menüyü açabilir mi: hazır komut yetkisi (komutların kendi yetkisi listede ayrıca süzülür). */
    allowed(user) {
      return !!user && (user.is_admin || (user.features || []).includes("actions"));
    },

    /**
     * @param device {Map|undefined} simgenin cihazı (netifs: worker executor/netif.py — disks, usb)
     * @param el {Element} iletiyi gönderen iframe (konum ona göre)
     * @param data {Map} sayfanın iletisi {disk: disk adı ya da null (takılı USB diskler), x, y}
     */
    async openAt(device, user, el, data) {
      const net = (device && device.online && device.netifs) || {};
      const disks = data.disk ? (net.disks || []).filter(d => d.name === data.disk) : net.usb || [];
      if (!disks.length || !el || !this.allowed(user)) {
        return;
      }
      const asked = ++this.__asked;
      let commands;
      try {
        const Catalog = ankamon.ui.devices.ReadyCommandCatalog;
        const actions = (await ankamon.io.Api.get("/actions")).actions || [];
        await ankamon.ui.devices.Platforms.load().catch(() => {});
        const listed = [].concat(...Catalog.groups(actions, [], [device]).map(g => g.items.map(i => i.model)));
        commands = Object.keys(this.COMMANDS).map(id => listed.find(a => a.id === id)).filter(Boolean);
      } catch (e) {
        ankamon.ui.Dialog.error(e);
        return;
      }
      if (asked !== this.__asked || !commands.length || !el.isConnected) {
        return; // bu arada başka diske sağ tıklandı ya da sayfadan çıkıldı
      }
      const menu = new qx.ui.menu.Menu();
      disks.forEach(disk => {
        const label = this.label(disk);
        // Birden çok USB disk takılıysa simge tektir: her diskin maddeleri kendi alt menüsünde.
        const into = disks.length > 1 ? new qx.ui.menu.Menu() : menu;
        if (into === menu) {
          menu.add(new qx.ui.menu.Button(label).set({ enabled: false }));
          menu.add(new qx.ui.menu.Separator());
        } else {
          menu.add(new qx.ui.menu.Button(label, null, null, into));
        }
        commands.forEach(action => into.add(ankamon.ui.DeviceOps.menuButton(this.COMMANDS[action.id], action.title, () =>
          ankamon.ui.DeviceOps.runReadyAction(action, [device], user, { values: { DISK: disk.name }, label, disk }).catch(e =>
            ankamon.ui.Dialog.error(e)))));
      });
      if (this.__menu) {
        const old = this.__menu;
        qx.event.Timer.once(() => old.destroy(), null, 0);
      }
      this.__menu = menu;
      const rect = el.getBoundingClientRect();
      menu.openAtPoint({ left: Math.round(rect.left + data.x), top: Math.round(rect.top + data.y) });
    },

    /** Diskin adı: «Samsung SSD 870 — /dev/sda»; Windows'ta Disk Yönetimi'ndeki gibi «… — Disk 0». */
    label(disk) {
      const dev = /^PhysicalDrive\d+$/.test(disk.name) ? "Disk " + disk.name.slice(13) : "/dev/" + disk.name;
      return [[disk.vendor, disk.model].filter(Boolean).join(" "), dev].filter(Boolean).join(" — ");
    }
  }
});
