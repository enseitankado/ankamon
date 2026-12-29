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

"""Ankamon kancası: web terminal (webssh) oturumlarının gerçek açılış/kapanış zamanlarını
webshell_sessions tablosuna yazar (bkz. db/migrations/011_webshell_sessions.sql). İmaja
webssh/ankamon_hook.py olarak kopyalanır; çağrı noktalarını webssh-race-fix.py ekler:
  - handler.WsockHandler.open: WebSocket worker'a iliştiğinde → opened(worker)
  - worker.Worker.close: worker kapanınca → closed(worker)

Kanca webssh'i ASLA bozmamalı: her hata yutulur (yalnız loglanır). Veritabanı yazımı tornado
döngüsünde eşzamanlı yapılır — yerel soket, tek satırlık sorgu, oturum başına iki kez; ayrı bir
iş parçacığına değmez.
"""

import json
import logging
import os
import time

try:
    import psycopg
except ImportError:  # pragma: no cover — imajda py3-psycopg kurulu
    psycopg = None

_DSN = "host={} port={} dbname={} user={} password={} connect_timeout=2".format(
    os.environ.get("PG_HOST", "127.0.0.1"),
    os.environ.get("PG_PORT", "5432"),
    os.environ.get("PG_DB", "ankamon"),
    os.environ.get("PG_USER", "ankamon"),
    os.environ.get("PG_PASSWORD", ""),
)


def _exec(sql, params=()):
    if psycopg is None:
        return
    try:
        with psycopg.connect(_DSN, autocommit=True) as conn:
            conn.execute(sql, params)
    except Exception as exc:  # noqa: BLE001 — kanca webssh'i bozmamalı
        logging.warning("ankamon webshell kancası: %s", exc)


_SSH_LOG_DIR = "/run/ankamon/ssh-activity"
_ssh_started = {}


def _ssh_log(entry):
    """SSH etkinlik kaydı (alt çubuk ▸ SSH; biçim: worker/ankamon/sshactivity.py) — webssh paramiko ile bağlanır,
    sshpass sarmalayıcısından geçmez. Hata yutulur."""
    try:
        os.makedirs(_SSH_LOG_DIR, exist_ok=True)
        fd = os.open(os.path.join(_SSH_LOG_DIR, "log"), os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o644)
        try:
            os.write(fd, (json.dumps(entry, ensure_ascii=False) + "\n").encode("utf-8"))
        finally:
            os.close(fd)
    except Exception as exc:  # noqa: BLE001
        logging.warning("ankamon ssh kaydı: %s", exc)


def opened(worker):
    """Terminali biletinin isteğine bağlar (connect'in bıraktığı _ankamon_session); yoksa bu IP için henüz eşleşmemiş en eski istek
    (son 2 dk)."""
    _workers[worker.id] = worker
    _start_scope_check()
    try:
        user = worker.ssh.get_transport().get_username() or ""
    except Exception:  # noqa: BLE001
        user = ""
    try:
        host, port = worker.dst_addr[0], worker.dst_addr[1]
        ts = int(time.time())
        _ssh_started[worker.id] = ts
        _ssh_log({"ev": "start", "ts": ts, "pid": "webssh:" + str(worker.id), "src": "webssh", "tool": "ssh",
                  "target": (user + "@" if user else "") + str(host), "port": "" if str(port) == "22" else str(port),
                  "tunnel": "", "cmd": "(web terminal — etkileşimli kabuk)"})
    except Exception as exc:  # noqa: BLE001
        logging.warning("ankamon ssh kaydı: %s", exc)
    session = getattr(worker.ssh, "_ankamon_session", None)
    if session is not None:
        _exec("UPDATE webshell_sessions SET worker_id = %s, started_at = now() WHERE id = %s AND worker_id IS NULL", (worker.id, session))
    else:
        _exec(
            """UPDATE webshell_sessions SET worker_id = %s, started_at = now()
               WHERE id = (SELECT id FROM webshell_sessions
                           WHERE ip = %s AND worker_id IS NULL AND requested_at > now() - interval '2 minutes'
                           ORDER BY requested_at LIMIT 1)""",
            (worker.id, str(worker.dst_addr[0])),
        )
    # Bağlantısı hiç kurulamamış eski istekler birikmesin.
    _exec("DELETE FROM webshell_sessions WHERE worker_id IS NULL AND requested_at < now() - interval '1 day'")


def closed(worker):
    _workers.pop(worker.id, None)
    if worker.id in _ssh_started:
        _ssh_log({"ev": "end", "ts": int(time.time()), "pid": "webssh:" + str(worker.id),
                  "start": _ssh_started.pop(worker.id)})
    _exec(
        "UPDATE webshell_sessions SET ended_at = now(), end_reason = 'closed' WHERE worker_id = %s AND ended_at IS NULL",
        (worker.id,),
    )


def _install_session_lock_guard():
    """Kilitlenen/kapanan Ankamon oturumunun açık terminal bağlantıları kesilir (kullanıcı isteği 2026-11-27). Ortak modül
    worker paketindedir; ankamon paketini (ağır bağımlılıklar) yüklememek için dosya yolundan alınır."""
    try:
        import importlib.util

        spec = importlib.util.spec_from_file_location(
            "ankamon_session_lock_guard", "/opt/ankamon/worker/ankamon/session_lock_guard.py")
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        # Web terminal yetkisi geri alınan kullanıcının açık terminali de kapanır (yetki denetimi 2026-12-24).
        mod.features_of = lambda handler: ("shell",)
        mod.install()
    except Exception as exc:  # noqa: BLE001 — kanca webssh'i bozmamalı
        logging.warning("ankamon oturum kilidi bekçisi kurulamadı: %s", exc)


_SCOPE_CHECK_MS = 15_000
_workers = {}   # açık terminaller: worker_id → worker


def _close_out_of_scope():
    """Cihaza varlık grubu yetkisi geri alınmış ya da cihazı ondan gizlenmiş kullanıcıların açık terminallerini kapatır (yetki
    denetimi 2026-12-24). Yetki atomunu oturum bekçisi izler; burası hangi cihaza erişebildiğini. Okuma hatasında dokunulmaz."""
    if not _workers or psycopg is None:
        return
    try:
        import importlib.util

        from psycopg.rows import dict_row

        spec = importlib.util.spec_from_file_location(
            "ankamon_asset_scope_access", "/opt/ankamon/worker/ankamon/asset_scope_access.py")
        scope = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(scope)
        with psycopg.connect(_DSN, autocommit=True, row_factory=dict_row) as conn:
            rows = conn.execute("SELECT worker_id, device_id, username FROM webshell_sessions"
                                " WHERE worker_id = ANY(%s) AND ended_at IS NULL AND device_id IS NOT NULL", (list(_workers),)).fetchall()
            for r in rows:
                if scope.scope_denied_device_ids(conn, r["username"], [r["device_id"]], scope.MANAGE) \
                        or scope.hidden_from(conn, r["username"], [r["device_id"]]):
                    worker = _workers.get(r["worker_id"])
                    if worker is not None:
                        worker.close(reason="erişim yetkisi geri alındı")
    except Exception as exc:  # noqa: BLE001 — kanca webssh'i bozmamalı
        logging.warning("ankamon terminal kapsam denetimi: %s", exc)


def _close_unenrolling():
    """Ankamon'dan kaldırılmakta olan istemcinin açık terminallerini kapatır (kullanıcı isteği 2026-12-28; göç 139)."""
    if not _workers or psycopg is None:
        return
    try:
        with psycopg.connect(_DSN, autocommit=True) as conn:
            rows = conn.execute("SELECT worker_id FROM webshell_sessions WHERE worker_id = ANY(%s) AND ended_at IS NULL"
                                " AND device_id IS NOT NULL AND device_unenroll_job(device_id) IS NOT NULL", (list(_workers),)).fetchall()
        for (worker_id,) in rows:
            worker = _workers.get(worker_id)
            if worker is not None:
                worker.close(reason="istemci Ankamon'dan kaldırılıyor")
    except Exception as exc:  # noqa: BLE001 — kanca webssh'i bozmamalı
        logging.warning("ankamon terminal kaldırma kilidi: %s", exc)


def _start_scope_check():
    """Denetim ilk terminal açılınca başlar: tornado döngüsü o anda kesin çalışıyordur."""
    if not getattr(_start_scope_check, "timer", None):
        from tornado.ioloop import PeriodicCallback

        _start_scope_check.timer = PeriodicCallback(_close_out_of_scope, _SCOPE_CHECK_MS)
        _start_scope_check.timer.start()
        _start_scope_check.unenroll = PeriodicCallback(_close_unenrolling, 3_000)
        _start_scope_check.unenroll.start()


def startup():
    """webssh (yeniden) başladı: önceki süreçteki açık oturumların hepsi kopmuştur."""
    _exec(
        """UPDATE webshell_sessions SET ended_at = now(), end_reason = 'restart'
           WHERE ended_at IS NULL AND started_at IS NOT NULL"""
    )


def _is_host_shell(hostname, pkey):
    """Komut istemi (ana makine): cihaz değildir, bileti yoktur. Yalnız sunucudaki host-shell anahtarıyla
    127.0.0.1'e yapılan bağlantı tanınır; bu anahtar tarayıcıya çıkmaz (webssh-hostshell-patch.py koyar)."""
    if str(hostname) != "127.0.0.1" or pkey is None:
        return False
    import paramiko

    try:
        return pkey.asbytes() == paramiko.Ed25519Key.from_private_key_file("/data/ssh/host-shell").asbytes()
    except (OSError, paramiko.SSHException):
        return False


def _install_ssh_trust():
    """Web terminal bağlantısı (kullanıcı isteği 2026-11-30): tarayıcının verdiği parola tek kullanımlık BİLETTİR; cihaz biletten
    bulunur, sabitlenmiş kimlikle doğrulanır, anahtarla (ya da parolaya izinliyse parolayla) girilir. Biletsiz ya da başka
    adrese bağlantı reddedilir (tek ayrık: sunucu kabuğu, bkz. _is_host_shell). Hata yutulmaz: güvensiz bağlanmaktansa hizmet kalkmasın.

    Elle giriş (kullanıcı isteği 2026-12-29, göç 141): Ankamon'un yönetemediği cihazda parola alanı «bilet:parola»dır (parola yüzde
    kodlu). Yalnız kullanıcının yazdığı parola gider; Ankamon'un anahtarı ve kayıtlı parolaları bu yolda okunmaz bile."""
    import hashlib
    import importlib.util
    from urllib.parse import unquote

    import paramiko
    from paramiko.hostkeys import HostKeyEntry, HostKeys
    from psycopg.rows import dict_row

    spec = importlib.util.spec_from_file_location("ankamon_ssh_trust", "/opt/ankamon/worker/ankamon/ssh_trust.py")
    trust = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(trust)
    original = paramiko.SSHClient.connect

    def pin(client, hostname, lines):
        """Yalnız verilen kimlikler kabul edilir."""
        keys = HostKeys()
        for line in lines:
            entry = HostKeyEntry.from_line(f"{hostname} {line}")
            if entry is not None:
                keys._entries.append(entry)
        client._system_host_keys, client._host_keys, client._host_keys_filename = HostKeys(), keys, None
        client.set_missing_host_key_policy(paramiko.RejectPolicy())

    def manual_connect(client, hostname, port, ticket, typed, kwargs):
        """Kullanıcının yazdığı hesapla bağlanır. Cihazın kimliği kayıtlıysa doğrulanır (değiştiğini kullanıcı onayladıysa görülen yeni
        kimlik); hiç kayıtlı değilse ilk görülen kimlik kabul edilir, saklanmaz."""
        with psycopg.connect(_DSN, autocommit=True, row_factory=dict_row) as conn:
            row = conn.execute(
                """UPDATE webshell_sessions w SET ticket_used_at = now() FROM devices b LEFT JOIN device_ssh_trust t ON t.device_id = b.id
                    WHERE w.ticket_hash = %s AND w.ip = %s AND w.ticket_used_at IS NULL AND w.manual_user IS NOT NULL
                      AND w.requested_at > now() - interval '2 minutes' AND b.id = w.device_id AND device_unenroll_job(b.id) IS NULL
                RETURNING w.id AS session, w.manual_user,
                          CASE WHEN w.manual_new_identity THEN t.pending_host_keys ELSE t.host_keys END AS host_keys""",
                (hashlib.sha256(ticket.encode()).hexdigest(), str(hostname))).fetchone()
        if not row or int(port) != 22 or not typed:
            raise paramiko.AuthenticationException("Ankamon bileti geçersiz")
        client._ankamon_session = row["session"]
        if row["host_keys"]:
            pin(client, hostname, row["host_keys"])
        else:
            pin(client, hostname, [])
            client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
        try:
            # Sunucudaki anahtarlar (ajan, ~/.ssh) da denenmez.
            return original(client, hostname, port, row["manual_user"], typed, None, **dict(kwargs, allow_agent=False, look_for_keys=False))
        except Exception:
            # Kurulamayan bağlantının bekleyen kaydı kalmasın (yanlış parola bu yolda olağandır).
            _exec("DELETE FROM webshell_sessions WHERE id = %s AND worker_id IS NULL", (row["session"],))
            raise

    def connect(self, hostname, port=22, username=None, password=None, pkey=None, **kwargs):
        if _is_host_shell(hostname, pkey):
            return original(self, hostname, port, username, None, pkey, **kwargs)
        ticket, manual, typed = (password or "").partition(":")
        if manual:
            return manual_connect(self, hostname, port, ticket, unquote(typed), kwargs)
        with psycopg.connect(_DSN, autocommit=True, row_factory=dict_row) as conn:
            row = conn.execute(
                """UPDATE webshell_sessions w SET ticket_used_at = now() FROM devices b, device_ssh_trust t
                    WHERE w.ticket_hash = %s AND w.ip = %s AND w.ticket_used_at IS NULL AND w.manual_user IS NULL
                      AND w.requested_at > now() - interval '2 minutes' AND b.id = w.device_id AND t.device_id = b.id
                      AND t.auth <> 'none' AND cardinality(t.host_keys) > 0 AND device_unenroll_job(b.id) IS NULL
                RETURNING w.id AS session, b.id, t.auth, t.host_keys, device_os_family(b.id) AS family""",
                (hashlib.sha256((password or "").encode()).hexdigest(), str(hostname))).fetchone()
            if not row or int(port) != 22:
                raise paramiko.AuthenticationException("Ankamon bileti geçersiz")
            # Cihaz yönetici hesabı (kullanıcı isteği 2026-12-09): parolayla bağlanılan Windows cihazda Windows hesabı; anahtarla
            # bağlanılan Windows cihazda katılım betiğinin açtığı genel hesap (ssh_trust.admin_access).
            general_user, general_password = trust.admin_access(conn, row["family"] if row["auth"] == "password" else None)
            own = trust.root_password(conn, row["id"]) if row["auth"] == "password" else None
            user = trust.login_user(conn, row["id"]) or general_user
        self._ankamon_session = row["session"]
        pin(self, hostname, row["host_keys"])
        if row["auth"] == "key":
            password, pkey = None, paramiko.Ed25519Key.from_private_key_file(trust.KEY)
        else:
            password, pkey = own or general_password, None
        return original(self, hostname, port, user, password, pkey, **kwargs)

    paramiko.SSHClient.connect = connect


startup()
_install_ssh_trust()
_install_session_lock_guard()
