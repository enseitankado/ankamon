/*
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Ankamon — ETAP akıllı tahtaları için merkezi log, izleme ve yönetim sunucusu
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
 * Dosya yöneticisi (FileBrowser Quantum): "Antivirüs taraması" — solda Hızlı işlemler kartında (ankamon-fb-hizli-islemler.js
 * çağırır) ve sağ tık menüsünde (kullanıcı isteği 2026-12-01). Seçili öğeleri, seçim yoksa görüntülenen dizini tarar.
 * Yalnız "antivirus.scan" yetkisi olan kullanıcıya görünür; tarama Ankamon'da sürer, pencere kapatılabilir.
 */
(function () {
  "use strict";
  var AV = window.__ankamonFbAntivirus = { allowed: false, open: open };
  var H = { "X-Requested-With": "ankamon" };
  var LEVELS = [[1, "Çok düşük"], [2, "Düşük"], [3, "Orta"], [4, "Yüksek"], [5, "Çok yüksek"]];
  var STATUS = { queued: "Sırada", running: "Taranıyor", paused: "Duraklatıldı", device_off: "Cihaz kapandı", partial: "Yarım kaldı",
    done: "Bitti", error: "Hata", cancelled: "İptal edildi" };

  fetch("/api/auth/me", { headers: H }).then(function (r) { return r.json(); }).then(function (me) {
    var u = me.user || me;
    AV.allowed = !!u.is_admin || (u.features || []).indexOf("antivirus.scan") >= 0;
    document.dispatchEvent(new Event("ankamon-av"));
  }).catch(function () { /* yetki okunamadı: düğme görünmez */ });

  /** Görüntülenen dizin ("/<cihaz>/home/…") ya da null. */
  function currentDir() {
    var m = /^\/filemanager\/files\/cihazlar\/(.+)$/.exec(location.pathname);
    if (!m) {
      return null;
    }
    try {
      return "/" + m[1].split("/").filter(Boolean).map(decodeURIComponent).join("/");
    } catch (e) {
      return null;
    }
  }

  function targets() {
    var dir = currentDir();
    if (!dir) {
      return [];
    }
    var names = [];
    document.querySelectorAll(".listing-item.activebutton").forEach(function (el) {
      var n = el.getAttribute("data-name") || el.getAttribute("aria-label");
      if (n && names.indexOf(n) < 0) {
        names.push(n);
      }
    });
    return names.length ? names.map(function (n) { return dir + "/" + n; }) : [dir];
  }

  function el(tag, css, text) {
    var e = document.createElement(tag);
    if (css) {
      e.style.cssText = css;
    }
    if (text) {
      e.textContent = text;
    }
    return e;
  }

  function json(r) {
    return r.json().then(function (d) {
      if (!r.ok) {
        throw new Error(d.error || ("Hata " + r.status));
      }
      return d;
    });
  }

  function open() {
    var list = targets();
    if (!list.length || document.getElementById("ankamon-av-pencere")) {
      return;
    }
    var bg = el("div", "position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center");
    bg.id = "ankamon-av-pencere";
    var box = el("div", "background:var(--surfacePrimary,#fff);color:var(--textPrimary,#222);border-radius:12px;padding:18px 20px;width:min(520px,92vw);max-height:86vh;overflow:auto;box-shadow:0 8px 40px rgba(0,0,0,.4);font-size:14px;line-height:1.45");
    box.setAttribute("role", "dialog");
    box.appendChild(el("div", "font-weight:700;font-size:16px;margin-bottom:8px", "Antivirüs taraması"));
    var what = el("div", "font-family:monospace;font-size:12px;white-space:pre-wrap;overflow-wrap:anywhere;max-height:130px;overflow:auto;opacity:.85",
      list.slice(0, 50).join("\n"));
    box.appendChild(what);
    var row = el("div", "display:flex;gap:8px;align-items:center;margin:12px 0 4px");
    row.appendChild(el("span", "", "Kaynak kullanımı"));
    var sel = el("select", "padding:4px 8px;border-radius:6px;color:inherit;background:var(--surfaceSecondary,#f2f2f2);border:1px solid rgba(128,128,128,.4)");
    LEVELS.forEach(function (l) {
      var o = el("option", "", l[1]);
      o.value = l[0];
      o.selected = l[0] === 3;
      sel.appendChild(o);
    });
    row.appendChild(sel);
    box.appendChild(row);
    var msg = el("div", "min-height:40px;margin:8px 0;white-space:pre-wrap;overflow-wrap:anywhere",
      "Küçük dizinler Ankamon'da, büyükler cihazda taranır. Bulunan dosyaya dokunulmaz. Ders saatinde ya da açık oturumda kaynak kullanımı düşürülür.");
    box.appendChild(msg);
    var foot = el("div", "display:flex;justify-content:flex-end;gap:8px");
    var btn = "padding:6px 14px;border:0;border-radius:6px;cursor:pointer;font:inherit;";
    var close = el("button", btn + "background:rgba(128,128,128,.25);color:inherit", "Kapat");
    var start = el("button", btn + "background:var(--primaryColor,#2196f3);color:#fff", "Taramayı başlat");
    foot.appendChild(close);
    foot.appendChild(start);
    box.appendChild(foot);
    bg.appendChild(box);
    document.body.appendChild(bg);
    var timer = 0;
    function done() {
      clearTimeout(timer);
      document.removeEventListener("keydown", esc, true);
      bg.remove();
    }
    function esc(e) {
      if (e.key === "Escape") {
        e.stopPropagation();
        done();
      }
    }
    document.addEventListener("keydown", esc, true);
    close.addEventListener("click", done);
    bg.addEventListener("pointerdown", function (e) { e.stopPropagation(); });
    start.addEventListener("click", function () {
      start.disabled = true;
      msg.textContent = "Başlatılıyor…";
      Promise.all(list.map(function (p) {
        return fetch("/filemanager-mount/locate?path=" + encodeURIComponent(p), { headers: H }).then(json);
      })).then(function (found) {
        return fetch("/api/antivirus/scans", { method: "POST", headers: Object.assign({ "Content-Type": "application/json" }, H),
          body: JSON.stringify({ device_ids: [found[0].device_id], kind: "dir", level: Number(sel.value),
            paths: found.filter(function (f) { return f.device_id === found[0].device_id; }).map(function (f) { return f.path; }) }) }).then(json);
      }).then(function (res) {
        start.style.display = "none";
        close.textContent = "Kapat (tarama sürer)";
        poll(res.ids[0]);
      }).catch(function (e) {
        start.disabled = false;
        msg.textContent = e.message;
      });
    });
    function poll(id) {
      fetch("/api/antivirus/scans/" + id, { headers: H }).then(json).then(function (d) {
        var s = d.scan;
        var skipped = s.skipped_big + s.skipped_encrypted + s.skipped_limit + s.skipped_error;
        var active = ["queued", "running", "paused", "device_off"].indexOf(s.status) >= 0;
        var text = STATUS[s.status] + (active && s.phase ? " — " + s.phase : "") + (s.files_total ? "\n" + s.files_done + " / " + s.files_total + " dosya" : "");
        if (s.found) {
          text += "\n" + s.found + " zararlı bulundu — Sağlık ▸ Antivirüs'te karar verin.";
        } else if (!active && s.status === "done") {
          text += "\nZararlı bulunmadı.";
        }
        if (skipped) {
          text += "\nTaranamayan: " + skipped;
        }
        if (s.note) {
          text += "\n" + s.note;
        }
        msg.textContent = text;
        msg.style.color = s.found ? "#c5221f" : "";
        if (active) {
          timer = setTimeout(function () { poll(id); }, 2500);
        } else {
          close.textContent = "Kapat";
        }
      }).catch(function (e) { msg.textContent = e.message; });
    }
  }

  /** Sağ tık menüsüne madde: menü Vue ile her açılışta yeniden çizilir. */
  function inject() {
    var menu = document.querySelector("#context-menu");
    if (!AV.allowed || !menu || menu.querySelector("[data-ankamon-av]") || !currentDir()) {
      return;
    }
    var model = menu.querySelector("button");
    if (!model) {
      return;
    }
    var b = document.createElement("button");
    b.className = model.className;
    b.setAttribute("data-ankamon-av", "1");
    b.title = "Seçili öğeleri (seçim yoksa bu klasörü) antivirüsle tara";
    var i = document.createElement("i");
    i.className = "material-symbols";
    i.textContent = "security";
    var s = document.createElement("span");
    s.textContent = "Antivirüs taraması";
    b.appendChild(i);
    b.appendChild(s);
    b.addEventListener("click", function () {
      var ov = document.querySelector(".overlay");
      if (ov && getComputedStyle(ov).display !== "none") {
        ov.click();
      }
      open();
    });
    menu.appendChild(b);
  }
  function watch() {
    new MutationObserver(inject).observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", watch);
  } else {
    watch();
  }
})();
