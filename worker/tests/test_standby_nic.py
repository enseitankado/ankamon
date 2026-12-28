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

"""Kapalı bilgisayarın ağ kartı yanıtı (netscan/standby_nic, tasks/device_status; kullanıcı bildirimi 2026-12-28): kart 22'yi kabul edip
başlıksız kapatır, 623/664 açıktır. Böyle yanıt cihazı çevrim içi göstermez; gerçek SSH, yavaş cihaz ve reddeden cihaz etkilenmez."""

import asyncio
import os
import socket
import sys
import threading
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

from ankamon.netscan import probe, standby_nic  # noqa: E402
from ankamon.tasks import device_status  # noqa: E402

BOARD, LAMP = "02:00:00:00:00:01", "02:00:00:00:00:02"
IP = "192.0.2.10"


class Server:
    """Yerel TCP ucu: send=None başlıksız kapatır, b"" bağlantıyı açık tutup susar, dolu ise gönderip kapatır."""

    def __init__(self, send):
        self.send, self.open = send, []
        self.sock = socket.create_server(("127.0.0.1", 0))
        self.port = self.sock.getsockname()[1]
        threading.Thread(target=self.serve, daemon=True).start()

    def serve(self):
        while True:
            try:
                conn, _ = self.sock.accept()
            except OSError:
                return
            if self.send == b"":
                self.open.append(conn)
                continue
            if self.send:
                conn.sendall(self.send)
            conn.close()

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.sock.close()
        for conn in self.open:
            conn.close()


def closed_port():
    with socket.create_server(("127.0.0.1", 0)) as s:
        return s.getsockname()[1]


class SignatureTest(unittest.TestCase):
    arp = None

    def verdict(self, ssh_port, dash_port):
        with mock.patch.multiple(standby_nic, SSH_PORT=ssh_port, DASH_PORTS=(dash_port,), BANNER_TIMEOUT=0.3), \
                mock.patch.object(standby_nic, "_arp_entry", side_effect=self.arp):
            return standby_nic.standby_nic_answers("eth0", "127.0.0.1", BOARD)

    def test_all_three_signs_needed(self):
        with Server(None) as silent, Server(b"SSH-2.0-x\r\n") as ssh, Server(b"") as slow, Server(b"") as dash:
            self.assertTrue(self.verdict(silent.port, dash.port))
            self.assertFalse(self.verdict(silent.port, closed_port()))   # DASH yok: açık ama yönetilemeyen cihaz olabilir
            self.assertFalse(self.verdict(ssh.port, dash.port))          # işletim sistemi açık
            self.assertFalse(self.verdict(slow.port, dash.port))         # yavaş cihaz kapalı sayılmaz
            self.assertFalse(self.verdict(closed_port(), dash.port))     # 22 reddediyor: işletim sistemi açık, servis kapalı

    def test_probe_aimed_at_the_card_and_entry_removed(self):
        calls = []
        self.arp = lambda request, iface, ip, mac: calls.append((request, iface, ip, mac))
        with Server(None) as silent, Server(b"") as dash:
            self.assertTrue(self.verdict(silent.port, dash.port))
        self.assertEqual(calls, [(standby_nic._SIOCSARP, "eth0", "127.0.0.1", BOARD),
                                 (standby_nic._SIOCDARP, "eth0", "127.0.0.1", "00:00:00:00:00:00")])

    def test_no_permission_still_probes(self):
        self.arp = PermissionError("izin yok")
        with Server(None) as silent, Server(b"") as dash:
            self.assertTrue(self.verdict(silent.port, dash.port))


class DeviceStatusTest(unittest.TestCase):
    def answers(self, port):
        async def go():
            return await device_status._device_ssh_port_answers("127.0.0.1", asyncio.Semaphore(1))
        with mock.patch.multiple(device_status, SSH_PORT=port, TIMEOUT=0.3):
            return asyncio.run(go())

    def test_port(self):
        with Server(None) as silent, Server(b"SSH-2.0-x\r\n") as ssh, Server(b"") as slow:
            self.assertFalse(self.answers(silent.port))
            self.assertTrue(self.answers(ssh.port))
            self.assertTrue(self.answers(slow.port))
            self.assertFalse(self.answers(closed_port()))


class FakeConn:
    def __init__(self, suspects, neighbours=()):
        self.suspects, self.neighbours, self.calls = suspects, neighbours, []

    def execute(self, sql, args=()):
        self.calls.append((" ".join(sql.split()), args))
        macs = self.suspects if "FROM devices" in sql else self.neighbours
        return mock.Mock(fetchall=lambda: [{"mac": m} for m in macs])


class DropTest(unittest.TestCase):
    def drop(self, conn, found, standby=True, lamp_answers=True):
        with mock.patch.object(standby_nic, "standby_nic_answers", return_value=standby) as sign, \
                mock.patch.object(probe, "arp_ask", return_value=lamp_answers) as ask:
            out = standby_nic.drop_standby(conn, {"id": 7, "iface": "eth0"}, found)
        return out, sign, ask

    def test_standby_dropped_and_shadowed_device_found(self):
        found = {BOARD: IP}
        out, _sign, ask = self.drop(FakeConn([BOARD], [LAMP]), found)
        self.assertEqual((out, found), ([BOARD], {LAMP: IP}))
        ask.assert_called_once_with("eth0", IP, LAMP, spa=None)

    def test_shadowed_device_really_off(self):
        found = {BOARD: IP}
        self.drop(FakeConn([BOARD], [LAMP]), found, lamp_answers=False)
        self.assertEqual(found, {})

    def test_running_device_kept(self):
        found = {BOARD: IP}
        out, _sign, ask = self.drop(FakeConn([BOARD], [LAMP]), found, standby=False)
        self.assertEqual((out, found), ([], {BOARD: IP}))
        ask.assert_not_called()

    def test_manageable_devices_not_probed(self):
        conn = FakeConn([])
        _out, sign, _ask = self.drop(conn, {BOARD: IP})
        sign.assert_not_called()
        self.assertIn("session_checked_at > now() - interval '3 minutes'", conn.calls[0][0])
        self.assertIn("NOT b.asset_only", conn.calls[0][0])


class ArpAskTest(unittest.TestCase):
    def test_only_asked_mac_counts(self):
        for out, want in ((f"{IP}\t{LAMP}\n", True), (f"{IP}\t{BOARD}\n", False), ("", False)):
            with mock.patch.object(probe, "_run", return_value=out) as run:
                self.assertEqual(probe.arp_ask("eth0", IP, LAMP), want)
            self.assertIn(f"--destaddr={LAMP}", run.call_args.args[0])


if __name__ == "__main__":
    unittest.main()
