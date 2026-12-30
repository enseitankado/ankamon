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

"""İşletim sistemine göre işlev seçimi (kullanıcı isteği 2026-11-12; tanım: platforms/catalog.json, platforms/README.md).

Hedef cihazın ailesi (linux | windows | macos | other) SQL ``device_os_family(id)`` ile belirlenir (göç 052 — PHP
DevicesApi ile aynı ölçüt); bilinmiyorsa kataloğun ``default_family``'si. Bir görev türü kataloğun hangi işlevine bağlıysa
(``functions[].jobs``) o işlevin ``impl``'inde adı olan aileler desteklenir; katalogda olmayan görev türü
``unknown_function_families``'de (Linux) çalışır. Hazır işlemde ayrıca o ailenin betiği bulunmalıdır
(``families[aile].script`` — run.sh / run.ps1 / run.macos.sh).
"""

from __future__ import annotations

import base64
import json
import logging
import os
import shlex

log = logging.getLogger(__name__)

_FALLBACK = {
    "families": {"linux": {"label": "Linux", "shell": "bash", "script": "run.sh"}},
    "family_order": ["linux"], "default_family": "linux", "unknown_function_families": ["linux"], "functions": [],
}
_catalog: dict | None = None


def _catalog_path() -> str:
    explicit = os.environ.get("PLATFORMS_DIR")
    if explicit:
        return os.path.join(explicit, "catalog.json")
    actions = os.environ.get("ACTIONS_DIR", "/opt/ankamon/app/actions")
    return os.path.join(os.path.dirname(actions.rstrip("/")), "platforms", "catalog.json")


def _extension_functions() -> list:
    """Eklentilerin işlevleri: ext/<ad>/platforms.json {"functions": [...]} (katalogla aynı biçim — ör. eklentinin görev türü
    "jobs" ile hangi ailelerde çalışır). Backend Core\\Platforms da aynı dosyaları birleştirir; çekirdek eklentiyi adıyla bilmez."""
    import glob
    out: list = []
    for path in sorted(glob.glob(os.path.join(os.environ.get("EXT_DIR", "/opt/ankamon/ext"), "*", "platforms.json"))):
        try:
            with open(path, encoding="utf-8") as f:
                out += [fn for fn in (json.load(f).get("functions") or []) if isinstance(fn, dict)]
        except (OSError, ValueError, AttributeError):
            log.exception("eklenti platform tanımı okunamadı: %s", path)
    return out


def catalog() -> dict:
    global _catalog
    if _catalog is None:
        try:
            with open(_catalog_path(), encoding="utf-8") as f:
                _catalog = json.load(f)
        except (OSError, ValueError):
            log.exception("platform kataloğu okunamadı (%s); yalnız Linux varsayılıyor", _catalog_path())
            _catalog = dict(_FALLBACK)
        functions = list(_catalog.get("functions") or [])
        index = {fn.get("id"): fn for fn in functions if fn.get("id")}
        for fn in _extension_functions():
            base = index.get(fn.get("id"))
            if base is None:
                functions.append(fn)
                if fn.get("id"):
                    index[fn.get("id")] = fn  # başka eklenti aynı id'ye aile eki katarsa çiftlemesin, buna eklesin
            else:
                # Kataloğdaki işleve eklentinin aile eki (Core\Platforms ile aynı; var olan tanım ezilmez). Worker eklentinin
                # etkinliğini burada bilmez — işlev yalnız menüyü ilgilendirir; hazır işlemin betiği action_script'te süzülür.
                base["impl"] = {**(fn.get("impl") or {}), **(base.get("impl") or {})}
        _catalog["functions"] = functions
    return _catalog


def label(family: str | None) -> str:
    fam = catalog()["families"].get(family or "")
    return fam["label"] if fam else (family or "bilinmiyor")


def families(conn, device_ids: list[int]) -> dict[int, str]:
    """Kart başına aile; bilinmeyene ``default_family``."""
    if not device_ids:
        return {}
    default = catalog().get("default_family", "linux")
    rows = conn.execute("SELECT id, device_os_family(id) AS family FROM devices WHERE id = ANY(%s)", (list(device_ids),)).fetchall()
    found = {r["id"]: (r["family"] or default) for r in rows}
    return {bid: found.get(bid, default) for bid in device_ids}


def function_for_job(job_type: str) -> dict | None:
    for fn in catalog().get("functions", []):
        if job_type in (fn.get("jobs") or []):
            return fn
    return None


def job_supported(job_type: str, family: str) -> bool:
    fn = function_for_job(job_type)
    if fn is None:
        return family in catalog().get("unknown_function_families", ["linux"])
    return family in (fn.get("impl") or {})


def function_supported(function_id: str, family: str | None) -> bool:
    """Kataloğun ``functions[].id`` işlevi bu ailede tanımlı mı (impl'de adı var mı). Katalogda olmayan işlev yalnız
    ``unknown_function_families``'de (Linux) çalışır — ön yüz Platforms.supports ile aynı ölçüt. Aile bilinmiyorsa
    kataloğun ``default_family``'si."""
    cat = catalog()
    family = family or cat.get("default_family", "linux")
    for fn in cat.get("functions", []):
        if fn.get("id") == function_id:
            return family in (fn.get("impl") or {})
    return family in cat.get("unknown_function_families", ["linux"])


def unsupported_reason(function_id: str, family: str | None) -> str | None:
    """İşlev bu ailede tanımlı değilse ekran köprüsünün kapanış nedeni ("unsupported Windows" — /screen/ sayfası aile
    adını iletiye koyar), tanımlıysa None."""
    if function_supported(function_id, family):
        return None
    return "unsupported " + label(family or catalog().get("default_family", "linux"))


def script_name(family: str) -> str | None:
    fam = catalog()["families"].get(family) or {}
    return fam.get("script")


def shell(family: str) -> str | None:
    fam = catalog()["families"].get(family) or {}
    return fam.get("shell")


def disabled_extensions(conn) -> frozenset[str]:
    """Kapalı eklentilerin adları (settings ext.<ad>.enabled = false; hiç kaydedilmemişse extension.json varsayılanı — PHP
    Extensions::active ile aynı ölçüt)."""
    import glob

    from ankamon import ext
    rows = conn.execute("SELECT key, value = 'false'::jsonb AS off FROM settings WHERE key LIKE 'ext.%%.enabled'"
                        " AND value <> 'null'::jsonb").fetchall()
    saved = {r["key"][4:-8]: bool(r["off"]) for r in rows}
    unsaved_off = {name for name in (os.path.basename(p) for p in glob.glob(os.path.join(ext.EXT_DIR, "*")))
                   if name not in saved and not ext.enabled_default(name)}
    return frozenset({name for name, off in saved.items() if off} | unsaved_off)


def action_script(action_dir: str, family: str, disabled: frozenset[str] | set[str] = frozenset()) -> str | None:
    """Hazır işlemin bu aile için betiğinin yolu; yoksa None (işlem o ailede tanımlı değil). Önce işlemin kendi dizini;
    orada yoksa kapalı olmayan bir eklentinin ext/<ad>/actions/<kimlik>/<betik> dosyası — action.json'u olmayan bu dizin
    başka yerde tanımlı işleme aile betiği ekler (kullanıcı isteği 2026-12-04: ör. reboot'un Windows betiği Windows
    eklentisinde). Backend Core\\Platforms::actionScript aynı sırayla arar."""
    import glob
    name = script_name(family)
    if not name:
        return None
    path = os.path.join(action_dir, name)
    if os.path.isfile(path):
        return path
    own = os.path.normpath(action_dir)
    ext_dir = os.environ.get("EXT_DIR", "/opt/ankamon/ext")
    for path in sorted(glob.glob(os.path.join(ext_dir, "*", "actions", os.path.basename(own), name))):
        d = os.path.dirname(path)
        ext_name = os.path.basename(os.path.dirname(os.path.dirname(d)))
        if os.path.normpath(d) != own and not os.path.isfile(os.path.join(d, "action.json")) and ext_name not in disabled:
            return path
    return None


def ext_screen_script(family: str, disabled: frozenset[str] | set[str] = frozenset()) -> str | None:
    """Linux dışı ailenin Ekranlar denetim betiği: kapalı olmayan bir eklentinin ext/<ad>/screen/start.<uzantı> dosyası;
    uzantı ailenin hazır işlem betiğinden (run.ps1 → start.ps1). Yoksa None (ekran izleme o ailede yok — köprü 4031).
    Kullanıcı isteği 2026-12-09: Windows'un ekran sunucusu (UltraVNC) ve betiği Windows eklentisinde."""
    import glob
    name = script_name(family)
    if not name or "." not in name:
        return None
    ext_dir = os.environ.get("EXT_DIR", "/opt/ankamon/ext")
    for path in sorted(glob.glob(os.path.join(ext_dir, "*", "screen", "start" + os.path.splitext(name)[1]))):
        if os.path.basename(os.path.dirname(os.path.dirname(path))) not in disabled:
            return path
    return None


def ext_taskmgr_agent(family: str, disabled: frozenset[str] | set[str] = frozenset()) -> str | None:
    """Linux dışı ailenin görev yöneticisi ajanı: kapalı olmayan bir eklentinin ext/<ad>/taskmgr/agent.<uzantı> dosyası; uzantı
    ailenin hazır işlem betiğinden (run.ps1 → agent.ps1). Yoksa None (görev yöneticisi o ailede yok — köprü 4031).
    Kullanıcı isteği 2026-12-14: Windows istemcilerde görev yöneticisi (ajanı Windows eklentisinde)."""
    import glob
    script = script_name(family)
    if not script or "." not in script:
        return None
    ext_dir = os.environ.get("EXT_DIR", "/opt/ankamon/ext")
    for path in sorted(glob.glob(os.path.join(ext_dir, "*", "taskmgr", "agent" + os.path.splitext(script)[1]))):
        if os.path.basename(os.path.dirname(os.path.dirname(path))) not in disabled:
            return path
    return None


def ext_perf_agent(family: str, disabled: frozenset[str] | set[str] = frozenset()) -> str | None:
    """Linux dışı ailenin «Başarım» görünümü ajanı: kapalı olmayan bir eklentinin ext/<ad>/perf/agent.<uzantı> dosyası. Yoksa
    None (köprü 4031). Çıktısı screen/perf.py'deki /proc döngüsünün satırlarıyla aynıdır. Kullanıcı isteği 2026-12-20: başarım
    verisi Windows istemcilerde de."""
    import glob
    script = script_name(family)
    if not script or "." not in script:
        return None
    ext_dir = os.environ.get("EXT_DIR", "/opt/ankamon/ext")
    for path in sorted(glob.glob(os.path.join(ext_dir, "*", "perf", "agent" + os.path.splitext(script)[1]))):
        if os.path.basename(os.path.dirname(os.path.dirname(path))) not in disabled:
            return path
    return None


def ext_chat_scripts(family: str, disabled: frozenset[str] | set[str] = frozenset()) -> tuple[str, str] | None:
    """Linux dışı ailenin sohbet betikleri (ajan, pencere): kapalı olmayan bir eklentinin ext/<ad>/chat/agent.<uzantı> ve
    window.<uzantı> dosyaları. Yoksa None. Kullanıcı isteği 2026-12-20: sohbet Windows istemcilerde de (kodu Windows eklentisinde)."""
    import glob
    script = script_name(family)
    if not script or "." not in script:
        return None
    suffix = os.path.splitext(script)[1]
    for path in sorted(glob.glob(os.path.join(os.environ.get("EXT_DIR", "/opt/ankamon/ext"), "*", "chat", "agent" + suffix))):
        window = os.path.join(os.path.dirname(path), "window" + suffix)
        if os.path.basename(os.path.dirname(os.path.dirname(path))) not in disabled and os.path.isfile(window):
            return path, window
    return None


def ext_session_script(name: str, family: str, disabled: frozenset[str] | set[str] = frozenset()) -> str | None:
    """Linux dışı ailenin oturum/hesap betiği: kapalı olmayan bir eklentinin ext/<ad>/session/<name>.<uzantı> dosyası; uzantı
    ailenin hazır işlem betiğinden (run.ps1 → whoami.ps1). Yoksa None (işlev o ailede yok). Adlar: whoami (açık oturumlar),
    probe (Oturum sütunu yoklaması), accounts (hesap listesi), logout, lock — sözleşme executor/session_family.py'de.
    Kullanıcı isteği 2026-12-10: oturum sorgusu ve Kullanıcı/oturum işlevleri Windows'ta da (betikleri Windows eklentisinde)."""
    import glob
    script = script_name(family)
    if not script or "." not in script:
        return None
    ext_dir = os.environ.get("EXT_DIR", "/opt/ankamon/ext")
    for path in sorted(glob.glob(os.path.join(ext_dir, "*", "session", name + os.path.splitext(script)[1]))):
        if os.path.basename(os.path.dirname(os.path.dirname(path))) not in disabled:
            return path
    return None


def unsupported_text(what: str, family: str) -> str:
    return (f"Atlandı: «{what}» işlevinin {label(family)} için uygulaması tanımlı değil "
            "(bkz. platforms/catalog.json — işletim sistemi Düzenle ▸ İşletim sistemi ile değiştirilebilir).")


# Windows 7 / Server 2008 R2'de hiç bulunmayan komutların (zamanlanmış görev, güvenlik duvarı, bağlantı listesi) Ankamon'daki karşılıkları:
# Windows eklentisinin «Windows 7 uyumluluk paketini kur» hazır komutu bu dizine koyar, PowerShell gerekince kendisi yükler (kullanıcı
# isteği 2026-12-27). Modül yoluna yalnız Ankamon'un oturumları ekler; bilgisayardaki öteki programlar görmez. Dizin yoksa etkisizdir.
POWERSHELL_MODULES = ("$m = \"$env:ProgramFiles\\Ankamon\\Moduller\"; if ((Test-Path $m) -and $env:PSModulePath -notlike \"*$m*\") "
                      "{ $env:PSModulePath += \";$m\" }")

# PowerShell betiklerinin ilk satırları: çıktı UTF-8. Windows 8/8.1 ve Server 2012/2012 R2'deki PowerShell 3-4 çıktı yazıcısını
# betikten önce OEM kod sayfasıyla kurar ve OutputEncoding'i sonradan dinlemez: Türkçe çıktı «g�nderiliyor» oluyordu (Server
# 2012 R2'de ölçüldü 2026-12-25). Yalnız o sürümlerde, kurulmuş yazıcının kodlaması yerinde değiştirilir; olmazsa eskisi sürer.
POWERSHELL_UTF8 = (
    "if (3,4 -contains $PSVersionTable.PSVersion.Major) { try { $f = [Reflection.BindingFlags]'NonPublic,Instance'; "
    "$t = [IO.StreamWriter]; $u = New-Object Text.UTF8Encoding($false); foreach ($o in [Console]::Out, [Console]::Error) { "
    "$w = $o.GetType().GetField('_out', $f).GetValue($o); $t.GetField('encoding', $f).SetValue($w, $u); "
    "$t.GetField('encoder', $f).SetValue($w, $u.GetEncoder()); $t.GetField('byteBuffer', $f).SetValue($w, "
    "(New-Object byte[] ($u.GetMaxByteCount($t.GetField('charLen', $f).GetValue($w))))) } } catch { } }\n"
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n" + POWERSHELL_MODULES)


def powershell_command(script: str) -> str:
    """PowerShell betiğini SSH komut satırına güvenle taşır: UTF-16LE + base64 (-EncodedCommand; tırnak/kaçış sorunu yok)."""
    encoded = base64.b64encode(script.encode("utf-16-le")).decode("ascii")
    # -OutputFormat Text: hata akışı CLIXML değil düz metin gelsin (stdout yönlendirilince PowerShell varsayılanı CLIXML).
    # İkinci satır: cihazda OpenSSH'in varsayılan kabuğu PowerShell yapılmışsa (HKLM\SOFTWARE\OpenSSH DefaultShell; vaka
    # fanpc/eanpc 2026-12-12) komut «powershell -c» ile çalışır ve dış kabuk her başarısız çıkışı 1'e indirir (127 = ekran
    # sunucusu yok → otomatik kurulum hiç tetiklenmiyordu). PowerShell iki satırı da çalıştırıp gerçek kodu geçirir;
    # cmd.exe /c ise ilk satır sonundan sonrasını okumaz (iki kabukta da sınandı).
    return (f"powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -OutputFormat Text -EncodedCommand {encoded}"
            "\nexit $LASTEXITCODE")


def powershell_stream_command(script: str) -> str:
    """powershell_command gibi, ama betik canlı standart girdi okuyacaksa (görev yöneticisi, sohbet). sshd'nin varsayılan kabuğu
    PowerShell ise («powershell -c …») SSH girdisini DIŞ kabuk tüketir: iç powershell yalnız başlarken kuyrukta olanı görür,
    sonradan gelen komutlar hiç ulaşmaz (vaka 2026-12-20: Windows görev yöneticisinde Ağ/Hizmetler/Başlangıç boş kalıyordu).
    Burada dış kabuk girdiyi satır satır iç süreç borusuna aktarır ve gerçek çıkış kodunu geçirir. cmd.exe yalnız ilk satırı
    çalıştırır (girdiyi doğrudan devralır), PowerShell ilk satırı yorum sayar. Satırlar ASCII olmalı (dış kabuk OEM kod
    sayfasıyla çözer): JSON ensure_ascii ile, betik base64 ile gönderilir."""
    encoded = base64.b64encode(script.encode("utf-16-le")).decode("ascii")
    args = ("-NoProfile -NonInteractive -ExecutionPolicy Bypass -InputFormat None -OutputFormat Text "
            f"-EncodedCommand {encoded}")
    return (
        f"# 2>nul & powershell {args}\n"
        f"$i = New-Object Diagnostics.ProcessStartInfo('powershell.exe', '{args}'); "
        "$i.UseShellExecute = $false; $i.RedirectStandardInput = $true\n"
        "$p = [Diagnostics.Process]::Start($i); $o = $p.StandardInput.BaseStream\n"
        # İç süreç girdi sürerken biterse dış kabuk da aynı kodla biter (yoksa yeni satır bekleyip asılı kalırdı).
        "$w = [PowerShell]::Create().AddScript({ param($p) $p.WaitForExit(); [Environment]::Exit($p.ExitCode) })"
        ".AddArgument($p); [void]$w.BeginInvoke()\n"
        "foreach ($x in $input) { $b = [Text.Encoding]::ASCII.GetBytes([string]$x + [char]10); "
        "$o.Write($b, 0, $b.Length); $o.Flush() }\n"
        "$o.Close(); $p.WaitForExit(); exit $p.ExitCode")


def powershell_agent(script: str) -> tuple[str, bytes]:
    """Uzun ömürlü PowerShell ajanı → (SSH komutu, standart girdinin başı). Betik komut satırına sığmaz: girdinin başında
    base64 satırları ve bir boş satır olarak gider; sonraki satırlar komutlardır (ajanda $r aynı okuyucu — komut kaybolmaz)."""
    b64 = base64.b64encode(script.encode("utf-8"))
    lines = b"".join(b64[i:i + POWERSHELL_LINE] + b"\n" for i in range(0, len(b64), POWERSHELL_LINE)) + b"\n"
    return powershell_stream_command(POWERSHELL_BOOT), lines


# Windows sshd 32 KB'tan uzun tek satırı iletmediği için betik parçalanır.
POWERSHELL_LINE = 8000
# Windows 8/8.1 ve Server 2012/2012 R2 ile gelen .NET 4.5'in konsol okuyucusu, girdi ~32 KB'ı geçince borudaki veriyi görmeyip
# sonsuza dek bekliyor; bağlantı 75 sn sonra «bağlantı çıkış kodu 255» ile düşüyordu (Server 2012 R2'de ölçüldü 2026-12-24:
# 160 KB'ta 3/3 takıldı, aynı boru doğrudan okununca 6/6 geçti). Windows 7 / Server 2008 R2'de de .NET 4 ile çalışan PowerShell (3-5.1)
# aynı biçimde takılıyor: log istemcisi ve sensör kurulumu 180 sn sonra «zaman aşımı» ile bitiyordu (Windows 7 + PowerShell 5.1'de
# ölçüldü 2026-12-27); PowerShell 2.0 (.NET 2.0) takılmaz. Windows 10'da da oluyor (Windows istemcide sorun tespiti 300 sn'de zaman aşımına
# düştü; 2026-12-30: hızlı bir bilgisayarda 67 KB'lık girdiyle 7/20 takıldı, doğrudan okununca üç bilgisayarda 0/60): .NET 4 olan her
# Windows'ta girdi tutamacı doğrudan okunur.
POWERSHELL_BOOT = (
    POWERSHELL_MODULES + "; "
    "$i = $null; if ([Environment]::Version.Major -ge 4) { "
    "$h = [Console].GetProperty('ConsoleInputHandle', [Reflection.BindingFlags]'NonPublic,Static'); "
    "if ($h) { $i = New-Object IO.FileStream([IntPtr]$h.GetValue($null, $null), [IO.FileAccess]'Read') } }; "
    "if (!$i) { $i = [Console]::OpenStandardInput() }; "
    "$r = New-Object System.IO.StreamReader($i, (New-Object System.Text.UTF8Encoding $false)); "
    "$b = ''; while (($l = $r.ReadLine()) -ne $null -and $l -ne '') { $b += $l }; "
    "iex ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b)))")


def posix_command(script: str) -> str:
    """Linux/macOS'ta betiği çalıştıracak SSH komut satırı: bash ile, bash kurulu değilse (Alpine…) sh ile. Önceden bash'sız cihaza
    istemci ekleniyor ama hiçbir iş, kaldırma bile çalışmıyordu («sh: bash: not found»): Ankamon'un anahtarı cihazda kalıyordu
    (istemci denetimi 2026-12-25). Betikte $0 seçilen kabuğun yoludur."""
    return ("sh -c " + shlex.quote('k=$(command -v bash || command -v sh); k=${k:-/bin/sh}; exec "$k" -c "$1" "$k"')
            + " ankamon " + shlex.quote(script))
