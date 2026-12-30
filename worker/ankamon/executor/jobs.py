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

"""Kuyruktaki görevleri sırayla alır, türüne göre cihazlarda çalıştırır ve sonuçları yazar.

Görevi API kuyruğa koyar (bkz. backend JobsApi); yürütme burada, host erişimi olan worker'da yapılır.
Her tur bir görev işler; uzun görevler diğer periyodik işleri bloklamasın diye küçük tutulur.
Komut/işlem görevlerinin her cihazdaki sonucu ayrıca command_log'a (komut logları) yazılır.
"""

from __future__ import annotations

import json
import logging
import os
import traceback

from . import ansible_gate, pkg_track, wol
from .. import activity, ssh_trust

log = logging.getLogger(__name__)

ACTIONS_DIR = os.environ.get("ACTIONS_DIR", "/opt/ankamon/app/actions")

# command_log'a yazılan görev türleri (wol komut sayılmaz).
_LOGGED_TYPES = {"command", "action"}


def _device_access(conn) -> tuple[str, str]:
    """SSH erişim bilgisi (settings.ssh_access). Fonksiyon adı değişmedi: device_identity.py bunu içe aktarıyor."""
    row = conn.execute("SELECT value FROM settings WHERE key = 'ssh_access'").fetchone()
    access = (row["value"] if row else None) or {}
    # Parola boşsa da anahtarlı cihazlar yönetilir: süzgeç bu değeri parola olarak göndermez (bkz. ankamon/ssh_trust.py).
    return access.get("user") or "root", access.get("password") or ssh_trust.NO_PASSWORD



# UYUMLULUK (terim geçişi 2026-11-12): eklentiler eski adla içe aktarabilsin.
_board_access = _device_access

def _claim(conn):
    """Sıradaki bir görevi 'running' yapıp döndürür (eşzamanlı worker'a karşı atomik)."""
    return conn.execute(
        """UPDATE jobs SET status = 'running', started_at = now()
           WHERE id = (SELECT id FROM jobs WHERE status = 'queued' ORDER BY id LIMIT 1
                       FOR UPDATE SKIP LOCKED)
           RETURNING id, type, params, title,
                     -- sütunlar nitelenir: users'ın da created_by'ı var (göç 087), nitelenmemiş ad iç tabloya çözülür
                     (SELECT u.username FROM users u WHERE u.id = jobs.created_by) AS username""").fetchone()


def _targets(conn, job_id: int) -> list[dict]:
    rows = conn.execute(
        """SELECT device_id, host(ip) AS ip, mac::text AS mac,
                  COALESCE(NULLIF(b.label, ''), b.hostname, host(b.ip)) AS name
           FROM job_targets t JOIN devices b ON b.id = t.device_id WHERE t.job_id = %s""",
        (job_id,)).fetchall()
    return [dict(r) for r in rows]


# Tek turda işlenecek en çok görev sayısı; periyodik işler uzun süre bloklanmasın diye sınırlı.
_MAX_PER_TICK = 20


def run(conn) -> None:
    for _ in range(_MAX_PER_TICK):
        job = _claim(conn)
        if job is None:
            return
        log.info("görev çalıştırılıyor: #%s (%s)", job["id"], job["type"])
        try:
            targets = _targets(conn, job["id"])
            results = _dispatch(conn, job, job["params"] or {}, targets)
            _write_results(conn, job, results, targets)
        except Exception as exc:  # beklenmeyen hata: görevi başarısız kapat, worker dönmeye devam etsin
            log.exception("görev #%s hatası", job["id"])
            conn.execute(
                "UPDATE jobs SET status = 'failed', finished_at = now(), summary = %s WHERE id = %s",
                (f"Hata: {exc}"[:200], job["id"]))
            # Ankamon logs: görev başlığıyla tek kayıt, traceback ayrıntıda (stderr'deki kopyası logwatch'ta atlanır).
            activity.record(conn, f"Görev hatası: {job['title']} — {exc}"[:200], "error", "worker",
                            traceback.format_exc())


def _dispatch(conn, job, params, targets) -> dict[int, dict]:
    """Hedeflerde işi çalıştırır. Her cihazın sonucu hazır olur olmaz (en yavaş cihazı beklemeden)
    `_write_one` ile hemen `job_targets`'a yazılır — bkz. ansible_gate.run()'daki on_result; Jobs.js
    bunu polling ile canlı yakalar."""
    if not targets:
        return {}
    names = {t["device_id"]: t["name"] for t in targets}
    # Hepsi "Çalışıyor" görünsün: _write_one her cihazı bitince tek tek ok/failed'a çevirecek,
    # kullanıcı polling'de hangi cihazların hâlâ beklediğini anında görsün.
    conn.execute(
        "UPDATE job_targets SET status = 'running' WHERE job_id = %s AND device_id = ANY(%s)",
        (job["id"], [t["device_id"] for t in targets]))

    if job["type"] == "wol":
        results = {}
        for t in targets:
            result = _wol_result(*wol.wake(t["mac"], t["ip"]))
            results[t["device_id"]] = result
            _write_one(conn, job, t["device_id"], result, names.get(t["device_id"], ""))
        return results

    user, password = _device_access(conn)
    if not password:
        raise RuntimeError("Cihaz yönetici parolası tanımlı değil (Sistem ▸ Ayarlar ▸ Cihaz erişimi).")
    hosts = [{"id": t["device_id"], "ip": t["ip"]} for t in targets if t["ip"]]
    if not hosts:
        raise RuntimeError("Seçilen cihazların IP adresi yok.")

    def on_result(device_id, result):
        _write_one(conn, job, device_id, result, names.get(device_id, ""))

    if job["type"] == "command":
        return ansible_gate.run(hosts, user, password, body=params["command"], timeout=120, on_result=on_result)
    if job["type"] == "action":
        return _run_action(hosts, user, password, params, on_result)
    raise RuntimeError(f"Bilinmeyen görev türü: {job['type']}")


def _action_dir(action_id: str) -> str:
    """Hazır işlem dizini: önce çekirdek ACTIONS_DIR, sonra eklentiler (ext/<ad>/actions/<kimlik>)."""
    core = os.path.join(ACTIONS_DIR, action_id)
    if os.path.isdir(core):
        return core
    import glob
    for ext in glob.glob("/opt/ankamon/ext/*/actions/" + action_id):
        if os.path.isdir(ext):
            return ext
    return core


def _run_action(hosts, user, password, params, on_result) -> dict[int, dict]:
    action_id = params["action"]
    action_dir = _action_dir(action_id)
    with open(os.path.join(action_dir, "action.json"), encoding="utf-8") as f:
        spec = json.load(f)
    timeout = int(spec.get("timeout", 120))
    with open(os.path.join(action_dir, "run.sh"), encoding="utf-8") as f:
        script = pkg_track.for_action(spec, "linux", f.read())
    env = {k: str(v) for k, v in (params.get("values") or {}).items()}
    return ansible_gate.run(hosts, user, password, body=script, env=env, timeout=timeout, on_result=on_result)


def _wol_result(ok: bool, msg: str) -> dict:
    return {"status": "ok" if ok else "failed", "rc": 0 if ok else None, "output": msg}


def _write_one(conn, job, device_id: int, result: dict, name: str) -> None:
    """Tek bir cihazın sonucunu hemen yazar — `_dispatch` içinden (ansible_gate on_result veya wol döngüsü)
    o cihaz bitince anında çağrılır, en yavaş cihazı beklemeden; `conn` autocommit olduğundan
    `/api/jobs/{id}` bunu hemen görür (Jobs.js'in 2 sn'lik polling'i canlı akış hissi verir)."""
    conn.execute(
        """UPDATE job_targets SET status = %s, exit_code = %s, output = %s, finished_at = now()
           WHERE job_id = %s AND device_id = %s""",
        (result["status"], result["rc"], result["output"], job["id"], device_id))
    if job["type"] in _LOGGED_TYPES:
        params = job["params"] or {}
        command_text = job["title"]
        if job["type"] == "command":
            # Aile başına komut (Komut çalıştır — bkz. platforms/README.md) ya da eski tek komut.
            command_text = params.get("command") or " | ".join(
                f"[{fam}] {text}" for fam, text in (params.get("commands") or {}).items() if text)
        conn.execute(
            """INSERT INTO command_log (device_id, device_name, username, source, command, exit_code, status)
               VALUES ((SELECT id FROM devices WHERE id = %s), %s, %s, %s, %s, %s, %s)""",   # görev sürerken kaldırılan istemci: NULL
            (device_id, name, job["username"] or "", job["type"], command_text or "", result["rc"], result["status"]))


def _write_results(conn, job, results: dict[int, dict], targets: list[dict]) -> str:
    """Cihaz başına sonuçlar `_dispatch` sırasında `_write_one` ile zaten yazıldı; burada yalnız
    genel iş özetini kapatır."""
    total = len(results)
    ok = sum(1 for r in results.values() if r["status"] == "ok")
    # İşletim sistemine göre atlananlar (işlevin o ailede uygulaması yok — bkz. platforms/README.md) başarısızlık sayılmaz.
    # job["skipped_because"]: görevin kendi atlama nedeni (ör. executor/wol_upkeep.py «desteklenmiyor»); hepsi atlandıysa da hata değildir.
    skipped = sum(1 for r in results.values() if r["status"] == "skipped")
    ran = total - skipped
    because = job.get("skipped_because")
    status = "done" if (ran and ok == ran) or not total or (because and not ran) else "failed"
    summary = f"{ok}/{ran} cihazda başarılı" if ran else ("Hiçbir hedefte uygulanamadı" if total else "Hedef cihaz yok.")
    if skipped:
        summary += f" · {skipped} atlandı ({because or 'işletim sistemi'})"
    if job["type"] == "ntfy_test" and not total:
        summary = "Deneme bildirimi gönderildi (ntfy sunucusu kabul etti)."   # cihazsız görev: hata olsaydı failed olurdu
    if job.get("summary") and not total:
        summary = job["summary"]   # cihazsız görev kendi özetini verdi (ör. openssh_win_update)
    if job["type"] == "ssh_key_restore" and not total:
        summary = "Giriş anahtarı geri yüklendi."
    conn.execute(
        "UPDATE jobs SET status = %s, finished_at = now(), summary = %s WHERE id = %s",
        (status, summary, job["id"]))
    return summary
