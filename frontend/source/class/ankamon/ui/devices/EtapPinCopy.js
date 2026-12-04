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
 * Yönet ▸ PIN anahtarları… (kullanıcı isteği 2026-12-04): bir Pardus ETAP tahtasındaki PIN anahtarlarını
 * (/etc/otp-secrets.json — kullanıcı ve "@grup" başına TOTP anahtarı) seçilen başka tahtalara yazar.
 * Akış: kaynak tahta seçilir → kaynak ve işaretli hedefler taranır (etap_pin_scan: kaynakta hangi anahtarlar var, her hedefte
 * kaynağa göre aynı / farklı / eksik / fazla olanlar, PIN girişi açık mı) → kullanıcıya hedefte zaten bulunan anahtarlar için
 * ne yapılacağı sorulur (yalnız eksikleri ekle / farklı olanları da değiştir / birebir aynı yap — fazlalar silinir), sayılar
 * taramadan → onaydan sonra etap_pin_copy. Anahtar DEĞERLERİ tarayıcıya hiç gelmez: worker kaynaktan okur, hedeflere yazar
 * (bkz. worker executor/etap_pin_copy.py, backend JobsApi etapPinJob). Yetki: devices.passwords (PIN bir giriş bilgisidir).
 */
qx.Class.define("ankamon.ui.devices.EtapPinCopy", {
  type: "static",

  statics: {
    ICON: "🔑",

    /** Menüde gösterilsin mi: seçili cihazlardan en az biri çevrim içi Pardus ETAP. */
    applies(devices) {
      return devices.some(b => b.online && ankamon.ui.network.EtapAccounts.isEtap(b));
    },

    /** Görevi başlatır, bütün hedefler bitene dek bekler (EtaKisitWebFilter ile aynı kalıp). @return {Array} job_targets */
    async __runJob(body) {
      const id = (await ankamon.io.Api.post("/jobs", body)).id;
      for (let i = 0; i < 400; i++) {
        const res = await ankamon.io.Api.get(`/jobs/${id}`);
        const targets = (res.job && res.job.targets) || [];
        if (targets.length && !targets.some(t => ["queued", "running"].includes(t.status))) {
          return targets;
        }
        await new Promise(r => setTimeout(r, 600));
      }
      throw new Error("Tahtalardan yanıt alınamadı (zaman aşımı).");
    },

    /**
     * @param selected {Array} sağ menünün uygulandığı cihazlar: ilk ETAP olanı kaynak önerilir, kalanları hedef işaretlenir
     */
    async open(selected) {
      const esc = s => qx.bom.String.escape(String(s));
      const name = b => b.label || b.hostname || b.ip || "#" + b.id;
      let boards;
      try {
        boards = (await ankamon.io.Api.get("/devices")).devices.filter(b => b.online && ankamon.ui.network.EtapAccounts.isEtap(b));
      } catch (e) {
        ankamon.ui.Dialog.error(e);
        return;
      }
      if (!boards.length) {
        ankamon.ui.Dialog.alert("Çevrim içi Pardus ETAP tahtası yok.");
        return;
      }
      boards.sort((a, b) => name(a).localeCompare(name(b), "tr", { numeric: true }));
      const byId = new Map(boards.map(b => [b.id, b]));
      const selectedIds = selected.map(b => b.id).filter(id => byId.has(id));

      const win = ankamon.ui.Dialog.window("PIN anahtarları", 760);
      win.add(new qx.ui.basic.Label(
        "Bir tahtadaki <b>PIN anahtarlarını</b> (ETAP'ta PIN ile giriş) seçtiğiniz başka tahtalara yazar. Anahtarların kendisi " +
        "bu pencereye gelmez; yalnız kime ait oldukları ve tahtalar arasındaki farklar gösterilir."
      ).set({ rich: true, wrap: true }));

      // Kaynak tahta + Karşılaştır
      const top = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      top.add(new qx.ui.basic.Label("Kaynak tahta:"));
      const source = new qx.ui.form.SelectBox().set({ width: 280 });
      boards.forEach(b => source.add(new qx.ui.form.ListItem(name(b), null, b.id)));
      if (selectedIds.length) {
        source.setModelSelection([selectedIds[0]]);
      }
      top.add(source);
      const rescan = new qx.ui.form.Button("Karşılaştır").set({
        toolTipText: "Kaynaktaki anahtarları ve işaretli hedeflerdeki durumu yeniden okur"
      });
      top.add(rescan);
      const busy = new qx.ui.basic.Label("").set({ textColor: "app-muted" });
      top.add(busy);
      win.add(top);
      const sourceInfo = new qx.ui.basic.Label("").set({ rich: true, wrap: true });
      win.add(sourceInfo);

      // Sol: hedefler (tarama özeti yanlarında); sağ: kaynaktaki anahtarlar
      const columns = new qx.ui.container.Composite(new qx.ui.layout.HBox(12));
      const left = new qx.ui.container.Composite(new qx.ui.layout.VBox(4));
      left.add(new qx.ui.basic.Label("<b>Hedef tahtalar</b>").set({ rich: true }));
      const targets = new ankamon.ui.homebackup.CheckColumn().set({ height: 260 });
      left.add(targets, { flex: 1 });
      columns.add(left, { flex: 3 });
      const right = new qx.ui.container.Composite(new qx.ui.layout.VBox(4));
      const keysHead = new qx.ui.basic.Label("<b>Yazılacak anahtarlar</b>").set({ rich: true });
      right.add(keysHead);
      const keys = new ankamon.ui.homebackup.CheckColumn().set({ height: 260 });
      right.add(keys, { flex: 1 });
      columns.add(right, { flex: 2 });
      win.add(columns, { flex: 1 });

      const summary = new qx.ui.basic.Label("").set({ rich: true, wrap: true });
      win.add(summary);

      // Soru: hedefte zaten bulunan anahtarlar
      win.add(new qx.ui.basic.Label("<b>Hedefte zaten bulunan anahtarlar ne olsun?</b>").set({ rich: true }));
      const modeBox = new qx.ui.container.Composite(new qx.ui.layout.VBox(4)).set({ marginLeft: 8 });
      const modes = {
        add: new qx.ui.form.RadioButton(""),
        overwrite: new qx.ui.form.RadioButton(""),
        exact: new qx.ui.form.RadioButton("")
      };
      modes.add.setToolTipText("Hedefte olmayan anahtarlar eklenir. Hedefte aynı kişi için başka bir anahtar varsa o kalır (o kişi kendi PIN'iyle girmeye devam eder).");
      modes.overwrite.setToolTipText("Hedefte olmayan anahtarlar eklenir; aynı kişi için farklı anahtar varsa kaynaktakiyle değiştirilir (o kişi kaynak tahtadaki PIN'iyle girer). Hedefteki başka anahtarlar kalır.");
      modes.exact.setToolTipText("Hedefin anahtar listesi kaynağınkiyle birebir aynı olur: eksikler eklenir, farklılar değiştirilir, kaynakta olmayanlar SİLİNİR (o kişiler PIN ile giremez). Bütün anahtarlar yazılır; sağdaki seçim kullanılmaz.");
      const group = new qx.ui.form.RadioGroup(modes.add, modes.overwrite, modes.exact);
      Object.values(modes).forEach(r => {
        r.set({ rich: true });
        modeBox.add(r);
      });
      win.add(modeBox);

      const go = new qx.ui.form.Button("Yaz").set({ enabled: false });
      const close = new qx.ui.form.Button("Kapat");
      close.addListener("execute", () => win.close());
      ankamon.ui.Dialog.buttons(win, [go, close]);

      let scan = null; // {sourceId, keys: [{name, group, known}], targets: Map(id → {data, error})}
      let closed = false;
      let token = 0;
      win.addListener("close", () => {
        closed = true;
      });

      const sourceId = () => (source.getModelSelection().getItem(0));
      const keyLabel = k => (k.group ? `${k.name.slice(1)} (grup)` : k.name);
      const targetSide = id => {
        const t = scan && scan.targets.get(id);
        if (!t) {
          return "karşılaştırılmadı";
        }
        if (t.error) {
          return "okunamadı";
        }
        if (!t.data.etap) {
          return "ETAP değil";
        }
        const d = t.data;
        const parts = [];
        if (d.missing.length) {
          parts.push(`eksik ${d.missing.length}`);
        }
        if (d.differ.length) {
          parts.push(`farklı ${d.differ.length}`);
        }
        if (d.extra.length) {
          parts.push(`fazla ${d.extra.length}`);
        }
        return (parts.length ? parts.join(" · ") : "aynı") + (d.pin_auth ? "" : " · PIN girişi kapalı");
      };
      const fillTargets = preset => {
        const src = sourceId();
        targets.setItems(boards.filter(b => b.id !== src).map(b => ({
          value: b.id, label: name(b), side: targetSide(b.id), checked: preset ? preset.includes(b.id) : false
        })), "Başka çevrim içi ETAP tahtası yok.");
      };

      // Seçimlere göre: işaretli hedeflerde neler olacak (sayılar taramadan), düğme ve seçenek metinleri.
      const refresh = () => {
        const chosenKeys = new Set(keys.getChecked());
        const exact = modes.exact.getValue();
        keys.setEnabled(!exact);
        const ids = targets.getChecked();
        let add = 0;
        let change = 0;
        let remove = 0;
        let pinOff = 0;
        let unknown = 0;
        let failed = 0;
        let notEtap = 0;
        ids.forEach(id => {
          const t = scan && scan.targets.get(id);
          if (!t) {
            unknown++;
            return;
          }
          if (t.error) {
            failed++;
            return;
          }
          if (!t.data.etap) {
            notEtap++;
            return;
          }
          const take = n => exact || chosenKeys.has(n);
          add += t.data.missing.filter(take).length;
          change += t.data.differ.filter(take).length;
          remove += t.data.extra.length; // "birebir aynı"da silinecekler — seçenek metni her kipte gösterir
          pinOff += t.data.pin_auth ? 0 : 1;
        });
        const n = x => (unknown ? `${x}+` : String(x));
        const differ = change; // farklı değerli anahtarlar: "ekle" seçeneğinde korunur, diğerlerinde değişir
        modes.add.setLabel(`Yalnız eksikleri ekle — hedefteki anahtarlara dokunma <span style="opacity:.7">(eklenecek: ${n(add)}` +
          (differ ? `, farklı ama korunacak: ${differ}` : "") + ")</span>");
        modes.overwrite.setLabel(`Eksikleri ekle, farklı olanları kaynaktakiyle değiştir <span style="opacity:.7">(eklenecek: ${n(add)}, ` +
          `değişecek: ${n(differ)})</span>`);
        modes.exact.setLabel(`Birebir aynı yap — kaynakta olmayan anahtarlar silinir <span style="opacity:.7">(silinecek: ${n(remove)})</span>`);
        const notes = [];
        if (!ids.length) {
          notes.push("Anahtarların yazılacağı tahtaları soldan işaretleyin.");
        } else {
          notes.push(`<b>${ids.length} hedef tahta</b>: ` + (exact
            ? `${n(add)} anahtar eklenecek, ${n(change)} değişecek, ${n(remove)} silinecek.`
            : `${n(add)} anahtar eklenecek` + (modes.overwrite.getValue() ? `, ${n(change)} değişecek.` : (differ ? `; ${differ} farklı anahtar korunacak.` : "."))));
        }
        if (unknown) {
          notes.push(`<span style="color:#b26a00">${unknown} tahta henüz karşılaştırılmadı — «Karşılaştır» ile güncel sayıları görün.</span>`);
        }
        if (failed || notEtap) {
          notes.push(`<span style="color:#c5221f">${failed + notEtap} tahtaya yazılamaz (${failed ? "okunamadı" : ""}${failed && notEtap ? ", " : ""}${notEtap ? "ETAP değil" : ""}).</span>`);
        }
        if (pinOff) {
          notes.push(`${pinOff} tahtada PIN ile giriş kapalı: anahtarlar yazılır, PIN girişi açılınca kullanılır.`);
        }
        summary.setValue(notes.join("<br>"));
        const ready = scan && scan.keys.length && ids.length && (exact || chosenKeys.size);
        go.setEnabled(!!ready);
        go.setLabel(ids.length ? `Yaz (${ids.length} tahta)` : "Yaz");
      };

      const load = async () => {
        const my = ++token;
        const src = sourceId();
        const ids = targets.getChecked();
        rescan.setEnabled(false);
        source.setEnabled(false);
        go.setEnabled(false);
        busy.setValue("Tahtalar okunuyor…");
        let rows;
        try {
          rows = await this.__runJob({ type: "etap_pin_scan", source_device_id: src, device_ids: [src, ...ids] });
        } catch (e) {
          rows = null;
          if (!closed && my === token) {
            sourceInfo.setValue(`<span style="color:#c5221f">${esc(e.message || String(e))}</span>`);
          }
        }
        if (closed || my !== token) {
          return;
        }
        rescan.setEnabled(true);
        source.setEnabled(true);
        busy.setValue("");
        if (!rows) {
          return;
        }
        const parse = t => {
          try {
            return t.status === "ok" ? JSON.parse(t.output || "null") : null;
          } catch (e) {
            return null;
          }
        };
        const srcRow = rows.find(t => t.device_id === src);
        const srcData = srcRow && parse(srcRow);
        if (!srcData || srcData.role !== "source") {
          scan = null;
          sourceInfo.setValue(`<span style="color:#c5221f">${esc((srcRow && srcRow.output) || "Kaynak tahta okunamadı.")}</span>`);
          keys.setItems([], "—");
          fillTargets(null);
          refresh();
          return;
        }
        scan = { sourceId: src, keys: srcData.keys || [], targets: new Map() };
        rows.filter(t => t.device_id !== src).forEach(t => {
          const data = parse(t);
          scan.targets.set(t.device_id, data && data.role === "target" ? { data } : { error: t.output || "okunamadı" });
        });
        const users = scan.keys.filter(k => !k.group).length;
        const groups = scan.keys.length - users;
        const orphans = scan.keys.filter(k => !k.known).length;
        sourceInfo.setValue(`<b>${esc(name(byId.get(src)))}</b>: ${users} kullanıcı` + (groups ? ` ve ${groups} grup` : "") +
          " için PIN anahtarı var" + (orphans ? ` (${orphans} tanesinin bu tahtada hesabı/grubu yok)` : "") + "." +
          (srcData.pin_auth ? "" : " Bu tahtada PIN ile giriş kapalı."));
        keysHead.setValue(`<b>Yazılacak anahtarlar</b> (kaynakta ${scan.keys.length})`);
        keys.setItems(scan.keys.map(k => ({ value: k.name, label: keyLabel(k), side: k.known ? "" : "hesabı yok", checked: true })),
          "Kaynak tahtada PIN anahtarı yok.");
        fillTargets(null);
        refresh();
      };

      targets.addListener("changeChecked", refresh);
      keys.addListener("changeChecked", refresh);
      Object.values(modes).forEach(r => r.addListener("changeValue", refresh));
      rescan.addListener("execute", load);
      source.addListener("changeSelection", () => {
        const checked = targets.getChecked();
        scan = null;
        keys.setItems([], "");
        fillTargets(checked.filter(id => id !== sourceId()));
        load();
      });

      go.addListener("execute", async () => {
        const ids = targets.getChecked().filter(id => {
          const t = scan.targets.get(id);
          return !t || (!t.error && t.data.etap);
        });
        if (!ids.length) {
          ankamon.ui.Dialog.alert("İşaretli tahtaların hiçbirine yazılamıyor (okunamadı ya da ETAP değil).");
          return;
        }
        const exact = modes.exact.getValue();
        const overwrite = modes.overwrite.getValue();
        const chosen = keys.getChecked();
        const all = chosen.length === scan.keys.length;
        const what = exact
          ? "Hedeflerin PIN anahtarları kaynağınkiyle <b>birebir aynı</b> olacak: kaynakta olmayan anahtarlar <b>silinecek</b>, o kişiler PIN ile giremeyecek."
          : (overwrite
            ? "Eksik anahtarlar eklenecek, <b>farklı olanlar kaynaktakiyle değiştirilecek</b> (o kişiler kaynak tahtadaki PIN'leriyle girer)."
            : "Yalnız eksik anahtarlar eklenecek; hedefte zaten bulunan anahtarlara dokunulmayacak.");
        const ok = await ankamon.ui.Dialog.confirm(
          `<b>${esc(name(byId.get(scan.sourceId)))}</b> tahtasının ${exact || all ? "bütün" : chosen.length} PIN anahtarı ` +
          `<b>${ids.length} tahtaya</b> yazılsın mı?<br><br>${what}<br><br>` +
          "Her tahtada önceki anahtar dosyası <code>/etc/otp-secrets.json.ankamon-onceki</code> olarak saklanır.", "Yaz");
        if (!ok) {
          return;
        }
        const body = {
          type: "etap_pin_copy", source_device_id: scan.sourceId, device_ids: ids,
          names: exact || all ? null : chosen, overwrite: overwrite || exact, exact
        };
        win.close();
        ankamon.ui.Jobs.show(ankamon.io.Api.post("/jobs", body).then(res => res.id), "PIN anahtarları — yaz");
      });

      win.open();
      fillTargets(selectedIds.filter(id => id !== sourceId()));
      refresh();
      load();
    }
  }
});
