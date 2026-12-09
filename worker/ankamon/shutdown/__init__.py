# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Kontrollü kapatma yürütücüsü (Sistem ▸ Kapat — kullanıcı isteği 2026-12-09).

Ankamon'u bakım için kapatırken veri ve kullanıcı kaybı olmasın diye adımları sırayla işletir: açık oturumlara geri sayımlı
uyarı, süre sonunda oturumları kapatma, zamanlanmış işleri durdurma, Ankamon'un koyduğu ekran/giriş kilitlerini açma, süren
görevleri bekleme, yedekler, servisleri sırayla durdurma, veritabanını temiz kapatma (pg_controldata ile doğrulanır), sync ve
en sonda host'taki ankamon-hostctl yardımcısıyla bilgisayarı kapatma.

Neden ayrı bir root süreç (supervisord programı "shutdown-ops"): PHP (nobody) servisleri durdurduğunda kendisi de durur ve
kapanışın sonunu göremezdi; bu süreç PHP, veritabanı ve öteki servisler durduktan sonra da yaşar, durumu nginx'in doğrudan
(PHP'siz) verdiği dosyaya yazar.

Dosyalar:
- İstek dizini REQ_DIR (nobody yazar — backend Core\\Shutdown): start.json (başlat), cancel (vazgeç).
- Durum dizini STATE_DIR (root yazar): status.json (tam; root:nobody 640 — PHP okur: /api/system/shutdown, /system/stats
  duyurusu, giriş/görev engeli) ve public.json (kişisel veri yok; 644 — nginx /shutdown-status olarak oturumsuz verir:
  kapatan yöneticinin ilerleme penceresi PHP durduktan sonra buradan izler).
- Durum açılış kimliğiyle (boot_id) damgalanır; konteyner açılışında silinir (entrypoint). Eski açılışın durumu okunmaz.
"""

REQ_DIR = "/run/ankamon/shutdown-req"
STATE_DIR = "/run/ankamon/shutdown"
STATUS_FILE = STATE_DIR + "/status.json"
PUBLIC_FILE = STATE_DIR + "/public.json"
BOOT_ID_FILE = "/proc/sys/kernel/random/boot_id"

# Sürmekte olan (kapatmanın engel sayıldığı) evreler; failed/cancelled bitmiş sayılır (giriş ve görevler yeniden açık).
ACTIVE_PHASES = ("countdown", "running", "stopping", "poweroff", "done")


def boot_id() -> str:
    try:
        with open(BOOT_ID_FILE, encoding="ascii") as f:
            return f.read().strip()
    except OSError:
        return ""
