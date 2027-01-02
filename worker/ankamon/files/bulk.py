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

"""Toplu dosya dağıtma ve toplama (sağ menü → Dosyalar ▸ Dosyaları dağıt / Dosyaları topla).

Dağıtma: tarayıcıdan yüklenen dosyalar/dizinler (STAGE/u-<jeton>/files) bir kez tar arşivine paketlenir,
her cihaza tek SSH bağlantısıyla bir kez gönderilir; cihaz arşivi geçici dosyaya alıp seçilen her hedef
dizine (kullanıcının Masaüstü'sü vb.) açar ve kopyalananları o kullanıcıya verir.

Toplama: her cihazda seçilen kullanıcıların konum dizinindeki öğeler (isteğe bağlı ad deseniyle süzülür)
`tar -c` ile akıtılır, burada STAGE/c-<iş>/data/<cihaz>/<kullanıcı>/ altına açılır (tarfile "data"
süzgeciyle — yol dışına çıkan/aygıt girdileri reddedilir). "Taşı" seçiliyse yalnız buraya sağ salim
alınan öğeler cihazdan silinir. Tarayıcıya teslim: ZIP ya da tar.gz akışı (diske ikinci kopya yazılmaz)
veya tek tek dosya (tarayıcının "klasöre kaydet" kipi).

Paralellik: cihaz başına bir iş; aynı anda yürüyen iş sayısı her boşalan yuvada konteynerin işlemci
kotasına, yüküne (loadavg) ve kullanılabilir belleğine göre yeniden hesaplanır (bkz. parallel_limit).
İşler bellekte tutulur (servis yeniden başlarsa durum kaybolur; ara dosyalar açılışta temizlenir).
"""

from __future__ import annotations

import concurrent.futures
import fnmatch
import itertools
import json
import logging
import os
import posixpath
import queue
import re
import secrets
import shutil
import subprocess
import tarfile
import threading
import time
import unicodedata
import zipfile

from .. import ext
from .remote import RemoteError, check_name, check_path, is_win, ssh_command, win_ssh_command
from .winput import WinPut, put_bytes

log = logging.getLogger("ankamon.files.bulk")

STAGE = os.environ.get("FILES_BULK_DIR", "/data/files/bulk")
TTL = int(os.environ.get("FILES_BULK_TTL", "7200"))   # biten işin/yüklemenin ara dosyaları bu kadar saniye tutulur
MAX_PARALLEL = int(os.environ.get("FILES_BULK_MAX_PARALLEL", "16"))
DISK_RESERVE = 1 << 30   # toplamada diskte en az bu kadar boş yer bırakılır
TREE_MAX = 3000          # önizleme ağacında hedef (kullanıcı) başına en çok bu kadar dosya
CHUNK = 256 * 1024
KEEP = 20

LOCATIONS = {"desktop": "Masaüstü", "documents": "Belgeler", "downloads": "İndirilenler", "home": "Ev dizini"}

_POOL = concurrent.futures.ThreadPoolExecutor(max_workers=MAX_PARALLEL + 4, thread_name_prefix="bulk")
_ids = itertools.count(1)
jobs: dict[int, dict] = {}
uploads: dict[str, dict] = {}
_reserved = 0
_lock = threading.Lock()


# ---------------------------------------------------------------- kaynak durumuna göre paralellik

def _cpu_quota() -> float:
    try:
        quota, period = open("/sys/fs/cgroup/cpu.max").read().split()
        if quota != "max":
            return max(1.0, int(quota) / int(period))
    except (OSError, ValueError):
        pass
    return float(os.cpu_count() or 1)


def _mem_available() -> int:
    avail = 0
    try:
        for line in open("/proc/meminfo"):
            if line.startswith("MemAvailable:"):
                avail = int(line.split()[1]) * 1024
                break
    except OSError:
        return 512 << 20
    try:  # konteynere bellek sınırı verilmişse onun kalanı da hesaba katılır
        limit = open("/sys/fs/cgroup/memory.max").read().strip()
        if limit != "max":
            used = int(open("/sys/fs/cgroup/memory.current").read())
            avail = min(avail, int(limit) - used)
    except (OSError, ValueError):
        pass
    return avail


def parallel_limit() -> int:
    """Aynı anda yürütülecek cihaz işi sayısı: işlemci başına 3 (iş çoğunlukla ağ beklemesi), her iş
    için ~48 MB bellek payı (ssh + sshpass + tar tamponları), 256 MB güvenlik payı; yük işlemci
    sayısını aşmışsa oranla azaltılır. En az 1, en çok MAX_PARALLEL."""
    cpus = _cpu_quota()
    by_mem = (_mem_available() - (256 << 20)) // (48 << 20)
    limit = min(MAX_PARALLEL, int(cpus * 3), int(by_mem))
    try:
        load = os.getloadavg()[0]
        if load > cpus:
            limit = int(limit * cpus / load)
    except OSError:
        pass
    return max(1, limit)


# ---------------------------------------------------------------- cihaz betikleri

# Kullanıcılar: insan hesapları (uid 1000–59999, ev dizini var, kabuğu nologin değil). XDG dizinleri
# kullanıcının user-dirs.dirs dosyasından; yoksa Türkçe/İngilizce varsayılan. Son sütun: seat0'da oturumu
# açık mı (greeter "lightdm" sayılmaz; kilitli oturum da açık sayılır).
_USERS = r"""
xdg() {
  v=""
  [ -f "$h/.config/user-dirs.dirs" ] && v=$(sed -n "s/^XDG_$1_DIR=\"\(.*\)\"\$/\1/p" "$h/.config/user-dirs.dirs" | head -n 1)
  case "$v" in
    '$HOME'/*) v="$h/${v#\$HOME/}" ;;
    /*) ;;
    *) v="" ;;
  esac
  if [ -z "$v" ]; then
    v="$h/$2"; [ -d "$v" ] || { [ -d "$h/$3" ] && v="$h/$3"; }
  fi
  printf '%s' "$v"
}
logged=" $(loginctl list-sessions --no-legend 2>/dev/null | awk '$4 == "seat0" && $3 != "lightdm" {printf "%s ", $3}')"
getent passwd | while IFS=: read -r u x uid gid g h s; do
  [ "$uid" -ge 1000 ] 2>/dev/null && [ "$uid" -lt 60000 ] && [ -d "$h" ] || continue
  case "$s" in */nologin|*/false) continue ;; esac
  case "$logged" in *" $u "*) l=1 ;; *) l=0 ;; esac
  printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$u" "$h" "$(xdg DESKTOP Masaüstü Desktop)" "$(xdg DOCUMENTS Belgeler Documents)" "$(xdg DOWNLOAD İndirilenler Downloads)" "$l"
done
"""

# Dağıtma: arşiv bir kez geçici dosyaya alınır — sunucudan stdin ile ya da (köprü kipi, $3 = kaynak cihaz)
# o cihazdan SFTP ile (cihazlardaki curl; Samba paylaşımı denendi ama curl yalnız SMBv1 konuşuyor, cihazlar
# SMB2+ istiyor) — sonra her "sahip dizin" çiftine açılır. Sahip verilmişse (kullanıcı hedefi) dizin yoksa
# oluşturulup ona verilir; açılan öğeler hedef dizinin sahibine (root'a ait dizin bir kullanıcının ev
# dizini ağacındaysa o kullanıcıya) geçer ve sahibine tam erişim (u+rwX) verilir. Her hedef için tek satır
# sonuç (OK/ERR), ilerleme için "P\t<bayt>" satırları yazar. $2 verilmişse arşiv sonunda oraya taşınır
# (köprü kaynağı olarak saklanır; sunucu iş bitince siler).
_DISTRIBUTE = r"""
k=$1; keep=$2; src=$3; size=$4; tag=$5; shift 5
t=$(mktemp "/var/tmp/ankamon-dagit-$tag-XXXXXX") || exit 3
trap 'rm -f "$t"' EXIT
if [ -n "$src" ]; then
  # Köprü: arşiv kaynak cihazdan SFTP ile çekilir (kimlik stdin'den, ps'te görünmez); ilerleme saniyede bir.
  n=$(mktemp) && chmod 600 "$n" && cat > "$n"
  curl -sS -k --netrc-file "$n" -o "$t" "sftp://$src$keep" 2>"$t.err" &
  cp=$!
  while kill -0 "$cp" 2>/dev/null; do printf 'P\t%s\n' "$(stat -c %s "$t" 2>/dev/null || echo 0)"; sleep 1; done
  wait "$cp"; rc=$?
  rm -f "$n"
  [ "$rc" -eq 0 ] || { echo "Köprü cihazdan alınamadı: $(tail -n 1 "$t.err")" >&2; rm -f "$t.err"; exit 5; }
  rm -f "$t.err"
else
  cat > "$t" || { echo "Arşiv alınamadı (cihazda /var/tmp dolu olabilir)." >&2; exit 3; }
fi
# Eksik arşiv (iptal/bağlantı kopması) hiç açılmaz: yarım dosyalar hedefe yayılmasın.
[ "$(stat -c %s "$t")" = "$size" ] || { echo "Arşiv eksik geldi (aktarım yarıda kesildi)." >&2; exit 6; }
printf 'P\t%s\n' "$(stat -c %s "$t")"
names=$(tar -tf "$t" | sed 's,/.*,,' | sort -u)
# Hedef dizinin sahibi; dizin root'unsa ama bir kullanıcının ev dizini ağacındaysa o kullanıcı (ör.
# /home/ogretmen altındaki root'a ait bir klasör) — kopyalananlar her durumda o kullanıcının olur.
owner_of() {
  o=$(stat -c '%u:%g' "$1")
  if [ "$o" = "0:0" ]; then
    u=$(getent passwd | awk -F: -v d="$1" '$3 >= 1000 && $3 < 60000 && $6 != "/" && (d == $6 || index(d, $6 "/") == 1) { print $3 ":" $4; exit }')
    [ -n "$u" ] && o=$u
  fi
  printf '%s' "$o"
}
while [ $# -ge 2 ]; do
  o=$1; d=$2; shift 2
  if [ ! -d "$d" ]; then
    if [ -n "$o" ]; then
      e=$(mkdir -p -- "$d" 2>&1 && chown -- "$o:" "$d" 2>&1) || { printf 'ERR\t%s\t%s\n' "$d" "$e"; continue; }
    else
      e=$(mkdir -p -- "$d" 2>&1) || { printf 'ERR\t%s\t%s\n' "$d" "$e"; continue; }
    fi
  fi
  # Bu işin YENİ oluşturacağı üst düzey öğeler (önceden yoksa): iptalde "kopyalananları sil" yalnız bunları
  # siler — kullanıcının önceden var olan aynı adlı dosyalarına dokunulmaz.
  printf '%s\n' "$names" | while IFS= read -r n; do
    [ -n "$n" ] && [ ! -e "$d/$n" ] && [ ! -L "$d/$n" ] && printf 'NEW\t%s\t%s\n' "$d" "$n"
  done
  if [ "$k" = skip ]; then
    e=$(tar -xf "$t" -C "$d" --no-same-owner --skip-old-files 2>&1)
  else
    e=$(tar -xf "$t" -C "$d" --no-same-owner --overwrite 2>&1)
  fi
  [ $? -eq 0 ] || { printf 'ERR\t%s\t%s\n' "$d" "$(printf '%s' "$e" | tail -n 1)"; continue; }
  own=$(owner_of "$d")
  printf '%s\n' "$names" | while IFS= read -r n; do
    [ -n "$n" ] || continue
    # Kullanıcı kendi dosyalarında tam yetkili: okuma/yazma, klasörlerde girme (u+rwX).
    [ "$own" != "0:0" ] && chown -R -- "$own" "$d/$n"
    chmod -R u+rwX -- "$d/$n"
  done
  printf 'OK\t%s\n' "$d"
done
# Köprü kipinde arşiv iş bitene dek saklanır: başka cihazlar buradan çeker (sunucu sonunda siler).
if [ -n "$keep" ]; then mv -f "$t" "$keep" && chmod 600 "$keep"; fi
"""

# Toplama 1: verilen dizinlerdeki öğeler ve boyutları ("D\t<dizin>" başlığı, ardından "<bayt>\t./<yol>" —
# hepsi NUL ile ayrılmış). Olmayan dizin "M\t<dizin>". $1=1: alt klasörlere inilir, yalnız dosyalar
# (yol dizine göre göreli, klasör yapısı korunur); 0: yalnız üst düzey girdiler (klasörler bütün, du ile).
# $2=1: gizli (nokta ile başlayan) klasörlere hiç inilmez (ör. ev dizinindeki .cache).
_LIST = r"""
deep=$1; hid=$2; shift 2
for d; do
  if [ ! -d "$d" ]; then printf 'M\t%s\0' "$d"; continue; fi
  printf 'D\t%s\0' "$d"
  if [ "$deep" = 1 ] && [ "$hid" = 1 ]; then
    find "$d" -mindepth 1 -name '.*' -prune -o -type f -printf '%s\t./%P\0'
  elif [ "$deep" = 1 ]; then
    find "$d" -mindepth 1 -type f -printf '%s\t./%P\0'
  else
    (cd -- "$d" && find . -mindepth 1 -maxdepth 1 -print0 | xargs -0r du -0sb --)
  fi
done
exit 0
"""

# Toplama 2: stdin'deki NUL ayrılmış (köke göre) yolların arşivi.
_PACK = 'exec tar -cf - -C / --null -T -'

# Taşıma: alınan öğeleri sil (stdin NUL ayrılmış mutlak yollar).
_REMOVE = 'xargs -0r rm -rf --'


# ---------------------------------------------------------------- yardımcılar

def _ssh(access: dict, script: str, *args: str, data: bytes | None = None, timeout: float = 120) -> bytes:
    cmd, env = ssh_command(access, script, *args)
    try:
        proc = subprocess.run(cmd, input=data, stdin=None if data is not None else subprocess.DEVNULL,
                              capture_output=True, env=env, timeout=timeout)
    except subprocess.TimeoutExpired:
        raise RemoteError(f"Zaman aşımı ({int(timeout)} sn).")
    if proc.returncode != 0:
        raise _ssh_error(proc.returncode, proc.stderr.decode("utf-8", "replace"))
    return proc.stdout


def _win_ssh(access: dict, op: str, env: dict | None = None, timeout: float = 120) -> bytes:
    """Windows cihazda ext/<ad>/session/files_<op>.ps1 (sanal yollar — bkz. remote.py Windows bölümü); _ssh'in eşi."""
    cmd, senv = win_ssh_command(access, op, env)
    try:
        proc = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, env=senv, timeout=timeout)
    except subprocess.TimeoutExpired:
        raise RemoteError(f"Zaman aşımı ({int(timeout)} sn).")
    if proc.returncode != 0:
        raise _ssh_error(proc.returncode, _win_err(proc.stderr))
    return proc.stdout


def _win_err(err: bytes) -> str:
    from ..executor.session_family import error_text
    return error_text(err.decode("utf-8-sig", "replace"))


def _ssh_error(rc: int, err: str) -> RemoteError:
    if rc == 5:
        return RemoteError("Uzaktan yönetim bağlantısında parola reddedildi.")
    if rc == 255:
        return RemoteError("Cihaza uzaktan yönetim bağlantısıyla ulaşılamadı.")
    lines = [line for line in err.strip().splitlines() if line.strip()]
    return RemoteError(lines[-1][:300] if lines else f"İşlem başarısız (çıkış {rc}).")


def device_users(access: dict) -> list[dict]:
    out = (_win_ssh(access, "users", timeout=60) if is_win(access) else _ssh(access, _USERS, timeout=40)).decode("utf-8-sig", "replace")
    users = []
    for line in out.splitlines():
        parts = line.split("\t")
        if len(parts) == 6:
            users.append({"name": parts[0], "home": parts[1], "desktop": parts[2], "documents": parts[3],
                          "downloads": parts[4], "logged": parts[5] == "1"})
    return users


def check_rel(path: str) -> str:
    """Göreli alt yol (ör. "Masaüstü/Ödevler" ya da yüklenen dosyanın "klasör/dosya.pdf" yolu)."""
    if not isinstance(path, str):
        raise RemoteError("Geçersiz yol.")
    parts = [p for p in path.replace("\\", "/").split("/") if p]
    if not parts or len(path) > 4000 or any("\n" in p for p in parts):
        raise RemoteError("Geçersiz yol.")
    return "/".join(check_name(p) for p in parts)


def _rules(family: str | None, disabled=frozenset()):
    """Ailenin dosya kuralları (eklentinin worker/files_family.py dosyası, FAMILY değeriyle bulunur): yol(metin) ve adlar(yollar).
    Yoksa None: yol ve adlar olduğu gibi kullanılır."""
    for name, mod in ext.modules("files_family.py"):
        if getattr(mod, "FAMILY", None) == (family or "linux") and name not in disabled:
            return mod
    return None


def _family_path(family: str, text: str) -> str:
    rules = _rules(family)
    try:
        return check_path(rules.yol(text) if rules else text.strip())
    except ValueError as exc:
        raise RemoteError(str(exc))


def _abs_dir(access: dict, loc: dict) -> str:
    """Mutlak konumun bu cihazdaki yolu; o aile için yol yazılmadıysa boş."""
    family = access.get("family") or "linux"
    return (loc.get("paths") or {}).get(family) or ("" if is_win(access) and not re.match(r"^/[A-Za-z]:/", loc["path"]) else loc["path"])


# "Ev dizini altında…" yolunun ilk parçası bu adlardan biriyse kullanıcının gerçek klasörü demektir: Windows'ta diskteki ad
# «Desktop»tır (ekranda «Masaüstü» yazar), OneDrive'a taşınmış da olabilir; Linux'ta dile göre değişir (2027-01-02).
_KNOWN_DIRS = {"masaüstü": "desktop", "desktop": "desktop", "belgeler": "documents", "belgelerim": "documents", "documents": "documents",
               "indirilenler": "downloads", "downloads": "downloads"}


def _sub_dir(user: dict, path: str) -> str:
    first, _, rest = path.partition("/")
    known = _KNOWN_DIRS.get(unicodedata.normalize("NFC", first).replace("İ", "i").lower())
    return posixpath.join(user[known], rest) if known and rest else user[known] if known else posixpath.join(user["home"], path)


def check_location(loc) -> dict:
    if not isinstance(loc, dict):
        raise RemoteError("Konum seçilmedi.")
    kind = loc.get("kind")
    if kind in LOCATIONS:
        return {"kind": kind}
    if kind == "sub":
        return {"kind": kind, "path": check_rel(loc.get("path") or "")}
    if kind == "abs":
        # path: Linux; paths: {aile: yol} — aynı seçimde Linux ve Windows cihazlar olabilir, yolları aynı değildir (2027-01-02).
        raw = loc.get("paths")
        paths = {fam: _family_path(fam, text) for fam, text in (raw.items() if isinstance(raw, dict) else ())
                 if isinstance(fam, str) and isinstance(text, str) and text.strip()}
        path = ""
        if loc.get("path") or not paths:
            path = check_path(loc.get("path") or "")
        if path == "/":
            raise RemoteError("Kök dizin seçilemez.")
        return {"kind": kind, "path": path, "paths": paths}
    raise RemoteError("Geçersiz konum.")


def location_text(loc: dict) -> str:
    if loc["kind"] in LOCATIONS:
        return LOCATIONS[loc["kind"]]
    if loc["kind"] == "sub":
        return "~/" + loc["path"]
    return " · ".join(p for p in (loc["path"], *(loc.get("paths") or {}).values()) if p)


def check_selection(sel) -> dict:
    if not isinstance(sel, dict):
        raise RemoteError("Kullanıcı seçilmedi.")
    names = sel.get("names") or []
    if not isinstance(names, list) or len(names) > 500:
        raise RemoteError("Geçersiz kullanıcı seçimi.")
    names = [check_name(n) for n in names]
    logged = bool(sel.get("logged"))
    return {"logged": logged, "names": names}


def _targets(users: list[dict], sel: dict, loc: dict, access: dict) -> list[dict]:
    """Bir cihazdaki hedefler: [{user, owner, dir}]. Mutlak yolda kullanıcıdan bağımsız tek hedef."""
    if loc["kind"] == "abs":
        path = _abs_dir(access, loc)
        return [{"user": "", "owner": "", "dir": path}] if path else []
    out = []
    for u in users:
        if not ((sel["logged"] and u["logged"]) or u["name"] in sel["names"]):
            continue
        if loc["kind"] == "home":
            d = u["home"]
        elif loc["kind"] == "sub":
            d = _sub_dir(u, loc["path"])
        else:
            d = u[loc["kind"]]
        out.append({"user": u["name"], "owner": u["name"], "dir": d})
    return out


def _event(job: dict, level: str, text: str) -> None:
    job["events"].append({"t": time.time(), "level": level, "text": text})
    if len(job["events"]) > 1000:
        del job["events"][:200]


def public(job: dict) -> dict:
    out = {k: v for k, v in job.items() if not k.startswith("_")}
    out["bytes"] = sum(b["bytes"] for b in job["devices"])
    out["total"] = sum(b["total"] for b in job["devices"])
    return out


def bulk_transfer_size_text(n: int) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return f"{n:.0f} {unit}" if unit == "B" else f"{n:.1f} {unit}"
        n /= 1024
    return str(n)


def _safe_dirname(text: str) -> str:
    text = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', "_", text).strip(" .")
    return text[:120] or "_"


def _rmtree(path: str) -> None:
    shutil.rmtree(path, ignore_errors=True)
    try:
        os.unlink(path)
    except OSError:
        pass


def cleanup(startup: bool = False) -> None:
    """Süresi dolan (ya da açılışta: hepsi — bellekteki durum kayboldu) ara dosyaları siler."""
    now = time.time()
    if startup:
        if os.path.isdir(STAGE):
            for name in os.listdir(STAGE):
                _rmtree(os.path.join(STAGE, name))
        return
    for token, up in list(uploads.items()):
        if not up.get("job") and now - up["created"] > TTL:
            _rmtree(up["dir"])
            uploads.pop(token, None)
    for job_id, job in list(jobs.items()):
        if job["state"] != "running" and job["finished"] and now - job["finished"] > TTL:
            _rmtree(job["_dir"])
            job["delivered"] = None
    finished = [j for j in sorted(jobs) if jobs[j]["state"] != "running"]
    for job_id in finished[:-KEEP]:
        _rmtree(jobs[job_id]["_dir"])
        jobs.pop(job_id, None)


# ---------------------------------------------------------------- yükleme (dağıtma kaynağı)

def new_upload(owner: str, total: int = 0) -> str:
    """total: yüklenecek toplam bayt (tarayıcı bildirir) — sunucuda yer yoksa yükleme hiç başlamaz.
    Paketleme dosyaları arşive ekledikçe sildiğinden en çok total + en büyük dosya kadar yer gerekir."""
    cleanup()
    free = shutil.disk_usage(STAGE).free - DISK_RESERVE - _reserved
    if total > free:
        raise RemoteError(f"Sunucuda yeterli boş disk alanı yok: {bulk_transfer_size_text(total)} yüklenecek, "
                          f"{bulk_transfer_size_text(max(0, free))} kullanılabilir (1 GB pay hariç).")
    token = secrets.token_hex(12)
    path = os.path.join(STAGE, "u-" + token)
    os.makedirs(os.path.join(path, "files"), mode=0o700)
    uploads[token] = {"owner": owner, "dir": path, "created": time.time(), "job": None, "bytes": 0}
    return token


def upload_file(token: str, owner: str, rel: str) -> str:
    """Yüklenen dosyanın yazılacağı yerel yol (dizinleri oluşturulmuş)."""
    up = uploads.get(token)
    if not up or up["owner"] != owner or up["job"]:
        raise RemoteError("Yükleme oturumu bulunamadı ya da süresi doldu.")
    rel = check_rel(rel)
    path = os.path.join(up["dir"], "files", rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if shutil.disk_usage(STAGE).free < DISK_RESERVE:
        raise RemoteError("Sunucuda yeterli boş disk alanı yok.")
    return path


def _pack_upload(up: dict) -> tuple[str, list[str]]:
    """Yüklenenleri tek arşivde toplar (sahip root, izinler korunur). (arşiv yolu, üst düzey adlar)."""
    src = os.path.join(up["dir"], "files")
    names = sorted(os.listdir(src))
    if not names:
        raise RemoteError("Dağıtılacak dosya yüklenmedi.")
    archive = os.path.join(up["dir"], "files.tar")

    def owner_root(info: tarfile.TarInfo) -> tarfile.TarInfo:
        info.uid = info.gid = 0
        info.uname = info.gname = "root"
        if info.isfile():
            info.mode = 0o644 | (info.mode & 0o111)
        elif info.isdir():
            info.mode = 0o755
        return info

    # Her dosya arşive eklenir eklenmez silinir: büyük dağıtmada (ör. 11 GB) diskte aynı veri iki kez
    # (yükleme + arşiv) durmasın — en çok bir dosyalık fazlalık olur.
    with tarfile.open(archive, "w", format=tarfile.GNU_FORMAT) as tar:
        for name in names:
            top = os.path.join(src, name)
            tar.add(top, arcname=name, recursive=False, filter=owner_root)
            if os.path.isfile(top):
                os.unlink(top)
                continue
            for base, dirs, files in os.walk(top):
                dirs.sort()
                for d in dirs:
                    path = os.path.join(base, d)
                    tar.add(path, arcname=os.path.relpath(path, src), recursive=False, filter=owner_root)
                for f in sorted(files):
                    path = os.path.join(base, f)
                    tar.add(path, arcname=os.path.relpath(path, src), recursive=False, filter=owner_root)
                    os.unlink(path)
    return archive, names


# ---------------------------------------------------------------- iş yürütme

def _new_job(kind: str, owner: str, devices: list[dict], options: dict) -> dict:
    job_id = next(_ids)
    path = os.path.join(STAGE, f"{kind[0]}-{job_id}-{secrets.token_hex(4)}")
    os.makedirs(path, mode=0o700, exist_ok=True)
    job = {
        "id": job_id, "kind": kind, "owner": owner, "state": "running", "started": time.time(),
        "finished": None, "limit": 0, "running": 0, "options": options, "events": [], "delivered": None,
        "devices": [{"id": b["id"], "name": b["name"], "state": "queued", "message": "Sırada", "bytes": 0,
                    "total": 0, "targets": []} for b in devices],
        "_access": {b["id"]: b for b in devices}, "_dir": path, "_cancel": False, "_procs": set(),
    }
    jobs[job_id] = job
    return job


def cancel(job_id: int, owner: str) -> bool:
    job = jobs.get(job_id)
    if not job or job["owner"] != owner or job["state"] != "running":
        return False
    job["_cancel"] = True
    for proc in list(job["_procs"]):
        if proc.poll() is None:
            proc.kill()
    if job.get("_relay"):
        with job["_relay"]["cond"]:
            job["_relay"]["cond"].notify_all()   # kaynak bekleyenler hemen çıksın
    if job.get("_tag"):
        # SSH bağlantısı kesilince cihazdaki curl/tar sürebilir: bu işin süreçleri cihazda da durdurulur.
        running = [job["_access"][b["id"]] for b in job["devices"] if b["state"] == "running"]
        for access in running:
            _POOL.submit(_kill_remote, access, job["_tag"])
    _event(job, "warn", "İptal edildi; yürüyen aktarımlar durduruldu.")
    return True


# Etiket iki parça hâlinde verilir, cihazda birleştirilir: pkill'i çalıştıran kabukların komut satırında
# bitişik geçmesin (yoksa pkill -f kendi kabuğunu da öldürür). İşin kendi süreçleri (sh argümanı, curl/tar
# dosya yolu) etiketi bitişik taşır.
_KILL = 't="$1$2"; pkill -f "$t"; sleep 1; pkill -9 -f "$t"; rm -f /var/tmp/ankamon-dagit-"$t"-*; exit 0'


def _kill_remote(access: dict, tag: str) -> None:
    try:
        if is_win(access):
            _win_ssh(access, "kill", {"ANKAMON_ETIKET": tag}, timeout=60)
        else:
            _ssh(access, _KILL, tag[:8], tag[8:], timeout=30)
    except RemoteError as exc:
        log.warning("iptal: %s üzerinde süreçler durdurulamadı: %s", access.get("name"), exc)


def get(job_id: int, owner: str) -> dict | None:
    job = jobs.get(job_id)
    return job if job and job["owner"] == owner else None


async def _schedule(job: dict, work, on_done) -> None:
    """Cihaz işlerini kaynak durumuna göre değişen bir sınırla paralel yürütür."""
    import asyncio
    loop = asyncio.get_running_loop()
    pending = [b for b in job["devices"] if b["state"] == "queued"]
    running: set = set()
    try:
        while pending or running:
            job["limit"] = parallel_limit()
            while pending and len(running) < job["limit"] and not job["_cancel"]:
                row = pending.pop(0)
                row["state"] = "running"
                row["message"] = "Başladı"
                running.add(loop.run_in_executor(_POOL, _guard, job, row, work))
            job["running"] = len(running)
            if job["_cancel"]:
                for row in pending:
                    row["state"] = "cancelled"
                    row["message"] = "İptal edildi (başlamadan)"
                pending = []
            if running:
                _, running = await asyncio.wait(running, timeout=1, return_when=asyncio.FIRST_COMPLETED)
        failed = sum(1 for b in job["devices"] if b["state"] == "failed")
        partial = sum(1 for b in job["devices"] if b["state"] == "partial")
        if job["_cancel"]:
            job["state"] = "cancelled"
        else:
            job["state"] = "done" if not failed and not partial else "partial"
        _event(job, "info" if job["state"] == "done" else "warn", _summary(job))
    except Exception:
        log.exception("toplu iş #%s", job["id"])
        job["state"] = "failed"
        _event(job, "error", "Beklenmeyen hata; ayrıntı servis günlüğünde.")
    finally:
        job["running"] = 0
        job["finished"] = time.time()
        global _reserved
        with _lock:
            _reserved -= job.pop("_reserve", 0)
        try:
            await asyncio.to_thread(on_done, public(job))
        except Exception:
            log.exception("toplu iş kaydı yazılamadı")


def _summary(job: dict) -> str:
    counts = {}
    for b in job["devices"]:
        counts[b["state"]] = counts.get(b["state"], 0) + 1
    names = {"done": "başarılı", "partial": "kısmen", "failed": "başarısız", "skipped": "atlandı",
             "cancelled": "iptal"}
    parts = [f"{counts[s]} {names[s]}" for s in names if counts.get(s)]
    verb = "Dağıtma" if job["kind"] == "distribute" else ("Önizleme" if job["options"].get("dry") else "Toplama")
    return f"{verb} bitti: {len(job['devices'])} cihaz — " + ", ".join(parts) + "."


def _guard(job: dict, row: dict, work) -> None:
    try:
        _work(job, row, work)
    finally:
        for t in row["targets"]:
            if t["state"] in ("queued", "running"):
                t["state"] = "cancelled" if job["_cancel"] else "failed"
                t["message"] = t["message"] or row["message"]


def _work(job: dict, row: dict, work) -> None:
    try:
        work(job, row, job["_access"][row["id"]])
    except RemoteError as exc:
        if job["_cancel"]:
            row["state"], row["message"] = "cancelled", "İptal edildi"
        else:
            row["state"], row["message"] = "failed", str(exc)
            _event(job, "error", f"{row['name']}: {exc}")
    except Exception as exc:
        log.exception("toplu iş #%s cihaz %s", job["id"], row["id"])
        row["state"], row["message"] = "failed", f"Beklenmeyen hata: {exc}"[:300]
        _event(job, "error", f"{row['name']}: {row['message']}")


def _finish_row(job: dict, row: dict, noun: str) -> None:
    ok = sum(1 for t in row["targets"] if t["state"] == "ok")
    bad = sum(1 for t in row["targets"] if t["state"] == "failed")
    if job["_cancel"] and row["state"] == "running":
        row["state"], row["message"] = "cancelled", "İptal edildi"
    elif bad and ok:
        row["state"], row["message"] = "partial", f"{ok} {noun} tamam, {bad} hata"
    elif bad:
        row["state"], row["message"] = "failed", f"{bad} {noun} hata"
    else:
        row["state"], row["message"] = "done", f"{ok} {noun} tamam"
    _event(job, {"done": "info", "partial": "warn"}.get(row["state"], "error"), f"{row['name']}: {row['message']}")


def _resolve(job: dict, row: dict, access: dict) -> list[dict] | None:
    opts = job["options"]
    row["message"] = "Kullanıcılar okunuyor…"
    users = device_users(access) if opts["location"]["kind"] != "abs" else []
    targets = _targets(users, opts["users"], opts["location"], access)
    if not targets:
        why = ("bu işletim sistemi için yol yazılmadı" if opts["location"]["kind"] == "abs"
               else "oturumu açık kullanıcı yok" if opts["users"]["logged"] and not opts["users"]["names"]
               else "seçilen kullanıcılar bu cihazda yok ya da oturumu açık değil")
        row["state"], row["message"] = "skipped", "Atlandı: " + why
        _event(job, "info", f"{row['name']}: atlandı — {why}.")
        return None
    row["targets"] = [{"user": t["user"], "dir": t["dir"], "state": "queued", "message": "", "bytes": 0,
                       "items": 0} for t in targets]
    return targets


def _popen(job: dict, cmd: list[str], env: dict, stdin) -> subprocess.Popen:
    proc = subprocess.Popen(cmd, stdin=stdin, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env)
    job["_procs"].add(proc)
    return proc


# ---- dağıtma

def prepare_distribute(owner: str, token: str) -> dict:
    """Yüklemeyi arşive paketler (iş parçacığında çağrılır — büyük yüklemede saniyeler sürebilir)."""
    up = uploads.get(token)
    if not up or up["owner"] != owner or up["job"]:
        raise RemoteError("Yükleme bulunamadı ya da süresi doldu; dosyaları yeniden seçin.")
    up["job"] = "packing"
    try:
        archive, names = _pack_upload(up)
    except Exception:
        up["job"] = None
        raise
    return {"token": token, "archive": archive, "names": names}


def start_distribute(owner: str, prepared: dict, devices: list[dict], users: dict, location: dict,
                     conflict: str, on_done, relay: bool = True) -> int:
    """relay: köprü kipi — sunucu arşivi yalnız birkaç cihaza gönderir, diğerleri arşivi almış
    cihazlardan SFTP ile çeker (bkz. _distribute_device, _relay_seeds)."""
    import asyncio
    if not devices:
        raise RemoteError("Cihaz seçilmedi.")
    up = uploads.pop(prepared["token"], None)
    names = prepared["names"]
    options = {"users": users, "location": location, "location_text": location_text(location),
               "conflict": "skip" if conflict == "skip" else "overwrite", "names": names,
               "size": os.path.getsize(prepared["archive"])}
    seeds = _relay_seeds()
    options["relay"] = bool(relay) and len(devices) > seeds
    job = _new_job("distribute", owner, devices, options)
    job["_tag"] = secrets.token_hex(8)   # cihazdaki geçici dosya adlarında: iptalde yalnız bu işin süreçleri durur
    os.replace(prepared["archive"], os.path.join(job["_dir"], "files.tar"))
    if up:
        _rmtree(up["dir"])
    job["_relay"] = {
        "cond": threading.Condition(),
        "seeds": seeds,          # sunucudan aynı anda en çok bu kadar cihaza gönderilir
        "direct": 0,             # şu an sunucudan gönderilen
        "sources": [],           # arşivi saklayan cihazlar: {"access", "name", "busy"}
        "path": f"/var/tmp/ankamon-relay-{job['_tag']}.tar",
        "kept": [],              # arşivi sakladığı için iş sonunda temizlenecek cihazlar
    }
    _event(job, "info", f"{len(names)} öğe {len(devices)} cihaza dağıtılıyor; konum: {options['location_text']}"
                        + (", var olanlar atlanır" if options["conflict"] == "skip" else ", aynı adlıların üzerine yazılır")
                        + (f"; köprü kipi: sunucu en çok {seeds} cihaza gönderir, diğerleri arşivi almış cihazlardan çeker."
                           if options["relay"] else "."))
    job["_on_done"] = _relay_cleanup_wrap(job, on_done)
    asyncio.ensure_future(_schedule(job, _distribute_device, job["_on_done"]))
    return job["id"]


def resume(job_id: int, owner: str) -> bool:
    """İptal edilmiş dağıtmayı sürdürür: bitmemiş (iptal/sırada) cihazlar yeniden sıraya alınır; arşiv sunucuda
    durduğu için yeniden yükleme gerekmez. Biten cihazlara dokunulmaz."""
    import asyncio
    job = jobs.get(job_id)
    if not job or job["owner"] != owner or job["kind"] != "distribute" or job["state"] != "cancelled":
        return False
    if not os.path.exists(os.path.join(job["_dir"], "files.tar")):
        raise RemoteError("Dağıtılacak arşiv artık sunucuda yok (süresi dolmuş); dosyaları yeniden seçin.")
    rows = [b for b in job["devices"] if b["state"] in ("cancelled", "queued")]
    if not rows:
        return False
    for b in rows:
        b.update(state="queued", message="Sırada (sürdürülüyor)", bytes=0)
        for t in b["targets"]:
            t.update(state="queued", message="", bytes=0, items=0)
    r = job["_relay"]
    with r["cond"]:
        r.update(direct=0, sources=[], kept=[])   # önceki köprü arşivleri iş sonunda silindi
    job.update(_cancel=False, state="running", finished=None, _procs=set())
    _event(job, "info", f"Sürdürülüyor: {len(rows)} cihaz yeniden sıraya alındı.")
    asyncio.ensure_future(_schedule(job, _distribute_device, job["_on_done"]))
    return True


_REVERT = 'while [ $# -ge 2 ]; do d=$1; n=$2; shift 2; rm -rf -- "$d/$n" && printf \'DEL\\t%s\\n\' "$n"; done; exit 0'


def revert(job_id: int, owner: str) -> dict:
    """Bitmiş/iptal edilmiş dağıtmanın hedeflerde YENİ oluşturduğu öğeleri siler (önceden var olan aynı adlı
    öğelere dokunmaz — bkz. _DISTRIBUTE "NEW" satırları). Döner: {devices, removed, failed}."""
    job = jobs.get(job_id)
    if not job or job["owner"] != owner or job["kind"] != "distribute" or job["state"] == "running":
        raise RemoteError("Geri alınacak dağıtma bulunamadı ya da hâlâ sürüyor.")
    names = set(job["options"]["names"]) | set(job.get("_family_names") or ())
    work = []
    for b in job["devices"]:
        args = []
        for t in b["targets"]:
            for n in t.get("created") or []:
                if n in names and "/" not in n and "\\" not in n and n not in (".", ".."):
                    args += [t["dir"], n]
        if args:
            work.append((b, args))
    removed = failed = 0

    def one(item):
        b, args = item
        try:
            acc = job["_access"][b["id"]]
            if is_win(acc):
                pairs = json.dumps([args[i:i + 2] for i in range(0, len(args), 2)], ensure_ascii=False).encode()
                out = _win_ssh(acc, "revert", {"ANKAMON_GIRDI": put_bytes(acc, pairs)}, timeout=600).decode("utf-8-sig", "replace")
            else:
                out = _ssh(acc, _REVERT, *args, timeout=600).decode("utf-8", "replace")
            return b, out.count("DEL\t"), None
        except RemoteError as exc:
            return b, 0, str(exc)

    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, min(parallel_limit(), len(work) or 1))) as pool:
        for b, n, err in pool.map(one, work):
            if err:
                failed += 1
                _event(job, "error", f"{b['name']}: kopyalananlar silinemedi — {err}")
            else:
                removed += n
                for t in b["targets"]:
                    if t.get("created"):
                        t["message"] = f"Geri alındı: {len(t['created'])} öğe silindi"
                        t["created"] = []
                _event(job, "info", f"{b['name']}: kopyalanan {n} öğe hedeften silindi.")
    return {"devices": len(work), "removed": removed, "failed": failed}


RELAY_PER_SOURCE = 2   # bir köprü cihazın aynı anda kaynak olduğu en çok cihaz


def _relay_seeds() -> int:
    """Sunucunun aynı anda arşiv göndereceği cihaz sayısı: işlemci/bellek durumuna göre (parallel_limit'in
    dörtte biri), 1–4 arası — sunucunun ağ çıkışı ve CPU'su boğulmasın."""
    return max(1, min(4, parallel_limit() // 4))


def _relay_source(job: dict, row: dict) -> dict | None:
    """Köprü kipinde bu cihaz için kaynak seçer: boş yuvası olan bir köprü cihaz (döner, busy artırılır) ya da
    sunucu (None — sunucudan gönderim yuvası alınmıştır). Gerekirse yuva açılana dek bekler."""
    r = job["_relay"]
    with r["cond"]:
        while True:
            if job["_cancel"]:
                raise RemoteError("İptal edildi.")
            free = [s for s in r["sources"] if s["busy"] < RELAY_PER_SOURCE]
            if free:
                src = min(free, key=lambda s: s["busy"])
                src["busy"] += 1
                return src
            # Henüz köprü yok ya da hepsi dolu: sunucunun gönderim yuvası boşsa sunucudan alınır.
            if r["direct"] < r["seeds"]:
                r["direct"] += 1
                return None
            row["message"] = "Köprü cihaz bekleniyor…"
            r["cond"].wait(timeout=2)


def _relay_release(job: dict, src: dict | None, became_source: dict | None) -> None:
    r = job["_relay"]
    with r["cond"]:
        if src is None:
            r["direct"] -= 1
        else:
            src["busy"] -= 1
        if became_source:
            r["sources"].append(became_source)
        r["cond"].notify_all()


def _relay_cleanup_wrap(job: dict, on_done):
    """İş bitince (iptal dahil) arşivi saklayan cihazlardaki geçici dosyayı siler, sonra on_done."""
    def done(public_job: dict) -> None:
        r = job["_relay"]
        for access in r["kept"]:
            try:
                _ssh(access, 'rm -f -- "$1"', r["path"], timeout=30)
            except RemoteError:
                log.warning("köprü arşivi silinemedi: %s", access.get("name"))
        on_done(public_job)
    return done


def _distribute_device(job: dict, row: dict, access: dict) -> None:
    targets = _resolve(job, row, access)
    if targets is None or job["_cancel"]:
        return
    opts = job["options"]
    r = job["_relay"]
    archive = os.path.join(job["_dir"], "files.tar")
    row["total"] = os.path.getsize(archive)
    for t in row["targets"]:
        t["state"] = "running"
    # Windows cihazlar köprü (curl/SFTP) kaynağı ya da alıcısı olmaz: arşiv her zaman sunucudan SFTP ile gelir (_win_put).
    relay = opts["relay"] and not is_win(access)
    src = _relay_source(job, row) if relay else None
    keep = r["path"] if relay else ""
    became = None
    try:
        try:
            out = _distribute_run(job, row, access, targets, src, keep)
        except RemoteError as exc:
            if src is None or job["_cancel"]:
                raise
            # Köprüden alınamadı: sunucudan doğrudan denenir (yuva sırası beklenerek).
            _event(job, "warn", f"{row['name']}: köprü ({src['name']}) üzerinden alınamadı — {exc}; sunucudan gönderiliyor.")
            _relay_release(job, src, None)
            src = None
            with r["cond"]:
                while r["direct"] >= r["seeds"] and not job["_cancel"]:
                    row["message"] = "Sunucudan gönderim sırası bekleniyor…"
                    r["cond"].wait(timeout=2)
                r["direct"] += 1
            row["bytes"] = 0
            out = _distribute_run(job, row, access, targets, None, keep)
        if keep:
            with r["cond"]:
                r["kept"].append(access)
            became = {"access": access, "name": row["name"], "busy": 0}
    finally:
        if relay:
            _relay_release(job, src, became)
    results = {}
    for line in out.splitlines():
        parts = line.split("\t", 2)
        if len(parts) >= 2 and parts[0] in ("OK", "ERR"):
            results[parts[1]] = (parts[0] == "OK", parts[2] if len(parts) > 2 else "")
    via = f" (köprü: {src['name']})" if src else (" (sunucudan)" if relay else "")
    for t in row["targets"]:
        ok, msg = results.get(t["dir"], (False, "Sonuç alınamadı."))
        t["state"], t["message"] = ("ok", "Kopyalandı" + via) if ok else ("failed", msg or "Hata")
        t["bytes"] = row["total"] if ok else 0
        t["items"] = len(opts["names"]) if ok else 0
        if not ok:
            _event(job, "error", f"{row['name']}: {t['user'] or t['dir']} — {t['message']}")
    _finish_row(job, row, "hedef")


_names_lock = threading.Lock()   # ad uyarlaması iş başına bir kez hesaplansın (cihazlar koşut yürür)


def _adapted_names(job: dict, access: dict, archive: str) -> dict[str, str]:
    """Arşivdeki yollardan bu ailede açılamayacak olanların yeni adları {eski: yeni} (ör. Linux'tan gelen «saat 10:30.txt»
    Windows'ta). İş başına bir kez hesaplanır; uyarlanan ad varsa olaylarda yazar."""
    rules = _rules(access.get("family"), access.get("disabled") or frozenset())
    with _names_lock:
        if "_renames" not in job:
            with tarfile.open(archive) as tar:
                renames = rules.adlar(tar.getnames()) if rules else {}
            job["_family_names"] = [renames.get(n, n) for n in job["options"]["names"]]
            job["_renames"] = renames
            own = [(a, b) for a, b in renames.items() if posixpath.basename(a) != posixpath.basename(b)]
            if own:
                shown = ", ".join(f"«{posixpath.basename(a)}» → «{posixpath.basename(b)}»" for a, b in own[:3])
                _event(job, "warn", f"{len(own)} ad Windows'a uymuyordu, Windows cihazlarda değiştirilerek yazılıyor: {shown}"
                                    + (" …" if len(own) > 3 else "."))
    return job["_renames"]


class _PutWriter:
    """tarfile'ın yazdığını WinPut'a aktarır; ilerlemeyi ve toplam baytı sayar, iptalde keser."""

    def __init__(self, put: WinPut, job: dict, row: dict):
        self.put, self.job, self.row, self.size = put, job, row, 0

    def write(self, data: bytes) -> int:
        if self.job["_cancel"]:
            raise RemoteError("İptal edildi.")
        self.put.write(data)
        self.size += len(data)
        self.row["bytes"] += len(data)
        return len(data)


def _write_renamed(archive: str, out, renames: dict[str, str]) -> None:
    """Arşivi adları değiştirerek akıtır (diske ikinci kopya yazılmaz)."""
    with tarfile.open(archive) as src, tarfile.open(fileobj=out, mode="w|", format=tarfile.GNU_FORMAT) as dst:
        for member in src:
            data = src.extractfile(member) if member.isfile() else None
            member.name = renames.get(member.name, member.name)
            dst.addfile(member, data)


def _win_put(job: dict, row: dict, access: dict, archive: str) -> tuple[str, int]:
    """Arşivi Windows cihaza SFTP ile yazar (bkz. winput.py); ilerleme row["bytes"]. Döner: (cihazdaki geçici dosyanın adı, bayt)."""
    renames = _adapted_names(job, access, archive)
    put = WinPut(access, "dagit-" + job["_tag"], job["_procs"].add)
    try:
        out = _PutWriter(put, job, row)
        if renames:
            _write_renamed(archive, out, renames)
        else:
            with open(archive, "rb") as fh:
                while chunk := fh.read(CHUNK):
                    out.write(chunk)
        return put.close(), out.size
    except BaseException:
        put.abort()
        raise
    finally:
        job["_procs"].discard(put.proc)


def _distribute_run(job: dict, row: dict, access: dict, targets: list[dict], src: dict | None, keep: str) -> str:
    """Cihazda _DISTRIBUTE'u çalıştırır: arşiv sunucudan stdin ile ya da köprü cihazdan SFTP ile gelir.
    Çıktının "P\t<bayt>" satırları ilerlemedir; OK/ERR satırlarını içeren çıktıyı döner."""
    archive = os.path.join(job["_dir"], "files.tar")
    args = [job["options"]["conflict"], keep, src["access"]["ip"] if src else "",
            str(os.path.getsize(archive)), job["_tag"]]
    for t in targets:
        args += [t["owner"], t["dir"]]
    row["message"] = (f"Köprüden alınıyor: {src['name']} ({len(targets)} hedef)…" if src
                      else f"Sunucudan gönderiliyor ({len(targets)} hedef)…")
    win = is_win(access)
    if win:
        girdi, size = _win_put(job, row, access, archive)
        # Ad ve hedef listesi de dosyayla gider: komut satırı sınırı (cmd.exe 8191 karakter) çok dosyada aşılıyordu (2027-01-02).
        liste = json.dumps({"adlar": job["_family_names"], "hedefler": [{"owner": t["owner"], "dir": t["dir"]} for t in targets]},
                           ensure_ascii=False).encode()
        cmd, env = win_ssh_command(access, "distribute", {
            "ANKAMON_GIRDI": girdi, "ANKAMON_LISTE": put_bytes(access, liste, "dagit-" + job["_tag"]),
            "ANKAMON_MOD": job["options"]["conflict"], "ANKAMON_BOYUT": str(size), "ANKAMON_ETIKET": job["_tag"]})
    else:
        cmd, env = ssh_command(access, _DISTRIBUTE, *args)
    proc = _popen(job, cmd, env, subprocess.DEVNULL if win else subprocess.PIPE)
    lines: list[str] = []
    names = set(job["_family_names"] if win else job["options"]["names"])
    created = {t["dir"]: t.setdefault("created", []) for t in row["targets"]}

    def reader() -> None:
        for raw in proc.stdout:
            line = raw.decode("utf-8", "replace").rstrip("\r\n")   # Windows betikleri CRLF yazar
            if line.startswith("P\t"):
                if src and line[2:].isdigit():
                    row["bytes"] = int(line[2:])
            elif line.startswith("NEW\t"):
                parts = line.split("\t", 2)
                if len(parts) == 3 and parts[2] in names:
                    created.setdefault(parts[1], []).append(parts[2])
            else:
                lines.append(line)
    th = threading.Thread(target=reader, daemon=True)
    th.start()
    try:
        if win:
            pass   # arşiv cihazda (_win_put)
        elif src:
            sa = src["access"]
            proc.stdin.write(f"machine {sa['ip']} login {sa['user']} password {sa['password']}\n".encode())
        else:
            with open(archive, "rb") as fh:
                while not job["_cancel"]:
                    chunk = fh.read(CHUNK)
                    if not chunk:
                        break
                    proc.stdin.write(chunk)
                    row["bytes"] += len(chunk)
        if proc.stdin:
            proc.stdin.close()
    except (BrokenPipeError, ConnectionResetError, ValueError):
        pass
    if not src:
        row["message"] = f"Cihazda açılıyor ({len(targets)} hedef)…"
    proc.wait()
    th.join(timeout=10)
    err = proc.stderr.read().decode("utf-8", "replace")
    job["_procs"].discard(proc)
    if job["_cancel"]:
        raise RemoteError("İptal edildi.")
    out = "\n".join(lines)
    if proc.returncode != 0 and "OK\t" not in out and "ERR\t" not in out:
        raise _ssh_error(proc.returncode, err)
    return out


# ---- toplama

def start_collect(owner: str, devices: list[dict], users: dict, location: dict, patterns: list[str],
                  move: bool, on_done, excludes: list[str] = (), deep: bool = False, skip_hidden: bool = False,
                  dry: bool = False) -> int:
    """patterns: adı eşleşenler (boşsa tümü); excludes: adı eşleşenler hiç alınmaz (ör. *.desktop);
    deep: alt klasörlerin içindeki dosyalar da (desen dosya adına uygulanır, klasör yapısı korunur);
    skip_hidden: nokta ile başlayan dosya/klasörler alınmaz; dry: önizleme — yalnız sayılır, aktarılmaz."""
    import asyncio
    if not devices:
        raise RemoteError("Cihaz seçilmedi.")
    clean = lambda items: [p.strip() for p in items if isinstance(p, str) and p.strip()][:50]
    patterns, excludes = clean(patterns), clean(excludes)
    options = {"users": users, "location": location, "location_text": location_text(location),
               "patterns": patterns, "excludes": excludes, "deep": bool(deep), "skip_hidden": bool(skip_hidden),
               "move": bool(move) and not dry, "dry": bool(dry)}
    options["what_text"] = what_text(options)
    job = _new_job("collect", owner, devices, options)
    os.makedirs(os.path.join(job["_dir"], "data"), exist_ok=True)
    _event(job, "info", ("ÖNİZLEME (hiçbir şey aktarılmaz): " if dry else "")
                        + f"{len(devices)} cihazda, konum: {options['location_text']} — {options['what_text']}"
                        + (" — TAŞIMA: alınan öğeler cihazdan silinecek." if options["move"] else "."))
    asyncio.ensure_future(_schedule(job, _collect_device, on_done))
    return job["id"]


def what_text(opts: dict) -> str:
    """Neyin toplanacağının okunur özeti (olaylar/rapor)."""
    text = ("adı eşleşen öğeler: " + " ".join(opts["patterns"])) if opts["patterns"] else "her şey"
    if opts["deep"]:
        text += " (alt klasörlerin içi dahil)"
    skip = (["gizli dosyalar"] if opts["skip_hidden"] else []) + opts["excludes"]
    return text + ("; hariç: " + ", ".join(skip) if skip else "")


def _match(name: str, patterns: list[str]) -> bool:
    return not patterns or any(fnmatch.fnmatch(name.lower(), p.lower()) for p in patterns)


def _wanted(rel: str, opts: dict) -> bool:
    """Listelenen öğe (konuma göre göreli yol) toplanacak mı: desen/hariç tutma dosya ADINA uygulanır."""
    name = posixpath.basename(rel)
    if opts["skip_hidden"] and any(part.startswith(".") for part in rel.split("/")):
        return False
    if opts["excludes"] and any(fnmatch.fnmatch(name.lower(), p.lower()) for p in opts["excludes"]):
        return False
    return _match(name, opts["patterns"])


def _tar_rel(access: dict, path: str) -> str:
    """Toplama arşivindeki üye adı öneki: Linux'ta kök «/»a göre, Windows'ta sürücü köküne göre ("/C:/Users/a" → "Users/a")."""
    rel = path.lstrip("/")
    return re.sub(r"^[A-Za-z]:/?", "", rel) if is_win(access) else rel


def _failed_path(access: dict, name: str, row: dict) -> str:
    """tar'ın hata satırındaki yol → _paths'teki biçim ("/" + yol). Windows'ta üye adı sürücüsüzdür: sürücü hedeflerden bulunur."""
    if not is_win(access):
        return "/" + name.lstrip("/")
    q = name.replace("\\", "/").lstrip("/")
    if re.match(r"^[A-Za-z]:", q):
        return "/" + q
    for t in row["targets"]:
        m = re.match(r"^/?([A-Za-z]:)", t["dir"])
        if m and q.lower().startswith(_tar_rel(access, t["dir"]).lower()):
            return "/" + m.group(1) + "/" + q
    return "/" + q


def _collect_device(job: dict, row: dict, access: dict) -> None:
    global _reserved
    targets = _resolve(job, row, access)
    if targets is None or job["_cancel"]:
        return
    row["message"] = "Öğeler listeleniyor…"
    opts = job["options"]
    # Önizlemede her zaman alt klasörlere inilir: klasörlerin içi de ağaçta gösterilir (bkz. TREE_MAX).
    deep_list = opts["deep"] or opts["dry"]
    if is_win(access):
        out = _win_ssh(access, "collect_list", {"ANKAMON_DERIN": "1" if deep_list else "0",
                                                  "ANKAMON_GIZLI": "1" if opts["skip_hidden"] else "0",
                                                  "ANKAMON_DIZINLER": json.dumps([t["dir"] for t in targets])}, timeout=600)
    else:
        out = _ssh(access, _LIST, "1" if deep_list else "0", "1" if opts["skip_hidden"] else "0",
                   *[t["dir"] for t in targets], timeout=300)
    raw: dict[str, list[tuple[str, int]] | None] = {}
    current = None
    for rec in out.split(b"\0"):
        text = rec.decode("utf-8", "replace")
        if text.startswith("D\t"):
            current = text[2:]
            raw[current] = []
        elif text.startswith("M\t"):
            raw[text[2:]] = None
            current = None
        elif current is not None and "\t./" in text:
            size, name = text.split("\t./", 1)
            raw[current].append((name, int(size) if size.isdigit() else 0))
    paths: list[str] = []
    for t in row["targets"]:
        entries = raw.get(t["dir"])
        if entries is None:
            t["state"], t["message"] = "skipped", "Dizin yok"
            continue
        if opts["deep"]:
            # Alt klasörlerin içi: desen dosya adına; toplanan öğe = dosya.
            files = [(n, sz) for n, sz in entries if _wanted(n, opts)]
            items, tree = [n for n, _ in files], files
        elif deep_list:
            # Önizleme, üst düzey seçim: üst düzey öğe desene uyuyorsa altındaki her şey gelir.
            tops = sorted({n.split("/")[0] for n, _ in entries if _wanted(n.split("/")[0], opts)})
            keep = set(tops)
            tree = [(n, sz) for n, sz in entries if n.split("/")[0] in keep]
            items = tops
        else:
            tree = [(n, sz) for n, sz in entries if "/" not in n and _wanted(n, opts)]
            items = [n for n, _ in tree]
        if not items:
            t["state"], t["message"] = "skipped", "Eşleşen öğe yok"
            continue
        t["items"] = len(items)
        t["total"] = sum(sz for _, sz in tree)
        t["_paths"] = [posixpath.join(t["dir"], n) for n in items]
        if opts["dry"]:
            t["tree"] = [[n, sz] for n, sz in tree[:TREE_MAX]]
            t["tree_more"] = max(0, len(tree) - TREE_MAX)
        paths += t["_paths"]
        row["total"] += t["total"]
    if not paths:
        row["state"], row["message"] = "skipped", "Atlandı: alınacak öğe yok"
        _event(job, "info", f"{row['name']}: alınacak öğe yok.")
        return
    if opts["dry"]:
        # Önizleme: bulunanlar yalnız raporlanır (ağaç + ilk birkaç ad), hiçbir şey aktarılmaz.
        for t in row["targets"]:
            if t.get("_paths"):
                names = [posixpath.relpath(p, t["dir"]) for p in t.pop("_paths")]
                t["state"], t["bytes"] = "ok", t["total"]
                t["message"] = ", ".join(names[:5]) + (f" … (+{len(names) - 5})" if len(names) > 5 else "")
        row["state"] = "done"
        row["message"] = f"{len(paths)} öğe bulunur"
        row["bytes"] = row["total"]
        _event(job, "info", f"{row['name']}: {len(paths)} öğe, {bulk_transfer_size_text(row['total'])} toplanır.")
        return
    with _lock:
        free = shutil.disk_usage(STAGE).free - DISK_RESERVE - _reserved
        if row["total"] > free:
            raise RemoteError(f"Sunucuda yer yok: {row['total'] >> 20} MB gerekli, {max(0, free) >> 20} MB boş.")
        _reserved += row["total"]
        job["_reserve"] = job.get("_reserve", 0) + row["total"]
    for t in row["targets"]:
        if t.get("_paths"):
            t["state"] = "running"
    row["message"] = f"Alınıyor ({len(paths)} öğe)…"
    dest = os.path.join(job["_dir"], "data", _safe_dirname(row["name"]) + f" #{row['id']}")
    prefixes = []
    for t in row["targets"]:
        if t.get("_paths"):
            sub = _safe_dirname(t["user"]) if t["user"] else _safe_dirname(posixpath.basename(t["dir"]) or "kok")
            prefixes.append((_tar_rel(access, t["dir"]) + "/", sub, t))
    prefixes.sort(key=lambda p: -len(p[0]))
    if is_win(access):
        listed = b"".join(p.lstrip("/").encode() + b"\0" for p in paths)
        cmd, env = win_ssh_command(access, "collect_pack", {"ANKAMON_GIRDI": put_bytes(access, listed)})
    else:
        cmd, env = ssh_command(access, _PACK)
    proc = _popen(job, cmd, env, subprocess.DEVNULL if is_win(access) else subprocess.PIPE)
    if not is_win(access):
        listed = b"".join(p.lstrip("/").encode() + b"\0" for p in paths)
        threading.Thread(target=_feed, args=(proc, listed), daemon=True).start()
    errors: list[str] = []
    try:
        with tarfile.open(fileobj=_Counter(proc.stdout, row, job), mode="r|") as tar:
            for member in tar:
                name = member.name.lstrip("/")
                for prefix, sub, t in prefixes:
                    if name.startswith(prefix) or name + "/" == prefix:
                        rest = name[len(prefix):] if name.startswith(prefix) else ""
                        member.name = posixpath.join(sub, rest) if rest else sub
                        break
                else:
                    continue
                try:
                    tar.extract(member, dest, filter="data", set_attrs=True)
                except (tarfile.FilterError, OSError) as exc:
                    errors.append(f"{name}: {exc}")
    except (tarfile.TarError, OSError) as exc:
        if not job["_cancel"]:
            errors.append(f"Arşiv akışı bozuldu: {exc}")
    proc.wait(timeout=120)
    err = proc.stderr.read().decode("utf-8", "replace")
    job["_procs"].discard(proc)
    if job["_cancel"]:
        raise RemoteError("İptal edildi.")
    # GNU tar okunamayan bir dosyada 2 ile biter ama okunabilenleri yine akıtır: o öğeler hata sayılır.
    failed_paths = set()
    if proc.returncode not in (0, None):
        for line in err.splitlines():
            m = re.match(r"tar(?:\.exe)?: (/?.+?): ", line) if is_win(access) else re.match(r"tar: (/?[^:]+): ", line)
            if m:
                failed_paths.add(_failed_path(access, m.group(1), row))
            if line.strip():
                errors.append(line.strip())
        if proc.returncode not in (1, 2):
            raise _ssh_error(proc.returncode, err)
    for t in row["targets"]:
        if not t.get("_paths"):
            continue
        bad = [p for p in t["_paths"] if any(p == f or f.startswith(p + "/") for f in failed_paths)]
        t["state"], t["message"] = ("failed", f"{len(bad)} öğe alınamadı") if bad else ("ok", "Alındı")
        t["bytes"] = t["total"]
        t["_ok_paths"] = [p for p in t["_paths"] if p not in bad]
    for line in errors[:20]:
        _event(job, "warn", f"{row['name']}: {line[:300]}")
    if job["options"]["move"] and not job["_cancel"]:
        remove = [p for t in row["targets"] for p in t.get("_ok_paths", [])]
        if remove:
            row["message"] = "Kaynaklar siliniyor (taşıma)…"
            try:
                data = b"".join(p.encode() + b"\0" for p in remove)
                if is_win(access):
                    _win_ssh(access, "remove", {"ANKAMON_GIRDI": put_bytes(access, data)}, timeout=300)
                else:
                    _ssh(access, _REMOVE, data=data, timeout=300)
                for t in row["targets"]:
                    if t.get("_ok_paths"):
                        t["message"] = "Taşındı"
            except RemoteError as exc:
                _event(job, "error", f"{row['name']}: alındı ama cihazdan silinemedi — {exc}")
                for t in row["targets"]:
                    if t.get("_ok_paths"):
                        t["message"] = "Alındı (silinemedi)"
    row["bytes"] = max(row["bytes"], row["total"])
    for t in row["targets"]:
        for key in ("_paths", "_ok_paths"):
            t.pop(key, None)
    _finish_row(job, row, "kullanıcı" if job["options"]["location"]["kind"] != "abs" else "dizin")


def _feed(proc: subprocess.Popen, data: bytes) -> None:
    try:
        proc.stdin.write(data)
        proc.stdin.close()
    except (BrokenPipeError, ValueError, OSError):
        pass


class _Counter:
    """Okunan baytları cihaz satırına ekleyen, iptalde akışı kesen okuyucu."""

    def __init__(self, raw, row: dict, job: dict):
        self.raw, self.row, self.job = raw, row, job

    def read(self, size: int = -1) -> bytes:
        if self.job["_cancel"]:
            raise OSError("iptal")
        data = self.raw.read(size)
        self.row["bytes"] += len(data)
        return data


# ---------------------------------------------------------------- teslim (toplanan → tarayıcı)

def archive_name(job: dict) -> str:
    """Toplananların indirme adı (uzantısız): "<kaynak cihaz>_<ana dizin/dosya>_<alma zamanı>", ör.
    "B Blok - Arge 2_Masaüstü_2026-10-22_13.45". Cihaz: verisi alınan cihazın takma adı (yoksa bilgisayar
    adı); birden çoksa ilki + "+N cihaz". Ana ad: toplamda tek üst düzey öğe alındıysa onun adı, değilse
    konumun adı (Masaüstü, Belgeler…; alt/mutlak yolda son bileşen). Saatte ":" yok (Windows dosya adı)."""
    devices = [b["name"] for b in job["devices"] if any(t["state"] == "ok" for t in b["targets"])] or \
        [b["name"] for b in job["devices"]]
    who = devices[0] + (f" +{len(devices) - 1} cihaz" if len(devices) > 1 else "")
    tops = set()
    root = os.path.join(job["_dir"], "data")
    for device_dir in (os.listdir(root) if os.path.isdir(root) else []):
        for user_dir in os.listdir(os.path.join(root, device_dir)):
            path = os.path.join(root, device_dir, user_dir)
            if os.path.isdir(path):
                tops.update(os.listdir(path))
    loc = job["options"]["location"]
    if len(tops) == 1:
        main = tops.pop()
    elif loc["kind"] in LOCATIONS:
        main = LOCATIONS[loc["kind"]]
    else:
        main = posixpath.basename((loc["path"] or next(iter((loc.get("paths") or {}).values()), "")).rstrip("/")) or "kok"
    stamp = time.strftime("%Y-%m-%d_%H.%M", time.localtime(job["finished"] or time.time()))
    return _safe_dirname(f"{who}_{main}_{stamp}")


def manifest(job: dict) -> list[dict]:
    root = os.path.join(job["_dir"], "data")
    files = []
    for base, dirs, names in os.walk(root):
        dirs.sort()
        for name in sorted(names):
            path = os.path.join(base, name)
            if os.path.isfile(path) and not os.path.islink(path):
                files.append({"path": os.path.relpath(path, root), "size": os.path.getsize(path)})
    return files


def local_file(job: dict, rel: str) -> str:
    root = os.path.realpath(os.path.join(job["_dir"], "data"))
    path = os.path.realpath(os.path.join(root, check_rel(rel)))
    if not path.startswith(root + "/") or not os.path.isfile(path):
        raise RemoteError("Dosya bulunamadı.")
    return path


class _QueueWriter:
    """zipfile/tarfile'ın yazdığını sınırlı kuyruğa parça parça aktarır (akış; geri basınçlı)."""

    def __init__(self, q: queue.Queue, stop: threading.Event):
        self.q, self.stop, self.buf, self.pos = q, stop, bytearray(), 0

    def write(self, data) -> int:
        if self.stop.is_set():
            raise OSError("istemci bağlantıyı kapattı")
        self.buf += data
        self.pos += len(data)
        if len(self.buf) >= CHUNK:
            self._put(bytes(self.buf))
            self.buf.clear()
        return len(data)

    def tell(self) -> int:
        return self.pos

    def flush(self) -> None:
        pass

    def _put(self, data: bytes) -> None:
        while not self.stop.is_set():
            try:
                self.q.put(data, timeout=1)
                return
            except queue.Full:
                continue
        raise OSError("istemci bağlantıyı kapattı")

    def close(self) -> None:
        if self.buf:
            self._put(bytes(self.buf))
            self.buf.clear()


def archive_producer(job: dict, fmt: str, q: queue.Queue, stop: threading.Event) -> None:
    """Toplananları ZIP (deflate, düşük sıkıştırma — işlemci tasarrufu) ya da tar.gz olarak akıtır.
    Bitişte kuyruğa None, hatada istisna nesnesi konur."""
    root = os.path.join(job["_dir"], "data")
    out = _QueueWriter(q, stop)
    try:
        if fmt == "zip":
            with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=1, allowZip64=True) as zf:
                for base, dirs, names in os.walk(root):
                    dirs.sort()
                    rel_base = os.path.relpath(base, root)
                    if rel_base != "." and not names and not dirs:
                        zf.writestr(rel_base + "/", b"")
                    for name in sorted(names):
                        path = os.path.join(base, name)
                        if os.path.isfile(path) and not os.path.islink(path):
                            zf.write(path, os.path.relpath(path, root))
        else:
            with tarfile.open(fileobj=out, mode="w|gz", compresslevel=1) as tar:
                for name in sorted(os.listdir(root)):
                    tar.add(os.path.join(root, name), arcname=name)
        out.close()
        q.put(None)
    except Exception as exc:  # istemci koptu ya da disk hatası: tüketiciye bildir
        if not stop.is_set():
            log.exception("arşiv akışı #%s", job["id"])
        try:
            q.put(exc, timeout=1)
        except queue.Full:
            pass


def discard(job: dict) -> None:
    """Toplanan verileri siler (pencere kapatıldı / teslim tamamlandı)."""
    if job["state"] != "running":
        _rmtree(job["_dir"])
        job["delivered"] = None
        job["discarded"] = True
