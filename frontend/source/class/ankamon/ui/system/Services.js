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
 * Sistem ▸ Altyapı ▸ Servisler: konteynerdeki arka plan bileşenleri (supervisord programları, /api/system/services).
 * Seçilenler başlatılır/durdurulur/yeniden başlatılır; arayüzü taşıyan servisler (nginx, php-fpm,
 * postgres) kilitlidir — nedeni satırda yazar. Sekme ekrandayken 5 sn'de bir kendiliğinden tazelenir.
 */
qx.Class.define("ankamon.ui.system.Services", {
  extend: ankamon.ui.system.Tab,

  statics: {
    REFRESH_MS: 5000,
    STATE: {
      RUNNING: ["Çalışıyor", "ok"], STARTING: ["Başlıyor", "warn"], STOPPING: ["Duruyor", "warn"],
      BACKOFF: ["Tekrar deneniyor", "bad"], STOPPED: ["Durduruldu", "idle"], EXITED: ["Bitti", "idle"],
      FATAL: ["Başlatılamadı", "bad"], UNKNOWN: ["Bilinmiyor", "bad"]
    }
  },

  construct(page) {
    super(page, "Servisler");
    const ICON = ankamon.ui.Shell.ICON;
    // Başlat/Durdur Servisler'in «Yönetir»i (infra.services.manage — kullanıcı isteği 2026-12-10).
    this.__canControl = page._can("infra.services.manage");
    this.__buttons = [
      ["start", "▶ Başlat"], ["stop", `${ICON.shutdown} Durdur`], ["restart", "↻ Yeniden başlat"]
    ].map(([action, label]) => {
      const btn = new qx.ui.form.Button(label).set({ enabled: false,
        toolTipText: this.__canControl ? null : "Servisler: yalnız Görür yetkiniz var." });
      btn.addListener("execute", () => this.__control(action));
      this._bar.addAt(btn, this._bar.getChildren().length - 1);
      return btn;
    });

    this.__table = page._createTable([
      { id: "name", label: "Servis", width: 150 },
      { id: "state", label: "Durum", width: 130 },
      { id: "description", label: "Görevi" },
      { id: "pid", label: "PID", width: 70 },
      { id: "uptime", label: "Çalışma süresi", width: 120 },
      { id: "note", label: "Not", width: 260 }
    ], { prefsKey: "system.services.columns", filterable: true });
    this.__table.getSelectionModel().setSelectionMode(qx.ui.table.selection.Model.MULTIPLE_INTERVAL_SELECTION);
    this.__table.getSelectionModel().addListener("changeSelection", () => this.__updateButtons());
    this.add(this.__table, { flex: 1 });

    this.__timer = new qx.event.Timer(ankamon.ui.system.Services.REFRESH_MS);
    this.__timer.addListener("interval", () => {
      if (this._isShown()) {
        this.load();
      }
    });
    this.__timer.start();
    this.addListener("disappear", () => this.__timer.stop());
    this.addListener("appear", () => this.__timer.start());
  },

  destruct() {
    this.__timer.stop();
    this.__timer.dispose();
  },

  members: {
    __table: null,
    __canControl: false,
    __buttons: null,
    __timer: null,
    __services: null,
    __supervisor: null,

    async _load() {
      const data = await ankamon.io.Api.get("/system/services");
      const F = ankamon.util.Format;
      const STATE = ankamon.ui.system.Services.STATE;
      const selected = new Set(this.__selected().map(s => s.name));
      this.__services = data.services;
      this.__supervisor = data.supervisor;
      const model = this.__table.getTableModel();
      model.setData(data.services.map((s, i) => [
        i, s.name, (STATE[s.state] || [s.state])[0], s.description, s.pid || "",
        s.uptime !== null ? (s.uptime >= 86400 ? Math.floor(s.uptime / 86400) + " gün " : "") + F.duration(s.uptime % 86400) : "",
        s.spawn_error || (s.exit_status !== null && s.state !== "RUNNING" ? `çıkış kodu ${s.exit_status}` : "") ||
          (s.controllable ? "" : "🔒 " + (s.locked_reason || ""))
      ]));
      // Otomatik tazeleme seçimi bozmasın.
      const sel = this.__table.getSelectionModel();
      data.services.forEach((s, i) => selected.has(s.name) && sel.addSelectionInterval(i, i));
      this.__updateButtons();
    },

    _statusText() {
      const s = this.__services || [];
      const running = s.filter(x => x.state === "RUNNING").length;
      const bad = s.filter(x => ["FATAL", "BACKOFF", "UNKNOWN"].includes(x.state)).map(x => x.name);
      const H = ankamon.ui.system.Html;
      return (bad.length ? H.badge(`Sorunlu: ${bad.join(", ")}`, "bad") + " · " : "") +
        `${running}/${s.length} servis çalışıyor · supervisord ${qx.bom.String.escape(this.__supervisor ? this.__supervisor.version : "")}` +
        " · 5 sn'de bir tazelenir";
    },

    __selected() {
      const out = [];
      const tm = this.__table.getTableModel();
      this.__table.getSelectionModel().iterateSelection(r => {
        const s = this.__services && this.__services[tm.getValue(0, r)];
        if (s) {
          out.push(s);
        }
      });
      return out;
    },

    __updateButtons() {
      const sel = this.__canControl ? this.__selected().filter(s => s.controllable) : [];
      const [start, stop, restart] = this.__buttons;
      start.setEnabled(sel.some(s => s.state !== "RUNNING"));
      stop.setEnabled(sel.some(s => s.state === "RUNNING"));
      restart.setEnabled(sel.length > 0);
    },

    async __control(action) {
      const targets = this.__selected().filter(s => s.controllable &&
        (action === "start" ? s.state !== "RUNNING" : action === "stop" ? s.state === "RUNNING" : true));
      if (!targets.length) {
        return;
      }
      const names = targets.map(s => s.name).join(", ");
      const verb = { start: "başlatılacak", stop: "durdurulacak", restart: "yeniden başlatılacak" }[action];
      if (action !== "start") {
        const ok = await ankamon.ui.Dialog.confirm(
          `<b>${qx.bom.String.escape(names)}</b> ${verb}. Bu sürede servisin gördüğü iş (log alma, ölçüm toplama, görevler…) kesintiye uğrar.<br><br>Devam edilsin mi?`,
          { stop: "Durdur", restart: "Yeniden başlat" }[action]);
        if (!ok) {
          return;
        }
      }
      this.__buttons.forEach(b => b.setEnabled(false));
      const errors = [];
      for (const s of targets) {
        const doing = { start: "başlatılıyor", stop: "durduruluyor", restart: "yeniden başlatılıyor" }[action];
        this._status.setValue(`${qx.bom.String.escape(s.name)} ${doing}…`);
        try {
          await ankamon.io.Api.post("/system/services", { name: s.name, action });
        } catch (e) {
          errors.push(`${s.name}: ${e.message || e}`);
        }
      }
      await this.load();
      if (errors.length) {
        ankamon.ui.Dialog.alert(errors.map(e => qx.bom.String.escape(e)).join("<br>"), "Bazı servisler yönetilemedi");
      }
    }
  }
});
