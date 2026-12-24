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

"""Anomali: açık kalan cihaz (after_hours_on) — tesisin mesai saatleri dışında çevrim içi görülen varlık (kullanıcı isteği 2026-12-09).

Kullanıcının yapılandırması gereken türdür; iki koşul birlikte sağlanmadan hiç kayıt üretmez:
  - mesai saatleri: Sistem ▸ Ayarlar ▸ Kuruluş (settings.organization.work_hours, bkz. facility_hours),
  - denetimin kendisi: Sağlık ▸ Yardım ▸ Denetim türleri ▸ Açık kalan cihaz (settings.after_hours_watch, yalnız yönetici;
    backend AfterHoursWatchApi). Kapsam bir DIŞLAMA listesidir ({enabled, excluded_macs}): yapılandırma bütün varlıklar
    seçili başlar, kullanıcı istemediklerini çıkarır; sonradan Varlıklar'a eklenen varlık kendiliğinden kapsama girer.
    Ankamon sunucusunun kendisi (source 'self') hiç sayılmaz.

Varlık = Ağ ▸ Varlıklar satırı (net_devices, bir MAC = tek varlık). "Çevrim içi" kanıtı üç yoldan biri:
  - ağ taraması: net_devices.online + last_seen_at,
  - log gönderimi: varlığın IP'sinden (net_devices.last_log_at) ya da bağlı cihaz kaydına (devices.last_log_at) log geldi,
  - yönetilen cihazın Ankamon yoklaması (devices.online + last_seen_at, 10 sn'de bir TCP yoklaması).
Yönetilen cihazın iki bayrağı da "kapalı" diyorsa yalnız log yetmez (kapanırken gönderilen son loglar cihazı açık
göstermesin). Kanıt FRESH'ten eski ise varlık şu an açık sayılmaz.

Zamanlama: mesai dışı dönem kapanışta başlar; denetim kapanıştan GRACE sonra işler (bilgisayarların kapanma işlemi ve ETAP'ın
boşta otomatik kapanması — yaygın ayar 20 dk — için pay). Kayıt varlık başınadır (host = MAC, bağlı cihaz kaydı varsa
device_id); başlangıç = denetimin başladığı an ya da varlığın sonradan açıldığı an. Kayıt biter: varlık FRESH boyunca hiçbir
yoldan görülmezse (son görülme), mesai başlayınca (açılış anı), varlık kapsamdan çıkarılınca ya da denetim/mesai saatleri
kaldırılınca. Aynı dönemde REJOIN içinde yeniden görülen varlığın son kaydı yeniden açılır (tarama gecikmesi kaydı bölmesin).
Bağlı cihazın kablolu ve Wi-Fi MAC'i ikisi de görülürse tek kayıt yazılır (kablolu önce).

Kural kapsamı kendisi yönetir (kayıtları sürdürür/kapatır): kapsam döndürmez, `since` kullanılmaz. Bildirim kayıt başına değil
topludur ve günde en çok 3 kez gider — bkz. tasks/ntfy_after_hours.py.
"""

from __future__ import annotations

import datetime

from .. import facility_hours

KIND = "after_hours_on"
EVERY = 60
# Kapanıştan sonra denetimin başlaması için beklenen süre (backend AnomaliesApi KINDS metni ve AfterHoursWatchApi ile aynı).
GRACE = datetime.timedelta(minutes=30)
# Kanıt bu kadar yeniyse varlık "şu an açık": ağ taraması yükle 30 sn–5 dk arayla döner (netscan.load), log seyrek gelebilir.
FRESH = datetime.timedelta(minutes=15)
# Kaydı kapanan varlık bu süre içinde yeniden görülürse yeni kayıt açılmaz, son kayıt sürer.
REJOIN = datetime.timedelta(minutes=30)

_SOURCE_TEXT = {"scan": "ağ taraması", "log": "log gönderimi", "probe": "Ankamon yoklaması"}

# Ad: Varlıklar'ın "Takma ad / Ad"ı (ui.network.Ops.deviceName) — önce varlığın ve bağlı cihazın takma adı, sonra bilinen
# takma ad, bilgisayar adı, IP, MAC (backend AfterHoursWatchApi::ASSET_NAME_SQL ve tasks/ntfy_after_hours ile aynı sıra).
_ASSETS = """
SELECT n.mac::text AS mac, host(n.ip) AS ip, n.online AS net_online, n.state_changed_at,
       CASE WHEN n.online THEN n.last_seen_at END AS scan_at,
       GREATEST(n.last_log_at, b.last_log_at) AS log_at,
       b.id AS device_id, b.online AS device_online,
       CASE WHEN b.online THEN b.last_seen_at END AS probe_at,
       (b.mac = n.mac) IS TRUE AS wired,
       COALESCE(NULLIF(n.label, ''), NULLIF(b.label, ''), NULLIF(k.label, ''), NULLIF(n.hostname, ''), NULLIF(b.hostname, ''),
                host(n.ip), n.mac::text) AS name,
       COALESCE(NULLIF(w.name, ''), w.cidr::text) AS network
FROM net_devices n
JOIN net_networks w ON w.id = n.network_id
LEFT JOIN devices b ON b.id = (SELECT x.id FROM devices x WHERE (x.mac = n.mac OR x.wifi_mac = n.mac) AND NOT x.asset_only
                               ORDER BY (x.mac = n.mac) IS TRUE DESC, x.id LIMIT 1)
LEFT JOIN net_known_aliases k ON k.mac = n.mac
WHERE n.source <> 'self'
"""

# Süren kayıtlar (hangi dönemden olursa olsun) + bu dönemde açılıp kapanmışlar (yeniden açma için).
_RECORDS = """
SELECT host, device_id, device_name, started_at, ended_at, detail FROM anomalies
WHERE kind = %s AND (ended_at IS NULL OR started_at >= %s)
ORDER BY host, started_at
"""


def load_watch(conn) -> dict:
    """settings.after_hours_watch → {"enabled", "excluded"} (MAC'ler küçük harf, iki nokta ayraçlı — macaddr::text biçimi)."""
    row = conn.execute("SELECT value FROM settings WHERE key = 'after_hours_watch'").fetchone()
    value = (row["value"] if row else None) or {}
    if not isinstance(value, dict):
        value = {}
    return {"enabled": bool(value.get("enabled")),
            "excluded": {str(m).lower() for m in value.get("excluded_macs") or [] if m}}


def evidence(asset: dict, now: datetime.datetime, since: datetime.datetime) -> tuple[list[str], datetime.datetime | None]:
    """Varlığın şu an açık olduğunu gösteren yollar (since'ten sonra ve FRESH içinde) ve bilinen son görülme anı."""
    managed_off = asset.get("device_id") is not None and asset.get("device_online") is False and not asset.get("net_online")
    times = {"scan": asset.get("scan_at"), "probe": asset.get("probe_at"),
             "log": None if managed_off else asset.get("log_at")}
    known = [t for t in times.values() if t is not None]
    fresh = sorted(src for src, t in times.items() if t is not None and t >= since and t >= now - FRESH)
    return fresh, (max(known) if known else None)


def _clamp(value, low, high):
    return max(low, min(value, high))


def _one_per_device(assets: list[dict]) -> list[dict]:
    """Aynı cihaz kaydına bağlı birden çok varlıktan (kablolu + Wi-Fi MAC) biri: kablolu önce."""
    chosen, seen = [], set()
    for a in sorted(assets, key=lambda x: (not x["wired"], x["mac"])):
        if a["device_id"] is not None:
            if a["device_id"] in seen:
                continue
            seen.add(a["device_id"])
        chosen.append(a)
    return chosen


def _detail(asset: dict, sources: list[str], hours: dict, closed_at: datetime.datetime) -> dict:
    ways = ", ".join(_SOURCE_TEXT.get(s, s) for s in sources) or "—"
    text = (f"Mesai dışında açık (kapanış {closed_at.astimezone():%H:%M}; {facility_hours.describe_work_hours(hours)}); "
            f"görüldüğü yol: {ways}")
    if asset.get("ip"):
        text += f"; IP {asset['ip']}"
    return {"text": text, "mac": asset["mac"], "ip": asset.get("ip"), "network": asset.get("network"), "sources": sources,
            "closed_at": closed_at.isoformat()}


def _ended(record: dict, end: datetime.datetime, why: str) -> dict:
    detail = dict(record["detail"] or {})
    detail["end_reason"] = why
    detail["text"] = f"{detail.get('text') or 'Mesai dışında açık'} — {why}"
    return {"host": record["host"], "device_id": record["device_id"], "device_name": record["device_name"],
            "started_at": record["started_at"], "ended_at": end, "detail": detail}


def detect(conn, since):  # noqa: ARG001 — kural kayıtlarını kendisi yönetir (bkz. modül açıklaması)
    now = conn.execute("SELECT now() AS now").fetchone()["now"]
    hours = facility_hours.load_work_hours(conn)
    watch = load_watch(conn)
    active = hours is not None and watch["enabled"]
    closed_at = facility_hours.off_hours_start(hours, now) if active else None
    effective = closed_at + GRACE if closed_at else None
    watching = effective is not None and now >= effective

    records = conn.execute(_RECORDS, (KIND, effective or now)).fetchall()
    assets = {a["mac"]: a for a in conn.execute(_ASSETS).fetchall()} if active else {}
    found = []
    open_hosts, open_devices = set(), set()
    latest_closed = {}
    for r in records:
        if r["ended_at"] is not None:
            latest_closed[r["host"]] = r      # sorgu sıralı: host başına bu dönemin son kapanmış kaydı
            continue
        a = assets.get(r["host"])
        start = r["started_at"]
        if not active:
            found.append(_ended(r, max(start, now), "denetim kapatıldı ya da mesai saatleri kaldırıldı"))
            continue
        if a is None:
            found.append(_ended(r, max(start, now), "varlık kaydı silindi"))
            continue
        if r["host"] in watch["excluded"]:
            found.append(_ended(r, max(start, now), "varlık denetimden çıkarıldı"))
            continue
        sources, last = evidence(a, now, start)
        last = last or start
        if effective is None or start < effective:
            # Mesai başladı (ya da kayıt önceki bir mesai dışı dönemden kaldı — worker kapalıydı): dönemin sonunda biter.
            opens = facility_hours.next_opening(hours, start) or now
            end = _clamp(min(last, opens), start, now)
            found.append(_ended(r, end, "mesai başladı" if last >= opens else "sonra görülmedi (kapandı)"))
            continue
        if not sources:
            found.append(_ended(r, _clamp(last, start, now), "sonra görülmedi (kapandı)"))
            continue
        open_hosts.add(r["host"])
        if a["device_id"] is not None:
            open_devices.add(a["device_id"])
        found.append({"host": r["host"], "device_id": a["device_id"], "device_name": a["name"], "started_at": start,
                      "ended_at": None, "detail": r["detail"] or {}})
    if not watching:
        return found, []

    candidates = []
    for a in assets.values():
        if a["mac"] in watch["excluded"] or a["mac"] in open_hosts or a["device_id"] in open_devices:
            continue
        sources, _ = evidence(a, now, effective)
        if sources:
            candidates.append(dict(a, sources=sources))
    for a in _one_per_device(candidates):
        prev = latest_closed.get(a["mac"])
        if prev is not None and prev["ended_at"] >= now - REJOIN:
            # Kısa kesinti (tarama gecikmesi, Wi-Fi sıçraması): aynı kayıt sürer.
            found.append({"host": a["mac"], "device_id": a["device_id"], "device_name": a["name"],
                          "started_at": prev["started_at"], "ended_at": None,
                          "detail": _detail(a, a["sources"], hours, closed_at)})
            continue
        if prev is not None:
            started = now                 # bu dönemde kapanıp sonra yeniden açıldı
        else:
            came = a["state_changed_at"] if a["net_online"] and a["state_changed_at"] else now
            started = _clamp(came, effective, now)   # kapanıştan önce açılmışsa denetimin başladığı an
        found.append({"host": a["mac"], "device_id": a["device_id"], "device_name": a["name"], "started_at": started,
                      "ended_at": None, "detail": _detail(a, a["sources"], hours, closed_at)})
    return found, []
