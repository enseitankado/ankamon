/* ************************************************************************

   SPDX-License-Identifier: AGPL-3.0-or-later
   Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi
   Copyright (C) 2026 Özgür Koca <ozgurkoca@gmail.com> — https://github.com/enseitankado/ankamon
   Bu dosya AGPL-3.0-or-later ile lisanslıdır (bkz. LICENSE).

************************************************************************ */

/**
 * Sistem → Güncelle (kullanıcı isteği 2026-12-12): Ankamon ve eklentilerin uzak depodaki yeni sürümünü gösterir; «Güncelle»
 * yöneticinin elle başlattığı güncellemedir (uzak depodan çek → imajı derle → canlıya al; başarısızsa önceki sürüme dön).
 * Asıl işi ana makinedeki yardımcı yapar (backend Core\UpdateControl, Api\UpdateApi, install.sh ankamon-update); güncelleme
 * sırasında Ankamon yeniden başlar, bu sekme bağlantı gelene kadar kendiliğinden yoklamayı sürdürür.
 *
 * İki görünüm (kullanıcı isteği 2026-12-12):
 *  - SADE (varsayılan, son kullanıcı): bileşen başına bir kart ızgarası (yüklü / son sürüm numarası, durum) ve altında
 *    «Yenilikler» — sürüm notları (scripts/ankamon-surum.py'nin yazdığı CHANGELOG.md maddeleri). Commit kodu, commit konusu ve
 *    güncelleme günlüğü gösterilmez.
 *  - AYRINTILI: tablo, commit listesi ve güncelleme günlüğü; yalnız ayrıcalıklı kip (god mode) açıkken. Çekirdek eklentiyi adıyla
 *    bilmez: genel "ext.privilegedFeature" kancasıyla sorar (bkz. ankamon.ext.Extensions).
 */
qx.Class.define("ankamon.ui.system.Update", {
  extend: ankamon.ui.system.Tab,

  construct(page) {
    super(page, "Güncelle");
    // İçerik sırayla: bildirimler · sade görünümün kartları ve yenilikleri · ayrıntılı görünüm.
    const rich = () => new qx.ui.basic.Label("").set({ rich: true, selectable: true, allowGrowX: true });
    this.__banner = rich();
    this.__news = rich();
    this.__label = rich();
    this.__grid = new qx.ui.container.Composite(new qx.ui.layout.Flow(12, 12)).set({ paddingTop: 4 });
    const content = new qx.ui.container.Composite(new qx.ui.layout.VBox(6));
    [this.__banner, this.__grid, this.__news, this.__label].forEach(w => content.add(w));
    const scroll = new qx.ui.container.Scroll(content);
    // Flow'un VBox içinde sarması için genişliği kaydırma alanına kilitlenir (bkz. page.Dashboard'daki aynı not).
    scroll.addListener("resize", e => {
      const width = e.getData().width;
      if (width) {
        this.__grid.setWidth(Math.max(0, width - 28));
      }
    });
    qx.event.message.Bus.subscribe(ankamon.ext.Extensions.CHANGED, this.__onExtChanged, this);

    this.__check = new qx.ui.form.Button("Yeni sürümü denetle").set({ allowGrowY: false });
    this.__run = new qx.ui.form.Button("Güncelle").set({ allowGrowY: false });
    this.__check.addListener("execute", () => this.__doCheck());
    this.__run.addListener("execute", () => this.__doRun());
    this._bar.add(this.__check);
    this._bar.add(this.__run);
    this._bar.show();
    this.add(scroll, { flex: 1 });
    // Sekme görünmezken yoklama durur.
    this.addListener("disappear", () => this.__stopPoll());
  },

  statics: {
    // Ayrıntılı görünümün durum metinleri.
    STATES: {
      uptodate: ["Güncel", "ok"],
      available: ["Yeni sürüm var", "warn"],
      dirty: ["Bu sunucuda elle değiştirilmiş — güncellenmez", "bad"],
      "fetch-failed": ["Uzak depoya ulaşılamadı", "bad"],
      "no-upstream": ["Uzak dal izlenmiyor — güncellenmez", "bad"],
      diverged: ["Yerelde ek değişiklik var — güncellenmez", "bad"]
    },
    // Sade görünümün durum metinleri: iç ayrıntı (elle değiştirilmiş, uzak dal …) yok.
    SIMPLE_STATES: {
      uptodate: ["Güncel", "ok"],
      available: ["Yeni sürüm var", "warn"],
      dirty: ["Güncellenemiyor", "bad"],
      "fetch-failed": ["Denetlenemedi", "bad"],
      "no-upstream": ["Güncellenemiyor", "bad"],
      diverged: ["Güncellenemiyor", "bad"]
    },
    CARD_WIDTH: 270,
    CARD_HEIGHT: 108
  },

  members: {
    __banner: null,
    __grid: null,
    __news: null,
    __gridSig: null,
    __label: null,
    __check: null,
    __run: null,
    __timer: null,
    __lastData: null,
    __waitingRestart: false,

    _statusText() {
      return "";
    },

    /** Ayrıntılı görünüm (commit kodları, tablo, günlük) yalnız ayrıcalıklı kip açıkken. */
    __details() {
      return ankamon.ext.Extensions.handle("ext.privilegedFeature", "system.update.details");
    },

    /** Ayrıcalıklı kip açılıp kapanınca görünüm sayfa yenilenmeden yeniden çizilir. */
    __onExtChanged() {
      if (!this.isDisposed() && this.__lastData) {
        this.__render(this.__lastData);
      }
    },

    /** "2026-12-12" → "12.12.2026" (biçim tanınmazsa olduğu gibi). */
    __date(iso) {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
      return m ? `${m[3]}.${m[2]}.${m[1]}` : iso || "";
    },

    async _load() {
      await this.__refresh();
    },

    async __refresh() {
      let d = await ankamon.io.Api.get("/system/update");
      // Sunucu yardımcısı yoksa kullanıcıdan komut istenmez: Ankamon kendisi kurdurur (oturumda bir kez denenir).
      if (!d.installed && d.can_install_helper && !this.__helperTried && this._page._can("system.update.manage")) {
        this.__helperTried = true;
        try {
          d = await ankamon.io.Api.post("/system/update/helper", {});
        } catch (e) {
          // kurulamadı: aşağıda açıklama gösterilir
        }
      }
      this.__waitingRestart = false;
      this.__render(d);
    },

    /** Güncelleme ya da istek sürerken 3 sn'de bir durumu yeniler; Ankamon yeniden başlarken hata yutulur. */
    __startPoll() {
      if (this.__timer) {
        return;
      }
      this.__timer = window.setInterval(async () => {
        if (this.isDisposed() || !this.isSeeable()) {
          return;
        }
        try {
          await this.__refresh();
        } catch (e) {
          // Yeni sürüm açılırken API kısa süre yanıt vermez: yoklama sürer.
          if (this.__lastData && this.__lastData.run.state === "running") {
            this.__waitingRestart = true;
            this.__render(this.__lastData);
          }
        }
      }, 3000);
    },

    __stopPoll() {
      if (this.__timer) {
        window.clearInterval(this.__timer);
        this.__timer = null;
      }
    },

    async __doCheck() {
      this.__check.setEnabled(false);
      try {
        const d = await ankamon.io.Api.post("/system/update/check", {});
        this.__render(d);
        // Denetim ana makinede arka planda çalışır: sonuç gelene dek (en çok ~1 dk) yoklanır.
        const before = d.checked_at;
        this.__pollUntil(() => this.__lastData && this.__lastData.checked_at !== before, 60);
      } catch (e) {
        ankamon.ui.Dialog.error(e);
      } finally {
        this.__check.setEnabled(true);
      }
    },

    async __pollUntil(done, seconds) {
      const end = Date.now() + seconds * 1000;
      while (Date.now() < end && !this.isDisposed()) {
        await new Promise(r => window.setTimeout(r, 2000));
        try {
          await this.__refresh();
        } catch (e) {
          return;
        }
        if (done()) {
          return;
        }
      }
    },

    async __doRun() {
      const d = this.__lastData;
      const names = d ? d.items.filter(i => i.state === "available").map(i => qx.bom.String.escape(i.title)).join(", ") : "";
      const ok = await ankamon.ui.Dialog.confirm(
        `<b>${names}</b> uzak depodaki son sürüme güncellenecek ve canlıya alınacak.<br><br>` +
        "Önce veritabanı yedeği alınır, yeni sürüm indirilip derlenir (birkaç dakika sürebilir) ve Ankamon kısa süre yeniden başlar; " +
        "bu sırada açık oturumlar bağlantıyı kaybedebilir, sayfa kendiliğinden yeniden bağlanır. " +
        "Yeni sürüm sağlıklı açılmazsa önceki sürüme otomatik dönülür.", "Güncelle");
      if (!ok) {
        return;
      }
      this.__run.setEnabled(false);
      try {
        const res = await ankamon.io.Api.post("/system/update/run", { confirm: true });
        this.__render(res);
      } catch (e) {
        ankamon.ui.Dialog.error(e);
        this.__run.setEnabled(true);
      }
    },

    __render(d) {
      this.__lastData = d;
      const details = this.__details();
      const busy = d.run.state === "running" || d.pending;
      const canManage = this._page._can("system.update.manage");
      this.__check.setEnabled(canManage && d.installed && !busy);
      this.__run.setEnabled(canManage && d.installed && !busy && d.available > 0);
      this.__check.setToolTipText(canManage ? null : "Güncelle: yalnız Görür yetkiniz var.");
      this.__run.setToolTipText(canManage ? (d.available > 0 ? null : "Güncellenecek yeni sürüm yok.") : "Güncelle: yalnız Görür yetkiniz var.");
      if (busy) {
        this.__startPoll();
      } else {
        this.__stopPoll();
      }

      this.__banner.setValue(this.__bannerHtml(d, busy, details));
      if (details) {
        this.__grid.exclude();
        this.__news.exclude();
        this.__label.show();
        this.__label.setValue(this.__detailsHtml(d));
      } else {
        this.__label.exclude();
        this.__grid.show();
        this.__news.show();
        this.__renderCards(d);
        this.__news.setValue(this.__newsHtml(d));
      }
    },

    /** İki görünümde ortak bildirim satırları; sade görünümde iç ayrıntı (günlük gönderimi) verilmez. */
    __bannerHtml(d, busy, details) {
      const esc = qx.bom.String.escape;
      const F = ankamon.util.Format;
      const H = ankamon.ui.system.Html;
      let html = "";
      if (!d.installed) {
        html += `<p>${H.badge("Güncelleme için gereken sunucu yardımcısı kurulu değil ve kendiliğinden kurulamadı. Lütfen sistem yöneticisine başvurun.", "bad")}</p>`;
      }
      if (busy) {
        html += `<p>${H.badge(this.__waitingRestart
          ? "Güncelleme sürüyor — Ankamon yeniden başlıyor, bağlantı bekleniyor…"
          : "Güncelleme sürüyor… " + (d.run.message || ""), "warn")}</p>`;
      } else if (d.run.state === "ok") {
        html += `<p>${H.badge("Son güncelleme tamamlandı (" + F.dateTime(d.run.finished) + ")", "ok")}</p>`;
      } else if (d.run.state === "error") {
        const when = d.run.finished ? " (" + F.dateTime(d.run.finished) + ")" : "";
        html += `<p>${H.badge(details
          ? "Son güncelleme başarısız: " + (d.run.message || "") + when
          : "Son güncelleme tamamlanamadı" + when + ". Sistem önceki sürümüyle çalışmaya devam ediyor olmalı; sorun sürerse sistem yöneticisine başvurun.", "bad")}</p>`;
      }
      if (d.installed && !busy) {
        html += `<p>${d.available > 0
          ? H.badge(`${d.available} bileşenin yeni sürümü var.`, "warn")
          : H.badge(d.checked_at ? "Her şey güncel." : "Henüz denetlenmedi.", d.checked_at ? "ok" : "idle")}` +
          (d.checked_at ? ` <span style="opacity:.7">Son denetim: ${esc(F.dateTime(d.checked_at))}; sistem her gün kendiliğinden de denetler.</span>` : "") + "</p>";
        if (!d.items.length) {
          html += '<p style="opacity:.75">Denetim sonucu henüz yok; «Yeni sürümü denetle»ye basın.</p>';
        }
      }
      return html;
    },

    // ---- Sade görünüm ---------------------------------------------------------------------------------------------

    /** Kartları yalnız içerik değiştiyse yeniden kurar (ilerleme yoklaması 3 sn'de bir çizer; titremesin). */
    __renderCards(d) {
      const sig = JSON.stringify(d.items.map(i => [i.name, i.title, i.kind, i.state, i.current_version, i.latest_version]));
      if (sig === this.__gridSig) {
        return;
      }
      this.__gridSig = sig;
      (this.__grid.removeAll() || []).forEach(w => w.dispose());
      d.items.forEach(i => this.__grid.add(this.__card(i)));
    },

    /** Tek bileşen kartı: ad, durum, yüklü ve son sürüm. Sabit boyutlu (Flow'da değişken yükseklik güvenilmez). */
    __card(i) {
      const C = ankamon.ui.system.Update;
      const esc = qx.bom.String.escape;
      const H = ankamon.ui.system.Html;
      const [text, kind] = C.SIMPLE_STATES[i.state] || [i.state, "idle"];
      const card = new qx.ui.container.Composite(new qx.ui.layout.VBox(4)).set({
        width: C.CARD_WIDTH, minWidth: C.CARD_WIDTH, maxWidth: C.CARD_WIDTH,
        height: C.CARD_HEIGHT, minHeight: C.CARD_HEIGHT, maxHeight: C.CARD_HEIGHT,
        allowGrowX: false, allowGrowY: false, padding: [10, 14], backgroundColor: "surface",
        decorator: new qx.ui.decoration.Decorator().set({ radius: 10, width: 1, color: "app-border" })
      });
      const head = new qx.ui.container.Composite(new qx.ui.layout.HBox(6).set({ alignY: "middle" }));
      const title = new qx.ui.basic.Label(i.title).set({ font: "bold", allowGrowX: true });
      title.setToolTipText(esc(i.title));
      head.add(title, { flex: 1 });
      if (i.kind === "ext") {
        head.add(new qx.ui.basic.Label('<span style="opacity:.6;font-size:11px">Eklenti</span>').set({ rich: true, allowGrowX: false }));
      }
      card.add(head);

      // Son sürüm: yeni sürüm varsa uzaktaki; değilse kurulu olan (yerel kopya uzaktan ileride olabilir).
      const latest = i.state === "available" ? i.latest_version : i.current_version;
      const row = (label, v) => `<div><span style="opacity:.7">${label}</span> <b>${esc(v)}</b></div>`;
      let body = `<div>${H.badge(text, kind)}</div>`;
      if (i.current_version || latest) {
        body += (i.current_version ? row("Yüklü sürüm", i.current_version) : "") + (latest ? row("Son sürüm", latest) : "");
      } else {
        body += '<div style="opacity:.6">Sürüm numarası verilmemiş</div>';
      }
      card.add(new qx.ui.basic.Label(body).set({ rich: true, wrap: false, allowGrowX: true }));
      // Güncellenemeyen bileşenin nedeni yalnız ipucunda (sade görünümde iç ayrıntı yok).
      if (kind === "bad") {
        card.setToolTipText(esc((C.STATES[i.state] || [i.state])[0]));
      }
      return card;
    },

    /** «Yenilikler»: yeni sürümü olan bileşenlerin sürüm notları; sürüm numarası verilmemiş değişiklikler genel bir cümleyle. */
    __newsHtml(d) {
      const esc = qx.bom.String.escape;
      const avail = d.items.filter(i => i.state === "available");
      if (!avail.length) {
        return "";
      }
      let html = '<div style="margin:12px 0 0;font-size:14px"><b>Yenilikler</b></div>';
      avail.forEach(i => {
        html += `<div style="margin:10px 0 0"><b>${esc(i.title)}</b></div>`;
        if (!i.releases || !i.releases.length) {
          html += '<div style="opacity:.8">Küçük iyileştirmeler ve düzeltmeler.</div>';
          return;
        }
        i.releases.forEach(r => {
          html += `<div style="margin:6px 0 0">Sürüm <b>${esc(r.version)}</b>` +
            (r.date ? ` <span style="opacity:.6">· ${esc(this.__date(r.date))}</span>` : "") + "</div>" +
            (r.notes.length ? `<ul style="margin:2px 0 0 18px;padding:0">${r.notes.map(n => `<li>${esc(n)}</li>`).join("")}</ul>` : "");
        });
      });
      return html;
    },

    // ---- Ayrıntılı görünüm (god mode) -----------------------------------------------------------------------------

    __detailsHtml(d) {
      const esc = qx.bom.String.escape;
      const H = ankamon.ui.system.Html;
      const S = ankamon.ui.system.Update.STATES;
      let html = "";
      if (d.items.length) {
        const th = "padding:4px 14px 4px 0;text-align:left;border-bottom:1px solid #ccc";
        html += `<table style="border-collapse:collapse"><tr><th style="${th}">Bileşen</th><th style="${th}">Sürüm</th>` +
          `<th style="${th}">Kurulu</th><th style="${th}">Uzak depodaki son</th><th style="${th}">Durum</th></tr>` +
          d.items.map(i => {
            const [text, kind] = S[i.state] || [i.state, "idle"];
            const td = "padding:3px 14px 3px 0;vertical-align:top";
            const ver = (sha, subject) => `<code>${esc(sha)}</code> <span style="opacity:.75">${esc(subject)}</span>`;
            const num = i.current_version || i.latest_version
              ? `${esc(i.current_version || "—")}${i.latest_version && i.latest_version !== i.current_version ? " → " + esc(i.latest_version) : ""}`
              : '<span style="opacity:.6">—</span>';
            return `<tr><td style="${td}"><b>${esc(i.title)}</b>${i.kind === "ext" ? ' <span style="opacity:.6">(eklenti)</span>' : ""}</td>` +
              `<td style="${td}">${num}</td>` +
              `<td style="${td}">${ver(i.current, i.current_subject)}</td>` +
              `<td style="${td}">${i.current === i.latest ? '<span style="opacity:.6">aynı</span>' : ver(i.latest, i.latest_subject)}</td>` +
              `<td style="${td}">${H.badge(text, kind)}</td></tr>`;
          }).join("") + "</table>";
        d.items.filter(i => i.state === "available" && i.changes.length).forEach(i => {
          html += `<p style="margin:12px 0 2px"><b>${esc(i.title)}</b> — ${i.behind > 1 ? i.behind + " yeni değişiklik" : "yeni değişiklik"}:</p><ul style="margin:2px 0 0 18px;padding:0">` +
            i.changes.map(c => `<li><code>${esc(c.sha)}</code> ${esc(c.subject)}</li>`).join("") +
            (i.behind > i.changes.length ? `<li style="opacity:.7">… ve ${i.behind - i.changes.length} değişiklik daha</li>` : "") + "</ul>";
        });
      }
      if (d.log && d.log.length) {
        html += `<p style="margin:14px 0 2px"><b>Güncelleme günlüğü</b> <span style="opacity:.7">(son satırlar)</span></p>` +
          `<pre style="margin:0;font-family:monospace;font-size:12px;white-space:pre-wrap">${d.log.map(esc).join("\n")}</pre>`;
      }
      return html;
    }
  },

  destruct() {
    this.__stopPoll();
    qx.event.message.Bus.unsubscribe(ankamon.ext.Extensions.CHANGED, this.__onExtChanged, this);
  }
});
