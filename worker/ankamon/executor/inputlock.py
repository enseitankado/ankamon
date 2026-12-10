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

"""Sağ menü Ekran ▸ Klavye / Fare / Dokunmatik kilitle: cihazın giriş aygıtlarını Ankamon'dan açılana dek kapatır.

Cihazda xinput yok; X'ten bağımsız, daha güçlü yol kullanılır: bekçi (systemd, root) /dev/input/event* aygıtlarını
EVIOCGRAB ile tek başına tutar — olaylar X'e de metin konsoluna da ulaşmaz; X yeniden başlasa, oturum değişse ya da aygıt
sonradan takılsa da (2 sn'de bir yeniden taranır) kilit sürer, yeniden açılışta da devam eder.
Kilitler birbirinden bağımsızdır, birkaçı birlikte tutulabilir:
  keyboard: klavye sınıfı aygıtlar, aynı USB klavyenin ses/medya/uyku düğümleri + ekran klavyesi (eta-keyboard çalışmaz).
  mouse:    fare + dokunma (fare kilidi dokunmayı da kapatır).
  touch:    yalnız dokunma; fare çalışır.
"Ekranı yönet" (x11vnc, XTEST) bu kilitlerden etkilenmez: yönetici kilitli cihaza müdahale edebilir.

Kurulum: /var/lib/ankamon-input/{lock.py, keyboard|mouse|touch (bayrak dosyaları), log} ve
/etc/systemd/system/ankamon-input-lock.service; son kilit açılınca hepsi silinir. Oturum yoklaması SCRIPT'teki "I"
satırıyla durumu okur (devices.input_locks — göç 036).
"""

from __future__ import annotations

import base64
import shlex

from .accounts import _ssh
from .cast import _FIND_DISPLAY

DIR = "/var/lib/ankamon-input"
UNIT = "ankamon-input-lock.service"
DEVICES = ("keyboard", "mouse", "touch")

# if/fi: yoklama betiğinin son satırları kilitsiz cihazda betiği hata koduyla bitirmesin (bkz. screenlock.SCRIPT).
SCRIPT = f"""
if [ -d {DIR} ]; then echo "I $(cd {DIR} && ls keyboard mouse touch 2>/dev/null | xargs)"; fi
"""

_DAEMON = r'''import fcntl, glob, os, signal, time

DIR = "/var/lib/ankamon-input"
EVIOCGRAB = 0x40044590
KEY_ENTER, KEY_A, KEY_Z = 28, 30, 44
BTN_LEFT, BTN_TOUCH = 0x110, 0x14a
ABS_X, ABS_MT_X = 0x00, 0x35
REL_X = 0x00
PROP_DIRECT = 0


def bits(path):
    """sysfs yetenek maskesi ("1f 0 ffff", en anlamlı kelime başta) -> tamsayı."""
    try:
        with open(path) as f:
            words = f.read().split()
    except OSError:
        return 0
    value = 0
    for word in words:
        value = (value << 64) | int(word, 16)
    return value


def has(mask, bit):
    return bool(mask >> bit & 1)


def classes(node):
    """Aygıtın sınıfları: {"keyboard", "mouse", "touch"} alt kümesi (güç düğmesi, ses vb. boş kalır)."""
    base = "/sys/class/input/%s/device/" % node
    key, rel, abs_, prop = (bits(base + "capabilities/key"), bits(base + "capabilities/rel"),
                            bits(base + "capabilities/abs"), bits(base + "properties"))
    out = set()
    if has(key, KEY_A) and has(key, KEY_Z) and has(key, KEY_ENTER):
        out.add("keyboard")
    if has(rel, REL_X) and has(key, BTN_LEFT):
        out.add("mouse")
    # Dokunmatik: çok noktalı ya da mutlak konumlu işaretçi (kızılötesi çerçeveler kendini "fare" gibi de tanıtır).
    if has(abs_, ABS_MT_X) or (has(abs_, ABS_X) and (has(prop, PROP_DIRECT) or has(key, BTN_TOUCH) or has(key, BTN_LEFT))):
        out.add("touch")
    return out


def usb_parent(node):
    """Aynı fiziksel aygıtın düğümlerinde ortak ön ek ("usb-0000:00:12.0-1"); bilinmiyorsa ""."""
    try:
        with open("/sys/class/input/%s/device/phys" % node) as f:
            phys = f.read().strip()
    except OSError:
        return ""
    return phys.split("/input")[0] if phys.startswith("usb-") else ""


def classify(nodes):
    """Düğüm -> sınıflar. Klavyenin ses/medya düğümleri KEY_A taşımaz: aynı USB aygıtındaki sınıfsız tuş düğümleri klavye sayılır."""
    found = {n: classes(n) for n in nodes}
    parents = {usb_parent(n) for n, c in found.items() if "keyboard" in c} - {""}
    for n, c in found.items():
        if not c and usb_parent(n) in parents and bits("/sys/class/input/%s/device/capabilities/key" % n):
            c.add("keyboard")
    return found


def wanted():
    flags = {d for d in ("keyboard", "mouse", "touch") if os.path.exists(os.path.join(DIR, d))}
    if "mouse" in flags:
        flags.add("touch")     # fare kilidi dokunmayı da kapatır
    return flags


def kill_osk():
    """Ekran klavyesi: yalnız kendi süreci (komut satırının ilk iki öğesi) — başka betiklerin metninde geçmesi sayılmaz."""
    for path in glob.glob("/proc/[0-9]*/cmdline"):
        try:
            with open(path, "rb") as f:
                argv = f.read().split(b"\0")
        except OSError:
            continue
        if any(os.path.basename(a) == b"eta-keyboard" for a in argv[:2]):
            try:
                os.kill(int(path.split("/")[2]), signal.SIGKILL)
            except OSError:
                pass


held = {}
stopping = False


def on_signal(*_):
    global stopping
    stopping = True


signal.signal(signal.SIGTERM, on_signal)
signal.signal(signal.SIGINT, on_signal)
print(time.strftime("%H:%M:%S"), "giriş kilidi bekçisi başladı", flush=True)
while not stopping:
    want = wanted()
    if not want:
        break
    paths = glob.glob("/dev/input/event*")
    found = classify([os.path.basename(p) for p in paths])
    for path in paths:
        node = os.path.basename(path)
        cls = found[node]
        grab = bool(cls & want)
        if grab and path not in held:
            try:
                fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_CLOEXEC)
                fcntl.ioctl(fd, EVIOCGRAB, 1)
                held[path] = (fd, os.stat(path).st_rdev)
                print(time.strftime("%H:%M:%S"), "tutuldu:", node, sorted(cls), flush=True)
            except OSError as e:
                print(time.strftime("%H:%M:%S"), "tutulamadı:", node, e, flush=True)
        elif not grab and path in held:
            os.close(held.pop(path)[0])
    # Çıkarılan aygıt: tanıtıcıyı bırak (aynı adla yeni aygıt yeniden tutulur).
    for path in list(held):
        try:
            same = os.stat(path).st_rdev == held[path][1]
        except OSError:
            same = False
        if not same:
            os.close(held.pop(path)[0])
    if "keyboard" in want:
        kill_osk()
    time.sleep(2)
for fd, _ in held.values():
    os.close(fd)
print(time.strftime("%H:%M:%S"), "giriş kilidi kapandı", flush=True)
'''

_UNIT = f"""[Unit]
Description=Ankamon klavye/fare/dokunmatik kilidi (Ankamon'dan açılana dek)

[Service]
ExecStart=/usr/bin/python3 {DIR}/lock.py
Restart=always
RestartSec=1
StandardOutput=append:{DIR}/log
StandardError=append:{DIR}/log

[Install]
WantedBy=multi-user.target
"""

_LOCK = f"""
command -v python3 >/dev/null 2>&1 || {{ echo "Cihazda python3 yok." >&2; exit 3; }}
D={DIR}
mkdir -p "$D"; chmod 700 "$D"
cat > "$D/lock.py" <<'ANKAMON_EOF'
__DAEMON__
ANKAMON_EOF
cat > /etc/systemd/system/{UNIT} <<'ANKAMON_EOF'
{_UNIT}ANKAMON_EOF
touch "$D/__DEVICE__"
systemctl daemon-reload
systemctl enable --now {UNIT} >/dev/null 2>&1
sleep 3
systemctl is-active -q {UNIT} || {{ echo "Kilit başlatılamadı:" >&2; tail -n 5 "$D/log" >&2; exit 4; }}
echo "__TITLE__ kilitlendi."
grep -E 'tutuldu|tutulamadı' "$D/log" | tail -n 12 | cut -d' ' -f2-
echo "I $(cd "$D" && ls keyboard mouse touch 2>/dev/null | xargs)"
"""

_UNLOCK = f"""
D={DIR}
rm -f "$D/__DEVICE__"
left=$(cd "$D" 2>/dev/null && ls keyboard mouse touch 2>/dev/null | xargs)
if [ -z "$left" ]; then
  systemctl disable --now {UNIT} >/dev/null 2>&1
  rm -f /etc/systemd/system/{UNIT}
  systemctl daemon-reload
  rm -rf "$D"
  echo "__TITLE__ kilidi açıldı; başka giriş kilidi yok."
else
  sleep 3
  echo "__TITLE__ kilidi açıldı. Süren kilitler: $left"
fi
echo "I $left"
"""

_TITLES = {"keyboard": "Klavye", "mouse": "Fare", "touch": "Dokunmatik"}


def apply(device: dict, user: str, password: str, input_device: str, lock: bool) -> dict:
    """Döner: {"status", "rc", "output"} (bkz. accounts._ssh); output'un son satırı "I <süren kilitler>"."""
    if input_device not in DEVICES:
        return {"status": "failed", "rc": None, "output": "Geçersiz aygıt."}
    script = _LOCK.replace("__DAEMON__", _DAEMON) if lock else _UNLOCK
    script = script.replace("__DEVICE__", input_device).replace("__TITLE__", _TITLES[input_device])
    return _ssh(device, user, password, script, timeout=30)


# ----------------------------------------------------------------------------------------------------------------------
# Ekran yönetimi (müdahale) sırasında OTOMATİK fare + dokunmatik kilidi ve tahtada bilgi bandı — kullanıcı isteği 2026-12-10.
# ----------------------------------------------------------------------------------------------------------------------
# Yukarıdaki kalıcı kilitten (systemd bekçisi, Restart=always) FARKLI: bu kilit müdahale bağlantısına bağlı ÖN PLAN bir
# süreçtir. Ekran köprüsü (screen/__main__.py) müdahale tünelini kurunca ayrı bir SSH ile bu betiği başlatır; betik yalnız fare
# ve dokunmatik düğümlerini EVIOCGRAB ile tutar (klavye düğümüne dokunmaz — birleşik aygıtın klavye düğümü de serbest kalır) ve
# tahtanın ekranının üstünde kırmızı bilgi bandı açar. Kilit KENDİLİĞİNDEN kalkar:
#   - müdahale biter (pencere/kutucuk kapanır, müdahale kapatılır): köprü stdin'i kapatır ve ssh'ı öldürür → EOF/SIGHUP;
#   - Ankamon'un ekran köprüsü çöker ya da yeniden başlar: ssh'ın stdin'i kapanır → uzak betik EOF görür;
#   - ağ koparsa: köprü SESSION_BEAT saniyede bir sinyal yazar; uzak betik SESSION_QUIET saniye sinyal alamazsa bırakır
#     (cihazdaki sshd kopan bağlantıyı saatlerce fark etmeyebilir — bu yüzden betik kendisi sayar).
# Süreç hangi yoldan biterse bitsin çekirdek grab'leri açık dosyalarla birlikte bırakır; bant da betikle birlikte kapanır.
# Cihaz yönetici hesabı gerekir (/dev/input okuma); yoksa ya da python3 yoksa kilit sessizce kurulmaz, müdahale yine çalışır.
SESSION_BEAT = 10
SESSION_QUIET = 40

_SESSION_GRAB = r'''import base64, fcntl, glob, os, select, signal, subprocess, sys, time
EVIOCGRAB = 0x40044590
EVIOCGID = 0x80084502
KEY_ENTER, KEY_A, KEY_Z = 28, 30, 44
BTN_LEFT, BTN_TOUCH = 0x110, 0x14a
ABS_X, ABS_MT_X = 0x00, 0x35
REL_X = 0x00
PROP_DIRECT = 0
QUIET = __QUIET__


def bits(path):
    try:
        with open(path) as f:
            words = f.read().split()
    except OSError:
        return 0
    value = 0
    for word in words:
        value = (value << 64) | int(word, 16)
    return value


def has(mask, bit):
    return bool(mask >> bit & 1)


def pointer(node):
    """Fare ya da dokunmatik düğüm mü (sınıflama kalıcı kilitteki classes() ile aynı); klavye düğümü asla."""
    base = "/sys/class/input/%s/device/" % node
    key, rel, abs_, prop = (bits(base + "capabilities/key"), bits(base + "capabilities/rel"),
                            bits(base + "capabilities/abs"), bits(base + "properties"))
    if has(key, KEY_A) and has(key, KEY_Z) and has(key, KEY_ENTER):
        return False
    return ((has(rel, REL_X) and has(key, BTN_LEFT)) or has(abs_, ABS_MT_X)
            or (has(abs_, ABS_X) and (has(prop, PROP_DIRECT) or has(key, BTN_TOUCH) or has(key, BTN_LEFT))))


def unsafe(node):
    """Sürücü zincirinde çekirdeğe dışarıdan eklenmiş (taint O) ya da tescilli (P) modül var mı. Böyle aygıtta çekirdek tutması
    güvenli değil: aygıt sıfırlanınca tutulan tanıtıcıyı kapatmak sürücünün serbest bıraktığı belleğe dokunur (tahtada OtdDrv
    dokunmatikte çekirdek hatası görüldü). Bu aygıtlar yalnız X düzeyinde (XInput2, ayrı ajan) tutulur."""
    path = os.path.realpath("/sys/class/input/%s/device" % node)
    for _ in range(8):
        path = os.path.dirname(path)
        if len(path) <= len("/sys/devices"):
            break
        mod = os.path.join(path, "driver", "module")
        if os.path.exists(mod):
            try:
                with open("/sys/module/%s/taint" % os.path.basename(os.path.realpath(mod))) as f:
                    if set(f.read()) & set("OP"):
                        return True
            except OSError:
                pass
    return False


def spawn(arg):
    """Kabuk betiği alt süreç olarak (bant, X düzeyi kilit): stdin'i bu betiğe bağlı — bu betik ölünce EOF görüp kapanır."""
    try:
        return subprocess.Popen(["sh", "-c", base64.b64decode(arg).decode()], stdin=subprocess.PIPE,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except (OSError, ValueError):
        return None


stop = []
for sig in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT, signal.SIGPIPE):
    signal.signal(sig, lambda *_a: stop.append(1))
children = [c for c in (spawn(arg) for arg in sys.argv[2:4]) if c is not None]
held = {}
last = time.monotonic()
told = False
while not stop:
    # Önce ölü tanıtıcılar bırakılır: aygıt yeniden tanınırsa (USB sıfırlanması — tahtada dokunmatik kilit başlarken bunu
    # yapabiliyor) düğüm aynı ad ve numarayla geri gelir; stat farkı görmez, eski tanıtıcı ölüdür ve yeni aygıt SERBEST kalır.
    # Kaldırılmış aygıtın tanıtıcısı ioctl'de ENODEV verir → kapatılır ve aşağıda aynı turda yeniden tutulur.
    for path in list(held):
        try:
            same = os.stat(path).st_rdev == held[path][1]
            fcntl.ioctl(held[path][0], EVIOCGID, bytes(8))
        except OSError:
            same = False
        if not same:
            os.close(held.pop(path)[0])
    for path in glob.glob("/dev/input/event*"):
        if path in held or not pointer(os.path.basename(path)) or unsafe(os.path.basename(path)):
            continue
        try:
            fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_CLOEXEC)
        except OSError:
            continue
        try:
            fcntl.ioctl(fd, EVIOCGRAB, 1)
            held[path] = (fd, os.stat(path).st_rdev)
        except OSError:
            os.close(fd)
    if not told:
        told = True
        try:
            sys.stdout.write("GRAB %d\n" % len(held))
            sys.stdout.flush()
        except OSError:
            pass
    try:
        ready = select.select([0], [], [], 1)[0]   # 1 sn'de bir tarama: yeniden tanınan aygıt en geç ~1 sn serbest kalır
    except (OSError, ValueError):
        break
    if ready:
        try:
            data = os.read(0, 64)
        except OSError:
            data = b""
        if not data:
            break
        last = time.monotonic()
    elif time.monotonic() - last > QUIET:
        break
for fd, _rdev in held.values():
    os.close(fd)
# Bant ve X düzeyi kilit de kalkar: stdin kapanır (EOF), SIGTERM; 2 sn'de çıkmazsa SIGKILL — tahtada «uzaktan yönetiliyor»
# bandı ya da X tutması asılı kalmasın (X sunucusu ölen istemcinin tutmalarını kendisi bırakır).
for child in children:
    try:
        child.stdin.close()
    except OSError:
        pass
    try:
        child.terminate()
    except OSError:
        pass
for child in children:
    try:
        child.wait(timeout=2)
    except Exception:
        try:
            child.kill()
        except OSError:
            pass
# Hemen çık: ağ kopukken çıkış sırasında ssh kanalına yazma/boşaltma beklemesin.
os._exit(0)
'''

# Tahtanın başındaki kişiye bilgi: ekranın üstünde kırmızı bant (sohbet/yayın ile aynı yol — etkin VT'nin DISPLAY/XAUTHORITY'si
# cast._FIND_DISPLAY, GTK3). En iyi çaba: GTK yoksa sessizce çıkar (kilit yine çalışır). stdin'i kilit betiğine bağlıdır: kilit
# kalkınca EOF görür ve kapanır.
_NOTICE_TEXT = "Bu bilgisayar uzaktan yönetiliyor — fare ve dokunmatik geçici olarak kilitlendi"
_NOTICE_AGENT = r'''import sys, threading
import gi
gi.require_version("Gtk", "3.0")
from gi.repository import Gdk, GLib, Gtk

win = Gtk.Window(type=Gtk.WindowType.POPUP)
win.set_keep_above(True)
win.set_accept_focus(False)
win.set_focus_on_map(False)
win.set_skip_taskbar_hint(True)
win.set_skip_pager_hint(True)
win.set_type_hint(Gdk.WindowTypeHint.NOTIFICATION)
screen = Gdk.Screen.get_default()
win.move(0, 0)
win.set_default_size(screen.get_width() if screen else 1920, 44)
box = Gtk.EventBox()
box.override_background_color(Gtk.StateFlags.NORMAL, Gdk.RGBA(0.72, 0.11, 0.11, 0.96))
label = Gtk.Label()
label.set_markup('<span foreground="#ffffff" weight="bold" size="x-large">' + GLib.markup_escape_text(__TEXT__) + '</span>')
label.set_margin_top(6)
label.set_margin_bottom(6)
box.add(label)
win.add(box)
win.show_all()
# Tıklamayı geçirir: bant ekranın üstündeki pencere düğmelerini örter, yöneticinin (x11vnc) tıklaması alttaki pencereye gitmeli.
try:
    import cairo
    win.input_shape_combine_region(cairo.Region())
except Exception:
    pass


def wait_eof():
    try:
        while sys.stdin.buffer.read(4096):
            pass
    except Exception:
        pass
    GLib.idle_add(Gtk.main_quit)


threading.Thread(target=wait_eof, daemon=True).start()
Gtk.main()
'''


def _notice_script() -> str:
    """Tahtada bilgi bandını açan kabuk betiği (kilit betiği sh -c ile çalıştırır)."""
    agent = _NOTICE_AGENT.replace("__TEXT__", repr(_NOTICE_TEXT))
    blob = base64.b64encode(agent.encode()).decode()
    return (_FIND_DISPLAY + "\n"
            "python3 -c 'import gi; gi.require_version(\"Gtk\", \"3.0\"); from gi.repository import Gtk' 2>/dev/null || exit 0\n"
            'export DISPLAY="$D" HOME=/tmp NO_AT_BRIDGE=1\n'
            '[ -n "$A" ] && export XAUTHORITY="$A"\n'
            "exec python3 -u -c 'import base64,sys;exec(base64.b64decode(sys.argv[1]))' " + blob + "\n")


# X düzeyi kilit (XInput2): XTEST dışındaki bütün «slave pointer» aygıtları (fare, dokunmatik, sağ tık yardımcısı gibi uinput
# aygıtları) tutulur. X sunucusu tutulan slave aygıtı tutma boyunca ana imleçten ayırır (floating); yöneticinin girdisi XTEST
# aygıtından geldiği için etkilenmez. Çekirdek tanıtıcısı tutulmaz: sürücü aygıtı sıfırlasa da çekirdekte risk yok. Bağlı
# (attached) görünen her pointer tutulmamış demektir → tutulur; aygıt eklenince/açılınca (HierarchyChanged) hemen, yoksa
# 1 sn'de bir taranır. stdin EOF (kilit betiği bitti/öldü) → çıkış → X sunucusu tutmaları kendisi bırakır.
_XLOCK_AGENT = r'''import os, select
from Xlib import X, display
from Xlib.ext import xinput

d = display.Display()
d.xinput_query_version()
root = d.screen().root
root.xinput_select_events([(xinput.AllDevices, xinput.HierarchyChangedMask)])


def scan():
    for dev in d.xinput_query_device(xinput.AllDevices).devices:
        name = dev.name.decode("utf-8", "replace") if isinstance(dev.name, bytes) else str(dev.name)
        if dev.use != xinput.SlavePointer or not dev.enabled or "XTEST" in name:
            continue
        try:
            root.xinput_grab_device(dev.deviceid, X.CurrentTime, X.GrabModeAsync, X.GrabModeAsync, False,
                                    xinput.ButtonPressMask)
        except Exception:
            pass


while True:
    scan()
    d.flush()
    ready = select.select([0, d.fileno()], [], [], 1)[0]
    if 0 in ready and not os.read(0, 64):
        break
    while d.pending_events():
        d.next_event()
'''


def _xlock_script() -> str:
    """X düzeyi kilidi açan kabuk betiği (kilit betiği sh -c ile çalıştırır). python3-xlib yoksa sessizce çıkar."""
    blob = base64.b64encode(_XLOCK_AGENT.encode()).decode()
    return (_FIND_DISPLAY + "\n"
            "python3 -c 'from Xlib.ext import xinput' 2>/dev/null || exit 0\n"
            'export DISPLAY="$D" HOME=/tmp\n'
            '[ -n "$A" ] && export XAUTHORITY="$A"\n'
            "exec python3 -u -c 'import base64,sys;exec(base64.b64decode(sys.argv[1]))' " + blob + "\n")


def session_grab_command() -> str:
    """Müdahale SSH'ında çalıştırılacak TEK uzak komut (ssh argümanları boşlukla birleştirip uzak kabuğa verir — bu yüzden
    tırnaklı tek metin): fare + dokunmatik kilidi ve tahtadaki bilgi bandı. stdin açık tutulup SESSION_BEAT'te bir yazılmalı."""
    grab = base64.b64encode(_SESSION_GRAB.replace("__QUIET__", str(SESSION_QUIET)).encode()).decode()
    notice = base64.b64encode(_notice_script().encode()).decode()
    xlock = base64.b64encode(_xlock_script().encode()).decode()
    return ("exec python3 -u -c " + shlex.quote("import base64,sys;exec(base64.b64decode(sys.argv[1]))")
            + f" {grab} {notice} {xlock}")


def parse(output: str) -> list[str]:
    """Betik çıktısındaki son "I …" satırından süren kilitler."""
    for line in reversed(output.splitlines()):
        if line == "I" or line.startswith("I "):
            return [d for d in line[1:].split() if d in DEVICES]
    return []


def store(conn, device_id: int, locks: list[str]) -> None:
    conn.execute("UPDATE devices SET input_locks = %s WHERE id = %s", (locks, device_id))
