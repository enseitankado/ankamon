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
"""

from __future__ import annotations

import logging
import os
import time

from .. import platforms
from ..executor import ansible_gate, session_probe, soundstate, whoami
from ..executor.jobs import _device_access
from . import device_sessions

log = logging.getLogger(__name__)

INTERVAL_SECONDS = int(os.environ.get("SESSION_PROBE_SECONDS", "30"))
# soon() sonrası en erken bu kadar saniye sonra (art arda uyandırmalar her cihaza art arda SSH açtırmasın).
SOON_MIN_GAP_SECONDS = 5
_last = 0.0
_soon = False
_fresh: set = set()


def soon() -> None:
    """Bir sonraki turda aralığı beklemeden bütün cihazları yokla (SSH güveni değişti — worker ankamon/__main__.py uyandırması)."""
    global _soon
    _soon = True


def run(conn) -> None:
    global _last, _fresh, _soon
    now = time.monotonic()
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
    if now - _last >= INTERVAL_SECONDS or (_soon and now - _last >= SOON_MIN_GAP_SECONDS):
        _last = now
        _soon = False
    elif new:
        devices = new
    else:
        return
    if not devices:
        return
    user, password = _device_access(conn)
    if not password:
        return
    # Tek Ansible çalıştırması, eşzamanlılık makinenin anlık yüküne göre (kullanıcı isteği 2026-12-09).
    n = max(1, min(whoami.dynamic_concurrency(), len(devices)))
    # İşletim sistemine göre betik (Windows: Windows eklentisinin probe.ps1'i — kullanıcı isteği 2026-12-10).
    families = platforms.families(conn, [b["device_id"] for b in devices])
    results = session_probe.probe_many([dict(b) for b in devices], user, password, forks=n, families=families,
                                       disabled=platforms.disabled_extensions(conn)).items()
    manageable = []
    for device_id, res in results:
        if res["ok"]:
            manageable.append(device_id)
            session_probe.store(conn, device_id, res["user"], res["locked"])
            session_probe.store_display(conn, device_id, res["display"])
            session_probe.store_extras(conn, device_id, res)
            device_sessions.from_probe(conn, device_id, res["user"], res.get("age"))
    _first_sound_read(conn, manageable, user, password, n)


# Açılıştan sonra ses sunucusunun (giriş ekranı ya da kullanıcı oturumu) ve HDMI çıkışının hazır olması için beklenen süre;
# okunamazsa (sunucu ya da gerçek çıkış henüz yok) bu süre boyunca RETRY aralığıyla yeniden denenir.
SOUND_SETTLE = "45 seconds"
SOUND_RETRY = "2 minutes"
SOUND_RETRY_FOR = "10 minutes"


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
        groups.setdefault(r["family"] or "linux", []).append({"id": r["device_id"], "ip": r["ip"]})
    done = 0
    for family, hosts in groups.items():
        command, stdin = soundstate.script_for(family, disabled)
        if command is None:
            continue
        res = ansible_gate.run(hosts, user, password, command=command, stdin=stdin, timeout=15 if stdin is None else 25,
                               connect_timeout=6, forks=max(1, min(forks, len(hosts))))
        for h in hosts:
            r = res.get(h["id"]) or {}
            sound = soundstate.parse(r.get("stdout") or "") if r.get("rc") == 0 else None
            soundstate.store(conn, h["id"], sound)
        done += len(hosts)
    if not done:
        return
    log.info("ilk etkinleşmede ses durumu okundu: %d cihaz", done)
