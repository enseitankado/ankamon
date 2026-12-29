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
 * Sağlık ▸ Bildirimler ▸ "Nasıl kullanılır?" (kullanıcı isteği 2026-12-20): telefona bildirim kurmayı ve kural eklemeyi,
 * bilgisayarla arası iyi olmayan birinin de izleyebileceği sade dille ve çizimlerle anlatır. Çizimlerdeki düğme ve alan
 * adları ekrandakilerle aynıdır (ui.anomaly.Notifications); orası değişirse burası da değiştirilir.
 */
qx.Class.define("ankamon.ui.anomaly.NotifyHelp", {
  type: "static",

  statics: {
    __win: null,

    open() {
      if (this.__win && !this.__win.isDisposed()) {
        this.__win.open();
        this.__win.setActive(true);
        return;
      }
      const bounds = qx.core.Init.getApplication().getRoot().getBounds() || { width: 900, height: 700 };
      const win = ankamon.ui.Dialog.window("Telefona bildirim nasıl kurulur?", Math.min(760, bounds.width - 40),
        { maximizable: true });
      win.set({ height: Math.min(680, bounds.height - 40), contentPadding: 0 });
      win.add(new qx.ui.embed.Html(this.__html()).set({ overflowX: "hidden", overflowY: "auto", backgroundColor: "#ffffff" }),
        { flex: 1 });
      win.addListenerOnce("close", () => this.__win = null);
      this.__win = win;
      win.open();
    },

    // ---- çizim parçaları (renkler sabit: her temada beyaz kâğıt üzerinde) --------------------------------------
    __svg(height, body) {
      return `<svg viewBox="0 0 640 ${height}" width="100%" style="max-width:640px;display:block;margin:10px auto" ` +
        `font-family="sans-serif" font-size="17">${body}</svg>`;
    },

    __text(x, y, text, opts = "") {
      return `<text x="${x}" y="${y}" ${opts}>${text}</text>`;
    },

    __box(x, y, w, h, fill = "#f2f4f7", stroke = "#8a94a6") {
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`;
    },

    /** Basılacak düğme: mavi, kalın yazılı. */
    __button(x, y, w, label) {
      return this.__box(x, y, w, 36, "#1565c0", "#0d47a1") +
        this.__text(x + w / 2, y + 24, label, 'text-anchor="middle" fill="#fff" font-weight="bold"');
    },

    /** "Buraya basın" işareti: kırmızı daire içinde sıra numarası. */
    __mark(x, y, n) {
      return `<circle cx="${x}" cy="${y}" r="15" fill="#d32f2f"/>` +
        this.__text(x, y + 6, n, 'text-anchor="middle" fill="#fff" font-weight="bold"');
    },

    __arrow(x1, y, x2) {
      return `<path d="M${x1} ${y}H${x2 - 10}" stroke="#444" stroke-width="4" fill="none"/>` +
        `<path d="M${x2 - 14} ${y - 9}L${x2} ${y}L${x2 - 14} ${y + 9}z" fill="#444"/>`;
    },

    __phone(x, y, inner) {
      return `<rect x="${x}" y="${y}" width="170" height="270" rx="24" fill="#263238"/>` +
        `<rect x="${x + 10}" y="${y + 28}" width="150" height="214" rx="4" fill="#fff"/>` +
        `<circle cx="${x + 85}" cy="${y + 256}" r="8" fill="#90a4ae"/>` + inner;
    },

    __step(n, title, text, picture) {
      return `<div class="s"><h3><span class="n">${n}</span>${title}</h3>${text}${picture}</div>`;
    },

    __html() {
      const t = this.__text.bind(this);
      const box = this.__box.bind(this);
      const btn = this.__button.bind(this);
      const mark = this.__mark.bind(this);
      const svg = this.__svg.bind(this);
      const mid = 'text-anchor="middle"';
      const bold = 'font-weight="bold"';

      const flow = svg(120,
        box(10, 20, 160, 80) + t(90, 55, "Ankamon", `${mid} ${bold}`) + t(90, 80, "sorunu görür", mid) +
        this.__arrow(178, 60, 236) +
        box(244, 20, 160, 80) + t(324, 55, "ntfy.sh", `${mid} ${bold}`) + t(324, 80, "mesajı taşır", mid) +
        this.__arrow(412, 60, 470) +
        box(478, 20, 150, 80, "#e8f5e9", "#2e7d32") + t(553, 55, "Telefonunuz", `${mid} ${bold}`) + t(553, 80, "size haber verir", mid));

      const app = svg(280, this.__phone(235, 5,
        t(320, 75, "Uygulama mağazası", `${mid} font-size="13"`) +
        box(260, 100, 120, 60, "#e0f2f1", "#00796b") + t(320, 137, "ntfy", `${mid} ${bold} font-size="24"`) +
        btn(270, 185, 100, "Yükle")) + mark(385, 185, 1));

      const topic = svg(150,
        box(10, 10, 620, 130, "#fafafa") + t(28, 40, "Bildirim Konusu:", bold) +
        box(28, 66, 180, 40, "#fff") + t(43, 92, "afl456k7") +
        btn(230, 68, 70, "Öner") + btn(325, 68, 85, "Kaydet") + btn(435, 68, 140, "Deneme gönder") +
        mark(302, 62, 1) + mark(412, 62, 2) + mark(580, 62, 4));

      const subscribe = svg(280,
        this.__phone(80, 5,
          t(165, 70, "ntfy", `${mid} ${bold}`) +
          `<circle cx="205" cy="210" r="22" fill="#00796b"/>` + t(205, 220, "+", `${mid} fill="#fff" font-size="30"`)) +
        mark(235, 190, 1) + this.__arrow(270, 140, 370) +
        this.__phone(390, 5,
          t(475, 70, "Yeni abonelik", `${mid} ${bold} font-size="14"`) +
          box(408, 95, 134, 38, "#fff") + t(475, 120, "afl456k7", mid) + btn(420, 160, 110, "Abone ol")) +
        mark(550, 95, 2));

      const newRule = svg(150,
        box(10, 10, 620, 130, "#fafafa") + btn(28, 22, 120, "Yeni kural") + mark(153, 22, 1) +
        box(28, 75, 584, 50, "#fff") + t(45, 106, "Kurallarınız burada listelenir", 'fill="#777"'));

      const check = (x, y, label, on) => `<rect x="${x}" y="${y}" width="18" height="18" fill="#fff" stroke="#444" stroke-width="2"/>` +
        (on ? `<path d="M${x + 3} ${y + 9}l5 5l8-10" stroke="#2e7d32" stroke-width="4" fill="none"/>` : "") + t(x + 28, y + 15, label);
      const radio = (x, y, label, on) => `<circle cx="${x + 9}" cy="${y + 9}" r="9" fill="#fff" stroke="#444" stroke-width="2"/>` +
        (on ? `<circle cx="${x + 9}" cy="${y + 9}" r="5" fill="#2e7d32"/>` : "") + t(x + 26, y + 15, label);
      const form = svg(340,
        box(10, 10, 620, 320, "#fafafa") + t(28, 40, "Yeni bildirim kuralı", bold) +
        t(28, 82, "Kural adı:") + box(140, 60, 330, 32, "#fff") + t(152, 82, "Bozulan bir şey olursa") + mark(490, 76, 1) +
        box(28, 115, 280, 160, "#fff") + t(45, 142, "Hangi cihazlar", bold) + radio(45, 160, "Tüm cihazlar", true) + mark(285, 130, 2) +
        box(332, 115, 280, 160, "#fff") + t(349, 142, "Hangi sorunlar", bold) +
        radio(349, 160, "Seçtiklerim", true) + check(349, 192, "Disk arızası riski", true) +
        check(349, 224, "Oturumsuz açık", false) + mark(595, 130, 3) +
        btn(270, 285, 100, "Kaydet") + mark(385, 285, 4));

      const done = svg(280, this.__phone(235, 5,
        t(320, 60, "Bildirim", `${mid} ${bold} font-size="14"`) +
        box(252, 80, 136, 100, "#fff8e1", "#f9a825") + t(262, 106, "Disk arızası", `${bold} font-size="14"`) +
        t(262, 128, "riski", `${bold} font-size="14"`) + t(262, 154, "Oda 3 bilgisayarı", 'font-size="13"')));

      return `<div class="nh"><style>
.nh{font:18px/1.6 sans-serif;color:#1f2430;background:#fff;padding:8px 24px 28px}
.nh h3{font-size:21px;margin:26px 0 6px;border-top:2px solid #dde1e8;padding-top:18px}
.nh .n{display:inline-block;width:34px;height:34px;line-height:34px;border-radius:17px;background:#d32f2f;color:#fff;text-align:center;margin-right:10px}
.nh ol{margin:4px 0;padding-left:28px}.nh li{margin:6px 0}
.nh .w{background:#fff3e0;border-left:6px solid #e65100;padding:10px 14px;margin:14px 0}
</style>
<p>Bilgisayarlardan birinde sorun çıkınca <b>telefonunuza mesaj gelsin</b> istiyorsanız aşağıdaki adımları sırayla yapın.
Bir kez yapmanız yeter. Resimlerdeki <b>kırmızı numaralar</b> nereye basacağınızı gösterir.</p>
${flow}
${this.__step(1, "Telefonunuza ntfy uygulamasını kurun",
    "<p>Telefonunuzda uygulama mağazasını açın, <b>ntfy</b> yazıp arayın ve <b>Yükle</b>'ye basın. Ücretsizdir.</p>", app)}
${this.__step(2, "Ankamon'da bir kanal adı belirleyin",
    "<ol><li><b>Öner</b> düğmesine basın. Kutuya kısa bir ad yazılır.</li><li><b>Kaydet</b> düğmesine basın.</li>" +
    "<li>Bu adı bir kâğıda yazın; birazdan telefona yazacaksınız.</li></ol>", topic)}
${this.__step(3, "Telefonu aynı kanala bağlayın",
    "<ol><li>Telefonda ntfy'yi açın, <b>+</b> düğmesine basın.</li><li>Kâğıda yazdığınız adı <b>harfi harfine aynı</b> yazıp " +
    "<b>Abone ol</b>'a basın.</li></ol>", subscribe)}
<p>Sonra Ankamon'da <b>Deneme gönder</b>'e basın (2. adımdaki resimde 4 numara). Telefonunuz mesaj aldıysa bağlantı tamamdır.</p>
${this.__step(4, "Yeni bir kural ekleyin",
    "<p>Kural, «hangi bilgisayarda hangi sorun olursa bana haber ver» demektir. <b>Yeni kural</b> düğmesine basın. " +
    "Kural eklemezseniz telefona mesaj gelmez.</p>", newRule)}
${this.__step(5, "Açılan pencereyi doldurun",
    "<ol><li><b>Kural adı</b> yazın (istediğiniz bir ad).</li><li><b>Hangi cihazlar:</b> <i>Tüm cihazlar</i> seçili kalsın.</li>" +
    "<li><b>Hangi sorunlar:</b> <i>Seçtiklerim</i>'e basın, haber almak istediğiniz sorunları işaretleyin. <i>Tüm türler</i> seçili kalırsa hepsi için haber gelir.</li>" +
    "<li><b>Kaydet</b>'e basın.</li></ol><p>Diğer ayarlara dokunmanız gerekmez.</p>", form)}
${this.__step(6, "Bitti", "<p>Artık sorun çıkınca telefonunuza böyle bir mesaj gelir:</p>", done)}
<div class="w"><b>Dikkat:</b> Kanal adı bir parola gibidir. Adı bilen herkes mesajları okuyabilir; kimseye söylemeyin.</div>
<p><b>Mesaj gelmiyorsa:</b> telefonun interneti açık mı, iki taraftaki ad aynı mı, kural listesinde <b>Durum</b> açık mı bakın.
Gönderilen mesajları <b>Gönderilenler</b> düğmesinden görebilirsiniz.</p>
</div>`;
    }
  }
});
