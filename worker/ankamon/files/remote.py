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

"""Cihazlara SSH ile dosya işlemleri (listeleme, silme, ad değiştirme, klasör oluşturma).

Bağlantılar OpenSSH ControlMaster ile cihaz başına paylaşılır: ilk komut asıl bağlantıyı açar (parola
sshpass ile), sonrakiler aynı bağlantı üzerinde ~20 ms'de çalışır — gezinirken her tıklamada yeni bir
SSH el sıkışması (~0,5 sn) olmaz. Ortak bağlantı boşta CONTROL_PERSIST saniye sonra kendiliğinden kapanır.

Cihazda çalışan her betik `sh -c '<betik>' sh <arg>…` biçiminde çağrılır: yollar/adlar betiğe metin olarak
gömülmez, konumsal argüman olarak geçer (tırnak/boşluk/özel karakter güvenli).
"""

from __future__ import annotations

import asyncio
import json
import os
import posixpath
import shlex

from .. import platforms

CM_DIR = "/run/ankamon/files"
CONTROL_PERSIST = int(os.environ.get("FILES_SSH_PERSIST", "300"))

_SSH_OPTS = [
    "-T",
    "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null", "-o", "LogLevel=ERROR",
    "-o", "ConnectTimeout=8", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=3",
    "-o", "PubkeyAuthentication=no", "-o", "PreferredAuthentications=password,keyboard-interactive",
    "-o", "ControlMaster=auto", "-o", f"ControlPath={CM_DIR}/%C", "-o", f"ControlPersist={CONTROL_PERSIST}",
]


class RemoteError(Exception):
    """Kullanıcıya gösterilebilir (Türkçe) hata."""


def check_path(path: str) -> str:
    """Mutlak, normalize edilmiş yol döner; göreli ya da NUL içeren yolu reddeder."""
    if not isinstance(path, str) or not path.startswith("/") or "\0" in path:
        raise RemoteError("Geçersiz yol.")
    return posixpath.normpath(path) if path != "/" else "/"


def check_name(name: str) -> str:
    """Tek bir dizin girdisi adı: boş, ".", "..", "/" ya da NUL içeremez."""
    if not isinstance(name, str) or name in ("", ".", "..") or "/" in name or "\0" in name or len(name) > 255:
        raise RemoteError("Geçersiz ad.")
    return name


# --- Windows ailesi (kullanıcı isteği 2026-12-13): betikler eklentide (ext/windows/session/files_*.ps1), çekirdek ailenin
# betiğini platforms.ext_session_script ile bulur. Yollar arayüzde POSIX biçimindedir ("/" sürücüler, "/home" = C:\Users,
# "/C:/…"); çevirisini betiğin kendisi yapar (files_common.ps1 VP). Değerler ortam değişkeni olarak base64'le gider.

def is_win(access: dict) -> bool:
    return (access.get("family") or "linux") != "linux"


_WIN_NAME_BAD = set('<>:"/\\|?*')


def check_win_name(name: str) -> str:
    check_name(name)
    if any(c in _WIN_NAME_BAD or ord(c) < 32 for c in name) or name != name.rstrip(" .") or name != name.strip():
        raise RemoteError("Windows'ta ad şu karakterleri içeremez ya da nokta/boşlukla bitemez: < > : \" / \\ | ? *")
    return name


# cmd.exe varsayılan kabuklu cihazda komut satırı 8191 karakterdir (PowerShell kabuğunda 32K). -EncodedCommand ile sığmayan betik
# hash adıyla C:\ProgramData\Ankamon\fs altına bir kez yazılır (cihaz başına, oturumda bir kez) ve -File ile çalıştırılır; ortam
# değerleri tek base64 JSON bağımsız değişkeniyle gider. Yazma engelliyse (yetki yok) hata kullanıcıya gösterilir.
_STAGE_LIMIT = 7600
_STAGE_DIR = "C:\\ProgramData\\Ankamon\\fs"
_STAGED: set[tuple[str, str]] = set()
_STAGE_PRELUDE = (
    "$ProgressPreference = 'SilentlyContinue'\n" + platforms.POWERSHELL_UTF8 + "\n"
    "if ($args.Count) { $e = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($args[0])) | ConvertFrom-Json\n"
    "  foreach ($p in $e.PSObject.Properties) { [Environment]::SetEnvironmentVariable($p.Name, [string]$p.Value, 'Process') } }\n")


# Girdisi SFTP ile geçici dosyaya konan işlemler (ANKAMON_GIRDI — bkz. winput.py).
_WIN_INPUT_OPS = {"distribute": "ANKAMON_LISTE", "unpack": "Girdi", "restore": "Girdi", "collect_pack": "Girdi", "remove": "Girdi",
                  "revert": "ANKAMON_GIRDI"}


def _win_code(access: dict, op: str) -> str:
    from ..executor import session_family
    family, disabled = access.get("family"), access.get("disabled") or frozenset()
    common = session_family.script_body("files_common", family, disabled)
    body = session_family.script_body("files_" + op, family, disabled)
    if common is None or body is None:
        raise RemoteError("Windows dosya işlevi bulunamadı: Windows eklentisi kurulu ve etkin olmalı.")
    if op in _WIN_INPUT_OPS and _WIN_INPUT_OPS[op] not in body:   # eski eklenti girdiyi standart girdiden bekler (bkz. winput.py)
        raise RemoteError("Windows eklentisi bu Ankamon sürümü için eski: eklentiyi güncelleyin.")
    if op in ("pack", "collect_pack", "backup"):   # kendi tar yazıcımız (bsdtar ANSI kod sayfasına bağlı — bkz. files_tarw.ps1)
        common += "\n" + (session_family.script_body("files_tarw", family, disabled) or "")
    # Yalnız yorum olan satırlar atılır: komut satırı sınırı betiğin koduna kalsın.
    return "\n".join(l for l in (common + "\n" + body).splitlines() if l.strip() and not l.lstrip().startswith("#"))


def _stage(access: dict, name: str, code: str) -> None:
    """Betiği cihazda (yoksa) yazar; engelleyici (ssh) — eşzamansız çağıranlar iş parçacığında çağırır."""
    key = (access["ip"], name)
    if key in _STAGED:
        return
    import base64
    import subprocess
    from ..executor import session_family
    data = base64.b64encode(b"\xef\xbb\xbf" + (_STAGE_PRELUDE + code).encode("utf-8")).decode("ascii")
    body = (f"$d = '{_STAGE_DIR}'; New-Item -ItemType Directory -Force $d | Out-Null; $f = Join-Path $d '{name}'\n"
            f"if (-not (Test-Path -LiteralPath $f)) {{ [IO.File]::WriteAllBytes($f, [Convert]::FromBase64String('{data}')) }}\n")
    command, stdin = session_family.stdin_command(access.get("family"), body)
    cmd = ["sshpass", "-e", "ssh", *_SSH_OPTS, f"{access['user']}@{access['ip']}", command]
    proc = subprocess.run(cmd, input=stdin.encode(), capture_output=True, timeout=60,
                          env={"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "SSHPASS": access["password"]})
    if proc.returncode != 0:
        raise _error(proc.returncode, _win_stderr(proc.stderr))
    _STAGED.add(key)


def win_ssh_command(access: dict, op: str, env: dict | None = None) -> tuple[list[str], dict]:
    """Windows cihazda ext/<ad>/session/files_<op>.ps1 betiğini çalıştıran sshpass+ssh komutu (stdin boş kalır: unpack tar
    akışını okur). Betik yoksa (Windows eklentisi kapalı/yüklü değil) RemoteError. Komut satırına sığmayan betik cihaza yazılır
    (ilk çağrıda ssh yapar: eşzamansız kodda asyncio.to_thread ile çağırın)."""
    import base64
    import hashlib
    from ..executor import session_family
    code = _win_code(access, op)
    command = platforms.powershell_command(session_family.powershell_payload(code, env))
    if len(command) > _STAGE_LIMIT:
        name = f"files_{op}_{hashlib.sha1(code.encode('utf-8')).hexdigest()[:12]}.ps1"
        _stage(access, name, code)
        arg = base64.b64encode(json.dumps(env or {}).encode("utf-8")).decode("ascii")
        command = (f'powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "{_STAGE_DIR}\\{name}" {arg}'
                   "\nexit $LASTEXITCODE")
    cmd = ["sshpass", "-e", "ssh", *_SSH_OPTS, f"{access['user']}@{access['ip']}", command]
    return cmd, {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "SSHPASS": access["password"]}


async def run_win(access: dict, op: str, env: dict | None = None, timeout: float = 60) -> bytes:
    cmd, senv = await asyncio.to_thread(win_ssh_command, access, op, env)
    proc = await asyncio.create_subprocess_exec(
        *cmd, stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE, env=senv,
    )
    try:
        out, err = await asyncio.wait_for(proc.communicate(), timeout=timeout)
    except asyncio.TimeoutError:
        proc.kill()
        raise RemoteError(f"Zaman aşımı ({int(timeout)} sn).")
    if proc.returncode != 0:
        raise _error(proc.returncode, _win_stderr(err))
    return out


def _win_stderr(err: bytes) -> str:
    """PowerShell'in CLIXML (#< CLIXML) hata akışı dahil, okunur son satırlar."""
    from ..executor.session_family import error_text
    return error_text(err.decode("utf-8-sig", "replace"))


async def _win_listdir(access: dict, path: str) -> dict:
    out = await run_win(access, "list", {"ANKAMON_YOL": path}, timeout=30)
    try:
        data = json.loads(out.decode("utf-8-sig"))
    except ValueError:
        raise RemoteError("Windows dizin listesi okunamadı.")
    items = []
    for it in data.get("items") or []:
        items.append({
            "name": it["name"], "type": "dir" if it.get("type") == "dir" else ("link" if it.get("link") else "file"),
            "link": bool(it.get("link")), "size": int(it.get("size") or 0), "user": "", "group": "",
            "mode": it.get("attr") or "", "octal": "", "mtime": int(it.get("mtime") or 0),
        })
    return {"path": path, "real": data.get("real") or path, "owner": data.get("owner") or "", "group": "", "mode": "",
            "items": items}


def ssh_command(access: dict, script: str, *args: str) -> tuple[list[str], dict]:
    """sshpass+ssh komut satırı ve ortamı. access: {ip, user, password}."""
    remote = "sh -c " + shlex.quote(script) + " sh " + " ".join(shlex.quote(a) for a in args)
    cmd = ["sshpass", "-e", "ssh", *_SSH_OPTS, f"{access['user']}@{access['ip']}", remote]
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "SSHPASS": access["password"]}
    return cmd, env


def _error(rc: int, err: str) -> RemoteError:
    if rc == 5:
        return RemoteError("Uzaktan yönetim bağlantısında parola reddedildi.")
    if rc == 255:
        return RemoteError("Cihaza uzaktan yönetim bağlantısıyla ulaşılamadı.")
    lines = [line for line in err.strip().splitlines() if line.strip()]
    return RemoteError(lines[-1][:300] if lines else f"İşlem başarısız (çıkış {rc}).")


async def run(access: dict, script: str, *args: str, timeout: float = 60) -> bytes:
    """Betiği cihazda çalıştırır; başarıda stdout döner, başarısızlıkta RemoteError fırlatır."""
    cmd, env = ssh_command(access, script, *args)
    proc = await asyncio.create_subprocess_exec(
        *cmd, stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE, env=env,
    )
    try:
        out, err = await asyncio.wait_for(proc.communicate(), timeout=timeout)
    except asyncio.TimeoutError:
        proc.kill()
        raise RemoteError(f"Zaman aşımı ({int(timeout)} sn).")
    if proc.returncode != 0:
        raise _error(proc.returncode, err.decode("utf-8", "replace"))
    return out


# Dizin listesi: girdi başına "tür\thedef türü\tboyut\tsahip\tgrup\tizin(sekizlik)\tmtime\tad\0".
# Sahip/grup adları cihazın kendi kullanıcı veritabanından çözülür (sayısal uid değil). İlk satır
# dizinin kendisi (sahip/grup/izin + gerçek yol).
_LIST = r"""
cd -- "$1" 2>/dev/null || { echo "Dizin açılamadı: $1" >&2; exit 3; }
printf '%s\t%s\t%s\t%s\0' "$(stat -c '%U' .)" "$(stat -c '%G' .)" "$(stat -c '%a' .)" "$(pwd -P)"
find . -mindepth 1 -maxdepth 1 -printf '%y\t%Y\t%s\t%u\t%g\t%m\t%T@\t%f\0' 2>/dev/null
exit 0
"""


async def listdir(access: dict, path: str) -> dict:
    path = check_path(path)
    if is_win(access):
        return await _win_listdir(access, path)
    out = await run(access, _LIST, path, timeout=30)
    records = out.split(b"\0")
    head = records[0].decode("utf-8", "replace").split("\t")
    items = []
    for rec in records[1:]:
        if not rec:
            continue
        parts = rec.decode("utf-8", "replace").split("\t", 7)
        if len(parts) != 8:
            continue
        kind, target, size, user, group, mode, mtime, name = parts
        is_dir = kind == "d" or (kind == "l" and target == "d")
        items.append({
            "name": name,
            "type": "dir" if is_dir else ("link" if kind == "l" else "file"),
            "link": kind == "l",
            "size": int(size) if size.isdigit() else 0,
            "user": user,
            "group": group,
            "mode": _mode_text(kind, mode),
            "octal": mode,
            "mtime": int(float(mtime)) if mtime.replace(".", "", 1).isdigit() else 0,
        })
    return {
        "path": path,
        "real": head[3] if len(head) > 3 else path,
        "owner": head[0] if head else "",
        "group": head[1] if len(head) > 1 else "",
        "mode": _mode_text("d", head[2]) if len(head) > 2 else "",
        "items": items,
    }


# Yalnız alt dizin adları (dizin seçici — kullanıcı isteği 2026-12-24, ör. antivirüs «Dizin tara» gezgini): ilk kayıt gerçek
# yol, sonra her alt dizinin (dizini gösteren bağlantı dahil) adı; NUL ayraçlı. Dosyalar ve ayrıntılar okunmaz: büyük dizinde hızlı.
_DIRS = r"""
cd -- "$1" 2>/dev/null || { echo "Dizin açılamadı: $1" >&2; exit 3; }
printf '%s\0' "$(pwd -P)"
find . -mindepth 1 -maxdepth 1 \( -type d -o -xtype d \) -printf '%f\0' 2>/dev/null
exit 0
"""

DIRS_LIMIT = 2000   # bir dizinde gösterilen en çok alt dizin (fazlası «truncated»)


async def listdirs(access: dict, path: str) -> dict:
    """Dizin seçicinin listesi: {path, real, family, dirs:[ad…] (sıralı), truncated}. Windows'ta «/» sürücülerdir, «real»
    C:/… biçimindedir; betik Windows eklentisinde (session/files_dirs.ps1 — yoksa eski eklentinin files_list'i süzülür)."""
    path = check_path(path)
    family = access.get("family") or "linux"
    if is_win(access):
        from ..executor import session_family
        if session_family.script_body("files_dirs", access.get("family"), access.get("disabled") or frozenset()) is not None:
            out = await run_win(access, "dirs", {"ANKAMON_YOL": path}, timeout=30)
            try:
                data = json.loads(out.decode("utf-8-sig"))
            except ValueError:
                raise RemoteError("Windows dizin listesi okunamadı.")
            names = [str(d) for d in (data.get("dirs") or [])]
            real = data.get("real") or path
        else:
            full = await _win_listdir(access, path)
            names = [it["name"] for it in full["items"] if it["type"] == "dir"]
            real = full["real"]
    else:
        records = (await run(access, _DIRS, path, timeout=30)).split(b"\0")
        real = records[0].decode("utf-8", "replace") or path
        names = [r.decode("utf-8", "replace") for r in records[1:] if r]
    names.sort(key=lambda n: (n.startswith("."), n.casefold()))
    return {"path": path, "real": real, "family": family, "dirs": names[:DIRS_LIMIT], "truncated": len(names) > DIRS_LIMIT}


def _mode_text(kind: str, octal: str) -> str:
    """"755" → "drwxr-xr-x" (ls -l biçimi; özel bitler s/t olarak)."""
    try:
        m = int(octal, 8)
    except ValueError:
        return octal
    text = {"d": "d", "l": "l"}.get(kind, "-")
    for shift, special, ch in ((6, 0o4000, "s"), (3, 0o2000, "s"), (0, 0o1000, "t")):
        bits = (m >> shift) & 7
        x = bits & 1
        sp = m & special
        text += ("r" if bits & 4 else "-") + ("w" if bits & 2 else "-")
        text += (ch if x else ch.upper()) if sp else ("x" if x else "-")
    return text


_PROTECTED = {"/", "/bin", "/boot", "/dev", "/etc", "/home", "/lib", "/lib64", "/proc", "/root", "/run",
              "/sbin", "/sys", "/tmp", "/usr", "/var"}


async def delete(access: dict, paths: list[str]) -> None:
    paths = [check_path(p) for p in paths]
    if not paths:
        raise RemoteError("Silinecek öğe seçilmedi.")
    if is_win(access):
        await run_win(access, "delete", {"ANKAMON_YOLLAR": json.dumps(paths)}, timeout=300)
        return
    bad = [p for p in paths if p in _PROTECTED]
    if bad:
        raise RemoteError(f"Sistem dizini silinemez: {bad[0]}")
    await run(access, 'rm -rf -- "$@"', *paths, timeout=300)


async def rename(access: dict, path: str, new_name: str) -> str:
    path = check_path(path)
    if is_win(access):
        new_name = check_win_name(new_name)
        await run_win(access, "rename", {"ANKAMON_YOL": path, "ANKAMON_AD": new_name}, timeout=30)
        return posixpath.join(posixpath.dirname(path), new_name)
    new_name = check_name(new_name)
    if path in _PROTECTED:
        raise RemoteError("Sistem dizininin adı değiştirilemez.")
    target = posixpath.join(posixpath.dirname(path), new_name)
    # -n + varlık denetimi: aynı adlı bir öğenin üzerine yazılmaz.
    await run(access, '[ -e "$2" ] && { echo "Bu adda bir öğe zaten var." >&2; exit 4; }; mv -n -T -- "$1" "$2"',
              path, target, timeout=30)
    return target


async def mkdir(access: dict, parent: str, name: str) -> str:
    parent = check_path(parent)
    if is_win(access):
        name = check_win_name(name)
        await run_win(access, "mkdir", {"ANKAMON_YOL": parent, "ANKAMON_AD": name}, timeout=30)
        return posixpath.join(parent, name)
    name = check_name(name)
    target = posixpath.join(parent, name)
    # Yeni klasör, içinde oluşturulduğu dizinin sahibine verilir (ör. /home/ali altında ali:ali).
    await run(access, 'mkdir -- "$2" && chown --reference="$1" -- "$2"', parent, target, timeout=30)
    return target
