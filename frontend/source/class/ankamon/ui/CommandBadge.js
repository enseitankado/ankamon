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
 * Ekranın ortasında beliren ve kendiliğinden solarak kaybolan "komut gönderildi" rozeti (kullanıcı isteği 2026-12-09).
 * Pencere açmadan çalışan işlerde (çıktı penceresi gizlenmiş Kapat/Yeniden başlat/Uyandır, Oturum aç/kapat, Ekran ▸ Kilitle,
 * Ses durumunu oku…) komutun gönderildiğine dair hiçbir iz kalmıyordu. Rozet bilgi verir, bir şey sordurmaz: tıklamayı
 * engellemez (pointer-events yok), odağı çalmaz, düğmesi yoktur. Aynı bilgi kalıcı olarak başka yerde de görünür (Ekranlar
 * kutucuğunun sol altı, grid'in Oturum/Ses sütunları, Arka plan işlemleri) — rozet kaçırılsa da bilgi kaybolmaz.
 *
 * Teknik: popover="manual" (üst katman — açık qx pencerelerinin de üstünde; ışıkla kapanma yok, odak almaz); tarayıcıda popover
 * yoksa sabit konumlu, yüksek z-index'li aynı öğe. Ekran okuyucuya ariaNotify ile, yoksa sayfada kalıcı bir canlı bölgeyle
 * (role="status") duyurulur. Hareket azaltma tercihinde ölçek animasyonu yok, yalnız kısa görünüp solar.
 * Aynı anda yalnız bir rozet: yenisi eskisinin yerine geçer.
 */
qx.Class.define("ankamon.ui.CommandBadge", {
  type: "static",

  statics: {
    // Görünme + bekleme + solma toplamı (CSS animasyonuyla aynı süre).
    SHOW_MS: 2400,

    CSS: `
      .ankamon-cmd-badge { position: fixed; inset: 0; margin: auto; width: fit-content; height: fit-content;
        max-width: min(90vw, 560px); box-sizing: border-box; padding: 14px 22px; border: 0; border-radius: 14px;
        display: flex; align-items: center; gap: 12px; background: rgba(22, 27, 34, .9); color: #fff;
        font: 600 15px/1.35 "Segoe UI", Roboto, system-ui, sans-serif; text-align: start; overflow-wrap: anywhere;
        box-shadow: 0 10px 32px rgba(0, 0, 0, .35); pointer-events: none; z-index: 2147483000; overflow: visible;
        animation: ankamon-cmd-badge 2.4s ease-out forwards; }
      .ankamon-cmd-badge .ic { flex: 0 0 auto; display: inline-flex; width: 26px; height: 26px; border-radius: 50%;
        align-items: center; justify-content: center; font-size: 15px; background: #2e9e5b; }
      .ankamon-cmd-badge.busy .ic { background: #0067c0; }
      .ankamon-cmd-badge.err .ic { background: #d93025; }
      .ankamon-cmd-badge .sub { display: block; font-weight: 400; font-size: 13px; opacity: .85; }
      @keyframes ankamon-cmd-badge {
        0% { opacity: 0; transform: scale(.94); }
        10% { opacity: 1; transform: none; }
        62% { opacity: 1; }
        100% { opacity: 0; }
      }
      @keyframes ankamon-cmd-badge-fade { 0%, 70% { opacity: 1; } 100% { opacity: 0; } }
      @media (prefers-reduced-motion: reduce) {
        .ankamon-cmd-badge { animation-name: ankamon-cmd-badge-fade; }
      }
      .ankamon-cmd-badge-live { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden;
        clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
    `,

    __styled: false,
    __current: null,
    __live: null,

    /**
     * Rozeti gösterir.
     * @param text {String} ana satır (ör. "Kapatma komutu gönderildi")
     * @param opts {Map?} {sub: String — ikinci satır (ör. cihaz adı/sayısı), kind: "ok" | "busy" | "error"}
     */
    show(text, opts = {}) {
      const S = ankamon.ui.CommandBadge;
      if (!document.body) {
        return;
      }
      if (!S.__styled) {
        S.__styled = true;
        qx.bom.Stylesheet.createElement(S.CSS);
      }
      S.__remove();
      const kind = opts.kind || "ok";
      const el = document.createElement("div");
      el.className = "ankamon-cmd-badge" + (kind === "busy" ? " busy" : kind === "error" ? " err" : "");
      const icon = document.createElement("span");
      icon.className = "ic";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = kind === "error" ? "!" : kind === "busy" ? "…" : "✓";
      const body = document.createElement("span");
      body.textContent = text;
      if (opts.sub) {
        const sub = document.createElement("span");
        sub.className = "sub";
        sub.textContent = opts.sub;
        body.appendChild(sub);
      }
      el.append(icon, body);
      const popover = Object.prototype.hasOwnProperty.call(HTMLElement.prototype, "popover");
      if (popover) {
        el.setAttribute("popover", "manual");
      } else {
        el.classList.add("ankamon-cmd-badge-nopopover");
      }
      document.body.appendChild(el);
      if (popover) {
        try {
          el.showPopover();
        } catch (e) {
          el.classList.add("ankamon-cmd-badge-nopopover");
        }
      }
      const done = () => {
        if (S.__current && S.__current.el === el) {
          S.__remove();
        }
      };
      el.addEventListener("animationend", done);
      S.__current = { el, timer: setTimeout(done, S.SHOW_MS + 600) };
      S.__announce(opts.sub ? `${text}. ${opts.sub}` : text);
    },

    /**
     * Rozetin ikinci satırı: tek cihazda adı, çoğunda sayısı.
     * @param devices {Array} cihaz kayıtları ({label, hostname, ip, id})
     */
    target(devices) {
      const list = devices || [];
      if (list.length === 1) {
        const b = list[0];
        return b.label || b.hostname || b.ip || ("#" + b.id);
      }
      return list.length ? `${list.length} cihaz` : "";
    },

    __remove() {
      const S = ankamon.ui.CommandBadge;
      const cur = S.__current;
      S.__current = null;
      if (!cur) {
        return;
      }
      clearTimeout(cur.timer);
      try {
        if (cur.el.matches(":popover-open")) {
          cur.el.hidePopover();
        }
      } catch (e) {
        // popover desteklenmiyor: öğe zaten sabit konumlu
      }
      cur.el.remove();
    },

    /** Ekran okuyucu duyurusu: ariaNotify varsa onunla, yoksa sayfada kalıcı canlı bölge (role="status"). */
    __announce(text) {
      const S = ankamon.ui.CommandBadge;
      if (typeof document.ariaNotify === "function") {
        try {
          document.ariaNotify(text);
          return;
        } catch (e) {
          // canlı bölgeye düş
        }
      }
      if (!S.__live) {
        S.__live = document.createElement("div");
        S.__live.className = "ankamon-cmd-badge-live";
        S.__live.setAttribute("role", "status");
        S.__live.setAttribute("aria-live", "polite");
        S.__live.setAttribute("aria-label", "Komut bildirimleri");
        document.body.appendChild(S.__live);
      }
      S.__live.textContent = "";
      setTimeout(() => { S.__live.textContent = text; }, 50);
    }
  }
});
