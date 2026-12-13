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
 * Açık oturumu olmayan (giriş ekranındaki) Windows istemcinin Ekranlar kutusuna çift tıklayınca, büyük izleme kutusu açılmadan
 * önce sorulan «Oturum aç» penceresi (kullanıcı isteği 2026-12-13): cihazdaki kullanıcı hesapları listelenir, seçilene parola
 * yazılarak oturum açılır (parola kaydedilmez; yalnız o iş boyunca kullanılır — bkz. DeviceOps.__login). «Giriş ekranını izle»
 * oturum açmadan büyük kutuyu açar.
 */
qx.Class.define("ankamon.ui.devices.SessionLoginDialog", {
  type: "static",

  statics: {
    /**
     * @param device {Map} cihaz kaydı
     * @return {Promise<Map|null>} {acc, password} (Oturum aç), {skip: true} (Giriş ekranını izle) ya da null (Vazgeç)
     */
    open(device) {
      return new Promise(resolve => {
        const esc = qx.bom.String.escape;
        const name = device.label || device.hostname || device.ip;
        const win = ankamon.ui.Dialog.window("Oturum aç", 460);
        let answer = null;
        win.add(new qx.ui.basic.Label(`<b>${esc(name)}</b> bilgisayarında açık oturum yok. Oturum açılacak hesabı seçip parolasını yazın.` +
          "<br><small>Parola kaydedilmez; yalnız bu oturum açma işi boyunca kullanılır.</small>").set({ rich: true, wrap: true }));
        const list = new qx.ui.container.Composite(new qx.ui.layout.VBox(2));
        const scroll = new qx.ui.container.Scroll(list).set({ minHeight: 90, maxHeight: 220 });
        win.add(scroll, { flex: 1 });
        const group = new qx.ui.form.RadioGroup();
        group.setAllowEmptySelection(true);
        const status = new qx.ui.basic.Label("Hesaplar yükleniyor…").set({ rich: true, wrap: true, textColor: "app-muted" });
        list.add(status);
        const field = new qx.ui.form.PasswordField().set({ placeholder: "Parola", enabled: false });
        field.getContentElement().setAttribute("autocomplete", "off");
        win.add(field);
        const watch = new qx.ui.form.Button("Giriş ekranını izle");
        const cancel = new qx.ui.form.Button("Vazgeç");
        const ok = new qx.ui.form.Button("Oturum aç").set({ enabled: false });
        const sync = () => {
          const sel = group.getSelection()[0];
          field.setEnabled(!!sel);
          ok.setEnabled(!!sel && !!field.getValue());
        };
        const accept = () => {
          const sel = group.getSelection()[0];
          if (!sel || !field.getValue()) {
            return;
          }
          answer = { acc: sel.getUserData("acc"), password: field.getValue(), label: sel.getLabel() };
          win.close();
        };
        group.addListener("changeSelection", () => {
          sync();
          field.focus();
        });
        field.addListener("input", sync);
        field.addListener("keypress", e => {
          if (e.getKeyIdentifier() === "Enter") {
            accept();
          }
        });
        watch.addListener("execute", () => {
          answer = { skip: true };
          win.close();
        });
        cancel.addListener("execute", () => win.close());
        ok.addListener("execute", accept);
        win.addListener("close", () => resolve(answer));
        ankamon.ui.Dialog.buttons(win, [watch, cancel, ok]);
        win.open();
        ankamon.ui.DeviceOps.accountsOf(device).then(accounts => {
          list.removeAll().forEach(w => w.dispose());
          // Kilitli hesap oturum açamaz (Hesabı kilitle); yönetim/gizli hesaplar worker listesinde zaten yoktur.
          const open = accounts.filter(a => !a.locked);
          if (!open.length) {
            list.add(new qx.ui.basic.Label("Bilgisayarda oturum açılabilecek kullanıcı hesabı bulunamadı.").set({ rich: true, wrap: true, textColor: "app-muted" }));
            return;
          }
          open.forEach(acc => {
            const label = acc.full_name && acc.full_name !== acc.name ? `${acc.full_name} (${acc.name})` : acc.name;
            const rb = new qx.ui.form.RadioButton(label);
            rb.setUserData("acc", acc);
            group.add(rb);
            list.add(rb);
          });
          if (open.length === 1) {
            group.setSelection([group.getSelectables()[0]]);
          }
        }, e => {
          list.removeAll().forEach(w => w.dispose());
          list.add(new qx.ui.basic.Label("Hesaplar alınamadı: " + esc(String((e && e.message) || e))).set({ rich: true, wrap: true, textColor: "app-warn" }));
        });
      });
    }
  }
});
