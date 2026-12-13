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

"""Ekran izleme istemcisi paketlerinin Ankamon önbelleği (kullanıcı isteği 2026-12-10: «Windows ve Linux istemcileri için ekran
izleme için gerekli olan paket haftada 1 kontrol edilecek şekilde ankamon önbelleğinde tutulsun, kurulum aracı öncelikle bu
bellekten çekilerek kullanılsın yoksa internete bağlansın»).

Linux: x11vnc ve bağımlılıklarının (Depends + Pre-Depends kapanışı) düz apt deposu — Linux paket önbelleğinin düzeneği
(executor/linux_pkg_cache.py), ayrı kök ve ayrı paket kümesiyle:

    /data/screen-client-cache/apt/<ID>/<VERSION_CODENAME>/<ARCH>/{Packages, *.deb, ankamon-apt.json}, index.json

nginx /ankamon-screen-apt/ → /data/screen-client-cache/apt/ (düz HTTP'de de; kimlik doğrulamasız, özgür yazılım paketleri).
Hedefler Linux paket önbelleğininkiyle aynı (varsayılanlar + yönetilen Linux cihazlar + katılım yoklamaları); x11vnc Ubuntu'da
universe bileşenindedir. Linux paket önbelleğinde (/data/apt-cache) aynı özetli .deb varsa indirilmez, sabit bağla alınır.
x11vnc'si üst kaynakta olmayan dağıtım hata değil, «üst kaynakta yok» sayılır (o cihazlar internetten kurar).

Cihazda: hazır işlem vnc-install (actions/vnc-install/run.sh) önce bu depodan kurar, depo yoksa ya da kurulum olmazsa
cihazın kendi depolarından (internet). Depo listesi ve her deponun Packages özeti işleme uzaktan yönetim bağlantısıyla
(güvenilir kanal) ortam değişkeni olarak gider (action.json "server_env": ["screen_client_cache"] → action_env); paketler
düz HTTP ile iner, Packages bu özetle, her .deb Packages'taki SHA-256 ile (apt) doğrulanır.

Windows ve diğerleri: eklentiler bu göreve kendi parçalarını katar (ext/<ad>/worker/job_types.py SERVER_JOB_PARTS =
{"screen_client_cache_update": fn(conn, job, say) → özet}; ör. Windows eklentisi UltraVNC kurulum paketlerini günceller).
Çekirdek eklentiyi adıyla bilmez; parçaları runner çağırır (runner/__main__.py).

Zamanlama: Sistem ▸ Zamanlanmış görevler ▸ «Ekran istemcisi paketlerini güncelle», varsayılan olarak haftada bir (göç 098;
kurulumdan/güncellemeden sonra bir kez hemen). Yalnız sistem sahibi (ankamon) görür — backend Core\\ExternalToolUpdates.
Elle sınama (veritabanı gerekmez):

    PYTHONPATH=worker python3 -m ankamon.executor.linux_pkg_cache --out /tmp/ekran-apt --roots x11vnc \\
        --components universe --absent-ok --target debian/bookworm/amd64
"""

from __future__ import annotations

import hashlib
import json
import os
import re

from . import linux_pkg_cache as lpc
from . import linux_pkg_cache_targets as lpt

DATA_DIR = "/data/screen-client-cache"
APT_DIR = os.path.join(DATA_DIR, "apt")
URL_PATH = "/ankamon-screen-apt"
ROOTS = ("x11vnc",)
COMPONENTS = ("universe",)
_KEY_RE = re.compile(r"[a-z0-9][a-z0-9._-]{0,39}/[a-z0-9][a-z0-9._-]{0,39}/(amd64|arm64|armhf|i386)")


def update_linux(conn, say) -> str:
    """Linux deposunu günceller (alt süreçte, linux_pkg_cache.run_cli). Döner: özet; hata RuntimeError."""
    targets = lpt.wanted_targets(conn)
    for t in targets[len(lpt.DEFAULT_TARGETS):]:
        say("info", f"Yönetilen cihazlardan / katılım yoklamalarından: {'/'.join(t)}")
    args = ["--out", APT_DIR, "--roots", ",".join(ROOTS), "--components", ",".join(COMPONENTS), "--absent-ok",
            "--pool-from", lpc.DATA_DIR]
    for t in targets:
        args += ["--target", "/".join(t)]
    return lpc.run_cli(args, say)


def repos(apt_dir: str | None = None) -> dict[str, str]:
    """Önbellekte yayımdaki Linux depoları: "<ID>/<kod adı>/<mimari>" → Packages dosyasının SHA-256'sı. apt_dir: depo kökü
    (varsayılan ekran istemcisi önbelleği; executor/smart_cache.py kendi kökünü verir)."""
    apt_dir = apt_dir or APT_DIR
    try:
        with open(os.path.join(apt_dir, lpc.INDEX_NAME), encoding="utf-8") as f:
            index = json.load(f)
    except (OSError, ValueError):
        return {}
    out: dict[str, str] = {}
    for repo in (index.get("repos") or []) if isinstance(index, dict) else []:
        key = f"{repo.get('id')}/{repo.get('codename')}/{repo.get('arch')}"
        if not _KEY_RE.fullmatch(key):
            continue
        h = hashlib.sha256()
        try:
            with open(os.path.join(apt_dir, key, "Packages"), "rb") as f:
                for chunk in iter(lambda: f.read(1 << 16), b""):
                    h.update(chunk)
        except OSError:
            continue
        out[key] = h.hexdigest()
    return out


def action_env(family: str) -> dict[str, str]:
    """vnc-install'ın Linux betiğine giden ortam: ANKAMON_EKRAN_DEPOLARI "<ID>/<kod adı>/<mimari>=<Packages sha256> …" ve
    ANKAMON_EKRAN_PORT (nginx'in düz HTTP portu; adres cihazın SSH_CONNECTION'ındaki Ankamon adresi). Önbellek boşsa ya da
    aile Linux değilse boş: betik doğrudan internetteki depolara gider."""
    if family != "linux":
        return {}
    found = repos()
    if not found:
        return {}
    port = str(os.environ.get("HTTP_PORT") or "80").strip()
    return {"ANKAMON_EKRAN_DEPOLARI": " ".join(f"{k}={v}" for k, v in sorted(found.items())),
            "ANKAMON_EKRAN_PORT": port if port.isdigit() else "80", "ANKAMON_EKRAN_YOL": URL_PATH}
