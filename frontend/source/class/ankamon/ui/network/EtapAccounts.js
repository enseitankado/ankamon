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
 * Cihaz ayrıntıları ▸ Cihaz ▸ "ETAP hesapları" bölümü (kullanıcı isteği 2026-12-04): yalnız Pardus ETAP cihazlarında
 * kullanıcı hesabı sayısı, PIN kodu tanımlı hesaplar (kendi / grup PIN'i), PIN'siz, kilitli, parola değiştirecek ve
 * yönetici (sudo) hesaplar, PIN girişinin açık olup olmadığı.
 *
 * Veri: cihaz kaydının facts.accounts (hesap listesi; öğelerde locked/pin/pw_change/admin) + facts.accounts_etap (özet) +
 * facts.accounts_at. Pencere açılırken cihaza bağlanılmaz: "Oturum aç", "Yedekle" gibi pencerelerin kullandığı hesap
 * listesi görevinin ("accounts", 24 saat önbellek) son sonucu gösterilir. "Yenile" aynı görevi önbelleksiz çalıştırır
 * (ui.DeviceOps.accountsOf refresh) — bkz. worker executor/accounts.py ve executor/etap_accounts.py (PIN anahtarlarının
 * değeri cihazdan okunmaz, yalnız hangi hesapta tanımlı olduğuna bakılır).
 */
qx.Class.define("ankamon.ui.network.EtapAccounts", {
  type: "static",

  statics: {
    /** Hesap listesi görevini başlatabilen yetkiler (Api\JobsApi::spec 'accounts' ile aynı). */
    FEATURES: ["devices.login", "devices.backup", "devices.users", "devices.passwords"],

    /** Değer hücresinde en çok bu kadar hesap adı yazılır; kalanı "ve N hesap daha". */
    MAX_NAMES: 15,

    TIPS: {
      total: "Cihazdaki yerel kullanıcı hesapları: kullanıcı numarası (UID) 1000–59999 arasında olan ve giriş kabuğu kapatılmamış hesaplar (etapadmin dahil). Sistem hesapları sayılmaz.",
      pin: "Giriş ekranında telefondaki doğrulama uygulamasının ürettiği 6 haneli kodla (PIN, TOTP) oturum açabilen hesaplar: hesabın kendi PIN anahtarı ya da ek üyesi olduğu grubun ortak PIN anahtarı /etc/otp-secrets.json dosyasında tanımlı. Anahtarların kendisi Ankamon'a aktarılmaz; yalnız hangi hesapta tanımlı olduğuna bakılır.",
      groups: "Grubun ortak PIN anahtarı (ör. TiHA'nın @ogretmenler anahtarı): grubun ek üyesi olan her hesap bu kodla da girebilir. Sayı, bu cihazda gruba üye kullanıcı hesabı sayısıdır.",
      noPin: "Ne kendi PIN anahtarı ne de grup PIN'i olan hesaplar: parola, USB bellek ya da QR kodla girebilir.",
      auth: "ETAP'ın PIN doğrulama modülü (pam_otp) /etc/pam.d/common-auth dosyasında etkin mi. Kapalıysa tanımlı PIN'lerle oturum açılamaz.",
      orphan: "PIN anahtar dosyasında bu cihazda hesabı ya da grubu bulunmayan kayıtlar: hesap silinmiş ya da anahtar listesi başka bir cihazdan kopyalanmış olabilir. Bu kayıtlarla oturum açılamaz.",
      locked: "Ankamon'la kilitlenmiş hesaplar (Kullanıcı/oturum ▸ Hesabı kilitle): parola, PIN, USB bellek ve QR kodla oturum açamaz.",
      pwChange: "Oturum açılışında parola değiştirme penceresi açılacak hesaplar: ETAP bu işareti QR kodla açılan hesaplara koyar (/var/lib/eta/expire-uid).",
      admin: "sudo grubunun üyesi hesaplar: cihazda yönetici yetkisiyle komut çalıştırabilir.",
      at: "Hesap bilgisi cihazdan SSH ile okunur ve 24 saat saklanır; Oturum aç, Yedekle gibi pencereler de aynı bilgiyi kullanır. Yenile güncel bilgiyi hemen okur."
    },

    /** Pardus ETAP mı: SSH ile okunan işletim sistemi adı ya da hesap listesiyle gelen ETAP özeti. */
    isEtap(device) {
      const facts = (device && device.facts) || {};
      return /etap/i.test(facts.os_name || "") || !!facts.accounts_etap;
    },

    /**
     * Bölümü kurar. plain: pencerenin "Tümünü kopyala" satırları — bölümün satırları bulunduğu yerde güncellenir (Yenile).
     * @return {qx.ui.container.Composite}
     */
    create(device, user, plain) {
      const box = new qx.ui.container.Composite(new qx.ui.layout.VBox(4)).set({ marginTop: 10 });
      const head = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      head.add(new qx.ui.basic.Label("ETAP hesapları").set({ font: "bold" }));
      head.add(new qx.ui.core.Spacer(), { flex: 1 });
      const body = new qx.ui.basic.Label().set({ rich: true, wrap: true, selectable: true, allowGrowX: true });
      const start = plain.length;
      let count = 0;
      const can = f => user.is_admin || (user.features || []).includes(f);
      const canRefresh = this.FEATURES.some(can);
      const render = facts => {
        const lines = ["", "ETAP hesapları"];
        body.setValue(this.__html(facts, lines, canRefresh));
        plain.splice(start, count, ...lines);
        count = lines.length;
      };

      if (canRefresh) {
        const refresh = new qx.ui.form.Button("Yenile").set({ showToolTipWhenDisabled: true });
        const blocked = !(device.alive ?? device.online) ? "Cihaz çevrim dışı: hesap bilgisi cihaz açıkken okunabilir."
          : ankamon.page.Devices.sshBlocked(device) ? `Cihaz yönetilemiyor (${ankamon.page.Devices.sshBlocked(device)}): Ankamon cihaza bağlanamıyor.` : null;
        refresh.set({ enabled: !blocked, toolTipText: blocked || "Hesap ve PIN bilgisini cihazdan şimdi okur" });
        refresh.addListener("execute", async () => {
          refresh.set({ enabled: false, label: "Okunuyor…" });
          try {
            await ankamon.ui.DeviceOps.accountsOf(device, true);
            const fresh = (await ankamon.io.Api.get("/devices/" + device.id)).device;
            if (!body.isDisposed()) {
              render((fresh && fresh.facts) || {});
            }
          } catch (e) {
            ankamon.ui.Dialog.error(e);
          } finally {
            if (!refresh.isDisposed()) {
              refresh.set({ enabled: true, label: "Yenile" });
            }
          }
        });
        head.add(refresh);
      }
      box.add(head);
      box.add(body);
      render(device.facts || {});
      return box;
    },

    /** "3 — ali, veli, can" (MAX_NAMES'ten fazlası "… ve N hesap daha"). */
    __names(list) {
      if (!list.length) {
        return "0";
      }
      const max = this.MAX_NAMES;
      const shown = list.slice(0, max).map(a => a.name).join(", ");
      return `${list.length} — ${shown}` + (list.length > max ? ` ve ${list.length - max} hesap daha` : "");
    },

    /** Tablo HTML'i; lines'a düz metin karşılığı eklenir. canRefresh: Yenile düğmesi var mı (yönlendirme metni). */
    __html(facts, lines, canRefresh) {
      const esc = qx.bom.String.escape;
      const tips = this.TIPS;
      const list = Array.isArray(facts.accounts) ? facts.accounts : null;
      if (!list) {
        const text = "Hesap bilgisi henüz okunmadı." + (canRefresh ? " Yenile ile cihazdan okunur (cihaz açık ve yönetilebilir olmalı)." : "");
        lines.push(text);
        return `<span style="opacity:.75">${esc(text)}</span>`;
      }
      const rows = [["Kullanıcı hesabı", String(list.length), tips.total]];
      const etap = facts.accounts_etap || null;
      if (etap) {
        const own = list.filter(a => a.pin === "own");
        const group = list.filter(a => a.pin === "group");
        const pinCount = own.length + group.length;
        rows.push(["PIN kodu tanımlı", `${pinCount} / ${list.length}` +
          (pinCount ? ` (kendi PIN'i: ${own.length}, yalnız grup PIN'iyle: ${group.length})` : ""), tips.pin]);
        const groups = Object.entries(etap.group_pins || {});
        if (groups.length) {
          rows.push(["Grup PIN'i", groups.map(([g, n]) => `@${g} (${n} hesap)`).join(", "), tips.groups]);
        }
        rows.push(["PIN'i olmayan", this.__names(list.filter(a => !a.pin)), tips.noPin]);
        rows.push(["PIN ile giriş", etap.pin_file === "bozuk" ? "PIN anahtar dosyası okunamadı (bozuk)"
          : !etap.pin_auth ? "kapalı (giriş ekranı PIN kabul etmez)"
            : etap.pin_file === "yok" ? "açık (PIN anahtar dosyası yok)" : "açık", tips.auth]);
        if (etap.orphan_pins) {
          rows.push(["Hesabı olmayan PIN kaydı", String(etap.orphan_pins), tips.orphan]);
        }
      } else {
        rows.push(["PIN bilgisi", "accounts_etap" in facts ? "cihazdan okunamadı"
          : "henüz okunmadı" + (canRefresh ? " (Yenile ile cihazdan okunur)" : ""), tips.pin]);
      }
      rows.push(["Kilitli hesap", this.__names(list.filter(a => a.locked)), tips.locked]);
      if (etap) {
        rows.push(["Parola değiştirecek", this.__names(list.filter(a => a.pw_change)), tips.pwChange]);
        rows.push(["Yönetici (sudo)", this.__names(list.filter(a => a.admin)), tips.admin]);
      }
      rows.push(["Son okuma", facts.accounts_at ? `${ankamon.util.Format.ago(facts.accounts_at)} (${ankamon.util.Format.dateTime(facts.accounts_at * 1000)})` : "—", tips.at]);

      rows.forEach(([k, v]) => lines.push(`${k}: ${v}`));
      // ui.network.DeviceWindow'un Bilgiler tablosuyla aynı görünüm; satır ipucu "title" ile (ui.ToolTipPolicy biçimler).
      const cell = "padding:4px 8px;border-bottom:1px solid rgba(128,128,128,.25);vertical-align:top;overflow-wrap:anywhere;text-align:left";
      return '<table style="border-collapse:collapse;width:100%;font:inherit;table-layout:fixed">' +
        '<colgroup><col style="width:170px"><col></colgroup>' +
        rows.map(([k, v, tip]) => `<tr title="${esc(tip)}"><td style="${cell};opacity:.75">${esc(k)}</td>` +
          `<td style="${cell}">${esc(v)}</td></tr>`).join("") +
        "</table>";
    }
  }
});
