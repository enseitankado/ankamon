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
 * Ekran kutucuğunun bağlantısı: o an ne yapıldığı, görüntünün hangi yoldan geldiği, bağlantı kopunca son görüntünün ekranda kalıp
 * kalmayacağı (kullanıcı isteği 2026-12-31). index.html'deki Tile kullanır; biçemi tile-link.css'tedir.
 *
 * Müdahaleye geçerken ve Windows'ta parola yazılıp oturum açılırken bağlantı yeniden kurulur. O sırada ekran önizlemenin düşük
 * çözünürlüklü görüntüsünde donuyor ya da kararıp «Bağlanıyor…» yazıyordu; bir işin sürdüğü belli değildi. Artık son görüntü
 * bulanıklaşır, üstünde dönen halka ve yapılan iş yazar; yeni akışın ilk görüntüsü çizilince perde kalkar.
 *
 * Köprü adımları aynı WebSocket'ten metin çerçevesiyle bildirir: {step, source, paused} — bkz. worker screen/link_stage.py.
 */

/**
 * Kopunca son görüntü ekranda kalıp yeniden bağlanılan kapanışlar ve denemeden önceki bekleme (ms). Tabloda olmayan kodda (yetki, onay,
 * Ankamon oturumunun kilidi, kurulum…) görüntü beklemeden kalkar.
 */
const RETRY_MS = {
  4010: 0,       // ekran başka yoldan ya da yenilenmiş yayından sürecek
  1000: 700,     // cihazdaki ekran programı kapandı (Linux'ta oturum değişti)
  1005: 700,
  1006: 1500,    // ağ dalgalandı ya da Ankamon yeniden başladı
  4002: 1500,
  4005: 1500,
  4009: 2000,    // oturum değişirken kısa süre görüntü olmayabilir; sürerse kendi iletisi yazar
  4011: 2000,
};
// Son görüntünün en çok kalacağı süre: müdahale sürerken kopunca, izlerken, görüntüsü hiç gelmeyen bağlantıda ve sunucunun açmadığında
// (Ankamon yeniden başlıyor ya da yetki kaldırıldı).
const LIMIT_MS = { control: 45000, view: 20000, start: 12000, refused: 5000 };
const MAX_SHORT = 5;          // ekran sunucusu art arda bu kadar kez kapattıysa vazgeçilir (sık deneme onun geçici engelini uzatır)
const STEADY_MS = 3000;       // görüntü bu kadar durduysa sonraki kopuş yeni bir kopuştur
const ELAPSED_AFTER_S = 3;    // geçen süre bundan sonra yazılır
const DARK_PATIENCE_MS = 3000;   // ilk kare siyahsa gerçek görüntü bu kadar beklenir (Linux önizlemesinde ölçülen: en çok 2,3 sn)
const DARK_SPARE = 12;           // boş karede imlecin örnekte kaplayabileceği nokta
const RESIZE_COVER_MS = 1500;    // çözünürlük değişince yeni görüntü en çok bu kadar beklenir (önizlemede ölçülen: 0,6 sn)

const TITLE = {
  control: "Müdahale hazırlanıyor",
  watch: "İzlemeye dönülüyor",
  sharp: "Tam çözünürlüğe geçiliyor",
  logon: "Oturum açılıyor",
  session: "Oturum değişiyor",
  locked: "Bilgisayar kilit ya da onay ekranında",
  renew: "Bağlantı yenileniyor",
};
const STEP = {
  start: "Bağlantı kuruluyor…",
  source: "Bilgisayarın ekranına bağlanılıyor…",
  prepare: "Ekran paylaşım programı hazırlanıyor…",
  login: "Görüntü, klavye ve fare bağlantısı açılıyor…",
  wait: "Ekran paylaşım programına yeniden bağlanılıyor…",
  "": "Görüntü bekleniyor…",
};
const WAIT = {     // «wait» adımının nedene göre yazısı
  logon: "Masaüstünün gelmesi bekleniyor…",
  session: "Yeni ekranın gelmesi bekleniyor…",
  locked: "O ekranın görüntüsüne geçiliyor…",
};

/** Köprünün metin iletilerini alır. `new RFB(…, ws)`den ÖNCE çağrılmalı: dinleyici noVNC'ninkinden önce koşar, metin ona ulaşmaz. */
export function watchStages(ws, tell) {
  ws.addEventListener("message", e => {
    if (typeof e.data !== "string") return;
    e.stopImmediatePropagation();
    let state = null;
    try { state = JSON.parse(e.data); } catch (err) { return; }
    if (state && typeof state === "object") tell(state);
  });
}

let probe = null;
/** Görüntü tümüyle siyah mı: 48×27'lik örneğine bakılır. spare: siyah sayılan görüntüde bulunabilecek aydınlık nokta (ör. imleç). */
export function isDark(canvas, spare = 0) {
  probe = probe || Object.assign(document.createElement("canvas"), { width: 48, height: 27 }).getContext("2d", { willReadFrequently: true });
  probe.drawImage(canvas, 0, 0, 48, 27);
  const d = probe.getImageData(0, 0, 48, 27).data;
  for (let i = 0; i < d.length; i += 4) {
    if ((d[i] > 12 || d[i + 1] > 12 || d[i + 2] > 12) && --spare < 0) return false;
  }
  return true;
}

/**
 * Akışın ilk görüntüsü ekrana çizilince bir kez haber verir. noVNC bunu olay olarak vermez: "connect" görüntüden ÖNCE gelir, eski katman
 * o an kaldırılırsa ekran kararır. Yalnız imleç ya da boyut taşıyan güncelleme görüntü sayılmaz; yayının, cihazın görüntüsü gelmeden
 * verdiği boş (siyah) kare de sayılmaz — ekran gerçekten siyahsa DARK_PATIENCE_MS sonra yine haber verilir.
 */
export function onFirstPicture(rfb, wrap, done) {
  if (!rfb._handleDataRect || !rfb._framebufferUpdate) {    // iç yöntemleri değişmiş bir noVNC sürümü: ilk görüntü genelde bu sürede gelir
    rfb.addEventListener("connect", () => setTimeout(done, 700));
    return;
  }
  const rect = rfb._handleDataRect.bind(rfb), update = rfb._framebufferUpdate.bind(rfb);
  let drawn = false, timer = 0, told = false;
  const tell = () => {
    if (told) return;
    told = true;
    clearTimeout(timer);
    delete rfb._handleDataRect;       // asıl yöntemler sınıftadır
    delete rfb._framebufferUpdate;
    done();
  };
  rfb._handleDataRect = () => {
    const whole = rect();
    drawn = drawn || whole;
    return whole;
  };
  rfb._framebufferUpdate = () => {
    const whole = update();
    if (whole && drawn) {
      drawn = false;
      timer = timer || setTimeout(tell, DARK_PATIENCE_MS);
      // Resimler (JPEG) sırayla çözülür: kuyruk boşalıp tarayıcı bir kez boyayınca görüntü gerçekten ekrandadır.
      Promise.resolve(rfb._display.flush()).then(() => requestAnimationFrame(() => requestAnimationFrame(() => {
        const canvas = wrap.querySelector("canvas");     // bağlantı bu arada koptuysa yoktur
        if (!told && canvas && canvas.width && !isDark(canvas, DARK_SPARE)) tell();
      })));
    }
    return whole;
  };
}

/**
 * Cihazın çözünürlüğü değişince akış yeni boyutta önce boş (siyah) kare gönderebilir; ekran kararmasın diye yeni görüntü çizilene dek son
 * kare üstte kalır. noVNC boyutu değiştirmeden ÖNCE çağrılır. Örtü fareyi engellemez (bkz. tile-link.css).
 */
export function coverResize(rfb, wrap) {
  const src = wrap.querySelector("canvas:not(.frozen)");
  if (!src || !src.width || wrap.querySelector(".tl-over") || isDark(src, DARK_SPARE)) return;
  const over = Object.assign(document.createElement("canvas"), { width: src.width, height: src.height, className: "tl-over" });
  over.getContext("2d").drawImage(src, 0, 0);
  wrap.appendChild(over);
  setTimeout(() => over.remove(), RESIZE_COVER_MS);
  onFirstPicture(rfb, wrap, () => over.remove());
}

export class TileLink {
  /**
   * @param view {Element} kutucuğun görüntü alanı; perde buraya eklenir
   * @param changed {Function} durum değişti (kutucuk başlıktaki noktayı ve eklenti yerini tazeler)
   */
  constructor(view, changed) {
    this.changed = changed;
    this.busy = false;                                         // bağlantı kuruluyor ya da yenileniyor
    this.live = false;                                         // ekranda bu bağlantıdan (ya da öncekinden kalan) görüntü var
    this.now = { step: "", source: null, paused: false };      // ekrandaki görüntü
    this.next = { step: "start", source: null, paused: false };   // kurulan bağlantı
    this.last = null;                                          // cihazın en son bilinen yolu
    this.why = null;                                           // yeniden bağlanmanın nedeni (TITLE anahtarı); boşsa kipten bulunur
    this.resuming = false;                                     // kopan müdahale sürdürülüyor
    this.controlled = false;                                   // bu müdahalenin görüntüsü en az bir kez geldi
    this.atLogon = false;                                      // müdahale edilen ekran karşılama ekranı
    this.since = this.shownAt = this.lostAt = this.tries = 0;
    this.veil = document.createElement("div");
    this.veil.className = "tl-veil";
    this.veil.hidden = true;
    this.veil.innerHTML = '<div class="tl-card"><progress class="tl-ring"></progress><div class="tl-text"><b></b><span class="tl-step"></span>' +
      '<span class="tl-time" aria-hidden="true"></span></div></div>';
    this.ring = this.veil.querySelector("progress");
    this.titleEl = this.veil.querySelector("b");
    this.stepEl = this.veil.querySelector(".tl-step");
    this.timeEl = this.veil.querySelector(".tl-time");
    view.appendChild(this.veil);
  }

  /** Yeni bir müdahale başlıyor. @param atLogon {Boolean} cihazda oturum açık değil (karşılama ekranı) */
  control(atLogon) {
    Object.assign(this, { why: "control", resuming: false, controlled: false, atLogon, since: 0, lostAt: 0, shownAt: 0 });
  }

  /**
   * Bağlantı kurulmaya başladı.
   * @param look {String} card: müdahale (perde + kart) · pill: büyük izleme ekranı (üstte küçük yazı) · none: küçük kutucuk (yalnız nokta)
   * @param quiet {Boolean} sessiz yeniden deneme: ekrandaki ileti kalır, perde çıkmaz
   */
  begin(look, quiet) {
    this.next = { step: "start", source: null, paused: false };
    this.look = look;
    this.busy = !quiet;
    if (!this.since) this.since = performance.now();
    this.update();
  }

  /** Köprüden adım. Bağlantı kurulurken kurulana, sonra ekrandaki görüntüye aittir. */
  news(state) {
    Object.assign(this.busy || !this.live ? this.next : this.now, state);
    this.update();
  }

  /** Masaüstü adından öğrenilen yol; köprü adımları bildirmediyse geçerlidir. */
  named(source) {
    if (source && !this.next.source) this.news({ source });
  }

  /** Yeni akışın ilk görüntüsü ekranda. */
  arrived(control) {
    this.now = this.next;
    this.last = this.now.source || this.last;
    Object.assign(this, { busy: false, live: true, why: null, since: 0, shownAt: performance.now() });
    if (control) this.controlled = true;
    this.update();
  }

  /** Akış durdu, son görüntü ekranda (sekme gizli, kutucuk görünmüyor). */
  rest() {
    Object.assign(this, { busy: false, since: 0 });
    this.update();
  }

  /** Görüntü kalktı. */
  stop() {
    Object.assign(this, { busy: false, live: false, why: null, since: 0, lostAt: 0, shownAt: 0 });
    this.now = { step: "", source: null, paused: false };
    this.update();
  }

  /**
   * Bağlantı koptu: son görüntü kalacaksa kaç ms sonra yeniden bağlanılacağı, kalmayacaksa null (kutucuk iletisini yazar).
   * @param opened {Boolean} WebSocket açılabilmişti
   */
  retryIn(code, reason, { control, opened }) {
    const base = RETRY_MS[code];
    if (base === undefined) return null;
    const now = performance.now();
    if (this.shownAt && now - this.shownAt >= STEADY_MS) this.lostAt = 0;
    this.shownAt = 0;
    if (!this.lostAt) Object.assign(this, { lostAt: now, tries: 0 });
    const resumed = control && this.controlled, noScreen = code === 4009 || code === 4011;
    if (noScreen && control && !resumed) return null;      // yeni müdahale: cihaza soruldu, gösterilecek ekran yok — nedeni hemen yazılır
    const start = noScreen || (control ? !resumed : code === 4002);
    const limit = LIMIT_MS[!opened ? "refused" : start ? "start" : control ? "control" : "view"];
    if (now - this.lostAt > limit || (code === 4005 && this.tries >= MAX_SHORT)) return null;
    this.tries++;
    if (resumed) {
      this.resuming = true;
      if (code === 4010 && reason === "logon") {
        this.why = this.atLogon ? "logon" : "session";
        this.atLogon = !this.atLogon;       // karşılama ekranından oturuma, oturumdan karşılama ekranına geçilir
      } else if (code === 4010 && reason === "locked") {
        this.why = "locked";
      } else if (!this.why) {
        this.why = "renew";
      }
    }
    return this.tries > 3 ? Math.max(base, 1500) : base;
  }

  /** Yapılan işin tek satırlık yazısı (başlıktaki rozetin ipucu). */
  get note() {
    return this.busy ? `${this.title()}: ${this.step()}` : "";
  }

  title() {
    return TITLE[this.why || (this.look === "card" ? "control" : "renew")];
  }

  step() {
    const { step } = this.next;
    return (step === "wait" && WAIT[this.why]) || STEP[step] || STEP.start;
  }

  update() {
    const card = this.look === "card", paused = this.live && this.now.paused;
    if (this.busy && (card || (this.look === "pill" && !paused))) {
      this.show(this.look, this.title(), this.step(), true);
    } else if (paused) {
      // Kaynak görüntü vermiyor: siyah ekranın üstüne nedeni yazar. Öbür yol kurulurken (busy ya da «wait») halka döner.
      const moving = this.busy || this.now.step === "wait";
      this.show(card ? "card" : "lock", moving ? TITLE.locked : "Bilgisayar kilitli", moving ? WAIT.locked
        : "Kilit ekranı bu bilgisayarda gösterilemiyor; kilit açılınca görüntü kendiliğinden gelir.", moving);
    } else {
      this.hide(!this.busy && this.live);
    }
    this.changed();
  }

  show(look, title, step, ring) {
    const { veil } = this;
    delete veil.dataset.closing;
    veil.dataset.look = look;
    this.ring.hidden = !ring;
    this.ring.setAttribute("aria-label", title);
    if (this.titleEl.textContent !== title) this.titleEl.textContent = title;
    if (this.stepEl.textContent !== step) this.stepEl.textContent = step;
    veil.hidden = false;
    if (ring && !this.clock) this.clock = setInterval(() => this.elapsed(), 1000);
    this.elapsed();
  }

  elapsed() {
    const s = this.since && this.busy ? Math.floor((performance.now() - this.since) / 1000) : 0;
    this.timeEl.textContent = s >= ELAPSED_AFTER_S ? `${s} sn` : "";
  }

  /** @param fade {Boolean} görüntü geldi: perde yumuşakça kalkar; değilse hemen (yerine ileti yazılacak) */
  hide(fade) {
    clearInterval(this.clock);
    this.clock = null;
    const { veil } = this;
    if (veil.hidden || (fade && "closing" in veil.dataset)) return;
    if (!fade) {
      veil.hidden = true;
      return;
    }
    // display geçişi her tarayıcıda yok (Firefox): önce saydamlaşır, geçiş bitince gizlenir.
    veil.dataset.closing = "";
    Promise.race([Promise.allSettled(veil.getAnimations().map(a => a.finished)), new Promise(r => setTimeout(r, 600))]).then(() => {
      if ("closing" in veil.dataset) veil.hidden = true;     // bu arada yeniden açılmadıysa
    });
  }
}
