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

"""Uzaktan yönetim etkinliği ▸ Trafik (kullanıcı isteği 2026-12-26): Ankamon'un bütün ağ arabirimlerinden (iç döngü dahil) geçen
veri canlı akar — okunabilen içerik olduğu gibi (loglar, sorgular, istekler, ad çözümleme…), okunamayan yalnız boyutuyla — ve
yanında o trafiği doğuran süreç.

Çalışması: connwatch, arayüz sekmesi açıkken (WANT dosyası taze) bu modülü ayrı süreç olarak başlatır; sekme kapanınca süreç kendi
çıkar ve kaydı siler (boşta maliyet yok, diskte iz kalmaz: kayıt /dev/shm'de, bellektedir). Ham soketten (AF_PACKET) okunur; ağ
arabirimi karma kipe (promiscuous) alınmaz, yani yalnız bu makinenin kendi trafiği görülür.

Yalnız ANKAMON'un trafiği: konteyner ana makinenin ağındadır, soket ana makinenin öteki programlarını da görür. Bir bağlantı ancak
bu konteynerin bir sürecine (ss -p) ya da onun dinlediği kapıya aitse yazılır; ötekilerin içeriği yazılmaz, yalnız toplam baytı
sayılır («other» alanı).

Uzaktan yönetim (SSH) bağlantıları şifrelidir: ağdaki paketlerin yalnız boyutu gösterilir, içerik — gönderilen komut ve dönen çıktı —
sshpass sarmalayıcısının kaydından (sshactivity.py, /run/ankamon/ssh-activity) aynı akışa katılır.

Kayıt: LOG, satır başına bir JSON olay: {n: sıra, ts, dir: in|out|local, proto, kind: text|size, text, bytes, packets?, note?,
from/to: {ip, port, proc?, pid?, service?, cmd?}, if}. Okuyan: backend SshActivityApi::traffic.
"""

import json
import logging
import os
import pwd
import re
import select
import shutil
import socket
import struct
import subprocess
import time

from . import connwatch
from .trafficproto import Opaque, clip, detect, mask

DIR = "/dev/shm/ankamon-traffic"
LOG = os.path.join(DIR, "log")
WANT = os.path.join(connwatch.DIR, "want-traffic")
WANT_SECONDS = 15
MAX_LOG = 4 * 1024 * 1024
# Okunamayan veri bağlantı başına bu aralıkla toplanıp tek satırda bildirilir.
SIZE_INTERVAL = 2.0
# Olaylar yazılmadan önce bu kadar bekler: bağlantının Ankamon'a ait olduğu ve pencerenin kendi yoklaması olmadığı anlaşılsın.
HOLD = 0.4
OWNER_WAIT = 1.5
# Bir saniyede yazılan en çok metin; aşan olayların sayısı ve boyutu bildirilir.
MAX_WRITE = 2 * 1024 * 1024

PORTS = {"sql": int(os.environ.get("PG_PORT") or 5432), "fcgi": 9000, "log": int(os.environ.get("SYSLOG_PORT") or 514)}
# Süreci başka kullanıcıyla çalıştığından ss'in sahibini gösteremediği iç hizmetler: kapı → (süreç, ad).
STATIC = {PORTS["sql"]: ("postgres", "Veritabanı (PostgreSQL)"), 3000: ("grafana", "Grafana")}
# İç bağlantının ss'te süreci görünmeyen ucu: konteynerdeki kullanıcı adı → (süreç, ad).
USERS = {"postgres": ("postgres", "Veritabanı (PostgreSQL)"), "nobody": ("php-fpm", "API (PHP)"), "nginx": ("nginx", "Web sunucusu (nginx)"),
         "grafana": ("grafana", "Grafana"), "telegraf": ("telegraf", "Sensör toplama (Telegraf)")}

ETH_P_ALL, ETH_P_IP, ETH_P_IPV6, ETH_P_ARP = 0x0003, 0x0800, 0x86DD, 0x0806
PACKET_OTHERHOST, PACKET_OUTGOING = 3, 4

log = logging.getLogger("ankamon.trafficwatch")


# --- Süreç eşleme -------------------------------------------------------------------------------------------------------

_SS = re.compile(r"^(tcp|udp)\s+(\S+)\s+\d+\s+\d+\s+(\S+)\s+(\S+)\s*(.*)$")
_USER = re.compile(r'users:\(\("([^"]+)",pid=(\d+)')
_UID = re.compile(r"\buid:(\d+)")


def address(text: str) -> tuple[str, int]:
    """ss adresi → (ip, kapı): köşeli ayraç, %arabirim ve IPv4-eşlemeli IPv6 öneki atılır."""
    host, _, port = text.rpartition(":")
    host = host.strip("[]").split("%")[0].replace("::ffff:", "")
    return ("" if host in ("*", "0.0.0.0", "::") else host), int(port) if port.isdigit() else 0


class Owners:
    """Soket → süreç. Bilinmeyen bağlantı görülünce (en çok saniyede birkaç kez) `ss` yeniden okunur."""

    MIN_INTERVAL = 0.25

    def __init__(self):
        self.conns = {}
        self.listen = {}
        self.at = 0.0
        self.info = {}

    def refresh(self, now, force=False):
        if not force and now - self.at < self.MIN_INTERVAL:
            return False
        self.at = now
        try:
            out = subprocess.run(["ss", "-tunapeHO"], capture_output=True, text=True, timeout=5).stdout
        except (OSError, subprocess.SubprocessError):
            return False
        self.load(out)
        return True

    def load(self, out):
        conns, listen = {}, {}
        for line in out.splitlines():
            m = _SS.match(line)
            if not m:
                continue
            proto, state, rest = m.group(1), m.group(2), m.group(5)
            local, remote = address(m.group(3)), address(m.group(4))
            user, uid = _USER.search(rest), _UID.search(rest)
            who = (user.group(1), int(user.group(2)), 0) if user else ("", 0, int(uid.group(1)) if uid else 0)
            if state in ("LISTEN", "UNCONN"):
                if user:
                    listen.setdefault((proto, local[1]), who)
            else:
                conns[(proto, local, remote)] = who
        self.conns, self.listen = conns, listen

    def find(self, proto, local, remote, loopback):
        """Yerel ucun sahibi {proc, pid, service, cmd} ya da None (Ankamon'un değil / henüz bilinmiyor)."""
        who = self.conns.get((proto, local, remote))
        if who and who[1]:
            return self.describe(who[0], who[1])
        listener = self.listen.get((proto, local[1]))
        if listener:
            return self.describe(listener[0], listener[1])
        if loopback:
            if local[1] in STATIC and proto == "tcp":
                proc, service = STATIC[local[1]]
                return {"proc": proc, "pid": 0, "service": service, "cmd": ""}
            if who and who[2]:
                try:
                    proc, service = USERS[pwd.getpwuid(who[2]).pw_name]
                    return {"proc": proc, "pid": 0, "service": service, "cmd": ""}
                except KeyError:
                    pass
        return None

    def describe(self, name, pid):
        now = time.monotonic()
        cached = self.info.get(pid)
        if cached and now - cached[0] < 60 and cached[1] == name:
            return cached[2]
        owner = connwatch._owner(pid, name)
        info = {"proc": name, "pid": pid, "service": owner["service"] or name, "cmd": mask(connwatch._cmdline(pid))[:600]}
        if len(self.info) > 2000:
            self.info.clear()
        self.info[pid] = (now, name, info)
        return info


# --- Bağlantılar --------------------------------------------------------------------------------------------------------

class Conn:
    """İki uç arasındaki akış. ends[0] istemci (bağlantıyı açan), ends[1] sunucu."""

    __slots__ = ("watch", "proto", "ends", "loopback", "local", "iface", "decoder", "owners", "state", "born", "last", "next", "sizes")

    def __init__(self, watch, proto, client, server, loopback, local, iface, now):
        self.watch = watch
        self.proto = proto
        self.ends = (client, server)
        self.loopback = loopback
        self.local = local          # yerel ucun sırası (iç bağlantıda anlamsız)
        self.iface = iface
        self.decoder = None
        self.owners = [None, None]
        self.state = "new"          # new → ours | foreign | quiet
        self.born = self.last = now
        self.next = [None, None]
        self.sizes = [None, None]   # yön başına {bytes, packets, note, since}

    def has_port(self, port):
        return self.ends[0][1] == port or self.ends[1][1] == port

    def resolve(self, now):
        """Bağlantının sahibini arar; Ankamon'un ise "ours", süre dolunca "foreign"."""
        find = self.watch.owners.find
        if self.loopback:
            for i in (0, 1):
                self.owners[i] = self.owners[i] or find(self.proto, self.ends[i], self.ends[1 - i], True)
        else:
            i = self.local
            self.owners[i] = find(self.proto, self.ends[i], self.ends[1 - i], False)
        if self.owners[0] or self.owners[1]:
            self.state = "ours"
        elif now - self.born > OWNER_WAIT:
            self.state = "foreign"
        return self.state

    # Çözücülerin çağırdıkları
    def emit(self, side, proto, text, size):
        if self.state in ("foreign", "quiet"):
            return
        self.watch.hold(self, {"dir": self._direction(side), "proto": proto, "kind": "text", "text": clip(mask(text)), "bytes": size,
                               "side": side})

    def size(self, side, count, note):
        s = self.sizes[side]
        if s is None:
            s = self.sizes[side] = {"bytes": 0, "packets": 0, "note": note, "since": self.last}
        s["bytes"] += count
        s["packets"] += 1
        s["note"] = note

    def quiet(self):
        """Pencerenin kendi yoklaması: bağlantının bekleyen ve sonraki hiçbir olayı yazılmaz."""
        self.state = "quiet"

    def flush_sizes(self, now, force=False):
        for side in (0, 1):
            s = self.sizes[side]
            if s and (force or now - s["since"] >= SIZE_INTERVAL):
                self.sizes[side] = None
                if self.state in ("new", "ours"):
                    self.watch.hold(self, {"dir": self._direction(side), "proto": self.decoder.label if self.decoder else self.proto.upper(),
                                           "kind": "size", "note": s["note"], "bytes": s["bytes"], "packets": s["packets"], "side": side})

    def _direction(self, side):
        return "local" if self.loopback else "out" if side == self.local else "in"

    def end(self, i):
        ip, port = self.ends[i]
        return {"ip": ip, "port": port, **(self.owners[i] or {})}


class Watch:
    """Paketleri bağlantılara dağıtır, olayları bekletip yazar. Soketten bağımsızdır (sınama kendi paketini verir)."""

    IDLE_SECONDS = 180

    def __init__(self, owners, write, clock=time.time):
        self.owners = owners
        self.write = write
        self.clock = clock
        self.conns = {}
        self.held = []
        self.other = 0          # Ankamon'a ait olmayan trafiğin baytı
        self.misc = {}          # bağlantısız trafik (ping, ARP): (ad, yön, arabirim) → [bayt, paket]
        self.misc_at = 0.0
        self.budget = [0.0, 0, 0, 0]    # saniye, yazılan, atlanan olay, atlanan bayt
        self.ssh = {}

    # --- paket
    def packet(self, data, iface, kind, protocol, now):
        """data: IP başlığından başlayan paket. kind: PACKET_* (4 giden)."""
        if kind == PACKET_OTHERHOST or (iface == "lo" and kind == PACKET_OUTGOING):
            return              # başkasının paketi / iç döngüde aynı paket ikinci kez
        out = kind == PACKET_OUTGOING
        if protocol == ETH_P_IP:
            if len(data) < 20:
                return
            head = (data[0] & 0x0F) * 4
            total = struct.unpack_from("!H", data, 2)[0] or len(data)
            if struct.unpack_from("!H", data, 6)[0] & 0x1FFF:
                return          # parçanın devamı: kapı bilgisi yok
            number = data[9]
            src, dst = socket.inet_ntoa(data[12:16]), socket.inet_ntoa(data[16:20])
            data = data[head:total]
        elif protocol == ETH_P_IPV6:
            if len(data) < 40:
                return
            total = struct.unpack_from("!H", data, 4)[0]
            number = data[6]
            src, dst = socket.inet_ntop(socket.AF_INET6, data[8:24]), socket.inet_ntop(socket.AF_INET6, data[24:40])
            data = data[40:40 + total] if total else data[40:]
        else:
            if protocol == ETH_P_ARP:
                self._misc("ARP", out, iface, len(data))
            return
        if number == 6:
            self._tcp(data, src, dst, iface, out, now)
        elif number == 17:
            self._udp(data, src, dst, iface, out, now)
        elif number in (1, 58):
            self._misc("Ping (ICMP)", out, iface, len(data))

    def _misc(self, name, out, iface, size):
        entry = self.misc.setdefault((name, out, iface), [0, 0])
        entry[0] += size
        entry[1] += 1

    def _conn(self, proto, a, b, iface, out, now, opening=False):
        """(bağlantı, gönderenin sırası)"""
        conn = self.conns.get((proto, a, b))
        if conn and not opening:
            return conn, 0
        back = self.conns.get((proto, b, a))
        if back and not opening:
            return back, 1
        loopback = iface == "lo"
        # Ortasından yakalanan bağlantıda istemci: dinlenmeyen / büyük kapılı uç.
        listening = self.owners.listen
        if opening or (proto, b[1]) in listening or (proto, a[1]) not in listening and b[1] <= a[1]:
            client, server, side = a, b, 0
        else:
            client, server, side = b, a, 1
        for key in ((proto, a, b), (proto, b, a)):
            old = self.conns.pop(key, None)
            if old:
                self._close(old, now)
        local = side if out else 1 - side
        conn = Conn(self, proto, client, server, loopback, local, iface, now)
        self.conns[(proto, client, server)] = conn
        if conn.resolve(now) == "new" and self.owners.refresh(now):
            conn.resolve(now)
        return conn, side

    def _tcp(self, data, src, dst, iface, out, now):
        if len(data) < 20:
            return
        sport, dport, seq = struct.unpack_from("!HHI", data)
        head, flags = (data[12] >> 4) * 4, data[13]
        payload = data[head:]
        opening = flags & 0x12 == 0x02
        if not payload and not flags & 0x07:
            return
        conn, side = self._conn("tcp", (src, sport), (dst, dport), iface, out, now, opening)
        conn.last = now
        if opening:
            conn.next[side] = (seq + 1) & 0xFFFFFFFF
            return
        if payload:
            expected = conn.next[side]
            if expected is not None:
                ahead = (seq - expected) & 0xFFFFFFFF
                if ahead >= 0x80000000:         # yeniden gönderim: önceden gelen kısım atılır
                    payload = payload[0x100000000 - ahead:]
                    if not payload:
                        return
                    seq = expected
                elif ahead and conn.decoder:
                    conn.decoder.gap(side)
            conn.next[side] = (seq + len(payload)) & 0xFFFFFFFF
            self._feed(conn, side, payload, now)
        if flags & 0x05:                        # FIN / RST
            if conn.decoder:
                conn.decoder.idle(now, True)
            if flags & 0x04:
                self._close(conn, now)
                self.conns.pop(("tcp", *conn.ends), None)

    def _udp(self, data, src, dst, iface, out, now):
        if len(data) < 8:
            return
        sport, dport = struct.unpack_from("!HH", data)
        conn, side = self._conn("udp", (src, sport), (dst, dport), iface, out, now)
        conn.last = now
        self._feed(conn, side, data[8:], now)

    def _feed(self, conn, side, payload, now):
        if conn.state in ("foreign", "quiet"):
            if conn.state == "foreign":
                self.other += len(payload)
            return
        if conn.decoder is None:
            conn.decoder = detect(conn, side, payload, PORTS)
        try:
            conn.decoder.feed(side, payload, now)
        except Exception:  # noqa: BLE001 — bozuk ileti yakalamayı durdurmasın
            log.exception("çözülemedi: %s", conn.ends)
            conn.decoder = Opaque(conn, conn.decoder.label, "çözülemeyen veri")

    def _close(self, conn, now):
        if conn.decoder:
            conn.decoder.idle(now, True)
        conn.flush_sizes(now, True)

    # --- olaylar
    def hold(self, conn, event):
        self.held.append((self.clock(), conn, event))

    def tick(self, now):
        """Birkaç on ms'de bir: bekleyen metinleri kapatır, sahibi belli olan olayları yazar."""
        self._new_second(now)
        unknown = [c for c in self.conns.values() if c.state == "new"]
        if unknown:
            self.owners.refresh(now)
            for conn in unknown:
                conn.resolve(now)
        stale = []
        for key, conn in self.conns.items():
            if conn.decoder:
                conn.decoder.idle(now)
            conn.flush_sizes(now)
            if now - conn.last > self.IDLE_SECONDS:
                stale.append(key)
        for key in stale:
            self._close(self.conns.pop(key), now)
        if now - self.misc_at >= SIZE_INTERVAL:
            self.misc_at = now
            for (name, out, iface), (size, packets) in self.misc.items():
                self._write({"ts": now, "dir": "out" if out else "in", "proto": name, "kind": "size", "bytes": size, "packets": packets,
                             "if": iface, "from": {}, "to": {}, "note": "ağ taraması ve erişilebilirlik yoklaması"}, now)
            self.misc = {}
        waiting = []
        for ts, conn, event in self.held:
            if conn.state == "new" and now - conn.born <= OWNER_WAIT or conn.state == "ours" and now - ts < HOLD:
                waiting.append((ts, conn, event))
            elif conn.state == "ours":
                side = event.pop("side")
                self._write({"ts": ts, **event, "from": conn.end(side), "to": conn.end(1 - side), "if": conn.iface}, now)
            elif conn.state != "quiet":
                self.other += event["bytes"]
        self.held = waiting

    def _new_second(self, now):
        """Saniyelik yazma payını yeniler; önceki saniyede atlanan olay varsa bildirir."""
        if now - self.budget[0] < 1:
            return
        events, size = self.budget[2:]
        self.budget[:] = [now, 0, 0, 0]
        if events:
            self.write({"ts": now, "dir": "local", "proto": "Bilgi", "kind": "size", "bytes": size, "packets": events, "if": "",
                        "from": {}, "to": {}, "note": f"yoğun trafik: {events} olay gösterilmeden atlandı"})

    def _write(self, event, now):
        self._new_second(now)
        b = self.budget
        size = len(event.get("text", "")) + 300
        if b[1] + size > MAX_WRITE:
            b[2] += 1
            b[3] += event["bytes"]
            return
        b[1] += size
        self.write(event)

    # --- uzaktan yönetim (SSH) komutları
    def ssh_event(self, ev, now, read_output):
        """sshpass sarmalayıcısının kayıt satırı → komut (başlangıçta) ve çıktı (bitince) olayı."""
        if ev.get("ev") == "start":
            service = {"webssh": "Web terminal", "ansible": "Ansible"}.get(ev.get("src")) or connwatch._SERVICES.get(ev.get("src"), ev.get("src") or "")
            where = {"proc": ev.get("tool") or "ssh", "pid": ev["pid"] if isinstance(ev["pid"], int) else 0, "service": service or "Uzaktan yönetim",
                     "cmd": ""}
            target = str(ev.get("target") or "")
            to = {"ip": target.rpartition("@")[2], "port": int(ev.get("port") or 22) if str(ev.get("port") or "22").isdigit() else 22,
                  "user": target.rpartition("@")[0]}
            if len(self.ssh) > 500:
                self.ssh.clear()
            self.ssh[f"{ev['pid']}:{ev['ts']}"] = (where, to)
            text = str(ev.get("cmd") or "") or (f"tünel → {ev['tunnel']}" if ev.get("tunnel") else "(etkileşimli oturum)")
            self._write({"ts": now, "dir": "out", "proto": "SSH komutu", "kind": "text", "text": clip(mask(text)),
                         "bytes": len(text.encode("utf-8", "replace")), "from": where, "to": to, "if": ""}, now)
        elif ev.get("ev") == "end":
            known = self.ssh.pop(f"{ev['pid']}:{ev.get('start', 0)}", None)
            if not known:
                return
            text, size = read_output(ev["pid"], ev.get("start", 0))
            if size:
                self._write({"ts": now, "dir": "in", "proto": "SSH çıktısı", "kind": "text" if text else "size",
                             **({"text": clip(mask(text))} if text else {"note": "ikili çıktı"}), "bytes": size,
                             "from": known[1], "to": known[0], "if": ""}, now)


# --- Kayıt dosyaları ----------------------------------------------------------------------------------------------------

class Writer:
    """Olayları JSON satırı olarak LOG'a ekler; MAX_LOG'da .1'e döner (backend iki dosyayı da izler)."""

    def __init__(self):
        shutil.rmtree(DIR, ignore_errors=True)
        os.makedirs(DIR, mode=0o750)
        try:
            shutil.chown(DIR, group="nobody")   # okuyan yalnız API (php-fpm, nobody)
        except (LookupError, PermissionError):
            os.chmod(DIR, 0o755)
        self.count = 0
        self._open()

    def _open(self):
        self.file = open(LOG, "a", encoding="utf-8")
        os.chmod(LOG, 0o644)

    def __call__(self, event):
        self.count += 1
        event["n"] = self.count
        event["ts"] = round(event["ts"], 3)
        self.file.write(json.dumps(event, ensure_ascii=False) + "\n")

    def flush(self):
        self.file.flush()
        if self.file.tell() > MAX_LOG:
            self.file.close()
            os.replace(LOG, LOG + ".1")
            self._open()

    def state(self, data):
        tmp = os.path.join(DIR, "state.tmp")
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f)
        os.chmod(tmp, 0o644)
        os.replace(tmp, os.path.join(DIR, "state.json"))

    def close(self):
        self.file.close()
        shutil.rmtree(DIR, ignore_errors=True)


class SshLog:
    """/run/ankamon/ssh-activity/log'un sonuna eklenen satırlar (dosya dönünce yenisi baştan)."""

    def __init__(self, path):
        self.path = path
        self.file = None
        self.rest = ""
        self._open(end=True)

    def _open(self, end=False):
        try:
            self.file = open(self.path, encoding="utf-8", errors="replace")
            if end:
                self.file.seek(0, os.SEEK_END)
        except OSError:
            self.file = None

    def lines(self):
        if self.file is None:
            self._open()
            if self.file is None:
                return []
        text = self.rest + self.file.read()
        try:
            if os.fstat(self.file.fileno()).st_ino != os.stat(self.path).st_ino:
                self.file.close()
                self._open()
        except OSError:
            pass
        *lines, self.rest = text.split("\n")
        out = []
        for line in lines:
            try:
                ev = json.loads(line)
                if isinstance(ev, dict) and "pid" in ev and "ts" in ev:
                    out.append(ev)
            except ValueError:
                continue
        return out


def ssh_output(pid, started):
    """Uzak komutun kaydedilen çıktısı (sshpass sarmalayıcısı ilk 128 KB'ı saklar): (metin | None, bayt)."""
    from .trafficproto import readable
    parts, size = [], 0
    for ext, title in ((".out", ""), (".err", "— hata çıktısı —\n")):
        try:
            with open(os.path.join(connwatch.DIR, "out", f"{pid}-{started}{ext}"), "rb") as f:
                data = f.read(131072)
        except OSError:
            continue
        size += len(data)
        text = readable(data)
        if text:
            parts.append(title + text.rstrip("\n"))
    return ("\n".join(parts) or None), size


def wanted() -> bool:
    try:
        return time.time() - os.path.getmtime(WANT) < WANT_SECONDS
    except OSError:
        return False


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    sock = socket.socket(socket.AF_PACKET, socket.SOCK_DGRAM, socket.htons(ETH_P_ALL))
    for option in (33, socket.SO_RCVBUF):       # SO_RCVBUFFORCE (NET_ADMIN), olmazsa olağan sınır
        try:
            sock.setsockopt(socket.SOL_SOCKET, option, 8 * 1024 * 1024)
            break
        except OSError:
            continue
    sock.setblocking(False)
    writer = Writer()
    owners = Owners()
    owners.refresh(time.time(), True)
    watch = Watch(owners, writer)
    ssh = SshLog(os.path.join(connwatch.DIR, "log"))
    log.info("trafik izleme başladı")
    ticked = stated = checked = owned = 0.0
    dropped = 0
    try:
        while True:
            select.select([sock], [], [], 0.1)
            for _ in range(2000):
                try:
                    data, (iface, protocol, kind, _hw, _addr) = sock.recvfrom(262144)
                except BlockingIOError:
                    break
                except OSError:
                    break               # arabirim kapandı
                watch.packet(data, iface, kind, protocol, time.time())
            now = time.time()
            if now - ticked >= 0.1:
                ticked = now
                for ev in ssh.lines():
                    watch.ssh_event(ev, now, ssh_output)
                watch.tick(now)
                writer.flush()
            if now - owned >= 5:
                owned = now
                owners.refresh(now, True)
            if now - stated >= 1:
                stated = now
                try:
                    dropped += struct.unpack("II", sock.getsockopt(263, 6, 8))[1]   # SOL_PACKET, PACKET_STATISTICS
                except OSError:
                    pass
                writer.state({"ts": now, "other": watch.other, "dropped": dropped, "conns": sum(c.state == "ours" for c in watch.conns.values())})
            if now - checked >= 2:
                checked = now
                if not wanted():
                    break
    finally:
        sock.close()
        writer.close()
        log.info("trafik izleme durdu")


if __name__ == "__main__":
    main()
