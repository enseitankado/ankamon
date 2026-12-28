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

"""Ağ envanteri tarayıcısı (supervisord "netscan").

İki iş, iki iş parçacığı:
  - Varlık taraması (ana döngü): bağlı her fiziksel ağı ARP ile tarar, cihazları çevrimiçi/çevrimdışı
    işaretler. Öncelik budur. Aralık makinenin yüküne göre MIN..MAX_INTERVAL arasında kendiliğinden
    ayarlanır; makine yoğunsa tarama ertelenir (bkz. load.py).
  - Servis taraması (arka iş parçacığı): çevrimiçi cihazların açık portlarını/servislerini nmap ile
    TEK TEK, yalnız makine gerçekten müsaitken tarar (her cihaz SERVICE_RESCAN_HOURS'ta bir).
    Kullanıcının "Servisleri tara" dediği cihazlar sıranın başına geçer.

Arayüz istekleri pg_notify('ankamon_netscan', 'sweep' | 'sweep_services' | 'services') ile anında gelir (bkz. NetworkApi).
'sweep_services' = Varlıklar ▸ «Şimdi tara»: varlık taraması biter bitmez çevrim içi cihazlar servis sırasına alınır.
Her değişiklikte netscan_state.version artar; arayüz bunu birkaç saniyede bir okuyup listeyi tazeler.
"""

from __future__ import annotations

import ipaddress
import logging
import os
import select
import threading
import time

from .. import db, ssh_trust
from . import activity, discovery, flows, ifaces, load, probe, standby_nic, store

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("ankamon.netscan")

SERVICE_RESCAN_HOURS = int(os.environ.get("NETSCAN_SERVICE_RESCAN_HOURS", "24"))
TOP_PORTS = int(os.environ.get("NETSCAN_TOP_PORTS", "1000"))
# Servis taramaları arasında makineye nefes aldırılır.
SERVICE_PAUSE = 5
# Paylaşım (SMB) taraması servis taramasından hafiftir ama yine kendi aralığıyla yenilenir.
SHARES_RESCAN_HOURS = int(os.environ.get("NETSCAN_SHARES_RESCAN_HOURS", "24"))
SHARES_PAUSE = 2
# Ağ etkinliği (IP ID örneklemesi): hafif; çevrim içi Windows cihazlar toplu örneklenir (bkz. activity.py).
ACTIVITY_RESCAN_MINUTES = int(os.environ.get("NETSCAN_ACTIVITY_RESCAN_MINUTES", "5"))
ACTIVITY_GAP = float(os.environ.get("NETSCAN_ACTIVITY_GAP", "4"))
ACTIVITY_PAUSE = 30
# Görülen akış gözlemi (pasif AF_PACKET): her pencere boyunca dinleyip cihaz başına yoğunluk çıkarır.
FLOW_WINDOW = float(os.environ.get("NETSCAN_FLOW_WINDOW", "30"))
FLOW_PAUSE = 5
# Hostname çözme (NetBIOS + ters DNS): hostname'i boş çevrim içi cihazlar tek tek adlandırılmaya çalışılır.
HOSTNAME_RETRY_HOURS = int(os.environ.get("NETSCAN_HOSTNAME_RETRY_HOURS", "6"))
HOSTNAME_PAUSE = 3
# Yabancı blok keşfi (kullanıcı isteği 2026-12-23; bkz. discovery.py): pasif ARP birikimi bu aralıkla değerlendirilir; DHCP
# sunucuları bu aralıkla yoklanır (rastgele MAC ile DISCOVER — adres almaz; havuzda geçici teklif bırakır, sık olmasın).
ARP_FLUSH_SECONDS = int(os.environ.get("NETSCAN_ARP_FLUSH_SECONDS", "30"))
DHCP_EVERY_MINUTES = int(os.environ.get("NETSCAN_DHCP_MINUTES", "30"))
# «Şimdi tara» sonrası servis isteği: bu kadar dakika içinde zaten taranmış cihaz yeniden istenmez.
SERVICE_FRESH_MINUTES = int(os.environ.get("NETSCAN_SERVICE_FRESH_MINUTES", "60"))

_state_lock = threading.Lock()
_state: dict = {"phase": "starting"}
_wake_services = threading.Event()
_wake_shares = threading.Event()
_wake_dhcp = threading.Event()
# Ana döngünün son yük kararı (load.sample() iki okuma arasındaki farkı ölçtüğünden tek yerden çağrılır).
_decision: dict = {"busy": True, "reason": "başlıyor", "interval": load.DEFER_SECONDS, "services_ok": False}


def _set(conn, **changes) -> None:
    with _state_lock:
        _state.update(changes)
        snapshot = dict(_state)
    try:
        store.publish(conn, snapshot)
    except Exception:  # durum yazımı taramayı durdurmasın
        log.exception("durum yazılamadı")


def _service_loop() -> None:
    while True:
        try:
            with db.connect() as conn:
                while True:
                    decision = _decision
                    dev = None
                    if not decision["busy"]:
                        # Müsaitken sıradaki herhangi bir cihaz; orta yükte yalnız kullanıcının istedikleri.
                        dev = store.next_service_target(conn, SERVICE_RESCAN_HOURS,
                                                        requested_only=not decision["services_ok"])
                    pending, total = store.service_queue(conn, SERVICE_RESCAN_HOURS)
                    if dev is None:
                        waiting = pending > 0
                        _set(conn, service={"phase": "deferred" if waiting else "idle", "pending": pending, "total": total,
                                            "target": None,
                                            "reason": (decision["reason"] or "makine yeterince boş değil") if waiting else ""})
                        _wake_services.wait(60)
                        _wake_services.clear()
                        continue
                    _set(conn, service={"phase": "scanning", "pending": pending, "total": total, "target": dev["ip"],
                                        "reason": "", "started": time.time()})
                    log.info("servis taraması: %s (%s)", dev["ip"], dev["mac"])
                    started = time.monotonic()
                    scan = probe.service_scan(dev["ip"], TOP_PORTS)
                    store.apply_services(conn, dev, scan)
                    log.info("servis taraması bitti: %s — %s port, %.0f sn", dev["ip"],
                             len(scan["ports"]) if scan else "?", time.monotonic() - started)
                    _wake_services.wait(SERVICE_PAUSE)
                    _wake_services.clear()
        except Exception:
            log.exception("servis tarama döngüsü hatası")
            time.sleep(30)


def _shares_loop() -> None:
    """Ayrı kanal: NetBIOS/SMB portu açık cihazların ağ paylaşımlarını (klasör/yazıcı) tek tek bulur.

    Varlık ve servis taramalarıyla EŞ ZAMANLI (kendi iş parçacığı). smbclient ucuz olduğundan yalnız
    makine çok yoğunken (decision.busy) ertelenir; orta yükte kullanıcının istediği cihazlar, boşta
    sıradaki herhangi bir aday taranır.
    """
    while True:
        try:
            with db.connect() as conn:
                creds = store.samba_access(conn)
                while True:
                    decision = _decision
                    dev = None
                    if not decision["busy"]:
                        dev = store.next_shares_target(conn, SHARES_RESCAN_HOURS,
                                                       requested_only=not decision["services_ok"])
                    pending, total = store.shares_queue(conn, SHARES_RESCAN_HOURS)
                    if dev is None:
                        waiting = pending > 0
                        _set(conn, shares={"phase": "deferred" if waiting else "idle", "pending": pending,
                                           "total": total, "target": None,
                                           "reason": (decision["reason"] or "makine yeterince boş değil") if waiting else ""})
                        _wake_shares.wait(60)
                        _wake_shares.clear()
                        creds = store.samba_access(conn)  # Ayarlar değişmiş olabilir
                        continue
                    _set(conn, shares={"phase": "scanning", "pending": pending, "total": total, "target": dev["ip"]})
                    log.info("paylaşım taraması: %s (%s)", dev["ip"], dev["mac"])
                    # Cihazların Samba parolası yalnız onaylı ve SSH kimliğini şu an kanıtlayan cihazda denenir (taklit eden cihaza sızmasın).
                    result = probe.smb_shares(dev["ip"], dev["hostname"], creds if dev["is_device"] and ssh_trust.identity_confirmed(conn, dev["ip"]) else None)
                    store.apply_shares(conn, dev, result)
                    log.info("paylaşım taraması bitti: %s — %d paylaşım (%s)", dev["ip"],
                             len(result["shares"]), result["auth"])
                    _wake_shares.wait(SHARES_PAUSE)
                    _wake_shares.clear()
        except Exception:
            log.exception("paylaşım tarama döngüsü hatası")
            time.sleep(30)


def _activity_loop() -> None:
    """Ayrı kanal: çevrim içi Windows cihazların ağ etkinliğini (yaklaşık pkt/sn) IP ID örneklemesiyle
    tahmin eder (bkz. activity.py, bellek network-usage-study). Hedefler TOPLU örneklenir (tek gap).
    Yalnız makine çok yoğunken (decision.busy) ertelenir; ölçüm ICMP kadar hafiftir.
    """
    while True:
        try:
            with db.connect() as conn:
                while True:
                    if _decision["busy"]:
                        time.sleep(ACTIVITY_PAUSE)
                        continue
                    targets = store.activity_targets(conn, ACTIVITY_RESCAN_MINUTES)
                    if not targets:
                        time.sleep(ACTIVITY_PAUSE)
                        continue
                    results = activity.sample_many([t["ip"] for t in targets], gap=ACTIVITY_GAP)
                    store.apply_activity(conn, targets, results)
                    measured = sum(1 for v in results.values() if v is not None)
                    log.info("ağ etkinliği: %d Windows cihaz örneklendi, %d ölçüldü", len(targets), measured)
                    time.sleep(ACTIVITY_PAUSE)
        except Exception:
            log.exception("ağ etkinliği döngüsü hatası")
            time.sleep(30)


def _flow_loop() -> None:
    """Ayrı kanal: sunucunun arabirimlerinde PASİF yakalamayla cihazların görülebilir akış yoğunluğunu
    (pkt/sn, kbit/sn, baskın protokol) ölçer (bkz. flows.py). Alt ağ başına TEK arabirimde dinler
    (çift sayma olmasın). Makine çok yoğunken (decision.busy) pencere atlanır; yakalama ICMP/ARP kadar hafif.
    """
    while True:
        try:
            with db.connect() as conn:
                while True:
                    if _decision["busy"]:
                        time.sleep(ACTIVITY_PAUSE)
                        continue
                    nets = ifaces.networks()
                    # Yalnız taraması açık cihaz ağlarında dinlenir (bkz. netroles); kendi MAC'lerimiz hepsinden.
                    cap = [n["iface"] for n in store.scannable(conn, [dict(n) for n in nets])]
                    exclude = {mac for n in nets for (mac, _name) in n["local_macs"].values()}
                    if not cap:
                        time.sleep(ACTIVITY_PAUSE)
                        continue
                    results = flows.observe(cap, exclude, FLOW_WINDOW)
                    store.apply_flows(conn, results)
                    log.info("görülen akış: %d kaynak, %.0f sn pencere (%s)",
                             len(results), FLOW_WINDOW, ",".join(cap))
                    time.sleep(FLOW_PAUSE)
        except Exception:
            log.exception("görülen akış döngüsü hatası")
            time.sleep(30)


def _hostname_loop() -> None:
    """Ayrı kanal: hostname'i boş çevrim içi cihazların adını NetBIOS (nmblookup -A) ve ters DNS ile çözer
    (bkz. probe.netbios_name/reverse_dns). Çoğu Windows PC'nin DNS PTR kaydı yoktur; ad NetBIOS'tan gelir.
    Tek tek, yük-uyarlamalı; çözülemeyen cihaz hostname_tried_at ile geciktirilir (yeniden-denemeyi azaltır).
    """
    while True:
        try:
            with db.connect() as conn:
                while True:
                    if _decision["busy"]:
                        time.sleep(HOSTNAME_PAUSE)
                        continue
                    dev = store.next_hostname_target(conn, HOSTNAME_RETRY_HOURS)
                    if dev is None:
                        time.sleep(60)
                        continue
                    name = probe.netbios_name(dev["ip"]) or probe.reverse_dns(dev["ip"])
                    store.apply_hostname(conn, dev, name)
                    if name:
                        log.info("hostname çözüldü: %s → %s", dev["ip"], name)
                    time.sleep(HOSTNAME_PAUSE)
        except Exception:
            log.exception("hostname döngüsü hatası")
            time.sleep(30)


_arp_watch = discovery.ArpWatch(ifaces.physical_up, lambda: [ifaces.mac_of(n) for n in ifaces.physical_up()])


def _arp_loop() -> None:
    """Ayrı kanal: fiziksel arabirimlerdeki ARP'yi PASİF dinler (discovery.ArpWatch, kendi iş parçacığı); ARP_FLUSH_SECONDS'ta
    bir biriken gönderenlere bakar. Kayıtlı hiçbir ağın kapsamadığı adres yabancı bloğu ağ listesine ekler ve tarama ister
    (kullanıcı isteği 2026-12-23). Bulunan blokların son görülmesi de buradan tazelenir."""
    threading.Thread(target=_arp_watch.run, name="arpwatch", daemon=True).start()
    while True:
        time.sleep(ARP_FLUSH_SECONDS)
        try:
            seen = _arp_watch.take()
            if not seen:
                continue
            with db.connect() as conn:
                known = [ipaddress.ip_network(c) for c in store.network_cidrs(conn)]
                dhcp = store.dhcp_cidrs(conn)
                touched: set[str] = set()
                foreign: dict[str, list] = {}
                for ip, (mac, iface, _ts) in sorted(seen.items()):
                    addr = ipaddress.ip_address(ip)
                    hits = [k for k in known if addr in k]
                    if hits:
                        touched.add(str(max(hits, key=lambda k: k.prefixlen)))
                        continue
                    foreign.setdefault(str(discovery.block_for(ip, dhcp)), []).append((ip, mac, iface))
                store.touch_discovered(conn, touched)
                created = []
                for block, items in foreign.items():
                    ip, mac, iface = items[0]
                    more = f" ve {len(items) - 1} adres daha" if len(items) > 1 else ""
                    if store.add_discovered(conn, block, "arp", iface, f"ARP: {ip} ({mac}) {iface}{more}"):
                        created.append(block)
                if created:
                    log.info("pasif ARP: yabancı blok bulundu, taranacak: %s", ", ".join(created))
                    conn.execute("SELECT pg_notify('ankamon_netscan', 'sweep')")
        except Exception:
            log.exception("pasif ARP değerlendirme hatası")


def _dhcp_loop() -> None:
    """Ayrı kanal: her fiziksel arabirimde DHCP sunucularını yoklar (nmap broadcast-dhcp-discover; DHCP_EVERY_MINUTES'ta bir,
    «Şimdi tara» ile hemen). Teklifler Varlıklar ▸ Ağlar ipucuna yazılır; bilinmeyen alt ağ bulunan ağ olarak taranır
    (kullanıcı isteği 2026-12-23)."""
    _wake_dhcp.wait(45)   # açılışta ARP taraması önce bitsin
    while True:
        _wake_dhcp.clear()
        try:
            with db.connect() as conn:
                created, total = [], 0
                for iface in ifaces.physical_up():
                    offers = discovery.dhcp_discover(iface)
                    total += len(offers)
                    created += store.apply_dhcp_offers(conn, iface, offers)
                    log.info("DHCP yoklaması %s: %d teklif (%s)", iface, len(offers),
                             ", ".join(f"{o.get('Server Identifier')} → {discovery.offer_cidr(o)}" for o in offers) or "yanıt yok")
                if total:
                    store.bump(conn)   # ipuçları tazelensin
                if created:
                    log.info("DHCP: bilinmeyen alt ağ bulundu, taranacak: %s", ", ".join(created))
                    conn.execute("SELECT pg_notify('ankamon_netscan', 'sweep')")
        except Exception:
            log.exception("DHCP yoklaması hatası")
        _wake_dhcp.wait(DHCP_EVERY_MINUTES * 60)


def _sweep_one(conn, net: dict, index: int, count: int) -> None:
    """Tek ağın ARP taraması + hedefli doğrulama. Bulunan blokta (net["discovered"]) yalnız targets parçaları taranır,
    arabirimin IPv4 adresi yoksa ARP yoklamasıyla (gönderen 0.0.0.0)."""
    _set(conn, phase="sweeping", current=net["cidr"],
         progress={"pct": 0, "found": 0, "index": index + 1, "count": count})
    started = time.monotonic()
    previous = conn.execute("SELECT last_scan_ms FROM net_networks WHERE id = %s", (net["id"],)).fetchone()

    def report(ratio, found_count):
        _set(conn, progress={"pct": round(ratio * 100), "found": found_count, "index": index + 1, "count": count})

    spa = None if not net.get("discovered") or ifaces.has_ipv4(net["iface"]) else "0.0.0.0"
    found = probe.arp_sweep(net["iface"], net["cidr"], on_progress=report,
                            expected=(previous["last_scan_ms"] or 0) / 1000 or None, targets=net.get("targets"), spa=spa)
    # Tam taramanın kaçırdıkları: bilinen cihazlar ve ARP tablosundaki adaylar hedefli doğrulanır. ARP tablosu
    # tek başına kanıt değildir (STALE girdiler kapalı makineleri çevrim içi gösteriyordu; bkz. probe.neighbors).
    parts = [ipaddress.ip_network(t) for t in net.get("targets") or [net["cidr"]]]
    candidates = set(store.known_ips(conn, net["id"]))
    candidates.update(ip for ip in probe.neighbors(net["ifaces"]).values() if any(ipaddress.ip_address(ip) in p for p in parts))
    candidates -= set(found.values()) | set(net["local_macs"])
    swept = len(found)
    found.update({mac: ip for mac, ip in probe.arp_verify(net["iface"], sorted(candidates), spa=spa).items() if mac not in found})
    log.info("hedefli doğrulama %s: %d aday, %d yanıt daha", net["cidr"], len(candidates), len(found) - swept)
    # Kapalı bilgisayarın ağ kartı da ARP'ye yanıt verebilir; o cihaz çevrim içi sayılmaz (kullanıcı bildirimi 2026-12-28).
    standby_nic.drop_standby(conn, net, found, spa=spa)
    changes = store.apply_sweep(conn, net, found)
    ms = int((time.monotonic() - started) * 1000)
    conn.execute("UPDATE net_networks SET last_scan_ms = %s WHERE id = %s", (ms, net["id"]))
    log.info("varlık taraması %s%s: %d cihaz yanıt verdi, %d değişiklik, %.1f sn", net["cidr"],
             " (bulunan blok, " + net["iface"] + ")" if net.get("discovered") else "", len(found), changes, ms / 1000)


def _sweep(conn) -> None:
    nets = store.sync_networks(conn, ifaces.networks())
    # Kendiliğinden bulunan yabancı bloklar da aynı turda, görüldükleri arabirimden (kullanıcı isteği 2026-12-23).
    nets += store.discovered_for_sweep(conn, ifaces.physical_up())
    # Taranmayacak ağların (sunucu ayrıldı, taraması kapalı) kayıtları son hallerinde donmasın (kullanıcı bildirimi 2026-12-27).
    dropped = store.mark_unswept_offline(conn, nets)
    if dropped:
        log.info("taranmayan ağlarda %d cihaz çevrim dışı sayıldı (%d dakikadır görülmüyor)", dropped, store.UNOBSERVED_MINUTES)
    _set(conn, networks=len(nets))
    for index, net in enumerate(nets):
        try:
            _sweep_one(conn, net, index, len(nets))
        except Exception:  # bir ağın hatası (ör. arabirim tam o an düştü) ötekilerin taramasını durdurmasın
            log.exception("varlık taraması hatası: %s", net["cidr"])
    # Kapsam dışı bloklarda görülenlere IP ile ulaşılıyor mu (Varlıklar ▸ Erişim «Yalnız görünür» — kullanıcı isteği 2026-12-25).
    targets = store.reach_targets(conn)
    if targets:
        reachable = probe.ip_reachable([t["ip"] for t in targets])
        if reachable is not None:
            log.info("IP erişimi: kapsam dışı %d cihaza bakıldı, %d tanesine ulaşılıyor, %d değişiklik", len(targets),
                     len(reachable), store.apply_reach(conn, targets, reachable))
    # Tarama sonu: boş takma adları Cihazlar'dan ve bilinen takma adlardan (net_known_aliases) doldur.
    filled = store.fill_labels(conn)
    if filled:
        log.info("takma ad dolduruldu: %d kayıt", filled)
    created = store.devices_from_devices(conn)
    if created:
        log.info("ağ envanterindeki akıllı tahtalar için cihaz kaydı açıldı: %d", created)
    recorded = store.ensure_asset_devices(conn)
    if recorded:
        log.info("varlıklar için cihaz kaydı açıldı: %d", recorded)
        store.bump(conn)
    ips = store.fill_device_ips(conn)
    moved = store.device_ips_from_devices(conn)
    if moved:
        log.info("cihaz IP'si cihazın güncel (log) adresiyle güncellendi: %d", moved)
    if ips:
        log.info("cihaz IP'si ağ taramasından dolduruldu: %d kayıt", ips)
    # Donanım sınıfı (etap sütunu; bkz. hwclass.py — eklentilerin sağlayıcıları; sütunu sağlayıcının eklentisi çizer).
    updated = store.update_etap(conn)
    if updated:
        log.info("donanım sınıfı güncellendi: %d kayıt", updated)


def main() -> None:
    global _decision
    listen = db.connect()
    requests: list[str] = []
    listen.add_notify_handler(lambda n: requests.append(n.payload))
    listen.execute("LISTEN ankamon_netscan")
    log.info("ağ tarayıcısı başladı (aralık %d–%d sn, servis taraması %d saatte bir, ilk %d port)",
             load.MIN_INTERVAL, load.MAX_INTERVAL, SERVICE_RESCAN_HOURS, TOP_PORTS)
    threading.Thread(target=_service_loop, name="services", daemon=True).start()
    threading.Thread(target=_shares_loop, name="shares", daemon=True).start()
    threading.Thread(target=_activity_loop, name="activity", daemon=True).start()
    threading.Thread(target=_flow_loop, name="flows", daemon=True).start()
    threading.Thread(target=_hostname_loop, name="hostname", daemon=True).start()
    threading.Thread(target=_arp_loop, name="arp", daemon=True).start()
    threading.Thread(target=_dhcp_loop, name="dhcp", daemon=True).start()

    next_sweep = 0.0
    # «Şimdi tara» servis isteği: makine yoğunken tarama ertelense de unutulmaz, ilk tamamlanan taramadan sonra uygulanır.
    services_after_sweep = False
    while True:
        forced = "sweep" in requests or "sweep_services" in requests
        services_after_sweep = services_after_sweep or "sweep_services" in requests
        if "services" in requests:
            _wake_services.set()
        if "shares" in requests:
            _wake_shares.set()
        if "dhcp" in requests or "sweep_services" in requests:   # «Şimdi tara» DHCP sunucularını da hemen yoklar
            _wake_dhcp.set()
        requests.clear()
        try:
            with db.connect() as conn:
                sample = load.sample()
                decision = _decision = load.decide(sample)
                if decision["services_ok"]:
                    _wake_services.set()
                    _wake_shares.set()
                now = time.monotonic()
                if decision["busy"]:
                    next_sweep = max(next_sweep, now + decision["interval"])
                    _set(conn, phase="deferred", reason=decision["reason"], load=sample,
                         interval=decision["interval"], next_at=time.time() + decision["interval"], current=None)
                elif forced or now >= next_sweep:
                    _set(conn, phase="sweeping", reason="", load=sample)
                    _sweep(conn)
                    next_sweep = time.monotonic() + decision["interval"]
                    if services_after_sweep:
                        services_after_sweep = False
                        asked = store.request_services_after_sweep(conn, SERVICE_FRESH_MINUTES)
                        log.info("Şimdi tara: %d cihaz servis taraması sırasına alındı", asked)
                        _wake_services.set()
                    _set(conn, phase="idle", current=None, progress=None, interval=decision["interval"],
                         last_at=time.time(), next_at=time.time() + decision["interval"])
                else:
                    _set(conn, load=sample)
        except Exception:
            log.exception("varlık taraması hatası")
            next_sweep = time.monotonic() + load.DEFER_SECONDS
        # Bir sonraki taramaya kadar (en çok 15 sn'de bir yük yeniden ölçülür) ya da bir istek gelene dek.
        wait = max(1.0, min(15.0, next_sweep - time.monotonic()))
        readable, _, _ = select.select([listen.fileno()], [], [], wait)
        if readable:
            listen.execute("SELECT 1")  # bildirimleri işle (handler requests'e ekler)


if __name__ == "__main__":
    main()
