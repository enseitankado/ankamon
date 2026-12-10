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

"""Cihazda o anda oturum açmış GERÇEK kullanıcıyı SSH ile anlık sorgular.

device_sessions.py'nin logs tablosundan (lightdm PAM mesajlarından) türettiği kayıt bazen YANLIŞ/eski
kalabilir (kapanış mesajı kaybolmuşsa, ya da cihaz loglamadan yeniden kullanılmışsa — kullanıcı
bildirdi). Bu modül onun yerine "Kullanıcı sorgula" / "Tüm kullanıcıları sorgula" (bkz. page.Devices,
docker/rootfs/screen/index.html) için ANLIK, gerçek zamanlı bir yoklamadır; sonuç hiçbir tabloya
yazılmaz, yalnız o an için görüntülenir.

Cihazda aynı anda birden fazla oturum olabilir (kullanıcı değiştir / kilit ekranından başka hesapla
giriş: her oturum kendi X'inde kalır). Bu yüzden `who`nun ilk satırı yerine SÜREÇLERE bakılır: uid'si
1000'den büyük (kullanıcı isteği; 1000 = etapadmin hariç) ve 60000'den küçük (nobody vb. hariç) her
kullanıcının en eski sürecinin yaşı onun oturum açma anı sayılır; kullanıcılar buna göre (ilk açan
önce) virgülle ayrılarak döner. TiHA oturum kapanınca kullanıcının süreçlerini öldürür
(KillUserProcesses=yes), yani süreci kalan kullanıcı gerçekten oturumu açık olandır. root SSH ile
bağlandığımız için sorgunun kendisi listeye girmez. Boş çıktı: açık kullanıcı oturumu yok.
"""

from __future__ import annotations

import errno
import os
import socket
import subprocess

from . import ansible_gate, session_family

_WHO_CMD = (
    "LC_ALL=C ps -eo uid=,etimes=,user:64= | awk '$1 > 1000 && $1 < 60000 "
    "{ if (!($3 in t) || $2 > t[$3]) t[$3] = $2 } END { for (u in t) print t[u], u }' "
    "| sort -rn | awk '{ printf \"%s%s\", (NR > 1 ? \", \" : \"\"), $2 }'"
)


# Kapalı cihaz teyidi (kullanıcı isteği 2026-11-26): kutucuk "Oturum sorgulanıyor…" yazıp SSH zaman aşımını (8 sn,
# kuyrukla 7–17 sn ölçüldü) bekliyordu. Önce kısa canlılık yoklaması yapılır; ağda hiç yanıt yoksa SSH denenmez.
# Ön yüz (page.Devices __startWhoamiQuery) bu metnin başıyla ("Cihaz kapalı") tanır — değiştirirken orayı da güncelle.
WHOAMI_OFFLINE_TEXT = "Cihaz kapalı: ağda yanıt yok (yönetim servisi, ping ve ARP yanıtsız)."
_LIVENESS_TCP_TIMEOUT = 1.5


def _onlink_dev(ip: str) -> str | None:
    """Hedef aynı ağ parçasındaysa (yönlendiricisiz) çıkış arabirimi, değilse None — ARP yalnız orada anlamlı."""
    try:
        out = subprocess.run(["ip", "-o", "route", "get", ip], capture_output=True, text=True, timeout=2).stdout
    except (OSError, subprocess.TimeoutExpired):
        return None
    parts = out.split()
    if " via " in out or "dev" not in parts:
        return None
    return parts[parts.index("dev") + 1]


def _device_network_silent(ip: str, port: int = 22) -> bool:
    """Cihaz ağda tamamen sessiz mi (kapalı teyidi). Yanlış pozitife karşı ihtiyatlı: SSH portuna bağlantı kurulur ya da
    REDDEDİLİRSE (RST — makine açık, sshd kapalı) cihaz canlıdır; yalnız bağlantı zaman aşımına uğrar/hedefe yol yoksa
    ping ve (aynı ağ parçasındaysa) ARP birlikte denenir; ikisi de yanıtsızsa sessiz sayılır — ping'i süzen güvenlik
    duvarlı açık makine (ör. Windows) ARP'ye yine yanıt verir. Araç hatası (yok/izin/beklenmeyen çıkış) canlı sayılır."""
    try:
        with socket.create_connection((ip, port), timeout=_LIVENESS_TCP_TIMEOUT):
            return False
    except ConnectionRefusedError:
        return False
    except socket.timeout:
        pass
    except OSError as e:
        if e.errno not in (errno.EHOSTUNREACH, errno.ENETUNREACH, errno.ETIMEDOUT, errno.EHOSTDOWN):
            return False
    cmds = [["ping", "-n", "-q", "-c", "2", "-i", "0.3", "-W", "1", ip]]
    dev = _onlink_dev(ip)
    if dev:
        cmds.append(["arping", "-q", "-f", "-c", "2", "-w", "2", "-I", dev, ip])   # BusyBox arping: 0 yanıt, 1 yok
    try:
        procs = [subprocess.Popen(c, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) for c in cmds]
    except OSError:
        return False
    silent = True
    for proc in procs:
        try:
            silent = proc.wait(timeout=4) == 1 and silent   # 1: yanıt yok; 0: yanıt var; 2+: hata (kanıt değil)
        except subprocess.TimeoutExpired:
            proc.kill()
            silent = False
    return silent


def mark_device_offline(conn, device_id: int) -> None:
    """Whoami'nin kapalı teyidini durum tablolarına yansıtır: listeler (Akıllı Tahtalar/Varlıklar, kutucuklar) ağ taraması
    ve SSH yoklamasının histerezisini (≈3 dk) beklemeden çevrim dışı göstersin (bkz. DevicesApi alive/net_online,
    tasks/device_status._mark_shut_down_offline ile aynı desen). Cihaz açılınca device_status (SSH) ve ağ taraması
    kendiliğinden yeniden çevrim içi yazar; device_status çevrim dışı cihazı başarısız yoklamayla geri açmaz."""
    conn.execute("UPDATE devices SET online = false, ssh_ok = false WHERE id = %s AND (online OR ssh_ok)", (device_id,))
    cur = conn.execute(
        """UPDATE net_devices nd SET online = false, state_changed_at = now()
           FROM devices b WHERE b.id = %s AND (nd.mac = b.mac OR nd.mac = b.wifi_mac) AND nd.online""", (device_id,))
    if cur.rowcount:
        conn.execute("UPDATE netscan_state SET version = version + 1 WHERE id = 1")   # = netscan.store.bump


def query(device: dict, user: str, password: str, timeout: int = 8, family: str | None = None,
          disabled=frozenset()) -> dict:
    """Döner: {"status": ok|unreachable|failed, "rc": int|None, "output": "ali, veli" (oturum açma
    sırasıyla; boşsa açık oturum yok)}; ağda yanıt yoksa ayrıca "offline": True (WHOAMI_OFFLINE_TEXT).
    family: hedefin işletim sistemi ailesi — Linux dışında eklentinin "whoami" betiği (executor/session_family; Windows:
    explorer.exe sahipleri — kullanıcı isteği 2026-12-10, Ekranlar kutucuğunda «Sorgulanamadı» yazıyordu)."""
    if not device.get("ip"):
        return {"status": "unreachable", "rc": None, "output": "Cihazın IP adresi yok."}
    if _device_network_silent(device["ip"]):
        return {"status": "unreachable", "rc": None, "output": WHOAMI_OFFLINE_TEXT, "offline": True}
    if family and family != "linux" and session_family.script_body("whoami", family, disabled) is not None:
        res = session_family.run(device, user, password, family, "whoami", timeout=max(timeout, 20), disabled=disabled)
        if res["status"] == "ok":
            res["output"] = " ".join(res["output"].split())   # tek satır (betik yeni satır eklemiş olabilir)
        elif res["rc"] not in (None, 5, 255):
            res["status"] = "unreachable"
        return res
    # Ansible ile, SSH güveni süzgecinden (executor/ansible_gate; kullanıcı isteği 2026-12-09).
    res = ansible_gate.run_one(device, user, password, command=_WHO_CMD, timeout=timeout, connect_timeout=min(timeout, 8))
    if res["status"] == "timeout":
        return {"status": "failed", "rc": None, "output": f"Zaman aşımı ({timeout} sn)."}
    rc = res["rc"]
    if rc != 0:
        if rc == 5:
            return {"status": "unreachable", "rc": 5, "output": "Uzaktan yönetim bağlantısında parola reddedildi."}
        return {"status": "unreachable", "rc": rc, "output": res["stderr"].strip() or f"bağlantı çıkış kodu {rc}"}
    return {"status": "ok", "rc": 0, "output": res["stdout"].strip()}


def dynamic_concurrency(min_n: int = 2, max_n: int = 20) -> int:
    """Şu anki CPU/RAM yüküne göre kaç cihaza aynı anda bağlanılacağını belirler (kullanıcı isteği:
    sabit bir sayı değil, konteynerin o anki yoğunluğuna göre). SSH sorgusu G/Ç ağırlıklı olduğundan
    (CPU'yu değil ağ gecikmesini bekler), boşta kalan CPU payı başına birkaç eşzamanlı iş kaldırılır;
    kullanılabilir bellek azsa (yoğun bir anda yeni süreç açmak riskli) sıkı bir üst sınıra düşülür."""
    try:
        load1 = os.getloadavg()[0]
    except (OSError, AttributeError):
        load1 = 0.0
    cpu = os.cpu_count() or 1
    headroom = max(0.1, cpu - load1)  # yükün altında kalan "boş" CPU payı
    n = int(headroom * 4)
    try:
        with open("/proc/meminfo", encoding="ascii") as f:
            mem = {line.split(":")[0]: int(line.split()[1]) for line in f if ":" in line}
        if mem.get("MemAvailable", 0) / 1024 < 200:  # < 200 MB kullanılabilir: ihtiyatlı ol
            n = min(n, min_n)
    except OSError:
        pass
    return max(min_n, min(max_n, n))
