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

"""Cihaza SSH (sshpass süzgeci üzerinden: onay, sabit kimlik ve anahtar orada uygulanır)."""

from __future__ import annotations

import os
import shlex
import subprocess

from .. import platforms

SSH_OPTS = [
    "-T", "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null", "-o", "LogLevel=ERROR",
    "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4",
    "-o", "PubkeyAuthentication=no", "-o", "PreferredAuthentications=password,keyboard-interactive",
]


class Unreachable(Exception):
    """Cihaza ulaşılamadı (kapalı, ağ yok, SSH reddetti)."""


class RemoteError(Exception):
    """Cihazdaki adım başarısız (Türkçe, kullanıcıya gösterilir)."""


def command(access: tuple[str, str], ip: str, remote: str) -> tuple[list[str], dict]:
    user, password = access
    return (["sshpass", "-e", "ssh", *SSH_OPTS, f"{user}@{ip}", remote],
            {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "SSHPASS": password})


def popen(access, ip: str, script: str, *args: str) -> subprocess.Popen:
    remote = "sh -c " + shlex.quote(script) + " sh " + " ".join(shlex.quote(a) for a in args)
    cmd, env = command(access, ip, remote)
    return subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env)


def run(access, ip: str, script: str, *args: str, stdin: bytes | None = None, stdin_file=None, timeout: float = 60) -> bytes:
    """Betik cihazda `sh -c` ile; yollar konumsal argüman. Başarısızlıkta RemoteError/Unreachable."""
    remote = "sh -c " + shlex.quote(script) + " sh " + " ".join(shlex.quote(a) for a in args)
    return _exec(access, ip, remote, stdin, stdin_file, timeout)


def powershell(access, ip: str, script: str, timeout: float = 60) -> bytes:
    body = "$ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8\n" + script
    return _exec(access, ip, platforms.powershell_command(body), None, None, timeout)


def powershell_stdin(access, ip: str, script: str, timeout: float = 60) -> bytes:
    """Uzun betik: komut satırı sınırına takılmasın diye stdin'den okunup çalıştırılır."""
    boot = "$ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; " \
           "$s=[IO.StreamReader]::new([Console]::OpenStandardInput(),[Text.Encoding]::UTF8).ReadToEnd(); Invoke-Expression $s"
    return _exec(access, ip, platforms.powershell_command(boot), script.encode("utf-8"), None, timeout)


def _exec(access, ip, remote, stdin, stdin_file, timeout) -> bytes:
    cmd, env = command(access, ip, remote)
    kw = {"stdin": stdin_file} if stdin_file is not None else ({"input": stdin} if stdin is not None else {"stdin": subprocess.DEVNULL})
    try:
        p = subprocess.run(cmd, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout, **kw)
    except subprocess.TimeoutExpired:
        raise Unreachable("cihaz zamanında yanıt vermedi")
    if p.returncode == 0:
        return p.stdout
    err = [x for x in p.stderr.decode("utf-8", "replace").strip().splitlines() if x.strip()]
    if p.returncode in (5, 255):
        raise Unreachable("SSH parolası reddedildi" if p.returncode == 5 else (err[-1][:200] if err else "cihaza ulaşılamadı"))
    raise RemoteError(err[-1][:300] if err else f"çıkış kodu {p.returncode}")
