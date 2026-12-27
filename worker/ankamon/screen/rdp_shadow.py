# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi
# Telif: Özgür Koca <ozgurkoca@gmail.com>
#
# Windows ekranı için RDP gölge (RDP Shadow) köprüsü — ana yol; VNC (UltraVNC) yedektir. Cihazda ext/windows/screen/
# shadow-davet.ps1'i SSH ile çalıştırıp davet alır, cihazın RdpSa dinleyicisine bir SSH yerel-iletimi (ssh -L) açar ve
# docker/screen-rdp/golge-rdp ile bağlanıp görüntüyü konteyner-içi 127.0.0.1'de RFB olarak sunar. Çoğaltmayı yine
# shared_feed.py'deki x11vnc -reflect yapar (local_upstream). Araştırma/ölçüm: ankamon-dev/hafiza/ankamon-ekran-rdp-golge.md.
#
# open() ANCAK şu durumda RdpHandle döner: screen_rdp ayarı açık + aile Windows + shadow-davet.ps1 var + cihazda AÇIK
# oturum var + davet alındı + golge-rdp ilk kareyi getirdi. Bunların herhangi biri olmazsa None döner ve çağıran (__main__)
# bugünkü VNC yoluna düşer. Böylece ayar kapalıyken ya da RDP uymadığında davranış bugünküyle birebir aynıdır.
import asyncio
import base64
import logging
import socket

from . import remote

log = logging.getLogger("ankamon.screen.rdp")

GOLGE = "/usr/local/bin/golge-rdp"
ILK_KARE = b"ILK KARE"       # golge-rdp ilk kareyi çizdi (framebuffer dolu; çoğaltıcı boş kareye bağlanmaz)
HAZIR_TIMEOUT = 20.0         # davet + bağlan + ilk kare için üst sınır; aşılırsa VNC'ye düşülür
DAVET_TIMEOUT = 30.0


class RdpHandle:
    """Açık RDP gölge yolunun tutamağı: golge-rdp'nin konteyner-içi RFB portu + süreçleri. shared_feed yayını kapanınca
    close() ile ssh -L ve golge-rdp öldürülür."""

    def __init__(self, port: int, dim: str | None, procs: list):
        self.port = port        # 127.0.0.1:<port> — golge-rdp'nin sunduğu RFB (çoğaltıcı buraya bağlanır)
        self.dim = dim          # "1920x1080" ya da None
        self.session = None     # RDP yalnız açık oturumda çalışır → shared_feed recheck'i kurulmaz (source[2] boş)
        self.procs = procs      # [ssh -L, golge-rdp]
        self.main = procs[-1] if procs else None   # golge-rdp: çıkınca yayın biter

    async def close(self) -> None:
        for p in self.procs:
            if p.returncode is None:
                try:
                    p.kill()
                except ProcessLookupError:
                    pass
        for p in self.procs:
            try:
                await asyncio.wait_for(p.wait(), 2)
            except (asyncio.TimeoutError, ProcessLookupError):
                pass


def _val(text: str, key: str) -> str:
    for ln in text.splitlines():
        if ln.startswith(key):
            return ln[len(key):].strip()
    return ""


def _free_port() -> int:
    s = socket.socket()
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


async def _forward_ready(port: int, deadline: float) -> bool:
    """ssh -L yerel portu bağlanabilir olana dek yokla (iletim kurulmadan golge-rdp bağlanırsa reddedilir)."""
    loop = asyncio.get_running_loop()
    while loop.time() < deadline:
        try:
            _, w = await asyncio.open_connection("127.0.0.1", port)
            w.close()
            try:
                await asyncio.wait_for(w.wait_closed(), 1)
            except (asyncio.TimeoutError, OSError):
                pass
            return True
        except OSError:
            await asyncio.sleep(0.2)
    return False


async def _kill(procs: list) -> None:
    for p in procs:
        if p.returncode is None:
            try:
                p.kill()
            except ProcessLookupError:
                pass


async def _drain(stream) -> None:
    try:
        while await stream.read(65536):
            pass
    except (ConnectionError, OSError):
        pass


async def open(start_script: str, family: str, target: str, env: dict, ssh_base: list[str],
               password: str, control: bool) -> RdpHandle | None:
    """RDP gölge yolunu dener. start_script: eklentinin denetim betiği (yanındaki shadow-davet.ps1 kullanılır). ssh_base:
    ['sshpass','-e','ssh',*opts]. password: NLA için Ankamon yönetici hesabına yazılacak (ve golge-rdp'ye verilecek) parola.
    control: True ise yönetme (girdi), False ise salt izleme. Döner: RdpHandle, ya da uymuyorsa/hata olursa None (→ VNC)."""
    script = remote.shadow_script(start_script)
    if not script:
        return None
    host = target.rsplit("@", 1)[-1]

    # 1) Daveti al (ön koşulları da shadow-davet.ps1 kurar). Betik gömülü C# yüzünden komut satırına sığmaz: küçük önyükleyici
    #    komut satırından, betiğin kendisi (parola dahil) SSH standart girdisinden gider (bkz. remote.shadow_command).
    try:
        davet_cmd, davet_stdin = remote.shadow_command(script, family, password, control)
    except ValueError as e:
        log.info("%s: gölge komutu kurulamadı: %s", host, e)
        return None
    proc = await asyncio.create_subprocess_exec(
        *ssh_base, target, davet_cmd,
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE, env=env)
    try:
        out, _err = await asyncio.wait_for(proc.communicate(davet_stdin), DAVET_TIMEOUT)
    except asyncio.TimeoutError:
        proc.kill()
        log.info("%s: gölge daveti zaman aşımı, VNC'ye düşülüyor", host)
        return None
    text = out.decode(errors="replace")
    if "GOLGE=tamam" not in text:
        log.info("%s: RDP gölge uygun değil, VNC'ye düşülüyor (%s)", host,
                 _val(text, "GOLGE=") or _val(text, "SEBEP=") or "davet yok")
        return None
    invite_b64 = _val(text, "RDPINVITE=")
    rdptarget = _val(text, "RDPTARGET=")
    if not invite_b64 or ":" not in rdptarget:
        return None
    try:
        invite = base64.b64decode(invite_b64)
    except (ValueError, Exception):  # noqa: BLE001 — bozuk davet = yedeğe düş
        return None
    ip, _, dport = rdptarget.rpartition(":")
    if not dport.isdigit():
        return None

    # 2) ssh -L: konteyner → cihaz → cihazın RdpSa dinleyicisi (adaptör adresinde, loopback değil).
    fwd, rfb = _free_port(), _free_port()
    procs: list = []
    loop = asyncio.get_running_loop()
    try:
        ssh = await asyncio.create_subprocess_exec(
            *ssh_base, "-o", "ExitOnForwardFailure=yes", "-N",
            "-L", f"127.0.0.1:{fwd}:{ip}:{dport}", target,
            stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.DEVNULL, env=env)
        procs.append(ssh)
        if not await _forward_ready(fwd, loop.time() + 5):
            log.info("%s: ssh -L iletimi kurulamadı, VNC'ye düşülüyor", host)
            await _kill(procs)
            return None

        # 3) golge-rdp: davete bağlanır (hedef = iletim ucu; davetteki link-local IPv6'da FreeRDP asılır), RFB'yi sunar.
        golge = await asyncio.create_subprocess_exec(
            GOLGE, "--davet", "-", "--hedef", f"127.0.0.1:{fwd}", "--vnc", str(rfb),
            "--kontrol", "1" if control else "0", "--nla", "1",
            "--kul", target.split("@", 1)[0], "--kod", "hepsi", "--ilk-kare-sn", "12",
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.PIPE,
            env={"RDP_PAROLA": password, "PATH": env.get("PATH", "/usr/local/bin:/usr/bin:/bin")})
        procs.append(golge)
        golge.stdin.write(invite)
        try:
            await golge.stdin.drain()
        except (ConnectionError, OSError):
            pass
        golge.stdin.close()

        # 4) İlk kareyi bekle: framebuffer dolunca çoğaltıcı boş ekrana bağlanmaz. Yol boyunca OLCU=WxH yakalanır.
        dim, ready, seen = None, False, b""
        try:
            async with asyncio.timeout(HAZIR_TIMEOUT):
                while True:
                    line = await golge.stderr.readline()
                    if not line:
                        break
                    seen += line
                    if line.startswith(b"[golge-rdp] OLCU="):
                        dim = line.split(b"OLCU=", 1)[1].strip().decode(errors="replace")
                    if ILK_KARE in line:
                        ready = True
                        break
        except TimeoutError:
            pass
        if not ready or golge.returncode is not None:
            tail = (seen.decode(errors="replace").strip().splitlines() or ["?"])[-1]
            log.info("%s: golge-rdp ilk kareyi getiremedi, VNC'ye düşülüyor (%s)", host, tail[:120])
            await _kill(procs)
            return None
        asyncio.ensure_future(_drain(golge.stderr))   # kalan stderr'i boşalt (dolup takılmasın)
        log.info("%s: RDP gölge yolu açık (yerel %d, %s, %s)", host, rfb, dim or "?",
                 "yönet" if control else "izle")
        return RdpHandle(rfb, dim, procs)
    except Exception:
        await _kill(procs)
        raise
