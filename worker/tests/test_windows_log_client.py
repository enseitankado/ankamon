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

"""Windows log iletimi (kullanıcı isteği 2026-12-14): Windows eklentisinin log istemcisi önbelleği (ext/windows/worker/
log_client_cache.py — sabit sürüm, özet denetimi, önbellek boşken indirme YOK), hazır işlemin sunucu ortamı (eklenti
SERVER_ENV → runner), kurulum betiğinin katılıma gömülebilirliği (exit yok, satır başında '@ yok) ve no_login kuralının yalnız
Linux cihazlara bakması. Cihaza ve ağa bağlanılmaz.
python3 -m unittest discover -s worker/tests"""

import base64
import hashlib
import io
import os
import re
import sys
import tempfile
import unittest
import zipfile
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
EXT = os.path.join(ROOT, "ext", "windows")
sys.path.insert(0, os.path.join(ROOT, "worker"))

HAVE_EXT = os.path.isfile(os.path.join(EXT, "worker", "log_client_cache.py"))
if HAVE_EXT:
    sys.path.insert(0, os.path.join(EXT, "worker"))
    import log_client_cache as lcc  # noqa: E402
    REAL_PINNED = dict(lcc.PINNED)


def _zip(version: str, package: str, exe: bytes) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr(f"fluent-bit-{version}-{package}/bin/fluent-bit.exe", exe)
        z.writestr(f"fluent-bit-{version}-{package}/conf/fluent-bit.conf", "[SERVICE]\n")
    return buf.getvalue()


@unittest.skipUnless(HAVE_EXT, "Windows eklentisi yok")
class LogClientCacheTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.exe = b"MZ" + b"\0" * 64
        self.zip = _zip(lcc.VERSION, "win64", self.exe)
        pinned = {"x64": ("win64", hashlib.sha256(self.zip).hexdigest())}
        for p in (mock.patch.object(lcc, "DATA_DIR", self.tmp), mock.patch.object(lcc, "PINNED", pinned)):
            p.start()
            self.addCleanup(p.stop)

    def _fake_get(self, url, limit):
        if url.endswith(".zip"):
            return self.zip
        if url == lcc.LICENSE_URL:
            return b"Apache License\n"
        raise AssertionError(url)

    def test_update_downloads_verifies_and_indexes(self):
        with mock.patch.object(lcc, "_get", side_effect=self._fake_get):
            res = lcc.update()
        self.assertEqual(res["changed"], ["x64"])
        self.assertEqual(res["errors"], [])
        ready = lcc.ready()
        self.assertEqual(ready["x64"]["sha256"], hashlib.sha256(self.exe).hexdigest())
        with open(os.path.join(self.tmp, "fluent-bit-x64.exe"), "rb") as fh:
            self.assertEqual(fh.read(), self.exe)
        with open(os.path.join(self.tmp, lcc.LICENSE_FILE), encoding="utf-8") as fh:
            self.assertIn("Apache-2.0", fh.read())
        # İkinci denetim indirmez (sürüm sabit, dosya özeti tutuyor).
        with mock.patch.object(lcc, "_get", side_effect=AssertionError("indirmemeliydi")):
            self.assertEqual(lcc.update()["changed"], [])

    def test_wrong_zip_hash_is_rejected(self):
        with mock.patch.object(lcc, "_get", return_value=_zip(lcc.VERSION, "win64", b"MZ kurcalanmis")):
            res = lcc.update()
        self.assertEqual(res["changed"], [])
        self.assertTrue(res["errors"] and "SHA-256" in res["errors"][0])
        self.assertFalse(os.path.exists(os.path.join(self.tmp, "fluent-bit-x64.exe")))
        self.assertEqual(lcc.ready(), {})

    def test_tampered_cached_exe_is_not_offered(self):
        with mock.patch.object(lcc, "_get", side_effect=self._fake_get):
            lcc.update()
        with open(os.path.join(self.tmp, "fluent-bit-x64.exe"), "ab") as fh:
            fh.write(b"x")
        self.assertEqual(lcc.ready(), {})

    def test_action_env(self):
        self.assertEqual(lcc.action_env("linux"), {})
        # Önbellek boş: indirme yapılmaz (harici araçlar yalnız zamanlanmış görevle iner), yalnız süzgeç gider.
        with mock.patch.object(lcc, "_get", side_effect=AssertionError("action_env indirmemeli")):
            env = lcc.action_env("windows")
        self.assertEqual(set(env), {"ANKAMON_LOG_LUA"})
        lua = base64.b64decode(env["ANKAMON_LOG_LUA"]).decode("utf-8")
        self.assertIn("function ankamon_olay", lua)
        with mock.patch.object(lcc, "_get", side_effect=self._fake_get):
            lcc.update()
        with mock.patch.dict(os.environ, {"HTTP_PORT": "8080"}):
            env = lcc.action_env("windows")
        self.assertEqual(env["ANKAMON_LOG_PAKET"], "x64=" + hashlib.sha256(self.exe).hexdigest())
        self.assertEqual(env["ANKAMON_LOG_PORT"], "8080")
        self.assertEqual(env["ANKAMON_LOG_YOL"], "/ankamon-ext/windows/log-client")
        self.assertEqual(env["ANKAMON_LOG_SURUM"], lcc.VERSION)

    def test_version_bump_invalidates_cache(self):
        with mock.patch.object(lcc, "_get", side_effect=self._fake_get):
            lcc.update()
        with mock.patch.object(lcc, "VERSION", "9.9.9"):
            self.assertEqual(lcc.ready(), {})

    def test_pinned_hashes_are_sha256(self):
        self.assertEqual(set(REAL_PINNED), {"x64", "x86", "arm64", "eski-x64", "eski-x86"})   # eski-*: Windows 7 / Server 2008 R2
        for arch, (package, sha) in sorted(REAL_PINNED.items()):
            self.assertRegex(sha, r"^[0-9a-f]{64}$", arch)
            self.assertIn(package, ("win64", "win32", "winarm64"))


@unittest.skipUnless(HAVE_EXT, "Windows eklentisi yok")
class LogClientScriptsTest(unittest.TestCase):
    """Kurulum betiği katılım betiğine gömülür (WindowsEnroll::actionPs): exit konsolu kapatırdı, satır başındaki '@ tek
    tırnaklı here-string'i erken kapatırdı."""

    def _read(self, rel):
        with open(os.path.join(EXT, rel), encoding="utf-8") as fh:
            return fh.read()

    def test_install_script_is_embeddable(self):
        body = self._read("actions/syslog-target/run.ps1")
        self.assertIsNone(re.search(r"^'@", body, re.M))
        code = "\n".join(line for line in body.splitlines() if not line.lstrip().startswith("#"))
        self.assertIsNone(re.search(r"(?<![\w$-])exit(?![\w-])", code, re.I))
        self.assertIn("$global:LASTEXITCODE = 0", body)

    def test_enroll_template_has_log_placeholders(self):
        tpl = self._read("enroll/enroll-windows.ps1")
        self.assertIn("__ANKAMON_LOG_PS1__", tpl)
        self.assertIn("__ANKAMON_LOG_ENV__", tpl)
        php = self._read("backend/src/Enroll/WindowsEnroll.php")
        self.assertIn("'__ANKAMON_LOG_PS1__'", php)
        self.assertIn("'__ANKAMON_LOG_ENV__'", php)

    def test_filter_header_variables_match_installer(self):
        lua = self._read("log-client/ankamon-log.lua")
        ps = self._read("actions/syslog-target/run.ps1")
        for name in ("KAPSAM", "ANKAMON", "YONETIM", "BILGISAYAR"):
            self.assertIn(f"{name} = {name} or", lua)
            self.assertIn(f"local {name} = ", ps)

    def test_information_events_pass_and_repetitive_ones_are_dropped(self):
        """Bakım kapsamı bilgi kayıtlarını da gönderir; kendini yineleyen olağan kayıtlar elenir (kullanıcı isteği 2026-12-20)."""
        import shutil
        import subprocess
        lua = shutil.which("luajit") or shutil.which("lua5.1") or shutil.which("lua")
        if not lua:
            self.skipTest("lua yok")
        olay = [  # (kanal, sağlayıcı, kimlik, düzey, ileti, geçer mi)
            ("System", "Microsoft-Windows-Kernel-Boot", 27, 4, "açılış", True), ("System", "Service Control Manager", 7040, 4, "BITS", False),
            ("System", "Service Control Manager", 7045, 4, "yeni hizmet", True), ("System", "Service Control Manager", 7031, 2, "çöktü", True),
            ("System", "Microsoft-Windows-DistributedCOM", 10016, 3, "izin", False), ("Application", "ESENT", 326, 4, "x", False),
            ("Application", "ESENT", 455, 2, "hata", True), ("Application", "UltraVNC", 1, 4, "Connection from 127.0.0.1", False),
            ("Application", "UltraVNC", 1, 4, "Connection from 192.0.2.9", True), ("Application", "Ankamon", 1001, 4, "kuruldu", True)]
        satir = "\n".join(f'print((ankamon_olay("ankw.x", 0, {{Channel="{k}", ProviderName="{s}", EventID={i}, Level={d}, Message="{m}"}})))'
                          for k, s, i, d, m, _ in olay)
        out = subprocess.run([lua, "-"], input=self._read("log-client/ankamon-log.lua") + "\n" + satir, capture_output=True,
                             text=True, check=True).stdout.split()
        self.assertEqual([int(v) >= 0 for v in out], [g for *_, g in olay])
        kapsamli = subprocess.run([lua, "-"], input='KAPSAM = "kapsamli"\n' + self._read("log-client/ankamon-log.lua") + "\n" + satir,
                                  capture_output=True, text=True, check=True).stdout.split()
        self.assertNotIn("-1", kapsamli)

    def test_backfill_records_carry_marker(self):
        """İlk kurulumun geçmiş kayıtları (giriş etiketi ankw.gecmis.*) yapılandırılmış veride işaret taşır, canlılar taşımaz;
        süzgeç ikisine de aynı uygulanır (kullanıcı isteği 2026-12-20)."""
        import shutil
        import subprocess
        lua = shutil.which("luajit") or shutil.which("lua5.1") or shutil.which("lua")
        if not lua:
            self.skipTest("lua yok")
        olay = '{Channel="System", ProviderName="Microsoft-Windows-Kernel-Power", EventID=41, Level=1, Message="yeniden", TimeCreated="2026-11-25 10:00:00 +0300"}'
        sirada = '{Channel="System", ProviderName="Service Control Manager", EventID=7040, Level=4, Message="x"}'
        kod = (f'local c, t, o = ankamon_olay("ankw.sistem", 0, {olay}) print(o.msg)\n'
               f'c, t, o = ankamon_olay("ankw.gecmis.sistem", 0, {olay}) print(c, t) print(o.msg)\n'
               f'print((ankamon_olay("ankw.gecmis.sistem", 0, {sirada})))')
        out = subprocess.run([lua, "-"], input=self._read("log-client/ankamon-log.lua") + "\n" + kod, capture_output=True,
                             text=True, check=True).stdout.splitlines()
        self.assertEqual(out[0], "<2>1 2026-11-25T07:00:00Z - Kernel-Power - 41 - [41] yeniden")
        self.assertEqual(out[1].split(), ["1", "1795590000"])
        self.assertEqual(out[2], '<2>1 2026-11-25T07:00:00Z - Kernel-Power - 41 [ankamon@32473 gecmis="1"] [41] yeniden')
        self.assertEqual(out[3], "-1")

    def test_backfill_inputs_in_installer(self):
        """Geçmiş girişleri: yalnız pencere, en eskiden, yavaş; ayrı yer imi; pencere yalnız ilk kurulumda açılır."""
        ps = self._read("actions/syslog-target/run.ps1")
        self.assertIn("tag                     ankw.gecmis.$($k[0])", ps)
        self.assertIn("event_query             $(AnkLog-Sorgu $k[2] $ankPencereXp)", ps)
        self.assertIn("read_existing_events    on", ps)
        self.assertIn("read_limit_per_cycle    4096", ps)
        self.assertIn("interval_sec            1", ps)
        self.assertIn("db                      $ankDurum\\gecmis-$($k[0]).db", ps)
        self.assertIn("TimeCreated[@SystemTime>=", ps)
        self.assertIn("} elseif (-not (Get-Service -Name $ankHizmet -ErrorAction SilentlyContinue)) {", ps)
        self.assertIn("AddDays(-30)", ps)
        self.assertIn("Kaldirildi", self._read("client-unenroll/logs.ps1"))
        self.assertIn("Kaldirildi", ps)

    def test_inputs_without_any_channel_are_left_out(self):
        # Defender'ı olmayan Windows Server'da log istemcisi açılmıyordu (15007; 2026-12-27): süzgeç, girişler yazılmadan önce uygulanır.
        text = open(os.path.join(EXT, "actions", "syslog-target", "run.ps1"), encoding="utf-8").read()
        self.assertLess(text.index("AnkLog-KanalVar $_"), text.index("function AnkLog-Ayar"))

    def test_service_name_consistent(self):
        for rel in ("actions/syslog-target/run.ps1", "actions/syslog-test/run.ps1", "client-unenroll/logs.ps1"):
            self.assertIn("AnkamonLogIletici", self._read(rel), rel)


@unittest.skipUnless(HAVE_EXT, "Windows eklentisi yok")
class RunnerServerEnvTest(unittest.TestCase):
    """Eklentinin SERVER_ENV'i runner'ın _EXT_SERVER_ENV'ine yüklenir; action.json syslog-target onu adıyla ister."""

    def setUp(self):
        stubs = {name: mock.MagicMock() for name in ("psycopg", "psycopg.rows", "psycopg.types", "psycopg.types.json",
                                                     "psycopg_pool", "tornado", "tornado.web")
                 if name not in sys.modules}
        patcher = mock.patch.dict(sys.modules, stubs)
        patcher.start()
        self.addCleanup(patcher.stop)
        from ankamon.runner import __main__ as runner
        self.runner = runner

    def test_extension_provider_is_loaded(self):
        path = os.path.join(EXT, "worker", "job_types.py")
        with mock.patch("glob.glob", return_value=[path]):
            self.runner._load_ext_job_types()  # noqa: SLF001
        self.assertIn("log_client", self.runner._EXT_SERVER_ENV)  # noqa: SLF001
        import json
        with open(os.path.join(ROOT, "actions", "syslog-target", "action.json"), encoding="utf-8") as fh:
            self.assertEqual(json.load(fh).get("server_env"), ["log_client"])


class RsyslogBackfillTest(unittest.TestCase):
    """Alıcı, işaretli geçmiş kaydı olay anına yazar (en çok 31 gün geriye); işaretsizi geliş anına."""

    def test_template_places_marked_rows_at_event_time(self):
        with open(os.path.join(ROOT, "docker", "rsyslog", "rsyslog.conf"), encoding="utf-8") as fh:
            conf = fh.read()
        self.assertIn('if ($structured-data contains "ankamon@32473 gecmis=\\"1\\"") then {', conf)
        self.assertIn("CASE WHEN g AND r BETWEEN t - interval '31 days' AND t THEN r ELSE t END", conf)
        self.assertIn('property(name="$.gecmis")', conf)
        lua = os.path.join(EXT, "log-client", "ankamon-log.lua")
        if os.path.isfile(lua):
            with open(lua, encoding="utf-8") as fh:
                self.assertIn('[ankamon@32473 gecmis=\\"1\\"]', fh.read())


class NoLoginLinuxOnlyTest(unittest.TestCase):
    def test_interval_query_filters_family(self):
        with open(os.path.join(ROOT, "worker", "ankamon", "anomaly", "no_login.py"), encoding="utf-8") as fh:
            src = fh.read()
        self.assertIn("COALESCE(device_os_family(id), 'linux') = 'linux'", src)


if __name__ == "__main__":
    unittest.main()
