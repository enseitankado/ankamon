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

"""Varlık grubu kapsamı — worker köprüleri için (kullanıcı isteği 2026-11-27, backend yetki denetiminin sağlamlaştırılması).

nginx auth_request yalnız oturumu ve yetki atomunu denetleyebilir; cihaz kimliğini istek GÖVDESİNDE taşıyan köprüler
(ör. /files-api/ — worker/ankamon/files) varlık grubu kapsamını kendileri uygulamalıdır. Kim olduğu nginx'in oturumdan
doldurduğu X-Auth-User başlığıdır. Kural backend Core\\AssetGroupScope::apply ile AYNIDIR (worker süper kullanıcı
bağlantısıyla çalıştığından RLS burada işlemez): kısıtlı kullanıcı (users.asset_scope = 'groups') yalnız yetki verilmiş
grupların üyesi olan varlıklara bağlı cihazlara (MAC/kablosuz MAC/IP eşleşmesi) o düzeyde erişir.
"""

from __future__ import annotations

# Core\AssetGroupScope düzeyleriyle aynı.
READ, MANAGE, MODIFY = 1, 2, 3

_ALLOWED_SQL = """
WITH g AS (SELECT group_id, level FROM user_asset_group_grants WHERE user_id = %(uid)s),
     n AS (SELECT m.device_id AS id, max(g.level) AS lvl
           FROM net_device_group_members m JOIN g USING (group_id) GROUP BY m.device_id),
     nd AS (SELECT x.id, n.lvl FROM net_devices x JOIN n USING (id))
SELECT b.id
FROM devices b JOIN nd ON nd.id IN (SELECT y.id FROM net_devices y
                                    WHERE y.mac IN (b.mac, b.wifi_mac) OR (y.ip IS NOT NULL AND y.ip = b.ip))
WHERE b.id = ANY(%(ids)s)
GROUP BY b.id
HAVING max(nd.lvl) >= %(level)s
"""


def scope_denied_device_ids(conn, username: str, device_ids: list[int], level: int = MANAGE) -> list[int]:
    """Kullanıcının bu düzeyde erişemediği cihaz kimlikleri (boş liste = hepsine erişir).

    Kullanıcı bulunamazsa ya da hesabı kapalıysa hepsi reddedilir (X-Auth-User boş gelmemeli)."""
    ids = [int(i) for i in device_ids]
    if not ids:
        return []
    user = conn.execute(
        "SELECT id, is_admin, asset_scope FROM users WHERE username = %s AND is_active", (username or "",),
    ).fetchone()
    if user is None:
        return ids
    if user["is_admin"] or (user["asset_scope"] or "all") != "groups":
        return []
    allowed = {r["id"] for r in conn.execute(_ALLOWED_SQL, {"uid": user["id"], "ids": ids, "level": level}).fetchall()}
    return [i for i in ids if i not in allowed]
