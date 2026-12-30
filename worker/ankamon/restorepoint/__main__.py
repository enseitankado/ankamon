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

"""restore-ops.sh ve dbinit.sh'in çağırdığı komutlar (kullanıcı isteği 2026-12-29):

  handle <istek.json>   PHP'nin bıraktığı istek; yanıt <istek>.done
  turn                  gönderilmemiş yedek noktası varsa kopyasını gönderir, eskimiş geçici dosyaları siler, özeti yazar
  recover-boot          açılışta (dbinit) yarım kalmış geri dönüşü geri alır; geri alma da yarım kaldıysa yeniden dener
  recover-live          motor süreci öldüyse geri alır
"""

from __future__ import annotations

import logging
import os
import subprocess
import sys
import time

from . import (REQ_DIR, STAMP, RestoreError, container_id, diskpoints, disks, engine, extensions, folders, lockbox, nobody_gid, offsite, overview, package, points, prepare_dirs,
               read_json, write_json)
from .status import Progress, expire, journal, publish

log = logging.getLogger("ankamon.restorepoint")


def _phrase_set(req: dict) -> dict:
    lockbox.set_phrase(str(req.get("kurtarma_parolasi") or ""))
    return {}


def _phrase_show(req: dict) -> dict:
    phrase = lockbox.phrase()
    if not phrase:
        raise RestoreError("Kurtarma parolası belirlenmemiş.")
    return {"kurtarma_parolasi": phrase, "hedef": overview.target_view(lockbox.load().get("hedef"))}


def _target_save(req: dict) -> dict:
    return offsite.save_target(req.get("hedef") or {})


def _target_remove(req: dict) -> dict:
    offsite.remove_target()
    return {}


def _package(req: dict) -> dict:
    if req.get("dosyalar"):
        return {"dosya": package.build_files([str(n) for n in req["dosyalar"]])}
    return {"dosya": package.build(str(req.get("kaynak")), str(req.get("damga")))}


def _open_upload(req: dict) -> dict:
    return package.open_upload(str(req.get("yukleme") or ""), str(req.get("kurtarma_parolasi") or ""))


def _drop_opened(req: dict) -> dict:
    import shutil
    stamp = str(req.get("damga"))
    if STAMP.fullmatch(stamp):
        shutil.rmtree(f"{points.OPENED}/{stamp}", ignore_errors=True)
    return {}


def _check_restore(req: dict) -> dict:
    """Başlamadan yanıtlanan denetimler; uzun olanlar adım 1'dedir."""
    engine.claim()
    if req.get("kapsam") != "hepsi" and req.get("kapsam") not in extensions():
        raise RestoreError("Eklenti kurulu değil.")
    points.Point(str(req.get("kaynak")), str(req.get("damga")))
    return {}


def _fetch(req: dict) -> None:
    state = {"damga": req.get("damga"), "yuzde": 0, "suruyor": True}

    def report(percent: int) -> None:
        state["yuzde"] = percent
        write_json(overview.FETCH, state)
        overview.write()

    report(0)
    try:
        offsite.fetch(req, report)
        state = {"damga": req.get("damga"), "suruyor": False, "tamam": True}
    except (RestoreError, OSError) as e:
        state = {"damga": req.get("damga"), "suruyor": False, "hata": str(e)}
    write_json(overview.FETCH, state)


def _disk_send(req: dict) -> None:
    """«Şimdi gönder» ve yeni kurulan nokta: bekleme süresine bakılmaz."""
    try:
        diskpoints.send(diskpoints.row(req["disk_no"]))
        diskpoints.scan()
    except RestoreError as e:   # sonuç noktanın durumunda da yazar
        log.warning("harici disk: %s", e)


def _disk_save(req: dict) -> dict:
    reply = diskpoints.save(req)
    req["yeni"] = not req.get("disk_no")
    req["disk_no"] = reply["disk_no"]
    return reply


# işlem → (eşzamanlı yanıt veren işlev, ardından süren iş)
OPS = {
    "phrase-set": (_phrase_set, lambda req: offsite.send(True)),
    "phrase-show": (_phrase_show, None),
    "target-save": (_target_save, lambda req: offsite.send(True)),
    "target-remove": (_target_remove, None),
    "browse": (offsite.browse, None),
    "folders": (folders.folders, None),
    "disks": (lambda req: {"diskler": disks.listing()}, None),
    # Sistem ▸ Yedekler ▸ Harici disk (diskpoints.py)
    "disk-scan": (diskpoints.scan, None),
    "disk-files": (diskpoints.files, None),
    "disk-save": (_disk_save, lambda req: _disk_send(req) if req["yeni"] else None),
    "disk-remove": (diskpoints.remove, None),
    "disk-send": (lambda req: {"disk_no": diskpoints.row(req.get("disk_no"))["id"]}, _disk_send),
    "disk-inventory": (diskpoints.inventory, None),
    "disk-delete": (diskpoints.delete, None),
    "disk-put-back": (diskpoints.put_back, None),
    "fetch": (lambda req: {}, _fetch),
    "package": (_package, None),
    "open-upload": (_open_upload, None),
    "drop-opened": (_drop_opened, None),
    "send": (lambda req: {}, lambda req: offsite.send(True)),
    "restore": (_check_restore, engine.start),
}


def handle(path: str) -> int:
    req = read_json(path)
    os.remove(path)   # parola taşıyabilir
    done = path.rsplit(".", 1)[0] + ".done"
    first, then = OPS.get(req.get("islem"), (None, None))
    try:
        if first is None:
            raise RestoreError("Bilinmeyen istek.")
        reply = {"ok": True} | (first(req) or {})
    except RestoreError as e:
        reply, then = {"ok": False, "hata": str(e), "kod": e.code}, None
    except Exception as e:  # noqa: BLE001 — istek yanıtsız kalmasın
        log.exception("istek işlenemedi: %s", req.get("islem"))
        text = "zaman aşımı" if isinstance(e, subprocess.TimeoutExpired) else str(e)
        reply, then = {"ok": False, "hata": f"Beklenmeyen hata: {text}", "kod": ""}, None
    overview.write()
    write_json(done, reply, 0o640, nobody_gid())
    if then:
        then(req)
        overview.write()
    return 0


def _clean_requests(older: int) -> None:
    """Okunmamış yanıtlar (tarayıcı kapanmış) ve önceki çalışmadan kalan istekler; parola taşıyabilirler."""
    for name in os.listdir(REQ_DIR):
        path = os.path.join(REQ_DIR, name)
        if name.endswith((".done", ".tmp") if older else (".done", ".tmp", ".is", ".json", "cancel")) and os.path.getmtime(path) <= time.time() - older:
            os.remove(path)


def main(argv: list[str]) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    command = argv[0] if argv else ""
    if command == "recover-boot":
        prepare_dirs()
        try:
            engine.recover_boot()
        except Exception as e:  # noqa: BLE001 — dbinit durur: eksik veritabanının yerine boşu açılmasın
            log.exception("yarım kalan geri dönüş geri alınamadı")
            Progress(journal()).phase("geri-alinamadi", "Yarım kalan geri dönüş geri alınamadı.", str(e))
            return 1
        publish(journal())
        expire()
        return 0
    if command == "recover-live":
        engine.recover_live()
        overview.write()
        return 0
    if command == "handle":
        return handle(argv[1])
    if command == "turn":
        points.clean_opened()
        expire()
        _clean_requests(600)
        try:
            engine.sweep()
        except Exception:  # noqa: BLE001 — kopya gönderimini durdurmasın; 10 dk sonra yeniden
            log.exception("önceki geri dönüşün artıkları silinemedi")
        overview.write()
        offsite.send()
        overview.write()
        try:
            diskpoints.turn()
        except Exception:  # noqa: BLE001 — diskler okunamasa da sonraki turda yeniden denenir
            log.exception("harici disklere bakılamadı")
        return 0
    if command == "init":
        prepare_dirs()
        _clean_requests(0)
        copy = read_json(offsite.COPY_STATE)
        if copy.pop("suruyor", None):   # gönderirken kapanmış
            write_json(offsite.COPY_STATE, copy)
        diskpoints.settle_interrupted()
        overview.write()
        log.info("hazır (%s)", container_id()[:8])
        return 0
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
