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

"""«Uzaktan açmayı (WoL) açık tut» görevi (kullanıcı isteği 2026-12-30; göç 146): bir cihazda ağdan uyandırmayı her katmanda açar —
önce BIOS, sonra işletim sistemi, sırayla art arda. Hangi cihazda ne zaman çalışacağını tasks/wol_upkeep.py ve zamanlama belirler.

Adımlar koda yazılmaz: action.json'ında "wol_upkeep" olan hazır komutlardır (çekirdek ve etkin eklentiler; actions/README.md):
    "wol_upkeep": {"order": 10, "values": {"DURUM": "ac"}, "devices": [{"board": "14MB37C1", "bios": "L0.30"}]}
  order    küçük olan önce çalışır (BIOS 10, işletim sistemi 20).
  values   komuta verilen parametreler.
  devices  yalnız bu anakart + BIOS sürümünde çalışır (BIOS'a yazan adım). Cihazın donanım bilgisi bilinmiyorsa önce okunur; yine
           bilinmiyorsa ya da listede yoksa adım o cihazda hiç başlatılmaz.
Komutun kendi "os_match" süzgeci ve aile betiği de aranır. Çıkış kodu 2 = «bu cihazda desteklenmiyor, bir şey yazılmadı»: hata sayılmaz.

BIOS'a yazan adım bütün cihazlara birden gönderilmez: her modelde önce TEK cihazda çalışır, orada başarılı olursa (ya da
desteklenmiyorsa) ötekiler başlar. O cihazda başarısız olursa modelin kalanında o tur BIOS adımı atlanır, işletim sistemi adımı çalışır.
"""

from __future__ import annotations

import glob
import json
import logging
import os
import random
import re
import time
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait

from .. import platforms
from . import hwfacts, tools, whoami
from .jobs import ACTIONS_DIR
from .target_steps import TargetSteps

log = logging.getLogger(__name__)

JOB_TYPE = "wol_upkeep"
SPEC_KEY = "wol_upkeep"
UNSUPPORTED_RC = 2          # hazır komutun «bu cihazda desteklenmiyor, bir şey yazılmadı» çıkış kodu (actions/README.md)


def _paths(disabled) -> list[str]:
    """action.json yolları: çekirdek + kapalı olmayan eklentiler."""
    ext_dir = os.environ.get("EXT_DIR", "/opt/ankamon/ext")
    out = sorted(glob.glob(os.path.join(ACTIONS_DIR, "*", "action.json")))
    for path in sorted(glob.glob(os.path.join(ext_dir, "*", "actions", "*", "action.json"))):
        if os.path.relpath(path, ext_dir).split(os.sep)[0] not in disabled:
            out.append(path)
    return out


def load_steps(disabled=frozenset()) -> list[dict]:
    """Görevin adımları, çalışma sırasıyla: [{action, title, dir, order, values, devices, os_match, tools}]."""
    steps = []
    for path in _paths(disabled):
        try:
            with open(path, encoding="utf-8") as f:
                spec = json.load(f)
        except (OSError, ValueError):
            log.exception("hazır işlem tanımı okunamadı: %s", path)
            continue
        part = spec.get(SPEC_KEY)
        if not isinstance(part, dict):
            continue
        steps.append({"action": os.path.basename(os.path.dirname(path)), "title": spec.get("title") or "", "dir": os.path.dirname(path),
                      "order": int(part.get("order", 50)), "values": part.get("values") or {}, "devices": part.get("devices"),
                      "os_match": spec.get("os_match"), "tools": spec.get("tools") or []})
    return sorted(steps, key=lambda s: (s["order"], s["action"]))


def board_of(step: dict, facts: dict) -> str | None:
    """Adımın "devices" listesinde bu cihaza uyan anakart; yoksa None. Üretici adı anakart adının başında olabilir («Vestel 14MB37C1»)."""
    board, bios = str(facts.get("motherboard_model") or "").strip(), str(facts.get("bios_version") or "").strip()
    for item in step["devices"] or []:
        if bios and bios == item.get("bios") and (board == item.get("board") or board.endswith(" " + str(item.get("board")))):
            return item["board"]
    return None


def applicable(step: dict, family: str, facts: dict, disabled=frozenset()) -> bool:
    """Adım bu cihaz için mi: aile betiği var, işletim sistemi adı uyuyor, (BIOS adımında) model listede."""
    if platforms.action_script(step["dir"], family, disabled) is None:
        return False
    if step["os_match"]:
        name = str(facts.get("os_name") or "")
        if not name and step["devices"] is not None:
            return False
        if name and not re.search(step["os_match"], name, re.I):
            return False
    return step["devices"] is None or board_of(step, facts) is not None


def outcome(result: dict) -> str:
    """Adım sonucu: ok | unsupported | failed | unreachable."""
    if result.get("status") == "failed" and result.get("rc") == UNSUPPORTED_RC:
        return "unsupported"
    return result.get("status") or "failed"


def combine(parts: list[tuple[str, str, dict]]) -> dict:
    """Adım sonuçları [(başlık, sonuç türü, sonuç)] → cihazın sonucu. Bir adım başarısızsa cihaz başarısız; denenenlerin hiçbirinde
    bağlanılamadıysa ulaşılamadı; hiçbir adım uygulanamıyorsa atlandı (hata değil)."""
    kinds = [kind for _, kind, _ in parts]
    tried = [k for k in kinds if k not in ("held", "unsupported")]
    if tried and all(k == "unreachable" for k in tried):
        status = "unreachable"
    elif any(k in ("failed", "unreachable") for k in kinds):
        status = "failed"
    else:
        status = "ok" if "ok" in kinds else "skipped"
    words = {"ok": "tamam", "unsupported": "bu cihazda desteklenmiyor", "failed": "başarısız", "unreachable": "ulaşılamadı", "held": "bekletildi"}
    lines = [f"{title}: {words[kind]}" for title, kind, _ in parts] or ["Atlandı: bu cihazda uygulanabilecek adım yok."]
    bad = next((r for _, kind, r in parts if kind in ("failed", "unreachable")), None)
    blocks = [f"── {title}\n{r.get('output') or ''}".rstrip() for title, _, r in parts]
    text = "\n".join(lines) + ("\n\n" + "\n\n".join(blocks)[-7000:] if blocks else "")
    return {"status": status, "rc": 0 if status == "ok" else (bad or {}).get("rc"), "output": text}


class _Run:
    """Bir görevin yürütülmesi. run_action(conn, hedef, aile, ev, işlem, değerler, hazır araçlar) → (başlık, sonuç): runner verir."""

    def __init__(self, job, names, results, families, disabled, access, run_action, write_one, open_conn, close_conn, new_events):
        self.job, self.names, self.results = job, names, results
        self.families, self.disabled = families, disabled
        self.user, self.password = access
        self.run_action, self.write_one, self.new_events = run_action, write_one, new_events
        self.open_conn, self.close_conn = open_conn, close_conn
        self.steps = load_steps(disabled)
        self.facts: dict[int, dict] = {}
        self.known_on: set[int] = set()         # BIOS ayarı zaten açık bilinenler: model denemesi için son sırada
        self.prepared: dict[str, dict] = {}
        self.tool_errors: dict[str, str] = {}

    def plan(self, t) -> list[dict]:
        family = self.families[t["device_id"]]
        return [s for s in self.steps if applicable(s, family, self.facts.get(t["device_id"], {}), self.disabled)]

    def needs_facts(self, t) -> bool:
        """Modeli bilinmeyen Linux cihaz: BIOS adımının uyup uymadığı ancak donanım bilgisiyle bilinir (yeni eklenen cihaz)."""
        facts = self.facts.get(t["device_id"], {})
        return (self.families[t["device_id"]] == "linux" and bool(t["ip"]) and any(s["devices"] for s in self.steps)
                and not (facts.get("motherboard_model") and facts.get("bios_version") and facts.get("os_name")))

    def read_facts(self, t) -> None:
        conn = self.open_conn()
        try:
            res = hwfacts.query(dict(t, family="linux", disabled=self.disabled), self.user, self.password)
            if res["status"] == "ok":
                facts = json.loads(res["output"])
                hwfacts.store(conn, t["device_id"], facts, int(time.time()))
                self.facts[t["device_id"]] = facts
        except Exception:  # noqa: BLE001 — bilgi okunamazsa BIOS adımı atlanır, işletim sistemi adımı çalışır
            log.exception("donanım bilgisi okunamadı: cihaz %s", t["device_id"])
        finally:
            self.close_conn(conn)

    def work(self, t, held: str | None = None) -> str:
        """Bir cihazın bütün adımları. held: BIOS adımının bu turda atlanma nedeni. Döner: BIOS adımının sonucu («none»: adım yoktu)."""
        bios = "none"
        conn = self.open_conn()
        try:
            conn.execute("UPDATE job_targets SET status = 'running', started_at = now() WHERE job_id = %s AND device_id = %s",
                         (self.job["id"], t["device_id"]))
            ev = self.new_events(conn, t["device_id"])
            try:
                result, bios = self._steps(conn, t, ev, held)
            except Exception as e:  # noqa: BLE001 — tek cihazın beklenmedik hatası ötekileri durdurmasın
                log.exception("görev #%s cihaz %s", self.job["id"], t["device_id"])
                ev.add("fail", f"Beklenmeyen hata: {e}")
                result, bios = {"status": "failed", "rc": None, "output": f"Beklenmeyen hata: {e}"}, "failed"
            finally:
                ev.close()
            self.write_one(conn, self.job, t["device_id"], result, self.names.get(t["device_id"], ""))
            self.results[t["device_id"]] = result
            return bios
        finally:
            self.close_conn(conn)

    def _steps(self, conn, t, ev, held) -> tuple[dict, str]:
        if not t["ip"]:
            ev.add("fail", "Cihazın IP adresi yok.")
            return {"status": "unreachable", "rc": None, "output": "Cihazın IP adresi yok."}, "unreachable"
        plan, parts, bios = self.plan(t), [], "none"
        if not plan:
            ev.add("info", "Atlandı: bu cihazda uygulanabilecek adım yok.")
        elif not any(s["devices"] for s in plan):
            ev.add("info", "BIOS adımı yok: bu cihazın BIOS'undaki ayar Ankamon'dan değiştirilemiyor.")
        progress = TargetSteps(conn, self.job["id"], t["device_id"], len(plan))
        for i, step in enumerate(plan, 1):
            title = step["title"] or step["action"]
            progress.step(title)
            ev.add("info", f"Adım {i}/{len(plan)} · {title}")
            missing = next((self.tool_errors[n] for n in step["tools"] if n in self.tool_errors), None)
            if step["devices"] and held:
                kind, result = "held", {"status": "skipped", "rc": None, "output": held}
                ev.add("info", held)
            elif missing:
                kind, result = "failed", {"status": "failed", "rc": None, "output": missing}
                ev.add("fail", missing)
            else:
                _, result = self.run_action(conn, t, self.families[t["device_id"]], ev, step["action"], step["values"],
                                            {n: self.prepared[n] for n in step["tools"]})
                kind = outcome(result)
                if kind == "unsupported":
                    ev.add("info", "Bu cihazda desteklenmiyor; bir şey değiştirilmedi.")
            if step["devices"]:
                bios = kind
            parts.append((title, kind, result))
        return combine(parts), bios

    def lead(self, members: list[dict]) -> tuple[list[dict], str | None]:
        """Modelin ilk cihazı tek başına; ulaşılamazsa sıradaki. Döner: (kalan cihazlar, onlarda BIOS adımının atlanma nedeni)."""
        for i, t in enumerate(members):
            kind = self.work(t)
            if kind == "failed":
                name = self.names.get(t["device_id"], "")
                return members[i + 1:], (f"Atlandı: bu ayar aynı modelde önce «{name}» cihazında denendi ve başarısız oldu; bu turda başka "
                                         "cihazın BIOS'una yazılmadı.")
            if kind != "unreachable":
                return members[i + 1:], None
        return [], None


def run(conn, job, targets, names, results, families, disabled, general, *, access, run_action, write_one, open_conn, close_conn,
        new_events) -> None:
    """Runner dalı: hedeflerin hepsini yürütür, sonuçlarını yazar ve `results`'a koyar."""
    r = _Run(job, names, results, families, disabled, access, run_action, write_one, open_conn, close_conn, new_events)
    job["skipped_because"] = "desteklenmiyor"        # özet: atlanan cihaz işletim sistemi yüzünden değil (executor/jobs._write_results)
    ids = [t["device_id"] for t in targets]
    for row in conn.execute("SELECT id, facts FROM devices WHERE id = ANY(%s)", (ids,)).fetchall():
        r.facts[row["id"]] = row["facts"] or {}
    r.known_on = {row["device_id"] for row in conn.execute(
        "SELECT device_id FROM device_boot_settings WHERE wol AND device_id = ANY(%s)", (ids,)).fetchall()}
    n = max(1, min(whoami.dynamic_concurrency(), max(1, len(targets))))
    with ThreadPoolExecutor(max_workers=n) as pool:
        unknown = [t for t in targets if r.needs_facts(t)]
        if unknown:
            general.add("info", f"{len(unknown)} cihazın modeli bilinmiyor; önce donanım bilgisi okunuyor…")
            general.flush()
            list(pool.map(r.read_facts, unknown))
        free, groups = [], {}
        for t in targets:
            guarded = next((s for s in r.plan(t) if s["devices"]), None)
            if guarded is None:
                free.append(t)
            else:
                groups.setdefault((guarded["action"], board_of(guarded, r.facts[t["device_id"]])), []).append(t)
        for name in sorted({n for t in targets for s in r.plan(t) for n in s["tools"]}):
            try:
                r.prepared[name] = tools.ensure(name, general)
            except tools.ToolError as e:
                r.tool_errors[name] = str(e)
                general.add("fail", str(e))
        for (_, board), members in groups.items():
            random.shuffle(members)                                         # her tur aynı cihaz denenmesin
            members.sort(key=lambda t: t["device_id"] in r.known_on)        # deneme gerçekten yazılacak cihazda olsun
            if len(members) > 1:
                general.add("info", f"{board}: BIOS ayarı önce «{names.get(members[0]['device_id'], '')}» cihazında denenecek, sorun "
                                    f"çıkmazsa kalan {len(members) - 1} cihazda sürecek.")
        general.flush()
        pending = {pool.submit(r.work, t): False for t in free}
        pending.update({pool.submit(r.lead, members): True for members in groups.values()})
        while pending:
            done, _ = wait(pending, return_when=FIRST_COMPLETED)
            for future in done:
                if pending.pop(future):
                    rest, held = future.result()
                    pending.update({pool.submit(r.work, t, held): False for t in rest})
                else:
                    future.result()
