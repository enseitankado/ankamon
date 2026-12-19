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

"""Açık kalan cihaz anomalisinin (after_hours_on) ntfy bildirimi: kayıt başına değil TOPLU (kullanıcı isteği 2026-12-09).

Anomaliler ▸ Bildirimler'de bu türü kapsayan "Anomali başlayınca" (live) kuralı varsa tasks/ntfy_notify._live buraya
gelir; tür kayıt başına gönderilmez. Bir bildirim, kuralın kapsamındaki o an süren BÜTÜN kayıtları listeler: kaç cihaz
açık ve adları (Varlıklar'daki takma ad / ad).

Ne zaman gider (tasarım — gerekçeleriyle):
  - İlki: denetim başladıktan (kapanış + anomaly/after_hours.GRACE, 30 dk) SETTLE (10 dk) sonra, süren kayıt varsa. Kayıt
    açılması için kanıtın denetim başladıktan sonra gelmesi gerekir; ağ taraması yük altında 5 dk'da bir döner — bekleme
    olmasa ilk bildirim yalnız o an görülmüş birkaç cihazı taşır, kalanlar 2 saat sonraki hatırlatmaya kalırdı.
  - Sonrakiler: bir önceki bildirimden en az REMIND_AFTER (2 saat) sonra, hâlâ süren kayıt varsa — "hâlâ açık" hatırlatması;
    arada yeni açılan cihazlar da bu bildirimde "yeni" diye yazılır. Kısa aralık telefonu gürültüye boğardı, tek bildirim
    ise kapatılmayan cihazı unutturur; 2 saat, akşam bir ya da iki hatırlatma bırakır.
  - Gün başına en çok MAX_PER_DAY (3). Sayaç veritabanındadır (ntfy_messages: kind + status 'ok'), worker yeniden başlasa da
    sürer. "Gün" tesisin açılış saatinde başlar (facility_hours.notify_day_start): akşam kapanıştan ertesi sabah açılışa
    kadarki mesai dışı süre tek gün sayılır — gece yarısında sayaç sıfırlanıp gece bildirim gitmez; kapalı günlerde (hafta
    sonu) sabah açılış saatinden itibaren yine en çok 3 bildirim.
  - Sınır ve aralık kurallar arasında ORTAKTIR (tek ntfy konusu): bu türü kapsayan iki kural aynı bildirimi iki kez
    göndermez. Kuralın "tekrar sınırı" (interval_minutes) bu türe uygulanmaz; "saatte en çok" uygulanır.
"""

from __future__ import annotations

import datetime

from .. import facility_hours
from ..anomaly import after_hours
from ..executor import ntfy

KIND = after_hours.KIND
MAX_PER_DAY = 3
REMIND_AFTER = datetime.timedelta(hours=2)
SETTLE = datetime.timedelta(minutes=10)
# ntfy iletisi 4096 bayttan uzunsa ek dosyaya çevrilir: ad listesi bu sınırın altında kesilir.
_BODY_LIMIT = 3600

# Ad sırası anomaly/after_hours._ASSETS ile aynı (Varlıklar'ın "Takma ad / Ad"ı); kayıt sonradan adlandırılan varlığın güncel
# adını taşır. where/args: tasks/ntfy_notify._where (kuralın tür ve bilgisayar kapsamı, a. takma adıyla).
_OPEN = """
SELECT a.id, a.host, a.device_id, a.started_at,
       COALESCE(NULLIF(n.label, ''), NULLIF(b.label, ''), NULLIF(k.label, ''), NULLIF(n.hostname, ''), NULLIF(b.hostname, ''),
                NULLIF(a.device_name, ''), a.host) AS name,
       COALESCE(host(n.ip), a.detail->>'ip') AS ip
FROM anomalies a
LEFT JOIN devices b ON b.id = a.device_id
LEFT JOIN net_devices n ON n.mac::text = a.host
LEFT JOIN net_known_aliases k ON k.mac = n.mac
WHERE a.kind = %s AND a.ended_at IS NULL {where}
ORDER BY 5
"""


def notify_state(conn, hours: dict, now: datetime.datetime) -> tuple[int, datetime.datetime | None]:
    """(bu «gün» gönderilen bildirim sayısı, son bildirimin anı) — bütün kurallar için ortak."""
    day_start = facility_hours.notify_day_start(hours, now)
    row = conn.execute(
        """SELECT count(*) FILTER (WHERE sent_at >= %s) AS today, max(sent_at) AS last FROM ntfy_messages
           WHERE kind = %s AND status = 'ok' AND sent_at >= LEAST(%s, %s)""",
        (day_start, KIND, day_start, now - REMIND_AFTER)).fetchone()
    return int(row["today"] or 0), row["last"]


def is_due(sent_today: int, last_sent: datetime.datetime | None, now: datetime.datetime,
           watch_started: datetime.datetime | None = None) -> bool:
    """Günlük sınır dolmadı, önceki bildirimden REMIND_AFTER geçti ve (verildiyse) denetim başlayalı SETTLE oldu."""
    if watch_started is not None and now < watch_started + SETTLE:
        return False
    return sent_today < MAX_PER_DAY and (last_sent is None or now - last_sent >= REMIND_AFTER)


def _since_text(started: datetime.datetime, now: datetime.datetime) -> str:
    started, now = started.astimezone(), now.astimezone()
    return f"{started:%H:%M}" if started.date() == now.date() else f"{started:%d.%m %H:%M}"


def compose(rows: list[dict], hours: dict, now: datetime.datetime, nth: int, last_sent: datetime.datetime | None,
            title_prefix: str, rule_name: str, style: str = "detailed") -> tuple[str, str]:
    """Toplu bildirim → (başlık, metin). rows: süren kayıtlar (name, started_at), ada göre sıralı. nth: bugünün kaçıncısı."""
    count = len(rows)
    simple = style == "simple"
    head = [f"Mesai dışında açık kalan {count} cihaz (parantez içinde açık görüldüğü ilk saat):"]
    if nth < MAX_PER_DAY:
        nxt = (now + REMIND_AFTER).astimezone()
        when = f"bugünün {nth}. bildirimi; günde en çok {MAX_PER_DAY}, sonraki en erken {nxt:%H:%M} ve cihazlar hâlâ açıksa"
    else:
        when = f"bugünün son bildirimi; günde en çok {MAX_PER_DAY}"
    tail = [f"Çalışma saatleri: {facility_hours.describe_work_hours(hours)}",
            f"Bildirim: {when}.",
            "Öneri: Kullanılmayan cihazları kapatın; yönetilen cihazlar Ankamon'dan uzaktan kapatılabilir.",
            "Bakılacak yer: Ankamon ▸ Sağlık ▸ Rapor (süzgeç: Açık kalan cihaz)",
            f"Kural: {rule_name}"]
    if simple:   # basit biçim: başlık + ad listesi + tek satır öneri (mesai saati/bildirim sırası/kural yok)
        head = []
        tail = ["Öneri: Kullanılmayanları kapatın."]
    budget = _BODY_LIMIT - len("\n".join(head + [""] + tail).encode())
    lines, used = [], 0
    # Aynı adı taşıyan ayrı cihazlar (ör. aynı imajdan kurulmuş bilgisayarlar) IP adresiyle ayrılır.
    names = [r["name"] for r in rows]
    for i, r in enumerate(rows):
        new = last_sent is not None and r["started_at"] > last_sent
        ip = f"{r['ip']}, " if names.count(r["name"]) > 1 and r.get("ip") else ""
        line = f"• {r['name']} ({ip}{_since_text(r['started_at'], now)}{', yeni' if new else ''})"
        # Son satır değilse ardından gelebilecek "… ve N cihaz daha" satırına da yer kalmalı.
        reserve = 0 if i == count - 1 else len(f"… ve {count - i - 1} cihaz daha".encode()) + 1
        if used + len(line.encode()) + 1 + reserve > budget:
            lines.append(f"… ve {count - i} cihaz daha")
            break
        used += len(line.encode()) + 1
        lines.append(line)
    title = f"{title_prefix}{count} cihaz mesai dışında açık"
    return title, "\n".join(head + lines + ([] if simple else [""]) + tail)


def send_if_due(conn, rule: dict, cfg: dict, title_prefix: str, where: str, args: list, room: int) -> None:
    """Kural bu türü kapsıyorsa ve sırası geldiyse toplu bildirimi gönderir (bkz. modül açıklaması)."""
    if rule["kinds"] and KIND not in rule["kinds"]:
        return
    hours = facility_hours.load_work_hours(conn)
    if hours is None or room <= 0:
        return
    rows = conn.execute(_OPEN.format(where=where), (KIND, *args)).fetchall()
    if not rows:
        return
    now = conn.execute("SELECT now() AS now").fetchone()["now"]
    closed_at = facility_hours.off_hours_start(hours, now)
    if closed_at is None:
        return      # mesai içinde: kayıtlar bu turda kapanacak
    sent_today, last_sent = notify_state(conn, hours, now)
    if not is_due(sent_today, last_sent, now, closed_at + after_hours.GRACE):
        return
    title, body = compose(rows, hours, now, sent_today + 1, last_sent, title_prefix, rule["name"], rule["style"])
    ntfy.send_logged(conn, cfg, rule["id"], rule["name"], title, body, None, KIND)
