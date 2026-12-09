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

"""Anomali: işlemci / disk sıcaklığı olağanın üzerinde.

İşlemci (cpu_temp_high): cihazın 5 dakikalık ortalaması GRUBUNUN (Ağ ▸ Varlıklar'daki varlık grubu) diğer cihazlarının
sıcaklık ortalamasını %25 aşıyor (kullanıcı isteği 2026-12-09). Cihazın kendi ortalamasıyla kıyas bırakıldı: eski AMD
işlemcilerin sürücüsü (k10temp, aile 15h) gerçek değil göreli bir değer verir. Böyle bir tahtanın kendi ortalaması
anakart sensöründen ~11 °C düşük (28 °C) çıkıyor, 38 °C'lik olağan yük «yüksek» sayılıyordu.
  Grup ortalaması: gruptaki DİĞER cihazların son BASE_DAYS gündeki saatlik ölçümlerinin ortalaması (her saatte cihazın
  en sıcak serisi; bütün ölçümler tek havuzda — çok açık kalan cihaz daha çok sayılır). Diğer cihazların bu sürede
  BASE_MIN_HOURS saatten az ölçümü varsa (grup tatilde kapalı kaldı) ölçüm olan son BASE_DAYS takvim gününün
  ortalaması. Cihaz birden çok gruptaysa son BASE_DAYS günde ölçümü olan en çok diğer cihazı bulunan grup. Hiçbir
  gruba üye olmayan ya da grubunda ölçümü olan başka cihaz bulunmayan cihaz değerlendirilmez.

Disk (disk_temp_high): cihazın kendi son BASE_DAYS günlük ortalamasının %30 üzeri; en az BASE_MIN_HOURS saatlik geçmiş
gerekir. SMART mutlak değer verir; grup kıyası bu ölçümde 30 günde 14 olan kaydı 120'ye çıkarıyordu (2026-12-09).

Yeni veri tutulmaz: ortalamalar zaten sürekli hesaplanan metrics_1h (5 yıl), izleme metrics_5m (180 gün)
özetlerinden okunur. Diske yalnız bulunan anomali kaydı yazılır.

Anomali: 5 dakikalık ortalama eşiği THRESHOLD kadar kesintisiz aşıyor (kısa yük tepeleri normaldir).
GAP'ten uzun ölçüm boşluğu (cihaz kapalı) aralığı bitirir.
"""

import datetime
from types import SimpleNamespace

GROUP_RATIO = 1.25   # işlemci: grubun diğer cihazlarının ortalamasının %25 üzeri
OWN_RATIO = 1.3      # disk: cihazın kendi ortalamasının %30 üzeri
THRESHOLD = datetime.timedelta(minutes=15)
GAP = datetime.timedelta(minutes=15)
WINDOW = datetime.timedelta(hours=1)
BASE_DAYS = 30
BASE_WINDOW = datetime.timedelta(days=BASE_DAYS)
BASE_MIN_HOURS = 24
BUCKET = datetime.timedelta(minutes=5)

# k10temp node_exporter'da sürücü adıyla değil PCI yoluyla gelir (AMD'de hep 00:18.3); 00:01.0 (amdgpu) dahil değil.
_CPU_TAGS = """t.name = 'node_hwmon_temp_celsius' AND t.chip ~ '(coretemp|k10temp|zenpower|0000:00:18_3)'"""
_DISK_TAGS = """t.name IN ('smartmon_temperature_celsius_raw_value', 'smartmon_airflow_temperature_cel_raw_value',
                           'nvme_temperature_celsius')"""
# Bağlı olmayan sensörün 0'ı, SMART'ın paketli ham değeri: fiziksel olmayan ölçümler sayılmaz.
_VALID = "{a}.value > 0 AND {a}.value <= 120"

# Cihaz başına saatlik ölçümlerin toplamı ve sayısı (bir saatte birden çok seri varsa — çekirdekler, diskler — en sıcağı).
_HOURLY = """
SELECT device_id, sum(v) AS total, count(*) AS hours FROM (
    SELECT t.device_id, h.time, max(h.value) AS v
    FROM metrics_1h h JOIN metrics_tag t USING (tag_id)
    WHERE {tags} AND t.device_id = ANY(%(devices)s) AND h.time >= %(from)s AND {valid}
    GROUP BY t.device_id, h.time
) per_hour GROUP BY device_id
"""

# Grup son BASE_DAYS günde yeterince açık kalmadıysa: cihazların ölçümü olan son %(days)s takvim günü (yerel saat).
_ONLINE_DAYS = """
WITH per_hour AS (
    SELECT t.device_id, h.time, max(h.value) AS v
    FROM metrics_1h h JOIN metrics_tag t USING (tag_id)
    WHERE {tags} AND t.device_id = ANY(%(devices)s) AND {valid}
    GROUP BY t.device_id, h.time
), days AS (
    SELECT DISTINCT date_trunc('day', time) AS day FROM per_hour ORDER BY day DESC LIMIT %(days)s
)
SELECT sum(v) AS total, count(*) AS hours, count(DISTINCT device_id) AS devices,
       min(time) AS first_at, max(time) AS last_at
FROM per_hour WHERE date_trunc('day', time) IN (SELECT day FROM days)
"""

# Varlık grubu üyeliği cihaz kaydına MAC'le (kablolu ya da kablosuz) bağlanır; bkz. backend NetDeviceGroupsApi.
_GROUPS = """
SELECT DISTINCT b.id::text AS device_id, g.id AS group_id, g.name
FROM devices b
JOIN net_devices d ON d.mac IS NOT NULL AND d.mac IN (b.mac, b.wifi_mac)
JOIN net_device_group_members m ON m.device_id = d.id
JOIN net_device_groups g ON g.id = m.group_id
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


def _online_days(conn, tags: str, peers: list[str]) -> dict | None:
    r = conn.execute(_ONLINE_DAYS.format(tags=tags, valid=_VALID.format(a="h")),
                     {"devices": peers, "days": BASE_DAYS}).fetchone()
    if not r or not r["hours"] or r["hours"] < BASE_MIN_HOURS:
        return None
    return {"total": float(r["total"]), "hours": r["hours"], "devices": r["devices"], "recent": False,
            "first_at": r["first_at"], "last_at": r["last_at"]}


def _group_reference(name: str, group_id: int, pool: dict) -> dict:
    avg = pool["total"] / pool["hours"]
    if pool["recent"]:
        span = f"son {BASE_DAYS} gün"
    else:
        span = (f"ölçüm olan son {BASE_DAYS} gün: {pool['first_at']:%d.%m.%Y}–{pool['last_at']:%d.%m.%Y}")
    return {"average": avg, "ratio": GROUP_RATIO,
            "phrase": f"«{name}» grubunun ortalaması {_tr(avg)} °C ({pool['devices']} cihaz, {span})",
            "detail": {"group": name, "group_id": group_id, "group_devices": pool["devices"]}}


def _group_references(conn, tags: str, device_ids: list[str]) -> dict:
    """İşlemci: device_id → grubundaki diğer cihazların ortalaması (bkz. modül açıklaması)."""
    members: dict[int, set] = {}
    groups_of: dict[str, set] = {}
    names: dict[int, str] = {}
    for r in conn.execute(_GROUPS).fetchall():
        members.setdefault(r["group_id"], set()).add(r["device_id"])
        groups_of.setdefault(r["device_id"], set()).add(r["group_id"])
        names[r["group_id"]] = r["name"]
    wanted = [d for d in device_ids if d in groups_of]
    if not wanted:
        return {}
    everyone = sorted(set().union(*(members[g] for d in wanted for g in groups_of[d])))
    recent = {r["device_id"]: (float(r["total"]), r["hours"]) for r in conn.execute(
        _HOURLY.format(tags=tags, valid=_VALID.format(a="h")),
        {"devices": everyone, "from": _now(conn) - BASE_WINDOW}).fetchall()}
    older: dict[frozenset, dict | None] = {}   # aynı diğer cihazlar kümesi için geriye dönük sorgu bir kez
    refs = {}
    for device_id in wanted:
        best = None
        for group_id in groups_of[device_id]:
            peers = members[group_id] - {device_id}
            measured = [p for p in peers if p in recent]
            hours = sum(recent[p][1] for p in measured)
            if hours >= BASE_MIN_HOURS:
                pool = {"total": sum(recent[p][0] for p in measured), "hours": hours, "devices": len(measured),
                        "recent": True}
            elif peers:
                key = frozenset(peers)
                if key not in older:
                    older[key] = _online_days(conn, tags, sorted(peers))
                pool = older[key]
            else:
                pool = None
            if pool is None:
                continue
            # Son 30 günün ortalaması geriye dönükten önce; sonra ölçümü olan diğer cihaz sayısı, saat, grup no.
            rank = (pool["recent"], pool["devices"], pool["hours"], -group_id)
            if best is None or rank > best[0]:
                best = (rank, group_id, pool)
        if best:
            refs[device_id] = _group_reference(names[best[1]], best[1], best[2])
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


# Anlık tarama: en sıcak seri, millidegre ("value=").
_CPU_PROBE = r"""
best=
for f in /sys/class/hwmon/hwmon*/name; do
  case "$(cat "$f" 2>/dev/null)" in coretemp|k10temp|zenpower)
    for t in "${f%/name}"/temp*_input; do
      v=$(cat "$t" 2>/dev/null) || continue
      [ -n "$v" ] && { [ -z "$best" ] || [ "$v" -gt "$best" ]; } && best=$v
    done;;
  esac
done
echo "value=$best"
"""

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


cpu_rule = _rule("cpu_temp_high", "İşlemci", _CPU_TAGS, _CPU_PROBE, _group_references,
                 "karşılaştırılacak grup yok: cihaz bir varlık grubunda değil ya da grubundaki diğer cihazların "
                 f"sıcaklık ölçümü (en az {BASE_MIN_HOURS} saat) yok")
disk_rule = _rule("disk_temp_high", "Disk", _DISK_TAGS, _DISK_PROBE, _own_references,
                  f"karşılaştırma için en az {BASE_MIN_HOURS} saatlik ölçüm geçmişi gerekli")
