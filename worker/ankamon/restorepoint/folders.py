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

"""Kopya yeri penceresinin «Gözat…»ı (kullanıcı isteği 2026-12-30): ağ paylaşımında, SFTP sunucusunda ya da takılı diskte klasör gezer, istenirse
yeni klasör açar. Hiçbir şey kaydetmez. Karşı taraf hesap isterse ya da reddederse kod «giris» döner; arayüz ayrı pencerede sorar.
"""

from __future__ import annotations

import json
import re

from . import RestoreError, lockbox, offsite

# Paylaşım ve disk köklerinde kullanıcının işine yaramayan, sistemin kendi klasörleri.
SKIP = re.compile(r"\..*|[$@#~].*|.*\$|System Volume Information|lost\+found|RECYCLER|found\.\d{3}", re.IGNORECASE)
MAX = 1000


def path_of(kind: str, value) -> str:
    """Gezilen yol. SFTP'de «/» ile başlayan yol sunucunun köküne, başlamayan hesabın ev dizinine göredir."""
    text = str(value or "").replace("\\", "/")
    parts = [p for p in text.split("/") if p]
    if ".." in parts or any(ord(c) < 32 for c in text) or len(text) > 1000:
        raise RestoreError("Klasör adı geçersiz.")
    return ("/" if kind == "sftp" and text.startswith("/") else "") + "/".join(parts)


def _printer_shares(target: dict, names) -> list:
    """SMB kökündeki paylaşımlardan yazıcı olanların adları (kullanıcı isteği 2026-12-31). rclone paylaşımları yalnız adıyla verir,
    türünü (Disk/Printer) ayırmaz; yazıcı paylaşımı klasör sanılıp yanlışlıkla yedek yeri seçilmesin diye tür `smbclient -L` ile
    ayrıca okunur ve yazıcılar arayüzde klasör değil yazıcı olarak gösterilip seçilemez yapılır. Tür alınamazsa boş liste döner —
    paylaşımlar yine listelenir, yalnız tür bilgisi olmaz (yedek gezgininde gerileme olmaz)."""
    try:
        from ..netscan import probe
        user = target.get("kullanici") or ""
        kimlik = user if user and user.lower() not in offsite.GUESTS else None
        parola = lockbox.reveal(target["parola"]) if target.get("parola") else ""
        shares, _err = probe._smb_list(target.get("sunucu"), kimlik, parola or None)
        var = {str(n).casefold() for n in names}
        return [s["name"] for s in shares if s.get("stype") == "printer" and s["name"].casefold() in var]
    except Exception:
        return []


def folders(req: dict) -> dict:
    """{hedef, yol, yeni?} → {yol, adres, klasorler: [ad…], paylasim, fazla, yazicilar}. paylasim: liste bilgisayarın paylaşımlarıdır;
    yazicilar: bu paylaşımlardan yazıcı olanların adları (klasör değil; seçilemez)."""
    raw = req.get("hedef") or {}
    kind = raw.get("tur")
    target = offsite.parse_place(raw)
    path = path_of(kind, "/".join(p for p in (target["alt"], str(req.get("yol") or "")) if p))
    with offsite.reach(target), offsite.known_hosts(target, raw) as known:
        remote = offsite.Remote(target | {"klasor": path}, known_hosts=known)
        shares = kind == "smb" and not target["paylasim"]
        if req.get("yeni"):
            name = str(req["yeni"]).strip()
            if shares or not re.fullmatch(r"[^\x00-\x1f\\/:*?\"<>|]{1,100}", name) or name in (".", ".."):
                raise RestoreError("Klasör adı geçersiz.")
            remote.run("mkdir", f"{remote.plain.rstrip('/')}/{name}" if path or kind != "sftp" else f"{remote.plain}{name}")
        try:
            items = json.loads(remote.run("lsjson", remote.plain, "--dirs-only", "--no-modtime", "--no-mimetype") or "[]")
        except RestoreError as e:
            # Hesap verilmeden denendiyse her ret «hesap gerekli» demektir: bilgisayar konuk girişini reddetti.
            if kind == "smb" and not target["kullanici_verildi"] and e.code != "yanit-yok":
                raise RestoreError(f"{target['sunucu']} kullanıcı adı ve parola istiyor.", "giris") from e
            if e.code == "izin":
                raise RestoreError("Bu hesap bu klasörü göremiyor.", "giris" if kind != "disk" else "") from e
            raise
    names = sorted((i["Name"] for i in items if not SKIP.fullmatch(i.get("Name", ""))), key=str.casefold)
    shown = names[:MAX]
    yazicilar = _printer_shares(target, shown) if shares else []
    return {"yol": path, "adres": offsite.address(target), "klasorler": shown, "paylasim": shares, "fazla": len(names) > MAX, "yazicilar": yazicilar}
