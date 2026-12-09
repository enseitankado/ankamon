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

"""Konteyner servisleri (supervisord), veritabanı dosyalarının kapanış durumu ve host'un güç kapatması."""

from __future__ import annotations

import logging
import os
import re
import subprocess
import time

from . import boot_id

log = logging.getLogger("ankamon.shutdown")

SUPERVISORCTL = ["supervisorctl", "-c", "/etc/supervisord.conf"]
PGDATA = "/data/postgres"
HOSTCTL_DIR = os.environ.get("ANKAMON_HOSTCTL_DIR", "/data/hostctl")

# Sona kadar çalışan programlar: arayüz (nginx: uygulama dosyaları ve /shutdown-status), bu yürütücü, veritabanı ve API (ikisi
# ayrı adımlarda en sonda durur). dbinit tek seferliktir (EXITED).
KEEP = {"nginx", "shutdown-ops", "postgres", "php-fpm", "dbinit"}
# Oturumlar kapanınca hemen: yeni görev ve tarama üretenler (zamanlanmış görevler worker'da).
SCHEDULERS = ["worker", "netscan"]
# Servisler adımının en sonunda, bu sırayla (veritabanına yazanlar; rsyslog'un disk kuyruğu kayıpsızdır, açılınca sürer).
LATE = ["backup", "telegraf", "grafana", "rsyslog", "storage-ops", "netif-ops", "logwatch"]


def _ctl(*args: str, timeout: int = 150) -> subprocess.CompletedProcess:
    return subprocess.run(SUPERVISORCTL + list(args), capture_output=True, text=True, timeout=timeout)


def programs() -> dict[str, str]:
    """supervisord programlarının durumu (ad → RUNNING/STOPPED/EXITED/FATAL…)."""
    out: dict[str, str] = {}
    for line in _ctl("status", timeout=30).stdout.splitlines():
        parts = line.split()
        if len(parts) >= 2:
            out[parts[0].split(":")[-1]] = parts[1]
    return out


def stop(name: str) -> bool:
    """Programı durdurur (supervisord stopsignal/stopwaitsecs'e uyar); durduysa True."""
    try:
        _ctl("stop", name)
    except subprocess.TimeoutExpired:
        log.warning("%s durdurulurken zaman aşımı", name)
    return programs().get(name) in ("STOPPED", "EXITED", "FATAL", None)


def start(name: str) -> None:
    try:
        _ctl("start", name, timeout=60)
    except subprocess.TimeoutExpired:
        log.warning("%s başlatılırken zaman aşımı", name)


def service_order(states: dict[str, str]) -> list[str]:
    """Servisler adımında durdurulacak çalışan programlar, sırayla: önce çekirdeğin ve eklentilerin geri kalanı, sonra LATE."""
    running = [n for n, s in states.items() if s in ("RUNNING", "STARTING", "BACKOFF") and n not in KEEP]
    first = sorted(n for n in running if n not in LATE)
    return first + [n for n in LATE if n in running]


def cluster_state() -> str:
    """pg_controldata'nın «Database cluster state» değeri ("shut down" = temiz kapandı); okunamazsa boş."""
    try:
        out = subprocess.run(["pg_controldata", "-D", PGDATA], capture_output=True, text=True, timeout=20,
                             env={**os.environ, "LC_ALL": "C"}).stdout
    except (OSError, subprocess.TimeoutExpired):
        return ""
    m = re.search(r"^Database cluster state:\s*(.+)$", out, re.M)
    return m.group(1).strip() if m else ""


def power_available() -> bool:
    """Host yardımcısı (install.sh ankamon-hostctl) güç kapatmayı destekliyor mu — yardımcı açılışta "features" dosyasına yazar."""
    try:
        with open(os.path.join(HOSTCTL_DIR, "features"), encoding="utf-8") as f:
            return "poweroff" in f.read().split()
    except OSError:
        return False


def request_poweroff(timeout: float = 30) -> str:
    """Host'a güç kapatma isteği yazar ve yardımcının yanıtını bekler: "ok" ya da hata metni.

    İstek bu açılışın kimliğini taşır: yardımcı yalnız kendi açılışıyla eşleşen isteği uygular — kapanış sırasında diske
    kalmış bir istek bir sonraki açılışta bilgisayarı yeniden kapatamaz.
    """
    req = os.path.join(HOSTCTL_DIR, "power")
    res = os.path.join(HOSTCTL_DIR, "power-result")
    try:
        os.remove(res)
    except FileNotFoundError:
        pass
    with open(req + ".tmp", "w", encoding="ascii") as f:
        f.write(f"poweroff {boot_id()}\n")
    os.replace(req + ".tmp", req)
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            with open(res, encoding="utf-8") as f:
                return f.read().strip() or "boş yanıt"
        except FileNotFoundError:
            time.sleep(0.5)
    try:
        os.remove(req)  # yardımcı almadıysa sonradan (ör. elle yeniden başlatmada) işlemesin
    except FileNotFoundError:
        pass
    return "ana makinedeki yardımcı (ankamon-hostctl) yanıt vermedi"
