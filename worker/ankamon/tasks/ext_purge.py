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

"""Kaldırılan eklentinin ayar ve verilerini siler (kullanıcı isteği 2026-12-20; bkz. backend Core/ExtensionPurge.php).

İstek "ext_purge" ayarındadır: {ad: {tables, functions, at}}. Silme yalnız ana makine yardımcısı «Eklenti silindi: <ad>»
yazdığında ve eklenti dizini artık yokken yapılır; işlem hatayla bitip geri alındıysa istek düşer, veriler kalır."""

from __future__ import annotations

import json
import logging
import os
import re

from .. import activity, ext
from ..shutdown.services import HOSTCTL_DIR

log = logging.getLogger("ankamon.ext_purge")
KEY = "ext_purge"
_NAME = re.compile(r"^[a-z0-9][a-z0-9_-]{0,40}$")


def host_run(path: str | None = None) -> dict:
    """Ana makine yardımcısının son işlemi: {state, message}; okunamazsa boş."""
    try:
        with open(path or os.path.join(HOSTCTL_DIR, "update-run"), encoding="utf-8", errors="replace") as f:
            return dict(line.rstrip("\n").split("=", 1) for line in f if "=" in line)
    except OSError:
        return {}


def decide(name: str, run: dict, installed: bool) -> str:
    """"purge" | "cancel" | "wait"."""
    if run.get("state") == "ok" and run.get("message") == f"Eklenti silindi: {name}" and not installed:
        return "purge"
    return "cancel" if run.get("state") == "error" and installed else "wait"


def purge(conn, name: str, spec: dict) -> str:
    """Tabloları (topluca, aralarındaki bağlar sorun olmasın), işlevleri, ayarları ve göç kayıtlarını siler; özet metin."""
    from psycopg import sql   # burada: birim testleri psycopg kurulu olmadan da koşar

    tables = [t for t in spec.get("tables") or [] if isinstance(t, str)]
    with conn.transaction():
        if tables:
            conn.execute(sql.SQL("DROP TABLE IF EXISTS {}").format(sql.SQL(", ").join(sql.Identifier("public", t) for t in tables)))
        settings = conn.execute("DELETE FROM settings WHERE starts_with(key, %s)", (f"ext.{name}.",)).rowcount
        conn.execute("DELETE FROM schema_migrations WHERE starts_with(name, %s)", (f"ext:{name}:",))
    for fn in spec.get("functions") or []:
        try:
            with conn.transaction():
                conn.execute(sql.SQL("DROP FUNCTION IF EXISTS {}").format(sql.Identifier("public", str(fn))))
        except Exception as e:  # noqa: BLE001 — başka bir nesnenin kullandığı işlev kalır, veri taşımaz
            log.info("%s: %s işlevi bırakıldı: %s", name, fn, e)
    return f"{len(tables)} tablo, {settings} ayar silindi"


def run(conn) -> None:
    row = conn.execute("SELECT value FROM settings WHERE key = %s", (KEY,)).fetchone()
    pending = row["value"] if row and isinstance(row["value"], dict) else {}
    if not pending:
        return
    state = host_run()
    for name, spec in pending.items():
        if _NAME.match(name):
            verdict = decide(name, state, os.path.isdir(os.path.join(ext.EXT_DIR, name)))
            if verdict == "wait":
                continue
            if verdict == "purge":
                try:
                    activity.record(conn, f"Kaldırılan eklentinin verileri: {name} — {purge(conn, name, spec)}", "info", "extensions")
                except Exception as e:  # noqa: BLE001 — istek düşer: aynı hata her turda yinelenmesin
                    log.exception("%s eklentisinin verileri silinemedi", name)
                    activity.record(conn, f"Kaldırılan eklentinin verileri silinemedi: {name} — {e}"[:200], "error", "extensions")
        conn.execute("UPDATE settings SET value = value - %s, updated_at = now() WHERE key = %s", (name, KEY))
