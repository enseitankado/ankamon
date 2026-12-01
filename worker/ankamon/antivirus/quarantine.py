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

"""Karantina ve geri yükleme isteklerini yürütür (av_findings.status = quarantining / restoring). Her işlem kullanıcı
onayıyla başlar (AntivirusApi); kendiliğinden karantina yoktur. Windows'ta Defender kendi karantinasını kullanır."""

from __future__ import annotations

import json
import logging
import os

from .. import activity
from . import defender, remote

log = logging.getLogger("ankamon.antivirus.quarantine")

_SCRIPT = os.path.join(os.path.dirname(__file__), "device_quarantine.py")


def _linux(access, ip: str, req: dict) -> dict:
    with open(_SCRIPT, "rb") as f:
        code = f.read()
    out = remote.run(access, ip, 'exec python3 -I - "$1"', json.dumps(req), stdin=code, timeout=180)
    return json.loads(out)


def run_one(conn, access, f: dict) -> None:
    put = f["status"] == "quarantining"
    req = {"op": "put" if put else "restore", "id": f["id"], "path": f["path"], "sha256": f["sha256"]}
    try:
        if f["family"] == "windows":
            res = defender.remediate(access, f["ip"], f["path"]) if put else defender.restore(access, f["ip"], f["path"])
        else:
            res = _linux(access, f["ip"], req)
    except remote.Unreachable as e:
        conn.execute("UPDATE av_findings SET status_note = %s WHERE id = %s", (f"Bekliyor: cihaza ulaşılamadı ({e})"[:300], f["id"]))
        return
    except (remote.RemoteError, ValueError) as e:
        res = {"ok": False, "code": "error", "error": str(e)}
    if res.get("ok"):
        status, note = ("quarantined" if put else "restored"), ""
    else:
        # Başarısızlıkta önceki duruma dönülür; dosya kaybolmuşsa öyle yazılır.
        status = "gone" if put and res.get("code") == "gone" else "reported" if put else "quarantined"
        note = str(res.get("error") or "Bilinmeyen hata")[:300]
    conn.execute("UPDATE av_findings SET status = %s, status_note = %s WHERE id = %s", (status, note, f["id"]))
    activity.record(conn, f"Antivirüs: {f['name']} — {'karantina' if put else 'geri yükleme'} "
                          f"{'tamam' if res.get('ok') else 'olmadı'}", "info" if res.get("ok") else "warn", "antivirus")


def pending(conn) -> list[dict]:
    return [dict(r) for r in conn.execute(
        """SELECT f.*, host(d.ip) AS ip, device_os_family(d.id) AS family, COALESCE(NULLIF(d.label, ''), d.hostname, host(d.ip)) AS name
           FROM av_findings f JOIN devices d ON d.id = f.device_id
           WHERE f.status IN ('quarantining', 'restoring') AND d.online AND d.ssh_ok AND d.ip IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM av_scans s WHERE s.device_id = f.device_id AND s.status = 'running' AND s.engine = 'defender')
           ORDER BY f.id LIMIT 20""").fetchall()]
