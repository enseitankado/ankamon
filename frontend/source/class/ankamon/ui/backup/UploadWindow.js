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
 * Yedek dosyasından dön (kullanıcı isteği 2026-12-29): daha önce indirilen .ankamon dosyası parça parça yüklenir (bağlantı koparsa kaldığı
 * yerden sürer), kurtarma parolasıyla açılıp denetlenir, ardından onay penceresi gelir.
 */
qx.Class.define("ankamon.ui.backup.UploadWindow", {
  type: "static",

  statics: {
    CHUNK: 4 * 1024 * 1024,

    /** @param opened {Function} (damga, parola) => … açılan yedek için */
    async open(opened) {
      const picked = await ankamon.ui.files.BulkIo.pick(false);
      if (!picked.length) {
        return;
      }
      const T = ankamon.ui.backup.Text;
      const D = ankamon.ui.Dialog;
      const file = picked[0].file;
      if (!/\.ankamon$/i.test(file.name)) {
        D.alert("Bu bir Ankamon yedeği değil. Uzantısı <b>.ankamon</b> olan dosyayı seçin.", "Yedek dosyasından dön");
        return;
      }
      const id = [...window.crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");
      const win = D.window("Yedek dosyasından dön", 500);
      const text = T.label("");
      const bar = new qx.ui.indicator.ProgressBar(0, 100).set({ height: 12 });
      const form = new ankamon.ui.Form();
      const phrase = form.password("phrase", "Kurtarma parolası");
      form.exclude();
      const status = T.errorLine();
      [text, bar, form, status].forEach(w => win.add(w));
      const go = T.button("Sürdür").set({ visibility: "excluded" });
      const cancel = T.button("Vazgeç");
      cancel.addListener("execute", () => win.close());
      D.buttons(win, [cancel, go]);
      ankamon.ui.WindowEnterSave.attach(win, go);
      let gone = false;
      win.addListener("close", () => {
        gone = true;
      });
      let step = null;
      go.addListener("execute", () => step());
      const fail = message => status.set({ textColor: "error", value: T.esc(message), visibility: "visible" });

      const unlock = async () => {
        bar.exclude();
        text.setValue(`<b>${T.esc(file.name)}</b> yüklendi.`);
        const given = phrase.getValue() || "";
        const res = await T.busy([go], status, "Yedek açılıyor ve denetleniyor…", async () => {
          try {
            return await ankamon.io.Api.post("/restore/open", { id, phrase: given });
          } catch (e) {
            if (!(e.data && e.data.code === "phrase")) {
              throw e;
            }
            return { phrase: true, message: given ? e.message : "" };
          }
        }, false);
        if (gone) {
          return;
        }
        if (res && res.phrase) {
          text.setValue("Bu dosya kurtarma parolasıyla kilitli. Dosya indirildiğinde geçerli olan parolayı yazın.");
          form.show();
          go.set({ label: "Aç", visibility: "visible" });
          step = unlock;
          if (res.message) {
            fail(res.message);
          }
          phrase.focus();
        } else if (res) {
          win.close();
          opened(res.stamp, given || null);
        }
      };

      const send = async () => {
        go.exclude();
        status.exclude();
        try {
          let size = (await ankamon.io.Api.get("/restore/upload", { id })).size;
          while (size < file.size && !gone) {
            text.setValue(`<b>${T.esc(file.name)}</b> yükleniyor… %${Math.floor(size * 100 / file.size)}. Bu sayfayı kapatmayın.`);
            bar.setValue(size * 100 / file.size);
            const next = await this.__chunk(id, size, file.size, file.slice(size, size + this.CHUNK));
            if (next <= size) {
              throw new Error("Yükleme ilerlemiyor.");
            }
            size = next;
          }
          if (!gone) {
            unlock();
          }
        } catch (e) {
          if (!gone) {
            fail(`Yükleme yarıda kaldı. ${e.message}`);
            go.set({ label: "Kaldığı yerden sürdür", visibility: "visible" });
            step = send;
          }
        }
      };
      win.open();
      send();
    },

    async __chunk(id, offset, total, blob) {
      const r = await fetch(`/api/restore/upload?${new URLSearchParams({ id, offset, total })}`, {
        method: "PUT", body: blob, credentials: "same-origin", headers: { "X-Requested-With": "ankamon", "Content-Type": "application/octet-stream" }
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        throw new Error(data.error || `Sunucu yanıtı: ${r.status}`);
      }
      return data.size;
    }
  }
});
