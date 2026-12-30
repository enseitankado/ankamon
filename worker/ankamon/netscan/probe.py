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

"""Ağ yoklamaları: varlık (arp-scan) ve servis/işletim sistemi (nmap).

Varlık için ARP kullanılır (ICMP değil): aynı L2 ağdaki her IPv4 cihazı, güvenlik duvarı ping'i
engellese bile ARP'ye yanıt vermek zorundadır — "cihaz orada mı" sorusunun en güvenilir cevabı.
Çekirdeğin komşu tablosu (/proc/net/arp) da bedava bir ek kaynaktır: sunucunun o an konuştuğu
cihazlar (ör. log gönderen cihazlar) tarama arasında da "görüldü" sayılır.

İki araç da `nice -n 19` + `ionice -c3` ile en düşük öncelikte çalışır (bkz. load.py).
"""

from __future__ import annotations

import ipaddress
import logging
import os
import re
import select
import socket
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout
import xml.etree.ElementTree as ET

log = logging.getLogger("ankamon.netscan")

_LOW = ["nice", "-n", "19", "ionice", "-c3"]
SWEEP_LIMIT = 600   # sn; tek ağın arp-scan üst süresi
_MAC = re.compile(r"^([0-9a-f]{2}:){5}[0-9a-f]{2}$")


PAUSE_GAP = 45   # sn; süre sınırı bu kadardan çok aşıldıysa saat atlamıştır (aşağı bkz.)


def log_timeout(what: str, limit: float, started: float) -> None:
    """Zaman aşımını kaydeder. Sunucu uyutulup ya da sanal makine duraklatılıp uyandırıldığında süren her yoklama o anda «zaman aşımı»
    verir; ağda sorun yoktur (28–29 Aralık'taki 13 uyarının tümü uyanma saniyesindeydi). Sınır anında işleyen bir sayaç onu en çok
    birkaç saniye aşar; dakikalarca aşılmışsa makine durmuştur: uyarı değil bilgi yazılır, sonraki turda tarama yinelenir."""
    over = time.monotonic() - started - limit
    if over > PAUSE_GAP:
        log.info("yarım kaldı: %s (sunucu ~%d sn uykudaydı ya da duraklatılmıştı)", what, over)
    else:
        log.warning("zaman aşımı: %s", what)


def _run(cmd: list[str], timeout: int, no_answer: tuple[int, ...] = ()) -> str:
    """no_answer: aracın «yanıt yok» anlamındaki çıkış kodları (hata değildir, kaydedilmez)."""
    started = time.monotonic()
    try:
        proc = subprocess.run(_LOW + cmd, capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        log_timeout(" ".join(cmd[:3]), timeout, started)
        return ""
    except OSError as exc:
        log.error("çalıştırılamadı: %s (%s)", cmd[0], exc)
        return ""
    if proc.returncode in no_answer:
        return ""
    if proc.returncode != 0:
        log.warning("%s çıkış kodu %s: %s", cmd[0], proc.returncode, (proc.stderr or "").strip()[:300])
        return ""  # yarım çıktı kullanılmaz (ör. nmap başlayamadıysa cihaz "0 port" sayılmasın)
    return proc.stdout


def estimate_seconds(cidr: str) -> float:
    """İlk tarama için süre tahmini: arp-scan varsayılan 256 kbit/sn'de ~2 ms/paket, 2 deneme + bekleme."""
    hosts = max(1, ipaddress.ip_network(cidr, strict=False).num_addresses - 2)
    return hosts * 2 * 0.002 + 1.5


# Ağ kartının gönderim kuyruğu doluyken arp-scan paketi gönderemez ve taramayı YARIDA bırakıp çıkar; o ana dek bulunanlar yazılır,
# kalan adresler hiç sorulmaz. Yavaş yineleme kuyruğu doldurmaz.
_SEND_FULL = ("Resource temporarily unavailable", "No buffer space available")
_SLOW = "--bandwidth=64K"   # varsayılan 256K


def arp_sweep(iface: str, cidr: str, on_progress=None, expected: float | None = None,
              targets: list[str] | None = None, spa: str | None = None, slow: bool = False) -> dict[str, str]:
    """{mac: ip} — alt ağdaki ARP'ye yanıt veren bütün cihazlar (2 deneme).

    arp-scan ilerleme bildirmez ama hızı sabittir: ilerleme = geçen süre / beklenen süre (ağın önceki
    tarama süresi, yoksa estimate_seconds), bitene dek en çok %99. on_progress(oran, bulunan) ~0,5 sn'de bir.
    "bulunan" yalnız bitişte kesindir: arp-scan boruya yazarken çıktısını tamponlar (stdbuf imajda yok).
    """
    # targets: bloğun yalnız bu parçaları (kendiliğinden bulunan blok, içindeki daha dar ağlar çıkarılmış — discovery.scan_targets);
    # spa: ARP'nin gönderen adresi (arabirimin IPv4 adresi yoksa "0.0.0.0" — ARP yoklaması; arp-scan aksi halde başlamaz).
    targets = targets or [cidr]
    expected = expected or sum(estimate_seconds(t) for t in targets)
    cmd = (_LOW + ["arp-scan", "-I", iface, "-q", "-x", "-g", "-r", "2"] + ([_SLOW] if slow else [])
           + ([f"--arpspa={spa}"] if spa else []) + targets)
    found: dict[str, str] = {}
    try:
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    except OSError as exc:
        log.error("çalıştırılamadı: arp-scan (%s)", exc)
        return found
    started = time.monotonic()
    limit = SWEEP_LIMIT * (4 if slow else 1)
    last_report = 0.0
    buf = ""
    fd = proc.stdout.fileno()
    while True:
        ready, _, _ = select.select([fd], [], [], 0.5)
        if ready:
            chunk = os.read(fd, 65536).decode(errors="replace")
            if not chunk:
                break
            buf += chunk
            *lines, buf = buf.split("\n")
            for line in lines:
                parts = line.split("\t")
                if len(parts) >= 2 and _MAC.match(parts[1].lower()):
                    found.setdefault(parts[1].lower(), parts[0])
        elapsed = time.monotonic() - started
        if elapsed > limit:
            proc.kill()
            log_timeout(f"arp-scan {cidr}", limit, started)
            break
        if on_progress and elapsed - last_report >= 0.5:
            last_report = elapsed
            on_progress(min(0.99, elapsed / expected), len(found))
    proc.wait()
    if proc.returncode not in (0, None, -9):
        error = (proc.stderr.read() or "").strip()
        if not slow and any(text in error for text in _SEND_FULL):
            log.info("arp-scan %s: gönderim kuyruğu doldu, tarama yavaş yineleniyor", cidr)
            again = arp_sweep(iface, cidr, on_progress, expected * 4, targets, spa, slow=True)
            return {**found, **again}
        log.warning("arp-scan çıkış kodu %s: %s", proc.returncode, error[:300])
    if on_progress:
        on_progress(1.0, len(found))
    return found


def arp_verify(iface: str, ips: list[str], spa: str | None = None) -> dict[str, str]:
    """{mac: ip} — yalnız verilen IP'lere yavaş ARP sorusu; tam taramanın kaçırdıklarını doğrular.

    Tam tarama (varsayılan hız) canlı cihazların çoğunu kaçırabiliyor: yoğun ARP'de yanıtlar yolda kayboluyor
    (/21'de 26 canlı cihazdan her turda 9-14 yanıt). Ölçüm (160 hedef, 5'er tur): 128K ve 64K hâlâ kaçırıyor
    (64K'da 12/25'e düşen tur var), 32K 5 turda da 25/25. Süre ~160 hedefte 6 sn. Ping yerine ARP: güvenlik
    duvarlı cihazlar ICMP'ye yanıt vermez ama ARP'ye vermek zorundadır.
    """
    if not ips:
        return {}
    cmd = _LOW + ["arp-scan", "-I", iface, "-q", "-x", "-g", "-r", "2", "--bandwidth=32K"] + ([f"--arpspa={spa}"] if spa else []) + ["-f", "-"]
    started, limit = time.monotonic(), 60 + len(ips)
    try:
        proc = subprocess.run(cmd, input="\n".join(ips) + "\n", capture_output=True, text=True, timeout=limit)
    except subprocess.TimeoutExpired:
        log_timeout(f"hedefli ARP doğrulaması ({iface}, {len(ips)} adres)", limit, started)
        return {}
    except OSError as exc:
        log.warning("hedefli ARP doğrulaması yapılamadı: %s", exc)
        return {}
    found: dict[str, str] = {}
    for line in proc.stdout.splitlines():
        parts = line.split("\t")
        if len(parts) >= 2 and _MAC.match(parts[1].lower()):
            found.setdefault(parts[1].lower(), parts[0])
    return found


def arp_ask(iface: str, ip: str, mac: str, spa: str | None = None) -> bool:
    """Adresi verilen MAC'teki cihaz kullanıyor mu: ARP sorusu yayın yerine doğrudan o MAC'e gider. Aynı adresi iki cihaz
    kullanıyorsa yayında arp-scan yalnız ilk yanıtı alır, ikincisi görünmez kalır (bkz. standby_nic.drop_standby)."""
    out = _run(["arp-scan", "-I", iface, "-q", "-x", "-r", "2", "-t", "1000", f"--destaddr={mac}"]
               + ([f"--arpspa={spa}"] if spa else []) + [ip], timeout=15)
    return any(line.split("\t")[1].lower() == mac.lower() for line in out.splitlines() if line.count("\t") >= 1)


def neighbors(iface_names: list[str]) -> dict[str, str]:
    """{mac: ip} — çekirdeğin ARP tablosunda TAMAMLANMIŞ (flags 0x2) girdiler.

    DİKKAT: "çevrim içi" kanıtı DEĞİLDİR. 0x2 STALE girdilerde de durur ve tablo gc_thresh1'in (128) altındayken
    temizlenmez: kapalı makine saatlerce burada kalır. Yalnız arp_verify için aday IP kaynağı olarak kullanılır.
    """
    found: dict[str, str] = {}
    try:
        with open("/proc/net/arp") as fh:
            lines = fh.read().splitlines()[1:]
    except OSError:
        return found
    for line in lines:
        parts = line.split()
        if len(parts) >= 6 and parts[2] == "0x2" and parts[5] in iface_names and parts[3] != "00:00:00:00:00:00":
            found[parts[3].lower()] = parts[0]
    return found


def ip_reachable(ips: list[str]) -> set[str] | None:
    """Verilen adreslerden IP düzeyinde yanıt verenler; ölçülemediyse (nmap çalışmadı) None.

    Varlıklar ▸ Erişim «Yalnız görünür» (kullanıcı isteği 2026-12-25): cihaz ARP'de görünür ama sunucunun o blokta adresi yoktur.
    Yalnız ping'e bakılmaz: ICMP'yi engelleyen ama ulaşılabilen cihaz (Windows güvenlik duvarı) TCP'ye verdiği yanıttan
    (SYN-ACK ya da RST) anlaşılır. Port taraması yapılmaz (-sn); hız düşük tutulur.
    """
    found: set[str] = set()
    for i in range(0, len(ips), 128):
        out = _run(["nmap", "-sn", "-n", "-PE", "-PS22,80,135,443,445,3389,9100", "-T3", "--max-retries", "1", "--max-rate", "100",
                    "-oX", "-", *ips[i:i + 128]], timeout=180)
        up = parse_up(out) if out else None
        if up is None:
            return None
        found |= up
    return found


def parse_up(xml: str) -> set[str] | None:
    """nmap -sn çıktısında «up» olan IPv4 adresleri; çıktı bozuksa None."""
    try:
        root = ET.fromstring(xml)
    except ET.ParseError:
        return None
    up = set()
    for host in root.iter("host"):
        status, addr = host.find("status"), host.find("address[@addrtype='ipv4']")
        if status is not None and status.get("state") == "up" and addr is not None:
            up.add(addr.get("addr"))
    return up


def service_scan(ip: str, top_ports: int) -> dict | None:
    """nmap -sV -O ile tek cihazı tarar. Hata/zaman aşımında None.

    top_ports: taranacak en yaygın port sayısı (bkz. NETSCAN_TOP_PORTS, vars. 1000). 1000, bilgisayar
    servislerinin (uzaktan masaüstü, NetSupport/sınıf yönetimi 5405, WinRM 5985/5986, MSSQL 1433,
    PostgreSQL 5432, alt-HTTP 8080/8443, VNC…) neredeyse tamamını kapsar; eski 100 bunların çoğunu
    kaçırıyordu. Çok yüksek portlardaki geçici (ephemeral) RPC portları yalnız gürültü olduğundan tüm
    portlar (-p-) taranmaz.
    --version-light kaldırıldı: varsayılan yoğunluk (7) servisleri belirgin biçimde daha iyi tanır.
    Elenen (Windows güvenlik duvarı) hostlarda açık portları kaçırmamak için 2 deneme.

    İşletim sistemi (bkz. osguess): --osscan-guess nmap'in düşük doğruluklu tahminini de verdirir (doğruluk os_accuracy'de;
    eşik osguess'te), smb-os-discovery yalnız SMB portu açıksa çalışır (portrule) ve Windows/Samba sürümünü adıyla verir.

    Dönüş: {hostname, os, os_accuracy, os_type, os_vendor, smb_os,
            ports:[{proto, port, service, product, version, extra, ostype, devicetype}]}
    """
    out = _run([
        "nmap", "-sS", "-sV", "-O", "--osscan-limit", "--osscan-guess", "--script", "smb-os-discovery", "-Pn", "-T3",
        "--top-ports", str(top_ports), "--max-retries", "2", "--host-timeout", "240s",
        "-oX", "-", ip,
    ], timeout=300)
    if not out:
        return None
    try:
        root = ET.fromstring(out)
    except ET.ParseError:
        return None
    host = root.find("host")
    empty = {"hostname": "", "os": "", "os_accuracy": 0, "os_type": "", "os_vendor": "", "smb_os": "", "ports": []}
    if host is None:
        return empty
    result = dict(empty, ports=[])
    name = host.find("hostnames/hostname")
    if name is not None:
        result["hostname"] = name.get("name", "")
    match = host.find("os/osmatch")  # nmap en yüksek doğrulukluyu ilk yazar
    if match is not None:
        result["os"] = match.get("name", "")
        result["os_accuracy"] = int(match.get("accuracy", "0") or 0)
        cls = match.find("osclass")
        # Tür tahmini (classify) eskisi gibi yalnız güvenilir eşleşmenin sınıfını kullanır.
        if cls is not None and result["os_accuracy"] >= 85:
            result["os_type"] = cls.get("type", "")
            result["os_vendor"] = cls.get("vendor", "")
    for port in host.findall("ports/port"):
        state = port.find("state")
        if state is None or state.get("state") != "open":
            continue
        svc = port.find("service")
        get = (lambda k: svc.get(k, "") if svc is not None else "")
        result["ports"].append({
            "proto": port.get("protocol", "tcp"),
            "port": int(port.get("portid", "0")),
            "service": get("name"),
            "product": get("product"),
            "version": get("version"),
            "extra": " ".join(x for x in (get("extrainfo"), get("ostype")) if x),
            "ostype": get("ostype"),
            "devicetype": get("devicetype"),
        })
    for script in host.findall("hostscript/script"):
        if script.get("id") == "smb-os-discovery":
            elem = script.find("elem[@key='os']")
            text = (elem.text or "").strip() if elem is not None else ""
            if not text:  # eski nmap: yalnız çıktı metni ("OS: Windows 10 Pro 19045 (Windows 10 Pro 6.3)")
                m = re.search(r"OS:\s*([^\n]+)", script.get("output", ""))
                text = m.group(1).strip() if m else ""
            result["smb_os"] = text
    return result


_dns_pool = ThreadPoolExecutor(max_workers=4)


def reverse_dns(ip: str) -> str:
    """Ters DNS (okul DNS'i bilgisayar adlarını çoğu zaman bilir). gethostbyaddr soket zaman aşımına
    uymadığından ayrı iş parçacığında 3 sn beklenir; yanıt gelmezse boş döner (iş parçacığı arka planda biter)."""
    future = _dns_pool.submit(socket.gethostbyaddr, ip)
    try:
        name = future.result(timeout=3)[0]
    except (OSError, UnicodeError, FutureTimeout):
        return ""
    return "" if name == ip else name  # musl, PTR kaydı yokken adresin kendisini döndürür


def netbios_name(ip: str) -> str:
    """NetBIOS ad sorgusu (nmblookup -A): DNS PTR kaydı OLMAYAN Windows PC'lerin bilgisayar adı. Yoksa ''.

    Çıktıda her NetBIOS adı 'AD   <tür> - [<GROUP>] B <ACTIVE>' satırıyla gelir. İş istasyonu adı,
    GROUP olmayan (benzersiz) <00> kayıttır; çalışma grubu ad(lar)ı <GROUP> ile işaretlidir, atlanır.
    """
    out = _run(["nmblookup", "-A", ip], timeout=8, no_answer=(1,))   # 1: cihaz NetBIOS'a yanıt vermedi (Windows değil ya da kapalı)
    for line in out.splitlines():
        if "<00>" in line and "<GROUP>" not in line:
            name = line.split()[0].strip()
            if name and name not in ("MAC", "Looking"):
                return name
    return ""


# ---------------------------------------------------------------- SMB/NetBIOS paylaşımları
# NT_STATUS_... metninden sonucu çıkarırız. ACCESS_DENIED/LOGON_FAILURE = kimlik gerekiyor,
# diğerleri (HOST_UNREACHABLE, CONNECTION_REFUSED…) erişilemez.
_SMB_DENIED = ("ACCESS_DENIED", "LOGON_FAILURE", "ACCOUNT_", "PASSWORD_")


def _smb_list(ip, user, password):
    """smbclient -L çıktısını ayrıştırır. (paylaşımlar, hata) — hata None ise başarılı.

    Kimlik verilmezse anonim (guest). `-g` makine-okunur biçim: her satır 'Tur|Ad|Aciklama'
    (Tur: Disk | Printer | IPC). IPC$ ve yonetimsel '$' sonlu paylasimlar atlanir (gezilemez).
    """
    cmd = ["smbclient", "-g", "-L", "//" + ip, "-t", "8"]
    if user:
        cmd += ["-U", user + "%" + (password or "")]
    else:
        cmd.append("-N")
    # smbclient oturum/bağlantı hatalarını (NT_STATUS_...) stderr'e yazar; birleştirilir.
    try:
        proc = subprocess.run(_LOW + cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                              text=True, timeout=25)
        out = proc.stdout
    except subprocess.TimeoutExpired:
        return [], "unreachable"
    except OSError as exc:
        log.error("smbclient çalıştırılamadı: %s", exc)
        return [], "error"
    shares = []
    error = None
    for line in out.splitlines():
        up = line.upper()
        if "NT_STATUS_" in up:
            token = up.split("NT_STATUS_", 1)[1].split()[0].rstrip(".")
            error = "denied" if any(token.startswith(d) for d in _SMB_DENIED) else "unreachable"
            continue
        parts = line.split("|")
        if len(parts) < 2 or parts[0] not in ("Disk", "Printer"):
            continue
        name = parts[1].strip()
        if not name or name.endswith("$"):  # IPC$, ADMIN$, C$ … (yonetimsel/gizli)
            continue
        shares.append({"name": name, "stype": "printer" if parts[0] == "Printer" else "disk",
                       "comment": parts[2].strip() if len(parts) > 2 else ""})
    if shares:
        return shares, None
    return [], error or ("empty" if out else "unreachable")


def smb_shares(ip, hostname, creds):
    """Bir cihazin gezilebilir paylasimlarini bulur. Once anonim; reddedilirse kayitli Samba kimligi.

    creds: (user, password) ya da None. Donus: {shares:[{name, stype, comment, path}], auth}.
    auth: guest | creds | denied | unreachable | empty | error. path = \\\\<ad>\\<paylasim>.
    """
    host = hostname or ip
    try:
        shares, error = _smb_list(ip, None, None)
        auth = "guest"
        if not shares and error == "denied" and creds and creds[1]:
            shares, error2 = _smb_list(ip, creds[0], creds[1])
            auth = "creds" if shares else (error2 or error)
        elif not shares:
            auth = error
    except Exception:
        log.exception("smbclient hatasi: %s", ip)
        return {"shares": [], "auth": "error"}
    for s in shares:
        s["path"] = "\\\\" + host + "\\" + s["name"]
    return {"shares": shares, "auth": auth}
