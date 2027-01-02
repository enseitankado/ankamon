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

"""Cihazdaki grafik oturumun ANLIK durumu: kim oturum açmış, ekran kilitli mi (SSH + loginctl).

Cihazlar grid'inin "Oturum" sütununu besler (bkz. tasks/session_probe.py periyodik yoklama,
devices.session_username/session_locked/session_checked_at — migration 012).

ETAP'ta ekran kilidi LightDM'in `dm-tool lock`'udur (Cinnamon'un custom-screensaver-command'ı):
kilitlenince kullanıcının oturumu AÇIK kalır ama pasifleşir, seat0'da giriş ekranı (greeter) aktif
olur. Bu yüzden "kilitli" = seat0'da kullanıcı oturumu var ama hiçbiri aktif değil — ya da logind'in
LockedHint'i (başka bir kilit programı kullanılırsa) "yes". Uzak (SSH, Seat boş) oturumlar sayılmaz.

Oturum başına "Age=<saniye>" (oturum ne kadar önce açıldı) da okunur: log göndermeyen cihazların oturum geçmişi bununla
tutulur (tasks/device_sessions.from_probe). Süre cihazın kendi saatinde hesaplanır, saati yanlış cihazda da doğrudur.
Saat pili olmayan cihaz (ör. Raspberry Pi) eski saatle açılıp oturumdan sonra ağ saatine geçer; bu yüzden süre, saat
değişiminden etkilenmeyen açılış sayacını (oturumun açılışından beri geçen süre) aşamaz.

"UP <saniye>" satırı: cihaz kaç saniyedir açık (devices.boot_at, göç 148 — ekran kutucuğunda cihaz adının ipucu; kullanıcı isteği
2027-01-02). Süre okunduğundan saati yanlış cihazda da doğrudur. Linux'ta /proc/uptime; öteki aileler aynı satırı kendi betiğiyle yazar.
"""

from __future__ import annotations

import json

from .. import ext
from . import ansible_gate, inputlock, netif, screenlock, session_family, soundstate

# Son satır: etkin VT'deki X'in monitör güç durumu ("M On|Off|Standby|Suspend" — bkz. 025_device_display_state.sql;
# X seçimi screen/remote.py ile aynı).
_SCRIPT = r"""
for s in $(loginctl list-sessions --no-legend 2>/dev/null | awk '$4 == "seat0" {print $1}'); do
  echo "S"
  loginctl show-session "$s" -p Name -p Class -p Active -p LockedHint 2>/dev/null
  t=$(LC_ALL=C loginctl show-session "$s" -p Timestamp 2>/dev/null | cut -d= -f2-)
  m=$(loginctl show-session "$s" -p TimestampMonotonic 2>/dev/null | cut -d= -f2)
  [ -n "$t" ] && t=$(date -d "$t" +%s 2>/dev/null) && [ -n "$t" ] && awk -v a="$(( $(date +%s) - t ))" -v m="${m:-0}" '
    { u = int($1 - m / 1000000); if (m > 0 && u >= 0 && (a < 0 || a > u)) a = u; print "Age=" a }' /proc/uptime
done
vt=$(cat /sys/class/tty/tty0/active 2>/dev/null)
set -- $(ps -eo args= | awk -v vt="vt${vt#tty}" '
  $1 ~ /(^|\/)Xorg$/ { d = ""; a = ""; m = 0
    for (i = 2; i <= NF; i++) { if ($i ~ /^:[0-9]+$/) d = $i; if ($i == "-auth") a = $(i + 1); if ($i == vt) m = 1 }
    if (m && d != "") { print d, a; exit } }')
[ -n "$1" ] && echo "M $(DISPLAY="$1" XAUTHORITY="$2" xset q 2>/dev/null | awk '/Monitor is/ { print $3 }')"
# Ekranda Xorg yok ve hiçbir X soketi de yok (Xwayland/Xvnc dahil): masaüstüsüz cihaz (screen/remote.py ile aynı ölçüt).
[ -z "$1" ] && ! ls /tmp/.X11-unix/X* >/dev/null 2>&1 && echo "X none"
echo "UP $(cut -d. -f1 /proc/uptime 2>/dev/null)"
""" + netif.SCRIPT + screenlock.SCRIPT + inputlock.SCRIPT + soundstate.LIMIT_SCRIPT
# Aynı SSH turunda: ağ arabirimleri (NI/ND/NM/NW/NR satırları, bkz. executor/netif.py), Ankamon ekran kilidi (L satırı,
# bkz. executor/screenlock.py), ses SINIRI (AL satırı, bkz. executor/soundstate.py — ses düzeyi burada okunmaz: kullanıcı
# isteği 2026-11-26, yalnız istenince) ve eklentilerin parçaları (ext.session_parts — ör. dağıtımın otomatik kapatma
# geri sayımı; ya da özel eklentinin cihaza bağlı mikrofon/kamera aygıtlarını netifs'e katması — Ekranlar önizlemesinin alt barı
# için). Çekirdek eklenti parçalarını adıyla bilmez.


def _script() -> str:
    return _SCRIPT + "".join(p["script"] for p in ext.session_parts())


def _shutdown(output: str) -> dict | None:
    """Eklenti parçalarının ilk otomatik kapanma geri sayımı (yoksa None)."""
    for part in ext.session_parts():
        fn = part.get("shutdown")
        if callable(fn):
            try:
                value = fn(output)
            except Exception:  # noqa: BLE001 — eklenti hatası yoklamayı düşürmesin
                value = None
            if value:
                return value
    return None



def display_state(output: str) -> str:
    """Betiğin "M <durum>" satırından monitör durumu ("On", "Off", "Standby", "Suspend"; bilinmiyorsa "")."""
    for line in output.splitlines():
        if line.startswith("M "):
            state = line[2:].strip()
            return state if state in ("On", "Off", "Standby", "Suspend") else ""
    return ""


def _user_sessions(output: str) -> list[dict]:
    """Betiğin oturum bölümleri; giriş ekranının kendi oturumu hariç."""
    sessions: list[dict] = []
    for line in output.splitlines():
        line = line.strip()
        if line.startswith("M ") or line == "X none":
            continue
        if line == "S":
            sessions.append({})
        elif "=" in line and sessions:
            key, _, value = line.partition("=")
            if " " not in key:  # loginctl anahtarları boşluksuz; ek bölümlerin satırları (SD …) karışmasın
                sessions[-1][key] = value
    return [s for s in sessions if s.get("Class") == "user" and s.get("Name") and s.get("Name") != "lightdm"]


def up_seconds(output: str) -> int | None:
    """Betiğin "UP <saniye>" satırı: cihazın açık olduğu süre; okunamadıysa None."""
    for line in output.splitlines():
        if line.startswith("UP ") and line[3:].strip().isdigit():
            return int(line[3:])
    return None


def parse(output: str) -> tuple[str | None, bool]:
    """loginctl çıktısından (kullanıcı ya da None, kilitli mi)."""
    users = _user_sessions(output)
    if not users:
        return None, False
    active = next((s for s in users if s.get("Active") == "yes"), None)
    if active:
        return active["Name"], active.get("LockedHint") == "yes"
    return users[0]["Name"], True   # oturum açık ama seat0'da greeter aktif: dm-tool lock


def session_age(output: str, user: str | None) -> int | None:
    """Kullanıcının en eski oturumunun yaşı (saniye); bildirilmediyse ya da anlamsızsa (eksi) None."""
    ages = [int(s["Age"]) for s in _user_sessions(output) if s["Name"] == user and s.get("Age", "").isdigit()]
    return max(ages) if ages else None


def probe(device: dict, user: str, password: str, timeout: int = 8, family: str | None = None,
          disabled=frozenset()) -> dict:
    """Döner: {"ok": bool, "user": str|None, "locked": bool, "display": str, "netifs": dict|None,
    "shutdown": dict|None, "screen_locked": bool, "error": str}. device: {"device_id" ya da "id", "ip"}."""
    device_id = device.get("device_id", device.get("id")) or 0
    return probe_many([{"device_id": device_id, "ip": device.get("ip")}], user, password, timeout=timeout,
                      forks=1, families={device_id: family} if family else None, disabled=disabled)[device_id]


def scripted(family: str | None, disabled=frozenset()) -> bool:
    """Bu aile eklentinin kendi betiğiyle mi yoklanıyor (Windows)? Değilse Linux betiği."""
    return bool(family and family != "linux" and session_family.script_body("probe", family, disabled))


def probe_many(devices: list[dict], user: str, password: str, timeout: int = 8, forks: int = 20,
               families: dict | None = None, disabled=frozenset(), details=frozenset(), on_result=None) -> dict:
    """Birçok cihazı tek Ansible çalıştırmasıyla yoklar (SSH güveni süzgecinden; executor/ansible_gate, kullanıcı isteği
    2026-12-09). devices: [{"device_id", "ip"}]. Döner: device_id → probe() sonucu.
    families: device_id → işletim sistemi ailesi. Betiği eklentide olan aile (Windows: ext/windows/session/probe.ps1 —
    kullanıcı isteği 2026-12-10) kendi betiğiyle, ayrı bir Ansible çalıştırmasında yoklanır; çıktısı aynı biçimdedir
    (loginctl satırları, bkz. parse). Öteki aileler bugüne dek olduğu gibi Linux betiğiyle.
    details: ayrıntısı da (ağ kartı, USB, ses sınırı, mikrofon, kamera) istenen cihazlar — yalnız eklentide «probe_ayrinti» betiği olan
    ailede anlamlıdır (kullanıcı isteği 2026-12-26); ötekilerde betik zaten hepsini okur. Sonucun "details" alanı ayrıntının okunup
    okunmadığını söyler: okunmadıysa store_extras ÇAĞRILMAZ (eldeki bilgi silinirdi).
    on_result(device_id, sonuç): cihaz biter bitmez, çağıranın iş parçacığında."""
    families = families or {}
    groups: dict[tuple | None, list] = {}
    for d in devices:
        family = families.get(d["device_id"])
        key = None
        if scripted(family, disabled):
            split = session_family.script_body("probe_ayrinti", family, disabled) is not None
            key = (family, "probe_ayrinti" if split and d["device_id"] in details else "probe", split)
        groups.setdefault(key, []).append({"id": d["device_id"], "ip": d.get("ip")})
    out: dict = {}

    def finish(key: tuple | None, device_id: int, res: dict) -> None:
        if device_id in out:
            return
        r = _result(res)
        r["details"] = key is None or not key[2] or key[1] == "probe_ayrinti"
        if key is not None:      # Linux dışı aileler X sunucusu kavramını taşımaz (NULL = bilinmiyor)
            r["no_graphics"] = None
        out[device_id] = r
        if on_result:
            on_result(device_id, r)

    for key, hosts in groups.items():
        # Kapı her cihazın sonucunu geldiği an bildirir: aynı gruptaki yavaş cihaz ötekilerin sonucunu bekletmez.
        notify = {"on_result": lambda device_id, res, key=key: finish(key, device_id, res)} if on_result else {}
        if key is None:
            res = ansible_gate.run(hosts, user, password, command=_script(), timeout=timeout,
                                   connect_timeout=min(timeout, 6), forks=forks, **notify)
        else:
            family, name, _split = key
            command, stdin = session_family.stdin_command(family, session_family.script_body(name, family, disabled))
            res = ansible_gate.run(hosts, user, password, command=command, stdin=stdin,
                                   timeout=max(timeout, session_family.POWERSHELL_MIN_TIMEOUT),
                                   connect_timeout=min(timeout, 6), forks=forks, **notify)
        for h in hosts:
            finish(key, h["id"], res[h["id"]])

    return out


def _result(res: dict) -> dict:
    if res["status"] == "unreachable" and res["output"] == "Cihazın IP adresi yok.":
        return {"ok": False, "user": None, "locked": False, "error": "IP yok"}
    if res["status"] == "timeout":
        return {"ok": False, "user": None, "locked": False, "error": "zaman aşımı", "timeout": True}
    if res["rc"] != 0:
        return {"ok": False, "user": None, "locked": False, "error": f"bağlantı çıkış kodu {res['rc']}"}
    out = res["stdout"]
    name, locked = parse(out)
    # Ağ arabirimleri; eklentiler netifs'i zenginleştirebilir (ext SESSION_PARTS "netifs" — ör. mikrofon/kamera).
    netifs = netif.parse(out)
    for part in ext.session_parts():
        enrich = part.get("netifs")
        if callable(enrich):
            try:
                netifs = enrich(out, netifs) or netifs
            except Exception:
                pass  # bir eklenti ötekini ya da yoklamayı bozmasın
    return {"ok": True, "user": name, "locked": locked, "age": session_age(out, name), "display": display_state(out),
            "netifs": netifs, "shutdown": _shutdown(out),
            "no_graphics": "X none" in out.splitlines(),
            "screen_locked": "L 1" in out.splitlines(), "input_locks": inputlock.parse(out),
            "sound": soundstate.parse(out), "up": up_seconds(out), "error": ""}


def store_extras(conn, device_id: int, res: dict) -> None:
    """Ağ arabirimleri, otomatik kapatma, ekran kilidi ve ses sınırını yazar (ses düzeyi/sessiz burada değil — soundstate.store) (bkz. göç 026, 035, 059, 060; None =
    bilinmiyor/yok). Wi-Fi kartının kalıcı MAC'i okunduysa Cihazlar ▸ Kablosuz MAC'e (devices.wifi_mac, göç 043)
    de yazılır — donanımdan okunan değer elle girileni günceller; kart okunamadıysa eski değer kalır.
    Açılış anı (göç 148) cihazın açık kaldığı süreden hesaplanır; yoklamalar arasındaki bir iki saniyelik oynama yazılmaz, yoksa
    ekran kutucukları her turda yenilenirdi. Süre okunamadıysa eski değer ve okunma anı kalır."""
    sound = res.get("sound") or {}
    up = res.get("up")
    conn.execute(
        "UPDATE devices SET netifs = %s::jsonb, autoshutdown = %s::jsonb, screen_locked = %s, input_locks = %s,"
        " wifi_mac = COALESCE(%s::macaddr, wifi_mac), sound_limit = %s, no_graphics = %s, netifs_at = now(),"
        " boot_at = CASE WHEN %s::bigint IS NULL OR abs(extract(epoch FROM boot_at - (now() - make_interval(secs => %s::bigint)))) < 90"
        "                THEN boot_at ELSE now() - make_interval(secs => %s::bigint) END,"
        " boot_read_at = CASE WHEN %s::bigint IS NULL THEN boot_read_at ELSE now() END WHERE id = %s",
        (json.dumps(res.get("netifs")) if res.get("netifs") else None,
         json.dumps(res.get("shutdown")) if res.get("shutdown") else None,
         bool(res.get("screen_locked")), res.get("input_locks") or [], netif.wifi_mac(res.get("netifs")),
         sound.get("limit"), res.get("no_graphics"), up, up, up, up, device_id))


def store_failure(conn, device_id: int, res: dict) -> None:
    """Başarısız yoklamanın nedeni (göç 137, kullanıcı isteği 2026-12-26): cihaz bağlantıyı kabul edip süresinde yanıt vermediyse
    «yavaş yanıt veriyor» denir — anahtar ya da parola reddiyle karışıyordu. Başarılı yoklama (store) işareti kaldırır."""
    slow = bool(res.get("timeout"))
    conn.execute("UPDATE devices SET session_probe_timeout = %s WHERE id = %s AND session_probe_timeout IS DISTINCT FROM %s",
                 (slow, device_id, slow))


def store_screen_lock(conn, device_id: int, locked: bool) -> None:
    """Ekran ▸ Kilitle / Kilidi aç başarılı olunca (bkz. runner) — bir sonraki yoklamayı beklemeden."""
    conn.execute("UPDATE devices SET screen_locked = %s WHERE id = %s", (locked, device_id))


def store_display(conn, device_id: int, state: str) -> None:
    """Monitör güç durumunu yazar ("" = bilinmiyor → NULL)."""
    conn.execute("UPDATE devices SET display_state = NULLIF(%s, '') WHERE id = %s", (state, device_id))


def store(conn, device_id: int, user: str | None, locked: bool | None = None) -> None:
    """Cihazın oturum durumunu yazar. user boş/None = oturum kapalı. locked None ise (ör. `who`
    tabanlı "Oturumları sorgula" kilidi bilmez) kullanıcı değişmediyse önceki kilit durumu korunur,
    değiştiyse kilitsiz sayılır — bir sonraki periyodik yoklama kesinleştirir."""
    conn.execute(
        """UPDATE devices SET
               session_locked = CASE WHEN %(locked)s::boolean IS NOT NULL THEN %(locked)s::boolean
                                     WHEN session_username IS NOT DISTINCT FROM %(user)s THEN session_locked
                                     ELSE false END,
               session_username = %(user)s,
               session_checked_at = now(),
               session_probe_timeout = false
           WHERE id = %(id)s""",
        {"user": (user or "").strip() or None, "locked": locked, "id": device_id})
    # Onaydan sonraki ilk başarılı giriş = istemci artık yönetilebilir: «Yeni istemci eklendi» bildirimi bu anı bekler
    # (göç 129, SshTrustApi::feed; kullanıcı isteği 2026-12-23). Birincil anahtarla, yalnız ilk kez yazar.
    # İstemci kurulumu sürerken ya da son kurulum denemesi başarısızken PAROLALI giriş «eklendi» sayılmaz (kullanıcı isteği
    # 2026-12-25: «Ekle»den ~20 sn sonra kart çıkıyordu; pencerede kurulum dakikalarca sürüyor, Varlıklar «Hayır (parola)» diyordu).
    # Kurulum başarıyla bitince not temizlenir (client_lifecycle.note ok=True), cihaz anahtara geçer: kart o an çıkar.
    conn.execute(
        """UPDATE device_ssh_trust t SET first_managed_at = now()
            WHERE t.device_id = %s AND t.first_managed_at IS NULL AND t.first_approved_at IS NOT NULL AND t.auth <> 'none'
              AND (t.auth = 'key' OR (COALESCE(t.auto_enroll_note, '') = ''
                   AND NOT EXISTS (SELECT 1 FROM job_targets jt JOIN jobs j ON j.id = jt.job_id
                                    WHERE jt.device_id = t.device_id AND jt.status IN ('queued', 'running')
                                      AND j.type IN ('client_install', 'auto_client_enroll', 'windows_admin_install'))))""",
        (device_id,))
