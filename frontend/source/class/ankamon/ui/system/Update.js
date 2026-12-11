/* ************************************************************************

   SPDX-License-Identifier: AGPL-3.0-or-later
   Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi
   Telif: 2026 Özgür Koca — https://github.com/enseitankado/ankamon
   Bu dosya AGPL-3.0-or-later ile lisanslıdır (bkz. LICENSE).

************************************************************************ */

/**
 * Sistem → Güncelle (kullanıcı isteği 2026-12-12): Ankamon ve eklentilerin uzak depodaki yeni sürümünü gösterir; «Güncelle»
 * yöneticinin elle başlattığı güncellemedir (uzak depodan çek → imajı derle → canlıya al; başarısızsa önceki sürüme dön).
 * Asıl işi ana makinedeki yardımcı yapar (backend Core\UpdateControl, Api\UpdateApi, install.sh ankamon-update); güncelleme
 * sırasında Ankamon yeniden başlar, bu sekme bağlantı gelene kadar kendiliğinden yoklamayı sürdürür.
 */
qx.Class.define("ankamon.ui.system.Update", {
  extend: ankamon.ui.system.Tab,

  construct(page) {
    super(page, "Güncelle");
    const { label, scroll } = ankamon.ui.system.Html.box();
    this.__label = label;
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
    STATES: {
      uptodate: ["Güncel", "ok"],
      available: ["Yeni sürüm var", "warn"],
      dirty: ["Bu sunucuda elle değiştirilmiş — güncellenmez", "bad"],
      "fetch-failed": ["Uzak depoya ulaşılamadı", "bad"],
      "no-upstream": ["Uzak dal izlenmiyor — güncellenmez", "bad"],
      diverged: ["Yerelde ek değişiklik var — güncellenmez", "bad"]
    }
  },

  members: {
    __label: null,
    __check: null,
    __run: null,
    __timer: null,
    __lastData: null,
    __waitingRestart: false,

    _statusText() {
      return "";
    },

    async _load() {
      await this.__refresh();
    },

    async __refresh() {
      const d = await ankamon.io.Api.get("/system/update");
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
      const esc = qx.bom.String.escape;
      const F = ankamon.util.Format;
      const H = ankamon.ui.system.Html;
      const S = ankamon.ui.system.Update.STATES;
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

      let html = "";
      if (!d.installed) {
        html += `<p>${H.badge("Ana makinedeki güncelleme yardımcısı kurulu değil — sunucuda <code>sudo /opt/ankamon/install.sh --update</code> çalıştırın (bir kez).", "bad")}</p>`;
      }
      if (busy) {
        html += `<p>${H.badge(this.__waitingRestart
          ? "Güncelleme sürüyor — Ankamon yeniden başlıyor, bağlantı bekleniyor…"
          : "Güncelleme sürüyor… " + (d.run.message || ""), "warn")}</p>`;
      } else if (d.run.state === "ok") {
        html += `<p>${H.badge("Son güncelleme tamamlandı (" + F.dateTime(d.run.finished) + ")", "ok")}</p>`;
      } else if (d.run.state === "error") {
        html += `<p>${H.badge("Son güncelleme başarısız: " + (d.run.message || "") + (d.run.finished ? " (" + F.dateTime(d.run.finished) + ")" : ""), "bad")}</p>`;
      }
      if (d.installed && !busy) {
        html += `<p>${d.available > 0
          ? H.badge(`${d.available} bileşenin yeni sürümü var.`, "warn")
          : H.badge(d.checked_at ? "Her şey güncel." : "Henüz denetlenmedi.", d.checked_at ? "ok" : "idle")}` +
          (d.checked_at ? ` <span style="opacity:.7">Son denetim: ${esc(F.dateTime(d.checked_at))}; sistem her gün kendiliğinden de denetler.</span>` : "") + "</p>";
      }

      if (d.items.length) {
        const th = "padding:4px 14px 4px 0;text-align:left;border-bottom:1px solid #ccc";
        html += `<table style="border-collapse:collapse"><tr><th style="${th}">Bileşen</th><th style="${th}">Kurulu sürüm</th>` +
          `<th style="${th}">Uzak depodaki son sürüm</th><th style="${th}">Durum</th></tr>` +
          d.items.map(i => {
            const [text, kind] = S[i.state] || [i.state, "idle"];
            const td = "padding:3px 14px 3px 0;vertical-align:top";
            const ver = (sha, subject) => `<code>${esc(sha)}</code> <span style="opacity:.75">${esc(subject)}</span>`;
            return `<tr><td style="${td}"><b>${esc(i.title)}</b>${i.kind === "ext" ? ' <span style="opacity:.6">(eklenti)</span>' : ""}</td>` +
              `<td style="${td}">${ver(i.current, i.current_subject)}</td>` +
              `<td style="${td}">${i.current === i.latest ? '<span style="opacity:.6">aynı</span>' : ver(i.latest, i.latest_subject)}</td>` +
              `<td style="${td}">${H.badge(text, kind)}</td></tr>`;
          }).join("") + "</table>";
        d.items.filter(i => i.state === "available" && i.changes.length).forEach(i => {
          html += `<p style="margin:12px 0 2px"><b>${esc(i.title)}</b> — ${i.behind > 1 ? i.behind + " yeni değişiklik" : "yeni değişiklik"}:</p><ul style="margin:2px 0 0 18px;padding:0">` +
            i.changes.map(c => `<li><code>${esc(c.sha)}</code> ${esc(c.subject)}</li>`).join("") +
            (i.behind > i.changes.length ? `<li style="opacity:.7">… ve ${i.behind - i.changes.length} değişiklik daha</li>` : "") + "</ul>";
        });
      } else if (d.installed) {
        html += '<p style="opacity:.75">Denetim sonucu henüz yok; «Yeni sürümü denetle»ye basın.</p>';
      }

      if (d.log && d.log.length) {
        html += `<p style="margin:14px 0 2px"><b>Güncelleme günlüğü</b> <span style="opacity:.7">(son satırlar)</span></p>` +
          `<pre style="margin:0;font-family:monospace;font-size:12px;white-space:pre-wrap">${d.log.map(esc).join("\n")}</pre>`;
      }
      this.__label.setValue(html);
    }
  },

  destruct() {
    this.__stopPoll();
  }
});
