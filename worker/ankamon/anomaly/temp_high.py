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

"""Anomali: disk sıcaklığı olağanın üzerinde (disk_temp_high).

Disk: cihazın kendi son BASE_DAYS günlük ortalamasının %30 üzeri; en az BASE_MIN_HOURS saatlik geçmiş gerekir. SMART
mutlak değer verir; grup kıyası bu ölçümde 30 günde 14 olan kaydı 120'ye çıkarıyordu (2026-12-09).

İşlemci için eski «İşlemci sıcaklığı yüksek» (cpu_temp_high: grubun ortalamasının %25 üzeri) kaldırıldı; yerine
yük altındaki ısınmayı aynı işlemci modeliyle karşılaştıran «İşlemci soğutması yetersiz» geldi (bkz. cpu_cooling.py,
2026-12-14).

Yeni veri tutulmaz: ortalama zaten sürekli hesaplanan metrics_1h (5 yıl), izleme metrics_5m (180 gün) özetlerinden
okunur. Diske yalnız bulunan anomali kaydı yazılır.

Anomali: 5 dakikalık ortalama eşiği THRESHOLD kadar kesintisiz aşıyor (kısa yük tepeleri normaldir).
GAP'ten uzun ölçüm boşluğu (cihaz kapalı) aralığı bitirir.
"""

import datetime
from types import SimpleNamespace

OWN_RATIO = 1.3      # disk: cihazın kendi ortalamasının %30 üzeri
THRESHOLD = datetime.timedelta(minutes=15)
GAP = datetime.timedelta(minutes=15)
WINDOW = datetime.timedelta(hours=1)
BASE_DAYS = 30
BASE_WINDOW = datetime.timedelta(days=BASE_DAYS)
BASE_MIN_HOURS = 24
BUCKET = datetime.timedelta(minutes=5)

_DISK_TAGS = """t.name IN ('smartmon_temperature_celsius_raw_value', 'smartmon_airflow_temperature_cel_raw_value',
                           'nvme_temperature_celsius')"""
# Bağlı olmayan sensörün 0'ı, SMART'ın paketli ham değeri: fiziksel olmayan ölçümler sayılmaz.
_VALID = "{a}.value > 0 AND {a}.value <= 120"

# Cihaz başına saatlik ölçümlerin toplamı ve sayısı (bir saatte birden çok seri varsa — diskler — en sıcağı).
_HOURLY = """
SELECT device_id, sum(v) AS total, count(*) AS hours FROM (
    SELECT t.device_id, h.time, max(h.value) AS v
    FROM metrics_1h h JOIN metrics_tag t USING (tag_id)
    WHERE {tags} AND t.device_id = ANY(%(devices)s) AND h.time >= %(from)s AND {valid}
    GROUP BY t.device_id, h.time
) per_hour GROUP BY device_id
"""

_SAMPLES = """
WITH s AS (
    SELECT t.device_id, m.time, max(m.value) AS v
    FROM metrics_5m m JOIN metrics_tag t USING (tag_id)
    WHERE {tags} AND t.device_id = ANY(%(devices)s) AND m.time >= %(since)s AND {valid}
    GROUP BY t.device_id, m.time
)
SELECT device_id, time, v FROM s ORDER BY device_id, time
"""

_DEVICES = """
SELECT id::text AS device_id, id, lower(COALESCE(NULLIF(hostname, ''), host(ip))) AS host,
       COALESCE(NULLIF(label, ''), hostname, host(ip)) AS name
FROM devices
"""

_KNOWN = """
SELECT host, started_at, ended_at, detail FROM anomalies
WHERE kind = %s AND (ended_at IS NULL OR ended_at >= %s)
ORDER BY started_at
"""


def _tr(value: float, digits: int = 1) -> str:
    return f"{value:.{digits}f}".replace(".", ",")


def _now(conn) -> datetime.datetime:
    return conn.execute("SELECT now() AS now").fetchone()["now"]


def _own_references(conn, tags: str, device_ids: list[str]) -> dict:
    """Disk: device_id → cihazın kendi son BASE_DAYS günlük ortalaması (en az BASE_MIN_HOURS saatlik ölçüm)."""
    rows = conn.execute(_HOURLY.format(tags=tags, valid=_VALID.format(a="h")),
                        {"devices": device_ids, "from": _now(conn) - BASE_WINDOW}).fetchall()
    refs = {}
    for r in rows:
        if r["hours"] >= BASE_MIN_HOURS:
            avg = float(r["total"]) / r["hours"]
            refs[r["device_id"]] = {"average": avg, "ratio": OWN_RATIO, "phrase": f"ortalaması {_tr(avg)} °C",
                                    "detail": {}}
    return refs


def _text(peak: float, ref: dict, limit: float) -> str:
    return f"En yüksek {_tr(peak)} °C — {ref['phrase']}, eşik {_tr(limit)} °C"


def _islands(rows: list, limit: float) -> list[dict]:
    """Bir cihazın sıralı ölçümleri → limit üstünde kesintisiz aralıklar."""
    found, current, prev_time = [], None, None
    for r in rows:
        broken = prev_time is not None and r["time"] - prev_time > GAP
        if current and (broken or r["v"] <= limit):
            found.append(current)
            current = None
        if r["v"] > limit:
            if current:
                current["last_at"] = r["time"]
                current["peak"] = max(current["peak"], r["v"])
            else:
                current = {"started_at": r["time"], "last_at": r["time"], "peak": r["v"]}
        prev_time = r["time"]
    if current:
        found.append(current)
    return found


def _detect(conn, since, rule):
    now = _now(conn)
    devices = {r["device_id"]: r for r in conn.execute(_DEVICES).fetchall() if r["host"]}
    refs = rule.references(conn, list(devices))
    if not refs:
        return [], []
    samples: dict[str, list] = {}
    for r in conn.execute(_SAMPLES.format(tags=rule.TAGS, valid=_VALID.format(a="m")),
                          {"devices": list(refs), "since": since}).fetchall():
        samples.setdefault(r["device_id"], []).append(r)

    # Pencerenin başında kesilmiş aralık, kayıtlı anomalinin devamıdır: başlangıcı ve tepesi kayıttan korunur.
    known: dict[str, list] = {}
    for r in conn.execute(_KNOWN, (rule.KIND, since - GAP)).fetchall():
        known.setdefault(r["host"], []).append(r)

    found, scopes = [], []
    for device_id, rows in samples.items():
        device = devices[device_id]
        ref = refs[device_id]
        avg = ref["average"]
        limit = avg * ref["ratio"]
        scopes.append((device["host"], rows[0]["time"], rows[-1]["time"]))
        for iv in _islands(rows, limit):
            start, peak = iv["started_at"], iv["peak"]
            for r in known.get(device["host"], []):
                if r["started_at"] < start and (r["ended_at"] is None or r["ended_at"] >= start - GAP):
                    start = r["started_at"]
                    peak = max(peak, float((r["detail"] or {}).get("peak_c") or 0))
                    break
            ongoing = iv["last_at"] == rows[-1]["time"] and now - iv["last_at"] <= GAP
            end = now if ongoing else iv["last_at"] + BUCKET
            if end - start < THRESHOLD:
                continue
            found.append({"host": device["host"], "device_id": device["id"], "device_name": device["name"],
                          "started_at": start, "ended_at": None if ongoing else end,
                          "detail": {**ref["detail"], "peak_c": round(peak, 1), "average_c": round(avg, 1),
                                     "limit_c": round(limit, 1), "text": _text(peak, ref, limit)}})
    return found, scopes


def _evaluate(values: dict, ctx: dict, rule) -> dict:
    try:
        current = float(values.get("value", "")) / 1000
    except ValueError:
        current = None
    if current is None or current <= 0:
        return {"anomaly": None, "summary": f"{rule.NAME} sıcaklığı okunamadı", "detail": {}}
    device_id = str(ctx["device"]["device_id"])
    ref = rule.references(ctx["conn"], [device_id]).get(device_id)
    if ref is None:
        return {"anomaly": None, "summary": f"Şu an {_tr(current)} °C; {rule.MISSING}",
                "detail": {"current_c": round(current, 1)}}
    limit = ref["average"] * ref["ratio"]
    detail = {**ref["detail"], "current_c": round(current, 1), "average_c": round(ref["average"], 1),
              "limit_c": round(limit, 1)}
    summary = f"Şu an {_tr(current)} °C — {ref['phrase']}, eşik {_tr(limit)} °C"
    return {"anomaly": current > limit, "summary": summary, "detail": detail}


# Uykudaki diski uyandırmaz (-n standby). 194/190: SATA ham değeri 10. sütun; NVMe "Temperature: 35 Celsius".
_DISK_PROBE = r"""
best=
for d in /dev/sd? /dev/nvme?n1; do
  [ -b "$d" ] || continue
  v=$(smartctl -A -n standby "$d" 2>/dev/null | awk '$1=="194"||$1=="190"{print $10; exit} $1=="Temperature:"{print $2; exit}')
  case "$v" in ''|*[!0-9]*) continue;; esac
  [ -z "$best" ] || [ "$v" -gt "$best" ] && best=$v
done
[ -n "$best" ] && echo "value=${best}000"
"""


def _rule(kind: str, name: str, tags: str, probe: str, references, missing: str) -> SimpleNamespace:
    rule = SimpleNamespace(KIND=kind, WINDOW=WINDOW, PROBE=probe, NAME=name, TAGS=tags, MISSING=missing,
                           references=lambda conn, device_ids: references(conn, tags, device_ids))
    rule.detect = lambda conn, since: _detect(conn, since, rule)
    rule.evaluate = lambda values, ctx: _evaluate(values, ctx, rule)
    return rule


disk_rule = _rule("disk_temp_high", "Disk", _DISK_TAGS, _DISK_PROBE, _own_references,
                  f"karşılaştırma için en az {BASE_MIN_HOURS} saatlik ölçüm geçmişi gerekli")
