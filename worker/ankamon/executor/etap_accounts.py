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

"""Pardus ETAP hesap özeti: PIN kodu tanımlı hesaplar, grup PIN'leri, parola değiştirmesi bekleyen ve yönetici hesaplar.

Cihaz ayrıntıları ▸ Cihaz ▸ "ETAP hesapları" bölümü bunu gösterir (kullanıcı isteği 2026-12-04; frontend
ui.network.EtapAccounts). Ayrı bir SSH bağlantısı açılmaz: "accounts" görevinin (executor/accounts.py) hesap listesi
betiği, /etc/os-release'i ETAP olan cihazda DEVICE_SCRIPT'i de aynı turda çalıştırır. Sonuç hesap listesinin
öğelerine (pin / pw_change / admin) ve devices.facts.accounts_etap'a (özet) yazılır, hesap listesiyle aynı 24 saat
önbellekle (accounts.CACHE_SECONDS).

PIN girişinin kuralı ETAP'ın kendi PAM modülünden birebir alındı (/usr/libexec/pam_otp.py; /etc/pam.d/common-auth'ta
"auth sufficient pam_python.so /usr/libexec/pam_otp.py" — Arge 2'de 2026-12-04 okundu):
  - /etc/otp-secrets.json (root:root 0600): {"<kullanıcı>": "<BASE32 TOTP anahtarı>", "@<grup>": "<anahtar>"}.
    TiHA'nın "PIN anahtarları" adımı (m03, eta-otp-cli uyumlu) yazar; ortak "@ogretmenler" grup anahtarı da onun işi.
  - Kullanıcı ya kendi adındaki anahtarla ya da EK üyesi olduğu (grp gr_mem — birincil grup sayılmaz) grubun
    "@<grup>" anahtarıyla 6 haneli zaman tabanlı kodu girer.
  - Dosyada cihazda hesabı/grubu olmayan anahtarlar da bulunabilir (hesap silinmiş ya da liste başka cihazdan
    gelmiş — Arge 2'de 167 anahtarın 130'u böyle): bunlarla kimse giremez, ayrı sayılır.
GİZLİLİK: anahtar DEĞERLERİ cihazdan çıkmaz. DEVICE_SCRIPT dosyayı cihazda açar, yalnız anahtar ADLARINI hesap/grup
adlarıyla karşılaştırır ve sayıları + hesap adlarını yazar. Sunucu tarafında parse() yalnız beklenen alanları,
doğrulanmış biçimde alır (cihazdan gelen veri güvenilmez).

Diğer alanlar:
  - pw_change: /var/lib/eta/expire-uid/<uid> var — ETAP QR girişiyle açılan hesaba konur, oturum açılışında parola
    değiştirme penceresi açılır (bkz. eta-qr-login, eta-password-changer).
  - admin: sudo grubunun (ek ya da birincil) üyesi.
USB ile giriş anahtarı USB belleğin kendisinde durur (eta-usb-login cihaza kayıt yazmaz): sayılamaz, gösterilmez.
"""

from __future__ import annotations

import json
import re

# Hesap listesi betiğinin çıktısında özet satırının öneki (hesap satırları "<ad>\t<tam ad>\t<kilit>").
MARKER = "ANKAMON_ETAP\t"

# Cihazda çalışan program: yalnız ADLARI ve SAYILARI yazar, anahtar değerlerini asla (bkz. modül notu).
# Hesap tanımı accounts._LIST_SCRIPT'teki awk süzgeciyle aynı: UID 1000-59999, kabuğu nologin/false olmayan.
DEVICE_SCRIPT = r"""
import grp, json, os, pwd
out = {"pin_auth": False, "pin_file": "yok", "group_pins": {}, "orphan_pins": 0, "accounts": {}}
try:
    with open("/etc/pam.d/common-auth") as f:
        out["pin_auth"] = any("pam_otp" in s and not s.lstrip().startswith("#") for s in f)
except OSError:
    pass
keys = set()
if os.path.exists("/etc/otp-secrets.json"):
    try:
        with open("/etc/otp-secrets.json") as f:
            data = json.load(f)
        keys = {k for k, v in data.items() if isinstance(k, str) and isinstance(v, str) and v}
        out["pin_file"] = "var"
    except Exception:
        out["pin_file"] = "bozuk"
    data = None
users = pwd.getpwall()
humans = [p for p in users if 1000 <= p.pw_uid < 60000 and not p.pw_shell.endswith(("nologin", "false"))]
names = {p.pw_name for p in humans}
groups = grp.getgrall()
pin_members = set()
sudo = set()
for g in groups:
    if "@" + g.gr_name in keys:
        members = [u for u in g.gr_mem if u in names]
        out["group_pins"][g.gr_name] = len(members)
        pin_members.update(members)
    if g.gr_name == "sudo":
        sudo = set(g.gr_mem) | {p.pw_name for p in humans if p.pw_gid == g.gr_gid}
all_users = {p.pw_name for p in users}
all_groups = {g.gr_name for g in groups}
out["orphan_pins"] = sum(1 for k in keys if (k[1:] not in all_groups if k.startswith("@") else k not in all_users))
for p in humans:
    a = {}
    if p.pw_name in keys:
        a["pin"] = "own"
    elif p.pw_name in pin_members:
        a["pin"] = "group"
    if os.path.exists("/var/lib/eta/expire-uid/%d" % p.pw_uid):
        a["pw_change"] = True
    if p.pw_name in sudo:
        a["admin"] = True
    if a:
        out["accounts"][p.pw_name] = a
print("ANKAMON_ETAP\t" + json.dumps(out))
"""

# Hesap listesi betiğine eklenen parça: yalnız Pardus ETAP'ta ve python3 varsa çalışır (ETAP'ta her zaman var). Hata hesap
# listesini düşürmez ("|| :" — betiğin çıkış kodu 0 kalır; özet satırı yoksa özet None olur).
SHELL_PART = (
    "\nif grep -qi etap /etc/os-release 2>/dev/null && command -v python3 >/dev/null 2>&1; then\n"
    "python3 - <<'ANKAMON_ETAP_PY' || :\n" + DEVICE_SCRIPT.strip("\n") + "\nANKAMON_ETAP_PY\nfi\n"
)

_PIN_FILE_STATES = ("var", "yok", "bozuk")
_MAX_GROUPS = 64
_MAX_COUNT = 1_000_000


def _is_count(value) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and 0 <= value < _MAX_COUNT


def parse(text: str, name_re: re.Pattern) -> tuple[dict, dict] | None:
    """MARKER'dan sonraki JSON → (özet, {hesap: bayraklar}); bozuksa None. name_re: accounts.USERNAME_RE.

    Özet: {"pin_auth": bool, "pin_file": "var"|"yok"|"bozuk", "group_pins": {grup: üye hesap sayısı}, "orphan_pins": int}.
    Bayraklar: {"pin": "own"|"group", "pw_change": True, "admin": True} (yalnız doğru olanlar)."""
    try:
        raw = json.loads(text)
    except ValueError:
        return None
    if not isinstance(raw, dict):
        return None
    groups = raw.get("group_pins") if isinstance(raw.get("group_pins"), dict) else {}
    summary = {
        "pin_auth": raw.get("pin_auth") is True,
        "pin_file": raw.get("pin_file") if raw.get("pin_file") in _PIN_FILE_STATES else "bozuk",
        "group_pins": {g: n for g, n in list(groups.items())[:_MAX_GROUPS]
                       if isinstance(g, str) and name_re.match(g) and _is_count(n)},
        "orphan_pins": raw.get("orphan_pins") if _is_count(raw.get("orphan_pins")) else 0,
    }
    flags = {}
    accounts = raw.get("accounts") if isinstance(raw.get("accounts"), dict) else {}
    for name, a in accounts.items():
        if not isinstance(name, str) or not name_re.match(name) or not isinstance(a, dict):
            continue
        f = {}
        if a.get("pin") in ("own", "group"):
            f["pin"] = a["pin"]
        for key in ("pw_change", "admin"):
            if a.get(key) is True:
                f[key] = True
        if f:
            flags[name] = f
    return summary, flags


def annotate(accounts: list[dict], flags: dict) -> None:
    """Hesap listesinin öğelerine bayrakları ekler (listede olmayan ada ait bayrak yok sayılır)."""
    for acc in accounts:
        acc.update(flags.get(acc["name"], {}))
