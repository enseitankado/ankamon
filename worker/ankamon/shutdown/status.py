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

"""Kapatmanın durum dosyaları: status.json (tam, PHP okur) ve public.json (kişisel veri yok, nginx oturumsuz verir)."""

from __future__ import annotations

import grp
import json
import os
import time

from . import PUBLIC_FILE, STATE_DIR, STATUS_FILE, boot_id

# Adım durumları: pending | running | done | skipped | failed | warn (bitti ama uyarıyla).
PUBLIC_KEYS = ("id", "phase", "cancellable", "started_at", "countdown_ends_at", "finished_at", "steps", "current",
               "message", "warnings", "power", "updated")


def _write(path: str, data: dict, mode: int, group: int | None) -> None:
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)
    os.chmod(tmp, mode)
    if group is not None:
        os.chown(tmp, 0, group)
    os.replace(tmp, path)


def read() -> dict | None:
    """Bu açılışın durumu (yoksa ya da eski açılıştansa None)."""
    try:
        with open(STATUS_FILE, encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) and data.get("boot_id") == boot_id() else None


class Status:
    """Bir kapatmanın canlı durumu; her değişiklik iki dosyaya birden yazılır."""

    def __init__(self, req: dict, steps: list[tuple[str, str]], power_available: bool):
        now = time.time()
        self.data = {
            "id": req["id"],
            "boot_id": boot_id(),
            "phase": "countdown",
            "cancellable": True,
            "started_at": now,
            "countdown_ends_at": None,
            "finished_at": None,
            "by": req.get("by") or {},
            "session": req.get("session") or "",
            "reason": req.get("reason") or "",
            "options": req.get("options") or {},
            "steps": [{"key": k, "label": label, "state": "pending", "detail": ""} for k, label in steps],
            "current": None,
            "message": "Kapatma başlıyor…",
            "warnings": [],
            "power": {"available": power_available, "requested": False, "result": ""},
            "stopped": [],
            "updated": now,
        }
        self.__prepare()

    @classmethod
    def from_data(cls, data: dict) -> Status:
        """Dosyadan okunmuş durumu sürdürmek için (bkz. __main__.recover)."""
        st = cls.__new__(cls)
        st.data = data
        st.__prepare()
        return st

    def __prepare(self) -> None:
        try:
            self.__nobody = grp.getgrnam("nobody").gr_gid
        except KeyError:
            self.__nobody = None
        os.makedirs(STATE_DIR, exist_ok=True)
        os.chmod(STATE_DIR, 0o755)

    def save(self) -> None:
        self.data["updated"] = time.time()
        _write(STATUS_FILE, self.data, 0o640, self.__nobody)
        public = {k: self.data[k] for k in PUBLIC_KEYS}
        # Oturumsuz okunur: görev başlıkları (komutun ilk sözcükleri) gibi içerik taşıyan ayrıntı yerine public_detail yazılır.
        public["steps"] = [{**{k: v for k, v in s.items() if k != "public_detail"}, "detail": s.get("public_detail", s["detail"])}
                           for s in self.data["steps"]]
        _write(PUBLIC_FILE, public, 0o644, None)

    def has(self, key: str) -> bool:
        return any(s["key"] == key for s in self.data["steps"])

    def step(self, key: str, state: str, detail: str | None = None, public: str | None = None) -> None:
        for s in self.data["steps"]:
            if s["key"] == key:
                s["state"] = state
                if detail is not None:
                    s["detail"] = detail
                    s.pop("public_detail", None)
                    if public is not None:
                        s["public_detail"] = public
        if state == "running":
            self.data["current"] = key
        self.save()

    def detail(self, key: str, detail: str, public: str | None = None) -> None:
        self.step(key, next(s["state"] for s in self.data["steps"] if s["key"] == key), detail, public)

    def phase(self, phase: str, message: str | None = None, cancellable: bool | None = None) -> None:
        self.data["phase"] = phase
        if message is not None:
            self.data["message"] = message
        if cancellable is not None:
            self.data["cancellable"] = cancellable
        if phase in ("poweroff", "done", "failed", "cancelled"):
            self.data["finished_at"] = time.time()
            self.data["cancellable"] = False
        self.save()

    def warn(self, text: str) -> None:
        self.data["warnings"].append(text)
        self.save()
