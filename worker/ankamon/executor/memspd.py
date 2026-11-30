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

"""Bellek modülünün SPD yongasını (JEDEC) çözer: modülün üretici tarafından yazılmış zamanlamaları (CL-tRCD-tRP-tRAS…).

Ham baytlar cihazda çekirdeğin bağladığı /sys/bus/i2c/devices/*/eeprom dosyasından salt okunur okunur (DDR3: at24 "spd",
DDR4: ee1004); ek paket ya da modül yüklenmez. Bunlar modülün DESTEKLEDİĞİ değerlerdir — bellek denetleyicisinin o an
uyguladığı zamanlamalar BIOS'a göre gevşek/sıkı olabilir ve buradan okunmaz. Sağlama toplamı (CRC) tutmayan yonga yok sayılır.

Kullananlar: hwfacts.parse (Bilgi kartı, devices.facts.mem_timing / mem_spd) ve screen/taskmgr.py (Görev yöneticisi ▸ Bellek).
"""

from __future__ import annotations

import math
import re

# Cihaz betiği: modül başına "MEM_SPD=<i2c aygıtı> <onaltılık baytlar>" (DDR3 256, DDR4 512 bayt).
SCRIPT = r"""
for e in /sys/bus/i2c/devices/*/eeprom; do
    [ -r "$e" ] || continue
    n=${e%/eeprom}
    case "$(cat "$n/name" 2>/dev/null)" in spd|ee1004) ;; *) continue ;; esac
    echo "MEM_SPD=${n##*/} $(timeout 5 od -An -tx1 -v -N 512 "$e" 2>/dev/null | tr -d ' \n')"
done
"""

# Standart hızlar (MT/sn): SPD'deki en küçük çevrim süresi (ör. 1,071 ns → 1867) bunların en yakınına yuvarlanır.
_RATES = {"DDR3": (800, 1066, 1333, 1600, 1866, 2133), "DDR4": (1600, 1866, 2133, 2400, 2666, 2933, 3200)}
# Standart hızın gerçek çevrim süresi (ns): 1333 → 1,5; adların yuvarlaması hesabı kaydırmasın.
_CYCLES = {800: 2.5, 1066: 1.875, 1333: 1.5, 1600: 1.25, 1866: 1.071, 2133: 0.938, 2400: 0.833, 2666: 0.75,
           2933: 0.682, 3200: 0.625}

# JEDEC JEP106 üretici kodu (banka baytı, kod baytı; eşlik bitleri dahil).
_MAKERS = {(0x80, 0xCE): "Samsung", (0x80, 0xAD): "SK hynix", (0x80, 0x2C): "Micron", (0x01, 0x98): "Kingston",
           (0x85, 0x9B): "Crucial", (0x83, 0x0B): "Nanya", (0x02, 0xFE): "Elpida", (0x04, 0x43): "Ramaxel",
           (0x04, 0xCB): "A-DATA", (0x01, 0x4F): "Transcend", (0x02, 0x9E): "Corsair", (0x04, 0xCD): "G.Skill"}


def _crc16(data: bytes) -> int:
    crc = 0
    for b in data:
        crc ^= b << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021 if crc & 0x8000 else crc << 1) & 0xFFFF
    return crc


def _signed(b: int) -> int:
    return b - 256 if b > 127 else b


def _clocks(ns: float, cycle: float) -> int:
    """ns → çevrim; %1'lik pay, yuvarlanmış çevrim süresinin (1,071) fazladan çevrim eklemesini önler."""
    return math.ceil(ns / cycle - 0.01)


def _profile(rate: int, ns: dict, cas: list) -> dict | None:
    """Standart hızda çevrim cinsinden zamanlamalar; CL modülün desteklediği ilk uygun değere çıkar."""
    cycle = _CYCLES[rate]
    need = _clocks(ns["taa"], cycle)
    cl = next((c for c in cas if c >= need), None)
    if cl is None:
        return None
    return {"rate": rate, "cl": cl, **{k: _clocks(ns["t" + k], cycle) for k in ("rcd", "rp", "ras", "rc", "rfc")}}


def _ddr3(d: bytes) -> dict | None:
    if len(d) < 146 or _crc16(d[:117 if d[0] & 0x80 else 126]) != d[126] | d[127] << 8 or not d[11] or not d[9] & 15:
        return None
    mtb, ftb = d[10] / d[11], (d[9] >> 4) / (d[9] & 15) / 1000
    ns = {"tck": d[12] * mtb + _signed(d[34]) * ftb, "taa": d[16] * mtb + _signed(d[35]) * ftb,
          "trcd": d[18] * mtb + _signed(d[36]) * ftb, "trp": d[20] * mtb + _signed(d[37]) * ftb,
          "tras": ((d[21] & 15) << 8 | d[22]) * mtb, "trc": ((d[21] >> 4) << 8 | d[23]) * mtb + _signed(d[38]) * ftb,
          "trfc": (d[25] << 8 | d[24]) * mtb, "twr": d[17] * mtb, "trrd": d[19] * mtb, "twtr": d[26] * mtb,
          "trtp": d[27] * mtb, "tfaw": ((d[28] & 15) << 8 | d[29]) * mtb}
    mask = d[14] | d[15] << 8
    volts = [v for ok, v in ((not d[6] & 1, "1.5"), (d[6] & 2, "1.35"), (d[6] & 4, "1.25")) if ok]
    return {"type": "DDR3", "ns": ns, "cas": [i + 4 for i in range(15) if mask >> i & 1], "volts": volts,
            "maker": (d[117], d[118]), "date": (d[120], d[121]), "part": d[128:146]}


def _ddr4(d: bytes) -> dict | None:
    if len(d) < 128 or _crc16(d[:126]) != d[126] | d[127] << 8 or d[17]:  # d[17]: yalnız 125 ps / 1 ps tanımlı
        return None
    mtb, ftb = 0.125, 0.001
    ns = {"tck": d[18] * mtb + _signed(d[125]) * ftb, "taa": d[24] * mtb + _signed(d[123]) * ftb,
          "trcd": d[25] * mtb + _signed(d[122]) * ftb, "trp": d[26] * mtb + _signed(d[121]) * ftb,
          "tras": ((d[27] & 15) << 8 | d[28]) * mtb, "trc": ((d[27] >> 4) << 8 | d[29]) * mtb + _signed(d[120]) * ftb,
          "trfc": (d[31] << 8 | d[30]) * mtb, "tfaw": ((d[36] & 15) << 8 | d[37]) * mtb,
          "trrd": d[38] * mtb + _signed(d[119]) * ftb}
    mask, first = int.from_bytes(d[20:24], "little"), 23 if d[23] & 0x80 else 7
    full = len(d) >= 349  # üretim bilgisi ikinci sayfada
    return {"type": "DDR4", "ns": ns, "cas": [i + first for i in range(30) if mask >> i & 1], "volts": ["1.2"],
            "maker": (d[320], d[321]) if full else (0, 0), "date": (d[323], d[324]) if full else (0, 0),
            "part": d[329:349] if full else b""}


def decode(data: bytes) -> dict | None:
    """SPD baytları → modül sözlüğü; tanınmayan tür, bozuk yonga ya da tutarsız değer için None."""
    if len(data) < 128:
        return None
    raw = {0x0B: _ddr3, 0x0C: _ddr4}.get(data[2], lambda _d: None)(data)
    if not raw or any(raw["ns"][k] <= 0 for k in ("tck", "taa", "trcd", "trp", "tras", "trc")):
        return None
    rates = _RATES[raw["type"]]
    rated = min(rates, key=lambda r: abs(2000 / raw["ns"]["tck"] - r))
    profiles = [p for p in (_profile(r, raw["ns"], raw["cas"]) for r in reversed(rates) if r <= rated) if p]
    if not profiles or profiles[0]["rate"] != rated:
        return None
    year, week = (int(f"{b:x}") if f"{b:x}".isdigit() else 0 for b in raw["date"])  # BCD
    part = re.sub(r"[^\x20-\x7e]", "", raw["part"].decode("latin-1")).strip()
    return {"type": raw["type"], "rate": rated, "profiles": profiles, "cas": raw["cas"], "volts": raw["volts"],
            "ns": {k: round(v, 3) for k, v in raw["ns"].items()}, "maker": _MAKERS.get(raw["maker"]),
            "part": part or None, "made": f"20{year:02d}/{week:02d}" if 1 <= week <= 53 else None}


def modules(values: list) -> list:
    """MEM_SPD satırlarının değerleri ("0-0050 92131…") → çözülebilen modüller (yuva sırasıyla)."""
    out = []
    for value in sorted(values):
        dev, _, text = value.strip().partition(" ")
        try:
            module = decode(bytes.fromhex(text))
        except ValueError:
            continue
        if module:
            out.append({"dev": dev, **module})
    return out


def label(mods: list) -> str | None:
    """Kısa metin: "DDR3-1600 11-11-11-28"; farklı modüllerde " + " ile."""
    texts = []
    for m in mods:
        p = m["profiles"][0]
        text = f"{m['type']}-{m['rate']} {p['cl']}-{p['rcd']}-{p['rp']}-{p['ras']}"
        if text not in texts:
            texts.append(text)
    return " + ".join(texts) or None
