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

"""Anomali bildiriminin (ntfy) başlık ve metni: telefonda okuyan soru sormadan anlasın (bkz. tasks/ntfy_notify.py).

Metin: hangi cihaz (takma ad + bilgisayar adı + IP), konumu, anomalinin anlaşılır adı, ne zaman başladığı, ölçülen
değer/eşik (anomali kaydının detail.text'i — kuralın kendi yazdığı özet), kısa açıklama, öneri ve Ankamon'da nereye
bakılacağı. Açıklama/öneri burada kısa tutulur; ayrıntılı tanım Sağlık ▸ Yardım'dadır (backend AnomaliesApi::KINDS).
Eklenti türlerinde (ext/*/anomaly_kinds.json) açıklama tanımın ilk cümlesidir.
"""

from __future__ import annotations

import datetime
import glob
import json
import re

# tür → (ne demek, ne yapılmalı). Yeni çekirdek tür eklenince buraya da kısa bir satır eklenir (yoksa yalnız ad yazılır).
EXPLAIN = {
    "no_login": ("Cihaz en az 15 dakikadır açık ve kimse oturum açmamış.",
                 "Kullanılmıyorsa kapatın; Ankamon'dan uzaktan kapatılabilir ya da otomatik kapanma ayarı kurulabilir."),
    "ntp_unsynced": ("Cihazın saati NTP sunucusuyla eşitlenmiyor ya da sunucu saatinden sapıyor.",
                     "Cihazda zaman eşitlemesini (timesyncd) ve NTP sunucusuna erişimi denetleyin."),
    "cpu_cooling_weak": ("İşlemci aynı yükte, aynı modeldeki cihazlardan ya da kendi geçmişinden belirgin şekilde daha çok "
                         "ısınıyor ya da ısınma yüzünden kendini yavaşlatıyor: fan verimsiz ya da termal macun kurumuş.",
                         "Fanın döndüğünü, soğutucunun tozunu ve oturmasını kontrol edin; sürerse termal macunu yenileyin."),
    "disk_temp_high": ("Disk sıcaklığı en az 15 dakikadır cihazın kendi ortalamasının %30 üzerinde.",
                       "Cihazın havalandırmasını kontrol edin; sürerse diskin SMART değerlerine bakın."),
    "net_link_lost": ("Cihaz açıkken ağa ulaşamadı: kablo çıkarılmış ya da ağ anahtarı/port kesilmiş olabilir.",
                      "Ağ kablosunu ve bağlı olduğu ağ anahtarı portunu kontrol edin."),
    "log_delayed": ("Cihaza ulaşılabildiği halde logları en az 10 dakika geç geldi (log iletim yolu sorunu).",
                    "Cihazın log sunucusu adını çözebildiğini ve rsyslog servisini kontrol edin."),
    "power_loss": ("Cihaz işletim sistemi kapatmadan güçsüz kaldı (SMART ile teyitli): fiş/priz anahtarı çekildi ya da elektrik kesildi.",
                   "Prizi ve kullanıcıları uyarın; ani güç kaybı diske zarar verebilir."),
    "power_loss_possible": ("Cihaz kapanış izi bırakmadan kapandı; SMART ile teyit edilemedi (olası elektrik kesintisi / fişten çekme).",
                            "Tekrarlıyorsa prizi ve kullanıcıları kontrol edin."),
    "power_outage_area": ("Aynı bina/kattaki birden çok cihaz aynı anda güçsüz kaldı.",
                          "O bölgenin elektrik hattını ve sigortasını kontrol edin."),
    "ssh_bruteforce": ("Aynı kaynaktan art arda en az 10 başarısız uzak giriş (yönetim servisine) yapıldı.",
                       "Kaynak adresi tanımıyorsanız ağdan ayırın; Ankamon'un kendisiyse cihaz parolasını Ayarlar'la eşitleyin."),
    "dhcp_issue": ("Cihaz bir ağ arabiriminde DHCP ile adres alamadı.",
                   "DHCP sunucusunu, kabloyu ya da Wi-Fi bağlantısını kontrol edin."),
    "nic_error": ("Ağ kartı sürücüsü takılma/zaman aşımı bildirdi.",
                  "Kabloyu değiştirip deneyin; sürerse ağ kartı ya da sürücü sorunu olabilir."),
    "identity_conflict": ("Aynı bilgisayar adı birden çok IP'den log gönderiyor ya da iki cihaz kaydı aynı IP'yi taşıyor.",
                          "Aynı kalıptan kurulmuş cihazların adını değiştirin ya da yinelenen kaydı düzeltin."),
    "subnet_changed": ("Cihazın logları başka bir IP ağından gelmeye başladı.",
                       "Cihaz taşındıysa konumunu güncelleyin; beklenmiyorsa ağ bağlantısını (VLAN/Wi-Fi) kontrol edin."),
    "clock_skew": ("Cihazın saati sunucununkinden en az 10 dakika sapıyor.",
                   "Cihazın saatini ve NTP eşitlemesini düzeltin; BIOS pili zayıf olabilir."),
    "net_new_device": ("Ağ taramasında bu cihaz (MAC adresi) ilk kez görüldü.",
                       "Cihazı tanıyorsanız Ankamon ▸ Varlıklar'da ad verin; tanımıyorsanız hangi prize ya da kablosuz ağa bağlandığını araştırın."),
    "after_hours_on": ("Cihaz tesisin mesai saatleri dışında çevrim içi görüldü (açık bırakılmış ya da mesai dışında açılmış).",
                       "Kullanılmıyorsa kapatın; yönetilen cihazlar Ankamon'dan uzaktan kapatılabilir."),
    "backup_failing": ("Ankamon'un kendi verileri yedeklenemiyor; bilgisayar bozulursa son sağlam yedekten sonrası kaybolur.",
                       "Diskte yer açın ve Ankamon ▸ Sistem ▸ Yedekler'de «Şimdi yedekle» deyin; nedeni orada yazar."),
    "backup_copy_failing": ("Yedeklerin başka yerdeki kopyası günlerdir yenilenmiyor; bilgisayar bozulursa eski bir kopyaya dönülür.",
                            "Kopya yerinin açık ve ulaşılır olduğunu denetleyin; nedeni Ankamon ▸ Sistem ▸ Yedekler'de yazar."),
    "cmos_battery_low": ("BIOS (CMOS) pilinin gerilimi 2,4 V'un altında.",
                         "BIOS pilini (CR2032) değiştirin; yoksa saat ve BIOS ayarları kaybolabilir."),
    "uefi_nvram_high": ("UEFI değişken deposunun boş alanı %10'un altında; firmware yeni değişken yazamayabilir.",
                        "Cihazın BIOS/UEFI kurulumuna girip ayar değiştirmeden \"Save & Exit\" yapın."),
    "disk_health_bad": ("Diskin SMART verisi ciddi bir sorun gösteriyor: disk yakında arızalanabilir.",
                        "Önce verileri yedekleyin, sonra diski değiştirmeyi planlayın; ayrıntı Sağlık ▸ Rapor'daki kayıtta."),
}

# Basit biçimde tek satırlık öneri (kural başına «Mesaj biçimi: Basit»); burada olmayan tür EXPLAIN'deki öneriyi kullanır.
SHORT_ADVICE = {
    "no_login": "Kullanılmıyorsa kapatın.",
    "ntp_unsynced": "Zaman eşitlemesini (timesyncd) ve NTP erişimini denetleyin.",
    "cpu_cooling_weak": "Fanı ve soğutucunun tozunu kontrol edin; sürerse termal macunu yenileyin.",
    "disk_temp_high": "Havalandırmayı kontrol edin.",
    "net_link_lost": "Ağ kablosunu ve anahtar portunu kontrol edin.",
    "log_delayed": "Log sunucusu adını ve rsyslog'u kontrol edin.",
    "power_loss": "Prizi ve kullanıcıları uyarın.",
    "power_loss_possible": "Tekrarlıyorsa prizi ve kullanıcıları kontrol edin.",
    "power_outage_area": "O bölgenin hattını ve sigortasını kontrol edin.",
    "ssh_bruteforce": "Kaynağı tanımıyorsanız ağdan ayırın.",
    "dhcp_issue": "DHCP sunucusunu ve kabloyu kontrol edin.",
    "nic_error": "Kabloyu değiştirip deneyin.",
    "identity_conflict": "Yinelenen adı ya da kaydı düzeltin.",
    "subnet_changed": "Taşındıysa konumu güncelleyin; değilse VLAN/Wi-Fi'ye bakın.",
    "clock_skew": "Saati ve NTP'yi düzeltin; BIOS pili zayıf olabilir.",
    "net_new_device": "Tanıyorsanız Varlıklar'da ad verin; tanımıyorsanız nereye bağlandığını araştırın.",
    "after_hours_on": "Kullanılmıyorsa kapatın.",
    "backup_failing": "Sistem ▸ Yedekler'e bakın; diskte yer açmak gerekebilir.",
    "backup_copy_failing": "Kopya yerinin açık olduğunu denetleyin (Sistem ▸ Yedekler).",
    "cmos_battery_low": "BIOS pilini (CR2032) değiştirin.",
    "uefi_nvram_high": "BIOS kurulumuna girip ayar değiştirmeden \"Save & Exit\" yapın.",
    "disk_health_bad": "Önce yedek alın, diski değiştirmeyi planlayın.",
}

STYLES = ("simple", "detailed")

_WHERE = "Ankamon ▸ Sağlık ▸ Rapor"
# Cihaza değil Ankamon sunucusuna ait türler (anomaly/backup_health.py).
SERVER_KINDS = ("backup_failing", "backup_copy_failing")


def ext_explanations() -> dict:
    """Eklenti türleri: tanımın ilk cümlesi açıklama, "advice" alanı öneri olur; öneri yazılmamışsa kataloğa yönlendirilir
    (bildirim "ne yapmalıyım?" sorusunu açıkta bırakmasın — kullanıcı isteği 2026-11-26)."""
    out = {}
    for path in glob.glob("/opt/ankamon/ext/*/anomaly_kinds.json"):
        try:
            with open(path, encoding="utf-8") as f:
                for kind, item in json.load(f).items():
                    first = re.split(r"(?<=[.!?])\s", str(item.get("description") or "").strip(), maxsplit=1)[0]
                    advice = str(item.get("advice") or "").strip() or (
                        f"Ne yapılacağı için Ankamon ▸ Sağlık ▸ Yardım ▸ Denetim türleri'nde «{item.get('label') or kind}» "
                        "satırına bakın.")
                    if first:
                        out.setdefault(kind, (first, advice))
        except (OSError, ValueError, AttributeError):
            continue
    return out


def _ago(started: datetime.datetime, now: datetime.datetime) -> str:
    minutes = max(0, int((now - started).total_seconds() // 60))
    if minutes < 1:
        return "az önce"
    if minutes < 60:
        return f"{minutes} dk önce"
    hours, minutes = divmod(minutes, 60)
    if hours < 48:
        return f"{hours} sa {minutes} dk önce" if minutes else f"{hours} sa önce"
    return f"{hours // 24} gün önce"


def device_text(a: dict) -> str:
    """"Takma ad · bilgisayar adı · IP": boş ya da yinelenen parçalar atlanır; cihaz kaydı yoksa log'daki ad."""
    parts = []
    for part in (a.get("label"), a.get("device_name"), a.get("hostname"), a.get("ip"), a.get("host")):
        part = str(part or "").strip()
        if part and part.lower() not in (p.lower() for p in parts):
            parts.append(part)
    return " · ".join(parts) or "bilinmeyen cihaz"


def short_name(a: dict) -> str:
    return str(a.get("label") or a.get("device_name") or a.get("hostname") or a.get("host") or a.get("ip") or "?").strip()


def _measure(a: dict) -> str:
    detail = a.get("detail") or {}
    if not isinstance(detail, dict):
        return ""
    text = str(detail.get("text") or "").strip()
    if not text and a.get("kind") == "no_login" and detail.get("threshold_min"):
        reason = "açılıştan beri" if detail.get("reason") == "boot" else "son oturum kapandıktan sonra"
        text = f"{reason} en az {detail['threshold_min']} dk oturumsuz"
    return text


def _sentence(text: str) -> str:
    text = text.strip()
    return text if not text or text[-1] in ".!?" else text + "."


def _simple_message(a: dict, label: str, advice: str, title_prefix: str, now: datetime.datetime) -> tuple[str, str]:
    """Basit biçim: «Cihaz · Sorun» başlığı; IP · konum; ne zaman + ölçüm; kısa öneri. Ne demek/bakılacak yer/kural yok."""
    kind = a["kind"]
    name = short_name(a)
    started = a["started_at"].astimezone()
    ended = a["ended_at"].astimezone() if a.get("ended_at") else None
    ago = _ago(started, now)
    if ended and a["ended_at"] == a["started_at"]:
        when = f"{ago} görüldü"
    elif ended:
        lasted = _ago(started, ended).removesuffix(" önce").replace("az", "1 dk'dan kısa")
        when = f"{ago}, {lasted} sürdü"
    else:
        when = ago
    measure = _measure(a)
    lines = []
    where = []
    for part in (a.get("ip"), a.get("location")):
        part = str(part or "").strip()
        if part and part.lower() != name.lower() and part not in where:
            where.append(part)
    if where:
        lines.append(" · ".join(where))
    if measure:
        lines.append(f"{when}: {_sentence(measure)}")
    elif ended and a["ended_at"] != a["started_at"]:
        lines.append(f"{when}.")
    else:
        lines.append(f"{when} {'görüldü' if kind == 'net_new_device' else 'başladı'}.")
    if advice:
        lines.append(f"Öneri: {advice}")
    title = f"{title_prefix}{label} · {name}" if kind == "net_new_device" else f"{title_prefix}{name} · {label}"
    return title, "\n".join(lines)


def live_message(a: dict, labels: dict, explain: dict, title_prefix: str, rule_name: str,
                 now: datetime.datetime | None = None, style: str = "detailed") -> tuple[str, str]:
    """Tek anomalinin bildirimi → (başlık, metin). a: anomalies satırı + cihaz alanları (label, hostname, ip, location).
    style: "simple" (kural varsayılanı) ya da "detailed" (eski ayrıntılı metin)."""
    now = now or datetime.datetime.now(datetime.timezone.utc)
    kind = a["kind"]
    label = labels.get(kind, kind)
    what, advice = explain.get(kind, ("", ""))
    if style == "simple":
        return _simple_message(a, label, SHORT_ADVICE.get(kind) or advice, title_prefix, now)
    started = a["started_at"].astimezone()
    lines = [f"Cihaz: {device_text(a)}"]
    if str(a.get("location") or "").strip():
        lines.append(f"Konum: {a['location'].strip()}")
    lines.append(f"{'Olay' if kind == 'net_new_device' else 'Sorun'}: {label}")
    if a.get("ended_at") and a["ended_at"] == a["started_at"]:   # anlık olay (ör. ağa yeni eklenen cihaz)
        lines.append(f"Görüldü: {started:%d.%m.%Y %H:%M} ({_ago(started, now)})")
    elif a.get("ended_at"):   # bitmiş doğan kayıt (ör. elektrik kesintisi — cihaz açılınca saptanır)
        ended = a["ended_at"].astimezone()
        lasted = _ago(started, ended).removesuffix(" önce").replace("az", "1 dk'dan kısa")
        lines.append(f"Oldu: {started:%d.%m.%Y %H:%M} ({_ago(started, now)}); {ended:%H:%M}'de bitti ({lasted})")
    else:
        lines.append(f"Başladı: {started:%d.%m.%Y %H:%M} ({_ago(started, now)}), hâlâ sürüyor")
    measure = _measure(a)
    if measure:
        lines.append(f"Ölçüm / ayrıntı: {measure}")
    if what:
        lines.append(f"Ne demek: {what}")
    if advice:
        lines.append(f"Öneri: {advice}")
    lines.append("Bakılacak yer: Ankamon ▸ Varlıklar (MAC sütununda süzün)" if kind == "net_new_device"
                 else "Bakılacak yer: Ankamon ▸ Sistem ▸ Yedekler" if kind in SERVER_KINDS
                 else f"Bakılacak yer: {_WHERE} (süzgeç: {short_name(a)})")
    lines.append(f"Kural: {rule_name}")
    return f"{title_prefix}{label} — {short_name(a)}", "\n".join(lines)


def summary_message(rows: list[dict], labels: dict, title_prefix: str, rule_name: str, since: datetime.datetime,
                    now: datetime.datetime | None = None, style: str = "detailed") -> tuple[str, str]:
    """Özet bildirimi → (başlık, metin). rows: cihaz + tür başına sayı (device, ip, location, kind, n), çoktan aza."""
    now = (now or datetime.datetime.now(datetime.timezone.utc)).astimezone()
    total = sum(r["n"] for r in rows)
    devices = len({r["device"] for r in rows})
    if style == "simple":
        lines = [f"• {r['device']}: {labels.get(r['kind'], r['kind'])} × {r['n']}" for r in rows[:30]]
        if len(rows) > 30:
            lines.append(f"… ve {len(rows) - 30} satır daha")
        return f"{title_prefix}Anomali özeti: {total} kayıt, {devices} cihaz", "\n".join(lines)
    lines = [f"Dönem: {since.astimezone():%d.%m.%Y %H:%M} – {now:%d.%m.%Y %H:%M}",
             f"{devices} cihazda {total} anomali kaydı:"]
    for r in rows[:30]:
        where = f" [{r['location'].strip()}]" if str(r.get("location") or "").strip() else ""
        ip = f" ({r['ip']})" if r.get("ip") and str(r["ip"]) != r["device"] else ""
        lines.append(f"• {r['device']}{ip}{where}: {labels.get(r['kind'], r['kind'])} × {r['n']}")
    if len(rows) > 30:
        lines.append(f"… ve {len(rows) - 30} satır daha")
    lines.append(f"Bakılacak yer: {_WHERE}")
    lines.append(f"Kural: {rule_name}")
    return f"{title_prefix}Anomali özeti — {total} kayıt, {devices} cihaz", "\n".join(lines)
