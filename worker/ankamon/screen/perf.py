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

"""Başarım akışı: ws://127.0.0.1:8890/screen/ws/perf/<cihaz id> (nginx /screen/ws/ vekiller, yetki "screen").

Cihazlar → Ekranlar sekmesindeki "Başarım" görünümü (bkz. docker/rootfs/screen/index.html Tile.perf*)
htop'un varsayılan üst panellerini (sol: çekirdek başına CPU, Mem, Swp; sağ: görevler, yük ortalaması,
çalışma süresi) kutucuğun üstünde saniyelik gösterir. Cihaz başına TEK bir SSH oturumu açılır; cihazda
çalışan küçük bir sh döngüsü her saniye /proc'tan ham değerleri basar (htop da aynı dosyaları okur),
hesap (fark → yüzde) burada yapılır ve her saniye tek bir JSON mesajı gönderilir. WebSocket kapanınca
SSH süreci öldürülür; cihazdaki döngü ilk yazışında SIGPIPE ile kendiliğinden biter.

Windows'ta döngünün yerini eklentinin PowerShell ajanı alır (ext/windows/perf/agent.ps1; kullanıcı isteği 2026-12-20): aynı
satırları basar, hesap ve gösterim ortaktır. Betik standart girdiden gider (platforms.powershell_agent); girdi akış boyunca açık
tutulur, kapanınca ajan çıkar.

Mesaj: {"cpus": [[user, nice, sys, other], ...] (yüzde), "cpu": toplam yüzde,
        "mem": {"total", "used", "buffers", "cache"} (KiB), "swap": {"total", "used"} (KiB),
        "load": [1, 5, 15], "tasks": süreç sayısı, "threads": iş parçacığı, "running": çalışan,
        "uptime": saniye,
        "cast": {"cpu": makinenin yüzdesi (tüm çekirdekler = 100), "rss": KiB} | null — ekran yansıtma
                oynatıcısı (mpv --x11-name=ankamon-cast, bkz. executor/cast.py) çalışıyorsa; yansıtma
                penceresi cihaz başına tüketimi göstermek için kullanır (nginx /cast/ws/perf/, yetki "cast")}
"""

from __future__ import annotations

import asyncio
import json
import logging
import os

import tornado.websocket

from .. import platforms
from .remote import CLOSE_UNSUPPORTED

log = logging.getLogger("ankamon.screen.perf")

# Aynı anda açık başarım akışı sınırı (her biri bu makinede bir ssh süreci).
MAX_STREAMS = int(os.environ.get("SCREEN_MAX_PERF_STREAMS", "64"))

# Cihazda çalışır (dash uyumlu). "@" her saniyelik çerçevenin başıdır.
_REMOTE_LOOP = r"""
while :; do
  echo @
  grep '^cpu' /proc/stat
  grep -E '^(MemTotal|MemFree|Buffers|Cached|SReclaimable|Shmem|SwapTotal|SwapFree):' /proc/meminfo
  echo "L $(cat /proc/loadavg)"
  echo "U $(cat /proc/uptime)"
  set -- /proc/[0-9]*
  echo "P $#"
  m=$(pgrep -o -f '^mpv .*x11-name=ankamon-cast' 2>/dev/null)
  [ -n "$m" ] && [ -r /proc/$m/stat ] && echo "M $(cut -d' ' -f14,15,24 /proc/$m/stat)"
  sleep 1
done
"""

_streams = 0


def _parse(lines: list[str]) -> dict:
    """Bir çerçevenin ham satırları → {"cpu": {ad: [alanlar]}, "mem": {...}, ...}."""
    frame: dict = {"cpu": {}, "mem": {}}
    for line in lines:
        parts = line.split()
        if not parts:
            continue
        key = parts[0]
        if key.startswith("cpu"):
            frame["cpu"][key] = [int(x) for x in parts[1:9]] + [0] * (8 - len(parts[1:9]))
        elif key.endswith(":"):
            frame["mem"][key[:-1]] = int(parts[1])
        elif key == "L" and len(parts) >= 5:
            frame["load"] = [float(x) for x in parts[1:4]]
            running, _, total = parts[4].partition("/")
            frame["running"], frame["threads"] = int(running), int(total or 0)
        elif key == "U" and len(parts) >= 2:
            frame["uptime"] = int(float(parts[1]))
        elif key == "P" and len(parts) >= 2:
            frame["tasks"] = int(parts[1])
        elif key == "M" and len(parts) >= 4:
            # yansıtma oynatıcısı: utime+stime (tik), rss (sayfa)
            frame["mpv"] = [int(parts[1]) + int(parts[2]), int(parts[3])]
    return frame


def _cpu_split(prev: list[int], cur: list[int]) -> list[float]:
    """/proc/stat alanları (user nice system idle iowait irq softirq steal) farkından htop renkleri:
    [kullanıcı, nice, sistem (+irq/softirq), diğer (iowait+steal)] yüzdeleri."""
    d = [max(0, c - p) for p, c in zip(prev, cur)]
    total = sum(d) or 1
    user, nice, system, _idle, iowait, irq, softirq, steal = d
    return [round(100 * v / total, 1) for v in (user, nice, system + irq + softirq, iowait + steal)]


def _message(prev: dict, cur: dict) -> dict:
    cpus = []
    names = sorted((k for k in cur["cpu"] if k != "cpu"), key=lambda k: int(k[3:] or 0))
    for name in names:
        if name in prev["cpu"]:
            cpus.append(_cpu_split(prev["cpu"][name], cur["cpu"][name]))
    total = _cpu_split(prev["cpu"].get("cpu", cur["cpu"]["cpu"]), cur["cpu"]["cpu"]) if "cpu" in cur["cpu"] else [0, 0, 0, 0]
    m = cur["mem"]
    mem_total = m.get("MemTotal", 0)
    buffers = m.get("Buffers", 0)
    # htop'un hesabı: önbellek = Cached + SReclaimable - Shmem; kullanılan = toplam - boş - tampon - önbellek.
    cache = max(0, m.get("Cached", 0) + m.get("SReclaimable", 0) - m.get("Shmem", 0))
    used = max(0, mem_total - m.get("MemFree", 0) - buffers - cache)
    swap_total = m.get("SwapTotal", 0)
    return {
        "cpus": cpus,
        "cpu": round(sum(total[:3]) + total[3], 1),
        "mem": {"total": mem_total, "used": used, "buffers": buffers, "cache": cache},
        "swap": {"total": swap_total, "used": max(0, swap_total - m.get("SwapFree", 0))},
        "load": cur.get("load", [0, 0, 0]),
        "tasks": cur.get("tasks", 0),
        "threads": cur.get("threads", 0),
        "running": cur.get("running", 0),
        "uptime": cur.get("uptime", 0),
        "cast": _cast_usage(prev, cur),
    }


def _cast_usage(prev: dict, cur: dict) -> dict | None:
    """Yansıtma oynatıcısının CPU payı (süreç tiki farkı / tüm çekirdeklerin tik farkı) ve RSS'i (KiB)."""
    if "mpv" not in cur:
        return None
    ticks, pages = cur["mpv"]
    cpu = None
    if "mpv" in prev and "cpu" in prev["cpu"] and "cpu" in cur["cpu"]:
        total = sum(cur["cpu"]["cpu"]) - sum(prev["cpu"]["cpu"])
        if total > 0:
            cpu = round(100 * max(0, ticks - prev["mpv"][0]) / total, 1)
    return {"cpu": cpu, "rss": pages * (os.sysconf("SC_PAGE_SIZE") // 1024)}


class PerfSocket(tornado.websocket.WebSocketHandler):
    """Bağlantı bilgisi (ssh komutu/ortamı) ekran köprüsüyle ortak: bkz. __main__.lookup/SSH_OPTS."""

    proc: asyncio.subprocess.Process | None = None
    counted = False

    def initialize(self, lookup, ssh_opts):
        self._lookup = lookup
        self._ssh_opts = ssh_opts

    async def open(self, device_id: str):
        global _streams
        if _streams >= MAX_STREAMS:
            self.close(4029, "limit")
            return
        _streams += 1
        self.counted = True
        found = await asyncio.to_thread(self._lookup, int(device_id))
        if found is None:
            self.close(4001, "device")
            return
        device, ssh_user, password = found
        family = device.get("os_family") or "linux"
        remote, script = _REMOTE_LOOP, None
        if family != "linux":
            # Ajanı olmayan ailede /proc döngüsü denenmez: 5 sn'de bir boşuna SSH girişi yapıyordu (bkz. __main__ ScreenSocket).
            why = platforms.unsupported_reason("screen_perf", family)
            agent = None if why else platforms.ext_perf_agent(family, device.get("ext_off") or frozenset())
            if why or agent is None or platforms.shell(family) != "powershell":
                self.close(CLOSE_UNSUPPORTED, why or "unsupported " + platforms.label(family))
                return
            with open(agent, encoding="utf-8") as fh:
                remote, script = platforms.powershell_agent(fh.read())
        env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "SSHPASS": password}
        self.proc = await asyncio.create_subprocess_exec(
            "sshpass", "-e", "ssh", *self._ssh_opts, f"{ssh_user}@{device['ip']}", remote,
            stdin=asyncio.subprocess.DEVNULL if script is None else asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
            env=env,
        )
        if script is not None:
            self.proc.stdin.write(script)
        asyncio.ensure_future(self._pump())

    async def _pump(self):
        proc = self.proc
        prev = None
        lines: list[str] = []
        try:
            while True:
                raw = await proc.stdout.readline()
                if not raw:
                    break
                line = raw.decode(errors="replace").strip()
                if line != "@":
                    lines.append(line)
                    continue
                if lines:
                    cur = _parse(lines)
                    if prev is not None and "cpu" in cur["cpu"]:
                        await self.write_message(json.dumps(_message(prev, cur)))
                    prev = cur
                lines = []
        except tornado.websocket.WebSocketClosedError:
            pass
        except (ValueError, KeyError, IndexError):
            log.exception("başarım çerçevesi çözümlenemedi")
        finally:
            if proc.returncode is None:
                proc.kill()
            rc = await proc.wait()
        if self.ws_connection is not None:
            self.close(4002 if rc == 255 else 4005, "ssh" if rc == 255 else f"exit {rc}")

    def on_close(self):
        global _streams
        if self.counted:
            self.counted = False
            _streams -= 1
        proc = self.proc
        if proc and proc.returncode is None:
            proc.kill()
