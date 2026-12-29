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
 * docker/rootfs/screen/index.html "tm-diskmenu"): Dosya yöneticisi (diskin dizininde — kullanıcı isteği 2026-12-28), Disklerin SMART
 * verisini oku, Sıcaklık ve disk sağlığı, Disk editörü.
 *
 * Kendi işlevi yoktur: Dosya yöneticisi çift tıklamanın yaptığı iştir (DeviceOps.filemanager), öteki maddeler hazır komutların kendisidir (ReadyCommandCatalog — cihazın işletim sisteminde tanımlı olmayan ve yetki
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
    __noFiles: null,

    __can(user, feature) {
      return !!user && (user.is_admin || (user.features || []).includes(feature));
    },

    /**
     * Simgenin ipucunun son satırı: kullanıcının sağ tıkla açacağı menüde olabilecek işler; menüyü açamayan kullanıcıda "" (dosya
     * yöneticisi ve hazır komut yetkileri; komutların kendi yetkisi listede ayrıca süzülür).
     */
    uses(user) {
      const items = [
        this.__can(user, "filemanager") && "dosya yöneticisi",
        this.__can(user, "actions") && "SMART verisi, sıcaklık ve sağlık, disk editörü"
      ].filter(Boolean);
      return items.length ? "Sağ tıklama: " + items.join(", ") : "";
    },

    /**
     * @param device {Map|undefined} simgenin cihazı (netifs: worker executor/netif.py — disks, usb)
     * @param el {Element} iletiyi gönderen iframe (konum ona göre)
     * @param data {Map} sayfanın iletisi {disk: simgenin diskinin adı, x, y}
     */
    async openAt(device, user, el, data) {
      const net = (device && device.online && device.netifs) || {};
      const disk = [...(net.disks || []), ...(net.usb || [])].find(d => d.name === data.disk);
      if (!disk || !el || !this.uses(user)) {
        return;
      }
      const asked = ++this.__asked;
      let commands = [];
      try {
        if (this.__can(user, "actions")) {
          commands = await this.__commands(device);
        }
      } catch (e) {
        ankamon.ui.Dialog.error(e);
        return;
      }
      const files = this.__can(user, "filemanager") ? this.__filesButton(device, disk) : null;
      if (asked !== this.__asked || !(files || commands.length) || !el.isConnected) {
        return; // bu arada başka diske sağ tıklandı ya da sayfadan çıkıldı
      }
      const menu = new qx.ui.menu.Menu();
      const label = this.label(disk);
      menu.add(new qx.ui.menu.Button(label).set({ enabled: false }));
      menu.add(new qx.ui.menu.Separator());
      if (files) {
        menu.add(files);
      }
      commands.forEach(action => menu.add(ankamon.ui.DeviceOps.menuButton(this.COMMANDS[action.id], action.title, () =>
        ankamon.ui.DeviceOps.runReadyAction(action, [device], user, { values: { DISK: disk.name }, label, disk }).catch(e =>
          ankamon.ui.Dialog.error(e)))));
      if (this.__menu) {
        const old = this.__menu;
        qx.event.Timer.once(() => old.destroy(), null, 0);
      }
      this.__menu = menu;
      const rect = el.getBoundingClientRect();
      menu.openAtPoint({ left: Math.round(rect.left + data.x), top: Math.round(rect.top + data.y) });
    },

    /**
     * Çift tıklanan diskte dosya yöneticisinde açılabilecek bölüm yok (bölümlenmemiş, biçimlendirilmemiş ya da bağlı değil): nedeni,
     * diskin bölümleri ve yapılabilecekler (kullanıcı bildirimi 2026-12-30: tıklama izleme ekranını büyütüyordu).
     */
    async showNoFiles(device, disk, user) {
      const esc = qx.bom.String.escape;
      const parts = disk.parts || [];
      const files = parts.filter(p => p.fs && p.fs !== "swap");
      const reason = !parts.length ? "Bu disk bölümlenmemiş: üzerinde bölüm ve dosya sistemi yok, açılacak dosya bulunmuyor."
        : files.length ? "Bu diskin bölümleri bilgisayarda bağlı değil; bağlanmadan içindeki dosyalara ulaşılamaz."
          : "Bu diskin bölümlerinde dosya tutulan bir dosya sistemi yok (biçimlendirilmemiş, şifreli ya da takas alanı olabilir).";
      const size = b => (b >= 1e9 ? (b / 1e9).toFixed(1) + " GB" : Math.round((b || 0) / 1e6) + " MB");
      const rows = parts.map(p => `<li>${esc(p.name)}: ${esc(p.fs ? p.fs.toUpperCase() : "dosya sistemi yok")}` +
        `${p.label ? ` «${esc(p.label)}»` : ""}${p.size ? `, ${size(p.size)}` : ""}</li>`).join("");
      let editor = null;
      if (this.__can(user, "actions")) {
        editor = (await this.__commands(device).catch(() => [])).find(a => a.id === "disk-editor") || null;
      }
      if (this.__noFiles && !this.__noFiles.isDisposed()) {
        this.__noFiles.close();
      }
      const label = this.label(disk);
      const win = this.__noFiles = ankamon.ui.Dialog.window("Diskte açılabilecek dosya yok", 480);
      win.add(new qx.ui.basic.Label(`<b>${esc(label)}</b><br><br>${reason}` + (rows ? `<ul style="margin:8px 0 0;padding-left:20px">${rows}</ul>` : ""))
        .set({ rich: true, wrap: true, selectable: true }));
      const button = (text, tip, run) => {
        const b = new qx.ui.form.Button(text);
        if (tip) {
          b.setToolTipText(tip);
        }
        b.addListener("execute", () => {
          win.close();
          run();
        });
        return b;
      };
      const close = button("Kapat", null, () => {});
      ankamon.ui.Dialog.buttons(win, [
        editor && button("Disk editörü", "Diski bölümlemek ve biçimlendirmek için", () => ankamon.ui.DeviceOps.runReadyAction(editor, [device],
          user, { values: { DISK: disk.name }, label, disk }).catch(e => ankamon.ui.Dialog.error(e))),
        button("Dosya yöneticisini aç", "Bu disk değil, bilgisayarın kullanıcı dizinleri açılır", () => ankamon.ui.DeviceOps.filemanager(device)),
        close
      ].filter(Boolean));
      ankamon.ui.WindowFocus.first(win, close).open();
    },

    /** Cihazda tanımlı ve kullanıcıya açık disk komutları (COMMANDS sırasıyla). */
    async __commands(device) {
      const Catalog = ankamon.ui.devices.ReadyCommandCatalog;
      const actions = (await ankamon.io.Api.get("/actions")).actions || [];
      await ankamon.ui.devices.Platforms.load().catch(() => {});
      const listed = [].concat(...Catalog.groups(actions, [], [device]).map(g => g.items.map(i => i.model)));
      return Object.keys(this.COMMANDS).map(id => listed.find(a => a.id === id)).filter(Boolean);
    },

    /** «Dosya yöneticisi» maddesi: tek bağlı bölümde doğrudan, birden çoğunda alt menüden; bağlı bölüm yoksa kapalı. */
    __filesButton(device, disk) {
      const Ops = ankamon.ui.DeviceOps;
      const mounts = Ops.diskMounts(disk);
      let sub = null;
      if (mounts.length > 1) {
        sub = new qx.ui.menu.Menu();
        mounts.forEach(m => sub.add(Ops.menuButton(Ops.DISK_ICON, m.label, () => Ops.filemanager(device, m.path))));
      }
      const item = Ops.menuButton(ankamon.ui.Shell.ICON.filemanager, "Dosya yöneticisi",
        mounts.length === 1 ? () => Ops.filemanager(device, mounts[0].path) : null, sub);
      if (!mounts.length) {
        item.set({ enabled: false, toolTipText: Ops.DISK_NOT_MOUNTED, showToolTipWhenDisabled: true });
      }
      return item;
    },

    /** Diskin adı: «Samsung SSD 870 — /dev/sda»; Windows'ta Disk Yönetimi'ndeki gibi «… — Disk 0». */
    label(disk) {
      const dev = /^PhysicalDrive\d+$/.test(disk.name) ? "Disk " + disk.name.slice(13) : "/dev/" + disk.name;
      return [[disk.vendor, disk.model].filter(Boolean).join(" "), dev].filter(Boolean).join(" — ");
    }
  }
});
