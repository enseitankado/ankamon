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

"""Oturum ve hesap işlevlerinin işletim sistemine göre çalıştırılması — Ansible kapısından, betik standart girdiden (kullanıcı
isteği 2026-12-10: «oturum adı sorgulama ve Kullanıcı/oturum altındaki işlevlerden mümkün olan hepsi Windows'ta ve Linux'ta,
Ansible altyapısıyla»).

Linux'un betikleri çekirdekte (executor/whoami.py, accounts.py, session_probe.py); Linux dışı ailenin betikleri eklentide:
``ext/<ad>/session/<ad>.<uzantı>`` (bkz. platforms.ext_session_script — Windows: ext/windows/session/*.ps1). Betik sözleşmesi:

- ``whoami``  : açık oturumların kullanıcı adları, oturum açma sırasıyla (ilk açan önce) ", " ile ayrılmış tek satır; boş = yok.
- ``probe``   : Oturum sütunu yoklaması — loginctl biçiminde ("S", "Name=…", "Class=user", "Active=yes|no", "LockedHint=yes|no"
                satırları; bkz. session_probe.parse), istenirse "M On|Off" (ekran gücü) ve "UP <saniye>" (cihazın açık olduğu süre).
- ``probe_ayrinti``: isteğe bağlı; ``probe``un satırları + yavaş okunan ayrıntılar (NI/ND/NM/NW, SB/SV, UB/UV, AL, MC/CM, MU/CU, UP). Varsa ``probe`` hafif
                kalır (yalnız oturum) ve çekirdek ayrıntıyı daha seyrek ister (tasks/session_probe.py; kullanıcı isteği 2026-12-26).
- ``accounts``: oturum açabilen yerel hesaplar, satır başına "ad<TAB>tam ad<TAB>kilitli(0|1)".
- ``login``  : ANKAMON_KULLANICI hesabıyla konsolda oturum açar; hesabın parolası ANKAMON_PAROLA ile gelir (Ankamon'da saklanmaz —
                görev parametresi, görev bitince silinir). Çıkış: 0 açıldı, 1 açılamadı, 3 parola verilmedi, 4 parola yanlış.
- ``logout`` / ``lock``: ANKAMON_KULLANICI ortam değişkenindeki kullanıcının (boşsa etkin oturumun) oturumu kapatılır / kilitlenir;
                çıkış kodu sonucu söyler, çıktı kullanıcıya gösterilir.
- ``wake``    : güç tasarrufundaki ekranı uyandırır (Ekranı uyandır — executor/display.py; kullanıcı isteği 2026-12-23); çıkış
                0 = uyandı/zaten açık, çıktı kullanıcıya gösterilir.

Komut satırında yalnız küçük bir önyükleyici gider; betik ve değerleri (kullanıcı adı, parola) uzak komutun standart girdisinden
base64 olarak okunur: Windows komut satırı sınırı (8191) yok, değerler komut satırına, süreç listesine ve SSH etkinlik kaydına
düşmez, PowerShell'in Unicode tırnak (’ ‘) yorumu değeri koddan ayıramaz hâle getiremez (değer base64'ten açılır).

Aynı yol Kullanıcı/oturum'un hazır işlemlerinde de kullanılır (runner/stream.run_gate — Linux'ta bash, Windows'ta PowerShell).
"""

from __future__ import annotations

import base64
import re
import shlex

from .. import platforms
from . import ansible_gate

# Standart girdideki base64 betiği (UTF-8) açıp çalıştırır — kod sayfasından bağımsız (bkz. open_url_windows._BOOT).
POWERSHELL_BOOT = "$s = $input | Out-String; iex ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($s)))"

# PowerShell'in en kısa süresi (saniye): zayıf işlemcili bilgisayarda yalnız açılışı 6-8 sn sürer; 20 sn'lik sınır açık ve sağlam cihazı
# «yönetilemiyor» gösteriyordu (kullanıcı isteği 2026-12-26).
POWERSHELL_MIN_TIMEOUT = 45

# Linux: betik standart girdiden RAM'deki geçici dosyaya (yalnız bağlanan hesap okur, iş bitince silinir), oradan bash ile —
# betiğin kendisi standart girdiden okumaz (</dev/null); parola gibi değerler `ps`te görünmez.
_BASH_STDIN = ("f=$(mktemp /dev/shm/ankamon-is.XXXXXX 2>/dev/null || mktemp) || exit 97\n"
               "trap 'rm -f \"$f\"' EXIT\n"
               "cat > \"$f\" || exit 97\n"
               "\"$0\" \"$f\" </dev/null\n")      # $0: seçilen kabuk (bkz. platforms.posix_command)
BASH_COMMAND = platforms.posix_command(_BASH_STDIN)

# Windows yerel hesap adı (net user kuralları): denetim karakteri ve " / \ [ ] : ; | = , + * ? < > @ içermez, en çok 64
# karakter; boşluk ve Türkçe harf olabilir (ör. "Konferans Salonu"). Değer betiğe base64'ten açılarak gider.
WINDOWS_NAME_RE = re.compile(r'^[^\x00-\x1f"/\\\[\]:;|=,+*?<>@]{1,64}$')


def is_powershell(family: str | None) -> bool:
    return platforms.shell(family or "linux") == "powershell"


def name_valid(family: str | None, name: str) -> bool:
    """Kullanıcı adı bu ailede geçerli mi (Linux: accounts.USERNAME_RE; Windows: WINDOWS_NAME_RE, baştaki/sondaki boşluk yok)."""
    if is_powershell(family):
        return bool(WINDOWS_NAME_RE.match(name or "")) and name == name.strip() and name.strip(". ") != ""
    from .accounts import USERNAME_RE
    return bool(USERNAME_RE.match(name or ""))


def powershell_payload(body: str, env: dict | None = None) -> str:
    """PowerShell betiği: çıktı UTF-8 (ilk çıktıdan ÖNCE — bkz. runner/stream._wrapper_powershell), ilerleme kayıtları kapalı,
    $env: değerleri base64'ten (tırnak/kaçış sorunu yok)."""
    lines = [platforms.POWERSHELL_UTF8, "$ProgressPreference = 'SilentlyContinue'"]
    for key, value in (env or {}).items():
        if not re.match(r"^[A-Z_][A-Z0-9_]*$", key):
            raise ValueError(f"geçersiz ortam değişkeni adı: {key}")
        b64 = base64.b64encode(str(value).encode("utf-8")).decode("ascii")
        lines.append(f"$env:{key} = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{b64}'))")
    lines.append(body)
    return "\n".join(lines) + "\n"


def bash_payload(body: str, env: dict | None = None) -> str:
    lines = [f"export {key}={shlex.quote(str(value))}" for key, value in (env or {}).items()]
    return "\n".join(lines + [body]) + "\n"


def stdin_command(family: str | None, body: str, env: dict | None = None) -> tuple[str, str]:
    """(komut satırı, standart girdi): Windows'ta PowerShell önyükleyici + base64 betik, öteki ailelerde bash + düz betik."""
    if is_powershell(family):
        payload = powershell_payload(body, env)
        return (platforms.powershell_command(POWERSHELL_BOOT),
                base64.b64encode(payload.encode("utf-8")).decode("ascii") + "\n")
    return BASH_COMMAND, bash_payload(body, env)


_INCLUDE = re.compile(r"^# @ekle ([a-z0-9_]+)[ \t]*$", re.M)


def script_body(name: str, family: str | None, disabled=frozenset()) -> str | None:
    """Eklentideki oturum betiğinin metni (yoksa None — işlev bu ailede yok). Kendi satırındaki «# @ekle <ad>» yerine aynı
    dizindeki öteki betik konur (ör. Windows'un eski sürüm uyumluluğu: eski_windows; kullanıcı isteği 2026-12-24)."""
    path = platforms.ext_session_script(name, family or "linux", disabled)
    if not path:
        return None
    with open(path, encoding="utf-8-sig") as f:
        text = f.read()
    return _INCLUDE.sub(lambda m: script_body(m[1], family, disabled) or "", text)


def run(device: dict, user: str, password: str, family: str | None, name: str, *, env: dict | None = None,
        timeout: int = 20, disabled=frozenset()) -> dict:
    """Eklentinin ``name`` oturum betiğini cihazda çalıştırır. Döner: accounts.gate_result biçimi {"status", "rc", "output"}
    (output = stdout); betik yoksa status "skipped"."""
    from .accounts import gate_result
    body = script_body(name, family, disabled)
    if body is None:
        return {"status": "skipped", "rc": None,
                "output": f"Atlandı: bu işlevin {platforms.label(family or 'linux')} için uygulaması yok (eklenti kapalı ya da kurulu değil)."}
    if not device.get("ip"):
        return {"status": "unreachable", "rc": None, "output": "Cihazın IP adresi yok."}
    if is_powershell(family):
        timeout = max(timeout, POWERSHELL_MIN_TIMEOUT)
    command, stdin = stdin_command(family, body, env)
    res = ansible_gate.run_one(device, user, password, command=command, stdin=stdin, timeout=timeout,
                               connect_timeout=min(timeout, 8))
    result = gate_result(res, timeout)
    if result["status"] == "failed" and result["rc"] not in (None,) and (res.get("stderr") or "").strip():
        # Betik hata verdiyse (çıkış kodu ≠ 0) kullanıcı nedenini görsün: PowerShell hata akışı düz metne çevrilir.
        result["output"] = "\n".join(x for x in (result["output"], error_text(res["stderr"])) if x)
    return result


def error_text(stderr: str) -> str:
    """PowerShell'in CLIXML hata akışını okunur satırlara çevirir (bkz. runner/stream.clixml_lines); öteki satırlar olduğu gibi."""
    from ..runner.stream import clixml_lines
    out: list[str] = []
    for line in (stderr or "").splitlines():
        decoded = clixml_lines(line)
        out.extend(decoded if decoded is not None else [line])
    return "\n".join(x for x in out if x.strip())[-4000:]
