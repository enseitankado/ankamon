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
"""Bildirim kuralı penceresinin «Basit / Ayrıntılı» karşılaştırması için örnek mesajlar (kullanıcı isteği 2026-12-23).

Örnekler GERÇEK biçimleyiciyle (tasks/ntfy_anomaly_text, tasks/ntfy_after_hours) üretilir: her anomali türü için canlı
bildirim, düzenli özet ve mesai dışı toplu bildirim, iki biçimde. Uydurma bir cihaz kullanılır; kural adının yerinde
RULE_TOKEN durur, arayüz onu penceredeki kural adıyla değiştirir. settings.ntfy_samples'a yazılır (NtfyApi::index okur);
tür listesi (eklentiler) ya da kuruluş adı değişince ve en geç saatte bir yenilenir.
"""

import datetime
import json
import logging
import time

from . import ntfy_after_hours
from . import ntfy_anomaly_text as text

log = logging.getLogger(__name__)

RULE_TOKEN = "{{kural}}"
_REFRESH_SECONDS = 3600
_last = 0.0
_sig = None

# Örnek cihaz ve türlere göre örnek ölçüm (anomali kaydının detail.text'i gibi).
_DEVICE = {"label": "Lab-3 PC12", "hostname": "lab3-pc12", "ip": "10.0.3.12", "location": "B Blok · 2. kat · Bilgisayar Lab 3"}
_MEASURE = {
    "backup_failing": "son sağlam yedek 12.01.2026 03:30; diskte yer kalmadı",
    "backup_copy_failing": "4 gündür gönderilemiyor; son kopya 12.01.2026 03:41",
    "no_login": "açılıştan beri en az 15 dk oturumsuz",
    "ntp_unsynced": "saat sunucudan 4 dk 12 sn ileride; NTP eşitlemesi kapalı",
    "cpu_cooling_weak": "%35 yükte işlemci 84 °C; aynı modeldekilerin ortalaması 58 °C",
    "disk_temp_high": "disk 58 °C; cihazın ortalaması 41 °C",
    "net_link_lost": "eth0 bağlantısı 3 kez koptu",
    "log_delayed": "loglar 14 dk geç geliyor",
    "ssh_bruteforce": "10.0.9.77 adresinden 23 başarısız giriş",
    "dhcp_issue": "enp2s0: DHCPDISCOVER yanıtsız",
    "nic_error": "r8169: NETDEV WATCHDOG transmit queue timed out",
    "identity_conflict": "lab3-pc12 adı 10.0.3.12 ve 10.0.3.40'tan log gönderiyor",
    "subnet_changed": "10.0.3.0/24 → 10.0.7.0/24",
    "clock_skew": "saat 17 dk geride",
    "cmos_battery_low": "CMOS pili 2,21 V",
    "uefi_nvram_high": "boş alan %6 (4 KB / 64 KB)",
    "disk_health_bad": "SMART: 48 yeniden eşlenmiş sektör, 12 bekleyen sektör",
    "net_new_device": "MAC 3c:52:82:aa:10:5e (HP), ilk kez görüldü",
    "power_loss": "Elektrik kesildi ya da fiş çekildi (SMART ile teyit edildi) · o sırada «ogretmen» oturumu açıktı (35 dk)",
    "power_loss_possible": "Ani kapanma — olası elektrik kesintisi / fişten çekme · o sırada açık oturum yoktu",
}
# Bitmiş doğan (cihaz açılınca saptanan) türler ve anlık olaylar.
_ENDED = {"power_loss", "power_loss_possible", "power_outage_area"}
_INSTANT = {"net_new_device"}


def _anomaly(kind: str, now: datetime.datetime) -> dict:
    started = now - datetime.timedelta(minutes=37)
    a = {**_DEVICE, "kind": kind, "started_at": started, "ended_at": None,
         "detail": {"text": _MEASURE.get(kind, "")}}
    if kind in text.SERVER_KINDS:
        a |= {"label": "", "hostname": "", "ip": "", "location": "", "device_name": "Ankamon sunucusu"}
    if kind in _INSTANT:
        a["ended_at"] = started
        a["label"] = ""
        a["hostname"] = ""
    elif kind in _ENDED:
        a["ended_at"] = started + datetime.timedelta(minutes=12)
    return a


def build(labels: dict, explain: dict, title_prefix: str, now: datetime.datetime | None = None) -> dict:
    """Bütün örnekler: {"live": {tür: {"label", "simple": [başlık, metin], "detailed": [...]}}, "summary": {...},
    "after_hours": {...}}. Açık kalan cihaz (after_hours_on) canlıda da toplu gider: örneği after_hours'tadır."""
    now = now or datetime.datetime.now(datetime.timezone.utc)
    live = {}
    for kind in sorted(set(labels) | set(text.EXPLAIN)):
        if kind == ntfy_after_hours.KIND:
            continue
        a = _anomaly(kind, now)
        live[kind] = {"label": labels.get(kind, kind)}
        for style in text.STYLES:
            live[kind][style] = list(text.live_message(a, labels, explain, title_prefix, RULE_TOKEN, now=now, style=style))
    rows = [
        {"device": "Lab-3 PC12", "ip": "10.0.3.12", "location": "Bilgisayar Lab 3", "kind": "cpu_cooling_weak", "n": 4},
        {"device": "Öğretmenler Odası", "ip": "10.0.1.20", "location": "A Blok · Zemin", "kind": "no_login", "n": 3},
        {"device": "10.0.5.31", "ip": "10.0.5.31", "location": "", "kind": "net_link_lost", "n": 2},
        {"device": "Lab-3 PC07", "ip": "10.0.3.7", "location": "Bilgisayar Lab 3", "kind": "disk_temp_high", "n": 1},
    ]
    since = now - datetime.timedelta(hours=3)
    summary = {style: list(text.summary_message(rows, labels, title_prefix, RULE_TOKEN, since, now=now, style=style))
               for style in text.STYLES}
    hours = {"same": False, "weekday": (8 * 60, 17 * 60), "weekend": None}
    open_rows = [{"name": n, "ip": ip, "started_at": now - datetime.timedelta(minutes=m)}
                 for n, ip, m in (("Lab-3 PC12", "10.0.3.12", 95), ("Lab-3 PC07", "10.0.3.7", 40),
                                  ("Müdür Yardımcısı", "10.0.1.31", 15))]
    after = {}
    for style in text.STYLES:
        try:
            after[style] = list(ntfy_after_hours.compose(open_rows, hours, now, 1, None, title_prefix, RULE_TOKEN, style=style))
        except Exception:  # noqa: BLE001 — çalışma saati biçimi değişirse karşılaştırmanın kalanı yine gelsin
            log.exception("mesai dışı örneği üretilemedi")
    return {"live": live, "summary": summary, "after_hours": after,
            "after_hours_label": labels.get(ntfy_after_hours.KIND, ntfy_after_hours.KIND), "rule_token": RULE_TOKEN}


def refresh(conn, labels: dict, explain: dict, title_prefix: str) -> None:
    """Örnekleri gerekiyorsa yeniden yazar (bkz. modül açıklaması). Hata gönderimi durdurmaz."""
    global _last, _sig
    sig = (tuple(sorted(labels.items())), title_prefix)
    if sig == _sig and time.monotonic() - _last < _REFRESH_SECONDS:
        return
    try:
        data = build(labels, explain, title_prefix)
        conn.execute(
            """INSERT INTO settings (key, value) VALUES ('ntfy_samples', %s::jsonb)
               ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value""", (json.dumps(data, ensure_ascii=False),))
        _sig, _last = sig, time.monotonic()
    except Exception:  # noqa: BLE001
        log.exception("bildirim örnekleri üretilemedi")
