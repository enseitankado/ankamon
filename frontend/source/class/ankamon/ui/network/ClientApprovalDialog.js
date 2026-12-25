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
 * «İstemcileri onayla» penceresi (kullanıcı isteği 2026-12-25): katılmak isteyen bilgisayarlar onay kutularıyla listelenir;
 * işaretliler Onayla ile güvenilir istemci olur, Reddet ile geri çevrilir. Önceden pencerede yalnız «Onayla / Vazgeç» vardı:
 * eklenmesi istenmeyen bilgisayar listeden düşmüyor, araç çubuğundaki «İstemcileri onayla (1)» hiç kaybolmuyordu.
 *
 * Reddedilen bilgisayara bağlanılmaz ve yeniden sorulmaz; satırı Varlıklar'da işaretlenip bu pencere açılarak sonradan
 * onaylanabilir. Sunucu: POST /ssh-trust/requests/{id}/approve | reject.
 */
qx.Class.define("ankamon.ui.network.ClientApprovalDialog", {
  type: "static",

  statics: {
    LIST_HEIGHT: 300,

    /**
     * @param items {Array} [{id: istek kimliği, name, ip, mac, os, scan: ağ taramasıyla mı bulundu, rejected: daha önce reddedildi mi}]
     * @return {Promise<Boolean>} en az bir istek için karar verildi (çağıran listesini tazeler); vazgeçilirse false
     */
    open(items) {
      return new Promise(resolve => {
        const esc = t => qx.bom.String.escape(String(t || ""));
        const win = ankamon.ui.Dialog.window("İstemcileri onayla", 560);
        const label = (html, extra) => new qx.ui.basic.Label(html).set(Object.assign({ rich: true, wrap: true }, extra));
        win.add(label("İşaretli bilgisayarlar Ankamon'a eklensin mi? <b>Onayla</b>: güvenilir istemci olur ve uzaktan yönetilir. " +
          "<b>Reddet</b>: eklenmez, Ankamon bağlanmaz ve yeniden sormaz."));

        const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(6));
        const checks = items.map(item => {
          const detail = [item.ip, item.mac, item.os].filter(Boolean).map(esc).join(" · ");
          const how = item.rejected ? "daha önce reddedildi" : item.scan ? "ağ taramasında bulundu" : "katılım komutunu çalıştırdı";
          const check = new qx.ui.form.CheckBox(`<b>${esc(item.name)}</b> — ${how}` +
            (detail ? `<br><span style="opacity:.7">${detail}</span>` : "")).set({ rich: true, value: true });
          check.addListener("changeValue", () => sync());
          box.add(check);
          return { item, check };
        });
        win.add(new qx.ui.container.Scroll(box).set({ maxHeight: this.LIST_HEIGHT }), { flex: 1 });

        // Ağ taramasıyla gelenlere Ankamon cihaz yönetici hesabıyla bağlanmayı dener (kullanıcı isteği 2026-12-09: onay bunu söyler).
        if (items.some(item => item.scan)) {
          win.add(label("Ağ taramasıyla bulunan cihazlara Ankamon, Sistem ▸ Ayarlar ▸ Cihaz erişimi'ndeki cihaz yönetici hesabıyla " +
            "bağlanmayı dener (parola cihaza gönderilir). Cihazdaki parola farklıysa cihaz yönetilemez; yönetmeyeceğiniz cihazı " +
            "(modem, başkasına ait bilgisayar…) reddedin.", { textColor: "app-muted" }));
        }

        const cancel = new qx.ui.form.Button("Vazgeç").set({ toolTipText: "Karar vermeden kapatır; istekler beklemede kalır" });
        const reject = new qx.ui.form.Button("Reddet");
        const approve = new qx.ui.form.Button("Onayla");
        const chosen = () => checks.filter(c => c.check.getValue()).map(c => c.item);
        let busy = false;
        let decided = false;
        const sync = () => {
          approve.setEnabled(!busy && chosen().length > 0);
          // Zaten reddedilmiş bilgisayar yeniden reddedilmez.
          reject.setEnabled(!busy && chosen().some(item => !item.rejected));
          cancel.setEnabled(!busy);
        };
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
