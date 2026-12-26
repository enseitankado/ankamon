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

"""Görev yöneticisi: ws://127.0.0.1:8890/screen/ws/taskmgr/<cihaz id> (nginx /screen/ws/taskmgr/, yetki "taskmgr").

Cihazlar/Ekranlar sağ menüsündeki "Görev yöneticisi" penceresi (frontend ui/taskmgr/) bu WebSocket'i açar.
Pencere açık kaldıkça cihaza TEK bir canlı SSH bağlantısı tutulur ve cihazda taskmgr_agent.py (yalnız standart
kitaplık; kurulum yok) çalışır: her `interval` sn bir ölçüm çerçevesi (süreçler, CPU/bellek/disk/ağ/GPU,
pencereler, oturumlar; Ağ sekmesi açıkken bağlantılar) basar, komutları (sonlandır, öncelik, hizmet, başlangıç,
bağlantıyı kapat…) stdin'den alır. Pencere
kapanınca / sayfa yenilenince WebSocket kapanır → SSH süreci öldürülür → ajanın stdin'i kapanır, ajan çıkar.

Komutlar burada süzülür (izinli işlemler) ve değişiklik yapanlar audit_log'a yazılır (kim, hangi cihazda, ne).
Kapanış kodları: 4001 cihaz yok · 4002 SSH ile ulaşılamadı · 4003 SSH girişi reddedildi · 4004 cihazda python3 yok
· 4029 eşzamanlı görev yöneticisi sınırı · 4031 cihazın işletim sistemi ailesinde görev yöneticisi yok.
Windows cihazlarda ajan PowerShell'dir (eklenti: ext/windows/taskmgr/agent.ps1; aynı çerçeve/komut sözleşmesi). Betik komut
satırına sığmaz (cmd.exe 8191) ve girdi komutlar için gerekir: SSH komutu küçük bir önyükleyicidir, betik standart girdinin
başında (base64) gider — bkz. platforms.powershell_agent.
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import os

import tornado.websocket

from .. import asset_scope_access, db, platforms
from ..executor import memspd
from .remote import CLOSE_UNSUPPORTED

log = logging.getLogger("ankamon.screen.taskmgr")

# Eşzamanlı cihaz bağlantısı (bütün kullanıcılar): çoklu seçimle açılan TEK pencere seçili her cihaza bir
# bağlantı açar (ör. 30 cihaz = 30 SSH); sunucuda bağlantı başına bir ssh süreci (~birkaç MB).
MAX_SESSIONS = int(os.environ.get("TASKMGR_MAX_SESSIONS", "64"))
_AGENT = open(os.path.join(os.path.dirname(__file__), "taskmgr_agent.py"), encoding="utf-8").read()
_REMOTE = ("command -v python3 >/dev/null 2>&1 || { echo NO_PYTHON >&2; exit 44; }; "
           "exec python3 -u -c \"import base64,sys;exec(compile(base64.b64decode(sys.argv[1]),'ankamon-taskmgr','exec'))\" "
           + base64.b64encode(_AGENT.encode()).decode())

# Okuma/görünüm komutları (audit'e yazılmaz) ve değişiklik yapan komutlar (audit'e yazılır).
_READ_OPS = {"interval", "want", "props", "getaffinity"}
_WRITE_OPS = {"kill", "killtree", "renice", "affinity", "efficiency", "svc", "startup", "logout", "lock", "run",
              "netclose"}
# Görev yöneticisi yetkisinin ötesine geçen işlemler kendi yetkisini de ister (yetki denetimi 2026-12-24): «Yeni görev çalıştır»
# serbest komuttur (yönetici hesabıyla da) → Komut çalıştır'ın yetkisi; oturum kapatma/kilitleme → sağ menüdekinin yetkisi.
_OP_FEATURES = {"run": "shell", "logout": "devices.login", "lock": "devices.login"}
_ACTION_TITLE = {
    "kill": "Görevi sonlandır", "killtree": "İşlem ağacını sonlandır", "renice": "Öncelik ayarla",
    "affinity": "Benzeşim ayarla", "efficiency": "Verimlilik modu", "svc": "Hizmet", "startup": "Başlangıç uygulaması",
    "logout": "Oturumu kapat", "lock": "Oturumu kilitle", "run": "Yeni görev çalıştır",
    "netclose": "Bağlantıyı kapat",
}

_sessions = 0


def _audit(username: str, ip: str, device: dict, cmd: dict, res: dict) -> None:
    detail = {k: v for k, v in cmd.items() if k not in ("id", "op")}
    detail.update({"device_id": device["id"], "ok": bool(res.get("ok")), "msg": res.get("msg")})
    try:
        with db.connect() as conn:
            conn.execute(
                "INSERT INTO audit_log (user_id, username, action, target, detail, ip)"
                " VALUES ((SELECT id FROM users WHERE username = %s), %s, %s, %s, %s::jsonb, %s)",
                (username, username, "taskmgr." + cmd["op"], f"{device['name']}: {_ACTION_TITLE.get(cmd['op'], cmd['op'])}",
                 json.dumps(detail, ensure_ascii=False), ip),
            )
    except Exception:  # noqa: BLE001 — kayıt hatası işlemi bozmasın
        log.exception("görev yöneticisi audit kaydı yazılamadı")


def _decode_static(line: str) -> str:
    """Ajanın "static" çerçevesindeki ham SPD baytları → çözülmüş modüller (mem_spd)."""
    try:
        info = json.loads(line)
        info["mem_spd"] = memspd.modules(info.get("mem_spd") or [])
    except (ValueError, TypeError, AttributeError):
        return line
    return json.dumps(info, ensure_ascii=False, separators=(",", ":"))


class TaskMgrSocket(tornado.websocket.WebSocketHandler):
    proc: asyncio.subprocess.Process | None = None
    counted = False
    device: dict | None = None
    pending: dict

    def initialize(self, lookup, ssh_opts):
        self._lookup = lookup
        self._ssh_opts = ssh_opts
        self.pending = {}

    def get_compression_options(self):
        return {}  # permessage-deflate: çerçeveler (JSON, ~25 KB/sn) iyi sıkışır

    async def open(self, device_id: str):
        global _sessions
        if _sessions >= MAX_SESSIONS:
            self.close(4029, "limit")
            return
        _sessions += 1
        self.counted = True
        self.user = self.request.headers.get("X-Auth-User", "") or "?"
        self.client_ip = self.request.remote_ip
        found = await asyncio.to_thread(self._lookup, int(device_id))
        if found is None:
            self.close(4001, "device")
            return
        device, ssh_user, password = found
        self.device = {"id": int(device_id), "name": device["name"], "ip": device["ip"]}
        env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "SSHPASS": password}
        family = device.get("os_family") or "linux"
        remote, first_line = _REMOTE, None
        if family != "linux":
            why = platforms.unsupported_reason("taskmgr", family)
            agent = None if why else platforms.ext_taskmgr_agent(family, device.get("ext_off") or frozenset())
            if why or agent is None or platforms.shell(family) != "powershell":
                self.close(CLOSE_UNSUPPORTED, why or "unsupported " + platforms.label(family))
                return
            with open(agent, encoding="utf-8") as fh:
                remote, first_line = platforms.powershell_agent(fh.read())
        self.proc = await asyncio.create_subprocess_exec(
            "sshpass", "-e", "ssh", *self._ssh_opts, f"{ssh_user}@{device['ip']}", remote,
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
            env=env, limit=8 * 1024 * 1024,
        )
        if first_line is not None:
            self.proc.stdin.write(first_line)
        log.info("görev yöneticisi açıldı: %s → %s", self.user, device["name"])
        asyncio.ensure_future(self._pump())

    async def _pump(self):
        proc = self.proc
        try:
            while True:
                raw = await proc.stdout.readline()
                if not raw:
                    break
                line = raw.decode("utf-8", "replace").strip()
                if not line:
                    continue
                if '"t":"res"' in line[:40]:
                    try:
                        res = json.loads(line)
                    except ValueError:
                        res = {}
                    cmd = self.pending.pop(res.get("id"), None)
                    if cmd and cmd.get("op") in _WRITE_OPS:
                        await asyncio.to_thread(_audit, self.user, self.client_ip, self.device, cmd, res)
                elif '"t":"static"' in line[:40]:
                    line = _decode_static(line)
                await self.write_message(line)
        except tornado.websocket.WebSocketClosedError:
            pass
        finally:
            if proc.returncode is None:
                proc.kill()
            rc = await proc.wait()
        err = (await proc.stderr.read()).decode("utf-8", "replace")
        if self.ws_connection is not None:
            if rc == 44 or "NO_PYTHON" in err:
                self.close(4004, "python")
            elif rc == 5 or (rc == 255 and "Permission denied" in err):
                self.close(4003, "auth")
            elif rc == 255:
                self.close(4002, "ssh")
            else:
                self.close(4005, f"exit {rc}")

    def on_message(self, message):
        proc = self.proc
        if not proc or proc.returncode is not None or not proc.stdin or proc.stdin.is_closing():
            return
        try:
            cmd = json.loads(message)
        except ValueError:
            return
        if not isinstance(cmd, dict) or cmd.get("op") not in _READ_OPS | _WRITE_OPS:
            return
        need = _OP_FEATURES.get(cmd["op"])
        if need:
            asyncio.ensure_future(self._send_if_permitted(cmd, need))
            return
        self._send(cmd)

    async def _send_if_permitted(self, cmd: dict, feature: str) -> None:
        def permitted() -> bool:
            with db.connect() as conn:
                features = asset_scope_access.user_features(conn, self.user)
                return features is None or feature in features
        try:
            ok = await asyncio.to_thread(permitted)
        except Exception:  # noqa: BLE001 — yetki okunamazsa işlem yapılmaz
            log.exception("görev yöneticisi: işlem yetkisi okunamadı")
            ok = False
        if ok:
            self._send(cmd)
        elif self.ws_connection is not None:
            await self.write_message(json.dumps({"t": "res", "id": cmd.get("id"), "op": cmd["op"], "ok": False,
                                                 "msg": "Bu işlem için yetkiniz yok."}, ensure_ascii=False))

    def _send(self, cmd: dict) -> None:
        proc = self.proc
        if not proc or proc.returncode is not None or not proc.stdin or proc.stdin.is_closing():
            return
        if cmd["op"] in _WRITE_OPS:
            self.pending[cmd.get("id")] = cmd
        # ASCII: Windows'ta satır dış kabuktan OEM kod sayfasıyla geçer (bkz. platforms.powershell_stream_command).
        proc.stdin.write((json.dumps(cmd) + "\n").encode())

    def on_close(self):
        global _sessions
        if self.counted:
            self.counted = False
            _sessions -= 1
        proc = self.proc
        if proc and proc.returncode is None:
            proc.kill()  # SSH kapanınca cihazdaki ajanın stdin'i kapanır, ajan çıkar
        if self.device:
            log.info("görev yöneticisi kapandı: %s → %s", self.user, self.device["name"])
