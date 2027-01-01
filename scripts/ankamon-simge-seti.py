#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Arayüz simge kümesini Fluent-icon-theme'den (GPL-3.0, github.com/vinceliuice/Fluent-icon-theme) üretir.

Tek kaynak, üç çıktı:
  * frontend/source/class/ankamon/ui/IconSet.js — adıyla çağrılan satır içi SVG yolları (ActionIcons, sol menü, cihaz türü…)
  * docker/rootfs/screen/index.html içindeki simge bloğu (ekran izleyicisi ayrı sayfa: kendi sabitleri)
  * frontend/source/resource/ankamon/simge/ankamon-simge.woff2 — arayüzde metin olarak yazılmış simge karakterlerini
    (⚙ 🔒 ✕ ▾ …) aynı çizimlerle gösteren yazı tipi (bkz. ankamon.ui.IconFont)

Kullanım: pip install fonttools brotli picosvg;  python3 scripts/ankamon-simge-seti.py <Fluent-icon-theme dizini>
"""
import re
import sys
from pathlib import Path

from fontTools.fontBuilder import FontBuilder
from fontTools.misc.transform import Transform
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.svgLib.path import parse_path
from lxml import etree
from picosvg.svg import SVG

ROOT = Path(__file__).resolve().parent.parent

# Ad → kümedeki dosya (src/symbolic altında, "-symbolic.svg" eki olmadan; baştaki ~ yatay aynalar).
NAMES = {
    # Eylemler
    "plus": "actions/list-add", "minus": "actions/list-remove", "x": "actions/window-close", "check": "actions/object-select",
    "edit": "actions/document-edit", "trash": "actions/edit-delete", "copy": "actions/edit-copy", "refresh": "actions/view-refresh",
    "undo": "actions/edit-undo", "redo": "actions/edit-redo", "search": "actions/edit-find", "save": "actions/document-save",
    "download": "actions/document-save", "upload": "status/upload", "filter": "actions/funnel", "link": "actions/link",
    "externalLink": "actions/external-link", "play": "actions/media-playback-start", "pause": "actions/media-playback-pause",
    "stop": "actions/media-playback-stop", "skip": "actions/media-skip-forward", "eject": "actions/media-eject",
    "power": "actions/system-shutdown", "reboot": "actions/system-reboot", "logout": "status/logout",
    "fullscreen": "actions/view-fullscreen", "print": "actions/document-print", "tool": "categories/tools",
    "adjustments": "apps/prefs-tweaks", "settings": "emblems/emblem-system", "dots": "actions/view-more",
    "menu": "actions/view-list", "list": "actions/view-list", "listTree": "actions/sidebar-tree", "layoutGrid": "actions/view-grid",
    "categoryPlus": "actions/tag-new", "distribute": "actions/document-send", "collect": "actions/document-import",
    "swap": "actions/swap-values", "share": "emblems/emblem-shared", "dice": "actions/randomize", "wand": "actions/tool-magic",
    "broom": "actions/edit-clear-all", "pin": "status/pin",
    # Yönler
    "arrowRight": "actions/system-log-out", "arrowLeft": "~actions/system-log-out", "arrowUp": "status/upload", "arrowDown": "status/download",
    "chevronRight": "actions/pan-end", "chevronLeft": "actions/pan-start", "chevronDown": "actions/pan-down", "chevronUp": "actions/pan-up",
    "angleRight": "actions/go-next", "angleLeft": "actions/go-previous",
    "angleUp": "actions/go-up", "angleDown": "actions/go-down", "toTop": "actions/go-top", "horizontal": "status/horizontal-arrows",
    # Cihazlar ve ağ
    "deviceDesktop": "devices/video-display", "deviceMobile": "devices/phone", "laptop": "devices/laptop", "tablet": "devices/tablet",
    "computer": "devices/computer", "server": "devices/drive-multidisk", "database": "places/network-server-database",
    "printer": "devices/printer", "camera": "devices/camera-photo", "cameraVideo": "devices/camera-video", "tv": "devices/tv",
    "microphone": "devices/audio-input-microphone", "webcam": "devices/camera-web",
    "projector": "devices/display-projector", "router": "apps/preferences-system-network", "hub": "devices/usb-hub", "chip": "devices/computer-chip",
    "cpu": "devices/cpu", "battery": "status/battery-full", "disk": "devices/drive-harddisk", "keyboard": "devices/input-keyboard",
    "mouse": "devices/input-mouse", "touch": "devices/input-touchpad", "phoneDesk": "actions/phone-oldschool",
    "network": "places/network-workgroup", "usb": "devices/drive-removable-media-usb", "wired": "devices/network-wired", "wifi": "devices/network-wireless",
    "globe": "actions/globe", "worldWww": "categories/preferences-system-network", "access": "devices/network-server",
    "cast": "status/screen-shared", "remote": "status/status-remote", "window": "status/window-new", "windows": "actions/focus-windows",
    "deviceDesktopSearch": "actions/find-location", "radar": "actions/searching", "fan": "devices/fan", "vm": "actions/view-restore",
    # Durum
    "ok": "emblems/emblem-default", "warning": "status/dialog-warning", "error": "status/dialog-error", "infoCircle": "status/info",
    "helpCircle": "status/dialog-question", "blocked": "actions/action-unavailable", "hourglass": "status/timer",
    "clock": "apps/clock-app", "history": "categories/preferences-system-time", "timer": "status/timer",
    "stopwatch": "status/stopwatch", "lock": "actions/system-lock-screen", "unlock": "actions/object-unlocked",
    "key": "actions/workspacelistentryicon-key", "shield": "actions/security", "shieldHigh": "status/security-high", "star": "actions/draw-star",
    "starEmpty": "actions/draw-star-outline", "moon": "status/night-light", "zzz": "actions/system-suspend", "sun": "status/display-brightness",
    "bell": "status/notification", "leaf": "categories/emoji-nature", "bolt": "categories/preferences-system-power", "trophy": "actions/star-new",
    "deviceDesktopOff": "status/network-wired-offline", "checkbox": "status/checkbox-checked", "checkboxEmpty": "status/checkbox",
    "radioEmpty": "status/radio", "radioFull": "status/radio-checked", "dot": "actions/media-record",
    # Nesneler ve sayfalar
    "user": "status/avatar-default", "users": "status/peers", "idCard": "mimetypes/x-office-address-book", "home": "places/user-home",
    "folder": "places/folder", "folders": "places/folder-open", "folderOpen": "places/folder-open", "file": "mimetypes/text-x-generic",
    "logs": "apps/log-viewer-app", "report": "actions/view-reader", "package": "mimetypes/package-x-generic",
    "archive": "actions/archive", "image": "mimetypes/image-x-generic", "screenshot": "apps/accessories-screenshot",
    "terminal2": "apps/utilities-terminal", "messages": "actions/chat", "chart": "apps/power-statistics",
    "activity": "apps/utilities-system-monitor", "gauge": "apps/speedometer", "dashboard": "actions/view-app-grid",
    "health": "categories/applications-health", "temperature": "status/sensors-temperature", "diskUsage": "apps/disk-usage-app",
    "infra": "devices/drive-multidisk", "building": "actions/building", "clipboard": "actions/clipboard-copy", "task": "apps/task-list",
    "calendar": "actions/calendar", "music": "actions/music-note", "extension": "mimetypes/application-x-addon",
    "volumeHigh": "status/audio-volume-high", "volumeLow": "status/audio-volume-low", "volumeZero": "status/audio-volume-low", "volumeMuted": "status/audio-volume-muted",
    "equalizer": "actions/multimedia-equalizer", "squareSmall": "status/stop", "toilet": "actions/toilets", "stairs": "actions/steps",
    "grid": "actions/show-grid", "cube": "actions/package-x-generic", "ruler": "actions/tool-measure", "sidebar": "actions/view-left-pane",
    "eye": "actions/view-reveal", "eyeOff": "actions/view-conceal", "book": "apps/accessories-dictionary", "tag": "actions/tag",
}

# Elle çizilmiş 24×24 dolgu yolları (kümede uygun karşılığı olmayan simgeler). Üretici bunları da IconSet.js'e ve yazı tipine
# yazar; tema deposundan GELMEZ. architecture: kat/bina planı — üstten görünüm (dış duvarlar, kapı boşluklu iç duvar ve sağ
# kanadı bölen duvar; kullanıcı isteği 2026-12-22, eski «şehir silueti» yerine daha anlaşılır bir plan simgesi). plug: elektrik fişi —
# dizüstü prize takılı (kullanıcı isteği 2026-12-27). memory: yatay RAM modülü — üç yonga, altta çentikli temas uçları (kullanıcı isteği
# 2026-12-27: kümenin kare çizimi işlemciye benziyordu).
CUSTOM = {
    "architecture": "M2 2H22V3.5H2ZM2 20.5H22V22H2ZM2 2H3.5V22H2ZM20.5 2H22V22H20.5ZM11.25 3.5H12.75V10H11.25ZM11.25 13H12.75V20.5H11.25ZM12.75 11.25H20.5V12.75H12.75Z",
    "plug": "M7.25 1.5H9.25V7.5H7.25ZM14.75 1.5H16.75V7.5H14.75ZM4.5 7.5H19.5V9.5H18.5V12C18.5 15.25 16.1 17.95 13 18.42V22.5H11V18.42C7.9 17.95 5.5 15.25 5.5 12V9.5H4.5Z",
    "memory": "M1 5H23V16.5H1ZM2.5 6.5V15H21.5V6.5ZM4.75 8.25H8V13.25H4.75ZM10.4 8.25H13.65V13.25H10.4ZM16 8.25H19.25V13.25H16ZM2.5 16.5H4V19H2.5ZM5.5 16.5H7V19H5.5ZM8.5 16.5H10V19H8.5ZM14 16.5H15.5V19H14ZM17 16.5H18.5V19H17ZM20 16.5H21.5V19H20Z",
}

# Metindeki simge karakteri → ad. Üçüncü değer: em'e göre boy (yazı içinde ok ve noktalar daha küçük).
CHARS = {
    "▸►▶": ("chevronRight", .8), "▾▼": ("chevronDown", .8), "▴": ("chevronUp", .8), "◀": ("chevronLeft", .8),
    "→": ("arrowRight", .85), "←": ("arrowLeft", .85), "↑": ("arrowUp", .85), "↓": ("arrowDown", .85),
    "✓✔": ("check", .95), "✅": ("ok", 1), "✗✕✖": ("x", .8), "❌": ("error", 1), "⚠": ("warning", 1), "⛔🚫⊘": ("blocked", 1),
    "●": ("dot", .75), "○": ("radioEmpty", .75), "◦": ("dot", .4), "🟢": ("dot", .9), "◉": ("users", 1), "▫": ("squareSmall", .7), "■⏹": ("stop", .9),
    "◇": ("deviceDesktop", 1), "△": ("warning", .9), "＋": ("plus", .95), "⊕": ("plus", 1), "⊖": ("minus", 1),
    "★": ("star", 1), "☆": ("starEmpty", 1), "⏳": ("hourglass", 1), "⏱": ("stopwatch", 1), "🕑🕒": ("clock", 1), "⏸": ("pause", .9),
    "🔒": ("lock", 1), "🔐": ("lock", 1), "🔓": ("unlock", 1), "🔑": ("key", 1), "🛡⛨": ("shield", 1),
    "⬇": ("download", 1), "⇪": ("cast", 1), "⇄⇆": ("swap", 1), "⇉": ("distribute", 1), "⇇": ("collect", 1), "⇶": ("share", 1),
    "↔": ("horizontal", .95), "⤼": ("skip", .9), "↻⟳": ("refresh", 1), "↺↶": ("undo", 1), "⤒": ("toTop", 1), "⇗": ("externalLink", 1),
    "⏏": ("logout", 1), "▲": ("power", 1), "✎": ("edit", 1), "⧉": ("copy", 1), "🗑": ("trash", 1), "🧹": ("broom", 1), "⛶": ("fullscreen", 1),
    "⚙": ("settings", 1), "⚒🛠🧰": ("tool", 1), "⚕✚": ("health", 1), "◈": ("dashboard", 1), "∿": ("activity", 1),
    "▤": ("logs", 1), "▥": ("clipboard", 1), "▦": ("folder", 1), "☰": ("list", 1), "☷": ("activity", 1), "⛁": ("diskUsage", 1), "⬢": ("package", 1), "📦": ("package", 1),
    "▭": ("wired", 1), "▣": ("deviceDesktop", 1), "🖥": ("deviceDesktop", 1), "🗔": ("window", 1), "⌨": ("keyboard", 1), "🖱": ("mouse", 1),
    "☝": ("touch", 1), "📷": ("screenshot", 1), "🖼": ("image", 1), "🖨": ("printer", 1), "💬": ("messages", 1), "🌐": ("globe", 1), "📶": ("wifi", 1),
    "📊": ("chart", 1), "◔": ("timer", 1), "⚡": ("bolt", 1), "🍃": ("leaf", 1), "🏆": ("trophy", 1), "☀": ("sun", 1), "☾": ("moon", 1),
    "👤♙": ("user", 1), "🪪": ("idCard", 1), "⌂": ("home", 1), "📁": ("folder", 1), "🔗": ("link", 1), "🎲": ("dice", 1), "🪄": ("wand", 1),
    "☑": ("checkbox", 1), "☐": ("checkboxEmpty", 1), "🔊": ("volumeHigh", 1), "🔈": ("volumeLow", 1), "🔇": ("volumeMuted", 1),
    "🎚": ("equalizer", 1), "ℹ": ("infoCircle", 1), "🏙": ("architecture", 1),
}
# Ekran izleyicisindeki sabitler → ad.
SCREEN = {"KEYBOARD_ICON": "keyboard", "CLOSE_ICON": "x", "MOUSE_ICON": "mouse", "SPEAKER_OFF": "volumeMuted",
          "SPEAKER_LOW": "volumeLow", "SPEAKER_ZERO": "volumeZero", "SPEAKER_ON": "volumeHigh"}
UPM = 1000
NS = "http://www.w3.org/2000/svg"
SHAPES = {"g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon"}
GEOMETRY = {"d", "x", "y", "width", "height", "rx", "ry", "cx", "cy", "r", "x1", "y1", "x2", "y2", "points", "transform", "viewBox"}


def load(theme: Path, name: str):
    """Dosyayı tek yola indirger; (yol, Transform→24'lük ızgara) verir."""
    f = theme / "src/symbolic" / (name.lstrip("~") + "-symbolic.svg")
    # Dosyaların ad alanı/stil kullanımı karışık: yalnız çizim öğeleri ve geometri öznitelikleri temiz bir SVG'ye kopyalanır.
    root = etree.fromstring(f.read_bytes())

    def clean(el):
        out = etree.Element("{%s}%s" % (NS, etree.QName(el).localname), nsmap={None: NS})
        for k, v in el.attrib.items():
            if k in GEOMETRY:
                out.set(k, v)
        style = dict(p.split(":", 1) for p in el.get("style", "").replace(" ", "").split(";") if ":" in p)
        for k in ("fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "fill-rule", "display"):
            v = style.get(k, el.get(k))
            if v is not None:
                out.set(k, v if v == "none" or k not in ("fill", "stroke") else "#000000")
        out.extend(clean(c) for c in el if isinstance(c.tag, str) and etree.QName(c).localname in SHAPES)
        return out

    top = clean(root)
    if "viewBox" not in top.attrib:
        top.set("viewBox", "0 0 %g %g" % tuple(float(re.match(r"[\d.]+", root.get(k, "16"))[0]) for k in ("width", "height")))
    pico = SVG.fromstring(etree.tostring(top).decode()).topicosvg()
    box = pico.view_box()
    k = 24 / max(box.w, box.h)
    t = Transform(k, 0, 0, k, -box.x * k, -box.y * k)
    return " ".join(s.as_path().d for s in pico.shapes()), t if name[0] != "~" else Transform(-1, 0, 0, 1, 24, 0).transform(t)


def main():
    theme = Path(sys.argv[1])
    paths, d24 = {}, {}
    for key, src in NAMES.items():
        d, t = load(theme, src)
        paths[key] = (d, t)
        pen = SVGPathPen(None, ntos=lambda v: f"{v:.2f}".rstrip("0").rstrip(".") or "0")
        parse_path(d, TransformPen(pen, t))
        d24[key] = pen.getCommands()
    # Elle çizilmiş yollar zaten 24'lük ızgarada: dönüşüm birim, yol olduğu gibi yazılır (yazı tipi glifi paths'ten üretilir).
    for key, d in CUSTOM.items():
        paths[key] = (d, Transform(1, 0, 0, 1, 0, 0))
        d24[key] = d

    out = ROOT / "frontend/source/class/ankamon/ui/IconSet.js"
    body = ",\n".join(f'      {k}: "{v}"' for k, v in d24.items())
    out.write_text(f"""/*
 * SPDX-FileCopyrightText: 2026 Vince Liuice <https://github.com/vinceliuice/Fluent-icon-theme>
 * SPDX-License-Identifier: GPL-3.0-only
 */

/**
 * Arayüzün simge kümesi: Fluent-icon-theme (GPL-3.0), «symbolic» çizimleri 24×24 dolgu yollarına indirgenmiş.
 * ELLE DÜZENLENMEZ — scripts/ankamon-simge-seti.py üretir (ad → kaynak dosya eşlemesi orada).
 */
qx.Class.define("ankamon.ui.IconSet", {{
  type: "static",

  statics: {{
    PATHS: {{
{body}
    }},

    /** @return {{String}} satır içi SVG; rengi bulunduğu yazıdan (currentColor) alır. Bilinmeyen ad boş simge verir. */
    svg(name, size = 24, style = "display:block;margin:0 auto") {{
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${{size}}" height="${{size}}" viewBox="0 0 24 24" fill="currentColor" ` +
        `aria-hidden="true" style="pointer-events:none;${{style}}"><path fill-rule="nonzero" d="${{this.PATHS[name] || ""}}"/></svg>`;
    }}
  }}
}});
""")

    # Ekran izleyicisi (docker/rootfs/screen): qooxdoo dışı sayfa, aynı çizimler sabit olarak yazılır.
    svg = lambda key, size="": (f"<svg viewBox='0 0 24 24'{size} fill='currentColor' aria-hidden='true'><path d='{d24[key]}'/></svg>")
    px = " width='18' height='18'"
    lines = [f'const {const} = "{svg(key, px)}";' for const, key in SCREEN.items()]
    lines += ["const NET_ICON = {"] + [f'  {k}: "{svg(v)}",' for k, v in {"wifi": "wifi", "ethernet": "wired", "other": "network"}.items()] + ["};"]
    lines += [f'const USB_ICON = "{svg("usb")}";']
    # Mikrofon ve kamera (kullanıcı isteği 2026-12-21): alt barda USB'nin sağında, yalnız bağlıyken.
    lines += [f'const MIC_ICON = "{svg("microphone")}";', f'const CAM_ICON = "{svg("webcam")}";']
    # Alt bar göstergeleri metin etiketi yerine simgeyle (kullanıcı isteği 2026-12-22; etiket ipucunda).
    lines += ["const STAT_ICON = {"] + [f'  {k}: "{svg(v)}",' for k, v in {"cpu": "cpu", "mem": "memory", "disk": "disk", "fan": "fan",
                                                                         "battery": "battery", "plug": "plug"}.items()] + ["};"]
    page = ROOT / "docker/rootfs/screen/index.html"
    text, n = re.subn(r"(// <simge-seti>[^\n]*\n).*?(// </simge-seti>)", lambda m: m[1] + "\n".join(lines) + "\n" + m[2], page.read_text(), flags=re.S)
    assert n == 1, "screen/index.html simge bloğu bulunamadı"
    page.write_text(text)

    # Yazı tipi: simge, büyük harf yüksekliğine ortalanır; ilerleme genişliği simge + küçük boşluk.
    glyphs, metrics, cmap, order = {}, {}, {}, [".notdef", "space"]
    empty = TTGlyphPen(None).glyph()
    glyphs[".notdef"] = glyphs["space"] = empty
    metrics[".notdef"] = metrics["space"] = (300, 0)
    for chars, (key, scale) in CHARS.items():
        g = f"{key}_{int(scale * 100)}"
        if g not in glyphs:
            d, t = paths[key]
            s = UPM * scale / 24
            pen = TTGlyphPen(None)
            # y aşağı → yukarı; merkez taban çizgisinin 360 birim üstünde (yazının görsel ortası)
            m = Transform(s, 0, 0, -s, 30, 360 + UPM * scale / 2).transform(t)
            parse_path(d, TransformPen(Cu2QuPen(pen, 1.0, reverse_direction=False), m))
            glyphs[g] = pen.glyph()
            metrics[g] = (round(UPM * scale) + 60, 0)
            order.append(g)
        for c in chars:
            cmap[ord(c)] = g
    fb = FontBuilder(UPM, isTTF=True)
    fb.setupGlyphOrder(order)
    fb.setupCharacterMap(cmap)
    fb.setupGlyf(glyphs)
    fb.setupHorizontalMetrics({g: (w, fb.font["glyf"][g].xMin if hasattr(fb.font["glyf"][g], "xMin") else 0) for g, (w, _) in metrics.items()})
    fb.setupHorizontalHeader(ascent=900, descent=-200)
    fb.setupNameTable({"familyName": "Ankamon Simge", "styleName": "Regular", "copyright": "Fluent-icon-theme, Vince Liuice — GPL-3.0",
                       "licenseDescription": "GPL-3.0-only"})
    fb.setupOS2(sTypoAscender=900, sTypoDescender=-200, usWinAscent=900, usWinDescent=200, fsType=0)
    fb.setupPost()
    fb.font.flavor = "woff2"
    font = ROOT / "frontend/source/resource/ankamon/simge/ankamon-simge.woff2"
    font.parent.mkdir(parents=True, exist_ok=True)
    fb.save(font)
    print(len(d24), "simge,", len(cmap), "karakter,", font.stat().st_size, "bayt")
    print("CHARS", "".join(chr(c) for c in sorted(cmap)))


main()
