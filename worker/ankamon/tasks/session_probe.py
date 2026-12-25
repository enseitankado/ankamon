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

"""Çevrimiçi cihazların anlık oturum durumunu (kullanıcı + kilit) SSH ile periyodik yoklar.

Cihazlar grid'inin "Oturum" sütunu için (bkz. executor/session_probe.py). Worker'ın hızlı döngüsünde
(STATUS_TICK_SECONDS) çağrılır ama yalnız INTERVAL_SECONDS'ta bir gerçekten çalışır — her cihaza
10 sn'de bir SSH açmak gereksiz yük olurdu. Cihazlar paralel yoklanır (eşzamanlılık konteynerin o
anki yüküne göre, bkz. whoami.dynamic_concurrency); veritabanına yazma ana iş parçacığında yapılır.

Betiği eklentide olan aile (Windows) arka planda yoklanır (kullanıcı isteği 2026-12-26): zayıf bir bilgisayarda yoklama 45 sn'ye dek
sürebilir; döngü beklerse BÜTÜN cihazların çevrim içi/dışı bilgisi gecikirdi. Tur en çok BACKGROUND_WAIT_SECONDS bekler (sağlıklı
cihazlar bu sürede biter, sonuç bugünkü gibi hemen yazılır); geciken cihazın sonucu sonraki turlarda yazılır, o sürede yeniden
yoklanmaz. Oturum 30 sn'de bir, yavaş okunan ayrıntı (ağ kartı, USB, ses sınırı, mikrofon, kamera) DETAIL_SECONDS'ta bir okunur.
"""

from __future__ import annotations

import logging
import os
import queue
import threading
import time

from .. import platforms
from ..executor import ansible_gate, session_family, session_probe, soundstate, whoami
from ..executor.jobs import _device_access
from . import device_sessions

log = logging.getLogger(__name__)

INTERVAL_SECONDS = int(os.environ.get("SESSION_PROBE_SECONDS", "30"))
# soon() sonrası en erken bu kadar saniye sonra (art arda uyandırmalar her cihaza art arda SSH açtırmasın).
SOON_MIN_GAP_SECONDS = 5
# Ayrıntılı yoklama aralığı; süresinde bitmediyse o cihazda daha uzun ara verilir (yavaş cihaz sürekli meşgul edilmesin).
DETAIL_SECONDS = 120
DETAIL_RETRY_SECONDS = 600
BACKGROUND_WAIT_SECONDS = 8
_last = 0.0
_soon = False
_fresh: set = set()
_detail_due: dict[int, float] = {}      # device_id → sıradaki ayrıntılı yoklama (time.monotonic)
_pending: set[int] = set()              # arka planda yoklanan cihazlar (yalnız ana iş parçacığı değiştirir)
_sound_pending: set[int] = set()        # arka planda ses durumu okunan cihazlar (aynı kural)
_done: queue.Queue = queue.Queue()      # arka plandan ana iş parçacığına: (tür, device_id, sonuç, ayrıntı istendi mi)


def soon() -> None:
    """Bir sonraki turda aralığı beklemeden bütün cihazları yokla (SSH güveni değişti — worker ankamon/__main__.py uyandırması)."""
    global _soon
    _soon = True


def _store(conn, device_id: int, res: dict, details: bool = False) -> bool:
    """Yoklama sonucunu yazar; giriş başarılıysa True. details: cihazdan ayrıntı da istenmişti (yalnız arka plan)."""
    if res["ok"]:
        session_probe.store(conn, device_id, res["user"], res["locked"])
        session_probe.store_display(conn, device_id, res["display"])
        if res["details"]:
            session_probe.store_extras(conn, device_id, res)
        device_sessions.from_probe(conn, device_id, res["user"], res.get("age"))
        return True
    if details and res.get("timeout"):
        # Ayrıntı yetişmedi; oturumun okunup okunamadığını bir sonraki hafif yoklama söyler — «yavaş» işareti ona bırakılır.
        _detail_due[device_id] = time.monotonic() + DETAIL_RETRY_SECONDS
    else:
        session_probe.store_failure(conn, device_id, res)
    return False


def _start(devices: list[dict], user: str, password: str, forks: int, families: dict, disabled) -> None:
    """Cihazları arka planda yoklar; sonuçlar cihaz bittikçe _done'a düşer. Ayrıntı isteyenler ayrı çalıştırmada: hafif yoklamanın
    sonucunu bekletmesinler."""
    now = time.monotonic()
    light, full = [], []
    for d in devices:
        due = _detail_due.setdefault(d["device_id"], now)   # yeni cihazda önce hafif yoklama: «Yönetilebilir» beklemesin
        if due < now:
            _detail_due[d["device_id"]] = now + DETAIL_SECONDS
        (full if due < now else light).append(d)
    for batch, details in ((light, False), (full, True)):
        if not batch:
            continue
        ids = [d["device_id"] for d in batch]
        _pending.update(ids)

        def work(batch=batch, ids=ids, details=details) -> None:
            seen = set()

            def on_result(device_id: int, res: dict) -> None:
                seen.add(device_id)
                _done.put(("probe", device_id, res, details))

            try:
                session_probe.probe_many(batch, user, password, forks=min(forks, len(batch)), families=families, disabled=disabled,
                                         details=frozenset(ids) if details else frozenset(),
                                         on_result=on_result)
            except Exception:  # noqa: BLE001 — arka plan hatası döngüyü durdurmaz; cihazlar aşağıda serbest kalır
                log.exception("arka plan oturum yoklaması başarısız")
            finally:
                for device_id in ids:
                    if device_id not in seen:
                        _done.put(("probe", device_id, None, details))

        threading.Thread(target=work, name="oturum-yoklama", daemon=True).start()


def _collect(conn, wait: float = 0.0, ids=frozenset()) -> list[int]:
    """Arka planda biten sonuçları yazar; girişi başarılı cihazları döner. ids: bunların yoklaması için en çok ``wait`` saniye
    beklenir (önceki turdan kalan yavaş cihaz beklenmez). Sonucu gelen cihaz, partisindeki yavaş cihaz sürerken de serbest kalır."""
    ok = []
    deadline = time.monotonic() + wait
    while True:
        left = deadline - time.monotonic()
        try:
            kind, device_id, res, details = _done.get(timeout=left) if left > 0 and _pending & ids else _done.get_nowait()
        except queue.Empty:
            return ok
        (_pending if kind == "probe" else _sound_pending).discard(device_id)      # cihaz yeniden yoklanabilir
        if res is None:      # iş sonuç vermeden bitti
            continue
        try:
            if kind == "sound":
                soundstate.store(conn, device_id, res.get("sound"))
            elif _store(conn, device_id, res, details):
                ok.append(device_id)
        except Exception:  # noqa: BLE001 — ör. cihaz kaydı bu arada silindi
            log.exception("oturum yoklaması sonucu yazılamadı: cihaz %s", device_id)


def run(conn) -> None:
    global _last, _fresh, _soon
    now = time.monotonic()
    manageable = _collect(conn)
    devices = conn.execute(
        # Sensör toplaması kapalı cihazlar da (monitor_enabled): başarılı root girişi «Yönetilebilir»in tek ölçütü
        # (DevicesApi manageable — kullanıcı isteği 2026-11-10); SSH portu kapalı cihaza girilemez, yoklanmaz.
        # Yalnız varlığı temsil eden kayıt (göç 132, asset_only) yönetilmez; yoklanmaz.
        "SELECT id AS device_id, host(ip) AS ip FROM devices WHERE online AND ip IS NOT NULL AND NOT asset_only"
    ).fetchall()
    # Yeni çevrim içi olan (açılan, ağ değiştiren, kaydı yeni açılan) cihaz aralığı beklemeden yoklanır (kullanıcı isteği
    # 2026-11-26: Varlıklar'a giren cihazın «Yönetilebilir»i bir dakikaya yakın «Hayır» kalıyordu).
    ids = {b["device_id"] for b in devices}
    new = [b for b in devices if b["device_id"] not in _fresh]
    _fresh = ids
    for gone in set(_detail_due) - ids:
        del _detail_due[gone]
    if now - _last >= INTERVAL_SECONDS or (_soon and now - _last >= SOON_MIN_GAP_SECONDS):
        _last = now
        _soon = False
    else:
        devices = new
    if not devices and not manageable:
        return
    user, password = _device_access(conn)
    if not password:
        return
    # Tek Ansible çalıştırması, eşzamanlılık makinenin anlık yüküne göre (kullanıcı isteği 2026-12-09).
    n = max(1, min(whoami.dynamic_concurrency(), len(devices) or len(manageable)))
    if devices:
        # İşletim sistemine göre betik (Windows: Windows eklentisinin probe.ps1'i — kullanıcı isteği 2026-12-10).
        families = platforms.families(conn, [b["device_id"] for b in devices])
        disabled = platforms.disabled_extensions(conn)
        background = [dict(b) for b in devices if session_probe.scripted(families.get(b["device_id"]), disabled)]
        others = [dict(b) for b in devices if not session_probe.scripted(families.get(b["device_id"]), disabled)]
        # Önceki yoklaması süren cihaz atlanır; «yeni» sayılıp atlandıysa bir sonraki turda yine yeni sayılır.
        _fresh -= {b["device_id"] for b in new if b["device_id"] in _pending}
        started = time.monotonic()
        background = [b for b in background if b["device_id"] not in _pending]
        if background:
            _start(background, user, password, n, families, disabled)
        if others:
            for device_id, res in session_probe.probe_many(others, user, password, forks=min(n, len(others)), families=families,
                                                           disabled=disabled).items():
                if _store(conn, device_id, res):
                    manageable.append(device_id)
        if background:
            manageable += _collect(conn, BACKGROUND_WAIT_SECONDS - (time.monotonic() - started),
                                   {b["device_id"] for b in background})
    _first_sound_read(conn, manageable, user, password, n)


# Açılıştan sonra ses sunucusunun (giriş ekranı ya da kullanıcı oturumu) ve HDMI çıkışının hazır olması için beklenen süre;
# okunamazsa (sunucu ya da gerçek çıkış henüz yok) bu süre boyunca RETRY aralığıyla yeniden denenir.
SOUND_SETTLE = "45 seconds"
SOUND_RETRY = "2 minutes"
SOUND_RETRY_FOR = "10 minutes"


def _sound(res: dict | None) -> dict | None:
    return soundstate.parse(res.get("stdout") or "") if res and res.get("rc") == 0 else None


def _start_sound(hosts: list[dict], user: str, password: str, command: str, stdin: str, forks: int) -> None:
    """Ses durumunu arka planda okur; sonucu bir sonraki tur yazar (_collect)."""
    _sound_pending.update(h["id"] for h in hosts)

    def work() -> None:
        try:
            res = ansible_gate.run(hosts, user, password, command=command, stdin=stdin,
                                   timeout=session_family.POWERSHELL_MIN_TIMEOUT, connect_timeout=6,
                                   forks=max(1, min(forks, len(hosts))))
        except Exception:  # noqa: BLE001
            log.exception("arka planda ses durumu okunamadı")
            res = {}
        for h in hosts:
            _done.put(("sound", h["id"], {"sound": _sound(res.get(h["id"]))}, False))

    threading.Thread(target=work, name="ses-durumu", daemon=True).start()


def _first_sound_read(conn, manageable: list, user: str, password: str, forks: int) -> None:
    """Yönetilebilir cihaz etkin olunca ses durumunu bir kez okur (kullanıcı isteği 2026-12-21; göç 124). Ses düzeyi sürekli
    yoklanmaz (kullanıcı isteği 2026-11-26 — bkz. executor/soundstate.py): yalnız bu açılıştan sonra hiç okunmamışsa.
    Linux'ta loginctl + pactl, Windows'ta eklentinin session/sound.ps1'i (kullanıcı isteği 2026-12-21); ses betiği olmayan aile
    atlanır. Okunamayan değer bilinmiyor yazılır."""
    if not manageable:
        return
    rows = conn.execute(
        f"""SELECT id AS device_id, host(ip) AS ip, device_os_family(id) AS family FROM devices
             WHERE id = ANY(%s) AND online AND online_since IS NOT NULL AND ip IS NOT NULL
               AND online_since < now() - interval '{SOUND_SETTLE}'
               AND (sound_checked_at IS NULL OR sound_checked_at < online_since
                    OR (sound_muted IS NULL AND sound_volume IS NULL AND sound_checked_at < now() - interval '{SOUND_RETRY}'
                        AND now() < online_since + interval '{SOUND_RETRY_FOR}'))""", (manageable,)).fetchall()
    disabled = platforms.disabled_extensions(conn)
    groups: dict = {}
    for r in rows:
        if r["device_id"] not in _sound_pending:
            groups.setdefault(r["family"] or "linux", []).append({"id": r["device_id"], "ip": r["ip"]})
    done = 0
    for family, hosts in groups.items():
        command, stdin = soundstate.script_for(family, disabled)
        if command is None:
            continue
        if stdin is not None:      # eklentinin betiği (Windows): yavaş cihaz döngüyü bekletmesin (bkz. modül belgesi)
            _start_sound(hosts, user, password, command, stdin, forks)
            continue
        res = ansible_gate.run(hosts, user, password, command=command, timeout=15,
                               connect_timeout=6, forks=max(1, min(forks, len(hosts))))
        for h in hosts:
            soundstate.store(conn, h["id"], _sound(res.get(h["id"])))
        done += len(hosts)
    if not done:
        return
    log.info("ilk etkinleşmede ses durumu okundu: %d cihaz", done)
