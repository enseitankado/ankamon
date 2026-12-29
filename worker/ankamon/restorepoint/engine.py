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

"""«Her şey»e dönüş (kullanıcı isteği 2026-12-29; adımlar ankamon-dev/belgeler/sistem-yedekler-tasarim.md).

  1 denetle    dosyalar bildirimle aynı mı, yer var mı, yedek bu sürümle açılır mı
  2 guvenlik   şu anki durumun yedek noktası (alınamazsa durulur, hiçbir şey değişmez)
  3 hazirla    yan veritabanları + yan dizin; sayım, anahtar denetimi, eski işlerin etkisizleştirilmesi
  4 yerlestir  servisler durur (nginx, PostgreSQL ve bu motor hariç), adlar ve dizinler değişir
  5 ac         dbinit (göçler) → servisler → /api/health; yanıt gelmezse her şey geri alınır

4. adıma kadar canlıya dokunulmaz ve vazgeçilebilir. 4–5 arasında elektrik kesilirse dbinit açılışta recover_boot() çağırır: hiçbir servis eski
ya da yarım veriyle başlamadan önceki duruma dönülür.
"""

from __future__ import annotations

import io
import logging
import os
import shutil
import subprocess
import tarfile
import time
import urllib.error
import urllib.request

from .. import ssh_trust
from ..executor import ssh_key_jobs
from ..shutdown import services
from . import (APP, BACKUP_LOCK, DB_READY, ROOT, WORK, Cancelled, RestoreError, databases, datadirs, extensions, lockbox, points, size_text, stamp_text,
               try_lock)
from .status import Progress, active, engine_alive, journal

log = logging.getLogger("ankamon.restorepoint")

KEEP_RUNNING = {"postgres", "nginx", "restore-ops", "shutdown-ops", "dbinit"}
FIRST = ["php-fpm"]
DBINIT_LIMIT = 3600   # yavaş diskte göçler ve TimescaleDB yükseltmesi
HEALTH_LIMIT = 240
OLD_SSH = WORK + "/onceki-ssh"


def start(req: dict) -> None:
    """Geri dönüşü baştan sona yürütür; her sonuç günlüğe yazılır, çağırana hata fırlatmaz."""
    from . import extdata
    scope = req["kapsam"]
    title = "Her şey" if scope == "hepsi" else extensions()[scope]["title"]
    p = Progress.begin(req, title)
    lock = _wait_lock(p)
    try:
        if lock is None:
            raise RestoreError("Şu an yedek alınıyor. Bitince yeniden deneyin.")
        point = points.Point(req["kaynak"], req["damga"])
        (_run_all if scope == "hepsi" else extdata.run)(p, point, req)
    except Cancelled:
        _abandon(p, "vazgecildi", "Vazgeçildi. Hiçbir şey değişmedi.")
    except Exception as e:  # noqa: BLE001 — her hata sonuca dönüşür; yarım iş bırakılmaz
        log.exception("geri dönüş başarısız")
        reason = str(e) if isinstance(e, RestoreError) else f"Beklenmeyen hata: {e}"
        if p.data["evre"] == "hazirlik":
            _abandon(p, "hata", reason)
        else:
            roll_back(p, reason)
    finally:
        if lock:
            lock.close()


def _wait_lock(p: Progress):
    for _ in range(20):
        lock = try_lock(BACKUP_LOCK)
        if lock:
            return lock
        time.sleep(1)
    return None


def _abandon(p: Progress, phase: str, message: str) -> None:
    """Canlıya dokunulmamıştı: yalnız yan veritabanları ve yan dizin silinir."""
    try:
        databases.drop_side()
    except Exception:  # noqa: BLE001
        log.exception("yan veritabanı silinemedi")
    datadirs.clean()
    p.phase(phase, message)


# ------------------------------------------------------------------ ortak adımlar

def check(p: Progress, point: points.Point, factor: float) -> None:
    p.step("denetle")
    unknown = point.unknown_migrations()
    if unknown:
        version = ((point.manifest.get("surumler") or {}).get("ankamon") or {}).get("version") or "bilinmeyen sürüm"
        raise RestoreError(f"Bu yedek daha yeni bir Ankamon'dan ({version}). Önce bu Ankamon'u güncelleyin.")
    point.verify(p.check_cancel)
    databases.check_timescale(point.dump)
    need = int(databases.size() * factor + sum(os.path.getsize(point.path(x)) * 3 for x in ("files",) if point.has(x)) + 200e6)
    free = shutil.disk_usage(ROOT).free
    if free < need:
        raise RestoreError(f"Geri dönmek için {size_text(need)} boş yer gerekiyor, {size_text(free)} var. Hiçbir şey değişmedi.")
    p.step("denetle", "tamam")


def safety_point(p: Progress) -> None:
    """Geri dönmeden önceki durum; 7 gün budanmaz. Yedek kilidi bizde olduğundan backup.sh ayrı kilit almaz."""
    p.step("guvenlik")
    databases_env = databases._env()
    r = subprocess.run(["sh", APP + "/backup/backup.sh", "nokta", "geri-donus"], env={**databases_env, "BACKUP_DIR": points.BACKUPS},
                       capture_output=True, text=True, errors="replace")
    if r.returncode:
        reason = (r.stderr.strip().splitlines() or r.stdout.strip().splitlines() or ["bilinmeyen hata"])[-1]
        raise RestoreError(f"Şu anki durum yedeklenemedi, bu yüzden durduruldu: {reason[:300]}")
    p.check_cancel()
    p.step("guvenlik", "tamam")


# ------------------------------------------------------------------ her şey

def _run_all(p: Progress, point: points.Point, req: dict) -> None:
    if point.source == "ara":
        raise RestoreError("Bu yedekte loglar, ölçümler ve dosyalar yok; yalnız bir eklentinin verisi için kullanılabilir.")
    check(p, point, 2.2)
    safety_point(p)

    p.step("hazirla")
    datadirs.clean()
    os.makedirs(WORK, 0o700)
    databases.load_side(point.dump, "ankamon_geri", cancel=p.check_cancel)
    unknown = point.unknown_migrations(databases.migrations("ankamon_geri"))   # bildirim değil, veritabanının kendisi
    if unknown:
        raise RestoreError("Bu yedek daha yeni bir Ankamon'dan. Önce bu Ankamon'u güncelleyin.")
    databases.count_check("ankamon_geri", (point.manifest.get("veritabani") or {}).get("satirlar") or {})
    databases.load_side(point.path("grafana"), "grafana_geri", owner="grafana", cancel=p.check_cancel)
    skipped = datadirs.extract(point.path("files"), cancel=p.check_cancel) if point.has("files") else 0
    keys = _other_server_keys(point, req)
    result = databases.neutralise("ankamon_geri", str(req.get("kim") or ""), str(req.get("ip") or ""), point.stamp)
    bad, total = databases.secrets_readable("ankamon_geri", keys["cred.key"].decode().strip() if keys else ssh_trust.cred_key())
    result |= {"okunamayan_parola": bad, "parola": total, "atlanan_dosya": skipped, "yeni_sunucu": _foreign(point), "anahtar": bool(keys),
               "eksik_eklenti": point.missing_extensions(), "saklama": _retention_note(point)}
    p.data["dizinler"] = datadirs.units()
    p.check_cancel()
    p.step("hazirla", "tamam")

    states = services.programs()
    p.data["programlar"] = [n for n in services.service_order(states) if n not in KEEP_RUNNING] + [n for n in FIRST if states.get(n) == "RUNNING"]
    p.data["anahtar"] = bool(keys)
    p.step("yerlestir")
    p.phase("takas", "Bilgisayarı kapatmayın.")
    _stop(p.data["programlar"])
    databases.swap_in(list(databases.SWAPPED))
    datadirs.swap_in(p.data["dizinler"])
    if keys:
        _install_keys(keys)
    elif _foreign(point) and point.key_copy() and lockbox.state() != "var":
        shutil.copyfile(point.key_copy(), ssh_key_jobs.RECOVERY)   # parola sonra girilebilsin (Cihaz güveni ▸ Geri yükle)
    p.step("yerlestir", "tamam")

    p.step("ac")
    p.phase("acilis")
    open_up(p.data["programlar"])
    p.step("ac", "tamam")
    p.phase("bitti", f"{stamp_text(point.stamp)} tarihli yedeğe dönüldü.", **result)
    _afterwards(str(req.get("kurtarma_parolasi") or "") if keys else "")


def _foreign(point: points.Point) -> bool:
    """Yedek başka bir Ankamon kurulumundan mı (giriş anahtarının izi farklı)."""
    mark = point.manifest.get("anahtar_izi")
    return point.source == "acilan" and mark != points.helper().anahtar_izi()


def _other_server_keys(point: points.Point, req: dict) -> dict[str, bytes] | None:
    """Başka sunucunun yedeğinde cihazlara giriş anahtarı da yerine konur; aynı sunucuda şimdiki anahtar kalır (cihazlar onu tanıyor)."""
    if not _foreign(point):
        return None
    path = point.key_copy() or f"{datadirs.NEW}/ssh-recovery/ankamon-ssh.enc"
    if not os.path.exists(path):
        return None
    for phrase in filter(None, (str(req.get("kurtarma_parolasi") or ""), lockbox.phrase())):
        with open(path, "rb") as f:
            data = f.read()
        try:
            opened = ssh_key_jobs._openssl(["-d"], data, phrase)
            with tarfile.open(fileobj=io.BytesIO(opened)) as tar:
                return {name: tar.extractfile(name).read() for name in ssh_key_jobs._FILES}
        except (RuntimeError, tarfile.TarError, KeyError):
            continue
    return None


def _install_keys(keys: dict[str, bytes]) -> None:
    os.makedirs(OLD_SSH, 0o700, exist_ok=True)
    for name in keys:
        src = f"{ssh_trust.SSH_DIR}/{name}"
        if os.path.exists(src) and not os.path.exists(f"{OLD_SSH}/{name}"):
            shutil.copy2(src, f"{OLD_SSH}/{name}")
    _write_keys(keys)


def _write_keys(keys: dict[str, bytes]) -> None:
    for name, content in keys.items():
        path = f"{ssh_trust.SSH_DIR}/{name}"
        with os.fdopen(os.open(path + ".tmp", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as f:
            f.write(content)
            f.flush()
            os.fsync(f.fileno())
        os.replace(path + ".tmp", path)
    ssh_trust.ensure_keys()


def _restore_keys() -> None:
    if os.path.isdir(OLD_SSH):
        keys = {}
        for name in os.listdir(OLD_SSH):
            with open(f"{OLD_SSH}/{name}", "rb") as f:
                keys[name] = f.read()
        _write_keys(keys)


def _retention_note(point: points.Point) -> list[str]:
    """Eski sunucuda saklama süresi uzatılmışsa buradaki kısa süre eski veriyi siler: kullanıcı bilsin."""
    labels = {"LOG_DAYS": "loglar", "METRICS_RAW_DAYS": "ölçümler (ham)", "METRICS_5M_DAYS": "ölçümler (5 dakikalık)", "METRICS_1H_DAYS": "ölçümler (saatlik)"}
    out = []
    for key, text in labels.items():
        old, new = str((point.manifest.get("saklama_gun") or {}).get(key) or ""), os.environ.get(key, "")
        if old.isdigit() and new.isdigit() and int(old) > int(new):
            out.append(f"{text}: yedekte {old} gün, burada {new} gün")
    return out


def _afterwards(phrase: str) -> None:
    """Artık geri alma yok: önceki veritabanı ve dizinler silinir (hepsi «Geri dönmeden önce» noktasında duruyor)."""
    databases.drop_previous()
    databases.drop_side()
    datadirs.clean()
    if phrase and not lockbox.phrase():   # yeni bilgisayar: eski Ankamon'un kurtarma parolası geçerli kalır, eski kopyalar da onunla açılır
        lockbox.set_phrase(phrase)
    elif phrase:
        ssh_key_jobs.recovery_save(lockbox.phrase())   # giriş anahtarı değişti; kurtarma kopyası bu Ankamon'un parolasıyla yenilenir
    subprocess.run([*services.SUPERVISORCTL, "signal", "HUP", "nginx"], capture_output=True, timeout=30)   # geri gelen sertifika
    from . import overview
    overview.write()


# ------------------------------------------------------------------ servisler

def _stop(programs: list[str]) -> None:
    subprocess.run([*services.SUPERVISORCTL, "stop", *programs], capture_output=True, text=True, timeout=1800)
    left = [n for n, s in services.programs().items() if n in programs and s in ("RUNNING", "STARTING", "STOPPING")]
    if left:
        raise RestoreError(f"Bazı hizmetler durdurulamadı: {', '.join(left)}")


def open_up(programs: list[str]) -> None:
    """dbinit'i yeniden çalıştırır (roller, göçler), servisleri açar ve arayüzün yanıt vermesini bekler."""
    if os.path.exists(DB_READY):
        os.remove(DB_READY)
    subprocess.run([*services.SUPERVISORCTL, "start", "dbinit"], capture_output=True, timeout=120)
    deadline = time.monotonic() + DBINIT_LIMIT
    while not os.path.exists(DB_READY):
        if services.programs().get("dbinit") in ("EXITED", "FATAL", "STOPPED") and not os.path.exists(DB_READY):
            raise RestoreError("Yedekteki veritabanı bu sürümle açılamadı (göç hatası).")
        if time.monotonic() > deadline:
            raise RestoreError("Veritabanı zamanında açılmadı.")
        time.sleep(1)
    subprocess.run([*services.SUPERVISORCTL, "start", *FIRST], capture_output=True, timeout=300)
    _health()
    rest = [n for n in programs if n not in FIRST]
    if rest:
        subprocess.run([*services.SUPERVISORCTL, "start", *rest], capture_output=True, timeout=900)


def _health() -> None:
    url = f"http://127.0.0.1:{os.environ.get('HTTP_PORT') or 80}/api/health"
    deadline = time.monotonic() + HEALTH_LIMIT
    last = ""
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=10) as r:  # noqa: S310 — sabit yerel adres
                if r.status == 200:
                    return
        except (urllib.error.URLError, OSError) as e:
            last = str(e)
        time.sleep(1)
    raise RestoreError(f"Ankamon yedekteki veriyle yanıt vermedi ({last or 'zaman aşımı'}).")


# ------------------------------------------------------------------ geri alma

def roll_back(p: Progress, reason: str) -> None:
    """Çalışan konteynerde geri alma: servisler durdurulur, adlar ve dizinler geri konur, Ankamon eski veriyle açılır."""
    p.data["ileti"] = "Önceki duruma dönülüyor…"
    p.save()
    programs = p.data["programlar"]
    try:
        subprocess.run([*services.SUPERVISORCTL, "stop", *programs, "dbinit"], capture_output=True, timeout=1800)
        _undo(p)
        if programs:
            open_up(programs)
        elif not os.path.exists(DB_READY):
            open_up([])
    except Exception as e:  # noqa: BLE001
        log.exception("geri alma başarısız")
        p.phase("geri-alinamadi", f"{reason} · Geri alma: {e}")
        return
    p.phase("geri-alindi", reason)
    datadirs.clean()


def _undo(p: Progress) -> None:
    databases.swap_back()
    datadirs.swap_back(p.data.get("dizinler") or [])
    if p.data.get("anahtar"):
        _restore_keys()


def recover_boot() -> None:
    """dbinit çağırır (PostgreSQL açık, öteki servisler henüz db-ready bekliyor). Motor bu konteynerde sürüyorsa dokunmaz."""
    data = journal()
    if not active(data) or engine_alive(data):
        return
    p = Progress(data)
    why = "Elektrik kesildiği ya da Ankamon yeniden başladığı için yarıda kaldı."
    if data["evre"] == "hazirlik":
        _abandon(p, "hata", why + " Hiçbir şey değişmedi.")
        return
    if data["kapsam"] != "hepsi":
        from . import extdata
        if extdata.committed(data["id"]):
            p.phase("bitti", data["ileti"])
            datadirs.clean()
            return
    _undo(p)
    p.phase("geri-alindi", why)
    datadirs.clean()


def recover_live() -> None:
    """restore-ops çağırır: motor süreci öldüyse (bellek yetmedi vb.) ve konteyner hâlâ aynıysa."""
    data = journal()
    from . import container_id
    if not active(data) or engine_alive(data) or (data.get("motor") or {}).get("konteyner") != container_id():
        return
    p = Progress(data)
    if data["evre"] == "hazirlik":
        _abandon(p, "hata", "Geri dönüş programı durdu. Hiçbir şey değişmedi.")
    else:
        roll_back(p, "Geri dönüş programı yarıda durdu.")
