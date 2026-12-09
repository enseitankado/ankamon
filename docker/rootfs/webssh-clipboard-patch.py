# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi
# Copyright (C) 2026 Özgür Koca <ozgurkoca@gmail.com>
# https://github.com/enseitankado/ankamon
#
# Bu program özgür yazılımdır: Free Software Foundation tarafından yayımlanan
# GNU Affero Genel Kamu Lisansı'nın 3. sürümü ya da (tercihinize bağlı olarak)
# daha sonraki herhangi bir sürümü koşulları altında yeniden dağıtabilir ve/veya
# değiştirebilirsiniz.
#
# Bu program yararlı olması umuduyla dağıtılmaktadır, ancak HİÇBİR GARANTİSİ
# YOKTUR; satılabilirlik veya belirli bir amaca uygunluk garantisi dahi
# verilmez. Ayrıntılar için GNU Affero Genel Kamu Lisansı'na bakınız.
#
# Bu programla birlikte GNU Affero Genel Kamu Lisansı'nın bir kopyasını (LICENSE
# dosyası) almış olmalısınız. Almadıysanız <https://www.gnu.org/licenses/>
# adresine bakınız.
#
# Bu dosyadan (sınıf, işlev ya da işlev içi kod bloğu dahil) alınan her türlü
# parça da AGPL-3.0-or-later ile lisanslıdır: parçayı kullanan türev eser aynı
# lisansla yayımlanmalı, bu telif/atıf bildirimi ve değişiklik notu
# korunmalıdır; değiştirilmiş sürüm ağ üzerinden hizmet olarak sunulursa
# kullanıcılarına kaynak kodu sunulmalıdır (AGPLv3 madde 4, 5, 7(b) ve 13).

"""Docker imajı derlenirken çalışır: webssh'in main.js'ine pano (kopyala/yapıştır) desteği ekler.

Kullanıcı isteği 2026-11-27: web terminalde sağ tık menüsündeki Kopyala / Yapıştır gerçekten çalışsın ve pencerenin
üst çubuğunda Kopyala / Yapıştır düğmeleri olsun. xterm'in seçimi DOM seçimi değildir (tuvale çizilir); tarayıcının
kendi menüsü onu kopyalayamaz, xterm nesnesi de main.js'in kapanışında gizlidir. Bu yama `wssh` nesnesine şunları
ekler (Ankamon'un terminal penceresi aynı kökenden çağırır — bkz. frontend ui/ssh/TerminalClipboard.js):

  wssh.ankamon_selection()   seçili metin ("" = seçim yok)
  wssh.ankamon_select_all()  tümünü seç
  wssh.ankamon_paste(text)   metni yapıştırır (xterm.paste: köşeli yapıştırma kipine uyar, satır sonlarını \\r yapar)
  wssh.ankamon_focus()       terminale odak

Gömülüyken (iframe) sağ tık tarayıcının menüsünü açmaz; en üst pencereye `ankamon-webssh` iletisi gider
(menü Ankamon'da açılır, koordinatlar üst pencereye çevrilmiş). Seçim değişince ve terminal odak alınca da ileti
gider (Kopyala düğmesinin etkinliği, çoklu terminalde etkin pano). Klavye: Ctrl+Shift+C seçimi kopyalar,
Ctrl+Shift+V tarayıcının yerel yapıştırmasını xterm'e bırakır (pano izni gerekmez).
"""

import importlib.util
import pathlib

# webssh'in kurulu olduğu dizin (Python sürümünden bağımsız: Alpine 3.23 = python3.12, 3.24 = python3.14).
WEBSSH = pathlib.Path(importlib.util.find_spec("webssh").origin).parent

ANCHOR = "    wssh.default_font = function() {\n      reset_font_family(term);\n    };\n"

ADDITION = """
    // ankamon: pano desteği (bkz. docker/rootfs/webssh-clipboard-patch.py)
    var ankamonClipPost = function(msg) {
      if (window.top === window) {
        return;
      }
      msg.type = 'ankamon-webssh';
      try {
        window.top.postMessage(msg, window.location.origin);
      } catch (e) { /* üst pencereye ulaşılamıyor */ }
    };
    wssh.ankamon_selection = function() {
      return term === undefined ? '' : term.getSelection();
    };
    wssh.ankamon_select_all = function() {
      if (term !== undefined) {
        term.selectAll();
      }
    };
    wssh.ankamon_paste = function(text) {
      if (term !== undefined && text) {
        term.paste(String(text));
        term.focus();
      }
    };
    wssh.ankamon_focus = function() {
      if (term !== undefined) {
        term.focus();
      }
    };
    term.onSelectionChange(function() {
      ankamonClipPost({event: 'selection', has: term !== undefined && term.hasSelection()});
    });
    term.attachCustomKeyEventHandler(function(e) {
      if (e.type === 'keydown' && e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey) {
        if (e.code === 'KeyC') {
          var sel = term.getSelection();
          if (sel && window.navigator.clipboard) {
            window.navigator.clipboard.writeText(sel).catch(function() {
              ankamonClipPost({event: 'copy-failed'});
            });
          }
          e.preventDefault();
          return false;
        }
        if (e.code === 'KeyV') {
          return false; // tarayıcının yerel "paste" olayı xterm'in gizli metin kutusuna düşer
        }
      }
      return true;
    });
    if (terminal.ankamonClipMenu) {
      terminal.removeEventListener('contextmenu', terminal.ankamonClipMenu);
      terminal.removeEventListener('focusin', terminal.ankamonClipFocus);
      terminal.removeEventListener('mousedown', terminal.ankamonClipFocus);
    }
    terminal.ankamonClipMenu = function(e) {
      if (window.top === window) {
        return; // tek başına açılmış webssh: tarayıcının menüsü kalır
      }
      e.preventDefault();
      var x = e.clientX, y = e.clientY, w = window;
      try {
        while (w !== w.top && w.frameElement) {
          var r = w.frameElement.getBoundingClientRect();
          x += r.left + (w.frameElement.clientLeft || 0);
          y += r.top + (w.frameElement.clientTop || 0);
          w = w.parent;
        }
      } catch (err) { /* farklı köken: yaklaşık konum */ }
      ankamonClipPost({event: 'contextmenu', x: x, y: y, has: term !== undefined && term.hasSelection()});
    };
    terminal.ankamonClipFocus = function(e) {
      if (e.type === 'mousedown' && e.button !== 0) {
        return;
      }
      ankamonClipPost({event: 'focus', has: term !== undefined && term.hasSelection()});
    };
    terminal.addEventListener('contextmenu', terminal.ankamonClipMenu);
    terminal.addEventListener('focusin', terminal.ankamonClipFocus);
    terminal.addEventListener('mousedown', terminal.ankamonClipFocus); // açık sağ tık menüsü kapansın
"""


def ankamon_webssh_clipboard_apply(src):
    """main.js içeriğine pano eklentisini katar (tarayıcı testi de bu işlevi kullanır)."""
    assert ANCHOR in src, "webssh main.js beklenen satırları içermiyor (sürüm değişmiş olabilir)"
    return src.replace(ANCHOR, ANCHOR + ADDITION, 1)


if __name__ == "__main__":
    path = WEBSSH / "static/js/main.js"
    path.write_text(ankamon_webssh_clipboard_apply(path.read_text()))
    print("ankamon: webssh main.js pano yaması uygulandı")
