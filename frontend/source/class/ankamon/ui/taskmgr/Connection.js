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
 * Görev yöneticisinin canlı bağlantısı: /screen/ws/taskmgr/<cihaz> WebSocket'i (nginx "taskmgr" yetkisi →
 * ekran köprüsü → cihaza TEK SSH + ajan; bkz. worker/ankamon/screen/taskmgr.py). Ajanın çerçeveleri olay
 * olarak yayılır; komutlar send() ile gider, yanıt (aynı id'li "res") Promise ile döner. close() / sayfanın
 * kapanması WebSocket'i kapatır → sunucu SSH'yi sonlandırır.
 */
qx.Class.define("ankamon.ui.taskmgr.Connection", {
  extend: qx.core.Object,

  events: {
    /** ajan çerçevesi: {t: "static"|"snap"|"services"|"startup"|"network"|"error", ...} */
    frame: "qx.event.type.Data",
    /** bağlantı kapandı: {code, text} */
    closed: "qx.event.type.Data",
    opened: "qx.event.type.Event"
  },

  statics: {
    CLOSE_TEXT: {
      4001: "Cihaz bulunamadı ya da IP adresi yok.",
      4002: "Cihaza uzaktan yönetim bağlantısıyla ulaşılamadı.",
      4003: "Cihaz girişi reddetti (Ayarlar ▸ Cihaz erişimi).",
      4004: "Cihazda python3 yok — görev yöneticisi çalışamıyor.",
      4005: "Cihazdaki görev yöneticisi ajanı beklenmedik biçimde kapandı.",
      4029: "Aynı anda açık görev yöneticisi sınırına ulaşıldı.",
      4032: "Bu istemci Ankamon'dan kaldırılıyor; bağlantı kapatıldı.",
      1006: "Bağlantı koptu."
    }
  },

  construct(deviceId) {
    super();
    this.__deviceId = deviceId;
    this.__pending = new Map();
  },

  members: {
    __deviceId: null,
    __ws: null,
    __seq: 0,
    __pending: null,
    __closing: false,

    open() {
      this.__closing = false;
      const proto = location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${proto}//${location.host}/screen/ws/taskmgr/${this.__deviceId}`);
      this.__ws = ws;
      ws.onopen = () => this.fireEvent("opened");
      ws.onmessage = e => {
        let f;
        try {
          f = JSON.parse(e.data);
        } catch (err) {
          return;
        }
        if (f.t === "res") {
          const p = this.__pending.get(f.id);
          if (p) {
            this.__pending.delete(f.id);
            clearTimeout(p.timer);
            (f.ok ? p.resolve : p.reject)(f.ok ? f : new Error(f.msg || "İşlem başarısız."));
          }
          return;
        }
        // Pencere sürüklenirken çerçeveler bekler (kullanıcı isteği 2026-12-30, bkz. ui.DragUpdateHold).
        ankamon.ui.DragUpdateHold.run(() => !this.isDisposed() && this.fireDataEvent("frame", f));
      };
      ws.onclose = e => {
        if (this.__ws !== ws) {
          return;
        }
        this.__ws = null;
        this.__pending.forEach(p => {
          clearTimeout(p.timer);
          p.reject(new Error("Bağlantı kapandı."));
        });
        this.__pending.clear();
        if (!this.__closing) {
          const text = ankamon.ui.taskmgr.Connection.CLOSE_TEXT[e.code] ||
            (e.code === 1008 || e.code === 403 ? "Görev yöneticisi yetkiniz yok." : `Bağlantı kapandı (${e.code}).`);
          this.fireDataEvent("closed", { code: e.code, text });
        }
      };
    },

    isOpen() {
      return !!this.__ws && this.__ws.readyState === WebSocket.OPEN;
    },

    /** Komut gönderir; ajanın yanıtıyla çözülür (ok:false → hata). */
    send(op, args = {}) {
      if (!this.isOpen()) {
        return Promise.reject(new Error("Cihaza bağlı değil."));
      }
      const id = ++this.__seq;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          this.__pending.delete(id);
          reject(new Error("Cihaz yanıt vermedi (zaman aşımı)."));
        }, 90000);
        this.__pending.set(id, { resolve, reject, timer });
        this.__ws.send(JSON.stringify(Object.assign({ id, op }, args)));
      });
    },

    close() {
      this.__closing = true;
      if (this.__ws) {
        const ws = this.__ws;
        this.__ws = null;
        ws.close();
      }
    }
  },

  destruct() {
    this.close();
  }
});
