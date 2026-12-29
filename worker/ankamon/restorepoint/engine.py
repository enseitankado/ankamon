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

import psycopg

from .. import ssh_trust
from ..executor import ssh_key_jobs
from ..shutdown import services
from . import (APP, BACKUP_LOCK, DB_READY, ROOT, WORK, Cancelled, RestoreError, databases, datadirs, extensions, lockbox, points, size_text, stamp_text,
               try_lock)
from .status import Progress, active, engine_alive, journal, unresolved

log = logging.getLogger("ankamon.restorepoint")

KEEP_RUNNING = {"postgres", "nginx", "restore-ops", "shutdown-ops", "dbinit"}
FIRST = ["php-fpm"]
DBINIT_LIMIT = 3600   # yavaş diskte göçler ve TimescaleDB yükseltmesi
HEALTH_LIMIT = 240
OLD_SSH = WORK + "/onceki-ssh"
ENGINE_LOCK = "/run/ankamon/geri-donus.lock"
UNEXPECTED = "Beklenmeyen bir hata oldu."
KEEP_DAYS = 7   # yedeklenemeden değiştirilen eski veriler (bozuk veritabanı) bu kadar gün saklanır
PG_WAIT = 600   # geri alma, çökmüş PostgreSQL'in kendini toparlamasını bu kadar bekler (sn)
_claim = None


def claim() -> None:
    """Aynı anda tek geri dönüş: kilit bu süreç bitene dek tutulur (istek denetlenirken alınır; iki istek birlikte geçemesin)."""
    global _claim
    _claim = _claim or try_lock(ENGINE_LOCK)
    if _claim is None or active():
        raise RestoreError("Bir geri dönüş zaten sürüyor.")
    if unresolved(journal()):   # yenisi başlasa önceki veritabanını silerdi
        raise RestoreError("Önceki geri dönüş yarım kaldı. Bilgisayarı yeniden başlatın; açılırken önceki duruma dönülür.")


def start(req: dict) -> None:
    """Geri dönüşü baştan sona yürütür; her sonuç günlüğe yazılır, çağırana hata fırlatmaz. Önce claim() çağrılmış olmalı."""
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
        if not active(p.data):   # sonuç yazılmıştı: önceki veriler silinmiş olabilir, geri alma ASLA başlamaz
            return
        reason, detail = (str(e), e.detail) if isinstance(e, RestoreError) else (UNEXPECTED, f"{type(e).__name__}: {e}")
        if p.data["evre"] == "hazirlik":
            _abandon(p, "hata", reason, detail)
        else:
            roll_back(p, reason, detail)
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


def _abandon(p: Progress, phase: str, message: str, detail: str = "") -> None:
    """Canlıya dokunulmamıştı: yalnız yan veritabanları ve yan dizin silinir."""
    try:
        databases.drop_side()
    except Exception:  # noqa: BLE001
        log.exception("yan veritabanı silinemedi")
    datadirs.clean()
    p.phase(phase, message, detail)


# ------------------------------------------------------------------ ortak adımlar

def check(p: Progress, point: points.Point, factor: float) -> None:
    p.step("denetle")
    unknown = point.unknown_migrations()
    if unknown:
        version = ((point.manifest.get("surumler") or {}).get("ankamon") or {}).get("version") or "bilinmeyen sürüm"
        raise RestoreError(f"Bu yedek daha yeni bir Ankamon'dan ({version}). Önce bu Ankamon'u güncelleyin.")
    point.verify(p.check_cancel)
    databases.check_timescale(point.dump)
    # Yeni bilgisayarda şimdiki veritabanı küçük, gelen büyük olabilir. Tek eklentide log ve ölçümler yüklenmez; şimdiki boyut ölçü alınır.
    size = max(databases.size(), int((point.manifest.get("veritabani") or {}).get("boyut") or 0) if p.data["kapsam"] == "hepsi" else 0)
    need = int(size * factor + sum(os.path.getsize(point.path(x)) * 3 for x in ("files",) if point.has(x)) + 200e6)
    free = shutil.disk_usage(ROOT).free
    if free < need:
        raise RestoreError(f"Geri dönmek için {size_text(need)} boş yer gerekiyor, {size_text(free)} var. Hiçbir şey değişmedi.")
    p.step("denetle", "tamam")


def safety_point(p: Progress, required: bool = True) -> None:
    """Geri dönmeden önceki durum; 7 gün budanmaz. Yedek kilidi bizde olduğundan backup.sh ayrı kilit almaz. required=False: diski bozulan
    sunucuda şu anki durum hiç yedeklenemeyebilir; kullanıcı bunu ayrıca onayladıysa sürer, önceki veriler silinmeyip saklanır (KEEP_DAYS)."""
    p.step("guvenlik")
    databases_env = databases._env()
    r = subprocess.run(["sh", APP + "/backup/backup.sh", "nokta", "geri-donus"], env={**databases_env, "BACKUP_DIR": points.BACKUPS},
                       capture_output=True, text=True, errors="replace")
    if r.returncode:
        reason = (r.stderr.strip().splitlines() or r.stdout.strip().splitlines() or ["bilinmeyen hata"])[-1]
        if required:
            p.data["sonuc"]["yedeksiz_olur"] = p.data["kapsam"] == "hepsi"   # onay penceresinde «yine de dön» kutusu açılır
            raise RestoreError("Şu anki durum yedeklenemedi, bu yüzden durduruldu.", detail=reason)
        log.warning("şu anki durum yedeklenemedi, kullanıcının onayıyla sürüyor: %s", reason)
        p.data["sakla"] = p.data["sonuc"]["yedeksiz"] = True
    p.check_cancel()
    p.step("guvenlik", "tamam")


# ------------------------------------------------------------------ her şey

def _run_all(p: Progress, point: points.Point, req: dict) -> None:
    if point.source == "ara":
        raise RestoreError("Bu yedekte loglar, ölçümler ve dosyalar yok; yalnız bir eklentinin verisi için kullanılabilir.")
    check(p, point, 2.2)
    safety_point(p, required=req.get("yedeksiz") is not True)

    p.step("hazirla")
    datadirs.clean()
    databases.drop_previous(strict=True)   # önceki işten kalmışsa geri alma onu bu işinki sanırdı
    os.makedirs(WORK, 0o700)
    databases.load_side(point.dump, "ankamon_geri", cancel=p.check_cancel)
    unknown = point.unknown_migrations(databases.migrations("ankamon_geri"))   # bildirim değil, veritabanının kendisi
    if unknown:
        raise RestoreError("Bu yedek daha yeni bir Ankamon'dan. Önce bu Ankamon'u güncelleyin.")
    databases.count_check("ankamon_geri", (point.manifest.get("veritabani") or {}).get("satirlar") or {})
    databases.load_side(point.path("grafana"), "grafana_geri", owner="grafana", cancel=p.check_cancel)
    skipped = datadirs.extract(point.path("files"), cancel=p.check_cancel) if point.has("files") else 0
    keys = _other_server_keys(point, req)
    result = databases.neutralise("ankamon_geri", str(req.get("kim") or ""), str(req.get("ip") or ""), point.stamp, not _foreign(point), damaged=p.data["sakla"])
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
    p.data["takas"] = True
    p.save()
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
    _afterwards(p, str(req.get("kurtarma_parolasi") or "") if keys else "")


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


def _afterwards(p: Progress, phrase: str) -> None:
    """Dönüş bitti, geri alma yok. Adımlar birbirinden bağımsızdır: birinin hatası günlüğe yazılır, sonucu ve ötekileri bozmaz."""
    from . import overview

    def phrase_kept() -> None:
        if phrase and not lockbox.phrase():   # yeni bilgisayar: eski Ankamon'un kurtarma parolası geçerli kalır, eski kopyalar da onunla açılır
            lockbox.set_phrase(phrase, chosen=False)
        elif phrase:
            ssh_key_jobs.recovery_save(lockbox.phrase())   # giriş anahtarı değişti; kurtarma kopyası bu Ankamon'un parolasıyla yenilenir

    for work in (phrase_kept,
                 lambda: subprocess.run([*services.SUPERVISORCTL, "signal", "HUP", "nginx"], capture_output=True, timeout=30),   # geri gelen sertifika
                 lambda: _put_away(p), overview.write):
        try:
            work()
        except Exception:  # noqa: BLE001
            log.exception("geri dönüş bitti, sonraki işlerden biri yapılamadı")


def _put_away(p: Progress) -> None:
    """Önceki veritabanı ve dizinler silinir (hepsi «Geri dönmeden önce» noktasında duruyor); nokta alınamadıysa ayrı adla saklanır. Yinelenebilir."""
    if p.data.get("sakla"):
        databases.keep_previous()
        datadirs.keep_old()
        p.data["sakla"] = False
        p.save()
    databases.drop_previous()
    databases.drop_side()
    datadirs.clean()


def sweep() -> None:
    """Biten işin artıkları: «bitti» yazıldıktan sonra, temizlenmeden elektrik kesilmiş olabilir. Saklanan eski verilerin süresi de burada dolar."""
    data = journal()
    kept = datadirs.kept_since()
    old = kept is not None and time.time() - kept > KEEP_DAYS * 86400
    if active(data) or unresolved(data) or not (old or os.path.isdir(WORK) or databases.leftovers()):
        return
    lock = try_lock(ENGINE_LOCK)
    if lock is None:
        return
    try:
        p = Progress(journal())
        if active(p.data) or unresolved(p.data):
            return
        _put_away(p)
        if old:
            databases.drop_kept()
            datadirs.drop_kept()
    finally:
        lock.close()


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

def roll_back(p: Progress, reason: str, detail: str = "") -> None:
    """Çalışan konteynerde geri alma: servisler durdurulur, adlar ve dizinler geri konur, Ankamon eski veriyle açılır."""
    p.data["ileti"] = "Önceki duruma dönülüyor…"
    p.save()
    programs = p.data["programlar"]
    try:
        _wait_postgres()
        if _already_done(p):
            subprocess.run([*services.SUPERVISORCTL, "start", *programs], capture_output=True, timeout=600)
            return
        subprocess.run([*services.SUPERVISORCTL, "stop", *programs, "dbinit"], capture_output=True, timeout=1800)
        _undo(p)
        if programs:
            open_up(programs)
        elif not os.path.exists(DB_READY):
            open_up([])
    except Exception as e:  # noqa: BLE001
        log.exception("geri alma başarısız")
        p.phase("geri-alinamadi", reason, f"{detail} · Geri alma: {e}".removeprefix(" · "))
        return
    p.phase("geri-alindi", reason, detail)
    datadirs.clean()


def _wait_postgres() -> None:
    """Açılış sırasında çöken PostgreSQL kendini toparlayana dek bekler; hemen denemek geri almayı boşa düşürüyordu."""
    deadline = time.monotonic() + PG_WAIT
    while True:
        try:
            databases.names()
            return
        except psycopg.Error:
            if time.monotonic() > deadline:
                raise
            time.sleep(2)


def _already_done(p: Progress) -> bool:
    """Tek eklentide kayıtlar tek işlemde yazılır. İşlem tamamlandıysa dönüş bitmiştir; dosyalar geri alınırsa kayıtlarla uyuşmazdı."""
    from . import extdata
    if p.data["kapsam"] == "hepsi" or not extdata.committed(p.data["id"]):
        return False
    p.phase("bitti", f"{p.data['baslik']} verisi {stamp_text(p.data['damga'])} tarihli yedekten geri getirildi.")
    try:
        _put_away(p)
    except Exception:  # noqa: BLE001 — sweep() yeniden dener
        log.exception("yan veritabanı silinemedi")
    return True


def _undo(p: Progress) -> None:
    if p.data.get("takas"):
        databases.swap_back()
    else:   # adlar hiç değişmedi: duran <ad>_onceki bu işin değildir
        databases.drop_side()
    datadirs.swap_back(p.data.get("dizinler") or [])
    if p.data.get("anahtar"):
        _restore_keys()


def recover_boot() -> None:
    """dbinit çağırır (PostgreSQL açık, öteki servisler henüz db-ready bekliyor). Motor bu konteynerde sürüyorsa dokunmaz."""
    data = journal()
    if not active(data) and not unresolved(data):
        try:
            sweep()
        except Exception:  # noqa: BLE001 — artık temizliği açılışı durdurmaz
            log.exception("önceki geri dönüşün artıkları silinemedi")
        return
    if engine_alive(data):
        return
    p = Progress(data)
    why = "Elektrik kesildiği ya da Ankamon yeniden başladığı için yarıda kaldı."
    if data["evre"] == "hazirlik":
        _abandon(p, "hata", why + " Hiçbir şey değişmedi.")
        return
    if _already_done(p):
        return
    _undo(p)
    p.phase("geri-alindi", why if active(data) else data["ileti"])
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
