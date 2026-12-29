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

"""Yalnız bir eklentinin verisine dönüş (kullanıcı isteği 2026-12-29): Ankamon çalışırken, öteki veriler değişmeden.

Eklenti neyi tuttuğunu ext/<ad>/backup.json'da bildirir. Bu eklentiye dayanan eklentiler («after»: Arıza ve Servis → Demirbaş) aynı kayıtlara
bağlı olduğundan birlikte döner. Yedek yan veritabanına açılır; canlıda TEK işlemde silinip ortak sütunlarla yeniden yazılır. Tetikleyiciler ve
yabancı anahtar denetimi o işlemde kapalıdır (geçmiş tablosu kendi kaydını üretmesin); bağlar sonunda _settle ile elle denetlenir.
"""

from __future__ import annotations

import json
import os
import re
import subprocess

import psycopg
from psycopg import sql

from ..shutdown import services
from . import APP, WORK, RestoreError, databases, datadirs, extensions, points, stamp_text
from .status import Progress

MARK = "yedekten_donus"   # settings anahtarı: işlem gerçekten bitti mi (elektrik kesintisinden sonra)


def group(name: str) -> list[str]:
    """Eklenti ve ona dayananlar (birlikte dönenler)."""
    known = extensions()
    if name not in known or not (known[name]["tables"] or known[name]["dirs"]):
        raise RestoreError("Bu eklentinin verisi tek başına geri getirilemez.")
    out = [name]
    for other, info in known.items():
        if other not in out and set(info["after"]) & set(out):
            out.append(other)
    return out


def _core_tables() -> set[str]:
    """Çekirdek göçlerinin kurduğu tablolar: eklenti bildirse de geri yazılmaz."""
    out = set()
    for name in os.listdir(APP + "/db/migrations"):
        with open(f"{APP}/db/migrations/{name}", encoding="utf-8") as f:
            out |= {m.lower() for m in re.findall(r"CREATE TABLE (?:IF NOT EXISTS )?(?:public\.)?\"?([A-Za-z_][A-Za-z0-9_]*)", f.read(), re.I)}
    return out


def run(p: Progress, point: points.Point, req: dict) -> None:
    from . import engine
    known, names = extensions(), group(req["kapsam"])
    tables = [t for n in names for t in known[n]["tables"]]
    core = set(tables) & _core_tables()
    if core:
        raise RestoreError(f"Eklenti Ankamon'un kendi tablolarını bildirmiş: {', '.join(sorted(core))}")
    if engine._foreign(point):   # cihaz numaraları her kurulumda başkadır: kayıtlar buradaki başka cihazlara bağlanırdı
        raise RestoreError("Bu yedek başka bir Ankamon'dan; yalnız «Her şey» geri getirilebilir. Hiçbir şey değişmedi.")
    engine.check(p, point, 1.3)
    engine.safety_point(p)

    p.step("hazirla")
    datadirs.clean()
    os.makedirs(WORK, 0o700)
    databases.load_side(point.dump, databases.SIDE, light=True, cancel=p.check_cancel)
    _in_backup(point, known, names)
    wanted = {f"{n}/{d}": datadirs.ext_wanted(n, [d]) for n in names for d in known[n]["dirs"]}
    if wanted and point.has("files"):
        datadirs.extract(point.path("files"), lambda path: any(w(path) for w in wanted.values()), p.check_cancel)
        p.data["dizinler"] = [f"ext/{k}" for k in wanted if os.path.lexists(f"{datadirs.NEW}/ext/{k}")]
    p.check_cancel()
    p.step("hazirla", "tamam")

    p.step("yerlestir")
    p.data["programlar"] = _programs(names)
    p.phase("takas")
    if p.data["programlar"]:
        engine._stop(p.data["programlar"])
    datadirs.swap_in(p.data["dizinler"])
    try:
        result = _replace(tables, names, p.data["id"])
    except (psycopg.errors.LockNotAvailable, psycopg.errors.DeadlockDetected) as e:
        raise RestoreError("Bu eklentinin verisi şu an kullanılıyor. Birkaç dakika sonra yeniden deneyin.", detail=str(e)) from e
    if p.data["programlar"]:
        subprocess.run([*services.SUPERVISORCTL, "start", *p.data["programlar"]], capture_output=True, timeout=600)
    p.step("yerlestir", "tamam")
    p.phase("bitti", f"{p.data['baslik']} verisi {stamp_text(point.stamp)} tarihli yedekten geri getirildi.", **result,
            birlikte=[known[n]["title"] for n in names[1:]], dosyasiz=bool(wanted) and not point.has("files"))
    engine._put_away(p)


def _in_backup(point: points.Point, known: dict, names: list[str]) -> None:
    """Yedek alındığında kurulu olmayan eklentinin verisi silinmesin: tabloları yedekte yoksa yerine konacak bir şey de yoktur."""
    listed = (point.manifest.get("surumler") or {}).get("eklentiler")
    with databases.connect(databases.SIDE) as side, databases.connect("ankamon") as live:
        def rows(c, table: str) -> bool:
            if not c.execute("SELECT to_regclass(%s) AS r", (f"public.{table}",)).fetchone()["r"]:
                return False
            return bool(c.execute(sql.SQL("SELECT EXISTS (SELECT 1 FROM {}) AS v").format(sql.Identifier(table))).fetchone()["v"])

        for n in names:
            tables = known[n]["tables"]
            there = any(side.execute("SELECT to_regclass(%s) AS r", (f"public.{t}",)).fetchone()["r"] for t in tables) if tables else (
                listed is None or n in listed)
            if there:
                continue
            if n == names[0]:
                raise RestoreError(f"Bu yedek alındığında {known[n]['title']} kurulu değildi; verisi yedekte yok. Hiçbir şey değişmedi.")
            if any(rows(live, t) for t in tables):
                raise RestoreError(f"{known[n]['title']} verisi buna bağlı ama bu yedekte yok; silinmesin diye durduruldu. Daha yeni bir yedek seçin.")


def _programs(names: list[str]) -> list[str]:
    """Eklentilerin kendi servisleri (ext/<ad>/supervisor.conf): dosyaları değişirken dursun."""
    found = []
    for n in names:
        path = f"{APP}/ext/{n}/supervisor.conf"
        if os.path.exists(path):
            with open(path, encoding="utf-8") as f:
                found += re.findall(r"^\[program:([A-Za-z0-9_-]+)\]", f.read(), re.M)
    states = services.programs()
    return [n for n in found if states.get(n) in ("RUNNING", "STARTING", "BACKOFF")]


def committed(run_id: str) -> bool:
    with databases.connect("ankamon") as c:
        row = c.execute("SELECT value->>'id' AS id FROM settings WHERE key = %s", (MARK,)).fetchone()
    return bool(row) and row["id"] == run_id


COLUMNS = """SELECT column_name AS n FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = %s AND is_generated = 'NEVER' ORDER BY ordinal_position"""
FOREIGN_KEYS = """SELECT c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent, c.confdeltype::text AS action,
    (SELECT array_agg(a.attname::text ORDER BY k.i) FROM unnest(c.conkey) WITH ORDINALITY k(n, i) JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.n) AS cols,
    (SELECT array_agg(a.attname::text ORDER BY k.i) FROM unnest(c.confkey) WITH ORDINALITY k(n, i) JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.n) AS keys
  FROM pg_constraint c WHERE c.contype = 'f' AND (c.conrelid::regclass::text = ANY(%s) OR c.confrelid::regclass::text = ANY(%s))"""


def _replace(tables: list[str], names: list[str], run_id: str) -> dict:
    with databases.connect(databases.SIDE) as side, databases.connect("ankamon") as live:
        present = {t for t in tables if live.execute("SELECT to_regclass(%s) AS r", (f"public.{t}",)).fetchone()["r"]}
        tables = [t for t in tables if t in present]
        copied = 0
        with live.transaction():
            live.execute("SET LOCAL lock_timeout = '60s'")
            live.execute("SET LOCAL session_replication_role = replica")
            for t in tables:
                live.execute(sql.SQL("LOCK TABLE {} IN ACCESS EXCLUSIVE MODE").format(sql.Identifier(t)))
            for t in tables:
                live.execute(sql.SQL("DELETE FROM {}").format(sql.Identifier(t)))
            for t in tables:
                copied += _copy(side, live, t)
            skipped = _settle(live, tables)
            _sequences(live, tables)
            for n in names:   # eklentinin ayarları da verisidir; açık/kapalı durumu şimdiki gibi kalır
                mine = "((key LIKE %s AND key <> %s) OR key = ANY(%s))"
                which = (f"ext.{n}.%", f"ext.{n}.enabled", extensions()[n]["settings"])
                rows = side.execute("SELECT key, value::text AS value FROM settings WHERE " + mine, which).fetchall()
                live.execute("DELETE FROM settings WHERE " + mine, which)
                for r in rows:
                    live.execute("INSERT INTO settings (key, value) VALUES (%s, %s::jsonb)", (r["key"], r["value"]))
            live.execute("INSERT INTO settings (key, value) VALUES (%s, %s::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()",
                         (MARK, json.dumps({"id": run_id})))
    return {"kayit": copied - skipped, "atlanan": skipped}


def _copy(side: psycopg.Connection, live: psycopg.Connection, table: str) -> int:
    """Yedekteki satırlar, iki tarafta da olan sütunlarla. Yedekte olmayan tablo (sonradan eklenmiş) boş kalır."""
    old = {r["n"] for r in side.execute(COLUMNS, (table,))}
    cols = [r["n"] for r in live.execute(COLUMNS, (table,)) if r["n"] in old]
    if not cols:
        return 0
    names, name = sql.SQL(", ").join(map(sql.Identifier, cols)), sql.Identifier(table)
    n = 0
    with side.cursor().copy(sql.SQL("COPY (SELECT {} FROM {}) TO STDOUT").format(names, name)) as src, \
            live.cursor().copy(sql.SQL("COPY {} ({}) FROM STDIN").format(name, names)) as dst:
        for row in src:
            dst.write(row)
            n += bytes(row).count(b"\n")
    return n


def _settle(live: psycopg.Connection, tables: list[str]) -> int:
    """Karşılığı kalmamış bağları çözer (denetim kapalıyken yazıldı): bağın kendi kuralı ne diyorsa o — boşalt ya da satırı atla. Yalnız geri getirilen
    satırlar atlanır; dışarıdaki bir tabloda karşılıksız kalan zorunlu bağ varsa işlem geri alınır."""
    inside, skipped = set(tables), 0
    keys = live.execute(FOREIGN_KEYS, (tables, tables)).fetchall()
    changed = True
    while changed:
        changed = False
        for k in keys:
            child, parent = sql.Identifier(k["child"]), sql.Identifier(k["parent"])
            cols = [sql.Identifier(c) for c in k["cols"]]
            orphan = sql.SQL("{} AND NOT EXISTS (SELECT 1 FROM {} p WHERE {})").format(
                sql.SQL(" AND ").join(sql.SQL("t.{} IS NOT NULL").format(c) for c in cols), parent,
                sql.SQL(" AND ").join(sql.SQL("p.{} = t.{}").format(sql.Identifier(r), c) for r, c in zip(k["keys"], cols)))
            if k["action"] == "n":
                n = live.execute(sql.SQL("UPDATE {} t SET {} WHERE {}").format(
                    child, sql.SQL(", ").join(sql.SQL("{} = NULL").format(c) for c in cols), orphan)).rowcount
            elif k["child"] in inside or k["action"] == "c":
                n = live.execute(sql.SQL("DELETE FROM {} t WHERE {}").format(child, orphan)).rowcount
                skipped += n if k["child"] in inside else 0
            else:
                n = live.execute(sql.SQL("SELECT count(*) AS n FROM {} t WHERE {}").format(child, orphan)).fetchone()["n"]
                if n:
                    raise RestoreError(f"«{k['child']}» tablosundaki {n} kayıt, yedekte olmayan kayıtlara bağlı; geri getirilmedi.")
            changed = changed or n > 0
    return skipped


def _sequences(live: psycopg.Connection, tables: list[str]) -> None:
    for t in tables:
        for r in live.execute("""SELECT a.attname::text AS col, pg_get_serial_sequence(quote_ident(%s), a.attname) AS seq FROM pg_attribute a
                                 WHERE a.attrelid = to_regclass(%s) AND a.attnum > 0 AND NOT a.attisdropped""", (t, f"public.{t}")).fetchall():
            if r["seq"]:
                live.execute(sql.SQL("SELECT setval({}, GREATEST((SELECT COALESCE(max({}), 0) FROM {}), (SELECT last_value FROM {}), 1))").format(
                    sql.Literal(r["seq"]), sql.Identifier(r["col"]), sql.Identifier(t), sql.SQL(r["seq"])))
