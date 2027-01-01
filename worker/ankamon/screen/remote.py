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

"""Cihazda SSH ile çalıştırılan başlatma betiği: ekrandaki X sunucusunu bulur, x11vnc'yi başlatır, portunu bildirir.

Akış iki adımdır (bkz. __main__.py):
  1) `ssh cihaz <betik>` — x11vnc yalnız cihazın 127.0.0.1'inde, tek bağlantılık (-once) ve 15 sn
     içinde bağlanılmazsa kendiliğinden çıkacak şekilde (-timeout) arka planda başlar; betik seçilen
     portu "PORT=<n>" diye yazıp biter.
  2) `ssh -W 127.0.0.1:<n> cihaz` — standart SSH tüneli: SSH'nin stdin/stdout'u doğrudan x11vnc'nin
     TCP bağlantısıdır. Köprü bu baytları WebSocket'e geçirir. Tünel kapanınca x11vnc (-once) biter.

Müdahale (control) kipinde cihaz "kullanılıyor" sayılır: başlarken ekran uyandırılır, X'in boşta kalma
sayacı sıfırlanır (otomatik kapanma onu okur) ve açık TiHA geri sayım penceresi ertelenir (bkz.
executor/display.py); oturum sürdükçe (x11vnc yaşadıkça) sayaç 30 sn'de bir sıfırlanır — TiHA'nın en kısa
boşta eşiği 60 sn olduğundan müdahale sırasında yeni kapatma penceresi açılmaz. Salt izleme sayaca dokunmaz.
"""

from __future__ import annotations

import os
import re
import shlex

from .. import platforms
from ..executor import display

# Görüntü profilleri. max_width: cihaz ekranı bundan genişse x11vnc cihazda küçültür (ağ ve
# tarayıcı yükü azalır). wait: x11vnc'nin ekran yoklama/güncelleme aralığı (ms) — kare hızını belirler.
PROFILES = {
    "view": {"max_width": 1920, "wait": 20},    # tek cihaz, büyük pencere
    # Çoklu önizleme kutucukları (~4 kare/sn). Tarayıcı kutucuğun boyutuna (ve ekran piksel yoğunluğuna) yeten en küçük
    # basamağı ister (bkz. screen/index.html Tile.thumbProfile) — küçük kutucuk ağ ve cihaz yükünü boşuna artırmaz.
    "thumb": {"max_width": 640, "wait": 250},
    "thumb960": {"max_width": 960, "wait": 250},
    "thumb1366": {"max_width": 1366, "wait": 300},
    "chat": {"max_width": 1920, "wait": 100},   # sohbet açıkken: yazı okunsun, ~10 kare/sn yeter (bkz. screen/index.html)
}

# Çıkış kodları (köprü bunları WebSocket kapanış kodlarına çevirir).
EXIT_NO_X11VNC = 127
EXIT_START_FAILED = 4
# Cihazda grafik oturumu (X sunucusu) yok — masaüstüsüz (sunucu / Raspberry Pi OS Lite). Bu durumda x11vnc'nin yapabileceği bir
# şey yoktur: kurulumu da denenmez (kullanıcı isteği 2026-12-12). 5/6 sshpass'ın, 255 ssh'ın kodudur; 9 çakışmaz.
EXIT_NO_DISPLAY = 9

# Etkin VT'deki Xorg seçilir: ETAP'ta kullanıcı değiştirince her oturum ayrı X sunucusunda (:0, :1…)
# kalır; ekranda görünen, /sys/class/tty/tty0/active'in gösterdiği VT'dekidir. -auth dosyası Xorg'un
# kendi komut satırından alınır (lightdm: /var/run/lightdm/root/:N) — giriş ekranında da kullanıcı
# oturumunda da çalışır (Xorg bulunamazsa -auth verilmez: erişim denetimsiz X için).
# x11vnc'ye </dev/null verilir: arka plana geçen süreç SSH oturumunun girdisini devralmasın.
# -nonap: ekran değişmezken yoklama arası uzamasın. İlk görüntü 1,4 sn (önizlemede çoğaltıcıyla 2,9 sn) yerine 0,4 sn'de gelir;
# boştaki ek işlemci yükü tek çekirdeğin %0,3'ünden azdır (ölçüm 2026-12-31).
# VNC masaüstü adı ekranın gerçek çözünürlüğünü taşır ("ankamon-1920x1080"): önizleme -scale ile küçültülse de
# tarayıcı kutucuğun en-boy oranını ve gerçek boyuta oranını bilsin (bkz. screen/index.html Tile.setResolution).
_SCRIPT = r"""
vt=$(cat /sys/class/tty/tty0/active 2>/dev/null)
set -- $(ps -eo args= | awk -v vt="vt${vt#tty}" '
  $1 ~ /(^|\/)Xorg$/ { d = ""; a = ""; m = 0
    for (i = 2; i <= NF; i++) { if ($i ~ /^:[0-9]+$/) d = $i; if ($i == "-auth") a = $(i + 1); if ($i == vt) m = 1 }
    if (m && d != "") { print d, a; exit } }')
# Ekranda çalışan Xorg yoksa ve hiçbir X soketi de yoksa (Xwayland/Xvnc/Xvfb dahil) cihaz masaüstüsüzdür: x11vnc'ye hiç
# gerek yok (kurulum da denenmez), net bir kodla çıkılır.
if [ -z "$1" ] && ! ls /tmp/.X11-unix/X* >/dev/null 2>&1; then exit 9; fi
disp=${1:-:0}
auth=${2:-}
command -v x11vnc >/dev/null 2>&1 || exit 127
CONTROL_PRE
sc=
dim=$(XAUTHORITY=${auth:-/nonexistent} xdpyinfo -display "$disp" 2>/dev/null | awk '/dimensions:/ { print $2; exit }')
case $dim in *[!0-9x]*|x*|*x) dim= ;; esac
w=${dim%x*}
[ -n "$w" ] && [ "$w" -gt MAXW ] && sc="-scale MAXW/$w"
out=$(x11vnc -q -bg -localhost -once -timeout 15 -display "$disp" ${auth:+-auth "$auth"} INPUT -shared \
  -nopw -norc -nosel -nobell -nolookup -noxrecord -nonap -wait WAIT -defer WAIT $sc ${dim:+-desktop "ankamon-$dim"} 2>&1 </dev/null)
case "$out" in
  *PORT=*) printf '%s\n' "$out" | grep '^PORT=' | head -n 1
    [ -z "$dim" ] || echo "DIM=$dim"    # xdpyinfo'su olmayan cihazda betik 0 ile bitsin (yoksa ekran hiç açılmıyor)
    CONTROL_POST;;
  *) printf '%s\n' "$out" | grep -v '^$' | tail -n 2 >&2; exit 4 ;;
esac
"""

# Müdahale kipi (bkz. modül açıklaması). Çıktı atılır: betiğin stdout'u yalnız PORT satırını taşır.
_CONTROL_PRE = """export DISPLAY="$disp"; [ -n "$auth" ] && export XAUTHORITY="$auth"
{ xset s reset; xset dpms force on; """ + display.COUNTDOWN_POSTPONE + """} >/dev/null 2>&1
"""
# Sıfırlama döngüsü x11vnc'nin PID'ine bağlı (portu dinleyen süreç, ss ile): bağlantı kapanıp x11vnc
# (-once) çıkınca döngü de biter. setsid + yönlendirmeler: SSH oturumu döngüyü beklemeden kapansın.
_CONTROL_POST = """
    port=$(printf '%s\\n' "$out" | sed -n 's/^PORT=\\([0-9]*\\).*/\\1/p' | head -n 1)
    pid=$(ss -Hltnp "sport = :$port" 2>/dev/null | sed -n 's/.*pid=\\([0-9]*\\).*/\\1/p' | head -n 1)
    [ -n "$pid" ] && setsid sh -c 'while kill -0 "$0" 2>/dev/null; do xset s reset; sleep 30; done' "$pid" \\
      >/dev/null 2>&1 </dev/null &
    """

# İşlev cihazın işletim sisteminde tanımlı değil (platforms.unsupported_reason): ekran ve başarım soketleri SSH açmadan bu
# kodla kapanır; /screen/ sayfası yeniden denemez.
CLOSE_UNSUPPORTED = 4031
# Ekran programı cihazın eksik bileşenleri yüzünden kurulamaz: önce betiğin adını verdiği hazır komut çalışmalı (ör. Windows 7
# uyumluluk paketi; kullanıcı isteği 2026-12-28). Neden: "<hazır komut kimliği>[ running]".
CLOSE_NEEDS_ACTION = 4033
# Windows önizlemesi: konsolda oturum açık değil (no_session) — /screen/ sayfası bilgi yazar, seyrek yeniden dener.
CLOSE_NO_SESSION = 4011
# Cihazdaki VNC sunucusu art arda denemeler yüzünden bağlantıları geçici olarak engelliyor (UltraVNC «rejected to many
# attempts»; her yeni deneme engeli uzatır): /screen/ sayfası birkaç dakika bekler ki engel kalksın.
CLOSE_VNC_BLOCKED = 4012

_PORT = re.compile(r"^PORT=(\d+)\s*$", re.M)
_DIM = re.compile(r"^DIM=(\d+x\d+)\s*$", re.M)
_NO_SESSION = re.compile(r"^SESSION=(?:none|remote(?: (.*?))?)\s*$", re.M)


def start_command(profile: str, control: bool = False) -> str:
    """1. adımın uzak komutu. Profilin sayıları dışında betiğe dışarıdan gelen metin girmez.
    control: fare/klavye girdisine izin verilir (-viewonly yok; -xkb Türkçe klavye düzeninde
    tuşların doğru karşılığını bulur). Varsayılan salt izlemedir."""
    p = PROFILES[profile]
    script = _SCRIPT.replace("MAXW", str(int(p["max_width"]))).replace("WAIT", str(int(p["wait"])))
    script = script.replace("INPUT", "-xkb" if control else "-viewonly")
    script = script.replace("CONTROL_PRE", _CONTROL_PRE if control else "")
    script = script.replace("CONTROL_POST", _CONTROL_POST if control else "")
    return "sh -c " + shlex.quote(script)


# Eklentinin denetim betiğine (ör. ext/windows/screen/start.ps1) yalnız bu biçimde parola girer (bkz. vncauth.passwords).
_VNC_PASSWORD = re.compile(r"[A-Za-z0-9]{8}")


def ext_script_body(script_path: str, passwords: tuple[str, str]) -> str:
    """Eklentinin ekran betiğinin cihaza giden metni: tam satır yorumlar ve boş satırlar atılır (Windows'ta komut satırı 8191
    karakterle sınırlı), @PW@ / @PW2@ yerine cihaza özel tam yetki ve salt izleme parolaları konur."""
    full, view = passwords
    if not (_VNC_PASSWORD.fullmatch(full) and _VNC_PASSWORD.fullmatch(view)):
        raise ValueError("VNC parolası beklenen biçimde değil")
    with open(script_path, encoding="utf-8-sig") as f:
        lines = [ln.strip() for ln in f if ln.strip() and not ln.lstrip().startswith("#")]
    return "\n".join(lines).replace("@PW2@", view).replace("@PW@", full)


def ext_start_command(script_path: str, family: str, passwords: tuple[str, str]) -> str:
    """Linux dışı ailenin 1. adım komutu: eklentinin denetim betiği (platforms.ext_screen_script). Betik remote.py'deki gibi PORT=<n>
    ve DIM=<g>x<y> yazar, ekran sunucusu yoksa 127 ile çıkar."""
    body = ext_script_body(script_path, passwords)
    if platforms.shell(family) != "powershell":
        raise ValueError(f"{family}: ekran betiği için kabuk tanımlı değil")
    return platforms.powershell_command(body)


def session_script(start_script: str) -> str | None:
    """Denetim betiğinin yanındaki uzak oturum betiği (ör. ext/windows/screen/session.ps1); yoksa None."""
    path = os.path.join(os.path.dirname(start_script), "session" + os.path.splitext(start_script)[1])
    return path if os.path.isfile(path) else None


def parse_port(output: str) -> int | None:
    m = _PORT.search(output)
    return int(m.group(1)) if m else None


_NEED = re.compile(r"^NEED=([a-z0-9][a-z0-9-]{1,40})\s*$", re.M)


def needs_script(script_path: str) -> str | None:
    """Eklentinin start betiğinin yanındaki needs betiği (ör. ext/windows/screen/needs.ps1); yoksa None."""
    path = os.path.join(os.path.dirname(script_path), "needs" + os.path.splitext(script_path)[1])
    return path if os.path.isfile(path) else None


def needed_action(output: str) -> str | None:
    """Ekran programı kurulmadan önce çalışması gereken hazır komutun kimliği (eklentinin needs betiği «NEED=<id>» yazar)."""
    m = _NEED.search(output)
    return m.group(1) if m else None


def no_session(output: str) -> bool:
    """Windows: konsolda oturum açmış kullanıcı yok (start.ps1 «SESSION=none» ya da «SESSION=remote …»). UltraVNC tarama
    kipinde ([poll] EnableDriver=0) giriş/kilit ekranını yakalar (VM lab'de doğrulandı 2026-12-27); bu yüzden oturumsuzlukta
    da akış kurulur, önizleme kutucuğu çift tıklamada oturum açmayı önerir (bkz. __main__._start_remote). Eklenti ekran kaynağı
    (ör. RDP gölge) oturumsuz ekranı GÖSTEREMEZ: o durumda kaynak None döner ve çağıran her zaman bu VNC yoluna düşer."""
    return bool(_NO_SESSION.search(output))


def remote_session_users(output: str) -> list[str] | None:
    """Windows: konsol boş ama masaüstü başka yerde açık — uzak masaüstü (RDP) ya da kullanıcı değiştirilmiş (start.ps1
    «SESSION=remote ali,veli»; kullanıcı isteği 2026-12-13). Döner: kullanıcı adları (güvenli karakterlerle, en çok 3); konsol
    boşsa ve başka oturum da yoksa ya da çıktı bunu söylemiyorsa None."""
    m = _NO_SESSION.search(output)
    if not m or not output[m.start():m.end()].lstrip().startswith("SESSION=remote"):
        return None
    names = [re.sub(r"[^\w.\-]", "", n)[:20] for n in (m.group(1) or "").split(",")]
    return [n for n in names if n][:3]


def parse_dim(output: str) -> str | None:
    """Cihaz ekranının gerçek çözünürlüğü ("1920x1080") — paylaşılan yayının masaüstü adı için."""
    m = _DIM.search(output)
    return m.group(1) if m else None


def desktop_name(dim: str | None, session: str | None = None, source: str | None = None) -> str | None:
    """Çoğaltıcının (x11vnc -reflect) tarayıcıya sunduğu VNC masaüstü adı. Tarayıcı (docker/rootfs/screen/index.html)
    bu addan üç şeyi okur:
      • gerçek çözünürlük ("ankamon-1920x1080"; önizleme -scale ile küçültülse de kutucuk oranı buradan gelir),
      • görüntünün o anki KAYNAĞI ("-src:<ad>", ör. "rdp" = uzak masaüstü / "vnc" = ekran sunucusu); bir eklenti bunu
        önizlemede rozetle gösterebilir — çekirdek adın ne anlama geldiğini bilmez, yalnız taşır,
      • konsolda oturum yoksa durum ("-nosession" / "-remote:<kullanıcılar>").
    Biçim: ankamon-<GxY>[-src:<kaynak>][-nosession|-remote:<kullanıcılar>]; hiçbiri yoksa None (ad verilmez). Kaynak adı
    yalnız küçük harf/rakam olmalı ve oturumdan ÖNCE gelir (çözümleyici index.html regex'i böyle bekler)."""
    if not (dim or session or source):
        return None
    src = f"-src:{source}" if source else ""
    return f"ankamon-{dim or '0x0'}{src}" + (f"-{session}" if session else "")
