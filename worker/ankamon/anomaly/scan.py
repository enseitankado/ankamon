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

"""Anlık anomali taraması (Anomaliler ▸ Tarama; görev türü "anomaly_scan" — bkz. runner, backend JobsApi).

Seçilen cihazlarda seçilen kurallar o an yoklanır. Her kural modülü PROBE (cihazda çalışan kabuk parçası,
"anahtar=değer" satırları basar) ve evaluate(values, ctx) tanımlar. Bir cihaza TEK SSH bağlantısı: seçili
kuralların parçaları bölüm başlıklarıyla ("@@<kind>") tek betikte çalışır.

Sonuç bir anlık görüntüdür (job_targets.output, JSON): {"results": {kind: {anomaly, summary, detail}}}.
anomaly: true (var) / false (yok) / null (değerlendirilemedi). Sürekli izleme ve geçmiş rapor ayrı
(kuralların detect'i, anomalies tablosu); tarama ona yazmaz.
"""

from __future__ import annotations

import json
import os
import subprocess
import time

from . import RULES
from ..executor import target_steps

SCANNABLE = {rule.KIND: rule for rule in RULES if hasattr(rule, "PROBE")}

_SSH_OPTS = [
    "-T",
    "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null", "-o", "LogLevel=ERROR",
    "-o", "PubkeyAuthentication=no", "-o", "PreferredAuthentications=password,keyboard-interactive",
]


def _script(kinds: list[str]) -> str:
    parts = []
    for kind in kinds:
        parts.append(f'echo "@@{kind}"\n{SCANNABLE[kind].PROBE.strip()}')
    return "\n".join(parts) + "\n"


def _parse(text: str) -> dict[str, dict]:
    sections: dict[str, dict] = {}
    current = None
    for line in text.splitlines():
        if line.startswith("@@"):
            current = sections.setdefault(line[2:].strip(), {})
        elif current is not None and "=" in line:
            key, _, value = line.partition("=")
            current[key.strip()] = value.strip()
    return sections


def step_count(kinds: list[str]) -> int:
    """Ara adım sayısı (bkz. executor/target_steps): bağlantı + her kuralın yoklaması + değerlendirme."""
    return len([k for k in kinds if k in SCANNABLE]) + 2


def run(conn, device: dict, kinds: list[str], user: str, password: str, timeout: int = 20,
        steps: target_steps.TargetSteps | None = None) -> dict:
    """Tek cihazı tarar. Döner: {"status": ok|unreachable|failed, "rc", "output": JSON metin}.
    conn yalnız evaluate'in okuması için (iş parçacığına özgü bağlantı verilmeli). steps verilirse ara adımlar
    (bağlanılıyor → her kuralın "@@<kind>" bölüm başlığı → değerlendiriliyor) job_targets.progress'e yazılır."""
    kinds = [k for k in kinds if k in SCANNABLE]
    order = {k: i + 1 for i, k in enumerate(kinds)}

    def step(text, kind=None, index=None):
        if steps:
            steps.step(text, kind=kind, index=index)
    if not device.get("ip"):
        return {"status": "unreachable", "rc": None, "output": "Cihazın IP adresi yok."}
    cmd = ["sshpass", "-e", "ssh", *_SSH_OPTS, "-o", f"ConnectTimeout={min(timeout, 8)}",
           f"{user}@{device['ip']}", "sh -s"]
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "SSHPASS": password}
    t0 = time.time()
    step("Bağlanılıyor", index=0)
    try:
        # Bölüm başlıkları ("@@<kind>") çıktıda kalır (_parse onlarla böler); her biri o kuralın yoklamasının başıdır.
        rc, stdout, stderr = target_steps.marked_run(
            cmd, env=env, timeout=timeout, input_bytes=_script(kinds).encode(), marker="@@", keep_markers=True,
            on_marker=lambda kind: step("", kind=kind, index=order[kind]) if kind in order else None)
    except subprocess.TimeoutExpired:
        return {"status": "failed", "rc": None, "output": f"Zaman aşımı ({timeout} sn)."}
    t1 = time.time()
    if rc == 255 or (rc == 5 and not stdout):
        err = stderr.decode("utf-8", "replace").strip()
        msg = "SSH parolası reddedildi." if rc == 5 else (err or "Cihaza bağlanılamadı.")
        return {"status": "unreachable", "rc": rc, "output": msg}
    step("Sonuçlar değerlendiriliyor", index=len(kinds) + 1)
    sections = _parse(stdout.decode("utf-8", "replace"))
    ctx = {"t0": t0, "t1": t1, "device": device, "conn": conn}
    results = {}
    for kind in kinds:
        try:
            results[kind] = SCANNABLE[kind].evaluate(sections.get(kind, {}), ctx)
        except Exception as exc:  # noqa: BLE001 — bir kuralın hatası diğer kuralların sonucunu düşürmesin
            results[kind] = {"anomaly": None, "summary": f"Değerlendirilemedi: {exc}", "detail": {}}
    return {"status": "ok", "rc": 0, "output": json.dumps({"results": results}, ensure_ascii=False, default=str)}
