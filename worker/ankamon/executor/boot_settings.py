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

"""Cihazın BIOS'undaki başlatma ayarları: açılış sırası, ağdan uyandırma, saatle açılma (kullanıcı isteği 2026-12-30; göç 144
device_boot_settings). Varlıklar ve grup grid'lerindeki «Başlatma» sütunu buradan beslenir.

Hazır komutun "boot_settings" kaydını (bkz. action_records) işler. Kayıt: {"setting", "state", …}
  setting  boot_order | wol | timed_power_on
  state    pending    birazdan yazılacak; "value" istenen değer (açılış sırasında özet kod, ör. "usb")
           verified   cihazdan okundu ya da yazılıp geri okundu: açılış sırasında "devices" (aygıt türleri, denenme sırasıyla),
                      ötekilerde "value"
           cancelled  araç hiçbir şey yazmadığını bildirdi
Teyit edilen değer eskisinin yerine geçer ve bekleyeni kaldırır; bekleyen ve iptal teyitli değere dokunmaz. Görev yarıda kalırsa
(bağlantı koptu, doğrulama tutmadı) son teyitli değer ve bekleyen istek birlikte durur."""

from __future__ import annotations

import json
import re

DEVICES = ("disk", "usb", "network", "cd", "other")
ORDERS = ("disk", "usb", "network", "disk_network", "disk_only", "cd", "other")
_SETTINGS = ("boot_order", "wol", "timed_power_on")
_TIME_RE = re.compile(r"([01]\d|2[0-3]):[0-5]\d")


def classify(devices: list[str]) -> str:
    """Aygıt sırasının özeti. Diskten sonra USB'nin mi ağın mı geldiği önemlidir: «Disk, sonra ağ» ağdan kurulum içindir."""
    first = devices[0]
    if first != "disk":
        return first if first in ("usb", "network", "cd") else "other"
    if len(devices) == 1:
        return "disk_only"
    return "disk_network" if next((d for d in devices if d in ("usb", "network")), None) == "network" else "disk"


def _devices(raw) -> list[str] | None:
    """Tanınan türler, yinelenmeden; liste değilse, boşsa ya da tanınmayan tür varsa None (yanlış yazmaktansa hiç yazma)."""
    if not isinstance(raw, list) or not raw or len(raw) > 20 or any(d not in DEVICES for d in raw):
        return None
    return list(dict.fromkeys(raw))


def _timed(raw) -> dict | None:
    if not isinstance(raw, dict) or not isinstance(raw.get("on"), bool):
        return None
    if not raw["on"]:
        return {"on": False}
    if not isinstance(raw.get("time"), str) or not _TIME_RE.fullmatch(raw["time"]):
        return None
    days = raw.get("days") or []
    if not isinstance(days, list) or any(type(d) is not int or not 1 <= d <= 7 for d in days):
        return None
    out: dict = {"on": True, "time": raw["time"], "days": sorted(set(days))}
    if isinstance(raw.get("armed"), bool):
        out["armed"] = raw["armed"]
    return out


def _value(setting: str, raw):
    """Bekleyen değer ile ağdan uyandırma ve saatle açılmanın teyitli değeri; geçersizse None."""
    if setting == "boot_order":
        return raw if raw in ORDERS else None
    if setting == "wol":
        return raw if isinstance(raw, bool) else None
    return _timed(raw)


def record(conn, device_id: int, job_id: int, source: str, item: dict) -> bool:
    """Tek kaydı yazar; geçersiz kayıt sessizce atlanır (cihaz çıktısı güvenilir değildir). Döner: yazıldı mı."""
    setting, state = item.get("setting"), item.get("state")
    if setting not in _SETTINGS:
        return False
    if state == "cancelled":
        conn.execute("UPDATE device_boot_settings SET pending = pending - %s::text, updated_at = now() WHERE device_id = %s",
                     (setting, device_id))
        return True
    if state == "pending":
        value = _value(setting, item.get("value"))
        if value is None:
            return False
        conn.execute(
            "INSERT INTO device_boot_settings AS b (device_id, pending) VALUES (%(device)s, jsonb_build_object(%(key)s::text,"
            " jsonb_build_object('value', %(value)s::jsonb, 'at', extract(epoch FROM now())::bigint, 'job', %(job)s::bigint, 'source', %(source)s::text)))"
            " ON CONFLICT (device_id) DO UPDATE SET pending = b.pending || EXCLUDED.pending, updated_at = now()",
            {"device": device_id, "key": setting, "value": json.dumps(value), "job": job_id, "source": source})
        return True
    if state != "verified":
        return False
    if setting == "boot_order":
        devices = _devices(item.get("devices"))
        if devices is None:
            return False
        values = {"boot_order": classify(devices), "boot_devices": devices}
    else:
        value = _value(setting, item.get("value"))
        if value is None:
            return False
        values = {setting: json.dumps(value) if setting == "timed_power_on" else value}
    values |= {f"{setting}_job": job_id, f"{setting}_source": source}
    # Sütun adları yukarıdaki sabit listeden gelir (setting süzüldü), değerler parametredir.
    columns = list(values)
    conn.execute(
        f"INSERT INTO device_boot_settings AS b (device_id, {setting}_at, {', '.join(columns)})"
        f" VALUES (%(device)s, now(), {', '.join(f'%({c})s' for c in columns)})"
        f" ON CONFLICT (device_id) DO UPDATE SET {setting}_at = now(), {', '.join(f'{c} = EXCLUDED.{c}' for c in columns)},"
        " pending = b.pending - %(key)s::text, updated_at = now()", {"device": device_id, "key": setting, **values})
    return True
