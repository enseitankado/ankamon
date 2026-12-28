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

"""SSH güveni (kullanıcı isteği 2026-11-30; göç 072): Ankamon'un SSH anahtarı, cihaz kimlikleri ve süzgecin dosyaları.

/data/ssh/ankamon_ed25519   özel anahtar (yalnız root) — sunucudan çıkmaz; .pub cihazlara dağıtılır
/data/ssh/cred.key          cihaza özel root parolalarının şifreleme anahtarı (root:nobody 0640 — backend de okur)
/run/ankamon/device-ssh/    sync() yazar, docker/rootfs/ankamon-sshpass.sh okur:
    <ip>.auth   "password" | "key"  (yoksa cihaz onaysız: bağlanılmaz)
    <ip>.hosts  sabitlenmiş kimlik (known_hosts, HostKeyAlias=ankamon-device)
    <ip>        cihaza özel parola (varsa)
    <ip>.user   cihaza özel kullanıcı adı (varsa; göç 076)

Modül paket içi içe aktarma YAPMAZ: webssh kancası (ayrı süreç) dosya yolundan yükler.
"""

from __future__ import annotations

import base64
import grp
import hashlib
import os
import re
import secrets
import socket
import subprocess

SSH_DIR = "/data/ssh"
KEY = SSH_DIR + "/ankamon_ed25519"
CRED_KEY = SSH_DIR + "/cred.key"
HOSTCTL_CURRENT = "/data/hostctl/current"
CRED_DIR = "/run/ankamon/device-ssh"
HOST_ALIAS = "ankamon-device"
# _device_access: genel parola tanımlı değilken anahtarlı cihazlar yine yönetilsin; süzgeç bunu parola olarak göndermez.
NO_PASSWORD = "ankamon-parola-tanimsiz"
# Windows cihaz yönetici hesabının varsayılan kullanıcı adı (kullanıcı isteği 2026-12-09; settings.windows_admin_access).
WINDOWS_ADMIN_USER = "Administrator"

_HOST_KEY_RE = re.compile(r"^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521)) ([A-Za-z0-9+/]+={0,2})(?:\s|$)")
KEY_OPTIONS = [
    "-o", "IdentitiesOnly=yes", "-o", "PubkeyAuthentication=yes", "-o", "PreferredAuthentications=publickey",
    "-o", "PasswordAuthentication=no", "-o", "KbdInteractiveAuthentication=no",
]


def ensure_keys() -> None:
    """İlk açılışta anahtar çiftini ve şifreleme anahtarını üretir (varsa dokunmaz)."""
    try:
        gid = grp.getgrnam("nobody").gr_gid
    except KeyError:
        gid = 65534
    os.makedirs(SSH_DIR, mode=0o750, exist_ok=True)
    os.chown(SSH_DIR, 0, gid)
    os.chmod(SSH_DIR, 0o750)
    if not os.path.exists(KEY):
        subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", "ankamon", "-f", KEY], check=True,
                       stdin=subprocess.DEVNULL, timeout=30)
    if not os.path.exists(CRED_KEY):
        fd = os.open(CRED_KEY + ".tmp", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o640)
        with os.fdopen(fd, "w", encoding="ascii") as f:
            f.write(secrets.token_hex(32))
        os.rename(CRED_KEY + ".tmp", CRED_KEY)
    os.chown(CRED_KEY, 0, gid)
    os.chmod(CRED_KEY, 0o640)
    os.chmod(KEY, 0o600)
    os.chmod(KEY + ".pub", 0o644)


def _server_name() -> str:
    """tasks/server_name_hosts.server_name ile aynı kaynak (bu modül paket içi içe aktarma yapmaz)."""
    try:
        with open(HOSTCTL_CURRENT, encoding="utf-8") as f:
            name = f.readline().strip().lower()
    except OSError:
        name = ""
    name = (name or socket.gethostname().strip().lower()).split(".")[0]
    return name if re.fullmatch(r"[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?", name) else "ankamon"


def public_key() -> str:
    """İstemcilere dağıtılan satır; açıklaması «ankamon:<ad>:<kimlik>» (kullanıcı kararı 2026-12-27 — Core\\AnkamonKeyLabel ile aynı
    biçim). Cihazdaki satırla karşılaştırma anahtar gövdesiyle yapılır: eski sürümler yalnız «ankamon» yazıyordu, ad da değişebilir."""
    with open(KEY + ".pub", encoding="ascii") as f:
        kind, blob = f.read().split()[:2]
    return f"{kind} {blob} ankamon:{_server_name()}:{hashlib.sha256(base64.b64decode(blob)).hexdigest()[:8]}"


def cred_key() -> str:
    with open(CRED_KEY, encoding="ascii") as f:
        return f.read().strip()


def root_password(conn, device_id: int) -> str | None:
    """Cihaza özel parola: önce Cihaz ayrıntıları ▸ Uzak bağlantı'da girilen (göç 076), sonra Ankamon'un verdiği (ikisi şifreli),
    yoksa yöneticinin girdiği root parolası (device_credentials)."""
    key = cred_key()
    row = conn.execute(
        """SELECT CASE WHEN t.login_secret IS NOT NULL THEN pgp_sym_decrypt(t.login_secret, %s) END AS login,
                  CASE WHEN t.root_secret IS NOT NULL THEN pgp_sym_decrypt(t.root_secret, %s) END AS root, c.root_password
             FROM (SELECT %s::int AS id) d LEFT JOIN device_ssh_trust t ON t.device_id = d.id
             LEFT JOIN device_credentials c ON c.device_id = d.id""", (key, key, device_id)).fetchone()
    if row is None:
        return None
    vals = list(row.values()) if isinstance(row, dict) else list(row)
    return vals[0] or vals[1] or vals[2]


def login_user(conn, device_id: int) -> str:
    """Cihaza özel SSH kullanıcı adı (göç 076); yoksa boş (genel kullanıcı)."""
    row = conn.execute("SELECT login_user AS u FROM device_ssh_trust WHERE device_id = %s", (device_id,)).fetchone()
    return (row["u"] if isinstance(row, dict) else row[0]) if row else ""


def parse_host_keys(text: str) -> list[str]:
    """ssh-keyscan çıktısı ("ip tür anahtar") ya da .pub satırları → sıralı, yinelenmeyen "tür anahtar"."""
    out = set()
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        m = _HOST_KEY_RE.match(line) or _HOST_KEY_RE.match(line.split(" ", 1)[-1])
        if m:
            out.add(f"{m.group(1)} {m.group(2)}")
    return sorted(out)


def keyscan(ip: str) -> list[str]:
    """Cihazın SSH kimliği (giriş yapılmaz, parola gitmez)."""
    try:
        r = subprocess.run(["ssh-keyscan", "-T", "4", "-t", "ed25519,ecdsa,rsa", ip], stdin=subprocess.DEVNULL,
                           capture_output=True, text=True, timeout=20)
    except subprocess.TimeoutExpired:
        return []
    return parse_host_keys(r.stdout)


def same_identity(pinned: list[str], seen: list[str]) -> bool:
    """Aynı türden farklı anahtar varsa ya da ortak anahtar yoksa kimlik değişmiştir."""
    p = {k.split(" ", 1)[0]: k for k in pinned}
    common = [k for k in seen if k.split(" ", 1)[0] in p]
    return bool(common) and all(p[k.split(" ", 1)[0]] == k for k in common)


def _put(name: str, text: str) -> None:
    path = os.path.join(CRED_DIR, name)
    try:
        with open(path, encoding="utf-8") as f:
            if f.read() == text:
                return
    except OSError:
        pass
    fd = os.open(path + ".tmp", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(text)
    os.rename(path + ".tmp", path)


def approved_sql(alias: str = "b") -> str:
    """SQL koşulu (devices takma adı verilir): süzgecin bağlanacağı cihaz — onaylı, kimliği sabitlenmiş, kimliği değişmemiş.
    Arka plan görevleri cihaz seçerken kullanır (kullanıcı isteği 2026-12-09): süzgeç onaysız cihazı zaten reddeder, bu koşul
    her turda boşa bağlantı denenmesini önler."""
    return (f"EXISTS (SELECT 1 FROM device_ssh_trust t WHERE t.device_id = {alias}.id AND t.auth <> 'none' "
            f"AND cardinality(t.host_keys) > 0 AND cardinality(t.pending_host_keys) = 0)")


def admin_access(conn, family: str | None) -> tuple[str, str]:
    """Cihaz yönetici hesabı (kullanıcı, parola; parola tanımlı değilse ''). Kullanıcı isteği 2026-12-09: Linux ve Windows
    cihazlar için ayrı hesap — Windows'ta settings.windows_admin_access (varsayılan Administrator), öteki ailelerde (Linux,
    macOS, bilinmeyen) settings.ssh_access. Windows hesabı yalnız PAROLAYLA bağlanılan Windows cihazda kullanılır; katılım
    komutuyla anahtar almış Windows cihaza katılım betiğinin açtığı hesapla (ssh_access.user) anahtarla bağlanılır."""
    key, default = ("windows_admin_access", WINDOWS_ADMIN_USER) if family == "windows" else ("ssh_access", "root")
    row = conn.execute("SELECT value FROM settings WHERE key = %s", (key,)).fetchone()
    value = (row["value"] if row else None) or {}
    return value.get("user") or default, value.get("password") or ""


def sync(conn) -> None:
    """Süzgecin okuduğu dosyalar (/run açılışta boş gelir, adresler değişir). Aynı IP'de iki kayıt varsa son görülen geçerli."""
    rows = conn.execute(
        """SELECT DISTINCT ON (b.ip) host(b.ip) AS ip, t.auth, t.host_keys,
                  CASE WHEN t.auth = 'password' THEN c.root_password END AS root_password, t.login_user, t.device_id,
                  (t.auth = 'password' AND t.login_secret IS NOT NULL) AS own_login,
                  (t.auth = 'password' AND device_os_family(b.id) = 'windows') AS windows_password
             FROM devices b JOIN device_ssh_trust t ON t.device_id = b.id
             LEFT JOIN device_credentials c ON c.device_id = b.id
            WHERE b.ip IS NOT NULL
            ORDER BY b.ip, b.online DESC, b.last_seen_at DESC NULLS LAST, b.id""").fetchall()
    os.makedirs(CRED_DIR, mode=0o700, exist_ok=True)
    wanted: dict[str, str] = {}
    windows_user, windows_password = admin_access(conn, "windows")
    for r in rows:
        if r["auth"] == "none":
            continue
        if r["own_login"]:
            # Çözülemeyen gizli değer (anahtar yenilenmiş) yalnız bu cihazı kapatır: genel parola yanlış kullanıcıyla denenmesin.
            try:
                with conn.transaction():
                    r = {**r, "root_password": root_password(conn, r["device_id"])}
            except Exception:  # noqa: BLE001
                continue
        wanted[r["ip"] + ".auth"] = r["auth"]
        if r["host_keys"]:
            wanted[r["ip"] + ".hosts"] = "".join(f"{HOST_ALIAS} {k}\n" for k in r["host_keys"])
        if r["root_password"]:
            wanted[r["ip"]] = r["root_password"]
        if r["login_user"]:
            wanted[r["ip"] + ".user"] = r["login_user"]
        elif r["windows_password"]:
            # Parolayla bağlanılan Windows cihaz: çağıranın verdiği genel (Linux) hesabın yerine Windows cihaz yönetici hesabı.
            # Windows parolası tanımlı değilse süzgeç bağlanmaz («parola tanımlı değil»): Linux parolası Windows'a gitmez.
            wanted[r["ip"] + ".user"] = windows_user
            wanted.setdefault(r["ip"], windows_password or NO_PASSWORD)
    for name in os.listdir(CRED_DIR):
        # .kaldiriliyor: kaldırılan istemcinin kilidi (unenroll_lock.py kendisi siler)
        if name not in wanted and not name.endswith((".tmp", ".kaldiriliyor")):
            os.unlink(os.path.join(CRED_DIR, name))
    for name, text in wanted.items():
        _put(name, text)


def ssh_options(conn, device_id: int) -> tuple[str, list[str]] | None:
    """Süzgeçten geçmeyen bağlantılar (sshfs) için: (auth, ssh -o seçenekleri). Onaysız ya da kimliği bilinmeyen: None."""
    row = conn.execute(
        """SELECT t.auth, host(b.ip) AS ip FROM device_ssh_trust t JOIN devices b ON b.id = t.device_id
            WHERE t.device_id = %s AND t.auth <> 'none' AND cardinality(t.host_keys) > 0""", (device_id,)).fetchone()
    if not row:
        return None
    sync(conn)
    hosts = os.path.join(CRED_DIR, row["ip"] + ".hosts")
    if not os.path.exists(hosts):
        return None
    opts = ["-o", "StrictHostKeyChecking=yes", "-o", "UserKnownHostsFile=" + hosts, "-o", "GlobalKnownHostsFile=/dev/null",
            "-o", "HostKeyAlias=" + HOST_ALIAS, "-o", "UpdateHostKeys=no"]
    if row["auth"] == "key":
        opts += ["-o", "IdentityFile=" + KEY, *KEY_OPTIONS]
    return row["auth"], opts


def identity_confirmed(conn, ip: str) -> bool:
    """Bu adresteki cihaz onaylı ve kimliğini ŞU AN kanıtlıyor mu (Samba parolası denenmeden önce). Gerçek bağlantı kurulur:
    ssh-keyscan imzayı doğrulamaz, açık kimliği kopyalayan cihaz onu yanıltabilir."""
    if not os.path.exists(os.path.join(CRED_DIR, ip + ".hosts")):
        return False
    access = (conn.execute("SELECT value FROM settings WHERE key = 'ssh_access'").fetchone() or {}).get("value") or {}
    # Ansible ile, süzgeçten (executor/ansible_gate; kullanıcı isteği 2026-12-09): kimlik sabitlenmiş dosyaya karşı denenir.
    from .executor import ansible_gate
    res = ansible_gate.run_one({"id": 0, "ip": ip}, access.get("user") or "root", access.get("password") or NO_PASSWORD,
                               command="true", timeout=20, connect_timeout=6)
    return res["rc"] == 0
