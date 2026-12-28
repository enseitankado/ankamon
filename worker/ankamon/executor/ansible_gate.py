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

"""Ankamon'un cihazlarda iş çalıştırma altyapısı: Ansible, SSH güveni süzgecinden geçerek (kullanıcı isteği 2026-12-09).

Canlı çıktı akışı gerektirmeyen bütün cihaz işleri (arka plan görevleri, yoklamalar, tek seferlik okuma/yazma) buradan
geçer. Canlı akış isteyenler (Komut çalıştır penceresi, web terminal, ekran/ses/sohbet tünelleri, dosya yöneticisinin kalıcı
bağlantısı, tar akışlı yedekleme/geri yükleme, anomali taraması, teşhis, antivirus tarama hattı, Wi-Fi izleme) Ansible'a uygun değildir: Ansible bir cihazın çıktısını ancak iş bitince
verir; onlar ``sshpass -e ssh`` ile, yine aynı süzgeçten geçer.

Kapı: /etc/ansible/ansible.cfg ve aşağıdaki ortam değişkenleri ssh_executable'ı docker/rootfs/ankamon-ansible-ssh.sh'a
yönlendirir; o da /usr/local/bin/sshpass'ı (ankamon-sshpass.sh, SSH güveni süzgeci) çağırır. Parola Ansible'a hiç verilmez
(password_mechanism = disable): yalnız SSHPASS ortam değişkeniyle süzgece gider. Süzgeç onaysız cihaza bağlanmaz, kimliği
sabitler, anahtarlı cihazda anahtarı, cihaza özel kullanıcı/parolayı ve Windows cihaz yönetici hesabını uygular.

Çalıştırma: geçici bir YAML envanteri + tek görevli playbook (``ansible.builtin.raw``: komut cihaza olduğu gibi gider, cihazda
Python gerekmez, dosya aktarılmaz). Komut ve stdin her zaman metin olarak kalan değişkenle verilir (bkz. _yaml_str): Ansible
içindeki ``{{``, ``{%``, ``{#`` dizilerini (ör. bash'in ``${#dizi[@]}``'i) Jinja diye işlemez, ``true``/``0755`` gibi
değerleri türe çevirmez. Sonuçlar executor/ansible_plugins/callback/ankamon_results.py
ile cihaz biter bitmez JSON satırı olarak okunur (``on_result``).

stdin: ``stdin`` verilirse görev executor/ansible_plugins/action/ankamon_stdin_raw olur: raw gibi, ayrıca veri ssh'in
standart girdisine yazılır (Ansible'ın Windows modüllerinin kullandığı alt düzey yol). Veri (betik, gizli değer) komut
satırına, SSH etkinlik kaydına ya da cihazın diskine yazılmaz; Linux'ta ve Windows'ta çalışır, cihazda Python gerekmez.

Modül görevleri: ``tasks=[{"module": "ansible.builtin.copy", "args": {...}}, {"module": "ansible.builtin.raw", "args": "komut"}]``
sırayla çalışır (ör. dış aracın cihaza kopyalanması: özet karşılaştırması, atomik taşıma, izin — copy modülü cihazda Python 3
ister). Bir cihazda görevlerden biri başarısız olursa o görevin sonucu, hepsi geçerse sonuncunun sonucu döner; ``changed``
herhangi bir görev değişiklik yaptıysa doğrudur. Modül çağrı parametreleri cihazın syslog'una düşmesin diye
no_target_syslog açıktır (cihaz logları Ankamon'a akar); geçici dosyalar /tmp altında açılıp silinir.

Birleştirme: her Ansible çalıştırması cihaz sayısından bağımsız ~2,3 sn işlemci ve ~50 MB bellek harcar (cihaz başına ek
~0,2 sn). Görev yürütücüsü cihaz başına iş parçacığıyla ``run_one`` çağırdığında 60 cihaz 60 ayrı Ansible olurdu. Bu yüzden
aynı süreçte, aynı erişim bilgileri ve seçeneklerle ``COALESCE_SECONDS`` içinde gelen ``run_one`` çağrıları tek çalıştırmada
toplanır (her cihazın komutu ve stdin'i kendisinindir).

Sonuç biçimi (cihaz başına): {"status": ok|failed|unreachable|timeout, "rc": int|None, "stdout": str, "stderr": str,
"output": str, "changed": bool}. rc, ssh'in döndürdüğüdür (uzak komutun çıkış kodu; sshpass 5 = parola reddedildi; bağlanılamadıysa 255).
"""
from __future__ import annotations

import json
import os
import queue
import re
import shlex
import signal
import subprocess
import tempfile
import threading
import time

PARALLEL = 20
COALESCE_SECONDS = float(os.environ.get("ANKAMON_ANSIBLE_COALESCE_MS", "250")) / 1000
_MAX_BATCH = 60
# Ekran görüntüsü base64 olarak gelir (birkaç yüz KB); sınır yalnız taşmaya karşı.
_MAX_OUTPUT = 8 * 1024 * 1024
_PREFIX = "ANKAMON-RESULT "
_HERE = os.path.dirname(os.path.abspath(__file__))
CALLBACK_DIR = os.path.join(_HERE, "ansible_plugins", "callback")
ACTION_DIR = os.path.join(_HERE, "ansible_plugins", "action")
# Kurulu imajda /usr/local/bin/ankamon-ansible-ssh (Dockerfile); sınamada değiştirilebilir.
SSH_WRAPPER = os.environ.get("ANKAMON_ANSIBLE_SSH", "/usr/local/bin/ankamon-ansible-ssh")
PLAYBOOK_BIN = os.environ.get("ANKAMON_ANSIBLE_PLAYBOOK", "ansible-playbook")
# raw tek ssh çalıştırmasıdır: ana bağlantı (ControlMaster) yararsız, her cihaz için 15 sn yaşayan bir süreç bırakırdı.
_RAW_SSH_ARGS = ("-o ControlMaster=no -o ControlPath=none -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR "
                 "-o ServerAliveInterval=15 -o ServerAliveCountMax=4")
# Süzgeçle ilgili ortam değişkenleri (ankamon-sshpass.sh): çağıran isterse Ansible sürecine, oradan ssh'e geçer.
# ANKAMON_SSH_NOCAPTURE: süzgeç çıktının ilk 128 KB'ını SSH etkinlik kaydına alır; gizli değer okuyan işler bunu kapatır.
FILTER_ENV = ("ANKAMON_SSH_PROBE", "ANKAMON_SSH_FORCE_KEY", "ANKAMON_SSH_GENERAL_USER", "ANKAMON_SSHPASS_DIRECT",
              "ANKAMON_SSHLOG", "ANKAMON_SSHLOG_MASK", "ANKAMON_SSH_NOCAPTURE", "ANKAMON_UNENROLL")
_NAME = re.compile(r"^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$")   # modül ve argüman adı (YAML'a olduğu gibi yazılır)


def bash_command(body: str, env: dict | None = None) -> str:
    """Linux cihazda çalışacak komut: ortam değişkenleri export edilir, ardından betik (bash)."""
    lines = [f"export {key}={shlex.quote(str(value))}" for key, value in (env or {}).items()]
    return "bash -c " + shlex.quote("\n".join(lines + [body]) + "\n")


_JINJA = ("{{", "{%", "{#")


def _yaml_str(value) -> str:
    """Her zaman str olarak okunan, Ansible'ın Jinja ile işlemeyeceği YAML dizgisi (JSON dizgisi geçerli bir YAML çift tırnaklı
    dizgisidir). Jinja ayracı içeren değer !unsafe ile işaretlenir. Ayraçsız değer işaretlenmez: ansible-core 2.19+ !unsafe
    işaretli skaleri tırnağına bakmadan çözümlüyor ("true" → True, "yes\\n" → True, "0755" → 493 — komut «True», rakamlı
    parola sekizlik sayı olurdu; canlı sınamada bulundu 2026-12-09). Ayraç içeren metin hiçbir YAML türüne (bool, sayı,
    null, tarih) uymaz; ayraçsız düz dizgiyi Ansible şablon diye işlemez."""
    text = str(value)
    quoted = json.dumps(text, ensure_ascii=True)
    return "!unsafe " + quoted if any(j in text for j in _JINJA) else quoted


def _inventory(hosts: list[dict], user: str, command: str | None, connect_timeout: int, stdin: str | None = None) -> str:
    lines = ["all:", "  vars:",
             f"    ansible_user: {_yaml_str(user)}",
             "    ansible_connection: ssh",
             f"    ansible_ssh_timeout: {int(connect_timeout)}",
             f"    ansible_ssh_args: {_yaml_str(_RAW_SSH_ARGS)}",
             # Modül görevlerinin geçici dizini (/tmp/ansible-tmp-…, 0700) iş bitince silinir; ~/.ansible açılmaz.
             "    ansible_remote_tmp: /tmp"]
    if command is not None:
        lines.append(f"    ankamon_cmd: {_yaml_str(command)}")
    if stdin is not None:
        lines.append(f"    ankamon_stdin: {_yaml_str(stdin)}")
    lines.append("  hosts:")
    for host in hosts:
        lines.append(f"    d{int(host['id'])}:")
        lines.append(f"      ansible_host: {_yaml_str(host['ip'])}")
        if host.get("command") is not None:
            lines.append(f"      ankamon_cmd: {_yaml_str(host['command'])}")
        if host.get("stdin") is not None:
            lines.append(f"      ankamon_stdin: {_yaml_str(host['stdin'])}")
    return "\n".join(lines) + "\n"


def _module_task(index: int, spec: dict, timeout: int) -> str:
    module, args = spec["module"], spec.get("args")
    if not _NAME.match(module):
        raise ValueError(f"geçersiz modül adı: {module!r}")
    text = f"    - name: ankamon-{index}\n"
    if isinstance(args, str):           # serbest biçim (raw)
        text += f"      {module}: {_yaml_str(args)}\n"
    else:
        text += f"      {module}:\n"
        for key, value in (args or {}).items():
            if not _NAME.match(key):
                raise ValueError(f"geçersiz argüman adı: {key!r}")
            text += f"        {key}: {_yaml_str(value)}\n"
    return text + f"      timeout: {max(1, int(timeout))}\n"


def _playbook(timeout: int, stdin: bool = False, tasks: list | None = None) -> str:
    head = ("- hosts: all\n"
            "  gather_facts: false\n"
            "  tasks:\n")
    if tasks:
        return head + "".join(_module_task(i, spec, timeout) for i, spec in enumerate(tasks))
    head += "    - name: ankamon\n"
    if stdin:
        task = ("      ankamon_stdin_raw:\n"
                "        cmd: \"{{ ankamon_cmd }}\"\n"
                "        stdin: \"{{ ankamon_stdin }}\"\n")
    else:
        task = "      ansible.builtin.raw: \"{{ ankamon_cmd }}\"\n"
    return head + task + f"      timeout: {max(1, int(timeout))}\n"


def _clean_stderr(text: str) -> str:
    return "\n".join(line for line in text.splitlines()
                     if line.strip() and "Shared connection" not in line and "Permanently added" not in line).strip()


def _strip_connect_prefix(msg: str) -> str:
    for prefix in ("Task failed: ", "Failed to connect to the host via ssh: "):
        if msg.startswith(prefix):
            msg = msg[len(prefix):]
    return msg.strip()


def to_result(line: dict) -> dict:
    """ankamon_results satırını cihaz sonucuna çevirir."""
    status = line.get("status")
    # PowerShell 2.0 (Windows 7) UTF-8 çıktının başına BOM koyar: ilk satır tanınmıyordu.
    stdout = (line.get("stdout") or "").lstrip("\ufeff")[:_MAX_OUTPUT]
    stderr = _clean_stderr(line.get("stderr") or "")[:_MAX_OUTPUT]
    msg = line.get("msg") or ""
    if status == "unreachable":
        text = _strip_connect_prefix(msg) or stderr or "Cihaza bağlanılamadı."
        return {"status": "unreachable", "rc": 255, "stdout": "", "stderr": text, "output": text, "changed": False}
    rc = line.get("rc")
    if status == "ok":
        rc = 0 if rc is None else rc
    elif rc is None:
        # Komut hiç çıkış kodu vermedi: zaman aşımı ya da Ansible'ın kendi hatası.
        timed_out = "timed out" in msg.lower() or "timeout" in msg.lower()
        text = "İşlem zaman aşımına uğradı." if timed_out else (msg or stderr or "Ansible görevi çalıştıramadı.")
        return {"status": "timeout" if timed_out else "failed", "rc": None, "stdout": stdout, "stderr": stderr or text,
                "output": ((stdout.strip() + "\n") if stdout.strip() else "") + text, "changed": bool(line.get("changed"))}
    output = (stdout.strip() + ("\n" + stderr if stderr else "")).strip()
    # Çıkış kodu olan başarısızlıkta Ansible'ın iletisi («non-zero return code») metne konmaz: çağıran kendi iletisini
    # (ör. «çıkış kodu 3») kurar. Modül hatası (rc yok) yukarıda Ansible iletisiyle döner.
    return {"status": "ok" if status == "ok" and rc == 0 else "failed", "rc": rc, "stdout": stdout, "stderr": stderr,
            "output": output, "changed": bool(line.get("changed"))}


def _unreachable(text: str) -> dict:
    return {"status": "unreachable", "rc": 255, "stdout": "", "stderr": text, "output": text, "changed": False}


def _failed(text: str) -> dict:
    return {"status": "failed", "rc": None, "stdout": "", "stderr": "", "output": text, "changed": False}


def _env(password: str, extra_env: dict | None, forks: int, workdir: str, no_stdin: bool = False) -> dict:
    env = {
        "PATH": os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin"),
        "HOME": os.environ.get("HOME", "/root"),
        "LC_ALL": "C.UTF-8", "LANG": "C.UTF-8",
        # Kapı ayarları: /etc/ansible/ansible.cfg'de de var; burada da verilir, ayar dosyası olmasa da süzgeç atlanmasın.
        "ANSIBLE_SSH_EXECUTABLE": SSH_WRAPPER,
        "ANSIBLE_SSH_PASSWORD_MECHANISM": "disable",
        "ANSIBLE_SSH_USETTY": "False",
        "ANSIBLE_SSH_TRANSFER_METHOD": "piped",
        "ANSIBLE_HOST_KEY_CHECKING": "False",
        "ANSIBLE_STDOUT_CALLBACK": "ankamon_results",
        "ANSIBLE_CALLBACK_PLUGINS": CALLBACK_DIR,
        "ANSIBLE_ACTION_PLUGINS": ACTION_DIR,
        "ANSIBLE_LOCAL_TEMP": os.path.join(workdir, "tmp"),
        "ANSIBLE_RETRY_FILES_ENABLED": "False",
        "ANSIBLE_FORKS": str(forks),
        "ANSIBLE_NOCOLOR": "1",
        "ANSIBLE_DEPRECATION_WARNINGS": "False",
        "ANSIBLE_SYSTEM_WARNINGS": "False",
        "ANSIBLE_GATHERING": "explicit",
        "ANSIBLE_NO_TARGET_SYSLOG": "True",
        "ANSIBLE_PIPELINING": "True",
    }
    if password:
        env["SSHPASS"] = password
    if no_stdin:
        env["ANKAMON_ANSIBLE_NO_STDIN"] = "1"   # bkz. docker/rootfs/ankamon-ansible-ssh.sh
    for key, value in (extra_env or {}).items():
        if key in FILTER_ENV and value is not None:
            env[key] = str(value)
    return env


def run(hosts: list[dict], user: str, password: str, *, command: str | None = None, body: str | None = None,
        env: dict | None = None, timeout: int = 120, connect_timeout: int = 10, on_result=None,
        extra_env: dict | None = None, secrets: list | tuple = (), forks: int = PARALLEL,
        stdin: str | bytes | None = None, tasks: list | None = None) -> dict[int, dict]:
    """Komutu (``command``) ya da bash betiğini (``body`` + ``env``) her cihazda Ansible ile çalıştırır. Cihaza özel komut
    (ve stdin) için host sözlüğüne "command" ("stdin") konur. ``tasks`` verilirse komut yerine modül görevleri (modül belgesi). ``timeout`` cihaz başına saniye. ``on_result(device_id, result)`` her cihaz biter
    bitmez çağıranın iş parçacığında çağrılır. ``extra_env``: süzgeç değişkenleri (FILTER_ENV). ``secrets``: SSH etkinlik
    kaydında *** yapılacak değerler. Döner: device_id → sonuç (modül belgesine bakın)."""
    results: dict[int, dict] = {}

    def done(device_id: int, result: dict) -> None:
        if device_id in results:
            return
        results[device_id] = result
        if on_result:
            on_result(device_id, result)

    if body is not None:
        command = bash_command(body, env)
    if isinstance(stdin, (bytes, bytearray)):
        stdin = bytes(stdin).decode("utf-8")
    if stdin is None and any(h.get("stdin") is not None for h in hosts):
        stdin = ""   # cihaza özel stdin'i olmayanlar boş girdi alır
    runnable = []
    for host in hosts:
        if not host.get("ip"):
            done(host["id"], _unreachable("Cihazın IP adresi yok."))
        elif not tasks and command is None and host.get("command") is None:
            done(host["id"], _failed("Komut verilmedi."))
        else:
            runnable.append(host)
    if not runnable:
        return results

    if secrets:
        mask = "\n".join(v for s in secrets for v in (str(s), shlex.quote(str(s))) if v)
        extra_env = {**(extra_env or {}), "ANKAMON_SSHLOG_MASK": mask}
    forks = max(1, min(forks, len(runnable)))
    by_name = {f"d{int(h['id'])}": h["id"] for h in runnable}
    with tempfile.TemporaryDirectory(prefix="ankamon-ansible-") as workdir:
        inv = os.path.join(workdir, "inventory.yml")
        play = os.path.join(workdir, "playbook.yml")
        with open(inv, "w", encoding="utf-8") as f:
            f.write(_inventory(runnable, user, command, connect_timeout, stdin))
        # Modül görevleri de stdin ister (pipelining modülü, piped aktarım dosyayı ssh'in girdisinden gönderir).
        stdin_mode = bool(tasks) or stdin is not None or any(h.get("stdin") is not None for h in runnable)
        with open(play, "w", encoding="utf-8") as f:
            f.write(_playbook(timeout, stdin_mode, tasks))
        err_path = os.path.join(workdir, "stderr")
        rounds = -(-len(runnable) // forks) * max(1, len(tasks or ()))
        deadline = time.monotonic() + (timeout + connect_timeout) * rounds + 60
        last_task = f"ankamon-{len(tasks) - 1}" if tasks else None
        changed: dict[int, bool] = {}
        with open(err_path, "w+b") as err:
            proc = subprocess.Popen([PLAYBOOK_BIN, "-i", inv, play], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                    stderr=err, env=_env(password, extra_env, forks, workdir, not stdin_mode),
                                    start_new_session=True)
            lines: queue.Queue = queue.Queue()

            def reader() -> None:
                for raw in iter(proc.stdout.readline, b""):
                    lines.put(raw)
                lines.put(None)

            reader_thread = threading.Thread(target=reader, daemon=True)
            reader_thread.start()
            try:
                while True:
                    left = deadline - time.monotonic()
                    if left <= 0:
                        break
                    try:
                        raw = lines.get(timeout=min(left, 1.0))
                    except queue.Empty:
                        continue
                    if raw is None:
                        break
                    text = raw.decode("utf-8", "replace")
                    if not text.startswith(_PREFIX):
                        continue
                    try:
                        line = json.loads(text[len(_PREFIX):])
                    except json.JSONDecodeError:
                        continue
                    device_id = by_name.get(line.get("host"))
                    if device_id is None:
                        continue
                    result = to_result(line)
                    if last_task is not None:
                        changed[device_id] = changed.get(device_id, False) or result["changed"]
                        result["changed"] = changed[device_id]
                        if result["status"] == "ok" and line.get("task") != last_task:
                            continue        # sonraki görev bekleniyor
                    done(device_id, result)
            finally:
                if proc.poll() is None:
                    try:
                        os.killpg(proc.pid, signal.SIGKILL)  # ansible + çatalları + ssh'ler
                    except (ProcessLookupError, PermissionError):
                        proc.kill()
                proc.wait()
                reader_thread.join(timeout=2)
                if not reader_thread.is_alive():
                    proc.stdout.close()
            err.seek(0)
            err_text = err.read().decode("utf-8", "replace").strip()
        missing_text = "İşlem zaman aşımına uğradı." if time.monotonic() >= deadline else \
            ("Ansible çalışamadı: " + err_text[-1500:] if err_text else "Ansible sonucu alınamadı.")
        for host in runnable:
            if host["id"] not in results:
                done(host["id"], {"status": "timeout" if time.monotonic() >= deadline else "failed", "rc": None,
                                  "stdout": "", "stderr": missing_text, "output": missing_text, "changed": False})
    return results


class _Batch:
    def __init__(self) -> None:
        self.items: list[dict] = []
        self.results: dict[int, dict] = {}
        self.done = threading.Event()


_batches_lock = threading.Lock()
_open_batches: dict[tuple, _Batch] = {}


def run_one(device: dict, user: str, password: str, *, command: str | None = None, body: str | None = None,
            env: dict | None = None, timeout: int = 30, connect_timeout: int = 8, extra_env: dict | None = None,
            secrets: list | tuple = (), stdin: str | bytes | None = None, tasks: list | None = None) -> dict:
    """Tek cihaz için ``run``; sonuç sözlüğü döner. Aynı anda (COALESCE_SECONDS içinde) aynı erişim bilgileri ve seçeneklerle
    gelen çağrılar tek Ansible çalıştırmasında birleştirilir (modül belgesi; ``tasks`` aynı olanlar). Çağıranın iş parçacığı
    sonucunu bekler."""
    if body is not None:
        command = bash_command(body, env)
    if isinstance(stdin, (bytes, bytearray)):
        stdin = bytes(stdin).decode("utf-8")
    if not device.get("ip"):
        return _unreachable("Cihazın IP adresi yok.")
    if command is None and not tasks:
        return _failed("Komut verilmedi.")
    key = (user, password, int(timeout), int(connect_timeout), tuple(sorted((extra_env or {}).items())),
           tuple(str(x) for x in secrets), stdin is not None, json.dumps(tasks, sort_keys=True) if tasks else None)
    with _batches_lock:
        batch = _open_batches.get(key)
        leader = batch is None
        if leader:
            batch = _open_batches[key] = _Batch()
        index = len(batch.items)
        batch.items.append({"id": index, "ip": device["ip"], "command": command, "stdin": stdin})
        if len(batch.items) >= _MAX_BATCH:
            _open_batches.pop(key, None)   # dolu: yeni gelenler yeni çalıştırmaya
    if not leader:
        batch.done.wait()
        return batch.results.get(index) or _failed("Ansible sonucu alınamadı.")
    try:
        if COALESCE_SECONDS > 0:
            time.sleep(COALESCE_SECONDS)
        with _batches_lock:
            if _open_batches.get(key) is batch:
                _open_batches.pop(key)
        batch.results = run(batch.items, user, password, timeout=timeout, connect_timeout=connect_timeout,
                            extra_env=extra_env, secrets=secrets, forks=min(PARALLEL, len(batch.items)), tasks=tasks)
    finally:
        batch.done.set()
    return batch.results.get(index) or _failed("Ansible sonucu alınamadı.")
