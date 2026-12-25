# SPDX-FileCopyrightText: 2026 Özgür Koca
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Yedekle/Geri al ▸ Taşınabilir Disk (kullanıcı isteği 2026-12-22): istemciye taşınabilir disk yedekleme servisi kurar, sınar,
durumunu okur ve kaldırır.

Görevler (backend JobsApi, runner/device_media_jobs.py):
- ``removable_test``    : ayarla bağlantı ve yazma testi. Servis kurulu değilse istemcide iz bırakmaz (sınamadan sonra temizlenir).
- ``removable_install`` : sınar, geçerse servisi kurar/günceller; ayar ``removable_backups`` tablosuna yazılır (göç 127).
- ``removable_remove``  : servisi, programı, ayarı, anahtarı, durumu ve geçici dosyaları siler; istenirse hedefteki yedekleri de
                          (params.delete_backups). Cihaz başlangıç durumuna döner; tablo satırı silinir.
- ``removable_status``  : istemcideki durum JSON'u (sessiz — arayüz okur).

İstemci tarafı: Linux'ta ``removable_agent.py`` (systemd servisi «ankamon-tasinabilir», bkz. _LINUX_SETUP); Windows'ta windows
eklentisinin ``session/removable_setup.ps1`` + ``session/removable_agent.ps1`` (SYSTEM zamanlanmış görevi). Arşivi 7-Zip yapar
(parola: AES-256, «dosya listesini gizle»: -mhe=on); ikili Ankamon'un 7-Zip önbelleğinden (executor/sevenzip_cache.py) iner.

Hedef türleri: ``local`` (istemcinin kendi diski), ``ssh`` (SFTP; istemcide üretilen anahtarla), ``smb`` (Samba/Windows paylaşımı),
``ftp``. Başka bir Ankamon cihazı SSH hedefi seçilince (target.device_id) o cihazda «ankamonyedek» hesabı açılır, istemcinin
anahtarı yalnız SFTP'ye izin verecek biçimde yetkilendirilir, hedef dizine yazma izni verilir (provision_target). Dış SSH sunucusunda
parola verilirse anahtar bir kez o parolayla eklenir (_authorize_with_password); parolalar istemcide 0600 ayar dosyasında durur.
"""

from __future__ import annotations

import base64
import copy
import gzip
import json
import os
import re
import shlex
import subprocess

from .. import platforms
from . import ansible_gate, session_family, sevenzip_cache
from .accounts import gate_result

SERVICE = "ankamon-tasinabilir"
TARGET_USER = "ankamonyedek"
KINDS = ("local", "ssh", "smb", "ftp")
PERIODS = ("hour", "day", "week", "month")
LEVELS = (1, 3, 5, 7, 9)
AGENT_PATH = os.path.join(os.path.dirname(__file__), "removable_agent.py")
_HOST_RE = re.compile(r"^[A-Za-z0-9._:-]{1,253}$")
_BAD_PATH = re.compile(r'["\x00-\x1f]')


class ConfigError(ValueError):
    pass


def _s(value, limit: int = 300) -> str:
    return str(value if value is not None else "").strip()[:limit]


def _num(value, lo: float, hi: float) -> float:
    try:
        v = float(value or 0)
    except (TypeError, ValueError):
        v = 0
    return max(lo, min(hi, v))


def normalize(cfg, stored: dict | None = None) -> dict:
    """Arayüzden gelen ayarı doğrular. Parola alanı None/eksikse kayıtlı ayardaki parola korunur (arayüz parolayı geri okumaz)."""
    stored = stored or {}
    if not isinstance(cfg, dict):
        raise ConfigError("Ayar eksik.")
    period = cfg.get("period") if cfg.get("period") in PERIODS else "day"
    crit = cfg.get("criteria") if isinstance(cfg.get("criteria"), dict) else {}
    criteria = {"include": _s(crit.get("include"), 1000), "exclude": _s(crit.get("exclude"), 1000),
                "labels": _s(crit.get("labels"), 300), "max_file_mb": _num(crit.get("max_file_mb"), 0, 10 ** 7),
                "max_disk_gb": _num(crit.get("max_disk_gb"), 0, 10 ** 6)}
    arc = cfg.get("archive") if isinstance(cfg.get("archive"), dict) else {}
    s_arc = stored.get("archive") or {}
    level = int(arc.get("level") or 5)
    protect = bool(arc.get("protect"))
    password = arc.get("password")
    if password is None:
        password = s_arc.get("password") or ""
    password = str(password)
    if protect and not password:
        raise ConfigError("Arşiv parolası girilmedi.")
    # Çift tırnak ve satır sonu yok: Windows'ta parola 7-Zip/net.exe komut satırına tırnak içinde gider.
    if protect and (re.search(r'["\x00-\x1f]', password) or len(password) > 200):
        raise ConfigError("Arşiv parolasında çift tırnak (\") ya da denetim karakteri kullanılamaz.")
    archive = {"level": level if level in LEVELS else 5, "protect": protect, "password": password if protect else "",
               "hide_names": protect and bool(arc.get("hide_names"))}

    t = cfg.get("target") if isinstance(cfg.get("target"), dict) else {}
    s_t = stored.get("target") or {}
    kind = t.get("kind")
    if kind not in KINDS:
        raise ConfigError("Yedek hedefi seçilmedi.")
    path = _s(t.get("path"), 400)
    if _BAD_PATH.search(path):
        raise ConfigError("Hedef yolunda geçersiz karakter var.")
    target = {"kind": kind, "path": path}
    if kind == "local" and not path:
        raise ConfigError("Hedef dizin girilmedi.")
    if kind != "local":
        host = _s(t.get("host"), 253)
        device_id = t.get("device_id")
        target["device_id"] = int(device_id) if kind == "ssh" and str(device_id or "").isdigit() else None
        if not target["device_id"] and not _HOST_RE.match(host):
            raise ConfigError("Hedef sunucu adresi geçersiz.")
        target["host"] = host
        default_port = {"ssh": 22, "smb": 445, "ftp": 21}[kind]
        target["port"] = int(_num(t.get("port") or default_port, 1, 65535))
        user = _s(t.get("user"), 128)
        if re.search(r"[:\s\"\\/]", user.replace("\\", "") if kind == "smb" else user):
            raise ConfigError("Hedef kullanıcı adı geçersiz.")
        target["user"] = TARGET_USER if target.get("device_id") else user
        pw = t.get("password")
        same = s_t.get("kind") == kind and s_t.get("host") == host and s_t.get("user") == user
        if pw is None:
            pw = s_t.get("password") if same else ""
        target["password"] = "" if target.get("device_id") else str(pw or "")
        if re.search(r'["\x00-\x1f]', target["password"]) or len(target["password"]) > 200:
            raise ConfigError("Hedef parolasında çift tırnak (\") ya da denetim karakteri kullanılamaz.")
        if kind == "ssh" and not path:
            raise ConfigError("Hedef dizin girilmedi.")
        if kind == "smb":
            share = _s(t.get("share"), 80)
            if not share or re.search(r'[\\/"\x00-\x1f]', share):
                raise ConfigError("Samba paylaşım adı geçersiz.")
            target["share"] = share
            target["domain"] = _s(t.get("domain"), 64)
        if kind == "ftp":
            target["tls"] = bool(t.get("tls"))
    out = {"period": period, "criteria": criteria, "archive": archive, "target": target}
    tests = cfg.get("test_devices") if isinstance(cfg.get("test_devices"), list) else stored.get("test_devices") or []
    tests = [x for x in tests if isinstance(x, str) and re.match(r"^(/dev/[A-Za-z0-9/_-]{1,40}|[A-Za-z]:)$", x)][:5]
    if tests:
        out["test_devices"] = tests    # yalnız sınama: çıkarılabilir sayılacak ek aygıt (Linux /dev/loopN, Windows sürücü harfi)
    return out


def public(cfg: dict | None) -> dict | None:
    """Ayarın dışarı verilen biçimi: parolalar yerine has_password."""
    if not cfg:
        return None
    out = copy.deepcopy(cfg)
    for part in ("archive", "target"):
        sec = out.get(part) or {}
        sec["has_password"] = bool(sec.pop("password", ""))
    out.pop("previous_targets", None)
    return out


def _ssh_id(t: dict) -> tuple:
    """SSH hedefinin kimliği (aynı yetki): Ankamon cihazı ise cihaz no, değilse sunucu + port + kullanıcı."""
    if t.get("device_id"):
        return ("cihaz", int(t["device_id"]))
    return ("sunucu", t.get("host"), int(t.get("port") or 22), t.get("user"))


def _ssh_targets(stored: dict | None) -> list[dict]:
    """İstemcinin anahtarının yetkili olduğu bütün SSH hedefleri: şimdiki + hedef değiştikçe biriken eskiler (previous_targets).
    Eski hedeflerin yetkisi kaldırmaya dek korunur (kullanıcı isteği 2026-12-22): «yedekleri de sil» oradaki yedekleri de silebilsin."""
    out: list[dict] = []
    for t in [(stored or {}).get("target") or {}] + list((stored or {}).get("previous_targets") or []):
        if t.get("kind") == "ssh" and not any(_ssh_id(t) == _ssh_id(x) and t.get("path") == x.get("path") for x in out):
            out.append(t)
    return out


def _revoke_all(conn, stored: dict | None, pub: str, did: int, user: str, password: str, disabled) -> list[str]:
    """Kaldırmada: şimdiki ve eski bütün SSH hedeflerinde istemcinin anahtarı (ve boş kalan <cihaz> dizini) geri alınır."""
    lines: list[str] = []
    host = (stored or {}).get("source_host") or ""
    for tg in _ssh_targets(stored):
        if tg.get("device_id"):
            try:
                _c, tdev = _resolve_target(conn, {"target": tg})
                r = provision_target(conn, tdev, "remove", pub, did, host, tg.get("path") or "", user, password, disabled)
                lines += [f"{tdev['name']}: {x}" for x in (r.get("output") or "").splitlines() if x.strip()]
            except ConfigError as e:
                lines.append(f"Hedef cihazdaki anahtar kaldırılamadı: {e}")
        elif tg.get("password"):
            lines.append(f"{tg.get('host')}: " + _authorize_with_password({"target": tg}, pub, did, "remove")["output"])
        else:
            lines.append(f"{tg.get('host')}: istemcinin anahtarını hedefteki authorized_keys'ten elle kaldırın "
                         f"(«{_marker(did)}» ile biten satır).")
    return lines


def stored_config(conn, device_id: int) -> dict | None:
    row = conn.execute("SELECT config FROM removable_backups WHERE device_id = %s", (device_id,)).fetchone()
    return row["config"] if row else None


def _resolve_target(conn, cfg: dict) -> tuple[dict, dict | None]:
    """target.device_id → hedef cihazın IP'si ve ailesi. Döner: (ayar, hedef cihaz {device_id, ip, name, family} | None)."""
    t = cfg["target"]
    if t["kind"] != "ssh" or not t.get("device_id"):
        return cfg, None
    row = conn.execute("""SELECT id, host(ip) AS ip, COALESCE(NULLIF(label, ''), hostname, host(ip)) AS name FROM devices
                          WHERE id = %s""", (t["device_id"],)).fetchone()
    if not row or not row["ip"]:
        raise ConfigError("Hedef cihaz bulunamadı ya da IP adresi yok.")
    family = platforms.families(conn, [row["id"]])[row["id"]]
    win = session_family.is_powershell(family)
    path = t["path"]
    if win and not re.match(r"^[A-Za-z]:[\\/]", path):
        raise ConfigError("Windows hedef cihazda dizin sürücü harfiyle başlamalı (ör. D:\\UsbYedek).")
    if not win and not path.startswith("/"):
        raise ConfigError("Linux hedef cihazda dizin / ile başlamalı (ör. /srv/usb-yedek).")
    cfg = copy.deepcopy(cfg)
    cfg["target"].update({"host": row["ip"], "user": TARGET_USER})
    return cfg, {"device_id": row["id"], "ip": row["ip"], "name": row["name"], "family": family}


# ── istemcide çalıştırma ───────────────────────────────────────────────────────────────────────────────────────────────────

def _run(device: dict, user: str, password: str, family: str, linux_body: str, ps_name: str, env: dict,
         timeout: int, disabled=frozenset()) -> dict:
    if session_family.is_powershell(family):
        return session_family.run(device, user, password, family, ps_name, env=env, timeout=timeout, disabled=disabled)
    if family != "linux":
        return {"status": "skipped", "rc": None, "output": platforms.unsupported_text("Taşınabilir disk yedekleme", family)}
    command, stdin = session_family.stdin_command("linux", linux_body, env)
    res = ansible_gate.run_one(device, user, password, command=command, stdin=stdin, timeout=timeout,
                               connect_timeout=min(timeout, 10))
    result = gate_result(res, timeout)
    if result["status"] == "failed" and (res.get("stderr") or "").strip() and result["rc"] is not None:
        result["output"] = "\n".join(x for x in (result["output"], res["stderr"].strip()[-2000:]) if x)
    return result


def _sevenzip_env(family: str) -> dict:
    index = sevenzip_cache._read_index()   # noqa: SLF001
    have = sevenzip_cache._intact(index)   # noqa: SLF001
    port = str(os.environ.get("HTTP_PORT") or "80").strip()
    env = {"RB_7Z_PORT": port if port.isdigit() else "80"}
    if session_family.is_powershell(family):
        for key, name in (("windows", "RB_7ZR"), ("windows-extra", "RB_7ZX")):
            if key in have:
                env[name + "_SHA"] = have[key]["sha256"]
                env[name + "_PATH"] = f"{sevenzip_cache.URL_PATH}/{key}/{have[key]['file']}"
    else:
        sums = " ".join(f"{k}={have[k]['sha256']}" for k in ("linux-x64", "linux-arm64", "linux-arm", "linux-x86") if k in have)
        env["RB_7Z_SUMS"] = sums
        env["RB_7Z_PATH"] = sevenzip_cache.URL_PATH
    return env


def _agent_text(family: str, disabled=frozenset()) -> str:
    if session_family.is_powershell(family):
        return session_family.script_body("removable_agent", family, disabled) or ""
    with open(AGENT_PATH, encoding="utf-8") as f:
        return f.read()


def _env(mode: str, family: str, cfg: dict | None, disabled, **extra) -> dict:
    env = {"RB_MODE": mode}
    if mode in ("prepare", "test", "install"):
        # gzip: Windows'ta bir ortam değişkeni en çok 32767 karakter; ajan metni düz base64'le sığmıyordu.
        env["RB_AGENT"] = base64.b64encode(gzip.compress(_agent_text(family, disabled).encode("utf-8"), mtime=0)).decode("ascii")
        if not env["RB_AGENT"] or len(env["RB_AGENT"]) > 32000:
            raise ConfigError("Servis programı istemciye taşınamayacak kadar büyük ya da bulunamadı.")
        env.update(_sevenzip_env(family))
    if cfg is not None:
        env["RB_CONFIG"] = base64.b64encode(json.dumps(cfg, ensure_ascii=False).encode("utf-8")).decode("ascii")
        kind = cfg["target"]["kind"]
        env["RB_NEED"] = {"ssh": "sftp", "smb": "smbclient", "ftp": "curl"}.get(kind, "")
        env["RB_KEY"] = "1" if kind == "ssh" else "0"
    env.update({k: str(v) for k, v in extra.items()})
    return env


def _setup(device, user, password, family, mode, cfg, disabled, timeout=900, **extra) -> dict:
    return _run(device, user, password, family, _LINUX_SETUP, "removable_setup", _env(mode, family, cfg, disabled, **extra),
                timeout, disabled)


def _parse(output: str) -> tuple[list[str], str, str]:
    """Kurulum betiği çıktısı → (kullanıcıya gösterilecek satırlar, açık anahtar, cihaz adı)."""
    lines, pub, host = [], "", ""
    for line in (output or "").splitlines():
        if line.startswith("PUBKEY "):
            pub = line[7:].strip()
        elif line.startswith("HOST "):
            host = line[5:].strip()
        elif line.strip():
            lines.append(line.rstrip())
    return lines, pub, host


def _marker(device_id: int) -> str:
    return f"ankamon-tasinabilir-d{int(device_id)}"


# ── hedef tarafı (SSH anahtarı) ─────────────────────────────────────────────────────────────────────────────────────────────

def provision_target(conn, tdev: dict, op: str, pub: str, source_id: int, host: str, path: str, user: str, password: str,
                     disabled=frozenset()) -> dict:
    """Ankamon hedef cihazında «ankamonyedek» hesabı + yalnız SFTP anahtarı + <yol>/<cihaz> dizinine yazma izni (op=add) ya da
    anahtarın kaldırılması (op=remove)."""
    key = " ".join(pub.split()[:2])
    env = {"RB_OP": op, "RB_KEY": key, "RB_MARK": _marker(source_id), "RB_PATH": path, "RB_HOST": host, "RB_USER": TARGET_USER}
    return _run({"device_id": tdev["device_id"], "ip": tdev["ip"]}, user, password, tdev["family"], _LINUX_TARGET,
                "removable_target", env, 180, disabled)


def _authorize_with_password(cfg: dict, pub: str, source_id: int, op: str = "add") -> dict:
    """Dış SSH sunucusu (POSIX kabuk): verilen parolayla bir kez bağlanıp istemcinin anahtarını authorized_keys'e ekler/çıkarır."""
    t = cfg["target"]
    key = " ".join(pub.split()[:2])
    mark = _marker(source_id)
    line = f"restrict {key} {mark}" if op == "add" else ""
    script = ("umask 077; mkdir -p ~/.ssh && touch ~/.ssh/authorized_keys && "
              f"{{ grep -v ' {mark}$' ~/.ssh/authorized_keys; " + (f"echo {shlex.quote(line)}; " if line else "") +
              "} > ~/.ssh/authorized_keys.ankamon && mv -f ~/.ssh/authorized_keys.ankamon ~/.ssh/authorized_keys && echo TAMAM")
    cmd = ["sshpass", "-e", "ssh", "-T", "-p", str(t.get("port") or 22), "-o", "StrictHostKeyChecking=no",
           "-o", "UserKnownHostsFile=/dev/null", "-o", "LogLevel=ERROR", "-o", "ConnectTimeout=15",
           "-o", "PubkeyAuthentication=no", "-o", "PreferredAuthentications=password,keyboard-interactive",
           f"{t['user']}@{t['host']}", script]
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=60,
                           env={"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "SSHPASS": t.get("password") or ""})
    except subprocess.TimeoutExpired:
        return {"status": "failed", "output": "Hedef SSH sunucusuna bağlanılamadı (zaman aşımı)."}
    if p.returncode == 0 and "TAMAM" in p.stdout:
        return {"status": "ok", "output": "Anahtar hedef sunucuda yetkilendirildi." if op == "add" else "Anahtar hedef sunucudan kaldırıldı."}
    reason = "parola reddedildi" if p.returncode == 5 else (p.stderr.strip() or p.stdout.strip() or f"çıkış kodu {p.returncode}")
    return {"status": "failed", "output": f"Hedef SSH sunucusunda anahtar {'eklenemedi' if op == 'add' else 'kaldırılamadı'}: {reason[-300:]}"}


# ── görevler ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

def _fail(lines: list[str], msg: str, status: str = "failed") -> dict:
    return {"status": status, "rc": None, "output": "\n".join(lines + [msg])}


def install_or_test(conn, t: dict, user: str, password: str, params: dict, mode: str, by: str, disabled=frozenset()) -> dict:
    did = t["device_id"]
    family = platforms.families(conn, [did])[did]
    stored = stored_config(conn, did)
    try:
        cfg = normalize(params.get("config"), stored)
        cfg, tdev = _resolve_target(conn, cfg)
    except ConfigError as e:
        return _fail([], f"Ayar hatası: {e}")
    if tdev and tdev["device_id"] == did:
        return _fail([], "Hedef cihaz yedeklenen cihazın kendisi: «Bu cihazın diski» hedefini seçin.")
    lines = [f"Hedef: {describe(cfg)}"]
    device = {"device_id": did, "ip": t["ip"]}
    res = _setup(device, user, password, family, "prepare", cfg, disabled)
    out, pub, host = _parse(res["output"])
    lines += out
    if res["status"] != "ok":
        return _fail(lines, "Hazırlık başarısız.", res["status"])
    installed_before = stored is not None

    def undo_prepare():
        if mode == "test" and not installed_before:
            _setup(device, user, password, family, "remove", None, disabled, timeout=300, RB_DELETE="0")

    authorized = False
    if cfg["target"]["kind"] == "ssh":
        if not pub:
            undo_prepare()
            return _fail(lines, "İstemcide SSH anahtarı üretilemedi.")
        if tdev:
            r = provision_target(conn, tdev, "add", pub, did, host, cfg["target"]["path"], user, password, disabled)
            lines += [x for x in (r.get("output") or "").splitlines() if x.strip()]
            if r["status"] != "ok":
                undo_prepare()
                return _fail(lines, f"Hedef cihaz ({tdev['name']}) hazırlanamadı.")
            authorized = True
        elif cfg["target"].get("password"):
            r = _authorize_with_password(cfg, pub, did)
            lines.append(r["output"])
            if r["status"] != "ok":
                undo_prepare()
                return _fail(lines, "Bağlantı kurulamadı.")
            authorized = True
        else:
            lines.append("Parola verilmedi: istemcinin şu açık anahtarı hedefte (authorized_keys) yetkilendirilmiş olmalı:")
            lines.append(pub)
    res = _setup(device, user, password, family, mode, cfg, disabled)
    out, _pub, _host = _parse(res["output"])
    lines += out
    # Sınama hedefte de iz bırakmaz: kurulu servis (şimdiki ya da eski hedefleri — oradaki yedekler kaldırmada silinecek)
    # aynı hedefi kullanmıyorsa sınama için verilen yetki geri alınır.
    held = {_ssh_id(x) for x in _ssh_targets(stored)}
    if (mode == "test" or res["status"] != "ok") and authorized and _ssh_id(cfg["target"]) not in held:
        if tdev:
            provision_target(conn, tdev, "remove", pub, did, host, cfg["target"]["path"], user, password, disabled)
        else:
            _authorize_with_password(cfg, pub, did, "remove")
    if res["status"] != "ok":
        if mode == "install" and not installed_before:
            _setup(device, user, password, family, "remove", None, disabled, timeout=300, RB_DELETE="0")
        return _fail(lines, "Bağlantı ve yazma testi başarısız." if mode == "test" else "Kurulum başarısız.", res["status"])
    if mode == "install":
        from psycopg.types.json import Jsonb
        # Hedef değişti: eski SSH hedefinin yetkisi hemen geri alınmaz, kaydedilir (kullanıcı isteği 2026-12-22). Oradaki
        # yedekler devre dışı bırakırken «yedekleri de sil» ile silinebilsin; yetki kaldırmada (_revoke_all) geri alınır.
        # Samba/FTP/yerel eski hedefler için kayıt gerekmez: istemcinin yedek listesi her yedeğin hedefini kendisi taşır.
        new_t = cfg["target"]
        same = lambda x: x.get("kind") == "ssh" and new_t.get("kind") == "ssh" and _ssh_id(x) == _ssh_id(new_t) \
            and x.get("path") == new_t.get("path")
        prev = [x for x in _ssh_targets(stored) if not same(x)]
        saved = copy.deepcopy(cfg)
        if prev:
            saved["previous_targets"] = prev[:20]
        if tdev:
            saved["target"]["device_name"] = tdev["name"]
        saved["source_host"] = host
        conn.execute(
            """INSERT INTO removable_backups (device_id, config, updated_by) VALUES (%s, %s, %s)
               ON CONFLICT (device_id) DO UPDATE SET config = EXCLUDED.config, updated_at = now(), updated_by = EXCLUDED.updated_by""",
            (did, Jsonb(saved), by))
        lines.append("Taşınabilir disk yedekleme kuruldu: disk takılınca " +
                     {"hour": "saatte", "day": "günde", "week": "haftada", "month": "ayda"}[cfg["period"]] +
                     " en çok bir kez yedeklenir.")
    return {"status": "ok", "rc": 0, "output": "\n".join(lines)}


def remove(conn, t: dict, user: str, password: str, params: dict, disabled=frozenset()) -> dict:
    did = t["device_id"]
    family = platforms.families(conn, [did])[did]
    stored = stored_config(conn, did)
    delete = bool(params.get("delete_backups"))
    device = {"device_id": did, "ip": t["ip"]}
    res = _setup(device, user, password, family, "remove", None, disabled, timeout=3600, RB_DELETE="1" if delete else "0")
    lines, pub, _host = _parse(res["output"])
    if res["status"] != "ok" and res.get("rc") not in (4,):
        return _fail(lines, "Kaldırılamadı.", res["status"])
    # Yedekler (istenirse, şimdiki ve eski bütün hedeflerden) silindikten SONRA anahtarın bütün SSH hedeflerindeki yetkisi geri alınır.
    if pub:
        lines += _revoke_all(conn, stored, pub, did, user, password, disabled)
    conn.execute("DELETE FROM removable_backups WHERE device_id = %s", (did,))
    if res.get("rc") == 4:
        lines.append("Bazı yedekler hedeften silinemedi (yukarıdaki satırlar); kurulumun geri kalanı temizlendi.")
    lines.append("Taşınabilir disk yedekleme kaldırıldı: istemci başlangıç durumuna döndü.")
    return {"status": "ok", "rc": 0, "output": "\n".join(lines)}


def status(conn, t: dict, user: str, password: str, disabled=frozenset()) -> dict:
    did = t["device_id"]
    family = platforms.families(conn, [did])[did]
    res = _setup({"device_id": did, "ip": t["ip"]}, user, password, family, "status", None, disabled, timeout=60)
    if res["status"] != "ok":
        return res
    text = (res["output"] or "").strip()
    start = text.find("{")
    try:
        data = json.loads(text[start:]) if start >= 0 else {}
    except ValueError:
        return {"status": "failed", "rc": None, "output": "Durum okunamadı: " + text[-300:]}
    return {"status": "ok", "rc": 0, "output": json.dumps(data, ensure_ascii=False)}


def describe(cfg: dict) -> str:
    t = cfg.get("target") or {}
    kind = t.get("kind")
    if kind == "local":
        return f"bu cihazın diski: {t.get('path')}"
    if kind == "ssh":
        who = t.get("device_name") or t.get("host")
        return f"SFTP {t.get('user')}@{who}:{t.get('path')}"
    if kind == "smb":
        return f"Samba //{t.get('host')}/{t.get('share')}/{t.get('path') or ''}".rstrip("/")
    return f"FTP{'S' if t.get('tls') else ''} {t.get('host')}:{t.get('port')}/{t.get('path') or ''}".rstrip("/")


def scrub(conn, job) -> None:
    """Görev parametrelerindeki parolalar görev bitince silinir (ayarın kalıcı kopyası removable_backups'ta)."""
    if job["type"] in ("removable_test", "removable_install"):
        conn.execute("""UPDATE jobs SET params = params #- '{config,archive,password}' #- '{config,target,password}'
                        WHERE id = %s""", (job["id"],))


# ── Linux betikleri (root; standart girdiden bash) ─────────────────────────────────────────────────────────────────────────

_LINUX_SETUP = r"""
set -u
B=/usr/local/lib/ankamon-tasinabilir; E=/etc/ankamon-tasinabilir; S=/var/lib/ankamon-tasinabilir; R=/run/ankamon-tasinabilir
UNIT=/etc/systemd/system/ankamon-tasinabilir.service
[ "$(id -u)" = 0 ] || { echo "Kurulum yönetici (root) yetkisi ister."; exit 3; }
pubkey() { [ -f "$E/id_ed25519.pub" ] && echo "PUBKEY $(cat "$E/id_ed25519.pub")"; return 0; }

cleanup() {
  systemctl disable --now ankamon-tasinabilir >/dev/null 2>&1
  pkill -f "$B/agent.py" >/dev/null 2>&1
  for m in "$R"/mnt/*; do [ -d "$m" ] && { umount "$m" >/dev/null 2>&1; rmdir "$m" 2>/dev/null; }; done
  if [ -f "$UNIT" ]; then rm -f "$UNIT"; systemctl daemon-reload >/dev/null 2>&1; fi
  systemctl reset-failed ankamon-tasinabilir >/dev/null 2>&1
  if [ -s "$S/installed-packages" ]; then
    pk=$(sort -u "$S/installed-packages" | tr '\n' ' ')
    DEBIAN_FRONTEND=noninteractive apt-get remove -y -q -o DPkg::Lock::Timeout=120 $pk >/dev/null 2>&1 && echo "Ankamon'un kurduğu paketler kaldırıldı: $pk"
  fi
  rm -rf "$B" "$E" "$S" "$R" /tmp/ankamon-tasinabilir.* /var/tmp/ankamon-tasinabilir.* /tmp/ankamon-tasinabilir-test.* /tmp/ankamon-tasinabilir-apt.log
}

case "$RB_MODE" in
status)
  if [ -f "$B/agent.py" ] && [ -f "$E/config.json" ]; then python3 -I "$B/agent.py" status; else echo '{"installed": false}'; fi
  exit 0 ;;
remove)
  pubkey
  rc=0
  if [ "${RB_DELETE:-0}" = 1 ] && [ -f "$B/agent.py" ] && [ -f "$E/config.json" ]; then
    systemctl stop ankamon-tasinabilir >/dev/null 2>&1
    python3 -I "$B/agent.py" purge --yedekler || rc=4
  fi
  cleanup
  echo "İstemciden servis, program, ayar, anahtar, kayıtlar ve geçici dosyalar silindi."
  exit $rc ;;
esac

command -v python3 >/dev/null 2>&1 || { echo "python3 bulunamadı (servis python3 ile çalışır)."; exit 3; }
install -d -m 755 "$B" && install -d -m 700 "$E" "$S" || exit 3

inst() {   # inst <komut> <paket>…: komut yoksa paketi kurar, kurduğunu kaldırma için kaydeder
  c=$1; shift
  command -v "$c" >/dev/null 2>&1 && return 0
  command -v apt-get >/dev/null 2>&1 || { echo "$c bulunamadı ve apt-get yok."; return 1; }
  for p in "$@"; do
    if DEBIAN_FRONTEND=noninteractive timeout 900 apt-get install -y -q --no-install-recommends -o DPkg::Lock::Timeout=180 "$p" >/tmp/ankamon-tasinabilir-apt.log 2>&1 \
       || { timeout 600 apt-get update -q >/dev/null 2>&1; DEBIAN_FRONTEND=noninteractive timeout 900 apt-get install -y -q --no-install-recommends -o DPkg::Lock::Timeout=180 "$p" >/tmp/ankamon-tasinabilir-apt.log 2>&1; }; then
      echo "$p" >> "$S/installed-packages"; echo "Paket kuruldu: $p"; rm -f /tmp/ankamon-tasinabilir-apt.log; return 0
    fi
  done
  echo "$c kurulamadı: $(tail -n 3 /tmp/ankamon-tasinabilir-apt.log 2>/dev/null)"; rm -f /tmp/ankamon-tasinabilir-apt.log; return 1
}

if [ "$RB_MODE" = prepare ]; then
  printf '%s' "$RB_AGENT" | base64 -d | gzip -dc > "$B/agent.py.yeni" && chmod 755 "$B/agent.py.yeni" && mv -f "$B/agent.py.yeni" "$B/agent.py" \
    || { echo "Servis programı yazılamadı."; exit 3; }
  # 7-Zip: Ankamon'un önbelleğinden (SHA-256 doğrulamalı), olmazsa cihazdaki 7zz/7z/7za, o da yoksa paket.
  case "$(uname -m)" in x86_64|amd64) k=linux-x64 ;; aarch64|arm64) k=linux-arm64 ;; armv7*|armv6*|armhf|arm) k=linux-arm ;; i?86) k=linux-x86 ;; *) k="" ;; esac
  want=""
  for kv in ${RB_7Z_SUMS:-}; do [ "${kv%%=*}" = "$k" ] && want=${kv#*=}; done
  if [ -n "$want" ] && ! { [ -x "$B/7zz" ] && [ "$(sha256sum "$B/7zz" | cut -d' ' -f1)" = "$want" ]; }; then
    ip=${SSH_CONNECTION%% *}; case $ip in *:*) ip="[$ip]" ;; esac
    url="http://$ip:${RB_7Z_PORT:-80}${RB_7Z_PATH:-/ankamon-7zip}/$k/7zz"
    if { command -v curl >/dev/null 2>&1 && curl -fsS --max-time 180 -o "$B/7zz.yeni" "$url"; } || { command -v wget >/dev/null 2>&1 && wget -q -T 180 -O "$B/7zz.yeni" "$url"; }; then
      if [ "$(sha256sum "$B/7zz.yeni" | cut -d' ' -f1)" = "$want" ] && chmod 755 "$B/7zz.yeni" && "$B/7zz.yeni" i >/dev/null 2>&1; then
        mv -f "$B/7zz.yeni" "$B/7zz"; echo "7-Zip Ankamon önbelleğinden alındı."
      else rm -f "$B/7zz.yeni"; echo "Önbellekteki 7-Zip doğrulanamadı; cihazdaki 7-Zip denenecek."; fi
    else rm -f "$B/7zz.yeni"; echo "7-Zip Ankamon'dan indirilemedi ($url); cihazdaki 7-Zip denenecek."; fi
  fi
  if [ ! -x "$B/7zz" ] && ! command -v 7zz >/dev/null 2>&1 && ! command -v 7z >/dev/null 2>&1 && ! command -v 7za >/dev/null 2>&1; then
    inst 7z 7zip p7zip-full || exit 3
  fi
  case "${RB_NEED:-}" in
    sftp) inst sftp openssh-client || exit 3 ;;
    smbclient) inst smbclient smbclient || exit 3 ;;
    curl) inst curl curl || exit 3 ;;
  esac
  if [ "${RB_KEY:-0}" = 1 ]; then
    inst ssh-keygen openssh-client || exit 3
    [ -f "$E/id_ed25519" ] || ssh-keygen -q -t ed25519 -N "" -C "ankamon-tasinabilir@$(hostname 2>/dev/null || uname -n)" -f "$E/id_ed25519" </dev/null \
      || { echo "SSH anahtarı üretilemedi."; exit 3; }
    pubkey
  fi
  echo "HOST $(python3 -I "$B/agent.py" host)"
  exit 0
fi

[ -f "$B/agent.py" ] || { echo "Hazırlık yapılmamış."; exit 3; }
if [ "$RB_MODE" = test ]; then
  # Sınama kurulu servisin ayarına dokunmaz: ayrı dosyayla. Servis kurulu değilse sınamadan sonra iz bırakılmaz.
  (umask 077; printf '%s' "$RB_CONFIG" | base64 -d > "$E/config.test.json") || exit 3
  ANKAMON_RB_CONFIG="$E/config.test.json" python3 -I "$B/agent.py" test; rc=$?
  rm -f "$E/config.test.json"
  if [ ! -f "$UNIT" ]; then cleanup; fi
  exit $rc
fi

# install: önce sına, geçerse kur
(umask 077; printf '%s' "$RB_CONFIG" | base64 -d > "$E/config.new.json") || exit 3
ANKAMON_RB_CONFIG="$E/config.new.json" python3 -I "$B/agent.py" test || { rm -f "$E/config.new.json"; exit 4; }
mv -f "$E/config.new.json" "$E/config.json"
cat > "$UNIT" <<'UNIT'
[Unit]
Description=Ankamon tasinabilir disk yedekleme
After=local-fs.target network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/bin/python3 -I /usr/local/lib/ankamon-tasinabilir/agent.py run
Restart=always
RestartSec=15
Nice=10
IOSchedulingClass=idle

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload && systemctl enable ankamon-tasinabilir >/dev/null 2>&1 && systemctl restart ankamon-tasinabilir || { echo "Servis başlatılamadı."; exit 5; }
sleep 2
if systemctl is-active --quiet ankamon-tasinabilir; then echo "Servis çalışıyor: ankamon-tasinabilir (systemd)."
else echo "Servis başlamadı:"; journalctl -u ankamon-tasinabilir -n 8 --no-pager 2>/dev/null; exit 5; fi
"""

# Hedef Ankamon cihazı (Linux, root): yalnız SFTP'ye izin veren ayrı hesap.
_LINUX_TARGET = r"""
set -u
U=$RB_USER; H=/var/lib/$U; F=$H/.ssh/authorized_keys
[ "$(id -u)" = 0 ] || { echo "Hedef cihazda yönetici (root) yetkisi gerekir."; exit 3; }
if [ "$RB_OP" = add ]; then
  if ! id -u "$U" >/dev/null 2>&1; then
    sh=/usr/sbin/nologin; [ -x "$sh" ] || sh=/sbin/nologin; [ -x "$sh" ] || sh=/bin/false
    useradd --system --home-dir "$H" --create-home --shell "$sh" --comment "Ankamon tasinabilir disk yedekleri" "$U" \
      || { echo "Hedef cihazda $U hesabı açılamadı."; exit 3; }
    echo "Hedef cihazda yedek hesabı açıldı: $U (yalnız SFTP, oturum açamaz)."
  fi
  install -d -m 700 -o "$U" -g "$U" "$H/.ssh" || exit 3
  touch "$F"
  { grep -v " $RB_MARK\$" "$F"; printf 'restrict,command="internal-sftp" %s %s\n' "$RB_KEY" "$RB_MARK"; } > "$F.yeni" && mv -f "$F.yeni" "$F"
  chown "$U:$U" "$F"; chmod 600 "$F"
  D="$RB_PATH/$RB_HOST"
  mkdir -p "$D" || { echo "Hedef dizin oluşturulamadı: $D"; exit 3; }
  chown "$U:$U" "$D" && chmod 750 "$D"
  if ! su -s /bin/sh "$U" -c 'test -w "$1" && test -x "$1"' sh "$D" 2>/dev/null; then
    echo "Hedef dizine $U hesabı ulaşamıyor (üst dizinlerin izinleri): $D"; exit 3
  fi
  if sshd -T 2>/dev/null | grep -qiE '^(allowusers|allowgroups) '; then
    echo "Uyarı: hedef cihazın SSH ayarında AllowUsers/AllowGroups var; $U hesabı orada izinli olmalı."
  fi
  echo "Hedef cihaz hazır: $D ($U hesabının yazma izni var)."
else
  [ -n "$RB_PATH" ] && [ -n "$RB_HOST" ] && rmdir "$RB_PATH/$RB_HOST" 2>/dev/null   # boş kalan <cihaz> dizini
  if [ -f "$F" ]; then
    grep -v " $RB_MARK\$" "$F" > "$F.yeni"; mv -f "$F.yeni" "$F"; chown "$U:$U" "$F" 2>/dev/null; chmod 600 "$F"
    echo "Hedef cihazda bu istemcinin anahtarı kaldırıldı."
    if ! grep -q . "$F"; then
      # Az önceki SFTP oturumu (silme/test) kapanıyor olabilir: userdel «hesap kullanımda» der; birkaç kez denenir.
      for i in 1 2 3 4 5 6; do
        pkill -u "$U" >/dev/null 2>&1
        if userdel "$U" >/dev/null 2>&1; then
          rm -rf "$H"; echo "Hedef cihazdaki $U hesabı kaldırıldı (yedek dosyaları yerinde)."; break
        fi
        [ "$i" = 3 ] && pkill -9 -u "$U" >/dev/null 2>&1
        sleep 1
      done
      if id "$U" >/dev/null 2>&1; then echo "Uyarı: hedef cihazdaki $U hesabı silinemedi (anahtarı yok, oturum açamaz)."; fi
    fi
  fi
fi
"""
