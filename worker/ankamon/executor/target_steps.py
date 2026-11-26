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

"""Görev hedefinin (job_targets satırı) ara adım ilerlemesi: cihaz başına "şu an hangi adımda" bilgisi.

Sağlık ▸ Denetle ▸ ② Tara (kullanıcı isteği 2026-11-26): ilerleme çubuğu yalnız biten cihaz sayısıyla kaba kaba
ilerliyordu. Uzun süren denetimlerde (anomaly_scan, diagnose) her cihazın o anki adımı job_targets.progress'e
({"i": adım sırası 0'dan, "n": adım sayısı, "text": adım adı, "kind": anomali türü ya da yok} — göç 066) yazılır;
/api/jobs/{id} bunu döndürür, ön yüz (ankamon.ui.StepProgressBar) toplamı cihaz × adım olarak ince taneli hesaplar.

Cihazdaki betik adım geçişlerini işaret satırlarıyla bildirir (ör. "@@STEP Çekirdek günlüğü taranıyor"); ssh çıktısı
satır satır okunur (marked_run), işaret görülünce adım yazılır. Adım yazımı hiçbir zaman taramayı düşürmez (sütun
yoksa ya da veritabanı hata verirse sessizce geçilir).
"""

from __future__ import annotations

import json
import logging
import os
import selectors
import subprocess
import threading
import time

log = logging.getLogger(__name__)


class TargetSteps:
    """Bir cihazın adımlarını job_targets.progress'e yazar. conn bu iş parçacığının kendi bağlantısı olmalı."""

    def __init__(self, conn, job_id: int, device_id: int, total: int):
        self.conn = conn
        self.job_id = job_id
        self.device_id = device_id
        self.total = max(1, int(total))
        self.index = -1
        self._broken = False

    def step(self, text: str, kind: str | None = None, index: int | None = None) -> None:
        """Yeni adım başladı (verilmezse bir sonraki sıra). Sıra geri gitmez, adım sayısını aşmaz."""
        index = self.index + 1 if index is None else index
        self.index = max(self.index, min(index, self.total - 1))
        if self._broken:
            return
        value = {"i": self.index, "n": self.total, "text": text}
        if kind:
            value["kind"] = kind
        try:
            self.conn.execute(
                "UPDATE job_targets SET progress = %s::jsonb WHERE job_id = %s AND device_id = %s"
                " AND status IN ('queued', 'running')",
                (json.dumps(value, ensure_ascii=False), self.job_id, self.device_id))
        except Exception:  # noqa: BLE001 — ilerleme yalnız gösterimdir; tarama sürer
            self._broken = True
            log.warning("job_targets.progress yazılamadı (göç 066 uygulanmamış olabilir)", exc_info=True)


def marked_run(cmd: list[str], *, env: dict, timeout: float, marker: str, on_marker,
               input_bytes: bytes | None = None, keep_markers: bool = False) -> tuple[int, bytes, bytes]:
    """subprocess.run(stdout/stderr PIPE, timeout) karşılığı; stdout satır satır okunur, `marker` ile başlayan
    satırda on_marker(satırın geri kalanı) çağrılır. keep_markers=False ise işaret satırları çıktıya katılmaz.
    Döner: (çıkış kodu, stdout, stderr). Süre aşılırsa süreç öldürülür, subprocess.TimeoutExpired fırlatılır."""
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE if input_bytes is not None else subprocess.DEVNULL,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env)
    err: list[bytes] = []
    readers = [threading.Thread(target=lambda: err.append(proc.stderr.read()), daemon=True)]
    if input_bytes is not None:
        def feed():
            try:
                proc.stdin.write(input_bytes)
                proc.stdin.close()
            except OSError:
                pass
        readers.append(threading.Thread(target=feed, daemon=True))
    for t in readers:
        t.start()
    deadline = time.monotonic() + timeout
    mark = marker.encode()
    out: list[bytes] = []
    buf = b""

    def expire():
        proc.kill()
        proc.wait()
        raise subprocess.TimeoutExpired(cmd, timeout)

    with selectors.DefaultSelector() as sel:
        sel.register(proc.stdout, selectors.EVENT_READ)
        while True:
            left = deadline - time.monotonic()
            if left <= 0:
                expire()
            if not sel.select(left):
                continue
            chunk = os.read(proc.stdout.fileno(), 65536)
            if not chunk:
                break
            buf += chunk
            while b"\n" in buf:
                line, buf = buf.split(b"\n", 1)
                if line.startswith(mark):
                    try:
                        on_marker(line[len(mark):].decode("utf-8", "replace").strip())
                    except Exception:  # noqa: BLE001 — gösterim hatası çıktıyı bozmasın
                        log.warning("adım işareti işlenemedi", exc_info=True)
                    if not keep_markers:
                        continue
                out.append(line + b"\n")
    out.append(buf)
    try:
        proc.wait(timeout=max(0.1, deadline - time.monotonic()))
    except subprocess.TimeoutExpired:
        expire()
    for t in readers:
        t.join(1)
    return proc.returncode, b"".join(out), b"".join(err)
