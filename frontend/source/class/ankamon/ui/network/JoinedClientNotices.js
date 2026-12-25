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
 * Katılan istemci bildirimleri (kullanıcı isteği 2026-12-01): Ankamon'a ilk kez bir istemci katılınca, web konsolu açık sistem
 * sahibine (ankamon) ekranın sağ altında, biriken kartlarla bildirilir; kart kapatılana dek durur. Aynı yoklama, açık varlık/grup
 * grid'lerini de hemen tazeler (CHANGED; öteki kullanıcıların grid'leri kendi sürüm yoklamalarıyla tazelenir — sunucu her katılım
 * ve onayda netscan_state sürümünü artırır). Kaynak: GET /ssh-trust/feed. Kilit ekranında yoklama durur; kilit açılınca aradaki
 * katılımlar da gösterilir.
 */
qx.Class.define("ankamon.ui.network.JoinedClientNotices", {
  type: "static",

  statics: {
    /** İstemci katıldı/onaylandı: açık varlık ve grup grid'leri listeyi yeniden okur. */
    CHANGED: "ankamon.network.clientsChanged",
    OWNER: "ankamon",
    POLL_MS: 4000,
    WIDTH: 330,
    /** Bir kartın yaklaşık yüksekliği (ekrana kaç kart sığar). */
    CARD_HEIGHT: 215,

    __timer: null,
    __after: 0,
    __seen: null,
    __cards: null,
    __box: null,
    __bar: null,
    __more: null,
    __busy: false,

    /** Arayüz kuruldu (ui.Shell). Yalnız sistem sahibinde çalışır. */
    start(user) {
      this.stop();
      if (!user || !user.is_admin || user.username !== this.OWNER) {
        return;
      }
      this.__after = 0;
      this.__seen = new Set();
      this.__timer = new qx.event.Timer(this.POLL_MS);
      this.__timer.addListener("interval", this.__poll, this);
      this.__timer.start();
      this.__poll();
    },

    /** Oturum kapandı: yoklama durur, kartlar kalkar. */
    stop() {
      if (this.__timer) {
        this.__timer.stop();
        this.__timer.dispose();
        this.__timer = null;
      }
      this.__cards = new Map();
      if (this.__box) {
        this.__box.destroy();
        this.__box = null;
      }
    },

    /** Bir istek başka yerden sonuçlandırıldı (Varlıklar, Cihaz güveni): kartlar sıradaki yoklamayı beklemeden yenilenir. */
    refresh() {
      if (this.__timer) {
        this.__poll();
      }
    },

    async __poll() {
      if (this.__busy) {
        return;
      }
      this.__busy = true;
      const timer = this.__timer;
      try {
        const res = await ankamon.io.Api.get("/ssh-trust/feed", this.__after ? { after: this.__after } : {});
        if (!timer || timer !== this.__timer) {
          return; // bu arada oturum kapandı
        }
        const first = !this.__after;
        this.__after = res.now;
        const fresh = first ? [] : res.events.filter(e => !this.__seen.has(e.key));
        fresh.forEach(e => {
          this.__seen.add(e.key);
          this.__show(e);
        });
        // Başka yerden onaylanan ya da reddedilen isteğin «onay bekliyor» kartı kalkar (kullanıcı isteği 2026-12-25).
        const open = res.pending_ids && new Set(res.pending_ids);
        const closed = open ? [...this.__cards.entries()].filter(item => item[1].request && !open.has(item[1].request)) : [];
        closed.forEach(item => this.__remove(item[0]));
        if (fresh.length || closed.length) {
          qx.event.message.Bus.dispatchByName(this.CHANGED);
        }
      } catch (e) {
        // Kilitli oturum ya da geçici hata: sonraki yoklama kaldığı andan sürer.
      } finally {
        this.__busy = false;
      }
    },

    /** Onaylanan istemcinin "onay bekliyor" kartı yerini "eklendi" kartına bırakır. */
    __show(e) {
      const esc = t => ankamon.ui.ToolTipPolicy.escapeText(t);
      if (e.kind === "added") {
        [...this.__cards.entries()].filter(item => item[1].mac && item[1].mac === e.mac).forEach(item => this.__remove(item[0]));
      }
      const pending = e.kind === "pending";
      const card = new qx.ui.container.Composite(new qx.ui.layout.VBox(6)).set({
        width: this.WIDTH, padding: [8, 10], backgroundColor: "surface",
        decorator: new qx.ui.decoration.Decorator().set({ width: 1, color: "app-border", radius: 6,
          shadowBlurRadius: 10, shadowVerticalLength: 2, shadowColor: "rgba(0,0,0,0.25)" })
      });
      const head = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle" }));
      // again: zaten kayıtlı bilgisayar katılım komutunu yeniden çalıştırdı (kayıt güncellendi; kullanıcı isteği 2026-12-03).
      const title = pending ? "⏳ Yeni istemci onay bekliyor" : e.again ? "✅ İstemci yeniden eklendi" : "✅ Yeni istemci eklendi";
      head.add(new qx.ui.basic.Label(`<b>${title}</b>`)
        .set({ rich: true, textColor: "text" }));
      head.add(new qx.ui.core.Spacer(), { flex: 1 });
      const close = new qx.ui.form.Button("×").set({ padding: [0, 6], toolTipText: "Bu bildirimi kapat" });
      close.addListener("execute", () => this.__remove(e.key));
      head.add(close);
      card.add(head);
      const time = new Date(e.at * 1000).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
      // Kullanıcı isteği 2026-12-03: kart, istemcinin Ankamon'a hangi takma ad, bilgisayar adı ve MAC ile eklendiğini açıkça söyler.
      const line = [e.ip, e.os].filter(Boolean).map(esc).join(" · ");
      const field = (label, value) => value ? `${label}: <b>${esc(value)}</b><br>` : "";
      card.add(new qx.ui.basic.Label((e.again ? `<span style="opacity:.75">Bu bilgisayar zaten kayıtlıydı; kaydı güncellendi.</span><br>` : "") +
        field(pending ? "Takma ad (onaylanınca)" : "Takma ad", e.name || e.ip || "adsız") +
        field("Bilgisayar adı", e.hostname) + field("MAC", e.mac) + (line ? line + "<br>" : "") +
        `<span style="opacity:.75">${time}${!pending && e.approved_by ? " · onaylayan: " + esc(e.approved_by) : ""}</span>`)
        .set({ rich: true, wrap: true, selectable: true, textColor: "text" }));
      const row = new qx.ui.container.Composite(new qx.ui.layout.HBox(6));
      if (pending) {
        const approve = new qx.ui.form.Button("Onayla").set({ toolTipText: "Bu bilgisayarı güvenilir istemci olarak onaylar" });
        // Reddet (kullanıcı isteği 2026-12-25): önceden kart yalnız kapatılabiliyordu, istek beklemede kalıyordu.
        const reject = new qx.ui.form.Button("Reddet").set({ toolTipText: "Bu bilgisayar eklenmez, Ankamon ona bağlanmaz ve yeniden " +
          "sormaz. Sonradan Varlıklar'da satırı işaretlenip «İstemcileri onayla» ile onaylanabilir." });
        const decide = async what => {
          [approve, reject].forEach(b => b.setEnabled(false));
          try {
            await ankamon.io.Api.post(`/ssh-trust/requests/${e.request_id}/${what}`, {});
            this.__remove(e.key);
            qx.event.message.Bus.dispatchByName(this.CHANGED);
            this.__poll();
          } catch (err) {
            [approve, reject].filter(b => !b.isDisposed()).forEach(b => b.setEnabled(true));
            ankamon.ui.Dialog.error(err);
          }
        };
        approve.addListener("execute", () => decide("approve"));
        reject.addListener("execute", () => decide("reject"));
        row.add(approve);
        row.add(reject);
      }
      const show = new qx.ui.form.Button("Varlıklar'da göster");
      // Varlıklar'ı açıp bu istemcinin satırını işaretli, seçili ve görünür getirir (kullanıcı isteği 2026-12-10; bkz. page.Network openWith).
      show.addListener("execute", () => qx.event.message.Bus.dispatchByName(ankamon.ui.Shell.OPEN_PAGE, { page: "network", focusMac: e.mac }));
      row.add(show);
      card.add(row);
      this.__cards.set(e.key, { card, mac: e.mac, request: pending ? e.request_id : null });
      this.__ensureBox().addAt(card, 1);
      this.__layout();
    },

    __remove(key) {
      const item = this.__cards.get(key);
      if (!item) {
        return;
      }
      this.__cards.delete(key);
      item.card.getLayoutParent().remove(item.card);
      item.card.destroy();
      this.__layout();
    },

    /** Sağ alttaki yığın: en yeni üstte; sığmayan eski kartlar "+N bildirim daha" arkasında bekler. */
    __ensureBox() {
      if (!this.__box) {
        this.__box = new qx.ui.container.Composite(new qx.ui.layout.VBox(8)).set({ zIndex: 200000, width: this.WIDTH });
        const bar = new qx.ui.container.Composite(new qx.ui.layout.HBox(8).set({ alignY: "middle", alignX: "right" }));
        this.__more = new qx.ui.basic.Label("").set({ textColor: "text", backgroundColor: "surface", padding: [3, 8] });
        bar.add(this.__more);
        const all = new qx.ui.form.Button("Tümünü kapat").set({ padding: [2, 8] });
        all.addListener("execute", () => [...this.__cards.keys()].forEach(key => this.__remove(key)));
        bar.add(all);
        this.__bar = bar;
        this.__box.add(bar);
        // Alt çubuğun üstünde.
        qx.core.Init.getApplication().getRoot().add(this.__box, { right: 10, bottom: 40 });
      }
      return this.__box;
    },

    __layout() {
      if (!this.__box) {
        return;
      }
      const cards = this.__box.getChildren().slice(1);
      if (!cards.length) {
        this.__box.exclude();
        return;
      }
      const fit = Math.max(1, Math.floor((qx.bom.Viewport.getHeight() - 160) / this.CARD_HEIGHT));
      cards.forEach((card, i) => card.setVisibility(i < fit ? "visible" : "excluded"));
      this.__more.setValue(`+${cards.length - fit} bildirim daha`);
      this.__more.setVisibility(cards.length > fit ? "visible" : "excluded");
      this.__bar.setVisibility(cards.length > 1 ? "visible" : "excluded");
      this.__box.show();
    }
  }
});
