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

"""Ağ envanteri tablolarına yazma (bkz. db/migrations/015_network_inventory.sql)."""

from __future__ import annotations

import logging
from concurrent.futures import ThreadPoolExecutor

from psycopg.types.json import Jsonb

from .. import activity, netroles
from . import classify, hwclass, oui, osguess, probe

log = logging.getLogger("ankamon.netscan")

# Üst üste bu kadar taramada görülmeyen cihaz çevrimdışı sayılır (telefonlar uykuda ARP'yi kaçırabilir).
MISSES_BEFORE_OFFLINE = 2
# Çevrim dışı sayıldıktan sonra da bu sayının bir fazlasına kadar sayılır: en çok bu kadar taramada görünmeyen cihazın çevrim içi
# aralığı kesilmez (göç 140 net_presence tetikleyicisi, MISS_TOLERANCE; kullanıcı isteği 2026-12-29). Sonrası yazılmaz (boşuna güncelleme).
TOLERATED_MISSES = 3
# Aday sorgularında: cihazın ağı cihaz ağı mı (Ayarlar ▸ Ağ arabirimleri; bkz. netroles) YA DA cihazın kendisi cihaz
# (MAC'iyle sınıflandırılmış, elle cihaz seçilmiş ya da Cihazlar'da kayıtlı). Ayrıntılı taramalar (servis, paylaşım,
# etkinlik, ad) idari ağdaki sıradan bilgisayarlara yapılmaz ama cihazlar hangi ağda olursa olsun taranır
# (kullanıcı isteği 2026-11-09: cihazlar bütün ağ bağdaştırıcılarından algılanır). Tür Varlıklar'daki gibidir: elle seçilen tür
# otomatik türü ezer (kullanıcı isteği 2026-12-07 — MAC'i tahta diyen ama elle «Bilgisayar» yapılan varlık cihaz sayılmaz).
# Bu taramaların hepsi cihaza IP ile gider: yalnız ARP'de görünen, IP ile ulaşılamayan varlık aday olmaz (kullanıcı isteği
# 2026-12-25; kural göç 135'teki net_visible_only).
_DEVICE_NET = ("(" + netroles.device_net_sql("n") + f" OR COALESCE(NULLIF(d.device_type, ''), d.type_auto) = '{classify.DEVICE}'"
              " OR EXISTS (SELECT 1 FROM devices bb WHERE (bb.mac = d.mac OR bb.wifi_mac = d.mac) AND NOT bb.asset_only))"
              " AND NOT net_visible_only(d.network_id, d.ip, d.source, d.ip_reach)")
# Kapsam dışı bloklardaki çevrim içi cihaza IP ile ulaşılıp ulaşılmadığı bu aralıkla yeniden yoklanır.
REACH_MINUTES = 30


def bump(conn) -> None:
    """Arayüze "liste değişti" der (netscan_state.version; arayüz birkaç saniyede bir bakar)."""
    conn.execute("UPDATE netscan_state SET version = version + 1 WHERE id = 1")


def publish(conn, state: dict) -> None:
    conn.execute("UPDATE netscan_state SET state = %s, updated_at = now() WHERE id = 1", (Jsonb(state),))


def sync_networks(conn, detected: list[dict]) -> list[dict]:
    """Algılanan ağları kaydeder; artık bağlı olmayanları attached=false yapar. Taranacakları döner."""
    cidrs = []
    changed = False
    for net in detected:
        # local_ips: sunucunun bu ağdaki BÜTÜN adresleri (Varlıklar ▸ Ağlar ipucu — kullanıcı isteği 2026-12-23). Önceden
        # kendiliğinden bulunmuş blok sunucu ona adres alınca olağan ağ olur (source = iface).
        local_ips = [f"{ip} ({name})" for ip, (_mac, name) in net["local_macs"].items()]
        row = conn.execute(
            """INSERT INTO net_networks (cidr, ifaces, local_ip, gateway, attached, local_ips)
               VALUES (%s, %s, %s, %s, true, %s)
               ON CONFLICT (cidr) DO UPDATE SET ifaces = EXCLUDED.ifaces, local_ip = EXCLUDED.local_ip,
                   gateway = EXCLUDED.gateway, attached = true, local_ips = EXCLUDED.local_ips, source = 'iface', scan_iface = ''
               RETURNING id, scan_enabled, (xmax = 0) AS inserted""",
            (net["cidr"], net["ifaces"], net["local_ip"], net["gateway"], local_ips),
        ).fetchone()
        net["id"], net["scan_enabled"] = row["id"], row["scan_enabled"]
        changed |= row["inserted"]
        if row["inserted"]:
            activity.record(conn, f"Ağ: yeni ağ bulundu — {net['cidr']} ({', '.join(net['ifaces'])})")
        cidrs.append(net["cidr"])
    gone = conn.execute(
        "UPDATE net_networks SET attached = false WHERE attached AND source = 'iface' AND NOT (cidr::text = ANY(%s)) RETURNING cidr",
        (cidrs,),
    ).fetchall()
    for row in gone:
        activity.record(conn, f"Ağ: sunucu artık bu ağa bağlı değil — {row['cidr']}", "warn")
    if changed or gone:
        bump(conn)
    # Cihaz keşfi (ARP) bütün bağlı ağlarda — taraması açık olanlar (Ağ sayfasındaki ağ başına anahtar): cihazlar
    # hangi bağdaştırıcıdan olursa olsun bulunsun (kullanıcı isteği 2026-11-09).
    return _scannable(detected, netroles.roles(conn), device_only=False)


# ---- Kendiliğinden bulunan bloklar (göç 130; kullanıcı isteği 2026-12-23 — bkz. discovery.py) ----
# Sahte ARP seli ağ listesini doldurmasın: toplam ve saatlik üst sınır.
MAX_DISCOVERED = 64
NEW_PER_HOUR = 8
DHCP_KEEP_DAYS = 3


def network_cidrs(conn) -> list[str]:
    """Kayıtlı bütün ağlar (bağlı, bağlı olmayan ve bulunan) — bunların kapsadığı adres «yabancı» değildir."""
    return [r["cidr"] for r in conn.execute("SELECT cidr::text AS cidr FROM net_networks").fetchall()]


def dhcp_cidrs(conn) -> list[str]:
    return [r["cidr"] for r in conn.execute(
        "SELECT DISTINCT cidr::text AS cidr FROM net_dhcp_offers WHERE last_seen_at > now() - make_interval(days => %s)",
        (DHCP_KEEP_DAYS,)).fetchall()]


def add_discovered(conn, cidr: str, source: str, iface: str, evidence: str, gateway: str | None = None) -> bool:
    """Yabancı bloğu ağ listesine ekler (taraması açık); zaten kayıtlıysa yalnız son görülmesi tazelenir. Eklendiyse True."""
    if conn.execute("SELECT 1 FROM net_networks WHERE cidr = %s", (cidr,)).fetchone():
        conn.execute("UPDATE net_networks SET seen_at = now() WHERE cidr = %s AND source <> 'iface'", (cidr,))
        return False
    counts = conn.execute(
        "SELECT count(*) AS total, count(*) FILTER (WHERE discovered_at > now() - interval '1 hour') AS recent"
        " FROM net_networks WHERE source <> 'iface'").fetchone()
    if counts["total"] >= MAX_DISCOVERED or counts["recent"] >= NEW_PER_HOUR:
        log.warning("yabancı blok eklenmedi (sınır: toplam %d, son saatte %d): %s — %s",
                    counts["total"], counts["recent"], cidr, evidence)
        return False
    row = conn.execute(
        """INSERT INTO net_networks (cidr, ifaces, gateway, attached, scan_enabled, source, scan_iface, evidence, discovered_at, seen_at)
           VALUES (%s, '{}', %s, true, true, %s, %s, %s, now(), now()) ON CONFLICT (cidr) DO NOTHING RETURNING id""",
        (cidr, gateway, source, iface, evidence[:300])).fetchone()
    if not row:
        return False
    activity.record(conn, f"Ağ: yabancı blok bulundu ve taranacak — {cidr} ({evidence})", "warn")
    bump(conn)
    return True


def touch_discovered(conn, cidrs: set[str]) -> None:
    if cidrs:
        conn.execute("UPDATE net_networks SET seen_at = now() WHERE source <> 'iface' AND cidr::text = ANY(%s)", (sorted(cidrs),))


def discovered_for_sweep(conn, physical: list[str]) -> list[dict]:
    """Taranacak bulunan bloklar (apply_sweep'in beklediği biçimde). Bağlılık = tarandığı fiziksel arabirim şu an açık mı.
    targets: bloğun içindeki daha dar kayıtlı ağlar çıkarılmış parçaları (discovery.scan_targets)."""
    from . import discovery
    rows = conn.execute(
        "SELECT id, cidr::text AS cidr, scan_iface, host(gateway) AS gateway, scan_enabled, attached"
        " FROM net_networks WHERE source <> 'iface' ORDER BY cidr").fetchall()
    others = network_cidrs(conn)
    out = []
    for r in rows:
        up = r["scan_iface"] in physical
        if up != r["attached"]:
            conn.execute("UPDATE net_networks SET attached = %s WHERE id = %s", (up, r["id"]))
            bump(conn)
        if not up or not r["scan_enabled"]:
            continue
        targets = discovery.scan_targets(r["cidr"], others)
        if targets:
            out.append({"id": r["id"], "cidr": r["cidr"], "iface": r["scan_iface"], "ifaces": [r["scan_iface"]],
                        "local_ip": None, "local_macs": {}, "gateway": r["gateway"], "scan_enabled": True,
                        "targets": targets, "discovered": True})
    return out


# Bu turda taranmayan ağdaki cihaz bu kadar dakikadır görülmüyorsa çevrim dışı sayılır (bkz. mark_unswept_offline). Hemen değil:
# kısa bağlantı kopukluğu (kablo çıkıp takıldı, adres yenilendi) listeyi boşaltmasın. after_hours.FRESH ve MOVE_AFTER_MINUTES ile aynı.
UNOBSERVED_MINUTES = 15


def mark_unswept_offline(conn, swept: list[dict]) -> int:
    """Bu turda taranmayan ağlardaki çevrim içi kayıtları, UNOBSERVED_MINUTES'tir görülmüyorlarsa çevrim dışı yapar; düşürülen
    kayıt sayısını döner.

    Çevrim içi kanıtı taramadaki ARP yanıtıdır, çevrim dışına düşüren de taramadır (apply_sweep, misses). Sunucu bir ağdan
    ayrılınca (sync_networks attached=false), ağın taraması kapatılınca ya da bulunan bloğun arabirimi düşünce o ağ taranmaz ve
    kayıtları son hallerinde donuyordu: sunucu iki ağdan ayrıldıktan 2,5 gün sonra Varlıklar'da 63 cihaz, Akıllı Tahtalar'da
    yönetim bağlantısı kapalı tahtalar hâlâ çevrim içiydi (kullanıcı bildirimi 2026-12-27). Durumun değiştiği an son görüldüğü
    andır; net_presence tetikleyicisi (göç 126) aralığı da orada kapatır. Sunucunun bağlı ağdaki kendi kartı (source = 'self')
    açık kalır: o ağın taraması kapalı olsa da sunucu oradadır. Ağa yeniden bağlanınca ilk tarama cihazları yeniden yazar."""
    rows = conn.execute(
        """UPDATE net_devices d SET online = false, state_changed_at = COALESCE(d.last_seen_at, now())
             FROM net_networks n
            WHERE n.id = d.network_id AND d.online AND NOT (d.network_id = ANY(%s))
              AND (d.last_seen_at IS NULL OR d.last_seen_at < now() - make_interval(mins => %s))
              AND NOT (d.source = 'self' AND n.attached)
        RETURNING n.cidr::text AS cidr, n.attached, n.scan_enabled""",
        ([n["id"] for n in swept], UNOBSERVED_MINUTES)).fetchall()
    if not rows:
        return 0
    per_net: dict[str, list[dict]] = {}
    for r in rows:
        per_net.setdefault(r["cidr"], []).append(r)
    for cidr, items in sorted(per_net.items()):
        why = ("sunucu bu ağa bağlı değil" if not items[0]["attached"]
               else "ağın taraması kapalı" if not items[0]["scan_enabled"] else "ağ bu turda taranmadı")
        activity.record(conn, f"Ağ: {cidr} taranmıyor ({why}) — {len(items)} cihaz çevrim dışı sayıldı")
    bump(conn)
    return len(rows)


def reach_targets(conn) -> list[dict]:
    """IP ile ulaşılıp ulaşılmadığı yoklanacak varlıklar (göç 135): duyumla bulunan bloklarda, çevrim içi, REACH_MINUTES'tir
    bakılmamış ya da adresi son bakıştan sonra değişmiş olabilecek (ağ/adres değişince apply_sweep ip_reach_at'i boşaltır)."""
    return conn.execute(
        """SELECT d.id, host(d.ip) AS ip FROM net_devices d JOIN net_networks n ON n.id = d.network_id
           WHERE n.source <> 'iface' AND n.attached AND d.online AND d.ip IS NOT NULL AND d.source <> 'self'
             AND (d.ip_reach_at IS NULL OR d.ip_reach_at < now() - make_interval(mins => %s))
           ORDER BY d.ip_reach_at NULLS FIRST, d.id""", (REACH_MINUTES,)).fetchall()


def apply_reach(conn, targets: list[dict], reachable: set[str]) -> int:
    """probe.ip_reachable sonucunu yazar; erişimi değişen varlık sayısını döner (arayüzde «Yalnız görünür» işareti değişir)."""
    changed = 0
    for dev in targets:
        row = conn.execute(
            """UPDATE net_devices d SET ip_reach = %(ok)s, ip_reach_at = now()
               FROM (SELECT id, ip_reach FROM net_devices WHERE id = %(id)s) old
               WHERE d.id = old.id AND host(d.ip) = %(ip)s RETURNING (old.ip_reach IS TRUE) <> %(ok)s AS changed""",
            {"ok": dev["ip"] in reachable, "id": dev["id"], "ip": dev["ip"]}).fetchone()
        changed += bool(row and row["changed"])   # satır yok: yoklama sürerken silindi ya da adresi değişti
    # Ulaşılamayan varlığın sırada bekleyen servis/paylaşım isteği düşer: aday olmadığından sonsuza dek «sırada» görünürdü.
    conn.execute(
        """UPDATE net_devices d SET services_requested_at = NULL, shares_requested_at = NULL
           WHERE (d.services_requested_at IS NOT NULL OR d.shares_requested_at IS NOT NULL)
             AND net_visible_only(d.network_id, d.ip, d.source, d.ip_reach)""")
    if changed:
        bump(conn)
    return changed


def apply_dhcp_offers(conn, iface: str, offers: list[dict]) -> list[str]:
    """DHCP yoklamasının teklifleri: net_dhcp_offers'a yazılır; teklif edilen alt ağ kayıtlı bir ağa eşit değilse ve hiçbir
    ağın içinde kalmıyorsa bulunan ağ olarak eklenir. Eklenen blokları döner."""
    import ipaddress
    from . import discovery
    created = []
    for fields in offers:
        net = discovery.offer_cidr(fields)
        server = fields.get("Server Identifier", "").strip()
        if net is None or not server:
            continue
        conn.execute(
            """INSERT INTO net_dhcp_offers (iface, server, cidr, offered, options) VALUES (%s, %s, %s, %s, %s)
               ON CONFLICT (iface, server, cidr) DO UPDATE SET offered = EXCLUDED.offered, options = EXCLUDED.options,
                   last_seen_at = now()""",
            (iface, server, str(net), fields.get("IP Offered") or None, Jsonb(fields)))
        known = [ipaddress.ip_network(c) for c in network_cidrs(conn)]
        if any(net == k or net.subnet_of(k) for k in known):
            continue
        around = fields.get("IP Offered") or net.network_address
        block = discovery.narrow(net, around)
        gateway = (fields.get("Router") or "").split(",")[0].strip() or None
        evidence = f"DHCP: {server} sunucusu {fields.get('IP Offered') or '?'} adresini {net} alt ağından teklif etti ({iface})"
        if block != net:
            evidence += f"; blok çok büyük, {block} taranıyor"
        if add_discovered(conn, str(block), "dhcp", iface, evidence, gateway):
            created.append(str(block))
    conn.execute("DELETE FROM net_dhcp_offers WHERE last_seen_at < now() - make_interval(days => %s)", (DHCP_KEEP_DAYS,))
    return created


def _scannable(detected: list[dict], role: dict, device_only: bool = True) -> list[dict]:
    """Taranacak ağlar: taraması açık olanlar; device_only ise yalnız cihaz ağı (bkz. netroles). Arabirim role göre."""
    nets = [n for n in detected if n["scan_enabled"] and (not device_only or netroles.is_device_net(n["ifaces"], role))]
    for n in nets:
        n["iface"] = netroles.scan_iface(n, role)
    return nets


def scannable(conn, detected: list[dict]) -> list[dict]:
    """Pasif akış gözlemi için ağlar: kayıtlı scan_enabled'a ve role göre — YALNIZ cihaz ağı (idari ağın trafiği izlenmez)."""
    enabled = {r["cidr"]: r["scan_enabled"] for r in conn.execute(
        "SELECT cidr::text AS cidr, scan_enabled FROM net_networks").fetchall()}
    for n in detected:
        n["scan_enabled"] = enabled.get(n["cidr"], False)
    return _scannable(detected, netroles.roles(conn))


def _answering_macs(conn) -> set[tuple[str, str]]:
    """{(mac, ip)} — son bir dakikada yönetim ya da ölçüm bağlantısına yanıt veren cihazlar (kablolu ve kablosuz kart)."""
    rows = conn.execute(
        "SELECT mac::text AS mac, wifi_mac::text AS wifi_mac, host(ip) AS ip FROM devices"
        " WHERE online AND NOT asset_only AND last_seen_at > now() - interval '60 seconds'").fetchall()
    return {(mac, r["ip"]) for r in rows for mac in (r["mac"], r["wifi_mac"]) if mac and r["ip"]}


def _missed_but_answering(conn, existing: dict[str, dict], found: dict[str, str]) -> dict[str, str]:
    """Taramanın kaçırdığı ama o sırada yanıt veren çevrim içi cihazlar {mac: ip} (kullanıcı isteği 2026-12-29: arada taramada
    görünmeyen cihaz yanlışlıkla çevrim dışı sayılmasın). Yanıt veren adres cihazın tarama kaydındaki adresle aynı olmalı ve o
    adreste bu turda başka bir kart görülmemeli: adres başka cihaza geçmiş olabilir."""
    missed = {mac: d for mac, d in existing.items() if d["online"] and mac not in found and d["ip"]}
    if not missed:
        return {}
    answering, taken = _answering_macs(conn), set(found.values())
    return {mac: d["ip"] for mac, d in missed.items() if (mac, d["ip"]) in answering and d["ip"] not in taken}


def _devices(conn) -> dict[str, dict]:
    """MAC → cihaz. devices.mac kablolu kartın MAC'i; Wi-Fi kartının kalıcı MAC'i (wifi_mac, göç 043) de aynı
    cihaza düşer — cihaz ağa Wi-Fi ile de çıkabilir. Aynı adres iki cihazda varsa kablolu eşleşme kazanır."""
    rows = conn.execute(
        "SELECT mac::text AS mac, wifi_mac::text AS wifi_mac, coalesce(nullif(label, ''), hostname, '') AS name,"
        " hostname, coalesce(facts->>'motherboard_model', '') AS model, coalesce(os_family, '') AS os_family, smart_board,"
        " coalesce((SELECT q.os FROM device_enroll_requests q WHERE q.device_id = devices.id AND q.status = 'approved'"
        "           AND q.os <> '' ORDER BY q.id DESC LIMIT 1), '') AS enroll_os FROM devices"
        " WHERE mac IS NOT NULL OR wifi_mac IS NOT NULL"
    ).fetchall()
    out = {r["wifi_mac"]: r for r in rows if r["wifi_mac"]}
    out.update({r["mac"]: r for r in rows if r["mac"]})
    return out


def self_reported(device: dict | None) -> tuple[str, str] | None:
    """Katılım betiğiyle eklenen cihazın KENDİ bildirdiği işletim sistemi (kullanıcı isteği 2026-12-03).

    Cihaz "İstemci ekle" betiğiyle katıldıysa OS adını (ör. "Microsoft Windows 10 Home") kendisi söyler; bu, ağ taramasının
    tahmininden ve MAC önekinden her zaman daha güvenilirdir. Donanım sınıfı (hwclass) MAC bloklarına bakar ve aynı üreticinin
    (ör. Clevo) dizüstüleri de o bloklara düşer: bu yüzden Windows/macOS/Pardus-dışı Linux bildiren cihaz ASLA "Akıllı tahta"
    ya da "Pardus ETAP" sayılmaz. Dönüş (tür, OS): tür Windows/macOS için "Bilgisayar", Linux için '' (tarama karar verir,
    ama akıllı tahta olamaz). Bildirim yoksa ya da cihaz kendini ETAP olarak bildirdiyse None (olağan kurallar işler).
    """
    if not device or not device.get("enroll_os"):
        return None
    os_name = str(device["enroll_os"]).strip()
    if "etap" in os_name.lower():
        return None
    return (classify.PC if device.get("os_family") in ("windows", "macos") else ""), os_name


def _is_etap(mac: str, device: dict | None, conn=None) -> bool:
    """Tür/OS tahmini için akıllı tahta kanıtı (kullanıcı isteği 2026-12-03): cihaz kendini başka bir OS olarak bildirmediyse,
    Cihazlar'da "Bu bir akıllı tahtadır" işaretli (devices.smart_board, göç 046) ya da MAC'i bilinen bir akıllı tahta modelinde
    (hwclass — eklentilerin donanım kimliği sağlayıcıları). Yalnız Cihazlar'da kaydı olması YETMEZ — eskiden kayıtlı her cihaz
    (taramadan onaylanan Raspberry Pi dahil) tahta yapılıyordu."""
    if self_reported(device) is not None:
        return False
    return bool(device and device.get("smart_board")) or hwclass.is_board_mac(mac, conn)


def _kind_for(kind: str, reported: tuple[str, str] | None) -> str:
    """Kendini bildiren cihazda tür: bildirilen tür, yoksa tahmin; tahmin akıllı tahta ise Bilgisayar."""
    if reported is None:
        return kind
    if reported[0]:
        return reported[0]
    return classify.PC if kind in ("", classify.DEVICE) else kind


def known_ips(conn, network_id: int) -> list[str]:
    """Ağdaki kayıtlı cihazların IP'leri (kendi adreslerimiz hariç): hedefli ARP doğrulamasının adayları."""
    return [r["ip"] for r in conn.execute(
        "SELECT host(ip) AS ip FROM net_devices WHERE network_id = %s AND ip IS NOT NULL AND source <> 'self'",
        (network_id,)).fetchall()]


# Başka ağdaki kaydın "hâlâ orada" sayıldığı süre: bu süre içinde kendi ağında görülmüş çevrim içi cihaz o ağda kalır
# (aynı MAC aynı anda iki ağda: iki VLAN'a bacaklı yönlendirici, sunucunun kendisi); daha eskiyse cihaz taşınmıştır.
MOVE_AFTER_MINUTES = 15


def _adopt_moved(conn, net: dict, found: dict[str, str], existing: dict[str, dict]) -> int:
    """Bir MAC adresi = tek varlık (göç 068, kullanıcı isteği 2026-11-26). Bu ağda bulunan ama kaydı BAŞKA ağda olan
    cihaz: o ağda yakın zamanda görülmediyse (kablo/DHCP ile ağ değiştirdi) satır bu ağa taşınır — yeni satır açılmaz,
    adı/grubu/notu korunur; o ağda hâlâ görülüyorsa (aynı anda iki ağda) dokunulmaz ve bu ağın listesinden çıkarılır.
    `existing` ve `found` yerinde güncellenir; taşınan cihaz sayısını döner."""
    foreign = [mac for mac in found if mac not in existing]
    if not foreign:
        return 0
    rows = conn.execute(
        "SELECT d.id, d.mac::text AS mac, host(d.ip) AS ip, d.online, d.misses, d.source, d.hostname, d.type_auto,"
        " d.network_id, n.cidr::text AS cidr,"
        " (d.online AND d.last_seen_at > now() - make_interval(mins => %s)) AS present"
        " FROM net_devices d JOIN net_networks n ON n.id = d.network_id WHERE d.mac = ANY(%s::macaddr[])",
        (MOVE_AFTER_MINUTES, foreign)).fetchall()
    moved = 0
    for r in rows:
        mac = r["mac"]
        if r["present"]:
            found.pop(mac, None)   # aynı anda iki ağda: kayıt ilk ağında kalır
            continue
        ip = found[mac]
        conn.execute(
            "UPDATE net_devices SET network_id = %s, ip = %s, online = true, misses = 0, last_seen_at = now(),"
            " state_changed_at = now(), ip_reach = NULL, ip_reach_at = NULL WHERE id = %s", (net["id"], ip, r["id"]))
        activity.record(conn, f"Ağ: {mac} {r['hostname'] or ''} {r['cidr']} ağından {net['cidr']} ağına geçti ({r['ip'] or '?'} → {ip})"
                        .replace("  ", " "))
        existing[mac] = {**r, "ip": ip, "online": True, "misses": 0}
        moved += 1
    return moved


def _hold_deleted(conn, net: dict, found: dict[str, str], self_macs) -> None:
    """Kullanıcının sildiği ama ağda durmayı sürdüren cihaz listeye geri eklenmez (kullanıcı isteği 2026-12-30, göç 143): `found`dan
    çıkarılır. Ağdan ayrıldığı görülünce bekletme biter; sonraki bağlanışında olağan yeni cihazdır."""
    for r in conn.execute(
            "SELECT mac::text AS mac, network_id, misses FROM asset_deletions WHERE network_id = %s OR mac = ANY(%s::macaddr[])",
            (net["id"], list(found))).fetchall():
        if r["mac"] in found:
            if r["mac"] not in self_macs:
                found.pop(r["mac"])
            if r["misses"] or r["network_id"] != net["id"]:
                conn.execute("UPDATE asset_deletions SET misses = 0, network_id = %s WHERE mac = %s::macaddr", (net["id"], r["mac"]))
        elif r["misses"] + 1 > TOLERATED_MISSES:
            conn.execute("DELETE FROM asset_deletions WHERE mac = %s::macaddr", (r["mac"],))
        else:
            conn.execute("UPDATE asset_deletions SET misses = misses + 1 WHERE mac = %s::macaddr", (r["mac"],))


def apply_sweep(conn, net: dict, found: dict[str, str]) -> int:
    """Tek ağın varlık taraması sonucunu işler. {mac: ip}. Değişen (yeni/durum/IP/ad) cihaz sayısını döner."""
    devices = _devices(conn)
    existing = {r["mac"]: r for r in conn.execute(
        "SELECT id, mac::text AS mac, host(ip) AS ip, online, misses, source, hostname, type_auto, os_guess"
        " FROM net_devices WHERE network_id = %s", (net["id"],)).fetchall()}
    self_macs = {mac: ip for ip, (mac, _) in net["local_macs"].items()}
    found = dict(found)
    found.update(self_macs)
    _hold_deleted(conn, net, found, self_macs)
    first_scan = not existing
    changes = _adopt_moved(conn, net, found, existing)
    found.update(_missed_but_answering(conn, existing, found))

    new = [mac for mac in found if mac not in existing]
    # Yeni cihazların adları paralel çözülür (ilk taramada yüzlerce cihaz olabilir; her biri ≤3 sn).
    names: dict[str, str] = {}
    if new:
        with ThreadPoolExecutor(max_workers=16) as pool:
            for mac, name in zip(new, pool.map(lambda m: probe.reverse_dns(found[m]), new)):
                names[mac] = name

    for mac in new:
        ip = found[mac]
        device = devices.get(mac)
        vendor = oui.vendor(mac)
        # is_device (tür/OS tahmini için) = GERÇEK ETAP akıllı tahtası kanıtı; yalnız "yönetiliyor" (devices kaydı var) olması
        # yetmez (kullanıcı isteği 2026-12-02): yoksa enroll edilen her cihaz (ör. Raspberry Pi, Windows PC) "Akıllı tahta" +
        # "Pardus ETAP" sanılıyordu. Gerçek tahtalar donanım sınıfında (hwclass) ve Vestel OUI kuralında yakalanır.
        reported = self_reported(device)
        kind = classify.guess_type(vendor=vendor, mac_random=oui.is_random(mac), is_device=_is_etap(mac, device, conn),
                                   is_gateway=ip == net.get("gateway"), is_self=mac in self_macs, scan=None)
        kind = _kind_for(kind, reported)
        hostname = names.get(mac) or (device["hostname"] if device else "") or ""
        conn.execute(
            """INSERT INTO net_devices (network_id, mac, ip, hostname, vendor, type_auto, model_auto, source,
                   online, first_seen_at, last_seen_at, state_changed_at, os_guess, os_guess_at)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, true, now(), now(), now(), %s, CASE WHEN %s <> '' THEN now() END)
               ON CONFLICT (mac) DO NOTHING""",
            (net["id"], mac, ip, hostname, vendor, kind, device["model"] if device else "",
             "self" if mac in self_macs else "scan", reported[1] if reported else "", reported[1] if reported else ""),
        )
        changes += 1
        if not first_scan:
            activity.record(conn, f"Ağ: yeni cihaz — {ip} {mac} {vendor or ''} {hostname}".strip())
    if first_scan and new:
        activity.record(conn, f"Ağ: {net['cidr']} ilk tarama — {len(new)} cihaz bulundu")

    for mac, dev in existing.items():
        if mac in found:
            ip = found[mac]
            device = devices.get(mac)
            sets = ["last_seen_at = now()", "misses = 0"]
            args: list = []
            changed = False
            if not dev["online"]:
                sets += ["online = true", "state_changed_at = now()"]
                changed = True
            if dev["ip"] != ip:
                sets += ["ip_reach_at = NULL", "ip = %s"]   # yeni adrese ulaşılıyor mu, yeniden yoklanır
                args.append(ip)
                changed = True
            # Sonradan Ankamon'a cihaz olarak kaydedilen cihaz: türü/modeli cihazdan gelsin. Katılım betiğiyle eklenen ve
            # OS'unu kendisi bildiren cihaz (Windows PC, Raspberry Pi…) akıllı tahta yapılmaz; OS'u bildirdiği addır.
            reported = self_reported(device)
            if reported:
                want = _kind_for(dev["type_auto"] or "", reported)
            elif device and _is_etap(mac, device, conn):
                want = classify.DEVICE
            elif device and dev["type_auto"] == classify.DEVICE:
                # Kayıtlı ama akıllı tahta olmayan cihaz eskiden zorla tahta yapılmıştı: MAC/üreticiden yeniden tahmin edilir.
                want = classify.guess_type(vendor=oui.vendor(mac), mac_random=oui.is_random(mac), is_device=False,
                                           is_gateway=ip == net.get("gateway"), is_self=False, scan=None)
                if want != classify.DEVICE and dev["os_guess"] and dev["os_guess"] in hwclass.board_os_labels(conn):
                    sets.append("os_guess = ''")  # tahta OS etiketi de aynı yanlış kuralın ürünüydü; servis taraması yeniden bulur
                    sets.append("services_requested_at = now()")
            else:
                want = dev["type_auto"]
            if device and dev["type_auto"] != want:
                sets += ["type_auto = %s", "model_auto = %s"]
                args += [want, device["model"]]
                changed = True
            if reported and dev["os_guess"] != reported[1]:
                sets += ["os_guess = %s", "os_guess_at = now()"]
                args.append(reported[1])
                changed = True
            if not dev["hostname"] and device and device["hostname"]:
                sets.append("hostname = %s")
                args.append(device["hostname"])
                changed = True
            conn.execute(f"UPDATE net_devices SET {', '.join(sets)} WHERE id = %s", (*args, dev["id"]))
            changes += changed
        elif dev["online"] and dev["source"] != "self":
            misses = dev["misses"] + 1
            if misses >= MISSES_BEFORE_OFFLINE:
                conn.execute("UPDATE net_devices SET online = false, misses = %s, state_changed_at = now()"
                             " WHERE id = %s", (misses, dev["id"]))
                changes += 1
            else:
                conn.execute("UPDATE net_devices SET misses = %s WHERE id = %s", (misses, dev["id"]))
        elif not dev["online"] and dev["source"] != "self" and MISSES_BEFORE_OFFLINE <= dev["misses"] <= TOLERATED_MISSES:
            conn.execute("UPDATE net_devices SET misses = misses + 1 WHERE id = %s", (dev["id"],))
    conn.execute("UPDATE net_networks SET last_scan_at = now() WHERE id = %s", (net["id"],))
    if changes:
        bump(conn)
    return changes


def fill_labels(conn) -> int:
    """Boş takma adları doldurur (kalıcı; her tarama sonunda — kullanıcı isteği). Doldurulan kayıt sayısı.

    Kaynak önceliği: Cihazlar'daki takma ad, sonra net_known_aliases (MAC'e göre bilinen adlar, ör. eski
    envanterden). Ağ grid'i (net_devices) MAC ile eşleşir — cihaz kaydında MAC yoksa IP ile; Cihazlar
    grid'i (devices) bilinen adlardan MAC ile dolar. Elle girilmiş ad asla ezilmez (yalnız boş olanlar);
    bilinen adın notu, cihazın notu boşsa ona yazılır.
    """
    rows = conn.execute(
        """UPDATE net_devices d SET label = b.label
           FROM devices b
           WHERE d.label = '' AND coalesce(b.label, '') <> ''
             AND (d.mac = b.mac OR d.mac = b.wifi_mac OR (b.mac IS NULL AND b.ip IS NOT NULL AND d.ip = b.ip))
           RETURNING d.label"""
    ).fetchall()
    rows += conn.execute(
        """UPDATE net_devices d SET label = k.label,
               notes = CASE WHEN d.notes = '' THEN k.notes ELSE d.notes END
           FROM net_known_aliases k
           WHERE d.mac = k.mac AND d.label = ''
           RETURNING d.label"""
    ).fetchall()
    rows += conn.execute(
        """UPDATE devices b SET label = k.label, updated_at = now()
           FROM net_known_aliases k
           WHERE b.mac = k.mac AND coalesce(b.label, '') = ''
           RETURNING b.label"""
    ).fetchall()
    if rows:
        activity.record(conn, "Takma ad dolduruldu — " + ", ".join(dict.fromkeys(r["label"] for r in rows)))
        bump(conn)
    return len(rows)


def devices_from_devices(conn) -> int:
    """Ağ ▸ Akıllı Tahtalar satırları Ağ ▸ Varlıklar'dan beslenir (kullanıcı isteği 2026-11-09): Varlıklar'da varlık türü
    "Akıllı tahta" olan (elle seçilmiş ya da tarayıcının tahmini — MAC öneki) ama Cihazlar'da kaydı olmayan her cihaz
    için cihaz kaydı açılır (source 'scan'; takma ad, bilgisayar adı ve IP cihazdan). Kayıt yalnız AÇILIR: türü sonradan
    değişen cihazın cihaz kaydı silinmez (geçmişi/oturumları var), Akıllı Tahtalar listesinden gizlenir (bkz. backend
    DevicesApi LISTED); tür geri alınınca yeniden görünür.

    Önce sahiplenme: MAC'i boş eski bir kayıt (loglardan açılmış — yalnız bilgisayar adı/IP bilinir) aynı cihazsa
    (bilgisayar adı büyük/küçük harf duyarsız ya da IP eşleşir) yeni kayıt AÇILMAZ, MAC o kayda yazılır. Kullanıcı bildirimi
    2026-11-10: "A1-1" (etap-973494, MAC'siz) varken aynı cihaz için ikinci kayıt ("A Blok - 10C") açılmıştı.

    «İstemciyi kaldır» ile Ankamon'dan çıkarılmış MAC'e (göç 096 device_unenrolled) ikisi de yapılmaz: varlık standart ağ
    varlığı kalır, ancak açıkça yeniden eklenince (katılım onayı, Cihaz ekle) engel kalkar.

    Tahtadan başka her varlığın kaydını ensure_asset_devices açar (göç 132, asset_only). Türü sonradan «Akıllı tahta» olan
    varlığın o kaydı burada olağan cihaz kaydına çevrilir."""
    promoted = conn.execute(
        f"""UPDATE devices b SET asset_only = false, monitor_enabled = true, updated_at = now()
            FROM net_devices d
            WHERE b.asset_only AND b.mac = d.mac AND d.source <> 'self' AND NOT device_unenrolled(d.mac)
              AND COALESCE(NULLIF(d.device_type, ''), d.type_auto) = '{classify.DEVICE}'
              -- MAC'siz eski kayıt (loglardan açılmış) aynı cihazsa aşağıdaki sahiplenme kullanılır: varlık kaydı ona bırakılır.
              AND NOT EXISTS (SELECT 1 FROM devices y WHERE y.mac IS NULL
                                AND ((d.hostname <> '' AND lower(y.hostname) = lower(d.hostname)) OR y.ip = d.ip))
            RETURNING b.id, b.mac::text AS mac"""
    ).fetchall()
    for r in promoted:
        activity.record(conn, f"Varlık kaydı cihaz oldu (ağ envanterinde akıllı tahta): #{r['id']} {r['mac']}")
    adopted = conn.execute(
        f"""UPDATE devices b SET mac = d.mac, updated_at = now()
            FROM (SELECT DISTINCT ON (d.mac) d.mac, d.ip, d.hostname FROM net_devices d
                  WHERE COALESCE(NULLIF(d.device_type, ''), d.type_auto) = '{classify.DEVICE}' AND d.source <> 'self'
                    AND NOT EXISTS (SELECT 1 FROM devices x WHERE (x.mac = d.mac OR x.wifi_mac = d.mac) AND NOT x.asset_only)
                    AND NOT device_unenrolled(d.mac)
                  ORDER BY d.mac, d.online DESC, d.last_seen_at DESC NULLS LAST) d
            WHERE b.mac IS NULL AND b.id = (
                SELECT y.id FROM devices y
                WHERE y.mac IS NULL AND ((d.hostname <> '' AND lower(y.hostname) = lower(d.hostname)) OR y.ip = d.ip)
                ORDER BY (d.hostname <> '' AND lower(y.hostname) = lower(d.hostname)) DESC, y.id LIMIT 1)
            RETURNING b.id, b.mac::text AS mac"""
    ).fetchall()
    for r in adopted:
        activity.record(conn, f"Cihaz kaydına MAC eklendi (ağ envanterinden): #{r['id']} {r['mac']}")
    rows = conn.execute(
        f"""INSERT INTO devices (mac, ip, label, hostname, source)
            SELECT DISTINCT ON (d.mac) d.mac, d.ip, COALESCE(NULLIF(d.label, ''), k.label, ''), NULLIF(d.hostname, ''), 'scan'
            FROM net_devices d LEFT JOIN net_known_aliases k ON k.mac = d.mac
            WHERE COALESCE(NULLIF(d.device_type, ''), d.type_auto) = '{classify.DEVICE}' AND d.source <> 'self'
              AND NOT EXISTS (SELECT 1 FROM devices b WHERE b.mac = d.mac OR b.wifi_mac = d.mac)
              -- «İstemciyi kaldır» ile çıkarılan cihaz (göç 096) türü «Akıllı tahta» olsa da sessizce geri eklenmez.
              AND NOT device_unenrolled(d.mac)
            ORDER BY d.mac, d.online DESC, d.last_seen_at DESC NULLS LAST
            RETURNING id, host(ip) AS ip, mac::text AS mac"""
    ).fetchall()
    for r in rows:
        activity.record(conn, f"Yeni cihaz (ağ envanterinde akıllı tahta): {r['mac']} ({r['ip'] or 'IP yok'})")
    # Kayıt açılırken cihazın adı çoğu zaman henüz bilinmez (ad/NetBIOS taraması sonra doldurur): adı boş cihaz kaydı,
    # cihazın sonradan öğrenilen adını alır (kullanıcı bildirimi 2026-11-11: Cihazlar listesinde "Bilgisayar adı" boş,
    # Cihaz ayrıntılarında dolu). NetBIOS adı büyük harfle gelir (ETAP-8AB221): cihaz adları gibi küçük harfe çevrilir.
    named = conn.execute(
        """UPDATE devices b SET hostname = CASE WHEN d.hostname = upper(d.hostname) THEN lower(d.hostname) ELSE d.hostname END,
                  updated_at = now()
           FROM (SELECT DISTINCT ON (mac) mac, hostname FROM net_devices WHERE COALESCE(hostname, '') <> ''
                 ORDER BY mac, online DESC, last_seen_at DESC NULLS LAST) d
           WHERE COALESCE(b.hostname, '') = '' AND (d.mac = b.mac OR d.mac = b.wifi_mac)
           RETURNING b.id, b.hostname"""
    ).fetchall()
    for r in named:
        activity.record(conn, f"Cihaz kaydına bilgisayar adı eklendi (ağ envanterinden): #{r['id']} {r['hostname']}")
    return len(rows)


def ensure_asset_devices(conn) -> int:
    """Varlıklar'da görünen, cihaz kaydı olmayan her varlığa (yazıcı, telefon, kayıtsız bilgisayar, sunucunun kendisi…) yalnız
    varlığı temsil eden kayıt açar (kullanıcı isteği 2026-12-24; SQL ve asset_only'nin anlamı: göç 132). Her tarama sonunda,
    devices_from_devices'tan SONRA çağrılır: tahtalar önce olağan kayıt olarak açılır ya da eski kayda bağlanır."""
    return conn.execute("SELECT ensure_asset_devices() AS n").fetchone()["n"]


def device_ips_from_devices(conn) -> int:
    """Varlıklar'daki cihazın IP'si en güncel keşiften (kullanıcı isteği 2026-11-09): cihazın IP'si tarayıcıdan sonra
    loglarından (gönderenin MAC'i cihazınkiyle eşleşerek — bkz. tasks/devices_from_logs) değiştiyse ve yeni adres
    cihazın ağındaysa cihaz satırı da o adrese geçer. Tersi (tarama → cihaz) fill_device_ips'te."""
    rows = conn.execute(
        """UPDATE net_devices d SET ip = b.ip
           FROM devices b, net_networks n
           WHERE n.id = d.network_id AND b.mac = d.mac AND b.ip IS NOT NULL AND b.ip << n.cidr
             AND d.ip IS DISTINCT FROM b.ip AND b.last_log_at > COALESCE(d.last_seen_at, 'epoch'::timestamptz)
           RETURNING d.id"""
    ).fetchall()
    if rows:
        bump(conn)
    return len(rows)


def fill_device_ips(conn) -> int:
    """Cihazların IP'si, ağ taramasının o MAC için bulduğu adresle (hangi ağda olursa olsun):
      - IP'si olmayan cihaz (Cihaz ekle'de yalnız MAC girilmiş): bilinen herhangi bir adres;
      - IP'si değişmiş cihaz (DHCP — kullanıcı bildirimi 2026-11-09: Arge 1 yeni adres alınca kapalı görünüyordu):
        tarama MAC'i 15 dk içinde çevrim içi gördüyse o adres.
    Önce kablolu MAC (devices.mac), o çevrim içi değilse Wi-Fi kartının MAC'i (devices.wifi_mac). MAC ARP ile görülür,
    sahte kaynak adresiyle değiştirilemez."""
    fresh = "d.online AND d.last_seen_at > now() - interval '15 minutes'"
    rows = conn.execute(
        f"""UPDATE devices b SET ip = d.ip, updated_at = now()
           FROM (SELECT DISTINCT ON (mac) mac, ip, online, last_seen_at FROM net_devices
                 WHERE ip IS NOT NULL ORDER BY mac, online DESC, last_seen_at DESC NULLS LAST) d
           WHERE b.mac = d.mac AND (b.ip IS NULL OR ({fresh} AND b.ip IS DISTINCT FROM d.ip))
           RETURNING b.id"""
    ).fetchall()
    rows += conn.execute(
        f"""UPDATE devices b SET ip = d.ip, updated_at = now()
           FROM (SELECT DISTINCT ON (mac) mac, ip, online, last_seen_at FROM net_devices
                 WHERE ip IS NOT NULL ORDER BY mac, online DESC, last_seen_at DESC NULLS LAST) d
           WHERE b.wifi_mac = d.mac AND (b.ip IS NULL OR ({fresh} AND b.ip IS DISTINCT FROM d.ip))
             AND NOT EXISTS (SELECT 1 FROM net_devices w WHERE w.mac = b.mac AND w.online
                             AND w.last_seen_at > now() - interval '15 minutes')
           RETURNING b.id"""
    ).fetchall()
    if rows:
        bump(conn)
    return len(rows)


def update_etap(conn) -> int:
    """Cihazlar ve ağ cihazları için donanım sınıfını (etap sütunu — bkz. hwclass.resolve) günceller; her tarama sonunda.
    Sağlayıcı yoksa ya da eklentisi devre dışıysa sütun boşalır.

    Kaynak önceliği (sağlayıcının): Cihazlar'daki SSH ile okunmuş anakart modeli (kesin), yoksa maskelenmiş MAC öneki.
    Akıllı tahta olarak tanınan ağ cihazının otomatik türü "Akıllı tahta" olur, otomatik modeli boşsa
    doldurulur (elle girilen tür/model ayrı sütunlardadır, ezilmez). Değişen kayıt sayısını döner.
    """
    changed = 0
    devs = _devices(conn)
    for row in conn.execute(
            "SELECT id, mac::text AS mac, facts->>'motherboard_model' AS mb, etap FROM devices").fetchall():
        # Kendini başka bir OS olarak bildiren cihaz (bkz. self_reported) ETAP modeli sayılmaz: MAC bloğu eşleşmesi yanıltıcıdır.
        value = None if self_reported(devs.get(row["mac"])) else hwclass.resolve(row["mac"], row["mb"], conn)
        if value != row["etap"]:
            conn.execute("UPDATE devices SET etap = %s WHERE id = %s", (Jsonb(value) if value else None, row["id"]))
            changed += 1
    for dev in conn.execute(
            """SELECT d.id, d.mac::text AS mac, d.etap, d.type_auto, d.model_auto,
                      b.facts->>'motherboard_model' AS mb
               FROM net_devices d LEFT JOIN devices b ON b.id = (
                   SELECT x.id FROM devices x WHERE x.mac = d.mac OR x.wifi_mac = d.mac
                   ORDER BY (x.mac = d.mac) IS TRUE DESC, x.id LIMIT 1)""").fetchall():
        value = None if self_reported(devs.get(dev["mac"])) else hwclass.resolve(dev["mac"], dev["mb"], conn)
        sets, args = [], []
        if value != dev["etap"]:
            sets.append("etap = %s")
            args.append(Jsonb(value) if value else None)
        if value and value.get("tahta"):
            if dev["type_auto"] != classify.DEVICE:
                sets.append("type_auto = %s")
                args.append(classify.DEVICE)
            if not dev["model_auto"]:
                sets.append("model_auto = %s")
                args.append(value.get("ad") or "")
        if sets:
            conn.execute(f"UPDATE net_devices SET {', '.join(sets)} WHERE id = %s", (*args, dev["id"]))
            changed += 1
    if changed:
        bump(conn)
    return changed


def next_service_target(conn, rescan_hours: int, requested_only: bool) -> dict | None:
    """Servis taraması sıradaki cihaz: önce kullanıcının istedikleri, sonra hiç taranmamışlar, sonra eskiler."""
    cond = "d.services_requested_at IS NOT NULL" if requested_only else (
        "(d.services_requested_at IS NOT NULL OR d.services_scanned_at IS NULL"
        " OR d.services_scanned_at < now() - make_interval(hours => %s))")
    return conn.execute(
        f"""SELECT d.id, host(d.ip) AS ip, d.mac::text AS mac, d.vendor, d.hostname, d.network_id,
                  host(n.gateway) AS gateway
           FROM net_devices d JOIN net_networks n ON n.id = d.network_id
           WHERE d.online AND d.ip IS NOT NULL AND d.source <> 'self' AND n.scan_enabled AND n.attached AND {_DEVICE_NET}
             AND {cond}
           ORDER BY d.services_requested_at DESC NULLS LAST, d.services_scanned_at NULLS FIRST, d.id
           LIMIT 1""",
        () if requested_only else (rescan_hours,),
    ).fetchone()


def apply_services(conn, dev: dict, scan: dict | None) -> None:
    """nmap sonucunu yazar; tür/modeli yeniden tahmin eder. scan None (hata) ise yalnız zaman damgası."""
    if scan is None:
        conn.execute("UPDATE net_devices SET services_scanned_at = now(), services_requested_at = NULL"
                     " WHERE id = %s", (dev["id"],))
        bump(conn)
        return
    device = _devices(conn).get(dev["mac"])
    # is_device = GERÇEK akıllı tahta kanıtı (hwclass), yalnız yönetiliyor olması değil (bkz. yukarıdaki not,
    # kullanıcı isteği 2026-12-02): enroll edilen Raspberry Pi/PC "Akıllı tahta"/"Pardus ETAP" sanılmasın.
    reported = self_reported(device)
    kind = classify.guess_type(vendor=dev["vendor"], mac_random=oui.is_random(dev["mac"]),
                               is_device=_is_etap(dev["mac"], device, conn),
                               is_gateway=dev["ip"] == dev.get("gateway"), is_self=False, scan=scan)
    kind = _kind_for(kind, reported)
    model = classify.guess_model(scan, device["model"] if device else "")
    # İşletim sistemi: bu taramada bulunamazsa önceki tahmin korunur (yenisi gelene kadar hatırlanır — bkz. osguess).
    # Cihaz OS'unu katılımda kendisi bildirdiyse o kullanılır (tarama tahmininden kesindir).
    os_name = reported[1] if reported else osguess.guess(scan, is_device=_is_etap(dev["mac"], device, conn),
                                                         device_os=hwclass.board_os(dev["mac"], conn))
    with conn.transaction():
        conn.execute(
            "DELETE FROM net_services WHERE device_id = %s AND NOT (proto || '/' || port = ANY(%s))",
            (dev["id"], [f"{p['proto']}/{p['port']}" for p in scan["ports"]]),
        )
        for p in scan["ports"]:
            conn.execute(
                """INSERT INTO net_services (device_id, proto, port, service, product, version, extra, last_seen_at)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, now())
                   ON CONFLICT (device_id, proto, port) DO UPDATE SET service = EXCLUDED.service,
                       product = EXCLUDED.product, version = EXCLUDED.version, extra = EXCLUDED.extra,
                       last_seen_at = now()""",
                (dev["id"], p["proto"], p["port"], p["service"], p["product"], p["version"], p["extra"]),
            )
        conn.execute(
            """UPDATE net_devices SET services_scanned_at = now(), services_requested_at = NULL,
                   os_guess = CASE WHEN %s <> '' THEN %s ELSE os_guess END,
                   os_guess_at = CASE WHEN %s <> '' THEN now() ELSE os_guess_at END, scan_info = %s,
                   type_auto = CASE WHEN %s <> '' THEN %s ELSE type_auto END,
                   model_auto = CASE WHEN %s <> '' THEN %s ELSE model_auto END,
                   hostname = CASE WHEN hostname = '' THEN %s ELSE hostname END
               WHERE id = %s""",
            (os_name, os_name, os_name,
             Jsonb({"os_type": scan["os_type"], "os_vendor": scan["os_vendor"], "os_nmap": scan["os"],
                    "os_accuracy": scan.get("os_accuracy", 0), "smb_os": scan.get("smb_os", "")}),
             kind, kind, model, model, scan["hostname"], dev["id"]),
        )
    bump(conn)


def service_queue(conn, rescan_hours: int) -> tuple[int, int]:
    """(bekleyen, toplam): servis taraması gereken çevrim içi cihazlar / taranabilir tüm çevrim içi cihazlar."""
    row = conn.execute(
        f"""SELECT count(*) FILTER (WHERE d.services_requested_at IS NOT NULL OR d.services_scanned_at IS NULL
                                   OR d.services_scanned_at < now() - make_interval(hours => %s)) AS pending,
                  count(*) AS total
           FROM net_devices d JOIN net_networks n ON n.id = d.network_id
           WHERE d.online AND d.ip IS NOT NULL AND d.source <> 'self' AND n.scan_enabled AND n.attached AND {_DEVICE_NET}""",
        (rescan_hours,),
    ).fetchone()
    return row["pending"], row["total"]


def request_services_after_sweep(conn, fresh_minutes: int) -> int:
    """«Şimdi tara» = varlık + servis taraması (kullanıcı isteği 2026-11-24): elle başlatılan tarama bitince çevrim içi
    taranabilir cihazlar servis sırasının başına alınır (services_requested_at). Zaten sırada olan ya da son fresh_minutes
    içinde taranmış cihaz yeniden istenmez — art arda basışta aynı nmap işi iki kez çalışmaz. @return istenen cihaz sayısı."""
    cur = conn.execute(
        f"""UPDATE net_devices d SET services_requested_at = now()
           FROM net_networks n
           WHERE n.id = d.network_id AND d.online AND d.ip IS NOT NULL AND d.source <> 'self'
             AND n.scan_enabled AND n.attached AND {_DEVICE_NET}
             AND d.services_requested_at IS NULL
             AND (d.services_scanned_at IS NULL OR d.services_scanned_at < now() - make_interval(mins => %s))""",
        (fresh_minutes,),
    )
    if cur.rowcount:
        bump(conn)
    return cur.rowcount


# ---------------------------------------------------------------- SMB/NetBIOS paylaşımları (ayrı kanal)
# Aday cihaz: çevrim içi, taranabilir ağda, net_services'te 139 ya da 445 portu AÇIK (NetBIOS/SMB) olan.
_SHARE_CAND = ("d.online AND d.ip IS NOT NULL AND d.source <> 'self' AND n.scan_enabled AND n.attached AND " + _DEVICE_NET +
               " AND EXISTS (SELECT 1 FROM net_services s WHERE s.device_id = d.id AND s.port IN (139, 445))")


def samba_access(conn) -> tuple[str, str]:
    """Kayıtlı Samba erişimi (settings.samba_access) — guest reddedilen cihazlarda denenir."""
    row = conn.execute("SELECT value FROM settings WHERE key = 'samba_access'").fetchone()
    access = (row["value"] if row else None) or {}
    return access.get("user") or "", access.get("password") or ""


def next_shares_target(conn, rescan_hours: int, requested_only: bool) -> dict | None:
    cond = "d.shares_requested_at IS NOT NULL" if requested_only else (
        "(d.shares_requested_at IS NOT NULL OR d.shares_scanned_at IS NULL"
        " OR d.shares_scanned_at < now() - make_interval(hours => %s))")
    return conn.execute(
        f"""SELECT d.id, host(d.ip) AS ip, d.mac::text AS mac, d.hostname,
                  EXISTS (SELECT 1 FROM devices b WHERE (b.mac = d.mac OR b.wifi_mac = d.mac OR b.ip = d.ip) AND NOT b.asset_only) AS is_device
           FROM net_devices d JOIN net_networks n ON n.id = d.network_id
           WHERE {_SHARE_CAND} AND {cond}
           ORDER BY d.shares_requested_at DESC NULLS LAST, d.shares_scanned_at NULLS FIRST, d.id
           LIMIT 1""",
        () if requested_only else (rescan_hours,),
    ).fetchone()


def shares_queue(conn, rescan_hours: int) -> tuple[int, int]:
    """(bekleyen, toplam): paylaşım taraması gereken / NetBIOS portu açık tüm çevrim içi cihazlar."""
    row = conn.execute(
        f"""SELECT count(*) FILTER (WHERE d.shares_requested_at IS NOT NULL OR d.shares_scanned_at IS NULL
                                    OR d.shares_scanned_at < now() - make_interval(hours => %s)) AS pending,
                   count(*) AS total
            FROM net_devices d JOIN net_networks n ON n.id = d.network_id
            WHERE {_SHARE_CAND}""",
        (rescan_hours,),
    ).fetchone()
    return row["pending"], row["total"]


def apply_shares(conn, dev: dict, result: dict) -> None:
    """smb_shares() sonucunu yazar: artık görülmeyen paylaşım satırları silinir, auth kaydedilir."""
    shares = result["shares"]
    with conn.transaction():
        conn.execute(
            "DELETE FROM net_shares WHERE device_id = %s AND NOT (name = ANY(%s))",
            (dev["id"], [s["name"] for s in shares]),
        )
        for s in shares:
            conn.execute(
                """INSERT INTO net_shares (device_id, name, stype, comment, path, last_seen_at)
                   VALUES (%s, %s, %s, %s, %s, now())
                   ON CONFLICT (device_id, name) DO UPDATE SET stype = EXCLUDED.stype,
                       comment = EXCLUDED.comment, path = EXCLUDED.path, last_seen_at = now()""",
                (dev["id"], s["name"], s["stype"], s["comment"], s["path"]),
            )
        conn.execute(
            "UPDATE net_devices SET shares_scanned_at = now(), shares_requested_at = NULL, shares_auth = %s"
            " WHERE id = %s",
            (result["auth"], dev["id"]),
        )
    bump(conn)


# Ağ etkinliği (IP ID örneklemesi) yalnız Windows'ta güvenilirdir (bkz. activity.py); os_guess ile süzülür.
_ACTIVITY_CAND = ("d.online AND d.ip IS NOT NULL AND d.source <> 'self' AND n.scan_enabled AND n.attached AND " + _DEVICE_NET +
                  " AND d.os_guess ILIKE '%%windows%%'")


def activity_targets(conn, rescan_minutes: int) -> list[dict]:
    """Etkinliği örneklenecek çevrim içi Windows cihazları (hiç ölçülmemiş ya da süresi dolmuş)."""
    return conn.execute(
        f"""SELECT d.id, host(d.ip) AS ip
           FROM net_devices d JOIN net_networks n ON n.id = d.network_id
           WHERE {_ACTIVITY_CAND}
             AND (d.activity_at IS NULL OR d.activity_at < now() - make_interval(mins => %s))
           ORDER BY d.activity_at NULLS FIRST, d.id""",
        (rescan_minutes,),
    ).fetchall()


def lock_in_order(conn, where: str, params: tuple) -> None:
    """Birden çok cihazı tek işlemde güncelleyenler satırları önce kimlik sırasıyla kilitler. Ağ etkinliği, akış ve «son log» yazarları
    aynı cihazları ayrı sıralarla güncelleyip birbirini bekliyor, PostgreSQL birini «deadlock detected» ile düşürüyordu (2026-12-30)."""
    conn.execute(f"SELECT 1 FROM net_devices WHERE {where} ORDER BY id FOR NO KEY UPDATE", params)


def apply_activity(conn, targets: list[dict], results: dict) -> None:
    """activity.sample_many sonucunu yazar: her örneklenen cihaza activity_at, pps (ölçülemezse NULL)."""
    if not targets:
        return
    with conn.transaction():
        lock_in_order(conn, "id = ANY(%s)", ([dev["id"] for dev in targets],))
        for dev in targets:
            conn.execute(
                "UPDATE net_devices SET activity_pps = %s, activity_at = now() WHERE id = %s",
                (results.get(dev["ip"]), dev["id"]),
            )
    bump(conn)


def apply_flows(conn, results: dict) -> None:
    """flows.observe sonucunu ({mac: {pps,kbps,proto}}) MAC ile net_devices'a yazar; yalnız kayıtlı cihazlar."""
    if not results:
        return
    with conn.transaction():
        lock_in_order(conn, "mac = ANY(%s::macaddr[])", (list(results),))
        for mac, f in results.items():
            conn.execute(
                "UPDATE net_devices SET flow_pps = %s, flow_kbps = %s, flow_proto = %s, flow_at = now()"
                " WHERE mac = %s::macaddr",
                (f["pps"], f["kbps"], f["proto"], mac),
            )
    bump(conn)


_HOSTNAME_CAND = ("d.online AND d.ip IS NOT NULL AND d.source <> 'self' AND n.scan_enabled AND n.attached AND " + _DEVICE_NET +
                  " AND (d.hostname IS NULL OR d.hostname = '')")


def next_hostname_target(conn, retry_hours: int) -> dict | None:
    """Hostname'i boş, çevrim içi bir cihaz (NetBIOS/SMB portu açık olanlar önce). Çözülemeyenler
    hostname_tried_at ile geciktirilir; retry_hours'tan eski denemeler yeniden sıraya girer."""
    return conn.execute(
        f"""SELECT d.id, host(d.ip) AS ip,
                   EXISTS (SELECT 1 FROM net_services s WHERE s.device_id = d.id AND s.port IN (137, 139, 445)) AS netbios
           FROM net_devices d JOIN net_networks n ON n.id = d.network_id
           WHERE {_HOSTNAME_CAND}
             AND (d.hostname_tried_at IS NULL OR d.hostname_tried_at < now() - make_interval(hours => %s))
           ORDER BY netbios DESC, d.hostname_tried_at NULLS FIRST, d.id
           LIMIT 1""",
        (retry_hours,),
    ).fetchone()


def apply_hostname(conn, dev: dict, name: str) -> None:
    """Çözülen adı yazar (hâlâ boşsa); her durumda deneme anını işaretler (yeniden-denemeyi geciktirir)."""
    if name:
        conn.execute(
            "UPDATE net_devices SET hostname = %s, hostname_tried_at = now()"
            " WHERE id = %s AND (hostname IS NULL OR hostname = '')",
            (name, dev["id"]),
        )
        bump(conn)
    else:
        conn.execute("UPDATE net_devices SET hostname_tried_at = now() WHERE id = %s", (dev["id"],))
