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

"""Cihazdan cihaza (ya da aynı cihazda) dosya/dizin kopyalama, ilerlemeli.

Kaynak cihazda `tar -c` ile seçilen öğeler akıtılır, hedef cihazda `tar -x` ile açılır; baytlar bu
süreçten geçer (iki SSH borusu arasında), sayılarak ilerleme hesaplanır. Toplam önceden kaynakta
`du -sb` ile ölçülür. Arşiv akışı başlık/dolgu içerdiğinden sayaç toplamı biraz aşabilir; iş bitene
dek ilerleme %99'da tutulur.

Sahiplik: hedef dizin root'a aitse (ör. /home'a bir ev dizini kopyalanıyorsa) özgün sahip/grup korunur
(sayısal; ETAP imajlarında hesapların uid'leri aynıdır). Değilse (ör. /home/ali/Masaüstü) kopyalanan her
şey hedef dizinin sahibine verilir — ali'nin dizinine kopyalanan dosyaları ali açabilsin. İzinler korunur.

Okunamayan tek dosya kopyalamayı düşürmez (kullanıcı isteği 2026-12-20): açık oturumun kilitli dosyaları (Windows NTUSER.DAT)
yüzünden kullanıcı klasörü hiç kopyalanamıyordu. Atlananlar sayılır ve adlarıyla bildirilir (job["skipped"], "skipped_names").
Linux'tan Windows'a: Windows'un kabul etmediği adlar uyarlanır (: ? * " < > | \\ → _, sondaki nokta/boşluk, con/nul gibi ayrılmış
adlar), boru/soket/aygıt dosyaları atlanır, yalnız büyük/küçük harfi farklı adlar (Windows'ta aynı dosya) bildirilir.
"""

from __future__ import annotations

import asyncio
import itertools
import json
import logging
import posixpath
import re
import time

from .remote import RemoteError, check_name, check_path, is_win, run, run_win, ssh_command, win_ssh_command
from .winput import WinPut

log = logging.getLogger("ankamon.files.copy")

CHUNK = 256 * 1024
KEEP = 30  # bellekte tutulan son kopyalama durumu sayısı
KEEP_NAMES = 50  # adı bildirilen en çok atlanan öğe (sayısı tam tutulur)

_SIZE = 'cd -- "$1" || exit 3; shift; du -sbc -- "$@" | tail -n 1 | cut -f 1'
_PACK = 'cd -- "$1" || exit 3; shift; export LC_ALL=C; exec tar -cf - -- "$@"'
# Hedef Windows: adlar Windows'a uyarlanır, açılamayacak türler atlanır. Bildirimler stderr'e «ankamon-<tür>: ad» olarak yazılır.
_PACK_FOR_WIN = r"""
cd -- "$1" || exit 3; shift
export LC_ALL=C
n=$#; while [ "$n" -gt 0 ]; do set -- "$@" "./$1"; shift; n=$((n - 1)); done
find "$@" \( -type p -o -type s -o -type b -o -type c \) -printf 'ankamon-atla: %p\n' >&2
uy() { sed -e 's,^\./,,' -e 's,[:*?"<>|\\],_,g' -e 's,[. ]\{1\,\}\(/\|$\),_\1,g'; }
find "$@" -print 2>/dev/null | sed -e 's,^\./,,' | grep -E '[:*?"<>|\\]|[. ](/|$)' | sed -e 's/^/ankamon-ad: /' >&2
find "$@" -print 2>/dev/null | uy | tr 'A-Z' 'a-z' | sort | uniq -d | sed -e 's/^/ankamon-ayni: /' >&2
find "$@" ! -type p ! -type s ! -type b ! -type c -print0 | tar -cf - --null --no-recursion \
  --transform='s,^\./,,S' --transform='s,[:*?"<>|\\],_,gS' --transform='s,[. ]\+\(/\|$\),_\1,gS' \
  --transform='s,\(^\|/\)\(con\|prn\|aux\|nul\|com[1-9]\|lpt[1-9]\)\(\.[^/]*\)\?\(/\|$\),\1\2_\3\4,giS' -T -
"""
_UNPACK = r"""
d=$1; shift
cd -- "$d" || { echo "Hedef dizin açılamadı: $d" >&2; exit 3; }
o=$(stat -c '%u:%g' .)
if [ "$o" = "0:0" ]; then
  tar -xpf - --same-owner --numeric-owner
else
  # Kaynakta okunamayıp atlanan öğe hedefte yoktur: yalnız açılanların sahibi değiştirilir.
  tar -xpf - --no-same-owner || exit
  for n; do if [ -e "$n" ] || [ -L "$n" ]; then chown -R -- "$o" "$n" || exit; fi; done
fi
"""

_ids = itertools.count(1)
jobs: dict[int, dict] = {}


def _prune() -> None:
    for job_id in sorted(jobs)[:-KEEP]:
        if jobs[job_id]["state"] != "running":
            jobs.pop(job_id, None)


def owned(job_id: int, username: str) -> dict | None:
    """Bu kullanıcının başlattığı kopyalama; yoksa ya da başkasınınsa None."""
    job = jobs.get(job_id)
    return job if job and job.get("_owner") == username else None


def start(src: dict, src_dir: str, names: list[str], dst: dict, dst_dir: str, on_done, owner: str = "") -> int:
    """Kopyalamayı arka planda başlatır, iş numarası döner. src/dst: {id, name, ip, user, password}.
    on_done(job) iş bittiğinde (başarılı/başarısız/iptal) çağrılır (kayıt için)."""
    src_dir = check_path(src_dir)
    dst_dir = check_path(dst_dir)
    names = [check_name(n) for n in names]
    if not names:
        raise RemoteError("Kopyalanacak öğe seçilmedi.")
    if src["id"] == dst["id"]:
        if src_dir == dst_dir:
            raise RemoteError("Kaynak ve hedef dizin aynı.")
        for n in names:
            inner = posixpath.join(src_dir, n)
            if dst_dir == inner or dst_dir.startswith(inner + "/"):
                raise RemoteError(f"Bir klasör kendi içine kopyalanamaz: {n}")
    job_id = next(_ids)
    job = {
        "id": job_id, "state": "running", "bytes": 0, "total": 0, "message": "Boyut hesaplanıyor…",
        "started": time.time(), "finished": None, "names": names,
        "src": {"id": src["id"], "name": src["name"], "dir": src_dir},
        "dst": {"id": dst["id"], "name": dst["name"], "dir": dst_dir},
        "skipped": 0, "skipped_names": [], "note": "",
        "_procs": [], "_cancel": False, "_owner": owner,
    }
    jobs[job_id] = job
    _prune()
    asyncio.ensure_future(_run(job, src, dst, on_done))
    return job_id


def cancel(job_id: int) -> bool:
    job = jobs.get(job_id)
    if not job or job["state"] != "running":
        return False
    job["_cancel"] = True
    for proc in job["_procs"]:
        if proc.returncode is None:
            proc.kill()
    return True


def public(job: dict) -> dict:
    return {k: v for k, v in job.items() if not k.startswith("_")}


async def _run(job: dict, src: dict, dst: dict, on_done) -> None:
    try:
        if is_win(src):
            total = await run_win(src, "size", {"ANKAMON_YOL": job["src"]["dir"], "ANKAMON_ADLAR": json.dumps(job["names"])},
                                  timeout=300)
        else:
            total = await run(src, _SIZE, job["src"]["dir"], *job["names"], timeout=120)
        job["total"] = int(total.decode().strip() or 0)
        job["message"] = "Kopyalanıyor…"
        await _relay(job, src, dst)
        if job["_cancel"]:
            raise RemoteError("İptal edildi.")
        job["state"] = "done"
        job["bytes"] = max(job["bytes"], job["total"])
        job["message"] = f"Tamamlandı; {job['skipped']} öğe kopyalanamadı." if job["skipped"] else "Tamamlandı."
    except RemoteError as exc:
        job["state"] = "cancelled" if job["_cancel"] else "failed"
        job["message"] = str(exc)
    except Exception as exc:  # beklenmeyen: günlüğe yaz, kullanıcıya kısa ileti
        log.exception("kopyalama #%s", job["id"])
        job["state"] = "failed"
        job["message"] = f"Beklenmeyen hata: {exc}"[:300]
    finally:
        job["finished"] = time.time()
        job["_procs"] = []
        try:
            await asyncio.to_thread(on_done, public(job))
        except Exception:
            log.exception("kopyalama kaydı yazılamadı")


async def _relay(job: dict, src: dict, dst: dict) -> None:
    if is_win(src):
        cmd_out, env_out = await asyncio.to_thread(win_ssh_command, src, "pack", {"ANKAMON_YOL": job["src"]["dir"], "ANKAMON_ADLAR": json.dumps(job["names"])})
    else:
        cmd_out, env_out = ssh_command(src, _PACK_FOR_WIN if is_win(dst) else _PACK, job["src"]["dir"], *job["names"])
    reader = await asyncio.create_subprocess_exec(
        *cmd_out, stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE, env=env_out)
    # stderr akış sürerken okunur: çok sayıda atlanan dosyanın satırları boruyu doldurup kopyalamayı kilitlemesin.
    errors = asyncio.ensure_future(reader.stderr.read())
    if is_win(dst):
        await _relay_to_win(job, reader, errors, dst)
        return
    cmd_in, env_in = ssh_command(dst, _UNPACK, job["dst"]["dir"], *job["names"])
    writer = await asyncio.create_subprocess_exec(
        *cmd_in, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.DEVNULL,
        stderr=asyncio.subprocess.PIPE, env=env_in)
    job["_procs"] = [reader, writer]
    try:
        while True:
            chunk = await reader.stdout.read(CHUNK)
            if not chunk:
                break
            writer.stdin.write(chunk)
            await writer.stdin.drain()
            job["bytes"] += len(chunk)
    except (BrokenPipeError, ConnectionResetError):
        pass  # hedef erken kapandı: aşağıda çıkış kodundan anlaşılır
    finally:
        if writer.stdin and not writer.stdin.is_closing():
            writer.stdin.close()
    rc_out = await reader.wait()
    rc_in = await writer.wait()
    err_out = (await errors).decode("utf-8", "replace")
    err_in = (await writer.stderr.read()).decode("utf-8", "replace")
    if job["_cancel"]:
        return
    if rc_in != 0:
        raise _fail("Hedef", rc_in, err_in)
    _source_result(job, rc_out, err_out)


async def _relay_to_win(job: dict, reader, errors, dst: dict) -> None:
    """Hedef Windows: arşiv önce SFTP ile geçici dosyaya yazılır, tamamsa açılır (bkz. winput.py)."""
    job["_procs"] = [reader]
    put = None
    try:
        put = await asyncio.to_thread(WinPut, dst, "kopya", job["_procs"].append)
        while chunk := await reader.stdout.read(CHUNK):
            await asyncio.to_thread(put.write, chunk)
            job["bytes"] += len(chunk)
        rc_out = await reader.wait()
        err_out = (await errors).decode("utf-8", "replace")
        if job["_cancel"]:
            await asyncio.to_thread(put.abort)
            return
        _source_result(job, rc_out, err_out)   # hata fırlatırsa aşağıda geçici dosya silinir
        job["message"] = "Hedefte açılıyor…"
        name = await asyncio.to_thread(put.close)
    except BaseException as exc:
        if reader.returncode is None:
            reader.kill()
        if put:
            await asyncio.to_thread(put.abort)
        if job["_cancel"]:
            return
        if isinstance(exc, RemoteError) and not str(exc).startswith("Kaynak"):
            raise RemoteError(f"Hedef: {exc}") from exc
        raise
    cmd, env = await asyncio.to_thread(win_ssh_command, dst, "unpack", {"ANKAMON_YOL": job["dst"]["dir"], "ANKAMON_GIRDI": name})
    proc = await asyncio.create_subprocess_exec(
        *cmd, stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.PIPE, env=env)
    job["_procs"] = [proc]
    err = (await proc.stderr.read()).decode("utf-8", "replace")
    rc = await proc.wait()
    if rc != 0 and not job["_cancel"]:
        skipped = _skipped(_TARGET_SKIP, err)
        if skipped is None or not skipped:
            raise _fail("Hedef", rc, err)
        _add_skipped(job, skipped)


# Tek öğenin atlandığını bildiren satırlar: kendi Windows tar yazıcımız, GNU tar (LC_ALL=C), find ve _PACK_FOR_WIN.
_SOURCE_SKIP = re.compile(r"^(?:tar: (?P<a>.+): (?:okunamadı|bulunamadı|Cannot (?:stat|open|read|savedir).*|Read error.*|"
                          r"[Ff]ile (?:changed|removed|shrank).*|socket ignored)|find: [‘'](?P<b>.+)[’']: .*|ankamon-atla: (?P<c>.+))$")
# Hedefte bsdtar: dosya başına hata. Disk dolması öğe hatası değildir, kopyalama başarısız sayılır.
# Satırın başında «tar.exe: » her zaman yoktur (eski bsdtar 3.3.2 sembolik bağ kuramayınca «ad: Can't create …» yazar).
_TARGET_SKIP = re.compile(r"^(?:tar(?:\.exe)?: )?(?P<a>(?!tar(?:\.exe)?:).+?): (?!.*No space)(?:Can't|Can’t|Cannot|Could not|Failed to) .*$")
_IGNORED = re.compile(r"^(?:tar(?:\.exe)?: (?:Exiting with failure status|Error exit delayed|Removing leading).*|#< CLIXML.*|<Objs .*|"
                      r"ankamon-(?:ad|ayni): .*)$")


def _skipped(pattern: re.Pattern, err: str) -> list[str] | None:
    """Hata çıktısındaki atlanan öğe adları; tanınmayan bir satır varsa None (hata tek öğeyle sınırlı değil)."""
    names = []
    for line in err.splitlines():
        line = line.strip()
        if not line or _IGNORED.match(line):
            continue
        m = pattern.match(line)
        if not m:
            return None
        names.append(next(g for g in m.groups() if g).removeprefix("./"))
    return names


def _add_skipped(job: dict, names: list[str]) -> None:
    job["skipped"] += len(names)
    job["skipped_names"] = (job["skipped_names"] + names)[:KEEP_NAMES]


def _source_result(job: dict, rc: int, err: str) -> None:
    """Kaynak tarafın sonucu: atlananları ve ad uyarlamalarını işe yazar; kopyalama sürdürülemeyecek bir hataysa RemoteError."""
    skipped = _skipped(_SOURCE_SKIP, err)
    if rc != 0 and (rc not in (1, 2) or not skipped):
        raise _fail("Kaynak", rc, err)
    if skipped and set(job["names"]) <= set(skipped):
        raise RemoteError("Kaynak: seçilen öğelerin hiçbiri okunamadı (kullanımda ya da erişim yok).")
    _add_skipped(job, skipped or [])
    renamed = [l[12:] for l in err.splitlines() if l.startswith("ankamon-ad: ")]
    same = [l[14:] for l in err.splitlines() if l.startswith("ankamon-ayni: ")]
    notes = []
    if renamed:
        notes.append(f"{len(renamed)} ad Windows'a uyarlandı (ör. «{posixpath.basename(renamed[0])}»)")
    if same:
        notes.append(f"{len(same)} ad yalnız büyük/küçük harfle ayrılıyordu, Windows'ta yalnız biri kaldı (ör. «{posixpath.basename(same[0])}»)")
    job["note"] = "; ".join(notes)


def _fail(side: str, rc: int, err: str) -> RemoteError:
    if rc == 255:
        return RemoteError(f"{side} cihaza uzaktan yönetim bağlantısıyla ulaşılamadı.")
    lines = [line for line in err.strip().splitlines() if line.strip() and not line.startswith("#< CLIXML")]
    return RemoteError(f"{side}: " + (lines[-1][:250] if lines else f"çıkış {rc}"))
