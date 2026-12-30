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

"""Uzaktan yönetim etkinliği ▸ Trafik (kullanıcı isteği 2026-12-26): paket yükünden insanın okuyabileceği metni çıkaran çözücüler.

Her bağlantının (Conn) bir çözücüsü vardır; ilk yükten tanınır (detect). Çözücü okunabilir içeriği conn.emit(yön, tür, metin, bayt)
ile, okunamayanı (şifreli, ikili) conn.size(yön, bayt, not) ile bildirir. Tanınan türler: SQL (PostgreSQL v3), API (FastCGI — nginx →
PHP), HTTP (gzip ve parçalı gövde dahil), WebSocket, SSH ve TLS (yalnız açılış satırı / sunucu adı; gerisi şifreli), DNS ailesi, log.
Ötekiler (Generic): metinse aynen, değilse yalnız boyutu.

Gizli değerler (parola, çerez, jeton, özel anahtar, parola özeti) yazılmadan mask() ile «‹gizli›» olur; web terminale basılan tuşlar
gösterilmez. Yakalama ve süreç eşleme: trafficwatch.py.
"""

import ipaddress
import re
import struct
import zlib

# Tek olayda gösterilen en çok metin; aşan kısmın yalnız boyutu yazılır.
MAX_TEXT = 64 * 1024
# Bir iletinin bellekte biriktirilen en çok baytı (aşınca yalnız sayılır).
MAX_BUFFER = 1024 * 1024
HIDDEN = "‹gizli›"
# Bu yola giden istekler ve yanıtları alınmaz: pencerenin kendi yoklaması kendini sonsuz döngüyle akıtırdı.
QUIET_PATH = "/api/ssh-activity"
# Pencerenin yoklamasına ait veritabanı bağlantısı (backend SshActivityApi::quiet bu metni sorgular): tamamı atlanır.
QUIET_SQL = "ankamon-trafik-izleyici"

_SECRET = r"(?:pass(?:word|wd|phrase|_?hash)|\bpass\b|parola|sifre|şifre|secret|token|api_?key|private_?key|credential|psk|cookie|session_?id|sess_?key)"
_SECRET_RE = re.compile(_SECRET, re.I)
_MASKS = (
    # PEM özel anahtarlar
    (re.compile(r"-----BEGIN ([A-Z ]*)PRIVATE KEY-----.*?(?:-----END \1PRIVATE KEY-----|\Z)", re.S), HIDDEN + " (özel anahtar)"),
    # Başlık satırları (HTTP ve FastCGI değişkenleri)
    (re.compile(r"(?im)^((?:set-)?cookie|(?:proxy-)?authorization|x-[\w-]*(?:token|csrf|auth|key)[\w-]*)(:[ \t]*)[^\r\n]+"), r"\1\2" + HIDDEN),
    # JSON: "…password…": "değer"
    (re.compile(r'("[^"\n]{0,40}' + _SECRET + r'[^"\n]{0,40}"\s*:\s*)("(?:[^"\\]|\\.)*"|[^\s,}\]]+)', re.I), r'\1"' + HIDDEN + '"'),
    # Metin içine gömülü (kaçışlı) JSON: \"password\": \"değer\"
    (re.compile(r'(\\+"[^"\\\n]{0,40}' + _SECRET + r'[^"\\\n]{0,40}\\+"\s*:\s*)(\\+"(?:[^"\\]|\\+[^"\\])*\\+"|[^\s,}\]"\\]+)', re.I), r'\1' + HIDDEN),
    # form / adres / komut: …password=değer
    (re.compile(r"((?:^|[\s&?;,'\"])[\w.\[-]{0,40}" + _SECRET + r"[\w.\]-]{0,40}=)('[^']*'|\"[^\"]*\"|[^&\s;,'\"]+)", re.I | re.M), r"\1" + HIDDEN),
    # Parola özetleri ($2y$…, $6$…, $argon2id$…, SCRAM-SHA-256$…)
    (re.compile(r"(?:\$(?:2[abxy]|1|5|6|7|y|argon2\w*)\$|SCRAM-SHA-256\$)[^\s\"',|]+"), HIDDEN),
)


def mask(text: str) -> str:
    """Parola, çerez, jeton ve anahtarları gizler."""
    for pattern, repl in _MASKS:
        text = pattern.sub(repl, text)
    return text


# Uçbirim renk/imleç kaçışları metne karışmasın.
_ANSI = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][A-Z0-9]|\x1b[=>78]")
_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1a\x1c-\x1f\x7f-\x9f]")


def readable(data: bytes) -> str | None:
    """Yük insanın okuyabileceği metinse kendisi, değilse None. Sonda yarım kalmış UTF-8 karakteri hoş görülür."""
    if not data:
        return None
    try:
        text = bytes(data).decode("utf-8")
    except UnicodeDecodeError as exc:
        if exc.start < len(data) - 3 or exc.start < 4:
            return None
        text = bytes(data[:exc.start]).decode("utf-8")
    text = _ANSI.sub("", text.rstrip("\x00"))
    if not text.strip():
        return None
    if len(_CONTROL.findall(text)) > len(text) * 0.02:
        return None
    # Kısa ikili parçalar da rastlantıyla ASCII olabilir: içinde harf/rakam dizisi olmayan metin sayılmaz.
    if not re.search(r"[^\W_]{2}|^[\w\s]+$", text):
        return None
    return _CONTROL.sub("·", text)


def size_text(n: int) -> str:
    for unit in ("bayt", "KB", "MB"):
        if n < 1024 or unit == "MB":
            return f"{n} {unit}" if unit == "bayt" else f"{n:.1f} {unit}".replace(".", ",")
        n = n / 1024
    return ""


def clip(text: str) -> str:
    text = text.replace("\r\n", "\n")
    if len(text) <= MAX_TEXT:
        return text
    return text[:MAX_TEXT] + f"\n… (kalan {size_text(len(text) - MAX_TEXT)} gösterilmedi)"


class Decoder:
    """side: 0 istemci (bağlantıyı açan) → sunucu, 1 sunucu → istemci."""

    label = "TCP"

    def __init__(self, conn):
        self.conn = conn

    def feed(self, side: int, data: bytes, now: float) -> None:
        raise NotImplementedError

    def gap(self, side: int) -> None:
        """Arada paket kayboldu: yarım kalan ileti bırakılır."""

    def idle(self, now: float, force: bool = False) -> None:
        """Bir süredir veri gelmedi (ya da bağlantı bitti): bekleyen metin varsa bildirilir."""


class Opaque(Decoder):
    """Şifreli ya da ikili akış: yalnız boyut."""

    def __init__(self, conn, label="TCP", note="ikili veri"):
        super().__init__(conn)
        self.label = label
        self.note = note

    def feed(self, side, data, now):
        self.conn.size(side, len(data), self.note)


class Ssh(Opaque):
    def __init__(self, conn):
        super().__init__(conn, "SSH", "şifreli (SSH)")

    def feed(self, side, data, now):
        if data[:4] == b"SSH-":
            end = data.find(b"\n")
            banner = data[: end if end > 0 else len(data)].decode("utf-8", "replace").strip()
            self.conn.emit(side, "SSH", f"Bağlantı kuruluyor: {banner}", len(data))
            return
        super().feed(side, data, now)


class Tls(Opaque):
    def __init__(self, conn):
        super().__init__(conn, "TLS", "şifreli (TLS)")

    def feed(self, side, data, now):
        name = sni(data) if data[:1] == b"\x16" else None
        if name:
            self.conn.emit(side, "TLS", f"Şifreli bağlantı açılıyor: {name}", len(data))
            return
        super().feed(side, data, now)


def sni(data: bytes) -> str | None:
    """TLS ClientHello'daki sunucu adı."""
    try:
        if data[0] != 0x16 or data[5] != 0x01:
            return None
        i = 9 + 2 + 32
        i += 1 + data[i]
        i += 2 + int.from_bytes(data[i:i + 2], "big")
        i += 1 + data[i]
        end = i + 2 + int.from_bytes(data[i:i + 2], "big")
        i += 2
        while i + 4 <= min(end, len(data)):
            kind, size = struct.unpack_from(">HH", data, i)
            i += 4
            if kind == 0:
                n = int.from_bytes(data[i + 3:i + 5], "big")
                return data[i + 5:i + 5 + n].decode("ascii", "replace")
            i += size
    except (IndexError, struct.error):
        pass
    return None


class Generic(Decoder):
    """Tanınmayan bağlantı: aynı yönde art arda gelen veri birleştirilir; metinse aynen, değilse boyutu."""

    FLUSH = 0.25

    def __init__(self, conn, label="TCP", sep=b""):
        super().__init__(conn)
        self.label = label
        self.sep = sep
        self.buf = [bytearray(), bytearray()]
        self.last = 0.0

    def feed(self, side, data, now):
        other = self.buf[1 - side]
        if other:
            self._flush(1 - side)
        buf = self.buf[side]
        if buf and self.sep and not buf.endswith(b"\n"):
            buf += self.sep
        buf += data
        self.last = now
        if len(buf) >= MAX_TEXT:
            self._flush(side)

    def _flush(self, side):
        buf = self.buf[side]
        if not buf:
            return
        text = readable(buf)
        if text is None:
            self.conn.size(side, len(buf), "ikili veri")
        else:
            self.conn.emit(side, self.label, text, len(buf))
        self.buf[side] = bytearray()

    def gap(self, side):
        self._flush(side)

    def idle(self, now, force=False):
        if force or now - self.last >= self.FLUSH:
            self._flush(0)
            self._flush(1)


# --- PostgreSQL ---------------------------------------------------------------------------------------------------------

# Gizli bir şeyi soran sorguda değeri taşıyabilen, adı kendisini ele vermeyen sütunlar.
_VALUE_COLUMN = re.compile(r"^(?:value|val|data|config|params|body|content|settings|\?column\?)$", re.I)
_NAME_CELL = re.compile(r"^[\w.:-]{3,60}$")


class Postgres(Decoder):
    """PostgreSQL v3: sorgu metni ve değişkenleri, yanıtın satırları.

    Gizli değerler: SQL ya da değişkenlerden biri gizli bir şeyi anıyorsa değişkenler ve genel adlı sütunlar; adı gizli olan sütunlar;
    satırda gizli bir anahtar adı varsa (ör. settings: ssh_password | …) o satırın öteki hücreleri."""

    label = "SQL"
    FRONT = b"QPBEDSCHXFpdcf"
    BACK = b"RSKZTDCIEN123GHWdcntsVvA"

    def __init__(self, conn):
        super().__init__(conn)
        self.buf = [bytearray(), bytearray()]
        self.skip = [0, 0]
        self.statements = {}
        self.secret = False     # süren sorgu gizli bir değeri anıyor
        self.columns = []
        self.rows = []
        self.row_chars = 0
        self.row_bytes = 0
        self.row_count = 0

    def gap(self, side):
        self.buf[side] = bytearray()
        self.skip[side] = 0

    def feed(self, side, data, now):
        if self.skip[side]:
            n = min(self.skip[side], len(data))
            self.skip[side] -= n
            data = data[n:]
            if not data:
                return
        buf = self.buf[side]
        buf += data
        allowed = self.BACK if side else self.FRONT
        while len(buf) >= 5:
            kind = buf[0]
            if kind == 0 and not side:          # açılış iletisi (türsüz): kullanıcı ve veritabanı adı
                size = int.from_bytes(buf[0:4], "big")
                if size > 10000 or len(buf) < size:
                    break
                body = bytes(buf[8:size])
                del buf[:size]
                if b"user\0" in body:
                    parts = body.rstrip(b"\0").split(b"\0")
                    pairs = dict(zip(parts[::2], parts[1::2]))
                    self.conn.emit(0, "SQL", "Veritabanı bağlantısı açılıyor: " + ", ".join(
                        f"{k.decode('utf-8', 'replace')}={v.decode('utf-8', 'replace')}" for k, v in pairs.items()), size)
                continue
            size = int.from_bytes(buf[1:5], "big")
            if kind not in allowed or size < 4 or size > 1 << 30:
                buf.clear()                     # akışın ortasından başlandı: sonraki pakette yeniden hizalanır
                return
            if len(buf) < 1 + size:
                if size > MAX_BUFFER:           # tek dev ileti: yalnız sayılır
                    self.conn.size(side, size, "büyük değer")
                    self.skip[side] = 1 + size - len(buf)
                    buf.clear()
                return
            body = bytes(buf[5:1 + size])
            del buf[:1 + size]
            (self._back if side else self._front)(chr(kind), body)

    def _front(self, kind, body):
        if kind == "Q":
            self._query(body.rstrip(b"\0").decode("utf-8", "replace"), None, len(body))
        elif kind == "P":
            name, _, rest = body.partition(b"\0")
            sql = rest.split(b"\0", 1)[0].decode("utf-8", "replace")
            if len(self.statements) > 200:
                self.statements.clear()
            self.statements[name] = sql
        elif kind == "B":
            parsed = self._bind(body)
            if parsed:
                name, params = parsed
                self._query(self.statements.get(name, "(daha önce hazırlanmış sorgu)"), params, len(body))
        elif kind == "p":
            self.conn.emit(0, "SQL", f"Kimlik doğrulama: {HIDDEN}", len(body))
        elif kind == "d":
            self._copy(0, body)

    @staticmethod
    def _bind(body):
        try:
            i = body.index(b"\0") + 1
            j = body.index(b"\0", i)
            name = body[i:j]
            i = j + 1
            nf = int.from_bytes(body[i:i + 2], "big")
            formats = [int.from_bytes(body[i + 2 + 2 * k:i + 4 + 2 * k], "big") for k in range(nf)]
            i += 2 + 2 * nf
            count = int.from_bytes(body[i:i + 2], "big")
            i += 2
            params = []
            for k in range(count):
                size = int.from_bytes(body[i:i + 4], "big", signed=True)
                i += 4
                if size < 0:
                    params.append("NULL")
                    continue
                value = body[i:i + size]
                i += size
                binary = (formats[k] if nf == count else formats[0] if nf == 1 else 0) == 1
                params.append(Postgres._value(value, binary))
            return name, params
        except (ValueError, IndexError):
            return None

    @staticmethod
    def _value(value, binary=False):
        if binary and len(value) in (2, 4, 8):
            return str(int.from_bytes(value, "big", signed=True))
        if not value:
            return "''"
        text = readable(value)
        if text is not None:
            return text
        # Okunamayan ikili değer (ör. 16 baytlık interval) None dönüyordu: _query düşüyor, bağlantı «çözülemeyen veri»ye iniyordu (2026-12-30).
        return value.decode("utf-8", "replace") if value.isascii() and not binary else f"‹{size_text(len(value))} ikili›"

    def _query(self, sql, params, size):
        if QUIET_SQL in sql:
            self.conn.quiet()
            return
        self._result("")                        # önceki sorgunun yarım kalan satırları
        self.secret = bool(_SECRET_RE.search(sql) or any(_SECRET_RE.search(p) for p in params or () if len(p) < 200))
        text = sql.strip()
        lines = text.split("\n")
        pad = min((len(x) - len(x.lstrip()) for x in lines[1:] if x.strip()), default=0)
        text = "\n".join([lines[0]] + [x[pad:] for x in lines[1:]])
        if params:
            text += "\n— " + ", ".join(f"${i + 1} = {HIDDEN if self.secret and p != 'NULL' else p}" for i, p in enumerate(params))
        if text:
            self.conn.emit(0, "SQL", text, size + 5)

    def _back(self, kind, body):
        if kind == "T":
            self.columns = []
            i = 2
            for _ in range(int.from_bytes(body[:2], "big")):
                j = body.find(b"\0", i)
                if j < 0:
                    break
                self.columns.append((body[i:j].decode("utf-8", "replace"), int.from_bytes(body[j + 17:j + 19], "big") == 1))
                i = j + 19
        elif kind == "D":
            self.row_count += 1
            self.row_bytes += len(body) + 5
            if self.row_chars < MAX_TEXT:
                self.rows.append(self._row(body))
                self.row_chars += len(self.rows[-1])
        elif kind == "C":
            self._result(body.rstrip(b"\0").decode("utf-8", "replace"))
            self.columns = []
        elif kind in "EN":
            fields = {chr(f[0]): f[1:].decode("utf-8", "replace") for f in body.split(b"\0") if f}
            word = "Hata" if kind == "E" else "Bildirim"
            text = f"{word}: {fields.get('M', '')}" + (f"\n{fields['D']}" if fields.get("D") else "")
            self.rows, self.row_count, self.row_bytes, self.row_chars = [], 0, 0, 0
            self.conn.emit(1, "SQL", text, len(body) + 5)
        elif kind == "A":
            parts = body[4:].split(b"\0")
            self.conn.emit(1, "SQL", "Bildirim kanalı " + ": ".join(p.decode("utf-8", "replace") for p in parts if p), len(body) + 5)
        elif kind == "d":
            self._copy(1, body)

    def _row(self, body):
        cells = []
        i = 2
        named = False
        for k in range(int.from_bytes(body[:2], "big")):
            size = int.from_bytes(body[i:i + 4], "big", signed=True)
            i += 4
            name, binary = self.columns[k] if k < len(self.columns) else ("", False)
            if size < 0:
                cells.append("NULL")
                continue
            value = body[i:i + size]
            i += size
            hide = size and (_SECRET_RE.search(name) or self.secret and (not name or _VALUE_COLUMN.match(name)))
            cells.append(HIDDEN if hide else self._value(value, binary))
            named = named or not hide and bool(_NAME_CELL.match(cells[-1]) and _SECRET_RE.search(cells[-1]))
        if named:
            cells = [c if c in ("NULL", "''") or _NAME_CELL.match(c) and _SECRET_RE.search(c) else HIDDEN for c in cells]
        return " | ".join(cells)

    def _result(self, tag):
        count, size = self.row_count, self.row_bytes
        rows = self.rows
        self.rows, self.row_count, self.row_bytes, self.row_chars = [], 0, 0, 0
        if not count and (not tag or tag.split(" ")[0] in ("SELECT", "BEGIN", "COMMIT", "SET", "ROLLBACK", "RESET")):
            if tag.startswith("SELECT"):
                self.conn.emit(1, "SQL", "Sonuç: 0 satır", len(tag) + 6)
            return
        head = f"Sonuç: {count} satır" if count else f"Sonuç: {tag}"
        if count and self.columns:
            head += "\n" + " | ".join(name for name, _ in self.columns)
        if len(rows) < count:
            rows = rows + [f"… (kalan {count - len(rows)} satır gösterilmedi)"]
        self.conn.emit(1, "SQL", "\n".join([head] + rows), size + len(tag) + 6)

    def _copy(self, side, body):
        text = readable(body)
        if text is None:
            self.conn.size(side, len(body), "toplu veri")
        else:
            self.conn.emit(side, "SQL", ("COPY: " if side == 0 else "") + text.rstrip("\n"), len(body))


# --- FastCGI ------------------------------------------------------------------------------------------------------------

def body_text(body: bytes, total: int, encoding: str = "") -> str:
    """HTTP gövdesinin gösterimi: metin (gzip açılır), değilse yalnız boyutu."""
    if not total:
        return ""
    if encoding in ("gzip", "deflate") and body:
        try:
            body = zlib.decompressobj(47 if encoding == "gzip" else 15).decompress(body, MAX_BUFFER)
        except zlib.error:
            return f"‹{size_text(total)} sıkıştırılmış veri›"
    text = readable(body)
    if text is None:
        return f"‹{size_text(total)} ikili veri›"
    if total > MAX_BUFFER:
        text += f"\n… (toplam {size_text(total)})"
    return text


class FastCgi(Decoder):
    """nginx → PHP: isteğin yöntemi, adresi, gövdesi; yanıtın durumu ve gövdesi. Pencerenin kendi yoklaması atlanır."""

    label = "API"

    def __init__(self, conn):
        super().__init__(conn)
        self.buf = [bytearray(), bytearray()]
        self._new()

    def _new(self):
        self.params = bytearray()
        self.stdin = bytearray()
        self.stdin_size = 0
        self.out = bytearray()
        self.out_size = 0
        self.skip = False

    def gap(self, side):
        self.buf[side] = bytearray()

    def feed(self, side, data, now):
        buf = self.buf[side]
        buf += data
        while len(buf) >= 8:
            if buf[0] != 1 or not 1 <= buf[1] <= 11:
                buf.clear()
                return
            size, pad = int.from_bytes(buf[4:6], "big"), buf[6]
            if len(buf) < 8 + size + pad:
                return
            kind, body = buf[1], bytes(buf[8:8 + size])
            del buf[:8 + size + pad]
            if side == 0:
                self._request(kind, body)
            else:
                self._response(kind, body)

    def _request(self, kind, body):
        if kind == 1:
            self._new()
        elif kind == 4:
            self.params += body
        elif kind == 5:
            if body:
                self.stdin_size += len(body)
                if len(self.stdin) < MAX_BUFFER:
                    self.stdin += body
                return
            env = self._env()
            path = env.get("REQUEST_URI", env.get("SCRIPT_NAME", "?"))
            self.skip = path.startswith(QUIET_PATH)
            if self.skip:
                return
            head = f"{env.get('REQUEST_METHOD', '?')} {path}"
            info = [f"{label}: {env[key]}" for key, label in (("REMOTE_ADDR", "İsteyen"), ("HTTP_USER_AGENT", "Tarayıcı"),
                                                              ("CONTENT_TYPE", "İçerik")) if env.get(key)]
            text = body_text(bytes(self.stdin), self.stdin_size)
            self.conn.emit(0, "API", "\n".join([head] + info + ([text] if text else [])), len(self.params) + self.stdin_size)

    def _env(self):
        env, data, i = {}, self.params, 0
        try:
            while i < len(data):
                sizes = []
                for _ in range(2):
                    n = data[i]
                    if n & 0x80:
                        n = int.from_bytes(data[i:i + 4], "big") & 0x7FFFFFFF
                        i += 4
                    else:
                        i += 1
                    sizes.append(n)
                key = data[i:i + sizes[0]].decode("utf-8", "replace")
                i += sizes[0]
                env[key] = data[i:i + sizes[1]].decode("utf-8", "replace")
                i += sizes[1]
        except IndexError:
            pass
        return env

    def _response(self, kind, body):
        if kind == 6 and body:
            self.out_size += len(body)
            if len(self.out) < MAX_BUFFER:
                self.out += body
        elif kind == 7 and body and not self.skip:
            self.conn.emit(1, "API", "PHP hata çıktısı: " + (readable(body) or f"‹{size_text(len(body))}›"), len(body))
        elif kind == 3:
            if not self.skip and self.out_size:
                head, _, rest = bytes(self.out).partition(b"\r\n\r\n")
                lines = head.decode("utf-8", "replace").split("\r\n")
                status = next((x[8:] for x in lines if x.lower().startswith("status: ")), "200 OK")
                kind_ = next((x[14:] for x in lines if x.lower().startswith("content-type: ")), "")
                text = body_text(rest, self.out_size - len(head) - 4)
                self.conn.emit(1, "API", f"Yanıt: {status}" + (f" · {kind_}" if kind_ else "") + (f"\n{text}" if text else ""), self.out_size)
            self._new()


# --- HTTP ---------------------------------------------------------------------------------------------------------------

_HTTP_START = re.compile(rb"(?:GET|POST|PUT|DELETE|HEAD|OPTIONS|PATCH|CONNECT|PROPFIND|M-SEARCH|NOTIFY) \S+ HTTP/1\.[01]\r\n|HTTP/1\.[01] \d{3}")


class _HttpSide:
    def __init__(self):
        self.reset()
        self.buf = bytearray()

    def reset(self):
        self.head = None
        self.need = 0           # kalan gövde baytı; -1: bağlantı bitene dek, -2: parçalı
        self.body = bytearray()
        self.total = 0
        self.encoding = ""
        self.quiet = False


class Http(Decoder):
    label = "HTTP"
    FLUSH = 1.0

    def __init__(self, conn):
        super().__init__(conn)
        self.sides = [_HttpSide(), _HttpSide()]
        self.requests = []      # yanıtı beklenen istekler: (yöntem, alınmasın mı, yol)
        self.last = 0.0

    def gap(self, side):
        s = self.sides[side]
        s.buf = bytearray()
        s.reset()

    def feed(self, side, data, now):
        self.last = now
        s = self.sides[side]
        s.buf += data
        while s.buf:
            if s.head is None:
                if not _HTTP_START.match(s.buf):
                    if len(s.buf) < 16:
                        return
                    self.conn.size(side, len(s.buf), "ikili veri")
                    s.buf = bytearray()
                    return
                end = s.buf.find(b"\r\n\r\n")
                if end < 0:
                    if len(s.buf) > 65536:
                        s.buf = bytearray()
                    return
                head = bytes(s.buf[:end]).decode("utf-8", "replace")
                del s.buf[:end + 4]
                if self._start(side, s, head):
                    return      # WebSocket'e yükseldi: kalan veri yeni çözücünün
            if not self._body(side, s):
                return

    def _start(self, side, s, head):
        lines = head.split("\r\n")
        fields = {}
        for line in lines[1:]:
            key, _, value = line.partition(":")
            fields[key.strip().lower()] = value.strip()
        s.head = head
        s.encoding = fields.get("content-encoding", "").lower()
        length = fields.get("content-length", "")
        chunked = "chunked" in fields.get("transfer-encoding", "").lower()
        if side == 0:
            parts = lines[0].split(" ")
            path = parts[1] if len(parts) > 1 else ""
            s.quiet = path.startswith(QUIET_PATH)
            self.requests = self.requests[-50:] + [(parts[0], s.quiet, path)]
            s.need = -2 if chunked else int(length) if length.isdigit() else 0
            return False
        method, s.quiet, path = self.requests.pop(0) if self.requests else ("", False, "")
        status = lines[0].split(" ")[1] if " " in lines[0] else ""
        if status == "101":
            self._done(side, s)
            ws = WebSocket(self.conn, terminal=path.startswith(("/webshell/", "/hostshell/")) or self.conn.has_port(8889))
            self.conn.decoder = ws
            for i in (0, 1):
                rest = bytes(self.sides[i].buf)
                if rest:
                    ws.feed(i, rest, self.last)
            return True
        if method == "HEAD" or status in ("204", "304") or status.startswith("1"):
            s.need = 0
        else:
            s.need = -2 if chunked else int(length) if length.isdigit() else -1
        return False

    def _take(self, s, data):
        s.total += len(data)
        if len(s.body) < MAX_BUFFER:
            s.body += data

    def _body(self, side, s):
        """Gövdeyi ilerletir; ileti tamamlandıysa bildirip True döndürür (tamponda sonraki ileti olabilir)."""
        if s.need == -2:
            while True:
                end = s.buf.find(b"\r\n")
                if end < 0:
                    return False
                try:
                    size = int(bytes(s.buf[:end]).split(b";")[0] or b"0", 16)
                except ValueError:
                    s.need = 0
                    s.buf = bytearray()
                    break
                if len(s.buf) < end + 2 + size + 2:
                    return False
                self._take(s, s.buf[end + 2:end + 2 + size])
                del s.buf[:end + 4 + size]
                if not size:
                    break
        elif s.need == -1:
            self._take(s, s.buf)
            s.buf = bytearray()
            return False
        elif s.need:
            part = s.buf[:s.need]
            del s.buf[:len(part)]
            s.need -= len(part)
            self._take(s, part)
            if s.need:
                return False
        self._done(side, s)
        return True

    def _done(self, side, s):
        if not s.quiet:
            text = body_text(bytes(s.body), s.total, s.encoding)
            head = s.head if s.head else "(sürüyor)"
            self.conn.emit(side, "HTTP", head + (f"\n\n{text}" if text else ""), len(s.head or "") + 4 + s.total)
        s.reset()

    def idle(self, now, force=False):
        if not force and now - self.last < self.FLUSH:
            return
        for side, s in enumerate(self.sides):
            if s.total and (force or s.need < 0):     # uzunluğu baştan bilinmeyen (akan) yanıt: gelen kadarı
                need, quiet, encoding = s.need, s.quiet, s.encoding
                if encoding and not force:
                    continue                          # sıkıştırılmış akış ortasından açılamaz: bitince
                self._done(side, s)
                if not force:
                    s.head, s.need, s.quiet = "", need, quiet


class WebSocket(Decoder):
    label = "WebSocket"

    def __init__(self, conn, terminal=False):
        super().__init__(conn)
        self.terminal = terminal
        self.buf = [bytearray(), bytearray()]
        self.skip = [0, 0]

    def gap(self, side):
        self.buf[side] = bytearray()
        self.skip[side] = 0

    def feed(self, side, data, now):
        if self.skip[side]:
            n = min(self.skip[side], len(data))
            self.skip[side] -= n
            data = data[n:]
        buf = self.buf[side]
        buf += data
        while len(buf) >= 2:
            op, masked, size, i = buf[0] & 0x0F, buf[1] & 0x80, buf[1] & 0x7F, 2
            if op not in (0, 1, 2, 8, 9, 10) or buf[0] & 0x30:
                self.conn.size(side, len(buf), "ikili veri")
                buf.clear()
                return
            if size in (126, 127):
                width = 2 if size == 126 else 8
                if len(buf) < 2 + width:
                    return
                size = int.from_bytes(buf[2:2 + width], "big")
                i += width
            key = b""
            if masked:
                key = bytes(buf[i:i + 4])
                i += 4
            if size > MAX_BUFFER:
                self.conn.size(side, size, "ikili veri")
                self.skip[side] = max(0, i + size - len(buf))
                del buf[:i + size]
                continue
            if len(buf) < i + size:
                return
            body = bytes(buf[i:i + size])
            del buf[:i + size]
            if op not in (0, 1) or not size:
                self.conn.size(side, i + size, "ikili veri")
            elif self.terminal and side == 0:
                self.conn.size(side, i + size, "web terminale basılan tuşlar (gizli)")
            else:
                if key:
                    body = bytes(b ^ key[k & 3] for k, b in enumerate(body))
                text = readable(body)
                if text is None:
                    self.conn.size(side, i + size, "ikili veri")
                else:
                    self.conn.emit(side, "WebSocket", text, i + size)


# --- DNS ailesi (DNS, mDNS, LLMNR) ---------------------------------------------------------------------------------------

_RR = {1: "A", 2: "NS", 5: "CNAME", 6: "SOA", 12: "PTR", 15: "MX", 16: "TXT", 28: "AAAA", 33: "SRV", 65: "HTTPS", 255: "ANY"}


def _dns_name(data, i):
    labels, end, hops = [], None, 0
    while True:
        n = data[i]
        if n & 0xC0 == 0xC0:
            end = end or i + 2
            i = (n & 0x3F) << 8 | data[i + 1]
            hops += 1
            if hops > 20:
                raise ValueError("döngü")
            continue
        i += 1
        if not n:
            break
        labels.append(data[i:i + n].decode("utf-8", "replace"))
        i += n
    return ".".join(labels) or ".", end or i


def dns_text(data: bytes) -> str | None:
    try:
        flags, qd, an = struct.unpack_from(">HHH", data, 2)
        i, questions, answers = 12, [], []
        for _ in range(min(qd, 10)):
            name, i = _dns_name(data, i)
            questions.append(f"{name} ({_RR.get(int.from_bytes(data[i:i + 2], 'big'), 'başka')})")
            i += 4
        for _ in range(min(an, 30)):
            name, i = _dns_name(data, i)
            kind, _cls, _ttl, size = struct.unpack_from(">HHIH", data, i)
            i += 10
            raw = data[i:i + size]
            if kind == 1 and size == 4:
                value = ".".join(map(str, raw))
            elif kind == 28 and size == 16:
                value = str(ipaddress.IPv6Address(raw))
            elif kind in (2, 5, 12):
                value = _dns_name(data, i)[0]
            elif kind == 33:
                value = f"{_dns_name(data, i + 6)[0]}:{int.from_bytes(raw[4:6], 'big')}"
            elif kind == 16:
                value = readable(raw[1:]) or f"‹{size} bayt›"
            else:
                value = f"‹{size} bayt›"
            answers.append(f"{name} → {value}")
            i += size
    except (IndexError, ValueError, struct.error):
        return None
    if not questions and not answers:
        return None
    if not flags & 0x8000:
        return "Ad sorgusu: " + ", ".join(questions)
    code = flags & 0xF
    head = "Ad yanıtı: " + (", ".join(questions) or "")
    if code:
        return head + (" — böyle bir ad yok" if code == 3 else f" — hata kodu {code}")
    return head + (("\n" if questions else "") + "\n".join(answers) if answers else " — kayıt yok")


class Dns(Decoder):
    label = "DNS"

    def feed(self, side, data, now):
        text = dns_text(data)
        if text is None:
            self.conn.size(side, len(data), "ikili veri")
        else:
            self.conn.emit(side, "DNS", text, len(data))


# --- Tanıma -------------------------------------------------------------------------------------------------------------

def detect(conn, side: int, data: bytes, ports: dict) -> Decoder:
    """Bağlantının çözücüsü: bilinen kapı ve ilk yük. ports: {"sql": 5432, "fcgi": 9000, "log": 514}."""
    if conn.proto == "udp":
        if conn.has_port(53) or conn.has_port(5353) or conn.has_port(5355):
            return Dns(conn)
        if conn.has_port(ports["log"]):
            return Generic(conn, "Log", b"\n")
        return Generic(conn, "UDP", b"\n")
    if conn.loopback and conn.has_port(ports["sql"]):
        return Postgres(conn)
    if conn.loopback and conn.has_port(ports["fcgi"]):
        return FastCgi(conn)
    if data[:4] == b"SSH-" or conn.has_port(22):
        return Ssh(conn)
    if len(data) > 5 and 0x14 <= data[0] <= 0x18 and data[1] == 3 and data[2] <= 4:
        return Tls(conn)
    if _HTTP_START.match(data):
        return Http(conn)
    if conn.has_port(ports["log"]):
        return Generic(conn, "Log")
    if conn.has_port(443):
        return Opaque(conn, "TLS", "şifreli (TLS)")
    return Generic(conn)
