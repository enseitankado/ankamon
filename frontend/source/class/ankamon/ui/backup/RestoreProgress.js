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
 * Yedeğe dönüşün ilerlemesi (kullanıcı isteği 2026-12-29). Durum, nginx'in oturumsuz verdiği /restore-status'tan okunur (worker
 * restorepoint/status.py): veriler değişirken PHP ve veritabanı durur, eski oturumlar düşer. Pencere kapatılsa da iş sürer.
 */
qx.Class.define("ankamon.ui.backup.RestoreProgress", {
  type: "static",

  statics: {
    ACTIVE: ["hazirlik", "takas", "acilis"],
    __win: null,
    __ui: null,
    __timer: null,
    __last: null,
    __busy: false,
    __closed: null,
    __cancelling: null,
    __owner: false,

    /** @return {Promise<Map|null|undefined>} durum; null = hiç geri dönüş yok; undefined = ulaşılamadı */
    async read() {
      try {
        const r = await fetch("/restore-status", { cache: "no-store" });
        return r.status === 404 ? null : r.ok ? await r.json() : undefined;
      } catch (e) {
        return undefined;
      }
    },

    /**
     * Süren geri dönüş varsa pencereyi açar (sayfa yenilendiyse ya da başka sekmeden başlatıldıysa); kullanıcı gizlediyse açmaz.
     * @param owner {Boolean} ankamon hesabı mı (yalnız o vazgeçebilir) @return {Promise<Boolean>} geri dönüş sürüyor
     */
    async resume(owner) {
      const s = await this.read();
      const active = !!s && this.ACTIVE.includes(s.evre);
      if (active && !this.__win && this.__closed !== s.id) {
        this.open(owner);
      }
      return active;
    },

    /** Şu an veriler değiştiriliyor (Ankamon kapalı) ya da bu sekmede ilerleme penceresi açık mı. @return {Promise<Boolean>} */
    async isReplacing() {
      if (this.__win) {
        return true;
      }
      const s = await this.read();
      return !!s && s.kapsam === "hepsi" && ["takas", "acilis"].includes(s.evre);
    },

    /** Bu sekmede ilerleme penceresi açık mı. */
    isOpen() {
      return !!this.__win;
    },

    /** Giriş ekranında gösterilecek açıklama: dönüş sürüyor ya da az önce bitti (oturumlar bu yüzden kapandı). @return {Promise<String|null>} HTML */
    async loginNotice() {
      const s = await this.read();
      if (!s || s.kapsam !== "hepsi" || this.__win) {
        return null;
      }
      if (["takas", "acilis"].includes(s.evre)) {
        return "<b>Ankamon bir yedeğe dönüyor</b><br>Birkaç dakika sonra yeniden deneyin.";
      }
      return s.evre === "bitti" && Date.now() / 1000 - s.bitti < 1800
        ? `<b>${ankamon.ui.backup.Text.esc(s.ileti)}</b><br>Bütün oturumlar bu yüzden kapandı; yeniden giriş yapın.` : null;
    },

    /** @param owner {Boolean} vazgeçebilir mi */
    open(owner) {
      if (this.__win) {
        return;
      }
      this.__owner = !!owner;
      this.__closed = null;
      const T = ankamon.ui.backup.Text;
      const D = ankamon.ui.Dialog;
      this.__last = null;
      const win = this.__win = D.window("Yedeğe dönülüyor", 560).set({ modal: true, showMinimize: false });
      win.setUserData("ankamon.surviveLogout", true);
      const ui = this.__ui = { title: T.label("Başlatılıyor…"), steps: T.label(""), note: T.label("", { textColor: "app-muted", selectable: true }) };
      [ui.title, ui.steps, ui.note].forEach(w => win.add(w));
      ui.cancel = T.button("Vazgeç").set({ enabled: false });
      ui.cancel.addListener("execute", async () => {
        ui.cancel.setEnabled(false);
        this.__cancelling = this.__last && this.__last.id;
        try {
          await ankamon.io.Api.post("/restore/cancel");
        } catch (e) {
          this.__cancelling = null;
          D.error(e);
        }
      });
      ui.close = T.button("Gizle", null, "Pencereyi kapatır; işlem sürer.");
      ui.close.addListener("execute", () => win.close());
      D.buttons(win, [ui.cancel, ui.close]);
      win.addListener("close", () => {
        this.__closed = this.__last && this.__last.id;
        this.__timer.stop();
        this.__timer.dispose();
        this.__win = this.__ui = this.__timer = null;
      });
      this.__timer = new qx.event.Timer(1000);
      this.__timer.addListener("interval", () => this.__tick());
      this.__timer.start();
      win.open();
      this.__tick();
    },

    async __tick() {
      if (this.__busy) {
        return;
      }
      this.__busy = true;
      const s = await this.read();
      this.__busy = false;
      if (!this.__win) {
        return;
      }
      if (s === undefined) {
        this.__ui.note.setValue("Ankamon yeniden açılıyor, bağlantı bekleniyor…");
      } else if (s) {
        this.__last = s;
        this.__render(s);
      }
    },

    __render(s) {
      const T = ankamon.ui.backup.Text;
      const S = ankamon.theme.SemanticColor;
      const ui = this.__ui;
      const active = this.ACTIVE.includes(s.evre);
      const mark = { tamam: `<span style="color:${S.status("ok")}">${T.icon("check")}</span>`,
        hata: `<span style="color:${S.status("bad")}">${T.icon("x")}</span>`, suruyor: ankamon.ui.JobSpinner.html() };
      if (s.kapsam !== "hepsi") {
        this.__win.setCaption("Veri geri getiriliyor");
      }
      ui.steps.setValue(s.adimlar.map(a => `<div style="padding:3px 0;${a.durum === "bekliyor" ? "opacity:.55" : ""}">` +
        `<span style="display:inline-block;width:1.7em">${mark[a.durum] || "·"}</span>${a.durum === "suruyor" ? `<b>${T.esc(a.metin)}</b>` : T.esc(a.metin)}` +
        `${a.ayrinti ? ` <span style="opacity:.7">— ${T.esc(a.ayrinti)}</span>` : ""}</div>`).join(""));
      const cancelling = this.__cancelling === s.id;
      ui.cancel.setVisibility(active && this.__owner && s.evre === "hazirlik" && s.kapsam === "hepsi" ? "visible" : "excluded");
      ui.cancel.setEnabled(!!s.vazgecilebilir && !cancelling);
      const what = `<b style="font-size:15px">${T.esc(s.kapsam === "hepsi" ? T.stamp(s.damga) + " tarihli yedeğe dönülüyor" : s.baslik + " verisi geri getiriliyor")}</b>`;
      if (active) {
        ui.title.setValue(what);
        ui.note.setValue(cancelling && s.evre === "hazirlik" ? "<b>Vazgeçiliyor…</b> Süren adım bitince durur." : s.evre === "hazirlik" || s.kapsam !== "hepsi" ? "Ankamon şimdilik çalışıyor." + (s.kapsam === "hepsi" && this.__owner ? " İsterseniz vazgeçebilirsiniz." : "")
          : (/dönülüyor/.test(s.ileti || "") ? `<b>${T.esc(s.ileti)}</b> ` : "") + "Bilgisayarı kapatmayın. Elektrik kesilirse Ankamon açılınca önceki duruma kendiliğinden döner.");
        return;
      }
      this.__timer.stop();
      this.__finish(s);
    },

    __finish(s) {
      const T = ankamon.ui.backup.Text;
      const S = ankamon.theme.SemanticColor;
      const ui = this.__ui;
      const r = s.sonuc || {};
      const title = (role, text) => `<b style="font-size:15px;color:${S.status(role)}">${T.esc(text)}</b>`;
      const whole = s.kapsam === "hepsi";
      ui.close.set({ label: "Kapat", toolTip: null });
      if (s.evre === "bitti" && whole) {
        this.__win.setCaption("Yedeğe dönüldü");
        ui.title.setValue(title("ok", s.ileti));
        ui.note.setValue([
          r.gorev ? `${r.gorev} bekleyen görev iptal edildi.` : "",
          r.zamanlama ? `«Cihaz açılınca» çalışacak ${r.zamanlama} zamanlanmış görev durduruldu; gerekiyorsa yeniden açın.` : "",
          r.kapali_hesap ? `Sonradan kapattığınız ya da sildiğiniz ${r.kapali_hesap} kullanıcı kapalı geldi; gerekiyorsa Kullanıcılar'dan açın.` : "",
          r.yeni_sunucu && r.hesap ? `Eski Ankamon'daki ${r.hesap} kullanıcı da geldi; artık girmemesi gereken varsa Kullanıcılar'dan kapatın.` : "",
          "Bu tarihten sonra eklenen cihazları yeniden onaylamanız gerekebilir.",
          r.yeni_sunucu && !r.anahtar ? "<b>Cihazlara erişim anahtarı gelmedi</b>; cihazlara erişimi yeniden tanımlamanız gerekir (Ayarlar ▸ Cihaz erişimi)." : "",
          r.yeni_sunucu ? "Eski Ankamon hâlâ çalışıyorsa kapatın; iki Ankamon aynı cihazları yönetmesin." : "",
          (r.saklama || []).map(T.esc).join(" "),
          r.hesap_okunamadi ? "Şu anki kullanıcı kayıtları okunamadı; herkes yedekteki parolasıyla girer." : "",
          r.yedeksiz ? "Önceki durum yedeklenemedi; eski veriler 7 gün bu bilgisayarda saklanır. Gerekirse bu sürede destek alın."
            : "Önceki durum Geri dön listesinde «Geri dönmeden önce» adıyla duruyor."
        ].filter(Boolean).join("<br>"));
        ui.close.setLabel("Giriş ekranına git");
        this.__win.addListener("close", () => ankamon.ui.desktop.Mode.reload());
      } else if (s.evre === "bitti") {
        this.__win.setCaption("Veri geri getirildi");
        ui.title.setValue(title("ok", s.ileti));
        ui.note.setValue(`${Number(r.kayit || 0).toLocaleString("tr-TR")} kayıt geri geldi.` +
          (r.atlanan ? ` ${r.atlanan} kayıt, bağlı olduğu kayıt artık olmadığı için atlandı.` : "") +
          (r.birlikte && r.birlikte.length ? ` Birlikte dönenler: ${r.birlikte.map(T.esc).join(", ")}.` : "") +
          (r.dosyasiz ? " Bu yedekte dosyalar yoktu; yalnız kayıtlar döndü." : ""));
      } else if (s.evre === "vazgecildi") {
        ui.title.setValue(title("info", "Vazgeçildi. Hiçbir şey değişmedi."));
        ui.note.setValue("");
      } else if (s.evre === "geri-alinamadi") {
        this.__win.setCaption("Ankamon açılamadı");
        ui.title.setValue(title("bad", "Ankamon açılamadı."));
        ui.note.setValue(`Verileriniz ve yedekleriniz diskte duruyor. Bilgisayarı yeniden başlatın: açılırken önceki duruma dönülür. Düzelmezse destek alın.<br>Neden: ${T.esc(s.ileti)}<br>Kayıt no: ${T.esc(s.id)}`);
      } else {
        this.__win.setCaption("Yedeğe dönülemedi");
        ui.title.setValue(title("bad", "Yedeğe dönülemedi."));
        ui.note.setValue(`${s.evre === "geri-alindi" ? "Önceki duruma dönüldü, veri kaybı yok. " : /Hiçbir şey değişmedi/.test(s.ileti) ? "" : "Hiçbir şey değişmedi. "}Neden: ${T.esc(s.ileti)}` +
          (r.yedeksiz_olur ? "<br>Şu anki veriler okunamıyor; disk ya da veritabanı bozuk olabilir. Yine de dönmek isterseniz yedeği yeniden seçin, açılan pencerede bunun kutusu çıkar." : ""));
      }
      qx.event.message.Bus.dispatchByName("ankamon.backup.changed", s);
    }
  }
});
