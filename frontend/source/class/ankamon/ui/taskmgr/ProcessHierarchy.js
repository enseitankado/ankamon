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
 * Görev yöneticisinde süreç ağacı ve süreç türü (kullanıcı isteği 2026-12-10: «mümkün olan bütün sekmelerde ağaç görünümü
 * varsayılan açık, çekirdek, sistem ve kullanıcı süreçleri farklı renkte, ağaç istenirse kapatılabilsin»). İşlemler, Ayrıntılar ve
 * Kullanıcılar sekmeleri kullanır; ağaç açık/kapalı seçimi sekme başına kullanıcının görev yöneticisi ayarlarında
 * (ui.taskmgr.Window.isTreeMode / setTreeMode → users.ui_prefs["taskmgr.settings"].tree).
 *
 * Tür (kindOf): ajanın verdiği çekirdek iş parçacığı işareti (PF_KTHREAD — kthreadd ve altındakiler) → «çekirdek»; normal kullanıcı
 * kimliği (1000–59999, Debian/Pardus UID_MIN–UID_MAX) ya da cihazdaki grafik oturumun kullanıcısı → «kullanıcı»; geri kalanı (root,
 * hizmet hesapları, nobody) → «sistem». Renk, türün tonundan (mor/mavi/yeşil) temanın GERÇEK tablo zeminine ve yazı rengine göre
 * hesaplanır: zeminle karşıtlığı en az MIN_CONTRAST olana dek ton yazı rengine yaklaştırılır (kullanıcı isteği 2026-12-20: «mor,
 * mavi, yeşil tonların okunurluğu beyaz zemin üzerinde düşük, temaya uygun renk kullan»).
 *
 * Ağaç (flatten): görünen süreç kümesinde her sürecin üstü, üst PID zincirindeki GÖRÜNEN en yakın atasıdır (süzgeç ya da grup
 * dışında kalan ara süreçler atlanır, hiyerarşi kopmaz); kardeşler verilen karşılaştırmayla sıralanır, kapalı düğümün altı atlanır.
 */
qx.Class.define("ankamon.ui.taskmgr.ProcessHierarchy", {
  type: "static",

  statics: {
    /** Görünen ad + açıklama (gösterge ipucu). */
    KINDS: [
      ["kernel", "Çekirdek", "Çekirdek iş parçacıkları (kthreadd ve altındakiler; Ayrıntılar'da «Çekirdek iş parçacıklarını göster» ile)"],
      ["system", "Sistem", "Sistem süreçleri: cihaz yönetici kullanıcısı ve hizmet hesapları (kullanıcı kimliği 1000'in altında ya da nobody)"],
      ["user", "Kullanıcı", "Kullanıcı süreçleri: oturum açan kişilerin hesapları (kullanıcı kimliği 1000 ve üstü)"]
    ],
    /** Türün ana tonu [açık zeminde, koyu zeminde] ([r, g, b]); görünen renk temaya göre bundan türetilir (bkz. color). */
    KIND_HUES: {
      kernel: [[122, 31, 162], [216, 165, 240]],
      system: [[13, 71, 161], [130, 180, 255]],
      user: [[17, 94, 35], [129, 212, 140]]
    },
    /** Süreç adı / tablo zemini en düşük karşıtlık oranı, açık ve koyu zemin (WCAG AA: 4.5, AAA: 7). */
    MIN_CONTRAST: [7.5, 5.5],
    /** Normal kullanıcı kimlikleri (login.defs UID_MIN / UID_MAX). */
    USER_UID_MIN: 1000,
    USER_UID_MAX: 59999,
    /** Ağaç girintisi (px / düzey). */
    INDENT: 16,
    /** Ad hücresindeki aç/kapa oku alanının işareti. */
    ARROW_ATTR: "data-ankamon-tm-arrow",
    __colorsAt: 0,
    __colors: null,

    /** "kernel" | "system" | "user". @param m {Map?} cihaz modeli (grafik oturumun kullanıcısı için) */
    kindOf(p, m) {
      if (!p) {
        return "system";
      }
      if (p.kthread) {
        return "kernel";
      }
      const H = ankamon.ui.taskmgr.ProcessHierarchy;
      const sessionUid = m && m.session && m.session.uid;
      if ((p.uid >= H.USER_UID_MIN && p.uid <= H.USER_UID_MAX) || (sessionUid && p.uid === sessionUid)) {
        return "user";
      }
      return "system";
    },

    /** sRGB [r, g, b] → bağıl parlaklık (WCAG). */
    __luminance(rgb) {
      const [r, g, b] = rgb.map(v => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    },

    __contrast(a, b) {
      const H = ankamon.ui.taskmgr.ProcessHierarchy;
      const [hi, lo] = [H.__luminance(a), H.__luminance(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    },

    /** Tonu `ink`e (zemine zıt uç) doğru, karşıtlık yetene dek yaklaştırır. */
    readable(hue, background, ink, min) {
      const H = ankamon.ui.taskmgr.ProcessHierarchy;
      let rgb = hue;
      for (let t = 0; t <= 1.0001; t += 0.05) {
        rgb = hue.map((v, i) => Math.round(v + (ink[i] - v) * t));
        if (H.__contrast(rgb, background) >= min) {
          break;
        }
      }
      return rgb;
    },

    /** Temanın rengi [r, g, b] (anahtar yoksa/çözülemezse `fallback`). */
    __themeRgb(keys, fallback) {
      const mgr = qx.theme.manager.Color.getInstance();
      for (const key of keys) {
        try {
          const value = mgr.resolve(key);
          if (value && value !== key) {
            const rgb = qx.util.ColorUtil.stringToRgb(value).slice(0, 3).map(Number);
            // Saydam satır zemini [-1,-1,-1] gelir (macOS, GNOME, Fluent, Ubuntu, Ankamon temaları): altındaki yüzeye bakılır.
            if (rgb.every(v => v >= 0)) {
              return rgb;
            }
          }
        } catch (e) {
          // tanımsız ya da çözülemeyen anahtar: sıradaki
        }
      }
      return fallback;
    },

    /** Türün adı yazılan rengi; tema değişimi kendiliğinden yakalanır (2 sn'de bir yeniden hesaplanır). */
    color(kind) {
      const H = ankamon.ui.taskmgr.ProcessHierarchy;
      const now = Date.now();
      if (!H.__colors || now - H.__colorsAt > 2000) {
        H.__colorsAt = now;
        const background = H.__themeRgb(["table-row-background-even", "surface"], [255, 255, 255]);
        const dark = H.__luminance(background) < 0.18 ? 1 : 0;
        const ink = dark ? [255, 255, 255] : [0, 0, 0];
        H.__colors = {};
        Object.entries(H.KIND_HUES).forEach(([k, hues]) => {
          H.__colors[k] = `rgb(${H.readable(hues[dark], background, ink, H.MIN_CONTRAST[dark]).join(",")})`;
        });
      }
      return H.__colors[kind] || H.__colors.system;
    },

    /** Ad hücresi HTML'i: girinti (+ aç/kapa oku), türün renginde ad. Ok varsa girinti alanı ARROW_ATTR taşır (onArrow). */
    nameHtml(name, kind, depth, arrow, suffix) {
      const H = ankamon.ui.taskmgr.ProcessHierarchy;
      return `<span ${arrow ? H.ARROW_ATTR + " " : ""}style="display:inline-block;width:${14 + depth * H.INDENT}px;text-align:right;opacity:.7">` +
        `${arrow || ""}&nbsp;</span><span style="color:${H.color(kind)}">${qx.bom.String.escape(String(name ?? ""))}</span>` + (suffix || "");
    },

    /**
     * Tablo hücresi dokunuşu aç/kapa okuna (girinti alanına) mı geldi. Ağaç düğümünde ada tıklamak yalnız seçer; düğüm oktan, çift
     * tıkla, sağ menüden ya da ←/→ ile açılıp kapanır.
     */
    onArrow(cellEvent) {
      const t = cellEvent && cellEvent.getOriginalTarget && cellEvent.getOriginalTarget();
      return !!(t && t.closest && t.closest("[" + ankamon.ui.taskmgr.ProcessHierarchy.ARROW_ATTR + "]"));
    },

    /**
     * Ağaç sırası. @param pids {Array} görünen süreçler (bir cihazın)
     * @param procs {Map} pid → süreç (ppid alanı)
     * @param compare {Function} (pidA, pidB) kardeş sırası
     * @param isCollapsed {Function?} pid → kapalı mı (altı atlanır)
     * @return {Array} [{pid, depth, kids}] — kids: görünen alt süreç sayısı (kapalıysa da)
     */
    flatten(pids, procs, compare, isCollapsed) {
      const shown = new Set(pids);
      const kids = new Map();
      const roots = [];
      pids.forEach(pid => {
        // Görünen en yakın ata (döngüye karşı en çok 128 adım).
        let parent = null;
        let p = procs.get(pid);
        for (let i = 0; p && i < 128; i++) {
          const up = p.ppid;
          if (!up || up === pid) {
            break;
          }
          if (shown.has(up)) {
            parent = up;
            break;
          }
          p = procs.get(up);
        }
        if (parent === null) {
          roots.push(pid);
        } else {
          if (!kids.has(parent)) {
            kids.set(parent, []);
          }
          kids.get(parent).push(pid);
        }
      });
      const out = [];
      const visit = (list, depth) => {
        list.sort(compare);
        // Yinelemeli değil yığınla da olurdu; süreç ağacının derinliği küçük (onlarca) — özyineleme yeterli.
        list.forEach(pid => {
          const children = kids.get(pid) || [];
          out.push({ pid, depth, kids: children.length });
          if (children.length && !(isCollapsed && isCollapsed(pid))) {
            visit(children, depth + 1);
          }
        });
      };
      visit(roots, 0);
      return out;
    },

    /** Sekme çubuğuna konan renk göstergesi (● Çekirdek ● Sistem ● Kullanıcı); ipucu türlerin ölçütünü söyler. */
    legend() {
      const H = ankamon.ui.taskmgr.ProcessHierarchy;
      const box = new qx.ui.container.Composite(new qx.ui.layout.HBox(10).set({ alignY: "middle" }));
      const labels = H.KINDS.map(([kind, label, tip]) => {
        const l = new qx.ui.basic.Label("").set({ rich: true, toolTipText: tip });
        l.setUserData("kind", kind);
        l.setUserData("text", label);
        box.add(l);
        return l;
      });
      // Tema değişebilir: renk her görünüşte yeniden yazılır.
      const paint = () => labels.forEach(l => l.setValue(
        `<span style="color:${H.color(l.getUserData("kind"))}">●&nbsp;${l.getUserData("text")}</span>`));
      paint();
      box.addListener("appear", paint);
      box.setToolTipText("Süreç adlarının rengi türünü gösterir: çekirdek iş parçacığı, sistem (cihaz yönetici kullanıcısı ve hizmet hesapları) ya da kullanıcı süreci.");
      return box;
    },

    /** Ağaç görünümü aç/kapa kutusu (seçim sekme başına kullanıcının ayarlarında). */
    treeToggle(win, key, onChange) {
      const box = new qx.ui.form.CheckBox("Ağaç görünümü").set({
        value: win.isTreeMode(key),
        toolTipText: "Süreçleri üst/alt süreç ilişkisiyle (hiyerarşik) gösterir. Kapatılınca düz liste; seçim hesabınızda saklanır."
      });
      box.addListener("changeValue", e => {
        win.setTreeMode(key, e.getData());
        onChange(e.getData());
      });
      return box;
    }
  }
});
