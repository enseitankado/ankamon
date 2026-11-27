/*
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Ankamon — ETAP akıllı tahtaları için merkezi log, izleme ve yönetim sunucusu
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
 * Web terminal penceresinde pano (kullanıcı isteği 2026-11-27): üst çubukta Kopyala / Yapıştır düğmeleri (yazı boyutu
 * düğmelerinin hemen önünde) ve terminalde sağ tık menüsü (Kopyala, Yapıştır, Tümünü seç).
 *
 * xterm'in seçimi tuvale çizilir (DOM seçimi değildir), xterm nesnesi de webssh'in main.js kapanışında gizlidir; imaj
 * derlenirken uygulanan yama (docker/rootfs/webssh-clipboard-patch.py) webssh sayfasının "wssh" nesnesine
 * ankamon_selection / ankamon_select_all / ankamon_paste / ankamon_focus ekler ve sağ tık, seçim değişimi, odak için en
 * üst pencereye {type: "ankamon-webssh", event, x, y, has} iletisi yollar. Bu sınıf o iletileri yalnız kendi
 * iframe'inin (çoklu terminalde multishell'in iç iframe'lerinin) penceresinden kabul eder.
 *
 * Pano: navigator.clipboard güvenli bağlam (https) ve izin ister. Kopyalamada başarısızlıkta execCommand("copy")
 * (ankamon.util.Clipboard), o da olmazsa metin seçili hâlde bir kutuda gösterilir (Ctrl+C). Yapıştırmada okuma izni yoksa küçük bir yapıştırma
 * kutusu açılır (Ctrl+V ile kutuya, Gönder) — terminalin içinde Ctrl+Shift+V her zaman tarayıcının kendi yapıştırmasıdır.
 * Çoklu terminalde Yapıştır yalnız etkin panoya (son tıklanan/sağ tıklanan) gider, bütün panolara değil.
 */
qx.Class.define("ankamon.ui.ssh.TerminalClipboard", {
  type: "static",

  statics: {
    /**
     * Düğmeleri çubuğa (index konumuna) ekler, ileti dinleyicisini ve sağ tık menüsünü kurar; pencere kapanınca söker.
     * @param win {qx.ui.window.Window} terminal penceresi
     * @param bar {qx.ui.container.Composite} üst çubuk
     * @param index {Integer} düğmelerin çubuktaki konumu
     * @param frame {qx.ui.embed.Iframe} terminal iframe'i (webssh ya da multishell)
     */
    install(win, bar, index, frame) {
      const state = { active: null, frame };
      const copyBtn = new qx.ui.form.Button("Kopyala").set({ padding: [1, 8], enabled: false,
        toolTipText: "Terminalde seçili metni panoya kopyalar (terminalde Ctrl+Shift+C). Önce fareyle metin seçin." });
      const pasteBtn = new qx.ui.form.Button("Yapıştır").set({ padding: [1, 8],
        toolTipText: "Panodaki metni terminale yapıştırır (terminalde Ctrl+Shift+V)." });
      const note = new qx.ui.basic.Label("").set({ alignY: "middle", textColor: "text-disabled" });
      copyBtn.addListener("execute", () => this.copy(state, note));
      pasteBtn.addListener("execute", () => this.paste(state, note));
      [copyBtn, pasteBtn, note, new qx.ui.core.Spacer(12)].forEach((w, i) => bar.addAt(w, index + i));

      const menu = new qx.ui.menu.Menu();
      const mCopy = new qx.ui.menu.Button("Kopyala");
      const mPaste = new qx.ui.menu.Button("Yapıştır");
      const mAll = new qx.ui.menu.Button("Tümünü seç");
      mCopy.addListener("execute", () => this.copy(state, note));
      mPaste.addListener("execute", () => this.paste(state, note));
      mAll.addListener("execute", () => {
        const w = this.__activePane(state);
        try {
          w.wssh.ankamon_select_all();
        } catch (e) {
          // terminal bağlı değil
        }
      });
      menu.add(mCopy);
      menu.add(mPaste);
      menu.addSeparator();
      menu.add(mAll);
      qx.core.Init.getApplication().getRoot().add(menu); // köke bağlı: pencereyle birlikte gitmez, close'ta destroy

      const onMessage = e => {
        const d = e.data;
        if (!d || d.type !== "ankamon-webssh" || e.origin !== window.location.origin) {
          return;
        }
        if (!this.__panes(state).includes(e.source)) {
          return; // başka bir terminal penceresinin iletisi
        }
        state.active = e.source;
        if (d.event === "selection" || d.event === "focus" || d.event === "contextmenu") {
          copyBtn.setEnabled(!!d.has);
        }
        if (d.event === "copy-failed") {
          this.__note(note, "Kopyalanamadı: tarayıcı pano iznini vermedi — Kopyala düğmesini deneyin.");
        }
        if (d.event === "contextmenu") {
          mCopy.setEnabled(!!d.has);
          menu.placeToPoint({ left: Math.round(d.x), top: Math.round(d.y) });
          menu.show();
        } else if (d.event === "focus" && menu.isVisible()) {
          menu.hide(); // iframe'e tıklama qx'e ulaşmaz: açık menü terminale dönülünce kapanır
        }
      };
      window.addEventListener("message", onMessage);
      win.addListener("close", () => {
        window.removeEventListener("message", onMessage);
        menu.destroy();
      });
    },

    /** Terminal bölmelerinin pencereleri: tekli terminalde iframe'in kendisi, çoklu terminalde iç iframe'ler. */
    __panes(state) {
      const el = state.frame.getContentElement().getDomElement();
      const w = el && el.contentWindow;
      if (!w) {
        return [];
      }
      try {
        if (w.wssh) {
          return [w];
        }
        const list = [];
        for (let i = 0; i < w.frames.length; i++) {
          list.push(w.frames[i]);
        }
        return list;
      } catch (e) {
        return [];
      }
    },

    /** Etkin bölme: son ileti gönderen (hâlâ açıksa), yoksa tek bölme; çoklu terminalde etkin yoksa null. */
    __activePane(state) {
      const panes = this.__panes(state);
      if (state.active && panes.includes(state.active)) {
        return state.active;
      }
      return panes.length === 1 ? panes[0] : null;
    },

    __selection(w) {
      try {
        return (w && w.wssh && w.wssh.ankamon_selection && w.wssh.ankamon_selection()) || "";
      } catch (e) {
        return "";
      }
    },

    /** Kısa geri bildirim (çubukta, birkaç saniye). */
    __note(label, text) {
      label.setValue(text);
      if (label.__ankamonClipTimer) {
        label.__ankamonClipTimer.stop();
      }
      label.__ankamonClipTimer = qx.event.Timer.once(() => {
        if (!label.isDisposed()) {
          label.setValue("");
        }
      }, null, 4000);
    },

    /** Seçili metni panoya kopyalar (etkin bölme; yoksa seçimi olan ilk bölme). */
    async copy(state, note) {
      let text = this.__selection(this.__activePane(state));
      if (!text) {
        text = this.__panes(state).map(w => this.__selection(w)).find(t => t) || "";
      }
      if (!text) {
        this.__note(note, "Seçili metin yok — önce terminalde fareyle metin seçin.");
        return;
      }
      if (await ankamon.util.Clipboard.copy(text)) { // navigator.clipboard, olmazsa execCommand("copy")
        this.__note(note, "Kopyalandı (" + text.length + " karakter).");
        return;
      }
      this.__manualBox("Kopyala", "Tarayıcı panoya yazma izni vermedi. Metin seçili — Ctrl+C ile kopyalayın.", text, null);
    },

    /** Panodaki metni etkin bölmeye yapıştırır; okuma izni yoksa yapıştırma kutusu açar. */
    async paste(state, note) {
      const w = this.__activePane(state);
      if (!w) {
        this.__note(note, "Önce yapıştırılacak panoya tıklayın.");
        return;
      }
      if (!w.wssh || !w.wssh.ankamon_paste) {
        this.__note(note, "Terminal hazır değil (bağlantı yok ya da sunucu imajı eski).");
        return;
      }
      let text = null;
      try {
        text = await navigator.clipboard.readText();
      } catch (e) {
        text = null; // izin verilmedi / desteklenmiyor
      }
      if (text) {
        w.wssh.ankamon_paste(text);
        return;
      }
      if (text === "") {
        this.__note(note, "Pano boş.");
        return;
      }
      this.__manualBox("Yapıştır",
        "Tarayıcı panoyu okuma izni vermedi. Metni aşağıya Ctrl+V ile yapıştırıp Gönder'e basın " +
        "(ya da terminalin içinde Ctrl+Shift+V kullanın).", "", t => w.wssh.ankamon_paste(t));
    },

    /** Yedek kutu: onSend verilirse yapıştırma (Gönder), verilmezse elle kopyalama için seçili metin. */
    __manualBox(caption, message, text, onSend) {
      const D = ankamon.ui.Dialog;
      const win = D.window(caption, 460);
      win.add(new qx.ui.basic.Label(message).set({ rich: true, wrap: true }));
      const area = new qx.ui.form.TextArea(text).set({ font: "app-mono", height: 120 });
      win.add(area, { flex: 1 });
      const close = new qx.ui.form.Button(onSend ? "Vazgeç" : "Kapat");
      close.addListener("execute", () => win.close());
      const buttons = [close];
      if (onSend) {
        const send = new qx.ui.form.Button("Gönder");
        send.addListener("execute", () => {
          const t = area.getValue();
          win.close();
          if (t) {
            onSend(t);
          }
        });
        buttons.unshift(send);
      }
      D.buttons(win, buttons);
      win.addListenerOnce("appear", () => {
        area.focus();
        if (!onSend) {
          area.selectAllText();
        }
      });
      win.open();
    }
  }
});
