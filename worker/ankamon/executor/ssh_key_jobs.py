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

"""SSH güveni işleri (kullanıcı isteği 2026-11-30; bkz. ankamon/ssh_trust.py):
  ssh_key_install   Ankamon'un açık anahtarını cihaza yazar, anahtarla girişi sınar; tutarsa cihaz yalnız anahtara geçer
  ssh_root_rotate   anahtarlı cihazda root'a cihaza özel rastgele parola verir (şifreli saklanır)
  ssh_login_test    cihaza özel parolayla (Cihaz güveni ▸ Cihaza özel parola) cihaza girilebiliyor mu (kullanıcı isteği 2026-12-22)
  ssh_hostkey_renew cihazın SSH kimliğini yeniden üretir (aynı imajdan çıkan tahtalarda kimlik kopyadır) ve yenisini sabitler
  ssh_key_restore   anahtarların kurtarma parolasıyla şifreli kopyasını geri yükler (kopyayı restorepoint/lockbox.py alır →
                    /data/ssh-recovery, yedeklere girer)
Parolalar komut satırına yazılmaz (stdin).
"""

from __future__ import annotations

import io
import os
import secrets
import shlex
import subprocess
import tarfile

from .. import ssh_trust
from . import ansible_gate

RECOVERY_DIR = "/data/ssh-recovery"
RECOVERY = RECOVERY_DIR + "/ankamon-ssh.enc"
_FILES = ("ankamon_ed25519", "ankamon_ed25519.pub", "cred.key")

# Anahtar kurulurken cihaz giriş parolasını reddetti (sshpass çıkış kodu 5): key_error bu notla başlar. Genel bakış ▸
# Öneriler (RecommendationsApi passwordRejected) bu öneki arar: metni değiştirirsen orayı da değiştir.
PASSWORD_REJECTED = "Parola reddediliyor"
# Cihazı başka bir Ankamon yönetiyor (Api\\EnrollApi::precheck de aynı önekle yazar): kendiliğinden kurulum bu cihazı yeniden denemez.
OTHER_ANKAMON = "Başka bir Ankamon yönetiyor"

_INSTALL = r"""
set -e; umask 077
h=$(getent passwd "$(id -un)" 2>/dev/null | cut -d: -f6); [ -n "$h" ] || h=$HOME
mkdir -p "$h/.ssh"; chmod 700 "$h/.ssh"; f="$h/.ssh/authorized_keys"; touch "$f"; chmod 600 "$f"
b=${K#* }; b=${b%% *}
if [ -n "${KORU:-}" ] && tr -d '\r' < "$f" | awk -v b="$b" '$1 ~ /^(ssh-ed25519|ssh-rsa)$/ && NF == 3 && $2 != b && ($3 == "ankamon" || $3 ~ /^ankamon:[A-Za-z0-9._-]+:[0-9a-f]+$/) { v = 1 } END { exit !v }'; then
  echo "@BASKA-ANKAMON" >&2; exit 9
fi
if ! grep -qxF "$K" "$f"; then
  # Aynı anahtarın eski açıklamalı satırı yenisiyle değişir.
  t=$(mktemp "$f.XXXXXX"); grep -vF " $b" "$f" > "$t" || true; cat "$t" > "$f"; rm -f "$t"
  [ ! -s "$f" ] || [ -z "$(tail -c 1 "$f")" ] || echo >> "$f"
  printf '%s\n' "$K" >> "$f"
fi
"""

# Yeni anahtarlar yanda üretilir: yarıda kalırsa eskiler durur.
_RENEW = r"""
set -e; umask 077
d=$(mktemp -d); mkdir -p "$d/etc/ssh"; ssh-keygen -A -f "$d" >/dev/null
ls "$d"/etc/ssh/ssh_host_*_key >/dev/null
mkdir "$d/eski"; cp -p /etc/ssh/ssh_host_* "$d/eski/"
koy() { rm -f /etc/ssh/ssh_host_*_key /etc/ssh/ssh_host_*_key.pub; cp -p "$1"/ssh_host_* /etc/ssh/; chmod 600 /etc/ssh/ssh_host_*_key; chmod 644 /etc/ssh/ssh_host_*_key.pub; }
koy "$d/etc/ssh"
if systemctl restart ssh 2>/dev/null || systemctl restart sshd 2>/dev/null || service ssh restart >/dev/null 2>&1 \
   || kill -HUP "$(cat /run/sshd.pid 2>/dev/null)" 2>/dev/null; then
  cat /etc/ssh/ssh_host_*_key.pub; rm -rf "$d"
else
  koy "$d/eski"; rm -rf "$d"; echo "Yönetim servisi yeniden başlatılamadı; eski cihaz yönetim kimliği geri kondu." >&2; exit 1
fi
"""


def _run(device: dict, user: str, password: str, remote: str, stdin: str = "", extra: dict | None = None, timeout: int = 30) -> dict:
    """Ansible ile, SSH güveni süzgecinden (executor/ansible_gate; kullanıcı isteği 2026-12-09). sudo parolası stdin'den
    gider (komut satırına, SSH etkinlik kaydına yazılmaz); extra: süzgeç ortamı (ANKAMON_SSH_FORCE_KEY…)."""
    if not device.get("ip"):
        return {"status": "unreachable", "rc": None, "output": "Cihazın IP adresi yok."}
    res = ansible_gate.run_one(device, user, password, command=remote, stdin=stdin or None, extra_env=extra,
                               timeout=timeout, connect_timeout=8)
    if res["status"] == "timeout":
        return {"status": "failed", "rc": None, "output": f"Zaman aşımı ({timeout} sn)."}
    out, err, rc = res["stdout"].strip(), res["stderr"].strip(), res["rc"]
    if rc == 0:
        return {"status": "ok", "rc": 0, "output": out}
    return {"status": "unreachable" if rc in (5, 255) else "failed", "rc": rc, "output": err or out or "Başarısız."}


def install_key(device: dict, user: str, password: str, protect: bool = False) -> dict:
    """protect: başka bir Ankamon'un yönettiği cihaza dokunulmaz (kendiliğinden çalışan kurulum; kullanıcı kararı 2026-12-27).
    device["login_user"]: cihaza özel kullanıcı (göç 076; süzgeç onunla bağlanır). root değilse anahtar sudo ile genel
    kullanıcıya (root) yazılır: Ankamon'un işlemleri root ister; sınama genel kullanıcıyla yapılır."""
    script = "K=" + shlex.quote(ssh_trust.public_key()) + ("; KORU=1" if protect else "; KORU=") + "\n" + _INSTALL
    remote, stdin = "sh -c " + shlex.quote(script), ""
    if device.get("login_user") and device["login_user"] != user:
        # sudo parolayı stdin'den okur (komut satırına yazılmaz); zaten root ise (uid 0) sudo gerekmez.
        remote = ("sh -c " + shlex.quote(
            f'if [ "$(id -un)" = {shlex.quote(user)} ]; then exec sh -c {shlex.quote(script)}; fi; '
            f"exec sudo -S -p '' -u {shlex.quote(user)} -H sh -c {shlex.quote(script)}"))
        stdin = (device.get("login_password") or "") + "\n"
    res = _run(device, user, password, remote, stdin)
    if res["rc"] == 5:
        return {**res, "output": f"{PASSWORD_REJECTED}: {res['output']}"}
    if res["rc"] == 9 and "@BASKA-ANKAMON" in res["output"]:
        return {**res, "output": f"{OTHER_ANKAMON}: «İstemci kur» hazır komutuyla devralınabilir."}
    if res["status"] != "ok":
        if stdin and res["status"] == "failed":
            res["output"] = f"«{device['login_user']}» ile girildi ama yönetici (sudo) yetkisi alınamadı: " + res["output"].splitlines()[-1]
        return res
    test = _run(device, user, password, "true", extra={"ANKAMON_SSH_FORCE_KEY": "1", "ANKAMON_SSH_GENERAL_USER": "1"})
    if test["status"] != "ok":
        return {**test, "status": "failed", "output": "Anahtar yazıldı ama anahtarla girilemedi: " + test["output"]}
    return {"status": "ok", "rc": 0, "output": "Anahtar kuruldu ve sınandı; cihaza artık yalnız anahtarla bağlanılır."}



def test_key(device: dict, user: str) -> dict:
    """Ankamon'un anahtarıyla giriş sınaması: parola gönderilmez (bkz. tasks/ssh_trust_upkeep._key_check)."""
    return _run(device, user, "", "echo ankamon", extra={"ANKAMON_SSH_FORCE_KEY": "1", "ANKAMON_SSH_GENERAL_USER": "1"}, timeout=15)

def login_of(conn, device_id: int) -> dict:
    user = ssh_trust.login_user(conn, device_id)
    return {"login_user": user, "login_password": ssh_trust.root_password(conn, device_id) if user else None}


def store_install(conn, device_id: int, res: dict) -> None:
    if res["status"] == "ok":
        # Cihaza özel parola anahtara geçince de saklanır (kullanıcı isteği 2026-12-22): anahtar ileride reddedilirse (imaj
        # yenilendi) yine yalnız o parola denenir, cihaz yönetici hesapları havuzu bu cihazda kullanılmaz.
        conn.execute(
            """UPDATE device_ssh_trust SET auth = 'key', key_ok_at = now(), key_tried_at = now(), key_error = ''
                WHERE device_id = %s AND auth <> 'none'""", (device_id,))
        conn.execute("UPDATE netscan_state SET version = version + 1 WHERE id = 1")  # açık grid'ler hemen tazelensin
    else:
        conn.execute("UPDATE device_ssh_trust SET key_tried_at = now(), key_error = %s WHERE device_id = %s",
                     (res["output"][:300], device_id))


def job_install(conn, device: dict, user: str, password: str) -> dict:
    res = install_key({**device, **login_of(conn, device["device_id"])}, user, password)
    store_install(conn, device["device_id"], res)
    if res["status"] == "ok":   # yönetici istedi: cihazda önceki bir Ankamon varsa izleri silinir (client_takeover)
        conn.execute("UPDATE device_ssh_trust SET takeover_due = true, takeover_tried_at = NULL WHERE device_id = %s", (device["device_id"],))
    ssh_trust.sync(conn)
    return res


def rotate_root(conn, device: dict, user: str, password: str) -> dict:
    row = conn.execute("SELECT auth, root_secret, root_rotated_at FROM device_ssh_trust WHERE device_id = %s",
                       (device["device_id"],)).fetchone()
    if not row or row["auth"] != "key":
        return {"status": "skipped", "rc": None, "output": "Atlandı: cihaz henüz anahtara geçmemiş."}
    if user != "root":
        return {"status": "skipped", "rc": None, "output": "Atlandı: Ankamon bu cihaza cihaz yönetici hesabıyla bağlanmıyor."}
    new = secrets.token_urlsafe(18)
    crypted = subprocess.run(["openssl", "passwd", "-6", "-stdin"], input=new.encode(), capture_output=True, check=True,
                             timeout=20).stdout.decode().strip()
    # Önce saklanır: parola cihazda değişip bağlantı koparsa kaybolmasın.
    conn.execute("UPDATE device_ssh_trust SET root_secret = pgp_sym_encrypt(%s, %s) WHERE device_id = %s",
                 (new, ssh_trust.cred_key(), device["device_id"]))
    # Düz chpasswd ETAP'ın PAM zincirinde reddedilir: özet (-e). Sonra /etc/shadow'dan doğrulanır.
    res = _run(device, user, password, "sh -c " + shlex.quote(
        "IFS= read -r h; printf 'root:%s\\n' \"$h\" | chpasswd -e && [ \"$(getent shadow root | cut -d: -f2)\" = \"$h\" ]"), crypted + "\n")
    if res["status"] == "ok":
        conn.execute("UPDATE device_ssh_trust SET root_rotated_at = now() WHERE device_id = %s", (device["device_id"],))
        conn.execute("DELETE FROM device_credentials WHERE device_id = %s", (device["device_id"],))
        return {"status": "ok", "rc": 0, "output": "Cihaz yönetici hesabına bu cihaza özel rastgele parola verildi."}
    if res["status"] == "failed" and res["rc"] is not None:   # cihazda açıkça reddedildi: eski parola geçerli
        conn.execute("UPDATE device_ssh_trust SET root_secret = %s, root_rotated_at = %s WHERE device_id = %s",
                     (row["root_secret"], row["root_rotated_at"], device["device_id"]))
        return res
    return {**res, "output": "Belirsiz: bağlantı koptu, parola değişmiş olabilir (yeni parola saklandı). " + res["output"]}


def test_login(conn, device: dict, user: str, password: str) -> dict:
    """Cihaza özel parolanın cihazda geçip geçmediği (kullanıcı isteği 2026-12-22). Parola istekle gelmez: kayıtlı olan
    (önce Cihaza özel parola penceresinde girilen, yoksa Ankamon'un verdiği) okunur. Bağlantı süzgeçten geçer; yalnız
    sabitlenmiş kimliğe gider (ANKAMON_SSHPASS_DIRECT: denenen hesap, cihaz dosyası değil)."""
    device_id = device["device_id"]
    row = conn.execute(
        """SELECT host(b.ip) AS ip, COALESCE(t.auth, 'none') AS auth,
                  cardinality(COALESCE(t.host_keys, '{}')) > 0 AND cardinality(COALESCE(t.pending_host_keys, '{}')) = 0 AS pinned
             FROM devices b LEFT JOIN device_ssh_trust t ON t.device_id = b.id WHERE b.id = %s""", (device_id,)).fetchone()
    secret = ssh_trust.root_password(conn, device_id)
    if not row or not secret:
        return {"status": "skipped", "rc": None, "output": "Atlandı: bu cihazın özel parolası yok."}
    if row["auth"] == "none" or not row["pinned"]:
        return {"status": "skipped", "rc": None, "output": "Atlandı: cihazın yönetim kimliği henüz kaydedilmedi ya da değişti; "
                "Ankamon kimliği kaydedince (birkaç dakika) yeniden deneyin."}
    name = ssh_trust.login_user(conn, device_id) or user
    res = ansible_gate.run_one({"id": device_id, "ip": row["ip"] or device.get("ip")}, name, secret, command="echo ok",
                               timeout=25, connect_timeout=8, extra_env={"ANKAMON_SSHPASS_DIRECT": "1"})
    text = ((res.get("stderr") or "") + (res.get("output") or "")).lower()
    if res["rc"] == 0:
        return {"status": "ok", "rc": 0, "output": f"Parola doğru: «{name}» hesabıyla girildi."}
    if res["rc"] == 5 or "denied" in text:
        return {"status": "failed", "rc": res["rc"], "output": f"Parola yanlış: «{name}» hesabı bu parolayla kabul edilmedi."}
    if res["status"] in ("unreachable", "timeout"):
        return {"status": "unreachable", "rc": res["rc"], "output": "Cihaza ulaşılamadı; parola denenemedi."}
    return {"status": "failed", "rc": res["rc"], "output": (res.get("stderr") or res.get("stdout") or "Denenemedi.").strip()[:300]}


def renew_hostkey(conn, device: dict, user: str, password: str) -> dict:
    res = _run(device, user, password, "sh -c " + shlex.quote(_RENEW), timeout=60)
    keys = ssh_trust.parse_host_keys(res["output"])
    if res["status"] != "ok" or not keys:
        return res if res["status"] != "ok" else {"status": "failed", "rc": None, "output": "Yeni cihaz yönetim kimliği okunamadı."}
    # Kimlik doğrulanmış bağlantının içinden okundu: ağdan yeniden öğrenmeye gerek yok.
    conn.execute(
        """UPDATE device_ssh_trust SET host_keys = %s, host_keys_at = now(), pending_host_keys = '{}', pending_at = NULL,
                  hostkey_renew_due = false
            WHERE device_id = %s""", (keys, device["device_id"]))
    ssh_trust.sync(conn)
    return {"status": "ok", "rc": 0, "output": "Cihaz yönetim kimliği yenilendi ve kaydedildi."}


def _openssl(args: list[str], data: bytes, phrase: str) -> bytes:
    r, w = os.pipe()
    try:
        os.write(w, phrase.encode() + b"\n")
        os.close(w)
        p = subprocess.run(["openssl", "enc", "-aes-256-cbc", "-pbkdf2", "-iter", "600000", "-salt", "-pass", f"fd:{r}", *args],
                           input=data, capture_output=True, pass_fds=(r,), timeout=60)
    finally:
        os.close(r)
    if p.returncode:
        raise RuntimeError("Kurtarma parolası yanlış ya da dosya bozuk.")
    return p.stdout


def recovery_save(phrase: str) -> str:
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w") as tar:
        for name in _FILES:
            tar.add(os.path.join(ssh_trust.SSH_DIR, name), arcname=name)
    os.makedirs(RECOVERY_DIR, mode=0o755, exist_ok=True)
    fd = os.open(RECOVERY + ".tmp", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "wb") as f:
        f.write(_openssl(["-e"], buf.getvalue(), phrase))
    os.rename(RECOVERY + ".tmp", RECOVERY)
    return "Anahtarın şifreli kurtarma kopyası alındı; yedeklere girer."


def recovery_load(phrase: str) -> str:
    if not os.path.exists(RECOVERY):
        raise RuntimeError("Kurtarma kopyası yok (/data/ssh-recovery).")
    with open(RECOVERY, "rb") as f:
        data = _openssl(["-d"], f.read(), phrase)
    with tarfile.open(fileobj=io.BytesIO(data)) as tar:
        files = {name: tar.extractfile(name).read() for name in _FILES}
    for name, content in files.items():
        path = os.path.join(ssh_trust.SSH_DIR, name)
        if os.path.exists(path):
            os.replace(path, path + ".onceki")
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "wb") as f:
            f.write(content)
    ssh_trust.ensure_keys()
    return "Giriş anahtarı kurtarma kopyasından geri yüklendi."
