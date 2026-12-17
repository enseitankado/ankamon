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
 * Oturumlar ▸ Kullanımlar'ın dönem kartları (bkz. ui.sessions.UsageRankings): günün, haftanın, ayın, dönemin ve eğitim-öğretim
 * yılının sıralaması. Her dönem bir kart: üstte ilk üç kürsüde (altın/gümüş/bronz), altta ilk on yatay çubukla (lider
 * vurgulu). İki ölçünün kartı aynı iskeleti (__cards) paylaşır; farkları (ad, alt satır, ipucu, çubuk, dip not) spec verir.
 *  - usage(): açık kalınan oturum süresi, tek renk çubuk.
 *  - breaks(): teneffüste açık kalınan süre; çubuk oturum AÇIKKEN (turuncu) ve KAPALIYKEN (mavi) diye ikiye ayrılır.
 * Satırlar sağ tık menüsünün kimliğini taşır (LeagueExclusions.rowAttrs: kullanıcı adı ya da cihaz host adı).
 */
qx.Class.define("ankamon.ui.sessions.UsageRankingCards", {
  type: "static",

  statics: {
    // Kürsü renkleri (1., 2., 3.): açık ve koyu temada okunur.
    MEDALS: ["#e0a800", "#9aa4ae", "#c0793a"],
    BREAK_COLORS: { session: "#e8833a", idle: "#3b82c4" },
    BREAK_LIST_LIMIT: 10, // API'nin varsayılan limit'i (bkz. BreakLeagueApi)

    /** Kullanım sıralaması kartları. @param opts {Map} {devices, withExcluded} */
    usage(periods, { devices, withExcluded }) {
      const F = ankamon.util.Format;
      const Cards = ankamon.ui.sessions.UsageRankingCards;
      return Cards.__cards(periods, {
        devices,
        withExcluded,
        empty: "Bu dönemde henüz oturum yok.",
        value: r => r.seconds,
        sub: r => (devices ? r.top_user : r.device) || "",
        tip: r => `\nToplam: ${F.duration(r.seconds)}\n${r.days} gün · ${r.sessions} oturum · ` + (devices
          ? `${r.users} kullanıcı` + (r.top_user ? `\nEn çok kullanan: ${r.top_user}` : "")
          : `${r.devices} cihaz` + (r.device ? `\nEn çok kullandığı cihaz: ${r.device}` : "")),
        track: (r, scale) => `<span class="lg-bar" style="width:${Math.max(2, r.seconds / scale * 100).toFixed(1)}%"></span>`,
        foot: (p, rows) => `${p.participants} ${devices ? "cihaz" : "kullanıcı"} · toplam ${F.duration(p.total_seconds)}` +
          (p.participants > rows.length ? ` · ilk ${rows.length} gösteriliyor` : "")
      });
    },

    /** Teneffüs kartları. @param opts {Map} {devices, withExcluded, sort: "total"|"session"|"nosession", deviceCount} */
    breaks(periods, { devices, withExcluded, sort, deviceCount }) {
      const F = ankamon.util.Format;
      const Cards = ankamon.ui.sessions.UsageRankingCards;
      const C = Cards.BREAK_COLORS;
      // "%24'ü/%51'i" ekleri sayıya göre değişir (ses uyumu): eksiz yazılır.
      const share = r => r.break_seconds ? Math.round(r.seconds / r.break_seconds * 100) : 0;
      const seg = (seconds, scale, color) =>
        `<span class="bl-seg" style="width:${(seconds / scale * 100).toFixed(1)}%;background:${color}"></span>`;
      return Cards.__cards(periods, {
        devices,
        withExcluded,
        empty: devices ? "Bu dönemde teneffüste açık kalan cihaz yok." : "Bu dönemde teneffüste süresi olan kullanıcı yok.",
        value: r => sort === "session" ? r.session_seconds : sort === "nosession" ? r.idle_seconds : r.seconds,
        sub: r => devices
          ? `${r.days} gün · teneffüs payı %${share(r)}`
          : `${r.days} gün · ${r.devices} cihaz` + (r.device ? ` · en çok ${r.device}` : ""),
        tip: r => devices
          ? `\nTeneffüste açık: ${F.duration(r.seconds)} (teneffüs payı %${share(r)})` +
            `\n  oturum açıkken: ${F.duration(r.session_seconds)}\n  oturum kapalıyken: ${F.duration(r.idle_seconds)}\n${r.days} gün`
          : `\nTeneffüste: ${F.duration(r.seconds)}\n  oturumu açıkken: ${F.duration(r.session_seconds)}` +
            `\n  oturumu kapattıktan sonra cihazı açık bıraktığı: ${F.duration(r.idle_seconds)}` +
            `\n${r.days} gün · ${r.devices} cihaz` + (r.device ? `\nEn çok: ${r.device}` : ""),
        track: (r, scale) => seg(r.session_seconds, scale, C.session) + seg(r.idle_seconds, scale, C.idle),
        foot: (p, rows) =>
          (devices ? `${p.participants}${deviceCount ? ` / ${deviceCount}` : ""} cihaz teneffüste açık kaldı` : `${p.participants} kullanıcı`) +
          ` · toplam ${F.duration(p.total_seconds)} (oturum açık ${F.duration(p.total_session_seconds)}, ` +
          `kapalı ${F.duration(p.total_seconds - p.total_session_seconds)})` +
          // Kullanıcı bazında: cihaz açıldığından beri kimse oturum açmadıysa oturumsuz süre kimseye yazılamaz.
          (!devices && p.unassigned_idle_seconds
            ? ` · kimseye yazılamayan oturumsuz süre ${F.duration(p.unassigned_idle_seconds)} (açılıştan beri oturum açılmamış)`
            : "") +
          // Liste yalnız sınırda (API limit 10) kesilmiştir; daha kısaysa ölçütte süresi olanların hepsidir.
          (rows.length >= Cards.BREAK_LIST_LIMIT ? ` · ilk ${rows.length} gösteriliyor` : "")
      });
    },

    /**
     * Ortak iskelet. spec: devices, withExcluded, empty (metin), value(r) (gösterilen süre), sub(r) (adın altındaki satır),
     * tip(r) (ipucunun ad satırından sonrası), track(r, scale) (çubuk HTML'i), foot(p, rows) (dip not metni).
     */
    __cards(periods, spec) {
      const Cards = ankamon.ui.sessions.UsageRankingCards;
      const F = ankamon.util.Format;
      const esc = qx.bom.String.escape;
      const medals = Cards.MEDALS;
      const { devices } = spec;
      const name = r => devices ? r.device : (r.full_name || r.username);
      const out = r => r.excluded ? " lg-out" : "";
      const time = r => esc(F.duration(spec.value(r)));
      // Sağ tık kimliği ve ipucu (kürsü basamağı ile çubuk satırında aynı).
      const attrs = (r, rank) => {
        const id = devices ? (r.device !== r.host ? r.host : "") : (r.full_name ? r.username : "");
        const tip = `${rank}. ${name(r)}${id ? ` (${id})` : ""}${spec.tip(r)}${r.excluded ? "\n(sıralama dışı)" : ""}`;
        return ankamon.ui.sessions.LeagueExclusions.rowAttrs(devices ? "device" : "user", devices ? r.host : r.username, name(r), r.excluded) +
          ` title="${esc(tip)}"`;
      };

      const card = p => {
        const rows = p.leaders || [];
        const head = `<div class="lg-head"><div class="lg-title">${esc(p.title)}</div>` +
          `<div class="lg-sub">${esc(p.label)} · ${esc(Cards.__range(p))}</div></div>`;
        if (!rows.length) {
          return `<div class="lg-card">${head}<div class="lg-empty">${esc(spec.empty)}` +
            (p.excluded_count ? ` (${p.excluded_count} sıralama dışı sayılmadı)` : "") + `</div></div>`;
        }
        const scale = Math.max(...rows.map(r => r.seconds), 1);
        // Kürsü: 2. solda, 1. ortada (en yüksek), 3. sağda.
        const podium = [1, 0, 2].filter(i => rows[i]).map(i => {
          const r = rows[i];
          return `<div class="lg-step lg-step${i + 1}${out(r)}"${attrs(r, i + 1)}>` +
            (i === 0 ? `<div class="lg-crown">🏆</div>` : "") +
            `<div class="lg-pname">${esc(name(r))}</div><div class="lg-ptime">${time(r)}</div>` +
            `<div class="lg-block" style="background:${medals[i]}">${i + 1}</div></div>`;
        }).join("");
        const bars = rows.map((r, i) => {
          const sub = (r.excluded ? `<span class="lg-outtag">sıralama dışı</span>` : "") + esc(spec.sub(r));
          return `<div class="lg-row${i === 0 ? " lg-lead" : ""}${out(r)}"${attrs(r, i + 1)}>` +
            `<span class="lg-rank" ${i < 3 ? `style="background:${medals[i]};color:#fff"` : ""}>${i + 1}</span>` +
            `<span class="lg-name">${esc(name(r))}${sub ? `<small>${sub}</small>` : ""}</span>` +
            `<span class="lg-track">${spec.track(r, scale)}</span>` +
            `<span class="lg-time">${time(r)}</span></div>`;
        }).join("");
        const foot = esc(spec.foot(p, rows)) +
          (p.excluded_count ? ` · ${p.excluded_count} sıralama dışı ${spec.withExcluded ? "dahil" : "sayılmadı"}` : "");
        return `<div class="lg-card">${head}<div class="lg-podium">${podium}</div><div class="lg-bars">${bars}</div>` +
          `<div class="lg-foot">${foot}</div></div>`;
      };
      return `<style>${Cards.__css(medals)}</style><div class="tm-league">${periods.map(card).join("")}</div>`;
    },

    /** Dönemin [from, to) aralığı okunur biçimde, "2 Kas 2026 – 8 Kas 2026" (to hariç: son gün bir önceki gündür). */
    __range(p) {
      const day = (ymd, shift) => {
        const [y, m, d] = ymd.split("-").map(Number);
        return new Date(y, m - 1, d + shift).toLocaleDateString("tr-TR", { day: "numeric", month: "short", year: "numeric" });
      };
      const first = day(p.from, 0);
      const last = day(p.to, -1);
      return p.from === p.to || first === last ? first : `${first} – ${last}`;
    },

    __css(medals) {
      return `
.tm-league{display:grid;grid-template-columns:repeat(auto-fill,minmax(360px,1fr));gap:14px;padding:6px;font-size:13px}
.tm-league .lg-card{border:1px solid rgba(127,127,127,.3);border-radius:10px;padding:12px 14px;background:rgba(127,127,127,.06)}
.tm-league .lg-head{margin-bottom:8px}
.tm-league .lg-title{font-size:16px;font-weight:600}
.tm-league .lg-sub{opacity:.65;font-size:12px;margin-top:2px}
.tm-league .lg-empty{opacity:.6;padding:24px 0;text-align:center}
.tm-league .lg-podium{display:flex;justify-content:center;align-items:flex-end;gap:8px;margin:6px 0 12px}
.tm-league .lg-step{flex:0 1 32%;text-align:center;min-width:0}
.tm-league .lg-crown{font-size:22px;line-height:1}
.tm-league .lg-pname{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tm-league .lg-step1 .lg-pname{font-size:14px}
.tm-league .lg-ptime{opacity:.75;font-size:12px;margin-bottom:3px}
.tm-league .lg-block{border-radius:6px 6px 0 0;color:#fff;font-weight:700;font-size:18px;display:flex;align-items:flex-start;justify-content:center;padding-top:4px;text-shadow:0 1px 2px rgba(0,0,0,.35)}
.tm-league .lg-step1 .lg-block{height:64px}
.tm-league .lg-step2 .lg-block{height:44px}
.tm-league .lg-step3 .lg-block{height:30px}
.tm-league .lg-row{display:grid;grid-template-columns:24px minmax(0,40%) 1fr auto;align-items:center;gap:8px;padding:3px 4px;border-radius:6px}
.tm-league .lg-row:hover{background:rgba(127,127,127,.14)}
.tm-league .lg-lead{background:rgba(224,168,0,.16);font-weight:600}
.tm-league .lg-rank{display:inline-flex;width:22px;height:22px;border-radius:50%;align-items:center;justify-content:center;font-size:12px;font-weight:700;background:rgba(127,127,127,.18)}
.tm-league .lg-name{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tm-league .lg-name small{display:block;opacity:.6;font-weight:400;font-size:11px;overflow:hidden;text-overflow:ellipsis}
.tm-league .lg-track{display:flex;height:10px;border-radius:5px;background:rgba(127,127,127,.15);overflow:hidden}
.tm-league .lg-bar{display:block;height:100%;border-radius:5px;background:#3b82c4}
.tm-league .lg-lead .lg-bar{background:${medals[0]}}
.tm-league .bl-seg{display:block;height:100%}
.tm-league .lg-time{white-space:nowrap;font-variant-numeric:tabular-nums;text-align:right;min-width:74px}
.tm-league .lg-out{opacity:.5}
.tm-league .lg-outtag{display:inline-block;margin-right:5px;padding:0 5px;border-radius:4px;font-size:10px;font-weight:600;vertical-align:middle;border:1px solid rgba(127,127,127,.5)}
.tm-league .lg-foot{opacity:.6;font-size:12px;margin-top:8px;border-top:1px solid rgba(127,127,127,.25);padding-top:6px}
`;
    }
  }
});
