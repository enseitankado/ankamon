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

Kilitliyken süren akışlar (kullanıcı isteği 2026-12-29: Wi-Fi Monitör kilit ekranındayken de çalışsın): süreç ``runs_while_locked`` ile
bildirir (ekran köprüsünde eklentilerin screen-kinds.json'u; bildirilmeyen her bağlantı eskisi gibi kesilir). Böyle bir bağlantı oturum
yalnız KİLİTLİYSE sürer ve koparsa yeniden kurulabilir; oturum kapanınca, süresi dolunca, hesap kapatılınca ya da yetkisi alınınca o da
kesilir. Kilitliyken YENİ akış açılamaz: yalnız aynı oturumun kilitlenmeden önce açtığı adres yenilenir, yoksa kilit ekranındaki
tarayıcıdan (geliştirici araçlarıyla) başka bir cihazda işlem başlatılabilirdi.

Bağımlılığı yalnız tornado + psycopg: ekran köprüsü (ankamon.screen) ``from .. import session_lock_guard`` ile, web terminal
(webssh, ayrı süreç) dosya yolundan yükler (bkz. docker/rootfs/webssh-hook.py). ``install()`` çağrısı yeterlidir.
"""

from __future__ import annotations

import asyncio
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

_SQL = """SELECT s.id, u.is_admin, u.features,
                 s.locked_at IS NOT NULL
                 OR (u.idle_lock_minutes > 0
                     AND s.last_action_at <= now() - make_interval(secs => u.idle_lock_minutes * 60 + %s)) AS locked
            FROM sessions s JOIN users u ON u.id = s.user_id
           WHERE s.id = ANY(%s) AND s.expires_at > now() AND u.is_active"""

# bağlantı → oturum kimliği (zayıf: kapanan bağlantı kendiliğinden düşer)
_tracked: "weakref.WeakKeyDictionary[tornado.websocket.WebSocketHandler, str]" = weakref.WeakKeyDictionary()
_installed = False
_timer = None

# Bağlantının istediği yetki (yetki denetimi 2026-12-24): süreç kendi kuralını koyar — bağlantı → yetki atomları (hepsi gerekir;
# bir öğe demetse içindekilerden biri yeter), boşsa denetlenmez. nginx auth_request yalnız el sıkışmada sorar: yetkisi sonradan
# alınan kullanıcının açık ekranı/terminali kapanmadan sürüyordu.
features_of = None
FEATURE_CLOSE_CODE = 4403

# Bağlantı oturum kilitliyken de sürer mi: süreç kendi kuralını koyar (bağlantı → bool); None: hiçbiri sürmez.
runs_while_locked = None
# oturum → kilitli DEĞİLKEN açılmış, kilitliyken de süren akışların adresleri (kilitliyken yalnız bunlar yenilenebilir). Bellektedir:
# köprü yeniden başlarsa kilitli oturumun akışları kilit açılınca döner.
_opened_unlocked: dict[str, set[str]] = {}


def _survives_lock(handler) -> bool:
    if runs_while_locked is None:
        return False
    try:
        return bool(runs_while_locked(handler))
    except Exception:  # noqa: BLE001 — kuralı okunamayan bağlantı kilitte kesilir
        return False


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


def _live_sessions(ids: list[str]) -> dict[str, tuple[bool, set[str], bool]] | None:
    """Kapanmamış oturumlar → (yönetici mi, yetki atomları, kilitli mi); veritabanına ulaşılamazsa None."""
    if psycopg is None:
        return None
    try:
        with psycopg.connect(_DSN, autocommit=True) as conn:
            return {row[0]: (bool(row[1]), set(row[2] or ()), bool(row[3]))
                    for row in conn.execute(_SQL, (IDLE_GRACE_SECONDS, ids)).fetchall()}
    except Exception as exc:  # noqa: BLE001 — veritabanı yoksa bağlantılara dokunma
        log.warning("oturum kilidi denetimi yapılamadı: %s", exc)
        return None


def check_now() -> int:
    """Kilitli/kapanmış oturumların bağlantılarını kapatır; kapatılan sayısını döner."""
    live = {h: sid for h, sid in list(_tracked.items()) if h.ws_connection is not None}
    if not live:
        return 0
    sessions = _live_sessions(sorted(set(live.values())))
    if sessions is None:
        return 0
    closed = 0
    for handler, sid in live.items():
        is_admin, features, locked = sessions.get(sid, (False, set(), True))
        usable = sid in sessions and (not locked or _survives_lock(handler))
        if not usable or not _permitted(handler, is_admin, features):
            _tracked.pop(handler, None)
            try:
                if usable:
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


async def _may_open(sid: str, path: str) -> bool:
    """Kilitliyken süren bir akışın el sıkışması: kilitsiz oturumda her zaman (adres anımsanır), kilitli oturumda yalnız kilitlenmeden
    önce açılmış adres. Oturum yoksa ya da okunamazsa hayır (istemci birkaç saniyede bir yeniden dener)."""
    asked = sorted({sid, *_opened_unlocked})
    sessions = await asyncio.to_thread(_live_sessions, asked)
    if sessions is None:
        return False
    for gone in set(asked) - set(sessions):   # yalnız sorulanlar: sorgu sürerken eklenen oturum silinmesin
        _opened_unlocked.pop(gone, None)
    if sid not in sessions:
        return False
    if sessions[sid][2]:
        return path in _opened_unlocked.get(sid, ())
    _opened_unlocked.setdefault(sid, set()).add(path)
    return True


def install() -> None:
    """Bu süreçteki bütün WebSocket uçlarını bekçiye bağlar (bir kez; sonraki çağrılar işlemsiz)."""
    global _installed
    if _installed:
        return
    _installed = True
    original_get = tornado.websocket.WebSocketHandler.get

    async def guarded_get(self, *args, **kwargs):
        sid = _session_of(self)
        if _survives_lock(self) and not (sid and await _may_open(sid, self.request.path)):
            self.set_status(403)
            self.finish("Ankamon oturumu kilitli")
            return None
        if sid:
            _tracked[self] = sid
            _ensure_timer()
        return await original_get(self, *args, **kwargs)

    tornado.websocket.WebSocketHandler.get = guarded_get
