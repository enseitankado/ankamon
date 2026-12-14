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

"""Anomali: cihaz açık ama oturum açılmamış (en az THRESHOLD boyunca).

Cihazın açık aralıkları (device_uptime, loglardan) eksi kullanıcı oturumları (device_sessions) = cihazın
kimse oturum açmadan çalıştığı süreler; THRESHOLD'dan uzun olanlar anomalidir. İki biçimi vardır
(detail.reason): "boot" — açılıştan beri oturum açılmadı; "logout" — son oturum kapandı, cihaz açık kaldı.
Ekran kilidindeki oturum açık sayılır (kullanıcı oradadır).

Sürüyor (ended_at None): cihazın son açık aralığı hâlâ açıksa (device_uptime işlenmiş en yeni log
zamanına GAP'ten yakın; UptimeApi ile aynı ölçüt) ve SSH yoklaması (devices.session_username, 30 sn'de
bir) o an oturum görmüyorsa. Yoklama oturum görüp log henüz işlenmediyse anomali şimdilik "bitti"
sayılır; oturum kaydı gelince bitiş, oturumun başlangıcına çekilir.

Yalnız Cihazlar'a kayıtlı bilgisayarlar (hostname eşleşmesi) değerlendirilir: oturum kaydı tutulmayan
sunucu/PC'ler sürekli "oturumsuz" görünürdü. Aynı nedenle yalnız Linux cihazlar: oturumlar Linux giriş ekranının (lightdm)
log satırlarından okunur (tasks/device_sessions); Windows cihazlar da log gönderir (log istemcisi, 2026-12-14) ama oturumları
bu kayda düşmez — değerlendirilselerdi her açılışları "oturumsuz açık" sayılırdı.
"""

import datetime

KIND = "no_login"
THRESHOLD = datetime.timedelta(minutes=15)
# worker/ankamon/tasks/device_uptime.py GAP ile aynı.
GAP = datetime.timedelta(minutes=15)
# Yoklama sonucunun taze sayıldığı süre (session_probe 30 sn'de bir; SessionsApi ile aynı).
PROBE_FRESH = datetime.timedelta(minutes=5)
_FAR = datetime.datetime(9999, 1, 1, tzinfo=datetime.timezone.utc)

_INTERVALS = """
    SELECT u.host, u.started_at, u.last_at, b.id AS device_id, b.name AS device_name,
           b.session_username, b.session_checked_at
    FROM device_uptime u
    JOIN LATERAL (
        SELECT id, COALESCE(NULLIF(label, ''), hostname, host(ip)) AS name, session_username, session_checked_at
        FROM devices WHERE lower(hostname) = lower(u.host) AND COALESCE(device_os_family(id), 'linux') = 'linux'
        ORDER BY id LIMIT 1
    ) b ON true
    WHERE u.last_at >= %s
    ORDER BY u.host, u.started_at
"""

_SESSIONS = """
    SELECT host, username, started_at, ended_at
    FROM device_sessions
    WHERE host = ANY(%s) AND (ended_at IS NULL OR ended_at >= %s)
    ORDER BY host, started_at
"""


def detect(conn, since):
    now = conn.execute("SELECT now() AS now").fetchone()["now"]
    wm = conn.execute("SELECT value FROM task_cursors WHERE name = 'device_uptime.watermark'").fetchone()
    watermark = wm["value"] if wm else None
    fresh = watermark is not None and now - watermark <= GAP

    intervals = conn.execute(_INTERVALS, (since,)).fetchall()
    # Süren kayıtlar: bu turda yeniden bulunmayanlar kapsam dışında kalırsa sonsuza dek "sürüyor" görünüyordu (kullanıcı
    # bildirimi 2026-11-13: kapalı cihazlarda haftalardır süren "Oturumsuz açık"). Bkz. aşağıdaki kapsam ve kapanış.
    open_records = conn.execute(
        "SELECT host, device_id, device_name, started_at, updated_at, detail FROM anomalies WHERE kind = %s AND ended_at IS NULL",
        (KIND,)).fetchall()
    if not intervals:
        return _close_orphans(open_records, set()), []
    sessions = {}
    oldest = min(i["started_at"] for i in intervals)
    for s in conn.execute(_SESSIONS, (list({i["host"] for i in intervals}), oldest)).fetchall():
        sessions.setdefault(s["host"], []).append(s)

    # Her host'un sonuncusu (sorgu sıralı) tek "sürüyor olabilir" aralık.
    last = {i["host"]: idx for idx, i in enumerate(intervals)}
    found, scopes = [], []
    # Kapsam host başına TEK aralık: ilk açık aralığın başı (ya da since) → şimdi. Aralık başına (başlangıç, son log) kapsamı,
    # cihazın son logundan SONRA başlamış kaydı (ör. kapanışta oturum kapandı, kayıt o an "sürüyor" yazıldı) ya da açık
    # aralıkları yeniden hesaplanınca hiçbir aralığa düşmeyen kaydı kapsamıyordu — o kayıt bir daha ne siliniyor ne kapanıyordu.
    first_start = {}
    for iv in intervals:
        first_start.setdefault(iv["host"], iv["started_at"])
    for host, start in first_start.items():
        scopes.append((host, min(start, since), now))
    for idx, iv in enumerate(intervals):
        host, start = iv["host"], iv["started_at"]
        ongoing = last[host] == idx and fresh and watermark - iv["last_at"] <= GAP
        end = now if ongoing else iv["last_at"]
        live_session = (iv["session_username"] is not None and iv["session_checked_at"] is not None
                        and now - iv["session_checked_at"] <= PROBE_FRESH)

        def add(gap_start, gap_end, detail, is_open=False):
            if gap_end - gap_start >= THRESHOLD:
                found.append({"host": host, "device_id": iv["device_id"], "device_name": iv["device_name"] or host,
                              "started_at": gap_start, "ended_at": None if is_open else gap_end,
                              "detail": dict(detail, threshold_min=int(THRESHOLD.total_seconds() // 60))})

        cursor, detail = start, {"reason": "boot"}
        for s in sessions.get(host, []):
            s_end = s["ended_at"] or _FAR
            if s_end <= start or s["started_at"] >= end:
                continue  # bu açık aralıkla örtüşmüyor
            if s["started_at"] > cursor:
                add(cursor, s["started_at"], detail)
            if s_end > cursor:
                cursor = s_end
                detail = {"reason": "logout", "user": s["username"]}
        # Oturum cihazın son logundan SONRA kapandıysa (kapanışta oturum kapanır) ardından gelen boşluk oturumsuz çalışma
        # değildir — cihaz o an kapanıyordu; eskiden 15 dk boyunca "sürüyor" sayılıp kapalı cihazda açık kalıyordu.
        if cursor < end and cursor < iv["last_at"]:
            add(cursor, end, detail, is_open=ongoing and not live_session)
    return found + _close_orphans(open_records, set(first_start)), scopes


def _close_orphans(open_records, covered_hosts):
    """Açık aralığı bu pencerede hiç bulunmayan host'un (ad değişti, kayıt silindi, loglar gelmiyor) süren kaydı, kuralın
    onu en son doğruladığı anda (updated_at) kapanır — kapsam dışı kaldığı için başka türlü kapanmazdı."""
    return [{"host": r["host"], "device_id": r["device_id"], "device_name": r["device_name"], "started_at": r["started_at"],
             "ended_at": max(r["updated_at"], r["started_at"]), "detail": r["detail"] or {}}
            for r in open_records if r["host"] not in covered_hosts]


# --- Anlık tarama (bkz. anomaly.scan) ----------------------------------------------------------------------
# Açık kullanıcı oturumları whoami ile aynı ölçütle (uid 1000 < uid < 60000 süreci olan kullanıcılar; kilitli
# oturum da açık sayılır) ve açılıştan beri geçen süre.
PROBE = r"""
echo "users=$(LC_ALL=C ps -eo uid=,user:64= | awk '$1 > 1000 && $1 < 60000 { u[$2] = 1 } END { for (k in u) printf "%s ", k }')"
echo "uptime=$(cut -d' ' -f1 /proc/uptime)"
"""

_LAST_LOGOUT = """
SELECT extract(epoch FROM max(ended_at)) AS at FROM device_sessions
WHERE lower(host) = lower(%s) AND ended_at IS NOT NULL
"""


def _span(minutes: int) -> str:
    """242 → "4 saat 2 dk"; 0 olan birimler yazılmaz (ay = 30 gün, hafta = 7 gün)."""
    parts = []
    for size, unit in ((43200, "ay"), (10080, "hafta"), (1440, "gün"), (60, "saat"), (1, "dk")):
        n, minutes = divmod(minutes, size)
        if n:
            parts.append(f"{n} {unit}")
    return " ".join(parts) or "0 dk"


def evaluate(values: dict, ctx: dict) -> dict:
    """PROBE çıktısı → {"anomaly", "summary", "detail"}. Oturum yoksa boşta geçen süre: açılıştan ya da
    (açılıştan sonraysa) son oturumun kapanışından beri (device_sessions)."""
    users = values.get("users", "").split()
    try:
        uptime = float(values.get("uptime", ""))
    except ValueError:
        return {"anomaly": None, "summary": "Açık kalma süresi okunamadı", "detail": {}}
    threshold = int(THRESHOLD.total_seconds() // 60)
    if users:
        return {"anomaly": False, "summary": "Oturum açık: " + ", ".join(sorted(users)),
                "detail": {"users": sorted(users)}}
    now = ctx["t1"]
    idle_since, reason = now - uptime, "boot"
    host = (ctx.get("device") or {}).get("hostname")
    if host and ctx.get("conn") is not None:
        row = ctx["conn"].execute(_LAST_LOGOUT, (host,)).fetchone()
        if row and row["at"] is not None and float(row["at"]) > idle_since:
            idle_since, reason = float(row["at"]), "logout"
    idle_min = int((now - idle_since) // 60)
    since = "açılıştan beri" if reason == "boot" else "son oturum kapandıktan sonra"
    detail = {"reason": reason, "idle_min": idle_min, "threshold_min": threshold}
    if idle_min >= threshold:
        return {"anomaly": True, "summary": f"Oturum yok: {since} {_span(idle_min)} açık", "detail": detail}
    return {"anomaly": False, "summary": f"Oturum yok, {since} {_span(idle_min)} (eşik {threshold} dk)", "detail": detail}
