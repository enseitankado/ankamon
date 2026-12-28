# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later
"""İstemci devralma (kullanıcı kararı 2026-12-27): bir istemciyi tek Ankamon yönetir.

Katılım betiği bilgisayarda başka bir Ankamon'un anahtarını görürse bildirir (yoklama olgusu «baska»); istek onaylanınca
device_ssh_trust.takeover_due işaretlenir (Api\\SshTrustApi::approveRow). Bu modül Ankamon'un KENDİ anahtarıyla cihaza girip önceki
Ankamon'un izlerini siler: anahtarı, yerel sertifikası, log hedefi. Betik silmez: yeni anahtarla girilebildiği görülmeden eskisi
silinseydi yarım kalan kurulum istemciyi sahipsiz bırakırdı. Kullanıcının kendi anahtarlarına ve önceden kurulu yönetim servisine
dokunulmaz; «önceden vardı» kaydı (onceden.txt, ankamon-ssh-onceden) devralmada olduğu gibi kalır.

Aynı yoklama istemci kaldırılırken de yapılır (client_unenroll): cihazı başka bir Ankamon da yönetiyorsa ortak parçalar bırakılır.
Betikler: platforms/client-takeover/.
"""

from __future__ import annotations

import logging
import os
import re
import urllib.request

from .. import activity, platforms, ssh_trust
from ..runner import stream
from . import ansible_gate

log = logging.getLogger(__name__)
_LABEL = re.compile(r"^ankamon(?::([A-Za-z0-9._-]+):[0-9a-f]{8})?$")
UNNAMED = "başka bir Ankamon"   # Core\AnkamonKeyLabel::names ile aynı


def names(labels: list[str]) -> list[str]:
    """Anahtar açıklamaları → gösterilecek adlar (sırası korunur, yinelenmez)."""
    out: dict[str, None] = {}
    for label in labels:
        m = _LABEL.match(label.strip())
        if m:
            out[m.group(1) or UNNAMED] = None
    return list(out)


def _script(name: str) -> str:
    from . import client_unenroll
    path = os.path.join(os.path.dirname(client_unenroll.items_dir()), "client-takeover", name)
    with open(path, encoding="utf-8") as f:
        body = f.read()
    return client_unenroll._strip_powershell_comments(body) if name.endswith(".ps1") else body


def _run(device: dict, family: str, name: str, env: dict, gate_env: dict | None = None) -> dict:
    """Betiği Ankamon'un anahtarıyla çalıştırır (parola gönderilmez). gate_env: bağlantı kapısının ek değişkenleri."""
    shell = platforms.shell(family) or "bash"
    remote, feed = stream.remote_command(_script(name), env, shell)
    return ansible_gate.run_one(device, env["ANKAMON_USER"], ssh_trust.NO_PASSWORD, command=remote, stdin=feed, timeout=60,
                                connect_timeout=8, extra_env=gate_env or {})


def parse(text: str) -> dict:
    """Betik çıktısı → {"done", "others": [açıklama], "removed": n, "log": (hedef, adres) | None, "locks": [ad]}."""
    out = {"done": False, "others": [], "removed": 0, "log": None, "locks": []}
    for line in (text or "").splitlines():
        key, _, value = line.strip().partition("=")
        if key == "BASKA":
            out["others"].append(value)
        elif key == "SILINDI" and value.isdigit():
            out["removed"] = int(value)
        elif key == "LOG":
            host, _, addr = value.partition("|")
            out["log"] = (host, addr)
        elif key == "KILIT":
            out["locks"].append(value)
        elif key == "BITTI":
            out["done"] = True
    return out


def probe(device: dict, family: str, env: dict, gate_env: dict | None = None) -> dict:
    """Cihazı başka bir Ankamon da yönetiyor mu (değişiklik yapılmaz). done False: okunamadı (status: unreachable → ulaşılamadı)."""
    res = _run(device, family, "devral.ps1" if family == "windows" else "devral.sh", {**env, "ANKAMON_KIP": "yokla"}, gate_env)
    found = parse(res.get("stdout") or "")
    return {**found, "done": res["rc"] == 0 and found["done"], "status": res["status"]}


def serves_ankamon(addr: str) -> bool:
    """Adresteki sunucu bir Ankamon mu: herkese açık yerel sertifikasını veriyor mu."""
    if not re.fullmatch(r"[0-9.]+", addr or ""):
        return False
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(f"http://{addr}/ankamon-ca.crt", timeout=5) as r:
            return b"BEGIN CERTIFICATE" in r.read(8192)
    except (OSError, ValueError):
        return False


def _log_target(device: dict, target: tuple[str, str], others: list[str], env: dict) -> str:
    """Linux: log hedefi önceki Ankamon'sa bu Ankamon'a çevrilir. Döner: kullanıcıya söylenecek cümle ('' = yapılacak iş yok)."""
    host, addr = target[0].lower(), target[1]
    ours = {env.get("ANKAMON_IP") or "", *(env.get("ANKAMON_NAMES") or "").split()}
    if host in ours or addr and addr == env.get("ANKAMON_IP"):
        return ""
    if host.removesuffix(".local") not in {n.lower() for n in names(others)} and not serves_ankamon(addr or host):
        return f"Log hedefi ({host}) bir Ankamon olarak tanınmadı; değiştirilmedi."
    res = _run(device, "linux", "log-hedefi.sh", {**env, "ANKAMON_ESKI_HEDEF": target[0]})
    if res["rc"] == 0:
        return "Loglar artık bu Ankamon'a gönderiliyor."
    return "Log hedefi değiştirilemedi; «Log sunucusunu ayarla» hazır komutunu çalıştırın."


def take_over(conn, r: dict) -> bool:
    """r: device_id, ip, name, family, takeover_from. Başarıda işaret kalkar; giriş tutmazsa hiçbir şey silinmez ve sonra yinelenir."""
    from .client_unenroll import common_env
    family = r["family"] or "linux"
    device = {"id": r["device_id"], "ip": r["ip"]}
    env = common_env(r["ip"], ssh_trust.admin_access(conn, None)[0])
    res = _run(device, family, "devral.ps1" if family == "windows" else "devral.sh", {**env, "ANKAMON_KIP": "devral"})
    found = parse(res.get("stdout") or "")
    if res["rc"] != 0 or not found["done"]:
        log.warning("istemci devralınamadı (%s): %s", r["ip"], (res.get("stderr") or res.get("output") or "")[:200])
        return False
    others = found["others"] or [x for x in (r["takeover_from"] or "").split(",") if x]
    text = ""
    if family != "windows" and found["log"]:
        text = _log_target(device, found["log"], others, env)
    conn.execute("UPDATE device_ssh_trust SET takeover_due = false, taken_over_at = CASE WHEN %s THEN now() ELSE taken_over_at END "
                 "WHERE device_id = %s", (bool(others), r["device_id"]))
    if others:
        parts = [f"İstemci devralındı: {r['name']} — önceki yönetici: {', '.join(names(others))}; erişimi kaldırıldı.", text]
        if found["locks"]:
            parts.append("Önceden kalan kilitler: " + ", ".join(found["locks"]) + ".")
        activity.record(conn, " ".join(p for p in parts if p))
    return True
