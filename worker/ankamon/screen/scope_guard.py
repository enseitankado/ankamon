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

"""Açık ekran bağlantılarında varlık grubu yetkisi (kullanıcı isteği 2026-12-20) ve ekran izleme onayı (2026-12-22) denetimi.

Bağlantı kurulurken yetkiyi nginx auth_request denetler (PHP AuthApi::screen/taskmgr/chat → AssetGroupScope). Yayın cihaz
başına tektir ve bütün kullanıcılara dağıtılır (bkz. shared_feed.py); ekran nesnesi de sayfa değişince yeniden kurulmadan
yaşar. Bu yüzden izlerken yetkisi alınan (grup yetkisi kaldırıldı, cihaz gruptan çıkarıldı, erişimi gruplarla sınırlandı)
kullanıcının açık bağlantısı kendiliğinden kapanmazdı. Bu bekçi CHECK_INTERVAL_MS'de bir tek sorguyla, yalnız o kullanıcının
bağlantısını kapatır; aynı yayını izleyen öteki kullanıcılar etkilenmez.

Bağlantı ↔ oturum eşlemesi session_lock_guard'ındır. Kural AssetGroupScope::apply ile aynı: yönetici ve erişimi sınırsız
kullanıcı her cihazı görür; sınırlı kullanıcı, yetki verilmiş grupların üyesi varlıklara MAC ya da IP ile eşleşen cihazları.
Veritabanına ulaşılamazsa bağlantılara dokunulmaz.

Ekran izleme onayı (KVKK bildirimi; Ayarlar ▸ Cihaz erişimi ▸ Ekran izleme, privacy_notice_dismissals «screen-monitoring»):
kullanıcı onayını geri alınca açık ekran bağlantıları da kapanır. Görev yöneticisi, sohbet ve başarım akışı ekran görüntüsü
taşımaz, onay istemez.

Kaldırılan istemci (kullanıcı isteği 2026-12-28; ankamon/unenroll_lock.py): «İstemciyi kaldır» görevi sıraya girince o istemciye açık bütün
bağlantılar (izleme, müdahale, ses, görev yöneticisi, sohbet, eklenti akışları) kim açmış olursa olsun birkaç saniyede kapanır.
"""

from __future__ import annotations

import logging
import re

import tornado.ioloop

from .. import ext, session_lock_guard, unenroll_lock

log = logging.getLogger("ankamon.screen.scope")

CHECK_INTERVAL_MS = 10000
CLOSE_CODE = 4403
CONSENT_CLOSE_CODE = 4404   # kullanıcı ekran izleme onayını geri aldı
READ, MANAGE = 1, 2

# Uç → gereken düzey (nginx yetki uçlarıyla aynı); tanınmayan uç yalnız Okuma ile denetlenir. Eklentiler kendi 'yönetme'
# isteyen türlerini ekler (ext.manage_kinds — ör. mic/cam); çekirdek bu türleri adıyla bilmez.
_PATH = re.compile(r"^/screen/ws/(?:([a-z]+)/)?(\d+)/?$")
_MANAGE_KINDS = frozenset({"taskmgr", "chat"})
_NO_CONSENT_KINDS = frozenset({"taskmgr", "chat", "perf"})
# Kendi yetkisi olan türler; perf: Yansıtma penceresi de açar (/cast/ws/perf → "cast"). Kalanlar "screen".
_KIND_FEATURES = {"taskmgr": "taskmgr", "chat": "devices.chat", "perf": ("screen", "cast")}
CONSENT_KEY = "screen-monitoring"   # backend PrivacyNoticeApi::SCREEN_MONITORING

# Kısıtlı kullanıcıların oturumları ve o oturumların yetkili olduğu cihazlar (device_id boş: hiçbiri).
_SQL = """SELECT s.id AS sid, a.device_id, a.level
            FROM sessions s JOIN users u ON u.id = s.user_id
            LEFT JOIN LATERAL (
                SELECT b.id AS device_id, max(g.level) AS level
                  FROM user_asset_group_grants g
                  JOIN net_device_group_members m ON m.group_id = g.group_id
                  JOIN net_devices y ON y.id = m.device_id
                  JOIN devices b ON y.mac IN (b.mac, b.wifi_mac) OR (y.ip IS NOT NULL AND y.ip = b.ip)
                 WHERE g.user_id = u.id AND b.id = ANY(%s)
                 GROUP BY b.id) a ON true
           WHERE s.id = ANY(%s) AND NOT u.is_admin AND u.asset_scope = 'groups'"""

_CONSENT_SQL = """SELECT s.id FROM sessions s
           WHERE s.id = ANY(%s) AND NOT EXISTS (
                 SELECT 1 FROM privacy_notice_dismissals p WHERE p.user_id = s.user_id AND p.notice_key = %s)"""

_timer = None
_unenroll_timer = None
UNENROLL_INTERVAL_MS = 3000


def need(path: str, control: bool) -> tuple[int, int] | None:
    """Bağlantının yolu → (cihaz, gereken düzey); cihaz bağlantısı değilse None."""
    m = _PATH.match(path)
    if not m:
        return None
    kind = m.group(1)
    manage = control or kind in _MANAGE_KINDS or kind in ext.manage_kinds()
    return int(m.group(2)), MANAGE if manage else READ


def features_of(handler) -> tuple:
    """Bağlantının istediği yetkiler (nginx yetki uçlarıyla aynı; session_lock_guard.features_of). Yetkisi alınan kullanıcının açık
    ekranı, görev yöneticisi, sohbeti ve eklenti akışı birkaç saniyede kapanır (yetki denetimi 2026-12-24)."""
    m = _PATH.match(handler.request.path)
    if not m:
        return ()
    kind = m.group(1)
    if kind in _KIND_FEATURES:
        return (_KIND_FEATURES[kind],)
    own = ext.kind_features().get(kind) if kind else None
    if own:
        return (own,)
    return ("screen", "screen.control") if handler.get_argument("control", "0") == "1" else ("screen",)


def runs_while_locked(handler) -> bool:
    """Oturum kilitlenince kesilmeyen eklenti akışı mı (screen-kinds.json «runs_while_locked»; kullanıcı isteği 2026-12-29). Ekran, ses,
    kamera, görev yöneticisi ve sohbet hiçbir zaman sayılmaz: onlar kendi yetkisini bildiren eklenti akışı değildir."""
    m = _PATH.match(handler.request.path)
    return bool(m) and m.group(1) in ext.runs_while_locked_kinds()


def needs_consent(path: str) -> bool:
    """Bağlantı ekran görüntüsü, sesi ya da kamerası taşıyor mu (izleme onayı gerekir)."""
    m = _PATH.match(path)
    return bool(m) and m.group(1) not in _NO_CONSENT_KINDS and m.group(1) not in ext.no_consent_kinds()


def _load(device_ids: list[int], sids: list[str]) -> list[tuple] | None:
    psycopg = session_lock_guard.psycopg
    if psycopg is None:
        return None
    try:
        with psycopg.connect(session_lock_guard._DSN, autocommit=True) as conn:
            return conn.execute(_SQL, (device_ids, sids)).fetchall()
    except Exception as exc:  # noqa: BLE001 — veritabanı yoksa bağlantılara dokunma
        log.warning("varlık grubu yetkisi denetlenemedi: %s", exc)
        return None


def _load_unconsented(sids: list[str]) -> set[str]:
    """Sahibi ekran izleme bildirimini onaylamamış oturumlar; veritabanına ulaşılamazsa boş."""
    psycopg = session_lock_guard.psycopg
    if psycopg is None or not sids:
        return set()
    try:
        with psycopg.connect(session_lock_guard._DSN, autocommit=True) as conn:
            return {r[0] for r in conn.execute(_CONSENT_SQL, (sids, CONSENT_KEY)).fetchall()}
    except Exception as exc:  # noqa: BLE001 — veritabanı yoksa bağlantılara dokunma
        log.warning("ekran izleme onayı denetlenemedi: %s", exc)
        return set()


def check_now() -> int:
    """Yetkisi ya da izleme onayı kalmayan bağlantıları kapatır; kapatılan sayısını döner."""
    live = []
    for handler, sid in list(session_lock_guard._tracked.items()):
        if handler.ws_connection is None:
            continue
        want = need(handler.request.path, handler.get_argument("control", "0") == "1")
        if want:
            live.append((handler, sid, *want))
    if not live:
        return 0
    rows = _load(sorted({d for _, _, d, _ in live}), sorted({s for _, s, _, _ in live}))
    unconsented = _load_unconsented(sorted({s for h, s, _, _ in live if needs_consent(h.request.path)}))
    if not rows and not unconsented:   # rows None: ulaşılamadı; boş: hiçbiri kısıtlı değil
        return 0
    rows = rows or []
    restricted = {r[0] for r in rows}
    levels = {(r[0], r[1]): r[2] for r in rows if r[1] is not None}
    closed = 0
    for handler, sid, device_id, level in live:
        no_consent = sid in unconsented and needs_consent(handler.request.path)
        if no_consent or (sid in restricted and levels.get((sid, device_id), 0) < level):
            try:
                handler.close(*((CONSENT_CLOSE_CODE, "consent") if no_consent else (CLOSE_CODE, "scope")))
                closed += 1
            except Exception:  # noqa: BLE001
                pass
    if closed:
        log.info("varlık grubu yetkisi / izleme onayı: %d ekran bağlantısı kapatıldı", closed)
    return closed


def _load_unenrolling(device_ids: list[int]) -> set[int]:
    """Kaldırılmakta olan istemciler; veritabanına ulaşılamazsa boş (bağlantılara dokunulmaz)."""
    psycopg = session_lock_guard.psycopg
    if psycopg is None:
        return set()
    try:
        with psycopg.connect(session_lock_guard._DSN, autocommit=True) as conn:
            return {r[0] for r in conn.execute(
                "SELECT id FROM devices WHERE id = ANY(%s) AND device_unenroll_job(id) IS NOT NULL", (device_ids,)).fetchall()}
    except Exception as exc:  # noqa: BLE001
        log.warning("istemci kaldırma kilidi denetlenemedi: %s", exc)
        return set()


def close_unenrolling() -> int:
    """Kaldırılmakta olan istemcilere açık bağlantıları kapatır; kapatılan sayısını döner."""
    live = []
    for handler in list(session_lock_guard._tracked):
        m = _PATH.match(handler.request.path) if handler.ws_connection is not None else None
        if m:
            live.append((handler, int(m.group(2))))
    gone = _load_unenrolling(sorted({d for _, d in live})) if live else set()
    closed = 0
    for handler, device_id in live:
        if device_id in gone:
            try:
                handler.close(unenroll_lock.CLOSE_CODE, unenroll_lock.CLOSE_REASON)
                closed += 1
            except Exception:  # noqa: BLE001
                pass
    if closed:
        log.info("istemci kaldırılıyor: %d ekran bağlantısı kapatıldı", closed)
    return closed


def install() -> None:
    """Bekçiyi başlatır (süreçte bir kez; olay döngüsü çalışırken çağrılır)."""
    global _timer, _unenroll_timer
    session_lock_guard.features_of = features_of
    session_lock_guard.runs_while_locked = runs_while_locked
    if _timer is None:
        _timer = tornado.ioloop.PeriodicCallback(check_now, CHECK_INTERVAL_MS)
        _timer.start()
        _unenroll_timer = tornado.ioloop.PeriodicCallback(close_unenrolling, UNENROLL_INTERVAL_MS)
        _unenroll_timer.start()
