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

"""Cihazlara taşınan dış araçlar: sunucuda önbellek + zamanlanmış sürüm denetimi + Ansible ile kopyalama.

Araçları eklentiler tanımlar (ext/<ad>/worker/tools.json — bkz. _load_ext_tools); çekirdeğin kendi aracı yok.
Bir hazır işlem action.json'da "tools": ["<araç>"] derse runner işlemden ÖNCE:
  1. ensure(): aracın sunucudaki kopyasını hazırlar (/data/tools/<ad>/). Kopya yoksa indirir; varsa onu kullanır
     (TOOLS'ta "check_every_run" ise her kullanımda GitHub'da yeni sürüm — son commit — var mı bakar). Düzenli sürüm
     denetimi Sistem ▸ Zamanlanmış görevler ▸ «Cihaz araçlarını güncelle» görevidir (update_all; varsayılan günde bir,
     göç 097 — kullanıcı isteği 2026-12-10: gömülü güncelleme kuralları zamanlanmış göreve ayrıldı; eskiden günün ilk
     kullanımında kendiliğinden denetlenirdi). Cihaz her seferinde internetten indirmez — kopya ana makinede durur.
  2. upload(): Ansible'ın copy modülüyle (SSH güveni süzgecinden, executor/ansible_gate) uzak kopyanın
     özetini karşılaştırır; farklıysa (ya da yoksa) geçici adla yazıp atomik olarak yerine taşır, aynıysa atlar.
Her adım görev olayına yazılır (kullanıcı canlı çıktı penceresinde görür).

GitHub erişimi: MEB filtresi github.com / api.github.com / raw.githubusercontent.com HTTPS'ini kendi
sertifikasıyla (CN=MEB-CERT-ACI) kesiyor. İndirme api.github.com üzerinden yapılır ve TLS doğrulamasına
sistem CA'larına EK olarak yalnız bu bağlantıda MEB kök sertifikası eklenir (bkz. MEB_CA) — konteynerin
genel güven deposuna eklenmez. GitHub'a ulaşılamazsa sunucudaki son kopya kullanılır (uyarıyla).
"""

from __future__ import annotations

import ast
import base64
import datetime as _dt
import hashlib
import json
import os
import shlex
import ssl
import urllib.request

from .. import meb_tls
from . import ansible_gate

BASE_DIR = "/data/tools"
MEB_CA = "/opt/ankamon/certs/meb-ca.crt"
_HTTP_TIMEOUT = 20

# ad → kaynak depo, taşınacak dosya ve cihazdaki yeri. remote_dir: cihazda kalıcı, yerel olarak
# yönetilen yazılımlar için FHS'nin öngördüğü /opt/<paket> (aracın kendi başlatıcısı her çalıştırmada
# /tmp'ye geçici kopya açabilir; biz kalıcı tutup yalnız sürüm değişince yeniden kopyalarız).
TOOLS: dict[str, dict] = {}


# Eklentiler kendi dış araçlarını ext/<ad>/worker/tools.json ile ekleyebilir (çekirdek hiçbir eklentiyi
# adıyla bilmez). Biçim: {"<araç-adı>": {title, repo, branch, file, remote_dir, check_every_run?}}.
# Çok dosyalı araçlar için "kind": "archive" (bkz. _ensure_archive): {title, kind, remote_dir, sources: [
#   {repo, ref: "release" | <dal>, include: [yollar], dest?: <alt dizin>}]} — kaynaklar tek arşivde birleşir,
#   cihazda remote_dir bütünüyle (atomik) değiştirilir.
def _load_ext_tools() -> None:
    import glob
    for path in glob.glob("/opt/ankamon/ext/*/worker/tools.json"):
        try:
            with open(path, encoding="utf-8") as fh:
                for name, spec in (json.load(fh) or {}).items():
                    # Tanımlayan eklentiler (aynı araç birden çok eklentide olabilir, ör. eta-112): update_all yalnız
                    # bütün tanımlayıcıları kapalı olan aracı atlar.
                    TOOLS.setdefault(name, spec).setdefault("_exts", []).append(
                        os.path.basename(os.path.dirname(os.path.dirname(path))))
        except (OSError, ValueError):
            pass


_load_ext_tools()

# Eski eklenti sürümleri (job_hooks) içe aktarıyordu; çekirdek kullanmıyor.
_SSH_OPTS = [
    "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null", "-o", "LogLevel=ERROR",
    "-o", "ConnectTimeout=10", "-o", "PubkeyAuthentication=no",
    "-o", "PreferredAuthentications=password,keyboard-interactive",
]


class ToolError(RuntimeError):
    pass


def remote_path(name: str) -> str:
    t = TOOLS[name]
    if t.get("kind") == "archive":
        return t["remote_dir"]
    return f"{t['remote_dir']}/{t['file']}"


def _local_dir(name: str) -> str:
    return os.path.join(BASE_DIR, name)


def _state(name: str) -> dict:
    try:
        with open(os.path.join(_local_dir(name), "state.json"), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def _save_state(name: str, state: dict) -> None:
    path = os.path.join(_local_dir(name), "state.json")
    with open(path + ".tmp", "w", encoding="utf-8") as f:
        json.dump(state, f, ensure_ascii=False, indent=1)
    os.replace(path + ".tmp", path)


def _ssl_context() -> ssl.SSLContext:
    # MEB kökü + filtrenin AKI'siz sertifikaları için katılık ayarı (bkz. ankamon.meb_tls).
    return meb_tls.context(MEB_CA)


def _api(path: str, accept: str = "application/vnd.github+json") -> bytes:
    req = urllib.request.Request(f"https://api.github.com{path}",
                                 headers={"Accept": accept, "User-Agent": "ankamon"})
    with urllib.request.urlopen(req, timeout=_HTTP_TIMEOUT, context=_ssl_context()) as r:
        return r.read()


def _sha256(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _checked_label(state: dict) -> str:
    """Son denetim günü (GG.AA.YYYY) — olay satırları için."""
    try:
        return _dt.date.fromisoformat(str(state.get("checked") or "")).strftime("%d.%m.%Y")
    except ValueError:
        return "bilinmiyor"


def ensure(name: str, events, refresh: bool = False) -> dict:
    """Aracın sunucudaki kopyasını hazırlar. Döner: {"path", "commit", "sha256"}.
    Kopya varsa onu kullanır; yoksa, refresh (zamanlanmış «Cihaz araçlarını güncelle») ya da aracın check_every_run'ı
    varsa GitHub'daki son commit denetlenir; değişmişse dosya indirilir, Python sözdizimi denetlenip atomik olarak yerine
    konur. Hata olursa eldeki kopya kullanılır; hiç kopya yoksa ToolError."""
    tool = TOOLS[name]
    if tool.get("kind") == "archive":
        return _ensure_archive(name, events, refresh)
    os.makedirs(_local_dir(name), mode=0o755, exist_ok=True)
    local = os.path.join(_local_dir(name), tool["file"])
    state = _state(name)
    today = _dt.date.today().isoformat()
    have = os.path.exists(local) and state.get("sha256") == _sha256(local)

    if have and not refresh and not tool.get("check_every_run"):
        events.add("info", f"{tool['title']}: sunucudaki kopya kullanılıyor (sürüm {state['commit'][:7]}, "
                           f"son denetim {_checked_label(state)})")
        events.flush()  # genel olay cihaz olaylarından önce görünsün
        _write_version(name, state)
        return {"path": local, "commit": state["commit"], "sha256": state["sha256"]}

    events.add("info", f"{tool['title']}: {'' if have else 'sunucuda kopyası yok — '}"
                       f"GitHub'da son sürüm denetleniyor "
                       f"({tool['repo']}, {tool['branch']})…")
    events.flush()
    try:
        commit = _api(f"/repos/{tool['repo']}/commits/{tool['branch']}", "application/vnd.github.sha").decode().strip()
        if not commit or len(commit) < 7:
            raise ToolError("son commit okunamadı")
        if have and commit == state.get("commit"):
            events.add("info", f"{tool['title']}: sunucudaki kopya güncel (sürüm {commit[:7]})")
        else:
            meta = json.loads(_api(f"/repos/{tool['repo']}/contents/{tool['file']}?ref={commit}"))
            if meta.get("encoding") == "base64" and meta.get("content"):
                data = base64.b64decode(meta["content"])
            elif meta.get("download_url"):
                raise ToolError("dosya API'den doğrudan gelmedi (1 MB sınırı aşılmış olabilir)")
            else:
                raise ToolError("dosya içeriği alınamadı")
            ast.parse(data.decode("utf-8"))  # yarım/bozuk indirme cihaza gitmesin
            with open(local + ".tmp", "wb") as f:
                f.write(data)
            os.chmod(local + ".tmp", 0o755)
            os.replace(local + ".tmp", local)
            old = state.get("commit")
            events.add("info", f"{tool['title']}: {'yeni sürüm indirildi' if old else 'indirildi'} — "
                               f"{commit[:7]}{f' (önceki {old[:7]})' if old else ''}, {len(data) // 1024} KB")
        state = {"commit": commit, "sha256": _sha256(local), "checked": today,
                 "updated_at": state.get("updated_at") if have and commit == state.get("commit")
                 else _dt.datetime.now().isoformat(timespec="seconds")}
        _save_state(name, state)
    except Exception as e:  # ağ, TLS, API sınırı, sözdizimi…
        if not have:
            raise ToolError(f"{tool['title']} indirilemedi ve sunucuda kopyası yok: {e}") from e
        events.add("err", f"{tool['title']}: sürüm denetlenemedi ({e}); sunucudaki kopya kullanılıyor "
                          f"(sürüm {state['commit'][:7]})")
    events.flush()
    _write_version(name, state)
    return {"path": local, "commit": state["commit"], "sha256": state["sha256"]}


class _SayEvents:
    """ensure()'un olay arayüzü (add/flush) → zamanlanmış görevin say(tür, ileti) satırları."""

    def __init__(self, say):
        self._say = say

    def add(self, kind: str, text: str) -> None:
        self._say("fail" if kind == "err" else kind, text)

    def flush(self) -> None:
        pass


def update_all(say=lambda _kind, _msg: None, disabled: frozenset[str] | set[str] = frozenset()) -> str:
    """Zamanlanmış görev «Cihaz araçlarını güncelle» (cihazsız, varsayılan günde bir — göç 097): eklentilerin tanımladığı
    bütün araçların (tools.json) GitHub'daki son sürümü denetlenir, değişenler indirilir. Döner: görev özeti; hiçbir araç
    hazırlanamazsa RuntimeError (biri başarısızsa öbürleri yine denetlenir, eldeki kopyalar kalır). disabled: kapalı
    eklentiler — araçları denetlenmez."""
    names = [n for n in sorted(TOOLS) if not TOOLS[n].get("_exts") or set(TOOLS[n]["_exts"]) - set(disabled)]
    if not names:
        return "Cihazlara taşınan araç tanımlı değil (etkin eklentilerin tools.json'u yok)"
    events = _SayEvents(say)
    ready, failed = [], []
    for name in names:
        before = _state(name).get("sha256")
        try:
            got = ensure(name, events, refresh=True)
            ready.append(f"{TOOLS[name]['title']} {str(got.get('commit') or '')[:12]}"
                         + (" (güncellendi)" if before and before != got.get("sha256") else ""))
        except ToolError as e:
            failed.append(TOOLS[name]["title"])
            say("fail", str(e))
    summary = f"{len(ready)}/{len(names)} araç hazır: " + ", ".join(ready) if ready else "Hiçbir araç hazırlanamadı"
    if failed:
        summary += f"; denetlenemeyen: {', '.join(failed)}"
    if not ready:
        raise RuntimeError(summary)
    return summary


def _write_version(name: str, state: dict) -> None:
    """Cihaza araçla birlikte giden VERSION dosyası: hangi commit'in kurulu olduğu cihazda da okunsun."""
    tool = TOOLS[name]
    with open(os.path.join(_local_dir(name), "VERSION"), "w", encoding="utf-8") as f:
        f.write(f"{tool['repo']} {state['commit']} {state.get('updated_at') or ''}\n")


def upload(device: dict, user: str, password: str, name: str, local: dict, events, timeout: int = 60) -> None:
    """Aracı cihaza kopyalar (yalnız gerekiyorsa). Hata olursa ToolError. Ansible'ın copy modülüyle, SSH güveni süzgecinden
    (executor/ansible_gate; kullanıcı isteği 2026-12-09): cihazdaki kopyanın özeti aynıysa aktarmaz, yenisini geçici adla
    yazıp atomik olarak yerine taşır. Aynı anda birçok cihaza giden kopyalama tek Ansible çalıştırmasında birleşir."""
    tool = TOOLS[name]
    if tool.get("kind") == "archive":
        return _upload_archive(device, user, password, name, local, events, timeout)
    dst = remote_path(name)
    version = os.path.join(os.path.dirname(local["path"]), "VERSION")
    # copy modülü tek dosyada üst dizini açmaz: araç cihaza ilk kez giderken «Destination directory /opt/<araç> does not
    # exist» ile düşüyordu (kullanıcı bildirimi 2026-12-23, eta-112 BIOS parolası okuma). Dizin önce açılır (varsa dokunulmaz).
    res = ansible_gate.run_one(device, user, password, timeout=timeout, connect_timeout=10, tasks=[
        {"module": "ansible.builtin.file", "args": {"path": tool["remote_dir"], "state": "directory", "mode": "0755"}},
        {"module": "ansible.builtin.copy", "args": {"src": local["path"], "dest": dst, "mode": "0755"}},
        {"module": "ansible.builtin.copy", "args": {"src": version, "dest": f"{tool['remote_dir']}/VERSION", "mode": "0644"}},
    ])
    if res["status"] != "ok":
        raise _gate_error(res, "kopyalama")
    if res["changed"]:
        events.add("info", f"{tool['title']}: kopyalandı → {dst} (sürüm {local['commit'][:7]}, "
                           f"{os.path.getsize(local['path']) // 1024} KB)")
    else:
        events.add("info", f"{tool['title']}: cihazdaki kopya güncel ({dst}, sürüm {local['commit'][:7]}) — kopyalama atlandı")


def _gate_error(res: dict, what: str) -> ToolError:
    if res["status"] == "unreachable":
        return ToolError(f"cihaza bağlanılamadı: {res['output'] or res['rc']}")
    if res["status"] == "timeout":
        return ToolError(f"{what}: zaman aşımı")
    return ToolError(f"{what} başarısız: " + (res["output"] or str(res["rc"])))


# --- Çok dosyalı araçlar ("kind": "archive") ------------------------------------------------------------
# Örnek: bir eklentinin GUI'siz kullanılan sihirbazı (paket dizini + yardımcı araçlar). Kaynak başına sürüm
# "release" ise son GitHub sürümünün etiketi, değilse dalın son commit'idir; günün ilk kullanımında (yerel
# tarih) denetlenir, biri değişmişse bütün kaynaklar o sürümleriyle indirilip TEK arşivde birleştirilir.
# Cihaz her seferinde indirmez: cihazdaki kopyanın arşiv özeti (remote_dir/.ankamon-arsiv-sha256) aynıysa atlanır.

_ARCHIVE_NAME = "arsiv.tar.gz"
_ARCHIVE_MAX_BYTES = 64 << 20        # tek kaynak tarball'ının üst sınırı (yanlış depo/ref koruması)
_ARCHIVE_MARK = ".ankamon-arsiv-sha256"


def _arsiv_kaynak_surumu(src: dict) -> str:
    """Kaynağın şu anki sürümü: "release" → son sürüm etiketi (ör. v0.1.100), dal → son commit (40 hane)."""
    if src.get("ref", "release") == "release":
        tag = json.loads(_api(f"/repos/{src['repo']}/releases/latest")).get("tag_name") or ""
        if not tag:
            raise ToolError(f"{src['repo']}: son sürüm etiketi okunamadı")
        return tag
    sha = _api(f"/repos/{src['repo']}/commits/{src['ref']}", "application/vnd.github.sha").decode().strip()
    if len(sha) < 7:
        raise ToolError(f"{src['repo']}: son commit okunamadı")
    return sha


def _arsiv_kaynagini_ac(src: dict, version: str, staging: str) -> int:
    """Kaynağın tarball'ını (api.github.com → codeload yönlendirmesi) indirip yalnız `include` yollarını
    staging/<dest>/ altına açar. Bağlantı, mutlak yol, '..' ve normal dosya/dizin dışı üye atlanır.
    @return açılan dosya sayısı"""
    import io
    import tarfile
    req = urllib.request.Request(f"https://api.github.com/repos/{src['repo']}/tarball/{version}",
                                 headers={"Accept": "application/vnd.github+json", "User-Agent": "ankamon"})
    with urllib.request.urlopen(req, timeout=_HTTP_TIMEOUT * 3, context=_ssl_context()) as r:
        data = r.read(_ARCHIVE_MAX_BYTES + 1)
    if len(data) > _ARCHIVE_MAX_BYTES:
        raise ToolError(f"{src['repo']}: arşiv {_ARCHIVE_MAX_BYTES >> 20} MB sınırını aşıyor")
    include = [p.strip("/") for p in src.get("include") or []]
    dest_root = os.path.join(staging, (src.get("dest") or "").strip("/"))
    count = 0
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
        for member in tar.getmembers():
            parts = member.name.split("/", 1)          # GitHub tarball'ı "<sahip>-<depo>-<sha>/" altında
            if len(parts) < 2 or not parts[1]:
                continue
            rel = parts[1].rstrip("/")
            pieces = rel.split("/")
            if include and not any(rel == p or rel.startswith(p + "/") for p in include):
                continue
            if rel.startswith("/") or ".." in pieces or "__pycache__" in pieces:
                continue
            target = os.path.join(dest_root, rel)
            if member.isdir():
                os.makedirs(target, exist_ok=True)
            elif member.isfile():
                os.makedirs(os.path.dirname(target), exist_ok=True)
                with tar.extractfile(member) as fsrc, open(target, "wb") as fdst:
                    fdst.write(fsrc.read())
                os.chmod(target, 0o755 if member.mode & 0o111 else 0o644)
                count += 1
    if not count:
        raise ToolError(f"{src['repo']}@{version}: arşivde istenen yollar yok ({', '.join(include) or 'tümü'})")
    return count


def _arsiv_etiketi(tool: dict, versions: dict) -> str:
    """İnsanın okuyacağı sürüm: ilk kaynağın sürümü (+ diğerlerinin kısa commit'i)."""
    labels = []
    for src in tool["sources"]:
        v = versions.get(src["repo"], "")
        labels.append(v[:7] if len(v) == 40 else v)
    return labels[0] + (f" (+{', '.join(labels[1:])})" if len(labels) > 1 else "")


def _ensure_archive(name: str, events, refresh: bool = False) -> dict:
    """Çok dosyalı aracın sunucudaki arşivini hazırlar. Döner: {"path", "commit" (sürüm etiketi), "sha256",
    "versions"}. Sürüm denetimi yalnız refresh'te (zamanlanmış görev), check_every_run'da ya da arşiv yokken; hata olursa
    eldeki arşiv kullanılır, hiç yoksa ToolError."""
    import shutil
    import tarfile
    import tempfile
    tool = TOOLS[name]
    base = _local_dir(name)
    os.makedirs(base, mode=0o755, exist_ok=True)
    local = os.path.join(base, _ARCHIVE_NAME)
    state = _state(name)
    today = _dt.date.today().isoformat()
    have = os.path.exists(local) and state.get("sha256") == _sha256(local)

    def result() -> dict:
        return {"path": local, "commit": state["label"], "sha256": state["sha256"], "versions": state["versions"]}

    if have and not refresh and not tool.get("check_every_run"):
        events.add("info", f"{tool['title']}: sunucudaki kopya kullanılıyor (sürüm {state['label']}, "
                           f"son denetim {_checked_label(state)})")
        events.flush()
        return result()

    events.add("info", f"{tool['title']}: {'' if have else 'sunucuda kopyası yok — '}GitHub'da son sürüm denetleniyor…")
    events.flush()
    try:
        versions = {src["repo"]: _arsiv_kaynak_surumu(src) for src in tool["sources"]}
        if have and versions == state.get("versions"):
            events.add("info", f"{tool['title']}: sunucudaki kopya güncel (sürüm {state['label']})")
            state["checked"] = today
        else:
            staging = tempfile.mkdtemp(prefix=f"{name}.", dir=base)
            try:
                files = sum(_arsiv_kaynagini_ac(src, versions[src["repo"]], staging) for src in tool["sources"])
                with open(os.path.join(staging, ".ankamon-surum.json"), "w", encoding="utf-8") as fh:
                    json.dump(versions, fh, ensure_ascii=False)
                with tarfile.open(local + ".tmp", "w:gz") as tar:
                    for entry in sorted(os.listdir(staging)):
                        tar.add(os.path.join(staging, entry), arcname=entry)
                os.replace(local + ".tmp", local)
            finally:
                shutil.rmtree(staging, ignore_errors=True)
            old = state.get("label")
            state = {"versions": versions, "label": _arsiv_etiketi(tool, versions), "sha256": _sha256(local),
                     "checked": today, "updated_at": _dt.datetime.now().isoformat(timespec="seconds")}
            events.add("info", f"{tool['title']}: {'yeni sürüm indirildi' if old else 'indirildi'} — {state['label']}"
                               f"{f' (önceki {old})' if old else ''}, {files} dosya, {os.path.getsize(local) // 1024} KB")
        _save_state(name, state)
    except Exception as e:  # ağ, TLS, API sınırı, bozuk arşiv…
        if not have:
            raise ToolError(f"{tool['title']} indirilemedi ve sunucuda kopyası yok: {e}") from e
        events.add("err", f"{tool['title']}: sürüm denetlenemedi ({e}); sunucudaki kopya kullanılıyor "
                          f"(sürüm {state['label']})")
    events.flush()
    return result()


def _upload_archive(device: dict, user: str, password: str, name: str, local: dict, events, timeout: int) -> None:
    """Arşivi cihaza kopyalayıp remote_dir'i atomik olarak değiştirir (yalnız arşiv özeti farklıysa). Ansible ile, SSH güveni
    süzgecinden (executor/ansible_gate): önce özet okunur (raw); farklıysa arşiv copy modülüyle gider ve aynı çalıştırmada
    yeni dizine açılıp eskisiyle yer değiştirir."""
    tool = TOOLS[name]
    dst = tool["remote_dir"].rstrip("/")
    probe = ansible_gate.run_one(device, user, password, command=f"cat {dst}/{_ARCHIVE_MARK} 2>/dev/null; true",
                                 timeout=timeout, connect_timeout=10)
    if probe["status"] != "ok":
        raise _gate_error(probe, "özet okuma")
    if probe["stdout"].strip() == local["sha256"]:
        events.add("info", f"{tool['title']}: cihazdaki kopya güncel ({dst}, sürüm {local['commit']}) — kopyalama atlandı")
        return

    events.add("info", f"{tool['title']}: kopyalanıyor → {dst} (sürüm {local['commit']})")
    events.flush()
    part = f"/var/tmp/ankamon-{name}.tar.gz.part"
    # Yeni dizine açılır, sonra eskisiyle yer değiştirir: yarım kopya hiçbir zaman çalıştırılmaz.
    swap = (f'set -e; d={dst}; t={part}; rm -rf "$d.new" "$d.old"; mkdir -p "$d.new"; '
            f'tar -xzf "$t" -C "$d.new" --no-same-owner; echo {local["sha256"]} > "$d.new/{_ARCHIVE_MARK}"; '
            f'if [ -d "$d" ]; then mv "$d" "$d.old"; fi; mv "$d.new" "$d"; rm -rf "$d.old" "$t"')
    res = ansible_gate.run_one(device, user, password, timeout=timeout, connect_timeout=10, tasks=[
        {"module": "ansible.builtin.copy", "args": {"src": local["path"], "dest": part, "mode": "0600"}},
        {"module": "ansible.builtin.raw", "args": "sh -c " + shlex.quote(swap)},
    ])
    if res["status"] != "ok":
        raise _gate_error(res, "arşivin cihaza kopyalanıp açılması")
    events.add("info", f"{tool['title']}: kopyalandı ({os.path.getsize(local['path']) // 1024} KB)")
