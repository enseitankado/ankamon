<!--
SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
SPDX-License-Identifier: AGPL-3.0-or-later
-->

# Uzaktan işlem kataloğu

Her alt dizin, cihazlarda SSH (root) ile çalıştırılabilen bir hazır işlemdir:

- `action.json` — arayüzde görünen tanım: `title`, `description`, `category`, gereken `feature`
  (`actions` ya da `power`), `confirm` (onay istensin mi), `timeout` (saniye) ve `params`.
- `run.sh` — cihazda `bash -s` ile çalışır. `params` içindeki her `key`, betiğe aynı adla ortam
  değişkeni olarak gelir. Çıkış kodu 0 başarı sayılır; çıktı görev sonucunda gösterilir.

Yeni işlem eklemek için yeni bir dizin açmak yeterlidir; API ve worker kataloğu bu dizinden okur
(imaj yeniden derlenmelidir: `docker compose up -d --build api worker`).

`hidden: true`: işlem "Komut çalıştır" listesinde görünmez (kendi sayfasından başlatılır, ör. ahenk-check →
Bakım ▸ Ahenk); görev olarak yine çalıştırılabilir.

`os_match` (büyük/küçük harf duyarsız düzenli ifade, ör. `"etap"`) + isteğe bağlı `os_label` (ör. `"Pardus ETAP"`): işlem
yalnız işletim sistemi adı (Bilgi kartı ▸ İşletim sistemi) eşleşen cihazlar içindir — Komut çalıştır listesinde ve sabit
komut menüsünde hedeflerden biri eşleşmedikçe görünmez; worker adı bilinen, eşleşmeyen cihazı "Atlandı" yazıp çalıştırmaz
(adı henüz bilinmeyen cihazda betik kendisi denetler).

`os_notes` (ör. `[{"os_match": "etap", "text": "Pardus ETAP'ta etapadmin de silinmez."}]`): işletim sistemine özgü ek
açıklama — yalnız hedeflerden birinin işletim sistemi adı eşleşirse açıklamanın sonuna eklenir; başka dağıtımda
görünmez (`description` o dağıtıma özgü ayrıntı içermemeli).

Parametre türleri: `text`, `number`, `select` (`options: [{value, label}]`), `password` (gizli: maskeli
alan; API yanıtlarına ve denetim kaydına `***` yazılır, değer görev bitince jobs.params'tan silinir).
İsteğe bağlı `pattern` (düzenli ifade) + `pattern_error`: değer cihaza gitmeden sunucuda denetlenir.
İsteğe bağlı `default_from`: varsayılan değer sunucudan doldurulur (formda hazır gelir; bulunamazsa `default` kalır —
bkz. `backend/src/Core/Actions.php` serverDefault): `ankamon_mdns_name` → Ankamon'un adı `<ad>.local`,
`ankamon_syslog_port` → Ankamon'un log alma portu (`.env` SYSLOG_PORT, varsayılan 514). Ör. syslog-target.

`tools` (ör. `["ahenk-debug"]`): işlemden önce cihaza taşınacak dış araçlar (eklentinin `worker/tools.json`'u
tanımlar) — sunucuda `/data/tools/<ad>/` altında tutulur, günün ilk kullanımında GitHub'da yeni sürüm denetlenir,
cihaza yalnız değişmişse SFTP ile kopyalanır (bkz. `worker/ankamon/executor/tools.py`; cihazda tanımdaki
`remote_dir` altında, ör. `/opt/<araç>/`).
