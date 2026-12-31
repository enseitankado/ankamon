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

"""«Metrik izlemeyi kur» bitince cihazın ilk ölçümleri beklenmeden alınır (kullanıcı isteği 2026-12-31: Windows'a metrik izleme
kurulunca ekran önizlemesinin altındaki göstergeler hemen dolsun).

Olağan yolda ilk değer 1–2 dakikayı buluyordu: hedef listesi yazılır, Telegraf dakika başını bekler, yazmayı 15 sn biriktirir; işlemci
kullanımı ve ağ hızı iki örnek arasındaki farktan hesaplandığından bir tur daha geçer. Burada yalnız o cihaz, birkaç saniye arayla iki
kez okunur. Okuyan ve yazan yine Telegraf'tır (`--once`), aynı süzgeç ve aynı etiket numaralarıyla: ikinci bir yazma yolu yoktur.
Olağan toplama `telegraf_targets` ile kaldığı yerden sürer. Başarısızlık kurulumu bozmaz; ölçümler bir sonraki turda gelir.
"""

from __future__ import annotations

import logging
import os
import subprocess
import tempfile
import time

from ..tasks.telegraf_targets import BLOCK

log = logging.getLogger(__name__)

ACTION = "node-exporter"
_BASE_CONFIG = "/etc/ankamon/telegraf.conf"
_GAP_SECONDS = 5
_TIMEOUT = 30


def _once(path: str) -> bool:
    env = {**os.environ, "PG_PASSWORD": os.environ.get("PG_PASSWORD", ""), "SCRAPE_INTERVAL": os.environ.get("SCRAPE_INTERVAL", "60s")}
    done = subprocess.run(["telegraf", "--once", "--quiet", "--strict-env-handling", "--config", _BASE_CONFIG, "--config", path],
                          env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=_TIMEOUT)
    if done.returncode != 0:
        log.warning("ilk ölçüm alınamadı (çıkış %d): %s", done.returncode, done.stdout.decode("utf-8", "replace")[-400:])
    return done.returncode == 0


def _arrived(conn, device_id: int) -> bool:
    """Telegraf cihaza ulaşamasa da 0 ile çıkar: gelen örnek veri tabanında aranır."""
    return conn.execute("SELECT EXISTS (SELECT 1 FROM metrics m JOIN metrics_tag t USING (tag_id) WHERE t.device_id = %s "
                        "AND m.time > now() - interval '1 minute') AS ok", (str(device_id),)).fetchone()["ok"]


def measure(conn, device_id: int, ev) -> bool:
    """Cihazı iki kez okur; sonucu işin çıktısına yazar. exporter_ok beklemeden açılır: kutucuk «kurulu değil» demeyi bırakır, worker
    da uyandırılıp cihazı hemen olağan toplamaya alır."""
    try:
        row = conn.execute("SELECT id, host(ip) AS ip, exporter_port AS port FROM devices WHERE id = %s AND monitor_enabled AND ip IS NOT NULL",
                           (device_id,)).fetchone()
        if not row:
            return False
        ev.add("info", "İlk ölçümler alınıyor…")
        ev.flush()
        with tempfile.NamedTemporaryFile("w", suffix=".conf", encoding="utf-8") as conf:
            conf.write(BLOCK.format(**row))
            conf.flush()
            if not _once(conf.name) or not _arrived(conn, device_id):
                ev.add("info", "İlk ölçümler şimdi alınamadı; birkaç dakika içinde kendiliğinden gelir.")
                return False
            conn.execute("UPDATE devices SET exporter_ok = true WHERE id = %s", (device_id,))
            conn.execute("SELECT pg_notify('ankamon_worker', 'exporter')")
            time.sleep(_GAP_SECONDS)
            _once(conf.name)
        ev.add("ok", "İlk ölçümler alındı: işlemci, bellek, disk, ağ ve sensör değerleri Ekranlar'da önizlemenin altında görünür.")
        return True
    except Exception:  # noqa: BLE001 — ölçüm kurulumun sonucunu değiştirmez
        log.exception("ilk ölçüm: cihaz %s", device_id)
        return False
