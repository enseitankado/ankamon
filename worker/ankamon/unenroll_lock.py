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

"""Kaldırılan istemcinin kilidi (kullanıcı isteği 2026-12-28): «İstemciyi kaldır» sürerken o istemciye yalnız kaldırma görevi bağlanır.

Kaldırma başlayınca (executor/client_unenroll.py) süren uzaktan yönetim, ekran izleme, dosya yöneticisi ve görevlerin bağlantıları hemen
kesilir, yenileri açılmaz; yoksa ekran izleme az önce kaldırılan programı yeniden kuruyor, süren iş yarıda bozuluyordu.

İki katman:
  kapı   — CRED_DIR/<ip>.kaldiriliyor dosyası (içeriği kaldırma görevinin kimliği). docker/rootfs/ankamon-sshpass.sh bu dosya varken
           yalnız ANKAMON_UNENROLL'ü aynı kimliğe eşit çağrıya izin verir: bütün görevler, yoklamalar ve köprüler bu kapıdan geçer.
  durum  — SQL device_unenroll_job(cihaz) (göç 139): görev kuyruğa girdiği andan bitene dek dolu. Arka uç yeni işlemi, görev yürütücüsü
           sıradaki görevi, ekran köprüsü ve web terminal açık bağlantıyı buna bakarak reddeder.
"""

from __future__ import annotations

import logging
import os
import signal
import time

from . import ssh_trust

log = logging.getLogger("ankamon.unenroll_lock")

SUFFIX = ".kaldiriliyor"
ENV = "ANKAMON_UNENROLL"      # kapının tanıdığı çağrı: değeri kaldırma görevinin kimliği
TEXT = "İstemci Ankamon'dan kaldırılıyor; bu istemcide işlem başlatılamaz."
INTERRUPTED = "İstemci Ankamon'dan kaldırıldığı için işlem yarıda kesildi."
CLOSE_CODE = 4032             # ekran köprüsü WebSocket kapanış kodu (docker/rootfs/screen/index.html)
CLOSE_REASON = "unenroll"
_TOOLS = frozenset({"ssh", "sshpass", "sshfs", "sftp", "scp"})


def _path(ip: str) -> str:
    return os.path.join(ssh_trust.CRED_DIR, ip + SUFFIX)


def job_of(conn, device_id: int) -> int | None:
    """İstemciyi kaldıran görevin kimliği; kaldırılmıyorsa None."""
    return conn.execute("SELECT device_unenroll_job(%s) AS job", (device_id,)).fetchone()["job"]


def jobs_of(conn, device_ids: list[int]) -> dict[int, int]:
    """Kaldırılmakta olanlar: cihaz → kaldırma görevi."""
    if not device_ids:
        return {}
    rows = conn.execute("SELECT id, device_unenroll_job(id) AS job FROM devices WHERE id = ANY(%s)", (device_ids,)).fetchall()
    return {r["id"]: r["job"] for r in rows if r["job"] is not None}


def blocked(ip: str, gate_env: dict | None = None) -> bool:
    """Bu çağrı için istemci kilitli mi (kaldırma görevinin kendi çağrısı değil)."""
    try:
        with open(_path(ip), encoding="utf-8") as f:
            return f.read().strip() != (gate_env or {}).get(ENV)
    except OSError:
        return False


def _pids(ip: str, proc: str = "/proc") -> dict[int, str]:
    """Bu adrese açık bağlantı süreçleri → araç adı (sshfs kendi ssh'ını başlatır; ikisi de adresi komut satırında taşır)."""
    out = {}
    for name in os.listdir(proc):
        if not name.isdigit() or int(name) == os.getpid():
            continue
        try:
            with open(os.path.join(proc, name, "cmdline"), "rb") as f:
                argv = f.read().decode("utf-8", "replace").split("\0")
        except OSError:
            continue
        tool = os.path.basename(argv[0])
        if tool not in _TOOLS:
            continue
        # Hedef: "ip", "kullanıcı@ip", sshfs/scp'de "kullanıcı@ip:/yol". Uzak komutun metni aranmaz (içinde başka adres geçebilir).
        if any(a.rsplit("@", 1)[-1].split(":", 1)[0] == ip for a in argv[1:] if len(a) < 200 and " " not in a):
            out[int(name)] = tool
    return out


def close_connections(ip: str) -> int:
    """Adrese açık bağlantıları kapatır; kapatılan bağlantı (ssh süreci) sayısı."""
    closed: set[int] = set()
    for sig in (signal.SIGTERM, signal.SIGTERM, signal.SIGKILL):
        pids = _pids(ip)
        if not pids:
            break
        # sshpass önce ve SIGKILL ile: SIGTERM'de 0 ile çıkıyor, yarıda kesilen görev «başarılı» yazılıyordu (sınama 2026-12-28).
        for pid, tool in sorted(pids.items(), key=lambda p: p[1] != "sshpass"):
            try:
                os.kill(pid, signal.SIGKILL if tool == "sshpass" else sig)
            except OSError:
                continue
            if tool == "ssh":
                closed.add(pid)
        time.sleep(0.5)
    return len(closed)


def begin(conn, device_id: int, ip: str, job_id: int, wait: float = 20) -> int:
    """Kilidi koyar, açık bağlantıları keser ve bu istemcide süren öteki görevlerin bitmesini bekler. Döner: kapatılan bağlantı sayısı."""
    os.makedirs(ssh_trust.CRED_DIR, mode=0o700, exist_ok=True)
    # Önce kilit, sonra kesme: arada açılan bağlantı da kesilir.
    ssh_trust._put(ip + SUFFIX, str(job_id))
    killed = close_connections(ip)
    deadline = time.monotonic() + wait
    while time.monotonic() < deadline:
        busy = conn.execute(
            """SELECT 1 FROM job_targets t JOIN jobs j ON j.id = t.job_id
                WHERE t.device_id = %s AND t.job_id <> %s AND t.status = 'running' AND j.status = 'running' LIMIT 1""",
            (device_id, job_id)).fetchone()
        if not busy:
            break
        time.sleep(1)
        killed += close_connections(ip)
    return killed


def end(ip: str) -> None:
    try:
        os.unlink(_path(ip))
    except OSError:
        pass


def clear() -> None:
    """Görev yürütücüsü açılırken: yarım kalan kaldırmaların kilit dosyaları (görevleri başarısız sayılır)."""
    try:
        names = os.listdir(ssh_trust.CRED_DIR)
    except OSError:
        return
    for name in names:
        if name.endswith(SUFFIX):
            end(name[:-len(SUFFIX)])
