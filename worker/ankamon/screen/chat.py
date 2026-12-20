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

"""Sağ menü "Sohbet": Ankamon kullanıcısı ile cihazdaki kişi arasında canlı yazışma (ws /screen/ws/chat/<cihaz id>).

Cihaz başına TEK sohbet merkezi: birden çok tarayıcı penceresi aynı sohbeti görür, cihazda tek pencere (chat_agent.py, tek
SSH oturumu) açılır. Cihaza port açılmaz, kurulum yapılmaz: ajan SSH üstünden stdin/stdout ile konuşur. Her ileti gönderilir
gönderilmez `chat_messages`'a yazılır (Oturumlar ▸ Sohbet geçmişi). Son pencere kapanınca cihazdaki pencere de kapanır.
Ajan düşerse (oturum değişti → 75, cihaz kapandı) pencere açık kaldıkça birkaç saniyede bir yeniden başlatılır.

Çoklu cihaz sohbeti (kullanıcı isteği 2026-11-23): tarayıcıdaki tek pencere her cihaza ayrı bağlantı açar; merkez cihaz başına
kalır, geçmiş her cihaz için ayrı yazılır.

Cihazdaki pencerenin ayarları (`opts`): reply — karşı taraf yanıt yazabilir mi (kapalıyken yazma kutusu ve Gönder düğmesi
görünmez); size — small|medium|large|full; font — punto (0: sistemin). Bağlantı adresinin sorgusunda (?reply=0&size=…&font=…)
ilk değer, sohbet sırasında {"t":"opts", …} ile değişiklik gelir; merkez son değeri tutar, ajana hemen ve her yeniden
başlamada iletir, bütün pencerelere {"t":"opts", …} yayar. Sorgusuz eski arayüz bugünkü davranışı alır (yanıt açık).

Yetki: nginx /screen/ws/chat/ → "devices.chat". Tarayıcı iletileri: {"text": "...", "k": "<isteğe bağlı eş anahtarı>"} /
{"t":"opts", reply, size, font}. Sunucu iletileri: {"t":"msg", id, direction, author, text, at[, k]} (k: aynı gönderimin
öteki cihazlardaki kopyalarını çoklu pencere tek satırda toplar) / {"t":"status", "state":"online|closed|offline", "detail"} /
{"t":"opts", reply, size, font}. Kapanış kodları: 4001 cihaz yok · 4029 sınır aşıldı.
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import shlex

import tornado.websocket

from .. import activity, db, platforms
from ..executor.cast import _FIND_DISPLAY

log = logging.getLogger("ankamon.screen.chat")

MAX_DEVICES = int(os.environ.get("CHAT_MAX_DEVICES", "64"))
HISTORY = 100
RETRY_SECONDS = 5
EXIT_VT_CHANGED = 75
EXIT_NO_GUI = 46
EXIT_UNSUPPORTED = 31
CHAT_WINDOW_SIZES = ("small", "medium", "large", "full")
CHAT_FONT_RANGE = (6, 72)

_AGENT = open(os.path.join(os.path.dirname(__file__), "chat_agent.py"), encoding="utf-8").read()
_REMOTE = _FIND_DISPLAY + r"""
python3 -c 'import gi; gi.require_version("Gtk", "3.0"); from gi.repository import Gtk' 2>/dev/null || { echo NO_GUI >&2; exit 46; }
export DISPLAY="$D" HOME=/tmp NO_AT_BRIDGE=1
[ -n "$A" ] && export XAUTHORITY="$A"
echo "U $U"
exec python3 -u -c "import base64,sys;exec(compile(base64.b64decode(sys.argv[1]),'ankamon-chat','exec'))" """ + base64.b64encode(_AGENT.encode()).decode()


def _remote_cmd(opts: dict) -> str:
    """Uzak komut + ajanın ilk pencere ayarları (argv[2], JSON): pencere ilk çizimde doğru boyut/punto/yanıt durumunda açılır."""
    return _REMOTE + " " + shlex.quote(json.dumps(opts, separators=(",", ":")))


def _windows_agent(device: dict, family: str, opts: dict) -> tuple[str, bytes] | None:
    """Linux dışı ailede (SSH komutu, girdinin başı): eklentinin chat/agent betiği; pencere betiği ve ilk ayarlar base64 gömülür.
    Aile desteklenmiyorsa None (kullanıcı isteği 2026-12-20)."""
    if platforms.unsupported_reason("chat", family) or platforms.shell(family) != "powershell":
        return None
    found = platforms.ext_chat_scripts(family, device.get("ext_off") or frozenset())
    if found is None:
        return None
    with open(found[0], encoding="utf-8") as fh:
        agent = fh.read()
    with open(found[1], "rb") as fh:
        window = fh.read()
    return platforms.powershell_agent(agent.replace("'__OPTS__'", "'" + base64.b64encode(json.dumps(opts).encode()).decode() + "'")
                                      .replace("'__WINDOW__'", "'" + base64.b64encode(window).decode() + "'"))


_hubs: dict[int, "Hub"] = {}


def _save(device_id: int, name: str, session: str | None, direction: str, author: str, body: str) -> dict:
    with db.connect() as conn:
        row = conn.execute(
            """INSERT INTO chat_messages (device_id, device_name, session_username, direction, author, body)
               VALUES (%s, %s, %s, %s, %s, %s) RETURNING id, extract(epoch FROM sent_at)::bigint AS at""",
            (device_id, name, session, direction, author, body)).fetchone()
    return {"t": "msg", "id": row["id"], "direction": direction, "author": author, "text": body, "at": row["at"]}


def _history(device_id: int) -> list[dict]:
    with db.connect() as conn:
        rows = conn.execute(
            """SELECT id, direction, author, body, extract(epoch FROM sent_at)::bigint AS at FROM chat_messages
               WHERE device_id = %s ORDER BY id DESC LIMIT %s""", (device_id, HISTORY)).fetchall()
    return [{"t": "msg", "id": r["id"], "direction": r["direction"], "author": r["author"], "text": r["body"], "at": r["at"]}
            for r in reversed(rows)]


def chat_window_opts(raw: dict, base: dict | None = None) -> dict:
    """Tarayıcıdan gelen pencere ayarlarını süzer; eksik alanlar `base`ten (yoksa bugünkü davranıştan) gelir."""
    out = dict(base or {"reply": True, "size": "medium", "font": 0})
    if "reply" in raw:
        out["reply"] = str(raw["reply"]).lower() not in ("0", "false", "no", "")
    if raw.get("size") in CHAT_WINDOW_SIZES:
        out["size"] = raw["size"]
    if "font" in raw:
        try:
            font = int(raw["font"])
        except (TypeError, ValueError):
            font = out["font"]
        out["font"] = 0 if font <= 0 else max(CHAT_FONT_RANGE[0], min(CHAT_FONT_RANGE[1], font))
    return out


def _opened(name: str, user: str) -> None:
    with db.connect() as conn:
        activity.record(conn, f"Sohbet: {user} → {name}")


class Hub:
    def __init__(self, device_id: int, lookup, ssh_opts):
        self.device_id = device_id
        self._lookup = lookup
        self._ssh_opts = ssh_opts
        self.clients: set = set()
        self.proc = None
        self.name = "?"
        self.session: str | None = None
        self.family = "linux"
        self.task = None
        self.status = {"t": "status", "state": "offline", "detail": "Bağlanılıyor…"}
        self.sent_now: list[dict] = []   # bu oturumun iletileri: ajan yeniden başlarsa pencereye yeniden yazılır
        self.opts = chat_window_opts({})

    def set_opts(self, raw: dict) -> None:
        """Cihazdaki pencerenin ayarları değişti: ajana hemen, bütün tarayıcı pencerelerine bilgi olarak."""
        self.opts = chat_window_opts(raw, self.opts)
        self._write_agent({"t": "opts", **self.opts})
        self.broadcast({"t": "opts", **self.opts})

    def broadcast(self, msg: dict) -> None:
        text = json.dumps(msg, ensure_ascii=False)
        for client in list(self.clients):
            try:
                client.write_message(text)
            except tornado.websocket.WebSocketClosedError:
                self.clients.discard(client)

    def set_status(self, state: str, detail: str = "") -> None:
        self.status = {"t": "status", "state": state, "detail": detail}
        self.broadcast(self.status)

    def ensure_running(self) -> None:
        if self.task is None or self.task.done():
            self.task = asyncio.ensure_future(self._loop())

    async def _loop(self) -> None:
        while self.clients:
            rc, err = await self._run_agent()
            if not self.clients:
                break
            if rc == EXIT_VT_CHANGED:
                continue            # oturum değişti: hemen yeni ekranda
            if rc == EXIT_NO_GUI or "NO_GUI" in err:
                self.set_status("offline", "Cihazda sohbet penceresi açılamıyor" +
                                (" (python3-gi yok)." if self.family == "linux" else "."))
            elif rc == EXIT_UNSUPPORTED:
                self.set_status("offline", "Bu cihazın işletim sisteminde sohbet desteklenmiyor (Windows için Windows eklentisi gerekir).")
            elif rc == 5:
                self.set_status("offline", "Uzaktan yönetim bağlantısında giriş reddedildi.")
            else:
                self.set_status("offline", "Cihaza ulaşılamıyor; yeniden deneniyor…")
            await asyncio.sleep(RETRY_SECONDS)
        _hubs.pop(self.device_id, None)

    async def _run_agent(self) -> tuple[int | None, str]:
        found = await asyncio.to_thread(self._lookup, self.device_id)
        if found is None:
            self.set_status("offline", "Cihaz bulunamadı.")
            await asyncio.sleep(RETRY_SECONDS)
            return None, ""
        device, ssh_user, password = found
        self.name = device["name"]
        self.family = device.get("os_family") or "linux"
        head = b""
        if self.family == "linux":
            remote = _remote_cmd(self.opts)
        else:
            built = await asyncio.to_thread(_windows_agent, device, self.family, dict(self.opts))
            if built is None:
                return EXIT_UNSUPPORTED, ""
            remote, head = built
        env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "SSHPASS": password}
        proc = await asyncio.create_subprocess_exec(
            "sshpass", "-e", "ssh", *self._ssh_opts, f"{ssh_user}@{device['ip']}", remote,
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE, env=env,
        )
        if head:
            proc.stdin.write(head)
        self.proc = proc
        try:
            while True:
                raw = await proc.stdout.readline()
                if not raw:
                    break
                await self._from_device(raw.decode("utf-8", "replace").strip())
        finally:
            self.proc = None
            if proc.returncode is None:
                proc.kill()
            rc = await proc.wait()
        return rc, (await proc.stderr.read()).decode("utf-8", "replace")

    async def _from_device(self, line: str) -> None:
        if line.startswith("U "):
            # Giriş ekranının kullanıcısı (lightdm) oturum değildir.
            name = line[2:].strip()
            self.session = name if name and name != "lightdm" else None
            return
        try:
            msg = json.loads(line)
        except ValueError:
            return
        if msg.get("t") == "ready":
            who = f" — oturum: {self.session}" if self.session else " — giriş ekranı"
            self.set_status("online", "Cihazda sohbet penceresi açık" + who)
            self._write_agent({"t": "opts", **self.opts})
            for old in self.sent_now[-20:]:
                self._write_agent({"t": "msg", "author": old["author"], "text": old["text"]})
        elif msg.get("t") == "wait":
            self.set_status("offline", "Cihazda oturum açmış kullanıcı yok; oturum açılınca sohbet penceresi görünür.")
        elif msg.get("t") == "closed":
            self.set_status("closed", "Cihazdaki kişi pencereyi kapattı; yeni iletiyle yeniden açılır.")
        elif msg.get("t") == "msg" and msg.get("text"):
            author = self.session or "Cihaz"
            saved = await asyncio.to_thread(_save, self.device_id, self.name, self.session, "in", author, str(msg["text"])[:4000])
            self.sent_now.append(saved)
            self.broadcast(saved)

    def _write_agent(self, msg: dict) -> None:
        proc = self.proc
        if proc and proc.returncode is None and proc.stdin and not proc.stdin.is_closing():
            # ASCII: Windows'ta satır dış kabuktan OEM kod sayfasıyla geçer (bkz. platforms.powershell_stream_command).
            proc.stdin.write((json.dumps(msg) + "\n").encode())

    async def from_browser(self, user: str, text: str, key: str = "") -> None:
        saved = await asyncio.to_thread(_save, self.device_id, self.name, self.session, "out", user, text)
        self.sent_now.append(saved)
        self.broadcast({**saved, "k": key} if key else saved)
        self._write_agent({"t": "msg", "author": user, "text": text})

    def client_left(self, client) -> None:
        self.clients.discard(client)
        if not self.clients and self.proc and self.proc.returncode is None:
            self._write_agent({"t": "end"})
            proc = self.proc
            # Pencere bildirimi göstersin, sonra SSH kapanır (ajan kendisi de kapanır).
            asyncio.get_event_loop().call_later(2, lambda: proc.returncode is None and proc.kill())


class ChatSocket(tornado.websocket.WebSocketHandler):
    hub: Hub | None = None

    def initialize(self, lookup, ssh_opts):
        self._lookup = lookup
        self._ssh_opts = ssh_opts

    async def open(self, device_id: str):
        device_id = int(device_id)
        self.user = self.request.headers.get("X-Auth-User", "") or "?"
        found = await asyncio.to_thread(self._lookup, device_id)
        if found is None:
            self.close(4001, "device")
            return
        if device_id not in _hubs and len(_hubs) >= MAX_DEVICES:
            self.close(4029, "limit")
            return
        hub = _hubs.get(device_id)
        if hub is None:
            hub = _hubs[device_id] = Hub(device_id, self._lookup, self._ssh_opts)
        hub.name = found[0]["name"]
        query = {k: self.get_argument(k) for k in ("reply", "size", "font") if self.get_argument(k, None) is not None}
        if query:
            # Ajan henüz başlamadıysa ilk penceresi doğrudan bu ayarlarla açılır (salt okunurda yazma kutusu hiç görünmez).
            hub.set_opts(query)
        # Çoklu cihaz penceresi (?history=0) geçmişi almaz: cihazların ayrı geçmişleri tek akışta karışırdı.
        if self.get_argument("history", "1") != "0":
            for msg in await asyncio.to_thread(_history, device_id):
                await self.write_message(json.dumps(msg, ensure_ascii=False))
        self.hub = hub
        hub.clients.add(self)
        await self.write_message(json.dumps(hub.status, ensure_ascii=False))
        await self.write_message(json.dumps({"t": "opts", **hub.opts}, ensure_ascii=False))
        hub.ensure_running()
        await asyncio.to_thread(_opened, hub.name, self.user)

    async def on_message(self, message):
        if not self.hub:
            return
        try:
            msg = json.loads(message)
            text = str(msg.get("text") or "").strip()
        except (ValueError, AttributeError):
            return
        if msg.get("t") == "opts":
            self.hub.set_opts(msg)
        elif text:
            await self.hub.from_browser(self.user, text[:4000], str(msg.get("k") or "")[:64])

    def on_close(self):
        if self.hub:
            self.hub.client_left(self)
