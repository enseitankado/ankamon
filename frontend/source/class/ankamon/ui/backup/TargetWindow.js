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

/** Kopya yeri penceresi (kullanıcı isteği 2026-12-29): yedeklerin ikinci kopyasının gideceği yer. Yazıp okuyarak denenmeden kaydedilmez. */
qx.Class.define("ankamon.ui.backup.TargetWindow", {
  type: "static",

  statics: {
    /** @param restore {Map} /api/backups ▸ restore @param done {Function} */
    open(restore, done) {
      if ((restore.parola || {}).durum !== "var") {   // kilitsiz kopya gönderilmez: önce parola
        ankamon.ui.backup.PhraseWindow.open(false, () => {
          done();
          this.__form(restore, done);
        });
        return;
      }
      this.__form(restore, done);
    },

    __form(restore, done) {
      const T = ankamon.ui.backup.Text;
      const D = ankamon.ui.Dialog;
      const saved = restore.hedef;
      const win = D.window("Kopya yeri", 600);
      win.add(T.label("Yedeklerin bir kopyası buraya da gönderilir. Bu bilgisayardan ayrı duran, genellikle açık olan bir yer seçin."));
      const target = new ankamon.ui.backup.TargetForm(saved);
      win.add(target);
      const mine = target.password("password", "ankamon parolanız", "Bu ayarı değiştirenin siz olduğunuzdan emin olmak için sorulur.");
      const status = T.errorLine();
      win.add(status);
      const save = T.button("Dene ve kaydet", "check", "Bağlanır, bir deneme dosyası yazıp geri okur; başarırsa kaydeder.");
      const cancel = T.button("Vazgeç");
      cancel.addListener("execute", () => win.close());
      const remove = saved ? T.button("Kopya yerini kaldır…", "trash") : null;
      const password = () => mine.getValue() || "";
      save.addListener("execute", async () => {
        const values = target.values();
        if (!values.adres) {
          status.show_({ smb: "Paylaşım adresini yazın ya da «Gözat…» ile seçin.", sftp: "Sunucu adresini yazın ya da «Gözat…» ile seçin.", disk: "Önce bir disk seçin." }[values.tur]);
          return;
        }
        const res = await T.busy([save, remove, cancel].filter(Boolean), status, `${values.tur === "disk" ? "Disk açılıyor" : "Bağlanılıyor"}, deneme dosyası yazılıp geri okunuyor…`,
          async () => {
            const send = extra => ankamon.io.Api.put("/restore/target", { target: Object.assign({}, values, extra), password: password() });
            try {
              return await send({});
            } catch (e) {
              if (!(e.data && e.data.code === "hostkey" && values.parola)) {
                throw e;
              }
              if (!await D.confirm(`${T.esc(e.message)}<br><br>Bu yeni kimliği onaylıyor musunuz?`, "Onayla ve kaydet")) {
                throw new Error("Kaydedilmedi: sunucunun yeni kimliği onaylanmadı.");
              }
              return send({ kimlik_onay: true });
            }
          });
        if (res === undefined) {
          return;
        }
        win.close();
        ankamon.ui.Toast.show("Kopya yeri kaydedildi. İlk kopya gönderiliyor." +
          (res.bos ? ` Orada ${ankamon.util.Format.bytes(res.bos)} boş yer var.` : "") +
          (values.tur === "sftp" ? " Sunucunun kimliği kaydedildi; değişirse kopya gönderilmez, size haber verilir." : "") +
          " Kurtarma kartını yeniden yazdırın: bu adres de kartta yazsın.", { ms: 15000 });
        done();
      });
      if (remove) {
        remove.addListener("execute", async () => {
          const n = ((restore.kopya || {}).noktalar || []).length;
          if (!password()) {
            status.set({ textColor: "error", value: "ankamon parolanızı yazın.", visibility: "visible" });
            return;
          }
          if (!await D.confirm(`<b>${T.esc(saved.yer)}</b> adresine artık kopya gönderilmeyecek. Oradaki ${n} kopya silinmez. Kaldırılsın mı?`, "Kaldır")) {
            return;
          }
          if (await T.busy([save, remove, cancel], status, "Kaldırılıyor…", () => ankamon.io.Api.del("/restore/target", { password: password() })) !== undefined) {
            win.close();
            done();
          }
        });
      }
      D.buttons(win, [remove, cancel, save].filter(Boolean));
      ankamon.ui.WindowEnterSave.attach(win, save);
      win.open();
    }
  }
});
