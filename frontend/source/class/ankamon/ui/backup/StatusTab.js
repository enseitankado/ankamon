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
 * Sistem ▸ Yedekler ▸ Durum (kullanıcı isteği 2026-12-29): «bugün bilgisayar bozulsa ne kaybederim?» sorusunun yanıtı. Üstte tek cümlelik
 * sonuç ve «Şimdi yedekle»; altında yedeğin iki yeri ve kurtarma parolası; en altta her eklentinin verisinin yedekte olup olmadığı.
 * Saatler ve saklama Kurallar sekmesinde (ui.backup.SettingsTab), veri depoları «Ayrıntılar…» penceresindedir (ui.backup.DetailsWindow).
 */
qx.Class.define("ankamon.ui.backup.StatusTab", {
  extend: qx.ui.tabview.Page,

  statics: {
    /** Kopya bu kadar geride kalınca «eski» sayılır. */
    COPY_LATE_S: 3 * 86400,
    STATE: {
      ok: ["Yedekte", "Bütün verisi yedekte. Tek başına da geri getirilebilir."],
      whole: ["Yedekte (yalnız bütünüyle)", "Verisi yedekte, ama tek başına geri getirilemez; «Her şey» seçilince döner."],
      partial: ["Bir kısmı yedek dışı", ""],
      empty: ["Veri tutmuyor", "Bu eklentinin yedeklenecek verisi yok."],
      none: ["Henüz yedekte değil", "Son sağlam yedekte yok; sonraki yedeğe girer."]
    }
  },

  /** @param page {ankamon.page.Backups} */
  construct(page) {
    super("Durum");
    this.setUserData("key", "status");
    this.__page = page;
    this.set({ layout: new qx.ui.layout.VBox(10), padding: 8 });
    const T = ankamon.ui.backup.Text;
    const hero = this.__hero = new ankamon.ui.SectionCard({ icon: "shield", title: "Yükleniyor…" });
    const run = this.__run = hero.addToHead(T.button("Şimdi yedekle", "archive", page.canManage()
      ? "Ayarlar, kayıtlar, loglar, ölçümler ve dosyalar birlikte yedeklenir. Ankamon bu sırada çalışmaya devam eder."
      : "Yedek almak için bu ekranda «Yönetir» yetkisi gerekir."));
    run.addListener("execute", () => this.__backup());
    const more = hero.addToHead(T.button("Ayrıntılar…", null, "Her yedeğin son sonucu ve yedeğe girmeyenler"));
    more.addListener("execute", () => ankamon.ui.backup.DetailsWindow.open(page));
    this.add(hero);

    const grid = new qx.ui.layout.Grid(10, 10);
    [0, 1, 2].forEach(i => grid.setColumnFlex(i, 1));
    grid.setRowFlex(0, 1);
    const cards = new qx.ui.container.Composite(grid).set({ allowGrowY: false });
    this.__cards = {};
    [["here", "disk", "Bu bilgisayarda"], ["away", "server", "Başka yerde"], ["phrase", "key", "Kurtarma parolası"]].forEach(([key, icon, title], column) => {
      const card = new ankamon.ui.SectionCard({ icon, title }).set({ allowGrowY: true, width: 300, minWidth: 200 });
      const text = T.label("", { selectable: true });
      const bar = new qx.ui.container.Composite(new qx.ui.layout.Flow(8, 8));   // dar ekranda düğmeler alt satıra iner
      card.add(text, { flex: 1 });
      card.add(bar);
      cards.add(card, { row: 0, column });
      this.__cards[key] = { card, text, bar, buttons: "" };
    });
    this.__cards.away.text.setToolTip(ankamon.ui.ToolTipPolicy.wrapped("Her yedekten sonra bir kopyası buraya gönderilir. Kopyalar kurtarma parolasıyla kilitlidir."));
    this.__cards.phrase.text.setToolTip(ankamon.ui.ToolTipPolicy.wrapped("Ankamon'un dışına çıkan yedekleri ve cihazlara erişim anahtarını kilitler. Yeni bilgisayara geçerken bu parola istenir."));
    this.add(cards);

    this.add(T.label("<b>Yedekte neler var?</b>"));
    this.__table = page._createTable([
      { id: "title", label: "Bölüm", width: 200 },
      { id: "at", label: "Son yedek", width: 230 },
      { id: "state", label: "Durum", choices: true, cellHint: row => this.__hints[row[0]] || null }
    ], { prefsKey: "backups.sections.columns", filterable: true });
    this.add(this.__table, { flex: 1 });
  },

  members: {
    __page: null,
    __hero: null,
    __run: null,
    __cards: null,
    __table: null,
    __hints: {},
    __asked: 0,

    /** Kopya bu kadar geride kalınca «eski»: yedek her gün alınmıyorsa aradaki günler gecikme sayılmaz. */
    __copyLate: data => Math.max(ankamon.ui.backup.StatusTab.COPY_LATE_S, data.late),

    /** @param data {Map} GET /api/backups */
    show_(data) {
      const T = ankamon.ui.backup.Text;
      const F = ankamon.util.Format;
      const points = data.points || [];
      const good = points.find(p => p.saglam && !p.ileri) || points.find(p => p.saglam);   // ileri: saat yanlışken alınmış
      const copy = data.restore.kopya || {};
      const target = data.restore.hedef;
      const running = (data.status || {}).running;
      if (running) {
        this.__asked = 0;
      }
      this.__verdict(data, points, good, copy, target, running);

      const manage = this.__page.canManage();
      const busy = !!running || Date.now() - this.__asked < 15000;
      this.__run.setEnabled(manage && !busy && !data.restoring);

      const sound = points.filter(p => p.saglam);
      const total = Object.entries(data.files || {}).reduce((sum, entry) => sum + (entry[0] === "home" ? 0 : entry[1].bytes || 0), 0);
      const room = `${F.bytes(total)} yer kaplıyor, diskte ${F.bytes(data.disk.free)} boş`;
      this.__card("here", sound.length ? "ok" : "warn",
        (sound.length ? `${sound.length} sağlam yedek · en eskisi ${T.date(sound[sound.length - 1].alindi)}<br>` : "Sağlam yedek yok.<br>") + room,
        this.__page._can("diskusage") ? [["Yer aç…", "Eski yedekler Disk kullanımı ▸ Yedekler'den silinir. En yeni sağlam yedek silinemez.",
          () => qx.event.message.Bus.dispatchByName(ankamon.ui.Shell.OPEN_PAGE, { diskUsage: "backups" })]] : []);
      this.__away(data, copy, target);
      this.__phrase(data);

      const S = this.constructor.STATE;
      this.__hints = {};
      const rows = data.sections.map((s, i) => {
        const [label, hint] = S[s.state];
        this.__hints[i] = [hint, s.notes.length ? `Yedeğe girmeyen: ${s.notes.join(" · ")}` : "", s.with.length ? `Birlikte dönenler: ${s.with.join(", ")}` : "",
          s.key ? "" : "Kullanıcılar, cihazlar, ayarlar, görevler, loglar, ölçümler ve dosyalar."].filter(Boolean).join("\n");
        return [i, s.title, s.at ? T.dateAgo(s.at) : "—", running === "full" && s.state !== "empty" ? "Yedekleniyor" : label];
      });
      this.__table.getTableModel().setData(rows);
    },

    __verdict(data, points, good, copy, target, running) {
      const T = ankamon.ui.backup.Text;
      const now = Date.now() / 1000;
      const last = (data.status || {}).full;
      const failed = last && last.at && !last.ok && (!good || last.at > good.alindi);
      const newest = points.find(p => !p.ileri) || points[0];
      const damaged = newest && !newest.saglam ? newest.ileti || "denetimden geçmedi" : "";
      const reason = failed ? T.reason(last.message) : damaged && "son yedek denetimden geçmedi (ayrıntısı Geri dön sekmesinde)";
      // Kopya yeri ve harici diskler birlikte: en yeni kopya hangisindeyse o sayılır (damgalar sıralanabilir metin).
      const disks = data.disks.filter(d => d.stamp && d.stamp > (copy.son_damga || "")).sort((a, b) => (a.stamp < b.stamp ? 1 : -1));
      const newestCopy = disks.length ? disks[0].stamp : copy.son_damga;
      const copied = points.find(p => p.damga === newestCopy);
      const copyLate = !!good && !!newestCopy && good.alindi - (copied ? copied.alindi : (disks.length ? disks[0].at : copy.son_zaman) || 0) > this.__copyLate(data);
      const when = good ? T.dateAgo(good.alindi) : "yok";
      let [tone, title, text] = ["ok", "Verileriniz güvende", `Son yedek: ${when} · Başka yerdeki kopya: ${T.stamp(newestCopy)}`];
      if (!data.restore.hazir) {
        [tone, title, text] = ["info", "Yedek durumu okunamıyor", "Yedekleme hizmeti yanıt vermiyor. Sistem ▸ Altyapı ▸ Servisler'e bakın."];
      } else if (!data.policy.full.enabled) {
        [tone, title, text] = ["bad", "Otomatik yedek kapalı", `Son sağlam yedek: ${when}. Kurallar sekmesinden açın.`];
      } else if (reason || (good && now - good.alindi > data.late)) {
        [tone, title, text] = ["bad", "Yedek alınamıyor", `Son sağlam yedek: ${when}. Neden: ${reason || `yedekleme ${T.days(good.alindi)} gündür çalışmadı`}.`];
      } else if (!good) {
        [tone, title, text] = ["info", "Henüz yedek yok", `İlk yedek kendiliğinden alınacak: ${T.date(data.next)}`];
      } else if (!target && !data.disks.length) {
        [tone, title, text] = ["warn", "Yedek var, ama yalnız bu bilgisayarda", `Son yedek: ${when}. Bu bilgisayar bozulursa yedekler de kaybolur.`];
      } else if (!newestCopy || copyLate || (!disks.length && copy.ilk_hata && now - copy.ilk_hata > this.__copyLate(data))) {
        [tone, title, text] = ["warn", newestCopy ? "Yedek var, ama başka yerdeki kopya eski" : "Yedek var, ama başka yerde kopyası henüz yok",
          `Son yedek: ${when} · Son kopya: ${T.stamp(newestCopy)}`];
      }
      if (running) {
        const names = { config: "ayarlar ve kayıtlar", full: "bütün veriler", files: "dosyalar", denetim: "denetleniyor" };
        [tone, title, text] = [tone === "ok" ? "ok" : "info", tone === "ok" ? title : "Yeni yedek alınıyor", `Yedekleniyor: ${names[running] || running}`];
      } else if (Date.now() - this.__asked < 15000) {
        text = "Yedekleme başlıyor…";
      }
      this.__hero.setTitle(title);
      this.__hero.setText(text, tone);
    },

    __away(data, copy, target) {
      const T = ankamon.ui.backup.Text;
      const F = ankamon.util.Format;
      const owner = data.owner;
      if (!data.restore.hazir) {
        this.__card("away", "info", "Şu an okunamıyor.", []);
        return;
      }
      const disks = data.disks.map(d => `<b>${T.esc(d.name)}</b> (harici disk)<br>` + (d.running ? `Gönderiliyor, %${d.percent || 0}`
        : `${d.stamp ? `sonuncusu ${T.stamp(d.stamp)}` : "henüz yedek yok"}${d.paused ? " · durduruldu" : ""}`)).join("<br>");
      const open = data.disks.length ? [["Harici diskler", null, () => this.__page.openWith({ tab: "disk" })]] : [];
      const edit = () => ankamon.ui.backup.TargetWindow.open(data.restore, () => this.__page.refresh());
      if (!target && disks) {
        this.__card("away", data.disks.some(d => d.stamp && !d.paused) ? "ok" : "warn", disks,
          open.concat(owner ? [["Kopya yeri ekle…", "Ağdaki bir bilgisayara ya da ağ diskine de her yedekten sonra kendiliğinden kopya gönderilir.", edit]] : []));
        return;
      }
      if (!target) {
        this.__card("away", "warn", "Kopya yok. Bu bilgisayar bozulur ya da çalınırsa yedekler de gider." + (owner ? "" : ` ${T.OWNER_ACTION}`),
          owner ? [["Kopya yeri ekle…", "Ağdaki bir bilgisayara, ağ diskine ya da takılı bir USB diske her yedekten sonra kendiliğinden kopya gönderilir.", edit]] : []);
        return;
      }
      const place = `<b>${T.esc(target.yer)}</b>`;
      const n = (copy.noktalar || []).length;
      const buttons = owner ? [["Değiştir…", null, edit]] : [];
      let [tone, text] = ["ok", `${place}<br>${n} kopya · sonuncusu ${T.stamp(copy.son_damga)}` + (copy.bos ? ` · orada ${F.bytes(copy.bos)} boş` : "")];
      if (copy.suruyor) {
        [tone, text] = ["info", `${place}<br>Kopya gönderiliyor, %${copy.yuzde || 0}`];
      } else if (copy.hata) {
        const old = Date.now() / 1000 - (copy.ilk_hata || 0) > this.__copyLate(data);
        [tone, text] = [old ? "bad" : "warn", old ? `${place}<br>${T.days(copy.ilk_hata)} gündür kopya gönderilemiyor. ${T.esc(copy.hata)}`
          : `${place}<br>Son deneme başarısız: ${T.esc(copy.hata)} Kendiliğinden yeniden denenecek.`];
        if (this.__page.canManage()) {
          buttons.unshift(["Yeniden dene", null, () => this.__send()]);
        }
      } else if (!copy.son_damga) {
        [tone, text] = ["info", `${place}<br>İlk kopya gönderilmeyi bekliyor.`];
      }
      this.__card("away", tone, disks ? `${text}<br>${disks}` : text, buttons.concat(open));
    },

    __phrase(data) {
      const T = ankamon.ui.backup.Text;
      const P = ankamon.ui.backup.PhraseWindow;
      const state = data.restore.parola || { durum: "yok" };
      const done = () => this.__page.refresh();
      if (!data.restore.hazir) {
        this.__card("phrase", "info", "Şu an okunamıyor.", []);
      } else if (state.durum === "var") {
        this.__card("phrase", "ok", `Belirlendi: ${T.date(state.zaman)}. Yazılı bir kopyasını ayrı bir yerde tutun.`,
          data.owner ? [["Göster / yazdır…", null, () => P.show()], ["Değiştir…", null, () => P.open(true, done)]] : []);
      } else {
        this.__card("phrase", "warn", state.durum === "yeniden" ? "Yeniden girin. Cihaz güveni'nde belirlenen parola yedekler için de gerekiyor."
          : "Belirlenmedi. Yedekler başka yere kopyalanamaz ve indirilemez." + (data.owner ? "" : ` ${T.OWNER_ACTION}`), data.owner ? [[state.durum === "yeniden" ? "Gir…" : "Belirle…", null, () => P.open(false, done)]] : []);
      }
    },

    /** Kart yazısı ve düğmeleri; düğmeler yalnız değişince yeniden kurulur (5 sn'lik yenilemede odak kaybolmasın). */
    __card(key, tone, html, buttons) {
      const c = this.__cards[key];
      c.text.setValue(html);
      c.card.setText("", tone);
      c.actions = buttons.map(b => b[2]);
      const signature = buttons.map(b => b[0]).join("|");
      if (signature !== c.buttons) {
        c.buttons = signature;
        c.bar.removeAll().forEach(b => b.destroy());
        buttons.forEach(([label, tip], i) => {
          const b = ankamon.ui.backup.Text.button(label, null, tip);
          b.addListener("execute", () => c.actions[i]());
          c.bar.add(b);
        });
        c.bar.setVisibility(buttons.length ? "visible" : "excluded");
      }
    },

    async __backup() {
      this.__run.setEnabled(false);
      try {
        await ankamon.io.Api.post("/backups/run", { kind: "full" });
        this.__asked = Date.now();
        ankamon.ui.Toast.show("Yedekleme başlıyor.", { kind: "info" });
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
      this.__page.refresh();
    },

    async __send() {
      try {
        await ankamon.io.Api.post("/restore/send");
        ankamon.ui.Toast.show("Kopya yeniden deneniyor.", { kind: "info" });
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
      this.__page.refresh();
    }
  }
});
