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

"""Yönet ▸ PIN anahtarları (kullanıcı isteği 2026-12-04): bir Pardus ETAP tahtasındaki PIN anahtarlarını başka tahtalara yazar.

ETAP'ta PIN ile giriş /etc/otp-secrets.json'daki TOTP anahtarlarıyla olur ({"<kullanıcı>": "<BASE32>", "@<grup>": "<BASE32>"},
root:root 0600 — bkz. etap_accounts.py). İki görev:
  - etap_pin_scan (sessiz, pencere okur): kaynağın anahtar ADLARI (kullanıcı/grup, kaynakta hesabı var mı) ve her hedefte
    kaynağa göre aynı / farklı / eksik / fazla anahtarlar, PIN girişi açık mı. Karşılaştırma için hedef, değerlerin bu göreve
    özel rastgele tuzla HMAC'ini döndürür; worker kaynağın değerleriyle aynı HMAC'i kendi belleğinde hesaplar.
  - etap_pin_copy: kaynağın anahtarlarını hedeflere yazar. Seçenekler (pencerede kullanıcıya sorulur): yalnız eksikleri ekle;
    ekle ve farklı değerlileri kaynaktakiyle değiştir (overwrite); birebir aynı yap (exact — hedefte kaynakta olmayan
    anahtarlar da silinir). İsteğe bağlı names: yalnız bu anahtarlar (exact'te yok sayılır — bütün dosya).
GİZLİLİK: anahtar DEĞERLERİ yalnız worker'ın belleğinden SSH'in standart girdisi/çıktısıyla geçer: görev parametresine,
çıktısına, veritabanına, denetim kaydına ve tarayıcıya girmez. SSH sarmalayıcısının komut çıktısı yakalaması (SSH etkinliği
paneli, /run/ankamon/ssh-activity/out) bu modülün bağlantılarında kapalıdır (ANKAMON_SSH_NOCAPTURE=1): kaynağı okuyan
bağlantının çıktısı değerlerin kendisidir. Değerler komut satırına (ps) da girmez: program ve parametreleri stdin'dedir.
Yazma: cihazda kilitli (flock), önceki dosya /etc/otp-secrets.json.ankamon-onceki'ye (0600) yedeklenir, yeni dosya geçici
dosyadan os.replace ile (yarım dosya kalmaz); bozuk dosyaya yalnız "birebir aynı" ile yazılır. Cihazdan gelen her şey
güvenilmez: adlar USERNAME_RE / "@"+USERNAME_RE ile, sayılar ve yapılar parse_* işlevlerinde doğrulanır.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import subprocess

from .accounts import _SSH_OPTS

OTP_FILE = "/etc/otp-secrets.json"
BACKUP_FILE = OTP_FILE + ".ankamon-onceki"
NAME_RE = re.compile(r"^@?[a-z_][a-z0-9_.-]{0,31}$")  # accounts.USERNAME_RE; grup anahtarı "@" ile
SECRET_RE = re.compile(r"^[A-Za-z0-9=+/_-]{1,256}$")  # TOTP anahtarı (BASE32); cihazdan gelen değer bu biçimde değilse atlanır
MAX_KEYS = 5000
_HASH_LEN = 24  # hex karakter (96 bit): görev başına tuzlu, yalnız eşitlik için

# Hedefte birleştirme: hem cihaz programına gömülür hem worker testlerinde çalışır (tek kaynak).
_MERGE_SRC = r'''
def merge_pins(current, incoming, overwrite, exact):
    """current: cihazdaki {ad: değer} (None = dosya yok/bozuk), incoming: kaynaktan yazılacak {ad: değer}.
    Döner (yeni sözlük, rapor). exact: sonuç incoming'in AYNISI (fazlalar silinir, farklılar değişir)."""
    current = dict(current or {})
    new = {} if exact else dict(current)
    report = {"added": [], "changed": [], "kept": [], "same": [], "removed": []}
    for name in sorted(incoming):
        value = incoming[name]
        if name not in current:
            report["added"].append(name)
            new[name] = value
        elif current[name] == value:
            report["same"].append(name)
            new[name] = value
        elif exact or overwrite:
            report["changed"].append(name)
            new[name] = value
        else:
            report["kept"].append(name)
    if exact:
        report["removed"] = sorted(n for n in current if n not in incoming)
    return new, report
'''
_ns: dict = {}
exec(_MERGE_SRC, _ns)  # noqa: S102 — sabit, modülün kendi kaynağı
merge_pins = _ns["merge_pins"]

# Cihazda çalışan program (python3, stdin'den). Parametreler base64 JSON: değerler ve adlar kabuğa/koda metin olarak girmez.
# op=read  : kaynağın değerleri (yalnız worker okur — çıktı yakalanmaz) + hangi adların cihazda hesabı/grubu var.
# op=scan  : değerlerin tuzlu HMAC'i + verilen adlardan hangilerinin cihazda hesabı/grubu var.
# op=write : merge_pins ile birleştirip yazar; çıktıda yalnız adlar ve sayılar.
_DEVICE_PROGRAM = r'''
import base64, fcntl, grp, hashlib, hmac, json, os, pwd, sys
P = json.loads(base64.b64decode("__PARAMS__"))
OTP = "/etc/otp-secrets.json"
BACKUP = OTP + ".ankamon-onceki"
__MERGE__

def is_etap():
    try:
        with open("/etc/os-release") as f:
            return "etap" in f.read().lower()
    except OSError:
        return False

def pin_auth():
    try:
        with open("/etc/pam.d/common-auth") as f:
            return any("pam_otp" in s and not s.lstrip().startswith("#") for s in f)
    except OSError:
        return False

def load():
    if not os.path.exists(OTP):
        return "yok", {}
    try:
        with open(OTP) as f:
            data = json.load(f)
        if not isinstance(data, dict):
            return "bozuk", {}
        return "var", {k: v for k, v in data.items() if isinstance(k, str) and isinstance(v, str) and v}
    except Exception:
        return "bozuk", {}

def known(names):
    users = {p.pw_name for p in pwd.getpwall()}
    groups = {g.gr_name for g in grp.getgrall()}
    return sorted(n for n in names if (n[1:] in groups if n.startswith("@") else n in users))

out = {"etap": is_etap(), "pin_auth": pin_auth()}
if not out["etap"]:
    print(json.dumps(out))
    sys.exit(0)
if P["op"] == "read":
    state, data = load()
    out.update(pin_file=state, keys=data, known=known(data))
elif P["op"] == "scan":
    state, data = load()
    salt = base64.b64decode(P["salt"])
    out.update(pin_file=state, hashes={k: hmac.new(salt, v.encode(), hashlib.sha256).hexdigest()[:P["hlen"]] for k, v in data.items()},
               known=known(P["names"]))
else:
    with open("/run/ankamon-otp-secrets.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        state, data = load()
        out["pin_file"] = state
        if state == "bozuk" and not P["exact"]:
            out.update(ok=False, error="bozuk")
            print(json.dumps(out))
            sys.exit(0)
        new, report = merge_pins(data, P["set"], P["overwrite"], P["exact"])
        out["report"] = report
        if report["added"] or report["changed"] or report["removed"] or state == "bozuk":
            if os.path.exists(OTP):
                with open(OTP, "rb") as f:
                    old = f.read()
                fd = os.open(BACKUP + ".tmp", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
                os.write(fd, old)
                os.fchmod(fd, 0o600)
                os.fsync(fd)
                os.close(fd)
                os.replace(BACKUP + ".tmp", BACKUP)
                out["backup"] = BACKUP
            tmp = OTP + ".ankamon-yeni"
            fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            os.write(fd, (json.dumps(new, indent=4, ensure_ascii=False) + "\n").encode())
            if os.geteuid() == 0:  # cihazda hep root; testte (yerel, yetkisiz) sahiplik atlanır
                os.fchown(fd, 0, 0)
            os.fchmod(fd, 0o600)
            os.fsync(fd)
            os.close(fd)
            os.replace(tmp, OTP)
            out["written"] = True
        out["ok"] = True
print(json.dumps(out))
'''


def _program(params: dict) -> bytes:
    encoded = base64.b64encode(json.dumps(params).encode()).decode()
    return _DEVICE_PROGRAM.replace("__MERGE__", _MERGE_SRC.strip("\n")).replace("__PARAMS__", encoded).encode()


def _run(device: dict, user: str, password: str, params: dict, timeout: int = 40) -> dict:
    """Programı stdin ile cihazdaki python3'e verir; çıktı JSON. Döner {"status", "rc", "output"?, "data"?}.
    Komut çıktısı SSH etkinliği paneline YAKALANMAZ (ANKAMON_SSH_NOCAPTURE — modül notu)."""
    if not device.get("ip"):
        return {"status": "unreachable", "rc": None, "output": "Cihazın IP adresi yok."}
    cmd = ["sshpass", "-e", "ssh", *_SSH_OPTS, "-o", "ConnectTimeout=8", f"{user}@{device['ip']}", "python3 -B -"]
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "SSHPASS": password, "ANKAMON_SSH_NOCAPTURE": "1"}
    try:
        proc = subprocess.run(cmd, input=_program(params), stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env, timeout=timeout)
    except subprocess.TimeoutExpired:
        return {"status": "failed", "rc": None, "output": f"Zaman aşımı ({timeout} sn)."}
    if proc.returncode == 5:
        return {"status": "unreachable", "rc": 5, "output": "SSH parolası reddedildi."}
    if proc.returncode == 255:
        return {"status": "unreachable", "rc": 255, "output": proc.stderr.decode("utf-8", "replace").strip()[-500:] or "SSH bağlantısı kurulamadı."}
    if proc.returncode != 0:
        # stderr'de Python izi olabilir; değer içermez (değerler yalnız stdout'taki JSON'da) ama kısaltılır.
        return {"status": "failed", "rc": proc.returncode, "output": proc.stderr.decode("utf-8", "replace").strip()[-500:] or "Cihazda program çalışmadı."}
    try:
        data = json.loads(proc.stdout.decode("utf-8", "replace"))
    except ValueError:
        return {"status": "failed", "rc": None, "output": "Cihazın yanıtı okunamadı (python3 yok mu?)."}
    if not isinstance(data, dict):
        return {"status": "failed", "rc": None, "output": "Cihazın yanıtı okunamadı."}
    return {"status": "ok", "rc": 0, "data": data}


def _names(raw) -> list[str]:
    return sorted({n for n in raw if isinstance(n, str) and NAME_RE.match(n)})[:MAX_KEYS] if isinstance(raw, (list, dict)) else []


def _state(raw) -> str:
    return raw if raw in ("var", "yok", "bozuk") else "bozuk"


def parse_read(data: dict) -> dict:
    """Kaynağın okuma yanıtı → {"etap", "pin_auth", "pin_file", "keys": {ad: değer}, "known": [ad]} (geçersiz adlar/değerler atlanır)."""
    keys = data.get("keys") if isinstance(data.get("keys"), dict) else {}
    clean = {k: v for k, v in keys.items() if isinstance(k, str) and NAME_RE.match(k) and isinstance(v, str) and SECRET_RE.match(v)}
    if len(clean) > MAX_KEYS:
        clean = dict(sorted(clean.items())[:MAX_KEYS])
    return {"etap": data.get("etap") is True, "pin_auth": data.get("pin_auth") is True, "pin_file": _state(data.get("pin_file")),
            "keys": clean, "known": [n for n in _names(data.get("known")) if n in clean]}


def compare(source_hashes: dict, target: dict) -> dict:
    """Kaynağın {ad: hmac}'i ile hedefin tarama yanıtı → kaynağa göre fark (yalnız adlar)."""
    hashes = target.get("hashes") if isinstance(target.get("hashes"), dict) else {}
    hashes = {k: v for k, v in hashes.items() if isinstance(k, str) and NAME_RE.match(k) and isinstance(v, str)}
    same, differ, missing = [], [], []
    for name in sorted(source_hashes):
        if name not in hashes:
            missing.append(name)
        elif hmac.compare_digest(hashes[name], source_hashes[name]):
            same.append(name)
        else:
            differ.append(name)
    extra = sorted(n for n in hashes if n not in source_hashes)[:MAX_KEYS]
    return {"same": same, "differ": differ, "missing": missing, "extra": extra}


def _hash(salt: bytes, value: str) -> str:
    return hmac.new(salt, value.encode(), hashlib.sha256).hexdigest()[:_HASH_LEN]


def read_source(device: dict, user: str, password: str) -> tuple[dict | None, str | None]:
    """Kaynağı okur. Döner (okuma, hata metni). Okuma {"etap","pin_auth","pin_file","keys","known"}; keys DEĞERLERİ içerir:
    çağıran yalnız bellekte tutar (bkz. modül notu)."""
    res = _run(device, user, password, {"op": "read"})
    if res["status"] != "ok":
        return None, f"Kaynak tahta okunamadı: {res['output']}"
    src = parse_read(res["data"])
    if not src["etap"]:
        return None, "Kaynak cihaz Pardus ETAP değil."
    if src["pin_file"] == "bozuk":
        return None, f"Kaynak tahtadaki {OTP_FILE} bozuk; okunamadı."
    if not src["keys"]:
        return None, "Kaynak tahtada PIN anahtarı yok."
    return src, None


def scan_target(device: dict, user: str, password: str, salt: bytes, source_hashes: dict) -> dict:
    """Bir hedefin kaynağa göre durumu; output JSON (görev çıktısı — arayüz okur)."""
    res = _run(device, user, password, {"op": "scan", "salt": base64.b64encode(salt).decode(), "hlen": _HASH_LEN,
                                        "names": sorted(source_hashes)})
    if res["status"] != "ok":
        return res
    data = res["data"]
    if data.get("etap") is not True:
        return {"status": "ok", "rc": 0, "output": json.dumps({"role": "target", "etap": False})}
    out = {"role": "target", "etap": True, "pin_auth": data.get("pin_auth") is True, "pin_file": _state(data.get("pin_file")),
           "known": len([n for n in _names(data.get("known")) if n in source_hashes])}
    out.update(compare(source_hashes, data))
    return {"status": "ok", "rc": 0, "output": json.dumps(out, ensure_ascii=False)}


def source_summary(src: dict) -> dict:
    """Kaynağın görev çıktısı (değersiz): anahtar adları, kullanıcı/grup, kaynakta hesabı var mı."""
    known = set(src["known"])
    return {"role": "source", "etap": True, "pin_auth": src["pin_auth"], "pin_file": src["pin_file"],
            "keys": [{"name": n, "group": n.startswith("@"), "known": n in known} for n in sorted(src["keys"])]}


def new_salt() -> bytes:
    return secrets.token_bytes(16)


def source_hashes(src: dict, salt: bytes) -> dict:
    return {k: _hash(salt, v) for k, v in src["keys"].items()}


def selection(src: dict, names, exact: bool) -> dict:
    """Hedeflere yazılacak {ad: değer}: exact'te ya da names verilmemişse hepsi, değilse yalnız istenen (kaynakta olan) adlar."""
    if exact or names is None:
        return dict(src["keys"])
    wanted = {n for n in names if isinstance(n, str)}
    return {k: v for k, v in src["keys"].items() if k in wanted}


def _list(names: list[str], limit: int = 12) -> str:
    return ", ".join(names[:limit]) + (f" … (+{len(names) - limit})" if len(names) > limit else "")


def report_lines(data: dict) -> list[str]:
    """Yazma yanıtı → kullanıcıya gösterilen satırlar (yalnız adlar ve sayılar)."""
    report = data.get("report") if isinstance(data.get("report"), dict) else {}
    get = lambda key: _names(report.get(key))  # noqa: E731
    lines = []
    for key, text in (("added", "eklendi"), ("changed", "kaynaktakiyle değiştirildi"), ("removed", "silindi (kaynakta yok)"),
                      ("kept", "farklı ama korundu (değiştirme seçilmedi)")):
        names = get(key)
        if names:
            lines.append(f"{len(names)} anahtar {text}: {_list(names)}")
    same = get("same")
    if same:
        lines.append(f"{len(same)} anahtar zaten aynıydı.")
    if data.get("written"):
        lines.append(f"{OTP_FILE} yazıldı" + (f"; önceki dosya {BACKUP_FILE} olarak saklandı." if data.get("backup") else "."))
    else:
        lines.append("Değişiklik gerekmedi; dosyaya dokunulmadı.")
    if data.get("pin_auth") is not True:
        lines.append("Uyarı: bu tahtada PIN ile giriş kapalı (PAM'da pam_otp yok) — anahtarlar PIN girişi açılınca kullanılır.")
    return lines


def write_target(device: dict, user: str, password: str, incoming: dict, overwrite: bool, exact: bool) -> dict:
    """Anahtarları hedefe yazar; output satırlar (değersiz)."""
    res = _run(device, user, password, {"op": "write", "set": incoming, "overwrite": bool(overwrite), "exact": bool(exact)}, timeout=60)
    if res["status"] != "ok":
        return res
    data = res["data"]
    if data.get("etap") is not True:
        return {"status": "failed", "rc": 1, "output": "Bu cihaz Pardus ETAP değil; yazılmadı."}
    if data.get("error") == "bozuk":
        return {"status": "failed", "rc": 1, "output": f"Bu tahtadaki {OTP_FILE} bozuk: yalnız «birebir aynı yap» seçeneğiyle yeniden yazılabilir."}
    if data.get("ok") is not True:
        return {"status": "failed", "rc": 1, "output": "Yazılamadı."}
    return {"status": "ok", "rc": 0, "output": "\n".join(report_lines(data))}


def source_device(conn, device_id: int) -> dict | None:
    """Kaynak tahtanın kaydı (relay._device ile aynı alanlar)."""
    row = conn.execute(
        "SELECT id AS device_id, host(ip) AS ip, COALESCE(NULLIF(label, ''), hostname, host(ip)) AS name FROM devices WHERE id = %s",
        (device_id,)).fetchone()
    return dict(row) if row else None
