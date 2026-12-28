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

"""İstemciyi kaldır (kullanıcı isteği 2026-12-10; göç 096): istemciyi Ankamon'un kapsamından tamamen çıkarır.

Varlıklar / Akıllı Tahtalar sağ menüsü «İstemciyi kaldır…» onay penceresinde seçilen maddeler (platforms/client-unenroll/
items.json — ekran izleme, log yönlendirme, sensör, kilitler, hazır tutma hizmetleri, sertifika, bağlantı anahtarı, yönetim
hesabı, yönetim servisi…; eklentiler ext/<ad>/client-unenroll/ ile ekler) cihazda kaldırılır, ardından Ankamon tarafı silinir:
cihaz kaydı (devices) ve ona bağlı her şey (cihaza özel parola/kullanıcı, sabitlenmiş kimlik — FK CASCADE), onay bekleyen
katılım istekleri. Varlık (net_devices) Varlıklar'da standart ağ varlığı olarak kalır (sonraki tarama ona yalnız varlık kaydı açar — göç 132). device_unenrollments satırı hem kaydı
hem ENGELİ tutar: ağ taraması, loglardan cihaz bulma ve yönetim portu taraması aynı MAC'i sessizce yeniden istemci yapmaz
(netscan/store.py devices_from_devices, tasks/devices_from_logs.py, tasks/asset_ssh_check.py — SQL device_unenrolled()).

Görev parametreleri (Api\\JobsApi::spec → Core\\ClientUnenrollItems::jobParams): items (madde kimlikleri), force (cihaza
ulaşılamasa ya da bir madde kaldırılamasa da Ankamon'dan çıkar).

Yürütme hedef başına (paralel, hazır işlemlerle aynı eşzamanlılık): her madde AYRI bir uzaktan yönetim bağlantısında çalışır
(runner/stream.run — canlı çıktı; Windows'ta PowerShell komut satırı 8000 karakterle sınırlı olduğundan maddeler küçük
tutulur). Sıra: 'remote' maddeler, sonra 'final' maddeler (hesap ve yönetim servisi bağlantı kapandıktan ~60 sn sonra
çalışacak biçimde ayrık kurulur; bağlantı anahtarı EN SONDA — silindikten sonra yeni bağlantı kurulamaz). Cihaza ulaşılamazsa
kalan maddeler denenmez. Bir 'remote' madde başarısız olursa ya da cihaza ulaşılamazsa ve force yoksa 'final' maddeler
çalıştırılmaz, kayıt SİLİNMEZ (Ankamon cihaza bağlanabildiği için yeniden denenebilir). Kayıt silinince job_targets satırı
CASCADE gider: hedefin sonucu device_unenrollments'a yazılır, JobsApi görev penceresinde oradan gösterir.

Kilit ve son teyit (kullanıcı isteği 2026-12-28): iş başlarken istemcideki açık bağlantılar (uzaktan yönetim, ekran izleme, terminal,
dosya yöneticisi, süren görevler) kesilir ve kaldırma bitene dek yenisi açılmaz (ankamon/unenroll_lock.py). 'remote' maddeler bitince,
geri dönüşü olmayan 'final' maddelerden ÖNCE, teyit betiği (platforms/client-unenroll/teyit<uzantı> + eklentilerinki) kaldırıldı denen
izleri cihazda arar; izi kalan madde bir kez daha çalıştırılır, yine kalırsa başarısız sayılır. En sonda anahtarın artık kabul
edilmediği ve kapatılacak yönetim servisinin kapandığı denetlenir.
"""

from __future__ import annotations

import glob
import hashlib
import json
import logging
import os
import socket
import ssl
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

from .. import activity, platforms, ssh_trust, unenroll_lock
from ..runner import stream
from . import ansible_gate, client_takeover, pkg_track, screenlock, target_steps, whoami
from .jobs import ACTIONS_DIR, _device_access

log = logging.getLogger(__name__)

JOB_TYPE = "client_unenroll"
CA_FILE = "/data/tls/ca.crt"   # docker/rootfs/services/tls.sh — Windows sertifika maddesi parmak iziyle siler

# Her madde ayrı bağlantıdır: yoğun bilgisayarda ya da zayıf Wi-Fi'da tek bir kopma işi yarıda bırakıyordu (istemci denetimi
# 2026-12-25). En az bir madde başarılmışsa cihaz ayaktadır: kopan madde bu aralıklarla (sn) yeniden denenir — maddeler yinelenebilir.
RETRY_WAITS = (5, 15, 30)

# Son teyit: betiklerin adı ve çıktı biçimi (satır başına "KALDI|<madde>|<ne kaldı>", "BILGI|<metin>", en sonda "TEYIT").
VERIFY = "teyit"
# Yönetim servisi maddesinin betiği kapatmayı ayrık kurduğunda çıktısında bu geçer (service.sh / service.ps1); geçmiyorsa servis
# bilerek açık bırakılmıştır ve kapanması beklenmez.
SERVICE_SCHEDULED = "yaklaşık bir dakika sonra"
SERVICE_WAIT = 150     # sn: servisin kapanması en çok bu kadar beklenir

# Maddenin betiğinin önüne eklenen worker metni (tek kaynak başka modüldeyse): ekran kilidi executor/screenlock.py'nin kendi
# açma betiğiyle açılır (klavye düzeni geri yüklemesi dahil) — platforms/client-unenroll/locks.sh ekranı bilmez.
_PREFIXES = {("locks", "linux"): lambda: screenlock._UNLOCK,
             ("logs", "linux"): lambda: pkg_track.REMOVE_FN,
             ("files", "linux"): lambda: pkg_track.REMOVE_FN + pkg_track.ENROLL_FN,
             ("service", "linux"): lambda: pkg_track.ENROLL_FN,
             **{(item, "windows"): lambda: _read(os.path.join(items_dir(), "ortak", "openssh.ps1")) for item in ("service", "key")}}


def items_dir() -> str:
    """platforms/client-unenroll (Core\\ClientUnenrollItems::dir ile aynı yol)."""
    explicit = os.environ.get("PLATFORMS_DIR")
    base = explicit or os.path.join(os.path.dirname(ACTIONS_DIR.rstrip("/")), "platforms")
    return os.path.join(base, "client-unenroll")


def _ext_dir() -> str:
    return os.environ.get("EXT_DIR", "/opt/ankamon/ext")


def load_items(disabled: frozenset[str] | set[str] = frozenset()) -> list[dict]:
    """Çekirdek maddeler + kapalı olmayan eklentilerin maddeleri (order sırasıyla). Eklentinin çekirdekteki kimlikle verdiği
    madde yeni madde değildir: yalnız hints'i eklenir (var olan ezilmez) — Core\\ClientUnenrollItems::all ile aynı kural."""
    try:
        with open(os.path.join(items_dir(), "items.json"), encoding="utf-8") as f:
            items = [dict(i) for i in json.load(f).get("items") or [] if isinstance(i, dict) and i.get("id")]
    except (OSError, ValueError):
        log.exception("istemci kaldırma maddeleri okunamadı")
        items = []
    index = {i["id"]: i for i in items}
    for path in sorted(glob.glob(os.path.join(_ext_dir(), "*", "client-unenroll", "items.json"))):
        ext = os.path.basename(os.path.dirname(os.path.dirname(path)))
        if ext in disabled:
            continue
        try:
            with open(path, encoding="utf-8") as f:
                extra = json.load(f).get("items") or []
        except (OSError, ValueError, AttributeError):
            log.exception("eklentinin istemci kaldırma maddeleri okunamadı: %s", path)
            continue
        for it in extra:
            if not isinstance(it, dict) or not it.get("id"):
                continue
            base = index.get(it["id"])
            if base is None:
                index[it["id"]] = dict(it, ext=ext)
                items.append(index[it["id"]])
            else:
                base["hints"] = {**(it.get("hints") or {}), **(base.get("hints") or {})}
    return sorted(items, key=lambda i: (i.get("phase") == "final", int(i.get("order") or 0), i["id"]))


def _suffix(family: str) -> str | None:
    """Ailenin madde betiği uzantısı: hazır işlem betiğinin adından ("run.sh" → ".sh", "run.macos.sh" → ".macos.sh")."""
    name = platforms.script_name(family) or ""
    return name[3:] if name.startswith("run.") else None


def item_script(item_id: str, family: str, disabled: frozenset[str] | set[str] = frozenset()) -> str | None:
    """Maddenin bu ailedeki betiği: önce platforms/client-unenroll/<id><uzantı>, sonra kapalı olmayan eklentinin
    ext/<ad>/client-unenroll/<id><uzantı> dosyası (aile eki)."""
    suffix = _suffix(family)
    if not suffix:
        return None
    path = os.path.join(items_dir(), item_id + suffix)
    if os.path.isfile(path):
        return path
    for path in sorted(glob.glob(os.path.join(_ext_dir(), "*", "client-unenroll", item_id + suffix))):
        if os.path.basename(os.path.dirname(os.path.dirname(path))) not in disabled:
            return path
    return None


def _read(path: str) -> str:
    with open(path, encoding="utf-8") as f:
        return f.read()


def _strip_powershell_comments(body: str) -> str:
    """Yalnız yorum olan satırlar ve boş satırlar atılır: Windows komut satırı sınırı (runner/stream 8000 karakter) betiğin
    asıl koduna kalsın. Madde betiklerinde '#' ile başlayan satır yalnız yorumdur (here-string içinde de yazılmaz)."""
    return "\n".join(line for line in body.splitlines() if line.strip() and not line.lstrip().startswith("#"))


def body_for(item: dict, family: str, disabled: frozenset[str] | set[str] = frozenset()) -> str | None:
    """Maddenin bu ailede cihaza gidecek betiği; madde bu ailede yoksa None. 'action' verilmişse o hazır işlemin aile betiği
    maddenin kendi betiğinin (hazırlık) arkasına eklenir ve madde yalnız o betiği olan ailede vardır."""
    own = item_script(item["id"], family, disabled)
    parts: list[str] = []
    action = item.get("action")
    if action:
        script = platforms.action_script(os.path.join(ACTIONS_DIR, action), family, disabled)
        if script is None:
            return None
    elif own is None:
        return None
    prefix = _PREFIXES.get((item["id"], family))
    if prefix:
        parts.append(prefix())
    if own:
        parts.append(_read(own))
    if action:
        parts.append(_read(script))
    body = "\n".join(parts)
    if platforms.shell(family) == "powershell":
        body = _strip_powershell_comments(body)
    return body


def _ca_thumbprint() -> str:
    try:
        with open(CA_FILE, encoding="ascii") as f:
            return hashlib.sha1(ssl.PEM_cert_to_DER_cert(f.read())).hexdigest().upper()
    except (OSError, ValueError):
        return ""


def _ca_sha256() -> str:
    try:
        with open(CA_FILE, "rb") as f:
            return hashlib.sha256(f.read()).hexdigest()
    except OSError:
        return ""


def common_env(device_ip: str | None, user: str) -> dict:
    """Her madde betiğine giden ortam (platforms/client-unenroll/items.json _comment)."""
    from ..tasks.server_name_hosts import server_name
    from .cast import server_address
    name = server_name()
    try:
        addr = server_address(device_ip) if device_ip else ""
    except OSError:
        addr = ""
    try:
        pubkey = ssh_trust.public_key()
    except OSError:
        pubkey = ""
    return {"ANKAMON_NAMES": f"{name} {name}.local" if name else "", "ANKAMON_IP": addr, "ANKAMON_PUBKEY": pubkey,
            "ANKAMON_USER": user, "ANKAMON_CA_THUMBPRINT": _ca_thumbprint(), "ANKAMON_CA_SHA256": _ca_sha256()}


def plan(items: list[dict], wanted: set[str], family: str, disabled, env: dict,
         preexisting: frozenset[str] | set[str] = frozenset()) -> list[tuple[dict, str]]:
    """Seçilen ve bu ailede betiği olan maddeler (sırasıyla) + betikleri. Ortamında gerekli değişken boş olan madde
    (requires_env — ör. Ankamon'un adı bilinmiyorsa ad kaydı) atlanır."""
    out = []
    for item in items:
        if item["id"] not in wanted:
            continue
        # Katılımdan önce cihazda zaten vardı (devices.preexisting; kullanıcının kendi kurduğu servis/program): kaldırılmaz.
        if item.get("keep_preexisting") and item["id"] in preexisting:
            continue
        if any(not env.get(k) for k in item.get("requires_env") or []):
            continue
        body = body_for(item, family, disabled)
        if body is not None:
            out.append((item, body))
    return out


def verify_body(family: str, disabled: frozenset[str] | set[str] = frozenset()) -> str | None:
    """Teyit betiği: çekirdeğinki + kapalı olmayan eklentilerin aynı adlı betikleri art arda (Windows'un ekran, log… izleri Windows
    eklentisindedir). Ailede hiçbiri yoksa None."""
    suffix = _suffix(family)
    if not suffix:
        return None
    paths = [os.path.join(items_dir(), VERIFY + suffix)] + [
        p for p in sorted(glob.glob(os.path.join(_ext_dir(), "*", "client-unenroll", VERIFY + suffix)))
        if os.path.basename(os.path.dirname(os.path.dirname(p))) not in disabled]
    parts = [_read(p) for p in paths if os.path.isfile(p)]
    if not parts:
        return None
    if platforms.shell(family) == "powershell":
        return "\n".join(_strip_powershell_comments(p) for p in parts) + "\n'TEYIT'\nexit 0"
    return "\n".join(parts) + "\necho TEYIT\nexit 0"


def parse_verify(text: str) -> tuple[dict[str, list[str]], list[str], bool]:
    """Teyit çıktısı → (madde → kalanlar, bilgi satırları, sonuna kadar çalıştı mı)."""
    left: dict[str, list[str]] = {}
    info: list[str] = []
    finished = False
    for line in (text or "").splitlines():
        kind, _, rest = line.strip().partition("|")
        if kind == "KALDI":
            item, _, what = rest.partition("|")
            left.setdefault(item, []).append(what)
        elif kind == "BILGI" and rest:
            info.append(rest)
        elif line.strip() == "TEYIT":
            finished = True
    return left, info, finished


class _VerifyEvents:
    """Teyit betiğinin makine satırları (KALDI|…, BILGI|…, TEYIT) görev çıktısında gösterilmez; sonucu düz cümleyle yazılır."""

    def __init__(self, ev):
        self._ev = ev

    def add(self, kind: str, text: str) -> None:
        if kind != "out" or not (text.startswith(("KALDI|", "BILGI|")) or text.strip() == "TEYIT"):
            self._ev.add(kind, text)

    def flush(self) -> None:
        self._ev.flush()


def _key_refused(device: dict, user: str, gate_env: dict) -> bool | None:
    """Anahtar silindikten sonra: cihaz Ankamon'un anahtarını artık kabul etmiyor mu (parola denenmez). None: bağlanılamadı."""
    res = ansible_gate.run_one({"id": device["device_id"], "ip": device["ip"]}, user, ssh_trust.NO_PASSWORD, command="exit 0", timeout=20,
                               connect_timeout=8, extra_env={**gate_env, "ANKAMON_SSH_FORCE_KEY": "1"})
    if res["rc"] == 0:
        return False
    return True if "permission denied" in f"{res.get('stderr')} {res.get('output')}".lower() else None


def _port_open(ip: str) -> bool:
    try:
        with socket.create_connection((ip, 22), timeout=3):
            return True
    except OSError:
        return False


def _service_closed(ip: str) -> bool:
    """Kapatılması kurulan yönetim servisi kapandı mı (en çok SERVICE_WAIT sn beklenir)."""
    deadline = time.monotonic() + SERVICE_WAIT
    while _port_open(ip):
        if time.monotonic() >= deadline:
            return False
        time.sleep(5)
    return True


def _remove_record(conn, job: dict, device: dict, item_ids: list[str], remote: str, status: str, output: str) -> None:
    """Ankamon tarafı (tek işlem): kaldırma kaydı/engel, katılım istekleri, cihaz kaydı (CASCADE). Ardından süzgeç dosyaları
    hemen yenilenir (onaysız cihaza bağlanılmaz) ve worker'ın hızlı görevleri uyandırılır (Varlıklar, sensör hedefleri)."""
    macs = [m for m in (device["mac"], device["wifi_mac"]) if m]
    with conn.transaction():
        conn.execute(
            """INSERT INTO device_unenrollments (former_device_id, job_id, name, hostname, ip, mac, wifi_mac, family, items,
                                                 remote, status, output, removed_by)
               VALUES (%s, %s, %s, %s, %s::inet, %s::macaddr, %s::macaddr, %s, %s, %s, %s, %s, %s)""",
            (device["id"], job["id"], device["name"] or "", device["hostname"] or "", device["ip"], device["mac"],
             device["wifi_mac"], device["family"] or "", item_ids, remote, status, output[-8000:], job.get("username") or ""))
        conn.execute("DELETE FROM device_enroll_requests WHERE device_id = %s OR (status = 'pending' AND macs && %s::text[])",
                     (device["id"], macs))
        conn.execute("DELETE FROM devices WHERE id = %s", (device["id"],))
        conn.execute("UPDATE netscan_state SET version = version + 1 WHERE id = 1")
    try:
        ssh_trust.sync(conn)
    except Exception:  # noqa: BLE001 — süzgeç dosyaları bir sonraki bakımda da yenilenir
        log.exception("istemci kaldırma: süzgeç dosyaları yenilenemedi")
    conn.execute("SELECT pg_notify('ankamon_worker', 'ssh_trust')")
    activity.record(conn, f"İstemci Ankamon'dan çıkarıldı: {device['name'] or device['ip'] or device['id']}"
                          f" ({device['mac'] or 'MAC yok'}) — {job.get('username') or ''}")


def _device_row(conn, device_id: int) -> dict | None:
    return conn.execute(
        """SELECT id, COALESCE(NULLIF(label, ''), hostname, host(ip)) AS name, hostname, host(ip) AS ip, mac::text AS mac,
                  wifi_mac::text AS wifi_mac, device_os_family(id) AS family, preexisting
             FROM devices WHERE id = %s""", (device_id,)).fetchone()


def unenroll_one(conn, job: dict, t: dict, family: str, items: list[dict], disabled, user: str, password: str,
                 ev: stream.Events) -> dict:
    """Tek hedef. Döner: {"status", "rc", "output", "removed": bool}. Bağlantılar kesilir, istemci iş bitene dek kilitlidir."""
    ip = t.get("ip")
    if not ip:
        return _unenroll(conn, job, t, family, items, disabled, user, password, ev, {})
    ev.add("info", "Bu istemcideki açık bağlantılar ve süren işlemler kapatılıyor…")
    ev.flush()
    try:
        closed = unenroll_lock.begin(conn, t["device_id"], ip, job["id"])
        ev.add("info", f"{closed} açık bağlantı kapatıldı; kaldırma bitene dek yenisi açılmaz." if closed
               else "Açık bağlantı yok; kaldırma bitene dek yenisi açılmaz.")
        return _unenroll(conn, job, t, family, items, disabled, user, password, ev, {unenroll_lock.ENV: str(job["id"])})
    finally:
        unenroll_lock.end(ip)


def _unenroll(conn, job: dict, t: dict, family: str, items: list[dict], disabled, user: str, password: str,
              ev: stream.Events, gate_env: dict) -> dict:
    params = job.get("params") or {}
    wanted = set(params.get("items") or [])
    force = bool(params.get("force"))
    device = _device_row(conn, t["device_id"])
    if device is None:
        return {"status": "failed", "rc": None, "output": "Cihaz kaydı bulunamadı (başka bir yerden silinmiş olabilir).",
                "removed": False}
    env = common_env(t.get("ip"), user)
    steps_plan = plan(items, wanted, family, disabled, env, frozenset(device.get("preexisting") or ()))
    lines: list[str] = []
    if steps_plan and t.get("ip"):
        # Cihazı başka bir Ankamon da yönetiyorsa (kullanıcı kararı 2026-12-27) yönetim hesabı, servis, log istemcisi gibi parçalar
        # ortaktır: yalnız bu Ankamon'un kendi izleri ("own_trace") kaldırılır, betikler ANKAMON_ORTAK=1 ile öyle davranır.
        found = client_takeover.probe({"id": t["device_id"], "ip": t["ip"]}, family, env, gate_env)
        if not found["done"] and found["status"] not in ("unreachable", "timeout") and not force:
            text = ("Cihazı başka bir Ankamon'un da yönetip yönetmediği okunamadı; ortak parçalar yanlışlıkla silinmesin diye kaldırma "
                    "yapılmadı. Yeniden deneyin.")
            ev.add("fail", text)
            return {"status": "failed", "rc": None, "output": text, "removed": False}
        others = client_takeover.names(found["others"])
        if others:
            env["ANKAMON_ORTAK"] = "1"
            left = [i.get("title") or i["id"] for i, _ in steps_plan if not i.get("own_trace")]
            steps_plan = [s for s in steps_plan if s[0].get("own_trace")]
            lines.append(f"Bu cihazı başka bir Ankamon da yönetiyor ({', '.join(others)}): yalnız bu Ankamon'un izleri kaldırıldı."
                         + (f" Ortak olduğu için bırakılanlar: {', '.join(left)}." if left else ""))
            ev.add("info", lines[0])
    verify = verify_body(family, disabled) if steps_plan else None
    steps = target_steps.TargetSteps(conn, job["id"], t["device_id"], len(steps_plan) + 1 + bool(verify))
    done: list[str] = []
    failed: list[str] = []
    not_tried: list[str] = []
    reachable = bool(t.get("ip"))
    if steps_plan and not reachable:
        ev.add("fail", "Cihazın IP adresi yok; cihazdaki izler kaldırılamaz.")
    shell = platforms.shell(family) or "bash"
    checked = False                      # son teyit yapıldı ve iz kalmadı
    outputs: dict[str, str] = {}

    def attempt(body: str, extra: dict, timeout: int, events=ev) -> dict:
        """Betiği çalıştırır; en az bir madde başarılmışsa kopan bağlantı RETRY_WAITS aralıklarıyla yeniden denenir."""
        for wait in (*(RETRY_WAITS if done else ()), None):
            res = stream.run(t, user, password, body=body, env={**env, **extra}, timeout=timeout, events=events, shell=shell,
                             gate_env=gate_env)
            if res["status"] != "unreachable" or wait is None:
                return res
            ev.add("info", f"Bağlantı kurulamadı ya da koptu; {wait} sn sonra yeniden denenecek.")
            ev.flush()
            time.sleep(wait)
        return res

    def check(ids: list[str]) -> dict[str, list[str]] | None:
        """Son teyit: kaldırılan maddelerden cihazda izi kalanlar; betik çalışmadıysa None."""
        res = attempt(verify, {"ANKAMON_MADDELER": " ".join(ids)}, 120, _VerifyEvents(ev))
        left, info, finished = parse_verify(res.get("full") or res["output"])
        if res["status"] != "ok" or not finished:
            return None
        for text in info:
            if text not in lines:
                lines.append(text)
        return left

    def verify_removed() -> None:
        nonlocal checked, reachable
        by_id = {i["id"]: (i, b) for i, b in steps_plan if i.get("phase") != "final" and (i.get("title") or i["id"]) in done}
        if not verify or not by_id or not reachable:
            return
        steps.step("Son teyit")
        ev.add("info", "── Son teyit: kaldırılan izler cihazda aranıyor")
        left = check(list(by_id))
        again = [k for k in left or {} if k in by_id]
        for k in again:
            item, body = by_id[k]
            ev.add("info", f"── {item.get('title') or k}: iz kaldı ({'; '.join(left[k])}), yeniden kaldırılıyor")
            attempt(body, item.get("env") or {}, int(item.get("timeout") or 120))
        if again:
            left = check(list(by_id))
        if left is None:
            lines.append("⚠ Son teyit yapılamadı; adımların kendisi başarıyla bitti.")
            ev.add("info", lines[-1])
            return
        for k, what in left.items():
            title = (by_id[k][0].get("title") if k in by_id else None) or k
            if title in done:
                done.remove(title)
            failed.append(title)
            lines.append(f"Son teyit: {title} cihazda duruyor ({'; '.join(what)}).")
            ev.add("fail", lines[-1])
        if not left:
            checked = True
            ev.add("ok", "Son teyit: kaldırılan izlerden cihazda kalan yok.")

    for phase in ("remote", "final"):
        if phase == "final":
            verify_removed()
        for item, body in (s for s in steps_plan if (s[0].get("phase") == "final") == (phase == "final")):
            title = item.get("title") or item["id"]
            if not reachable or (phase == "final" and failed and not force):
                not_tried.append(title)
                continue
            steps.step(title)
            ev.add("info", f"── {title}")
            res = attempt(body, item.get("env") or {}, int(item.get("timeout") or 120))
            outputs[item["id"]] = res.get("output") or ""
            if res["status"] == "ok":
                done.append(title)
                if item["id"] == "key":
                    refused = _key_refused(t, user, gate_env)
                    if refused is False:
                        done.remove(title)
                        failed.append(title)
                        lines.append("Son teyit: cihaz Ankamon'un anahtarını hâlâ kabul ediyor.")
                        ev.add("fail", lines[-1])
                    elif refused:
                        ev.add("ok", "Son teyit: cihaz Ankamon'un anahtarını artık kabul etmiyor.")
            else:
                failed.append(title)
                if res["status"] == "unreachable":
                    reachable = False
    if reachable and not failed and SERVICE_SCHEDULED in outputs.get("service", ""):
        ev.add("info", "── Son teyit: yönetim servisinin kapanması bekleniyor (yaklaşık bir dakika)")
        ev.flush()
        if _service_closed(t["ip"]):
            ev.add("ok", "Son teyit: yönetim servisi kapandı.")
        else:
            lines.append("⚠ Yönetim servisi beklenen sürede kapanmadı; cihazın başında denetleyin.")
            ev.add("fail", lines[-1])
    if checked:
        lines.append("Son teyit yapıldı: kaldırılan izlerden cihazda kalan yok.")
    if done:
        lines.append("Cihazda kaldırılanlar: " + ", ".join(done) + ".")
    if failed:
        lines.append("Cihazda kaldırılamayanlar: " + ", ".join(failed) + ".")
    if not_tried:
        lines.append("Cihazda denenmeyenler: " + ", ".join(not_tried) + ".")
    if steps_plan and not done and not reachable:
        lines.insert(0, "Cihaza ulaşılamadı.")
    proceed = not (failed or not_tried) or force
    if not proceed:
        text = "\n".join(lines + ["Ankamon kaydı SİLİNMEDİ: cihaz hâlâ yönetilebilir, sorun giderilip yeniden denenebilir "
                                  "(ya da «cihazdaki kaldırma tamamlanamasa da Ankamon'dan çıkar» seçeneğiyle)."])
        ev.add("fail", text)
        return {"status": "unreachable" if not reachable and not done else "failed", "rc": None, "output": text,
                "removed": False}
    steps.step("Ankamon kaydı siliniyor")
    remote = "done" if steps_plan and not (failed or not_tried) else ("partial" if done else "skipped")
    if failed or not_tried:
        lines.append("Cihazda kalanlar Ankamon'dan yönetilemez; gerekiyorsa cihazın başında elle temizlenmeli.")
    lines.append("Ankamon kaydı silindi (cihaza özel parola ve kimlik bilgileri dahil); varlık Varlıklar'da standart ağ "
                 "varlığı olarak kaldı. Ağ taraması onu yeniden istemci yapmaz; gerekirse İstemci ekle ya da Cihaz ekle ile "
                 "yeniden eklenir.")
    text = "\n".join(lines)
    ev.add("fail" if (failed or not_tried) else "ok", text)
    ev.flush()
    _remove_record(conn, job, device, sorted(wanted), remote, "ok", text)
    return {"status": "ok", "rc": 0, "output": text, "removed": True}


def run(conn, job: dict, targets: list[dict], names: dict, results: dict, families: dict, disabled, *,
        write_one, open_conn, close_conn) -> None:
    """Runner dalı (runner/__main__.py _run_job): hedefler paralel; her iş parçacığı kendi bağlantısını açar (open_conn /
    close_conn — runner'ın bağlantı yuvaları), kayıt silinmeyen hedefin sonucu write_one (executor/jobs._write_one) ile yazılır."""
    user, password = _device_access(conn)
    items = load_items(disabled)
    conn.execute("UPDATE job_targets SET status = 'queued' WHERE job_id = %s AND status = 'running'", (job["id"],))

    def work(t):
        wconn = open_conn()
        try:
            wconn.execute("UPDATE job_targets SET status = 'running', started_at = now() WHERE job_id = %s AND device_id = %s",
                          (job["id"], t["device_id"]))
            ev = stream.Events(wconn, job["id"], t["device_id"])
            try:
                result = unenroll_one(wconn, job, t, families[t["device_id"]], items, disabled, user, password, ev)
            except Exception as e:  # noqa: BLE001 — tek cihazın hatası ötekileri durdurmasın
                log.exception("istemci kaldırma #%s cihaz %s", job["id"], t["device_id"])
                ev.add("fail", f"Beklenmeyen hata: {e}")
                result = {"status": "failed", "rc": None, "output": f"Beklenmeyen hata: {e}", "removed": False}
            finally:
                ev.close()
            if not result.pop("removed"):
                write_one(wconn, job, t["device_id"], result, names.get(t["device_id"], ""))
            return result
        finally:
            close_conn(wconn)

    n = max(1, min(whoami.dynamic_concurrency(), len(targets) or 1))
    with ThreadPoolExecutor(max_workers=n) as pool:
        futures = {pool.submit(work, t): t for t in targets}
        for future in as_completed(futures):
            results[futures[future]["device_id"]] = future.result()
