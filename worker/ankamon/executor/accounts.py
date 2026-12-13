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

"""Cihazdaki kullanıcı hesaplarını listeler ve seçilen hesapla cihazda grafik oturum açar.

Cihazlar/Ekranlar sağ menüsü "Oturum aç" (bkz. frontend ui/DeviceOps.js loginMenu) iki görev türü kullanır:
  - "accounts": tek cihazdan hesap listesi (UID 1000-59999, kabuğu nologin/false olmayan yerel
    hesaplar; GECOS'un ilk alanı tam ad; Ankamon'ca kilitli hesapta "locked": true — bkz. actions/user-lock).
    Eklentiler betiğe kendi parçalarını ekleyebilir (ankamon.ext.account_probes — ör. dağıtıma özgü PIN/hesap
    durumları): öğelere bayrak, devices.facts'e özet anahtarı. Sonuç devices.facts'e (accounts + accounts_at +
    eklenti özetleri) yazılır, CACHE_SECONDS boyunca aynı cihaza tekrar bağlanılmaz (görevin "refresh" parametresi
    önbelleği atlar).
    Çoklu seçimde menü listeyi ilk cihazdan alır.
  - "logout" ("Oturumu kapat"): seat0'daki kullanıcı oturumunu loginctl ile sonlandırır (kullanıcı adı
    verilirse o kullanıcının oturumunu — Oturumlar grid'i; verilmezse etkin olanı).
  - "lock" ("Oturumu kilitle"): LightDM'in Seat.Lock'u (= ETAP'ın `dm-tool lock`'u): kullanıcı oturumu
    ve süreçleri kendi VT'sinde AÇIK kalır, seat0'da giriş ekranı (greeter) açılır.
  - "login": LightDM'in tek seferlik otomatik oturumuyla (autologin) hesabı parolasız açar:
    /etc/lightdm/lightdm.conf.d'ye geçici bir autologin dosyası yazılır, lightdm yeniden başlatılır
    (yalnız seat0'da kullanıcı oturumu yokken), oturum görünür görünmez dosya silinir — cihaz sonraki
    açılışında yine normal giriş ekranıyla gelir. Açık oturum varsa onun yerine kullanıcı değiştirilir
    (bkz. _LOGIN_SCRIPT notu) — mevcut oturum kapanmaz. ETAP'ta /etc/pam.d/lightdm-autologin
    yalnız root'u reddeder, parola istemez.

Kullanıcı adı betiğe metin olarak gömülür: hem API'de hem burada USERNAME_RE ile doğrulanır.
"""

from __future__ import annotations

import json
import re

from .. import ext
from . import ansible_gate, session_family

CACHE_SECONDS = 24 * 3600

USERNAME_RE = re.compile(r"^[a-z_][a-z0-9_.-]{0,31}$")

# Üçüncü sütun: hesap Ankamon'ca kilitli mi (kilit kaydı var mı — bkz. actions/user-lock); "Oturum aç" listesi kilitliyi işaretler.
# Ardından eklentilerin parçaları (ext.account_probes): her biri kendi önekli tek satırını yazar.
_LIST_SCRIPT = r"""
L=" $(ls /var/lib/ankamon/kilitli-hesaplar 2>/dev/null | tr '\n' ' ') "
getent passwd | awk -F: -v l="$L" '$3 >= 1000 && $3 < 60000 && $7 !~ /(nologin|false)$/ {split($5, g, ","); print $1 "\t" g[1] "\t" (index(l, " " $1 " ") ? 1 : 0)}'
"""

# Eklentilerin öğelere ekleyebileceği bayraklar (cihazdan gelen veri güvenilmez: yalnız bunlar; değer True ya da kısa
# küçük harfli bir sözcük — ör. pin: "own" | "group").
_PROBE_FLAGS = ("pin", "pw_change", "admin")
_FLAG_WORD_RE = re.compile(r"^[a-z_]{1,16}$")


def _list_script() -> str:
    return _LIST_SCRIPT + "".join(p.get("shell") or "" for p in ext.account_probes())


def probe_facts() -> list[str]:
    """Eklentilerin hesap listesiyle yazdığı facts anahtarları (önbellek bunlar da varsa geçerli)."""
    return [p["fact"] for p in ext.account_probes()]

# seat0'daki kullanıcı oturumlarından birini seçer: U verilmişse onunkini, yoksa ETKİN olanı (birden çok
# oturum olabilir — kullanıcı değiştirilince öncekiler arka planda kalır), o da yoksa ilkini. Kilitliyken
# açılan giriş ekranı "lightdm" oturumudur, sayılmaz. Çıktı: "<oturum> <kullanıcı> <Active>" ya da boş.
_PICK_SESSION = r"""
pick_session() {
    first=""
    for s in $(loginctl list-sessions --no-legend 2>/dev/null | awk -v u="$1" '$4 == "seat0" && $3 != "lightdm" && (u == "" || $3 == u) {print $1}'); do
        n=$(loginctl show-session "$s" -p Name --value 2>/dev/null)
        a=$(loginctl show-session "$s" -p Active --value 2>/dev/null)
        [ "$a" = yes ] && { echo "$s $n yes"; return; }
        [ -z "$first" ] && first="$s $n no"
    done
    echo "$first"
}
"""

# loginctl list-sessions sütunları (systemd 252): SESSION UID USER SEAT TTY.
#
# İki yol:
#  - seat0'da kullanıcı oturumu YOKSA (yalnız giriş ekranı): tek seferlik autologin dosyası + lightdm
#    yeniden başlatma (kaybedilecek oturum yok).
#  - VARSA: "kullanıcı değiştir" — LightDM Seat.SwitchToUser; mevcut oturum(lar) ve süreçleri kendi
#    VT'sinde arka planda yaşamaya devam eder. SwitchToUser hedefin parolasını "lightdm" PAM servisiyle
#    sorar; parolasız geçiş için /etc/pam.d/lightdm'in başına (pam_nologin'den sonra) YALNIZ bu
#    kullanıcıya özel, "# ankamon-switch" işaretli geçici bir satır eklenir ve oturum etkinleşir
#    etkinleşmez silinir (trap + SSH koparsa bile 60 sn sonra silen bağımsız emniyet süreci).
#    Kullanıcı onayı: 2026-10-14.
_LOGIN_SCRIPT = _PICK_SESSION + r"""
set -u
U='{user}'
uid=$(id -u "$U" 2>/dev/null) || { echo "Hesap bulunamadı: $U"; exit 2; }
[ "$uid" -ge 1000 ] || { echo "Sistem hesabıyla oturum açılamaz: $U"; exit 2; }
active_of() {
    for s in $(loginctl list-sessions --no-legend 2>/dev/null | awk -v u="$1" '$3 == u && $4 == "seat0" {print $1}'); do
        [ "$(loginctl show-session "$s" -p Active --value 2>/dev/null)" = yes ] && { echo "$s"; return; }
    done
}
if [ -n "$(active_of "$U")" ]; then
    echo "$U zaten bu cihazda oturum açmış ve ekranda — bir şey yapılmadı."
    exit 0
fi
sess=$(awk -F= '/^(XSession|Session)=/ && $2 != "" {print $2; exit}' "/var/lib/AccountsService/users/$U" 2>/dev/null)
[ -n "$sess" ] && [ -e "/usr/share/xsessions/$sess.desktop" ] || sess=""

wait_active() {
    for i in $(seq 1 45); do
        s=$(active_of "$U")
        if [ -n "$s" ]; then
            echo "Oturum açıldı: $U (oturum $s, $i sn)."
            return 0
        fi
        sleep 1
    done
    echo "Oturum 45 sn içinde açılmadı — ayrıntı: /var/log/lightdm/lightdm.log"
    return 1
}

cur=$(pick_session '')
if [ -n "$cur" ]; then
    set -- $cur
    echo "Kullanıcı değiştiriliyor: $2 oturumu arka planda açık kalır (programları kapanmaz)."
    PAM=/etc/pam.d/lightdm
    seat=$(busctl --system tree --list org.freedesktop.DisplayManager 2>/dev/null | grep -m1 '/Seat[0-9]*$')
    [ -n "$seat" ] || { echo "LightDM D-Bus koltuğu bulunamadı (lightdm çalışıyor mu?)."; exit 1; }
    [ -f "$PAM" ] || { echo "$PAM bulunamadı."; exit 1; }
    unpatch() { sed -i '/# ankamon-switch$/d' "$PAM"; }
    unpatch
    trap unpatch EXIT HUP INT TERM
    setsid sh -c "sleep 60; sed -i '/# ankamon-switch\$/d' $PAM" >/dev/null 2>&1 </dev/null &
    sed -i "0,/^auth .*pam_nologin\.so.*/s//&\nauth [success=done default=ignore] pam_succeed_if.so quiet user = $U # ankamon-switch/" "$PAM"
    grep -q '# ankamon-switch$' "$PAM" || { echo "Parolasız geçiş hazırlanamadı ($PAM)."; exit 1; }
    busctl --system call org.freedesktop.DisplayManager "$seat" org.freedesktop.DisplayManager.Seat SwitchToUser ss "$U" "$sess" \
        || { echo "Kullanıcı değiştirilemedi (LightDM Seat.SwitchToUser)."; exit 1; }
    wait_active; rc=$?
    unpatch
    exit $rc
fi

CONF=/etc/lightdm/lightdm.conf.d/99-ankamon-oturum-ac.conf
mkdir -p /etc/lightdm/lightdm.conf.d
{
    echo "[Seat:*]"
    echo "autologin-user=$U"
    echo "autologin-user-timeout=0"
    [ -n "$sess" ] && echo "autologin-session=$sess"
} > "$CONF"
trap 'rm -f "$CONF"' EXIT
echo "Giriş yöneticisi (lightdm) yeniden başlatılıyor, $U için otomatik oturum açılıyor…"
systemctl restart lightdm || { echo "lightdm yeniden başlatılamadı."; exit 1; }
wait_active
"""

# "Oturumu kapat": seçilen kullanıcı oturumunu sonlandırır; etkin oturumsa lightdm giriş ekranına döner.
# Çıktının İLK satırı kapatılan kullanıcının adıdır (yoksa boş) — arayüz önizleme kutucuğunda bunu kullanır.
_LOGOUT_SCRIPT = _PICK_SESSION + r"""
set -u
line=$(pick_session '{user}')
if [ -z "$line" ]; then
    echo ""
    echo "Açık kullanıcı oturumu yok — bir şey yapılmadı."
    exit 0
fi
set -- $line
s=$1
u=$2
echo "$u"
loginctl terminate-session "$s" || { echo "Oturum sonlandırılamadı (loginctl terminate-session $s)."; exit 1; }
for i in $(seq 1 20); do
    st=$(loginctl show-session "$s" -p State --value 2>/dev/null)
    if [ -z "$st" ] || [ "$st" = closing ]; then
        echo "Oturum kapatıldı: $u (oturum $s, ${i} sn)."
        exit 0
    fi
    sleep 1
done
echo "Oturum 20 sn içinde kapanmadı: $u (oturum $s)."
exit 1
"""

# "Oturumu kilitle": LightDM Seat.Lock (ETAP'ta `dm-tool lock` ile aynı; dm-tool XDG_SEAT_PATH ister,
# SSH'de yok — doğrudan D-Bus). Oturum AÇIK kalır, seat0'da greeter etkinleşir. Çıktının İLK satırı
# kilitlenen kullanıcının adıdır (yoksa boş). Açık oturum yoksa hiçbir şey yapılmaz ve ileti de yazılmaz (kullanıcı isteği
# 2026-11-11: oturumsuz cihazda "bir şey yapılmadı" iletisi istenmiyor; arayüz bu cihazları zaten göndermez).
_LOCK_SCRIPT = _PICK_SESSION + r"""
set -u
line=$(pick_session '{user}')
if [ -z "$line" ]; then
    exit 0
fi
set -- $line
s=$1
u=$2
echo "$u"
if [ "$3" != yes ]; then
    echo "$u oturumu zaten etkin değil (ekran kilitli ya da başka kullanıcıya geçilmiş) — bir şey yapılmadı."
    exit 0
fi
seat=$(busctl --system tree --list org.freedesktop.DisplayManager 2>/dev/null | grep -m1 '/Seat[0-9]*$')
[ -n "$seat" ] || { echo "LightDM D-Bus koltuğu bulunamadı (lightdm çalışıyor mu?)."; exit 1; }
busctl --system call org.freedesktop.DisplayManager "$seat" org.freedesktop.DisplayManager.Seat Lock \
    || { echo "Kilitlenemedi (LightDM Seat.Lock)."; exit 1; }
for i in $(seq 1 15); do
    if [ "$(loginctl show-session "$s" -p Active --value 2>/dev/null)" != yes ]; then
        echo "Oturum kilitlendi: $u (oturum açık kalır, cihaz giriş ekranında; ${i} sn)."
        exit 0
    fi
    sleep 1
done
echo "Oturum 15 sn içinde kilitlenmedi: $u (oturum $s)."
exit 1
"""

_SSH_OPTS = [
    "-T",
    "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null", "-o", "LogLevel=ERROR",
    "-o", "PubkeyAuthentication=no", "-o", "PreferredAuthentications=password,keyboard-interactive",
]


def _ssh(device: dict, user: str, password: str, script: str, timeout: int, stdin: bytes | None = None) -> dict:
    """Tek cihazda tek seferlik komut — Ansible ile, SSH güveni süzgecinden (executor/ansible_gate; kullanıcı isteği
    2026-12-09). stdin: uzak komutun standart girdisi (ör. Windows'ta komut satırına sığmayan betik —
    executor/open_url_windows.py); verilirse ankamon_stdin_raw eylemiyle gider."""
    if not device.get("ip"):
        return {"status": "unreachable", "rc": None, "output": "Cihazın IP adresi yok."}
    res = ansible_gate.run_one(device, user, password, command=script, timeout=timeout, connect_timeout=min(timeout, 8),
                               stdin=stdin)
    return gate_result(res, timeout)


def gate_result(res: dict, timeout: int) -> dict:
    """ansible_gate sonucunu bu modülün eski sözleşmesine çevirir: {"status", "rc", "output"}; rc 5 = parola reddedildi,
    255 = bağlantı kurulamadı (stderr), aksi hâlde output = stdout."""
    if res["status"] == "timeout":
        return {"status": "failed", "rc": None, "output": f"Zaman aşımı ({timeout} sn)."}
    rc = res["rc"]
    if rc == 5:
        return {"status": "unreachable", "rc": 5, "output": "Uzaktan yönetim bağlantısında parola reddedildi."}
    if rc == 255 or res["status"] == "unreachable":
        return {"status": "unreachable", "rc": 255, "output": res["stderr"] or "Uzaktan yönetim bağlantısı kurulamadı."}
    if rc is None:
        return {"status": "failed", "rc": None, "output": res["output"]}
    return {"status": "ok" if rc == 0 else "failed", "rc": rc, "output": res["stdout"].strip()}


def list_accounts(device: dict, user: str, password: str, family: str | None = None, disabled=frozenset()) -> dict:
    """Döner: {"status", "rc", "output", "extra_facts"} — başarılıysa output [{name, full_name, locked?, pin?, pw_change?,
    admin?}] JSON'u (ada göre sıralı); extra_facts: eklenti parçalarının özetleri {facts anahtarı: özet | None} (parça
    satırını yazmadıysa — ör. dağıtım uymuyor — None). family: Linux dışında eklentinin "accounts" betiği aynı satır
    biçimiyle (executor/session_family — Windows: Get-LocalUser; kullanıcı isteği 2026-12-10); eklenti parçaları Linux içindir."""
    windows = bool(family and family != "linux")
    probes = [] if windows else ext.account_probes()
    if windows:
        res = session_family.run(device, user, password, family, "accounts", timeout=30, disabled=disabled)
    else:
        res = _ssh(device, user, password, _list_script(), timeout=15)
    if res["status"] != "ok":
        return res
    accounts = []
    parsed: dict[str, tuple] = {}
    for line in res["output"].splitlines():
        probe = next((p for p in probes if line.startswith(p["marker"])), None)
        if probe is not None:
            try:
                parsed[probe["fact"]] = probe["parse"](line[len(probe["marker"]):], USERNAME_RE)
            except Exception:  # noqa: BLE001 — eklentinin çözümleyici hatası hesap listesini düşürmesin
                parsed[probe["fact"]] = None
            continue
        name, _, rest = line.partition("\t")
        full, _, locked = rest.partition("\t")
        if session_family.name_valid(family, name) if windows else USERNAME_RE.match(name):
            acc = {"name": name, "full_name": full.strip() or None}
            if locked.strip() == "1":
                acc["locked"] = True
            accounts.append(acc)
    accounts.sort(key=lambda a: (a["full_name"] or a["name"]).casefold())
    extra = {p["fact"]: None for p in ext.account_probes()}   # Windows'ta da anahtar yazılır (önbellek tam sayılsın)
    by_name = {a["name"]: a for a in accounts}
    for fact, result in parsed.items():
        if not result:
            continue
        summary, flags = result
        extra[fact] = summary
        for name, values in (flags or {}).items():
            acc = by_name.get(name)
            if acc is None:
                continue
            for key in _PROBE_FLAGS:
                value = values.get(key)
                if value is True or (isinstance(value, str) and _FLAG_WORD_RE.match(value)):
                    acc[key] = value
    return {"status": "ok", "rc": 0, "output": json.dumps(accounts, ensure_ascii=False), "extra_facts": extra}


def cached(conn, device_id: int, cutoff_ts: int) -> list | None:
    """Önbellekteki hesap listesi; yoksa/eskiyse None. Eklenti özet anahtarlarından biri eksik kayıt (eklenti sonradan
    kurulduysa) da eski sayılır: eklentinin bilgisi bir kez cihazdan okunsun (uymayan cihazda değeri null'dur)."""
    row = conn.execute("SELECT facts FROM devices WHERE id = %s", (device_id,)).fetchone()
    facts = (row or {}).get("facts") or {}
    if ((facts.get("accounts_at") or 0) < cutoff_ts or not isinstance(facts.get("accounts"), list)
            or any(key not in facts for key in probe_facts())):
        return None
    return facts["accounts"]


def invalidate(conn, device_id: int) -> None:
    """Hesap listesi önbelleğini düşürür (ör. "Kullanıcı sil" sonrası): sonraki istek cihazdan yeniden okur."""
    keys = ["accounts", "accounts_at", *probe_facts()]
    conn.execute("UPDATE devices SET facts = facts - %s::text[] WHERE id = %s", (keys, device_id))


def store(conn, device_id: int, accounts: list, ts: int, extra_facts: dict | None = None) -> None:
    """extra_facts: list_accounts'un eklenti özetleri (uymayan cihazda None — anahtar yine yazılır, bkz. cached)."""
    conn.execute("UPDATE devices SET facts = facts || %s::jsonb WHERE id = %s",
                 (json.dumps({"accounts": accounts, "accounts_at": ts, **(extra_facts or {})}, ensure_ascii=False), device_id))


def login(device: dict, user: str, password: str, username: str, family: str | None = None, disabled=frozenset(),
          account_password: str = "") -> dict:
    # Linux dışı (Windows; kullanıcı isteği 2026-12-13): hesabın parolası Ankamon'da tutulmaz — kullanıcı her «Oturum aç»ta girer
    # (account_password: görev parametresi, görev bitince silinir) ve eklentinin login betiğine ANKAMON_PAROLA ile gider.
    if family and family != "linux":
        username = username or ""
        if not session_family.name_valid(family, username):
            return {"status": "failed", "rc": None, "output": "Geçersiz kullanıcı adı."}
        res = session_family.run(device, user, password, family, "login",
                                 env={"ANKAMON_KULLANICI": username, "ANKAMON_PAROLA": account_password or ""},
                                 timeout=150, disabled=disabled)
        if res["rc"] == 3:      # betik "parola gerekir" dedi: durum açık yazılsın
            res["status"] = "failed"
        return res
    if not USERNAME_RE.match(username or ""):
        return {"status": "failed", "rc": None, "output": "Geçersiz kullanıcı adı."}
    return _ssh(device, user, password, _LOGIN_SCRIPT.replace("{user}", username), timeout=75)


def _target(username: str | None) -> str | None:
    """Kullanıcı adı betiğe gömülür: boş (= etkin oturum) ya da USERNAME_RE'ye uyan bir ad; değilse None."""
    username = username or ""
    return username if not username or USERNAME_RE.match(username) else None


def _family_session(device: dict, user: str, password: str, family: str, name: str, username: str | None,
                    disabled) -> dict:
    """Linux dışı aile: eklentinin logout/lock betiği; kullanıcı adı ANKAMON_KULLANICI ile (boş = etkin oturum)."""
    username = username or ""
    if username and not session_family.name_valid(family, username):
        return {"status": "failed", "rc": None, "output": "Geçersiz kullanıcı adı."}
    return session_family.run(device, user, password, family, name, env={"ANKAMON_KULLANICI": username}, timeout=40,
                              disabled=disabled)


def logout(device: dict, user: str, password: str, username: str | None = None, family: str | None = None,
           disabled=frozenset()) -> dict:
    if family and family != "linux":
        return _family_session(device, user, password, family, "logout", username, disabled)
    target = _target(username)
    if target is None:
        return {"status": "failed", "rc": None, "output": "Geçersiz kullanıcı adı."}
    return _ssh(device, user, password, _LOGOUT_SCRIPT.replace("{user}", target), timeout=40)


def lock(device: dict, user: str, password: str, username: str | None = None, family: str | None = None,
         disabled=frozenset()) -> dict:
    if family and family != "linux":
        return _family_session(device, user, password, family, "lock", username, disabled)
    target = _target(username)
    if target is None:
        return {"status": "failed", "rc": None, "output": "Geçersiz kullanıcı adı."}
    return _ssh(device, user, password, _LOCK_SCRIPT.replace("{user}", target), timeout=30)
