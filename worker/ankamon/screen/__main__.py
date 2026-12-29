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

"""Ekran köprüsü: ws://127.0.0.1:8890/screen/ws/<cihaz id>?q=view|thumb (nginx /screen/ws/ vekiller).

Salt izleme (q=thumb|view|chat) paylaşılır: (cihaz, profil) başına tek yayın — cihazda tek x11vnc, tek
`ssh -W` tüneli, Ankamon'da x11vnc -reflect çoğaltıcısı; her WebSocket çoğaltıcıya bir TCP bağlantısıdır
(bkz. shared_feed.py; `fresh=1` yeni yayın kurdurur). Müdahale (control=1) paylaşılmaz: bağlantı başına
cihazda girdi kabul eden ayrı bir x11vnc (remote.start_command) ve `ssh -W 127.0.0.1:<port>` tüneli;
tünelin stdout'u WebSocket'e, tarayıcıdan gelen baytlar tünelin stdin'ine yazılır. Yetki nginx auth_request'te (oturum + "screen") denetlenir; köprü yalnız
127.0.0.1'i dinler. `control=1` (fare/klavye ile müdahale) yalnız nginx'in oturumdan doldurduğu
X-Auth-Control: 1 başlığı varsa ("screen.control" yetkisi) kabul edilir; yoksa 4030 ile kapanır.
Tek cihaz izleme ve müdahale oturumları komut loglarına (source=screen) ve etkinlik günlüğüne yazılır.

Kapanış kodları (tarayıcıdaki /screen/ sayfası bunları Türkçe iletiye çevirir):
  4001 cihaz yok/IP'si yok · 4002 SSH ile ulaşılamadı · 4003 SSH girişi reddedildi
  4004 cihazda x11vnc kurulu değil (otomatik kurulum kapalı; kutucuk ayara yönlendirir) · 4005 x11vnc hatası
  4006 x11vnc otomatik kuruluyor ("job <id>[ <yüzde> <aşama>]") · 4007 otomatik kurulum yakın zamanda başarısız oldu
  4009 cihazda grafik oturumu (X sunucusu) yok — masaüstüsüz cihaz; kurulum denenmez, arayüz net ileti gösterir
  4010 paylaşılan yayın bitti/tazelendi (tarayıcı hemen yeniden bağlanır)
  4029 eşzamanlı izleme sınırı aşıldı (paylaşılan yayın + müdahale bağlantısı sayısı) · 4030 müdahale yetkisi yok
  4031 işlev cihazın işletim sisteminde tanımlı değil (neden "unsupported <aile adı>"; platforms/catalog.json) — SSH açılmaz
  4033 ekran programı kurulamaz: cihazda önce bir hazır komut çalışmalı ("<id>[ running]", ör. Windows 7 uyumluluk paketi)
  4032 istemci Ankamon'dan kaldırılıyor: bağlanılmaz, ekran programı kurulmaz (kullanıcı isteği 2026-12-28; ankamon/unenroll_lock.py)
"""

from __future__ import annotations

import asyncio
import logging
import os
import re

import tornado.web
import tornado.websocket
from psycopg.types.json import Jsonb

from .. import activity, db, platforms, unenroll_lock
from ..executor import inputlock
from ..executor.jobs import _device_access
from . import audio, chat, logon_wake, perf, remote, scope_guard, shared_feed, taskmgr, vncauth
from .. import ext
from .. import session_lock_guard

log = logging.getLogger("ankamon.screen")

PORT = int(os.environ.get("SCREEN_PORT", "8890"))
# Aynı anda açık akış sınırı: her akış bu makinede bir ssh süreci (~5 MB) demektir.
MAX_STREAMS = int(os.environ.get("SCREEN_MAX_STREAMS", "64"))

_SSH_OPTS = [
    "-T",
    "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null", "-o", "LogLevel=ERROR",
    "-o", "ConnectTimeout=8", "-o", "ServerAliveInterval=20", "-o", "ServerAliveCountMax=3",
    # RFB (tight/JPEG) zaten sıkıştırılmış; SSH sıkıştırması yalnız işlemci harcar.
    "-o", "Compression=no",
    "-o", "PubkeyAuthentication=no", "-o", "PreferredAuthentications=password,keyboard-interactive",
]

_streams = 0


def _lookup(device_id: int):
    """Cihaz adresi + SSH erişimi. Satırda işletim sistemi ailesi de var (os_family — bkz. unsupported)."""
    with db.connect() as conn:
        device = conn.execute(
            "SELECT host(ip) AS ip, coalesce(nullif(label, ''), hostname, host(ip)) AS name,"
            " device_os_family(id) AS os_family, device_unenroll_job(id) IS NOT NULL AS unenrolling FROM devices WHERE id = %s",
            (device_id,),
        ).fetchone()
        if not device or not device["ip"]:
            return None
        # Linux dışı ailenin ekran betiği kapalı olmayan eklentiden gelir (platforms.ext_screen_script).
        device["ext_off"] = platforms.disabled_extensions(conn)
        ssh_user, password = _device_access(conn)
        return device, ssh_user, password


def _record(device_id: int, name: str, user: str, control: bool) -> None:
    """Başarıyla açılan tek cihaz izleme/müdahale oturumunu komut loglarına ve etkinlik günlüğüne yazar."""
    what = "ekran yönetimi (fare/klavye) oturumu açıldı" if control else "ekran izleme oturumu açıldı"
    with db.connect() as conn:
        conn.execute(
            "INSERT INTO command_log (device_id, device_name, username, source, command, status)"
            " VALUES (%s, %s, %s, 'screen', %s, 'ok')",
            (device_id, name, user, what),
        )
        activity.record(conn, f"{'Ekran yönetimi' if control else 'Ekran izleme'}: {user} → {name}",
                        "warn" if control else "info")


VNC_ACTION = "vnc-install"          # actions/vnc-install — Linux'ta x11vnc, Windows'ta UltraVNC (ext/windows) kurar
# Otomatik kurulum ayarı Linux ve Windows için TEK (Ayarlar ▸ Cihaz erişimi ▸ Ekran izleme; kullanıcı isteği 2026-12-09 —
# önceki ayrı, varsayılan kapalı Windows anahtarı kaldırıldı). Program adı yalnız kapanış nedeninde (tarayıcı aileye göre
# metin seçer); görev başlığı kullanıcıya görünür, teknik ad yok.
VNC_AUTOINSTALL_KEY = "screen_vnc_autoinstall"
VNC_AUTOINSTALL_TITLE = "Ekran istemcisini kur — otomatik"
VNC_PROGRAM = {"linux": "x11vnc", "windows": "ultravnc"}
VNC_RETRY_AFTER_FAIL_MIN = 10       # başarısız otomatik kurulum bu kadar dakika yeniden denenmez
_PROGRESS_RE = re.compile(r"^İlerleme %(\d{1,3}) \(([a-z]+)\)$")


def _install_progress(conn, job_id: int, device_id: int) -> str:
    """Süren kurulumun kapanış nedeni: "job <id>[ <yüzde> <aşama>]" — vnc-install betiğinin son "İlerleme %40 (indirme)"
    satırı (job_events, canlı). İzleme penceresi bunu ev kullanıcısının anlayacağı bir ilerleme olarak gösterir
    (bkz. docker/rootfs/screen/index.html INSTALL_STAGES). WebSocket kapanış nedeni en çok 123 bayt: aşama ASCII kısa ad."""
    row = conn.execute(
        """SELECT text FROM job_events WHERE job_id = %s AND device_id = %s AND kind = 'out' AND text LIKE 'İlerleme %%'
           ORDER BY id DESC LIMIT 1""", (job_id, device_id)).fetchone()
    match = _PROGRESS_RE.match(row["text"].strip()) if row else None
    return f"job {job_id} {match.group(1)} {match.group(2)}" if match else f"job {job_id}"


def _autoinstall(device_id: int, name: str, username: str, family: str = "linux") -> tuple[int, str]:
    """Cihazda x11vnc yok (4004): ayar açıksa kurulumu arka plan görevi olarak başlatır.

    Döner: (4006, "job <id>") kurulum sürüyor/başlatıldı · (4007, "job <id>") son
    VNC_RETRY_AFTER_FAIL_MIN dakikada başarısız olmuş (sonsuz döngüye girmesin) · (4004, ...) ayar kapalı ·
    (4404, "consent") isteyen kullanıcı ekran izleme (KVKK) bildirimini onaylamamış: programı ancak onaylamış kullanıcının
    isteği kurdurur (kullanıcı isteği 2026-12-24; nginx yetki ucu onaysız bağlantıyı zaten açmaz, burada bir kez daha aranır).
    Aynı cihazın onlarca kutucuğu aynı anda buraya gelebilir: görev cihaz başına danışma kilidi
    altında, tek transaction'da açılır — yinelenen kurulum olmaz. Görev olağan "action" görevidir
    (runner çalıştırır; Görevler/komut loglarında görünür) ama arayüzde çıktı penceresi açılmaz.
    """
    program, title = VNC_PROGRAM.get(family, VNC_PROGRAM["linux"]), VNC_AUTOINSTALL_TITLE
    with db.connect() as conn:
        row = conn.execute("SELECT value FROM settings WHERE key = %s", (VNC_AUTOINSTALL_KEY,)).fetchone()
        if (row["value"] if row is not None else True) is not True:
            return 4004, program
        if conn.execute("SELECT 1 FROM users u JOIN privacy_notice_dismissals p ON p.user_id = u.id"
                        " WHERE u.username = %s AND p.notice_key = %s", (username, scope_guard.CONSENT_KEY)).fetchone() is None:
            return scope_guard.CONSENT_CLOSE_CODE, "consent"
        with conn.transaction():
            conn.execute("SELECT pg_advisory_xact_lock(hashtext('screen.vnc-install'), %s)", (device_id,))
            if unenroll_lock.job_of(conn, device_id) is not None:   # az önce kaldırılan program yeniden kurulmasın
                return unenroll_lock.CLOSE_CODE, unenroll_lock.CLOSE_REASON
            last = conn.execute(
                """SELECT j.id, t.status, j.finished_at > now() - make_interval(mins => %s) AS recent
                   FROM jobs j JOIN job_targets t ON t.job_id = j.id
                   WHERE j.type = 'action' AND j.params->>'action' = %s AND t.device_id = %s
                   ORDER BY j.id DESC LIMIT 1""",
                (VNC_RETRY_AFTER_FAIL_MIN, VNC_ACTION, device_id)).fetchone()
            if last and last["status"] in ("queued", "running"):
                return 4006, _install_progress(conn, last["id"], device_id)
            if last and last["status"] in ("failed", "unreachable") and last["recent"]:
                return 4007, f"job {last['id']}"
            user = conn.execute("SELECT id FROM users WHERE username = %s", (username,)).fetchone()
            job_id = conn.execute(
                """INSERT INTO jobs (type, title, params, created_by)
                   VALUES ('action', %s, %s, %s) RETURNING id""",
                (title, Jsonb({"action": VNC_ACTION, "values": {}, "auto": True}), user["id"] if user else None),
            ).fetchone()["id"]
            conn.execute("INSERT INTO job_targets (job_id, device_id) VALUES (%s, %s)", (job_id, device_id))
            conn.execute("SELECT pg_notify('ankamon_jobs', %s)", (str(job_id),))
            activity.record(conn, f"Ekranlar: {name} cihazında ekran paylaşım programı yok — otomatik kuruluyor")
    log.info("%s: %s yok, otomatik kurulum görevi #%s başlatıldı", name, program, job_id)
    return 4006, f"job {job_id}"


def _needs_action(device_id: int, action: str) -> tuple[int, str]:
    """Cihaz, ekran programından önce bir hazır komut istiyor (remote.needed_action): kapanış kodu ve nedeni; komut o an sürüyorsa
    nedene " running" eklenir. Otomatik kurulum denenmez: bileşen eksikken her deneme başarısız olup «otomatik kurulamadı» yazardı."""
    with db.connect() as conn:
        active = conn.execute(
            """SELECT 1 FROM jobs j JOIN job_targets t ON t.job_id = j.id
                WHERE t.device_id = %s AND j.type = 'action' AND j.params->>'action' = %s
                  AND j.status IN ('queued', 'running') AND t.status IN ('queued', 'running') LIMIT 1""", (device_id, action)).fetchone()
    return remote.CLOSE_NEEDS_ACTION, action + (" running" if active else "")


class ScreenSocket(tornado.websocket.WebSocketHandler):
    """Salt izleme (önizleme, tek cihaz izleme, sohbet) paylaşılan yayına katılır — cihaz başına tek VNC
    bağlantısı, bütün izleyicilere Ankamon'da çoğaltılır (bkz. shared_feed.py). Müdahale (control=1)
    kullanıcının kendi özel bağlantısıdır: cihazda girdi kabul eden ayrı bir x11vnc + kendi SSH tüneli."""

    proc: asyncio.subprocess.Process | None = None
    counted = False
    feed: shared_feed.ScreenFeed | None = None
    writer: asyncio.StreamWriter | None = None
    gate: vncauth.NoneGate | None = None       # Windows müdahalesi: tarayıcıyla el sıkışma (bkz. _open_private)
    cfilter: vncauth.ClientFilter | None = None   # ve tarayıcı → cihaz iletilerinin süzgeci (UltraVNC ilk kare tuzağı)
    family = "linux"
    ext_script: str | None = None
    vnc_passwords: tuple[str, str] | None = None
    screen_source = None                             # Windows ekranının ana yolunu veren eklenti modülü (ör. ext/windows RDP gölge); yoksa None → VNC
    _src_handle = None                               # müdahalede açık eklenti ekran kaynağı tutamağı (on_close'ta kapatılır)
    # Müdahale sırasında cihazın fare + dokunmatiğini tutan ve tahtada bilgi bandı açan, bu bağlantıya bağlı SSH süreci ve onu
    # canlı tutan sinyal görevi (kullanıcı isteği 2026-12-10; bkz. executor/inputlock.py session_grab_command).
    lockproc: asyncio.subprocess.Process | None = None
    lockbeat: asyncio.Task | None = None

    async def open(self, device_id: str):
        self.set_nodelay(True)
        profile = self.get_argument("q", "view")
        if profile not in remote.PROFILES:
            profile = "view"
        user = self.request.headers.get("X-Auth-User", "?")
        control = self.get_argument("control", "0") == "1"
        if control and self.request.headers.get("X-Auth-Control") != "1":
            self.close(4030, "control")
            return
        if control:
            profile = "view"
        found = await asyncio.to_thread(_lookup, int(device_id))
        if found is None:
            self.close(4001, "device")
            return
        device, ssh_user, password = found
        if device["unenrolling"]:
            self.close(unenroll_lock.CLOSE_CODE, unenroll_lock.CLOSE_REASON)
            return
        # Köprünün uzak betikleri Linux'a özgü: Windows'ta SSH'in açtığı cmd.exe x11vnc betiğini tanımayıp «… is not
        # recognized as an internal or external command, operable program or batch file» diyordu (Windows grubunun
        # Ekranlar sekmesi, kullanıcı bildirimi 2026-12-09). İşlev cihazın ailesinde tanımlı değilse SSH açılmaz.
        family = device.get("os_family") or platforms.catalog().get("default_family", "linux")
        why = platforms.unsupported_reason("screen_view", family)
        # Linux dışı aile (Windows): ekran sunucusu ve denetim betiği eklentiden (ext/windows/screen/start.ps1); eklenti
        # kapalıysa işlev yok sayılır. Sunucu parolalı — köprü cihaza özel parolayla kendisi oturum açar (bkz. vncauth.py).
        self.family = family
        self.ext_script = None
        if not why and family != "linux":
            self.ext_script = platforms.ext_screen_script(family, device.get("ext_off") or frozenset())
            if not self.ext_script:
                why = "unsupported " + platforms.label(family)
        if why:
            self.close(remote.CLOSE_UNSUPPORTED, why)
            return
        self.vnc_passwords = vncauth.passwords(int(device_id)) if self.ext_script else None
        # Windows ekranının ana yolu bir eklenti ekran kaynağından gelebilir (ör. ext/windows RDP gölge): koşulları (betik +
        # ayar) sağlayan kaynak varsa onunla açılır, olmazsa/olmadığında bugünkü VNC yoluna düşülür — yoksa davranış birebir aynı.
        self.screen_source = None
        if self.ext_script:
            self.screen_source = await asyncio.to_thread(
                ext.screen_source, family, self.ext_script, device.get("ext_off") or frozenset())
        env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "SSHPASS": password}
        target = f"{ssh_user}@{device['ip']}"
        # Önizleme kutucukları (onlarca cihaz) günlüğü doldurmasın; yalnız tek cihaz izlemesi ve
        # müdahale yazılır — ve yalnız ekran paylaşımı gerçekten başladıysa (başarısız denemeler değil).
        # nolog=1: Cihazlar sayfasının "Ekranlar" önizleme sekmesi (kullanıcı isteği: önizleme komut
        # loguna yansımaz — oradan tam ekrana büyütülen kutucuk da). Müdahale her durumda yazılır.
        nolog = self.get_argument("nolog", "0") == "1"
        if self.get_argument("wake", "0") == "1":
            await self._wake_logon(device, env, target)
            return
        if control:
            await self._open_private(int(device_id), device, user, env, target)
            return

        def measure(step: str):
            """Oturum durumunun yeniden ölçümü (konsolda oturum yokken — bkz. shared_feed._recheck): yayın kurulmaz."""
            return self._start_remote(int(device_id), device, user, env, target, step, False)

        async def opener(feed):
            # Yeni yayın eşzamanlı akış sınırına sayılır (kendisi zaten listede).
            if _streams + shared_feed.active_count() - 1 >= MAX_STREAMS:
                raise shared_feed.FeedRefused(4029, "limit")
            step = feed.key[1]   # tazelenen yayın istenenden büyük basamakta olabilir (bkz. shared_feed._shared_key)
            if self.screen_source is not None:
                # Ana yol: eklenti ekran kaynağı (ör. RDP gölge). Kaynak konteyner-içi RFB sunar; çoğaltıcı ona bağlanır
                # (local_upstream). Oturum yok / kaynak açılamadı → handle None, aşağıdaki VNC yoluna düşülür (session daima
                # None: kaynak yalnız açık oturumda, giriş ekranı VNC'nin işi).
                handle = await self._source_open(target, env, False)
                if handle is not None:
                    # Kaynak kendi etiketini verir (ör. "rdp"); tarayıcıya masaüstü adıyla gider (bkz. shared_feed, remote.desktop_name).
                    await feed.start(handle.port, remote.PROFILES[step]["wait"], handle.dim, None, env,
                                     local_upstream=handle.port, extra_procs=handle.procs,
                                     scale=self._reflect_scale(step, handle.dim), session=None,
                                     source_label=getattr(handle, "source", None))
                    return
            port, dim, session = await measure(step)
            try:
                # Bugünkü VNC yolu (Linux x11vnc / Windows UltraVNC yedeği): kaynak etiketi "vnc".
                await feed.start(port, remote.PROFILES[step]["wait"], dim,
                                 ["sshpass", "-e", "ssh", *_SSH_OPTS, "-W", f"127.0.0.1:{port}", target], env,
                                 vnc_password=self.vnc_passwords[1] if self.vnc_passwords else None,
                                 scale=self._reflect_scale(step, dim) if self.vnc_passwords else None, session=session,
                                 source_label="vnc")
            except shared_feed.FeedRefused as e:
                # Oturum yokken sunucu bağlantıyı hemen kapatıyorsa giriş ekranı yakalanamıyor (ör. dizüstünün kapağı kapalı,
                # ekran kapalı: UltraVNC ekran boyutunu bozuk okuyup «Desktop init failed» der — fanpc 2026-12-13).
                if session and e.code == 4005:
                    raise shared_feed.FeedRefused(remote.CLOSE_NO_SESSION, "nodisplay") from None
                raise

        try:
            feed = await shared_feed.join(int(device_id), profile, self.get_argument("fresh", "0") == "1",
                                          device["name"], opener, self.get_argument("down", "0") == "1", measure)
        except shared_feed.FeedRefused as e:
            self.close(e.code, e.reason)
            return
        self.feed = feed
        if self.ws_connection is None:   # tarayıcı bu arada kapattı
            self._leave()
            return
        try:
            reader, self.writer = await asyncio.open_connection("127.0.0.1", feed.port)
        except OSError:
            self._leave()
            self.close(shared_feed.CLOSE_FEED_ENDED, "feed")
            return
        feed.track(self.writer)
        if profile == "view" and not nolog:
            await asyncio.to_thread(_record, int(device_id), device["name"], user, False)
        asyncio.ensure_future(self._pump_shared(reader, device["name"]))

    async def _wake_logon(self, device: dict, env: dict, target: str):
        """Önizleme kutucuğuna basıldı, cihazda oturum yok (Windows): sönmüş karşılama ekranı bir kez uyandırılır, bağlantı
        hemen kapanır (bkz. logon_wake.py). Yalnız parolalı ekran sunucusu olan aile (Windows) için; görüntü akışı açılmaz.
        Ekran sunucusu konsolu 5900'de dinler (bkz. ext/windows/screen/start.ps1); parolası önizleme akışı kurulurken
        start.ps1'in yazdığıdır — kutucuk canlı olduğundan günceldir."""
        if not self.vnc_passwords:
            self.close(remote.CLOSE_UNSUPPORTED, "wake")
            return
        try:
            await logon_wake.nudge(["sshpass", "-e", "ssh", *_SSH_OPTS, "-W", "127.0.0.1:5900", target], env,
                                   self.vnc_passwords[0])
        except (vncauth.VncAuthError, ConnectionError, OSError, TimeoutError) as e:
            log.info("%s: karşılama ekranı uyandırılamadı: %s", device["name"], getattr(e, "reason", None) or type(e).__name__)
            if self.ws_connection is not None:
                self.close(4005, "wake")
            return
        if self.ws_connection is not None:
            self.close(1000, "woke")

    @staticmethod
    def _reflect_scale(profile: str, dim: str | None) -> str | None:
        """Windows'ta ekran sunucusu görüntüyü küçültmez (Linux'ta x11vnc -scale cihazda küçültür): profilin en büyük
        genişliğinden genişse çoğaltıcı küçültür — önizleme kutucuğu tarayıcıya tam çözünürlük taşımasın."""
        width = int(dim.split("x")[0]) if dim else 0
        limit = int(remote.PROFILES[profile]["max_width"])
        return f"{limit}/{width}" if width > limit else None

    async def _source_open(self, target: str, env: dict, control: bool):
        """Windows ekranının ana yolu bir eklenti ekran kaynağından (ör. ext/windows RDP gölge): bir tutamak döner (konteyner-içi
        RFB portu + süreçler: .port .dim .procs + async close(); isteğe bağlı .source = kaynak etiketi, ör. "rdp" — tarayıcıya
        masaüstü adıyla gider) ya da uymuyorsa None → çağıran bugünkü VNC yoluna düşer."""
        return await self.screen_source.open(self.family, self.ext_script, target, env,
                                             ["sshpass", "-e", "ssh", *_SSH_OPTS], self.vnc_passwords[0], control)

    async def _pump_source(self, reader: asyncio.StreamReader):
        """Müdahalede eklenti ekran kaynağı yolu: kaynağın konteyner-içi RFB'si → WebSocket. Tarayıcı → kaynak yönü
        on_message'ta self.writer ile gider (kaynak standart RFB girdisini kabul eder; gate/cfilter gerekmez — düz loopback)."""
        try:
            while data := await reader.read(65536):
                await self.write_message(data, binary=True)
        except (tornado.websocket.WebSocketClosedError, ConnectionError, OSError):
            pass
        if self.ws_connection is not None:
            self.close(shared_feed.CLOSE_FEED_ENDED, "source")

    async def _start_remote(self, device_id: int, device: dict, user: str, env: dict, target: str,
                            profile: str, control: bool) -> tuple[int, str | None, str | None]:
        """Cihazda ekran sunucusunu hazırlar (Linux: x11vnc'yi 127.0.0.1'inde başlatır; Windows: UltraVNC hizmetini denetler);
        (port, gerçek çözünürlük, oturum durumu) döner — oturum durumu None (oturum açık) ya da "nosession" / "remote:<k1,k2>"
        (konsolda oturum yok; akış giriş/kilit ekranını gösterir). Hata: FeedRefused."""
        if self.ext_script:
            command = remote.ext_start_command(self.ext_script, self.family, self.vnc_passwords)
        else:
            command = remote.start_command(profile, control)
        start, out, err = await self._ssh(target, command, env)
        text = out.decode(errors="replace")
        port = remote.parse_port(text)
        if start.returncode != 0 or port is None:
            # Varsayılan kabuğu PowerShell olan Windows'ta dış kabuk stderr'e CLIXML ilerleme kaydı basar («#< CLIXML»,
            # «<Objs Version=…»): hata değil; ipucu olarak tarayıcıya gitmesin.
            err_text = "\n".join(ln for ln in err.decode(errors="replace").splitlines()
                                 if not ln.startswith(("#< CLIXML", "<Objs "))).strip()
            code, reason = self._close_reason(start.returncode or 4, err_text)
            need = await self._needed_action(target, env) if code == 4004 else None
            if need:
                code, reason = await asyncio.to_thread(_needs_action, device_id, need)
            elif code == 4004:
                # Cihaz ağda ve SSH çalışıyor ama ekran programı (x11vnc / UltraVNC) yok: ayara göre arka planda kur.
                code, reason = await asyncio.to_thread(_autoinstall, device_id, device["name"], user, self.family)
            else:
                log.info("%s: ekran paylaşımı başlatılamadı (çıkış %s): %s", device["name"], start.returncode, err_text[-200:])
            raise shared_feed.FeedRefused(code, reason)
        if remote.remote_session_users(text) and (session_port := await self._remote_session_port(target, env)):
            # Oturum uzak masaüstünde: eklentinin ikinci betiği ekran sunucusunun bir kopyasını o oturumda açar (UltraVNC
            # hizmeti yalnız konsolun karşılama/giriş ekranını yakalar). Önizleme, büyük pencere ve müdahale o oturumu
            # gösterir (kullanıcı isteği 2026-12-13, eanpc). Gerçek çözünürlük bilinmez: VNC el sıkışması bildirir.
            return session_port, None, None
        session = None
        if remote.no_session(text):
            # Konsolda oturum yok (Windows giriş/kilit ekranı): önizleme de bu ekranı gösterir (kullanıcı isteği 2026-12-13;
            # ekran tarama kipinde — [poll] EnableDriver=0 — UltraVNC giriş/kilit ekranını yakalıyor, eskiden düz mavi
            # gelirdi). Durum tarayıcıya masaüstü adıyla gider (shared_feed): kutucuk çift tıklamada hesap seçip oturum
            # açmayı önerir. Oturum başka yerde (bağlantısı kesik) ise "remote:<kullanıcılar>".
            users = remote.remote_session_users(text)
            session = ("remote:" + ",".join(users))[:80] if users is not None else "nosession"
        return port, remote.parse_dim(text), session

    async def _ssh(self, target: str, command: str, env: dict, timeout: float = 30):
        proc = await asyncio.create_subprocess_exec(
            "sshpass", "-e", "ssh", *_SSH_OPTS, target, command,
            stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
            env=env,
        )
        try:
            out, err = await asyncio.wait_for(proc.communicate(), timeout=timeout)
        except asyncio.TimeoutError:
            proc.kill()
            raise shared_feed.FeedRefused(4002, "timeout")
        return proc, out, err

    async def _needed_action(self, target: str, env: dict) -> str | None:
        """Program yok: cihaz onu kurabilecek durumda mı (eklentinin screen/needs betiği). Döner: önce çalışması gereken hazır komut."""
        path = remote.needs_script(self.ext_script) if self.ext_script else None
        if not path:
            return None
        try:
            proc, out, _err = await self._ssh(target, remote.ext_start_command(path, self.family, self.vnc_passwords), env)
        except shared_feed.FeedRefused:
            return None
        return remote.needed_action(out.decode(errors="replace")) if proc.returncode == 0 else None

    async def _remote_session_port(self, target: str, env: dict) -> int | None:
        """Eklentinin screen/session.<uzantı> betiği (start betiğinin yanında; yoksa None): uzak masaüstü oturumunda ekran
        sunucusunun kopyasını başlatır, «PORT=<n>» yazar. Başaramazsa None — köprü «oturum uzak masaüstünde» der."""
        path = remote.session_script(self.ext_script) if self.ext_script else None
        if not path:
            return None
        try:
            proc, out, err = await self._ssh(target, remote.ext_start_command(path, self.family, self.vnc_passwords), env)
        except shared_feed.FeedRefused:
            return None
        port = remote.parse_port(out.decode(errors="replace"))
        if proc.returncode != 0 or port is None:
            log.info("%s: uzak masaüstü oturumunun ekranı açılamadı (çıkış %s): %s", target.rsplit("@", 1)[-1],
                     proc.returncode, err.decode(errors="replace")[-200:])
            return None
        return port

    async def _open_private(self, device_id: int, device: dict, user: str, env: dict, target: str):
        """Müdahale: yalnız bu kullanıcının bağlantısı (girdi kabul eden x11vnc + kendi SSH tüneli)."""
        global _streams
        if _streams + shared_feed.active_count() >= MAX_STREAMS:
            self.close(4029, "limit")
            return
        _streams += 1
        self.counted = True
        if self.screen_source is not None:
            # Müdahale ana yolu: eklenti ekran kaynağı (yönet; ör. RDP gölge). Kaynak konteyner-içi RFB'yi girdi kabul ederek
            # sunar; tarayıcı doğrudan ona bağlanır (düz RFB, loopback — gate/cfilter yok). Oturum yok / kaynak açılamadı →
            # handle None, aşağıdaki UltraVNC müdahale yoluna düşülür. (Linux fare/dokunmatik kilidi Windows'ta yok.)
            handle = await self._source_open(target, env, True)
            if handle is not None:
                self._src_handle = handle
                self.session_state = None
                if self.ws_connection is None:
                    await handle.close()
                    return
                await asyncio.to_thread(_record, device_id, device["name"], user, True)
                try:
                    reader, self.writer = await asyncio.open_connection("127.0.0.1", handle.port)
                except OSError:
                    await handle.close()
                    self._src_handle = None
                    self.close(4005, "source")
                    return
                asyncio.ensure_future(self._pump_source(reader))
                return
        try:
            port, _dim, self.session_state = await self._start_remote(device_id, device, user, env, target, "view", True)
        except shared_feed.FeedRefused as e:
            self.close(e.code, e.reason)
            return
        if self.ws_connection is None:  # tarayıcı bu arada kapattı; x11vnc -timeout ile kendisi biter
            return
        await asyncio.to_thread(_record, device_id, device["name"], user, True)
        # Standart SSH tüneli: stdin/stdout doğrudan x11vnc'nin TCP bağlantısıdır.
        self.proc = await asyncio.create_subprocess_exec(
            "sshpass", "-e", "ssh", *_SSH_OPTS, "-W", f"127.0.0.1:{port}", target,
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
            env=env,
        )
        if self.vnc_passwords:
            # Windows: cihazdaki parolalı sunucuya tam yetki parolasıyla köprü oturum açar; tarayıcıya «güvenlik yok»
            # sunulur (NoneGate, on_message) — parola tarayıcıya hiç gitmez.
            try:
                await vncauth.upstream_login(self.proc.stdout, self.proc.stdin, self.vnc_passwords[0])
            except (vncauth.VncAuthError, ConnectionError, OSError) as e:
                code, reason = (e.code, e.reason) if isinstance(e, vncauth.VncAuthError) else (4005, "vnc-closed")
                log.info("%s: cihazdaki VNC sunucusuna oturum açılamadı: %s", device["name"], reason)
                if self.proc.returncode is None:
                    self.proc.kill()
                if self.ws_connection is not None:
                    self.close(code, reason)
                return
            if self.ws_connection is None:
                self.proc.kill()
                return
            self.gate = vncauth.NoneGate()
            self.cfilter = vncauth.ClientFilter(vncauth.CONTROL_DROP_ENCODINGS)
            try:
                await self.write_message(self.gate.greeting(), binary=True)
            except tornado.websocket.WebSocketClosedError:   # tarayıcı tam bu sırada kapattı: olağan son
                if self.proc.returncode is None:
                    self.proc.kill()
                return
        elif self.family == "linux":
            await self._start_input_lock(device["name"], env, target)
        asyncio.ensure_future(self._pump(device["name"]))

    async def _start_input_lock(self, name: str, env: dict, target: str):
        """Müdahale başladı (yalnız Linux): cihazın fare + dokunmatiği kilitlenir, klavye açık kalır; tahtanın ekranında
        «uzaktan yönetiliyor» bandı açılır (kullanıcı isteği 2026-12-10). En iyi çaba: kurulamazsa müdahale yine çalışır.
        Kilit bu bağlantıya bağlıdır — on_close bırakır; köprü çökerse ya da ağ koparsa cihazdaki betik kendisi bırakır."""
        try:
            self.lockproc = await asyncio.create_subprocess_exec(
                "sshpass", "-e", "ssh", *_SSH_OPTS, target, inputlock.session_grab_command(),
                stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
                env=env,
            )
        except Exception as e:
            log.info("%s: müdahale fare/dokunmatik kilidi başlatılamadı: %s", name, e)
            return
        self.lockbeat = asyncio.ensure_future(self._lock_heartbeat(self.lockproc))
        if self.ws_connection is None:   # tarayıcı bu arada kapattı (on_close kilitten önce çalıştı): hemen bırak
            self._release_input_lock()

    @staticmethod
    async def _lock_heartbeat(proc: asyncio.subprocess.Process):
        """Cihazdaki kilit betiğine SESSION_BEAT saniyede bir sinyal: gelmezse (ağ koptu) betik SESSION_QUIET sonra bırakır."""
        try:
            while proc.returncode is None and proc.stdin and not proc.stdin.is_closing():
                proc.stdin.write(b".")
                await proc.stdin.drain()
                await asyncio.sleep(inputlock.SESSION_BEAT)
        except (ConnectionError, OSError, RuntimeError):
            pass

    def _release_input_lock(self):
        """Müdahale bitti: kilit hemen bırakılır — stdin kapanır (uzak betik EOF görür) ve yerel ssh öldürülür."""
        beat, self.lockbeat = self.lockbeat, None
        if beat is not None:
            beat.cancel()
        lock, self.lockproc = self.lockproc, None
        if lock is not None and lock.returncode is None:
            try:
                if lock.stdin and not lock.stdin.is_closing():
                    lock.stdin.close()
            except Exception:
                pass
            lock.kill()

    async def _pump_shared(self, reader: asyncio.StreamReader, name: str):
        """Çoğaltıcı → WebSocket. Yayın biterse tarayıcı 4010 ile hemen yeniden bağlanır (yeni yayın kurulur);
        yayın hemen bittiyse (cihazda sorun) 4005 — olağan aralıkla yeniden denenir, döngüye girmez."""
        feed = self.feed
        try:
            while data := await reader.read(65536):
                await self.write_message(data, binary=True)
        except (tornado.websocket.WebSocketClosedError, ConnectionError, OSError):
            pass
        if self.ws_connection is None:
            return
        short = asyncio.get_running_loop().time() - feed.started < 5
        self.close(4005 if short else shared_feed.CLOSE_FEED_ENDED, "feed")

    async def _pump(self, name: str):
        """SSH stdout → WebSocket. write_message beklenir: yavaş istemci akışı doğal olarak frenler."""
        proc = self.proc
        sent = 0
        try:
            while True:
                data = await proc.stdout.read(65536)
                if not data:
                    break
                sent += len(data)
                await self.write_message(data, binary=True)
        except tornado.websocket.WebSocketClosedError:
            pass
        finally:
            rc = await proc.wait()
            err = (await proc.stderr.read()).decode(errors="replace").strip()
        if self.ws_connection is None:  # istemci kapattı; olağan son
            return
        code, reason = self._close_reason(rc, err)
        if getattr(self, "session_state", None) and sent < 4096:
            # Oturum yokken sunucu görüntü vermeden kapattı: giriş ekranı yakalanamıyor (ekran kapalı; bkz. opener).
            # Kısa aralıklı yeniden deneme UltraVNC'nin geçici engeline (4012) yol açıyordu.
            code, reason = remote.CLOSE_NO_SESSION, "nodisplay"
        if code != 1000:
            log.info("%s: akış bitti (çıkış %s, %d bayt): %s", name, rc, sent, err[-200:])
        self.close(code, reason)

    @staticmethod
    def _close_reason(rc: int, err: str) -> tuple[int, str]:
        if rc == 0:
            return 1000, ""
        if rc == remote.EXIT_NO_X11VNC:
            return 4004, "x11vnc"
        if rc == remote.EXIT_NO_DISPLAY:
            return 4009, "nodisplay"
        if rc == remote.EXIT_START_FAILED:
            hint = err.splitlines()[-1] if err else "x11vnc"
            return 4005, hint.encode("ascii", "replace").decode()[:100]
        if rc in (5, 6):  # sshpass: parola reddedildi / anahtar sorunu
            return 4003, "auth"
        if rc == 255 and unenroll_lock.TEXT[:20] in err:   # bağlantı kapısı reddetti (ankamon-sshpass.sh)
            return unenroll_lock.CLOSE_CODE, unenroll_lock.CLOSE_REASON
        if rc == 255:
            # Anahtarı reddeden cihazda da ssh 255 ile çıkar; «kapalı ya da ağda değil» denmesin (kullanıcı bildirimi 2026-12-26).
            return (4003, "key") if "Permission denied" in err else (4002, "ssh")
        # Kısa, ASCII bir ipucu (kapanış nedeni 123 baytla sınırlı).
        hint = err.splitlines()[-1] if err else f"exit {rc}"
        return 4005, hint.encode("ascii", "replace").decode()[:100]

    def on_message(self, message):
        data = message if isinstance(message, bytes) else message.encode()
        if self.gate is not None and not self.gate.done:
            try:
                reply, data = self.gate.feed(data)
            except vncauth.VncAuthError as e:
                self.close(e.code, e.reason)
                return
            if reply:
                self.write_message(reply, binary=True)
            if not data:
                return
        if self.writer is not None:
            if not self.writer.is_closing():
                self.writer.write(data)   # izleyicinin RFB istekleri (çoğaltıcı salt izlemedir)
            return
        proc = self.proc
        if proc and proc.returncode is None and proc.stdin and not proc.stdin.is_closing():
            proc.stdin.write(self.cfilter.feed(data) if self.cfilter else data)

    def _leave(self):
        feed, self.feed = self.feed, None
        if feed is not None:
            if self.writer is not None:
                feed.untrack(self.writer)
                self.writer.close()
            shared_feed.leave(feed)

    def on_close(self):
        global _streams
        self._leave()
        if self.counted:
            self.counted = False
            _streams -= 1
        proc = self.proc
        if proc and proc.returncode is None:
            proc.kill()  # SSH kapanınca cihazdaki x11vnc stdin'i kapanır ve kendiliğinden çıkar
        src, self._src_handle = self._src_handle, None
        if src is not None:
            # Müdahalede açık eklenti ekran kaynağı yolu: kaynak düz RFB'yi feed'siz sunduğundan writer'ı _leave kapatmaz;
            # burada kapatıp ssh -L + kaynak süreçlerini öldür (paylaşılan yayında ise süreçler feed.stop/extra_procs ile ölür).
            if self.writer is not None and not self.writer.is_closing():
                self.writer.close()
            asyncio.ensure_future(src.close())
        self._release_input_lock()


async def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
    # Kilitlenen/kapanan Ankamon oturumunun açık bağlantıları (ekran, görev yöneticisi, sohbet, ses, eklentiler) kesilir
    # (kullanıcı isteği 2026-11-27 — bkz. session_lock_guard); kilitliyken sürmesini bildiren eklenti akışı dışında (2026-12-29).
    session_lock_guard.install()
    scope_guard.install()   # izlerken varlık grubu yetkisi alınan kullanıcının bağlantısı kapanır
    app = tornado.web.Application(
        [(r"/screen/ws/(\d+)", ScreenSocket),
         # Ekranlar sekmesinin "Başarım" görünümü (htop üst panelleri, saniyelik) — bkz. perf.py.
         (r"/screen/ws/perf/(\d+)", perf.PerfSocket, {"lookup": _lookup, "ssh_opts": _SSH_OPTS}),
         # Cihazlar/Ekranlar sağ menüsü "Görev yöneticisi" (canlı SSH + cihazda ajan) — bkz. taskmgr.py.
         (r"/screen/ws/taskmgr/(\d+)", taskmgr.TaskMgrSocket, {"lookup": _lookup, "ssh_opts": _SSH_OPTS}),
         # Ekran penceresindeki hoparlör düğmesi (bkz. audio.py) ve sağ menü "Sohbet" (bkz. chat.py).
         (r"/screen/ws/audio/(\d+)", audio.AudioSocket, {"lookup": _lookup, "ssh_opts": _SSH_OPTS}),
         (r"/screen/ws/chat/(\d+)", chat.ChatSocket, {"lookup": _lookup, "ssh_opts": _SSH_OPTS})]
        # Eklentilerin ek yolları (ör. Wi-Fi Monitör — ext/wifi; mikrofon/kamera): ext/<ad>/worker/screen_routes.py ROUTES(lookup, ssh_opts).
        + ext.screen_routes(_lookup, _SSH_OPTS),
        # Ölü tarayıcı bağlantıları (sekme çökmesi, ağ kopması) ssh süreçlerini sonsuza dek tutmasın.
        websocket_ping_interval=30,
        websocket_ping_timeout=60,
    )
    app.listen(PORT, address="127.0.0.1", xheaders=True)
    log.info("ekran köprüsü 127.0.0.1:%d (en çok %d akış)", PORT, MAX_STREAMS)
    await asyncio.Event().wait()


if __name__ == "__main__":
    asyncio.run(main())
