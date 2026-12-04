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
    Pardus ETAP'ta aynı turda PIN/grup PIN'i, parola değiştirme işareti ve sudo üyeliği de okunur (öğelerde
    "pin"/"pw_change"/"admin", özet facts.accounts_etap — bkz. executor/etap_accounts.py; anahtar değerleri okunmaz).
    Sonuç devices.facts'e (accounts + accounts_at + accounts_etap) yazılır, CACHE_SECONDS boyunca aynı cihaza tekrar
    bağlanılmaz (görevin "refresh" parametresi önbelleği atlar — Cihaz ayrıntıları ▸ ETAP hesapları ▸ Yenile).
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
import os
import re
import subprocess

from . import etap_accounts

CACHE_SECONDS = 24 * 3600

USERNAME_RE = re.compile(r"^[a-z_][a-z0-9_.-]{0,31}$")

# Üçüncü sütun: hesap Ankamon'ca kilitli mi (kilit kaydı var mı — bkz. actions/user-lock); "Oturum aç" listesi kilitliyi işaretler.
# Ardından yalnız Pardus ETAP'ta tek özet satırı (etap_accounts.MARKER — PIN ve hesap durumları).
_LIST_SCRIPT = r"""
L=" $(ls /var/lib/ankamon/kilitli-hesaplar 2>/dev/null | tr '\n' ' ') "
getent passwd | awk -F: -v l="$L" '$3 >= 1000 && $3 < 60000 && $7 !~ /(nologin|false)$/ {split($5, g, ","); print $1 "\t" g[1] "\t" (index(l, " " $1 " ") ? 1 : 0)}'
""" + etap_accounts.SHELL_PART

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
    """stdin: uzak komutun standart girdisi (ör. Windows'ta komut satırına sığmayan betik — executor/open_url_windows.py);
    verilmezse eskisi gibi dokunulmaz."""
    if not device.get("ip"):
        return {"status": "unreachable", "rc": None, "output": "Cihazın IP adresi yok."}
    cmd = ["sshpass", "-e", "ssh", *_SSH_OPTS, "-o", f"ConnectTimeout={min(timeout, 8)}",
           f"{user}@{device['ip']}", script]
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "SSHPASS": password}
    try:
        proc = subprocess.run(cmd, input=stdin, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env, timeout=timeout)
    except subprocess.TimeoutExpired:
        return {"status": "failed", "rc": None, "output": f"Zaman aşımı ({timeout} sn)."}
    out = proc.stdout.decode("utf-8", "replace").strip()
    if proc.returncode == 5:
        return {"status": "unreachable", "rc": 5, "output": "SSH parolası reddedildi."}
    if proc.returncode == 255:
        err = proc.stderr.decode("utf-8", "replace").strip()
        return {"status": "unreachable", "rc": 255, "output": err or "SSH bağlantısı kurulamadı."}
    return {"status": "ok" if proc.returncode == 0 else "failed", "rc": proc.returncode, "output": out}


def list_accounts(device: dict, user: str, password: str) -> dict:
    """Döner: {"status", "rc", "output", "etap"} — başarılıysa output [{name, full_name, locked?, pin?, pw_change?, admin?}]
    JSON'u (ada göre sıralı); etap: Pardus ETAP özeti (bkz. etap_accounts.parse) ya da ETAP değilse/okunamadıysa None."""
    res = _ssh(device, user, password, _LIST_SCRIPT, timeout=15)
    if res["status"] != "ok":
        return res
    accounts = []
    etap = None
    for line in res["output"].splitlines():
        if line.startswith(etap_accounts.MARKER):
            etap = etap_accounts.parse(line[len(etap_accounts.MARKER):], USERNAME_RE)
            continue
        name, _, rest = line.partition("\t")
        full, _, locked = rest.partition("\t")
        if USERNAME_RE.match(name):
            acc = {"name": name, "full_name": full.strip() or None}
            if locked.strip() == "1":
                acc["locked"] = True
            accounts.append(acc)
    accounts.sort(key=lambda a: (a["full_name"] or a["name"]).casefold())
    summary = None
    if etap is not None:
        summary, flags = etap
        etap_accounts.annotate(accounts, flags)
    return {"status": "ok", "rc": 0, "output": json.dumps(accounts, ensure_ascii=False), "etap": summary}


def cached(conn, device_id: int, cutoff_ts: int) -> list | None:
    """Önbellekteki hesap listesi; yoksa/eskiyse None. accounts_etap anahtarı olmayan kayıt (2026-12-04 öncesi sürümün
    yazdığı) da eski sayılır: ETAP PIN bilgisi bir kez cihazdan okunsun (ETAP olmayan cihazda değeri null'dur)."""
    row = conn.execute("SELECT facts FROM devices WHERE id = %s", (device_id,)).fetchone()
    facts = (row or {}).get("facts") or {}
    if ((facts.get("accounts_at") or 0) < cutoff_ts or not isinstance(facts.get("accounts"), list)
            or "accounts_etap" not in facts):
        return None
    return facts["accounts"]


def invalidate(conn, device_id: int) -> None:
    """Hesap listesi önbelleğini düşürür (ör. "Kullanıcı sil" sonrası): sonraki istek cihazdan yeniden okur."""
    conn.execute("UPDATE devices SET facts = facts - 'accounts' - 'accounts_at' - 'accounts_etap' WHERE id = %s", (device_id,))


def store(conn, device_id: int, accounts: list, ts: int, etap: dict | None = None) -> None:
    """etap: list_accounts'un "etap" özeti (ETAP değilse None — anahtar yine yazılır, bkz. cached)."""
    conn.execute("UPDATE devices SET facts = facts || %s::jsonb WHERE id = %s",
                 (json.dumps({"accounts": accounts, "accounts_at": ts, "accounts_etap": etap}, ensure_ascii=False), device_id))


def login(device: dict, user: str, password: str, username: str) -> dict:
    if not USERNAME_RE.match(username or ""):
        return {"status": "failed", "rc": None, "output": "Geçersiz kullanıcı adı."}
    return _ssh(device, user, password, _LOGIN_SCRIPT.replace("{user}", username), timeout=75)


def _target(username: str | None) -> str | None:
    """Kullanıcı adı betiğe gömülür: boş (= etkin oturum) ya da USERNAME_RE'ye uyan bir ad; değilse None."""
    username = username or ""
    return username if not username or USERNAME_RE.match(username) else None


def logout(device: dict, user: str, password: str, username: str | None = None) -> dict:
    target = _target(username)
    if target is None:
        return {"status": "failed", "rc": None, "output": "Geçersiz kullanıcı adı."}
    return _ssh(device, user, password, _LOGOUT_SCRIPT.replace("{user}", target), timeout=40)


def lock(device: dict, user: str, password: str, username: str | None = None) -> dict:
    target = _target(username)
    if target is None:
        return {"status": "failed", "rc": None, "output": "Geçersiz kullanıcı adı."}
    return _ssh(device, user, password, _LOCK_SCRIPT.replace("{user}", target), timeout=30)
