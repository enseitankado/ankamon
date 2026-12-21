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


"""Cihazın mikrofonunu dinleme ve kamerasını izleme (kullanıcı isteği 2026-12-21).

  ws /screen/ws/mic/<cihaz id>?dev=<aygıt>            yetki "screen.mic"
  ws /screen/ws/cam/<cihaz id>?dev=<aygıt>&w=<en>     yetki "screen.cam"

Ekranlar kutucuğunun alt barındaki mikrofon / kamera simgesine çift tıklayınca açılan pencereler (docker/rootfs/screen/mic.html,
cam.html) bağlanır. dev: yoklamadaki aygıt kimliği (executor/avdev.py "id"); boşsa ilk aygıt. Her bağlantı bir SSH süreci ve cihazda
kısa ömürlü bir ajandır; hiçbir şey kurulmaz, pencere kapanınca biter. Linux: ses parec/arecord, görüntü cam_agent.py. Öteki aileler:
eklentinin av/agent betiği (Windows: WASAPI, Media Foundation).

Ajanın çıktısı: bir JSON satırı (ses {"rate","ch","name"}, görüntü {"w","h","fmt"}), ardından ses için ham s16le PCM, görüntü için
[tür 1 bayt][uzunluk 4 bayt, küçük uçlu][kare] dizisi. Tarayıcıya: {"t":"open", …} metin iletisi, sonra ses parçaları ya da
[tür][kare]. Yavaş bağlantıda görüntü birikmez: yalnız son kare gönderilir.

GİZLİLİK: ortam dinleme ve görüntüleme kişisel veridir. Bu yüzden ekran izlemeden ayrı yetkiler ister, her açılış komut loguna ve
etkinlik günlüğüne kullanıcı adıyla yazılır ve cihazda oturum açmış kullanıcıya bildirim gösterilir (kapatma seçeneği yoktur).

Kapanış kodları: 4001 cihaz yok · 4002 SSH · 4003 SSH girişi reddedildi · 4005 öteki · 4008 aygıt yok · 4010 aygıt başka programda ·
4011 cihazın gizlilik ayarı izin vermiyor · 4029 sınır · 4031 bu işletim sisteminde yok.
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import re
import shlex
import struct

import tornado.websocket

from .. import activity, db, platforms
from ..executor.cast import _FIND_DISPLAY
from .remote import CLOSE_UNSUPPORTED

log = logging.getLogger("ankamon.screen.av")

MAX_STREAMS = int(os.environ.get("SCREEN_MAX_AV_STREAMS", "16"))
BEAT_SECONDS = 5          # ajan bu kadar sürede bir satır görmezse (4 katı) kendiliğinden çıkar: SSH kopunca kamera/mikrofon açık kalmaz
MAX_FRAME = 16 << 20
CAM_WIDTHS = (640, 1280, 1920)
CAM_FPS = 15

# Aygıt kimliği: ALSA kart no, video düğümü, Windows uç nokta GUID'i ya da PnP kimliği.
_DEV_RE = re.compile(r"^[A-Za-z0-9_{}&\\#.\- ]{1,200}$")

NOTICE = {
    "mic": "Bu bilgisayarın mikrofonu şu anda yönetici tarafından uzaktan dinleniyor ({user}).",
    "cam": "Bu bilgisayarın kamerası şu anda yönetici tarafından uzaktan izleniyor ({user}).",
}

# Oturum açmış kullanıcının masaüstüne bildirim; bildirim aracı ya da oturum yoksa sessizce geçilir.
_LINUX_NOTICE = _FIND_DISPLAY + r"""
if [ -n "$UI" ] && [ -S "/run/user/$UI/bus" ] && command -v notify-send >/dev/null 2>&1; then
  runuser -u "$U" -- env DISPLAY="$D" DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$UI/bus" \
    timeout 5 notify-send -u critical -i __ICON__ Ankamon __TEXT__ </dev/null >/dev/null 2>&1 &
fi
"""

# Önce kullanıcının ses sunucusu (başka programlarla paylaşılır), yoksa doğrudan ALSA.
_LINUX_MIC = r"""
C=__CARD__
[ -n "$C" ] || C=$(ls -d /proc/asound/card[0-9]*/pcm*c 2>/dev/null | head -n 1 | sed 's/.*card\([0-9]*\).*/\1/')
f=$(ls -d /proc/asound/card$C/pcm*c 2>/dev/null | head -n 1)
[ -n "$C" ] && [ -n "$f" ] || { echo NO_DEVICE >&2; exit 48; }
N=${f##*/pcm}; N=${N%c}
H='{"rate":48000,"ch":1}'
P=/run/user/$UI/pulse/native
[ -n "$UI" ] && [ -S "$P" ] || P=$(ls /run/user/*/pulse/native 2>/dev/null | head -n 1)
if [ -S "$P" ] && command -v parec >/dev/null 2>&1 && command -v pactl >/dev/null 2>&1; then
  export PULSE_SERVER="unix:$P"
  S=$(LC_ALL=C pactl list sources 2>/dev/null | awk -v c="$C" '
    /^\tName: / { n = $2 } /alsa\.card = / { v = $3; gsub(/"/, "", v); if (v == c && n !~ /\.monitor$/) { print n; exit } }')
  if [ -n "$S" ]; then
    echo "$H"
    exec parec -d "$S" --format=s16le --rate=48000 --channels=1 --latency-msec=60 --raw
  fi
fi
command -v arecord >/dev/null 2>&1 || { echo NO_TOOL >&2; exit 51; }
o=$(awk '/^owner_pid/ { print $3; exit }' $f/sub*/status 2>/dev/null)
[ -z "$o" ] || { echo "BUSY $(cat /proc/$o/comm 2>/dev/null)" >&2; exit 49; }
echo "$H"
exec arecord -q -D "plughw:$C,$N" -f S16_LE -r 48000 -c 1 -t raw --buffer-time=200000 --period-time=40000
"""

_CAM_AGENT = open(os.path.join(os.path.dirname(__file__), "cam_agent.py"), encoding="utf-8").read()
_LINUX_CAM = r"""
command -v python3 >/dev/null 2>&1 || { echo NO_TOOL >&2; exit 51; }
exec python3 -u -c "import base64,sys;exec(compile(base64.b64decode(sys.argv.pop(1)),'ankamon-kamera','exec'))" """ \
    + base64.b64encode(_CAM_AGENT.encode()).decode()

_streams = 0


def linux_command(kind: str, dev: str, width: int, notice: str) -> str:
    head = _LINUX_NOTICE.replace("__TEXT__", shlex.quote(notice)).replace(
        "__ICON__", "audio-input-microphone" if kind == "mic" else "camera-web")
    if kind == "mic":
        return head + _LINUX_MIC.replace("__CARD__", dev if re.fullmatch(r"\d{1,3}", dev) else "")
    node = dev if re.fullmatch(r"video\d{1,3}", dev) else "video0"
    return f"{head}{_LINUX_CAM} {node} {width} {CAM_FPS}"


def ext_command(kind: str, dev: str, width: int, notice: str, family: str, disabled) -> tuple[str, bytes] | None:
    """Linux dışı ailede (SSH komutu, girdinin başı): eklentinin av/agent betiği. Betikteki '__AYAR__' yerine ayarlar
    (JSON, base64) konur. Aile ya da eklenti desteklemiyorsa None."""
    script = platforms.ext_av_agent(family, disabled)
    if script is None or platforms.shell(family) != "powershell":
        return None
    opts = json.dumps({"kind": kind, "dev": dev, "w": width, "fps": CAM_FPS, "notice": notice, "beat": BEAT_SECONDS * 4})
    with open(script, encoding="utf-8") as fh:
        body = fh.read()
    return platforms.powershell_agent(body.replace("__AYAR__", base64.b64encode(opts.encode()).decode()))


def close_reason(rc: int | None, err: str) -> tuple[int, str]:
    busy = re.search(r"BUSY ?([\w .()-]{0,60})", err.encode("ascii", "replace").decode())
    if rc == 48:
        return 4008, "device"
    if rc == 49:
        return 4010, busy.group(1).strip() if busy else ""
    if rc == 52:
        return 4011, "privacy"
    if rc == 51:
        return CLOSE_UNSUPPORTED, "tool"
    if rc == 5:
        return 4003, "auth"
    if rc == 255:
        return 4002, "ssh"
    return 4005, f"exit {rc}"


# Webcam'lerin MJPEG karelerinde standart Huffman tablosu çoğunlukla yazılmaz; her tarayıcının açabilmesi için eklenir.
def _std_huffman() -> bytes:
    dc = bytes(range(12))
    ac_l = bytes.fromhex(
        "0102030004110512213141061351610722711432 8191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738"
        "393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5"
        "a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9fa".replace(" ", ""))
    ac_c = bytes.fromhex(
        "0001020311040521310612415107617113223281081442 91a1b1c109233352f0156272d10a162434e125f11718191a262728292a353637"
        "38393a434445464748494a535455565758595a636465666768696a737475767778797a82838485868788898a92939495969798999aa2a3"
        "a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae2e3e4e5e6e7e8e9eaf2f3f4f5f6f7f8f9fa".replace(" ", ""))
    body = b"\x00" + bytes.fromhex("00010501010101010100000000000000") + dc \
        + b"\x10" + bytes.fromhex("0002010303020403050504040000017d") + ac_l \
        + b"\x01" + bytes.fromhex("00030101010101010101010000000000") + dc \
        + b"\x11" + bytes.fromhex("00020102040403040705040400010277") + ac_c
    return b"\xff\xc4" + struct.pack(">H", len(body) + 2) + body


STD_HUFFMAN = _std_huffman()


def with_huffman(jpeg: bytes) -> bytes:
    """Karede DHT bölümü yoksa tarama başlangıcından (SOS) önce standart tabloyu ekler."""
    pos = 2
    while pos + 4 <= len(jpeg) and jpeg[pos] == 0xFF:
        marker = jpeg[pos + 1]
        if marker == 0xC4:
            return jpeg
        if marker == 0xDA:
            return jpeg[:pos] + STD_HUFFMAN + jpeg[pos:]
        pos += 2 + struct.unpack_from(">H", jpeg, pos + 2)[0]
    return jpeg


def _record(device_id: int, name: str, user: str, kind: str) -> None:
    what = "Mikrofon dinleme" if kind == "mic" else "Kamera izleme"
    with db.connect() as conn:
        conn.execute(
            "INSERT INTO command_log (device_id, device_name, username, source, command, status)"
            " VALUES (%s, %s, %s, 'screen', %s, 'ok')", (device_id, name, user, what + " açıldı"))
        activity.record(conn, f"{what}: {user} → {name}", "warn")


class AvSocket(tornado.websocket.WebSocketHandler):
    proc: asyncio.subprocess.Process | None = None
    beat: asyncio.Task | None = None
    counted = False

    def initialize(self, kind, lookup, ssh_opts):
        self.kind = kind
        self._lookup = lookup
        self._ssh_opts = ssh_opts

    async def open(self, device_id: str):
        global _streams
        self.set_nodelay(True)
        if _streams >= MAX_STREAMS:
            self.close(4029, "limit")
            return
        _streams += 1
        self.counted = True
        dev = self.get_argument("dev", "")
        if not _DEV_RE.match(dev):
            dev = ""
        width = self.get_argument("w", "")
        width = int(width) if width.isdigit() and int(width) in CAM_WIDTHS else 1280
        found = await asyncio.to_thread(self._lookup, int(device_id))
        if found is None:
            self.close(4001, "device")
            return
        device, ssh_user, password = found
        family = device.get("os_family") or "linux"
        user = self.request.headers.get("X-Auth-User", "") or "?"
        notice = NOTICE[self.kind].format(user=user)
        why = platforms.unsupported_reason("mic_listen" if self.kind == "mic" else "cam_view", family)
        head = b""
        if why is None and family == "linux":
            remote = linux_command(self.kind, dev, width, notice)
        else:
            built = None if why else await asyncio.to_thread(
                ext_command, self.kind, dev, width, notice, family, device.get("ext_off") or frozenset())
            if built is None:
                self.close(CLOSE_UNSUPPORTED, why or "unsupported " + platforms.label(family))
                return
            remote, head = built
        # Önce kayıt, sonra akış: kaydı yazılamayan dinleme/izleme açılmaz.
        await asyncio.to_thread(_record, int(device_id), device["name"], user, self.kind)
        if self.ws_connection is None:
            return
        env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "SSHPASS": password}
        self.proc = await asyncio.create_subprocess_exec(
            "sshpass", "-e", "ssh", *self._ssh_opts, f"{ssh_user}@{device['ip']}", remote,
            stdin=asyncio.subprocess.PIPE if head else asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE, env=env, limit=1 << 20)
        if self.ws_connection is None:      # süreç açılırken pencere kapandı
            self.proc.kill()
            return
        if head:
            self.proc.stdin.write(head)
            self.beat = asyncio.ensure_future(self._heartbeat())
        log.info("%s açıldı: %s → %s", self.kind, user, device["name"])
        asyncio.ensure_future(self._pump())

    async def _heartbeat(self):
        try:
            while self.proc.returncode is None:
                self.proc.stdin.write(b".\n")
                await self.proc.stdin.drain()
                await asyncio.sleep(BEAT_SECONDS)
        except (ConnectionError, OSError, RuntimeError):
            pass

    async def _pump(self):
        proc = self.proc
        errors = asyncio.ensure_future(proc.stderr.read())   # stderr dolup ajanı durdurmasın
        try:
            line = await proc.stdout.readline()
            if line:
                await self.write_message(json.dumps({"t": "open", **json.loads(line)}))
                await (self._audio(proc.stdout) if self.kind == "mic" else self._video(proc.stdout))
        except (tornado.websocket.WebSocketClosedError, asyncio.IncompleteReadError):
            pass
        except ValueError:
            log.warning("%s: ajan çıktısı çözümlenemedi", self.kind)
        finally:
            if proc.stdout.at_eof():        # ajan kendi bitti: gerçek çıkış kodu beklenir
                try:
                    await asyncio.wait_for(proc.wait(), 5)
                except asyncio.TimeoutError:
                    pass
            if proc.returncode is None:
                proc.kill()
            rc = await proc.wait()
        if self.ws_connection is None:
            return
        err = (await errors).decode("utf-8", "replace")
        code, reason = close_reason(rc, err)
        log.info("%s bitti (çıkış %s): %s", self.kind, rc, err[-200:].strip())
        self.close(code, reason)

    async def _audio(self, out: asyncio.StreamReader):
        rest = b""
        while data := await out.read(9600):
            data = rest + data
            rest = data[len(data) - len(data) % 2:]          # yarım örnek bir sonraki parçaya
            if len(data) > 1:
                await self.write_message(data[:len(data) - len(rest)], binary=True)

    async def _video(self, out: asyncio.StreamReader):
        latest: list[bytes] = []
        ready = asyncio.Event()

        async def send():
            while True:
                await ready.wait()
                ready.clear()
                await self.write_message(latest.pop(), binary=True)

        sender = asyncio.ensure_future(send())
        try:
            while not sender.done():
                kind, size = struct.unpack("<BI", await out.readexactly(5))
                if kind not in (1, 2) or size > MAX_FRAME:
                    raise ValueError("kare")
                frame = await out.readexactly(size)
                latest[:] = [bytes([kind]) + (with_huffman(frame) if kind == 1 else frame)]
                ready.set()
        finally:
            sender.cancel()
            await asyncio.gather(sender, return_exceptions=True)

    def on_message(self, message):
        pass  # tek yönlü akış

    def on_close(self):
        global _streams
        if self.counted:
            self.counted = False
            _streams -= 1
        if self.beat:
            self.beat.cancel()
        if self.proc and self.proc.returncode is None:
            self.proc.kill()
