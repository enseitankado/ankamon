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

"""Kapalı bilgisayarın ağ kartı yanıtı (netscan/standby_nic, tasks/device_status; kullanıcı bildirimi 2026-12-28): karar TTL > 128 ile açık
DASH kapısına dayanır, kartın 22'deki davranışına (başlık, sessizlik, ret) değil. Açık, yavaş ve pingi kapalı cihaz etkilenmez."""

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
    def setUp(self):
        standby_nic._proven.clear()

    def looks(self, ttl, dash):
        with mock.patch.object(standby_nic, "_reply_ttl", return_value=ttl), \
                mock.patch.object(standby_nic, "_dash_port_open", return_value=dash):
            return standby_nic.looks_standby(IP)

    def answers(self, ttl, dash, arp=None, ip=IP):
        with mock.patch.object(standby_nic, "_reply_ttl", return_value=ttl), \
                mock.patch.object(standby_nic, "_dash_port_open", return_value=dash), \
                mock.patch.object(standby_nic, "_arp_entry", side_effect=arp):
            return standby_nic.standby_nic_answers("eth0", ip, BOARD)

    def test_two_signs(self):
        self.assertIs(self.looks(255, True), True)
        self.assertIs(self.looks(64, True), False)      # Linux açık (kart DASH kapısını açık tutsa da)
        self.assertIs(self.looks(128, True), False)     # Windows açık
        self.assertIs(self.looks(None, False), False)   # pingi kapalı, açık cihaz
        self.assertIsNone(self.looks(255, False))
        self.assertIsNone(self.looks(None, True))

    def test_lost_packet_keeps_the_verdict(self):
        self.assertFalse(self.answers(None, True))      # hiç kanıtlanmadıysa tek iz yetmez
        self.assertTrue(self.answers(255, True))
        self.assertTrue(self.answers(None, True))
        self.assertTrue(self.answers(255, False))
        self.assertFalse(self.answers(None, True, ip="192.0.2.11"))   # başka adres: yeni karar
        self.assertFalse(self.answers(64, True))        # bilgisayar açıldı
        self.assertFalse(self.answers(None, True))

    def test_ttl_and_ports_read(self):
        out = "64 bytes from 192.0.2.10: seq=0 ttl=255 time=7.2 ms\n"
        with mock.patch.object(standby_nic.subprocess, "run", return_value=mock.Mock(stdout=out)):
            self.assertEqual(standby_nic._reply_ttl(IP), 255)
        with mock.patch.object(standby_nic.subprocess, "run", return_value=mock.Mock(stdout="100% packet loss")):
            self.assertIsNone(standby_nic._reply_ttl(IP))
        with Server(b"") as dash:
            for ports, want in (((closed_port(), dash.port), True), ((closed_port(),), False)):
                with mock.patch.object(standby_nic, "DASH_PORTS", ports):
                    self.assertEqual(standby_nic._dash_port_open("127.0.0.1"), want)

    def test_probe_aimed_at_the_card_and_entry_removed(self):
        calls = []
        self.assertTrue(self.answers(255, True, arp=lambda *a: calls.append(a)))
        self.assertEqual(calls, [(standby_nic._SIOCSARP, "eth0", IP, BOARD), (standby_nic._SIOCDARP, "eth0", IP, "00:00:00:00:00:00")])

    def test_no_permission_still_probes(self):
        self.assertTrue(self.answers(255, True, arp=PermissionError("izin yok")))


class DeviceStatusTest(unittest.TestCase):
    def answers(self, port, standby=False):
        async def go():
            return await device_status._device_ssh_port_answers("127.0.0.1", asyncio.Semaphore(1))
        with mock.patch.multiple(device_status, SSH_PORT=port, TIMEOUT=0.3), \
                mock.patch.object(standby_nic, "looks_standby", return_value=standby) as looks:
            return asyncio.run(go()), looks.called

    def test_port(self):
        with Server(None) as closes, Server(b"SSH-2.0-OpenSSH_9.2p1\r\n") as ssh, Server(b"SSH-2.0-Realtek\r\n") as card, \
                Server(b"") as silent:
            self.assertEqual(self.answers(ssh.port), (True, False))
            self.assertEqual(self.answers(card.port), (False, False))
            self.assertEqual(self.answers(closes.port), (False, False))
            self.assertEqual(self.answers(silent.port, standby=False), (True, True))    # yavaş cihaz
            self.assertEqual(self.answers(silent.port, standby=None), (True, True))     # tek iz: kart denmez
            self.assertEqual(self.answers(silent.port, standby=True), (False, True))    # kartın tek oturumu dolu
            self.assertEqual(self.answers(closed_port()), (False, False))


class FakeConn:
    def __init__(self, devices, neighbours=(), manageable=False, ip=IP):
        self.devices = [{"mac": m, "ip": ip, "manageable": manageable} for m in devices]
        self.neighbours, self.calls = [{"mac": m} for m in neighbours], []

    def execute(self, sql, args=()):
        self.calls.append((" ".join(sql.split()), args))
        return mock.Mock(fetchall=lambda: self.devices if "FROM devices" in sql else self.neighbours)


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

    def test_manageable_device_at_its_own_address_not_probed(self):
        conn = FakeConn([BOARD], manageable=True)
        _out, sign, _ask = self.drop(conn, {BOARD: IP})
        sign.assert_not_called()
        self.assertIn("NOT b.asset_only", conn.calls[0][0])

    def test_just_shut_down_card_at_another_address(self):
        found = {BOARD: IP}
        out, _sign, _ask = self.drop(FakeConn([BOARD], manageable=True, ip="192.0.2.99"), found)   # son giriş hâlâ taze
        self.assertEqual((out, found), ([BOARD], {}))


class ArpAskTest(unittest.TestCase):
    def test_only_asked_mac_counts(self):
        for out, want in ((f"{IP}\t{LAMP}\n", True), (f"{IP}\t{BOARD}\n", False), ("", False)):
            with mock.patch.object(probe, "_run", return_value=out) as run:
                self.assertEqual(probe.arp_ask("eth0", IP, LAMP), want)
            self.assertIn(f"--destaddr={LAMP}", run.call_args.args[0])


if __name__ == "__main__":
    unittest.main()
