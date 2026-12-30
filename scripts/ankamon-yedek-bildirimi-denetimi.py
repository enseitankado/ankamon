#!/usr/bin/env python3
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

"""Eklentilerin yedek bildirimi denetimi (kalıcı kural, kullanıcı isteği 2026-12-29): kullanıcı verisi tutan her eklenti Sistem ▸ Yedekler'e
bağlıdır. Eklenti neyi tuttuğunu ext/<ad>/backup.json ile bildirir; bu ekrandan verisi tek başına son yedek noktasına döndürülebilir.

  {"tables": ["…"],            geri getirilecek tablolar
   "dirs": ["…"],              /data/ext/<ad> altındaki dosya ya da dizin adları
   "settings": ["…"],          ext.<ad>. ile başlamayan ayar anahtarları (ötekiler kendiliğinden girer)
   "after": ["<eklenti>"],     bu eklentinin kayıtları şu eklentininkilere bağlı: o döndürülürken bu da birlikte döner
   "copies": [{"key", "title", "dir", "about", "optional"}]   Sistem ▸ Yedekler ▸ Harici disk'e gönderilebilen dizinler (restorepoint/contents.py)
   "skip": {"<tablo>": "neden", "dirs": "neden"}}   bilerek dışarıda bırakılanlar

Hata: backup.json yok · göçlerin kurduğu tablo bildirilmemiş · bildirilen tablo hiçbir göçte yok · çekirdek tablosu ya da iki eklentide birden
bildirilmiş tablo · eklentinin yazdığı ayar anahtarı ext.<ad>. ile başlamıyor ve settings'te yok · kod /data/ext/<ad>'a yazıyor ama ne dirs ne skip.dirs var. Yalnız kurulu eklentilere bakar; çekirdek depoda eklenti yoksa geçer.

Kullanım: python3 scripts/ankamon-yedek-bildirimi-denetimi.py [eklenti…]    (çıkış 1: hata var)
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
NAME = r"\"?(?:public\.)?\"?([A-Za-z_][A-Za-z0-9_]*)\"?"
CREATE = re.compile(r"CREATE\s+(?:UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?" + NAME, re.I)
DROP = re.compile(r"DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?" + NAME, re.I)
RENAME = re.compile(r"ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?" + NAME + r"\s+RENAME\s+TO\s+" + NAME, re.I)
CODE = {".py", ".php", ".sh"}


def tables(migrations: Path) -> set[str]:
    """Göçler sırayla uygulandığında kalan tablolar."""
    out: set[str] = set()
    for path in sorted(migrations.glob("*.sql")):
        text = re.sub(r"--[^\n]*", "", path.read_text(encoding="utf-8"))
        events = [(m.start(), "+", m.group(1)) for m in CREATE.finditer(text)] + [(m.start(), "-", m.group(1)) for m in DROP.finditer(text)]
        events += [(m.start(), "-", m.group(1)) for m in RENAME.finditer(text)] + [(m.start() + 1, "+", m.group(2)) for m in RENAME.finditer(text)]
        for _, sign, name in sorted(events):
            out.add(name.lower()) if sign == "+" else out.discard(name.lower())
    return out


def foreign_settings(ext: Path) -> set[str]:
    """Eklentinin sabit adla YAZDIĞI, ext.<ad>. ile başlamayan ayarlar: tek başına geri dönerken bildirilmezse unutulur."""
    out = set()
    for path in ext.rglob("*.php"):
        if not {"tests", ".git"} & set(path.relative_to(ext).parts):
            out |= set(re.findall(r"Settings::set\(\s*'([a-z][a-z0-9_.]*)'\s*,", path.read_text(encoding="utf-8", errors="replace")))
    return {k for k in out if not k.startswith(f"ext.{ext.name}.")}


def writes_files(ext: Path) -> bool:
    needle = f"/data/ext/{ext.name}"
    dynamic = "'/data/ext/' . static::EKLENTI"   # demirbas/arizaservis ortak taban sınıfı
    for path in ext.rglob("*"):
        if path.suffix in CODE and path.is_file() and not {"tests", ".git", "node_modules"} & set(path.relative_to(ext).parts):
            text = path.read_text(encoding="utf-8", errors="replace")
            if needle in text or dynamic in text:
                return True
    return False


def main(only: list[str]) -> int:
    errors: list[str] = []
    core = tables(ROOT / "db/migrations")
    exts = [p.parent for p in sorted((ROOT / "ext").glob("*/extension.json"))]
    owned = {e.name: tables(e / "db/migrations") if (e / "db/migrations").is_dir() else set() for e in exts}
    created = set().union(*owned.values()) if owned else set()
    declared_by: dict[str, str] = {}
    for ext in exts:
        report = (lambda text, e=ext: errors.append(f"ext/{e.name}: {text}")) if not only or ext.name in only else (lambda text: None)
        path = ext / "backup.json"
        if not path.is_file():
            report("backup.json yok — verisi yoksa da {\"tables\": [], \"dirs\": []} yazılır")
            continue
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            declared, skip = [str(t) for t in data["tables"]], data.get("skip") or {}
            dirs, settings = [str(d) for d in data["dirs"]], [str(s) for s in data.get("settings") or []]
        except (ValueError, KeyError, TypeError) as e:
            report(f"backup.json okunamadı: {e!r}")
            continue
        for t in declared:
            if t in core:
                report(f"«{t}» çekirdek tablosu; eklenti bildiremez")
            elif t not in created:
                report(f"«{t}» hiçbir eklenti göçünde yok (adı mı değişti?)")
            if t in declared_by:
                report(f"«{t}» {declared_by[t]} eklentisinde de bildirilmiş")
            declared_by[t] = ext.name
        for t in sorted(owned[ext.name] - set(declared) - set(skip)):
            report(f"«{t}» tablosu bildirilmemiş: tables'a, bilerek dışarıdaysa nedeniyle skip'e yazın")
        for key, why in skip.items():
            if not str(why).strip():
                report(f"skip «{key}» nedensiz")
        for key in sorted(foreign_settings(ext) - set(settings)):
            report(f"«{key}» ayarı bildirilmemiş: settings'e yazın")
        for d in dirs:
            if not re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9._-]*", d):
                report(f"dirs «{d}»: /data/ext/{ext.name} altındaki tek bir ad olmalı")
        for c in data.get("copies") or []:
            if not isinstance(c, dict) or not re.fullmatch(r"[a-z][a-z0-9_-]{0,40}", str(c.get("key") or "")) or not str(c.get("title") or "").strip() \
                    or not str(c.get("about") or "").strip() or not re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9._-]*", str(c.get("dir") or "")):
                report(f"copies {c!r}: key (küçük harf), title, about ve /data/ext/{ext.name} altındaki tek bir dizin adı (dir) gerekli")
        if writes_files(ext) and not dirs and "dirs" not in skip:
            report(f"kod /data/ext/{ext.name} dizinini kullanıyor ama dirs boş; yedeklenmeyecekse nedenini skip.dirs'e yazın")
    for line in errors:
        print("HATA", line)
    print(f"yedek bildirimi: {len(exts)} eklenti, {len(declared_by)} tablo, {len(errors)} hata")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
