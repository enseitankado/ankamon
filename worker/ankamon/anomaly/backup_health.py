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

"""Ankamon'un kendi yedekleri (kullanıcı isteği 2026-12-29): felaket anında yedeğin olmadığı o gün değil, önceden öğrenilsin.

  backup_failing       son tam yedek alınamadı/denetimden geçmedi ya da LATE süredir sağlam yedek yok (otomatik yedek kapalıysa sayılmaz)
  backup_copy_failing  başka yerdeki kopya COPY_LATE süredir gönderilemiyor
Yedek her gün alınmıyorsa ikisi de plandaki en uzun ara kadar uzar (docker/backup/policy.py late_hours).

Kaynak: yedekleme hizmetinin durum dosyaları (docker/backup/backup.sh, restorepoint/overview.py). Kayıt cihaza değil sunucuya aittir
(host = "ankamon", device_id boş). Dosya yoksa ya da okunamazsa durum bilinmiyor sayılır: kayıt açılmaz, açık olan kapanmaz.
Metne kopya yerinin adresi yazılmaz: bildirim dış bir sunucudan geçebilir.
"""

from __future__ import annotations

import datetime
import json
import re
import types

EVERY = 300
HOST = "ankamon"
NAME = "Ankamon sunucusu"
LATE = datetime.timedelta(hours=48)
COPY_LATE = datetime.timedelta(days=3)
SILENT = datetime.timedelta(hours=3)      # hizmet durum dosyasını dakikalar içinde yeniler

SUMMARY = "/run/ankamon/backups.json"
STATUS = "/run/ankamon/backup-status.json"
OVERVIEW = "/run/ankamon/restore/overview.json"


def _read(path: str) -> dict | None:
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def _at(seconds) -> datetime.datetime | None:
    return datetime.datetime.fromtimestamp(int(seconds), datetime.timezone.utc) if seconds else None


def _good(summary: dict | None) -> dict | None:
    """En yeni sağlam yedek; saat yanlışken alınmış ileri tarihli olan yalnız başkası yoksa."""
    sound = [p for p in (summary or {}).get("noktalar") or [] if p.get("saglam")]
    return next((p for p in sound if not p.get("ileri")), sound[0] if sound else None)


def backup_problem(summary: dict | None, status: dict | None, enabled: bool, now: datetime.datetime, late: datetime.timedelta = LATE) -> str | None:
    """Sorunun metni; sorun yoksa "", bilinmiyorsa None."""
    if not enabled:
        return ""
    if summary is None:
        return None
    updated = _at(summary.get("updated"))
    if updated and now - updated > SILENT:
        return "yedekleme hizmeti çalışmıyor"
    good = _good(summary)
    taken = _at((good or {}).get("alindi"))
    last = f"son sağlam yedek {taken.astimezone():%d.%m.%Y %H:%M}" if taken else "hiç sağlam yedek yok"
    full = (status or {}).get("full") or {}
    tried = _at(full.get("at"))
    if tried and not full.get("ok") and (taken is None or tried > taken):
        # Programın ham iletisi (dosya yolu taşıyabilir) dış bildirim sunucusuna gitmez; ekranda Ayrıntılar'dadır.
        space = re.search(r"no space|disk full|yer (yok|kalmadı|yetersiz)", str(full.get("message") or ""), re.IGNORECASE)
        return f"{last}; " + ("diskte yer kalmadı" if space else "yedek dosyası yazılamadı")
    if taken and now - taken > late:
        return last
    return ""


def copy_problem(overview: dict | None, now: datetime.datetime, summary: dict | None = None, late: datetime.timedelta = COPY_LATE) -> str | None:
    """Gönderme günlerdir hata veriyor ya da (hata kaydı olmasa da) son kopya son sağlam yedeğin günlerce gerisinde."""
    if overview is None:
        return None
    copy = overview.get("kopya") or {}
    first, sent = _at(copy.get("ilk_hata")), _at(copy.get("son_zaman"))
    if not overview.get("hedef"):
        return ""
    good = _at((_good(summary) or {}).get("alindi"))
    if not (copy.get("hata") and first) and sent and good and good - sent > max(late, COPY_LATE):
        first = sent
    elif not copy.get("hata") or not first or now - first < COPY_LATE:
        return ""
    return f"{(now - first).days} gündür gönderilemiyor; " + (f"son kopya {sent.astimezone():%d.%m.%Y %H:%M}" if sent else "hiç kopya yok")


def _plan(conn) -> tuple[bool, datetime.timedelta]:
    """(otomatik yedek açık mı, bu kadar süredir yedek yoksa sorun var)"""
    from ..restorepoint import points
    plan, _ = points.plan(conn)
    return plan["full"]["enabled"], datetime.timedelta(hours=points.helper("policy").late_hours(plan))


def _state(conn, kind: str, problem: str | None, now: datetime.datetime):
    """Süren kaydı sürdürür, düzelince kapatır. Sorun sürdükçe başlangıç değişmez: bildirim bir kez gider."""
    row = conn.execute("SELECT started_at FROM anomalies WHERE kind = %s AND host = %s AND ended_at IS NULL ORDER BY started_at LIMIT 1",
                       (kind, HOST)).fetchone()
    if problem is None or (not problem and not row):
        return [], []
    found = {"host": HOST, "device_id": None, "device_name": NAME, "started_at": row["started_at"] if row else now,
             "ended_at": None if problem else now, "detail": {"text": problem or "düzeldi"}}
    return [found], []


def _now(conn) -> datetime.datetime:
    return conn.execute("SELECT now() AS now").fetchone()["now"]


def _backup(conn, since):
    now = _now(conn)
    enabled, late = _plan(conn)
    return _state(conn, "backup_failing", backup_problem(_read(SUMMARY), _read(STATUS), enabled, now, late), now)


def _copy(conn, since):
    now = _now(conn)
    return _state(conn, "backup_copy_failing", copy_problem(_read(OVERVIEW), now, _read(SUMMARY), _plan(conn)[1]), now)


RULES = [types.SimpleNamespace(KIND="backup_failing", EVERY=EVERY, detect=_backup),
         types.SimpleNamespace(KIND="backup_copy_failing", EVERY=EVERY, detect=_copy)]
