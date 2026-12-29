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

"""Elektrik kesintisi anomalileri: SMART sayacı seçimi, yoklama ayrıştırma, ETAP otomatik kapanma açıklaması, toplu kesinti
kümeleri. python3 -m unittest discover -s worker/tests"""

import datetime
import json
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "worker"))

from ankamon.anomaly import power_loss, power_outage_area as area  # noqa: E402
from ankamon.executor import power_probe  # noqa: E402

TZ = datetime.timezone(datetime.timedelta(hours=3))
T0 = datetime.datetime(2026, 11, 13, 9, 45, tzinfo=TZ)


def _attr(i, name, raw):
    return {"id": i, "name": name, "raw": {"value": raw}}


class SmartTest(unittest.TestCase):
    def test_samsung_por_recovery(self):
        # Sahadaki tahta diski (SAMSUNG MZ7TE256 / PM851), 2026-11-13 ölçümü.
        raw = json.dumps({"model_name": "SAMSUNG MZ7TE256HMHP-000FH", "ata_smart_attributes": {"table": [
            _attr(9, "Power_On_Hours", 4000), _attr(12, "Power_Cycle_Count", 2305),
            _attr(235, "POR_Recovery_Count", 1174)]}})
        s = power_probe.parse_smart(raw)
        self.assertEqual((s["power_cycles"], s["unsafe_shutdowns"], s["unsafe_attr"]),
                         (2305, 1174, "235 POR_Recovery_Count"))

    def test_preference_and_missing(self):
        raw = json.dumps({"ata_smart_attributes": {"table": [
            _attr(192, "Power-Off_Retract_Count", 7), _attr(174, "Unexpect_Power_Loss_Ct", 3)]}})
        self.assertEqual(power_probe.parse_smart(raw)["unsafe_attr"], "174 Unexpect_Power_Loss_Ct")
        twinmos = json.dumps({"model_name": "TwinMOS SSD", "ata_smart_attributes": {"table": [
            _attr(12, "Power_Cycle_Count", 204)]}})
        s = power_probe.parse_smart(twinmos)
        self.assertEqual((s["power_cycles"], s["unsafe_shutdowns"]), (204, None))
        self.assertIsNone(power_probe.parse_smart("bozuk")["unsafe_shutdowns"])

    def test_nvme(self):
        raw = json.dumps({"power_cycle_count": 50, "nvme_smart_health_information_log": {"unsafe_shutdowns": 9}})
        s = power_probe.parse_smart(raw)
        self.assertEqual((s["power_cycles"], s["unsafe_shutdowns"]), (50, 9))

    def test_delta(self):
        base = {"unsafe_shutdowns": 1174, "unsafe_attr": "235 POR_Recovery_Count", "power_cycles": 2305}
        self.assertEqual(power_loss._smart_delta(dict(base, unsafe_shutdowns=1175, power_cycles=2306), base)[:2], (1, 1))
        self.assertEqual(power_loss._smart_delta(dict(base, power_cycles=2306), base)[:2], (0, 1))
        self.assertIsNone(power_loss._smart_delta(dict(base, unsafe_shutdowns=3), base))        # disk değişmiş
        self.assertIsNone(power_loss._smart_delta(dict(base, unsafe_shutdowns=None), base))
        # Seri numarası farklı: başka disk / eski IP'deki başka cihazın ölçümü (göç 056) — karşılaştırılmaz
        a, b = dict(base, disk_serial="S1"), dict(base, disk_serial="S2", unsafe_shutdowns=1175)
        self.assertIsNone(power_loss._smart_delta(b, a))
        self.assertEqual(power_loss._smart_delta(dict(b, disk_serial="S1"), a)[0], 1)


class WolTargetsTest(unittest.TestCase):
    def test_all_networks_device_first(self):
        from ankamon.executor import wol
        nets = [{"iface": "eth1", "cidr": "10.255.187.0/24"}, {"iface": "eth0", "cidr": "192.168.16.0/21"}]
        orig = wol.ifaces.networks
        wol.ifaces.networks = lambda: nets
        try:
            # Kayıttaki IP eskimiş olsa da paket öteki ağa da gider; cihazın bilinen ağı önce.
            self.assertEqual(wol._targets("192.168.23.67"), [("eth0", "192.168.23.255"), ("eth1", "10.255.187.255")])
            self.assertEqual([t[0] for t in wol._targets("10.255.187.213")], ["eth1", "eth0"])
            self.assertEqual(len(wol._targets(None)), 2)
        finally:
            wol.ifaces.networks = orig


class _Conn:
    """Taramanın saklı ölçüm sorgusu için sahte bağlantı."""

    def __init__(self, row):
        self.row, self.args = row, None

    def execute(self, sql, args):
        self.args = args
        return self

    def fetchone(self):
        return self.row


class ScanEvaluateTest(unittest.TestCase):
    """Anlık tarama: runner cihazı iş hedefi olarak verir ({"device_id": …}) — saklı ölçümle karşılaştırılmalı."""

    def _values(self, clean, por):
        smart = json.dumps({"serial_number": "S1", "ata_smart_attributes": {"table": [
            _attr(12, "Power_Cycle_Count", 1471), _attr(235, "POR_Recovery_Count", por)]}})
        return {"BOOT_ID": "yeni", "NOW": "1794567000", "UPTIME": "60", "SMART_JSON": smart,
                "PREV_CLEAN": "1" if clean else "0", "PREV_END": "1794566900"}

    def _last(self, por, serial="S1"):
        return {"unsafe_shutdowns": por, "unsafe_attr": "235 POR_Recovery_Count", "power_cycles": 1470,
                "booted_at": T0, "disk_serial": serial}

    def test_plug_pull_confirmed(self):
        conn = _Conn(self._last(724))
        r = power_loss.evaluate(self._values(False, 725), {"device": {"device_id": 1, "ip": "x"}, "conn": conn})
        self.assertEqual(conn.args, (1, "yeni"))
        self.assertIs(r["anomaly"], True)
        self.assertIn("SMART ile teyit edildi", r["summary"])

    def test_etap_shutdown_not_anomaly(self):
        r = power_loss.evaluate(self._values(False, 725), {"device": {"device_id": 1}, "conn": _Conn(self._last(725))})
        self.assertIs(r["anomaly"], False)
        self.assertIn("fiş çekilmedi", r["summary"])

    def test_unknown_without_baseline_or_other_disk(self):
        r = power_loss.evaluate(self._values(False, 725), {"device": {"device_id": 1}, "conn": _Conn(None)})
        self.assertIsNone(r["anomaly"])
        r = power_loss.evaluate(self._values(False, 725), {"device": {"id": 1}, "conn": _Conn(self._last(700, "S9"))})
        self.assertIsNone(r["anomaly"])


class RsyslogRestartTest(unittest.TestCase):
    """Kullanıcı bildirimi 2026-12-07: rsyslog yeniden başlatması (aynı saniyede «exiting» + «start») açılış sayılmaz."""
    DEV = {"id": 1}

    def _row(self, sec, boot=False, rs_exit=False, pid=None, marker=True):
        at = T0 + datetime.timedelta(seconds=sec)
        return {"host": "etap-92b257", "from_ip": "10.0.0.1", "device_time": at, "received_at": at, "boot": boot,
                "rs_exit": rs_exit, "pid": pid}

    def _boots(self, rows):
        rows = sorted(rows, key=lambda e: (e["host"], e["from_ip"], e["device_time"], e["boot"]))
        return power_loss._boots(rows, {("etap-92b257", "10.0.0.1"): self.DEV}, {})

    def test_same_second_restart_is_not_boot(self):
        # Açılış (PID 405) → iki gün sonra aynı saniyede exiting + start (PID 3079559): açılış yok, kayıt yok.
        rows = [self._row(0, boot=True, pid=405), self._row(172800, boot=True, pid=3079559),
                self._row(172800, rs_exit=True)]
        self.assertEqual(self._boots(rows), {})

    def test_restart_with_small_pid_but_exit_before(self):
        rows = [self._row(0, boot=True, pid=405), self._row(600, rs_exit=True), self._row(601, boot=True, pid=4100)]
        self.assertEqual(self._boots(rows), {})

    def test_restart_exit_does_not_hide_later_power_cut(self):
        # Yeniden başlatmanın «exiting» satırı sonraki gerçek açılışın (fiş çekme) kapanış izi sayılmamalı.
        rows = [self._row(0, boot=True, pid=405), self._row(600, rs_exit=True), self._row(600, boot=True, pid=54906),
                self._row(9000, boot=True, pid=411)]
        boots = self._boots(rows)[1]
        self.assertEqual(len(boots), 1)
        self.assertFalse(boots[0]["clean"])
        self.assertEqual(boots[0]["prev_at"], T0)

    def test_real_clean_reboot_still_clean(self):
        rows = [self._row(0, boot=True, pid=405), self._row(5000, rs_exit=True), self._row(5060, boot=True, pid=420)]
        boots = self._boots(rows)[1]
        self.assertTrue(boots[0]["clean"])

    def test_same_boot_continues(self):
        at = T0 + datetime.timedelta(days=2)
        probes = [{"booted_at": T0, "probed_at": at + datetime.timedelta(days=1)}]
        self.assertTrue(power_loss._same_boot_continues(probes, at, at))
        # Yeni açılıştan önce son yoklanan eski açılış: arada gerçekten açılış var.
        probes = [{"booted_at": T0, "probed_at": at - datetime.timedelta(minutes=5)}]
        self.assertFalse(power_loss._same_boot_continues(probes, at, at))
        b = {"received": at, "at": at}
        self.assertIsNone(power_loss._evaluate(None, {"id": 1}, at, dict(b, clean=False), None,
                                               [{"booted_at": T0, "probed_at": at + datetime.timedelta(hours=1)}],
                                               at + datetime.timedelta(hours=2), TZ))


class ProbeParseTest(unittest.TestCase):
    def test_parse(self):
        out = "\n".join([
            "BOOT_ID=3d494e32-754a-4007-9f0f-4abca8926cd9", "NOW=1794560000", "UPTIME=100.5", "DISK=sda",
            "SMART_JSON=" + json.dumps({"ata_smart_attributes": {"table": [_attr(235, "POR_Recovery_Count", 5)]}}),
            "PREV_START=1794550000.1", "PREV_END=1794552355.69", "PREV_LAST=Connection closed by 10.0.0.1 port 1",
            "PREV_CLEAN=0", "PREV_KIND=poweroff",
            "ETA_SHUTDOWN=[AUTO_SHUTDOWN];enabled = False;[TIMED_MODE];mode = shutdown;hour = 0;minute = 20;"])
        rec = power_probe.parse(out)
        self.assertEqual(rec["booted_at"], 1794559899.5)
        self.assertIs(rec["prev_clean"], False)
        self.assertEqual(rec["unsafe_shutdowns"], 5)
        self.assertEqual(rec["eta_shutdown"]["TIMED_MODE.minute"], "20")
        self.assertIsNone(power_probe.parse("NOW=1\nUPTIME=1"))


class EtaExplainsTest(unittest.TestCase):
    IDLE20 = {"TIMED_MODE.mode": "shutdown", "TIMED_MODE.hour": "0", "TIMED_MODE.minute": "20"}

    def test_idle(self):
        self.assertIsNotNone(power_loss.eta_explains(self.IDLE20, T0 - datetime.timedelta(minutes=25), T0, TZ))
        # 4 dk süren çalışma 20 dk boşta kapanmayla bitemez: ani kapanma
        self.assertIsNone(power_loss.eta_explains(self.IDLE20, T0 - datetime.timedelta(minutes=4), T0, TZ))

    def test_timed(self):
        conf = {"AUTO_SHUTDOWN.enabled": "true", "AUTO_SHUTDOWN.hour": "9", "AUTO_SHUTDOWN.minute": "40"}
        self.assertIsNotNone(power_loss.eta_explains(conf, None, T0, TZ))
        self.assertIsNone(power_loss.eta_explains(conf, None, T0 - datetime.timedelta(hours=1), TZ))


def _event(i, location, minute, source="journal", boot=None, live=False, confirm="smart", online=False):
    device = {"id": i, "name": f"D{i}", "location": location, "online": online}
    return {"device": device, "cut": T0 + datetime.timedelta(minutes=minute), "boot": boot, "live": live,
            "source": source, "confirm": confirm}


class AreaTest(unittest.TestCase):
    def test_clusters(self):
        events = [_event(1, "55.11.165.3.2.D7", 0), _event(2, "55.11.165.3.3.16", 2), _event(3, "55.11.165.3.3.17", 9)]
        self.assertEqual([len(c) for c in area.clusters(events)], [2, 1])
        # Son log kaynaklı kesinti anı seyrek: daha geniş pay
        events[2]["source"] = "log"
        self.assertEqual([len(c) for c in area.clusters(events)], [3])

    def test_levels(self):
        boot = T0 + datetime.timedelta(minutes=30)
        floor = [_event(1, "55.11.165.3.2.1", 0, boot=boot), _event(2, "55.11.165.3.2.4", 1, boot=boot)]
        devices = {e["device"]["id"]: e["device"] for e in floor}
        devices[9] = {"id": 9, "name": "D9", "location": "55.11.165.3.2.8", "online": True}
        r = area._record(floor, devices, T0, {})
        self.assertEqual((r["host"], r["detail"]["level"], r["detail"]["staying"]), ("konum:55.11.165.3.2", "kat", 1))
        self.assertEqual(r["ended_at"], boot)
        self.assertIn("Bina 3 · Kat 2", r["device_name"])
        building = [_event(1, "55.11.165.3.1.1", 0, boot=boot), _event(2, "55.11.165.3.2.4", 1, boot=boot)]
        self.assertEqual(area._record(building, {}, T0, {})["detail"]["level"], "bina")
        self.assertIsNone(area._record(floor[:1], devices, T0, {}))   # tek cihaz toplu değil

    def test_live_ratio_and_reuse(self):
        live = [_event(1, "55.11.165.3.2.1", 0, live=True, source="live", confirm=None),
                _event(2, "55.11.165.3.2.2", 0.5, live=True, source="live", confirm=None)]
        devices = {e["device"]["id"]: e["device"] for e in live}
        r = area._record(live, devices, T0, {})
        self.assertIsNone(r["ended_at"])                               # sürüyor
        for i in range(10, 13):                                       # aynı katta 3 cihaz açık: çoğunluk açık
            devices[i] = {"id": i, "name": f"D{i}", "location": f"55.11.165.3.2.{i}", "online": True}
        self.assertIsNone(area._record(live, devices, T0, {}))
        # Canlıyken yazılan kayıt, cihazlar açılınca aynı başlangıçla sürer
        known = {"konum:55.11.165.3.2": [T0 - datetime.timedelta(minutes=1)]}
        boot = T0 + datetime.timedelta(minutes=20)
        done = [dict(e, live=False, boot=boot, source="journal") for e in live]
        self.assertEqual(area._record(done, {}, T0, known)["started_at"], T0 - datetime.timedelta(minutes=1))


class _SessionDb:
    """device_sessions için sahte bağlantı: power_loss._SESSION koşullarını bellekteki satırlara uygular."""

    def __init__(self, rows):
        self.rows, self.result = rows, None

    def execute(self, sql, args):
        if sql is power_loss._ANY_SESSION:
            self.result = self.rows[0] if self.rows else None
            return self
        assert sql is power_loss._SESSION
        cut = args["cut"]
        hits = [r for r in self.rows if r["started_at"] <= cut and (
            r["ended_at"] is None or r["ended_at"] >= cut
            or (r["ended_at"] >= args["slack"] and r["end_reason"] not in args["closed"]))]
        self.result = max(hits, key=lambda r: r["started_at"]) if hits else None
        return self

    def fetchone(self):
        return self.result


class SessionAtCutTest(unittest.TestCase):
    """Kesinti anındaki oturum durumu kayda ve bildirime yazılır (kullanıcı isteği 2026-12-29)."""

    @staticmethod
    def _row(started_min, ended_s, reason, user="matematik"):
        return {"username": user, "started_at": T0 - datetime.timedelta(minutes=started_min), "end_reason": reason,
                "ended_at": None if ended_s is None else T0 + datetime.timedelta(seconds=ended_s)}

    def _at(self, *rows):
        return power_loss.session_at(_SessionDb(list(rows)), 1, T0)

    def test_open_session(self):
        # Bitiş, sahadaki kayıtlarda kesinti anından 23 sn önce ile 6 sn sonra arasında; henüz kapatılmamış da olabilir.
        for ended, reason in ((0, "auto_idle"), (-1, "power_loss"), (-23, "power_loss"), (6, "offline"), (None, None)):
            detail, text = self._at(self._row(35, ended, reason))
            self.assertIs(detail["session_open"], True, (ended, reason))
            self.assertEqual(detail["session_user"], "matematik")
            self.assertEqual(text, "o sırada «matematik» oturumu açıktı (35 dk)")

    def test_no_open_session(self):
        for row in (self._row(127, -5809, "shutdown"), self._row(60, -20, "logout"), self._row(60, -600, "offline"),
                    self._row(-2, None, None)):   # sonuncusu yeniden açılıştan sonraki oturum
            detail, text = self._at(row)
            self.assertIs(detail["session_open"], False)
            self.assertEqual(text, "o sırada açık oturum yoktu")

    def test_unknown_without_session_records(self):
        detail, text = self._at()
        self.assertIsNone(detail["session_open"])
        self.assertEqual(text, "oturum durumu bilinmiyor")

    def test_record_and_notification_text(self):
        boot = {"clean": False, "received": T0 + datetime.timedelta(minutes=12), "prev_at": T0 - datetime.timedelta(hours=1),
                "prev_received": T0 - datetime.timedelta(hours=1), "at": T0 + datetime.timedelta(minutes=12), "host": "h", "ip": "192.0.2.7"}
        old = {"booted_at": T0 - datetime.timedelta(hours=1), "unsafe_shutdowns": 7, "unsafe_attr": "235", "power_cycles": 10,
               "disk_serial": "S1"}
        new = dict(old, booted_at=boot["at"], unsafe_shutdowns=8, power_cycles=11, prev_clean=False, prev_ended_at=T0,
                   prev_started_at=old["booted_at"], prev_last_line="", eta_shutdown={})
        record = power_loss._evaluate(_SessionDb([self._row(35, 0, "auto_idle")]), {"id": 1, "host": "h", "name": "Tahta 1"},
                                      boot["at"], boot, new, [old, new], T0 + datetime.timedelta(hours=1), TZ)
        self.assertEqual(record["detail"]["confirm"], "smart")
        self.assertEqual(record["detail"]["session_user"], "matematik")
        from ankamon.tasks import ntfy_anomaly_text as text
        for style in text.STYLES:
            body = text.live_message(dict(record, kind="power_loss", label="Tahta 1"), {}, text.EXPLAIN, "", "Kural",
                                     now=T0 + datetime.timedelta(hours=1), style=style)[1]
            self.assertIn("o sırada «matematik» oturumu açıktı (35 dk)", body, style)


class KindSplitAndNotifyTest(unittest.TestCase):
    """Teyitli/olası tür ayrımı ve bitmiş doğan kaydın canlı bildirimi (kullanıcı isteği 2026-11-27)."""

    def test_split(self):
        found = [{"detail": {"confirm": "smart"}}, {"detail": {"confirm": "log"}}]
        orig = power_loss._detect_all
        power_loss._detect_all = lambda conn, since: (list(found), [("h", T0, T0)])
        try:
            self.assertEqual([r["detail"]["confirm"] for r in power_loss.detect(None, T0)[0]], ["smart"])
            self.assertEqual([r["detail"]["confirm"] for r in power_loss.possible_rule.detect(None, T0)[0]], ["log"])
            self.assertEqual(power_loss.possible_rule.KIND, "power_loss_possible")
        finally:
            power_loss._detect_all = orig

    def test_live_message_for_ended_event(self):
        from ankamon.tasks import ntfy_anomaly_text as text
        a = {"kind": "power_loss", "label": "B Blok - Arge 2", "hostname": "etap-92b257", "ip": "192.168.23.160",
             "started_at": T0, "ended_at": T0 + datetime.timedelta(minutes=2),
             "detail": {"text": "Elektrik kesildi ya da fiş çekildi (SMART ile teyit edildi)"}}
        title, body = text.live_message(a, {"power_loss": "Fişten çekme / elektrik kesintisi"}, text.EXPLAIN,
                                        "Ankamon: ", "Fişten çekme (SMART teyitli)", now=T0 + datetime.timedelta(minutes=5))
        self.assertEqual(title, "Ankamon: Fişten çekme / elektrik kesintisi — B Blok - Arge 2")
        ended = (T0 + datetime.timedelta(minutes=2)).astimezone()
        self.assertIn(f"{ended:%H:%M}'de bitti (2 dk)", body)
        self.assertNotIn("hâlâ sürüyor", body)


if __name__ == "__main__":
    unittest.main()
