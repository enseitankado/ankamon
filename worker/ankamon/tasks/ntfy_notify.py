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

"""Anomaliler ▸ Bildirimler kuralları: anomali verisinden ntfy bildirimi (bkz. executor/ntfy.py, 037_session_activity_ntfy.sql).

Kural iki çalışma biçiminden birine bağlıdır (bkz. 038_ntfy_rule_modes.sql):
  live    (Anomali başlayınca): süren yeni anomali görülünce; aynı cihaz + tür için tekrar sınırı seçilir.
  summary (Düzenli özet):       seçilen aralıkta süren anomalilerin cihaz ve tür başına sayısı.
Saatlik üst sınır (max_per_hour) her kuralda geçerlidir: dolunca canlı bildirimler bekler, gürültü telefona taşmaz.
Cihaz kapsamı: all_devices (göç 065) = bütün cihazlar, sonradan eklenenler dahil; değilse device_ids listesi.
Başlık/metin tasks/ntfy_anomaly_text.py'de üretilir (cihaz, konum, ölçüm, açıklama, öneri, bakılacak yer).
Açık kalan cihaz (after_hours_on) canlı kuralda kayıt başına değil toplu ve günde en çok 3 kez gider: tasks/ntfy_after_hours.py.
"""

from __future__ import annotations

import datetime
import glob
import json
import logging
import time

from ..executor import ntfy
from . import ntfy_after_hours, ntfy_samples
from . import ntfy_anomaly_text as text

log = logging.getLogger(__name__)

_EVERY_SECONDS = 30
_PAUSE_AFTER_FAILURE = 300     # sunucuya ulaşılamıyorsa her turda hata kaydı birikmesin
_last = 0.0

_LABELS = {
    "no_login": "Oturumsuz açık", "ntp_unsynced": "NTP eşitlenmemiş", "cpu_cooling_weak": "İşlemci soğutması yetersiz",
    "disk_temp_high": "Disk sıcaklığı yüksek", "cmos_battery_low": "BIOS pili zayıf", "uefi_nvram_high": "UEFI NVRAM dolu",
    "disk_health_bad": "Disk arızası riski",
    "net_link_lost": "Ağ bağlantısı koptu", "log_delayed": "Log iletimi gecikti", "ssh_bruteforce": "Uzak giriş kaba kuvvet denemesi",
    "dhcp_issue": "DHCP adres alamadı", "nic_error": "Ağ kartı hatası", "identity_conflict": "Ad / IP çakışması",
    "subnet_changed": "Cihaz başka ağda", "clock_skew": "Cihaz saati yanlış",
    "power_loss": "Fişten çekme / elektrik kesintisi", "power_loss_possible": "Ani kapanma (olası elektrik kesintisi)",
    "power_outage_area": "Toplu elektrik kesintisi", "net_new_device": "Ağa yeni eklenen cihaz",
    "after_hours_on": "Açık kalan cihaz", "backup_failing": "Yedek alınamıyor", "backup_copy_failing": "Yedek kopyası gönderilemiyor",
}


def _labels() -> dict:
    labels = dict(_LABELS)
    for path in glob.glob("/opt/ankamon/ext/*/anomaly_kinds.json"):
        try:
            with open(path, encoding="utf-8") as f:
                for kind, item in json.load(f).items():
                    labels.setdefault(kind, item.get("label", kind))
        except (OSError, ValueError, AttributeError):
            continue
    return labels


def _org(conn) -> str:
    row = conn.execute("SELECT value FROM settings WHERE key = 'organization'").fetchone()
    return ((row["value"] if row else None) or {}).get("name") or ""


def _room(conn, rule) -> int:
    used = conn.execute(
        "SELECT count(*) AS n FROM ntfy_messages WHERE rule_id = %s AND status = 'ok' AND sent_at > now() - interval '1 hour'",
        (rule["id"],)).fetchone()["n"]
    return rule["max_per_hour"] - used


def _due(conn, rule) -> bool:
    """Aralık doldu mu; kuralın ilk turunda yalnız sayaç başlar (kurulur kurulmaz döküm gönderilmez)."""
    if rule["last_run_at"] is None:
        conn.execute("UPDATE ntfy_rules SET last_run_at = now() WHERE id = %s", (rule["id"],))
        return False
    return datetime.datetime.now(datetime.timezone.utc) - rule["last_run_at"] >= datetime.timedelta(minutes=rule["interval_minutes"])


# Cihaz kaydına değil ağ varlığına ait türler: bilgisayar seçiminden ve "aynı bilgisayar + tür" tekrar sınırından bağımsız
# (her varlık için kayıt zaten bir tane; sınır, art arda gelen farklı yeni cihazları tek bildirime düşürürdü). Açık kalan
# cihazın kapsamı kendi yapılandırmasındadır (Denetim türleri ▸ Açık kalan cihaz — dışlanan varlıklar). Yedek türleri sunucunundur.
ASSET_KINDS = ["net_new_device", ntfy_after_hours.KIND, *text.SERVER_KINDS]


def _where(rule) -> tuple[str, list]:
    sql, args = "", []
    if rule["kinds"]:
        sql += " AND a.kind = ANY(%s)"
        args.append(rule["kinds"])
    if not rule.get("all_devices"):
        # Göç 065 öncesi boş liste "tümü" idi; göç bunları all_devices'a çevirdi. Artık boş liste + bayraksız = hiçbiri.
        # Kuralda adıyla seçilmiş cihaza bağlı olmayan tür (ASSET_KINDS) bilgisayar seçiminden bağımsızdır.
        sql += " AND (a.device_id = ANY(%s) OR a.kind = ANY(%s))"
        args.append(rule["device_ids"] or [])
        args.append([k for k in ASSET_KINDS if k in (rule["kinds"] or [])])
    return sql, args


# Bitmiş doğan türler: kayıt olay bittikten sonra yazılır (elektrik kesintisi cihaz yeniden açılınca saptanır) — canlı
# kuralda «sürüyor» şartı bunları hiç göndermezdi. Bir kez gönderilir; yalnız kural kurulduktan sonra yazılan ve son
# EVENT_RECENT içinde başlayan kayıtlar (kurulur kurulmaz geçmiş döküm gönderilmesin).
EVENT_KINDS = ["power_loss", "power_loss_possible", "net_new_device"]
EVENT_RECENT = "2 days"


def _live(conn, rule, cfg, labels, title_prefix, explain) -> None:
    where, args = _where(rule)
    # Açık kalan cihaz: toplu bildirim, kendi aralığı ve günlük sınırıyla (kayıt başına döngüye girmez).
    ntfy_after_hours.send_if_due(conn, rule, cfg, title_prefix, where, args, _room(conn, rule))
    rows = conn.execute(
        f"""SELECT a.id, a.kind, a.host, a.device_id, NULLIF(a.device_name, '') AS device_name, a.started_at, a.ended_at,
                   a.detail, NULLIF(b.label, '') AS label, b.hostname, host(b.ip) AS ip, b.location
            FROM anomalies a LEFT JOIN devices b ON b.id = a.device_id
            WHERE (a.ended_at IS NULL OR (a.kind = ANY(%s) AND a.updated_at >= %s
                                          AND a.started_at > now() - interval '{EVENT_RECENT}')) {where}
              AND a.kind <> %s
              AND NOT EXISTS (SELECT 1 FROM ntfy_sent s WHERE s.rule_id = %s AND s.anomaly_id = a.id)
            ORDER BY a.started_at""", (EVENT_KINDS, rule["created_at"], *args, ntfy_after_hours.KIND, rule["id"])).fetchall()
    room = _room(conn, rule)
    for a in rows:
        if rule["interval_minutes"] > 0 and a["kind"] not in ASSET_KINDS and conn.execute(
                """SELECT 1 FROM ntfy_messages WHERE rule_id = %s AND device_id IS NOT DISTINCT FROM %s AND kind = %s AND status = 'ok'
                   AND sent_at > now() - make_interval(mins => %s) LIMIT 1""",
                (rule["id"], a["device_id"], a["kind"], rule["interval_minutes"])).fetchone():
            conn.execute("INSERT INTO ntfy_sent VALUES (%s, %s) ON CONFLICT DO NOTHING", (rule["id"], a["id"]))
            continue
        if room <= 0:
            return
        title, body = text.live_message(a, labels, explain, title_prefix, rule["name"], style=rule["style"])
        ok = ntfy.send_logged(conn, cfg, rule["id"], rule["name"], title, body, a["device_id"], a["kind"])
        if ok:
            room -= 1
            conn.execute("INSERT INTO ntfy_sent VALUES (%s, %s) ON CONFLICT DO NOTHING", (rule["id"], a["id"]))
        else:
            return      # sunucuya ulaşılamıyor: bir sonraki tura kalır


def _summary(conn, rule, cfg, labels, title_prefix, explain) -> None:
    if not _due(conn, rule):
        return
    where, args = _where(rule)
    rows = conn.execute(
        f"""SELECT COALESCE(NULLIF(b.label, ''), NULLIF(a.device_name, ''), a.host) AS device, host(b.ip) AS ip, b.location,
                   a.kind, count(*) AS n
            FROM anomalies a LEFT JOIN devices b ON b.id = a.device_id
            WHERE (a.ended_at IS NULL OR a.ended_at >= %s) {where}
            GROUP BY 1, 2, 3, 4 ORDER BY 5 DESC""", (rule["last_run_at"], *args)).fetchall()
    since = rule["last_run_at"]
    conn.execute("UPDATE ntfy_rules SET last_run_at = now() WHERE id = %s", (rule["id"],))
    if rows and _room(conn, rule) > 0:
        title, body = text.summary_message(rows, labels, title_prefix, rule["name"], since, style=rule["style"])
        ntfy.send_logged(conn, cfg, rule["id"], rule["name"], title, body)


_HANDLERS = {"live": _live, "summary": _summary}


def run(conn) -> None:
    global _last
    if time.monotonic() - _last < _EVERY_SECONDS:
        return
    _last = time.monotonic()
    cfg = ntfy.config(conn)
    labels = _labels()
    explain = {**text.ext_explanations(), **text.EXPLAIN}
    org = _org(conn)
    prefix = f"{org}: " if org else "Ankamon: "
    # Kural penceresindeki «Basit / Ayrıntılı» karşılaştırmasının örnekleri (konu tanımlı olmasa da; saatte bir).
    ntfy_samples.refresh(conn, labels, explain, prefix)
    if not cfg["topic"]:
        return
    failed = conn.execute(
        "SELECT 1 FROM ntfy_messages WHERE status = 'failed' AND rule_id IS NOT NULL AND sent_at > now() - make_interval(secs => %s) LIMIT 1",
        (_PAUSE_AFTER_FAILURE,)).fetchone()
    if failed:
        return
    rules = conn.execute("SELECT * FROM ntfy_rules WHERE enabled ORDER BY id").fetchall()
    if not rules:
        return
    for rule in rules:
        try:
            _HANDLERS[rule["mode"]](conn, rule, cfg, labels, prefix, explain)
        except Exception:  # noqa: BLE001 — bir kuralın hatası ötekileri durdurmasın
            log.exception("ntfy kuralı çalışmadı: %s", rule["name"])
