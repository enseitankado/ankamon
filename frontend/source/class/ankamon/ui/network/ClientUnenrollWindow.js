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
 * İstemciyi kaldır (kullanıcı isteği 2026-12-10; göç 096): yönetilen istemciyi Ankamon kapsamından tamamen çıkarır, cihaz
 * Varlıklar'da standart ağ varlığı olarak kalır. Onay penceresi Ankamon'un cihazdaki her izini ayrı onay kutusuyla gösterir
 * (madde kataloğu platforms/client-unenroll/items.json + eklenti kancası ext/<ad>/client-unenroll — GET /api/client-unenroll),
 * kaldırma görev olarak çalışır (POST /api/jobs {type: 'client_unenroll'}; worker executor/client_unenroll.py): önce seçilen
 * izler cihazdan kaldırılır (yönetim servisi ve bağlantı anahtarı en son), sonra cihaz kaydı ve cihaza özel parolası silinir.
 * Menü maddesi: Varlıklar satır menüsü ve araç çubuğu (page.Network), Akıllı Tahtalar / grup sayfaları satır menüsü (page.Devices
 * — Sil'in yanında); araç çubuğunda «Varlık» düğmesinde (ui.devices.ActionBar ITEMS). Yetki: devices.unenroll + grup kapsamında
 * Yönetme düzeyi.
 */
qx.Class.define("ankamon.ui.network.ClientUnenrollWindow", {
  type: "static",

  statics: {
    /** Menü etiketi (platforms/catalog.json client_unenroll "menu" ve ActionBar ITEMS bu adla tanır). */
    LABEL: "İstemciyi kaldır…",

    /**
     * Menü maddesi; yetki yoksa ya da cihaz kaydı yoksa null.
     * @param devices {Array} cihaz kayıtları (devices satırları: id, label/hostname/ip)
     * @param user {Map} oturum kullanıcısı
     * @param onDone {Function?} görev bitince (liste tazelemesi)
     */
    menuButton(devices, user, onDone) {
      const list = (devices || []).filter(d => d && d.id != null);
      if (!list.length || !(user.is_admin || (user.features || []).includes("devices.unenroll"))) {
        return null;
      }
      const count = list.length > 1 ? ` (${list.length} cihaz)` : "";
      return ankamon.ui.DeviceOps.menuButton("⊘", this.LABEL + count, () => this.open(list, user, onDone));
    },

    async open(devices, user, onDone) {
      let data;
      try {
        data = await ankamon.io.Api.get("/client-unenroll?device_ids=" + devices.map(d => d.id).join(","));
      } catch (e) {
        ankamon.ui.Dialog.error(e);
        return;
      }
      this.__window(data, user, onDone);
    },

    __window(data, user, onDone) {
      const esc = v => qx.bom.String.escape(String(v ?? "—"));
      const P = ankamon.ui.devices.Platforms;
      const devices = data.devices || [];
      const n = devices.length;
      const families = [...new Set(devices.map(d => d.family))];
      const win = ankamon.ui.Dialog.window("İstemciyi kaldır" + (n > 1 ? ` (${n} cihaz)` : ""), 600, { maximizable: true });
      win.set({ resizable: true, maxHeight: Math.max(420, (qx.bom.Viewport.getHeight() || 800) - 60) });
      const who = n === 1 ? `<b>${esc(devices[0].name)}</b>` : `Seçili <b>${n}</b> cihaz`;
      win.add(new qx.ui.basic.Label(
        `${who} Ankamon'dan çıkarılır: işaretlediğiniz Ankamon izleri cihazdan kaldırılır, ardından cihaz kaydı silinir. ` +
        "Cihaz Varlıklar'da standart bir ağ varlığı olarak kalır; Ankamon onu yeniden kendiliğinden istemci yapmaz " +
        "(yeniden eklemek için katılım komutu ya da Cihaz ekle).").set({ rich: true, wrap: true }));
      if (n > 1) {
        win.add(new qx.ui.basic.Label(devices.map(d => `${esc(d.name)} <span style="opacity:.7">(${esc(P.label(d.family))})</span>`)
          .join(", ")).set({ rich: true, wrap: true, textColor: "app-muted" }));
      }
      const offline = devices.filter(d => !d.manageable);
      if (offline.length) {
        win.add(new qx.ui.basic.Label("⚠ " + (n === 1 ? "Cihaz" : offline.map(d => `<b>${esc(d.name)}</b>`).join(", ")) +
          " şu an kapalı ya da uzaktan yönetim bağlantısı kurulamıyor: cihazdaki izler " +
          "kaldırılamaz. Ankamon'dan yine de çıkarabilirsiniz; o zaman cihazda kalan izler elle kaldırılmalı.")
          .set({ rich: true, wrap: true, textColor: "app-warn" }));
      }

      // Madde listesi: önce cihazdaki izler, sonra bağlantıyı kapatan son adımlar.
      const body = new qx.ui.container.Composite(new qx.ui.layout.VBox(4));
      const boxes = [];
      const multiFamily = families.length > 1;
      const section = text => body.add(new qx.ui.basic.Label(text).set({ rich: true, font: "bold", marginTop: boxes.length ? 10 : 0 }));
      const addItem = item => {
        const only = multiFamily && item.families.length < families.length
          ? ` <span style="opacity:.7">(yalnız ${item.families.map(f => esc(P.label(f))).join(", ")})</span>` : "";
        const box = new qx.ui.form.CheckBox(`${item.warn ? "⚠ " : ""}${esc(item.title)}${only}`).set({ value: !!item.default });
        box.getChildControl("label").setRich(true);
        if (item.warn) {
          box.setTextColor("app-warn");
        }
        boxes.push({ item, box });
        body.add(box);
        const hints = [...new Set(item.families.map(f => item.hints[f]).filter(Boolean))];
        const hintHtml = hints.length > 1
          ? item.families.filter(f => item.hints[f]).map(f => `<b>${esc(P.label(f))}:</b> ${esc(item.hints[f])}`).join("<br>")
          : esc(hints[0] || "");
        if (hintHtml) {
          body.add(new qx.ui.basic.Label(hintHtml).set({ rich: true, wrap: true, textColor: "app-muted", marginLeft: 24, font: "small" }));
        }
      };
      const items = data.items || [];
      const remote = items.filter(i => !i.final);
      const last = items.filter(i => i.final);
      if (remote.length) {
        section("Cihazdan kaldırılacaklar");
        remote.forEach(addItem);
      }
      if (last.length) {
        section("Son adımlar <span style=\"font-weight:normal;opacity:.75\">— Ankamon'un bu cihaza bağlanma yolu; en son, bu sırayla</span>");
        last.forEach(addItem);
      }
      if (!items.length) {
        body.add(new qx.ui.basic.Label("Bu cihazın işletim sisteminde cihazdan kaldırılacak Ankamon izi tanımlı değil: " +
          "yalnız Ankamon tarafındaki kayıt silinir.").set({ rich: true, wrap: true, textColor: "app-muted" }));
      }
      // Kaydırma alanı içeriğine göre küçülmesin (önerilen boyu ~2 madde kalıyordu): ekrana göre yükseklik; pencere en çok
      // ekran boyu olduğundan alan gerekirse yine kısalır.
      const scroll = new qx.ui.container.Scroll(body).set({ minHeight: 160,
        height: Math.max(200, Math.min(460, (qx.bom.Viewport.getHeight() || 800) - 440)) });
      win.add(scroll, { flex: 1 });

      // Ankamon'da silinecekler (sabit liste — worker _remove_record).
      win.add(new qx.ui.basic.Label("<b>Ankamon'da silinecekler:</b> cihaz kaydı ve ayarları, cihaza özel cihaz yönetici " +
        "parolası ve uzak bağlantı bilgisi, sabitlenmiş cihaz kimliği, bekleyen katılım istekleri. Logları, sensör geçmişi ve " +
        "görev kayıtları silinmez.").set({ rich: true, wrap: true }));

      // Ankamon'un verdiği cihaza özel parola kayıtla gider: yönetici önce görebilsin.
      const own = devices.filter(d => d.own_password);
      if (own.length) {
        const row = new qx.ui.container.Composite(new qx.ui.layout.VBox(4));
        row.add(new qx.ui.basic.Label("⚠ Ankamon " + (n === 1 ? "bu cihaza" : own.map(d => `<b>${esc(d.name)}</b>`).join(", ") + " cihazlarına") +
          " özel bir cihaz yönetici parolası vermiş; kayıtla birlikte silinir ve bir daha gösterilemez. Cihazın yönetici hesabını " +
          "kullanmaya devam edecekseniz parolayı önce görüp saklayın" + (data.can_reveal ? "." : " (parolayı yalnız yönetici görebilir)."))
          .set({ rich: true, wrap: true, textColor: "app-warn" }));
        if (data.can_reveal) {
          const buttons = new qx.ui.container.Composite(new qx.ui.layout.Flow(6, 4));
          own.forEach(d => {
            const b = new qx.ui.form.Button("Parolayı göster" + (n > 1 ? `: ${d.name}` : ""));
            b.addListener("execute", () => this.__reveal(d));
            buttons.add(b);
          });
          row.add(buttons);
        }
        win.add(row);
      }

      // Yalnız Ankamon'dan çıkar / yine de çıkar.
      const serverOnly = new qx.ui.form.CheckBox("Cihaza bağlanmadan yalnız Ankamon'dan çıkar (cihazdaki izler kalır)")
        .set({ value: offline.length === n });
      const force = new qx.ui.form.CheckBox("Cihazdaki kaldırma tamamlanamazsa da (cihaza ulaşılamazsa ya da bir adım başarısız olursa) " +
        "Ankamon'dan çıkar").set({ value: offline.length > 0 });
      force.getChildControl("label").set({ rich: true, wrap: true });
      const sync = () => {
        boxes.forEach(({ box }) => box.setEnabled(!serverOnly.getValue()));
        force.setEnabled(!serverOnly.getValue());
      };
      serverOnly.addListener("changeValue", sync);
      sync();
      win.add(serverOnly);
      win.add(force);
      win.add(new qx.ui.basic.Label("Seçilen adımlardan biri başarısız olursa (ve yukarıdaki kutu işaretli değilse) kayıt silinmez: " +
        "Ankamon'un bağlantı anahtarı yerinde kalır, işi yeniden deneyebilirsiniz. Bu işlem geri alınamaz.")
        .set({ rich: true, wrap: true, textColor: "app-muted" }));

      const cancel = new qx.ui.form.Button("Vazgeç");
      cancel.addListener("execute", () => win.close());
      const ok = new qx.ui.form.Button("İstemciyi kaldır" + (n > 1 ? ` (${n} cihaz)` : ""));
      ok.addListener("execute", async () => {
        const chosen = serverOnly.getValue() ? [] : boxes.filter(b => b.box.getValue()).map(b => b.item);
        if (chosen.some(i => i.id === "service")) {
          const sure = await ankamon.ui.Dialog.confirm("«Uzaktan yönetim servisi» de kapatılacak: bundan sonra cihaza ağdan hiçbir araç " +
            "(TiHA, uzak destek) uzaktan yönetim bağlantısıyla bağlanamaz; yeniden açmak için cihazın başına gitmek gerekir. Devam edilsin mi?",
          "Servisi de kapat");
          if (!sure) {
            return;
          }
        }
        win.close();
        const body = { type: "client_unenroll", device_ids: devices.map(d => d.id), items: chosen.map(i => i.id),
          force: serverOnly.getValue() || force.getValue() };
        ankamon.ui.Jobs.show(ankamon.io.Api.post("/jobs", body).then(r => r.id), "İstemciyi kaldır", {
          onDone: () => {
            qx.event.message.Bus.dispatchByName(ankamon.ui.network.JoinedClientNotices.CHANGED);
            if (onDone) {
              onDone();
            }
          }
        });
      });
      ankamon.ui.Dialog.buttons(win, [cancel, ok]);
      win.open();
    },

    async __reveal(device) {
      try {
        const res = await ankamon.io.Api.post(`/ssh-trust/devices/${device.id}/reveal`, {});
        ankamon.ui.Dialog.alert(`<b>${qx.bom.String.escape(device.name)}</b><br><code style="font-size:16px;user-select:text">` +
          `${qx.bom.String.escape(res.password)}</code>`, "Cihaz yönetici parolası");
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
    }
  }
});
