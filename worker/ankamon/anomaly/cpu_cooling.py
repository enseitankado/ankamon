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


"""Anomali: işlemci soğutması yetersiz (cpu_cooling_weak) — fan verimsiz ya da termal macun ısıyı aktaramıyor.

Eski «İşlemci sıcaklığı yüksek» kuralının (sıcaklık, varlık grubunun ortalamasının %25 üzerinde) yerine (kullanıcı
isteği 2026-12-14). O kural yükü bilmiyordu (ağır iş yapan sağlam makine alarm verir, fanı ölmüş ama boşta duran makine
görünmez), farklı işlemci modellerini aynı ortalamaya katıyordu ve °C üzerinden yüzde fiziksel değildi.

Fizik: T_işlemci ≈ T_oda + R_ısıl × güç. Fan da macun da R_ısıl'ı (ısıl direnç) büyütür: aynı yükte işlemci odanın
üstüne daha çok ısınır. Ölçülen büyüklük bu yüzden «yük altındaki ısınma»:
  - Her 5 dakikalık dilimde işlemci kullanımı u = Δ(user+system) / Δ(idle+user+system) (node_cpu_seconds_total) ve
    o dilimdeki en sıcak işlemci sensörü T.
  - Isınma = T − aynı günün boşta (u < %15) sıcaklık medyanı. Oda sıcaklığı (her odada tek cihaz var, odanın sıcaklığı
    ayrıca ölçülemiyor: güneş alan oda, kalorifer, mevsim) ve sensör sapması (k10temp'in göreli değeri, Ryzen'in
    Tctl ofseti) boşta değere de aynı miktarda biner, farkta düşer.
  - Isınma yük dilimlerine göre (hafif %20–40, orta %40–65, ağır %65–100) medyanla özetlenir: makineler aynı yük
    düzeyinde karşılaştırılır, yük–sıcaklık ilişkisinin doğrusal olduğu varsayılmaz.

Tetik (herhangi biri; son RECENT_DAYS günün ölçümü):
  1. Aynı işlemci modelinden sapma: cihazın ısınması, aynı modeldeki (devices.facts.cpu_model) diğer cihazların
     medyanının en az ×RATIO_OPEN'ı ve en az EXCESS_OPEN °C üstünde ve dağılıma göre belirgin (sağlam z: medyan ve
     MAD, z ≥ Z_OPEN). Aynı modelden ölçümü olan MIN_PEERS cihaz yoksa aynı nesil (ör. Intel Core 7. nesil masaüstü).
     Karşılaştırma, cihazla eşlerinin yeterli ölçümü olan EN AĞIR yük diliminde yapılır.
  2. Kendi geçmişinden kayma (macun yavaş kurur): ısınma, 60–120 gün önceki ısınmasının ×DRIFT_RATIO_OPEN'ı ve
     DRIFT_EXCESS_OPEN °C üstünde. Grubu küçük olan cihazda da çalışır.
  3. Isıl kısma: işlemci son 24 saatte en az THROTTLE_MIN_BUCKETS ayrı dilimde ısınma yüzünden kendini yavaşlattı
     (node_cpu_package_throttles_total; yalnız Intel sunar). Aynı modelin çoğu da kısıyorsa (model böyle) sayılmaz.

Kayıt açık kalır, koşul gevşek eşiklerle (…_CLOSE) de sağlanmaz olunca kapanır (her saat bir küçük dalgalanmada
açılıp kapanmasın). Ölçümü olmayan (kapalı) cihazın açık kaydına dokunulmaz.

Yeni veri tutulmaz: metrics_5m'den (180 gün) okunur. Hesap pahalı olduğundan saatte bir (EVERY); geçmişe dönük
kayıt üretmez, ilk çalışmada o anki durumu yazar.
"""

import datetime
import re
import statistics

KIND = "cpu_cooling_weak"
EVERY = 3600
WINDOW = datetime.timedelta(days=1)

RECENT_DAYS = 14
BASE_FROM_DAYS, BASE_TO_DAYS = 120, 60   # kendi geçmişi: bu kadar gün önceki aralık
IDLE_MAX = 0.15                          # boşta: kullanım < %15 (arka plan işi olan cihazlar da boşta sayılsın)
BINS = [  # (no, alt, üst, ad) — no büyüdükçe yük ağırlaşır
    (1, 0.20, 0.40, "hafif yükte (%20–40)"),
    (2, 0.40, 0.65, "orta yükte (%40–65)"),
    (3, 0.65, 1.01, "ağır yükte (%65–100)"),
]
MIN_SAMPLES = 12        # dilimde en az 1 saatlik ölçüm
MIN_DRIFT_SAMPLES = 36  # kendi geçmişiyle kıyasta en az 3 saat (iki dönemde de)
MIN_IDLE_DAY = 6        # günün boşta referansı için en az 30 dk boşta ölçüm
MIN_PEERS = 3

Z_OPEN, RATIO_OPEN, EXCESS_OPEN = 3.0, 1.5, 6.0
Z_CLOSE, RATIO_CLOSE, EXCESS_CLOSE = 2.0, 1.3, 4.0
SIGMA_FLOOR = 1.5       # °C — eşler çok benzerse (MAD ≈ 0) her küçük fark z'yi şişirmesin
DRIFT_RATIO_OPEN, DRIFT_EXCESS_OPEN = 1.4, 5.0
DRIFT_RATIO_CLOSE, DRIFT_EXCESS_CLOSE = 1.2, 3.0
THROTTLE_MIN_BUCKETS = 3

# k10temp node_exporter'da sürücü adıyla değil PCI yoluyla gelir (AMD'de hep 00:18.3); 00:01.0 (amdgpu) dahil değil.
_CPU_TAGS = """t.name = 'node_hwmon_temp_celsius' AND t.chip ~ '(coretemp|k10temp|zenpower|0000:00:18_3)'"""

# Cihaz × yük dilimi: ölçüm sayısı, ısınma medyanı (T − günün boşta medyanı), sıcaklık ve kullanım medyanı.
# Dilim 0 = boşta. Sayaç sıfırlanan (yeniden açılış) ya da arada ölçüm eksik dilim sayılmaz.
_BINS_SQL = """
WITH cpu AS (
    SELECT t.device_id, m.time, t.mode,
           m.last - lag(m.last) OVER w AS d, m.time - lag(m.time) OVER w AS step
    FROM metrics_5m m JOIN metrics_tag t USING (tag_id)
    WHERE t.name = 'node_cpu_seconds_total' AND t.mode IN ('idle', 'user', 'system')
      AND t.device_id = ANY(%(devices)s) AND m.time >= %(from)s - interval '5 minutes' AND m.time < %(to)s
    WINDOW w AS (PARTITION BY m.tag_id ORDER BY m.time)
), busy AS (
    SELECT device_id, time, sum(d) FILTER (WHERE mode <> 'idle') / NULLIF(sum(d), 0) AS u
    FROM cpu WHERE step = interval '5 minutes' AND time >= %(from)s
    GROUP BY device_id, time HAVING min(d) >= 0
), temp AS (
    SELECT t.device_id, m.time, max(m.value) AS v
    FROM metrics_5m m JOIN metrics_tag t USING (tag_id)
    WHERE {tags} AND t.device_id = ANY(%(devices)s) AND m.time >= %(from)s AND m.time < %(to)s
      AND m.value > 0 AND m.value <= 120
    GROUP BY t.device_id, m.time
), s AS (
    SELECT b.device_id, b.time, b.u, t.v, date_trunc('day', b.time) AS day
    FROM busy b JOIN temp t USING (device_id, time) WHERE b.u IS NOT NULL
), idle AS (
    SELECT device_id, day, percentile_cont(0.5) WITHIN GROUP (ORDER BY v) AS ref
    FROM s WHERE u < %(idle_max)s GROUP BY device_id, day HAVING count(*) >= %(min_idle)s
), binned AS (
    SELECT s.device_id, s.u, s.v, s.v - i.ref AS rise,
           CASE WHEN s.u < %(idle_max)s THEN 0 {cases} END AS bin
    FROM s JOIN idle i USING (device_id, day)
)
SELECT device_id, bin, count(*) AS n,
       percentile_cont(0.5) WITHIN GROUP (ORDER BY rise) AS rise,
       percentile_cont(0.5) WITHIN GROUP (ORDER BY v) AS temp,
       percentile_cont(0.5) WITHIN GROUP (ORDER BY u) AS u
FROM binned WHERE bin IS NOT NULL GROUP BY device_id, bin
"""

# Son 24 saatte paket ısıl kısma sayacının arttığı 5 dakikalık dilim sayısı (sayacı olmayan cihaz satır vermez).
_THROTTLE_SQL = """
SELECT device_id, count(DISTINCT time) FILTER (WHERE d > 0) AS buckets FROM (
    SELECT t.device_id, m.time, m.last - lag(m.last) OVER (PARTITION BY m.tag_id ORDER BY m.time) AS d
    FROM metrics_5m m JOIN metrics_tag t USING (tag_id)
    WHERE t.name = 'node_cpu_package_throttles_total' AND t.device_id = ANY(%(devices)s)
      AND m.time >= %(from)s
) x GROUP BY device_id
"""

# Ayrıntı için (yalnız bulgulu cihazlar): son RECENT_DAYS günde ağır yükte (u ≥ %65) çekirdek frekanslarının medyanı.
_FREQ_SQL = """
WITH cpu AS (
    SELECT t.device_id, m.time, t.mode,
           m.last - lag(m.last) OVER w AS d, m.time - lag(m.time) OVER w AS step
    FROM metrics_5m m JOIN metrics_tag t USING (tag_id)
    WHERE t.name = 'node_cpu_seconds_total' AND t.mode IN ('idle', 'user', 'system')
      AND t.device_id = ANY(%(devices)s) AND m.time >= %(from)s - interval '5 minutes'
    WINDOW w AS (PARTITION BY m.tag_id ORDER BY m.time)
), heavy AS (
    SELECT device_id, time FROM cpu WHERE step = interval '5 minutes' AND time >= %(from)s
    GROUP BY device_id, time HAVING min(d) >= 0
       AND sum(d) FILTER (WHERE mode <> 'idle') / NULLIF(sum(d), 0) >= 0.65
)
SELECT t.device_id, percentile_cont(0.5) WITHIN GROUP (ORDER BY m.value) AS hz
FROM metrics_5m m JOIN metrics_tag t USING (tag_id) JOIN heavy h ON h.device_id = t.device_id AND h.time = m.time
WHERE t.name = 'node_cpu_scaling_frequency_hertz' AND t.device_id = ANY(%(devices)s) AND m.time >= %(from)s
GROUP BY t.device_id
"""

# İşlemci sıcaklığı ölçümü olan cihazlar ve donanım bilgisi (hwfacts: cpu_vendor, cpu_model, cpu_max_mhz).
_DEVICES = """
SELECT b.id::text AS device_id, b.id, lower(COALESCE(NULLIF(b.hostname, ''), host(b.ip))) AS host,
       COALESCE(NULLIF(b.label, ''), b.hostname, host(b.ip)) AS name,
       b.facts->>'cpu_vendor' AS vendor, b.facts->>'cpu_model' AS model, b.facts->>'cpu_max_mhz' AS max_mhz
FROM devices b
WHERE EXISTS (SELECT 1 FROM metrics_tag t WHERE t.device_id = b.id::text AND {tags})
"""

_OPEN = "SELECT host, started_at, detail FROM anomalies WHERE kind = %s AND ended_at IS NULL"


def _tr(value: float, digits: int = 1) -> str:
    return f"{value:.{digits}f}".replace(".", ",")


# ---------------------------------------------------------------- işlemci modeli → karşılaştırma grubu

def model_key(model: str | None) -> str | None:
    """«Intel(R) Core(TM) i5-7500 CPU @ 3.40GHz» → «Intel Core i5-7500»: aynı model, aynı grup."""
    if not model:
        return None
    s = re.sub(r"\((?:R|TM)\)|®|™", " ", model, flags=re.I)
    s = re.sub(r"@.*$", " ", s)
    s = re.sub(r"\b(?:CPU|Processor|APU)\b|\b\d+-Core\b|\bwith Radeon.*$|\bRadeon .*Graphics.*$", " ", s, flags=re.I)
    s = " ".join(s.split())
    return s or None


def family_key(model: str | None) -> str | None:
    """Aynı nesil ve sınıf (masaüstü / mobil) — aynı modelden yeterli eş yoksa. Tanınmayan model None."""
    model = model_key(model)
    if not model:
        return None
    m = re.search(r"\bi[3579]-(\d{4,5})([A-Z]{0,2})\b", model)
    if m:
        digits, suffix = m.groups()
        gen = digits[:2] if len(digits) == 5 else digits[0]
        mobile = " mobil" if suffix[:1] in ("U", "H", "Y", "M", "P") else ""
        return f"Intel Core {gen}. nesil{mobile}"
    m = re.search(r"\b(Pentium|Celeron)\b(?:\s*(?:Gold|Silver))?\s*([A-Z]*)(\d)", model, flags=re.I)
    if m:
        return f"Intel {m.group(1).title()} {m.group(2).upper()}{m.group(3)}xxx"
    m = re.search(r"\bRyzen\s+(?:Threadripper\s+)?(?:\d\s+)?(?:PRO\s+)?(\d)\d{2,3}([A-Z]{0,2})\b", model, flags=re.I)
    if m:
        mobile = " mobil" if m.group(2)[:1].upper() in ("U", "H", "S") else ""
        return f"AMD Ryzen {m.group(1)}000 serisi{mobile}"
    m = re.search(r"\b(A\d{1,2}|E\d|FX|Athlon|Sempron|Phenom)\b", model)
    if m:
        return f"AMD {m.group(1)}"
    return None


# ---------------------------------------------------------------- değerlendirme (saf; sınanabilir)

def _robust(values: list[float]) -> tuple[float, float]:
    med = statistics.median(values)
    mad = statistics.median(abs(v - med) for v in values)
    return med, max(1.4826 * mad, SIGMA_FLOOR)


def _bin_name(no: int) -> str:
    return next(name for b, _lo, _hi, name in BINS if b == no)


def compare_peers(device_id: str, bins: dict, peers: list[str]) -> dict | None:
    """Cihazın ısınmasını eşlerininkiyle, ikisinin de yeterli ölçümü olan en ağır yük diliminde karşılaştırır."""
    own = bins.get(device_id, {})
    for no, _lo, _hi, _name in reversed(BINS):
        mine = own.get(no)
        if not mine or mine["n"] < MIN_SAMPLES:
            continue
        values = [bins[p][no]["rise"] for p in peers
                  if p != device_id and no in bins.get(p, {}) and bins[p][no]["n"] >= MIN_SAMPLES]
        if len(values) < MIN_PEERS:
            continue
        med, sigma = _robust(values)
        rise = mine["rise"]
        return {"bin": no, "rise": rise, "peer_rise": med, "peers": len(values), "z": (rise - med) / sigma,
                "ratio": rise / med if med > 0 else None, "excess": rise - med}
    return None


def _peer_flag(c: dict, z: float, ratio: float, excess: float) -> bool:
    return c["z"] >= z and c["excess"] >= excess and (c["ratio"] is None or c["ratio"] >= ratio)


def compare_own(recent: dict, base: dict) -> dict | None:
    """Cihazın şimdiki ısınması ile 60–120 gün önceki, iki dönemde de yeterli ölçüm olan en ağır yük diliminde."""
    for no, _lo, _hi, _name in reversed(BINS):
        now, then = recent.get(no), base.get(no)
        if now and then and now["n"] >= MIN_DRIFT_SAMPLES and then["n"] >= MIN_DRIFT_SAMPLES:
            return {"bin": no, "rise": now["rise"], "base_rise": then["rise"],
                    "ratio": now["rise"] / then["rise"] if then["rise"] > 0 else None,
                    "excess": now["rise"] - then["rise"]}
    return None


def _drift_flag(d: dict, ratio: float, excess: float) -> bool:
    return d["excess"] >= excess and (d["ratio"] is None or d["ratio"] >= ratio)


def assess(devices: dict, recent: dict, base: dict, throttles: dict) -> dict:
    """device_id → {open, keep, reasons, detail} — değerlendirilebilen (ölçümü olan) her cihaz için.

    devices: device_id → {model, ...}; recent/base: device_id → {bin: {n, rise, temp, u}}; throttles: device_id → dilim.
    open: yeni kayıt açılır (sıkı eşikler); keep: açık kayıt sürer (gevşek eşikler)."""
    by_model: dict[str, list[str]] = {}
    by_family: dict[str, list[str]] = {}
    for device_id, d in devices.items():
        if model_key(d.get("model")):
            by_model.setdefault(model_key(d["model"]), []).append(device_id)
        if family_key(d.get("model")):
            by_family.setdefault(family_key(d["model"]), []).append(device_id)

    out = {}
    for device_id, d in devices.items():
        if device_id not in recent and device_id not in throttles:
            continue
        mk, fk = model_key(d.get("model")), family_key(d.get("model"))
        reasons, detail, opened, kept = [], {}, False, False

        # 1. Aynı model (yoksa aynı nesil) eşleriyle.
        cohort, cohort_name = None, None
        for key, groups, kind, label in ((mk, by_model, "model", "aynı modeldeki"),
                                         (fk, by_family, "family", "aynı nesildeki")):
            if key and (c := compare_peers(device_id, recent, groups.get(key, []))):
                cohort, cohort_name = c, (label, key, kind)
                break
        if cohort:
            detail["cohort"] = {"group": cohort_name[1], "kind": cohort_name[2], "devices": cohort["peers"],
                                "load": _bin_name(cohort["bin"]),
                                "rise_c": round(cohort["rise"], 1), "peer_rise_c": round(cohort["peer_rise"], 1),
                                "z": round(cohort["z"], 1)}
            o = _peer_flag(cohort, Z_OPEN, RATIO_OPEN, EXCESS_OPEN)
            k = _peer_flag(cohort, Z_CLOSE, RATIO_CLOSE, EXCESS_CLOSE)
            if k:
                ratio = f" (×{_tr(cohort['ratio'])})" if cohort["ratio"] else ""
                reasons.append(f"{_bin_name(cohort['bin']).capitalize()} ısınma {_tr(cohort['rise'])} °C — "
                               f"{cohort_name[0]} {cohort['peers']} cihazın ({cohort_name[1]}) medyanı "
                               f"{_tr(cohort['peer_rise'])} °C{ratio}")
            opened, kept = opened or o, kept or k

        # 2. Kendi geçmişiyle.
        drift = compare_own(recent.get(device_id, {}), base.get(device_id, {}))
        if drift:
            detail["drift"] = {"load": _bin_name(drift["bin"]), "rise_c": round(drift["rise"], 1),
                               "base_rise_c": round(drift["base_rise"], 1)}
            o = _drift_flag(drift, DRIFT_RATIO_OPEN, DRIFT_EXCESS_OPEN)
            k = _drift_flag(drift, DRIFT_RATIO_CLOSE, DRIFT_EXCESS_CLOSE)
            if k:
                reasons.append(f"{_bin_name(drift['bin']).capitalize()} ısınma {_tr(drift['rise'])} °C — "
                               f"{BASE_TO_DAYS}–{BASE_FROM_DAYS} gün önce {_tr(drift['base_rise'])} °C idi")
            opened, kept = opened or o, kept or k

        # 3. Isıl kısma (aynı modelin çoğu da kısıyorsa model böyle: sayılmaz).
        buckets = throttles.get(device_id, 0)
        if buckets:
            detail["throttle_buckets"] = buckets
            peers = [p for p in (by_model.get(mk, []) if mk else []) if p != device_id and p in throttles]
            common = len(peers) >= MIN_PEERS and sum(1 for p in peers if throttles[p]) * 2 > len(peers)
            if not common:
                reasons.append(f"Son 24 saatte {buckets} ayrı 5 dakikalık dilimde ısıl kısma "
                               "(işlemci ısınma yüzünden kendini yavaşlattı)")
                opened = opened or buckets >= THROTTLE_MIN_BUCKETS
                kept = True

        idle = recent.get(device_id, {}).get(0)
        if idle:
            detail["idle_c"] = round(idle["temp"], 1)
        if not (cohort or drift or device_id in throttles):
            continue   # karşılaştırılacak hiçbir şey yok: değerlendirilemedi
        out[device_id] = {"open": opened, "keep": kept, "reasons": reasons, "detail": detail}
    return out


# ---------------------------------------------------------------- veri

def _now(conn) -> datetime.datetime:
    return conn.execute("SELECT now() AS now").fetchone()["now"]


def _bins(conn, device_ids: list[str], start, end) -> dict:
    cases = " ".join(f"WHEN s.u >= {lo} AND s.u < {hi} THEN {no}" for no, lo, hi, _ in BINS)
    sql = _BINS_SQL.format(tags=_CPU_TAGS, cases=cases)
    out: dict[str, dict] = {}
    for r in conn.execute(sql, {"devices": device_ids, "from": start, "to": end, "idle_max": IDLE_MAX,
                                "min_idle": MIN_IDLE_DAY}).fetchall():
        out.setdefault(r["device_id"], {})[r["bin"]] = {
            "n": r["n"], "rise": float(r["rise"]), "temp": float(r["temp"]), "u": float(r["u"])}
    return out


_base_cache: dict = {}   # kendi geçmişi günde bir hesaplanır (60–120 gün önce gün içinde değişmez)


def _base_bins(conn, device_ids: list[str], now) -> dict:
    day = now.date()
    if _base_cache.get("day") != day or not set(device_ids) <= _base_cache.get("devices", set()):
        _base_cache.update(day=day, devices=set(device_ids), bins=_bins(
            conn, device_ids, now - datetime.timedelta(days=BASE_FROM_DAYS),
            now - datetime.timedelta(days=BASE_TO_DAYS)))
    return _base_cache["bins"]


def _gather(conn, now) -> tuple[dict, dict]:
    devices = {r["device_id"]: r for r in conn.execute(_DEVICES.format(tags=_CPU_TAGS)).fetchall() if r["host"]}
    if not devices:
        return devices, {}
    ids = sorted(devices)
    recent = _bins(conn, ids, now - datetime.timedelta(days=RECENT_DAYS), now)
    base = _base_bins(conn, ids, now)
    throttles = {r["device_id"]: r["buckets"] for r in conn.execute(
        _THROTTLE_SQL, {"devices": ids, "from": now - datetime.timedelta(days=1)}).fetchall()}
    return devices, assess(devices, recent, base, throttles)


def _extras(conn, devices: dict, flagged: list[str], now) -> dict:
    """Bulgulu cihazların ağır yükteki frekansı (en yüksek frekansına oranı) — kısmanın AMD'de de görünen izi."""
    if not flagged:
        return {}
    out = {}
    for r in conn.execute(_FREQ_SQL, {"devices": flagged,
                                      "from": now - datetime.timedelta(days=RECENT_DAYS)}).fetchall():
        if r["hz"] is None:
            continue
        mhz = float(r["hz"]) / 1e6
        extra = {"load_mhz": round(mhz)}
        try:
            top = float(devices[r["device_id"]]["max_mhz"] or 0)
        except (TypeError, ValueError):
            top = 0
        if top > 0:
            extra["max_mhz"] = round(top)
        out[r["device_id"]] = extra
    return out


def _text(result: dict, extra: dict) -> str:
    parts = list(result["reasons"])
    if extra.get("load_mhz"):
        top = f" (en yüksek {extra['max_mhz']} MHz)" if extra.get("max_mhz") else ""
        parts.append(f"ağır yükte frekans {extra['load_mhz']} MHz{top}")
    if "idle_c" in result["detail"]:
        parts.append(f"boşta {_tr(result['detail']['idle_c'])} °C")
    return "; ".join(parts) + ". Fanı, tozu ve termal macunu kontrol edin."


def detect(conn, since):
    now = _now(conn)
    devices, results = _gather(conn, now)
    open_rows = {r["host"]: r for r in conn.execute(_OPEN, (KIND,)).fetchall()}
    flagged = [d for d, r in results.items() if r["open"] or (r["keep"] and devices[d]["host"] in open_rows)]
    extras = _extras(conn, devices, flagged, now)
    found = []
    for device_id, r in results.items():
        dev = devices[device_id]
        known = open_rows.get(dev["host"])
        base = {"host": dev["host"], "device_id": dev["id"], "device_name": dev["name"]}
        if known:
            if r["keep"]:
                extra = extras.get(device_id, {})
                found.append({**base, "started_at": known["started_at"], "ended_at": None,
                              "detail": {**r["detail"], **extra, "text": _text(r, extra)}})
            else:
                # Soğutma düzeldi (fan değişti, macun yenilendi): kayıt son bulgusuyla kapanır.
                found.append({**base, "started_at": known["started_at"], "ended_at": now,
                              "detail": known["detail"] or {}})
        elif r["open"]:
            extra = extras.get(device_id, {})
            found.append({**base, "started_at": now, "ended_at": None,
                          "detail": {**r["detail"], **extra, "text": _text(r, extra)}})
    # Kapsam yok: kayıtlar yukarıda açılıp kapatılır, geçmiş kayıtlar silinmez.
    return found, []


# ---------------------------------------------------------------- anlık tarama

# En sıcak işlemci sensörü (millidegre) ve 1 sn'lik kullanım (/proc/stat); ölçüt kayıtlı geçmişten hesaplanır.
PROBE = r"""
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
a=$(head -n 1 /proc/stat); sleep 1; b=$(head -n 1 /proc/stat)
echo "$a
$b" | awk '{busy=$2+$3+$4+$7+$8+$9; tot=busy+$5+$6; if (NR==1) {b0=busy; t0=tot} else if (tot>t0) printf "busy=%.3f\n", (busy-b0)/(tot-t0)}'
"""


def evaluate(values: dict, ctx: dict) -> dict:
    conn = ctx["conn"]
    device_id = str(ctx["device"]["device_id"])
    try:
        current = float(values.get("value", "")) / 1000
    except ValueError:
        current = None
    now_parts = []
    detail = {}
    if current and current > 0:
        detail["current_c"] = round(current, 1)
        now_parts.append(f"şu an {_tr(current)} °C")
    try:
        busy = float(values["busy"])
        detail["current_load"] = round(busy * 100)
        now_parts.append(f"yük %{round(busy * 100)}")
    except (KeyError, ValueError):
        pass
    now_text = (" (" + ", ".join(now_parts) + ")") if now_parts else ""
    devices, results = _gather(conn, _now(conn))
    r = results.get(device_id)
    host = (devices.get(device_id) or {}).get("host")
    is_open = bool(host) and any(row["host"] == host for row in conn.execute(_OPEN, (KIND,)).fetchall())
    if r is None:
        reason = ("işlemci sıcaklığı ölçümü yok" if device_id not in devices else
                  f"karşılaştırılacak ölçüm yetersiz: aynı model ya da nesilden en az {MIN_PEERS} cihazın ve "
                  f"cihazın kendisinin bir yük diliminde en az {MIN_SAMPLES * 5} dakikalık ölçümü gerekir")
        return {"anomaly": None, "summary": f"Değerlendirilemedi: {reason}{now_text}", "detail": detail}
    detail.update(r["detail"])
    if r["open"] or (r["keep"] and is_open):
        return {"anomaly": True, "summary": "; ".join(r["reasons"]) + now_text, "detail": detail}
    c = r["detail"].get("cohort")
    if c:
        summary = (f"Soğutma olağan: {c['load']} ısınma {_tr(c['rise_c'])} °C, eşlerin medyanı "
                   f"{_tr(c['peer_rise_c'])} °C ({c['group']}, {c['devices']} cihaz)")
    else:
        summary = "Soğutma olağan"
    return {"anomaly": False, "summary": summary + now_text, "detail": detail}
