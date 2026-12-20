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

"""Harici araç güncellemeleri zamanlanmış görevlerde (kullanıcı isteği 2026-12-10): türlerin çekirdekte tutarlılığı (backend
Core\\ExternalToolUpdates ↔ SchedulesApi ↔ JobsApi ↔ runner ↔ göçler), cihaz araçlarının toplu güncellemesi (kapalı eklenti),
ekran istemcisi önbelleğinin vnc-install'a verdiği ortam, eklenti parçalarının birleştirilmesi.
python3 -m unittest discover -s worker/tests"""

import hashlib
import json
import os
import re
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon.executor import screen_client_cache as scc  # noqa: E402
from ankamon.executor import tools  # noqa: E402


def _read(rel: str) -> str:
    with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
        return f.read()


def _php_list(src: str, const: str) -> list[str]:
    m = re.search(rf"const {const} = \[(.*?)\];", src, re.S)
    assert m, const
    return re.findall(r"'([a-z0-9_]+)'(?!\s*=>)", re.sub(r"//[^\n]*", "", m.group(1)))


class CoreTypesConsistencyTest(unittest.TestCase):
    def test_owner_only_core_types_are_server_types_everywhere(self):
        core = _php_list(_read("backend/src/Core/ExternalToolUpdates.php"), "CORE_TYPES")
        # openssh_win_update 2026-12-10'dan beri Windows eklentisinin türü (çekirdek göç 101 → ext:windows:004).
        self.assertEqual(set(core), {"linux_pkg_cache_update", "screen_client_cache_update", "device_tools_update",
                                     "sevenzip_cache_update", "smart_cache_update"})
        schedules = _read("backend/src/Api/SchedulesApi.php")
        # Dış araç güncellemesi olmayan sunucu görevleri sahibe özel değildir (ölçüm ve tarama).
        self.assertEqual(set(core), set(_php_list(schedules, "SERVER_TYPES")) - {"speedtest_run", "after_hours_scan"})
        jobs = _read("backend/src/Api/JobsApi.php")
        runner = _read("worker/ankamon/runner/__main__.py")
        m = re.search(r"_SERVER_JOB_TYPES = \((.*?)\) \+", runner, re.S)
        self.assertTrue(m)
        runner_types = set(re.findall(r'"([a-z0-9_]+)"', m.group(1)))
        for t in core:
            self.assertIn(f"'{t}' =>", schedules, t)       # TYPES'ta adı var
            self.assertIn(f"'{t}' => [", jobs, t)          # JobsApi::spec'te tanımlı
            self.assertIn(t, runner_types, t)              # runner yürütür

    def test_migrations_seed_owner_only_server_schedules(self):
        for name, job_type, minutes, now in (("097_device_tools_update_schedule.sql", "device_tools_update", "24 * 60", "false"),
                                             ("098_screen_client_cache_schedule.sql", "screen_client_cache_update",
                                              "7 * 24 * 60", "true"),
                                             ("107_benchmark_score.sql", "sevenzip_cache_update", "30 * 24 * 60", "true"),
                                             ("109_smart_cache_schedule.sql", "smart_cache_update", "30 * 24 * 60", "true")):
            sql = _read(f"db/migrations/{name}")
            self.assertIn(f"'{job_type}'", sql)
            self.assertIn("'none'", sql)                   # cihazsız
            self.assertIn(f"{minutes}, {now}", sql)        # aralık + kurulumda hemen çalışma
            self.assertIn(f"WHERE NOT EXISTS (SELECT 1 FROM user_schedules WHERE job_type = '{job_type}')", sql)

    def test_windows_openssh_update_left_core(self):
        # Windows katılım parçaları Windows eklentisine taşındı (kullanıcı isteği 2026-12-10): çekirdekte türün izi kalmaz,
        # eski çekirdek zamanlaması silinir (eklenti kendi göçüyle yeniden açar).
        for rel in ("backend/src/Api/JobsApi.php", "backend/src/Api/SchedulesApi.php", "worker/ankamon/runner/__main__.py",
                    "backend/src/Core/ExternalToolUpdates.php"):
            self.assertNotIn("'openssh_win_update' =>", _read(rel), rel)
            self.assertNotIn('"openssh_win_update"', _read(rel), rel)
        sql = _read("db/migrations/101_openssh_win_schedule_to_ext.sql")
        self.assertIn("DELETE FROM user_schedules WHERE job_type = 'openssh_win_update'", sql)

    def test_vnc_install_asks_for_screen_cache_env(self):
        action = json.loads(_read("actions/vnc-install/action.json"))
        self.assertEqual(action.get("server_env"), ["screen_client_cache"])
        run = _read("actions/vnc-install/run.sh")
        self.assertIn("ankamon_onbellekten_kur", run)
        # Önbellekten kurulamazsa cihazın kendi depoları (internet) denenir.
        self.assertRegex(run, r"if ankamon_onbellekten_kur; then[\s\S]*?elif ! apt_calistir install")


class DeviceToolsUpdateTest(unittest.TestCase):
    def test_skips_tools_whose_extensions_are_all_disabled(self):
        fake = {"a": {"title": "A", "_exts": ["etap"]}, "b": {"title": "B", "_exts": ["etap", "tiha"]},
                "c": {"title": "C", "_exts": ["tiha"]}}
        seen = []

        def ensure(name, events, refresh=False):
            self.assertTrue(refresh)
            seen.append(name)
            return {"commit": "0123456789abcdef", "sha256": "x"}

        with mock.patch.dict(tools.TOOLS, fake, clear=True), mock.patch.object(tools, "ensure", ensure), \
                mock.patch.object(tools, "_state", lambda _n: {}):
            summary = tools.update_all(disabled={"tiha"})
        self.assertEqual(seen, ["a", "b"])                 # c yalnız kapalı eklentide; b'yi açık etap da tanımlar
        self.assertTrue(summary.startswith("2/2 araç hazır"))

    def test_all_failed_raises(self):
        def ensure(name, events, refresh=False):
            raise tools.ToolError("ağ yok")

        with mock.patch.dict(tools.TOOLS, {"a": {"title": "A", "_exts": ["etap"]}}, clear=True), \
                mock.patch.object(tools, "ensure", ensure), mock.patch.object(tools, "_state", lambda _n: {}):
            with self.assertRaises(RuntimeError):
                tools.update_all()


class ScreenClientCacheEnvTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.apt = os.path.join(self.tmp.name, "apt")
        repo = os.path.join(self.apt, "debian", "bookworm", "amd64")
        os.makedirs(repo)
        self.packages = b"Package: x11vnc\nVersion: 0.9.16-9\nArchitecture: amd64\nFilename: x11vnc_0.9.16-9_amd64.deb\n\n"
        with open(os.path.join(repo, "Packages"), "wb") as f:
            f.write(self.packages)
        index = {"repos": [{"id": "debian", "codename": "bookworm", "arch": "amd64"},
                           {"id": "../etc", "codename": "x", "arch": "amd64"},          # yol gezinme: alınmaz
                           {"id": "ubuntu", "codename": "noble", "arch": "amd64"}]}     # Packages yok: alınmaz
        with open(os.path.join(self.apt, "index.json"), "w", encoding="utf-8") as f:
            json.dump(index, f)

    def test_repos_and_linux_env(self):
        with mock.patch.object(scc, "APT_DIR", self.apt), mock.patch.dict(os.environ, {"HTTP_PORT": "8080"}):
            self.assertEqual(scc.repos(), {"debian/bookworm/amd64": hashlib.sha256(self.packages).hexdigest()})
            env = scc.action_env("linux")
            self.assertEqual(scc.action_env("windows"), {})
        self.assertEqual(env["ANKAMON_EKRAN_DEPOLARI"], "debian/bookworm/amd64=" + hashlib.sha256(self.packages).hexdigest())
        self.assertEqual(env["ANKAMON_EKRAN_PORT"], "8080")
        self.assertEqual(env["ANKAMON_EKRAN_YOL"], "/ankamon-screen-apt")

    def test_empty_cache_gives_no_env(self):
        with mock.patch.object(scc, "APT_DIR", os.path.join(self.tmp.name, "yok")):
            self.assertEqual(scc.action_env("linux"), {})


if __name__ == "__main__":
    unittest.main()
