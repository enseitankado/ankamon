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

"""Windows ekran izleme (kullanıcı isteği 2026-12-09): cihaza özel VNC parolası, köprünün UltraVNC'ye parolayla oturum açması
ve tarayıcıya «güvenlik yok» sunması (screen/vncauth.py), eklentinin denetim betiğinin komut satırına sığması (remote.py).
python3 -m unittest discover -s worker/tests"""

import asyncio
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

os.environ.setdefault("PLATFORMS_DIR", os.path.join(ROOT, "platforms"))   # aile tanımları (run.ps1, powershell) depodan
from ankamon import platforms  # noqa: E402
from ankamon.screen import remote, vncauth  # noqa: E402

SECRET = "0f" * 32


class PasswordTest(unittest.TestCase):
    def test_per_device_stable(self):
        a = vncauth.passwords(7, SECRET)
        self.assertEqual(a, vncauth.passwords(7, SECRET))
        self.assertNotEqual(a, vncauth.passwords(8, SECRET))
        self.assertNotEqual(a, vncauth.passwords(7, "1e" * 32))
        self.assertNotEqual(a[0], a[1])
        for pw in a:
            self.assertRegex(pw, r"^[A-Za-z0-9]{8}$")

    def test_des_response_vector(self):
        # Sabit örnek (bit sırası ters anahtar + DES-ECB); x11vnc -passwd ile canlı doğrulandı (2026-12-09).
        challenge = bytes(range(16))
        self.assertEqual(vncauth.des_response("Ab3dE6gH", challenge).hex(), DES_VECTOR)
        self.assertEqual(vncauth._des_key("a"), bytes([0x86, 0, 0, 0, 0, 0, 0, 0]))


DES_VECTOR = "2a2f91f0a6111a9506a76d625e59fe88"


class FakeServer:
    """UltraVNC 1.8 gibi davranan sunucu: RFB 3.8, güvenlik türleri [17, 0x75, kind]; doğru yanıtta ServerInit yerine b'OK'."""

    def __init__(self, kind: int, password: str, version: bytes = b"RFB 003.008\n"):
        self.kind, self.password, self.version = kind, password, version
        self.client_init = None

    async def handle(self, reader, writer):
        writer.write(self.version)
        await reader.readexactly(12)
        minor = int(self.version[8:11])
        if minor >= 7:
            writer.write(bytes([3, 17, 0x75, self.kind]))
            chosen = (await reader.readexactly(1))[0]
            assert chosen == self.kind, chosen
        else:
            writer.write(self.kind.to_bytes(4, "big"))
        ok = True
        if self.kind == 2:
            challenge = os.urandom(16)
            writer.write(challenge)
            ok = await reader.readexactly(16) == vncauth.des_response(self.password, challenge)
        if self.kind == 2 or minor >= 8:
            writer.write((0 if ok else 1).to_bytes(4, "big"))
        if ok:
            self.client_init = await reader.readexactly(1)
            writer.write(b"OK")
        await writer.drain()
        writer.close()


async def _login(server: FakeServer, password: str):
    srv = await asyncio.start_server(server.handle, "127.0.0.1", 0)
    port = srv.sockets[0].getsockname()[1]
    reader, writer = await asyncio.open_connection("127.0.0.1", port)
    try:
        await vncauth.upstream_login(reader, writer, password, timeout=5)
        writer.write(b"\x01")   # ClientInit (paylaşımlı)
        await writer.drain()
        return await reader.read(2)
    finally:
        writer.close()
        srv.close()


class UpstreamLoginTest(unittest.TestCase):
    def test_vnc_auth(self):
        server = FakeServer(2, "Ab3dE6gH")
        self.assertEqual(asyncio.run(_login(server, "Ab3dE6gH")), b"OK")
        self.assertEqual(server.client_init, b"\x01")

    def test_wrong_password(self):
        with self.assertRaises(vncauth.VncAuthError) as cm:
            asyncio.run(_login(FakeServer(2, "Ab3dE6gH"), "Zz9zZz9z"))
        self.assertEqual(cm.exception.reason, "vnc-password")

    def test_no_password_server(self):
        self.assertEqual(asyncio.run(_login(FakeServer(1, ""), "Ab3dE6gH")), b"OK")

    def test_rfb33(self):
        self.assertEqual(asyncio.run(_login(FakeServer(2, "Ab3dE6gH", b"RFB 003.003\n"), "Ab3dE6gH")), b"OK")

    def test_unknown_types(self):
        with self.assertRaises(vncauth.VncAuthError) as cm:
            asyncio.run(_login(FakeServer(19, ""), "x"))
        self.assertTrue(cm.exception.reason.startswith("vnc-auth-type"))


class NoneGateTest(unittest.TestCase):
    def test_rfb38_byte_by_byte(self):
        gate = vncauth.NoneGate()
        self.assertEqual(gate.greeting(), b"RFB 003.008\n")
        replies, passed = b"", b""
        for b in b"RFB 003.008\n" + b"\x01" + b"\x01" + b"\x03\x00":
            r, p = gate.feed(bytes([b]))
            replies += r
            passed += p
        self.assertEqual(replies, b"\x01\x01" + b"\0\0\0\0")
        self.assertEqual(passed, b"\x01\x03\x00")   # ClientInit ve ardından gelenler olduğu gibi
        self.assertTrue(gate.done)

    def test_rfb33(self):
        gate = vncauth.NoneGate()
        r, p = gate.feed(b"RFB 003.003\n\x01")
        self.assertEqual((r, p, gate.done), ((1).to_bytes(4, "big"), b"\x01", True))

    def test_rfb37_no_security_result(self):
        r, p = vncauth.NoneGate().feed(b"RFB 003.007\n\x01\x01")
        self.assertEqual((r, p), (b"\x01\x01", b"\x01"))

    def test_bad_client(self):
        with self.assertRaises(vncauth.VncAuthError):
            vncauth.NoneGate().feed(b"GET / HTTP/1.1\r\n")
        with self.assertRaises(vncauth.VncAuthError):
            vncauth.NoneGate().feed(b"RFB 003.008\n\x02")


def _read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def _set_encodings(*encs):
    return b"\x02\x00" + len(encs).to_bytes(2, "big") + b"".join(e.to_bytes(4, "big", signed=True) for e in encs)


class ClientFilterTest(unittest.TestCase):
    PIXFMT = b"\x00\0\0\0" + bytes(16)
    FUR = b"\x03\x00" + bytes(8)
    KEY = b"\x04\x01\0\0\0\0\xff\x0d"
    POINTER = b"\x05\x01\x00\x10\x00\x20"

    def test_strips_size_encodings_byte_by_byte(self):
        stream = (b"\x01" + self.PIXFMT + _set_encodings(1, 7, -223, 16, -308, 0, -224)
                  + self.FUR + self.KEY + self.POINTER)
        f = vncauth.ClientFilter()
        out = b"".join(f.feed(bytes([b])) for b in stream)
        self.assertEqual(out, b"\x01" + self.PIXFMT + _set_encodings(1, 7, -223, 16, 0, -224)
                         + self.FUR + self.KEY + self.POINTER)
        self.assertFalse(f.passthrough)

    def test_strips_cursor_and_jpeg_quality_encodings(self):
        """İmleç görüntünün içinde, görüntü kayıpsız gelsin (kullanıcı bildirimi 2026-12-11)."""
        f = vncauth.ClientFilter()
        out = f.feed(b"\x01" + _set_encodings(7, -239, -240, -232, -314, 0x574D5664, -26, -32, -23, -254, -223))
        self.assertEqual(out, b"\x01" + _set_encodings(7, -254, -223))

    def test_control_keeps_cursor_shape_and_jpeg(self):
        """Müdahalede imleci tarayıcı çizer, görüntü JPEG gelir; düzey 9 (-23) «kayıpsız» demektir (kullanıcı isteği 2026-12-26)."""
        f = vncauth.ClientFilter(vncauth.CONTROL_DROP_ENCODINGS)
        out = f.feed(b"\x01" + _set_encodings(1, 7, -239, -240, -232, -314, -308, 0x574D5664, -24, -254, -223))
        self.assertEqual(out, b"\x01" + _set_encodings(1, 7, -239, -24, -254, -223))
        # Sayfa fare durunca listeyi yeniden yollar: her seferinde aynı süzülür; «Net» seçilince JPEG düzeyi düşer.
        self.assertEqual(f.feed(_set_encodings(7, -23, -239, -308)), _set_encodings(7, -239))
        self.assertFalse(f.passthrough)

    def test_complete_messages_pass_without_waiting(self):
        f = vncauth.ClientFilter()
        self.assertEqual(f.feed(b"\x01" + self.KEY + self.POINTER[:3]), b"\x01" + self.KEY)
        self.assertEqual(f.feed(self.POINTER[3:]), self.POINTER)

    def test_extended_clipboard_and_fence(self):
        cut = b"\x06\0\0\0" + (-5).to_bytes(4, "big", signed=True) + b"abcde"
        fence = b"\xf8\0\0\0" + bytes(4) + b"\x02xy"
        f = vncauth.ClientFilter()
        self.assertEqual(f.feed(b"\x01" + cut + fence + _set_encodings(-308)), b"\x01" + cut + fence + _set_encodings())

    def test_unknown_type_falls_back_to_passthrough(self):
        f = vncauth.ClientFilter()
        later = _set_encodings(-223)
        self.assertEqual(f.feed(b"\x01\x63whatever" + later), b"\x01\x63whatever" + later)
        self.assertTrue(f.passthrough)
        self.assertEqual(f.feed(later), later)


POLL = {"EnableDriver": "0", "PollForeground": "1", "PollUnderCursor": "1"}


class ExtScriptTest(unittest.TestCase):
    def test_lookup_skips_disabled(self):
        with tempfile.TemporaryDirectory() as d:
            os.makedirs(os.path.join(d, "windows", "screen"))
            path = os.path.join(d, "windows", "screen", "start.ps1")
            open(path, "w").close()
            with mock.patch.dict(os.environ, {"EXT_DIR": d}):
                self.assertEqual(platforms.ext_screen_script("windows"), path)
                self.assertIsNone(platforms.ext_screen_script("windows", frozenset({"windows"})))
                self.assertIsNone(platforms.ext_screen_script("other"))

    def test_command_fits_cmd_line(self):
        # Windows'ta SSH komutu cmd.exe'den geçer: satır en çok 8191 karakter (-EncodedCommand betiğin ~2,7 katı).
        script = os.path.join(ROOT, "ext", "windows", "screen", "start.ps1")
        if not os.path.exists(script):
            self.skipTest("ext/windows yok (ayrı depo)")
        pw = ("Ab3dE6gH", "Zx9wV8uT")
        cmd = remote.ext_start_command(script, "windows", pw)
        self.assertLess(len(cmd), 8191)
        import base64
        body = base64.b64decode(cmd.split("-EncodedCommand ", 1)[1].split()[0]).decode("utf-16-le")
        self.assertIn("'Ab3dE6gH' 'Zx9wV8uT'", body)
        self.assertNotIn("@PW", body)
        self.assertFalse(re.search(r"(?m)^\s*#", body))

    def test_missing_program_names_needed_action(self):
        """Uyumluluk paketi eksik Windows 7'de kurulum denenmez, hazır komut önerilir (kullanıcı isteği 2026-12-28)."""
        self.assertEqual(remote.needed_action("NEED=windows-7-uyum\r\n"), "windows-7-uyum")
        self.assertIsNone(remote.needed_action("PORT=5900\nDIM=1x1\n"))
        self.assertIsNone(remote.needed_action("NEED=../x\n"))
        script = remote.needs_script(os.path.join(ROOT, "ext", "windows", "screen", "start.ps1"))
        if not script:
            self.skipTest("ext/windows yok (ayrı depo)")
        self.assertLess(len(remote.ext_start_command(script, "windows", ("Ab3dE6gH", "Zx9wV8uT"))), 8191)
        need = remote.needed_action("\n".join(re.findall(r"'(NEED=[^']+)'", _read(script))))
        self.assertTrue(os.path.isfile(os.path.join(ROOT, "ext", "windows", "actions", need, "action.json")))
        self.assertIn(f'"{need}": {{', _read(os.path.join(ROOT, "docker/rootfs/screen/index.html")))

    def test_ini_lists_match_agent(self):
        # UltraVNC ayarları iki yerde yazılır: her yayından önce screen/start.ps1, kurulumda ajanın $UvncIni'si — aynı olmalı.
        ext = os.path.join(ROOT, "ext", "windows")
        if not os.path.exists(os.path.join(ext, "screen", "start.ps1")):
            self.skipTest("ext/windows yok (ayrı depo)")
        start = _read(os.path.join(ext, "screen", "start.ps1"))
        block = re.search(r"foreach \(\$g in \((.*?)\)\) \{", start, re.S).group(1)
        # Birleştirilen metin parantez içinde olmalı (virgül + işlecinden önce gelir; yoksa tek grup olurdu).
        self.assertRegex(block, r"^\('admin\|[^()]*\), 'poll\|")
        groups = re.findall(r"'([^']*)'", re.sub(r"'\s*\+\s*'", "", block))
        from_start = {g.split("|")[0]: dict(kv.split("=") for kv in g.split("|")[1].split()) for g in groups}
        agent = _read(os.path.join(ext, "agent", "windows-agent.ps1"))

        def table(name):
            body = re.search(r"^\$" + name + r" = \[ordered\]@\{(.*?)\}", agent, re.S | re.M).group(1)
            return dict((k.strip(), v.strip()) for k, v in (p.split("=") for p in re.split(r"[;\n]", body) if "=" in p))
        sections = table("UvncIni")
        from_agent = {sec: table(var.lstrip("$")) for sec, var in sections.items()}
        self.assertEqual(from_start, from_agent)
        # Öndeki ve farenin altındaki pencere fare oynarken de taransın (UltraVNC tam taramayı o sırada erteler; 2026-12-26).
        self.assertEqual(from_start["poll"], POLL)
        self.assertEqual(from_start["admin"]["LoopbackOnly"], "1")
        # noVNC imleç konumu (PointerPos) istemez; bu ayar olmadan UltraVNC imleç biçimini sunucu genelinde kapatıp imleci
        # kareye çiziyordu (fare geç ilerler, iz bırakır; 2026-12-09).
        self.assertEqual(from_start["admin"]["ForceCursorShape"], "1")

    def test_ini_merge_in_powershell(self):
        # Betiğin ini birleştirmesini gerçek PowerShell'de çalıştırır (pwsh varsa): Python'la okumak PowerShell'in işleç
        # önceliğini (virgül > +) göremez — bölümler tek metne karışıp [admin]'e «poll» anahtarı yazılmıştı (2026-12-09).
        pwsh = shutil.which("pwsh")
        script = os.path.join(ROOT, "ext", "windows", "screen", "start.ps1")
        if not pwsh or not os.path.exists(script):
            self.skipTest("pwsh ya da ext/windows yok")
        lines = [ln.strip() for ln in _read(script).splitlines() if ln.strip() and not ln.lstrip().startswith("#")]
        start = lines.index("$t=$o")
        end = next(i for i, ln in enumerate(lines) if ln.startswith("if ($t -ne $o)"))
        before = "[UltraVNC]\r\npasswd=0011\r\n[admin]\r\nLoopbackOnly=0\r\nPortNumber=5901\r\n"
        code = f'$o = "{before.replace(chr(92) + "r", "`r").replace(chr(92) + "n", "`n")}"\n' + "\n".join(lines[start:end]) + "\n$t"
        out = subprocess.run([pwsh, "-NoProfile", "-NonInteractive", "-Command", code], capture_output=True, text=True,
                             timeout=60)
        self.assertEqual(out.returncode, 0, out.stderr)
        sections, cur = {}, None
        for ln in out.stdout.splitlines():
            ln = ln.strip()
            if not ln:
                continue
            m = re.fullmatch(r"\[(\w+)\]", ln)
            if m:
                cur = sections.setdefault(m.group(1), {})
                continue
            self.assertIn("=", ln, f"anahtarsız satır: {ln!r}")
            k, v = ln.split("=", 1)
            cur[k] = v
        self.assertEqual(sections["poll"], POLL)
        self.assertEqual(sections["UltraVNC"], {"passwd": "0011"})
        self.assertEqual((sections["admin"]["LoopbackOnly"], sections["admin"]["PortNumber"]), ("1", "5900"))
        self.assertNotIn("EnableDriver", sections["admin"])
        self.assertEqual(sections["admin"]["ForceCursorShape"], "1")

    def test_stale_rdp_copy_is_stopped(self):
        # Uzak masaüstü oturumu için açılan winvnc kopyası oturum konsola geçince orada kalırsa hizmetin winvnc'si çalışmaz
        # («ultravnc-not-listening»; iki Windows bilgisayarda görüldü, 2026-12-26). Etkin uzak oturumdaki kopyaya dokunulmaz.
        pwsh = shutil.which("pwsh")
        ext = os.path.join(ROOT, "ext", "windows")
        if not pwsh or not os.path.exists(os.path.join(ext, "screen", "start.ps1")):
            self.skipTest("pwsh ya da ext/windows yok")
        lines = _read(os.path.join(ext, "screen", "start.ps1")).splitlines()
        clean = next(ln for ln in lines if ln.startswith("gwmi Win32_Process") and "rdp_ultravnc" in ln)
        agent = _read(os.path.join(ext, "agent", "windows-agent.ps1"))
        func = re.search(r"^function Stop-UvncKopya \{.*?^\}", agent, re.S | re.M).group(0)
        head = " SESSIONNAME       USERNAME                 ID  STATE   TYPE        DEVICE"
        listen = " rdp-tcp                                 65536  Listen"
        cases = {
            # oturum 1 konsola geçmiş, uzak oturum yok → kopya kapanır
            "konsol": ([head, " services                                    0  Disc", ">console           ali                       1  Active", listen], "71"),
            # etkin uzak oturum (Türkçe durum, boşluklu ad) → kopya kalır
            "uzak": ([head, " console                                     3  Bağ.", " rdp-tcp#12        Ali Veli                  1  Etkin", listen], ""),
            # başka kullanıcının uzak oturumu açık, kopya ise bağlantısı kesik oturumda → kapanır
            "kesik": ([head, "                   ali                       1  Disc", " rdp-tcp#4         veli                      2  Active", listen], "71"),
            # adı «… 1» olan başka kullanıcı: ad oturum numarası sanılmaz → kapanır
            "adda sayi": ([head, " rdp-tcp#4         Sinif 1                   2  Active", listen], "71"),
            # kopya yokken qwinsta hiç çağrılmaz (Windows Home'da komut yok; betik hatayla dururdu)
            "qwinsta yok": (None, ""),
        }
        for name, (out_lines, expected) in cases.items():
            for source, code in (("start.ps1", clean), ("ajan", func + "\nStop-UvncKopya")):
                with self.subTest(name, source=source):
                    copy = ("[pscustomobject]@{ ProcessId = 71; SessionId = [uint32]1 }" if out_lines else "")
                    mocks = ("$durdu = @()\n"
                             "function gwmi($c, $Filter) { if ($Filter -notmatch 'winvnc\\.exe.*%rdp_ultravnc%') { throw $Filter }; " + copy + " }\n"
                             "Set-Alias Get-WmiObject gwmi\n"
                             "function Stop-Process { [CmdletBinding()] param([Parameter(Position=0)]$Id, [switch]$Force) $script:durdu += $Id }\n")
                    if out_lines:
                        mocks += "function qwinsta { " + ",".join("'" + ln + "'" for ln in out_lines) + " }\n"
                    out = subprocess.run([pwsh, "-NoProfile", "-NonInteractive", "-Command",
                                          "$ErrorActionPreference = 'Stop'\n" + mocks + code + "\n'DURDU=' + ($durdu -join ',')"],
                                         capture_output=True, text=True, timeout=60)
                    self.assertEqual(out.returncode, 0, out.stderr)
                    self.assertIn("DURDU=" + expected, out.stdout.split("\n"))

    def test_rejects_odd_password(self):
        with tempfile.NamedTemporaryFile("w", suffix=".ps1", delete=False) as f:
            f.write("'@PW@'\n")
        try:
            with self.assertRaises(ValueError):
                remote.ext_start_command(f.name, "windows", ("a'; x", "Zx9wV8uT"))
        finally:
            os.unlink(f.name)


class AutoinstallSettingTest(unittest.TestCase):
    """Ekran paylaşım programının otomatik kurulumu Linux ve Windows için TEK ayar (kullanıcı isteği 2026-12-09)."""

    def _run(self, family, value):
        from ankamon.screen import __main__ as screen_main
        queries = []

        class Conn:
            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False

            def execute(self, sql, params=None):
                queries.append((sql, params))
                return mock.Mock(fetchone=lambda: {"value": value})

        with mock.patch.object(screen_main.db, "connect", return_value=Conn()):
            result = screen_main._autoinstall(1, "cihaz", "ankamon", family)
        return result, queries

    def test_windows_reads_shared_setting(self):
        for family, program in (("windows", "ultravnc"), ("linux", "x11vnc")):
            (code, reason), queries = self._run(family, False)
            self.assertEqual((code, reason), (4004, program))
            self.assertEqual(queries[0][1], ("screen_vnc_autoinstall",))

    def test_install_needs_consent_of_the_viewer(self):
        """Ayar açık olsa da kurulum ancak ekran izleme bildirimini onaylamış kullanıcının isteğiyle başlar (kullanıcı isteği 2026-12-24)."""
        from ankamon.screen import __main__ as screen_main
        # Son durum: istemci Ankamon'dan kaldırılıyor — az önce kaldırılan program yeniden kurulmaz (kullanıcı isteği 2026-12-28).
        for family, consented, removing in (("linux", False, None), ("linux", True, None), ("windows", False, None),
                                            ("windows", True, None), ("windows", True, 41)):
            inserted = []

            class Conn:
                def __enter__(self):
                    return self

                def __exit__(self, *exc):
                    return False

                def transaction(self):
                    return self

                def execute(self, sql, params=None):
                    if "INSERT INTO jobs" in sql:
                        inserted.append(params[1].obj)
                    row = {"value": True} if "FROM settings" in sql else {"id": 7}
                    if "privacy_notice_dismissals" in sql:
                        row = {"?column?": 1} if consented else None
                    elif "device_unenroll_job" in sql:
                        row = {"job": removing}
                    elif "FROM jobs" in sql:
                        row = None
                    return mock.Mock(fetchone=lambda: row)

            with mock.patch.object(screen_main.db, "connect", return_value=Conn()), \
                    mock.patch.object(screen_main.activity, "record"):
                result = screen_main._autoinstall(1, "cihaz", "ali", family)
            if removing:
                self.assertEqual((result, inserted), ((4032, "unenroll"), []))
                continue
            self.assertEqual(result, (4006, "job 7") if consented else (4404, "consent"))
            self.assertEqual(inserted, [{"action": "vnc-install", "values": {}, "auto": True}] if consented else [], family)


class ReflectorNofileTest(unittest.TestCase):
    """Çoğaltıcı (x11vnc -reflect) yüksek açık dosya sınırıyla başlamamalı: libvncserver her izleyici kabulünde 3'ten
    sınıra kadar her fd'yi yoklar (bkz. shared_feed.REFLECT_NOFILE)."""

    def _child_soft_limit(self, parent_soft):
        import resource
        from ankamon.screen import shared_feed
        soft, hard = resource.getrlimit(resource.RLIMIT_NOFILE)
        if parent_soft > hard:
            self.skipTest("sert sınır sınama değerinden düşük")

        def pre():
            resource.setrlimit(resource.RLIMIT_NOFILE, (parent_soft, hard))
            shared_feed._limit_nofile()
        out = subprocess.run(["sh", "-c", "ulimit -n"], capture_output=True, text=True, preexec_fn=pre, check=True)
        return int(out.stdout.strip())

    def test_lowers_high_limit(self):
        from ankamon.screen import shared_feed
        import resource
        hard = resource.getrlimit(resource.RLIMIT_NOFILE)[1]
        high = hard if hard != resource.RLIM_INFINITY else 1 << 20
        if high <= shared_feed.REFLECT_NOFILE:
            self.skipTest("sert sınır zaten düşük")
        self.assertEqual(self._child_soft_limit(high), shared_feed.REFLECT_NOFILE)

    def test_keeps_low_limit(self):
        self.assertEqual(self._child_soft_limit(256), 256)

    def test_reflector_spawned_with_limit(self):
        from ankamon.screen import shared_feed
        with open(shared_feed.__file__, encoding="utf-8") as f:
            src = f.read()
        self.assertIn("preexec_fn=_limit_nofile", src)


if __name__ == "__main__":
    unittest.main()
