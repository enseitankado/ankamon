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
 * İstemci kurulumundan önce Windows yönetici hesabı (kullanıcı isteği 2026-12-24: «cihaz erişiminde parolası girilmiş bir Windows
 * hesabı yoksa istemci ekleme işlevi bunun bilgisini versin ve Administrator veya yetkili kullanıcı hesabı bilgilerini istesin»).
 *
 * ensure() seçilen cihazları sunucuya sorar (POST /enroll/account — backend Core\ClientInstallAccount): henüz yönetilmeyen Windows
 * varsa ve Ayarlar ▸ Cihaz erişimi'nde parolası girilmiş bir Windows hesabı yoksa pencere açılır. Girilen hesap ya oraya kaydedilir
 * (yetkisi olan kullanıcı) ya da yalnız bu kurulumda kullanılır (görev bitince silinir). Görünen metinde «SSH» geçmez.
 */
qx.Class.define("ankamon.ui.devices.WindowsAccountDialog", {
  type: "static",

  statics: {
    /**
     * @param targets {Map} {device_ids?: cihaz kayıtları, asset_ids?: Ağ ▸ Varlıklar satırları}
     * @param title {String} çalıştırılacak komutun adı
     * @return {Promise<Map|null>} null: vazgeçildi; {asked: false}: hesap gerekmiyor ya da tanımlı; {asked: true, job}: pencere
     *   gösterildi, job göreve eklenecek alanlar ({account, password} ya da boş — hesap kaydedildi / hesapsız devam)
     */
    async ensure(targets, title) {
      let need;
      try {
        need = await ankamon.io.Api.post("/enroll/account", targets);
      } catch (e) {
        ankamon.ui.Dialog.error(e);
        return null;
      }
      if (need.stored || !(need.windows.length + need.unknown)) {
        return { asked: false, job: {} };
      }
      const total = (targets.device_ids || []).length + (targets.asset_ids || []).length;
      const answer = await this.__open(need, total, title);
      return answer && { asked: true, job: answer };
    },

    __message(need) {
      const esc = qx.bom.String.escape;
      const names = need.windows.slice(0, 8).map(w => esc(w.name)).join(", ") +
        (need.windows.length > 8 ? ` … (+${need.windows.length - 8})` : "");
      const who = need.windows.length
        ? `<b>İstemci kurulacak Windows bilgisayar${need.windows.length > 1 ? "lar" : ""}:</b> ${names}` +
          (need.unknown ? `<br>İşletim sistemi bilinmeyen ${need.unknown} varlık daha var; Windows çıkarlarsa aynı hesap kullanılır.` : "")
        : `Seçilenlerden ${need.unknown} varlığın işletim sistemi bilinmiyor; Windows ise kurulum için yönetici hesabı gerekir.`;
      return "<b>Cihaz erişiminde parolası girilmiş bir Windows hesabı yok.</b> Ankamon, istemciyi kurmak için bilgisayara bir " +
        `yönetici hesabıyla bağlanır. Administrator ya da yetkili başka bir hesabın bilgilerini girin.<br><br>${who}`;
    },

    /** @return {Promise<Map|null>} göreve eklenecek alanlar; vazgeçilirse null */
    __open(need, total, title) {
      return new Promise(resolve => {
        const win = ankamon.ui.Dialog.window(`${title}: Windows yönetici hesabı`, 480);
        let answer = null;
        win.add(new qx.ui.basic.Label(this.__message(need)).set({ rich: true, wrap: true }));
        const form = new ankamon.ui.Form();
        const user = form.text("user", "Kullanıcı adı", "Administrator", "Administrator ya da ALAN\\kullanıcı");
        const password = form.password("password", "Parola", "Hesabın Windows parolası");
        password.getContentElement().setAttribute("autocomplete", "off");
        win.add(form);
        win.add(new qx.ui.basic.Label("Yerleşik Administrator hesabı masaüstü Windows'larda kapalı gelir; kullanacaksanız bilgisayarda " +
          "açık ve parolalı olmalıdır.").set({ rich: true, wrap: true, textColor: "app-muted" }));
        const save = need.can_save ? new qx.ui.form.CheckBox("Cihaz erişimi'ne kaydet (sonraki kurulumlarda da kullanılır)")
          .set({ value: true, toolTipText: "Sistem ▸ Ayarlar ▸ Cihaz erişimi" }) : null;
        win.add(save || new qx.ui.basic.Label("Hesap yalnız bu kurulumda kullanılır, Ankamon'da saklanmaz.").set({ textColor: "app-muted" }));
        const error = new qx.ui.basic.Label("").set({ rich: true, wrap: true, textColor: "app-warn", visibility: "excluded" });
        win.add(error);
        const fail = text => error.set({ value: qx.bom.String.escape(text), visibility: "visible" });

        const cancel = new qx.ui.form.Button("Vazgeç");
        const ok = new qx.ui.form.Button("Kur");
        const accept = async () => {
          const account = (user.getValue() || "").trim();
          const secret = password.getValue() || "";
          if (!account || !secret) {
            fail(account ? "Parolayı girin." : "Kullanıcı adını girin.");
            (account ? password : user).focus();
            return;
          }
          if (save && save.getValue()) {
            ok.setEnabled(false);
            try {
              await ankamon.io.Api.put("/enroll/account", { account, password: secret });
            } catch (e) {
              ok.setEnabled(true);
              fail(e.message || String(e));
              return;
            }
            answer = {};
          } else {
            answer = { account, password: secret };
          }
          win.close();
        };
        cancel.addListener("execute", () => win.close());
        ok.addListener("execute", accept);
        [user, password].forEach(field => field.addListener("keypress", e => {
          if (e.getKeyIdentifier() === "Enter") {
            accept();
          }
        }));
        const buttons = [cancel, ok];
        // Hesap istemeyen cihazlar da seçiliyse Windows'lar olmadan sürdürülebilir (onların sonucunda neden yazar).
        if (need.windows.length < total) {
          const skip = new qx.ui.form.Button("Hesapsız sürdür").set({
            toolTipText: "Kurulum öteki cihazlarda çalışır; Windows bilgisayarlara kurulmaz" });
          skip.addListener("execute", () => {
            answer = {};
            win.close();
          });
          buttons.splice(1, 0, skip);
        }
        win.addListener("close", () => resolve(answer));
        ankamon.ui.Dialog.buttons(win, buttons);
        // İlk odak parolada: kullanıcı adı dolu gelir, hemen yazılan parola görünür kutuya gitmesin.
        ankamon.ui.WindowFocus.first(win, password).open();
      });
    }
  }
});
