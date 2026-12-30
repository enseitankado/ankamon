/*
 * SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Başlat araması: sözcükler ayrı ayrı aranır («akıllı sensör» → Akıllı Tahtalar ▸ Sensörler), Türkçe ekler sorun olmaz («tahtayı kapat»),
 * aksan ve noktalama aranmaz («6a» → «6-A Tahta»). Günlük sözle bulunan satır nedenini yazar («Akıllı Tahtalar — kapatmak için»).
 */
qx.Class.define("ankamon.ui.desktop.Search", {
  type: "static",

  statics: {
    /**
     * Günlük sözler: [sözcükler, hedef, açıklama, gereken yetki?]. Hedef: "group" (yönetilebilir cihazı olan kök gruplar), sayfa kimliği
     * ya da "action:<ad>" (Başlat'ın sağ bölmesi).
     */
    HINTS: [
      [["kapat", "kapatmak", "söndür"], "group", "cihaz kapatmak için", "power"],
      [["aç", "açmak", "uyandır", "başlat"], "group", "cihaz açmak için", "power"],
      [["yeniden", "reboot"], "group", "yeniden başlatmak için", "power", 2],
      [["ekran", "bak", "izle", "görüntü"], "group", "ekranlara bakmak için", "screen"],
      [["kilit", "kilitle", "kilidi"], "group", "ekran ya da giriş kilidi için", "screen", 2],
      [["komut", "çalıştır", "terminal", "konsol"], "group", "komut ve terminal için", "actions"],
      [["program", "uygulama", "yazılım", "kur", "yükle", "kaldır"], "group", "program kurmak için: Komut", "actions"],
      [["ses", "mikrofon", "hoparlör", "usb"], "group", "ses ve aygıt ayarları için: Yönet", "actions"],
      [["dosya", "gönder", "kopyala", "dağıt"], "group", "dosya göndermek için", "filemanager"],
      [["açık", "kapalı", "hangi", "çevrimiçi"], "group", "hangi cihazların açık olduğu için"],
      [["duyuru", "mesaj", "sohbet", "yaz"], "group", "cihazlara mesaj için", "screen"],
      [["laboratuvar", "lab", "sınıf", "derslik"], "group", "sınıflardaki cihazlar için"],
      [["yazıcı", "printer", "ip", "mac", "bilgisayar", "cihaz", "ağ", "wifi", "kablosuz", "internet", "switch"], "network", "ağdaki bütün cihazlar"],
      [["sorun", "arıza", "hata", "uyarı", "bozuk", "ısın", "sıcak"], "anomalies", "sorunlar ve uyarılar"],
      [["disk", "doluluk", "depolama", "yer"], "diskusage", "disklerin doluluğu"],
      [["kullanıcı", "hesap", "öğretmen", "yetki"], "users", "hesaplar ve yetkileri"],
      [["yedek", "geri", "dön"], "backups", "yedek almak, geri dönmek için"],
      [["kroki", "plan", "bina", "kat"], "mimari", "bina planı"],
      [["tema", "renk", "görünüm", "duvar", "kağıdı", "yazı", "masaüstü", "simge"], "settings:Görünüm", "tema ve masaüstü ayarları"],
      [["düzen", "pencere", "yerleşim"], "layouts", "kayıtlı pencere düzeni"],
      [["parola", "şifre", "adım", "hesabım"], "action:Profil…", "parolanız ve bilgileriniz"],
      [["çık", "çıkış", "kapat", "oturumu", "ayrıl"], "action:Çıkış", "Ankamon'dan çık"],
      [["standart", "eski", "klasik"], "action:Standart görünüme geç…", "menü solda, tek sayfa"]
    ],

    /** Hedefi belirlemeyen sözcükler: aramayı boşa düşürmez («kullanıcı ekle», «parola değiştir»). */
    FILLERS: ["ekle", "ekleme", "değiştir", "değiştirme", "sil", "yap", "nasıl", "ne", "nerede", "bul", "gör", "göster", "ayarla", "ayarı", "ayarları", "için", "ve", "yeni",
      "bak", "aç", "et", "ver", "al", "bir", "bütün", "tüm", "liste", "listesi", "durumu", "bilgisi", "kontrol"],

    GUARDED: /^Ankamon sunucusunu/,

    /** Küçük harf, aksansız; noktalama boşluk olur, sayılar ayrılır ve baştaki sıfır atılır («Tahta-07», «tahta07», «tahta 7» aynıdır). */
    fold(text) {
      const plain = { ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u", â: "a", î: "i", û: "u" };
      return String(text || "").toLocaleLowerCase("tr").replace(/wi-fi/g, "wifi").replace(/[çğıöşüâîû]/g, c => plain[c]).replace(/[^a-z0-9]+/g, " ")
        .replace(/([a-z])(?=\d)|(\d)(?=[a-z])/g, "$1$2 ").replace(/\b0+(?=\d)/g, "").trim();
    },

    /** Aranan sözcük hedef sözcükle eşleşiyor mu; ekler («tahtayı» / «tahtalar») kök uzunluğu kadar ortak başlangıçla. @return {Integer} 0–3 */
    __word(q, t) {
      if (q === t) {
        return 3;
      }
      if (t.startsWith(q)) {
        return 2;
      }
      let k = 0;
      while (k < q.length && k < t.length && q[k] === t[k]) {
        k++;
      }
      const stem = Math.min(q.length, t.length);
      return stem >= 3 && k >= Math.max(3, stem - 2) && q.length - k <= 4 && t.length - k <= 5 ? 1 : 0;
    },

    /**
     * Sorgu metinle eşleşiyor mu. @param words {String[]} aranan sözcükler  @param text {String} fold edilmiş metin
     * @return {Integer} puan; 0: en az bir sözcük bulunamadı
     */
    score(words, text) {
      const parts = text.split(" ");
      const joined = text.replace(/ /g, "");
      let sum = 0;
      for (const q of words) {
        const best = Math.max(0, ...parts.map(t => this.__word(q, t)));
        const hit = best || (q.length > 1 && joined.includes(q) ? 1 : 0);
        if (!hit) {
          return 0;
        }
        sum += hit;
      }
      // Kısa metin daha tam eşleşmedir.
      return sum * 10 / words.length + Math.max(0, 6 - parts.length) + (text.startsWith(words[0]) ? 4 : 0);
    },

    /**
     * @param query {String}
     * @param entries {Map[]} {text, path?, weight?, …} — path: aranan ve gösterilen yol («Akıllı Tahtalar ▸ Sensörler»)
     * @param can {Function} yetki denetimi
     * @param target {Function} hedef adı (HINTS) → giriş dizisi
     * @return {Map[]} puana göre sıralı girişler; günlük sözle bulunanda why
     */
    find(query, entries, can, target) {
      const words = this.fold(query).split(" ").filter(Boolean);
      if (!words.length) {
        return [];
      }
      const found = new Map();
      const put = (entry, score, why) => {
        const old = found.get(entry);
        if (!old || old.score < score) {
          found.set(entry, { score, why: why || (old && old.why) || "" });
        } else if (why && !old.why) {
          old.why = why;
        }
      };
      entries.forEach(entry => {
        const s = this.score(words, this.fold(entry.path || entry.text));
        if (s) {
          // Yalnız «kapat» yazan cihaz kapatmayı arıyordur: sunucuyu kapatan satır adı söylenmedikçe en altta.
          if (this.GUARDED.test(entry.text) && !words.some(q => q.length > 2 && ("sunucu".startsWith(q) || q.startsWith("sunucu") || q.startsWith("ankamon")))) {
            put(entry, 1);
            return;
          }
          put(entry, s + (entry.weight || 0) + (this.score(words, this.fold(entry.text)) ? 5 : 0));
        }
      });
      // Bir ipucunda aynen geçen sözcük, ötekilerde yalnız benzediği için sayılmaz («yazıcı» / «yazılım»).
      const exact = new Set(words.filter(q => this.HINTS.some(h => h[0].some(k => this.fold(k) === q))));
      const fillers = new Set(this.FILLERS.map(k => this.fold(k)));
      this.HINTS.forEach(([keys, where, why, feature, bonus = 0]) => {
        if (feature && !can(feature)) {
          return;
        }
        const folded = keys.map(k => this.fold(k));
        const hits = words.filter(q => folded.some(k => this.__word(q, k) >= (exact.has(q) ? 3 : Math.min(k.length, q.length) < 4 ? 2 : 1)));
        if (!hits.length) {
          return;
        }
        const rest = words.filter(q => !hits.includes(q));
        // Aynı hedefin öteki sözleri de bilinen sözcüktür («tahta yeniden başlat»: başlat).
        const kin = this.HINTS.filter(h => h[1] === where && h[1] !== "action:Çıkış").flatMap(h => h[0]).map(k => this.fold(k));
        target(where).forEach(entry => {
          const text = this.fold(entry.path || entry.text);
          const named = rest.filter(q => this.score([q], text));
          const unknown = rest.filter(q => !named.includes(q) && !fillers.has(q) && !kin.some(k => this.__word(q, k) >= 2));
          // Hedefle ilgisiz sözcük çoksa bu ipucu geçerli değil: «tahtayı kapat» Çıkış'ı aramıyor.
          if (unknown.length && unknown.length >= hits.length) {
            return;
          }
          put(entry, (rest.length ? 14 : 30) + (named.length ? 12 : 0) + 3 * (hits.length - 1) + bonus, why);
        });
      });
      return [...found.entries()].sort((a, b) => b[1].score - a[1].score).map(([entry, hit]) => Object.assign({ why: hit.why }, entry));
    }
  }
});
