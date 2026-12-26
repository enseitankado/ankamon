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

"""Anomali: diskin SMART verisi ciddi bir sorun gösteriyor (disk yakında arızalanabilir).

Kaynak: «Disklerin SMART verisini oku» hazır komutunun (actions/info-smart; Linux ve Windows) cihaz başına SON başarılı
okuması (device_disk_health). Komutu günde bir kez bütün açık cihazlarda zamanlanmış görev çalıştırır (göç 110, «Disk sağlığı
denetimi»); elle çalıştırılan komut da aynı yoldan değerlendirilir: runner komut bitince tam çıktıyı store ile çözümler.
Kural cihaza bağlanmaz: Ankamon'daki son okumayı okur.

Bu modül ayrıca çıktıyı kullanıcının anlayacağı sözel bir rapora çevirir (report): disk disk model/kapasite/sağlık/sıcaklık/
çalışma süresi/kalan ömür ve varsa sorunlar, sonda genel bir hüküm. Komut satırından denemek için:
    python -m ankamon.anomaly.disk_health < smart_cikti.txt

Düzeyler: ok (sorun yok), info (bilgi), warn (dikkat — anomali DEĞİL, raporda yazar), bad (ciddi — anomali olur).
Ciddi sayılanlar (arıza öncesi en güvenilir göstergeler; Backblaze disk arıza istatistiği ve üreticilerin eşikleri):
  - SMART genel sağlık testi başarısız (FAILED) ya da bir öznitelik eşiğin altında / WHEN_FAILED dolu;
  - bekleyen (197) ya da çevrimdışı düzeltilemeyen (198) sektör, düzeltilemeyen hata (187) — 1 bile yeter;
  - yeniden atanan (5) sektör RELOCATED_BAD (10) ve üstü; daha azı «dikkat»;
  - SSD/NVMe kalan ömrü %10 ve altı (NVMe: kullanım ≥ %90, yedek alan eşik altı, kritik uyarı bayrağı);
  - sıcaklık TEMP_BAD (65 °C) ve üstü.
Dikkat sayılanlar (anomali olmaz): az sayıda yeniden atanan sektör, kalan ömür %20 ve altı, UDMA CRC hatası (kablo), sıcaklık
TEMP_WARN (55 °C), cihazın geçmişte en yüksek sıcaklığı TEMP_BAD, 5 yılı aşan çalışma (yalnız bilgi). Okunamayan disk (boş
yuva, kart okuyucu, SMART sunmayan USB kutu) sorun değil bilgidir.
"""

from __future__ import annotations

import datetime
import json
import re
import sys

KIND = "disk_health_bad"
WINDOW = datetime.timedelta(hours=1)

RELOCATED_BAD = 10
LIFE_BAD = 10          # kalan ömür % (SSD)
LIFE_WARN = 20
TEMP_WARN = 55
TEMP_BAD = 65
OLD_HOURS = 5 * 365 * 24

_LEVEL_ORDER = {"ok": 0, "info": 1, "warn": 2, "bad": 3}
_PREFIX = re.compile(r"^\d{2}:\d{2}:\d{2}\s+")          # arayüz günlüğünün zaman damgası
_HEADER = re.compile(r"^═{3,}\s*(\S+)\s*(?:\(([^)]*)\))?\s*═{3,}\s*$")
_ATTR = re.compile(r"^(\d+)\s+(\S+)\s+0x[0-9a-fA-F]+\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(.*)$")
_WEAR_IDS = {173, 177, 231, 233}      # normalleştirilmiş değer = kalan ömür % (Wear_Leveling_Count, SSD_Life_Left, Media_Wearout…)
_LIFE_REMAIN_ID = 202                 # Percent_Lifetime_Remain


def _tr(value: float, digits: int = 0) -> str:
    return f"{value:,.{digits}f}".replace(",", "X").replace(".", ",").replace("X", ".")


def _first_int(text: str) -> int | None:
    m = re.match(r"\s*(\d[\d,]*)", text)
    return int(m.group(1).replace(",", "")) if m else None


def _clean(text: str) -> list[str]:
    return [_PREFIX.sub("", ln).rstrip() for ln in text.splitlines()]


def parse(text: str) -> list[dict]:
    """info-smart çıktısı → disk listesi (özet tablosu ve zaman damgası atılır; ham smartctl bölümleri okunur)."""
    disks: list[dict] = []
    current: dict | None = None
    for ln in _clean(text):
        m = _HEADER.match(ln.strip())
        if m:
            if m.group(1).upper() == "ÖZET":
                current = None
                continue
            current = {"dev": m.group(1), "args": (m.group(2) or "").strip(), "lines": []}
            disks.append(current)
        elif current is not None:
            current["lines"].append(ln)
    return [_read(d) for d in disks]


def _field(lines: list[str], *names: str) -> str | None:
    for ln in lines:
        key, sep, value = ln.partition(":")
        if sep and key.strip() in names and value.strip():
            return value.strip()
    return None


def _read(d: dict) -> dict:
    lines = d["lines"]
    disk = {"dev": d["dev"], "args": d["args"], "model": _field(lines, "Device Model", "Model Number", "Product") or
            _field(lines, "Model Family"), "serial": _field(lines, "Serial Number", "Serial number"),
            "capacity": None, "ssd": False, "nvme": False, "health": None, "attrs": {}, "temp": None, "temp_max": None,
            "hours": None, "readable": False, "failing_now": [], "nvme_log": {}, "scsi_defects": None}
    cap = _field(lines, "User Capacity", "Total NVM Capacity", "Namespace 1 Size/Capacity")
    if cap:
        m = re.search(r"\[([^\]]+)\]", cap)
        disk["capacity"] = (m.group(1) if m else cap).replace(".", ",") if m else cap
    rotation = _field(lines, "Rotation Rate") or ""
    disk["ssd"] = "solid state" in rotation.lower()
    disk["nvme"] = _field(lines, "Model Number") is not None and any(
        ln.startswith("SMART/Health Information") for ln in lines) or d["args"].startswith("-d nvme")
    if disk["nvme"]:
        disk["ssd"] = True
    verdict = _field(lines, "SMART overall-health self-assessment test result", "SMART Health Status")
    if verdict:
        disk["health"] = "failed" if re.search(r"fail", verdict, re.I) else ("passed" if re.match(r"(passed|ok)", verdict, re.I)
                                                                             else verdict.lower())
        disk["readable"] = True
    in_attrs = False
    for ln in lines:
        s = ln.strip()
        if s.startswith("ID#"):
            in_attrs = True
            continue
        if in_attrs:
            m = _ATTR.match(s)
            if not m:
                continue
            attr_id = int(m.group(1))
            raw_text = m.group(9)
            attr = {"name": m.group(2), "value": int(m.group(3)), "worst": int(m.group(4)), "thresh": int(m.group(5)),
                    "when_failed": m.group(8), "raw": _first_int(raw_text), "raw_text": raw_text}
            disk["attrs"][attr_id] = attr
            disk["readable"] = True
            if attr["when_failed"] not in ("-", ""):
                disk["failing_now"].append(attr["name"])
            elif attr["thresh"] > 0 and attr["value"] <= attr["thresh"] and m.group(6).lower().startswith("pre"):
                disk["failing_now"].append(attr["name"])
    # Sıcaklık ve çalışma saati (SATA öznitelikleri; NVMe/SCSI satırları)
    t = disk["attrs"].get(194) or disk["attrs"].get(190)
    if t and t["raw"] is not None:
        disk["temp"] = t["raw"]
        mm = re.search(r"Min/Max\s+(\d+)/(\d+)", t["raw_text"])
        if mm:
            disk["temp_max"] = int(mm.group(2))
    poh = disk["attrs"].get(9)
    if poh and poh["raw"] is not None:
        disk["hours"] = poh["raw"]
    for ln in lines:
        key, sep, value = ln.partition(":")
        if not sep:
            continue
        key, value = key.strip(), value.strip()
        if key == "Temperature" and disk["temp"] is None:
            disk["temp"] = _first_int(value)
        elif key == "Current Drive Temperature" and disk["temp"] is None:
            disk["temp"] = _first_int(value)
        elif key == "Power On Hours" and disk["hours"] is None:
            disk["hours"] = _first_int(value)
        elif key in ("Critical Warning", "Percentage Used", "Available Spare", "Available Spare Threshold",
                     "Media and Data Integrity Errors"):
            disk["nvme_log"][key] = value
            disk["readable"] = True
        elif key == "Elements in grown defect list":
            disk["scsi_defects"] = _first_int(value)
    return disk


def _life_left(disk: dict) -> int | None:
    """SSD'nin üreticinin bildirdiği kalan ömrü (%), bilinmiyorsa None."""
    if disk["nvme_log"].get("Percentage Used") is not None:
        used = _first_int(disk["nvme_log"]["Percentage Used"])
        return max(0, 100 - used) if used is not None else None
    remain = disk["attrs"].get(_LIFE_REMAIN_ID)
    if remain:
        return min(100, remain["value"])
    values = [min(100, a["value"]) for i, a in disk["attrs"].items() if i in _WEAR_IDS]
    return min(values) if values and disk["ssd"] else None


def _name(disk: dict) -> str:
    kind = "NVMe SSD" if disk["nvme"] else ("SSD" if disk["ssd"] else "disk")
    model = disk["model"] or disk["dev"]
    cap = f", {disk['capacity']}" if disk["capacity"] else ""
    return f"{model} ({kind}{cap})"


def assess(disk: dict) -> dict:
    """Bir diskin değerlendirmesi: düzey, bulgular [{level, text}], tek cümlelik özet."""
    name = _name(disk)
    finds: list[tuple[str, str]] = []
    if not disk["readable"]:
        return {**_base(disk, name), "level": "info", "findings": [("info", "SMART verisi okunamadı (boş yuva, kart okuyucu ya da "
                "SMART sunmayan bir USB kutu olabilir); bu bir arıza göstergesi değildir")],
                "summary": f"{disk['dev']} aygıtı SMART verisi vermedi."}
    a = disk["attrs"]
    if disk["health"] == "failed":
        finds.append(("bad", "SMART genel sağlık testi BAŞARISIZ — disk üreticinin arıza eşiğini geçti"))
    if disk["failing_now"]:
        finds.append(("bad", "eşiğin altına düşmüş öznitelik var: " + ", ".join(disk["failing_now"])))
    pending = (a.get(197) or {}).get("raw")
    uncorr = (a.get(198) or {}).get("raw")
    err187 = (a.get(187) or {}).get("raw")
    realloc = (a.get(5) or {}).get("raw")
    if pending:
        finds.append(("bad", f"{_tr(pending)} okunamayan (bekleyen) sektör var"))
    if uncorr:
        finds.append(("bad", f"{_tr(uncorr)} düzeltilemeyen sektör hatası var"))
    if err187 and a[187]["name"].lower().startswith(("reported", "uncorrect")):
        finds.append(("bad", f"{_tr(err187)} düzeltilemeyen okuma/yazma hatası kaydedilmiş"))
    if realloc:
        finds.append(("bad" if realloc >= RELOCATED_BAD else "warn",
                      f"{_tr(realloc)} sektör yedeğe taşınmış (yeniden atanmış)" + (
                          " — yüzey bozuluyor" if realloc >= RELOCATED_BAD else "")))
    crc = (a.get(199) or {}).get("raw")
    if crc:
        finds.append(("warn", f"{_tr(crc)} arabirim (CRC) hatası var — veri kablosu ya da bağlantı sorunu olabilir"))
    nv = disk["nvme_log"]
    flag = re.search(r"0x([0-9a-f]+)", nv.get("Critical Warning", ""), re.I)
    if flag and int(flag.group(1), 16) != 0:
        finds.append(("bad", f"NVMe kritik uyarı bayrağı kurulu ({nv['Critical Warning']})"))
    spare, spare_thr = _first_int(nv.get("Available Spare", "")), _first_int(nv.get("Available Spare Threshold", ""))
    if spare is not None and spare_thr is not None and spare < spare_thr:
        finds.append(("bad", f"yedek alan %{spare}'e düşmüş (eşik %{spare_thr})"))
    media = _first_int(nv.get("Media and Data Integrity Errors", ""))
    if media:
        finds.append(("bad", f"{_tr(media)} ortam/veri bütünlüğü hatası kaydedilmiş"))
    if disk["scsi_defects"]:
        finds.append(("bad" if disk["scsi_defects"] >= RELOCATED_BAD else "warn",
                      f"{_tr(disk['scsi_defects'])} sektör bozuk listesine alınmış"))
    life = _life_left(disk)
    if life is not None:
        if life <= LIFE_BAD:
            finds.append(("bad", f"yazma ömrünün %{life}'i kaldı — aşınma sınırına geldi"))
        elif life <= LIFE_WARN:
            finds.append(("warn", f"yazma ömrünün %{life}'i kaldı — yenisini planlayın"))
    temp, temp_max = disk["temp"], disk["temp_max"]
    if temp is not None and temp >= TEMP_BAD:
        finds.append(("bad", f"şu an {temp} °C — tehlikeli derecede sıcak"))
    elif temp is not None and temp >= TEMP_WARN:
        finds.append(("warn", f"şu an {temp} °C — fazla sıcak"))
    if temp_max is not None and temp_max >= TEMP_BAD and not (temp is not None and temp >= TEMP_BAD):
        finds.append(("warn", f"geçmişte {temp_max} °C'ye kadar ısınmış"))
    if disk["hours"] and disk["hours"] >= OLD_HOURS:
        finds.append(("info", f"{_tr(disk['hours'] / 8760, 1)} yıldır çalışıyor — yaşlı bir disk, yedeği olsun"))
    level = max((lv for lv, _ in finds), key=_LEVEL_ORDER.get, default="ok")
    return {**_base(disk, name), "level": level, "findings": finds, "summary": _summary(disk, name, level, finds, life)}


def _base(disk: dict, name: str) -> dict:
    return {"dev": disk["dev"], "name": name, "readable": disk["readable"], "serial": disk["serial"], "temp": disk["temp"], "hours": disk["hours"],
            "life_left": _life_left(disk) if disk["readable"] else None}


def _summary(disk: dict, name: str, level: str, finds: list, life: int | None) -> str:
    if level == "bad":
        bad = "; ".join(t for lv, t in finds if lv == "bad")
        return f"{name}: CİDDİ SORUN — {bad}. Disk yakında arızalanabilir; verileri yedekleyip diski değiştirmeyi planlayın."
    facts = []
    if disk["health"] == "passed":
        facts.append("sağlık testi geçti")
    if disk["temp"] is not None:
        facts.append(f"sıcaklık {disk['temp']} °C")
    if disk["hours"] is not None:
        facts.append(f"{_tr(disk['hours'])} saat ({_tr(disk['hours'] / 8760, 1)} yıl) çalışmış")
    if life is not None:
        facts.append(f"kalan ömür ≈%{life}")
    if level == "ok" and not finds:
        facts.append("bozuk sektör ya da hata yok")
    extra = "; ".join(t for lv, t in finds)
    text = f"{name}: {', '.join(facts)}"
    if extra:
        text += f". Not: {extra}"
    return text + "."


def analyze(text: str) -> dict:
    """Çıktının tamamı → {level, disks, text, bad_text, readable}. Aynı diski iki yoldan gösteren girişler (Windows'ta
    /dev/sda ile /dev/csmi0,0 gibi — aynı seri numarası) tek sayılır; okunabilen kayıt tercih edilir."""
    unique: dict[str, dict] = {}
    for disk in parse(text):
        key = disk["serial"] or disk["dev"]
        old = unique.get(key)
        if old is None or (disk["readable"], len(disk["attrs"])) > (old["readable"], len(old["attrs"])):
            unique[key] = disk
    return _conclude([assess(d) for d in unique.values()])


def _conclude(disks: list[dict]) -> dict:
    """Disk değerlendirmelerinden cihazın genel hükmü (analyze ve tek disk okumasının birleştirilmesi — _merge — ortak kullanır)."""
    readable = [d for d in disks if d["readable"]]
    unreadable = [d for d in disks if not d["readable"]]
    level = max((d["level"] for d in readable), key=_LEVEL_ORDER.get, default="ok")
    bad = [d for d in readable if d["level"] == "bad"]
    warn = [d for d in readable if d["level"] == "warn"]
    lines = [d["summary"] for d in readable]
    if unreadable:
        lines.append("SMART okunamayan aygıt: " + ", ".join(d["dev"] for d in unreadable) + " (boş yuva, kart okuyucu ya da "
                     "SMART sunmayan USB kutu olabilir; arıza göstergesi değildir).")
    if not readable:
        verdict = "Hiçbir diskin SMART verisi okunamadı; sağlık hakkında hüküm verilemiyor."
    elif bad:
        verdict = (f"Sonuç: {len(bad)} diskte ciddi sorun var — acil: " + ", ".join(d["name"] for d in bad) +
                   ". Önce verileri yedekleyin.")
    elif warn:
        verdict = f"Sonuç: ciddi sorun yok; {len(warn)} diskte dikkat edilecek nokta var."
    else:
        verdict = f"Sonuç: {len(readable)} diskin tümü sağlıklı görünüyor; ciddi sorun yok."
    bad_text = " ".join(d["summary"] for d in bad)
    return {"level": level if readable else "info", "readable": bool(readable), "disks": disks,
            "text": "\n".join(lines + [verdict]), "verdict": verdict, "bad_text": bad_text}


def judge(text: str) -> tuple[bool | None, str, dict]:
    """(anomali mi — None: değerlendirilemedi, kısa özet, ayrıntı). Anomali yalnız ciddi (bad) düzeyde."""
    result = analyze(text)
    if not result["readable"]:
        return None, result["verdict"], {}
    return _judged(result)


def _judged(result: dict) -> tuple[bool, str, dict]:
    detail = {"level": result["level"], "text": result["bad_text"] or result["verdict"], "report": result["text"],
              "disks": [{k: d[k] for k in ("dev", "name", "serial", "level", "temp", "hours", "life_left", "readable", "summary")} |
                        {"findings": [t if isinstance(t, str) else t[1] for t in d["findings"]]} for d in result["disks"]]}
    return result["level"] == "bad", result["verdict"] if result["level"] != "bad" else result["bad_text"], detail


def _merge(old: dict, new: dict) -> tuple[bool, str, dict]:
    """Tek disk okuması (info-smart'ın DISK parametresi; kullanıcı isteği 2026-12-27): okunan diskin değerlendirmesi yenilenir, cihazın
    öteki disklerinin son okuması korunur — yoksa sorunlu diskin anomalisi, sağlam disk okununca kapanırdı. Aynı disk: seri numarası,
    yoksa aygıt adı. old/new: judge'ın ayrıntısı (eski kayıtta readable ve summary olmayabilir)."""
    def same(a: dict, b: dict) -> bool:
        return a["serial"] == b["serial"] if a.get("serial") and b.get("serial") else a["dev"] == b["dev"]
    kept = []
    for d in old.get("disks") or []:
        if any(same(d, n) for n in new["disks"]):
            continue
        finds = d.get("findings") or []
        readable = d.get("readable", not any(t.startswith("SMART verisi okunamadı") for t in finds))
        kept.append({**d, "readable": readable, "findings": finds,
                     "summary": d.get("summary") or f"{d['name']}: {'; '.join(finds) or 'sorun yok'}."})
    return _judged(_conclude(kept + new["disks"]))


# --- Sürekli izleme: cihaz başına son okuma (device_disk_health, göç 110) -------------------------------------------------
# Hazır komutun çıktısı job_targets.output'a yalnız SON 8000 karakterle yazılır (ilk diskin başlığı kaybolur); bu yüzden analiz
# tam çıktı elde iken runner'da yapılır (store) ve sonuç ayrı tabloda tutulur.

_OPEN = "SELECT host, started_at, detail FROM anomalies WHERE kind = %s AND ended_at IS NULL"

_LATEST = """
SELECT h.checked_at, h.bad, h.detail, d.id, lower(COALESCE(NULLIF(d.hostname, ''), host(d.ip))) AS host,
       COALESCE(NULLIF(d.label, ''), d.hostname, host(d.ip)) AS name
FROM device_disk_health h JOIN devices d ON d.id = h.device_id
WHERE h.readable
"""


def store(conn, device_id: int, text: str, one_disk: bool = False) -> dict:
    """Hazır komutun TAM çıktısını değerlendirir ve cihazın son okuması olarak yazar (runner bitiş kancası).
    Okunamayan/boş çıktı (smartctl yok, SMART sunan disk yok) önceki okumanın üzerine yazılmaz; döner: analiz.
    one_disk: yalnız bir disk okundu — önceki okumayla birleştirilir (bkz. _merge)."""
    anomaly, summary, detail = judge(text)
    if anomaly is not None and one_disk:
        row = conn.execute("SELECT detail FROM device_disk_health WHERE device_id = %s", (device_id,)).fetchone()
        if row and row["detail"]:
            anomaly, summary, detail = _merge(row["detail"], detail)
    if anomaly is not None:
        conn.execute(
            """INSERT INTO device_disk_health (device_id, checked_at, readable, bad, summary, detail)
               VALUES (%s, now(), true, %s, %s, %s::jsonb)
               ON CONFLICT (device_id) DO UPDATE SET checked_at = now(), readable = true, bad = EXCLUDED.bad,
                 summary = EXCLUDED.summary, detail = EXCLUDED.detail""",
            (device_id, anomaly, summary, json.dumps(detail, ensure_ascii=False)))
    return {"anomaly": anomaly, "summary": summary, "detail": detail}


def detect(conn, since):
    open_ = {r["host"]: r for r in conn.execute(_OPEN, (KIND,)).fetchall()}
    found = []
    for r in conn.execute(_LATEST).fetchall():
        if not r["host"]:
            continue
        detail, known, at = r["detail"] or {}, open_.pop(r["host"], None), r["checked_at"]
        if r["bad"]:
            found.append({"host": r["host"], "device_id": r["id"], "device_name": r["name"],
                          "started_at": known["started_at"] if known else at, "ended_at": None, "detail": detail})
        elif known:
            # Yeni okuma temiz (disk değişti ya da düzeldi): kayıt o okuma anında biter.
            found.append({"host": r["host"], "device_id": r["id"], "device_name": r["name"],
                          "started_at": known["started_at"], "ended_at": max(at, known["started_at"]),
                          "detail": {**(known["detail"] or {}), "end_text": detail.get("text", "")}})
    # Kapsam yok: geçmiş kayıtlar silinmez (verisi kalkan cihazın kaydı açık kalır).
    return found, []


# --- Anlık tarama (Sağlık ▸ Denetle ②): cihazda smartctl çalıştırılır, çıktı satır satır "l<N>=" ile döner -------------------

PROBE = r"""
sc=$(command -v smartctl 2>/dev/null || ls /usr/sbin/smartctl /usr/local/sbin/smartctl /sbin/smartctl 2>/dev/null | head -n 1)
if [ -z "$sc" ]; then
  echo "nosmartctl=1"
else
  export LC_ALL=C
  "$sc" --scan 2>/dev/null | sed 's/#.*//' | awk 'NF' | while read -r dev rest; do
    [ "$rest" = "-d scsi" ] && rest=   # tarama SATA diski de scsi yazar; türü smartctl kendisi bulsun (bkz. actions/info-smart)
    echo "══════ $dev ($rest) ══════"
    "$sc" -i -H -A $rest "$dev" </dev/null 2>&1 | grep -Ev '^(smartctl [0-9]|Copyright \(C\)|$)' | sed 's/^=== START OF \(.*\) ===$/-- \1 --/'
  done | awk '{printf "l%d=%s\n", NR, $0}'
fi
"""


def evaluate(values: dict, ctx: dict) -> dict:
    if values.get("nosmartctl") == "1":
        return {"anomaly": None, "summary": "smartctl cihazda kurulu değil: «Disklerin SMART verisini oku» hazır komutu kurar "
                                            "(Windows cihazlarda da o komutla okunur)", "detail": {}}
    keyed = sorted(((int(k[1:]), v) for k, v in values.items() if re.fullmatch(r"l\d+", k)))
    if not keyed:
        return {"anomaly": None, "summary": "SMART okunabilen disk bulunamadı (sanal makine, SD kart ya da SMART sunmayan disk olabilir)",
                "detail": {}}
    anomaly, summary, detail = judge("\n".join(v for _, v in keyed))
    return {"anomaly": anomaly, "summary": summary, "detail": detail}


def main() -> None:
    print(analyze(sys.stdin.read())["text"])


if __name__ == "__main__":
    main()
