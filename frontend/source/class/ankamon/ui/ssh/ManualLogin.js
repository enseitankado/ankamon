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
 * Yönetilemeyen cihazda web terminali: kullanıcı adı ve parolayı kullanıcı yazar (kullanıcı isteği 2026-12-29).
 *
 * Çevrim içi ama «Yönetilebilir: Hayır» cihazda (istemci olmayan, onaysız, Ankamon'un anahtarını ya da parolasını kabul etmeyen) tek
 * cihaz seçiliyken Komut ▸ Web terminal bu pencereyi açar. Ankamon'un kendi anahtarı ve kayıtlı parolaları kullanılmaz. Yazılan
 * parola hiçbir yerde saklanmaz ve Ankamon'un kayıtlarına girmez: tek kullanımlık biletle birlikte adresin sunucuya gönderilmeyen
 * # kısmında terminal sayfasına verilir, oradan doğrudan bağlantı isteğinde gider (docker/rootfs/webssh-hook.py).
 */
qx.Class.define("ankamon.ui.ssh.ManualLogin", {
  type: "static",

  statics: {
    /** Terminal sayfasının durumu bu aralıkla ve en çok bu kadar süre izlenir (bkz. watch). */
    WATCH_MS: 300,
    WATCH_FOR_MS: 45 * 1000,

    /** Cihaz başına son yazılan kullanıcı adı: yalnız bu sekmenin belleğinde. */
    __users: {},

    /** Seçimdeki tek cihaz elle girişle açılabilir mi: çevrim içi, yönetilemiyor, IP'si ve cihaz kaydı var. */
    usable(device, user) {
      const Devices = ankamon.page.Devices;
      return !!device && (user.is_admin || user.features.includes("shell")) && !device.read_only && device.id > 0 && !!device.ip &&
        !!(device.alive ?? device.online) && !!(device.passive || device.ssh_blocked || Devices.sshBlocked(device));
    },

    /**
     * Kullanıcı adı ve parola sorar.
     * @param device {Map} cihaz kaydı  @param problem {String?} önceki denemenin neden olmadığı
     * @return {Promise<Map|null>} {username, password, acceptIdentity}; vazgeçilirse null
     */
    ask(device, problem = null) {
      return new Promise(resolve => {
        const D = ankamon.ui.Dialog;
        const esc = qx.bom.String.escape;
        const name = device.label || device.hostname || device.ip;
        const win = D.window("Web terminal — " + name, 440);
        let answer = null;
        win.add(new qx.ui.basic.Label(`Ankamon <b>${esc(name)}</b> cihazını yönetemiyor. Terminali açmak için bu cihazdaki bir hesabın ` +
          "kullanıcı adını ve parolasını yazın. Parola saklanmaz.").set({ rich: true, wrap: true }));
        const note = new qx.ui.basic.Label(problem ? esc(problem) : "").set({ rich: true, wrap: true, textColor: "app-warn",
          visibility: problem ? "visible" : "excluded" });
        win.add(note);
        const form = new ankamon.ui.Form();
        const username = form.text("username", "Kullanıcı adı", this.__users[device.id] || "");
        const password = form.password("password", "Parola");
        win.add(form);
        let accept = null;
        if (device.ssh_identity_changed) {
          win.add(new qx.ui.basic.Label("Cihaz kayıtlı olandan farklı bir yönetim kimliği gösteriyor. İmajı yenilenmiş ya da bu adreste " +
            "başka bir cihaz olabilir; parolanız ona gönderilecek.").set({ rich: true, wrap: true, textColor: "app-warn" }));
          accept = new qx.ui.form.CheckBox("Yine de bağlan");
          win.add(accept);
        }
        const cancel = new qx.ui.form.Button("Vazgeç");
        const ok = new qx.ui.form.Button("Bağlan");
        const sync = () => ok.setEnabled(!!(username.getValue() || "").trim() && !!password.getValue() && (!accept || accept.getValue()));
        const submit = () => {
          if (!ok.getEnabled()) {
            return;
          }
          answer = { username: username.getValue().trim(), password: password.getValue(), acceptIdentity: !!accept };
          this.__users[device.id] = answer.username;
          win.close();
        };
        [username, password].forEach(field => {
          field.setLiveUpdate(true);
          field.addListener("changeValue", sync);
          field.addListener("keypress", e => e.getKeyIdentifier() === "Enter" && submit());
        });
        if (accept) {
          accept.addListener("changeValue", sync);
        }
        cancel.addListener("execute", () => win.close());
        ok.addListener("execute", submit);
        win.addListener("close", () => resolve(answer));
        D.buttons(win, [cancel, ok]);
        sync();
        win.open();
        win.addListenerOnce("appear", () => (username.getValue() ? password : username).focus());
      });
    },

    /**
     * Terminal sayfasının adresi. Parola yüzde kodlanıp biletin ardına eklenir (webssh base64'ü bayt bayt açtığından Türkçe harf
     * bozulmasın); bağlantı bilgisinin tamamı # kısmındadır, sunucu günlüklerine düşmez.
     * @param c {Map} POST /devices/<id>/shell yanıtı
     */
    url(c, password, title) {
      const secret = btoa(c.ticket + ":" + encodeURIComponent(password));
      // Kullanıcı adı burada yalnız webssh formunu doldurur; bağlantıda sunucunun bilete yazdığı ad geçerlidir.
      const shown = c.username.replace(/[&=%]/g, "_");
      return "/webshell/?title=" + encodeURIComponent(title) + "#hostname=" + encodeURIComponent(c.hostname) + "&port=" + c.port +
        "&username=" + encodeURIComponent(shown) + "&password=" + encodeURIComponent(secret);
    },

    /**
     * Bağlantı kurulamadıysa nedenini döner (giriş penceresi o nedenle yeniden açılır); kurulduysa ya da pencere kapandıysa null.
     * @param frame {qx.ui.embed.Iframe} terminal iframe'i
     * @return {Promise<String|null>}
     */
    watch(frame) {
      return new Promise(resolve => {
        const until = Date.now() + this.WATCH_FOR_MS;
        const tick = () => {
          if (frame.isDisposed() || Date.now() > until) {
            resolve(null);
            return;
          }
          let status = "";
          try {
            const el = frame.getContentElement().getDomElement();
            const doc = el && el.contentWindow && el.contentWindow.document;
            if (doc && doc.querySelector("#terminal .xterm, #terminal .terminal")) {
              resolve(null);
              return;
            }
            const box = doc && doc.getElementById("status");
            status = box ? box.textContent.trim() : "";
          } catch (e) {
            // çerçeve henüz yüklenmedi
          }
          if (status) {
            resolve(this.problemText(status));
            return;
          }
          qx.event.Timer.once(tick, null, this.WATCH_MS);
        };
        tick();
      });
    },

    /** webssh'in durum iletisi → kullanıcıya gösterilecek neden. */
    problemText(status) {
      if (/authentication/i.test(status)) {
        return "Cihaz bu kullanıcı adını ya da parolayı kabul etmedi.";
      }
      if (/unable to connect|timed? ?out|no route|refused/i.test(status)) {
        return "Cihazın uzaktan yönetim servisine ulaşılamadı: servis çalışmıyor ya da güvenlik duvarı engelliyor olabilir.";
      }
      if (/host key/i.test(status)) {
        return "Cihazın yönetim kimliği kayıtlı olanla aynı değil; bağlantı kurulmadı. Yeni kimlik Sistem ▸ Ayarlar ▸ Cihaz güveni " +
          "sekmesinden onaylanabilir.";
      }
      return "Bağlantı kurulamadı: " + status;
    }
  }
});
