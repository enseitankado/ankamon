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

"""Cihaz yönetici hesapları listesi (kullanıcı isteği 2026-12-21; PHP Core\\DeviceAdminAccounts ile aynı biçim).

settings.admin_accounts = [{id, os: linux|windows|all, service: ssh|samba, user, password}] — liste sırası önceliktir. Eski üç
anahtar (ssh_access, windows_admin_access, samba_access) listenin birincil hesaplarıdır ve onları okuyan kod değişmedi; bu
modül listenin TAMAMINI isteyenler içindir: onaylı cihazı otomatik istemci yapma (executor/client_lifecycle.py) ve Samba
paylaşım taraması (netscan). Liste hiç kaydedilmemişse eski üç anahtardan türetilir.
"""

from __future__ import annotations

OS = ("linux", "macos", "windows", "all")   # macos: kullanıcı isteği 2026-12-25
SERVICES = ("ssh",)  # samba türü kaldırıldı (kullanıcı isteği 2026-12-24)
_LEGACY = (("ssh_access", "linux", "ssh", "root"), ("windows_admin_access", "windows", "ssh", "Administrator"))


def _value(conn, key: str):
    row = conn.execute("SELECT value FROM settings WHERE key = %s", (key,)).fetchone()
    return row["value"] if row else None


def accounts(conn) -> list[dict]:
    """Bütün hesaplar (parolalarıyla), liste sırasıyla."""
    stored = _value(conn, "admin_accounts")
    if isinstance(stored, list):
        return [{"id": str(a.get("id") or ""), "os": a["os"], "service": a["service"], "user": str(a.get("user") or ""),
                 "password": str(a.get("password") or "")}
                for a in stored if isinstance(a, dict) and a.get("os") in OS and a.get("service") in SERVICES]
    out = []
    for key, os_name, service, default_user in _LEGACY:
        value = _value(conn, key) or {}
        out.append({"id": key, "os": os_name, "service": service, "user": value.get("user") or default_user,
                    "password": value.get("password") or ""})
    return out


def account_os(family: str | None) -> str:
    """Cihazın işletim sistemi ailesinin hesap listesindeki karşılığı: windows → windows, macos → macos, öteki her şey (Linux,
    bilinmeyen) → linux (eski ssh_access'in kapsamı)."""
    return family if family in ("windows", "macos") else "linux"


def _matches(account_os_name: str, want: str) -> bool:
    """Hesap bu ailede denenir mi: kendi ailesi ve «Tüm sistemler»; macOS'ta ayrıca Linux hesapları (macOS 2026-12-25'e dek
    «Linux / macOS» seçeneğindeydi, o hesaplar "linux" olarak kayıtlı)."""
    return account_os_name in (want, "all") or (want == "macos" and account_os_name == "linux")


def for_family(conn, family: str | None, service: str) -> list[tuple[str, str]]:
    """Bu aile ve servis için denenecek (kullanıcı, parola) çiftleri — sırayla, parolası olanlar, yinelenmeden."""
    want = account_os(family)
    seen, out = set(), []
    for a in accounts(conn):
        if a["service"] != service or not _matches(a["os"], want) or not a["password"] or not a["user"]:
            continue
        pair = (a["user"], a["password"])
        if pair not in seen:
            seen.add(pair)
            out.append(pair)
    return out
