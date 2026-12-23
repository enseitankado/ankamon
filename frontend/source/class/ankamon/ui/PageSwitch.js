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
 * Sol menüden sayfa geçişi (kullanıcı isteği 2026-12-23: «sağdaki içerik önce temizleniyor sonra oluşturuluyor»). ui.Shell'in
 * içerik yığınını sürer; amaç, içerik alanının geçişte hiçbir karede boş kalmamasıdır:
 *
 *  - Eski görüntü, yeni sayfa hazır olana dek ekranda kalır; ikisi aynı karede yer değiştirir (eskisi kısa sürede söner).
 *    Farklı sayfaya geçişte eski sayfanın kendisi görünür kalır; yığının seçimi ancak yer değişiminde yenisine geçer.
 *    Aynı sayfanın içinde (başka grup/sekme) tutulacak ayrı sayfa yoktur: içerik değişmeden önce DOM kopyası alınır ve üstte
 *    gösterilir. Sayfada görünen iframe varsa (Ekranlar kutucukları) kopyası çıkarılamaz: sayfa yerinde güncellenir.
 *  - Aynı kapsamla daha önce açılmış sayfa beklenmeden, son hâliyle gösterilir; verisi yerinde tazelenir (instant).
 *  - Bekleme geri bildirimi: LINE_MS'den kısa beklemede hiçbir şey, sonrasında üstte ince ilerleme çizgisi, SKELETON_MS'den
 *    sonra eski sayfanın yerine iskelet. REVEAL_MAX_MS'de sayfa hazır olduğu kadarıyla açılır, çizgi veri gelene dek sürer.
 *  - Beklerken ne eski görüntüye ne de hazırlanan sayfaya tıklanabilir (saydam sayfadaki düğmeye basılabiliyordu): üstteki
 *    katman (__layer) tıklamaları tutar. Sayfanın kendisine «pointer-events»/«inert» verilmez: ikisi de binlerce hücrenin
 *    biçemini baştan hesaplatır, geçişi Pi'de 100–200 ms uzatıyordu.
 *
 * Kullanım sırası: prepare() → sayfanın grubu/sekmesi değiştirilir → open() → sayfanın yenilemesi başlatılır → settle().
 *
 * Yığının DOM çocuklarını qooxdoo eşitler ve tanımadığı düğümü siler (qx.html.Node._syncChildren): kopya, çizgi ve iskelet bu
 * yüzden yığına qx.html düzeyinde eklenmiş ayrı bir katmanda (__layer) durur.
 */
qx.Class.define("ankamon.ui.PageSwitch", {
  extend: qx.core.Object,

  /** @param stack {qx.ui.container.Stack} sayfaların yığını */
  construct(stack) {
    super();
    ankamon.ui.PageSwitch.install();
    this.__stack = stack;
    this.__timers = [];
    this.__layer = new qx.html.Element("div", {
      position: "absolute", left: 0, top: 0, right: 0, bottom: 0, zIndex: 1000, overflow: "hidden", pointerEvents: "none"
    }, { "aria-hidden": "true" });
    stack.getContentElement().add(this.__layer);
  },

  statics: {
    /** Bu süreden kısa bekleme gösterilmez (göz kırpan gösterge, beklemenin kendisinden rahatsız edicidir). */
    LINE_MS: 150,
    /** Bu süreden sonra eski sayfanın yerini iskelet alır: tıklamanın karşılığı görülsün. */
    SKELETON_MS: 1000,
    /** Sayfa en geç bu sürede, hazır olduğu kadarıyla açılır. */
    REVEAL_MAX_MS: 3000,
    /** Sayfanın yenilemesi bittikten sonra, açılırken başlattığı öteki okumalar en çok bu kadar beklenir. */
    PENDING_MAX_MS: 800,
    /** Eski görüntünün sönme süresi. */
    FADE_MS: 110,

    /** Hazırlanan sayfa ekrana çıktı (qx ileti veriyolu; yük yok) — bkz. page.Devices.__checkScreens. */
    REVEALED: "ankamon.pageRevealed",

    /** Sayfaların durum sınıfları. HELD ve BUSY yalnız işarettir, biçemi yoktur. */
    HELD: "ank-page-held",
    INCOMING: "ank-page-incoming",
    BUSY: "ank-page-busy",

    __installed: false,
    __holding: 0,

    install() {
      if (this.__installed) {
        return;
      }
      this.__installed = true;
      const style = document.createElement("style");
      style.id = "ankamon-page-switch-css";
      // Çizgi ve iskelet yarı saydam gri/vurgu rengindedir: açık, koyu ve degrade temaların hepsinde okunur.
      style.textContent = `
        .${this.INCOMING}{opacity:0!important}
        .ank-ps-line{position:absolute;left:0;right:0;top:0;height:2px;overflow:hidden;animation:ank-ps-in .15s ease-out both}
        .ank-ps-line::before{content:'';position:absolute;top:0;bottom:0;left:0;width:35%;border-radius:2px;background:var(--ank-ps-accent);
          animation:ank-ps-slide 1.1s cubic-bezier(.45,0,.2,1) infinite}
        .ank-ps-skel{position:absolute;inset:0;padding:14px 18px;overflow:hidden;animation:ank-ps-in .2s ease-out both}
        .ank-ps-skel i{display:block;border-radius:6px;background:rgba(128,128,128,.2)}
        .ank-ps-skel .bar,.ank-ps-skel .row{display:flex;gap:10px;margin-bottom:12px}
        .ank-ps-skel .body{animation:ank-ps-pulse 1.6s ease-in-out infinite}
        @keyframes ank-ps-in{from{opacity:0}}
        @keyframes ank-ps-slide{0%{transform:translateX(-110%)}100%{transform:translateX(300%)}}
        @keyframes ank-ps-pulse{50%{opacity:.55}}
        @media (prefers-reduced-motion:reduce){
          .ank-ps-line,.ank-ps-skel,.ank-ps-skel .body{animation:none}
          .ank-ps-line::before{animation:none;width:100%;opacity:.6}
        }`;
      document.head.appendChild(style);

      // Tutulan eski sayfa hâlâ görünür ama artık açık sayfa değildir: isSeeable() onu görünür sayarsa zamanlayıcıları veri
      // çekmeyi sürdürür, Ekranlar görünümü de ortak ekran iframe'ini yeni sayfadan geri alırdı (ui.devices.ScreenFrame).
      const proto = qx.ui.core.Widget.prototype;
      const seeable = proto.isSeeable;
      const self = this;
      proto.isSeeable = function() {
        return seeable.call(this) &&
          (!self.__holding || !this.getContentElement().getDomElement().closest("." + self.HELD));
      };
    },

    /** Bileşen, hazırlanan (henüz ekrana çıkmamış) sayfanın içinde mi. */
    isIncoming(widget) {
      const el = widget.getContentElement() && widget.getContentElement().getDomElement();
      return !!(el && el.closest("." + this.INCOMING));
    },

    /** Kullanıcı işletim sisteminde hareketi azaltmış mı: animasyonların hepsi buna uyar. */
    reducedMotion() {
      return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    }
  },

  members: {
    __stack: null,
    __layer: null,
    /** Açık (ya da hazırlanan) sayfanın kaydırma kabı; yığının seçimi yer değişimine dek eski sayfadadır. */
    __current: null,
    /** __current'ın durumu: "" görünüyor | INCOMING hazırlanıyor (saydam) | BUSY görünüyor ama güncellenene dek tıklanamaz. */
    __state: "",
    /** Yeni sayfa hazırlanırken ekranda duran eski görüntü: {el, scroll?, release()}; yoksa null. */
    __old: null,
    /** Süren sönmeyi hemen bitiren işlev. */
    __finishFade: null,
    /** Aynı sayfa içi geçişte sayfa gizlenmeden yerinde mi güncellenecek (görünen iframe var). */
    __live: false,
    /** prepare() anına dek başlamış okumalar (bkz. io.Api.mark). */
    __mark: 0,
    __seq: 0,
    __timers: null,
    __line: null,

    /** Açık (ya da açılmakta olan) sayfanın kaydırma kabı. */
    current() {
      return this.__current;
    },

    __dom(scroll) {
      const el = scroll && !scroll.isDisposed() && scroll.getContentElement();
      return el ? el.getDomElement() : null;
    },

    __setState(state) {
      const el = this.__current.getContentElement();
      if (this.__state) {
        el.removeClass(this.__state);
      }
      if (state) {
        el.addClass(state);
      }
      this.__state = state;
      const layer = this.__layer.getDomElement();
      if (layer) {
        layer.style.pointerEvents = state ? "auto" : "none";
      }
    },

    /**
     * Geçişten hemen önce, sayfanın içeriği DEĞİŞTİRİLMEDEN (setGroup/selectTab) çağrılır.
     * @param scroll {qx.ui.container.Scroll} açılacak sayfanın kabı
     * @param instant {Boolean} sayfa bu kapsamla daha önce açıldı: eski görüntüyü tutmaya gerek yok
     */
    prepare(scroll, instant) {
      this.__live = false;
      this.__mark = ankamon.io.Api.mark();
      if (instant || scroll !== this.__current || this.__old && !this.__finishFade || this.__state === ankamon.ui.PageSwitch.INCOMING) {
        return;
      }
      if (this.__finishFade) {
        this.__finishFade();
      }
      const dom = this.__dom(scroll);
      if (!dom || !dom.offsetWidth) {
        return;
      }
      if ([...dom.querySelectorAll("iframe")].some(frame => frame.offsetWidth > 0)) {
        this.__live = true;
        return;
      }
      const old = this.__old = this.__ghost(dom);
      // Çağıran, içeriği değiştirirken hata verip open()'a ulaşamazsa kopya ekranda asılı kalmasın.
      const seq = this.__seq;
      setTimeout(() => {
        if (seq === this.__seq && this.__old === old) {
          this.__old = null;
          old.release();
        }
      }, 0);
    },

    /**
     * Sayfayı açar. Çağıran, sayfanın yenilemesini (activate) bu çağrıdan SONRA başlatıp sözünü settle()'a verir.
     * @param scroll {qx.ui.container.Scroll} açılacak sayfanın kabı
     * @param instant {Boolean} sayfa bu kapsamla daha önce açıldı: beklenmeden son hâliyle gösterilir
     */
    open(scroll, instant) {
      const C = ankamon.ui.PageSwitch;
      this.__seq++;
      this.__clearTimers();
      if (this.__finishFade) {
        this.__finishFade();
      }
      const previous = this.__current;
      const live = this.__live && previous === scroll;
      this.__live = false;
      let back = false;
      if (previous && previous !== scroll) {
        const shown = this.__state !== C.INCOMING;
        this.__setState("");
        if (this.__old && this.__old.scroll === scroll) {
          // Beklerken, hâlâ ekranda duran sayfaya geri dönüldü: hazırlanan sayfa hiç görünmeden bırakılır.
          back = true;
        } else if (shown && !this.__old) {
          this.__old = this.__hold(previous);
        }
        if (!this.__old || this.__old.scroll !== previous) {
          previous.hide();
        }
      }
      this.__current = scroll;
      if (back) {
        this.__old.release();
        this.__old = null;
      }
      scroll.show();
      if (live) {
        this.__setState(C.BUSY);
      } else if (instant || back) {
        this.__reveal();
      } else if (previous !== scroll || this.__old) {
        this.__setState(C.INCOMING);
      }
      qx.html.Element.flush();
    },

    /**
     * Açılan sayfanın yenilemesi: bitince sayfa gösterilir (zaten görünüyorsa yalnız bekleme çizgisi kalkar).
     * @param ready {Promise?} page.Base.activate sözü
     * @param done {Function?} yenileme bu geçiş geçerliyken bittiyse çağrılır: done(başarılı mı)
     */
    settle(ready, done) {
      const C = ankamon.ui.PageSwitch;
      const seq = this.__seq;
      const mark = this.__mark;
      const scroll = this.__current;
      const valid = () => seq === this.__seq && !this.isDisposed() && !scroll.isDisposed();
      const waiting = () => this.__state === C.INCOMING;
      const later = (ms, fn) => this.__timers.push(setTimeout(() => valid() && fn(), ms));
      later(C.LINE_MS, () => this.__showLine());
      later(C.SKELETON_MS, () => waiting() && this.__showSkeleton());
      later(C.REVEAL_MAX_MS, () => {
        if (waiting()) {
          this.__reveal();
        } else {
          this.__setState("");
          qx.html.Element.flush();
        }
      });
      const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
      // Bazı sekmeler verisini kendisi yükler, sayfanın sözüne katmaz (Oturumlar ▸ Hareketler, eklenti sekmeleri): sayfa
      // açılırken başlayan okumalar da beklenir. Bu görev bitince sayım kapanır: sonradan başlayanlar durum çubuğunun ve
      // zamanlayıcıların yoklamalarıdır, sayfayı bekletmez.
      let last = null;
      const closeCount = () => {
        last = last === null ? ankamon.io.Api.mark() : last;
      };
      setTimeout(closeCount, 0);
      let ok = true;
      Promise.resolve(ready).catch(() => false)
        .then(result => {
          ok = result !== false;
        })
        .then(() => {
          closeCount();
          return Promise.race([ankamon.io.Api.pendingBetween(mark, last), pause(C.PENDING_MAX_MS)]);
        })
        .then(() => pause(0)) // yanıtı bekleyen kod tabloyu doldursun
        .then(() => {
          if (!valid()) {
            return;
          }
          if (done) {
            done(ok);
          }
          if (!waiting()) {
            this.__clearTimers();
            this.__setState("");
            qx.html.Element.flush();
            return;
          }
          qx.ui.core.queue.Manager.flush();
          const show = () => {
            if (valid() && waiting()) {
              this.__clearTimers();
              this.__reveal();
            }
          };
          // Tablo satırları ve tuval çizimleri bir sonraki karelerde yazılır: iki kare sonra görünür. Arkadaki sekmede kare
          // üretilmez, beklenmez.
          if (document.hidden) {
            show();
          } else {
            requestAnimationFrame(() => requestAnimationFrame(show));
          }
        });
    },

    /** Eski görüntü ile yeni sayfa aynı karede yer değiştirir. */
    __reveal() {
      const C = ankamon.ui.PageSwitch;
      const scroll = this.__current;
      const old = this.__old;
      this.__setState("");
      qx.ui.core.queue.Manager.flush();
      qx.html.Element.flush();
      // Ortak ekran iframe'i de aynı karede taşınsın (eski sayfadaki kutucuklar bu ana dek görünür kaldı).
      qx.event.message.Bus.dispatchByName(C.REVEALED);
      const finish = () => {
        if (this.__old === old) {
          this.__old = null;
        }
        if (old) {
          old.release();
        }
        if (!scroll.isDisposed()) {
          this.__stack.setSelection([scroll]);
        }
      };
      if (!old || document.hidden || C.reducedMotion() || typeof old.el.animate !== "function") {
        finish();
        return;
      }
      const options = { duration: C.FADE_MS, easing: "ease-out", fill: "forwards" };
      // Yalnız eskisi söner, yenisi ilk kareden tam görünür: ikisi birden oynatılınca ortak kısımlar (araç çubuğu) bir an soluyordu.
      const fade = old.el.animate([{ opacity: 1 }, { opacity: 0 }], options);
      const end = this.__finishFade = () => {
        this.__finishFade = null;
        finish();
        qx.html.Element.flush();
        fade.cancel();
      };
      fade.onfinish = () => this.__finishFade === end && end();
    },

    /** Farklı sayfaya geçiş: eski sayfa yer değişimine dek görünür kalır, bırakılınca gizlenir. */
    __hold(scroll) {
      const C = ankamon.ui.PageSwitch;
      const el = this.__dom(scroll);
      if (!el) {
        return null;
      }
      scroll.getContentElement().addClass(C.HELD);
      if (el.contains(document.activeElement)) {
        document.activeElement.blur(); // yazılan harfler eski sayfaya gitmesin
      }
      C.__holding++;
      let held = true;
      return {
        el, scroll,
        release: () => {
          if (!held) {
            return;
          }
          held = false;
          C.__holding--;
          if (!scroll.isDisposed()) {
            scroll.getContentElement().removeClass(C.HELD);
            if (scroll !== this.__current) {
              scroll.hide();
            }
          }
        }
      };
    },

    /** Aynı sayfanın içinde geçiş: o anki görüntünün kopyası (tuvaller, kutu değerleri ve kaydırma konumlarıyla). */
    __ghost(dom) {
      const copy = dom.cloneNode(true);
      const from = dom.getElementsByTagName("*");
      const to = copy.getElementsByTagName("*");
      const scrolled = [];
      const drop = [];
      for (let i = 0; i < from.length; i++) {
        const a = from[i];
        const b = to[i];
        if (a.scrollTop || a.scrollLeft) {
          scrolled.push([b, a.scrollTop, a.scrollLeft]);
        }
        if (a.localName === "canvas") {
          if (a.width && a.height) {
            b.getContext("2d").drawImage(a, 0, 0);
          }
        } else if (a.localName === "iframe" || a.localName === "video" || a.localName === "audio") {
          drop.push(b); // görünmüyor (görünen iframe'li sayfanın kopyası alınmaz); kopyası boşuna yüklenmesin
        } else if (a.localName === "select") {
          b.selectedIndex = a.selectedIndex;
        }
      }
      drop.forEach(el => el.remove());
      const box = dom.getBoundingClientRect();
      const layer = this.__layerDom();
      const base = layer.getBoundingClientRect();
      copy.inert = true;
      copy.style.left = box.left - base.left + "px";
      copy.style.top = box.top - base.top + "px";
      layer.appendChild(copy);
      scrolled.forEach(([el, top, left]) => {
        el.scrollTop = top;
        el.scrollLeft = left;
      });
      return { el: copy, release: () => copy.remove() };
    },

    __layerDom() {
      if (!this.__layer.getDomElement()) {
        qx.html.Element.flush();
      }
      return this.__layer.getDomElement();
    },

    __showLine() {
      const layer = this.__layerDom();
      if (layer && !this.__line) {
        this.__line = document.createElement("div");
        this.__line.className = "ank-ps-line";
        this.__line.style.setProperty("--ank-ps-accent", ankamon.theme.SemanticColor.resolve("accent"));
        layer.appendChild(this.__line);
        this.__stack.getContentElement().setAttribute("aria-busy", "true", true);
      }
    },

    __showSkeleton() {
      const layer = this.__layerDom();
      if (!layer) {
        return;
      }
      if (this.__old) {
        this.__old.release();
        qx.html.Element.flush();
      }
      const el = document.createElement("div");
      el.className = "ank-ps-skel";
      const cells = (cls, widths, height) => `<div class="${cls}">` +
        widths.map(w => `<i style="width:${w};height:${height}px"></i>`).join("") + "</div>";
      let html = cells("bar", ["96px", "120px", "84px", "110px"], 26) + '<div class="body">' + cells("row", ["100%"], 24);
      const rows = Math.min(24, Math.ceil(layer.clientHeight / 30));
      for (let i = 0; i < rows; i++) {
        html += cells("row", [`${14 + i * 7 % 9}%`, `${20 + i * 5 % 11}%`, `${10 + i * 3 % 7}%`, `${24 + i * 11 % 13}%`], 14);
      }
      el.innerHTML = html + "</div>";
      layer.insertBefore(el, this.__line);
      this.__old = { el, release: () => el.remove() };
    },

    __clearTimers() {
      this.__timers.forEach(clearTimeout);
      this.__timers = [];
      if (this.__line) {
        this.__line.remove();
        this.__line = null;
        this.__stack.getContentElement().setAttribute("aria-busy", null, true);
      }
    }
  },

  destruct() {
    this.__seq++;
    this.__timers.forEach(clearTimeout);
    if (this.__finishFade) {
      this.__finishFade();
    }
    if (this.__old) {
      this.__old.release();
    }
    this.__stack = this.__layer = this.__current = this.__old = null;
  }
});
