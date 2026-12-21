#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later
"""İstemci bileşen kataloglarının sürüm denetimi (kullanıcı isteği 2026-12-21: «istemciye kurulan her parçanın sürümü kolayca ve
hızlıca tespit edilebilsin; kurulum betiği iyileştirildiyse eski olduğu hızlıca teyit edilebilsin»).

Katalog: çekirdekte platforms/client-components.json, eklentide kökteki client-components.json. Her bileşen, istemciye kurulum yapan
kaynak dosyalarını ("files"), sürümünü ("version", tam sayı), tarihini ("date") ve bu dosyaların ortak özetini ("sha256") taşır.
Özet, sürümü artırmayı unutmamanın güvencesidir: dosya değişip sürüm artmazsa denetim düşer (worker/tests/test_client_components.py).

    python3 scripts/ankamon-bilesen.py              # bütün katalogları denetler (çekirdek + ext/*), değişeni listeler
    python3 scripts/ankamon-bilesen.py --guncelle   # dosyası değişen bileşenin sürümünü 1 artırır, tarihi bugüne, özeti yeniler
    python3 scripts/ankamon-bilesen.py --guncelle ext/windows/client-components.json

Katalogdaki "kok" alanı dosya yollarının köküdür (katalog dosyasına göre; çekirdekte "..", eklentide ".").
"""

from __future__ import annotations

import datetime
import glob
import hashlib
import json
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def catalogs() -> list[str]:
    found = [os.path.join(REPO, "platforms", "client-components.json")]
    found += sorted(glob.glob(os.path.join(REPO, "ext", "*", "client-components.json")))
    return [p for p in found if os.path.isfile(p)]


def files_sha256(root: str, files: list[str]) -> str:
    """Kaynak dosyaların ortak özeti: göreli yol ve içerik, yola göre sıralı. Eksik dosya hata verir."""
    h = hashlib.sha256()
    for rel in sorted(files):
        with open(os.path.join(root, rel), "rb") as fh:
            body = fh.read().replace(b"\r\n", b"\n")
        h.update(rel.encode() + b"\0" + body + b"\0")
    return h.hexdigest()


def check(path: str, update: bool = False, today: str | None = None) -> list[str]:
    """Kataloğu denetler; update ise değişen bileşeni artırıp dosyayı yazar. Döner: değişen (ya da artırılan) bileşenlerin satırları."""
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    root = os.path.normpath(os.path.join(os.path.dirname(path), data.get("kok", ".")))
    today = today or datetime.date.today().isoformat()
    out = []
    for c in data.get("components", []):
        sha = files_sha256(root, c.get("files") or [])
        if sha == c.get("sha256"):
            continue
        name = f"{c['platform']}/{c['id']}"
        if update:
            c["version"] = int(c.get("version") or 0) + (1 if c.get("sha256") else 0) or 1
            c["date"] = today
            c["sha256"] = sha
            out.append(f"{name}: sürüm {c['version']} ({today})")
        else:
            out.append(f"{name}: kaynak dosyası değişti, sürüm {c.get('version')} artırılmadı")
    if update and out:
        with open(path + ".tmp", "w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=2)
            fh.write("\n")
        os.replace(path + ".tmp", path)
    return out


def main(argv: list[str]) -> int:
    update = "--guncelle" in argv
    paths = [a for a in argv if not a.startswith("--")] or catalogs()
    bad = 0
    for p in paths:
        for line in check(p, update):
            print(f"{os.path.relpath(p, REPO)}: {line}")
            bad += 0 if update else 1
    if bad:
        print("Sürümü artırmak için: python3 scripts/ankamon-bilesen.py --guncelle", file=sys.stderr)
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
