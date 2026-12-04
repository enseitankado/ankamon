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
 * Sağ menü (ve araç çubuğu) "Web sitesi aç…" penceresi (kullanıcı isteği 2026-12-04): adres, "Ön izle" ile sitenin cihaz
 * ekranında nasıl görüneceğinin küçük bir hâli, "Aç" ile seçili bilgisayarlarda oturum açmış kullanıcının varsayılan
 * tarayıcısında tam ekran açılış (görev open_url — worker executor/open_url.py; Windows: open_url_windows.py).
 *
 * Ön izleme cihaz ekranını taklit eder: sayfa SCREEN_W×SCREEN_H (tam ekran tarayıcının mantıksal görüntü alanı) boyutunda bir
 * iframe'de çizilir, CSS transform ile ön izleme alanına sığacak kadar küçültülür (16:9 korunur, kenarlar boş kalır). Pencere
 * boyutlandırılabilir (sağ alt tutamak — ui.WindowResizeGrip, büyütme düğmesi): büyütülünce ön izleme de büyür.
 *
 * Çerçeve sorunu: çoğu site başka sayfanın çerçevesinde gösterilmeyi yasaklar (X-Frame-Options / CSP frame-ancestors). Sunucu
 * önce adresi denetler (GET /api/website-preview/check — bkz. backend Api/WebsitePreviewApi.php):
 *  - direct: site izin veriyor → iframe siteyi doğrudan yükler (sandbox: kendi kökeninde çalışır, Ankamon sayfasını
 *    yönlendiremez; adres Ankamon'un kendisiyse allow-same-origin verilmez);
 *  - proxy: site yasaklıyor → HTML Ankamon üzerinden, yalıtılmış (opak köken: sunucuda CSP sandbox + burada sandbox'ta
 *    allow-same-origin yok — sitenin betikleri Ankamon'a dokunamaz) gösterilir; bazı öğeler eksik görünebilir;
 *  - unverified: sunucu denetleyemedi (yerel ağ adresi vb.; sunucu yerel ağa istek atmaz) → bu tarayıcıdan doğrudan denenir;
 *  - none: ön izleme yok, neden yazılır — "Aç" yine çalışır.
 * Site çerçeveye izin vermiyorsa (proxy/none) ya da sunucu denetleyemediyse (unverified) bu durum ön izleme ALANININ İÇİNDE,
 * üstte bir uyarı şeridiyle açıkça yazılır (kullanıcı isteği 2026-12-04: yalıtılmış kopya boş/bozuk görünebiliyor, alttaki
 * küçük durum satırı gözden kaçıyordu); şerit "×" ile gizlenir, sonraki ön izlemede yeniden çıkar.
 */
qx.Class.define("ankamon.ui.devices.WebsiteOpenWindow", {
  type: "static",

  statics: {
    /** Cihazdaki tam ekran tarayıcının mantıksal görüntü alanı (akıllı tahtaların tipik 1080p'si). */
    SCREEN_W: 1920,
    SCREEN_H: 1080,
    /** Doğrudan kip: site kendi kökeninde; üst sayfaya gezinme (çerçeve kırma) yok. */
    SANDBOX_DIRECT: "allow-scripts allow-forms allow-popups allow-same-origin",
    /** Yalıtılmış kip: opak köken (allow-same-origin YOK) — sunucunun CSP sandbox başlığıyla aynı. */
    SANDBOX_ISOLATED: "allow-scripts allow-forms allow-popups",
    /** Yükleme bu kadar sürerse "Yükleniyor…" örtüsü kalkar (yavaş sitede eldeki görünsün). */
    LOAD_WAIT_MS: 20000,

    /**
     * Yazılan adresi düzenler: şema yoksa https:// eklenir; tarayıcının URL ayrıştırıcısıyla kodlanır (Türkçe alan adı →
     * punycode, boşluk → %20); görev/API kuralının kabul etmediği tırnak ve ters bölü de yüzdeyle kodlanır (bkz.
     * JobsApi::openUrlJob). Geçersizse null.
     */
    normalize(raw) {
      let text = String(raw || "").trim();
      if (!text || /^https?:\/*$/i.test(text)) {
        return null;
      }
      if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
        if (!/^https?:\/\//i.test(text)) {
          return null;
        }
      } else {
        text = "https://" + text;
      }
      let url;
      try {
        url = new URL(text);
      } catch (e) {
        return null;
      }
      if (!/^https?:$/.test(url.protocol) || !url.hostname) {
        return null;
      }
      return url.href.replace(/['`\\"<> ]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0"));
    },

    /**
     * @param devices {Array} sitenin açılacağı cihazlar (sağ menünün uygun bulduğu: oturumu açık ya da Windows)
     * @param onOpen {Function} url => void — "Aç" (görevi başlatır; pencere önce kapanır)
     */
    open(devices, onOpen) {
      const esc = qx.bom.String.escape;
      const P = ankamon.ui.devices.WebsiteOpenWindow;
      const name = d => d.label || d.hostname || d.ip || "#" + d.id;
      const where = devices.length === 1 ? `<b>${esc(name(devices[0]))}</b> bilgisayarında` : `<b>${devices.length} bilgisayarda</b>`;
      const families = ankamon.ui.devices.Platforms.counts(devices).length > 1 ? ` (${ankamon.ui.devices.Platforms.summary(devices)})` : "";

      const win = ankamon.ui.Dialog.window("Web sitesi aç", 620, { maximizable: true });
      win.set({ minWidth: 440, minHeight: 420 });
      win.add(new qx.ui.basic.Label(
        `${where}${families} açılacak: oturum açmış kullanıcının varsayılan tarayıcısında, <b>tam ekran</b>. ` +
        "Oturumu kapalı bilgisayarlar atlanır."
      ).set({ rich: true, wrap: true }));

      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(6));
      const field = new qx.ui.form.TextField("https://").set({ placeholder: "https://www.ornek.gov.tr" });
      row.add(field, { flex: 1 });
      const previewButton = new qx.ui.form.Button("Ön izle").set({
        toolTipText: `Sitenin cihaz ekranında (${P.SCREEN_W}×${P.SCREEN_H}, tam ekran) nasıl görüneceğini küçültülmüş gösterir.`
      });
      row.add(previewButton);
      win.add(row);

      // Ön izleme alanı: düz <iframe> (Html bileşeni; qx.ui.embed.Iframe'in saydam "blocker" katmanı açık kalıp tıklamaları
      // yutabiliyordu — bkz. page.Devices). Sürükleme sırasında iframe'i aşağıdaki block/release devre dışı bırakır.
      const stage = new qx.ui.embed.Html(
        "<div data-wpv='screen' style='position:absolute;left:0;top:0;width:0;height:0;overflow:hidden;background:#1b1b1b;" +
        "border-radius:3px;box-shadow:0 0 0 1px rgba(128,128,128,.55)'>" +
        "<div data-wpv='msg' style='position:absolute;left:0;top:0;right:0;bottom:0;z-index:1;display:flex;align-items:center;" +
        "justify-content:center;text-align:center;padding:12px;box-sizing:border-box;color:#d0d0d0;font-size:13px;line-height:1.5;" +
        "background:rgba(27,27,27,.88)'></div>" +
        "<div data-wpv='note' style='position:absolute;left:0;top:0;right:0;z-index:2;display:none;align-items:flex-start;gap:8px;" +
        "padding:7px 30px 7px 10px;box-sizing:border-box;background:#fff4ce;color:#3d2e00;font-size:12.5px;line-height:1.45;" +
        "border-bottom:1px solid #e0b400;box-shadow:0 1px 4px rgba(0,0,0,.35)'>" +
        "<span style='font-size:16px;line-height:1.1'>⚠</span><div data-wpv='notetext'></div>" +
        "<span data-wpv='noteclose' title='Uyarıyı gizle' style='position:absolute;right:8px;top:5px;cursor:pointer;" +
        "font-size:15px;color:#6b5500'>✕</span></div></div>"
      ).set({ overflowX: "hidden", overflowY: "hidden", minWidth: 320, minHeight: 180, height: 310 });
      win.add(stage, { flex: 1 });

      const status = new qx.ui.basic.Label("").set({ rich: true, wrap: true, textColor: "app-muted" });
      win.add(status);

      const cancel = new qx.ui.form.Button("Vazgeç");
      const go = new qx.ui.form.Button("Aç");
      ankamon.ui.Dialog.buttons(win, [cancel, go]);

      let frame = null;
      let seq = 0;
      let loadTimer = null;
      let messageText = "Adresi yazıp <b>Ön izle</b>'ye basın: site, cihazın ekranında görüneceği gibi burada küçültülmüş gösterilir.";
      const node = key => {
        const dom = stage.getContentElement().getDomElement();
        return dom ? dom.querySelector(`[data-wpv='${key}']`) : null;
      };
      const showMessage = html => {
        messageText = html;
        const msg = node("msg");
        if (msg) {
          // Tek blok: esnek kutuda metin ve <b> ayrı öğe olup aradaki boşluklar yutulmasın.
          msg.innerHTML = html ? `<div>${html}</div>` : "";
          msg.style.display = html ? "flex" : "none";
        }
      };
      // Ön izleme alanının üstündeki uyarı şeridi (çerçeve yasağı / denetlenemeyen adres); boş metin şeridi kaldırır.
      let noteHtml = "";
      const showNote = html => {
        noteHtml = html || "";
        const note = node("note");
        if (note) {
          node("notetext").innerHTML = noteHtml;
          note.style.display = noteHtml ? "flex" : "none";
        }
      };
      const layout = () => {
        const screen = node("screen");
        const size = stage.getInnerSize();
        if (!screen || !size) {
          return;
        }
        const scale = Math.min(size.width / P.SCREEN_W, size.height / P.SCREEN_H);
        const w = Math.floor(P.SCREEN_W * scale);
        const h = Math.floor(P.SCREEN_H * scale);
        Object.assign(screen.style, {
          left: Math.floor((size.width - w) / 2) + "px", top: Math.floor((size.height - h) / 2) + "px", width: w + "px", height: h + "px"
        });
        if (frame) {
          frame.style.transform = `scale(${scale})`;
        }
      };
      stage.addListener("appear", () => {
        showMessage(messageText);
        showNote(noteHtml);
        const close = node("noteclose");
        if (close && !close.onclick) {
          close.onclick = () => (node("note").style.display = "none");
        }
        layout();
      });
      stage.addListener("resize", layout);

      // Pencereyi boyutlandırırken/taşırken işaretçi iframe'in üstüne gelince olaylar iframe'e gider, sürükleme takılır:
      // Ankamon belgesinde bir işaretçi basılıyken iframe olay almaz (iframe'in içine tıklamak belgeye ulaşmaz, etkilenmez).
      const block = () => frame && (frame.style.pointerEvents = "none");
      const release = () => frame && (frame.style.pointerEvents = "");
      document.addEventListener("pointerdown", block, true);
      document.addEventListener("pointerup", release, true);
      document.addEventListener("pointercancel", release, true);

      const clearFrame = () => {
        if (loadTimer) {
          clearTimeout(loadTimer);
          loadTimer = null;
        }
        if (frame) {
          frame.remove();   // sesli/görüntülü içerik de durur
          frame = null;
        }
      };
      const loadFrame = (src, isolated) => {
        clearFrame();
        const screen = node("screen");
        if (!screen) {
          return;
        }
        let sameOrigin = false;
        try {
          sameOrigin = new URL(src, window.location.href).origin === window.location.origin;
        } catch (e) {
          sameOrigin = true;
        }
        const el = document.createElement("iframe");
        el.setAttribute("sandbox", isolated || sameOrigin ? P.SANDBOX_ISOLATED : P.SANDBOX_DIRECT);
        el.setAttribute("referrerpolicy", "no-referrer");
        el.setAttribute("title", "Web sitesi ön izlemesi");
        el.style.cssText = `position:absolute;left:0;top:0;width:${P.SCREEN_W}px;height:${P.SCREEN_H}px;border:0;` +
          "background:#fff;transform-origin:0 0";
        const loaded = () => {
          if (frame === el) {
            showMessage("");
          }
        };
        el.addEventListener("load", loaded);
        loadTimer = setTimeout(loaded, P.LOAD_WAIT_MS);
        el.src = src;
        screen.appendChild(el);
        frame = el;
        showMessage("Yükleniyor…");
        layout();
      };
      const setStatus = html => status.setValue(html || "");
      const red = text => `<span style="color:#c42b1c">${text}</span>`;

      const preview = async () => {
        const url = P.normalize(field.getValue());
        if (!url) {
          clearFrame();
          showMessage("Geçerli bir web adresi yazın (ör. https://www.meb.gov.tr).");
          setStatus("");
          return;
        }
        field.setValue(url);
        const mine = ++seq;
        clearFrame();
        showNote("");
        showMessage("Site denetleniyor…");
        setStatus("");
        previewButton.setEnabled(false);
        let res;
        try {
          res = await ankamon.io.Api.get("/website-preview/check", { url });
        } catch (e) {
          if (mine === seq && !win.isDisposed()) {
            showMessage("Ön izleme yapılamadı.");
            setStatus(red(esc(e.message)));
          }
          return;
        } finally {
          if (!win.isDisposed()) {
            previewButton.setEnabled(true);
          }
        }
        if (mine !== seq || win.isDisposed()) {
          return;
        }
        const sizeNote = `Cihaz ekranı (${P.SCREEN_W}×${P.SCREEN_H}) küçültülmüş gösteriliyor; büyütmek için pencereyi sağ alt ` +
          "köşesinden genişletin.";
        const httpNote = res.status >= 400 ? ` Site HTTP ${res.status} yanıtı verdi.` : "";
        if (res.mode === "direct") {
          loadFrame(res.frame_url || url, false);
          setStatus(esc(sizeNote + httpNote));
        } else if (res.mode === "proxy") {
          loadFrame("/api/website-preview/page?url=" + encodeURIComponent(res.final_url || url), true);
          showNote("<b>Bu site çerçeve içinde görüntülenmeye izin vermiyor.</b> " + esc(res.reason || "") +
            "<br>Aşağıdaki görünüm Ankamon üzerinden alınmış yaklaşık bir kopyadır: boş, eksik ya da farklı görünebilir. " +
            "<b>Aç</b> ile cihazlarda site olağan biçimde, tam olarak açılır.");
          setStatus(esc(sizeNote + httpNote));
        } else if (res.mode === "unverified") {
          const target = res.frame_url || url;
          const why = String(res.reason || "bilinmeyen neden").replace(/\.$/, "");
          if (window.location.protocol === "https:" && /^http:/i.test(target)) {
            // Tarayıcı HTTPS sayfasında http:// çerçeveyi (karışık içerik) hiç yüklemez; boşuna "Yükleniyor…" beklenmesin.
            showMessage("Güvenli olmayan (http://) bu adres Ankamon'un HTTPS sayfasında ön izlenemez; <b>Aç</b> ile cihazlarda " +
              "yine de açılabilir.");
            setStatus(esc(`Ankamon bu adresi sunucudan denetlemedi: ${why}.`));
          } else {
            loadFrame(target, false);
            showNote("<b>Sitenin çerçeve içinde görüntülenmeye izin verip vermediği denetlenemedi</b> (" + esc(why) + "). " +
              "Aşağıda boş ya da «bağlanmayı reddetti» sayfası görünüyorsa site çerçeveye izin vermiyordur; <b>Aç</b> ile " +
              "cihazlarda yine de açılabilir.");
            setStatus(esc(sizeNote));
          }
        } else {
          showMessage("<b>Bu adres çerçeve içinde görüntülenmeye izin vermiyor</b> ve bir web sayfası değil" +
            (res.type ? ` (${esc(res.type)})` : "") + "; ön izlenemez.<br>" + esc(res.reason || "") +
            "<br><b>Aç</b> ile cihazlarda yine de açılabilir.");
          setStatus("");
        }
      };

      previewButton.addListener("execute", preview);
      field.addListener("keypress", e => {
        if (e.getKeyIdentifier() === "Enter") {
          preview();
        }
      });
      cancel.addListener("execute", () => win.close());
      go.addListener("execute", () => {
        const url = P.normalize(field.getValue());
        if (!url) {
          ankamon.ui.Dialog.alert("Geçerli bir web adresi yazın (ör. https://www.meb.gov.tr).");
          return;
        }
        win.close();
        onOpen(url);
      });
      win.addListener("close", () => {
        seq++;
        clearFrame();
        document.removeEventListener("pointerdown", block, true);
        document.removeEventListener("pointerup", release, true);
        document.removeEventListener("pointercancel", release, true);
      });
      win.open();
      win.addListenerOnce("appear", () => {
        field.focus();
        field.selectAllText();
      });
    }
  }
});
