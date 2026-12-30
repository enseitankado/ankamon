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

"""Tek bir cihazda kabuk betiğini SSH ile çalıştırır ve olup biteni satır satır olay olarak bildirir."""

from __future__ import annotations

import html
import os
import queue
import re
import shlex
import subprocess
import threading
import time

from ..executor.action_records import MAX_RECORDS, PREFIX as _RECORD_PREFIX

_READY = "__ANKAMON_READY__"
# PowerShell 7 hata metnindeki ANSI renk/biçim kodları (iş çıktısında okunmuyordu) — yalnız PowerShell hedefinde silinir.
_ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")
# Makine satırı: "##ETİKET {json}" (ör. Windows eklentisinin agent'ı "##ANKW {...}" ile adım/ilerleme bildirir). Olay türü
# "data" olarak saklanır; eklentinin izleme penceresi okur, ham çıktı penceresi (ui/Jobs.js) göstermez, cihazın sonuç metnine
# (job_targets.output) girmez, çıktı satırı sınırına sayılmaz. Tek satır sınırı daha geniştir (JSON yarıda kesilmesin).
_DATA_RE = re.compile(r"^##[A-Z][A-Z0-9]{1,15} \{")
_MAX_DATA_LINE = 16000
# Windows PowerShell 5.1, uzak/yönlendirilmiş oturumda hata, uyarı ve İLERLEME kayıtlarını stderr'e tek satırlık CLIXML olarak
# yazar ("#< CLIXML" + "<Objs …>…</Objs>"). İlerleme kayıtları (Invoke-WebRequest indirmesi) binlerce karakterlik bir satır
# olup asıl hatayı gömüyordu (kullanıcı bildirdi 2026-12-04, WinFix işleri). Kayıtlar okunur metne çevrilir: hata/uyarı/bilgi
# metni satır satır, ilerleme atılır.
_CLIXML_MARK = "#< CLIXML"
# PowerShell 2.0 yeni söz dizimli betiği hiç başlatamaz (iex ayrıştırma hatası): bağlantı sağlamken «bağlanılamadı» deniyordu.
_PS_PARSE_RE = re.compile(r"ParserError: .*\[Invoke-Expression\]")
_CLIXML_TEXT_RE = re.compile(r'<S S="(Error|Warning|Verbose|Debug|Information)">(.*?)</S>', re.S)
_CLIXML_ESC_RE = re.compile(r"_x([0-9A-Fa-f]{4})_")
_CLIXML_PREFIX = {"Warning": "UYARI: ", "Verbose": "AYRINTI: ", "Debug": "HATA AYIKLAMA: "}


def clixml_lines(line: str) -> list[str] | None:
    """PowerShell CLIXML stderr satırını okunur satırlara çevirir; CLIXML değilse None. İlerleme kayıtları atılır
    (yalnız ilerleme içeren satır için boş liste döner)."""
    text = line.strip().lstrip("\ufeff")   # PowerShell 2.0 akışın başına BOM koyar
    if text.startswith(_CLIXML_MARK):
        text = text[len(_CLIXML_MARK):].strip()
        if not text:
            return []
    if not text.startswith("<Objs "):
        return None if line.strip() == text else [text]
    out: list[str] = []
    for stream, raw in _CLIXML_TEXT_RE.findall(text):
        value = _CLIXML_ESC_RE.sub(lambda m: chr(int(m.group(1), 16)), html.unescape(raw))
        for part in value.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
            if part.strip():
                out.append(_CLIXML_PREFIX.get(stream, "") + part.rstrip())
    return out


_MAX_LINES = 20000          # cihaz başına saklanan en çok çıktı satırı (sonrası sayılır, saklanmaz)
_MAX_LINE = 2000            # tek satırın en çok uzunluğu
_FLUSH_SECONDS = 0.3        # olaylar en geç bu kadar bekletilip topluca yazılır (veritabanı yükü)
_FLUSH_LINES = 200

_SSH_OPTS = [
    "-T",
    "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null", "-o", "LogLevel=ERROR",
    "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4",
    "-o", "PubkeyAuthentication=no", "-o", "PreferredAuthentications=password,keyboard-interactive",
]


class Events:
    """Bir cihazın (ya da görevin genelinin) olaylarını tamponlayıp topluca job_events'e yazar.
    Bir bağlantı aynı anda yalnız TEK iş parçacığınca kullanılmalıdır: paralel çalışan cihazlar
    (komut/hazır işlem — bkz. runner/__main__.py) her biri kendi bağlantısıyla kendi Events'ini açar.
    (Önceden tek bağlantı iş parçacıkları arasında eşzamanlı paylaşılıyordu; bu güvenli değildi ve
    birden fazla cihaz seçilince pratikte yalnız biri gerçekten tamamlanıyordu.)"""

    def __init__(self, conn, job_id: int, device_id: int | None):
        self.job_id = job_id
        self.device_id = device_id
        self.conn = conn
        self.buf: list[tuple] = []
        self.last = time.monotonic()

    def add(self, kind: str, text: str) -> None:
        self.buf.append((self.job_id, self.device_id, kind, text))
        if len(self.buf) >= _FLUSH_LINES or time.monotonic() - self.last >= _FLUSH_SECONDS:
            self.flush()

    def flush(self) -> None:
        self.last = time.monotonic()
        if not self.buf:
            return
        with self.conn.cursor() as cur:
            cur.executemany("INSERT INTO job_events (job_id, device_id, kind, text) VALUES (%s, %s, %s, %s)", self.buf)
        self.buf = []

    def close(self) -> None:
        self.flush()


def _wrapper(body: str, env: dict | None) -> str:
    lines = [f"printf '%s\\n' {_READY}"]   # bağlantı kuruldu işareti (çıktıya yazılmaz)
    for key, value in (env or {}).items():
        lines.append(f"export {key}={shlex.quote(str(value))}")
    lines.append(body)
    return "\n".join(lines) + "\n"


def _wrapper_powershell(body: str, env: dict | None) -> str:
    """Windows (PowerShell) karşılığı: hazır işareti, $env: atamaları (tek tırnak kaçışıyla), betik ve çıkış kodu."""
    # İlerleme kayıtları kapalı: uzak oturumda ekrana değil stderr'e CLIXML olarak akıyorlar (bkz. clixml_lines).
    # Kodlama İLK çıktıdan önce: PowerShell'in çıktı yazıcısı ilk yazımda o anki kodlamayla kurulur ve sonra değişmez —
    # hazır işaretinden sonra ayarlanınca betiğin Türkçe çıktısı OEM (cp857) gidip "��letim sistemi" oluyordu
    # (Konferans Salonu'nda ölçüldü 2026-12-04; yerel komutların çıktısı ise ikisinde de UTF-8).
    from .. import platforms
    lines = [platforms.POWERSHELL_UTF8, f"Write-Output '{_READY}'",
             "$ErrorActionPreference = 'Continue'", "$ProgressPreference = 'SilentlyContinue'"]
    for key, value in (env or {}).items():
        lines.append(f"$env:{key} = '" + str(value).replace("'", "''") + "'")
    lines.append(body)
    # Betik kendisi exit etmediyse: son yerel komutun kodu, yoksa son komutun başarısı.
    lines.append("if ($LASTEXITCODE) { exit $LASTEXITCODE } elseif ($?) { exit 0 } else { exit 1 }")
    return "\n".join(lines) + "\n"


# Windows komut satırı (cmd.exe) sınırı 8191 karakter; -EncodedCommand base64(UTF-16) betiği ~2.7 katına çıkarır.
_MAX_POWERSHELL_CMDLINE = 8000


def remote_command(body: str, env: dict | None, shell: str = "bash", secret: bool = False) -> tuple[str, bytes | None]:
    """Hedefin kabuğuna göre (SSH ile gönderilecek komut satırı, standart girdi ya da None); bkz. ankamon/platforms.py.

    Windows'ta betik komut satırına sığmıyorsa ya da parola gibi gizli değer taşıyorsa standart girdiden gider
    (platforms.powershell_agent): çıktı yine satır satır canlı akar. Önceden uzun betikler Ansible kapısından çalışıyordu ve
    bütün satırlar iş bitince bir kerede geliyordu (kullanıcı isteği 2026-12-20: "her adımda süreç satırı gelsin")."""
    if shell == "powershell":
        from .. import platforms
        script = _wrapper_powershell(body, env)
        cmd = "" if secret else platforms.powershell_command(script)
        if secret or len(cmd) > _MAX_POWERSHELL_CMDLINE:
            return platforms.powershell_agent(script)
        return cmd, None
    from .. import platforms
    return platforms.posix_command(_wrapper(body, env)), None


def _feed(pipe, data: bytes) -> None:
    """Betiği standart girdiye yazar ve kapatır; bağlantı kurulamadan kapanan boru hata sayılmaz (çıkış kodu anlatır)."""
    try:
        pipe.write(data)
        pipe.flush()
    except OSError:
        pass
    finally:
        try:
            pipe.close()
        except OSError:
            pass


def _reader(pipe, kind: str, out: queue.Queue, powershell: bool = False) -> None:
    for raw in iter(pipe.readline, b""):
        line = raw.decode("utf-8", errors="replace").rstrip("\n")
        # İlerleme çubukları (\r ile aynı satırı yeniden yazanlar): yalnız son hâli tutulur.
        if "\r" in line:
            line = line.rstrip("\r").split("\r")[-1]
        if powershell and kind == "err":
            decoded = clixml_lines(line)  # kesmeden ÖNCE: CLIXML satırı sınırdan uzun olabilir
            if decoded is not None:
                for part in decoded:
                    out.put((kind, part[:_MAX_LINE]))
                continue
        out.put((kind, line[:_MAX_DATA_LINE] if _DATA_RE.match(line) else line[:_MAX_LINE]))
    out.put((kind, None))


def run(device: dict, user: str, password: str, *, body: str, env: dict | None, timeout: int,
        events: Events, secrets: list | tuple = (), shell: str = "bash", gate_env: dict | None = None) -> dict:
    """Betiği çalıştırır; olayları `events`'e yazar. Döner: {"status", "rc", "output"} (job_targets için).
    shell: hedefin kabuğu — "bash" (Linux/macOS) ya da "powershell" (Windows; bkz. remote_command).
    gate_env: bağlantı kapısına (docker/rootfs/ankamon-sshpass.sh) giden ek değişkenler, ör. kaldırma görevinin izni."""
    target = f"{user}@{device['ip']}"
    events.add("info", f"Bağlanılıyor: {device['ip']} …" + (" (PowerShell)" if shell == "powershell" else ""))
    started = time.monotonic()
    # Bağlantı (ve Windows'ta PowerShell'in açılışı) birkaç saniye sürebilir: ilk satır hemen görünsün.
    events.flush()
    remote, feed = remote_command(body, env, shell, secret=bool(secrets))
    cmd = ["sshpass", "-e", "ssh", *_SSH_OPTS, target, remote]
    penv = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "SSHPASS": password, **(gate_env or {})}
    if secrets:
        # SSH etkinlik kaydı bu değerleri (düz ve kabuk tırnaklı yazımlarıyla) *** yapar (bkz. ankamon-sshpass.sh).
        penv["ANKAMON_SSHLOG_MASK"] = "\n".join(v for s in secrets for v in (str(s), shlex.quote(str(s))) if v)
    proc = subprocess.Popen(cmd, stdin=subprocess.DEVNULL if feed is None else subprocess.PIPE, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, env=penv)
    if feed is not None:
        threading.Thread(target=_feed, args=(proc.stdin, feed), daemon=True).start()
    q: queue.Queue = queue.Queue()
    for pipe, kind in ((proc.stdout, "out"), (proc.stderr, "err")):
        threading.Thread(target=_reader, args=(pipe, kind, q, shell == "powershell"), daemon=True).start()

    ready = False
    open_pipes = 2
    kept: list[str] = []
    records: list[str] = []
    dropped = 0
    err_tail: list[str] = []
    timed_out = old_powershell = False
    while open_pipes:
        try:
            kind, line = q.get(timeout=0.5)
        except queue.Empty:
            events.flush()
            if time.monotonic() - started > timeout:
                timed_out = True
                proc.kill()
            continue
        if line is None:
            open_pipes -= 1
            continue
        if shell == "powershell":
            line = _ANSI_RE.sub("", line)
        if kind == "out" and not ready:
            line = line.lstrip("\ufeff")   # PowerShell 2.0 (Windows 7) UTF-8 çıktının başına BOM koyar: işaret tanınmayıp «bağlanılamadı» deniyordu
        if kind == "out" and not ready and line.strip() == _READY:
            ready = True
            events.add("info", f"Bağlandı ({time.monotonic() - started:.1f} sn) — komut çalıştırılıyor")
            continue
        if kind == "out" and _DATA_RE.match(line):
            events.add("data", line)  # makine satırı (bkz. _DATA_RE): sonuç metnine ve satır sınırına girmez
            if line.startswith(_RECORD_PREFIX) and len(records) < MAX_RECORDS:
                records.append(line)
            continue
        if kind == "err":
            err_tail = (err_tail + [line])[-5:]
            old_powershell = old_powershell or (not ready and bool(_PS_PARSE_RE.search(line)))
        if len(kept) < _MAX_LINES:
            kept.append(line)
            events.add(kind, line)
        else:
            dropped += 1
    rc = proc.wait()
    elapsed = time.monotonic() - started
    if dropped:
        events.add("info", f"… {dropped} satır daha (gösterilmedi)")

    from .. import unenroll_lock
    if timed_out:
        status, text, rc = "failed", f"Zaman aşımı: {timeout} sn içinde bitmedi, durduruldu.", None
    elif rc != 0 and unenroll_lock.blocked(device["ip"], gate_env):
        status, text, rc = "failed", unenroll_lock.INTERRUPTED if ready else unenroll_lock.TEXT, None
    elif old_powershell:
        status = "failed"
        text = ("Bu işlem cihazdaki PowerShell'de çalışmıyor: betik daha yeni bir sürüm istiyor (Windows 7 ve Server 2008 R2, PowerShell 2.0 "
                "ile gelir).")
    elif not ready:
        status = "unreachable"
        if rc == 5:
            text = "Bağlanılamadı: parola reddedildi (Sistem ▸ Ayarlar ▸ Cihaz erişimi)."
        else:
            text = "Bağlanılamadı: " + (err_tail[-1] if err_tail else f"bağlantı çıkış kodu {rc}")
        rc = None
    elif rc == 0:
        status, text = "ok", f"Bitti — çıkış kodu 0 ({elapsed:.1f} sn)"
        if not kept:
            # Ör. root'un ev dizininde yalnız gizli dosyalar varken "ls" gerçekten hiçbir şey basmaz;
            # bu satır olmadan kullanıcı çıktının gösterilmediğini sanıyordu.
            events.add("info", "(Komut hiçbir çıktı üretmedi)")
    else:
        status, text = "failed", f"Bitti — çıkış kodu {rc} ({elapsed:.1f} sn)"
    events.add("ok" if status == "ok" else "fail", text)
    events.flush()

    output = "\n".join(kept)
    if status != "ok":
        output = (output + "\n" + text).strip()
    # full: kesilmemiş çıktı (yalnız bitiş kancaları için; job_targets.output son 8000 karakterdir).
    # records: cihaz kaydına yazılacak satırlar (executor/action_records.py).
    return {"status": status, "rc": rc, "output": output[-8000:], "full": output, "records": records}


def run_gate(device: dict, user: str, password: str, *, body: str, env: dict | None, timeout: int,
             events: Events, secrets: list | tuple = (), family: str = "linux") -> dict:
    """run() gibi (aynı dönüş ve olaylar), Ansible kapısından: betik ve değerleri uzak komutun standart girdisinden
    (executor/session_family.stdin_command). Çıktı iş bitince bir kerede gelir (Ansible canlı akış vermez); parola gibi değerler
    komut satırına ve süreç listesine düşmez. Kullanıcı isteği 2026-12-10: Kullanıcı/oturum menüsünün işlemleri Ansible
    altyapısıyla. Windows hazır komutları buradan geçmez: run() parolayı da standart girdiden verir ve canlı akar (2026-12-20)."""
    from .. import unenroll_lock
    from ..executor import ansible_gate, session_family
    events.add("info", f"Bağlanılıyor: {device['ip']} …")
    events.flush()
    started = time.monotonic()
    command, stdin = session_family.stdin_command(family, body, env)
    res = ansible_gate.run_one(device, user, password, command=command, stdin=stdin, timeout=timeout,
                               connect_timeout=min(timeout, 10), secrets=secrets)
    elapsed = time.monotonic() - started
    rc = res.get("rc")
    if res["status"] == "timeout" or (rc != 0 and unenroll_lock.blocked(device["ip"])):
        text = (f"Zaman aşımı: {timeout} sn içinde bitmedi, durduruldu." if res["status"] == "timeout"
                else unenroll_lock.INTERRUPTED)
        events.add("fail", text)
        events.flush()
        return {"status": "failed", "rc": None, "output": text}
    if rc == 5 or rc == 255 or res["status"] == "unreachable":
        text = ("Bağlanılamadı: parola reddedildi (Sistem ▸ Ayarlar ▸ Cihaz erişimi)." if rc == 5
                else "Bağlanılamadı: " + ((res.get("stderr") or res.get("output") or "").strip().splitlines() or [f"çıkış kodu {rc}"])[-1])
        events.add("fail", text)
        events.flush()
        return {"status": "unreachable", "rc": None, "output": text}
    events.add("info", f"Bağlandı — komut çalıştı ({elapsed:.1f} sn)")
    kept: list[str] = []
    records: list[str] = []
    for kind, stream_text in (("out", res.get("stdout") or ""), ("err", res.get("stderr") or "")):
        for line in stream_text.splitlines():
            if kind == "out" and _DATA_RE.match(line):
                events.add("data", line[:_MAX_DATA_LINE])
                if line.startswith(_RECORD_PREFIX) and len(records) < MAX_RECORDS:
                    records.append(line)
                continue
            if len(kept) < _MAX_LINES:
                kept.append(line[:_MAX_LINE])
                events.add(kind, line[:_MAX_LINE])
    if rc == 0:
        status, text = "ok", f"Bitti — çıkış kodu 0 ({elapsed:.1f} sn)"
        if not kept:
            events.add("info", "(Komut hiçbir çıktı üretmedi)")
    else:
        status, text = "failed", f"Bitti — çıkış kodu {rc} ({elapsed:.1f} sn)"
    events.add("ok" if status == "ok" else "fail", text)
    events.flush()
    output = "\n".join(kept)
    if status != "ok":
        output = (output + "\n" + text).strip()
    # full: kesilmemiş çıktı (yalnız bitiş kancaları için; job_targets.output son 8000 karakterdir).
    # records: cihaz kaydına yazılacak satırlar (executor/action_records.py).
    return {"status": status, "rc": rc, "output": output[-8000:], "full": output, "records": records}
