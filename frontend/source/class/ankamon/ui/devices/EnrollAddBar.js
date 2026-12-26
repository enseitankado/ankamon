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
 * «Ankamon istemcisi ekle» ▸ «Seçili cihazlar» sekmesinin alt şeridi (kullanıcı isteği 2026-12-27: sağ alttaki «Ekle» düğmesi gözden
 * kaçıyordu). Temanın vurgu renginin açık tonunda bir şerit: solunda sıradaki adım («3 cihaz eklenmeye hazır…»), sağında vurgu
 * renginde dolgulu, büyük «Ekle (3 cihaz)» düğmesi. Liste gelince düğmenin çevresindeki halka üç kez belirip söner (beş saniyeden
 * kısa; hareket azaltma tercihinde hiç) ve düğmeye basılınca kalkar.
 *
 * Renkler temanın düğme görünümüne bırakılmaz: vurgu düğmesi görünümü (primary-button) temaların yalnız bir bölümünde vardır.
 */
qx.Class.define("ankamon.ui.devices.EnrollAddBar", {
  extend: qx.ui.container.Composite,

  events: {
    /** «Ekle» / «Yeniden dene»ye basıldı. */
    enrollSelected: "qx.event.type.Event"
  },

  statics: {
    __styled: false,

    CSS: `
      .ankamon-enroll-ring::before { content: ""; position: absolute; inset: 0; border-radius: 11px; opacity: 0; pointer-events: none;
        border: 4px solid currentColor; }
      @media (prefers-reduced-motion: no-preference) {
        .ankamon-enroll-ring.on::before { animation: ankamon-enroll-ring 1.5s ease-in-out .3s 3; }
      }
      @keyframes ankamon-enroll-ring { 40% { opacity: .6; } }
    `
  },

  construct() {
    super(new qx.ui.layout.HBox(14).set({ alignY: "middle" }));
    const W = ankamon.ui.devices.EnrollAddBar;
    if (!W.__styled) {
      W.__styled = true;
      qx.bom.Stylesheet.createElement(W.CSS);
    }
    this.setPadding([7, 9, 7, 14]);
    this.__text = new qx.ui.basic.Label("").set({ rich: true, wrap: true, alignY: "middle", allowGrowX: true });
    this.add(this.__text, { flex: 1 });
    this.__button = new qx.ui.form.Button("Ekle").set({ appearance: "atom", center: true, cursor: "pointer", padding: [9, 26],
      minWidth: 150, font: "bold", toolTipText: "Listedeki cihazları sırayla Ankamon istemcisi yapar (eklenmiş olanlar atlanır)" });
    this.__button.getContentElement().setAttribute("role", "button");
    ["pointerover", "pointerout", "focusin", "focusout"].forEach(type => this.__button.addListener(type, this.__paint, this));
    this.__button.addListener("changeEnabled", this.__paint, this);
    this.__button.addListener("execute", () => {
      this.__ring.getContentElement().removeClass("on");
      this.fireEvent("enrollSelected");
    });
    this.__ring = new qx.ui.container.Composite(new qx.ui.layout.Canvas()).set({ padding: 5, allowGrowY: false, alignY: "middle", backgroundColor: "transparent" });
    this.__ring.getContentElement().addClass("ankamon-enroll-ring");
    this.__ring.add(this.__button, { edge: 0 });
    this.add(this.__ring);
    this.__paint();
    ankamon.theme.SemanticColor.onThemeChange(this, () => this.__paint());
  },

  members: {
    __text: null,
    __button: null,
    __ring: null,

    /**
     * Listenin durumu.
     * @param s {Map} {total: satır sayısı, left: eklenebilecek (eklenmemiş) satır, failed: bunlardan daha önce eklenemeyen,
     *   added: eklenmiş, batch: süren eklemenin cihaz sayısı ya da 0, finished: süren eklemede biten}
     */
    showState(s) {
      this.setVisibility(s.total ? "visible" : "excluded");
      const next = s.failed ? "Yeniden dene" : s.left > 1 ? `Ekle (${s.left} cihaz)` : "Ekle";
      this.__button.setLabel(s.batch ? "Ekleniyor…" : next);
      this.__button.setEnabled(!s.batch && s.left > 0);
      this.__text.setValue(s.batch ? `<b>Ekleniyor…</b> ${s.finished} / ${s.batch} cihaz bitti.`
        : s.failed ? `<b>${s.failed} cihaz eklenemedi.</b> Nedeni satırında; yeniden denemek için düğmeye basın.`
          : s.left ? `<b>${s.left} cihaz eklenmeye hazır.</b> Kurulumu başlatmak için «Ekle»ye basın.`
            : s.added ? "<b>Eklenecek cihaz kalmadı.</b>" : "<b>Seçili cihazlara uzaktan istemci eklenemez.</b>");
    },

    /** Yeni liste geldi: düğmenin çevresi üç kez parlar (basılınca durur). */
    drawAttention() {
      const el = this.__ring.getContentElement();
      el.removeClass("on");
      // Açık pencerede yeni seçim gelince animasyon baştan başlasın: sınıf ayrı bir çizimde geri konur.
      qx.event.Timer.once(() => !this.isDisposed() && this.__button.getEnabled() && el.addClass("on"), this, 60);
    },

    __paint() {
      const S = ankamon.theme.SemanticColor;
      const P = ankamon.ui.devices.PlanTab;
      const accent = S.resolve("accent", "#0067c0");
      const strip = S.mix("app-background", "accent", 0.12);
      const { bg, text } = P.pair(accent);
      const b = this.__button;
      const hot = b.getEnabled() && b.hasState("hovered");
      // Zemin çizerde (decorator) değil bileşende: Fluent temaları her kapsayıcıya kendi zeminini verir, çizerdekini örterdi.
      this.set({ textColor: S.readableOn(strip), backgroundColor: strip, decorator: new qx.ui.decoration.Decorator().set({ width: 1,
        radius: 8, color: S.mix("app-background", "accent", 0.45) }) });
      this.__text.setTextColor(S.readableOn(strip));
      b.set({
        textColor: text,
        decorator: new qx.ui.decoration.Decorator().set({ width: 2, radius: 7, backgroundColor: hot ? S.mix(bg, text, 0.14) : bg,
          color: b.hasState("focused") ? S.readableOn(strip) : hot ? S.mix(bg, text, 0.14) : bg })
      });
      b.getChildControl("label").set({ textColor: text, font: "bold" });
      b.setOpacity(b.getEnabled() ? 1 : 0.5);
      this.__ring.setTextColor(bg);   // halkanın rengi (CSS currentColor)
    }
  }
});
