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

"""Geri dönüşün canlı durumu ve evre günlüğü.

PUBLIC_FILE'ı nginx /restore-status'tan oturumsuz verir (iş sürerken PHP ve veritabanı durur); kişisel veri ve dosya yolu içermez, iş bittikten
PUBLIC_FOR sonra silinir. Ham hata iletisi (ayrinti) yalnız JOURNAL'dadır. JOURNAL diskte
kalır: elektrik kesilirse açılışta (dbinit) buna bakılıp yarım iş geri alınır, bitince son sonucun kaydıdır.
Evreler: hazirlik (canlıya dokunulmadı) → takas (ad/dizin değişiyor) → acilis (yeni veriyle açılıyor) → bitti | vazgecildi | hata | geri-alindi | geri-alinamadi
"""

from __future__ import annotations

import os
import time

from . import (CANCEL_FILE, JOURNAL, PUBLIC_FILE, Cancelled, container_id, process_start, read_json, write_json)

ACTIVE = ("hazirlik", "takas", "acilis")
PUBLIC_FOR = 1800   # biten işin sonucu oturumsuz bu kadar okunur (sn); giriş ekranının açıklaması da bu süre görünür (RestoreProgress.loginNotice)
PUBLIC_KEYS = ("id", "damga", "kapsam", "baslik", "evre", "adimlar", "ileti", "vazgecilebilir", "basladi", "bitti", "sonuc", "guncel")

STEPS_ALL = (("denetle", "Yedek denetleniyor"), ("guvenlik", "Şu anki durum yedekleniyor"), ("hazirla", "Yedekteki veriler hazırlanıyor"),
             ("yerlestir", "Veriler yerine konuyor"), ("ac", "Ankamon yeniden açılıyor"))
STEPS_EXT = STEPS_ALL[:4]


class Progress:
    def __init__(self, data: dict):
        self.data = data

    @classmethod
    def begin(cls, req: dict, title: str) -> Progress:
        if os.path.exists(CANCEL_FILE):
            os.remove(CANCEL_FILE)
        steps = STEPS_ALL if req["kapsam"] == "hepsi" else STEPS_EXT
        p = cls({
            "id": req["id"], "damga": req["damga"], "kaynak": req["kaynak"], "kapsam": req["kapsam"], "baslik": title, "kim": str(req.get("kim") or ""),
            "evre": "hazirlik", "adimlar": [{"ad": k, "metin": t, "durum": "bekliyor", "ayrinti": ""} for k, t in steps],
            "ileti": "", "vazgecilebilir": True, "basladi": int(time.time()), "bitti": None, "sonuc": {},
            "motor": {"pid": os.getpid(), "baslangic": process_start(os.getpid()), "konteyner": container_id()},
            "programlar": [], "dizinler": [], "anahtar": False,
            "takas": False,   # veritabanı adları değişmeye başladı mı: geri alma yalnız o zaman <ad>_onceki'yi yerine koyar
            "sakla": False,   # şu anki durum yedeklenemeden dönülüyor: önceki veriler silinmez, saklanır
        })
        p.save()
        return p

    def save(self) -> None:
        self.data["guncel"] = int(time.time())
        write_json(JOURNAL, self.data)
        publish(self.data)

    def step(self, name: str, state: str = "suruyor", detail: str = "") -> None:
        for s in self.data["adimlar"]:
            if s["ad"] == name:
                s["durum"] = state
                if detail:
                    s["ayrinti"] = detail
        self.save()

    def phase(self, name: str, message: str = "", detail: str = "", **result) -> None:
        self.data["evre"] = name
        self.data["ayrinti"] = detail[:500]
        self.data["ileti"] = message or self.data["ileti"]
        self.data["vazgecilebilir"] = name == "hazirlik"
        self.data["sonuc"] |= result
        if name not in ACTIVE:
            self.data["bitti"] = int(time.time())
            for s in self.data["adimlar"]:
                if s["durum"] == "suruyor":
                    s["durum"] = "tamam" if name == "bitti" else "hata"
        self.save()

    def check_cancel(self) -> None:
        if self.data["evre"] == "hazirlik" and os.path.exists(CANCEL_FILE):
            raise Cancelled


def publish(data: dict) -> None:
    if data.get("id"):
        write_json(PUBLIC_FILE, {k: data.get(k) for k in PUBLIC_KEYS}, 0o644)


def expire() -> None:
    """Biten işin durumu bir süre sonra oturumsuz okunamaz. Ankamon açılamadıysa kalır: başka yerde görülemez."""
    data = journal()
    done = data.get("bitti") or 0
    if not active(data) and data.get("evre") != "geri-alinamadi" and not 0 <= time.time() - done < PUBLIC_FOR and os.path.exists(PUBLIC_FILE):
        os.remove(PUBLIC_FILE)


def journal() -> dict:
    return read_json(JOURNAL)


def active(data: dict | None = None) -> bool:
    return (data if data is not None else journal()).get("evre") in ACTIVE


def unresolved(data: dict) -> bool:
    """Önceki duruma dönülemedi: gerçek veriler hâlâ yan adlarda. Açılışta yeniden denenir, o bitmeden yenisi başlamaz."""
    return data.get("evre") == "geri-alinamadi"


def engine_alive(data: dict) -> bool:
    m = data.get("motor") or {}
    return m.get("konteyner") == container_id() and bool(m.get("baslangic")) and process_start(int(m.get("pid") or 0)) == m["baslangic"]
