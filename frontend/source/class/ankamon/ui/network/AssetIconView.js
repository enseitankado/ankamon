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
 * Varlık listesinin simge görünümleri (kullanıcı isteği 2026-12-30; Windows'taki gibi): büyük simgeler, küçük simgeler, döşe, liste,
 * içerik. İkinci bir liste değildir: satırları, sırayı, süzgeci, seçimi ve işaretleri tablonun kendi modelinden okur; tıklama, çift
 * tıklama ve sağ tıklamayı tablonun olaylarına çevirir. Böylece işaretleme kuralları (page.Base), sağ menü ve ayrıntılar sayfalarda
 * tek yerde kalır. Tablonun gövdesinin üstünde durur (bkz. AssetViewModes): süzgeç ve sıralama başlığı görünür kalır.
 *
 * Klavye: tek sekme durağı; ok tuşları yandaki simgeye geçer (yer ekrandaki konumdan bulunur, o yönde simge yoksa kaydırma tarayıcıya
 * kalır), Shift ile aralık, boşluk işaretler, Enter ayrıntıları açar, Ctrl+A tablodakiyle aynıdır.
 */
qx.Class.define("ankamon.ui.network.AssetIconView", {
  extend: qx.ui.core.Widget,

  /**
   * @param table {qx.ui.table.Table} işaret sütunlu tablo (model sütunu 0: kimlik, 1: işaret)
   * @param describe {Function} (satır dizisi) → {name, type, status, online, ready, ip, mac, os, model, seen, added} | {strip: metin} |
   *   null (gösterilmez — ör. servis alt satırları)
   */
  construct(table, describe) {
    super();
    this.__table = table;
    this.__describe = describe;
    this.__tiles = new Map();
    this.set({ focusable: true, selectable: false, backgroundColor: "table-row-background-even" });
    const S = ankamon.ui.network.AssetIconView;
    if (!S.__styled) {
      S.__styled = true;
      qx.bom.Stylesheet.createElement(S.CSS);
    }
    const id = "ank-av-" + this.toHashCode();
    this.__prefix = id;
    const content = this.getContentElement();
    content.setAttribute("role", "listbox");
    content.setAttribute("aria-multiselectable", "true");
    content.setAttribute("aria-label", "Varlıklar");

    const model = table.getTableModel();
    const later = () => this.__schedule();
    model.addListener("dataChanged", later);
    model.addListener("metaDataChanged", later);
    table.getSelectionModel().addListener("changeSelection", () => {
      this.__follow = true;
      later();
    });
    this.addListener("appear", () => {
      this.__mount();
      this.__render();
    });
    this.addListener("tap", this.__onTap, this);
    this.addListener(qx.core.Environment.get("device.type") === "desktop" ? "dblclick" : "dbltap", this.__onDbltap, this);
    this.addListener("contextmenu", this.__onContextMenu, this);
    this.addListener("keydown", this.__onKeyDown, this);
    this.addListener("keypress", this.__onKeyPress, this);
    ankamon.theme.SemanticColor.onThemeChange(this, () => this.__paintColors());
  },

  properties: {
    /** Görünüm kipi: large | small | tiles | list | content (bkz. AssetViewModes.MODES). */
    mode: { check: ["large", "small", "tiles", "list", "content"], init: "large", apply: "__applyMode" }
  },

  statics: {
    __styled: false,
    /** Kipin simge boyutu (piksel). */
    ICON: { large: 48, small: 16, tiles: 40, list: 16, content: 32 },
    /** Uzun listede 120. simgeden sonrakiler ilk ekranın altındadır: görünene kadar çizimleri ertelenir (content-visibility). */
    CSS: `
.ank-av{position:absolute;inset:0;overflow:auto;box-sizing:border-box;padding:8px;outline:none;color:var(--av-text);font-size:13px;line-height:17px;touch-action:pan-x pan-y}
.ank-av-grid{display:grid;gap:4px;align-content:start}
.ank-av-item{position:relative;box-sizing:border-box;min-width:0;border:1px solid transparent;border-radius:6px;cursor:default}
.ank-av-item:hover{background:var(--av-hover)}
.ank-av-item.is-marked{background:var(--av-mark)}
.ank-av-item.is-selected{background:var(--av-select);border-color:var(--av-line)}
.ank-av:focus-within .ank-av-item.is-active,.ank-av-focus .ank-av-item.is-active{outline:2px solid var(--av-accent);outline-offset:-2px}
.ank-av-ico{position:relative;display:block;flex:none;color:var(--av-accent)}
.ank-av-item.is-off .ank-av-ico svg{opacity:.4}
.ank-av-dot{position:absolute;box-sizing:border-box;right:-2px;bottom:-2px;width:11px;height:11px;border-radius:50%;border:2px solid var(--av-back);background:var(--av-text)}
.ank-av-item.is-ready .ank-av-dot{background:var(--av-ok)}
.ank-av-item.is-off .ank-av-dot{background:var(--av-back);box-shadow:inset 0 0 0 1.5px var(--av-muted)}
.ank-av-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.ank-av-sub{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--av-muted);font-size:12px;line-height:16px}
.ank-av-check{box-sizing:border-box;flex:none;width:16px;height:16px;border:1px solid var(--av-muted);border-radius:3px;background:var(--av-back);color:transparent;font-size:12px;line-height:14px;font-weight:bold;text-align:center;cursor:pointer;opacity:0}
.ank-av-item:hover .ank-av-check,.ank-av-item.is-selected .ank-av-check,.ank-av-item.is-active .ank-av-check,.ank-av-checks .ank-av-check{opacity:1}
.ank-av-item.is-marked .ank-av-check{opacity:1;background:var(--av-accent);border-color:var(--av-accent);color:var(--av-on)}
@media (hover:none){.ank-av-check{opacity:1}}
.ank-av-strip{grid-column:1/-1;padding:5px 8px;color:var(--av-muted);cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ank-av-empty{padding:16px 8px;color:var(--av-muted)}
.ank-av-large{grid-template-columns:repeat(auto-fill,minmax(116px,1fr))}
.ank-av-large .ank-av-item{height:106px;padding:10px 6px 4px;text-align:center}
.ank-av-large .ank-av-ico{width:48px;margin:0 auto 5px}
.ank-av-large .ank-av-check{position:absolute;left:6px;top:6px}
.ank-av-large .ank-av-name{white-space:normal;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow-wrap:anywhere}
.ank-av-small{grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:0 4px}
.ank-av-list{grid-auto-flow:column;grid-template-rows:repeat(auto-fill,26px);grid-auto-columns:220px;gap:0 4px;height:100%}
.ank-av-small .ank-av-item,.ank-av-list .ank-av-item{display:flex;align-items:center;gap:7px;height:26px;padding:0 6px}
.ank-av-small .ank-av-ico,.ank-av-list .ank-av-ico{width:16px}
.ank-av-small .ank-av-dot,.ank-av-list .ank-av-dot{width:9px;height:9px;right:-4px;bottom:-3px}
.ank-av-list .ank-av-strip{grid-column:auto}
.ank-av-tiles{grid-template-columns:repeat(auto-fill,minmax(240px,1fr))}
.ank-av-tiles .ank-av-item{display:flex;align-items:center;gap:10px;height:62px;padding:0 8px}
.ank-av-tiles .ank-av-ico{width:40px}
.ank-av-tiles .ank-av-text{min-width:0;flex:1}
.ank-av-content{grid-template-columns:minmax(0,1fr);gap:0}
.ank-av-content .ank-av-item{display:grid;grid-template-columns:16px 32px minmax(0,2.2fr) minmax(0,1.6fr) minmax(0,1.5fr) minmax(0,1.8fr);align-items:center;column-gap:12px;height:50px;padding:0 8px;border-bottom-color:var(--av-row);border-radius:0}
.ank-av-content .ank-av-ico{width:32px}
.ank-av-long .ank-av-item:nth-child(n+120){content-visibility:auto;contain-intrinsic-size:auto none auto 60px}
`
  },

  members: {
    __table: null,
    __describe: null,
    __prefix: null,
    __root: null,
    __grid: null,
    /** Satır kimliği (metin) → {el, html, title, cls}: tazelemede yalnız değişen simge yeniden yazılır, sıra değişince öğe taşınır. */
    __tiles: null,
    /** Klavye imlecinin durduğu satırın kimliği. */
    __activeId: null,
    /** Seçim tablodan değişti: seçilen tek satır görünür kılınır («Varlıklar'da göster» gibi). */
    __follow: false,
    __pending: false,

    // overridden
    _getContentHint() {
      return { width: 200, height: 120 };
    },

    __applyMode() {
      this.__tiles.forEach(tile => { tile.html = null; });
      this.__render();
      if (this.__root) {
        this.__root.scrollTo(0, 0);
        this.__reveal(this.__activeId);
      }
    },

    __mount() {
      const host = this.getContentElement().getDomElement();
      if (!host || (this.__root && this.__root.parentNode === host)) {
        return;
      }
      if (!this.__root) {
        this.__root = document.createElement("div");
        this.__root.className = "ank-av";
        this.__grid = document.createElement("div");
        this.__root.appendChild(this.__grid);
        this.addListener("focusin", () => this.__root.classList.add("ank-av-focus"));
        this.addListener("focusout", () => this.__root.classList.remove("ank-av-focus"));
        this.__paintColors();
      }
      host.appendChild(this.__root);
    },

    /** Renkler temadan, CSS değişkenleriyle: tema değişince simgeler yeniden kurulmaz. */
    __paintColors() {
      if (!this.__root) {
        return;
      }
      const C = ankamon.theme.SemanticColor;
      const accent = C.status("info");
      const back = C.resolve("table-row-background-even", C.resolve("surface"));
      const colors = {
        text: C.resolve("table-row", C.resolve("text")), muted: C.resolve("muted"), back, accent, ok: C.status("ok"),
        on: C.contrast(accent, "#ffffff") >= C.contrast(accent, "#000000") ? "#ffffff" : "#000000",
        hover: C.tint("accent", 0.08), mark: C.tint("accent", 0.13), select: C.tint("accent", 0.2), line: C.tint("accent", 0.35),
        row: C.resolve("table-row-line", C.tint("muted", 0.3))
      };
      Object.keys(colors).forEach(name => this.__root.style.setProperty("--av-" + name, colors[name]));
    },

    /** Model toplu işaretlemede satır başına olay yayar: çizim bir sonraki karede bir kez yapılır. */
    __schedule() {
      if (this.__pending || !this.isVisible()) {
        return;
      }
      this.__pending = true;
      requestAnimationFrame(() => {
        this.__pending = false;
        if (!this.isDisposed()) {
          this.__render();
        }
      });
    },

    __render() {
      const grid = this.__grid;
      if (!grid || !this.isVisible()) {
        return;
      }
      const model = this.__table.getTableModel();
      const selection = this.__table.getSelectionModel();
      const mode = this.getMode();
      const seen = new Set();
      const chosen = [];
      let marks = 0;
      let at = 0;
      for (let row = 0; row < model.getRowCount(); row++) {
        const data = model.getRowData(row);
        const asset = data && this.__describe(data);
        if (!asset) {
          continue;
        }
        const id = String(data[0]);
        const marked = !asset.strip && !!data[1];
        const selected = selection.isSelectedIndex(row);
        marks += marked ? 1 : 0;
        if (selected) {
          chosen.push(id);
        }
        seen.add(id);
        const tile = this.__tileOf(id, asset, mode);
        const cls = asset.strip ? "ank-av-strip" : "ank-av-item" + (asset.online ? "" : " is-off") + (asset.ready ? " is-ready" : "") +
          (marked ? " is-marked" : "") + (selected ? " is-selected" : "") + (id === this.__activeId ? " is-active" : "");
        if (tile.cls !== cls) {
          tile.cls = cls;
          tile.el.className = cls;
          tile.el.setAttribute("aria-selected", String(selected));
          tile.el.setAttribute("aria-checked", String(marked));
        }
        if (grid.children[at] !== tile.el) {
          grid.insertBefore(tile.el, grid.children[at] || null);
        }
        at++;
      }
      this.__tiles.forEach((tile, id) => {
        if (!seen.has(id)) {
          tile.el.remove();
          this.__tiles.delete(id);
        }
      });
      while (grid.children.length > at) {
        grid.lastChild.remove();
      }
      if (!at) {
        const empty = document.createElement("div");
        empty.className = "ank-av-empty";
        empty.textContent = "Gösterilecek varlık yok.";
        grid.appendChild(empty);
      }
      grid.className = `ank-av-grid ank-av-${mode}` + (marks ? " ank-av-checks" : "") + (at > 200 && mode !== "list" ? " ank-av-long" : "");
      if (this.__follow) {
        this.__follow = false;
        if (chosen.length === 1 && chosen[0] !== this.__activeId) {
          this.__setActive(chosen[0]);
          this.__reveal(chosen[0]);
        }
      }
    },

    __tileOf(id, asset, mode) {
      let tile = this.__tiles.get(id);
      if (!tile) {
        tile = { el: document.createElement("div"), html: null, title: null, cls: null };
        tile.el.dataset.asset = id;
        tile.el.id = `${this.__prefix}-${id.replace(/[^\w-]/g, "_")}`;
        tile.el.setAttribute("role", "option");
        this.__tiles.set(id, tile);
      }
      const html = asset.strip ? qx.bom.String.escape(asset.strip) : this.__html(asset, mode);
      if (tile.html !== html) {
        tile.html = html;
        tile.el.innerHTML = html;
      }
      const title = asset.strip ? asset.hint || "" : this.__hint(asset);
      if (tile.title !== title) {
        tile.title = title;
        tile.el.title = title;
      }
      return tile;
    },

    __html(a, mode) {
      const esc = text => qx.bom.String.escape(String(text || ""));
      const S = ankamon.ui.network.AssetIconView;
      const size = S.ICON[mode];
      const shape = ankamon.ui.table.DeviceTypeRenderer.TYPE_SHAPE[a.type] || "deviceDesktop";
      const check = '<span class="ank-av-check">✓</span>';
      const icon = `<span class="ank-av-ico">${ankamon.ui.IconSet.svg(shape, size, "display:block")}<span class="ank-av-dot"></span></span>`;
      const name = `<div class="ank-av-name">${esc(a.name)}</div>`;
      const sub = text => `<div class="ank-av-sub">${esc(text) || "&nbsp;"}</div>`;
      if (mode === "tiles") {
        return `${check}${icon}<div class="ank-av-text">${name}${sub(a.type || a.model)}${sub(a.ip || a.mac)}</div>`;
      }
      if (mode === "content") {
        const cell = (top, bottom) => `<div style="min-width:0"><div class="ank-av-name">${top || "&nbsp;"}</div>${sub(bottom)}</div>`;
        return `${check}${icon}${cell(`<b>${esc(a.name)}</b>`, [a.type, a.model].filter(Boolean).join(" · "))}` +
          `${cell(esc(a.status), a.seen ? "Son görülme: " + a.seen : "")}${cell(esc(a.ip), a.mac)}` +
          `${cell(esc(a.os), a.added ? "Eklendi: " + a.added : "")}`;
      }
      return `${check}${icon}${name}`;
    },

    /** Simgenin ipucu: görünümde yer almayan bilgiler. */
    __hint(a) {
      return [a.name, [["Durum", a.status], ["Yönetilebilir", a.manageable], ["Varlık türü", a.type], ["Marka / model", a.model],
        ["İşletim sistemi", a.os], ["IP", a.ip], ["MAC", a.mac], ["Son görülme", a.seen], ["Eklenme zamanı", a.added]]
        .filter(pair => pair[1]).map(pair => pair.join(": ")).join("\n")].join("\n\n");
    },

    // ---- Tablonun olaylarına çeviri ------------------------------------------------------------------------------------------

    /** Olayın altındaki simgenin öğesi, boş alanda null. */
    __elementAt(e) {
      const target = e.getOriginalTarget();
      return target && target.closest && this.__root && this.__root.contains(target) ? target.closest("[data-asset]") : null;
    },

    /** Kimliğin o anki satırı: liste çizimle olay arasında yenilenmiş olabilir. @return {Integer} yoksa -1 */
    __rowOf(id) {
      const model = this.__table.getTableModel();
      for (let row = 0; row < model.getRowCount(); row++) {
        if (String(model.getValue(0, row)) === id) {
          return row;
        }
      }
      return -1;
    },

    /** Hücre olayını tablonun kendisi yaymış gibi duyurur (qx tablo olayları gövde kaydırıcısında dinlenir). */
    __fireCell(type, e, row, column) {
      const scroller = this.__table.getPaneScroller(0);
      scroller.fireEvent(type, qx.ui.table.pane.CellEvent, [scroller, e, row, column], true);
    },

    __onTap(e) {
      const el = this.__elementAt(e);
      if (!el) {
        if (e.isLeftPressed()) {
          this.__table.getSelectionModel().resetSelection();
        }
        return;
      }
      const row = this.__rowOf(el.dataset.asset);
      if (row < 0) {
        return;
      }
      this.__setActive(el.dataset.asset);
      this.__table.getSelectionManager().handleTap(row, e);
      // Sütun 1 onay kutusudur; 3 işaret ve alt satır oku dışındaki sıradan bir hücre.
      this.__fireCell("cellTap", e, row, e.getOriginalTarget().closest(".ank-av-check") ? 1 : 3);
    },

    __onDbltap(e) {
      const el = this.__elementAt(e);
      const row = el ? this.__rowOf(el.dataset.asset) : -1;
      if (row >= 0 && !e.getOriginalTarget().closest(".ank-av-check")) {
        this.__fireCell("cellDbltap", e, row, 3);
      }
    },

    __onContextMenu(e) {
      const table = this.__table;
      const el = this.__elementAt(e);
      // Klavyenin menü tuşu simgenin değil görünümün üstünde olay üretir: imlecin durduğu simge esas alınır.
      const byKey = !el && !e.isRightPressed() && this.__activeId !== null && this.__tiles.get(this.__activeId);
      const target = el || (byKey ? byKey.el : null);
      const row = target ? this.__rowOf(target.dataset.asset) : -1;
      if (row >= 0) {
        this.__setActive(target.dataset.asset);
        table.getSelectionManager().handleTap(row, e);
      }
      this.__fireCell("cellContextmenu", e, row, 3);   // -1: boş alanın menüsü
      const menu = table.getContextMenu();
      e.preventDefault();
      if (!menu || !menu.getChildren().length) {
        return;
      }
      if (byKey) {
        const box = target.getBoundingClientRect();
        menu.openAtPoint({ left: Math.round(box.left + 24), top: Math.round(box.top + 24) });
      } else {
        menu.openAtPointer(e);
      }
    },

    // ---- Klavye --------------------------------------------------------------------------------------------------------------

    __setActive(id) {
      const old = this.__tiles.get(this.__activeId);
      const tile = this.__tiles.get(id);
      this.__activeId = tile ? id : null;
      [old, tile].forEach(t => {
        if (t) {
          t.cls = null;   // sınıfı bir sonraki çizimde yeniden yazılır
          t.el.classList.toggle("is-active", t === tile);
        }
      });
      this.getContentElement().setAttribute("aria-activedescendant", tile ? tile.el.id : null);
    },

    __reveal(id) {
      const tile = this.__tiles.get(id);
      if (tile) {
        tile.el.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    },

    /**
     * Ok yönündeki komşu simge, ekrandaki yerlerinden: önce aynı satır/sütun hizasındakiler, aralarında en yakını; hizada yoksa
     * hizadan sapması iki kat sayılarak en yakını. @return {Element|null}
     */
    __neighbour(from, direction) {
      const box = from.getBoundingClientRect();
      const across = direction === "Left" || direction === "Right";
      const gapOf = b => ({ Left: box.left - b.right, Right: b.left - box.right, Up: box.top - b.bottom, Down: b.top - box.bottom })[direction];
      let best = null;
      this.__tiles.forEach(({ el }) => {
        const b = el.getBoundingClientRect();
        const gap = gapOf(b);
        if (el === from || gap < -1) {
          return;
        }
        const aligned = across ? b.top < box.bottom && b.bottom > box.top : b.left < box.right && b.right > box.left;
        const offset = Math.abs(across ? (b.top + b.bottom - box.top - box.bottom) / 2 : (b.left + b.right - box.left - box.right) / 2);
        const score = [aligned ? 0 : 1, aligned ? gap : gap + 2 * offset, offset];
        const diff = best && score.map((v, i) => v - best.score[i]).find(d => Math.abs(d) > 0.5);
        if (!best || diff < 0) {
          best = { el, score };
        }
      });
      return best && best.el;
    },

    __onKeyDown(e) {
      if ((e.isCtrlPressed() || e.isMetaPressed()) && e.getKeyIdentifier() === "A") {
        const event = e.clone();
        event.setBubbles(false);                 // köpüren olay bileşene doğrudan duyurulamaz
        this.__table.dispatchEvent(event);       // tümünü işaretle/kaldır: tablodaki kural (page.Base)
        e.preventDefault();
        e.stopPropagation();
      }
    },

    __onKeyPress(e) {
      if (e.isCtrlPressed() || e.isMetaPressed() || e.isAltPressed() || !this.__tiles.size) {
        return;
      }
      const key = e.getKeyIdentifier();
      const active = this.__tiles.get(this.__activeId);
      let next = null;
      if (["Left", "Right", "Up", "Down"].includes(key)) {
        next = active ? this.__neighbour(active.el, key) : this.__grid.firstElementChild;
      } else if (key === "Home") {
        next = this.__grid.firstElementChild;
      } else if (key === "End") {
        next = this.__grid.lastElementChild;
      } else if ((key === "Space" || key === "Enter") && active) {
        const row = this.__rowOf(this.__activeId);
        if (row >= 0) {
          const strip = active.el.classList.contains("ank-av-strip");
          if (strip) {
            this.__fireCell("cellTap", e, row, 3);
          } else if (key === "Enter") {
            this.__fireCell("cellDbltap", e, row, 3);
          } else {
            const model = this.__table.getTableModel();
            model.setValue(1, row, !model.getValue(1, row));
          }
        }
        e.preventDefault();
        return;
      }
      if (!next) {
        return;   // o yönde simge yok: tarayıcı kendi kaydırmasını yapar
      }
      e.preventDefault();
      const id = next.dataset.asset;
      const row = this.__rowOf(id);
      this.__setActive(id);
      this.__reveal(id);
      if (row >= 0) {
        this.__table.getSelectionManager().handleMoveKeyDown(row, e);
      }
    }
  },

  destruct() {
    if (this.__root) {
      this.__root.remove();
    }
    this.__root = this.__grid = this.__tiles = this.__table = null;
  }
});
