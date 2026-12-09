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

"""Aynı kabuk betiğini birden çok cihazda paralel çalıştırır — SSH güveni süzgecinden geçerek (kullanıcı isteği 2026-12-09).

Eskiden bu iş Ansible'la yapılıyordu (executor/ansible.py, ad-hoc ``script`` modülü + ``--tree``). ansible-core 2.19+ parolayı
varsayılan olarak SSH_ASKPASS ile verir ve ``ssh``'i doğrudan çalıştırır. Bu yüzden ``sshpass`` süzgeci
(docker/rootfs/ankamon-sshpass.sh) devreye girmiyordu: sunucu adının hosts kaydı (tasks/server_name_hosts), oturum kapanışı
sınıflandırması (tasks/session_end) ve kimlik okuma (tasks/device_identity) ortak parolayı onaysız cihaza da,
StrictHostKeyChecking=no ile kimlik denetimsiz gönderiyordu. Ankamon'un anahtarıyla yönetilen ve cihaza özel parolası olan
cihazlarda da «Permission denied» alıyordu. Canlıda görülen: onaylanmamış bir akıllı tahtaya kaydı açıldıktan 1,5 dk sonra
genel parolayla girilmişti.

Artık her cihaza ``sshpass -e ssh … bash -c <betik>`` ile, görev yürütücüsünün (runner/stream.py) kullandığı yoldan
bağlanılır. Süzgeç onaysız cihaza bağlanmaz (çıkış 255), kimliği sabitler, anahtarlı cihazda anahtarı, cihaza özel
parolayı/kullanıcıyı ve Windows cihaz yönetici hesabını uygular. Bağlantılar SSH etkinlik kaydına da düşer.

Döner: device_id → {"status": ok|failed|unreachable, "rc": int|None, "output": str} (eski Ansible sarmalayıcısıyla aynı).
"""
from __future__ import annotations

import os
import shlex
import subprocess
from concurrent.futures import ThreadPoolExecutor, as_completed

# Aynı anda en çok bu kadar cihaz (Ansible'daki -f 20 ile aynı).
PARALLEL = 20
_MAX_OUTPUT = 8000
# runner/stream.py ile aynı; süzgeç kendi -o seçeneklerini (kimlik sabitleme, anahtar) bunların ÖNÜNE ekler, onlar geçerli olur.
_SSH_OPTS = [
    "-T",
    "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null", "-o", "LogLevel=ERROR",
    "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4",
    "-o", "PubkeyAuthentication=no", "-o", "PreferredAuthentications=password,keyboard-interactive",
]
# ssh bağlantı hatası 255 (süzgecin reddi de 255); sshpass 5 = parola reddedildi, 6 = bilinmeyen ana makine anahtarı.
_UNREACHABLE_RC = (255, 5, 6)


def remote_command(body: str, env: dict | None) -> str:
    """Cihazda çalışacak komut: ortam değişkenleri export edilir, ardından betik (bash)."""
    lines = [f"export {key}={shlex.quote(str(value))}" for key, value in (env or {}).items()]
    return "bash -c " + shlex.quote("\n".join(lines + [body]) + "\n")


def _clean(text: str) -> str:
    return "\n".join(line for line in text.splitlines()
                     if line.strip() and "Shared connection" not in line and "Permanently added" not in line).strip()


def run_one(host: dict, user: str, password: str, remote: str, timeout: int) -> dict:
    if not host.get("ip"):
        return {"status": "unreachable", "rc": None, "output": "Cihazın IP adresi yok."}
    cmd = ["sshpass", "-e", "ssh", *_SSH_OPTS, f"{user}@{host['ip']}", remote]
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "SSHPASS": password}
    try:
        proc = subprocess.run(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env,
                              timeout=timeout)
    except subprocess.TimeoutExpired:
        return {"status": "failed", "rc": None, "output": "İşlem zaman aşımına uğradı."}
    stdout = proc.stdout.decode("utf-8", "replace").strip()
    stderr = _clean(proc.stderr.decode("utf-8", "replace"))
    if proc.returncode in _UNREACHABLE_RC:
        return {"status": "unreachable", "rc": proc.returncode,
                "output": (stderr or stdout or "Cihaza bağlanılamadı.")[:_MAX_OUTPUT]}
    output = (stdout + ("\n" + stderr if stderr else "")).strip()
    return {"status": "ok" if proc.returncode == 0 else "failed", "rc": proc.returncode, "output": output[:_MAX_OUTPUT]}


def run(hosts: list[dict], user: str, password: str, *, body: str,
        env: dict | None = None, timeout: int = 120, on_result=None) -> dict[int, dict]:
    """``body`` kabuk betiğini her cihazda çalıştırır (cihaz başına ``timeout`` sn). ``on_result(device_id, result)``
    her cihaz biter bitmez çağıranın iş parçacığında çağrılır (çağıran o anda veritabanına yazabilir)."""
    results: dict[int, dict] = {}
    if not hosts:
        return results
    remote = remote_command(body, env)
    with ThreadPoolExecutor(max_workers=min(PARALLEL, len(hosts))) as pool:
        futures = {pool.submit(run_one, host, user, password, remote, timeout): host["id"] for host in hosts}
        for future in as_completed(futures):
            device_id = futures[future]
            try:
                result = future.result()
            except Exception as exc:  # noqa: BLE001 — bir cihazın hatası ötekileri düşürmesin
                result = {"status": "failed", "rc": None, "output": f"Çalıştırılamadı: {exc}"[:_MAX_OUTPUT]}
            results[device_id] = result
            if on_result:
                on_result(device_id, result)
    return results
