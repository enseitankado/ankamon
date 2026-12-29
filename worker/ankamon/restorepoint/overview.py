# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Yedekler ekranının okuduğu özet (root'a özel dosyalardan, parolasız): kurtarma parolası var mı, kopya yeri, son kopya, getirilmiş noktalar."""

from __future__ import annotations

from . import COPY_STATE, OVERVIEW_FILE, nobody_gid, points, read_json, write_json
from . import lockbox, offsite
from .status import journal

FETCH = "/run/ankamon/restore/getirme.json"   # süren/son «Kopya yerinden al»


def target_view(target: dict | None) -> dict | None:
    """Kopya yerinin parolasız hâli: ekran ve kurtarma kartı bunu gösterir."""
    return target and {"tur": target["tur"], "yer": offsite.label(target), "port": target["port"], "klasor": target["klasor"],
                       "adres": f"\\\\{target['sunucu']}\\{target['paylasim']}" if target["tur"] == "smb" else target["sunucu"],
                       "kullanici": (target["alan"] + "\\" if target.get("alan") else "") + target["kullanici"]}


def write() -> None:
    secret, copy, last = lockbox.load(), read_json(COPY_STATE), journal()
    target = secret.get("hedef")
    write_json(OVERVIEW_FILE, {
        "parola": {"durum": lockbox.state(), "zaman": secret.get("parola_zamani")},
        "hedef": target_view(target),
        "kopya": copy if target else {},
        "acilan": points.opened(),
        "getirme": read_json(FETCH),
        "son": {k: last.get(k) for k in ("id", "damga", "kapsam", "baslik", "evre", "ileti", "ayrinti", "bitti", "sonuc", "kim")} if last else None,
    }, 0o640, nobody_gid())
