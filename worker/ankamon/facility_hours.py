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

"""Tesisin mesai saatleri (Sistem ▸ Ayarlar ▸ Kuruluş ▸ Mesai saatleri; kullanıcı isteği 2026-12-09).

Saklama: settings.organization.work_hours (backend Core\\FacilityWorkHours doğrular):
  null — tanımsız (mesai saatine bağlı işler, ör. Açık kalan cihaz anomalisi, çalışmaz)
  {"mode": "same",  "weekday": {"open": "08:00", "close": "17:00"}}                     — her gün aynı
  {"mode": "split", "weekday": {...}, "weekend": {"open": "09:00", "close": "13:00"} | null}  — hafta sonu ayrı / kapalı
Hafta içi = Pazartesi–Cuma, hafta sonu = Cumartesi–Pazar. Açılış kapanıştan önce olmalı (gece yarısını aşan mesai yok).

Zaman: konteynerin yerel saati (TZ, varsayılan Europe/Istanbul) — tz verilmezse sistemin yerel saat dilimi kullanılır;
sınamalar sabit bir tz verir.
"""

from __future__ import annotations

import datetime as dt

_WEEKEND = (5, 6)
# Geriye/ileriye en çok bu kadar gün bakılır: hafta içi her zaman açık olduğundan bir hafta yeter.
_SEARCH_DAYS = 8


def _minutes(text) -> int | None:
    """"08:30" → 510; geçersizse None."""
    parts = str(text or "").strip().split(":")
    if len(parts) != 2 or not all(p.isdigit() for p in parts):
        return None
    h, m = int(parts[0]), int(parts[1])
    return h * 60 + m if 0 <= h <= 23 and 0 <= m <= 59 else None


def _span(value) -> tuple[int, int] | None:
    if not isinstance(value, dict):
        return None
    opens, closes = _minutes(value.get("open")), _minutes(value.get("close"))
    return (opens, closes) if opens is not None and closes is not None and opens < closes else None


def parse_work_hours(value) -> dict | None:
    """organization.work_hours → {"same", "weekday": (açılış dk, kapanış dk), "weekend": (…) | None}; tanımsız/bozuksa None."""
    if not isinstance(value, dict):
        return None
    weekday = _span(value.get("weekday"))
    if weekday is None:
        return None
    if value.get("mode") == "same":
        return {"same": True, "weekday": weekday, "weekend": weekday}
    return {"same": False, "weekday": weekday, "weekend": _span(value.get("weekend"))}


def load_work_hours(conn) -> dict | None:
    row = conn.execute("SELECT value FROM settings WHERE key = 'organization'").fetchone()
    org = (row["value"] if row else None) or {}
    return parse_work_hours(org.get("work_hours") if isinstance(org, dict) else None)


def hours_on(cfg: dict, day: dt.date) -> tuple[int, int] | None:
    """O günün (açılış, kapanış) dakikası; tesis o gün kapalıysa None."""
    return cfg["weekend"] if day.weekday() in _WEEKEND else cfg["weekday"]


def _at(day: dt.date, minute: int, tz) -> dt.datetime:
    clock = dt.time(minute // 60, minute % 60)
    return dt.datetime.combine(day, clock, tzinfo=tz) if tz else dt.datetime.combine(day, clock).astimezone()


def _local(t: dt.datetime, tz) -> dt.datetime:
    return t.astimezone(tz) if tz else t.astimezone()


def is_open(cfg: dict, t: dt.datetime, tz=None) -> bool:
    local = _local(t, tz)
    span = hours_on(cfg, local.date())
    return bool(span) and span[0] <= local.hour * 60 + local.minute < span[1]


def off_hours_start(cfg: dict, t: dt.datetime, tz=None) -> dt.datetime | None:
    """t mesai dışındaysa içinde bulunduğu mesai dışı dönemin başı (t'den önceki son kapanış anı); mesai içindeyse None.
    Kapalı günler araya girerse dönem uzar: Cuma 17:00 kapanışından Pazartesi açılışına tek dönem."""
    if is_open(cfg, t, tz):
        return None
    day = _local(t, tz).date()
    for back in range(_SEARCH_DAYS):
        d = day - dt.timedelta(days=back)
        span = hours_on(cfg, d)
        if span:
            closes = _at(d, span[1], tz)
            if closes <= t:
                return closes
    return None


def next_opening(cfg: dict, t: dt.datetime, tz=None) -> dt.datetime | None:
    """t'den sonraki ilk açılış anı (mesai dışı dönemin sonu)."""
    day = _local(t, tz).date()
    for ahead in range(_SEARCH_DAYS):
        d = day + dt.timedelta(days=ahead)
        span = hours_on(cfg, d)
        if span:
            opens = _at(d, span[0], tz)
            if opens > t:
                return opens
    return None


def notify_day_start(cfg: dict, t: dt.datetime, tz=None) -> dt.datetime:
    """Bildirim sayacının «gün»ünün başı: gece yarısı DEĞİL, tesisin açılış saati. Açık günde o günün açılışı, kapalı günde
    hafta içi açılış saati. Böylece akşam kapanıştan ertesi sabah açılışa kadarki mesai dışı süre tek gün sayılır — gece
    yarısında sayaç sıfırlanıp gece bildirim gitmez; kapalı günlerde (hafta sonu) bildirim sabah açılış saatinde başlar."""
    def boundary(d: dt.date) -> dt.datetime:
        return _at(d, (hours_on(cfg, d) or cfg["weekday"])[0], tz)
    day = _local(t, tz).date()
    today = boundary(day)
    return today if today <= t else boundary(day - dt.timedelta(days=1))


def _clock(minute: int) -> str:
    return f"{minute // 60:02d}:{minute % 60:02d}"


def _span_text(span) -> str:
    return f"{_clock(span[0])}–{_clock(span[1])}" if span else "kapalı"


def describe_work_hours(cfg: dict | None) -> str:
    """"Her gün 08:00–17:00" / "Hafta içi 08:00–17:00 · Hafta sonu kapalı" (backend FacilityWorkHours::summary ile aynı)."""
    if not cfg:
        return "tanımlı değil"
    if cfg["same"]:
        return f"Her gün {_span_text(cfg['weekday'])}"
    return f"Hafta içi {_span_text(cfg['weekday'])} · Hafta sonu {_span_text(cfg['weekend'])}"
