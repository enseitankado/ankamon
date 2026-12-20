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

"""Cihaz (greeter) oturumlarını logs tablosundan çıkarıp device_sessions'a işler.

Gerçek kullanıcı girişi/çıkışı lightdm'in PAM mesajlarından okunur:
    pam_unix(lightdm:session): session opened for user <ad>(uid=<uid>) by (uid=0)
    pam_unix(lightdm:session): session closed for user <ad>
(Otomatik girişte — ör. TiHA'nın profil geçişi — servis adı "lightdm-autologin:session" olur;
o da gerçek kullanıcı oturumudur.)
Ankamon'un "Oturum aç" hesap işlemi (executor/accounts.py) LightDM autologin'i kullanır; o girişler
"pam_unix(lightdm-autologin:session)" ile gelir ve aynı şekilde sayılır.
("lightdm-greeter:session" biçimi greeter'ın KENDİ arka plan oturumudur — "lightdm" sistem
hesabıyla, gerçek kullanıcı değildir; hariç tutulur.)

logs hypertable'ında satır kimliği yoktur; bu yüzden task_cursors'ta son işlenen received_at
zaman damgası tutulur, her turda yalnız ondan sonrakiler (en çok _BATCH kadar) okunur — aynı
satır iki kez işlenmez, büyük geçmiş birikintisi birkaç tura yayılarak işlenir.

Kapanış mesajı HER ZAMAN gelmez (elektrik kesintisi, fiziksel güç düğmesiyle zorla kapatma, çok
hızlı "Kapat" komutu — PAM'ın kapanış mesajı sunucuya yetişemeyebilir). Bu yüzden ayrıca:
  - cihazı ÇEVRİMDIŞI olan ama hâlâ "açık" görünen oturumlar en iyi tahminle kapatılır
    (end_reason='offline', bkz. _close_offline) — elektrik kesintisi/zorla kapatma/çok hızlı
    kapanma hep burada toplanır;
  - kapanış mesajı hiç gelmeden AYNI cihazda yeni bir oturum açılırsa öncekini "superseded"
    sayıp yeninin başlangıcında kapatır (kapanış mesajı kaybolmuş, cihaz hemen yeniden kullanılmış).

Log göndermeyen cihaz (Windows; log yönlendirmesi kurulmamış ya da giriş ekranı lightdm olmayan Linux) için kayıt periyodik
oturum yoklamasından gelir (source='probe', bkz. from_probe — kullanıcı isteği 2026-12-20: Zaman çizelgesi boş geliyordu).
Log varsa o esastır: yoklama, log kaynaklı açık oturuma dokunmaz.

__main__.py'de device_status ile AYNI hızlı döngüde (STATUS_TICK_SECONDS) çalışır ki oturum
açma/kapama grid'e "anında" yansısın, TICK_SECONDS'ı (varsayılan 60 sn) beklemesin.
"""

import logging
import re

log = logging.getLogger(__name__)

_CURSOR = "device_sessions.watermark"
_GREETER_USER = "lightdm"
_BATCH = 2000

_OPEN_RE = re.compile(r"^pam_unix\(lightdm(?:-autologin)?:session\): session opened for user (\S+)\(uid=(\d+)\) by")
_CLOSE_RE = re.compile(r"^pam_unix\(lightdm(?:-autologin)?:session\): session closed for user (\S+)")

RECENT = """
    SELECT host, message, received_at
    FROM logs
    WHERE program = 'lightdm' AND received_at > %(since)s
    ORDER BY received_at ASC
    LIMIT {batch}
""".format(batch=_BATCH)


def run(conn) -> None:
    since = _cursor(conn) or "1970-01-01"
    rows = conn.execute(RECENT, {"since": since}).fetchall()
    for row in rows:
        _apply_pam_session_log_line(conn, row)
    if rows:
        _save_cursor(conn, rows[-1]["received_at"])
    # Büyük bir geçmiş birikintisi varsa (ör. ilk çalıştırma) _close_offline'ı henüz çalıştırma:
    # tam o anda işlenmemiş ama ileride gelecek bir 'logout' mesajını "offline" sayıp yanlış
    # kapatmasın. Parti tam doluysa (daha işlenecek satır var demektir) bir sonraki tura bırakılır;
    # güncel satırlara yetiştiğimizde (parti _BATCH'ten küçük) normal şekilde her tur çalışır.
    if len(rows) < _BATCH:
        _close_offline(conn)
    _link_orphans(conn)


def _link_orphans(conn) -> None:
    """Cihaz kaydı oturumdan SONRA açılmışsa (silinip loglardan yeniden açılan ya da elle eklenen cihaz)
    o adın cihazsız oturumlarını cihaza bağlar — Oturumlar'da cihazın takma adıyla görünsünler."""
    linked = conn.execute(
        """UPDATE device_sessions s SET device_id = b.id FROM devices b
           WHERE s.device_id IS NULL AND lower(b.hostname) = lower(s.host)""").rowcount
    if linked:
        log.info("%d cihazsız oturum cihazına bağlandı", linked)


def _cursor(conn):
    row = conn.execute("SELECT value FROM task_cursors WHERE name = %s", (_CURSOR,)).fetchone()
    return row["value"] if row else None


def _save_cursor(conn, value) -> None:
    conn.execute(
        """INSERT INTO task_cursors (name, value, updated_at) VALUES (%s, %s, now())
           ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, updated_at = now()""",
        (_CURSOR, value))


def _device_id(conn, host):
    row = conn.execute("SELECT id FROM devices WHERE lower(hostname) = lower(%s)", (host,)).fetchone()
    return row["id"] if row else None


def _apply_pam_session_log_line(conn, row) -> None:
    host, message, when = row["host"], row["message"], row["received_at"]

    m = _OPEN_RE.match(message)
    if m:
        username, uid = m.group(1), int(m.group(2))
        if username == _GREETER_USER:
            return  # greeter'ın kendi arka plan oturumu — gerçek kullanıcı değil
        device_id = _device_id(conn, host)
        # İmleç geri sarılıp aynı satır yeniden işlenirse (geçmişi doldurma) çift kayıt açma.
        if conn.execute(
                """SELECT 1 FROM device_sessions WHERE host = %s AND username = %s AND started_at = %s""",
                (host, username, when)).fetchone():
            return
        # Aynı oturumu yoklama logdan önce görmüş: ikinci kayıt açılmaz, kayıt log kaynaklı olur (kapanışı logdan gelecek).
        if conn.execute(
                """UPDATE device_sessions SET source = 'log', host = %s, uid = %s, started_at = %s
                   WHERE id = (SELECT id FROM device_sessions
                               WHERE device_id = %s AND username = %s AND ended_at IS NULL AND source = 'probe'
                                 AND started_at BETWEEN %s::timestamptz - %s::interval AND %s::timestamptz + %s::interval
                               ORDER BY started_at DESC LIMIT 1)""",
                (host, uid, when, device_id, username, when, _SAME_START, when, _SAME_START)).rowcount:
            return
        # Bu cihazda hâlâ "açık" görünen başka bir oturum varsa: kapanış mesajı kaybolmuş sayılır.
        conn.execute(
            """UPDATE device_sessions SET ended_at = %s, end_reason = 'superseded'
               WHERE (host = %s OR device_id = %s) AND ended_at IS NULL AND started_at <= %s""",
            (when, host, device_id, when))
        conn.execute(
            """INSERT INTO device_sessions (device_id, host, username, uid, started_at)
               VALUES (%s, %s, %s, %s, %s)""",
            (device_id, host, username, uid, when))
        log.info("oturum açıldı: %s @ %s", username, host)
        return

    m = _CLOSE_RE.match(message)
    if m:
        username = m.group(1)
        if username == _GREETER_USER:
            return
        updated = conn.execute(
            """UPDATE device_sessions SET ended_at = %s, end_reason = 'logout', source = 'log'
               WHERE id = (SELECT id FROM device_sessions
                           WHERE (host = %s OR device_id = %s) AND username = %s AND ended_at IS NULL AND started_at <= %s
                           ORDER BY started_at DESC LIMIT 1)""",
            (when, host, _device_id(conn, host), username, when)).rowcount
        if updated:
            log.info("oturum kapandı: %s @ %s", username, host)


# Yoklamanın ve logun bildirdiği başlangıç bu kadar yakınsa aynı oturumdur (yoklama aralığı, log gecikmesi, saat yuvarlaması).
_SAME_START = "5 minutes"
# Oturum logla yeni kapandıysa yoklamanın (kapanıştan önce okunmuş) sonucu onu yeniden açmasın.
_JUST_CLOSED = "2 minutes"


def from_probe(conn, device_id: int, user: str | None, age: int | None) -> None:
    """Oturum yoklamasının (executor/session_probe) sonucunu oturum geçmişine işler.

    user: cihazda oturum açmış kullanıcı (None: oturum yok). age: oturum kaç saniye önce açılmış (None: bilinmiyor — şimdi).
    Log kaynaklı açık oturuma dokunulmaz. Cihaz çevrimdışı oldu diye kapatılmış oturum hâlâ sürüyorsa (yalnız ağ kopmuş)
    aynı kayıt yeniden açılır; kullanıcı değiştiyse ya da oturum kalmadıysa yoklama kaynaklı kayıt kapanır."""
    open_rows = conn.execute(
        """SELECT id, username, source FROM device_sessions WHERE device_id = %s AND ended_at IS NULL""",
        (device_id,)).fetchall()
    if any(r["source"] == "log" for r in open_rows):
        return
    stale = [r["id"] for r in open_rows if r["username"] != user]
    if stale:
        conn.execute("UPDATE device_sessions SET ended_at = now(), end_reason = 'logout' WHERE id = ANY(%s)", (stale,))
    if not user or len(stale) < len(open_rows):
        return
    last = conn.execute(
        """SELECT id, end_reason, source = 'log' AND end_reason = 'logout' AND ended_at > now() - %s::interval AS just_closed,
                  abs(extract(epoch FROM now() - make_interval(secs => %s) - started_at)) < extract(epoch FROM %s::interval) AS same
           FROM device_sessions WHERE device_id = %s AND username = %s ORDER BY started_at DESC LIMIT 1""",
        (_JUST_CLOSED, age, _SAME_START, device_id, user)).fetchone()
    if last and last["just_closed"]:
        return
    if last and last["same"] and last["end_reason"] in ("offline", "device_off", "network"):
        conn.execute(
            """UPDATE device_sessions SET ended_at = NULL, end_reason = NULL, end_detail = NULL, end_checked_at = NULL
               WHERE id = %s""", (last["id"],))
        return
    # Başlangıç, bu cihazdaki önceki oturumun bitişinden önce olamaz (kullanıcı değiştirildi: eski oturum arkada açık kalmış).
    conn.execute(
        """INSERT INTO device_sessions (device_id, host, username, started_at, source)
           SELECT b.id, COALESCE(NULLIF(b.hostname, ''), host(b.ip), b.label, '#' || b.id), %s,
                  GREATEST(now() - make_interval(secs => %s),
                           (SELECT max(s.ended_at) FROM device_sessions s WHERE s.device_id = b.id)), 'probe'
           FROM devices b WHERE b.id = %s""",
        (user, age or 0, device_id))
    log.info("oturum yoklamayla kaydedildi: %s (cihaz #%s)", user, device_id)


_STALE = "15 minutes"  # devices_from_logs.py'nin RECENT penceresiyle aynı eşik


def _close_offline(conn) -> None:
    """Cihazı çevrimdışı olan ama hâlâ 'açık' görünen oturumları en iyi tahminle kapatır.

    device_status (aynı hızlı döngüde, bu görevden önce — bkz. tasks/__init__.py sırası)
    `devices.online`'ı STATUS_TICK_SECONDS'ta bir günceller; bu yüzden bir oturumun "fark
    edilmeden" açık kalma süresi en kötü durumda bir STATUS_TICK_SECONDS kadardır.

    İki durum ayrı ele alınır: (1) oturumun device_id'si var ve o cihaz artık çevrimdışı
    (device_status'a göre); (2) hostname `devices`'ta hiç yok (ör. kaydı henüz açılmamış
    ya da silinmiş ama cihaz hâlâ log gönderiyor) — bu durumda cihazın kendi
    "online" kaydı olmadığından, hostname'in son _STALE süresinde hiç log göndermemiş olması
    çevrimdışı sayılır.
    """
    conn.execute("""
        UPDATE device_sessions s SET
            ended_at = GREATEST(b.last_seen_at, b.last_log_at, s.started_at),
            -- Linux dışı cihazın açılış günlüğü okunmaz: nasıl kapandığı söylenmez (bkz. göç 122).
            end_reason = CASE WHEN COALESCE(device_os_family(b.id), 'linux') = 'linux' THEN 'offline' ELSE 'device_off' END
        FROM devices b
        WHERE s.ended_at IS NULL AND s.device_id = b.id AND b.online = false
    """)
    conn.execute(f"""
        UPDATE device_sessions s SET ended_at = now(), end_reason = 'offline'
        WHERE s.ended_at IS NULL AND s.device_id IS NULL
          AND NOT EXISTS (
              SELECT 1 FROM logs l
              WHERE lower(l.host) = lower(s.host) AND l.received_at > now() - interval '{_STALE}'
          )
    """)
