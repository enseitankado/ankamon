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

"""Sistem ▸ Yedekler ▸ Harici disk (kullanıcı isteği 2026-12-30): takılı bir diskte yedekleme noktası.

Ankamon'un kopya yeri tek bir adrestir (offsite.py). Buradaki diskler ondan bağımsızdır: birden çok olabilir, takılı değilken beklenir, takılınca
en geç 10 dakikada kendiliğinden gönderilir. Noktalar kopya yerindeki düzenle durur (<klasör>/<set>/nokta-…), bu yüzden «Kopya yerinden al» yeni
bir bilgisayarda bu diski de okur; öteki dosyalar <klasör>/<set>/icerik/<anahtar>/ altındadır (contents.py). Hepsi kurtarma parolasıyla kilitlidir
ve gönderilen her dosya diskten geri okunup karşılaştırılır. İsteklerde noktanın numarası `disk_no`'dur; `id` isteğin kendi kimliğidir (RestoreOps::call).

Tanım ve durum backup_disks tablosundadır (göç 145); disklerin son bilgisi (takılı mı, boş yer, sağlık) SCAN dosyasında, PHP oradan okur.
"""

from __future__ import annotations

import contextlib
import json
import logging
import os
import re
import shutil
import subprocess
import tempfile
import time

from .. import db
from . import BACKUPS, PUBLIC_FILE, RestoreError, contents, disks, lockbox, nobody_gid, offsite, points, read_json, size_text, try_lock, write_json

log = logging.getLogger("ankamon.restorepoint")

SCAN = "/run/ankamon/restore/diskler.json"
HEALTH_EVERY = 6 * 3600     # sn — SMART her açılışta okunmaz: uyuyan diski uyandırır
EVERY = 6 * 3600            # yeni nokta olmasa da öteki dosyalar bu aralıkla eşitlenir
RESERVE = 200 * 1024 ** 2   # diskte bırakılan boş yer
BATCH_FILES, BATCH_BYTES = 200, 512 * 1024 ** 2
SET = re.compile(r"ankamon-\d{8}-[0-9a-f]{6}")
BUSY = ("suruyor", "yuzde", "basladi")


# ------------------------------------------------------------------ kayıtlar

def rows(where: str = "", *args) -> list[dict]:
    with db.connect() as conn:
        return conn.execute(f"SELECT * FROM backup_disks {where} ORDER BY id", args).fetchall()


def row(ident) -> dict:
    found = rows("WHERE id = %s", int(ident))
    if not found:
        raise RestoreError("Bu yedekleme noktası artık yok; ekranı yenileyin.")
    return found[0]


def _save(ident: int, state: dict, gone: dict | None = None) -> None:
    with db.connect() as conn:
        conn.execute("UPDATE backup_disks SET state = %s, gone = COALESCE(%s, gone) WHERE id = %s",
                     (json.dumps(state), None if gone is None else json.dumps(gone), ident))


def target_of(r: dict) -> dict:
    """offsite.Remote'un beklediği hedef biçimi."""
    return {"tur": "disk", "kimlik": r["disk_id"], "ad": r["name"], "sunucu": r["name"], "paylasim": "", "klasor": r["folder"]}


def _lock_path(r: dict) -> str:
    return f"/run/ankamon/yedek-diski-{r['id']}.lock"


def _remote(r: dict, secret: dict) -> offsite.Remote:
    return offsite.Remote(target_of(r), lockbox.phrase(), "", secret["set"])


@contextlib.contextmanager
def _exclusive(r: dict):
    lock = try_lock(_lock_path(r))
    if lock is None:
        raise RestoreError("Bu diske şu an yedek gönderiliyor. Bitince yeniden deneyin.")
    try:
        yield
    finally:
        lock.close()


# ------------------------------------------------------------------ diskleri tarama

def scan(req: dict | None = None) -> dict:
    """Takılı diskler: kapasite, boş yer, sağlık, Ankamon'un kapladığı yer. Sonuç SCAN'e yazılır. taze: sağlık yeniden okunur."""
    fresh = bool((req or {}).get("taze"))
    old = {d["kimlik"]: d for d in read_json(SCAN).get("diskler") or []}
    folders = {r["disk_id"]: r["folder"] for r in rows()}
    out, now = [], int(time.time())
    for d in disks.listing():
        before = old.get(d["kimlik"]) or {}
        info = d | {k: before.get(k) for k in ("toplam", "bos", "ankamon", "saglik", "saglik_zaman")} | {"zaman": now, "sorun": ""}
        if not d["engel"]:
            try:
                with disks.attached(d["kimlik"], disks.title(d)) as root:
                    use = shutil.disk_usage(root)
                    info |= {"toplam": use.total, "bos": use.free,
                             "ankamon": tree_size(os.path.join(root, folders[d["kimlik"]]), 5)[0] if d["kimlik"] in folders else None}
            except (RestoreError, OSError) as e:
                info["sorun"] = str(e)
            if fresh or now - int(info.get("saglik_zaman") or 0) > HEALTH_EVERY:
                try:
                    info |= {"saglik": disks.health(d["kimlik"]), "saglik_zaman": now}
                except RestoreError as e:
                    info["saglik"] = {"duzey": "yok", "ozet": str(e)}
        out.append(info)
    result = {"zaman": now, "diskler": out, "icerikler": contents.view()}
    write_json(SCAN, result, 0o640, nobody_gid())
    return result


def tree_size(path: str, seconds: float) -> tuple[int, bool]:
    """(bayt, tam mı): süre dolarsa o ana kadarki toplam. Bağlantılar izlenmez."""
    until, total, stack = time.monotonic() + seconds, 0, [path]
    while stack:
        if time.monotonic() > until:
            return total, False
        try:
            with os.scandir(stack.pop()) as entries:
                for e in entries:
                    try:
                        if e.is_dir(follow_symlinks=False):
                            stack.append(e.path)
                        else:
                            total += e.stat(follow_symlinks=False).st_size
                    except OSError:
                        continue
        except OSError:
            continue
    return total, True


def files(req: dict) -> dict:
    """Diskteki bir klasörün içi, boyutlarıyla (yalnız bakmak için). Klasör boyutları birlikte en çok 12 saniye hesaplanır."""
    from . import folders
    ident, path = str(req.get("kimlik") or ""), folders.path_of("disk", req.get("yol"))
    disks.mount_point(ident)
    own = next(iter(rows("WHERE disk_id = %s", ident)), None)
    with disks.attached(ident, own["name"] if own else "") as root:
        disks.inside(root, path)
        here, items = os.path.join(root, path), []
        try:
            with os.scandir(here) as entries:
                for e in entries:
                    try:
                        folder = e.is_dir(follow_symlinks=False)
                        st = e.stat(follow_symlinks=False)
                    except OSError:
                        continue
                    items.append({"ad": e.name, "klasor": folder, "boyut": None if folder else st.st_size, "zaman": int(st.st_mtime), "tam": True})
        except NotADirectoryError as e:
            raise RestoreError("Bu bir klasör değil.") from e
        except OSError as e:
            raise RestoreError("Klasör artık yok ya da okunamıyor.") from e
        until, use = time.monotonic() + 12, shutil.disk_usage(root)
        for i in (i for i in items if i["klasor"]):
            left = until - time.monotonic()
            i["boyut"], i["tam"] = tree_size(os.path.join(here, i["ad"]), left) if left > 0 else (None, False)
    return {"yol": path, "ogeler": items[:5000], "fazla": len(items) > 5000, "toplam": use.total, "bos": use.free}


# ------------------------------------------------------------------ tanımlama

def save(req: dict) -> dict:
    """Noktayı yazıp okuyarak dener, sonra kaydeder. Diskin klasörü ve kendisi sonradan değişmez: kopyalar orada kalırdı."""
    chosen = [c.key for c in contents.available() if c.key in (req.get("icerik") or [])]
    if not chosen:
        raise RestoreError("Diske gönderilecek en az bir şey seçin.")
    days = int(req.get("gun") or 0)
    if not offsite.MIN_KEEP <= days <= 3650:
        raise RestoreError(f"Saklama süresi {offsite.MIN_KEEP}–3650 gün olmalı.")
    if req.get("disk_no"):
        r = row(req["disk_no"])
        with db.connect() as conn:
            conn.execute("UPDATE backup_disks SET contents = %s, keep_days = %s, paused = %s WHERE id = %s", (chosen, days, req.get("durdur") is True, r["id"]))
        return {"disk_no": r["id"], "yer": offsite.label(target_of(r))}
    if not lockbox.load().get("parola"):
        raise RestoreError("Önce kurtarma parolası belirleyin.", "phrase")
    target = offsite.parse_target({"tur": "disk", "adres": req.get("kimlik"), "klasor": req.get("klasor")})
    if rows("WHERE disk_id = %s", target["kimlik"]):
        raise RestoreError("Bu diskte zaten bir yedekleme noktası var.")
    with disks.attached(target["kimlik"], target["ad"]):
        offsite.probe(offsite.Remote(target))
    with db.connect() as conn:
        new = conn.execute("INSERT INTO backup_disks (disk_id, name, folder, contents, keep_days, created_by) VALUES (%s, %s, %s, %s, %s, %s) RETURNING id",
                           (target["kimlik"], target["ad"], target["klasor"], chosen, days, req.get("kullanici"))).fetchone()
    return {"disk_no": new["id"], "yer": offsite.label(target)}


def remove(req: dict) -> dict:
    """Noktayı kaldırır; sil: diskteki kopyalar da silinir (yalnız Ankamon'un açtığı set klasörleri)."""
    r = row(req.get("disk_no"))
    with _exclusive(r):
        if req.get("sil"):
            with disks.attached(r["disk_id"], r["name"]) as root:
                disks.inside(root, r["folder"])
                base = os.path.join(root, r["folder"])
                for name in os.listdir(base) if os.path.isdir(base) else []:
                    if SET.fullmatch(name) and not os.path.islink(os.path.join(base, name)):
                        shutil.rmtree(os.path.join(base, name))
                with contextlib.suppress(OSError):   # içinde başka dosya varsa klasör kalır
                    os.rmdir(base)
        with db.connect() as conn:
            conn.execute("DELETE FROM backup_disks WHERE id = %s", (r["id"],))
    return {}


# ------------------------------------------------------------------ gönderme

def settle_interrupted() -> None:
    """Gönderirken kapanmış: «gönderiliyor» yazısı kalmasın."""
    try:
        for r in rows("WHERE state ? 'suruyor'"):
            _save(r["id"], {k: v for k, v in r["state"].items() if k not in BUSY})
    except Exception:  # noqa: BLE001 — açılışta yedekleme hizmetini durdurmasın
        log.exception("yarım kalan harici disk gönderimi işaretlenemedi")


def _restoring() -> bool:
    return read_json(PUBLIC_FILE).get("evre") in ("hazirlik", "takas", "acilis")


def due(r: dict, secret: dict, newest: str | None, now: float) -> bool:
    """Gönderilecek yeni nokta var mı ya da eşitleme zamanı geldi mi."""
    state = r["state"]
    if r["paused"] or state.get("sonraki_deneme", 0) > now:
        return False
    if state.get("set") != secret.get("set") or now - state.get("son_zaman", 0) >= EVERY:
        return True
    return contents.POINTS in r["contents"] and bool(newest) and newest not in [n["damga"] for n in state.get("noktalar") or []]


def newest_point() -> str | None:
    # Geri dönmeden önceki durumun noktası gönderilmez (offsite.due ile aynı gerekçe).
    good = points.helper().son_saglam(BACKUPS, lambda n: n.get("kaynak") != "geri-donus")
    return good["damga"] if good else None


def turn() -> None:
    """10 dakikada bir ve yeni yedek noktası gelince: takılı disklere gönderir."""
    secret, now = lockbox.load(), time.time()
    if not secret.get("parola") or _restoring():
        return
    waiting = [r for r in rows() if due(r, secret, newest_point(), now)]
    if not waiting:
        return
    here = {d["kimlik"] for d in disks.listing() if not d["engel"]}
    for r in waiting:
        if r["disk_id"] in here:
            send(r)
    scan()


def send(r: dict) -> None:
    secret, lock = lockbox.load(), try_lock(_lock_path(r))
    if lock is None:
        return
    state = {k: v for k, v in r["state"].items() if k not in BUSY}
    gone = dict(r["gone"])
    try:
        if not secret.get("parola"):
            raise RestoreError("Kurtarma parolası belirlenmemiş.")
        started = {"suruyor": "Hazırlanıyor", "yuzde": 0, "basladi": int(time.time())}
        _save(r["id"], state | started)
        with disks.attached(r["disk_id"], r["name"]):
            _send(r, secret, state, gone, started)
    except (RestoreError, OSError, ValueError, KeyError, subprocess.SubprocessError) as e:
        now, failures = int(time.time()), int(state.get("deneme") or 0) + 1
        state |= {"hata": str(e), "hata_zamani": now, "ilk_hata": state.get("ilk_hata") or now, "deneme": failures,
                  "sonraki_deneme": now + min(600 * failures, 3600)}
        log.warning("harici diske gönderilemedi (%s, %s. deneme): %s", r["name"], failures, e)
    else:
        for key in ("hata", "hata_zamani", "ilk_hata", "deneme", "sonraki_deneme"):
            state.pop(key, None)
        log.info("harici diske gönderildi: %s", r["name"])
    finally:
        _save(r["id"], state, gone)
        lock.close()


def _send(r: dict, secret: dict, state: dict, gone: dict, started: dict) -> None:
    remote = _remote(r, secret)
    if state.get("set") != secret["set"]:   # parola değişti: yeni klasöre baştan gönderilir, eskiler eski parolayla açılır
        state |= {"set": secret["set"], "noktalar": [], "icerik": {}}
        gone.clear()
    remote.run("mkdir", "kopya:")
    last = [0.0]

    def say(what: str, percent: int) -> None:
        if time.monotonic() - last[0] >= 2:
            last[0] = time.monotonic()
            _save(r["id"], state | started | {"suruyor": what, "yuzde": percent})

    known = {c.key: c for c in contents.available()}
    if contents.POINTS in r["contents"]:
        with db.connect() as conn:
            _, closed = points.plan(conn)
        stamp, there = newest_point(), offsite.listing(remote)
        if stamp and stamp not in [n["damga"] for n in there]:
            point = points.Point("yerel", stamp)
            try:
                point.verify()   # diskte sonradan bozulan dosya «sağlam kopya» diye gönderilmesin
            except RestoreError as e:
                points.helper().bozuk_isaretle(BACKUPS, stamp, str(e))
                raise
            _room(remote, sum(os.path.getsize(p) for p, _ in offsite.point_files(point)))
            offsite.send_files(remote, point, lambda percent: say("Yedek noktası", percent))
            there = offsite.listing(remote)
        state["noktalar"] = offsite.keep_points(remote, there, r["keep_days"], closed)
    for key in r["contents"]:
        c = known.get(key)
        if c and key != contents.POINTS:   # kaldırılmış eklentinin diskteki dosyaları yerinde kalır
            state.setdefault("icerik", {})[key] = _sync(remote, c, gone.setdefault(key, {}), r["keep_days"], lambda percent, c=c: say(c.title, percent))
    use = shutil.disk_usage(disks.mount_point(r["disk_id"]))
    state |= {"son_zaman": int(time.time()), "toplam": use.total, "bos": use.free}


def _room(remote: offsite.Remote, need: int) -> None:
    free = shutil.disk_usage(disks.mount_point(remote.target["kimlik"])).free
    if need + RESERVE > free:
        raise RestoreError(f"Diskte yer kalmadı: {size_text(need + RESERVE)} gerekiyor, {size_text(free)} boş. Diskten dosya silin ya da saklama süresini kısaltın.")


def tree(remote: offsite.Remote, key: str) -> dict[str, tuple[int, int]]:
    """Diskteki içerik klasörü: göreli yol → (boyut, zaman)."""
    base = f"kopya:icerik/{key}"
    remote.run("mkdir", base)
    out = {}
    for item in json.loads(remote.run("lsjson", "-R", "--files-only", "--no-mimetype", base, timeout=600) or "[]"):
        out[item["Path"]] = (int(item.get("Size") or 0), _epoch(item.get("ModTime")))
    return out


def _epoch(text) -> int:
    import datetime
    try:
        return int(datetime.datetime.fromisoformat(re.sub(r"\.\d+", "", str(text)).replace("Z", "+00:00")).timestamp())
    except ValueError:
        return 0


def _sync(remote: offsite.Remote, c: contents.Content, gone: dict, days: int, report) -> dict:
    """Yeni ve değişen dosyaları gönderir, geri okuyup karşılaştırır. Ankamon'dan silinen dosya diskte `days` gün daha durur."""
    here, there = c.files(), tree(remote, c.key)
    now = int(time.time())
    for name in list(gone):
        if name in here or name not in there:
            del gone[name]
    for name in there:
        if name not in here:
            gone.setdefault(name, now)
    expired = [n for n, since in gone.items() if now - since >= days * 86400]
    if expired:
        with _list(expired) as names:
            remote.run("delete", f"kopya:icerik/{c.key}", "--files-from-raw", names, timeout=600)
        remote.run("rmdirs", f"kopya:icerik/{c.key}", "--leave-root", timeout=600)
        for name in expired:
            del gone[name], there[name]
    # FAT zamanı 2 saniye adımla tutar: birkaç saniyelik fark değişiklik sayılmaz.
    needed = [n for n, (size, mtime) in sorted(here.items()) if n not in there or there[n][0] != size or abs(there[n][1] - mtime) > 3]
    total, done = sum(here[n][0] for n in needed), 0
    _room(remote, total)
    for batch in batches(needed, here):
        size = sum(here[n][0] for n in batch)
        _copy(remote, c, batch, size, lambda n, done=done: report(min(99, int((done * 2 + n) * 50 / (total or 1)))))
        done += size
    for name in needed:
        there[name] = here[name]
    return {"adet": len(there), "boyut": sum(s for s, _ in there.values()), "yeni": len(needed), "zaman": now}


def batches(names: list[str], sizes: dict[str, tuple[int, int]]) -> list[list[str]]:
    """Doğrulanamayan parti bütün olarak yeniden gönderilir: tek hata binlerce dosyayı yeniden göndertmesin."""
    out: list[list[str]] = []
    room = 0
    for name in names:
        size = sizes[name][0]
        if not out or len(out[-1]) >= BATCH_FILES or (size > room):
            out.append([])
            room = BATCH_BYTES
        out[-1].append(name)
        room -= size
    return out


@contextlib.contextmanager
def _list(names: list[str]):
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".liste") as f:
        f.write("\n".join(names) + "\n")
        f.flush()
        yield f.name


def _copy(remote: offsite.Remote, c: contents.Content, names: list[str], size: int, progress) -> None:
    base, limit = f"kopya:icerik/{c.key}", 300 + len(names) + size / 500_000
    with _list(names) as listed:
        remote.run("copy", c.path, base, "--files-from-raw", listed, "--no-traverse", timeout=limit, progress=progress)
        for name in names:
            with contextlib.suppress(FileNotFoundError):   # bu arada Ankamon'dan silindi: aşağıdaki karşılaştırma söyler
                remote.settle(f"icerik/{c.key}/{name}")
        try:
            remote.run("check", "--download", "--one-way", c.path, base, "--files-from-raw", listed, timeout=limit, progress=lambda n: progress(size + n))
        except RestoreError as e:
            with contextlib.suppress(RestoreError):
                remote.run("delete", base, "--files-from-raw", listed)
            if str(e).startswith("Disk "):   # çıkarılmış, okunamıyor…
                raise
            raise RestoreError(f"Diske yazılan dosyalar geri okununca aynı çıkmadı ({c.title}). Disk arızalı olabilir; sağlığına bakın.") from e


# ------------------------------------------------------------------ yönetme

def inventory(req: dict) -> dict:
    """Diskteki yedekler: dönülebilecek noktalar ve içeriklerin boyutu; diskten okunur, durum da yenilenir."""
    r, secret = row(req.get("disk_no")), lockbox.load()
    known = {c.key: c for c in contents.available()}
    with _exclusive(r), disks.attached(r["disk_id"], r["name"]) as root:
        state = {k: v for k, v in r["state"].items() if k not in BUSY}
        locked = 0
        base = os.path.join(root, r["folder"])
        for name in os.listdir(base) if os.path.isdir(base) else []:
            locked += bool(SET.fullmatch(name)) and name != secret.get("set")
        stored = []
        if os.path.isdir(os.path.join(base, secret.get("set") or "-")):
            remote = _remote(r, secret)
            state["noktalar"] = offsite.listing(remote)
            state["set"] = secret["set"]
            folder = os.path.join(base, secret["set"], "icerik")
            for key in sorted(os.listdir(folder)) if os.path.isdir(folder) else []:
                found = tree(remote, key)
                c = known.get(key)
                stored.append({"anahtar": key, "ad": c.title if c else key, "adet": len(found), "boyut": sum(s for s, _ in found.values()),
                               "son": max((m for _, m in found.values()), default=0), "geri_konur": c is not None})
        else:
            state["noktalar"] = []
        state["icerik"] = {s["anahtar"]: {k: s[k] for k in ("adet", "boyut")} | {"zaman": (state.get("icerik") or {}).get(s["anahtar"], {}).get("zaman")} for s in stored}
        _save(r["id"], state)
    return {"yer": offsite.label(target_of(r)), "set": secret.get("set"), "noktalar": state["noktalar"], "icerik": stored, "kilitli": locked}


def delete(req: dict) -> dict:
    """Diskten bir noktayı ya da bir içeriğin bütün dosyalarını siler."""
    r, secret = row(req.get("disk_no")), lockbox.load()
    stamp, key = str(req.get("damga") or ""), str(req.get("icerik") or "")
    with _exclusive(r), disks.attached(r["disk_id"], r["name"]):
        remote = _remote(r, secret)
        if stamp:
            if stamp not in [n["damga"] for n in offsite.listing(remote)]:
                raise RestoreError("Bu yedek diskte artık yok; listeyi yenileyin.")
            offsite.drop_point(remote, stamp)
        elif re.fullmatch(r"[a-z0-9_.-]{1,90}", key) and ".." not in key:
            remote.run("purge", f"kopya:icerik/{key}", timeout=600)
        else:
            raise RestoreError("Ne silineceği seçilmedi.")
    return inventory(req)


def put_back(req: dict) -> dict:
    """İçeriğin Ankamon'da olmayan dosyalarını diskten geri koyar; var olanlara dokunmaz. Sahiplik ve izin dizinin kendisinden alınır."""
    r, secret = row(req.get("disk_no")), lockbox.load()
    c = next((c for c in contents.available() if c.key == req.get("icerik") and c.key != contents.POINTS), None)
    if c is None:
        raise RestoreError("Bu dosyaların ait olduğu eklenti kurulu değil.")
    if not os.path.isdir(c.path):
        os.makedirs(c.path, 0o755)
    owner = os.stat(c.path)
    with _exclusive(r), disks.attached(r["disk_id"], r["name"]):
        remote = _remote(r, secret)
        there = tree(remote, c.key)
        missing = [n for n in there if not os.path.lexists(os.path.join(c.path, n)) and not n.startswith("/") and ".." not in n.split("/")]
        size = sum(there[n][0] for n in missing)
        if missing:
            if shutil.disk_usage(c.path).free < size + 1024 ** 3:
                raise RestoreError(f"Bu bilgisayarda yer yetmiyor: {size_text(size + 1024 ** 3)} gerekiyor.")
            with _list(missing) as listed:
                remote.run("copy", f"kopya:icerik/{c.key}", c.path, "--files-from-raw", listed, "--ignore-existing", timeout=300 + len(missing) + size / 300_000)
    for name in missing:
        path = os.path.join(c.path, name)
        parent = os.path.dirname(path)
        while parent.startswith(c.path + "/"):   # rclone'un açtığı ara dizinler
            os.chown(parent, owner.st_uid, owner.st_gid)
            os.chmod(parent, owner.st_mode & 0o7777)
            parent = os.path.dirname(parent)
        if os.path.isfile(path):
            os.chown(path, owner.st_uid, owner.st_gid)
            os.chmod(path, 0o644 if owner.st_mode & 0o004 else 0o640)
    return {"adet": len(missing), "boyut": size, "vardi": len(there) - len(missing)}
