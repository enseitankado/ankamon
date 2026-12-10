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

"""Linux paket önbelleğinin hedefleri ve üst depoları (bkz. executor/linux_pkg_cache.py).

Hedef = (os-release ID, VERSION_CODENAME, `dpkg --print-architecture`) — Linux katılım betiğinin istediği depo yolu
/ankamon-apt/<ID>/<VERSION_CODENAME>/<ARCH>/ ile birebir. Hedefler: DEFAULT_TARGETS (yeni kurulumda da hazır olsun) +
yönetilen Linux cihazlarınkiler (devices.facts os_id/os_codename/dpkg_arch — executor/hwfacts.py; o alanlar gelmeden
toplanmış kayıtlarda os_name (PRETTY_NAME) ve arch (uname -m) yorumlanır). Üst deposu tanımlı olmayan dağıtım atlanır.
"""

from __future__ import annotations

import re
from typing import NamedTuple

ARCHS = ("amd64", "arm64", "armhf", "i386")

# Yeni kurulumda da hazır olsun diye her zaman tutulan hedefler (ID, VERSION_CODENAME, dpkg mimarisi).
DEFAULT_TARGETS = (
    ("pardus", "etap-yirmiuc", "amd64"),    # Pardus ETAP 23 — akıllı tahtalar (ID=pardus, VERSION_CODENAME=etap-yirmiuc)
    ("pardus", "etap-yirmibes", "amd64"),   # Pardus ETAP 25
    ("pardus", "yirmiuc", "amd64"),         # Pardus 23
    ("pardus", "yirmibes", "amd64"),        # Pardus 25
    ("debian", "bookworm", "amd64"),
    ("debian", "trixie", "amd64"),
    ("ubuntu", "focal", "amd64"),           # Ubuntu 20.04 (teshis.htm ölçüm matrisi, 2026-12-07)
    ("ubuntu", "jammy", "amd64"),
    ("ubuntu", "noble", "amd64"),
    ("debian", "bookworm", "arm64"),        # Raspberry Pi OS 64 bit da ID=debian
    ("debian", "trixie", "arm64"),
    ("raspbian", "bookworm", "armhf"),      # Raspberry Pi OS 32 bit
    ("raspbian", "trixie", "armhf"),
)

_NAME_RE = re.compile(r"[a-z0-9][a-z0-9._-]{0,39}")
_UNAME_ARCH = {"x86_64": "amd64", "amd64": "amd64", "aarch64": "arm64", "arm64": "arm64", "armv7l": "armhf",
               "armv6l": "armhf", "i686": "i386", "i586": "i386", "i386": "i386"}
_UBUNTU_CODENAMES = {"20.04": "focal", "22.04": "jammy", "24.04": "noble"}
_PARDUS_CODENAMES = {"21": "yirmibir", "23": "yirmiuc", "25": "yirmibes"}


class Source(NamedTuple):
    base: str            # şemasız: "deb.debian.org/debian"
    suite: str
    https: bool          # Release + Packages HTTPS ile (paketler her zaman düz HTTP, özetle doğrulanır)
    component: str = "main"


def valid_target(target: tuple) -> bool:
    """Değerler dizin adı olur (cihazdan gelir): yalnız küçük harf/rakam/._- ve bilinen mimari."""
    return (len(target) == 3 and all(isinstance(x, str) for x in target) and bool(_NAME_RE.fullmatch(target[0]))
            and bool(_NAME_RE.fullmatch(target[1])) and target[2] in ARCHS)


def sources_for(os_id: str, codename: str, arch: str, components: tuple[str, ...] = ()) -> list[Source] | None:
    """Hedefin üst depoları (cihazın kendi sources.list'indeki kaynaklar, yalnız main); bilinmeyen dağıtımda None.
    Üst kaynakta olmayan dizinler (404) çalışırken atlanır. components: main'e ek bileşenler — yalnız Ubuntu'da anlamlı
    (ekran istemcisi x11vnc universe'tedir; Debian/Pardus/Raspbian'da main'dedir, ETAP deposunun bileşenleri bilinmiyor)."""
    if os_id == "debian":
        return [Source("deb.debian.org/debian", codename, True), Source("deb.debian.org/debian", f"{codename}-updates", True),
                Source("security.debian.org/debian-security", f"{codename}-security", True)]
    if os_id == "ubuntu":
        base = "archive.ubuntu.com/ubuntu" if arch in ("amd64", "i386") else "ports.ubuntu.com/ubuntu-ports"
        return [Source(base, s, True, c) for c in ("main", *(c for c in components if c != "main"))
                for s in (codename, f"{codename}-updates", f"{codename}-security")]
    if os_id == "pardus" and codename.startswith("etap-"):
        # ETAP tahtalarının sources.list'i (2026-12-04 Arge 1'den okundu); depo.etap.org.tr'nin HTTPS'i çalışmıyor.
        c, host = codename[len("etap-"):], "depo.etap.org.tr"
        return [Source(f"{host}/etap", c, False), Source(f"{host}/pardus", c, False),
                Source(f"{host}/pardus", f"{c}-deb", False), Source(f"{host}/guvenlik", f"{c}-deb", False)]
    if os_id == "pardus":
        # Pardus 23/25: <kod> + <kod>-deb (Debian aynası) + guvenlik <kod>-deb; Pardus 21: <kod> + guvenlik <kod>.
        host = "depo.pardus.org.tr"
        return [Source(f"{host}/pardus", codename, True), Source(f"{host}/pardus", f"{codename}-deb", True),
                Source(f"{host}/guvenlik", f"{codename}-deb", True), Source(f"{host}/guvenlik", codename, True)]
    if os_id == "raspbian" and arch == "armhf":
        return [Source("raspbian.raspberrypi.com/raspbian", codename, False)]
    return None


def companion_archs(target: tuple[str, str, str]) -> tuple[str, ...]:
    """Depoya ayrıca konacak eş mimari: Pardus amd64 → i386. ETAP tahtalarında wine yüzünden ~240 i386 paketi kurulu
    (2026-12-04 Arge 1); "Multi-Arch: same" kitaplığın (libssl3, libc6…) amd64'ü i386'sıyla aynı sürüme çıkmadıkça apt
    openssh-server'ı kurmuyordu (boş durumla değil, gerçek tahtanın dpkg durumuyla yapılan benzetimde görüldü)."""
    return ("i386",) if target[0] == "pardus" and target[2] == "amd64" else ()


def target_from_facts(facts: dict) -> tuple[str, str, str] | None:
    """Cihaz bilgisinden (ID, kod adı, mimari). Yeni kayıtlarda os_id/os_codename/dpkg_arch; eskilerde PRETTY_NAME (os_name)
    ve uname -m (arch) yorumlanır: "Pardus ETAP GNU/Linux 23 (yirmiuc)" → pardus/etap-yirmiuc."""
    os_id = str(facts.get("os_id") or "").strip().lower()
    codename = str(facts.get("os_codename") or "").strip().lower()
    arch = str(facts.get("dpkg_arch") or "").strip().lower()
    name = str(facts.get("os_name") or "").strip()
    if not os_id and name:
        os_id = name.split()[0].lower()
        m = re.search(r"\(([a-z]+)\)", name)
        if m:
            codename = m.group(1)
        elif os_id == "ubuntu":
            v = re.search(r"\b(\d\d\.\d\d)", name)
            codename = _UBUNTU_CODENAMES.get(v.group(1), "") if v else ""
        elif os_id == "pardus":
            v = re.search(r"\b(\d\d)(?:\.\d+)?\b", name)
            codename = _PARDUS_CODENAMES.get(v.group(1), "") if v else ""
        if os_id == "pardus" and "etap" in name.lower() and codename and not codename.startswith("etap-"):
            codename = "etap-" + codename
    if not arch:
        arch = _UNAME_ARCH.get(str(facts.get("arch") or "").strip(), "")
    if os_id == "raspbian":
        arch = "armhf"    # 32 bit Raspberry Pi OS, 64 bit çekirdekle (uname -m aarch64) de armhf'tir
    target = (os_id, codename, arch)
    return target if valid_target(target) else None


def wanted_targets(conn) -> list[tuple[str, str, str]]:
    """DEFAULT_TARGETS + yönetilen Linux cihazların ve son 180 günde katılım yoklamasının seçtiği deb anahtarlarının
    ("deb/<ID>/<kod adı>/<mimari>", göç 084) desteklenen (ID, kod adı, mimari) değerleri (varsayılanlar önde)."""
    extra = set()
    for row in conn.execute(
            "SELECT facts FROM devices WHERE device_os_family(id) = 'linux' AND facts <> '{}'::jsonb").fetchall():
        t = target_from_facts(row["facts"] or {})
        if t and t not in DEFAULT_TARGETS and sources_for(*t):
            extra.add(t)
    try:
        rows = conn.execute("SELECT DISTINCT pkg_key FROM device_enroll_checks WHERE pkg_key LIKE 'deb/%' "
                            "AND checked_at > now() - interval '180 days'").fetchall()
    except Exception:  # noqa: BLE001 — göç 084 öncesi veritabanı
        rows = []
    for row in rows:
        t = tuple(str(row["pkg_key"]).split("/")[1:])
        if valid_target(t) and t not in DEFAULT_TARGETS and sources_for(*t):
            extra.add(t)
    return list(DEFAULT_TARGETS) + sorted(extra)
