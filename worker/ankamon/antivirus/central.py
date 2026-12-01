# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Ankamon — ETAP akıllı tahtaları için merkezi log, izleme ve yönetim sunucusu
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

"""Merkezi tarama: dosyalar SSH üzerinden Ankamon'a akar, Ankamon'daki motor tarar (cihazda motor ve imza gerekmez).

Dosya listesi bir kez alınır (/data/antivirus/scans/<id>/) ve yer imi dosya dosya ilerler; cihaz ya da Ankamon kapanırsa
kaldığı dosyadan sürer. Sistem dosyalarında önce özet istenir: havuzda geçerli kararı varsa içerik hiç akmaz.
Referans taraması (kind = reference) aynı yolla yalnız bilinmeyen/yeniden taranacak sistem dosyalarını alır ve havuzu besler.
"""

from __future__ import annotations

import concurrent.futures
import hashlib
import json
import logging
import os
import shutil
import tempfile
import threading
import time

from . import LEVELS, engine, pool, remote, store
from .device_agent import BIG, effective_level

log = logging.getLogger("ankamon.antivirus.central")

SCANS = engine.DATA + "/scans"
AGENT = os.path.join(os.path.dirname(__file__), "device_agent.py")
AGENT_PATH = "/opt/ankamon-av/agent.py"
BATCH = 24


def put_agent(access, ip: str) -> None:
    """Ajan dosyasını cihaza koyar (aynıysa dokunmaz)."""
    with open(AGENT, "rb") as f:
        data = f.read()
    sha = hashlib.sha256(data).hexdigest()
    remote.run(access, ip, r'''command -v python3 >/dev/null || { echo "Cihazda python3 yok." >&2; exit 9; }
[ "$(sha256sum "$1" 2>/dev/null | cut -d' ' -f1)" = "$2" ] && { cat >/dev/null; exit 0; }
mkdir -p "${1%/*}" && chmod 755 "${1%/*}" && cat > "$1.tmp" && [ "$(sha256sum "$1.tmp" | cut -d' ' -f1)" = "$2" ] && chmod 644 "$1.tmp" && mv -f "$1.tmp" "$1"''',
               AGENT_PATH, sha, stdin=data, timeout=60)


def scan_dir(scan_id: int) -> str:
    return f"{SCANS}/{scan_id}"


def cleanup(scan_id: int) -> None:
    shutil.rmtree(scan_dir(scan_id), ignore_errors=True)


def listing(access, scan: dict, cfg: dict) -> None:
    """Dosya listesini alır (varsa yeniden alınmaz: kaldığı yerden)."""
    d = scan_dir(scan["id"])
    if os.path.exists(d + "/plan.json"):
        return
    os.makedirs(d, mode=0o700, exist_ok=True)
    out = remote.run(access, scan["ip"], 'exec nice -n 15 python3 "$1" list "$2"', AGENT_PATH, json.dumps(cfg), timeout=900)
    head, _, body = out.partition(b"\n")
    plan = json.loads(head)["plan"]
    with open(d + "/list.bin", "wb") as f:
        f.write(body)
    files = body.count(b"\0")
    sizes = (int(r.split(b"\t", 3)[1]) for r in body.split(b"\0") if r)
    size = sum(n for n in sizes if n <= BIG)          # 100 MB üstü aktarılmaz
    with open(d + "/plan.json.tmp", "w", encoding="utf-8") as f:
        json.dump({"plan": plan, "files": files, "bytes": size}, f)
    os.replace(d + "/plan.json.tmp", d + "/plan.json")


def plan(scan_id: int) -> dict:
    with open(scan_dir(scan_id) + "/plan.json", encoding="utf-8") as f:
        return json.load(f)


class Feed:
    """Cihazdaki "serve" ajanıyla konuşan akış."""

    def __init__(self, access, ip):
        self.p = remote.popen(access, ip, 'exec nice -n 19 ionice -c3 python3 "$1" serve', AGENT_PATH)
        self.err = b""
        threading.Thread(target=self._drain, daemon=True).start()

    def _drain(self):
        for line in self.p.stderr:
            self.err = line

    def ask(self, recs: list[bytes]) -> None:
        try:
            self.p.stdin.write(b"".join(r + b"\0" for r in recs))
            self.p.stdin.flush()
        except OSError:
            self._dead()

    def head(self) -> dict:
        line = self.p.stdout.readline(65536)
        if not line.endswith(b"\n"):
            self._dead()
        return json.loads(line)

    def content(self, size: int):
        """İçerik geçici dosyaya; döner: (fd sahibi dosya, sha256)."""
        f = tempfile.TemporaryFile(dir=engine.TMP) if size > 8 << 20 else os.fdopen(os.memfd_create("av", os.MFD_CLOEXEC), "w+b")
        h, left = hashlib.sha256(), size
        while left:
            c = self.p.stdout.read(min(1 << 20, left))
            if not c:
                f.close()
                self._dead()
            h.update(c)
            f.write(c)
            left -= len(c)
        f.flush()
        f.seek(0)
        return f, h.digest()

    def _dead(self):
        raise remote.Unreachable((self.err.decode("utf-8", "replace").strip() or "bağlantı koptu")[:200])

    def close(self):
        for fn in (self.p.stdin.close, self.p.kill, self.p.wait, self.p.stdout.close):
            try:
                fn()
            except OSError:
                pass


def run(conn, access, scan: dict, cfg: dict, opts: dict, control) -> str:
    """Taramayı yürütür. control() → (istek 'pause'|'cancel'|None, kademe, oturum açık mı). Döner: son durum
    ('done'|'partial'|'paused'|'cancelled'). Ulaşılamazsa remote.Unreachable (çağıran "cihaz kapandı" yapar)."""
    ip, sid = scan["ip"], scan["id"]
    put_agent(access, ip)
    store.update(conn, sid, phase="dosyalar listeleniyor")
    listing(access, scan, cfg)
    info = plan(sid)
    areas = info["plan"]
    store.update(conn, sid, phase="antivirüs motoru açılıyor")
    sig = engine.central.acquire()
    eng = cfg["engine_version"]
    reference = scan["kind"] == "reference"
    feed = None
    workers = concurrent.futures.ThreadPoolExecutor(max_workers=4)
    c = {k: int(scan[k]) for k in store.COUNTERS}
    c["files_total"] = info["files"]
    d = scan_dir(sid)
    try:
        note = scan["note"]
        if scan["sig_version"] and scan["sig_version"] != sig and scan["files_done"]:
            note = "Tarama sürerken imza yenilendi; kalan dosyalar yeni imzayla tarandı."
        store.update(conn, sid, phase="taranıyor", sig_version=sig, engine_version=eng, note=note, files_total=info["files"],
                     areas=[a[0] for a in areas])
        feed = Feed(access, ip)
        pos, limit_bytes, sent = 0, opts["reference_mb_per_day"] << 20, 0
        if os.path.exists(d + "/pos"):
            with open(d + "/pos", encoding="ascii") as f:
                pos = int(f.read() or 0)
        with open(d + "/list.bin", "rb") as f:
            f.seek(pos)
            data = f.read()
        recs = data.split(b"\0")[:-1]
        hashes = open(d + "/hashes.raw", "ab")
        last = 0.0
        i = 0
        while i < len(recs):
            want, level, session = control()
            if want in ("pause", "cancel"):
                return {"pause": "paused", "cancel": "cancelled"}[want]
            eff, why = effective_level(level, cfg, session=session)
            batch = recs[i:i + BATCH]
            t0 = time.monotonic()
            done = _batch(conn, scan, feed, workers, batch, areas, c, hashes, sig, eng, opts, eff, reference)
            sent += done
            i += len(batch)
            pos += sum(len(r) + 1 for r in batch)
            c["files_done"] += len(batch)
            # Kademe: motor iş parçacığı ve akış payı (bkz. LEVELS).
            share = LEVELS[eff][1]
            if share < 1 and done:
                time.sleep(min(20.0, (time.monotonic() - t0) * (1 / share - 1)))
            now = time.monotonic()
            if now - last > 2 or i >= len(recs):
                last = now
                hashes.flush()
                with open(d + "/pos.tmp", "w", encoding="ascii") as f:
                    f.write(str(pos))
                os.replace(d + "/pos.tmp", d + "/pos")
                a, _s, _o, p = batch[-1].split(b"\t", 3)
                store.update(conn, sid, area=areas[int(a)][0], current_path=p.decode("utf-8", "replace"),
                             level_effective=eff, level_reason=why, **c)
            if reference and sent >= limit_bytes:
                store.update(conn, sid, note="Günlük referans sınırına ulaşıldı; kalanlar sonraki referans taramasında.")
                break
        hashes.close()
        if not reference and scan["kind"] == "full":
            with open(d + "/hashes.raw", "rb") as f:
                raw = f.read()
            pool.save_inventory(conn, scan["device_id"], (raw[k:k + 32] for k in range(0, len(raw) - 31, 32)))
        # Çıkarılan disk: alanın bağlama noktası artık yoksa tarama "yarım".
        points = [a[3] for a in areas if a[3]]
        if points:
            gone = remote.run(access, ip, 'for p in "$@"; do mountpoint -q -- "$p" || printf "%s\\n" "$p"; done', *points).decode("utf-8", "replace").strip()
            if gone:
                store.update(conn, sid, note="Tarama sırasında çıkarılan disk: " + ", ".join(gone.splitlines())[:300])
                return "partial"
        return "done"
    finally:
        workers.shutdown(wait=True)
        if feed:
            feed.close()
        engine.central.release()


def _batch(conn, scan, feed, workers, batch, areas, c, hashes, sig, eng, opts, level, reference) -> int:
    """Bir yığın dosya; döner: cihazdan alınan içerik baytı."""
    items = []
    for r in batch:
        a, _size, owned, p = r.split(b"\t", 3)
        items.append({"area": int(a), "owned": owned == b"1", "path": p, "system": areas[int(a)][1] == "system", "need": True})
    sysitems = [x for x in items if x["system"]]
    if sysitems:
        feed.ask([b"H" + x["path"] for x in sysitems])
        for x in sysitems:
            h = feed.head()
            if "sha" not in h:
                _skip(conn, scan, c, x, h)
                x["need"] = False
            else:
                x["sha"], x["size"] = bytes.fromhex(h["sha"]), h["size"]
        have = pool.lookup(conn, [x["sha"] for x in sysitems if "sha" in x])
        for x in sysitems:
            if not x["need"]:
                continue
            hashes.write(x["sha"])
            entry = have.get(x["sha"])
            hit = not pool.recheck_due(entry, x["sha"], sig, eng, opts["clean_days"]) if reference \
                else pool.usable(entry, sig, eng, opts["clean_days"])
            if reference and entry and entry["verdict"] == "bad":
                hit = False
            if hit or x["size"] == 0:
                c["pool_hits"] += 1 if x["size"] else 0
                c["bytes_done"] += x["size"]
                x["need"] = False
    need = [x for x in items if x["need"]]
    got = 0
    threads = LEVELS[level][2]
    for k in range(0, len(need), threads):
        part = need[k:k + threads]
        feed.ask([b"S" + x["path"] for x in part])
        futs = []
        for x in part:
            h = feed.head()
            if "size" not in h:
                _skip(conn, scan, c, x, h)
                continue
            f, digest = feed.content(h["size"])
            got += h["size"]
            x["size"], x["digest"] = h["size"], digest
            futs.append((x, workers.submit(_verdict, f)))
        for x, fut in futs:
            verdict, detail = fut.result()
            _apply(conn, scan, c, x, verdict, detail, sig, eng)
    return got


def _verdict(f) -> tuple[str, str]:
    with f:
        if os.fstat(f.fileno()).st_size == 0:
            return "clean", ""
        for attempt in (1, 2):
            try:
                return engine.central.scan_fd(f.fileno())
            except OSError:
                # Motor bu dosyada durmuş olabilir: bir kez yeniden açılıp denenir.
                engine.central.ensure()
        return "error", "antivirüs motoru bu dosyada durdu"


def _skip(conn, scan, c, x, head: dict) -> None:
    if "gone" in head:
        return
    reason = "big" if "big" in head else "error"
    c[store.SKIP_COLUMN[reason]] += 1
    store.unscanned(conn, scan, reason, x["path"].decode("utf-8", "replace"), head.get("err", ""))


def _apply(conn, scan, c, x, verdict, detail, sig, eng) -> None:
    c["bytes_done"] += x["size"]
    path = x["path"].decode("utf-8", "replace")
    if verdict == "found":
        c["found"] += 1
        if x["system"]:
            pool.put(conn, x["digest"], x["size"], "bad", detail, sig, eng)
        store.finding(conn, scan, path=path, area="system" if x["system"] else "user", package=x["owned"],
                      sha256=x["digest"].hex(), size=x["size"], signature=detail)
    elif verdict == "clean":
        if x["system"] and x["size"]:
            pool.put(conn, x["digest"], x["size"], "clean", "", sig, eng)
    else:
        c[store.SKIP_COLUMN[verdict]] += 1
        store.unscanned(conn, scan, verdict, path, detail)
