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
 * Sistem ▸ Yedekler ▸ Harici disk (kullanıcı isteği 2026-12-30): bu bilgisayara takılı diskler — kapasite, dolu ve boş alan, sağlık — ve
 * bunlardaki yedekleme noktaları. Noktası olan diske seçilen yedekler ve kayıtlar kendiliğinden gönderilir (worker restorepoint/diskpoints.py);
 * neyin gönderilebildiğini çekirdek ve eklentilerin backup.json'ı bildirir. Disk yalnız iş sürerken açılır: sekme görünürken bir kez taranır,
 * sonra 5 saniyede bir yalnız son durum okunur.
 */
qx.Class.define("ankamon.ui.backup.DiskTab", {
  extend: qx.ui.tabview.Page,

  statics: {
    /** Bundan eski tarama sekme açılınca yenilenir. */
    SCAN_MS: 120000,
    /** Sağlık düzeyi → [kısa yazı, renk]. SSD'de kalan ömür yüzdesi de yazılır; dönen diskin böyle bir ölçüsü yoktur. */
    HEALTH: { ok: ["Sağlam", "ok"], info: ["Sağlam", "ok"], warn: ["Dikkat", "warn"], bad: ["Arıza riski", "bad"], yok: ["Bilgi yok", "muted"] },

    /** @param h {Map?} {duzey, omur, ozet} → {text, tone} */
    health(h) {
      const [word, tone] = this.HEALTH[(h || {}).duzey] || this.HEALTH.yok;
      return { text: h && typeof h.omur === "number" ? `%${h.omur} · ${word}` : word, tone };
    },

    title: disk => (disk.etiket ? `${disk.ad} (${disk.etiket})` : disk.ad)
  },

  /** @param page {ankamon.page.Backups} */
  construct(page) {
    super("Harici disk");
    this.setUserData("key", "disk");
    this.__page = page;
    this.set({ layout: new qx.ui.layout.VBox(10), padding: 8 });
    const T = ankamon.ui.backup.Text;
    const head = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
    head.add(T.label("USB disk, ikinci iç disk ya da bellek takın; seçtiğiniz yedekler oraya da gitsin. Kopyalar kurtarma parolasıyla kilitlidir.", { alignY: "middle" }), { flex: 1 });
    this.__again = T.button("Yenile", "refresh", "Diskleri yeniden arar, boş yerlerini ve sağlıklarını okur.");
    this.__again.addListener("execute", () => this.__scan(true));
    head.add(this.__again);
    this.add(head);
    this.__note = T.label("", { textColor: "app-muted", visibility: "excluded" });
    this.add(this.__note);
    this.__list = new qx.ui.container.Composite(new qx.ui.layout.VBox(10)).set({ paddingRight: 6 });
    this.add(new qx.ui.container.Scroll(this.__list), { flex: 1 });
    this.__cards = [];
    this.addListener("appear", () => this.__open());
    ankamon.theme.SemanticColor.onThemeChange(this, () => this.__draw());
  },

  members: {
    __page: null,
    __again: null,
    __note: null,
    __list: null,
    __cards: null,
    __data: null,
    __shape: "",
    __scanning: false,
    __loading: false,

    /** Sayfanın 5 saniyelik yenilemesi. */
    show_() {
      if (this.isSeeable() && !this.__scanning) {
        this.__load();
      }
    },

    async __open() {
      await this.__load();
      const at = this.__data && this.__data.scanned;
      if (!this.isDisposed() && (!at || Date.now() - at * 1000 > this.constructor.SCAN_MS)) {
        this.__scan(false);
      }
    },

    async __load() {
      if (this.__loading) {
        return;
      }
      this.__loading = true;
      try {
        const data = await ankamon.io.Api.get("/backups/disks");
        if (!this.isDisposed()) {
          this.__show(data);
        }
      } catch (e) {
        this.__say(e.message, "error");
      } finally {
        this.__loading = false;
      }
    },

    async __scan(fresh) {
      if (this.__scanning) {
        return;
      }
      this.__scanning = true;
      this.__again.setEnabled(false);
      this.__say(`${ankamon.ui.JobSpinner.html()} Diskler aranıyor, boş yer ve sağlık okunuyor…`, "app-muted", true);
      try {
        const data = await ankamon.io.Api.post("/backups/disks/scan", { fresh });
        this.__say("");
        if (!this.isDisposed()) {
          this.__show(data);
        }
      } catch (e) {
        this.__say(e.message, "error");
      } finally {
        this.__scanning = false;
        if (!this.isDisposed()) {
          this.__again.setEnabled(true);
        }
      }
    },

    __say(text, color, html) {
      if (!this.isDisposed()) {
        this.__note.set({ value: html ? text : ankamon.ui.backup.Text.esc(text), textColor: color || "app-muted", visibility: text ? "visible" : "excluded" });
      }
    },

    /** Diskler ve takılı olmayan noktalar tek listede; kart düzeni yalnız biçim değişince yeniden kurulur (odak ve açık ipucu kaybolmasın). */
    __show(data) {
      this.__data = data;
      const points = new Map(data.points.map(p => [p.disk_id, p]));
      const rows = data.disks.map(disk => ({ disk, point: points.get(disk.kimlik) || null }));
      const here = new Set(data.disks.map(d => d.kimlik));
      data.points.filter(p => !here.has(p.disk_id)).forEach(point => rows.push({ disk: null, point }));
      const manage = this.__page.canManage();
      const shape = JSON.stringify([data.owner, manage, rows.map(r => [r.disk ? r.disk.kimlik || r.disk.ad : "", r.disk && !!r.disk.engel, r.point && r.point.id])]);
      if (shape !== this.__shape) {
        this.__shape = shape;
        this.__list.removeAll().forEach(w => w.destroy());
        this.__cards = rows.map(row => this.__card(row, manage, data.owner));
        this.__cards.forEach(c => this.__list.add(c.card));
        if (!rows.length && data.scanned) {
          this.__list.add(this.__empty());
        }
      }
      this.__cards.forEach((c, i) => Object.assign(c.row, rows[i]));
      this.__draw();
    },

    __empty() {
      const card = new ankamon.ui.SectionCard({ icon: "usb", title: "Takılı başka disk yok", tone: "info",
        text: "Ankamon'un kurulu olduğu disk burada görünmez: aynı diskteki kopya disk bozulunca işe yaramaz." });
      card.add(ankamon.ui.backup.Text.label("Diski bu bilgisayara takıp «Yenile»ye basın. NTFS, exFAT, ext4 ve FAT32 biçimli diskler kullanılabilir.", { marginLeft: 50 }));
      return card;
    },

    __card(row, manage, owner) {
      const T = ankamon.ui.backup.Text;
      const { disk, point } = row;
      const card = new ankamon.ui.SectionCard({ icon: !disk || disk.baglanti === "USB" ? "usb" : "disk", title: disk ? this.constructor.title(disk) : point.name });
      const out = { card, row: Object.assign({}, row), body: null, send: null };
      const add = (label, icon, tip, run, enabled = true) => {
        const b = card.addToHead(T.button(label, icon, tip)).set({ enabled });
        b.addListener("execute", () => run(out.row));
        return b;
      };
      const mine = tip => (owner ? tip : T.OWNER_ACTION);
      const usable = disk && !disk.engel;
      if (point) {
        out.send = add("Şimdi gönder", "upload", manage ? "Yeni ve değişen yedekleri hemen gönderir. Beklemezseniz de kendiliğinden gönderilir." : "Bunun için bu ekranda «Yönetir» yetkisi gerekir.",
          r => this.__send(r), manage && !!usable);
        add("Yedekler…", "archive", mine("Diskteki yedekler: geri dönme, geri koyma ve silme."), r => ankamon.ui.backup.DiskInventoryWindow.open(this.__page, r.point), owner && !!usable);
      } else if (usable) {
        add("Yedekleme noktası oluştur…", "plus", mine("Hangi yedeklerin bu diske gideceğini seçersiniz; gerisi kendiliğinden yürür."), r => this.__edit(r), owner);
      }
      if (usable) {
        add("Dosyalar…", "folder", mine("Diskteki klasörler ve boyutları"), r => ankamon.ui.backup.DiskFilesWindow.open(this.__page, r.disk, r.point && r.point.folder), owner);
      }
      if (point) {
        add("Düzenle…", "edit", mine("Neler gönderilir, kaç gün saklanır; noktayı durdurma ve kaldırma."), r => this.__edit(r), owner);
      }
      out.body = T.label("", { selectable: true, marginLeft: 50, visibility: "excluded" });
      card.add(out.body);
      return out;
    },

    __draw() {
      this.__cards.forEach(c => {
        const [text, tone] = this.__state(c.row);
        c.card.setText(text, tone);
        const html = this.__html(c.row);
        if (c.body.getValue() !== html) {
          c.body.set({ value: html, visibility: html ? "visible" : "excluded" });
        }
        const health = c.row.disk && c.row.disk.saglik;
        const tip = [health && health.ozet, c.row.disk && c.row.disk.sorun].filter(Boolean).join("\n");
        c.body.setToolTip(tip ? ankamon.ui.ToolTipPolicy.wrapped(tip) : null);
        if (c.send) {
          c.send.setEnabled(this.__page.canManage() && !!c.row.disk && !c.row.disk.engel && !c.row.point.state.suruyor);
        }
      });
    },

    /** Kartın durum satırı ve rengi. */
    __state({ disk, point }) {
      const T = ankamon.ui.backup.Text;
      const kind = disk ? [disk.baglanti === "USB" ? "USB" : "İç disk", (disk.saglik || {}).tur, disk.bicim].filter(Boolean).join(" · ") : "";
      if (disk && disk.engel) {
        return [`${kind ? `${kind} · ` : ""}Kullanılamıyor: ${disk.engel}.`, "warn"];
      }
      if (!point) {
        const risk = disk.saglik && disk.saglik.duzey === "bad";
        return [`${kind} · ${risk ? "Bu diske güvenmeyin: arıza belirtisi var." : "Yedekleme noktası yok."}`, risk ? "bad" : "info"];
      }
      const s = point.state;
      const last = s.son_zaman ? `son gönderim ${T.dateAgo(s.son_zaman)}` : "henüz bir şey gönderilmedi";
      if (s.suruyor) {
        return [`Gönderiliyor: ${s.suruyor}, %${s.yuzde || 0}`, "info"];
      }
      if (point.paused) {
        return [`Gönderme durduruldu · ${last}`, "warn"];
      }
      if (!disk) {
        return [`Takılı değil · ${last}. Takılınca kendiliğinden gönderilir.`, "info"];
      }
      if (s.hata) {
        return [`Son deneme başarısız: ${s.hata} Kendiliğinden yeniden denenecek.`, "bad"];
      }
      if (disk.saglik && disk.saglik.duzey === "bad") {
        return [`Disk arıza belirtisi gösteriyor; yedeği başka diske de alın · ${last}`, "bad"];
      }
      return [`${kind} · ${last}`, s.son_zaman ? "ok" : "info"];
    },

    __html({ disk, point }) {
      const F = ankamon.util.Format;
      const S = ankamon.theme.SemanticColor;
      const T = ankamon.ui.backup.Text;
      const esc = T.esc;
      if (disk && disk.engel) {
        return "";
      }
      const parts = [];
      const total = disk ? disk.toplam : point.state.toplam;
      const free = disk ? disk.bos : point.state.bos;
      if (total) {
        const used = total - free;
        const mine = Math.min(used, (disk && disk.ankamon) || 0);
        const pct = n => Math.max(0, Math.min(100, n * 100 / total));
        const full = free < total * 0.1;
        const seg = (n, color) => (n > 0 ? `<div style="width:${pct(n).toFixed(2)}%;min-width:2px;background:${color}"></div>` : "");
        parts.push(`<div style="display:flex;height:10px;max-width:680px;border-radius:5px;overflow:hidden;background:${S.tint("muted", 0.2)}">` +
          seg(mine, S.status("info")) + seg(used - mine, full ? S.status("warn") : S.tint("muted", 0.7)) + "</div>");
        const facts = [["Kapasite", F.bytes(total)], ["Dolu", `${F.bytes(used)} (%${Math.round(pct(used))})`], ["Boş", F.bytes(free), full ? "warn" : null]];
        if (point && mine) {
          facts.push(["Ankamon yedekleri", F.bytes(mine), "info"]);
        }
        if (disk) {
          const h = this.constructor.health(disk.saglik);
          facts.push(["Sağlık", h.text, h.tone]);
          const extra = disk.saglik || {};
          if (extra.sicaklik) {
            facts.push(["Sıcaklık", `${extra.sicaklik} °C`]);
          }
          if (extra.saat) {
            facts.push(["Çalışma", `${Number(extra.saat).toLocaleString("tr-TR")} saat`]);
          }
        }
        parts.push(`<div style="display:flex;flex-wrap:wrap;gap:6px 26px;margin-top:8px">${facts.map(([name, value, tone]) =>
          `<span style="white-space:nowrap"><span style="opacity:.7">${name}</span> <b${tone && tone !== "info" ? ` style="color:${S.status(tone)}"` : ""}>${esc(value)}</b></span>`).join("")}</div>`);
      } else if (disk && disk.sorun) {
        parts.push(`<span style="color:${S.status("warn")}">${esc(disk.sorun)}</span>`);
      }
      if (point) {
        const names = new Map((this.__data.contents || []).map(c => [c.anahtar, c.ad]));
        const s = point.state;
        const lines = point.contents.map(key => {
          const c = key === "noktalar" ? { adet: (s.noktalar || []).length, boyut: (s.noktalar || []).reduce((sum, n) => sum + n.boyut, 0) } : (s.icerik || {})[key];
          const newest = key === "noktalar" && s.noktalar && s.noktalar.length ? ` · en yenisi ${T.stamp(s.noktalar[0].damga)}` : "";
          return `${esc(names.get(key) || key)}: <b>${c && c.adet ? `${Number(c.adet).toLocaleString("tr-TR")} ${key === "noktalar" ? "yedek" : "dosya"}, ${F.bytes(c.boyut)}` : "—"}</b>${newest}`;
        });
        parts.push(`<div style="margin-top:8px"><span style="opacity:.7">Klasör</span> ${esc(point.folder)} · <span style="opacity:.7">saklanan</span> son ${point.keep_days} gün</div>` + T.list(lines));
      }
      return parts.join("");
    },

    __edit(row) {
      ankamon.ui.backup.DiskPointWindow.open(this.__data, row, () => this.__load());
    },

    async __send({ point }) {
      try {
        await ankamon.io.Api.post(`/backups/disks/${point.id}/send`);
        ankamon.ui.Toast.show("Diske gönderme başladı.", { kind: "info" });
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      }
      this.__load();
    }
  }
});
