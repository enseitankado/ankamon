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
 * «İstemcileri onayla» penceresi (kullanıcı isteği 2026-12-25): yönetim hizmeti yüklü, karar bekleyen bilgisayarlar onay kutulu bir
 * grid'de listelenir (kullanıcı isteği 2026-12-27; önceden kaydırmalı alanda onay kutularıydı, pencere yalnız bir satır gösteriyordu);
 * işaretliler Onayla ile güvenilir istemci olur, Reddet ile geri çevrilir. Süzgeçle gizlenen satıra karar uygulanmaz.
 *
 * Reddedilen bilgisayara bağlanılmaz ve yeniden sorulmaz; satırı Varlıklar'da işaretlenip bu pencere açılarak sonradan
 * onaylanabilir. Sunucu: POST /ssh-trust/requests/{id}/approve | reject.
 */
qx.Class.define("ankamon.ui.network.ClientApprovalDialog", {
  type: "static",

  statics: {
    WIDTH: 860,
    /** Grid'de kaydırmadan görünen satır sayısı: istek sayısı kadar, bu iki sınır arasında. */
    ROWS: [4, 12],

    COLUMNS: [
      { id: "name", label: "Bilgisayar" },
      { id: "ip", label: "IP adresi", width: 125 },
      { id: "mac", label: "MAC adresi", width: 145 },
      { id: "os", label: "İşletim sistemi", width: 150, choices: true },
      { id: "how", label: "Nasıl bulundu", width: 190, choices: true }
    ],

    /**
     * @param items {Array} [{id: istek kimliği, name, ip, mac, os, scan: ağ taramasıyla mı bulundu, rejected: daha önce reddedildi mi}]
     * @param page {ankamon.page.Base} pencereyi açan sayfa (grid onun ortak tablo düzeniyle kurulur)
     * @return {Promise<Boolean>} en az bir istek için karar verildi (çağıran listesini tazeler); vazgeçilirse false
     */
    open(items, page) {
      return new Promise(resolve => {
        const esc = t => qx.bom.String.escape(String(t || ""));
        const bounds = qx.core.Init.getApplication().getRoot().getBounds() || { width: 1280, height: 800 };
        const win = ankamon.ui.Dialog.window("İstemcileri onayla", Math.min(this.WIDTH, bounds.width - 40), { maximizable: true });
        const label = (html, extra) => new qx.ui.basic.Label(html).set(Object.assign({ rich: true, wrap: true }, extra));
        win.add(label(`Yönetim hizmeti yüklü <b>${items.length} istemci</b> bulundu. ${items.length > 1 ? "Bunları" : "Bunu"} yönetme ` +
          "planınız varsa <b>Onayla</b>'ya tıklayın; ilgilenmiyorsanız <b>Reddet</b> deyin: Ankamon bağlanmaz ve yeniden sormaz. " +
          "Aşağıdaki açıklamayı okuyun."));

        const byId = new Map(items.map(item => [item.id, item]));
        const table = page._createTable(this.COLUMNS, { checkable: true, prefsKey: "enroll.approve.columns", filterable: true });
        table.getTableModel().setData(items.map(item => [item.id, true, item.name || "", item.ip || "", item.mac || "", item.os || "",
          item.rejected ? "Daha önce reddedildi" : item.scan ? "Ağ taramasında bulundu" : "Katılım komutunu çalıştırdı"]));
        const [least, most] = this.ROWS;
        const rows = Math.max(least, Math.min(items.length, most));
        table.set({ minHeight: 160, height: Math.min(table.getHeaderCellHeight() + rows * table.getRowHeight() + 24, Math.max(160, bounds.height - 360)) });
        win.add(table, { flex: 1 });

        // Ağ taramasıyla gelenlere Ankamon cihaz yönetici hesabıyla bağlanmayı dener (kullanıcı isteği 2026-12-09: onay bunu söyler).
        win.add(label("Karar <b>işaretli</b> satırlara uygulanır. Onaylanan bilgisayar güvenilir istemci olur ve uzaktan yönetilir. Reddedileni " +
          "sonradan onaylamak için satırını Varlıklar'da işaretleyip bu pencereyi yeniden açın." + (items.some(item => item.scan) ?
            "<br><br>Ağ taramasında bulunanlara Ankamon, Sistem ▸ Ayarlar ▸ Cihaz erişimi'ndeki cihaz yönetici hesabıyla bağlanmayı dener " +
            "(parola cihaza gönderilir). Cihazdaki parola farklıysa cihaz yönetilemez; yönetmeyeceğiniz cihazı (modem, başkasına ait " +
            "bilgisayar…) reddedin." : ""), { textColor: "app-muted" }));

        const cancel = new qx.ui.form.Button("Vazgeç").set({ toolTipText: "Karar vermeden kapatır; istekler beklemede kalır" });
        const reject = new qx.ui.form.Button("Reddet");
        const approve = new qx.ui.form.Button("Onayla");
        const chosen = () => page._checkedIds(table).map(id => byId.get(id));
        let busy = false;
        let decided = false;
        const sync = () => {
          approve.setEnabled(!busy && chosen().length > 0);
          // Zaten reddedilmiş bilgisayar yeniden reddedilmez.
          reject.setEnabled(!busy && chosen().some(item => !item.rejected));
          cancel.setEnabled(!busy);
        };
        table.getTableModel().addListener("dataChanged", sync);
        const decide = async what => {
          const list = chosen().filter(item => what === "approve" || !item.rejected);
          busy = true;
          sync();
          const errors = [];
          for (const item of list) {
            try {
              await ankamon.io.Api.post(`/ssh-trust/requests/${item.id}/${what}`, {});
            } catch (e) {
              errors.push(`${item.name}: ${e.message || e}`);
            }
          }
          decided = true;
          // Sağ alttaki «onay bekliyor» kartı da hemen kalksın.
          ankamon.ui.network.JoinedClientNotices.refresh();
          if (errors.length) {
            ankamon.ui.Dialog.alert(`${list.length - errors.length} istemci ${what === "approve" ? "onaylandı" : "reddedildi"}. ` +
              `Şunlar ${what === "approve" ? "onaylanamadı" : "reddedilemedi"}:<br>${errors.map(esc).join("<br>")}`);
          }
          if (win.isDisposed() || !win.isVisible()) {
            resolve(true);   // iş sürerken pencere kapatılmıştı
          } else {
            win.close();
          }
        };
        cancel.addListener("execute", () => win.close());
        reject.addListener("execute", () => decide("reject"));
        approve.addListener("execute", () => decide("approve"));
        win.addListener("close", () => {
          if (!busy || decided) {
            resolve(decided);
          }
        });
        ankamon.ui.Dialog.buttons(win, [cancel, reject, approve]);
        sync();
        ankamon.ui.WindowFocus.first(win, cancel).open();
      });
    }
  }
});
