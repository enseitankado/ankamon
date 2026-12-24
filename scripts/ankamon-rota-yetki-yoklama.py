#!/usr/bin/env python3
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

"""Rota erişim denetimi — DİNAMİK yoklama (kullanıcı isteği 2026-11-27; statik eşi: scripts/ankamon-rota-yetki-denetimi.py).

Çalışan bir Ankamon backend'ine karşı rota tablosundaki (çekirdek + ext/*/backend/routes.php) BÜTÜN rotaları verilen
kişilerle çağırır ve erişim düzeyinden beklenen sonucu denetler:
  - oturumsuz (anonim): 'public' dışındaki her rota 401;
  - 'admin' rotaları: yönetici olmayan her kişiye 403;
  - atom rotaları: atomu olmayana 403, olana yetki reddi YOK (GET'te 401/403 dönmemeli);
  - 'user' rotaları: oturum yeter; iç denetimli olanlar (IC_DENETIM; eklentininkiler ext/<ad>/backend/rota-yetki-izinleri.json'da
    "tur": "ic" ve "atomlar": [...] ile — en az biri gerekir) atoma göre; atom rotasında işleyicinin istediği ek yetkiler
    EK_ATOMLAR'da (eklentininkiler aynı dosyada "ek_atomlar": [[...]] ile);
  - nginx auth_request uçları (/api/auth/screen …): atoma göre 200/403; kısıtlı (varlık grubu) kişide X-Original-URI ile
    kapsam içi/dışı cihaz adresleri (--kapsam İÇ,DIŞ);
  - POST /api/jobs: bilinmeyen görev türü reddedilir; cihazsız görev matrisinde atomu olmayana 403, olana 400 (cihaz
    seçilmedi — görev YAZILMAZ).
Yetkisi OLAN kişide değiştiren yöntemler (POST/PUT/PATCH/DELETE) hiç gönderilmez (veri değişmesin); yalnız ret beklenen
istekler gönderilir. --yalniz-get ile hiçbir değiştiren istek gönderilmez (canlı sunucuya karşı güvenli kip).

Kişiler dosyası (JSON): [{"ad": "yok", "cerez": "<ankamon_sid>", "atomlar": [], "kisitli": false}, ...]; "cerez" boş =
anonim; "yonetici": true = yönetici (her rota izinli, değiştiren gönderilmez). --pasif-eklenti <ad>: sunucuda kapalı eklentinin
rotaları herkese 403 beklenir (Router), ['pasifken' => true] işaretli yönetici uçları hariç. Kişiler/oturumlar GEÇİCİ veritabanında hazırlanır (canlıda kullanıcı açmayın);
"screen", "logs" ya da "logs.manage" yetkili kişiye ekran izleme onayı satırı da yazılır (privacy_notice_dismissals «screen-monitoring»),
yoksa cihaz ekranı gösteren uçlar (/api/auth/screen, /api/screenshots/{id}/image, screenshot görevi …) 403 döner (Core\\ScreenConsent).

Örnekler:
  # geçici backend (ayrı konteyner + geçici veritabanı):
  python3 scripts/ankamon-rota-yetki-yoklama.py --temel http://127.0.0.1:18091 --kisiler kisiler.json --kapsam 901,902
  # canlı, yalnız GET, oturumsuz (kullanıcı/oturum gerekmez, hiçbir şey yazılmaz):
  python3 scripts/ankamon-rota-yetki-yoklama.py --temel https://127.0.0.1 --yalniz-get
Çıkış kodu 0 = beklenenle uyumlu, 1 = uyumsuzluk var.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import importlib.util
import json
import re
import ssl
import sys
import urllib.error
import urllib.request
from pathlib import Path

KOK = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("ankamon_rota_yetki_denetimi", KOK / "scripts/ankamon-rota-yetki-denetimi.py")
statik = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(statik)

# 'user' düzeyinde ama işleyicide atom denetimi olan uçlar: en az biri gerekir. Liste listesi = her alt listeden en az biri
# (ör. bulgu yolu VE sekme yetkisi — kullanıcı isteği 2026-12-10).
IC_DENETIM = {
    "GET /api/device-health": [["anomalies", "diagnose"], ["anomalies.status", "anomalies.kinds"]],
    "GET /api/network/locations": ["network", "devices", "demirbas"],
    "PUT /api/auth/privacy-notice": ["screen", "logs", "logs.manage"],
    "GET /api/enroll": ["devices.enroll", "devices.manage", "devices.unenroll"],
}
# İşleyici önce gövdeyi doğruluyorsa (400), yetki reddini görmek için geçerli gövde gerekir.
GOVDELER = {"PUT /api/auth/privacy-notice": {"key": "screen-monitoring"}}
# Rota atomuna EK olarak işleyicinin istediği yetkiler (her alt listeden en az biri): rota bulgu yolunu, işleyici sekme
# yetkisini denetler (Sağlık sekmeleri — kullanıcı isteği 2026-12-10).
EK_ATOMLAR = {
    "GET /api/anomalies": [["anomalies.history", "anomalies.reports"]],
    "GET /api/diagnose": [["anomalies.reports"]],
    "GET /api/diagnose/latest": [["anomalies.reports"]],
    "GET /api/diagnose/{id}": [["anomalies.reports"]],
    "GET /api/screenshots/{id}/image": [["screen"]],  # geçmiş ekran görüntüsü de ekran izlemedir (yetki denetimi 2026-12-24)
}
# Varlık erişimi gruplarla sınırlı kullanıcıya bilerek kapalı (tüm cihazların toplu verisi; ret = güvenli yön).
KISITLIYA_KAPALI = {
    "GET /api/metrics/info",  # Ölçüm bilgisi: tüm cihazların seri/sıkıştırma istatistiği; kapsamlı rol tabloyu okuyamaz → 403
    # Denetim türleri ayarları bütün tesisi etkiler (AnomaliesApi::requireFacilityWide).
    "PUT /api/anomaly-kinds", "GET /api/after-hours-watch", "PUT /api/after-hours-watch", "PUT /api/diagnose/interval",
    "GET /api/storage/metrics",  # bütün tesisin sensör özeti (MetricStatsApi)
}
# nginx auth_request uçları → gereken atom (grafana ayrıca kısıtsız kapsam ister).
AUTH_ISTEGI = {
    "/api/auth/grafana": "metrics", "/api/auth/shell": "shell", "/api/auth/devproxy": "network",
    "/api/auth/screen": "screen", "/api/auth/cast": "cast", "/api/auth/taskmgr": "taskmgr", "/api/auth/chat": "devices.chat",
    "/api/auth/filemanager": "filemanager", "/api/auth/home-restore": "devices.restore",
    # Dizin seçici: dosya yöneticisi ya da eklentinin Core\\DirPicker::allow ile eklediği yetki (antivirüs: antivirus.scan).
    "/api/auth/dirpicker": ["filemanager", "antivirus.scan"],
}
# Kapsam yoklaması: uç → cihaz kimliği taşıyan asıl adres kalıpları ({id}); son ikisi normalleştirme tuzakları.
KAPSAM_ADRESLERI = {
    "/api/auth/screen": ["/screen/ws/{id}", "/screen/ws/audio/{id}", "/screen/ws/perf/{id}"],
    "/api/auth/taskmgr": ["/screen/ws/taskmgr/{id}"],
    "/api/auth/chat": ["/screen/ws/chat/{id}?x=1"],
    "/api/auth/cast": ["/cast/ws/perf/{id}"],
    "/api/auth/filemanager": ["/filemanager-mount/mount/{id}", "/filemanager-mount//mount/{id}",
                              "/filemanager-mount/x/../mount/{id}", "/filemanager-mount/mount/%3{d}"],
}
# Cihazda iş yapan soketler: varlık grubunda en az «Yönetme» düzeyi ister (kişinin "duzey"i 1 ise ret beklenir).
KAPSAM_YONETME = {"/api/auth/taskmgr", "/api/auth/chat", "/api/auth/cast", "/api/auth/filemanager"}
# Cihazsız görev matrisi: tür → atomlardan biri (spec cihaz denetiminden ÖNCE yetkiyi sorar; cihaz yoksa 400, görev yazılmaz).
GOREV_MATRISI = {
    "wol": ["power"], "whoami": ["screen"], "wake": ["screen"], "sleep": ["screen"], "facts": ["devices", "screen"],
    "diagnose": [["diagnose"], ["anomalies.reports.manage"]], "anomaly_scan": [["anomalies"], ["anomalies.reports.manage"]],
    "screen_lock": ["screen.lock"], "cast_stop": ["cast"], "screenshot": ["screen.screenshot"],
    "relay_stop": ["screen.relay"], "home_sizes": ["devices.backup"], "password_status": ["devices.passwords"],
    "accounts": ["devices.login", "devices.backup", "devices.users", "devices.passwords"],
}

_SSL = ssl.create_default_context()
_SSL.check_hostname = False
_SSL.verify_mode = ssl.CERT_NONE  # yerel sunucunun kendi imzalı sertifikası


def istek(temel: str, metod: str, yol: str, cerez: str, govde: dict | None = None, baslik: dict | None = None):
    veri = json.dumps(govde or {}).encode() if metod != "GET" else None
    h = {"X-Requested-With": "ankamon", "Content-Type": "application/json"}
    if cerez:
        h["Cookie"] = f"ankamon_sid={cerez}"
    h.update(baslik or {})
    r = urllib.request.Request(temel + yol, data=veri, method=metod, headers=h)
    try:
        with urllib.request.urlopen(r, timeout=30, context=_SSL) as y:
            return y.status, y.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()
    except Exception as e:  # bağlantı hatası
        return 0, str(e).encode()


def _auth_atomlari(uc: str) -> list:
    """AUTH_ISTEGI değeri tek atom ya da (en az biri yeter) atom listesi."""
    v = AUTH_ISTEGI[uc]
    return list(v) if isinstance(v, list) else [v]


def sahip(kisi: dict, atomlar: list) -> bool:
    """atomlar: düz liste = en az biri; liste listesi = her alt listeden en az biri."""
    if atomlar and all(isinstance(a, list) for a in atomlar):
        return all(sahip(kisi, grup) for grup in atomlar)
    return bool(kisi.get("yonetici")) or any(statik.atom(a) in {statik.atom(x) for x in kisi["atomlar"]} for a in atomlar)


def eklenti_denetimleri(ext: Path | None) -> tuple[dict[str, list], dict[str, list]]:
    """Eklentinin işleyicide yaptığı atom denetimleri, ext/<ad>/backend/rota-yetki-izinleri.json'dan (çekirdek eklenti yollarını
    bilmez — 2026-12-10: Mimari «mimari», Arıza künyesi sekme yetkisi; yoklama bunları bilmeden yanlış uyumsuzluk veriyordu):
      - "tur": "ic" + "atomlar": 'user' düzeyindeki uç → IC_DENETIM (en az biri; liste listesi = her alt listeden en az biri);
      - "ek_atomlar": atom rotasında işleyicinin rota atomuna EK istediği → EK_ATOMLAR (her alt listeden en az biri);
      - "kisitliya_kapali": true = varlık erişimi gruplarla sınırlı kişide 403 → KISITLIYA_KAPALI."""
    ic: dict[str, list] = {}
    ek: dict[str, list] = {}
    for f in sorted(ext.glob("*/backend/rota-yetki-izinleri.json")) if ext else []:
        for anahtar, v in json.loads(f.read_text(encoding="utf-8")).items():
            if not isinstance(v, dict):
                continue
            if v.get("tur") == "ic" and v.get("atomlar"):
                ic[anahtar] = v["atomlar"]
            if v.get("ek_atomlar"):
                ek[anahtar] = v["ek_atomlar"]
            if v.get("kisitliya_kapali"):
                KISITLIYA_KAPALI.add(anahtar)
    return ic, ek


def rotalar(ext: Path | None) -> list[dict]:
    ic, ek = eklenti_denetimleri(ext)
    IC_DENETIM.update({k: v for k, v in ic.items() if k not in IC_DENETIM})
    EK_ATOMLAR.update({k: v for k, v in ek.items() if k not in EK_ATOMLAR})
    dosyalar = [KOK / "backend/config/routes.php"] + (sorted(ext.glob("*/backend/routes.php")) if ext else [])
    out = []
    for d in dosyalar:
        for r in statik.rotalari_oku(d)[0]:
            r["ext"] = d.parent.parent.name if d.parent.name == "backend" and d.parent.parent.parent != KOK else None
            r["pasifken"] = bool(statik.PASIFKEN_RE.search(r.get("o") or ""))
            out.append(r)
    return out


def beklenti(r: dict, kisi: dict, pasif: frozenset = frozenset()) -> str:
    """'ret' (401/403), 'izin' (yetki reddi olmamalı) ya da 'atla'."""
    anahtar, erisim = f"{r['m']} {r['p']}", r["a"]
    if r.get("ext") in pasif and not r.get("pasifken") and erisim != "public":
        return "ret"  # pasif eklenti: Router 403 (yönetici dahil); 'pasifken' işaretli yönetici uçları hariç
    if kisi.get("yonetici") and kisi["cerez"]:
        return "izin" if erisim != "public" or r["p"] in AUTH_ISTEGI else "atla"
    if erisim == "public":
        if r["p"] in AUTH_ISTEGI:
            if not kisi["cerez"]:
                return "ret"
            ok = sahip(kisi, _auth_atomlari(r["p"])) and not (r["p"] == "/api/auth/grafana" and kisi.get("kisitli"))
            return "izin" if ok else "ret"
        return "atla"
    if not kisi["cerez"]:
        return "ret"
    # settings.* tesis genelidir (Core/SettingsAccess): varlık erişimi gruplarla sınırlı kişide geçmez.
    if (anahtar in KISITLIYA_KAPALI or erisim.startswith("settings.")) and kisi.get("kisitli"):
        return "ret"
    if erisim in ("user", "locked"):
        return "izin" if anahtar not in IC_DENETIM or sahip(kisi, IC_DENETIM[anahtar]) else "ret"
    if erisim == "admin":
        return "ret"
    return "izin" if sahip(kisi, [erisim]) and all(sahip(kisi, g) for g in EK_ATOMLAR.get(anahtar, [])) else "ret"


def yokla(a) -> int:
    kisiler = json.loads(Path(a.kisiler).read_text()) if a.kisiler else [{"ad": "anonim", "cerez": "", "atomlar": []}]
    ext = Path(a.ext_dizini) if Path(a.ext_dizini).is_dir() else None
    tum = rotalar(ext)
    isler = []
    for r in tum:
        for k in kisiler:
            b = beklenti(r, k, frozenset(a.pasif_eklenti or []))
            if b == "atla" or (r["m"] != "GET" and (b == "izin" or a.yalniz_get)) \
                    or (b == "izin" and any(re.search(x, r["p"]) for x in a.atla or [])):
                continue
            isler.append((r, k, b))

    def calistir(is_):
        r, k, b = is_
        # Router her yol parametresini \d+ ile eşler: {id} dışındakiler de (ör. {shot}) sayıyla doldurulur, yoksa yol
        # eşleşmez ve yetki denetiminden önce 404 döner.
        yol = re.sub(r"\{\w+\}", "999999", r["p"])
        if r["p"] == "/api/auth/devproxy" and b == "izin":
            return r, k, "atla", 0  # imzalı hedef çerezi olmadan 403 döner; atom denetimi ret yönünde yoklanır
        durum, _ = istek(a.temel, r["m"], yol, k["cerez"], GOVDELER.get(f"{r['m']} {r['p']}"))
        return r, k, b, durum

    hatalar, sonuc = [], {}
    with concurrent.futures.ThreadPoolExecutor(a.paralel) as havuz:
        for r, k, b, durum in havuz.map(calistir, isler):
            if b == "atla":
                continue
            anahtar = f"{r['m']} {r['p']}"
            s = sonuc.setdefault(anahtar, {"erisim": r["a"], "izin": 0, "ret": 0, "hata": 0})
            beklenen = ({401} if not k["cerez"] else {403}) if b == "ret" else None
            uygun = durum in beklenen if beklenen else (durum not in (0, 401, 403, 423)
                                                        or (durum == 403 and any(re.search(x, r["p"]) for x in a.ic_ret or [])))
            s["izin" if b == "izin" else "ret"] += 1
            if not uygun:
                s["hata"] += 1
                hatalar.append(f"{anahtar:50} kişi={k['ad']:28} beklenen={'401/403' if b == 'ret' else 'yetki reddi yok'} gelen={durum}")

    # Ankamon logs: kaynaksız olaylar yalnız kısıtsız 'devices'/'network' sahibine (ActivityApi).
    for k in kisiler:
        if not k["cerez"]:
            continue
        durum, govde = istek(a.temel, "GET", "/api/activity", k["cerez"])
        try:
            olay = len(json.loads(govde).get("events", []))
        except ValueError:
            olay = -1
        gormeli = sahip(k, ["devices", "network"]) and not k.get("kisitli")
        if durum != 200 or (olay > 0 and not gormeli):
            hatalar.append(f"GET /api/activity kişi={k['ad']} durum={durum} olay={olay} (görmemeli)")

    # Görev türleri: bilinmeyen tür + cihazsız matris (görev yazılmaz).
    if not a.yalniz_get:
        for k in kisiler:
            if not k["cerez"]:
                continue
            durum, _ = istek(a.temel, "POST", "/api/jobs", k["cerez"], {"type": "ankamon-bilinmeyen-gorev", "device_ids": []})
            if durum != 400:
                hatalar.append(f"POST /api/jobs bilinmeyen tür kişi={k['ad']} gelen={durum} (400 beklenir)")
            for tur, atomlar in GOREV_MATRISI.items():
                durum, _ = istek(a.temel, "POST", "/api/jobs", k["cerez"], {"type": tur, "device_ids": []})
                bek = 400 if sahip(k, atomlar) else 403
                if durum != bek:
                    hatalar.append(f"POST /api/jobs type={tur:16} kişi={k['ad']:28} beklenen={bek} gelen={durum}")

    # Varlık grubu kapsamı: kısıtlı kişide asıl adresteki cihaz (nginx X-Original-URI).
    if a.kapsam:
        ic, dis = (int(x) for x in a.kapsam.split(","))
        for k in [k for k in kisiler if k.get("kisitli")]:
            for uc, kaliplar in KAPSAM_ADRESLERI.items():
                if not sahip(k, _auth_atomlari(uc)):
                    continue
                for kalip in kaliplar:
                    for cihaz, izinli in ((ic, uc not in KAPSAM_YONETME or k.get("duzey", 3) >= 2), (dis, False)):
                        adres = kalip.replace("{id}", str(cihaz)).replace("%3{d}", "%3" + str(cihaz)[0] + str(cihaz)[1:])
                        durum, _ = istek(a.temel, "GET", uc, k["cerez"], baslik={"X-Original-URI": adres})
                        uygun = durum == 200 if izinli else durum in (403, 404)
                        if not uygun:
                            hatalar.append(f"KAPSAM {uc} {adres:40} kişi={k['ad']} beklenen={'200' if izinli else '403/404'} gelen={durum}")
            for cihaz, izinli in ((ic, True), (dis, False)):
                durum, _ = istek(a.temel, "GET", f"/api/devices/{cihaz}", k["cerez"])
                if (durum == 200) != izinli:
                    hatalar.append(f"KAPSAM GET /api/devices/{cihaz} kişi={k['ad']} gelen={durum}")
                # Yalnız kapsam DIŞI cihaza (ret beklenir; görev yazılmaz). board_ids: eski ad, ayrıca yoklanır.
                if not a.yalniz_get and sahip(k, ["power"]) and not izinli:
                    for alan in ("device_ids", "board_ids"):
                        durum, _ = istek(a.temel, "POST", "/api/jobs", k["cerez"], {"type": "wol", alan: [cihaz]})
                        if durum not in (403, 404):
                            hatalar.append(f"KAPSAM POST /api/jobs wol {alan}=[{cihaz}] kişi={k['ad']} gelen={durum} (403/404 beklenir)")

    print(f"{'ROTA':52} {'DÜZEY':18} {'izinli':>6} {'ret':>5} {'HATA':>5}")
    for anahtar, s in sonuc.items():
        print(f"{anahtar:52} {s['erisim']:18} {s['izin']:6} {s['ret']:5} {s['hata'] or '':>5}")
    print(f"\n{len(tum)} rota, {len(kisiler)} kişi, {len(isler)} istek; {len(hatalar)} uyumsuzluk")
    for h in hatalar:
        print("UYUMSUZ:", h)
    return 1 if hatalar else 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--temel", default="http://127.0.0.1:18091", help="backend kök adresi (…/api önü)")
    ap.add_argument("--kisiler", help="kişiler JSON dosyası (yoksa yalnız anonim)")
    ap.add_argument("--ext-dizini", default=str(KOK / "ext"))
    ap.add_argument("--kapsam", help="kısıtlı kişi için 'İÇ,DIŞ' cihaz kimlikleri (devices.id)")
    ap.add_argument("--yalniz-get", action="store_true", help="hiçbir değiştiren istek gönderme (canlıya karşı)")
    ap.add_argument("--paralel", type=int, default=8)
    ap.add_argument("--ic-ret", action="append",
                    help="yetkili kişide de işleyicinin kendi denetimiyle 403 dönebilen yol kalıbı (ör. yalnız sahibe açık uç)")
    ap.add_argument("--atla", action="append",
                    help="yetkili kişide ÇAĞRILMAYACAK yol kalıbı (düzenli ifade; ör. dış ağa çıkan GET uçları), tekrarlanabilir")
    ap.add_argument("--pasif-eklenti", action="append",
                    help="sunucuda KAPALI olan eklenti: rotaları 403 beklenir ('pasifken' hariç; tekrarlanabilir)")
    a = ap.parse_args()
    if not re.match(r"^https?://", a.temel):
        ap.error("--temel http(s)://… olmalı")
    return yokla(a)


if __name__ == "__main__":
    sys.exit(main())
