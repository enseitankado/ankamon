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

"""Onaylı cihazı otomatik istemci yapma — runner işi «auto_client_enroll» (kullanıcı isteği 2026-12-21; adayları
tasks/auto_client_enroll.py seçer).

Cihaz başına:
  1. Cihazın ailesine (Linux / Windows) uyan «uzaktan yönetim» hesapları (Ayarlar ▸ Cihaz erişimi ▸ Cihaz yönetici hesapları,
     device_admin_accounts.for_family) listedeki sırayla denenir. Bağlantı SSH güveni süzgecinden geçer: cihaz onaylı ve
     kimliği sabitlenmiş olmalıdır (ANKAMON_SSHPASS_DIRECT: süzgeç cihaza özel kullanıcı/parola dosyası yerine denenen hesabı
     kullanır, kimlik sabitlemesi sürer). Parola yalnız onaylı, kimliği kanıtlanan cihaza gider.
  2. Giren hesapla katılım betiği o bilgisayarda çalıştırılır. Komut, elle katılımdaki «Ankamon istemcisi ekle» komutuyla aynı
     kaynaktan (Api\\EnrollApi::autoClientToken, bin/auto-client-enroll-token.php) üretilir: tek kullanımlık, otomatik onaylı,
     cihazın adresine bağlı; iş bitince iptal edilir.
       Linux   — SSH oturumunda; hesap yönetici (uid 0) değilse sudo ile (parola stdin'den, sudo -v; NOPASSWD'de de doğru).
       Windows — betik yönetim servisini (sshd) kurup yeniden başlatabilir, oturum kopabilir: komut SYSTEM adına tek seferlik
                 zamanlanmış görevle (oturumdan bağımsız) başlatılır, çıktısı %ProgramData%\\Ankamon\\oto-katilim\\cikti.txt.
  3. Betik cihazı bildirir (EnrollApi::done → SshTrustApi::approveRequest): cihaz anahtara geçer. Başarı veritabanından
     (device_ssh_trust.auth = 'key') doğrulanır; Windows'ta bildirim beklenir.
Yönetim servisi olmayan bilgisayar (kullanıcı isteği 2026-12-24: «İstemci kur & güncelle» Windows'ları atlamasın, varlıklar
grid'indeki her varlıkta çalışsın): onaysız/kimliksiz cihaza SSH ile girilmez. Bu ailenin eklenti kurucusu varsa (job_types.py
CLIENT_INSTALLERS → REMOTE_INSTALLERS; Windows eklentisi: SMB/WinRM/WMI) istemci yönetici hesabıyla oradan kurulur; işletim sistemi
bilinmiyorsa kurucuların detect'i sorulur. Yalnız kullanıcının başlattığı iş/zamanlama buraya gelir (arka plan görevi
tasks/auto_client_enroll yalnız onaylı cihazı seçer).
Güncellemede (anahtarlı cihaz) yönetici parolası gerekmez: Ankamon'un anahtarıyla girilir, olmazsa hesaplar denenir.
Gizli değerler (parola, komuttaki tek kullanımlık değer) komut satırına yazılmaz: uzak komutun standart girdisinden gider.
"""

from __future__ import annotations

import base64
import json
import re
import shlex
import socket
import subprocess
import time

from .. import activity, device_admin_accounts, platforms, ssh_trust
from . import ansible_gate, components

TOKEN_CLI = "/opt/ankamon/app/bin/auto-client-enroll-token.php"
# Katılım betiği paket kurabilir (Linux: OpenSSH/ethtool; Windows: OpenSSH sunucusu): yavaş ağda dakikalar sürer.
TIMEOUT = {"linux": 900, "windows": 1500}
_DIRECT = {"ANKAMON_SSHPASS_DIRECT": "1"}
# Eklentilerin uzaktan kurucuları: {aile: [(eklenti adı, {"install": fn, "detect": fn}), …]} — runner/__main__._load_ext_job_types.
REMOTE_INSTALLERS: dict[str, list[tuple[str, dict]]] = {}
_KEY_REJECTED = "Anahtar reddediliyor"   # tasks/ssh_trust_upkeep.KEY_REJECTED
_ANSI = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")

# Linux: stdin'in 1. satırı hesabın parolası, kalanı katılım komutu. Hesap root değilse sudo -v parolayı doğrular (önbelleğe
# alır; NOPASSWD'de sormaz), komut sudo -n ile yönetici olarak çalışır — parola hiçbir durumda kabuğa komut olarak gitmez.
_LINUX_RUN = ("IFS= read -r p; c=$(cat); if [ \"$(id -u)\" -eq 0 ]; then printf '%s\\n' \"$c\" | sh; "
              "else printf '%s\\n' \"$p\" | sudo -S -p '' -v 2>/dev/null; printf '%s\\n' \"$c\" | sudo -n sh; fi")

# Windows: komut satırında önyükleyici; betik stdin'den base64 (open_url_windows ile aynı yol).
_WIN_BOOT = "$s = $input | Out-String; iex ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($s)))"
# Zamanlanmış görev SYSTEM adına; katil.cmd (tek kullanımlık değeri içerir) yalnız SYSTEM ve Yöneticiler okuyabilir, bitince
# kendini ve görevi siler. Katılım komutu cmd.exe'de çalışacak biçimde üretilir (WindowsEnroll::command — $ ve % içermez). Görev
# Schedule.Service COM arabirimiyle kaydedilir: ScheduledTasks komutları Windows 7 / Server 2008 R2'de yoktur.
_WIN_START = r"""
$ErrorActionPreference = 'Stop'
$k = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__KOMUT__'))
$n = 'AnkamonOtoKatilim'
$d = Join-Path $env:ProgramData 'Ankamon\oto-katilim'
New-Item -ItemType Directory -Force -Path $d | Out-Null
& icacls.exe $d /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
$f = Join-Path $d 'katil.cmd'
$o = Join-Path $d 'cikti.txt'
$t = "@echo off`r`nset ANKAMON_UZAKTAN=1`r`nset ANKAMON_KATILIM_AYRINTI=1`r`n$k > `"$o`" 2>&1`r`nschtasks /Delete /TN $n /F >nul 2>&1`r`n(goto) 2>nul & del `"%~f0`"`r`n"
[IO.File]::WriteAllText($f, $t, [Text.Encoding]::ASCII)
$z = New-Object -ComObject Schedule.Service
$z.Connect()
$g = $z.NewTask(0)
$g.Principal.UserId = 'S-1-5-18'
$g.Principal.LogonType = 5
$g.Principal.RunLevel = 1
$g.Settings.DisallowStartIfOnBatteries = $false
$g.Settings.StopIfGoingOnBatteries = $false
$g.Settings.ExecutionTimeLimit = 'PT40M'
$a = $g.Actions.Create(0)
$a.Path = 'cmd.exe'
$a.Arguments = "/c `"$f`""
$r = $z.GetFolder('\').RegisterTaskDefinition($n, $g, 6, $null, $null, 5)
$null = $r.Run($null)
'@basladi'
"""
_WIN_TAIL = ("Get-Content -ErrorAction SilentlyContinue (Join-Path $env:ProgramData 'Ankamon\\oto-katilim\\cikti.txt') | "
             "Select-Object -Last 12")


def _server_addr(ip: str) -> str:
    """Cihazın Ankamon'a ulaşacağı adres: o cihaza giden yolun kaynak adresi (paket gönderilmez)."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.connect((ip, 9))
        return s.getsockname()[0]


def _token(ip: str, server: str) -> dict:
    r = subprocess.run(["php", TOKEN_CLI, ip, server], capture_output=True, text=True, timeout=60, stdin=subprocess.DEVNULL)
    if r.returncode != 0:
        raise RuntimeError("Katılım komutu üretilemedi: " + (r.stderr.strip() or r.stdout.strip())[:300])
    return json.loads(r.stdout)


def _revoke(conn, code: str) -> None:
    conn.execute("UPDATE device_enroll_tokens SET revoked = true WHERE code = %s", (code,))


def _short(res: dict) -> str:
    text = _ANSI.sub("", (res.get("stderr") or res.get("output") or res.get("stdout") or "")).strip()
    return text.splitlines()[-1][:200] if text else "yanıt yok"


def _note(conn, device_id: int, note: str, ok: bool = False) -> None:
    conn.execute(
        "UPDATE device_ssh_trust SET auto_enroll_note = %s, auto_enroll_tries = CASE WHEN %s THEN 0 ELSE auto_enroll_tries END "
        "WHERE device_id = %s", (note[:500], ok, device_id))


def _probe(device: dict, family: str, user: str, password: str, env: dict) -> tuple[dict, bool]:
    """Bu hesapla girilebiliyor mu ve hesap yönetici mi (Windows: Yöneticiler grubu S-1-5-32-544 oturumun belirtecinde; Linux:
    uid 0). Döner: (kapı sonucu, yönetici mi)."""
    res = ansible_gate.run_one(device, user, password, command="whoami /groups" if family == "windows" else "id -u",
                               timeout=30, connect_timeout=8, extra_env=env)
    out = (res.get("stdout") or "").strip()
    return res, res["rc"] == 0 and ("S-1-5-32-544" in out if family == "windows" else out.splitlines()[-1:] == ["0"])


def _login(device: dict, family: str, accounts: list[tuple[str, str]], lines: list[str]) -> tuple[str, str, bool] | None:
    """Hesapları sırayla dener. Döner: (kullanıcı, parola, yönetici mi) ya da None. Cihaza hiç ulaşılamıyorsa erken biter."""
    for user, password in accounts:
        res, admin = _probe(device, family, user, password, _DIRECT)
        if res["rc"] == 0:
            lines.append(f"«{user}» hesabıyla girildi.")
            return user, password, admin
        text = (res.get("stderr") or "") + (res.get("output") or "")
        if res["rc"] == 5 or "Permission denied" in text or "denied" in text.lower():
            lines.append(f"«{user}» hesabı kabul edilmedi.")
            continue
        lines.append(f"«{user}» ile bağlanılamadı: {_short(res)}")
        if res["status"] in ("unreachable", "timeout"):
            return None   # cihaz yanıt vermiyor: öteki hesaplar da denenmez (bir sonraki turda yeniden)
    return None


def _pin_now(conn, device_id: int, ip: str) -> bool:
    """Onaylı ama kimliği henüz sabitlenmemiş cihazın SSH kimliğini HEMEN kaydeder (tasks/ssh_trust_upkeep._pin ile aynı ilk
    görüşte güven kuralı; «Ankamon istemcisi ekle» ▸ Seçili cihazlar hedefi yeni onayladığında bakım turunu beklemesin —
    kullanıcı isteği 2026-12-24). Kimlik alınamadıysa (SSH kapalı) False."""
    keys = ssh_trust.keyscan(ip)
    conn.execute(
        """UPDATE device_ssh_trust SET scanned_at = now(), host_keys = %s,
                  host_keys_at = CASE WHEN cardinality(%s::text[]) > 0 THEN now() END
            WHERE device_id = %s AND cardinality(host_keys) = 0""", (keys, keys, device_id))
    return bool(keys)


def _keyed(conn, device_id: int) -> bool:
    row = conn.execute("SELECT auth, key_error FROM device_ssh_trust WHERE device_id = %s", (device_id,)).fetchone()
    return bool(row) and row["auth"] == "key" and not (row["key_error"] or "").startswith(_KEY_REJECTED)


def _keyed_at(conn, device_id: int, ip: str) -> bool:
    """Kurulum sonrası: cihaz (ya da bildirimiyle birleştiği, bu adresteki kayıt — claim_asset_device) anahtara geçti mi."""
    if _keyed(conn, device_id):
        return True
    rows = conn.execute("SELECT b.id FROM devices b JOIN device_ssh_trust t ON t.device_id = b.id "
                        "WHERE b.ip = %s::inet AND t.auth = 'key'", (ip,)).fetchall()
    return any(_keyed(conn, r["id"]) for r in rows)


def _own_account(conn, device_id: int, default_user: str) -> tuple[str, str] | None:
    """Cihaza özel hesap (Cihaz güveni ▸ Cihaza özel parola; kullanıcı isteği 2026-12-22); varsa hesaplar havuzu bu cihazda
    kullanılmaz."""
    has = conn.execute("SELECT 1 FROM device_ssh_trust WHERE device_id = %s AND (login_secret IS NOT NULL OR root_secret IS NOT NULL)",
                       (device_id,)).fetchone()
    password = ssh_trust.root_password(conn, device_id) if has else None
    return (ssh_trust.login_user(conn, device_id) or default_user, password) if password else None


def _accounts(conn, device_id: int, family: str, params: dict | None = None) -> list[tuple[str, str]]:
    """Denenecek (kullanıcı, parola) çiftleri: görevde bir kereliğine verilen (yalnız Windows; kullanıcı isteği 2026-12-24), yoksa
    cihaza özel, yoksa Ayarlar ▸ Cihaz erişimi'ndeki bu ailenin hesapları."""
    if family == "windows" and (params or {}).get("new"):
        return [((params.get("account") or "Administrator"), params["new"])]
    pool = device_admin_accounts.for_family(conn, family, "ssh")
    own = _own_account(conn, device_id, pool[0][0] if pool else ("Administrator" if family == "windows" else "root"))
    return [own] if own else pool


def _no_account(family: str) -> str:
    if family == "windows":
        return ("Cihaz erişiminde parolası girilmiş bir Windows hesabı yok: Ayarlar ▸ Cihaz erişimi'nde Windows için yönetici hesabı "
                "(Administrator ya da yetkili bir kullanıcı) tanımlayın veya komutu pencereden çalıştırıp hesabı orada girin.")
    return "Uygun cihaz yönetici hesabı yok: Ayarlar ▸ Cihaz erişimi'nde Linux için parolalı bir uzaktan yönetim hesabı tanımlayın."


def _installer(conn, family: str | None) -> dict | None:
    """Bu ailenin etkin eklentisindeki uzaktan kurucu."""
    entries = REMOTE_INSTALLERS.get(family or "", [])
    off = platforms.disabled_extensions(conn) if entries else frozenset()
    return next((x for ext, x in entries if ext not in off), None)


def _detect_family(conn, ip: str) -> str | None:
    """İşletim sistemi bilinmeyen varlık: kurucusu olan ailelerden hangisi (kurucunun kendi yoklaması)."""
    for family in REMOTE_INSTALLERS:
        entry = _installer(conn, family)
        if entry and entry.get("detect") and entry["detect"](ip):
            return family
    return None


def _ssh_open(ip: str) -> bool:
    try:
        with socket.create_connection((ip, 22), timeout=4):
            return True
    except OSError:
        return False


def install_remote(conn, target: dict, family: str, params: dict | None = None) -> dict:
    """İstemciyi eklentinin kurucusuyla (yönetim servisi olmadan) kurar: hesaplar, kayıt notu ve etkinlik burada, kanal
    eklentide. Anahtarlı cihaza dokunmaz."""
    device_id = target["device_id"]
    row = conn.execute("SELECT host(ip) AS ip FROM devices WHERE id = %s", (device_id,)).fetchone()
    if not row or not row["ip"]:
        return {"status": "skipped", "rc": None, "output": "Atlandı: cihazın IP adresi yok."}
    if _keyed(conn, device_id):
        return {"status": "ok", "rc": 0, "output": "Cihaz zaten yönetilebilir (anahtarlı); işlem yapılmadı."}
    entry = _installer(conn, family)
    if not entry:
        note = "Bu Ankamon'da Windows bilgisayarları ekleyen eklenti yüklü değil ya da etkin değil."
        return {"status": "failed", "rc": None, "output": note}
    accounts = _accounts(conn, device_id, family, params)
    if not accounts:
        _note(conn, device_id, _no_account(family))
        return {"status": "failed", "rc": None, "output": _no_account(family)}
    res = entry["install"](conn, device_id, row["ip"], accounts, (params or {}).get("method") or "auto")
    ok = res["status"] == "ok"
    _note(conn, device_id, "" if ok else (res.get("output") or "").strip().splitlines()[-1], ok=ok)
    if ok:
        activity.record(conn, f"İstemci uzaktan kuruldu («{res.get('user')}» hesabıyla): {target.get('name') or row['ip']}")
    return {k: res.get(k) for k in ("status", "rc", "output")}


def _latest_enroll_version(family: str) -> int:
    """Katalogdaki (platforms/ + etkin eklenti client-components.json) bu ailenin katılım betiği sürümü; okunamazsa 0."""
    try:
        for c in components.catalog():
            if c.get("id") == "katilim" and c.get("platform") == family:
                return int(c.get("version") or 0)
    except Exception:  # noqa: BLE001
        pass
    return 0


def _mark_version(mark) -> int | None:
    """devices.facts->components->marks->katilim (jsonb → dict) içindeki kurulu sürüm; yoksa None."""
    if isinstance(mark, dict):
        v = mark.get("version")
        if isinstance(v, int):
            return v
        if isinstance(v, str) and v.isdigit():
            return int(v)
    return None


def _installed_on_device(device: dict, user: str, password: str, family: str, env: dict) -> int | None:
    """Cihazdaki katılım izinin sürümünü uzaktan okur (güncelleme sonrası doğrulama için). Okunamazsa None."""
    if family == "windows":
        cmd = platforms.powershell_command(
            "$v=(Get-ItemProperty -LiteralPath 'HKLM:\\SOFTWARE\\Ankamon\\Bilesenler' -Name katilim "
            "-ErrorAction SilentlyContinue).katilim; if ($v) { ($v -split '\\|')[0] }")
    else:
        cmd = "head -n1 /var/lib/ankamon/bilesenler/katilim 2>/dev/null | cut -d'|' -f1"
    res = ansible_gate.run_one(device, user, password, command=cmd, timeout=30, connect_timeout=8, extra_env=env)
    if res.get("rc") != 0:
        return None
    for line in reversed(_ANSI.sub("", (res.get("stdout") or "")).strip().splitlines()):
        if line.strip().isdigit():
            return int(line.strip())
    return None


def _run_windows(conn, device: dict, user: str, password: str, command: str, env: dict, done_check=None) -> dict:
    """Görevi başlatır, bitmesini bekler. İlk kurulumda cihazın anahtara geçmesini bekler (betik bitince Ankamon'a kendisi
    bildirir); güncellemede cihaz zaten anahtarlı olduğundan done_check (cihazdaki sürüm izi güncellendi mi) ile beklenir."""
    script = "\n".join(x.strip() for x in _WIN_START.strip().splitlines()).replace(
        "__KOMUT__", base64.b64encode(command.encode("utf-8")).decode("ascii"))
    res = ansible_gate.run_one(device, user, password, command=platforms.powershell_command(_WIN_BOOT),
                               stdin=base64.b64encode(script.encode("utf-8")).decode("ascii") + "\n", timeout=90,
                               connect_timeout=10, extra_env=env)
    if "@basladi" not in (res.get("stdout") or ""):
        return res if res["rc"] not in (0, None) else {**res, "status": "failed", "rc": 1}
    check = done_check or (lambda: _keyed(conn, device["id"]))
    deadline = time.monotonic() + TIMEOUT["windows"]
    while time.monotonic() < deadline:
        time.sleep(15)
        if check():
            return {"status": "ok", "rc": 0, "stdout": "Betik tamamlandı; cihaz Ankamon'a bildirildi.", "stderr": "", "output": ""}
    # Süre doldu: betiğin çıktısının sonu (cihaz anahtara geçmediyse parolayla; geçtiyse süzgeç anahtarla bağlanır).
    tail = ansible_gate.run_one(device, user, password, command=platforms.powershell_command(_WIN_TAIL), timeout=40,
                                connect_timeout=8, extra_env=env)
    return {"status": "failed", "rc": 1, "stdout": tail.get("stdout") or "",
            "stderr": f"Betik {TIMEOUT['windows'] // 60} dakikada tamamlanmadı.", "output": ""}


def work(conn, target: dict, update: bool = False, params: dict | None = None) -> dict:
    """update=False (otomatik istemci yapma): yalnız yönetilemeyen (anahtarsız) cihazı istemci yapar; anahtarlı cihaza
    dokunmaz. update=True («İstemci kur & güncelle» hazır komutu/zamanlaması): anahtarlı ama kurulu katılım betiği sürümü
    katalogdakinden eskiyse (ya da bilinmiyorsa) istemci ekleme betiğini cihazda YENİDEN çalıştırır (bağlantı kopmaz);
    kurulu sürüm güncelse hiçbir şey yapmadan çıkar. params: görevin parametreleri (account/new — bkz. _accounts)."""
    device_id = target["device_id"]
    row = conn.execute(
        """SELECT host(b.ip) AS ip, device_os_family(b.id) AS family, t.auth, t.key_error,
                  COALESCE(cardinality(t.host_keys) > 0 AND cardinality(t.pending_host_keys) = 0, false) AS pinned,
                  COALESCE(cardinality(t.host_keys) = 0, false) AS no_keys,
                  b.facts->'components'->'marks'->'katilim' AS katilim_mark
             FROM devices b LEFT JOIN device_ssh_trust t ON t.device_id = b.id WHERE b.id = %s""", (device_id,)).fetchone()
    if not row or not row["ip"]:
        return {"status": "skipped", "rc": None, "output": "Atlandı: cihazın IP adresi bilinmiyor."}
    family = row["family"]
    # Kimliği hiç kaydedilmemiş onaylı cihaz (yeni onaylandı): şimdi kaydet. Kimliği DEĞİŞMİŞ cihaz (pending_host_keys) burada
    # kabul edilmez — o, yöneticinin Cihaz güveni'ndeki ayrı onayıdır.
    fresh = row["auth"] not in (None, "none") and bool(row.get("no_keys"))
    if fresh and _pin_now(conn, device_id, row["ip"]):
        row, fresh = {**row, "pinned": True}, False
    approved = row["auth"] not in (None, "none") and row["pinned"]
    if not approved:
        family = family or _detect_family(conn, row["ip"])
        if _installer(conn, family):
            return install_remote(conn, target, family, params)
        if fresh:
            return {"status": "skipped", "rc": None,
                    "output": "Atlandı: cihazın uzaktan yönetim servisi (SSH) yanıt vermiyor; yönetim kimliği kaydedilemedi."}
        return {"status": "skipped", "rc": None, "output":
                "Atlandı: cihaz henüz yönetilmiyor. " + (
                    "Bu Ankamon'da Windows bilgisayarları ekleyen eklenti yüklü değil ya da etkin değil." if family == "windows" else
                    "Bu bilgisayarda «İstemci ekle» komutunu çalıştırın ya da Cihaz güveni'nden onaylayın." if family == "linux" else
                    "İşletim sistemi belirlenemedi (Windows ya da Linux olarak tanınmadı); bilgisayarda «İstemci ekle» komutunu "
                    "çalıştırın.")}
    family = family if family in ("linux", "windows") else "linux"
    latest = _latest_enroll_version(family)
    installed = _mark_version(row["katilim_mark"])
    keyed = row["auth"] == "key" and not (row["key_error"] or "").startswith(_KEY_REJECTED)
    if keyed and not update:
        return {"status": "ok", "rc": 0, "output": "Cihaz zaten yönetilebilir (anahtarlı)."}
    if keyed and installed is not None and latest and installed >= latest:
        return {"status": "ok", "rc": 0,
                "output": f"İstemci zaten en güncel ekleme betiğiyle kurulu (sürüm {installed}); işlem yapılmadı."}
    # Buraya gelen: anahtarsız (ilk kurulum) ya da güncelle kipinde eski/bilinmeyen sürümle kurulu (yeniden kurulacak).
    reenroll = keyed
    if not keyed and _installer(conn, family) and not _ssh_open(row["ip"]):
        return install_remote(conn, target, family, params)   # onaylı ama yönetim servisi kapalı/kaldırılmış
    ssh_trust.sync(conn)   # süzgecin onay/kimlik dosyaları güncel olsun
    device = {"id": device_id, "ip": row["ip"]}
    lines: list[str] = []
    login, env = None, _DIRECT
    if keyed:
        # Anahtarlı cihaz: katılımın açtığı hesapla, Ankamon'un anahtarıyla girilir (parola yalnız root olmayan hesabın sudo'suna).
        key_user, key_password = ssh_trust.admin_access(conn, None)
        res, admin = _probe(device, family, key_user, key_password or ssh_trust.NO_PASSWORD, {})
        if res["rc"] == 0:
            login, env = (key_user, key_password or ssh_trust.NO_PASSWORD, admin), {}
            lines.append("Ankamon'un anahtarıyla girildi.")
    if login is None:
        accounts = _accounts(conn, device_id, family, params)
        if not accounts:
            _note(conn, device_id, _no_account(family))
            return {"status": "failed", "rc": None, "output": _no_account(family)}
        login = _login(device, family, accounts, lines)
    if login is None:
        note = "Hiçbir cihaz yönetici hesabıyla girilemedi. " + " ".join(lines)
        _note(conn, device_id, note)
        return {"status": "failed", "rc": None, "output": "\n".join(lines) or note}
    user, password, admin = login
    if family == "windows" and not admin:
        note = f"«{user}» hesabının bu bilgisayarda yönetici yetkisi yok; istemci eklenemedi."
        _note(conn, device_id, note)
        return {"status": "failed", "rc": None, "output": "\n".join(lines + [note])}
    try:
        token = _token(row["ip"], _server_addr(row["ip"]))
    except Exception as e:  # noqa: BLE001
        _note(conn, device_id, str(e))
        return {"status": "failed", "rc": None, "output": "\n".join(lines + [str(e)])}
    try:
        command = (token.get("commands") or {}).get(family)
        if not command:
            note = "Bu Ankamon'da Windows bilgisayarları ekleyen eklenti yüklü değil ya da etkin değil."
            _note(conn, device_id, note)
            return {"status": "failed", "rc": None, "output": "\n".join(lines + [note])}
        lines.append("İstemci zaten kurulu; ekleme betiği yeniden çalıştırılıyor (güncelleme)…" if reenroll
                     else "İstemci ekleme betiği çalıştırılıyor…")
        if family == "windows":
            # Güncellemede cihaz zaten anahtarlı: bitişi anahtara geçişle değil, cihazdaki sürüm izinin yükselmesiyle anla.
            done = (lambda: (_installed_on_device(device, user, password, family, env) or 0) >= (latest or 1)) if reenroll else None
            res = _run_windows(conn, device, user, password, command, env, done_check=done)
        else:
            res = ansible_gate.run_one(device, user, password, command="sh -c " + shlex.quote(_LINUX_RUN),
                                       stdin=password + "\n" + command + "\n", timeout=TIMEOUT["linux"], connect_timeout=10,
                                       extra_env=env)
    finally:
        _revoke(conn, token["code"])
    output = _ANSI.sub("", ((res.get("stdout") or "") + "\n" + (res.get("stderr") or "")).strip())[-6000:]
    name = target.get("name") or row["ip"]
    ssh_trust.sync(conn)
    if reenroll:
        # Yeniden kurulum: cihaz baştan beri anahtarlı; başarıyı cihazdaki katılım sürümünün güncellendiğiyle doğrula.
        now_ver = _installed_on_device(device, user, password, family, env)
        if now_ver is not None and (not latest or now_ver >= latest):
            _note(conn, device_id, "", ok=True)
            activity.record(conn, f"İstemci güncellendi (ekleme betiği sürüm {now_ver}, «{user}» hesabıyla): {name}")
            return {"status": "ok", "rc": 0,
                    "output": "\n".join(lines) + f"\nİstemci ekleme betiği sürüm {now_ver} ile yeniden kuruldu.\n" + output}
        note = "İstemci güncellenemedi: " + (_short(res) if res["rc"] not in (0, None)
                                             else f"cihazdaki sürüm güncellenmedi (okunan: {now_ver})")
        _note(conn, device_id, note)
        return {"status": "failed", "rc": res.get("rc"), "output": "\n".join(lines) + "\n" + output}
    keyed = _keyed(conn, device_id)
    if keyed:
        _note(conn, device_id, "", ok=True)
        activity.record(conn, f"Onaylı cihaz istemci yapıldı («{user}» hesabıyla): {name}")
        return {"status": "ok", "rc": 0, "output": "\n".join(lines) + "\n" + output}
    note = "İstemci ekleme betiği tamamlanamadı: " + (_short(res) if res["rc"] != 0 else "cihaz anahtara geçmedi")
    _note(conn, device_id, note)
    return {"status": "failed", "rc": res.get("rc"), "output": "\n".join(lines) + "\n" + output}
