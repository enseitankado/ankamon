# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Dışarıya HTTPS bağlantılarının TLS bağlamı: sistem köklerine EK olarak MEB kök sertifikası (kullanıcı isteği 2026-12-10).

MEB filtresi HTTPS'i kendi sertifikasıyla keser (hedef okullar da aynı filtrenin arkasında); filtrenin araya girerken ürettiği
sunucu sertifikalarında «Authority Key Identifier» uzantısı yok. Python 3.13'ten beri create_default_context() VERIFY_X509_STRICT
bayrağını açar ve bu sertifikaları «Missing Authority Key Identifier» ile reddeder (imaj Python 3.14'e geçince ekran istemcisi
önbelleğinin HTTPS depoları ve UltraVNC sürüm denetimi düştü). MEB kökü yüklendiğinde yalnız bu ek katılık kaldırılır; zincir
doğrulaması (güvenilir köke bağlanma, ad ve süre denetimi) aynen sürer. Kök dosyası yoksa bağlam dokunulmadan kalır.
"""

from __future__ import annotations

import os
import ssl

MEB_CA = "/opt/ankamon/certs/meb-ca.crt"


def context(ca_file: str = MEB_CA) -> ssl.SSLContext:
    ctx = ssl.create_default_context()
    if os.path.exists(ca_file):
        ctx.load_verify_locations(ca_file)
        ctx.verify_flags &= ~ssl.VERIFY_X509_STRICT
    return ctx
