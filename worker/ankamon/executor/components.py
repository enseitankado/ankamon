# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later
"""İstemci bileşenlerinin sürüm izleri (kullanıcı isteği 2026-12-21: «istemciye kurulan her parçanın — katılım betiği, sensör, log
iletimi, üçüncü parti araçlar — sürümü kolay ve hızlı tespit edilsin; kurulum iyileştirildiyse cihazdakinin eski olduğu hızlıca
teyit edilsin»).

Katalog: çekirdekte platforms/client-components.json, eklentide ext/<ad>/client-components.json (bkz. scripts/ankamon-bilesen.py,
platforms/README.md «İstemci bileşenleri»). Her bileşen bir sürüm (tam sayı) ve tarih taşır.

Cihazdaki iz (bileşen başına tek satır «sürüm|tarih|kurulma anı (unix sn)»):
    Linux    /var/lib/ankamon/bilesenler/<id>
    Windows  HKLM\\SOFTWARE\\Ankamon\\Bilesenler, değer adı <id>
Hazır işlemle kurulan bileşenin izini işlem cihazda başarıyla bitince worker yazar (mark); katılım betikleri kendi izini kendisi yazar
(sürümü EnrollApi yer tutucusuyla gelir). Bilgi kartı toplanırken izler ve üçüncü parti sürümleri okunur (Linux: SCRIPT_PART →
BILESEN=/PAKET=/ARAC= satırları; Windows: eklentinin session/facts.ps1'i aynı satırları basar) ve devices.facts->'components'a
yazılır. Karşılaştırmayı (kurulu ↔ en güncel) God mode eklentisinin İstemci sekmesi yapar.
"""

from __future__ import annotations

import glob
import json
import os
import re
import shlex

LINUX_DIR = "/var/lib/ankamon/bilesenler"
WINDOWS_KEY = r"HKLM:\SOFTWARE\Ankamon\Bilesenler"
_ID_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{0,63}$")
_PKG_RE = re.compile(r"^[a-z0-9][a-z0-9.+-]{0,63}$")


def _core_catalog_path() -> str:
    explicit = os.environ.get("PLATFORMS_DIR")
    if explicit:
        return os.path.join(explicit, "client-components.json")
    actions = os.environ.get("ACTIONS_DIR", "/opt/ankamon/app/actions")
    return os.path.join(os.path.dirname(actions.rstrip("/")), "platforms", "client-components.json")


def _ext_root() -> str:
    return os.environ.get("ANKAMON_EXT_DIR", "/opt/ankamon/ext")


def catalog(disabled: frozenset[str] | set[str] = frozenset()) -> list[dict]:
    """Çekirdek + etkin eklentilerin bileşenleri (her birine "source": "core" | eklenti adı eklenir). Okunamayan katalog atlanır."""
    paths = [("core", _core_catalog_path())]
    paths += [(os.path.basename(os.path.dirname(p)), p) for p in sorted(glob.glob(os.path.join(_ext_root(), "*", "client-components.json")))]
    out = []
    for source, path in paths:
        if source in disabled:
            continue
        try:
            with open(path, encoding="utf-8") as fh:
                data = json.load(fh)
        except (OSError, ValueError):
            continue
        for c in data.get("components") or []:
            if isinstance(c, dict) and _ID_RE.match(str(c.get("id", ""))) and c.get("platform"):
                out.append(dict(c, source=source))
    return out


def for_action(action: str | None, family: str, disabled: frozenset[str] | set[str] = frozenset()) -> dict | None:
    """Bu ailede bu hazır işlemin kurduğu bileşen (yoksa None)."""
    if not action:
        return None
    for c in catalog(disabled):
        if c.get("action") == action and c.get("platform") == family:
            return c
    return None


def for_remove_action(action: str | None, family: str, disabled: frozenset[str] | set[str] = frozenset()) -> dict | None:
    """Bu ailede bu hazır işlemin kaldırdığı bileşen (katalogdaki "remove_action"; yoksa None)."""
    if not action:
        return None
    for c in catalog(disabled):
        if c.get("remove_action") == action and c.get("platform") == family:
            return c
    return None


def unmark_body(component: dict, family: str) -> str | None:
    cid = component["id"]
    if family == "linux":
        return f"rm -f \"{LINUX_DIR}/{cid}\""
    if family == "windows":
        return f"Remove-ItemProperty -LiteralPath '{WINDOWS_KEY}' -Name '{cid}' -ErrorAction SilentlyContinue"
    return None


def unmark(device: dict, user: str, password: str, component: dict, family: str) -> bool:
    """Kaldırma işlemi başarıyla bitince bileşenin izini cihazdan siler."""
    from ..runner import stream
    from .. import platforms
    body = unmark_body(component, family)
    if not body:
        return False
    try:
        return stream.run(device, user, password, body=body, env=None, timeout=30, events=_Quiet(),
                          shell=platforms.shell(family) or "bash").get("status") == "ok"
    except Exception:  # noqa: BLE001
        return False


def drop_mark(conn, device_id: int, component: dict) -> None:
    conn.execute("UPDATE devices SET facts = facts #- ARRAY['components', 'marks', %s::text] WHERE id = %s",
                 (component["id"], device_id))


def marker_value(component: dict, installed_at: int | None = None) -> str:
    return f"{int(component.get('version') or 0)}|{component.get('date') or ''}|" + ("" if installed_at is None else str(installed_at))


def mark_body(component: dict, family: str) -> str | None:
    """Cihaza izi yazan kısa betik (Linux: bash, Windows: PowerShell); başka aile için None. Kurulma anını cihazın saati verir
    (ToUnixTimeSeconds .NET 4.6 ister: Windows 7'nin PowerShell 2.0'ında iz hiç yazılmıyordu)."""
    cid = component["id"]
    value = marker_value(component)
    if family == "linux":
        return (f"d={LINUX_DIR}; mkdir -p \"$d\" && printf '%s%s\\n' {shlex.quote(value)} \"$(date +%s)\" > \"$d/{cid}.tmp\" "
                f"&& chmod 644 \"$d/{cid}.tmp\" && mv -f \"$d/{cid}.tmp\" \"$d/{cid}\"")
    if family == "windows":
        return (f"$k = '{WINDOWS_KEY}'; if (-not (Test-Path $k)) {{ New-Item -Path $k -Force | Out-Null }}; "
                f"Set-ItemProperty -Path $k -Name '{cid}' -Value ('{value}' + [int64]([datetime]::UtcNow - [datetime]'1970-01-01').TotalSeconds)")
    return None


class _Quiet:
    """stream.run için sessiz olay kaydı: iz yazımı işin çıktısına bağlantı satırları eklemesin."""

    def add(self, *_a, **_k) -> None:
        pass

    def flush(self) -> None:
        pass

    def close(self) -> None:
        pass


def mark(device: dict, user: str, password: str, component: dict, family: str, events=None) -> bool:
    """Hazır işlem cihazda başarıyla bitince bileşenin sürüm izini yazar. Hata işi bozmaz; yalnız bir satır düşer."""
    from ..runner import stream   # döngü olmasın: runner bu modülü içe aktarır
    from .. import platforms
    body = mark_body(component, family)
    if not body:
        return False
    try:
        res = stream.run(device, user, password, body=body, env=None, timeout=30, events=_Quiet(),
                         shell=platforms.shell(family) or "bash")
        ok = res.get("status") == "ok"
    except Exception:  # noqa: BLE001 — iz yazılamaması işin sonucunu değiştirmez
        ok = False
    if events is not None:
        events.add("info", f"Bileşen sürüm izi: {component.get('title') or component['id']} — sürüm {component.get('version')} "
                           f"({component.get('date')})" if ok else "Bileşen sürüm izi cihaza yazılamadı (önemli değil).")
    return ok


def store_mark(conn, device_id: int, component: dict) -> None:
    """Yazılan izi devices.facts->components'a da işler: İstemci sekmesi bir sonraki bilgi kartı toplamasını beklemesin."""
    import time
    entry = {"version": int(component.get("version") or 0), "date": component.get("date"), "installed_at": int(time.time())}
    conn.execute(
        """UPDATE devices SET facts = COALESCE(facts, '{}'::jsonb) || jsonb_build_object('components', jsonb_build_object(
               'marks', COALESCE(facts->'components'->'marks', '{}'::jsonb) || jsonb_build_object(%s::text, %s::jsonb),
               'third', COALESCE(facts->'components'->'third', '{}'::jsonb)))
           WHERE id = %s""",
        (component["id"], json.dumps(entry), device_id))


def linux_script(disabled: frozenset[str] | set[str] = frozenset()) -> str:
    """Bilgi kartı betiğinin (hwfacts.SCRIPT) parçası: izler, katalogdaki dağıtım paketlerinin kurulu sürümleri ve cihaza taşınan
    dış araçların (executor/tools.py) VERSION dosyaları."""
    pkgs = sorted({p for c in catalog(disabled) if c.get("platform") == "linux" for p in (c.get("packages") or []) if _PKG_RE.match(p)})
    lines = [
        f'for f in {LINUX_DIR}/*; do [ -f "$f" ] && echo "BILESEN=${{f##*/}}|$(head -c 200 "$f" | head -n 1)"; done 2>/dev/null',
    ]
    if pkgs:
        names = " ".join(pkgs)
        lines.append("if command -v dpkg-query >/dev/null 2>&1; then dpkg-query -W -f='${db:Status-Abbrev}|${Package}|${Version}\\n' "
                     f"{names} 2>/dev/null | sed -n 's/^ii *|/PAKET=/p'; "
                     f"elif command -v rpm >/dev/null 2>&1; then for p in {names}; do v=$(rpm -q --qf '%{{VERSION}}-%{{RELEASE}}' \"$p\" "
                     "2>/dev/null) && echo \"PAKET=$p|$v\"; done; fi")
    try:
        from . import tools
        for name, t in sorted(tools.TOOLS.items()):
            if _ID_RE.match(name) and str(t.get("remote_dir", "")).startswith("/"):
                # Tek dosyalı araç VERSION («commit tarih»), arşiv türü .ankamon-arsiv-sha256 bırakır (bkz. tools.py).
                v, a = shlex.quote(t["remote_dir"] + "/VERSION"), shlex.quote(t["remote_dir"] + "/.ankamon-arsiv-sha256")
                lines.append(f'if [ -f {v} ]; then echo "ARAC={name}|$(head -c 200 {v} | head -n 1)"; '
                             f'elif [ -f {a} ]; then echo "ARAC={name}|arşiv $(head -c 12 {a})"; fi')
    except Exception:  # noqa: BLE001 — araç tanımı okunamazsa izler yine toplansın
        pass
    return "\n".join(lines) + "\n"


def parse(lines: list[str]) -> dict:
    """BILESEN=/PAKET=/ARAC=/UCUNCU= satırlarından {"marks": {id: {version, date, installed_at}}, "third": {ad: sürüm}}.
    PAKET (Linux dağıtım paketi) "pkg:<ad>", ARAC (dış araç) "tool:<ad>" adıyla third'e girer; UCUNCU (Windows'un okuduğu ikili
    sürümleri, «ad|sürüm») olduğu gibi."""
    marks: dict = {}
    third: dict = {}
    for line in lines:
        key, _, value = line.partition("=")
        parts = value.strip().split("|")
        if key == "BILESEN" and len(parts) >= 2 and _ID_RE.match(parts[0]):
            ver = parts[1].strip()
            marks[parts[0]] = {
                "version": int(ver) if ver.isdigit() else None,
                "date": (parts[2].strip() or None) if len(parts) > 2 else None,
                "installed_at": int(parts[3]) if len(parts) > 3 and parts[3].strip().isdigit() else None,
            }
        elif key in ("PAKET", "ARAC", "UCUNCU") and len(parts) >= 2 and parts[0].strip():
            prefix = {"PAKET": "pkg:", "ARAC": "tool:", "UCUNCU": ""}[key]
            third[prefix + parts[0].strip()[:64]] = "|".join(parts[1:]).strip()[:120] or None
    return {"marks": marks, "third": third}
