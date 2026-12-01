# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Ankamon — ETAP akıllı tahtaları için merkezi log, izleme ve yönetim sunucusu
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

"""Yerel tarama: motoru ve imzaları cihaza dağıtır, taramayı cihazda başlatır ve izler.

Cihazda: /opt/ankamon-av/<sürüm>/ (motor; Pardus'un clamav paketiyle çakışmaz), /opt/ankamon-av/agent.py,
/var/lib/ankamon-av/{db/<imza sürümü>, scan, quarantine}. Geçici (transient) systemd birimleri:
  ankamon-av-engine  clamd — ağsız, yetkisiz (DynamicUser), dosya sistemi salt okunur; dosyaları tanıtıcı olarak alır
  ankamon-av-scan    ajan — ağsız, yalnız okuma yeteneği (CAP_DAC_READ_SEARCH), yalnız kendi dizinine yazar
İkisi de ankamonav.slice'ta: CPU/IO kademesi orada uygulanır ve çalışırken değişir. Cihaz yeniden başlarsa birimler
kaybolur; Ankamon cihazı yeniden görünce taramayı aynı listeden ve aynı imza sürümüyle sürdürür.

Önce ajan, sonra motor durdurulur (ajan elindeki dosyayı motorsuz kalıp okunamadı saymasın). Betiklerdeki silmeler bilerek sabit mutlak yollarladır (değişken boş kalsa da başka yeri silemez).
"""

from __future__ import annotations

import json
import zlib

from . import BUSY_LEVEL, LEVELS, central, engine, pool, remote, store

DEV = "/opt/ankamon-av"
BASE = "/var/lib/ankamon-av"

_PROBE = r'''v=$1; s=$2
mem=$(awk '/^MemAvailable/{print int($2/1024)}' /proc/meminfo)
free=$(df -Pm /var/lib 2>/dev/null | awk 'NR==2{print $4}')
sd=$(systemctl --version 2>/dev/null | awk 'NR==1{print $2}')
printf 'arch=%s\nmem=%s\nfree=%s\nsystemd=%s\nuid=%s\n' "$(uname -m)" "${mem:-0}" "${free:-0}" "${sd:-0}" "$(id -u)"
[ -x "/opt/ankamon-av/$v/clamd" ] && echo bundle=1
[ -f "/var/lib/ankamon-av/db/$s/.tamam" ] && echo db=1
command -v python3 >/dev/null && echo python=1
systemctl is-active --quiet ankamon-av-scan && echo running=1
[ -f /var/lib/ankamon-av/scan/id ] && printf 'scan=%s\n' "$(cat /var/lib/ankamon-av/scan/id)"
exit 0'''


def probe(access, ip: str, bundle: str, sig: str) -> dict:
    out = remote.run(access, ip, _PROBE, bundle or "-", sig or "-", timeout=30).decode("utf-8", "replace")
    return dict(line.split("=", 1) for line in out.splitlines() if "=" in line)


def unsuitable(p: dict, min_free_mb: int) -> str:
    """Yerel taramaya engel (yoksa "")."""
    b = engine.device_bundle()
    if not b:
        return "cihaz motor paketi hazır değil"
    if p.get("arch") != b["arch"]:
        return f"işlemci mimarisi desteklenmiyor ({p.get('arch')})"
    if not p.get("python"):
        return "cihazda python3 yok"
    if p.get("uid") != "0":
        return "root erişimi yok"
    if not str(p.get("systemd", "")).isdigit() or int(p["systemd"]) < 247:
        return "systemd yok ya da sürümü eski"
    if int(p.get("free", 0)) < 800:
        return "diskte yer yok (en az 800 MB gerekir)"
    if int(p.get("mem", 0)) < min_free_mb:
        return f"boş bellek az ({p.get('mem')} MB; en az {min_free_mb} MB gerekir)"
    return ""


_PUT_BUNDLE = r'''set -e
umask 022
rm -rf /opt/ankamon-av/yeni.tmp
mkdir -p /opt/ankamon-av/yeni.tmp
chmod 755 /opt/ankamon-av
cat > /opt/ankamon-av/paket.tgz
if [ "$(sha256sum /opt/ankamon-av/paket.tgz | cut -d' ' -f1)" != "$2" ]; then
  rm -f /opt/ankamon-av/paket.tgz; echo "Motor paketi bozuk geldi (özet tutmadı)." >&2; exit 7
fi
tar xzf /opt/ankamon-av/paket.tgz -C /opt/ankamon-av/yeni.tmp --no-same-owner
rm -f /opt/ankamon-av/paket.tgz
chmod -R u=rwX,go=rX /opt/ankamon-av/yeni.tmp
find /opt/ankamon-av -mindepth 1 -maxdepth 1 -type d -name '[0-9]*' -exec rm -r {} +
mv /opt/ankamon-av/yeni.tmp "/opt/ankamon-av/$1"'''

_HAVE_SIG = r'''umask 022
mkdir -p "/var/lib/ankamon-av/db/$1"
chmod 755 /var/lib/ankamon-av /var/lib/ankamon-av/db "/var/lib/ankamon-av/db/$1"
for f in /var/lib/ankamon-av/db/*/"$2"; do
  [ -f "$f" ] || continue
  if [ "$(sha256sum "$f" | cut -d' ' -f1)" = "$3" ]; then
    [ "$f" -ef "/var/lib/ankamon-av/db/$1/$2" ] || ln -f "$f" "/var/lib/ankamon-av/db/$1/$2"
    echo var; break
  fi
done
exit 0'''

_PUT_SIG = r'''umask 022
f="/var/lib/ankamon-av/db/$1/$2"
gzip -dc > "$f.tmp"
if [ "$(sha256sum "$f.tmp" | cut -d' ' -f1)" = "$3" ]; then mv -f "$f.tmp" "$f"; else
  rm -f "$f.tmp"; echo "İmza dosyası bozuk geldi (özet tutmadı)." >&2; exit 7
fi'''

_SIG_DONE = r''': > "/var/lib/ankamon-av/db/$1/.tamam"
find /var/lib/ankamon-av/db -mindepth 1 -maxdepth 1 -type d ! -name "$1" -exec rm -r {} +'''


def deploy(access, ip: str, p: dict, sig: dict) -> None:
    """Eksik motoru ve imza dosyalarını gönderir; özetler doğrulanır."""
    b = engine.device_bundle()
    if not p.get("bundle"):
        with open(engine.DEVICE + "/device-bundle.tar.gz", "rb") as f:
            remote.run(access, ip, _PUT_BUNDLE, b["version"], b["sha256"], stdin_file=f, timeout=600)
    if not p.get("db"):
        for item in sig["files"]:
            # Aynı dosya önceki sürümde varsa bağlanır (main.cvd nadiren değişir), yoksa gönderilir.
            if remote.run(access, ip, _HAVE_SIG, sig["version"], item["name"], item["sha256"], timeout=120).strip() == b"var":
                continue
            with open(item["path"], "rb") as f:
                data = f.read()
            gz = zlib.compressobj(6, zlib.DEFLATED, 31)
            remote.run(access, ip, _PUT_SIG, sig["version"], item["name"], item["sha256"],
                       stdin=gz.compress(data) + gz.flush(), timeout=900)
        remote.run(access, ip, _SIG_DONE, sig["version"])


# Tarama dizini yalnız kimliği değişince sıfırlanır (aynı kimlik = sürdürme).
_PREPARE = r'''umask 077
mkdir -p /var/lib/ankamon-av/scan
chmod 755 /var/lib/ankamon-av
if [ "$(cat /var/lib/ankamon-av/scan/id 2>/dev/null)" != "$1" ]; then
  systemctl stop ankamon-av-scan 2>/dev/null; systemctl stop ankamon-av-engine 2>/dev/null
  rm -rf /var/lib/ankamon-av/scan
  mkdir -p /var/lib/ankamon-av/scan
  printf %s "$1" > /var/lib/ankamon-av/scan/id
fi
exit 0'''

_PUT_FILE = r'''umask 077; cat > "/var/lib/ankamon-av/scan/$1"'''

# Çalışan süreçlerin dosyaları; diskten silinmiş olanların kopyası (bellekten) ayrıca taranır.
_PROCS = r'''
import json, os, shutil
d = "/var/lib/ankamon-av/scan"
paths, n = [], 0
os.makedirs(d + "/procs", exist_ok=True)
for pid in filter(str.isdigit, os.listdir("/proc")):
    exe = "/proc/%s/exe" % pid
    try:
        t = os.readlink(exe)
    except OSError:
        continue
    if t.endswith(" (deleted)"):
        try:
            if n < 20 and os.stat(exe).st_size <= 100 << 20:
                n += 1
                c = "%s/procs/%s.silinmis" % (d, pid)
                shutil.copyfile(exe, c)
                paths.append(c)
        except OSError:
            pass
    elif t.startswith("/"):
        paths.append(t)
cfg = json.load(open(d + "/config.json.in"))
cfg["procs"] = sorted(set(paths))
json.dump(cfg, open(d + "/config.json", "w"))
'''

_START = r'''set -e
v=$1
systemctl stop ankamon-av-scan 2>/dev/null || true
systemctl stop ankamon-av-engine 2>/dev/null || true
systemctl reset-failed ankamon-av-scan ankamon-av-engine 2>/dev/null || true
umask 077
printf %s "$5" | python3 -I -
mkdir -p /var/lib/ankamon-av/engine
chmod 755 /var/lib/ankamon-av/engine
cp /var/lib/ankamon-av/scan/clamd.conf /var/lib/ankamon-av/engine/clamd.conf
chmod 644 /var/lib/ankamon-av/engine/clamd.conf
systemctl set-property --runtime ankamonav.slice CPUQuota="$2" CPUWeight="$3" IOWeight="$4" 2>/dev/null || true
systemd-run --quiet --collect --unit=ankamon-av-engine --slice=ankamonav.slice --description="Ankamon antivirüs motoru" \
 -p DynamicUser=yes -p RuntimeDirectory=ankamon-av -p RuntimeDirectoryMode=0700 -p PrivateNetwork=yes -p PrivateTmp=yes -p PrivateDevices=yes \
 -p ProtectSystem=strict -p ProtectHome=yes -p ProtectKernelTunables=yes -p ProtectKernelModules=yes -p ProtectKernelLogs=yes \
 -p ProtectControlGroups=yes -p ProtectClock=yes -p ProtectHostname=yes -p ProtectProc=invisible -p RestrictNamespaces=yes \
 -p RestrictAddressFamilies=AF_UNIX -p RestrictRealtime=yes -p RestrictSUIDSGID=yes -p LockPersonality=yes -p NoNewPrivileges=yes \
 -p MemoryDenyWriteExecute=yes -p CapabilityBoundingSet= -p SystemCallArchitectures=native -p SystemCallFilter=@system-service \
 -p UMask=0077 -p Nice=10 -p IOSchedulingClass=idle -p OOMScoreAdjust=800 -p Restart=on-failure -p RestartSec=2 -p StartLimitIntervalSec=0 \
 -p StandardOutput=null -p StandardError=null \
 -E LD_LIBRARY_PATH=/opt/ankamon-av/$v/lib -E CVD_CERTS_DIR=/opt/ankamon-av/$v/certs /opt/ankamon-av/$v/clamd -c /var/lib/ankamon-av/engine/clamd.conf
systemd-run --quiet --collect --unit=ankamon-av-scan --slice=ankamonav.slice --description="Ankamon antivirüs taraması" \
 -p PrivateNetwork=yes -p ProtectSystem=strict -p ReadWritePaths=/var/lib/ankamon-av/scan -p ProtectHome=read-only -p ProtectKernelTunables=yes \
 -p ProtectKernelModules=yes -p ProtectControlGroups=yes -p RestrictNamespaces=yes -p RestrictAddressFamilies=AF_UNIX \
 -p NoNewPrivileges=yes -p LockPersonality=yes -p RestrictSUIDSGID=yes -p SystemCallArchitectures=native -p UMask=0077 \
 -p CapabilityBoundingSet=CAP_DAC_READ_SEARCH -p Nice=10 -p IOSchedulingClass=idle -p OOMScoreAdjust=700 -p TimeoutStopSec=60 \
 /usr/bin/python3 -I /opt/ankamon-av/agent.py scan /var/lib/ankamon-av/scan'''


def _quota(level: int) -> tuple[str, str, str]:
    _n, share, _t, cw, iow = LEVELS[level]
    return f"{int(share * 100)}%", str(cw), str(iow)


def start(conn, access, scan: dict, cfg: dict, opts: dict, p: dict) -> None:
    """Taramayı başlatır ya da kaldığı yerden sürdürür. Yarım kalan tarama başladığı imza sürümünde kalır."""
    ip, sid = scan["ip"], scan["id"]
    bundle = engine.device_bundle()
    sig = engine.signatures()
    resume = p.get("scan") == str(sid) and scan["sig_version"] and scan["engine_version"] == bundle["version"]
    version, have = sig["version"], p.get("db")
    if resume and scan["sig_version"] != version and probe(access, ip, bundle["version"], scan["sig_version"]).get("db"):
        version, have = scan["sig_version"], "1"
    store.update(conn, sid, phase="cihaza dağıtılıyor", engine_version=bundle["version"], sig_version=version)
    central.put_agent(access, ip)
    if not p.get("bundle") or not have:
        deploy(access, ip, {"bundle": p.get("bundle"), "db": have}, sig)
    conn.execute(
        """INSERT INTO av_device_engine (device_id, bundle_version, sig_version) VALUES (%s, %s, %s)
           ON CONFLICT (device_id) DO UPDATE SET bundle_version = EXCLUDED.bundle_version, sig_version = EXCLUDED.sig_version,
             request = NULL, note = '', updated_at = now()""", (scan["device_id"], bundle["version"], version))
    if p.get("scan") != str(sid):
        conn.execute("UPDATE av_scans SET progress_offset = 0 WHERE id = %s", (sid,))
    remote.run(access, ip, _PREPARE, str(sid), timeout=90)
    full = {**cfg, "id": sid, "level": scan["level"], "busy_level": BUSY_LEVEL,
            "levels": {str(k): [v[1], v[2]] for k, v in LEVELS.items()}, "engine_version": bundle["version"]}
    conf = engine.conf_lines(f"{BASE}/db/{version}", "/run/ankamon-av/clamd.sock", 4, f"{DEV}/{bundle['version']}/certs",
                             ["TemporaryDirectory /tmp"])
    for name, data in (("config.json.in", json.dumps(full).encode()),
                       ("control.json", json.dumps({"level": scan["level"]}).encode()),
                       ("known.bin", pool.known_blob(conn, version, bundle["version"], opts["clean_days"])),
                       ("clamd.conf", conf.encode())):
        remote.run(access, ip, _PUT_FILE, name, stdin=data, timeout=120)
    remote.run(access, ip, _START, bundle["version"], *_quota(scan["level"]), _PROCS, timeout=90)


_POLL = r'''[ "$(cat /var/lib/ankamon-av/scan/id 2>/dev/null)" = "$1" ] || { echo yok; exit 0; }
systemctl is-active --quiet ankamon-av-scan && echo aktif || echo durdu
cat /var/lib/ankamon-av/scan/status.json 2>/dev/null; echo; echo ---
tail -c "+$(( $2 + 1 ))" /var/lib/ankamon-av/scan/results.jsonl 2>/dev/null | head -c 400000'''


def poll(conn, access, scan: dict) -> tuple[str, dict]:
    """('aktif'|'durdu'|'yok', durum). Yeni sonuç satırlarını veritabanına işler."""
    out = remote.run(access, scan["ip"], _POLL, str(scan["id"]), str(scan["progress_offset"]), timeout=40)
    first, _, rest = out.partition(b"\n")
    state = first.decode().strip()
    if state == "yok":
        return state, {}
    raw, _, results = rest.partition(b"\n---\n")
    try:
        status = json.loads(raw.strip() or b"{}")
    except ValueError:
        status = {}
    end = results.rfind(b"\n") + 1
    for line in results[:end].splitlines():
        try:
            r = json.loads(line)
            if r["t"] == "found":
                store.finding(conn, scan, path=str(r["path"]), area="system" if r["area"] == "system" else "user", package=bool(r["pkg"]),
                              sha256=str(r["sha"])[:64], size=int(r["size"]), signature=str(r["sig"]))
            elif r["t"] == "skip" and r["why"] in store.SKIP_COLUMN:
                store.unscanned(conn, scan, r["why"], str(r["path"]), str(r["detail"]))
        except (ValueError, KeyError, TypeError):
            continue
    if end:
        conn.execute("UPDATE av_scans SET progress_offset = progress_offset + %s WHERE id = %s", (end, scan["id"]))
    if status:
        def num(k):
            return max(0, int(status.get(k) or 0))
        store.update(conn, scan["id"], phase=str(status.get("phase", "")), area=str(status.get("area", "")),
                     current_path=str(status.get("current", "")), files_total=num("total"), files_done=num("done"),
                     bytes_done=num("bytes"), pool_hits=num("pool"), found=num("found"), skipped_big=num("big"),
                     skipped_encrypted=num("encrypted"), skipped_error=num("error"), skipped_limit=num("limit"),
                     level_effective=num("level_effective") or None, level_reason=str(status.get("level_reason", "")))
    status["more"] = len(results) >= 400000
    return state, status


_CONTROL = r'''umask 077
[ "$(cat /var/lib/ankamon-av/scan/id 2>/dev/null)" = "$1" ] || exit 0
cat > /var/lib/ankamon-av/scan/control.tmp && mv -f /var/lib/ankamon-av/scan/control.tmp /var/lib/ankamon-av/scan/control.json
systemctl set-property --runtime ankamonav.slice CPUQuota="$2" CPUWeight="$3" IOWeight="$4" 2>/dev/null
exit 0'''


def control(access, scan: dict, level: int, stop: str = "", effective: int | None = None) -> None:
    """Kademe / duraklat / iptal: ajan 2 sn'de okur. Systemd dilimine uygulanan (ders/oturum nedeniyle düşürülmüş) kademe yazılır."""
    data = {"level": level, **({"stop": stop} if stop else {})}
    remote.run(access, scan["ip"], _CONTROL, str(scan["id"]), *_quota(effective or level), stdin=json.dumps(data).encode())


_FINISH = r'''[ "$(cat /var/lib/ankamon-av/scan/id 2>/dev/null)" = "$1" ] || exit 0
systemctl stop ankamon-av-scan 2>/dev/null; systemctl stop ankamon-av-engine 2>/dev/null
rm -rf /var/lib/ankamon-av/scan /var/lib/ankamon-av/engine
exit 0'''


def finish(conn, access, scan: dict, ok: bool) -> None:
    """Biten taramanın özet envanterini alır, birimleri durdurur, tarama dosyalarını siler."""
    if ok and scan["kind"] == "full":
        raw = zlib.decompress(remote.run(access, scan["ip"], "gzip -c /var/lib/ankamon-av/scan/hashes.raw", timeout=300), 31)
        pool.save_inventory(conn, scan["device_id"], (raw[k:k + 32] for k in range(0, len(raw) - 31, 32)))
    remote.run(access, scan["ip"], _FINISH, str(scan["id"]), timeout=90)


def stop(access, scan: dict) -> None:
    remote.run(access, scan["ip"], r'''[ "$(cat /var/lib/ankamon-av/scan/id 2>/dev/null)" = "$1" ] || exit 0
systemctl stop ankamon-av-scan 2>/dev/null; systemctl stop ankamon-av-engine 2>/dev/null; exit 0''', str(scan["id"]), timeout=90)


_UNINSTALL = r'''systemctl stop ankamon-av-scan 2>/dev/null; systemctl stop ankamon-av-engine 2>/dev/null
rm -rf /opt/ankamon-av /var/lib/ankamon-av/db /var/lib/ankamon-av/scan /var/lib/ankamon-av/engine
rmdir /var/lib/ankamon-av/quarantine /var/lib/ankamon-av 2>/dev/null
[ -d /var/lib/ankamon-av/quarantine ] && echo karantina
systemctl stop ankamonav.slice 2>/dev/null; exit 0'''


def uninstall(access, ip: str) -> str:
    """Motoru, imzaları ve tarama dosyalarını kaldırır; karantinada dosya varsa karantina dizini kalır."""
    out = remote.run(access, ip, _UNINSTALL, timeout=120)
    return "Kaldırıldı; karantinadaki dosyalar korunuyor." if b"karantina" in out else "Kaldırıldı."
