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
 * Ekran görüntüsü izleyicisi. İki yerden açılır:
 *  - Oturumlar ▸ Zaman çizelgesi'ndeki görüntü işareti (open): tek görüntü, kalıcı (modal) pencere.
 *  - Ekran ▸ Ekran görüntüsü al (kullanıcı isteği 2026-12-10 — "alındı" yazıyordu ama görüntü hiç görünmüyordu): görev başlar
 *    başlamaz açılır, cihaz başına bir satır; görüntü geldikçe görünür, alınamayanın nedeni yazılır (bkz.
 *    ui.devices.ScreenshotCapture). Birden çok cihazda solda liste (süren satırda dönen halka — ui.JobSpinner).
 * "Yay" işaretliyken (varsayılan) görüntü oranı korunarak pencereye sığar; işareti kaldırınca özgün boyutunda görünür ve kaydırma
 * çubukları ya da sol tuşla sürükleme ile gezilir. "Tam ekran" tarayıcı tam ekranına geçirir (Esc ile döner). Dışa aktarma:
 * "İndir" (JPEG; kimlik bilgileri dosyanın içinde gömülü — bkz. worker executor/screenshot.py), çoklu görüntüde "Tümünü indir"
 * (tarayıcı art arda indirmeleri engellemesin diye aralıklı — ui.Jobs.DOWNLOAD_GAP_MS), "Panoya kopyala" (PNG; tarayıcı yalnız
 * güvenli bağlantıda izin verir). Kimlik bilgileri üst satırda da görünür.
 */
qx.Class.define("ankamon.ui.sessions.ScreenshotViewer", {
  extend: qx.ui.window.Window,

  /**
   * @param items {Array} [{key, name, shot?, error?}] — shot: /screenshots satırı (image: görüntünün adresi; yoksa
   *   /api/screenshots/{id}/image); shot da error da yoksa görüntü henüz alınıyor
   * @param opts {Map?} {canDelete: Boolean — "Sil" (logs.manage), onDeleted: Function, modal: Boolean}
   */
  construct(items, opts = {}) {
    super(items.length > 1 ? `Ekran görüntüleri (${items.length} cihaz)` : `Ekran görüntüsü — ${items[0].name}`);
    const multi = items.length > 1;
    const root = qx.core.Init.getApplication().getRoot();
    const bounds = root.getBounds() || { width: 1280, height: 800 };
    this.set({
      contentPadding: 0, layout: new qx.ui.layout.VBox(),
      width: Math.min(multi ? 1180 : 1024, bounds.width - 40), height: Math.min(720, bounds.height - 40)
    });
    if (opts.modal) {
      // Pencere şeridi (ui.WindowDock) pencereleri kipsiz yapar; bu pencere istenerek kalıcıdır.
      this.setModal(true);
      this.setUserData("ankamon.keepModal", true);
    }
    this.__opts = opts;
    this.__items = new Map(items.map(it => [it.key, Object.assign({}, it)]));

    const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" })).set({ padding: [6, 10] });
    this.__info = new qx.ui.basic.Label("").set({ rich: true, alignY: "middle", selectable: true });
    bar.add(this.__info, { flex: 1 });
    this.__stretch = new qx.ui.form.CheckBox("Yay").set({ value: true, alignY: "middle", toolTipText: "Görüntüyü pencereye sığdır; kaldırınca özgün boyut" });
    bar.add(this.__stretch);
    this.__download = new qx.ui.form.Button("⬇ İndir").set({
      toolTipText: "Görüntüyü JPEG dosyası olarak indir (cihaz, oturum ve zaman bilgisi dosyanın içinde de saklı)"
    });
    this.__download.addListener("execute", () => {
      const shot = this.__shotOf(this.__current);
      if (shot) {
        this.__save(shot);
      }
    });
    bar.add(this.__download);
    if (multi) {
      this.__downloadAll = new qx.ui.form.Button("⬇ Tümünü indir").set({ toolTipText: "Gelen bütün görüntüleri sırayla indir" });
      this.__downloadAll.addListener("execute", () => this.__saveAll());
      bar.add(this.__downloadAll);
    }
    this.__copy = new qx.ui.form.Button("⧉ Panoya kopyala");
    this.__copy.addListener("execute", () => {
      const shot = this.__shotOf(this.__current);
      if (shot) {
        this.__copyShot(shot);
      }
    });
    bar.add(this.__copy);
    const full = new qx.ui.form.Button("⛶ Tam ekran");
    bar.add(full);
    if (opts.canDelete) {
      this.__delete = new qx.ui.form.Button(`${ankamon.ui.Shell.ICON.delete} Sil`);
      this.__delete.addListener("execute", () => this.__remove());
      bar.add(this.__delete);
    }
    this.add(bar);

    this.__html = new qx.ui.embed.Html(
      `<div class="tm-shot-box" style="position:relative;width:100%;height:100%;background:#111;text-align:center">` +
      `<img alt="" draggable="false" style="display:none">` +
      `<div class="tm-shot-msg" style="position:absolute;inset:0;display:none;align-items:center;justify-content:center;` +
      `padding:16px;color:#ccc;font-size:14px;line-height:1.4;white-space:pre-line"></div></div>`);
    if (multi) {
      const left = new qx.ui.container.Composite(new qx.ui.layout.VBox(4)).set({ padding: [0, 0, 6, 6] });
      this.__list = new qx.ui.form.List().set({ width: 230 });
      this.__list.addListener("changeSelection", e => {
        const sel = e.getData()[0];
        if (sel) {
          this.__show(sel.getUserData("key"));
        }
      });
      left.add(this.__list, { flex: 1 });
      this.__status = new qx.ui.basic.Label("").set({ rich: true });
      left.add(this.__status);
      const split = new qx.ui.splitpane.Pane("horizontal");
      split.add(left, 0);
      split.add(this.__html, 1);
      this.add(split, { flex: 1 });
      for (const item of this.__items.values()) {
        const li = new qx.ui.form.ListItem("");
        li.setRich(true); // önce zengin kip, sonra etiket (bkz. ui.JobSpinner notu)
        li.setUserData("key", item.key);
        item.listItem = li;
        this.__list.add(li);
        this.__labelItem(item);
      }
    } else {
      this.add(this.__html, { flex: 1 });
    }
    this.__stretch.addListener("changeValue", () => this.__applyStretch());
    full.addListener("execute", () => {
      const box = this.__box();
      if (document.fullscreenElement) {
        document.exitFullscreen();
      } else if (box && box.requestFullscreen) {
        box.requestFullscreen();
      }
    });
    this.__html.addListenerOnce("appear", () => {
      this.__installPan();
      const first = items[0].key;
      if (this.__list) {
        this.__list.setSelection([this.__items.get(first).listItem]);
      } else {
        this.__show(first);
      }
    });
    this.addListener("close", () => {
      if (document.fullscreenElement) {
        document.exitFullscreen();
      }
      qx.event.Timer.once(() => this.destroy(), null, 0);
    });
    this.addListenerOnce("appear", () => this.center());
    this.__updateStatus();
  },

  statics: {
    /**
     * Tek görüntü (Oturumlar ▸ Zaman çizelgesi), kalıcı pencerede.
     * @param shot {Map} /screenshots satırı
     * @param canDelete {Boolean?} "Sil" düğmesi (logs.manage)
     * @param onDeleted {Function?} silindikten sonra
     */
    open(shot, canDelete, onDeleted) {
      const viewer = new ankamon.ui.sessions.ScreenshotViewer([{ key: shot.id, name: shot.device_name, shot }],
        { canDelete, onDeleted, modal: true });
      viewer.open();
      return viewer;
    },

    /** Tarayıcı görüntüyü panoya yazabiliyor mu (Clipboard API yalnız güvenli bağlantıda — https ya da localhost). */
    canCopyImage() {
      return !!(window.isSecureContext && navigator.clipboard && typeof navigator.clipboard.write === "function" &&
        typeof window.ClipboardItem === "function");
    }
  },

  members: {
    __opts: null,
    __items: null,
    __current: null,
    __info: null,
    __stretch: null,
    __download: null,
    __downloadAll: null,
    __copy: null,
    __delete: null,
    __html: null,
    __list: null,
    __status: null,
    __saving: false,

    /** Görüntü geldi (bkz. ui.devices.ScreenshotCapture). */
    setShot(key, shot) {
      this.__update(key, { shot, error: null });
    },

    /** Bu cihazdan görüntü alınamadı; text: nedeni (görevin çıktısı). */
    setFailed(key, text) {
      this.__update(key, { shot: null, error: String(text || "Görüntü alınamadı.") });
    },

    __update(key, patch) {
      const item = this.__items.get(key);
      if (!item || this.isDisposed()) {
        return;
      }
      Object.assign(item, patch);
      this.__labelItem(item);
      if (key === this.__current) {
        this.__show(key);
      }
      this.__updateStatus();
    },

    __shotOf(key) {
      const item = this.__items.get(key);
      return item && item.shot ? item.shot : null;
    },

    __url(shot) {
      return shot.image || `/api/screenshots/${shot.id}/image`;
    },

    __box() {
      const dom = this.__html.getContentElement().getDomElement();
      return dom && dom.querySelector(".tm-shot-box");
    },

    /** Listede: süren satırda dönen halka, gelen görüntüde 📷, alınamayanda ✕. */
    __labelItem(item) {
      if (!item.listItem) {
        return;
      }
      const name = qx.bom.String.escape(item.name);
      const label = item.shot ? `📷 ${name}`
        : item.error ? `<span style="color:#c5221f">✕</span> ${name}`
          : item.deleted ? `${name} <i>(silindi)</i>` : ankamon.ui.JobSpinner.label(name);
      item.listItem.setLabel(label);
      item.listItem.setToolTipText(item.error || null);
    },

    /** Çoklu görünümün altındaki özet ve "Tümünü indir" düğmesi: kaç cihazdan alındı / alınamadı / sürüyor. */
    __updateStatus() {
      const all = [...this.__items.values()];
      const ok = all.filter(i => i.shot).length;
      const failed = all.filter(i => i.error).length;
      const pending = all.filter(i => !i.shot && !i.error && !i.deleted).length;
      if (this.__status) {
        this.__status.setValue([ok ? `${ok} görüntü` : "", failed ? `${failed} cihazdan alınamadı` : "",
          pending ? ankamon.ui.JobSpinner.label(`${pending} cihaz sürüyor`) : ""].filter(Boolean).join(" · "));
      }
      if (this.__downloadAll && !this.__saving) {
        this.__downloadAll.set({ enabled: ok > 0, label: ok > 1 ? `⬇ Tümünü indir (${ok})` : "⬇ Tümünü indir" });
      }
    },

    /** Seçili satırı gösterir: görüntü, ya da "alınıyor…" / alınamama nedeni. */
    __show(key) {
      const item = this.__items.get(key);
      const box = this.__box();
      if (!item || !box) {
        return;
      }
      this.__current = key;
      const img = box.querySelector("img");
      const msg = box.querySelector(".tm-shot-msg");
      const shot = item.shot;
      const F = ankamon.util.Format;
      const esc = qx.bom.String.escape;
      if (shot) {
        const who = shot.session_username ? "oturum: " + esc(shot.session_username) : "oturum yok";
        this.__info.setValue(`<b>${esc(shot.device_name || item.name)}</b> · ${who} · ${F.dateTime(shot.taken_at * 1000)}` +
          ` · çeken: ${esc(shot.taken_by || "")} · ${F.bytes(shot.bytes)}`);
        const url = this.__url(shot);
        if (img.getAttribute("src") !== url) {
          img.setAttribute("src", url);
        }
        img.style.visibility = "visible";
        msg.style.display = "none";
      } else {
        this.__info.setValue(`<b>${esc(item.name)}</b>`);
        img.removeAttribute("src");
        img.style.visibility = "hidden";
        msg.style.display = "flex";
        msg.innerHTML = item.error ? `<span>Bu cihazdan görüntü alınamadı:\n${esc(item.error)}</span>`
          : item.deleted ? "<span>Bu görüntü silindi.</span>"
            : `<span>${ankamon.ui.JobSpinner.label("Ekran görüntüsü alınıyor…")}</span>`;
      }
      const canCopy = ankamon.ui.sessions.ScreenshotViewer.canCopyImage();
      this.__download.setEnabled(!!shot);
      this.__copy.set({
        enabled: !!shot && canCopy,
        toolTipText: canCopy ? "Görüntüyü panoya kopyala (başka bir programa yapıştırmak için)"
          : "Tarayıcı bu bağlantıda panoya görüntü kopyalamaya izin vermiyor (yalnız güvenli — https — bağlantıda). İndir'i kullanın."
      });
      if (this.__delete) {
        this.__delete.setEnabled(!!shot);
      }
      this.__applyStretch();
    },

    __applyStretch() {
      const box = this.__box();
      const img = box && box.querySelector("img");
      if (!img) {
        return;
      }
      const on = this.__stretch.getValue();
      box.style.overflow = on ? "hidden" : "auto";
      box.style.cursor = on || !this.__shotOf(this.__current) ? "default" : "grab";
      Object.assign(img.style, on
        ? { display: "block", width: "100%", height: "100%", objectFit: "contain", maxWidth: "none" }
        : { display: "inline-block", width: "auto", height: "auto", objectFit: "", maxWidth: "none" });
    },

    /** Özgün boyutta sol tuşla sürükleme: kaydırma çubuklarıyla aynı konumu değiştirir. */
    __installPan() {
      const box = this.__box();
      if (!box) {
        return;
      }
      let drag = null;
      const move = e => {
        box.scrollLeft = drag.left - (e.clientX - drag.x);
        box.scrollTop = drag.top - (e.clientY - drag.y);
        e.preventDefault();
      };
      const up = () => {
        drag = null;
        this.__applyStretch();
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
      };
      box.addEventListener("pointerdown", e => {
        if (e.button !== 0 || this.__stretch.getValue() || !this.__shotOf(this.__current)) {
          return;
        }
        drag = { x: e.clientX, y: e.clientY, left: box.scrollLeft, top: box.scrollTop };
        box.style.cursor = "grabbing";
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
        e.preventDefault();
      });
    },

    /** İndirilen dosyanın adı: ekran-goruntusu_<cihaz>_<YYYY-AA-GG_SS-DD-ss>.jpg (dosya adında geçemeyen işaretler "-"). */
    __fileName(shot) {
      const d = new Date((shot.taken_at || 0) * 1000);
      const p = n => String(n).padStart(2, "0");
      const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
      const name = String(shot.device_name || "").replace(/[\\/:*?"<>|\s]+/g, "-").replace(/^-+|-+$/g, "") || "cihaz";
      return `ekran-goruntusu_${name}_${stamp}.jpg`;
    },

    __save(shot) {
      const a = document.createElement("a");
      a.href = this.__url(shot);
      a.download = this.__fileName(shot);
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      a.remove();
    },

    /** Gelen bütün görüntüler sırayla; tarayıcı art arda hızlı indirmeleri engellemesin diye aralıklı (ui.Jobs ile aynı). */
    async __saveAll() {
      const shots = [...this.__items.values()].filter(i => i.shot).map(i => i.shot);
      if (!shots.length || this.__saving) {
        return;
      }
      this.__saving = true;
      this.__downloadAll.setEnabled(false);
      try {
        for (let i = 0; i < shots.length && !this.isDisposed(); i++) {
          this.__downloadAll.setLabel(`⬇ İndiriliyor ${i + 1}/${shots.length}…`);
          this.__save(shots[i]);
          if (i < shots.length - 1) {
            await new Promise(r => setTimeout(r, ankamon.ui.Jobs.DOWNLOAD_GAP_MS));
          }
        }
      } finally {
        this.__saving = false;
        if (!this.isDisposed()) {
          this.__updateStatus();
        }
      }
    },

    /** Panoya PNG olarak (tarayıcılar panoda JPEG kabul etmiyor). ClipboardItem'a söz verilir: tıklama izni beklerken düşmesin. */
    async __copyShot(shot) {
      const url = this.__url(shot);
      const png = (async () => {
        const res = await fetch(url, { credentials: "same-origin" });
        if (!res.ok) {
          throw new Error(`Görüntü okunamadı (${res.status}).`);
        }
        const bitmap = await createImageBitmap(await res.blob());
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext("2d").drawImage(bitmap, 0, 0);
        return new Promise((resolve, reject) =>
          canvas.toBlob(b => (b ? resolve(b) : reject(new Error("Görüntü dönüştürülemedi."))), "image/png"));
      })();
      try {
        await navigator.clipboard.write([new window.ClipboardItem({ "image/png": png })]);
        ankamon.ui.CommandBadge.show("Görüntü panoya kopyalandı", { sub: shot.device_name || "" });
      } catch (e) {
        ankamon.ui.Dialog.error("Görüntü panoya kopyalanamadı: " + (e && e.message ? e.message : e));
      }
    },

    async __remove() {
      const key = this.__current;
      const shot = this.__shotOf(key);
      if (!shot) {
        return;
      }
      const onDeleted = this.__opts.onDeleted;
      // Onay sürerken bu pencere kapatılmış olabilir: onaylanan silme yine yapılır (kullanıcı bildirimi 2027-01-02).
      if (!await ankamon.ui.Dialog.confirm("Bu ekran görüntüsü kalıcı olarak silinsin mi?", "Sil")) {
        return;
      }
      try {
        await ankamon.io.Api.del(`/screenshots/${shot.id}`);
      } catch (e) {
        ankamon.ui.Dialog.error(e);
        return;
      }
      if (onDeleted) {
        onDeleted();
      }
      if (this.isDisposed()) {
        return;
      }
      if (this.__items.size === 1) {
        this.close();
        return;
      }
      this.__update(key, { shot: null, error: null, deleted: true });
    }
  }
});
