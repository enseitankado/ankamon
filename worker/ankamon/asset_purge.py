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

"""Silinen cihazların log ve ölçüm geçmişini arka planda temizler (kullanıcı isteği 2026-12-30).

Cihazın kaydı istek içinde hemen silinir (backend Core\\AssetRemoval), geçmişi asset_purges kuyruğuna yazılır (göç 143). Hız iki yerden
gelir:
  - Loglar bilgisayar adıyla TAM eşleştirilir. Tablo ada göre bölümlenip sıkıştırılmıştır; eskiden kullanılan lower(host) karşılaştırması
    bunu devre dışı bırakıyor, her cihaz için bütün geçmiş açılıyordu.
  - Kuyruktaki cihazların hepsi birlikte, zaman parçası parça silinir. Aynı parçada cihaz başına ayrı silme birbirinin kilidini bekler;
    ayrı parçalar ise paralel yürür. Kaç parçanın birden işleneceği o anki işlemci ve belleğe göre her adımda yeniden belirlenir.

Her parça kendi kısa işleminde silinir: log yazımı ve arayüz beklemez, worker yeniden başlarsa iş baştan ama boşuna silmeden sürer.
"""

from __future__ import annotations

import logging
import select
import threading
import time
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait

from . import activity, db
from .netscan import load

log = logging.getLogger("ankamon.purge")

CHANNEL = "ankamon_asset_purge"
MAX_PARALLEL = 4
MAX_ATTEMPTS = 3
IDLE_SECONDS = 60      # bildirim kaçarsa kuyruğa yine bakılır
KEEP_DAYS = 7
_FLUSH_SECONDS = 0.4   # ilerleme bu aralıkla yazılır (pencere saniyede bir okur)

LOGS, METRICS = "Loglar temizleniyor", "Ölçümler temizleniyor"


def width(sample: dict) -> int:
    """Aynı anda işlenecek parça sayısı: boştaki işlemcinin üçte biri, en çok MAX_PARALLEL; makine yoğunsa ya da bellek azsa 1."""
    if load.decide(sample)["busy"] or sample["mem_free"] < load.SERVICE_MEM:
        return 1
    return max(1, min(MAX_PARALLEL, int(sample["cpus"] * (1 - sample["cpu"] / 100) / 3)))


def _chunks(conn, schema: str, table: str) -> list[tuple]:
    return [(r["a"], r["b"]) for r in conn.execute(
        "SELECT range_start AS a, range_end AS b FROM timescaledb_information.chunks"
        " WHERE hypertable_schema = %s AND hypertable_name = %s ORDER BY range_start DESC", (schema, table)).fetchall()]


def _metric_layers(conn) -> list[tuple[str, str, str]]:
    """(şema, tablo, zaman sütunu): ham ölçümler ve iki özetin asıl tablosu — özetler ham veri silinince kendiliğinden silinmez."""
    return [(r["s"], r["t"], r["c"]) for r in conn.execute(
        "SELECT d.hypertable_schema AS s, d.hypertable_name AS t, d.column_name AS c FROM timescaledb_information.dimensions d"
        " WHERE d.dimension_number = 1 AND ((d.hypertable_schema, d.hypertable_name) = ('public', 'metrics')"
        " OR (d.hypertable_schema, d.hypertable_name) IN (SELECT materialization_hypertable_schema, materialization_hypertable_name"
        " FROM timescaledb_information.continuous_aggregates WHERE view_name IN ('metrics_5m', 'metrics_1h')))").fetchall()]


def _delete_slice(table: str, column: str, key: str, cast: str, values: list, span: tuple, until=None) -> dict:
    """Bir zaman parçasında `values`a ait satırları siler; {değer: silinen satır}. Önce sayılır: satırı olmayan parça hiç kilitlenmez."""
    where = f"{key} = ANY(%s::{cast}[]) AND {column} >= %s AND {column} < %s" + (f" AND {column} <= %s" if until else "")
    args = (values, *span, *((until,) if until else ()))
    with db.connect() as conn:
        # prepare=False: sıkıştırılmış parçada bölümü açmadan silme yalnız değerler plana sabit olarak girince çalışır.
        counts = {r["k"]: r["n"] for r in conn.execute(
            f"SELECT {key} AS k, count(*) AS n FROM {table} WHERE {where} GROUP BY 1", args, prepare=False).fetchall()}
        if counts:
            with conn.transaction():
                conn.execute("SET LOCAL timescaledb.max_tuples_decompressed_per_dml_transaction = 0")
                conn.execute("SET LOCAL lock_timeout = '20s'")
                conn.execute(f"DELETE FROM {table} WHERE {where}", args, prepare=False)
    return counts


def _plan(conn, rows: list[dict]) -> list[tuple[str, dict, callable]]:
    """Adımlar: (evre, {değer: [iş kimlikleri]}, silen işlev). Loglar önce: yerin çoğu orada."""
    steps = []
    names: dict[str, list[int]] = {}
    for r in rows:
        if r["hostname"]:
            names.setdefault(r["hostname"].lower(), []).append(r["id"])
    if names:
        # Log adı cihaz kaydındakinden harf büyüklüğüyle ayrılabilir: gerçek yazımlar bir kez toplanır.
        owners = {h["host"]: names[h["host"].lower()] for h in conn.execute(
            "SELECT DISTINCT host FROM logs WHERE host IS NOT NULL").fetchall() if h["host"].lower() in names}
        until = max(r["created_at"] for r in rows)
        if owners:
            for span in _chunks(conn, "public", "logs"):
                if span[0] <= until:
                    steps.append((LOGS, owners, lambda s=span: _delete_slice("logs", "received_at", "host", "text", list(owners), s, until)))
    formers = {str(r["former_id"]): r["id"] for r in rows if r["former_id"]}
    tags = {t["tag_id"]: [formers[t["device_id"]]] for t in conn.execute(
        "SELECT tag_id, device_id FROM metrics_tag WHERE device_id = ANY(%s::text[])", (list(formers),)).fetchall()}
    if tags:
        for schema, table, column in _metric_layers(conn):
            for span in _chunks(conn, schema, table):
                steps.append((METRICS, tags, lambda s=span, t=f'"{schema}"."{table}"', c=column:
                              _delete_slice(t, c, "tag_id", "bigint", list(tags), s)))
    return steps


def _flush(conn, ids: list[int], step: str, done: int, total: int, counts: dict[int, list[int]]) -> None:
    conn.execute("UPDATE asset_purges SET step = %s, steps_done = %s, steps_total = %s WHERE id = ANY(%s)", (step, done, total, ids))
    if counts:
        conn.cursor().executemany(
            "UPDATE asset_purges SET logs_deleted = logs_deleted + %s, metrics_deleted = metrics_deleted + %s WHERE id = %s",
            [(n[0], n[1], i) for i, n in counts.items()])


def _purge(conn, rows: list[dict]) -> None:
    ids = [r["id"] for r in rows]
    steps = _plan(conn, rows)
    done, flushed, counts = 0, 0.0, {}
    _flush(conn, ids, steps[0][0] if steps else "", 0, len(steps), {})
    queue, running = list(steps), {}
    sampled, slots = 0.0, 1
    with ThreadPoolExecutor(max_workers=MAX_PARALLEL, thread_name_prefix="purge") as pool:
        while queue or running:
            if time.monotonic() - sampled > 1:
                sampled, slots = time.monotonic(), width(load.sample())
            while queue and len(running) < slots:
                step = queue.pop(0)
                running[pool.submit(step[2])] = step
            finished, _ = wait(running, return_when=FIRST_COMPLETED)
            phase = ""
            for future in finished:
                phase, owners, _ = running.pop(future)
                for value, n in future.result().items():
                    for purge_id in owners[value]:
                        counts.setdefault(purge_id, [0, 0])[phase == METRICS] += n
                done += 1
            if time.monotonic() - flushed > _FLUSH_SECONDS or not (queue or running):
                _flush(conn, ids, phase, done, len(steps), counts)
                flushed, counts = time.monotonic(), {}
    conn.execute("DELETE FROM metrics_tag WHERE device_id = ANY(%s::text[])", ([str(r["former_id"]) for r in rows if r["former_id"]],))


def run_once(conn) -> int:
    """Kuyruktaki bütün cihazları birlikte temizler; işlenen cihaz sayısı. 'running' kalan satır yarıda kesilmiş iştir."""
    rows = conn.execute(
        "UPDATE asset_purges SET state = 'running', attempts = attempts + 1, error = ''"
        " WHERE state IN ('queued', 'running') RETURNING id, former_id, name, hostname, created_at, attempts").fetchall()
    if not rows:
        return 0
    ids = [r["id"] for r in rows]
    started = time.monotonic()
    try:
        _purge(conn, rows)
    except Exception as e:  # noqa: BLE001 — bağlantı/kilit hatası: yeniden denenir
        log.exception("silinen cihazların geçmişi temizlenemedi")
        conn.execute(
            "UPDATE asset_purges SET error = %s, state = CASE WHEN attempts >= %s THEN 'failed' ELSE 'queued' END,"
            " finished_at = CASE WHEN attempts >= %s THEN now() END WHERE id = ANY(%s)",
            (str(e).splitlines()[0][:300] if str(e) else type(e).__name__, MAX_ATTEMPTS, MAX_ATTEMPTS, ids))
        raise
    total = conn.execute(
        "WITH d AS (UPDATE asset_purges SET state = 'done', step = '', finished_at = now() WHERE id = ANY(%s)"
        " RETURNING logs_deleted, metrics_deleted) SELECT sum(logs_deleted)::bigint AS l, sum(metrics_deleted)::bigint AS m FROM d",
        (ids,)).fetchone()
    conn.execute("DELETE FROM asset_purges WHERE finished_at < now() - make_interval(days => %s)", (KEEP_DAYS,))
    conn.execute("DELETE FROM asset_deletions WHERE network_id IS NULL AND deleted_at < now() - interval '1 day'")
    names = rows[0]["name"] if len(rows) == 1 else f"{len(rows)} cihaz"
    activity.record(conn, f"Silinen cihazların geçmişi temizlendi: {names} — {total['l']} log, {total['m']} ölçüm"
                          f" ({time.monotonic() - started:.1f} sn)")
    return len(rows)


def _loop() -> None:
    while True:
        try:
            with db.connect() as conn:
                woken: list = []
                conn.add_notify_handler(woken.append)
                conn.execute(f"LISTEN {CHANNEL}")
                while True:
                    # Bildirim sorgular sırasında da gelebilir: işleyici onu tutar, kuyruğa bir kez daha bakılır.
                    while run_once(conn) or woken:
                        woken.clear()
                    if select.select([conn.fileno()], [], [], IDLE_SECONDS)[0]:
                        conn.execute("SELECT 1")   # bekleyen bildirimi al
        except Exception:  # noqa: BLE001
            log.warning("temizlik kuyruğu yeniden açılacak", exc_info=True)
            time.sleep(15)


def start() -> None:
    threading.Thread(target=_loop, name="asset-purge", daemon=True).start()
