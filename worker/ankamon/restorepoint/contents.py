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

"""Harici diske gönderilebilen dosyalar (kullanıcı isteği 2026-12-30: kayıt ve yedek üreten her çekirdek işlevi ve eklenti diski yedek yeri
olarak kullanabilsin).

Çekirdeğinkiler CORE'dadır. Eklenti /data/ext/<ad> altındaki dizinini ext/<ad>/backup.json'da bildirir, başka kod gerekmez:

  "copies": [{"key": "paketler", "title": "Demirbaş veri paketleri", "dir": "yedekler", "about": "…", "optional": false}]

optional: çok yer kaplayan ya da yeniden indirilebilen; kullanıcı seçmedikçe gönderilmez. Biçim: ext/README.md, denetim:
scripts/ankamon-yedek-bildirimi-denetimi.py.
"""

from __future__ import annotations

import os
import re
import time
from dataclasses import dataclass

from . import APP, BACKUPS, EXT_NAME, read_json

POINTS = "noktalar"      # yedek noktaları: ayrı yoldan gider (offsite.send_files), dönülebilir
SETTLED = 120            # sn — bundan yeni dosya hâlâ yazılıyor olabilir; sonraki gönderimde gider
KEY = re.compile(r"[a-z][a-z0-9_-]{0,40}")


@dataclass(frozen=True)
class Content:
    key: str                    # veritabanında ve diskte klasör adı
    title: str
    about: str
    path: str = ""
    names: str = r"(?!.*\.(?:tmp|part|partial)$).+"      # path'e göre yol (tam eşleşme)
    optional: bool = False
    ext: str = ""

    def files(self) -> dict[str, tuple[int, int]]:
        """Göreli yol → (boyut, değişme zamanı). Bağlantılar, gizli dosyalar ve yazılmakta olanlar girmez."""
        out: dict[str, tuple[int, int]] = {}
        wanted, until = re.compile(self.names), time.time() - SETTLED
        for root, dirs, names in os.walk(self.path):
            dirs[:] = [d for d in dirs if not d.startswith(".") and not os.path.islink(os.path.join(root, d))]
            for name in names:
                path = os.path.join(root, name)
                rel = os.path.relpath(path, self.path)
                if name.startswith(".") or any(c in rel for c in "\n\r") or os.path.islink(path) or not wanted.fullmatch(rel):
                    continue
                try:
                    st = os.stat(path)
                except OSError:
                    continue
                if st.st_mtime <= until:
                    out[rel] = (st.st_size, int(st.st_mtime))
        return out


CORE = (
    Content(POINTS, "Yedek noktaları", "Ankamon'un bütün verisi: ayarlar, kayıtlar, loglar, ölçümler ve dosyalar. Bu bilgisayar bozulursa bununla geri dönülür."),
    Content("yapilandirma", "Yapılandırma yedekleri", "Gün içinde alınan ara yedekler ve güncellemeden önce alınanlar.", BACKUPS,
            r"(?:config|grafana)-\d{8}-\d{6}\.dump|pre-update-[A-Za-z0-9-]+\.dump"),
    Content("ev-dizinleri", "Cihazlardan alınan ev dizinleri", "Akıllı tahta ve bilgisayarlardan «Yedekle» ile alınan yedekler.", "/data/home-backups",
            r"job-\d+/[^/]+\.tar\.gz"),
    Content("ekran-goruntuleri", "Ekran görüntüleri", "Cihazlardan alınan ekran görüntüleri.", "/data/screenshots", optional=True),
)


def declared(ext: str, title: str, data: dict) -> list[Content]:
    """backup.json'daki geçerli «copies» kayıtları. Dizin eklentinin kendi dizininden dışarı çıkamaz."""
    out = []
    for item in data.get("copies") or []:
        if not isinstance(item, dict):
            continue
        key, folder = str(item.get("key") or ""), str(item.get("dir") or "")
        if not KEY.fullmatch(key) or not re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9._-]*", folder):
            continue
        out.append(Content(f"{ext}.{key}", str(item.get("title") or title)[:80], str(item.get("about") or "")[:300], f"/data/ext/{ext}/{folder}",
                           optional=item.get("optional") is True, ext=ext))
    return out


def available() -> list[Content]:
    """Çekirdeğin ve kurulu eklentilerin gönderilebilen dosyaları."""
    out = list(CORE)
    base = APP + "/ext"
    for name in sorted(os.listdir(base) if os.path.isdir(base) else []):
        info = read_json(f"{base}/{name}/extension.json")
        if info and EXT_NAME.fullmatch(name):
            out += declared(name, str(info.get("title") or name), read_json(f"{base}/{name}/backup.json"))
    return out


def view() -> list[dict]:
    """Seçim penceresi için: her içeriğin şu anki boyutu ve dosya sayısı."""
    from . import points
    out = []
    for c in available():
        if c.key == POINTS:
            good = points.helper().son_saglam(BACKUPS)
            count, size = (1, sum(int(d["boyut"]) for d in good["dosyalar"])) if good else (0, 0)
        else:
            files = c.files()
            count, size = len(files), sum(s for s, _ in files.values())
        out.append({"anahtar": c.key, "ad": c.title, "aciklama": c.about, "istege_bagli": c.optional, "eklenti": c.ext, "adet": count, "boyut": size})
    return out
