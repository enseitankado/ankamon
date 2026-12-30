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

"""Trafik sekmesi (kullanıcı isteği 2026-12-26): paketlerden metin çıkarma, gizli değerlerin maskelenmesi, yalnız Ankamon'un
trafiğinin yazılması ve pencerenin kendi yoklamasının akışa karışmaması."""

import gzip
import json
import os
import socket
import struct
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon import trafficproto as proto  # noqa: E402
from ankamon import trafficwatch as tw  # noqa: E402

ME, DEVICE, BROWSER, LO = "192.168.1.10", "192.168.1.50", "192.168.1.77", "127.0.0.1"


class FakeOwners(tw.Owners):
    """`ss` yerine sabit çıktı."""

    def __init__(self, text=""):
        super().__init__()
        self.text = text
        self.load(text)

    def refresh(self, now, force=False):
        self.load(self.text)
        return True

    def describe(self, name, pid):
        return {"proc": name, "pid": pid, "service": name, "cmd": f"/usr/bin/{name}"}


SS = """tcp LISTEN 0 511 0.0.0.0:80 0.0.0.0:* users:(("nginx",pid=65,fd=6)) ino:1 sk:1
tcp LISTEN 0 511 127.0.0.1:9000 0.0.0.0:* users:(("php-fpm84",pid=33,fd=8)) ino:1 sk:1
udp UNCONN 0 0 0.0.0.0:514 0.0.0.0:* users:(("rsyslogd",pid=35,fd=4)) ino:1 sk:1
udp UNCONN 0 0 [::]:514 [::]:* users:(("rsyslogd",pid=35,fd=5)) ino:1 sk:1
tcp ESTAB 0 0 127.0.0.1:41000 127.0.0.1:5432 users:(("python3",pid=109,fd=6)) timer:(keepalive,1min) ino:1 sk:1
tcp ESTAB 0 0 192.168.1.10:42000 192.168.1.50:22 users:(("ssh",pid=200,fd=3)) ino:1 sk:1
tcp ESTAB 0 0 192.168.1.10:43000 160.79.104.10:443 uid:1000 ino:1 sk:1
"""


def tcp(src, sport, dst, dport, payload=b"", seq=1, flags=0x18):
    body = struct.pack("!HHIIBBHHH", sport, dport, seq, 0, 5 << 4, flags, 1000, 0, 0) + payload
    return ip(src, dst, 6, body)


def udp(src, sport, dst, dport, payload):
    return ip(src, dst, 17, struct.pack("!HHHH", sport, dport, 8 + len(payload), 0) + payload)


def ip(src, dst, number, body):
    return struct.pack("!BBHHHBBH4s4s", 0x45, 0, 20 + len(body), 1, 0, 64, number, 0, socket.inet_aton(src), socket.inet_aton(dst)) + body


def pg(kind, body):
    return kind.encode() + struct.pack("!I", len(body) + 4) + body


def pg_columns(*names):
    return pg("T", struct.pack("!H", len(names)) + b"".join(n.encode() + b"\0" + struct.pack("!IHIHIH", 0, 0, 25, 65535, 0, 0) for n in names))


def pg_row(*values):
    return pg("D", struct.pack("!H", len(values)) + b"".join(struct.pack("!i", -1) if v is None else struct.pack("!i", len(v.encode())) + v.encode() for v in values))


def bind(name, *params):
    out = b"\0" + name.encode() + b"\0" + struct.pack("!HH", 0, len(params))
    for p in params:
        out += struct.pack("!i", len(p.encode())) + p.encode()
    return pg("B", out + struct.pack("!H", 0))


def fcgi(kind, body=b""):
    return struct.pack("!BBHHBB", 1, kind, 1, len(body), 0, 0) + body


def fcgi_params(**env):
    out = b""
    for k, v in env.items():
        k, v = k.encode(), v.encode()
        out += b"".join(bytes([len(x)]) if len(x) < 128 else struct.pack("!I", len(x) | 0x80000000) for x in (k, v)) + k + v
    return out


class Base(unittest.TestCase):
    def setUp(self):
        self.now = 1000.0
        self.events = []
        self.watch = tw.Watch(FakeOwners(SS), self.events.append, clock=lambda: self.now)
        self.seq = {}

    def send(self, src, sport, dst, dport, payload, iface="eth0", flags=0x18):
        key = (src, sport, dst, dport)
        seq = self.seq.get(key, 1)
        self.seq[key] = seq + len(payload)
        self.watch.packet(tcp(src, sport, dst, dport, payload, seq, flags), iface, 4 if src == ME and iface != "lo" else 0, tw.ETH_P_IP, self.now)

    def lo(self, sport, dport, payload, flags=0x18):
        self.send(LO, sport, LO, dport, payload, "lo", flags)

    def done(self, seconds=3.0):
        for _ in range(int(seconds / 0.5)):
            self.now += 0.5
            self.watch.tick(self.now)
        return [e for e in self.events if e["kind"] == "text"]

    def sizes(self):
        return [e for e in self.events if e["kind"] == "size"]


class SqlTest(Base):
    def test_query_and_rows(self):
        self.lo(41000, 5432, pg("Q", b"SELECT hostname, ip FROM devices\0"))
        self.lo(5432, 41000, pg_columns("hostname", "ip") + pg_row("tahta-1", "192.168.1.50") + pg_row("tahta-2", None) + pg("C", b"SELECT 2\0") + pg("Z", b"I"))
        a, b = self.done()
        self.assertEqual((a["proto"], a["dir"], a["text"]), ("SQL", "local", "SELECT hostname, ip FROM devices"))
        self.assertEqual((a["from"]["proc"], a["from"]["pid"], a["to"]["service"]), ("python3", 109, "Veritabanı (PostgreSQL)"))
        self.assertEqual(b["text"], "Sonuç: 2 satır\nhostname | ip\ntahta-1 | 192.168.1.50\ntahta-2 | NULL")
        self.assertEqual(b["from"]["proc"], "postgres")

    def test_parameters(self):
        self.lo(41000, 5432, pg("P", b"\0SELECT 1 FROM devices WHERE id = $1\0\0\0") + bind("", "42") + pg("S", b""))
        self.assertEqual(self.done()[0]["text"], "SELECT 1 FROM devices WHERE id = $1\n— $1 = 42")

    def test_unreadable_binary_parameter(self):
        """16 baytlık ikili değer (interval) çözücüyü düşürüyordu: bağlantının sonraki sorguları da «çözülemeyen veri» oluyordu."""
        value = struct.pack("!qii", 0, 0, 1)
        body = b"\0\0" + struct.pack("!HHH", 1, 1, 1) + struct.pack("!i", len(value)) + value + struct.pack("!H", 0)
        self.lo(41000, 5432, pg("P", b"\0SELECT now() - $1\0\0\0") + pg("B", body) + pg("S", b""))
        self.lo(41000, 5432, pg("Q", b"SELECT 'sonraki'\0"))
        first, second = self.done()
        self.assertEqual(first["text"], "SELECT now() - $1\n— $1 = ‹16 bayt ikili›")
        self.assertEqual(second["text"], "SELECT 'sonraki'")

    def test_message_split_across_packets(self):
        data = pg("Q", b"SELECT 'merhaba d\xc3\xbcnya'\0")
        for i in range(0, len(data), 7):
            self.lo(41000, 5432, data[i:i + 7])
        self.assertEqual(self.done()[0]["text"], "SELECT 'merhaba dünya'")

    def test_secrets_hidden(self):
        self.lo(41000, 5432, pg("P", b"\0UPDATE users SET password_hash = $1 WHERE id = $2\0\0\0") + bind("", "cokgizli1", "7"))
        self.lo(5432, 41000, pg("C", b"UPDATE 1\0"))
        self.lo(41000, 5432, pg("P", b"\0SELECT value FROM settings WHERE key = $1\0\0\0") + bind("", "ssh_password"))
        self.lo(5432, 41000, pg_columns("value") + pg_row("cokgizli2") + pg("C", b"SELECT 1\0"))
        self.lo(41000, 5432, pg("Q", b"SELECT key, value FROM settings\0"))
        self.lo(5432, 41000, pg_columns("key", "value") + pg_row("smtp_password", "cokgizli3") + pg_row("organization", "Okul") + pg("C", b"SELECT 2\0"))
        self.lo(41000, 5432, pg("Q", b"SELECT value FROM settings\0"))
        self.lo(5432, 41000, pg_columns("value") + pg_row('{"user": "root", "password": "cok\\"gizli4"}') + pg("C", b"SELECT 1\0"))
        text = "\n".join(e["text"] for e in self.done())
        self.assertNotIn("gizli1", text)
        self.assertNotIn("gizli2", text)
        self.assertNotIn("gizli3", text)
        self.assertNotIn("gizli4", text)
        self.assertIn("organization | Okul", text)
        self.assertIn("smtp_password | ‹gizli›", text)
        self.assertIn('"user": "root"', text)

    def test_own_polling_is_quiet(self):
        self.lo(41000, 5432, pg("Q", b"SELECT id FROM sessions\0"))
        self.lo(41000, 5432, pg("Q", b"SELECT 'ankamon-trafik-izleyici'\0"))
        self.lo(5432, 41000, pg("C", b"SELECT 1\0"))
        self.assertEqual(self.done(), [])


class ApiTest(Base):
    def request(self, uri, body=b"", port=50000, **env):
        self.lo(port, 9000, fcgi(1, b"\0\1\0\0\0\0\0\0") + fcgi(4, fcgi_params(REQUEST_METHOD="POST", REQUEST_URI=uri, REMOTE_ADDR=BROWSER, **env)) + fcgi(4) +
                (fcgi(5, body) if body else b"") + fcgi(5))

    def test_request_and_response(self):
        self.request("/api/auth/login", b'{"username":"ali","password":"cokgizli"}', HTTP_COOKIE="ankamon=abcdef")
        self.lo(9000, 50000, fcgi(6, b"Status: 200 OK\r\nContent-Type: application/json\r\nSet-Cookie: ankamon=xyz\r\n\r\n{\"ok\":true}") + fcgi(3, b"\0" * 8))
        a, b = self.done()
        self.assertTrue(a["text"].startswith("POST /api/auth/login\nİsteyen: 192.168.1.77"))
        self.assertIn('"username":"ali"', a["text"])
        self.assertNotIn("cokgizli", a["text"])
        self.assertEqual(b["text"], 'Yanıt: 200 OK · application/json\n{"ok":true}')
        self.assertNotIn("abcdef", a["text"] + b["text"])

    def test_traffic_endpoint_not_echoed(self):
        self.request("/api/ssh-activity/traffic?off=1")
        self.lo(9000, 50000, fcgi(6, b"Content-Type: application/json\r\n\r\n{\"events\":[\"yanki\"]}") + fcgi(3, b"\0" * 8))
        self.assertEqual(self.done(), [])


class HttpTest(Base):
    def test_gzip_chunked_and_quiet(self):
        body = gzip.compress("# HELP node_load1 yük\nnode_load1 0.5\n".encode())
        self.send(BROWSER, 51000, ME, 80, b"GET /metrics HTTP/1.1\r\nHost: x\r\nCookie: s=abc\r\n\r\n")
        self.send(ME, 80, BROWSER, 51000, b"HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nTransfer-Encoding: chunked\r\n\r\n" +
                  b"%x\r\n" % len(body) + body + b"\r\n0\r\n\r\n")
        self.send(BROWSER, 51000, ME, 80, b"GET /api/ssh-activity/traffic HTTP/1.1\r\nHost: x\r\n\r\n")
        self.send(ME, 80, BROWSER, 51000, b"HTTP/1.1 200 OK\r\nContent-Length: 6\r\n\r\nyankim")
        self.send(BROWSER, 51000, ME, 80, b"GET /resim.png HTTP/1.1\r\nHost: x\r\n\r\n")
        self.send(ME, 80, BROWSER, 51000, b"HTTP/1.1 200 OK\r\nContent-Length: 300\r\n\r\n" + bytes(range(256)) + b"\x89" * 44)
        texts = [e["text"] for e in self.done()]
        self.assertEqual(len(texts), 4)
        self.assertIn("Cookie: ‹gizli›", texts[0])
        self.assertIn("node_load1 0.5", texts[1])
        self.assertIn("‹300 bayt ikili veri›", texts[3])
        self.assertEqual([e["dir"] for e in self.events if e["kind"] == "text"], ["in", "out", "in", "out"])
        self.assertEqual(self.events[0]["to"]["proc"], "nginx")

    def test_terminal_keystrokes_hidden(self):
        self.watch.owners.text += 'tcp LISTEN 0 5 127.0.0.1:8889 0.0.0.0:* users:(("wssh",pid=85,fd=6)) ino:1 sk:1\n'
        self.watch.owners.refresh(0)
        self.lo(52000, 8889, b"GET /ws?id=1 HTTP/1.1\r\nUpgrade: websocket\r\n\r\n")
        self.lo(8889, 52000, b"HTTP/1.1 101 Switching Protocols\r\n\r\n")
        key = b"\1\2\3\4"
        typed = b'{"data":"parolam"}'
        self.lo(52000, 8889, bytes([0x81, 0x80 | len(typed)]) + key + bytes(b ^ key[i & 3] for i, b in enumerate(typed)))
        self.lo(8889, 52000, bytes([0x81, 10]) + b"\x1b[32mroot#")
        texts = [e["text"] for e in self.done()]
        self.assertEqual(texts[-1], "root#")
        self.assertNotIn("parolam", "".join(texts))
        self.assertTrue(any("tuşlar" in e["note"] for e in self.sizes()))


class NetworkTest(Base):
    def test_syslog(self):
        for i in range(3):
            self.watch.packet(udp(DEVICE, 40000, ME, 514, f"<30>Dec 26 10:00:0{i} tahta sshd[1]: oturum açıldı {i}".encode()), "eth0", 0, tw.ETH_P_IP, self.now)
        (e,) = self.done()
        self.assertEqual((e["proto"], e["dir"], e["to"]["proc"], e["from"]["ip"]), ("Log", "in", "rsyslogd", DEVICE))
        self.assertEqual(e["text"].count("\n"), 2)

    def test_ssh_is_size_only(self):
        self.send(ME, 42000, DEVICE, 22, b"SSH-2.0-OpenSSH_10.0\r\n")
        for _ in range(5):
            self.send(ME, 42000, DEVICE, 22, os.urandom(200))
        texts = self.done()
        self.assertEqual([e["text"] for e in texts], ["Bağlantı kuruluyor: SSH-2.0-OpenSSH_10.0"])
        (size,) = self.sizes()
        self.assertEqual((size["bytes"], size["packets"], size["dir"], size["proto"], size["from"]["pid"]), (1000, 5, "out", "SSH", 200))

    def test_foreign_traffic_never_written(self):
        self.send(ME, 43000, "160.79.104.10", 443, b"GET / HTTP/1.1\r\nHost: baska\r\n\r\n")
        self.send(ME, 43111, "10.0.0.1", 8080, b"GET /gizli HTTP/1.1\r\nHost: baska\r\n\r\n")
        self.done(4)
        self.assertEqual(self.events, [])
        self.assertGreater(self.watch.other, 0)

    def test_retransmission_ignored(self):
        self.watch.packet(tcp(DEVICE, 60000, ME, 80, b"GET / HTTP/1.1\r\nHost: a\r\n\r\n", 100), "eth0", 0, tw.ETH_P_IP, self.now)
        self.watch.packet(tcp(DEVICE, 60000, ME, 80, b"GET / HTTP/1.1\r\nHost: a\r\n\r\n", 100), "eth0", 0, tw.ETH_P_IP, self.now)
        self.assertEqual(len(self.done()), 1)

    def test_loopback_duplicate_and_ping(self):
        packet = tcp(LO, 41000, LO, 5432, pg("Q", b"SELECT 1\0"))
        self.watch.packet(packet, "lo", 4, tw.ETH_P_IP, self.now)
        self.watch.packet(packet, "lo", 0, tw.ETH_P_IP, self.now)
        for _ in range(10):
            self.watch.packet(ip(ME, DEVICE, 1, b"\x08" + bytes(63)), "eth0", 4, tw.ETH_P_IP, self.now)
        self.assertEqual(len(self.done()), 1)
        ping = next(e for e in self.sizes() if e["proto"].startswith("Ping"))
        self.assertEqual((ping["packets"], ping["dir"]), (10, "out"))

    def test_dns(self):
        q = struct.pack("!HHHHHH", 7, 0x0100, 1, 0, 0, 0) + b"\4ntfy\2sh\0" + struct.pack("!HH", 1, 1)
        r = struct.pack("!HHHHHH", 7, 0x8180, 1, 1, 0, 0) + b"\4ntfy\2sh\0" + struct.pack("!HH", 1, 1) + b"\xc0\x0c" + struct.pack("!HHIH", 1, 1, 60, 4) + bytes([1, 2, 3, 4])
        self.assertEqual(proto.dns_text(q), "Ad sorgusu: ntfy.sh (A)")
        self.assertEqual(proto.dns_text(r), "Ad yanıtı: ntfy.sh (A)\nntfy.sh → 1.2.3.4")
        self.assertIsNone(proto.dns_text(os.urandom(10)))

    def test_ssh_commands_from_log(self):
        self.watch.ssh_event({"ev": "start", "ts": 5, "pid": 77, "src": "runner", "tool": "ssh", "target": "root@" + DEVICE, "port": "", "tunnel": "",
                              "cmd": "apt-get update --password=abc"}, self.now, None)
        self.watch.ssh_event({"ev": "end", "ts": 9, "pid": 77, "start": 5}, self.now, lambda pid, ts: ("Bitti", 5))
        a, b = self.events
        self.assertEqual((a["proto"], a["text"], a["to"]["ip"], a["from"]["service"]), ("SSH komutu", "apt-get update --password=‹gizli›", DEVICE, "Görev çalıştırıcı"))
        self.assertEqual((b["proto"], b["dir"], b["text"], b["from"]["ip"]), ("SSH çıktısı", "in", "Bitti", DEVICE))

    def test_flood_is_limited(self):
        for i in range(60):
            self.watch.packet(udp(DEVICE, 40000 + i, ME, 514, ("log satırı " * 5000).encode()), "eth0", 0, tw.ETH_P_IP, self.now)
        self.done()
        self.assertLess(len(json.dumps(self.events)), 2 * tw.MAX_WRITE * 2)
        self.assertTrue(any("atlandı" in e.get("note", "") for e in self.events))


class MaskTest(unittest.TestCase):
    def test_mask(self):
        for text in ('{"new_password": "abc123"}', "parola=abc123&x=1", "Authorization: Bearer abc123", 'x \\"password\\": \\"abc123\\"',
                     "-----BEGIN OPENSSH PRIVATE KEY-----\nabc123\n-----END OPENSSH PRIVATE KEY-----", "hash $2y$12$abc123", "X-CSRF-Token: abc123",
                     "sifre='abc123'"):
            self.assertNotIn("abc123", proto.mask(text), text)
        for text in ("SELECT * FROM devices", "<30>sshd[1]: Failed password for root from 1.2.3.4", '{"passive": true}', "bypass=1"):
            self.assertEqual(proto.mask(text), text)

    def test_readable(self):
        self.assertIsNone(proto.readable(os.urandom(200)))
        self.assertIsNone(proto.readable(b"\x00\x01\x02\x03"))
        self.assertEqual(proto.readable("çalışıyor".encode()), "çalışıyor")
        self.assertEqual(proto.readable(b"\x1b[31mhata\x1b[0m"), "hata")

    def test_address(self):
        self.assertEqual(tw.address("[::ffff:10.0.0.1]:80"), ("10.0.0.1", 80))
        self.assertEqual(tw.address("192.168.1.1%eth0:68"), ("192.168.1.1", 68))
        self.assertEqual(tw.address("*:514"), ("", 514))


if __name__ == "__main__":
    unittest.main()
