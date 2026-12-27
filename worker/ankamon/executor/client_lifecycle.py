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

"""İstemci yaşam döngüsü hazır komutları — «İstemci kur» (client_install) ve «İstemci güncelle» (client_update). Kullanıcı isteği
2026-12-25: kur ve güncelle ayrı işlevler ve ayrı hazır komutlardır; kur, güncelle ve kaldır parametrik hazır komutlardır, kurulum
kodu yalnız onlardadır; Windows istemcilerininki Windows eklentisinde, ötekiler çekirdektedir. Üçüncüsü «İstemciyi kaldır»
(client_unenroll — executor/client_unenroll.py; Windows maddeleri eklentinin client-unenroll/'unda).

Bu modül komutların ORTAK kısmıdır: hedefi tanır (anahtarlı mı, ailesi ne), aileye özel uygulamayı seçip çağırır ve uygulamaların
paylaştığı yardımcıları (tek kullanımlık katılım komutu, hesap havuzu, cihaz notu, sürüm izi) verir. Aileye özel kod:
  linux   — executor/client_linux.py (çekirdek; burada kaydedilir),
  windows — ext/windows/worker/client_windows.py (eklentinin job_types.py CLIENT_LIFECYCLE'ı; runner açılışında FAMILIES'e yazılır).
Uygulama sözleşmesi: {"install": fn(conn, hedef) → sonuç, "update": fn(conn, hedef) → sonuç, "detect": fn(ip) → bool (isteğe bağlı:
işletim sistemi bilinmeyen varlıkta bu aile mi)}. hedef: Target. sonuç: {status: ok|failed|skipped, rc, output}.

Kur: yalnız henüz yönetilmeyen (anahtarsız ya da anahtarı reddedilen) cihaz; yönetilebilen cihaza dokunmaz. Güncelle: yalnız
yönetilebilen (anahtarlı) cihaz; kurulu katılım betiği sürümü katalogdakinden eskiyse ya da bilinmiyorsa güncel betik cihazda yeniden
çalıştırılır (bağlantı kopmaz), güncelse dokunulmaz. «İstemci kur & güncelle» (auto_client_enroll: eski zamanlamalar ve onaylı
cihazları otomatik istemci yapma görevi) ikisinin birleşimidir — executor/auto_client_enroll.py.

Giriş doğrulaması (kullanıcı bildirimi 2026-12-26): katılım betiğinin «bitti» bildirimi cihazı anahtarlı yazar ama Ankamon'un hesabıyla
girilebildiğini göstermez (cihazın yönetim servisi yalnız belirli hesaplara izin veriyor olabilir). Ekleme başarılı görünüyor, cihaz
«Hayır (anahtar)» kalıyor, yeniden «Ekle» de «zaten istemci» deyip bir şey yapmıyordu. Bu yüzden kurulumdan sonra anahtarla girilir;
«zaten istemci» yanıtı da ancak giriş tutuyorsa (ya da cihaza şu an ulaşılamıyorsa) verilir, reddediliyorsa istemci yeniden kurulur.

İlerleme (kullanıcı isteği 2026-12-25: pencerede dakikalarca yalnız «çalışıyor…» görünüyordu): uygulama her adımı Target.log ile
yazar; satır görevin canlı çıktısına HEMEN gider (job_events) — «Ankamon istemcisi ekle» penceresi satırında son adımı gösterir.
Gizli değerler (parola, katılım komutundaki tek kullanımlık değer) hiçbir satıra ve komut satırına yazılmaz.
"""

from __future__ import annotations

import json
import re
import socket
import subprocess
import time
from dataclasses import dataclass, field
from typing import Callable

from .. import device_admin_accounts, platforms, ssh_trust
from . import ansible_gate, components
from .ssh_key_jobs import OTHER_ANKAMON

TOKEN_CLI = "/opt/ankamon/app/bin/auto-client-enroll-token.php"
KEY_REJECTED = "Anahtar reddediliyor"   # tasks/ssh_trust_upkeep.KEY_REJECTED
# Kurulumun hemen ardından anahtarla giriş reddedildi. KEY_REJECTED'dan ayrı önek: otomatik istemci yapma görevi yalnız ona bakar;
# betik az önce çalıştı, kendiliğinden yinelemek bir şey düzeltmez (cihazdaki kısıt elle kaldırılır). Giriş tutunca
# tasks/ssh_trust_upkeep siler.
LOGIN_REFUSED = "Yönetim girişi reddediliyor"
REFUSED = (KEY_REJECTED, LOGIN_REFUSED, OTHER_ANKAMON)
VERIFY_TRIES = 2
VERIFY_GAP = 5          # sn; yeni açılan yönetim servisi ilk girişi kaçırabilir
ANSI = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")
# Aileye özel uygulamalar: {aile: [(sağlayıcı, uygulama), …]} — çekirdeğin Linux'u aşağıda, eklentilerinki runner açılışında.
FAMILIES: dict[str, list[tuple[str, dict]]] = {}
CORE = "çekirdek"


@dataclass
class Target:
    """Komutun tek hedefi: cihaz kaydı ve güven durumu (start() okur), görev parametreleri, ilerleme yazıcısı."""
    device_id: int
    name: str
    ip: str | None = None
    family: str | None = None
    auth: str | None = None
    key_error: str = ""
    pinned: bool = False
    no_keys: bool = False
    manageable: bool = False     # son 3 dakikada yönetim girişi başarılı (DevicesApi manageable)
    katilim_mark: object = None
    params: dict = field(default_factory=dict)
    say: Callable[[str], None] | None = None
    lines: list[str] = field(default_factory=list)
    installing: bool = False     # «İstemci kur» (güncelleme değil)

    @property
    def takeover(self) -> bool:
        """Başka bir Ankamon'un istemcisi devralınabilir mi (kullanıcı kararı 2026-12-27): yalnız birinin elle başlattığı kurulumda.
        Otomatik (tasks/auto_client_enroll) ve zamanlanmış kurulum ile güncelleme böyle cihaza dokunmaz."""
        return self.installing and not (self.params.get("auto") or self.params.get("scheduled"))

    @property
    def keyed(self) -> bool:
        return self.auth == "key" and not (self.key_error or "").startswith(REFUSED)

    @property
    def approved(self) -> bool:
        """Onaylı ve kimliği sabitlenmiş: parolalı SSH girişi yalnız böyle cihaza yapılır (süzgeç kimliği doğrular)."""
        return self.auth not in (None, "none") and self.pinned

    def log(self, text: str) -> None:
        """Satır sonuca girer ve canlı çıktıya hemen yazılır."""
        for line in str(text).splitlines():
            if line.strip():
                self.lines.append(line.rstrip())
                if self.say:
                    try:
                        self.say(line.rstrip())
                    except Exception:  # noqa: BLE001 — ilerleme yazılamaması kurulumu düşürmesin
                        pass

    def result(self, status: str, rc: int | None = None, extra: str = "") -> dict:
        """Uygulamanın sonucu: o ana dek yazılan satırlar (+ extra, yalnız sonuca giren uzun çıktı)."""
        if extra:
            self.lines += [x for x in extra.splitlines() if x.strip()]
        return {"status": status, "rc": rc, "output": "\n".join(self.lines)}


def load(conn, device_id: int, name: str, params: dict | None = None, say=None) -> Target | None:
    """Hedefi veritabanından okur; cihaz yoksa None."""
    row = conn.execute(
        """SELECT host(b.ip) AS ip, device_os_family(b.id) AS family, t.auth, t.key_error,
                  COALESCE(cardinality(t.host_keys) > 0 AND cardinality(t.pending_host_keys) = 0, false) AS pinned,
                  COALESCE(cardinality(t.host_keys) = 0, false) AS no_keys,
                  COALESCE(b.ssh_ok AND b.session_checked_at > now() - interval '3 minutes', false) AS manageable,
                  b.facts->'components'->'marks'->'katilim' AS katilim_mark
             FROM devices b LEFT JOIN device_ssh_trust t ON t.device_id = b.id WHERE b.id = %s""", (device_id,)).fetchone()
    if not row:
        return None
    return Target(device_id=device_id, name=name or row["ip"] or f"#{device_id}", ip=row["ip"], family=row["family"],
                  auth=row["auth"], key_error=row["key_error"] or "", pinned=bool(row["pinned"]), no_keys=bool(row["no_keys"]),
                  manageable=bool(row["manageable"]), katilim_mark=row["katilim_mark"], params=dict(params or {}), say=say)


# --- Aileye özel uygulamanın seçimi ----------------------------------------------------------------------------------------

def register(family: str, provider: str, impl: dict) -> None:
    FAMILIES.setdefault(family, []).append((provider, impl))


def implementation(conn, family: str | None) -> dict | None:
    """Bu ailenin etkin uygulaması (çekirdeğinki ya da açık eklentininki); yoksa None."""
    entries = FAMILIES.get(family or "", [])
    off = platforms.disabled_extensions(conn) if any(p != CORE for p, _ in entries) else frozenset()
    return next((impl for provider, impl in entries if provider == CORE or provider not in off), None)


def detect_family(conn, ip: str) -> str | None:
    """İşletim sistemi bilinmeyen varlık: yoklaması olan uygulamalardan hangisinin ailesi (hesap gerekmez)."""
    for family in FAMILIES:
        impl = implementation(conn, family)
        if impl and impl.get("detect"):
            try:
                if impl["detect"](ip):
                    return family
            except Exception:  # noqa: BLE001
                continue
    return None


def missing_message(family: str | None) -> str:
    if family == "windows":
        return "Bu Ankamon'da Windows bilgisayarlara istemci kuran eklenti (Windows eklentisi) yüklü değil ya da etkin değil."
    if family:
        return f"Bu işletim sistemi ({platforms.label(family)}) için uzaktan istemci kurulumu yok."
    return ("İşletim sistemi belirlenemedi (Windows ya da Linux olarak tanınmadı) ve uzaktan yönetim servisi kapalı: uzaktan "
            "kurulamaz.")


# --- Giriş doğrulaması ------------------------------------------------------------------------------------------------------

def key_login(conn, t: Target) -> tuple[str, str]:
    """Ankamon'un anahtarıyla cihaza şu an girilebiliyor mu (parola gönderilmez). Döner: ("ok" | "denied" | "unknown", ileti);
    unknown: ulaşılamadı, zaman aşımı… — karar verilmez. Komut cmd.exe, PowerShell ve sh'de aynıdır."""
    ssh_trust.sync(conn)
    user = ssh_trust.admin_access(conn, None)[0]
    res = ansible_gate.run_one({"id": t.device_id, "ip": t.ip}, user, ssh_trust.NO_PASSWORD, command="echo ankamon", timeout=30,
                               connect_timeout=8, extra_env={})
    if res["rc"] == 0:
        return "ok", ""
    text = (res.get("stderr") or "") + "\n" + (res.get("output") or "")
    return ("denied" if res["rc"] == 5 or "Permission denied" in text else "unknown"), short(res)


def _refuse(conn, t: Target, text: str) -> None:
    """Giriş reddini güven kaydına yazar: cihaz anahtarlı sayılmaz (keyed, keyed_at), neden Cihaz güveni'nde görünür. Bildirim cihazı
    bu adresteki başka bir kayıtla birleştirmiş olabilir: o kayıt da işaretlenir."""
    conn.execute(
        """UPDATE device_ssh_trust t SET key_error = %s, key_tried_at = now() FROM devices b
            WHERE b.id = t.device_id AND t.auth = 'key' AND (b.id = %s OR b.ip = %s::inet)""",
        (f"{LOGIN_REFUSED}: {text}"[:300], t.device_id, t.ip))


def _verified(conn, t: Target, res: dict) -> dict:
    """Kurulum başarılı bittiyse Ankamon'un anahtarıyla girer; cihaz reddediyorsa kurulum başarısız sayılır ve nedeni yazılır.
    Yalnız kesin ret (denied) sonucu değiştirir: ulaşılamama geçici olabilir, oturum yoklaması zaten sürer."""
    if res.get("status") != "ok":
        return res
    for attempt in range(VERIFY_TRIES):
        if attempt:
            time.sleep(VERIFY_GAP)
        state, _ = key_login(conn, t)
        if state == "ok":
            return res
        if state == "unknown":
            break
    if state == "unknown":
        text = "Yönetim girişi şu an sınanamadı; cihaz yanıt verince Varlıklar'daki «Yönetilebilir» kendiliğinden güncellenir."
        t.log(text)
        return {**res, "output": f"{res.get('output') or ''}\n{text}".strip()}
    text = ("Betik cihazda tamamlandı ama cihaz Ankamon'un hesabıyla yönetim girişini reddediyor. Cihazın yönetim servisi ayarında "
            "(sshd_config) yalnız belirli hesaplara izin veren bir satır (AllowUsers, AllowGroups, DenyUsers, DenyGroups) olabilir: "
            "Ankamon'un hesabı da eklenmeli ya da satır kaldırılmalı.")
    _refuse(conn, t, "cihaz Ankamon'un hesabını ya da anahtarını kabul etmiyor; yönetim servisi ayarında hesap kısıtlaması olabilir.")
    note(conn, t.device_id, text)
    t.log(text)
    return {**res, "status": "failed", "rc": 1, "output": f"{res.get('output') or ''}\n{text}".strip()}


def _family_of(conn, t: Target) -> str | None:
    if t.family:
        return t.family
    return detect_family(conn, t.ip) or ("linux" if port_open(t.ip, 22) else None)


# --- Komutlar ----------------------------------------------------------------------------------------------------------------

def install(conn, target: dict, params: dict | None = None, say=None) -> dict:
    """«İstemci kur»: yönetilmeyen cihaza istemciyi kurar; yönetilebilen cihaza dokunmaz. Anahtarlı kayıtlı ama son yoklamada
    girilemeyen cihaz önce sınanır: girişi reddediyorsa yönetilmiyor demektir, istemci yeniden kurulur."""
    t = load(conn, target["device_id"], target.get("name") or "", params, say)
    if t is None or not t.ip:
        return {"status": "skipped", "rc": None, "output": "Atlandı: cihazın IP adresi bilinmiyor."}
    if t.keyed and not t.manageable:
        state, text = key_login(conn, t)
        if state == "denied":
            t.log("Cihaz Ankamon istemcisi olarak kayıtlı ama Ankamon'un anahtarını kabul etmiyor; istemci yeniden kuruluyor…")
            t.key_error = f"{LOGIN_REFUSED}: anahtar kabul edilmiyor."
            _refuse(conn, t, "anahtar kabul edilmiyor.")
        elif state == "unknown":
            return {"status": "ok", "rc": 0, "output": "Cihaz zaten Ankamon istemcisi, ama şu an bağlanılıp sınanamadı: " + text}
    if t.keyed:
        return {"status": "ok", "rc": 0, "output": "Cihaz zaten Ankamon istemcisi (yönetilebilir); kurulacak bir şey yok. Kurulumu "
                "güncellemek için «İstemci güncelle» hazır komutunu kullanın."}
    family = _family_of(conn, t)
    impl = implementation(conn, family)
    if not impl or not impl.get("install"):
        return {"status": "failed", "rc": None, "output": missing_message(family)}
    t.family = family
    t.installing = True
    return _verified(conn, t, impl["install"](conn, t))


def update(conn, target: dict, params: dict | None = None, say=None) -> dict:
    """«İstemci güncelle»: yönetilebilen cihazdaki istemciyi güncel katılım betiğiyle yeniden kurar; güncelse dokunmaz."""
    t = load(conn, target["device_id"], target.get("name") or "", params, say)
    if t is None or not t.ip:
        return {"status": "skipped", "rc": None, "output": "Atlandı: cihazın IP adresi bilinmiyor."}
    if not t.keyed:
        return {"status": "skipped", "rc": None, "output": "Atlandı: cihaz henüz Ankamon istemcisi değil (yönetilemiyor). Önce "
                "«İstemci kur» hazır komutuyla istemciyi kurun."}
    family = t.family if t.family in FAMILIES else "linux"
    latest = latest_enroll_version(family)
    installed = mark_version(t.katilim_mark)
    if installed is not None and latest and installed >= latest and (t.manageable or key_login(conn, t)[0] != "denied"):
        return {"status": "ok", "rc": 0,
                "output": f"İstemci zaten en güncel ekleme betiğiyle kurulu (sürüm {installed}); işlem yapılmadı."}
    impl = implementation(conn, family)
    if not impl or not impl.get("update"):
        return {"status": "failed", "rc": None, "output": missing_message(family)}
    t.family = family
    return impl["update"](conn, t)


# --- Uygulamaların ortak yardımcıları ------------------------------------------------------------------------------------------

def server_addr(ip: str) -> str:
    """Cihazın Ankamon'a ulaşacağı adres: o cihaza giden yolun kaynak adresi (paket gönderilmez)."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.connect((ip, 9))
        return s.getsockname()[0]


def token(ip: str, server: str, takeover: bool = False) -> dict:
    """Tek kullanımlık, otomatik onaylı, cihazın adresine bağlı katılım komutu (elle katılımdaki «İstemci ekle» komutuyla aynı
    kaynak: Api\\EnrollApi::autoClientToken). İş bitince revoke ile iptal edilir."""
    r = subprocess.run(["php", TOKEN_CLI, ip, server, *(["devral"] if takeover else [])], capture_output=True, text=True, timeout=60, stdin=subprocess.DEVNULL)
    if r.returncode != 0:
        raise RuntimeError("Katılım komutu üretilemedi: " + (r.stderr.strip() or r.stdout.strip())[:300])
    return json.loads(r.stdout)


def revoke(conn, code: str) -> None:
    conn.execute("UPDATE device_enroll_tokens SET revoked = true WHERE code = %s", (code,))


def short(res: dict) -> str:
    text = ANSI.sub("", (res.get("stderr") or res.get("output") or res.get("stdout") or "")).strip()
    return text.splitlines()[-1][:200] if text else "yanıt yok"


def note(conn, device_id: int, text: str, ok: bool = False) -> None:
    """Cihaz güveni satırındaki son kurulum notu (Cihaz güveni penceresi gösterir); başarıda deneme sayacı sıfırlanır."""
    conn.execute(
        "UPDATE device_ssh_trust SET auto_enroll_note = %s, auto_enroll_tries = CASE WHEN %s THEN 0 ELSE auto_enroll_tries END "
        "WHERE device_id = %s", (text[:500], ok, device_id))


def keyed(conn, device_id: int) -> bool:
    row = conn.execute("SELECT auth, key_error FROM device_ssh_trust WHERE device_id = %s", (device_id,)).fetchone()
    return bool(row) and row["auth"] == "key" and not (row["key_error"] or "").startswith(REFUSED)


def keyed_at(conn, device_id: int, ip: str) -> bool:
    """Kurulum sonrası: cihaz (ya da bildirimiyle birleştiği, bu adresteki kayıt — claim_asset_device) anahtara geçti mi."""
    if keyed(conn, device_id):
        return True
    rows = conn.execute("SELECT b.id FROM devices b JOIN device_ssh_trust t ON t.device_id = b.id "
                        "WHERE b.ip = %s::inet AND t.auth = 'key'", (ip,)).fetchall()
    return any(keyed(conn, r["id"]) for r in rows)


def reported_at(conn, device_id: int, ip: str, since) -> bool:
    """Katılım betiği bu kurulumda cihazı Ankamon'a bildirdi mi (istek, kurulum başladıktan sonra bu adresten ya da bu cihaza)."""
    return conn.execute(
        """SELECT 1 FROM device_enroll_requests WHERE updated_at >= %s AND (ip = %s::inet OR device_id = %s) LIMIT 1""",
        (since, ip, device_id)).fetchone() is not None


def own_account(conn, device_id: int, default_user: str) -> tuple[str, str] | None:
    """Cihaza özel hesap (Cihaz güveni ▸ Cihaza özel parola; kullanıcı isteği 2026-12-22); varsa hesap havuzu bu cihazda
    kullanılmaz."""
    has = conn.execute("SELECT 1 FROM device_ssh_trust WHERE device_id = %s AND (login_secret IS NOT NULL OR root_secret IS NOT NULL)",
                       (device_id,)).fetchone()
    password = ssh_trust.root_password(conn, device_id) if has else None
    return (ssh_trust.login_user(conn, device_id) or default_user, password) if password else None


def accounts(conn, t: Target, default_user: str) -> list[tuple[str, str]]:
    """Denenecek (kullanıcı, parola) çiftleri: görevde bir kereliğine verilen hesap (account/new — Core\\ClientInstallAccount),
    yoksa cihaza özel hesap, yoksa Ayarlar ▸ Cihaz erişimi'ndeki bu ailenin hesapları (liste sırasıyla)."""
    if t.params.get("new"):
        return [((t.params.get("account") or default_user), t.params["new"])]
    pool = device_admin_accounts.for_family(conn, t.family, "ssh")
    own = own_account(conn, t.device_id, pool[0][0] if pool else default_user)
    return [own] if own else pool


def no_account(family: str | None) -> str:
    label = {"windows": "Windows", "macos": "macOS"}.get(family or "", "Linux")
    return (f"Cihaz erişiminde parolası girilmiş bir {label} yönetici hesabı yok: Ayarlar ▸ Cihaz erişimi'nde {label} için "
            "yönetici hesabı tanımlayın" + (" (Administrator ya da yetkili bir kullanıcı) veya komutu pencereden çalıştırıp hesabı "
                                           "orada girin." if family == "windows" else "."))


def port_open(ip: str | None, port: int, timeout: float = 4) -> bool:
    if not ip:
        return False
    try:
        with socket.create_connection((ip, port), timeout=timeout):
            return True
    except OSError:
        return False


def pin_now(conn, device_id: int, ip: str) -> bool:
    """Onaylı ama kimliği henüz sabitlenmemiş cihazın SSH kimliğini HEMEN kaydeder (tasks/ssh_trust_upkeep._pin ile aynı ilk
    görüşte güven kuralı; «Ankamon istemcisi ekle» ▸ Seçili cihazlar hedefi yeni onayladığında bakım turunu beklemesin —
    kullanıcı isteği 2026-12-24). Kimlik alınamadıysa (SSH kapalı) False."""
    keys = ssh_trust.keyscan(ip)
    conn.execute(
        """UPDATE device_ssh_trust SET scanned_at = now(), host_keys = %s,
                  host_keys_at = CASE WHEN cardinality(%s::text[]) > 0 THEN now() END
            WHERE device_id = %s AND cardinality(host_keys) = 0""", (keys, keys, device_id))
    return bool(keys)


def latest_enroll_version(family: str) -> int:
    """Katalogdaki (platforms/ + etkin eklenti client-components.json) bu ailenin katılım betiği sürümü; okunamazsa 0."""
    try:
        for c in components.catalog():
            if c.get("id") == "katilim" and c.get("platform") == family:
                return int(c.get("version") or 0)
    except Exception:  # noqa: BLE001
        pass
    return 0


def mark_version(mark) -> int | None:
    """devices.facts->components->marks->katilim (jsonb → dict) içindeki kurulu sürüm; yoksa None."""
    if isinstance(mark, dict):
        v = mark.get("version")
        if isinstance(v, int):
            return v
        if isinstance(v, str) and v.isdigit():
            return int(v)
    return None


def manual_hint() -> str:
    """Uzaktan kurulamayan cihaz için son çare (kullanıcı isteği 2026-12-25; «Ankamon istemcisi ekle» penceresi sunucunun o anki
    adresiyle ayrıca hatırlatır)."""
    return ("Uzaktan kurulamadıysa cihazın başına gidip bir web tarayıcısıyla Ankamon'u açın ve «İstemci ekle» düğmesindeki "
            "talimatları uygulayın.")


def _register_core() -> None:
    """Çekirdeğin Linux uygulaması. client_linux bu modülü içe aktarır: hangisi önce yüklenirse yüklensin döngü kırılsın diye
    işlev çağrı anında çözülür."""
    def lazy(name: str):
        def call(conn, t: Target) -> dict:
            from . import client_linux
            return getattr(client_linux, name)(conn, t)
        return call
    register("linux", CORE, {"install": lazy("install"), "update": lazy("update")})


_register_core()
