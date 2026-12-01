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

"""Antivirüs taramaları (Sağlık ▸ Antivirüs; kullanıcı isteği 2026-12-01, göç 074).

Karma model:
  - merkezi (central): dosyalar SSH ile Ankamon'a akar, Ankamon'daki ClamAV tarar. Küçük dizin ve belleği az cihaz.
  - yerel (local): motor ve imzalar cihaza dağıtılır, tarama cihazda korumalı systemd birimlerinde sürer; Ankamon kapansa
    da sürer, Ankamon durumunu izler. Tam tarama.
  - defender: Windows cihazda Microsoft Defender (özel tarama, düzeltme kapalı: yalnız bildir).

Süreç (services/antivirus.sh → python3 -m ankamon.antivirus) kuyruğu (av_scans) yürütür. Özet havuzuna (av_pool) yalnız
Ankamon'un kendi özetlediği ve taradığı SİSTEM dosyaları girer; kullanıcı alanının özetleri girmez.
"""

# Kaynak kademeleri: kimlik → (ad, CPU payı [çekirdek], iş parçacığı, CPUWeight, IOWeight). Bellek kademeyle azalmaz:
# motor imzalarla yaklaşık 1–1,2 GB tutar, katı sınır taramayı öldürürdü (bkz. MIN_FREE_MB).
LEVELS = {
    1: ("Çok düşük", 0.25, 1, 10, 10),
    2: ("Düşük", 0.5, 1, 20, 20),
    3: ("Orta", 1.0, 1, 50, 50),
    4: ("Yüksek", 2.0, 2, 100, 100),
    5: ("Çok yüksek", 4.0, 4, 100, 100),
}
# Ders saatinde ya da cihazda oturum açıkken kullanılan en yüksek kademe (kullanıcının seçiminden bağımsız).
BUSY_LEVEL = 1

ACTIVE = ("queued", "running", "paused", "device_off")

# settings.antivirus varsayılanları — backend Api\AntivirusApi::DEFAULTS ile AYNI.
DEFAULTS = {
    "max_parallel": 3,            # aynı anda çalışan cihaz sınırı
    "central_max_mb": 300,        # dizin bundan büyükse yerel
    "central_max_files": 4000,
    "min_free_mb": 1600,          # yerel tarama için cihazda gereken boş bellek
    "clean_days": 7,              # eski imzayla verilmiş "zararlı bulunmadı" kararının geçerliliği
    "retention_days": 180,        # tarama kayıtları ve dosya yolları
    "sig_warn_days": 3,           # imza bu kadar eskiyse uyar
    "scan_windows_parts": True,   # bağlı Windows bölümleri taransın
    "reference_device_id": None,  # havuzu besleyen referans cihaz (boş: referans taraması kendiliğinden çalışmaz)
    "reference_mb_per_day": 2000,
}


def settings(conn) -> dict:
    row = conn.execute("SELECT value FROM settings WHERE key = 'antivirus'").fetchone()
    value = row["value"] if row and isinstance(row["value"], dict) else {}
    return {**DEFAULTS, **{k: v for k, v in value.items() if k in DEFAULTS}}
