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

"""Yedek noktalarının başka yerdeki kopyası (kullanıcı isteği 2026-12-29): ağ paylaşımı (SMB), SFTP sunucusu ya da takılı disk (disks.py).

Taşıma ve şifreleme rclone'dur (crypt katmanı). crypt bozuk bloğu yakalar ama kesik ya da adı değiştirilmiş dosyayı yakalamaz (2026-12-29'da
denendi); bu yüzden her dosya geri okunup karşılaştırılır (check --download), bildirim en son gönderilir ve getirilen dosya bildirimdeki
sha256 ile denetlenmeden kullanılmaz. Dosya adları şifrelenmez: anlamsız adlı dosyaları biri «çöp» diye silmesin; yanlış parolada boş
liste yerine açık hata çıksın.

Ayarlar ortam değişkeniyle verilir (rclone.conf yazılmaz): komut satırında parola görünmez, kullanıcının yazdığı değer ayar enjekte edemez.
"""

from __future__ import annotations

import base64
import contextlib
import hashlib
import json
import logging
import os
import re
import shutil
import socket
import subprocess
import tempfile
import time

from . import COPY_STATE, OPENED, ROOT, STAMP, RestoreError, points, read_json, size_text, try_lock, write_json
from . import disks, lockbox

log = logging.getLogger("ankamon.restorepoint")

COMMON = ["--contimeout", "10s", "--timeout", "30s", "--retries", "1", "--low-level-retries", "2",
          "--transfers", "1", "--checkers", "1", "--buffer-size", "0"]
SEND_LOCK = "/run/ankamon/yedek-kopya.lock"
MIN_KEEP = 3   # gün
SHORT = 90   # listeleme, sınama (sn)


# ------------------------------------------------------------------ hedef

SMB_ADDRESS = re.compile(r"(?:smb:)?[\\/]*([^\\/:*?\"<>|\s]+)(?:[\\/]([^\\/:*?\"<>|]+)((?:[\\/][^\\/:*?\"<>|]+)*))?[\\/]?")
GUESTS = ("guest", "konuk", "misafir")   # parolasız paylaşımların hesabı


def parse_place(req: dict) -> dict:
    """Hedefin yeri ve hesabı, klasörü olmadan («Gözat…» da kullanır). SMB'de paylaşım ve hesap boş olabilir: önce konuk olarak denenir. Parola
    boşsa kayıtlı parola kullanılır (adres ve kullanıcı aynıysa). alt: adresin içinde yazılmış alt klasör."""
    kind = req.get("tur")
    text = {k: str(req.get(k) or "").strip() for k in ("adres", "kullanici")}
    password = str(req.get("parola") or "")
    if any(ord(c) < 32 for v in (*text.values(), password) for c in v):
        raise RestoreError("Alanlarda görünmeyen karakter olamaz.")
    if kind == "disk":
        disks.mount_point(text["adres"])
        return {"tur": "disk", "kimlik": text["adres"], "ad": "", "klasor": "", "sunucu": "", "paylasim": "", "alt": "", "kullanici_verildi": True}
    if kind == "smb":
        m = SMB_ADDRESS.fullmatch(text["adres"])
        if not m:
            raise RestoreError("Paylaşım adresi \\\\BİLGİSAYAR\\Paylaşım biçiminde olmalı.")
        host, share, sub, port = m.group(1), (m.group(2) or "").strip(), (m.group(3) or "").replace("\\", "/").strip("/"), 445
    elif kind == "sftp":
        host, share, sub = text["adres"], "", ""
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9.-]{0,252}|[0-9A-Fa-f:]{3,45}", host):
            raise RestoreError("Sunucu adresi geçersiz.")
        port = int(req.get("port") or 22)
        if not 1 <= port <= 65535:
            raise RestoreError("Port 1–65535 arasında olmalı.")
    else:
        raise RestoreError("Kopya yeri türü geçersiz.")
    if not text["kullanici"] and kind == "sftp":
        raise RestoreError(f"{host} kullanıcı adı ve parola istiyor.", "giris")
    domain, _, user = text["kullanici"].rpartition("\\") if kind == "smb" else ("", "", text["kullanici"])
    target = {"tur": kind, "sunucu": host, "port": port, "paylasim": share, "klasor": "", "alan": domain, "kullanici": user or "guest",
              "alt": sub, "kullanici_verildi": bool(user)}
    old = lockbox.load().get("hedef") or {}
    if password:
        target["parola"] = lockbox.obscure(password)
    elif old.get("parola") and all(old.get(k) == target[k] for k in ("tur", "sunucu", "port", "kullanici")):
        target["parola"] = old["parola"]
    elif kind == "smb" and target["kullanici"].lower() in GUESTS:
        target["parola"] = ""
    else:
        raise RestoreError("Parola gerekli.", "giris")
    _not_self(host)
    return target


def parse_target(req: dict) -> dict:
    """Kaydedilecek hedef: yer, hesap ve klasör eksiksiz olmalı. Değerler dar desenlerle doğrulanır."""
    if req.get("tur") != "disk" and not str(req.get("kullanici") or "").strip():
        raise RestoreError("Kullanıcı adı gerekli.")
    target = parse_place(req)
    if target["tur"] == "smb" and not target["paylasim"]:
        raise RestoreError("Paylaşım adresi \\\\BİLGİSAYAR\\Paylaşım biçiminde olmalı.")
    sub, _ = target.pop("alt"), target.pop("kullanici_verildi")
    text = str(req.get("klasor") or "").strip().replace("\\", "/")
    folder = "/".join(p for p in f"{sub}/{text}".split("/") if p)
    if not folder or ".." in folder.split("/") or not re.fullmatch(r"[^\x00-\x1f:*?\"<>|]{1,200}", folder):
        raise RestoreError("Klasör adı geçersiz.")
    # SFTP'de «/» ile başlayan klasör sunucunun köküne, başlamayan hesabın ev dizinine göredir.
    target["klasor"] = "/" + folder if target["tur"] == "sftp" and text.startswith("/") else folder
    if target["tur"] == "disk":
        disk = next((d for d in disks.listing() if d["kimlik"] == target["kimlik"]), None)
        if disk is None or disk["engel"]:
            raise RestoreError(f"«{disks.title(disk)}» kullanılamıyor: {disk['engel']}." if disk else "Seçilen disk takılı değil. Diski takın.")
        target["ad"] = target["sunucu"] = disks.title(disk)
    return target


def _not_self(host: str) -> None:
    try:
        addresses = {a[4][0] for a in socket.getaddrinfo(host, None)}
    except OSError as e:
        raise RestoreError(f"{host} bulunamadı. Adresi denetleyin ya da IP adresini yazın.") from e
    out = subprocess.run(["ip", "addr"], capture_output=True, text=True, timeout=10).stdout   # busybox: JSON çıktısı yok
    own = set(re.findall(r"^\s*inet6? ([0-9A-Fa-f.:]+)", out, re.M))
    if addresses & own:
        raise RestoreError("Bu adres Ankamon'un çalıştığı bilgisayar. Başka bir yer seçin.")


def label(target: dict) -> str:
    if target["tur"] == "disk":
        return f"{target['ad']} ▸ {target['klasor']}"
    if target["tur"] == "smb":
        return f"\\\\{target['sunucu']}\\{target['paylasim']}\\" + target["klasor"].replace("/", "\\")
    return f"{target['sunucu']}/{target['klasor'].lstrip('/')}"


def address(target: dict) -> str:
    """Kopya yeri penceresinin adres kutusundaki yazı."""
    if target["tur"] == "disk":
        return target["kimlik"]
    if target["tur"] == "smb":
        return f"\\\\{target['sunucu']}" + (f"\\{target['paylasim']}" if target["paylasim"] else "")
    return target["sunucu"]


def reach(target: dict):
    """Takılı disk iş boyunca bağlı kalır; ağdaki yerlerde yapılacak bir şey yok."""
    return disks.attached(target["kimlik"], target["ad"]) if target["tur"] == "disk" else contextlib.nullcontext()


@contextlib.contextmanager
def known_hosts(target: dict, req: dict | None = None, known: str | None = None):
    """SFTP sunucusunun kimliğini yazan geçici dosyanın yolu (ötekilerde boş). known verilmezse sunucudan alınıp kayıtlı olanla karşılaştırılır."""
    if target["tur"] != "sftp":
        yield ""
        return
    if known is None:
        known = pin_host(target)
        _same_host(target, known, lockbox.load().get("hedef") or {}, req or {})
    with tempfile.NamedTemporaryFile("w", suffix=".known_hosts") as f:
        f.write(known)
        f.flush()
        yield f.name


def pin_host(target: dict) -> str:
    """SFTP sunucusunun kimliği: kaydederken sabitlenir; değişirse rclone bağlanmaz."""
    r = subprocess.run(["ssh-keyscan", "-T", "8", "-p", str(target["port"]), target["sunucu"]], capture_output=True, text=True, timeout=40)
    lines = [line for line in r.stdout.splitlines() if line and not line.startswith("#")]
    if not lines:
        raise RestoreError(f"{target['sunucu']} yanıt vermiyor. Bilgisayar açık mı, adres doğru mu?")
    return "\n".join(lines) + "\n"


# ------------------------------------------------------------------ rclone

def crypt_env(remote: str, phrase: str, plain_suffix: bool = False) -> dict:
    env = {**os.environ, "RCLONE_CONFIG": "/dev/null", "GOMEMLIMIT": "64MiB",
           "RCLONE_CONFIG_KOPYA_TYPE": "crypt", "RCLONE_CONFIG_KOPYA_REMOTE": remote,
           "RCLONE_CONFIG_KOPYA_PASSWORD": lockbox.obscure(phrase),
           "RCLONE_CONFIG_KOPYA_FILENAME_ENCRYPTION": "off", "RCLONE_CONFIG_KOPYA_DIRECTORY_NAME_ENCRYPTION": "false"}
    if plain_suffix:
        env["RCLONE_CONFIG_KOPYA_SUFFIX"] = "none"
    return env


class Remote:
    """Bir hedefe rclone ile erişim. folder: hedefteki klasör; crypt katmanı onun üstünde (kopya:)."""

    def __init__(self, target: dict, phrase: str | None = None, known_hosts: str = "", subdir: str = ""):
        self.target = target
        path = "/".join(p for p in (target["klasor"], subdir) if p)
        # SMB'de kök paylaşım, takılı diskte bağlandığı dizin, SFTP'de hesabın ev dizinidir.
        base = disks.mount_point(target["kimlik"]) if target["tur"] == "disk" else target["paylasim"]
        self.plain = f"hedef:{base}/{path}" if base else f"hedef:{path}"
        self.root = f"hedef:{base}"
        self.local = f"{base}/{path}" if target["tur"] == "disk" else None
        self.env = crypt_env(self.plain, phrase) if phrase else {**os.environ, "RCLONE_CONFIG": "/dev/null", "GOMEMLIMIT": "64MiB"}
        c = "RCLONE_CONFIG_HEDEF_"
        if target["tur"] == "disk":
            disks.inside(base, target["klasor"])
            self.env[c + "TYPE"] = "local"
            return
        self.env |= {c + "TYPE": target["tur"], c + "HOST": target["sunucu"], c + "PORT": str(target["port"]), c + "USER": target["kullanici"]}
        if target["parola"]:
            self.env[c + "PASS"] = target["parola"]
        if target["tur"] == "smb":
            if target["alan"]:
                self.env[c + "DOMAIN"] = target["alan"]
        else:
            self.env |= {c + "KNOWN_HOSTS_FILE": known_hosts, c + "SHELL_TYPE": "none"}

    def run(self, *args: str, timeout: float = SHORT, stdin: bytes | None = None, progress=None) -> str:
        """rclone çalıştırır; hata kullanıcı metnine çevrilir. Bağlantı ortada donarsa rclone'un kendi süresi yetmez: dış süre şart."""
        cmd = ["rclone", *args, *COMMON]
        if progress:
            cmd += ["--use-json-log", "--stats", "3s", "--stats-log-level", "NOTICE"]
        with tempfile.TemporaryFile() as out:
            p = subprocess.Popen(cmd, env=self.env, stdin=subprocess.PIPE if stdin is not None else subprocess.DEVNULL,
                                 stdout=out, stderr=subprocess.PIPE)
            timer = _Killer(p, timeout)
            errors: list[str] = []
            try:
                if stdin is not None:
                    p.stdin.write(stdin)
                    p.stdin.close()
                for raw in p.stderr:
                    line = raw.decode("utf-8", "replace").strip()
                    if progress and line.startswith("{"):
                        data = _loads(line)
                        if "stats" in data:
                            progress(int(data["stats"].get("bytes") or 0))
                            continue
                        line = str(data.get("msg", ""))
                    if line:
                        errors.append(line)
            except BrokenPipeError:
                pass
            finally:
                code = p.wait()
                timer.stop()
            out.seek(0)
            if code:
                raise RestoreError(*reason("\n".join(errors[-12:]), self.target, timer.fired))
            return out.read().decode("utf-8", "replace")

    def settle(self, name: str) -> None:
        """Takılı diskte: karşılaştırma bellekteki kopyayı değil diske yazılanı okusun."""
        if self.local:
            disks.settle(f"{self.local}/{name}.bin")   # crypt dosya adına .bin ekler


class _Killer:
    def __init__(self, p: subprocess.Popen, seconds: float):
        import threading
        self.fired, self.__p = False, p
        self.__timer = threading.Timer(seconds, self.__kill)
        self.__timer.daemon = True
        self.__timer.start()

    def __kill(self) -> None:
        self.fired = True
        self.__p.kill()

    def stop(self) -> None:
        self.__timer.cancel()


def _loads(line: str) -> dict:
    try:
        data = json.loads(line)
        return data if isinstance(data, dict) else {}
    except ValueError:
        return {}


def explain(text: str, target: dict | None, timed_out: bool = False) -> str:
    return reason(text, target, timed_out)[0]


def reason(text: str, target: dict | None, timed_out: bool = False) -> tuple[str, str]:
    """rclone'un İngilizce iletisi → (kullanıcı metni, kod). Bilinmeyeni gizlemez. Kodlar: giris | izin | yanit-yok."""
    low, host = text.lower(), (target or {}).get("sunucu", "")
    share = (target or {}).get("paylasim", "")
    if (target or {}).get("tur") == "disk":
        for words, message in (
            (("file too large",), "Disk FAT32 biçiminde: 4 GB'tan büyük dosya alamıyor. Diski NTFS ya da exFAT olarak biçimlendirin (içindekiler silinir) ya da başka disk seçin."),
            (("read-only file system",), "Disk yazmaya karşı korumalı. Windows'ta düzgün çıkarılmamış olabilir: diski Windows'a takıp «Güvenle kaldır» ile çıkarın."),
            (("input/output error", "transport endpoint", "no such device"), "Disk okunamıyor ya da yazılamıyor. Çıkarılmış ya da bozulmuş olabilir."),
        ):
            if any(w in low for w in words):
                return message, ""
    for words, message, code in (
        (("key mismatch", "key is unknown", "knownhosts"), "Sunucunun kimliği değişmiş; bağlanılmadı. Sunucu yenilendiyse kopya yerini açıp yeniden kaydedin.", ""),
        (("logon is invalid", "logon_failure", "unable to authenticate", "message type 51", "bad username", "account_", "account has been"), "Kullanıcı adı ya da parola kabul edilmedi.", "giris"),
        (("bad network name", "bad_network_name", "share name"), f"Bu bilgisayarda «{share}» adlı paylaşım yok.", ""),
        (("directory not found", "object not found"), f"Bu adreste «{(target or {}).get('klasor', '')}» klasörü yok. Klasör adını kurtarma kartındaki gibi yazın.", ""),
        (("disk was full", "disk_full", "no space left", "quota"), "Kopya yerinde yer kalmadı.", ""),
        (("access is denied", "access_denied", "permission denied"), "Klasöre yazılamıyor. Bu hesaba yazma izni verin.", "izin"),
        (("bad magic", "failed to authenticate decrypted block", "not an encrypted file"), "Bu parola yedeği açmıyor.", ""),
        (("no such host", "connection refused", "i/o timeout", "no route to host", "network is unreachable", "connection reset", "timed out",
          "deadline exceeded", "host is down"), f"{host} yanıt vermiyor. Bilgisayar açık mı, adres doğru mu?", "yanit-yok"),
    ):
        if any(w in low for w in words):
            return message, code
    if timed_out:
        return f"{host} yanıt vermeyi bıraktı; aktarım kesildi.", "yanit-yok"
    return "Kopya yeri hata verdi: " + (text.strip().splitlines() or ["bilinmeyen hata"])[-1][:300], ""


# ------------------------------------------------------------------ kaydetme ve sınama

def save_target(req: dict) -> dict:
    """Hedefi gerçekten yazıp okuyarak sınar; geçerse kaydeder."""
    secret = lockbox.load()
    if not secret.get("parola"):
        raise RestoreError("Önce kurtarma parolası belirleyin.", "phrase")
    target = parse_target(req)
    known = ""
    with reach(target), known_hosts(target, req) as known_file:
        if known_file:
            with open(known_file, encoding="utf-8") as f:
                known = f.read()
        remote = Remote(target, known_hosts=known_file)
        probe(remote)
        free = free_bytes(remote)
    if known:
        with os.fdopen(os.open(lockbox.KNOWN_HOSTS, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f:
            f.write(known)
    old = secret.get("hedef") or {}
    secret["hedef"] = target
    lockbox.save(secret)
    if not old or label(old) != label(target):   # başka yer: oraya henüz hiçbir şey gönderilmedi
        write_json(COPY_STATE, {})
    return {"yer": label(target), "bos": free}


def probe(remote: Remote) -> None:
    """Klasörü açar, deneme dosyası yazıp geri okur ve siler."""
    remote.run("mkdir", remote.plain)
    content = os.urandom(24).hex()
    name = f"{remote.plain}/ankamon-deneme-{content[:8]}.txt"
    remote.run("rcat", name, stdin=content.encode())
    try:
        if remote.run("cat", name).strip() != content:
            raise RestoreError("Yazılan deneme dosyası geri okunamadı.")
    finally:
        try:
            remote.run("deletefile", name)
        except RestoreError:
            log.warning("deneme dosyası silinemedi: %s", name)


def _marks(known: str) -> set[str]:
    """known_hosts satırlarındaki anahtarların izleri (sunucunun kendi ekranında görünen biçimle aynı)."""
    out = set()
    for line in known.splitlines():
        parts = line.split()
        if len(parts) >= 3:
            out.add("SHA256:" + base64.b64encode(hashlib.sha256(base64.b64decode(parts[2])).digest()).decode().rstrip("="))
    return out


def _same_host(target: dict, known: str, old: dict, req: dict) -> None:
    """Kimliği sabitlenmiş sunucu değişmişse kayıtlı parola yeni kimliğe kendiliğinden gönderilmez: araya giren biri de olabilir."""
    if old.get("tur") != "sftp" or (old["sunucu"], old["port"]) != (target["sunucu"], target["port"]) or not os.path.exists(lockbox.KNOWN_HOSTS):
        return
    with open(lockbox.KNOWN_HOSTS, encoding="utf-8") as f:
        before = _marks(f.read())
    now = _marks(known)
    if not before or before & now:
        return
    if not (req.get("kimlik_onay") and req.get("parola")):
        raise RestoreError(f"{target['sunucu']} sunucusunun kimliği değişmiş. Sunucuyu siz yenilediyseniz sunucu hesabının parolasını yeniden yazıp onaylayın; "
                           f"yenilemediyseniz ağda araya giren biri olabilir. Yeni kimlik: {', '.join(sorted(now))}", "hostkey")


def free_bytes(remote: Remote) -> int | None:
    try:
        return int(json.loads(remote.run("about", remote.root, "--json")).get("free"))
    except (RestoreError, ValueError, TypeError):
        return None   # SFTP sunucularının çoğu vermez; engel değil


def remove_target() -> None:
    secret = lockbox.load()
    secret.pop("hedef", None)
    lockbox.save(secret)
    for path in (lockbox.KNOWN_HOSTS, COPY_STATE):
        if os.path.exists(path):
            os.remove(path)


def saved(subdir: str = "", phrase: str | None = None) -> Remote:
    secret = lockbox.load()
    if not secret.get("hedef"):
        raise RestoreError("Kopya yeri tanımlı değil.")
    return Remote(secret["hedef"], phrase or lockbox.phrase(), lockbox.KNOWN_HOSTS, subdir)


# ------------------------------------------------------------------ gönderme

def due() -> str | None:
    """Gönderilmeyi bekleyen en yeni sağlam noktanın damgası."""
    secret = lockbox.load()
    if not secret.get("hedef") or not secret.get("parola"):
        return None
    state = read_json(COPY_STATE)
    h = points.helper()
    # Geri dönmeden önceki durumun noktası gönderilmez: çoğu kez bozuk veridir, uzaktaki sağlam günleri listeden düşürmesin.
    good = h.son_saglam(points.BACKUPS, lambda n: n.get("kaynak") != "geri-donus")
    there = {state.get("son_damga"), *(n.get("damga") for n in state.get("noktalar") or [])}
    if not good or (good["damga"] in there and state.get("set") == secret.get("set")):
        return None
    return good["damga"]


def send(force: bool = False) -> None:
    lock = try_lock(SEND_LOCK)
    stamp = due()
    if lock is None or stamp is None:
        return
    state = read_json(COPY_STATE)
    if not force and state.get("sonraki_deneme", 0) > time.time():
        return
    secret = lockbox.load()
    state |= {"suruyor": stamp, "yuzde": 0, "basladi": int(time.time())}
    write_json(COPY_STATE, state)
    try:
        _send_point(points.Point("yerel", stamp), secret, state)
    except (RestoreError, OSError, ValueError, KeyError, subprocess.SubprocessError) as e:
        failures = int(state.get("deneme") or 0) + 1
        now = int(time.time())
        state |= {"hata": str(e), "hata_zamani": now, "deneme": failures, "ilk_hata": state.get("ilk_hata") or now,
                  "sonraki_deneme": now + min(600 * failures, 3600)}
        log.warning("yedek kopyası gönderilemedi (%s. deneme): %s", failures, e)
    else:
        for key in ("hata", "hata_zamani", "deneme", "ilk_hata", "sonraki_deneme"):
            state.pop(key, None)
        log.info("yedek kopyası gönderildi: %s", stamp)
    finally:
        for key in ("suruyor", "yuzde", "basladi"):
            state.pop(key, None)
        write_json(COPY_STATE, state)
        lock.close()


def _send_point(point: points.Point, secret: dict, state: dict) -> None:
    try:
        point.verify()   # diskte sonradan bozulan dosya «sağlam kopya» diye gönderilmesin
    except RestoreError as e:
        points.helper().bozuk_isaretle(points.BACKUPS, point.stamp, str(e))
        raise
    with reach(secret["hedef"]):
        remote = saved(secret["set"])
        send_files(remote, point, lambda percent: write_json(COPY_STATE, state | {"yuzde": percent}))
        state |= {"son_damga": point.stamp, "son_zaman": int(time.time()), "set": secret["set"]}
        state["noktalar"] = listing(remote)
        _prune(remote, state)
        state["bos"] = free_bytes(remote)


def point_files(point: points.Point) -> list[tuple[str, str]]:
    """Noktanın gönderilecek dosyaları: (yol, ad). Bildirim EN SON: bildirimi olan kopya tamdır."""
    from ..executor import ssh_key_jobs
    files = [(f"{point.dir}/{d['ad']}", d["ad"]) for d in point.manifest["dosyalar"]]
    if os.path.exists(ssh_key_jobs.RECOVERY):   # giriş anahtarı: hep güncel kopya (parola değiştiyse noktanın içindeki eski kalır)
        files.append((ssh_key_jobs.RECOVERY, f"{points.KEY_PART}-{point.stamp}.enc"))
    return files + [(f"{point.dir}/nokta-{point.stamp}.json", f"nokta-{point.stamp}.json")]


def send_files(remote: Remote, point: points.Point, report) -> None:
    """Noktayı gönderir ve geri okuyup karşılaştırır. report(yüzde) en sık 3 saniyede bir çağrılır."""
    files = point_files(point)
    total, done = sum(os.path.getsize(p) for p, _ in files) or 1, 0
    remote.run("mkdir", "kopya:")
    remote.run("delete", "kopya:", "--max-depth", "1", "--include", "*.partial")
    last = [0.0]

    def progress(n: int) -> None:
        if time.monotonic() - last[0] >= 3:
            last[0] = time.monotonic()
            report(min(99, int((done + n) * 50 / total)))

    for path, name in files:
        size = os.path.getsize(path)
        limit = 180 + size / 500_000
        remote.run("copyto", path, "kopya:" + name, timeout=limit, progress=progress)
        done += size
        remote.settle(name)
        _compare(remote, path, name, limit, progress)
        done += size


def _compare(remote: Remote, path: str, name: str, limit: float, progress) -> None:
    """Gönderileni geri okuyup karşılaştırır: boyutu ve zamanı aynı bozuk kopyayı rclone copy «aynı» sayar."""
    with tempfile.TemporaryDirectory(dir=ROOT) as d:   # check dizin ister; /data aynı disktir, sabit bağ yer tutmaz
        os.link(path, f"{d}/{name}")
        try:
            remote.run("check", "--download", "--one-way", d, "kopya:", "--include", "/" + name, timeout=limit, progress=progress)
        except RestoreError as e:
            try:
                remote.run("deletefile", "kopya:" + name)
            except RestoreError:
                pass
            raise RestoreError(f"Gönderilen kopya doğrulanamadı ({name}). {e}") from e


def listing(remote: Remote) -> list[dict]:
    """Klasördeki tam noktalar (bildirimi olanlar), yeniden eskiye. Yalnız ada ve boyuta bakar."""
    sizes: dict[str, int] = {}
    complete = set()
    for item in json.loads(remote.run("lsjson", "kopya:", "--files-only", "--no-modtime") or "[]"):
        name = item.get("Name", "")
        if not points.PART_NAME.fullmatch(name):
            continue
        stamp = STAMP.search(name).group(0)
        sizes[stamp] = sizes.get(stamp, 0) + max(0, int(item.get("Size") or 0))
        if name.startswith("nokta-"):
            complete.add(stamp)
    return [{"damga": s, "boyut": sizes[s]} for s in sorted(complete, reverse=True)]


def _prune(remote: Remote, state: dict) -> None:
    from .. import db
    try:
        with db.connect() as conn:
            plan, closed = points.plan(conn)
    except Exception:  # noqa: BLE001 — ayar okunamazsa silme yapılmaz, sonraki gönderimde yeniden denenir
        log.exception("saklama günü okunamadı")
        return
    state["noktalar"] = keep_points(remote, state["noktalar"], plan["copy"]["days"], closed)


def keep_points(remote: Remote, there: list[dict], days: int, closed: str) -> list[dict]:
    """Saklama süresi dolan noktaları siler; kalanları döner."""
    kept = points.helper().saklanacak([n["damga"] for n in there], max(MIN_KEEP, days), None, closed)
    for old in [n for n in there if n["damga"] not in kept]:
        drop_point(remote, old["damga"])
    return [n for n in there if n["damga"] in kept]


def drop_point(remote: Remote, stamp: str) -> None:
    """Önce bildirim: yarıda kesilirse kalan parçalar tam nokta gibi görünmez."""
    remote.run("deletefile", f"kopya:nokta-{stamp}.json")
    remote.run("delete", "kopya:", "--max-depth", "1", "--include", f"/*-{stamp}.*")


# ------------------------------------------------------------------ listeleme ve getirme (yeni bilgisayar)

def browse(req: dict) -> dict:
    """Kopya yerindeki bütün noktalar. Hedef verilmezse kayıtlı olan; parola verilmezse kayıtlı kurtarma parolası."""
    target, phrase, known = _source(req)
    with reach(target), known_hosts(target, known=known) as known_file:
        root = Remote(target, known_hosts=known_file)
        dirs = [i["Name"] for i in json.loads(root.run("lsjson", root.plain, "--dirs-only", "--no-modtime") or "[]")
                if re.fullmatch(r"ankamon-\d{8}-[0-9a-f]{6}", i.get("Name", ""))]
        found, locked = [], 0
        for name in sorted(dirs, reverse=True):
            remote = Remote(target, phrase, known_file, name)
            items = listing(remote)
            if not items:
                continue
            try:
                manifest = json.loads(remote.run("cat", f"kopya:nokta-{items[0]['damga']}.json"))
            except (RestoreError, ValueError) as e:
                if "parola" not in str(e):
                    raise
                locked += len(items)
                continue
            info = points.summary(manifest) if isinstance(manifest, dict) and manifest.get("damga") == items[0]["damga"] else {}
            found += [{**i, "set": name, "satirlar": info.get("satirlar") if n == 0 else None, "surum": info.get("surum", "")}
                      for n, i in enumerate(items)]
    if not found and locked:
        raise RestoreError("Bu parola yedeği açmıyor. Dosya eskiyse o zamanki parolayı deneyin.", "phrase")
    newest = read_json(COPY_STATE).get("son_damga") if not req.get("hedef") else None
    return {"yer": label(target), "noktalar": sorted(found, key=lambda x: x["damga"], reverse=True), "kilitli": locked,
            "daha_yeni_vardi": newest if newest and not any(f["damga"] >= newest for f in found) else None}


def _source(req: dict) -> tuple[dict, str, str]:
    phrase = str(req.get("kurtarma_parolasi") or "") or lockbox.phrase()
    if not phrase:
        raise RestoreError("Kurtarma parolası gerekli.", "phrase")
    if req.get("hedef"):
        target = parse_target(req["hedef"])
        return target, phrase, pin_host(target) if target["tur"] == "sftp" else ""
    target = lockbox.load().get("hedef")
    if not target:
        raise RestoreError("Kopya yeri tanımlı değil.")
    known = ""
    if os.path.exists(lockbox.KNOWN_HOSTS):
        with open(lockbox.KNOWN_HOSTS, encoding="utf-8") as f:
            known = f.read()
    return target, phrase, known


def fetch(req: dict, report) -> str:
    """Noktayı getirir, bildirimle denetler ve OPENED altına koyar. report(yüzde) ilerlemeyi yazar."""
    from . import package
    stamp, name = str(req.get("damga")), str(req.get("set"))
    if not STAMP.fullmatch(stamp) or not re.fullmatch(r"ankamon-\d{8}-[0-9a-f]{6}", name):
        raise RestoreError("Yedek seçimi geçersiz.")
    target, phrase, known = _source(req)
    partial = f"{OPENED}/.{stamp}.kismi"
    shutil.rmtree(partial, ignore_errors=True)
    os.makedirs(partial, 0o700)
    try:
        with reach(target), known_hosts(target, known=known) as known_file:
            remote = Remote(target, phrase, known_file, name)
            total = next((i["boyut"] for i in listing(remote) if i["damga"] == stamp), 0)
            if not total:
                raise RestoreError("Bu kopya artık yok; listeyi yenileyin.")
            if shutil.disk_usage(OPENED).free < total * 1.2:
                raise RestoreError(f"Diskte yer kalmadı: {size_text(total * 1.2)} gerekiyor.")
            remote.run("copy", "kopya:", partial, "--max-depth", "1", "--include", f"/*-{stamp}.*", timeout=300 + total / 300_000,
                       progress=lambda n: report(min(99, int(n * 100 / total))))
        return package.accept(partial, stamp, foreign=lockbox.phrase() != phrase)
    finally:
        shutil.rmtree(partial, ignore_errors=True)
