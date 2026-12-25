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

"""Oturum kilidi bekçisi: kilitlenen / kapanan Ankamon oturumunun AÇIK WebSocket'lerini keser (kullanıcı isteği 2026-11-27).

Yeni bağlantılar nginx auth_request'te (PHP Core\\Auth) zaten reddedilir; ama el sıkışması kilitten önce yapılmış bir ekran
izleme/müdahale, web terminal, görev yöneticisi ya da sohbet bağlantısı açık kalırdı — kilit ekranı tarayıcıda gizlenince
kullanılabilirdi. Bu modül bulunduğu Tornado sürecinde ``tornado.websocket.WebSocketHandler.get``'i (el sıkışma girişi; alt
sınıflar ezmez) bir kez sarar: her bağlantı çerezindeki oturumla (ankamon_sid → sessions.id = SHA-256) kaydedilir; birkaç saniyede
bir tek sorguyla oturumların hâlâ geçerli ve kilitsiz olduğu denetlenir, olmayanların bağlantısı 4401 koduyla kapatılır.

Ölçüt PHP tarafıyla aynıdır (Core\\SessionLock): sessions.locked_at boş, süresi dolmamış, hesap etkin ve ekran zaman aşımı
(users.idle_lock_minutes, 0 = kapalı) + IDLE_GRACE_SECONDS geçmemiş. Veritabanına ulaşılamazsa bağlantılara dokunulmaz.

Bağımlılığı yalnız tornado + psycopg: ekran köprüsü (ankamon.screen) ``from .. import session_lock_guard`` ile, web terminal
(webssh, ayrı süreç) dosya yolundan yükler (bkz. docker/rootfs/webssh-hook.py). ``install()`` çağrısı yeterlidir.
"""

from __future__ import annotations

import hashlib
import logging
import os
import weakref

import tornado.ioloop
import tornado.websocket

try:
    import psycopg
except ImportError:  # pragma: no cover — imajda kurulu
    psycopg = None

log = logging.getLogger("ankamon.session_lock_guard")

COOKIE = "ankamon_sid"
# PHP Core\SessionLock::IDLE_GRACE_SECONDS ile aynı.
IDLE_GRACE_SECONDS = 60
CHECK_INTERVAL_MS = 3000
CLOSE_CODE = 4401

_DSN = "host={} port={} dbname={} user={} password={} connect_timeout=2".format(
    os.environ.get("PG_HOST", "127.0.0.1"),
    os.environ.get("PG_PORT", "5432"),
    os.environ.get("PG_DB", "ankamon"),
    os.environ.get("PG_USER", "ankamon"),
    os.environ.get("PG_PASSWORD", ""),
)

_SQL = """SELECT s.id, u.is_admin, u.features FROM sessions s JOIN users u ON u.id = s.user_id
           WHERE s.id = ANY(%s) AND s.expires_at > now() AND u.is_active AND s.locked_at IS NULL
             AND (u.idle_lock_minutes = 0
                  OR s.last_action_at > now() - make_interval(secs => u.idle_lock_minutes * 60 + %s))"""

# bağlantı → oturum kimliği (zayıf: kapanan bağlantı kendiliğinden düşer)
_tracked: "weakref.WeakKeyDictionary[tornado.websocket.WebSocketHandler, str]" = weakref.WeakKeyDictionary()
_installed = False
_timer = None

# Bağlantının istediği yetki (yetki denetimi 2026-12-24): süreç kendi kuralını koyar — bağlantı → yetki atomları (hepsi gerekir;
# bir öğe demetse içindekilerden biri yeter), boşsa denetlenmez. nginx auth_request yalnız el sıkışmada sorar: yetkisi sonradan
# alınan kullanıcının açık ekranı/terminali kapanmadan sürüyordu.
features_of = None
FEATURE_CLOSE_CODE = 4403


def _permitted(handler, is_admin: bool, features: set[str]) -> bool:
    if is_admin or features_of is None:
        return True
    try:
        needed = features_of(handler) or ()
    except Exception:  # noqa: BLE001 — kuralı okunamayan bağlantıya dokunma
        return True
    return all(any(a in features for a in ((n,) if isinstance(n, str) else n)) for n in needed)


def _session_of(handler) -> str | None:
    try:
        token = handler.get_cookie(COOKIE)
    except Exception:  # noqa: BLE001
        return None
    return hashlib.sha256(token.encode()).hexdigest() if token else None


def _valid_sessions(ids: list[str]) -> dict[str, tuple[bool, set[str]]] | None:
    """Geçerli oturumlar → (yönetici mi, yetki atomları)."""
    if psycopg is None:
        return None
    try:
        with psycopg.connect(_DSN, autocommit=True) as conn:
            return {row[0]: (bool(row[1]), set(row[2] or ())) for row in conn.execute(_SQL, (ids, IDLE_GRACE_SECONDS)).fetchall()}
    except Exception as exc:  # noqa: BLE001 — veritabanı yoksa bağlantılara dokunma
        log.warning("oturum kilidi denetimi yapılamadı: %s", exc)
        return None


def check_now() -> int:
    """Kilitli/kapanmış oturumların bağlantılarını kapatır; kapatılan sayısını döner."""
    live = {h: sid for h, sid in list(_tracked.items()) if h.ws_connection is not None}
    if not live:
        return 0
    valid = _valid_sessions(sorted(set(live.values())))
    if valid is None:
        return 0
    closed = 0
    for handler, sid in live.items():
        if sid not in valid or not _permitted(handler, *valid[sid]):
            _tracked.pop(handler, None)
            try:
                if sid in valid:
                    handler.close(FEATURE_CLOSE_CODE, "yetki")
                else:
                    handler.close(CLOSE_CODE, "Ankamon oturumu kilitlendi ya da kapandı")
                closed += 1
            except Exception:  # noqa: BLE001
                pass
    if closed:
        log.info("oturum kilidi / yetki: %d WebSocket bağlantısı kapatıldı", closed)
    return closed


def _ensure_timer() -> None:
    global _timer
    if _timer is None:
        _timer = tornado.ioloop.PeriodicCallback(check_now, CHECK_INTERVAL_MS)
        _timer.start()


def install() -> None:
    """Bu süreçteki bütün WebSocket uçlarını bekçiye bağlar (bir kez; sonraki çağrılar işlemsiz)."""
    global _installed
    if _installed:
        return
    _installed = True
    original_get = tornado.websocket.WebSocketHandler.get

    async def guarded_get(self, *args, **kwargs):
        sid = _session_of(self)
        if sid:
            _tracked[self] = sid
            _ensure_timer()
        return await original_get(self, *args, **kwargs)

    tornado.websocket.WebSocketHandler.get = guarded_get
