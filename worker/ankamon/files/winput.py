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

"""Windows cihaza ikili veri gönderme (SFTP akışı).

Cihazda OpenSSH'in varsayılan kabuğu PowerShell ise («powershell -c …») SSH standart girdisini dış kabuk tüketir: betiğe giden
büyük akış birkaç yüz KB sonra kilitleniyordu (vaka 2026-12-20: dosya dağıtma, yapıştırma ve yedekten geri alma bitmiyordu).
Bu yüzden veri SFTP alt sistemiyle yönetim hesabının kendi profil klasöründeki geçici dosyaya yazılır, betiğe adı
ANKAMON_GIRDI ile verilir (eklenti session/files_common.ps1 ▸ Girdi); betik işini bitirince dosyayı siler.

Yalnız yazma gerektiğinden SFTP istemcisi burada ~60 satırdır: OPEN, boru hattıyla WRITE, CLOSE, REMOVE (protokol sürüm 3).
"""

from __future__ import annotations

import secrets
import struct
import subprocess

from .remote import _SSH_OPTS, RemoteError, _error, _win_stderr, is_win

_BLOCK = 32 * 1024     # sftp-server'ın kabul ettiği en büyük paketin (256 KB) çok altında
_WINDOW = 128          # yanıtı beklenmeden gönderilen WRITE sayısı (4 MB uçuşta veri: kablosuzda da dolu hat)
_OPEN, _CLOSE, _WRITE, _REMOVE = 3, 4, 6, 13
_STATUS, _HANDLE = 101, 102


def _str(value: bytes) -> bytes:
    return struct.pack(">I", len(value)) + value


class WinPut:
    """Cihazda yeni bir geçici dosya açar; write() ile beslenir, close() yazmanın bittiğini doğrular. Engelleyicidir: eşzamansız
    kod iş parçacığında çağırır. ``on_proc`` ssh sürecini bildirir (iptal onu öldürür → RemoteError)."""

    def __init__(self, access: dict, tag: str = "girdi", on_proc=None):
        import os
        assert is_win(access)
        self.name = f"ankamon-{tag}-{secrets.token_hex(8)}.bin"
        self.bytes = 0
        self._id = 0
        self._pending = 0
        self._buf = bytearray()
        self._handle = b""
        self._closed = False
        self.proc = subprocess.Popen(
            ["sshpass", "-e", "ssh", *_SSH_OPTS, "-s", f"{access['user']}@{access['ip']}", "sftp"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            env={"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "SSHPASS": access["password"]})
        if on_proc:
            on_proc(self.proc)
        try:
            self._send(struct.pack(">BI", 1, 3))
            self._flush()
            self._recv()   # sürüm
            # 0x1A = WRITE | CREAT | TRUNC; öznitelik yok (0)
            self._request(_OPEN, _str(self.name.encode()) + struct.pack(">II", 0x1A, 0))
            kind, body = self._recv()
            if kind != _HANDLE:
                raise RemoteError("Cihazda geçici dosya açılamadı: " + self._reason(body))
            self._handle = body[4:]
        except BaseException:
            self.abort()
            raise

    # --- paketler

    def _send(self, payload: bytes) -> None:
        try:
            self.proc.stdin.write(struct.pack(">I", len(payload)) + payload)
        except (OSError, ValueError):
            raise self._broken()

    def _flush(self) -> None:
        try:
            self.proc.stdin.flush()
        except (OSError, ValueError):
            raise self._broken()

    def _request(self, kind: int, body: bytes) -> None:
        self._id += 1
        self._send(struct.pack(">BI", kind, self._id & 0xFFFFFFFF) + body)
        self._flush()

    def _read(self, size: int) -> bytes:
        data = self.proc.stdout.read(size)
        if len(data) != size:
            raise self._broken()
        return data

    def _recv(self) -> tuple[int, bytes]:
        (size,) = struct.unpack(">I", self._read(4))
        if not 5 <= size <= 1 << 20:
            raise RemoteError("Cihazın dosya aktarım hizmeti beklenmeyen yanıt verdi.")
        data = self._read(size)
        return data[0], data[5:]

    @staticmethod
    def _reason(body: bytes) -> str:
        try:
            (code, size) = struct.unpack(">II", body[:8])
            return body[8:8 + size].decode("utf-8", "replace") or f"hata {code}"
        except struct.error:
            return "bilinmeyen hata"

    def _broken(self) -> RemoteError:
        try:
            self.proc.stdin.close()
        except (OSError, ValueError):
            pass
        try:
            rc = self.proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            rc = self.proc.wait()
        if rc in (0, -9):
            return RemoteError("Aktarım yarıda kesildi.")
        return _error(rc, _win_stderr(self.proc.stderr.read()))

    def _ack(self) -> None:
        kind, body = self._recv()
        self._pending -= 1
        if kind != _STATUS or struct.unpack(">I", body[:4])[0] != 0:
            raise RemoteError("Cihaza yazılamadı (disk dolu olabilir): " + self._reason(body))

    # --- akış

    def _block(self, data: bytes) -> None:
        self._request(_WRITE, _str(self._handle) + struct.pack(">Q", self.bytes) + _str(data))
        self.bytes += len(data)
        self._pending += 1
        while self._pending >= _WINDOW:
            self._ack()

    def write(self, data: bytes) -> None:
        self._buf += data
        while len(self._buf) >= _BLOCK:
            self._block(bytes(self._buf[:_BLOCK]))
            del self._buf[:_BLOCK]

    def close(self) -> str:
        """Kalanı yazar ve bütün yanıtları bekler; döner: geçici dosyanın adı (ANKAMON_GIRDI)."""
        if self._closed:
            return self.name
        try:
            if self._buf:
                self._block(bytes(self._buf))
                self._buf.clear()
            while self._pending:
                self._ack()
            self._request(_CLOSE, _str(self._handle))
            self._pending += 1
            self._ack()
        except BaseException:
            self.abort()
            raise
        self._end()
        return self.name

    def _end(self) -> None:
        self._closed = True
        try:
            self.proc.stdin.close()
        except (OSError, ValueError):
            pass
        try:
            self.proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            self.proc.wait()

    def abort(self) -> None:
        """Yarım dosyayı (bağlantı duruyorsa) siler ve bağlantıyı kapatır."""
        if self._closed:
            return
        if self._handle and self.proc.poll() is None:
            try:
                self._request(_CLOSE, _str(self._handle))
                self._request(_REMOVE, _str(self.name.encode()))
            except RemoteError:
                pass
        self._end()


def put_bytes(access: dict, data: bytes, tag: str = "girdi") -> str:
    """Küçük girdi (yol listesi) → geçici dosyanın adı."""
    put = WinPut(access, tag)
    try:
        put.write(data)
        return put.close()
    except BaseException:
        put.abort()
        raise
