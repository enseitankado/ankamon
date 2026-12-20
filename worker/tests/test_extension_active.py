# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Eklentinin etkinlik ölçütü (kaydedilmemiş ayarda extension.json varsayılanı), kapalı eklentinin hazır işleminin çalıştırılmaması
ve göreve özel işletim sistemi süzgeci (kullanıcı isteği 2026-12-20). python3 -I worker/tests/test_extension_active.py"""

import json
import os
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from ankamon import ext, platforms  # noqa: E402


class Conn:
    """settings / devices sorgularını sabit satırlarla yanıtlar."""

    def __init__(self, settings=None, devices=None):
        self.settings, self.devices = settings or {}, devices or {}

    def execute(self, sql, args=()):
        if "FROM devices" in sql:
            rows = [{"id": i, "os": os_name} for i, os_name in self.devices.items() if i in args[0]]
        elif "LIKE" in sql:
            rows = [{"key": k, "off": v is False} for k, v in self.settings.items()]
        else:
            rows = [{"value": self.settings[args[0]]}] if args[0] in self.settings else []
        return mock.Mock(fetchall=lambda: rows, fetchone=lambda: rows[0] if rows else None)


class ExtensionActive(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = os.path.join(tmp.name, "ext")
        for name, default in {"acik": True, "kapali": False, "bildirimsiz": None}.items():
            os.makedirs(os.path.join(self.dir, name, "actions", "is-" + name))
            if default is not None:
                with open(os.path.join(self.dir, name, "extension.json"), "w", encoding="utf-8") as f:
                    json.dump({"settings": [{"key": "enabled", "default": default}]}, f)
        for target in (mock.patch.object(ext, "EXT_DIR", self.dir), mock.patch.dict(ext._default_cache, clear=True),
                       mock.patch.dict(ext._active_cache, clear=True)):
            target.start()
            self.addCleanup(target.stop)

    def test_unsaved_uses_declared_default(self):
        self.assertEqual({n: ext.active(Conn(), n) for n in ("acik", "kapali", "bildirimsiz")},
                         {"acik": True, "kapali": False, "bildirimsiz": True})
        self.assertEqual(platforms.disabled_extensions(Conn()), frozenset({"kapali"}))

    def test_saved_value_wins(self):
        conn = Conn({"ext.acik.enabled": False, "ext.kapali.enabled": True})
        self.assertFalse(ext.active(conn, "acik"))
        self.assertTrue(ext.active(conn, "kapali"))
        self.assertEqual(platforms.disabled_extensions(conn), frozenset({"acik"}))

    def test_runner_skips_disabled_extension_action(self):
        try:
            from ankamon.runner import __main__ as runner
        except ImportError as e:
            self.skipTest(str(e))
        find = lambda action: os.path.join(self.dir, action[3:], "actions", action)  # noqa: E731
        with mock.patch.object(runner, "_action_dir", find):
            job = {"type": "action", "params": {"action": "is-kapali"}, "title": "x"}
            self.assertIn("devre dışı", runner._action_ext_off(job, frozenset({"kapali"})))
            self.assertIsNone(runner._action_ext_off(job, frozenset()))
            self.assertIn("sunucuda yok", runner._action_ext_off({"type": "action", "params": {"action": "is-silinmis"}}, frozenset()))
            self.assertIsNone(runner._action_ext_off({"type": "command", "params": {}}, frozenset({"kapali"})))

    def test_runner_job_os_match(self):
        try:
            from ankamon.runner import __main__ as runner
        except ImportError as e:
            self.skipTest(str(e))
        conn = Conn(devices={1: "Pardus ETAP 23", 2: "Debian GNU/Linux 13", 3: None})
        with mock.patch.object(runner, "_action_def", lambda job: {}):
            job = {"type": "action", "title": "x", "params": {"action": "a", "os_match": "etap", "os_label": "Pardus ETAP"}}
            skips = runner._os_match_skips(conn, job, [1, 2, 3])
            self.assertEqual(list(skips), [2])
            self.assertIn("Pardus ETAP", skips[2])
            self.assertEqual(runner._os_match_skips(conn, {**job, "params": {"action": "a"}}, [1, 2, 3]), {})


if __name__ == "__main__":
    unittest.main()
