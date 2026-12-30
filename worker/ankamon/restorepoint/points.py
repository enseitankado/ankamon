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

"""Yedek noktalarını okuma ve denetleme. Bildirim biçimi: docker/backup/yedek_noktasi.py."""

from __future__ import annotations

import glob
import hashlib
import importlib.util
import os
import re
import shutil
import time

from . import APP, BACKUPS, INBOX, OPENED, STAMP, RestoreError, read_json

PARTS = {"full": "dump", "grafana": "dump", "files": "tar.gz"}
KEY_PART = "anahtar"   # giriş anahtarının kurtarma kopyası; yalnız dışarı çıkan pakette ve kopyada
PART_NAME = re.compile(r"(?:nokta-{0}\.json|(?:full|grafana)-{0}\.dump|files-{0}\.tar\.gz|anahtar-{0}\.enc)".format(STAMP.pattern))
KEEP_OPENED_HOURS = 24


def helper(name: str = "yedek_noktasi"):
    """docker/backup/<ad>.py (imajda /opt/ankamon/backup) — yedeği alan ve saklayan kodla aynı okuma."""
    spec = importlib.util.spec_from_file_location(f"ankamon_{name}", f"{APP}/backup/{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def plan(conn) -> tuple[dict, str]:
    """Geçerli yedek planı ve kurumun çalışmadığı günler (docker/backup/policy.py plan, closed)."""
    rows = {r["key"]: r["value"] for r in conn.execute("SELECT key, value FROM settings WHERE key IN ('backup_policy', 'organization')").fetchall()}
    policy = helper("policy")
    p = policy.plan(rows.get("backup_policy"))
    return p, policy.closed(p, (rows.get("organization") or {}).get("work_hours"))


class Point:
    """Bir geri dönüş kaynağı: yerel nokta, başka yerden açılmış nokta ya da ara yedek (yalnız config dökümü)."""

    def __init__(self, source: str, stamp: str):
        if source not in ("yerel", "acilan", "ara") or not STAMP.fullmatch(stamp):
            raise RestoreError("Yedek seçimi geçersiz.")
        self.source, self.stamp = source, stamp
        self.dir = f"{OPENED}/{stamp}" if source == "acilan" else BACKUPS
        if source == "ara":
            self.manifest = {"damga": stamp, "dosyalar": []}
            if not os.path.isfile(self.path("config")):
                raise RestoreError("Bu yedek artık yok; listeyi yenileyin.")
        else:
            self.manifest = read_json(f"{self.dir}/nokta-{stamp}.json")
            if self.manifest.get("damga") != stamp or not isinstance(self.manifest.get("dosyalar"), list):
                raise RestoreError("Bu yedek artık yok; listeyi yenileyin.")

    def path(self, part: str) -> str:
        return f"{self.dir}/{part}-{self.stamp}.{PARTS.get(part, 'dump')}"

    @property
    def dump(self) -> str:
        return self.path("config" if self.source == "ara" else "full")

    def has(self, part: str) -> bool:
        return os.path.isfile(self.path(part))

    def key_copy(self) -> str | None:
        path = f"{self.dir}/{KEY_PART}-{self.stamp}.enc"
        return path if os.path.isfile(path) else None

    def verify(self, cancel=lambda: None) -> None:
        """Dosyalar bildirimdeki boyut ve sha256 ile aynı mı (denetim bildirimi yazılırken yapıldı; bozulma sonradan olabilir)."""
        if self.source == "ara":
            return
        if not (self.manifest.get("denetim") or {}).get("saglam"):
            raise RestoreError("Bu yedek alınırken denetimden geçmemiş; dönülemez.")
        names = {d.get("tur") for d in self.manifest["dosyalar"]}
        if not {"full", "grafana"} <= names:
            raise RestoreError("Yedeğin parçaları eksik; dönülemez.")
        for d in self.manifest["dosyalar"]:
            name = str(d.get("ad", ""))
            if not PART_NAME.fullmatch(name) or self.stamp not in name:
                raise RestoreError("Yedeğin bildirimi geçersiz.")
            path = os.path.join(self.dir, name)
            if not os.path.isfile(path) or os.path.getsize(path) != d.get("boyut") or sha256(path, cancel) != d.get("sha256"):
                raise RestoreError(f"Yedek dosyası eksik ya da bozuk: {name}")

    def unknown_migrations(self, names: list[str] | None = None) -> list[str]:
        """Kurulu kodun tanımadığı göçler: yedek daha yeni sürümden. Kurulu olmayan eklentininkiler sayılmaz (tabloları yine gelir)."""
        names = names if names is not None else (self.manifest.get("veritabani") or {}).get("gocler") or []
        known = {os.path.basename(p) for p in glob.glob(APP + "/db/migrations/*.sql")}
        out = []
        for name in map(str, names):
            m = re.fullmatch(r"ext:([^:/]+):([^/]+)", name)
            if m is None:
                missing = name not in known
            else:
                base = f"{APP}/ext/{m.group(1)}"
                missing = os.path.isdir(base) and not os.path.isfile(f"{base}/db/migrations/{m.group(2)}")
            if missing:
                out.append(name)
        return out

    def missing_extensions(self) -> list[str]:
        ext = (self.manifest.get("surumler") or {}).get("eklentiler") or {}
        return [str((v or {}).get("baslik") or k) for k, v in ext.items() if not os.path.isdir(f"{APP}/ext/{k}")]


def sha256(path: str, cancel=lambda: None) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while chunk := f.read(1 << 22):
            cancel()
            h.update(chunk)
    return h.hexdigest()


def opened() -> list[dict]:
    """Başka yerden getirilip denetlenmiş noktaların özeti, yeniden eskiye."""
    out = []
    for path in sorted(glob.glob(OPENED + "/*"), reverse=True):
        stamp = os.path.basename(path)
        if not STAMP.fullmatch(stamp):
            continue
        manifest = read_json(f"{path}/nokta-{stamp}.json")
        if manifest:
            out.append(summary(manifest) | {"yabanci": bool(read_json(path + "/kaynak.json").get("yabanci")),
                                            "anahtar": os.path.isfile(f"{path}/{KEY_PART}-{stamp}.enc")})
    return out


def summary(manifest: dict) -> dict:
    db, versions = manifest.get("veritabani") or {}, manifest.get("surumler") or {}
    return {
        "damga": manifest["damga"], "alindi": manifest.get("alindi", 0),
        "boyut": sum(int(d.get("boyut") or 0) for d in manifest.get("dosyalar", [])),
        "saglam": bool((manifest.get("denetim") or {}).get("saglam")), "satirlar": db.get("satirlar") or {},
        "surum": (versions.get("ankamon") or {}).get("version", ""), "kaynak": manifest.get("kaynak", "plan"),
        "eklentiler": [str((v or {}).get("baslik") or k) for k, v in (versions.get("eklentiler") or {}).items()],
    }


def clean_opened() -> None:
    """Açılmış noktalar ve yarım yüklemeler 24 saat sonra silinir (diskte ikinci kopya kalmasın)."""
    limit = time.time() - KEEP_OPENED_HOURS * 3600
    for path in glob.glob(OPENED + "/*") + glob.glob(OPENED + "/.*.kismi") + glob.glob(INBOX + "/*"):
        if os.path.getmtime(path) < limit:
            shutil.rmtree(path, ignore_errors=True) if os.path.isdir(path) else os.remove(path)
