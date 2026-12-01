# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Ankamon — ETAP akıllı tahtaları için merkezi log, izleme ve yönetim sunucusu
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

"""Cihazda karantina (tek dosya, standart kitaplık): put | restore. Girdi stdin'de JSON, çıktı JSON.

Yol bileşen bileşen O_NOFOLLOW ile açılır: kullanıcı yazabildiği bir dizini bağlantıyla değiştirerek başka dosyaya işlem
yaptıramaz. Dosyanın özeti bulgudakiyle aynı değilse dokunulmaz. Karantina: /var/lib/ankamon-av/quarantine/<id>.{bin,json}.
"""

import hashlib
import json
import os
import stat
import sys

Q = "/var/lib/ankamon-av/quarantine"


def fail(code, text):
    print(json.dumps({"ok": False, "code": code, "error": text}, ensure_ascii=False))
    raise SystemExit(0)


def open_parent(path):
    """(dizin fd, dosya adı) — hiçbir bileşen bağlantı olamaz."""
    parts = [p for p in path.split("/") if p]
    if not path.startswith("/") or not parts or ".." in parts:
        fail("path", "Geçersiz yol.")
    fd = os.open("/", os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC)
    try:
        for p in parts[:-1]:
            nxt = os.open(p, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=fd)
            os.close(fd)
            fd = nxt
    except FileNotFoundError:
        fail("gone", "Dizin artık yok.")
    except OSError as e:
        fail("path", "Dizin açılamadı (yol bağlantı içeriyor olabilir): %s" % e.strerror)
    return fd, parts[-1]


def digest_copy(src, dst=None):
    h = hashlib.sha256()
    os.lseek(src, 0, os.SEEK_SET)
    while True:
        c = os.read(src, 1 << 20)
        if not c:
            return h.hexdigest()
        h.update(c)
        while dst is not None and c:
            c = c[os.write(dst, c):]


def put(req):
    dfd, name = open_parent(req["path"])
    try:
        fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=dfd)
    except FileNotFoundError:
        fail("gone", "Dosya artık yok.")
    except OSError as e:
        fail("open", "Dosya açılamadı: %s" % e.strerror)
    st = os.fstat(fd)
    if not stat.S_ISREG(st.st_mode):
        fail("path", "Normal dosya değil.")
    os.makedirs(Q, mode=0o700, exist_ok=True)
    os.chmod(Q, 0o700)
    base = "%s/%d" % (Q, int(req["id"]))
    out = os.open(base + ".bin", os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o400)
    sha = digest_copy(fd, out)
    os.fsync(out)
    os.close(out)
    if sha != req["sha256"]:
        os.unlink(base + ".bin")
        fail("changed", "Dosya taramadan sonra değişmiş; dokunulmadı. Yeniden tarayın.")
    xattrs = {}
    for k in os.listxattr(fd):
        if k.startswith("user."):
            xattrs[k] = os.getxattr(fd, k).hex()
    with open(base + ".json", "w", encoding="utf-8") as f:
        json.dump({"path": req["path"], "sha256": sha, "uid": st.st_uid, "gid": st.st_gid, "mode": stat.S_IMODE(st.st_mode),
                   "atime_ns": st.st_atime_ns, "mtime_ns": st.st_mtime_ns, "xattrs": xattrs}, f)
        f.flush()
        os.fsync(f.fileno())
    os.chmod(base + ".json", 0o600)
    # Ad hâlâ az önce kopyalanan dosyayı mı gösteriyor?
    now = os.stat(name, dir_fd=dfd, follow_symlinks=False)
    if (now.st_dev, now.st_ino) != (st.st_dev, st.st_ino):
        os.unlink(base + ".bin")
        os.unlink(base + ".json")
        fail("changed", "Dosya işlem sırasında değişti; dokunulmadı.")
    os.unlink(name, dir_fd=dfd)
    os.fsync(dfd)


def restore(req):
    base = "%s/%d" % (Q, int(req["id"]))
    try:
        with open(base + ".json", encoding="utf-8") as f:
            meta = json.load(f)
        src = os.open(base + ".bin", os.O_RDONLY | os.O_NOFOLLOW)
    except OSError:
        fail("gone", "Karantinadaki dosya bulunamadı.")
    if digest_copy(src) != meta["sha256"]:
        fail("changed", "Karantinadaki dosya bozulmuş; geri yüklenmedi.")
    dfd, name = open_parent(meta["path"])
    try:
        out = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600, dir_fd=dfd)
    except FileExistsError:
        fail("exists", "Aynı yolda yeni bir dosya var; üzerine yazılmadı.")
    except OSError as e:
        fail("open", "Geri yazılamadı: %s" % e.strerror)
    digest_copy(src, out)
    os.fchown(out, meta["uid"], meta["gid"])
    os.fchmod(out, meta["mode"] & 0o777)      # setuid/setgid bilerek geri verilmez
    for k, v in meta["xattrs"].items():
        try:
            os.setxattr(out, k, bytes.fromhex(v))
        except OSError:
            pass
    os.utime(out, ns=(meta["atime_ns"], meta["mtime_ns"]))
    os.fsync(out)
    os.close(out)
    os.fsync(dfd)
    os.unlink(base + ".bin")
    os.unlink(base + ".json")


req = json.loads(sys.argv[1])
{"put": put, "restore": restore}[req["op"]](req)
print(json.dumps({"ok": True}))
