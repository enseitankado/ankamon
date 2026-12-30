/*
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi
 * Copyright (C) 2026 Özgür Koca <ozgurkoca@gmail.com> — https://github.com/enseitankado/ankamon
 * Bu dosya AGPL-3.0-or-later ile lisanslıdır (bkz. LICENSE).
 */

/**
 * Eklenti ekleme/silme işleminin kapatılamaz ilerleme penceresi (kullanıcı isteği 2026-12-12): imaj yeniden derlenir ve
 * konteyner yeniden başlar; adımlar ve yüzde GET /extensions/operation'dan (Core\UpdateControl::operation — install.sh günlüğünden
 * çıkarılır) 1,5 sn'de bir okunur. İşlem bitene (ya da hata verene) dek pencere kapatılamaz; sunucu yeniden başlarken API
 * yanıt vermez, yoklama sürer. Başarıda sayfa yeni arayüz sürümüyle yeniden yüklenir. Hatada önceki durum geri alınmıştır.
 */
qx.Class.define("ankamon.ui.system.ExtensionOperation", {
  type: "static",

  statics: {
    POLL_MS: 1500,

    /**
     * @param caption {String} pencere başlığı (ör. «Eklenti siliniyor»)
     * @param subject {String} eklenti adı/başlığı (HTML'siz)
     * @return {Promise<Boolean>} işlem başarılı mı (başarıda zaten sayfa yeniden yüklenir)
     */
    run(caption, subject) {
      return new Promise(resolve => {
        const esc = qx.bom.String.escape;
        const D = ankamon.ui.Dialog;
        const win = D.window(caption, 460);
        win.set({ modal: true, showMinimize: false, showMaximize: false, showClose: false, allowClose: false, allowMaximize: false });
        win.setLayout(new qx.ui.layout.VBox(8));
        win.setContentPadding([14, 16]);

        const head = new qx.ui.basic.Label(`<b>${esc(subject)}</b>`).set({ rich: true, allowGrowX: true });
        const bar = new qx.ui.indicator.ProgressBar(0, 100).set({ height: 12 });
        const pctLabel = new qx.ui.basic.Label("0 %").set({ alignX: "right", textColor: "app-muted" });
        const barRow = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
        barRow.add(bar, { flex: 1 });
        barRow.add(pctLabel);
        const steps = new qx.ui.basic.Label("").set({ rich: true, allowGrowX: true });
        const status = new qx.ui.basic.Label("").set({ rich: true, wrap: true, allowGrowX: true, textColor: "app-muted" });
        const log = new qx.ui.basic.Label("").set({
          rich: true, allowGrowX: true, wrap: false, visibility: "excluded", padding: [6, 8], font: "monospace", selectable: true,
          decorator: new qx.ui.decoration.Decorator().set({ radius: 4, width: 1, color: "app-border" })
        });
        const detail = new qx.ui.form.Button("Ayrıntı ▾").set({ appearance: "button", allowGrowX: false });
        const done = new qx.ui.form.Button("Tamam").set({ enabled: false, minWidth: 90 });
        let showLog = false;
        detail.addListener("execute", () => {
          showLog = !showLog;
          log.setVisibility(showLog ? "visible" : "excluded");
          detail.setLabel(showLog ? "Ayrıntı ▴" : "Ayrıntı ▾");
        });
        const buttons = new qx.ui.container.Composite(new qx.ui.layout.HBox(8));
        buttons.add(detail);
        buttons.add(new qx.ui.core.Spacer(), { flex: 1 });
        buttons.add(done);
        [head, barRow, steps, status, log, buttons].forEach(w => win.add(w));

        let shown = 0;
        let finished = false;
        let timer = null;
        const finish = ok => {
          finished = true;
          window.clearInterval(timer);
          resolve(ok);
        };
        const render = d => {
          shown = Math.max(shown, d.pct || 0);
          if (d.rolled_back) {
            shown = d.pct || 0;
          }
          bar.setValue(shown);
          pctLabel.setValue(Math.round(shown) + " %");
          steps.setValue(d.steps.map((label, i) => {
            const n = i + 1;
            const ok = d.step > n;
            const cur = d.step === n && d.run.state === "running";
            const mark = ok ? '<span style="color:#1e8e3e">✓</span>' : cur ? '<span style="color:#1a73e8">●</span>' : '<span style="opacity:.35">○</span>';
            return `<div style="line-height:1.7;${ok || cur ? "" : "opacity:.5"}${cur ? ";font-weight:bold" : ""}">${mark}&nbsp; ${esc(label)}</div>`;
          }).join(""));
          log.setValue((d.log || []).slice(-8).map(l => `<div style="font-size:11px;white-space:pre">${esc(l.slice(0, 110))}</div>`).join(""));
        };
        const poll = async () => {
          if (finished) {
            return;
          }
          let d;
          try {
            d = await ankamon.io.Api.get("/extensions/operation");
          } catch (e) {
            // Sunucu yeniden başlıyor: API yanıt vermez. Yoklama sürer.
            status.setValue("Ankamon yeniden başlıyor, bağlantı bekleniyor…");
            return;
          }
          render(d);
          if (d.run.state === "running") {
            status.setValue(d.rolled_back ? "İşlem başarısız oldu; değişiklik geri alınıyor…" : esc(d.run.message || ""));
          } else if (d.run.state === "ok") {
            finish(true);
            status.setValue('<span style="color:#1e8e3e">✓ Tamamlandı.</span> Sayfa yeni sürümle yeniden yükleniyor…');
            window.setTimeout(() => ankamon.ui.desktop.Mode.reload(), 2500);
          } else if (d.run.state === "error") {
            finish(false);
            status.setValue(`<span style="color:#c5221f">✗ ${esc(d.run.message || "İşlem tamamlanamadı.")}</span>`);
            showLog = true;
            log.setVisibility("visible");
            detail.setLabel("Ayrıntı ▴");
            win.setAllowClose(true);
            win.setShowClose(true);
            done.setEnabled(true);
            done.setLabel("Kapat");
          }
        };
        done.addListener("execute", () => {
          win.setAllowClose(true);
          win.close();
        });
        win.open();
        status.setValue("İşlem başlatılıyor…");
        timer = window.setInterval(poll, this.POLL_MS);
        poll();
      });
    }
  }
});
