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

"""Donanım sınıfı: bir MAC'in / anakart modelinin bilinen bir cihaz sınıfına (ör. bir akıllı tahta modeline) düşüp düşmediği.

Bilgiyi eklentiler verir (ext/<ad>/worker/hw_identity.py — bkz. ankamon.ext.hw_identities); çekirdek hiçbir eklentiyi ya da
cihaz envanterini adıyla bilmez. Eklenti yoksa ya da devre dışıysa hiçbir MAC bilinen bir sınıfa düşmez (cihazlar yine
Cihazlar'daki "Bu bir akıllı tahtadır" işaretiyle — devices.smart_board, göç 046 — ya da elle eklenir).

Sağlayıcı sözleşmesi (hepsi isteğe bağlı):
  - lookup(mac) → {"tahta": bool, …} | None — MAC önekinden; "tahta": bilinen bir akıllı tahta modeli mi.
  - dedicated_oui(mac) → bool — MAC'in üretici bloğu bütünüyle yönetilen cihazlara ayrılmış mı (her MAC'i cihaz sayılır).
  - os_label(mac) → str | None — bildiği akıllı tahtanın işletim sistemi adı (ağ taraması tahmini; nmap yalnız "Linux 4.x"
    der), ör. "Linux (Pardus ETAP)".
  - resolve(mac, anakart modeli) → dict | None — devices.etap / net_devices.etap sütununa yazılan KARARLI değer (her turda
    gereksiz değişmesin): en az "tahta" (bool) ve "ad" (gösterilecek model adı) taşır; ayrıntısı sağlayıcınındır
    (Cihazlar ▸ Tahta sınıfı sütununu da sağlayıcının eklentisi çizer).
"""

from __future__ import annotations

import logging

from .. import ext

log = logging.getLogger(__name__)

_ZERO = "00:00:00:00:00:00"


def _call(mod, name: str, *args):
    fn = getattr(mod, name, None)
    if not callable(fn):
        return None
    try:
        return fn(*args)
    except Exception:  # noqa: BLE001 — eklenti hatası keşfi durdurmasın
        log.exception("donanım kimliği sağlayıcısı hatası: %s.%s", getattr(mod, "__name__", "?"), name)
        return None


def is_board_mac(mac: str | None, conn=None) -> bool:
    """MAC, bir sağlayıcının bildiği akıllı tahta modeline mi düşüyor (önek bloğu)."""
    if not mac or mac == _ZERO:
        return False
    for mod in ext.hw_identities(conn):
        info = _call(mod, "lookup", mac)
        if isinstance(info, dict) and info.get("tahta"):
            return True
    return False


def is_device_mac(mac: str | None, conn=None) -> bool:
    """MAC yönetilen bir cihaza mı ait: bilinen akıllı tahta modeli ya da yönetilen cihazlara ayrılmış üretici bloğu."""
    if not mac or mac == _ZERO:
        return False
    if is_board_mac(mac, conn):
        return True
    return any(_call(mod, "dedicated_oui", mac) is True for mod in ext.hw_identities(conn))


def board_os(mac: str | None, conn=None) -> str | None:
    """MAC'i tanıyan ilk sağlayıcının işletim sistemi etiketi (bkz. modül notu os_label); yoksa None."""
    if not mac or mac == _ZERO:
        return None
    for mod in ext.hw_identities(conn):
        info = _call(mod, "lookup", mac)
        if isinstance(info, dict) and info.get("tahta"):
            label = _call(mod, "os_label", mac)
            if isinstance(label, str) and label.strip():
                return label.strip()
    return None


def board_os_labels(conn=None) -> set[str]:
    """Sağlayıcıların verebileceği bütün işletim sistemi etiketleri (eski yanlış tahminleri temizlemek için)."""
    out = set()
    for mod in ext.hw_identities(conn):
        labels = getattr(mod, "OS_LABELS", None)
        if isinstance(labels, (list, tuple, set)):
            out.update(str(x) for x in labels if x)
    return out


def resolve(mac: str | None, motherboard: str | None = None, conn=None) -> dict | None:
    """İlk sağlayıcının kararlı değeri (bkz. modül notu); bilinmiyorsa None."""
    if not mac and not motherboard:
        return None
    for mod in ext.hw_identities(conn):
        value = _call(mod, "resolve", mac, motherboard)
        if isinstance(value, dict) and value:
            return value
    return None
