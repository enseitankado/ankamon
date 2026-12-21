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


"""Cihaz ajanı: kameradan JPEG kareleri (Linux; köprü screen/avstream.py SSH ile gönderir, cihaza bir şey kurulmaz).

Bağımlılık yok: V4L2'ye doğrudan ioctl + mmap (yalnız standart kitaplık). Raspberry Pi'nin şerit kablolu (CSI) kamerası ham
görüntü verir; onun için sistemin kendi aracı (rpicam-vid / libcamera-vid) kullanılır.
Çıktı: bir JSON satırı {"w","h","fmt"}, ardından kareler: 1 bayt tür (1 = JPEG, 2 = YUYV) + 4 bayt uzunluk (küçük uçlu) + veri.
Yalnız YUYV veren kamerada çeviri tarayıcıda yapılır. argv: düğüm (video0), genişlik, saniyedeki kare.
Çıkış: 48 kamera yok · 49 kamera başka programda · 50 kamera okunamadı · 51 desteklenmiyor.
"""

import errno
import fcntl
import json
import mmap
import os
import re
import select
import shutil
import struct
import subprocess
import sys
import time

CAPTURE, MMAP = 1, 1


def die(code, text):
    sys.stderr.write(text + "\n")
    sys.exit(code)


def fourcc(s):
    return struct.unpack("<I", s.encode())[0]


MJPG, JPEG, YUYV = fourcc("MJPG"), fourcc("JPEG"), fourcc("YUYV")


def iowr(nr, size, rw=3):
    return (rw << 30) | (size << 16) | (ord("V") << 8) | nr


def write(kind, data):
    out = sys.stdout.buffer
    out.write(struct.pack("<BI", kind, len(data)))
    out.write(data)
    out.flush()


def header(w, h, fmt):
    sys.stdout.buffer.write((json.dumps({"w": w, "h": h, "fmt": fmt}) + "\n").encode())
    sys.stdout.buffer.flush()


def csi(width, fps):
    """rpicam-vid'in MJPEG akışı; kareler JPEG başlangıç/bitiş işaretlerinden ayrılır."""
    tool = shutil.which("rpicam-vid") or shutil.which("libcamera-vid")
    if not tool:
        die(51, "rpicam-vid yok")
    height = width * 9 // 16 & ~1
    p = subprocess.Popen([tool, "-n", "-t", "0", "--codec", "mjpeg", "--width", str(width), "--height", str(height),
                          "--framerate", str(fps), "-o", "-"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    header(width, height, "JPEG")
    buf = b""
    try:
        while True:
            data = os.read(p.stdout.fileno(), 65536)
            if not data:
                die(49 if p.wait() else 50, "rpicam-vid bitti")
            buf += data
            while True:
                end = buf.find(b"\xff\xd9\xff\xd8")
                if end < 0:
                    break
                write(1, buf[:end + 2])
                buf = buf[end + 2:]
    finally:
        p.kill()


def pick(fd, width):
    """Kameranın verdiği biçim ve boyutlardan istenen genişliğe en yakını: önce JPEG, yoksa YUYV (o büyük: en çok 640)."""
    found = {}
    for i in range(64):
        b = bytearray(struct.pack("<II", i, CAPTURE) + bytes(56))
        try:
            fcntl.ioctl(fd, iowr(2, 64), b)
        except OSError:
            break
        fmt = struct.unpack_from("<I", b, 44)[0]
        sizes = found.setdefault(fmt, [])
        for k in range(128):
            s = bytearray(struct.pack("<II", k, fmt) + bytes(36))
            try:
                fcntl.ioctl(fd, iowr(74, 44), s)
            except OSError:
                break
            kind = struct.unpack_from("<I", s, 8)[0]
            if kind == 1:
                sizes.append(struct.unpack_from("<II", s, 12))
            else:
                lo_w, hi_w, _, lo_h, hi_h, _ = struct.unpack_from("<6I", s, 12)
                w = max(lo_w, min(hi_w, width))
                sizes.append((w, max(lo_h, min(hi_h, w * 9 // 16))))
                break
    for fmt, limit in ((MJPG, width), (JPEG, width), (YUYV, min(width, 640))):
        if fmt in found:
            sizes = found[fmt] or [(limit, limit * 3 // 4)]
            return (fmt, *min(sizes, key=lambda s: (s[0] > limit, abs(s[0] - limit), s[0] * 9 != s[1] * 16, -s[1])))
    return None


def v4l2(node, width, fps):
    try:
        fd = os.open("/dev/" + node, os.O_RDWR | os.O_NONBLOCK)
    except OSError as e:
        die(49 if e.errno == errno.EBUSY else 48, str(e))
    if struct.calcsize("P") != 8:
        die(51, "32 bit")
    best = pick(fd, width)
    if best is None:
        die(51, "JPEG ya da YUYV vermiyor")
    fmt, w, h = best
    f = bytearray(208)
    struct.pack_into("<I", f, 0, CAPTURE)
    struct.pack_into("<4I", f, 8, w, h, fmt, 1)
    try:
        fcntl.ioctl(fd, iowr(5, 208), f)
        w, h, fmt, _, stride = struct.unpack_from("<5I", f, 8)
        req = bytearray(struct.pack("<5I", 4, CAPTURE, MMAP, 0, 0))
        fcntl.ioctl(fd, iowr(8, 20), req)
        maps = []
        for i in range(struct.unpack_from("<I", req)[0]):
            b = bytearray(88)
            struct.pack_into("<II", b, 0, i, CAPTURE)
            struct.pack_into("<I", b, 60, MMAP)
            fcntl.ioctl(fd, iowr(9, 88), b)
            offset, length = struct.unpack_from("<I", b, 64)[0], struct.unpack_from("<I", b, 72)[0]
            maps.append(mmap.mmap(fd, length, offset=offset))
            fcntl.ioctl(fd, iowr(15, 88), b)
        kind = struct.pack("<I", CAPTURE)
        fcntl.ioctl(fd, iowr(18, 4, 1), kind)
    except OSError as e:
        die(49 if e.errno == errno.EBUSY else 50, str(e))
    if fmt not in (MJPG, JPEG, YUYV):
        die(51, "biçim")
    header(w, h, "YUYV" if fmt == YUYV else "JPEG")
    gap, due = 1.0 / fps, 0.0
    try:
        while True:
            if not select.select([fd], [], [], 8)[0]:
                die(50, "kameradan görüntü gelmiyor")
            b = bytearray(88)
            struct.pack_into("<I", b, 4, CAPTURE)
            struct.pack_into("<I", b, 60, MMAP)
            try:
                fcntl.ioctl(fd, iowr(17, 88), b)
            except BlockingIOError:
                continue
            except OSError as e:
                die(50, str(e))          # kamera çıkarıldı
            i, _, used, flags = struct.unpack_from("<4I", b)
            now = time.monotonic()
            data = None
            if now >= due and used and not flags & 0x40:      # 0x40: bozuk kare
                due = max(due + gap, now - gap)
                data = maps[i][:used]
                if fmt == YUYV and stride != w * 2:
                    data = b"".join(data[y * stride:y * stride + w * 2] for y in range(h))
            fcntl.ioctl(fd, iowr(15, 88), b)
            if data:
                write(2 if fmt == YUYV else 1, data)
    finally:
        try:
            fcntl.ioctl(fd, iowr(19, 4, 1), kind)
        except OSError:
            pass


def main():
    node = sys.argv[1] if re.fullmatch(r"video\d{1,3}", sys.argv[1]) else "video0"
    width, fps = int(sys.argv[2]), int(sys.argv[3])
    driver = os.path.basename(os.path.realpath("/sys/class/video4linux/%s/device/driver" % node))
    try:
        if driver in ("unicam", "rp1-cfe"):
            csi(width, fps)
        else:
            v4l2(node, width, fps)
    except BrokenPipeError:
        os.close(1)


main()
