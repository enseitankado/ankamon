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

"""«İstemci kur & güncelle» — eski birleşik iş «auto_client_enroll» (kullanıcı isteği 2026-12-21, 2026-12-22). Kullanıcı isteği
2026-12-25 ile kur ve güncelle ayrı hazır komutlardır (client_install, client_update — executor/client_lifecycle.py; aileye özel
kod client_linux.py ve Windows eklentisinin client_windows.py'si). Bu tür yalnız iki yerde kalır, kendi kodu yoktur:
  - onaylı cihazları otomatik istemci yapma görevi (tasks/auto_client_enroll.py; update=False): yönetilmeyen cihaza «İstemci kur»;
  - eski zamanlanmış görevler (update=True): yönetilmeyen cihaza «İstemci kur», yönetilebilene «İstemci güncelle».
Arayüzün seçicilerinde artık görünmez.
"""

from __future__ import annotations

from . import client_lifecycle as cl


def work(conn, target: dict, update: bool = False, params: dict | None = None, say=None) -> dict:
    t = cl.load(conn, target["device_id"], target.get("name") or "", params, say)
    if t is None or not t.ip:
        return {"status": "skipped", "rc": None, "output": "Atlandı: cihazın IP adresi bilinmiyor."}
    if t.keyed:
        if update:
            return cl.update(conn, target, params, say)
        return {"status": "ok", "rc": 0, "output": "Cihaz zaten yönetilebilir (anahtarlı)."}
    return cl.install(conn, target, params, say)
