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

"""Otomatik sorun tespiti: çevrimiçi her cihaz haftada EN AZ bir kez denetlensin (bkz. executor/diagnose.py).

Konteyner dışında hiçbir şeye (cron, systemd timer) dayanmaz: worker'ın TICK_SECONDS döngüsünde çalışır,
gerekirse kuyruğa "diagnose" görevi yazar (pg_notify) — runner onu, elle başlatılan taramayla AYNI yoldan
çalıştırır.

Cihaz bazında: bir cihazın son BAŞARILI denetiminin (elle ya da otomatik) üzerinden INTERVAL'in
EARLY_FRACTION'ı (≈6 gün) geçtiyse "zamanı yaklaşmış" sayılır ve kaynaklar müsait olduğu ilk anda taranır.
Kaynak müsaitliği sunucunun (konteyner host ağında; /proc host çekirdeğinin değerlerini gösterir) işlemci
yükü, boş belleği ve ağ trafiğine bakılarak belirlenir:
  - zamanı yaklaşmış (≥ ~6 gün):   sıkı eşikler (gerçekten boşta)
  - süresi dolmuş   (≥ 7 gün):    gevşek eşikler (aşırı yük yoksa)
  - bir gün daha gecikmiş (≥ 8 gün): yalnız bellek kontrolü — "haftada en az bir kez" garantisi için
Cihazlar yalnız açıkken taranabilir; açılmayan cihaz ilk açıldığı uygun anda taranır.
Sorun tespitinin uygulaması olmayan işletim sistemi ailesi (platforms/catalog.json, ör. Windows) hiç sıraya konmaz (kullanıcı isteği
2026-12-29): konunca görev «Atlandı» deyip 6 saatte bir «başarısız» yazılıyordu. Backend DiagnoseApi::schedule aynı ölçütü kullanır.
Denetimi BAŞARISIZ olan cihaz (ör. root parolası genel paroladan farklı → "SSH parolası reddedildi") son
denemesinin üzerinden RETRY_SECONDS (6 sa) geçmeden yeniden denenmez. Bu bekleme yokken başarılı denetimi hiç
olmayan tek cihaz her TICK'te (1 dk) yeni bir "1 cihaz" taraması açıyordu — Bakım raporu listesi aynı
cihazın dakikalık hatalarıyla doluyordu (günde ~1400 görev).
Tarama hafiftir (cihaz başına tek SSH turu, ~1-2 sn) — eşikler sunucudaki diğer işleri korumak içindir.
"""

from __future__ import annotations

import json
import logging
import os
import time

from .. import activity, platforms
from ..executor import diagnose

log = logging.getLogger(__name__)

# Varsayılan aralık; yönetici Cihaz sağlığı ▸ Yardım ▸ Denetim türleri'nden değiştirebilir (settings.diagnose_interval_days,
# her turda okunur — bkz. _interval).
INTERVAL_SECONDS = float(os.environ.get("DIAGNOSE_INTERVAL_DAYS", "7")) * 86400
EARLY_FRACTION = 0.85
RETRY_SECONDS = float(os.environ.get("DIAGNOSE_RETRY_HOURS", "6")) * 3600

# (1 dk yük / çekirdek, boş bellek oranı, ağ trafiği bayt/sn) üst/alt sınırları
_STRICT = {"load": 0.5, "mem": 0.25, "net": 2 * 1024 * 1024}
_RELAXED = {"load": 0.85, "mem": 0.10, "net": 10 * 1024 * 1024}
_FORCE = {"load": float("inf"), "mem": 0.05, "net": float("inf")}

_net_prev: tuple[float, int] | None = None
_last_skip_log = 0.0


def _net_bytes() -> int:
    total = 0
    with open("/proc/net/dev", encoding="ascii") as f:
        for line in f.readlines()[2:]:
            name, data = line.split(":", 1)
            name = name.strip()
            if name == "lo" or name.startswith(("docker", "veth", "br-")):
                continue
            fields = data.split()
            total += int(fields[0]) + int(fields[8])  # alınan + gönderilen bayt
    return total


def _resources() -> dict | None:
    """Anlık kaynak durumu; ağ hızı iki ölçüm arasından hesaplandığından ilk çağrıda None."""
    global _net_prev
    now, nbytes = time.monotonic(), _net_bytes()
    prev, _net_prev = _net_prev, (now, nbytes)
    if prev is None or now <= prev[0]:
        return None
    with open("/proc/meminfo", encoding="ascii") as f:
        mem = {line.split(":")[0]: int(line.split()[1]) for line in f if ":" in line}
    return {
        "load": os.getloadavg()[0] / (os.cpu_count() or 1),
        "mem": mem.get("MemAvailable", 0) / max(1, mem.get("MemTotal", 1)),
        "net": max(0, nbytes - prev[1]) / (now - prev[0]),
    }


def _interval(conn) -> float:
    """Otomatik denetim aralığı (sn): yöneticinin ayarı, yoksa DIAGNOSE_INTERVAL_DAYS."""
    try:
        row = conn.execute("SELECT value FROM settings WHERE key = 'diagnose_interval_days'").fetchone()
        days = float(row["value"]) if row and row["value"] is not None else 0
    except Exception:  # noqa: BLE001 — okunamazsa varsayılan
        days = 0
    return days * 86400 if days > 0 else INTERVAL_SECONDS


def _auto_diagnose_families(disabled=frozenset()) -> list[str]:
    """Sorun tespitinin uygulaması olan işletim sistemi aileleri (katalog; eklenti aile eklerse kendiliğinden girer). Eklentisi kapalı
    aile sıraya konmaz: worker kataloğu kapalı eklentiyi de içerir (backend DiagnoseApi::autoDiagnoseFamilies'te yalnız etkinler)."""
    return [family for family in platforms.catalog()["families"]
            if platforms.job_supported("diagnose", family) and diagnose.supported(family, disabled)]


def run(conn) -> None:
    global _last_skip_log
    interval = _interval(conn)
    res = _resources()  # her turda ölçülsün (ağ hızı için önceki örnek gerekir)
    if res is None:
        return

    # last: son BAŞARILI denetim; tried: son deneme (sonucu ne olursa olsun) — başarısız cihaz beklesin.
    rows = conn.execute(
        """SELECT b.id,
                  extract(epoch FROM max(j.created_at) FILTER (WHERE t.status = 'ok'))::float8 AS last,
                  extract(epoch FROM max(j.created_at))::float8 AS tried
           FROM devices b
           LEFT JOIN job_targets t ON t.device_id = b.id
           LEFT JOIN jobs j ON j.id = t.job_id AND j.type = 'diagnose'
           WHERE b.online AND b.ip IS NOT NULL AND NOT b.asset_only
             AND COALESCE(device_os_family(b.id), %s) = ANY(%s::text[])
           GROUP BY b.id""",
        (platforms.catalog().get("default_family", "linux"), _auto_diagnose_families(platforms.disabled_extensions(conn))),
    ).fetchall()
    now = time.time()
    due = [(r["id"], now - (r["last"] or 0)) for r in rows
           if now - (r["last"] or 0) >= interval * EARLY_FRACTION
           and (r["tried"] is None or r["tried"] == r["last"] or now - r["tried"] >= RETRY_SECONDS)]
    if not due:
        return
    # Kuyrukta/çalışan bir görev varsa (elle başlatılmış tarama dahil) araya girme.
    if conn.execute("SELECT 1 FROM jobs WHERE status IN ('queued', 'running') LIMIT 1").fetchone():
        return

    oldest = max(age for _, age in due)
    if oldest >= interval + 86400:
        limits, mode = _FORCE, "gecikmiş"
    elif oldest >= interval:
        limits, mode = _RELAXED, "süresi dolmuş"
    else:
        limits, mode = _STRICT, "uygun an"
    if res["load"] > limits["load"] or res["mem"] < limits["mem"] or res["net"] > limits["net"]:
        if time.monotonic() - _last_skip_log > 3600:  # günlüğü doldurmasın
            _last_skip_log = time.monotonic()
            log.info("otomatik sorun tespiti ertelendi (%s, %d cihaz): yük %.2f, boş bellek %%%.0f, ağ %.1f MB/sn",
                     mode, len(due), res["load"], res["mem"] * 100, res["net"] / 1048576)
        return

    ids = [device_id for device_id, _ in due]
    params = {"auto": True, "mode": mode, "load": round(res["load"], 2), "mem_free": round(res["mem"], 2),
              "net_bps": int(res["net"])}
    job_id = conn.execute(
        "INSERT INTO jobs (type, title, params, created_by) VALUES ('diagnose', 'Sorun tespiti (otomatik)', %s::jsonb, NULL) RETURNING id",
        (json.dumps(params),),
    ).fetchone()["id"]
    conn.execute("INSERT INTO job_targets (job_id, device_id) SELECT %s, unnest(%s::int[])", (job_id, ids))
    conn.execute("SELECT pg_notify('ankamon_jobs', %s)", (str(job_id),))
    activity.record(conn, f"Otomatik sorun tespiti başlatıldı: {len(ids)} cihaz ({mode})")
    log.info("otomatik sorun tespiti #%s: %d cihaz (%s)", job_id, len(ids), mode)
