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

"""Yedekleme planı (settings.backup_policy — Sistem ▸ Yedekler ▸ Ayarlar): eksik ve geçersiz alanları varsayılanla tamamlar, backup.sh için kabuk
değişkenlerine çevirir. AYNI varsayılan ve sınırlar backend Core\\BackupPolicy'de de vardır; biri değişirse öteki de.

Saklama her türde GÜNDÜR ve varsayılanı 3'tür (kullanıcı isteği 2026-12-30). Kurumun çalışmadığı günler sayıya girmez: hafta sonu (Ayarlar ▸ Kuruluş ▸
Çalışma saatleri'nde açık değilse), resmî tatiller ve elle girilen tatiller. Kapalı günler `kapali` metniyle taşınır: virgülle ayrılmış
hafta günü (1=Pzt … 7=Paz), AA-GG ya da YYYY-AA-GG:YYYY-AA-GG; boşsa her gün sayılır. Metni yedek_noktasi.py okur.

Girdi (stdin): {"plan": settings.backup_policy, "saatler": organization.work_hours}. Çıktı: `eval` edilecek KEY='değer' satırları.
"""
import datetime
import json
import os
import re
import sys

GUN = 3   # varsayılan saklama
# 1 Ocak, 23 Nisan, 1 Mayıs, 19 Mayıs, 15 Temmuz, 30 Ağustos, 29 Ekim. Dinî bayramlar ve okul tatilleri her yıl değişir: elle girilir.
RESMI_TATILLER = ("01-01", "04-23", "05-01", "05-19", "07-15", "08-30", "10-29")
EN_COK_TATIL = 60
EV_EN_COK = 90   # gün: ev dizini yedekleri uzun tatilde de bundan fazla kalmaz


def env_int(name, default):
    try:
        return int(os.environ.get(name, default))
    except ValueError:
        return default


def clock(value, default):
    return value if isinstance(value, str) and re.fullmatch(r"([01][0-9]|2[0-3]):[0-5][0-9]", value) else default


def number(value, default, lo, hi):
    return value if isinstance(value, int) and not isinstance(value, bool) and lo <= value <= hi else default


def week(value):
    """Yedek günleri (1=Pzt … 7=Paz); boş ya da bozuksa her gün."""
    ok = isinstance(value, list) and value and all(isinstance(g, int) and not isinstance(g, bool) and 1 <= g <= 7 for g in value)
    return sorted(set(value)) if ok else [1, 2, 3, 4, 5, 6, 7]


def date(value):
    try:
        return datetime.date.fromisoformat(value) if isinstance(value, str) and len(value) == 10 else None
    except ValueError:
        return None


def holidays(value):
    """Elle girilen tatiller: [{"from", "to", "name"}] → geçerli (ilk gün, son gün) çiftleri."""
    out = []
    for item in value if isinstance(value, list) else []:
        first, last = (date(item.get(k)) for k in ("from", "to")) if isinstance(item, dict) else (None, None)
        if first and last and first <= last:
            out.append((first, last))
    return out[:EN_COK_TATIL]


def plan(policy):
    policy = policy if isinstance(policy, dict) else {}
    part = lambda key: policy.get(key) if isinstance(policy.get(key), dict) else {}  # noqa: E731
    config, full, files, copy, home, off = (part(k) for k in ("config", "full", "files", "copy", "home", "off"))
    return {
        "config": {"enabled": config.get("enabled") is not False, "days": number(config.get("days"), GUN, 1, 365),
                   "every_hours": number(config.get("every_hours"), env_int("BACKUP_CONFIG_EVERY_HOURS", 6), 1, 168)},
        "full": {"enabled": full.get("enabled") is not False, "week": week(full.get("week")), "days": number(full.get("days"), GUN, 1, 365),
                 "at": clock(full.get("at"), clock(os.environ.get("BACKUP_FULL_AT"), "03:30"))},
        "files": {"enabled": files.get("enabled") is not False, "at": clock(files.get("at"), "04:00"), "days": number(files.get("days"), GUN, 1, 365)},
        "copy": {"days": number(copy.get("days"), GUN, 3, 365)},
        "home": {"days": number(home.get("days"), GUN, 1, 90)},
        "off": {"skip": off.get("skip") is not False, "dates": holidays(off.get("dates"))},
    }


def closed(p, hours):
    """Kurumun çalışmadığı günlerin metni (`kapali`). Çalışma saatleri girilmemişse hafta sonu kapalı sayılır: yanılırsa fazla yedek kalır, eksik değil."""
    if not p["off"]["skip"]:
        return ""
    hours = hours if isinstance(hours, dict) else {}
    weekend_open = hours.get("mode") == "same" or (hours.get("mode") == "split" and isinstance(hours.get("weekend"), dict))
    return ",".join([*([] if weekend_open else ["6", "7"]), *RESMI_TATILLER, *(f"{a}:{b}" for a, b in p["off"]["dates"])])


def late_hours(p):
    """Bu kadar saattir sağlam yedek yoksa «alınamıyor»: art arda iki plan kaçmıştır. Seçilmeyen günler yüzünden aralık uzarsa o da uzar."""
    days = p["full"]["week"]
    gap = max((b - a) for a, b in zip(days, [*days[1:], days[0] + 7], strict=True))
    return (gap + 1) * 24


def main():
    try:
        data = json.loads(sys.stdin.read() or "{}") or {}
    except ValueError:
        data = {}
    data = data if isinstance(data, dict) else {}
    p = plan(data.get("plan"))
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from yedek_noktasi import gun_penceresi
    kapali = closed(p, data.get("saatler"))
    out = {
        "CONFIG_ON": int(p["config"]["enabled"]), "CONFIG_EVERY": p["config"]["every_hours"], "CONFIG_DAYS": p["config"]["days"],
        "FULL_ON": int(p["full"]["enabled"]), "FULL_AT": p["full"]["at"], "FULL_DAYS": p["full"]["days"],
        "FULL_WEEK": "".join(map(str, p["full"]["week"])),
        "FILES_ON": int(p["files"]["enabled"]), "FILES_AT": p["files"]["at"], "FILES_DAYS": p["files"]["days"],
        "HOME_DAYS": p["home"]["days"], "HOME_KEEP_HOURS": 24 * gun_penceresi(p["home"]["days"], kapali, datetime.date.today(), EV_EN_COK),
        "KAPALI_GUNLER": kapali,
    }
    for key, value in out.items():
        print(f"{key}='{value}'")


if __name__ == "__main__":
    main()
