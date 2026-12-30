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

"""Yedek noktası (kullanıcı isteği 2026-12-29; tasarım: tek ve denetlenmiş geri dönüş noktası).

Nokta = aynı damgayı taşıyan tam veritabanı + pano (grafana) dökümü + dosya arşivi ve bir bildirim: nokta-<damga>.json. Bildirim EN SON
yazılır; dosyalar baştan sona okunmadan «sağlam» denmez. Yalnız içindekiler listesine bakmak (pg_restore -l) yetmez: kesik döküm
o denetimden geçer (2026-12-29'da denendi).

backup.sh ve storage-ops.sh çağırır (root):
  zamani <SS:DD> <son deneme>            çıkış 0: günlük yedeğin zamanı geldi (kapalıyken kaçan yedek açılışta telafi edilir)
  yaz <dizin> <damga>                    dosyaları denetler, bildirimi yazar; çıkış 1: bozuk
  buda <dizin> <tür> <adet> <yeni damga> fazla yedekleri siler, adlarını basar
  ozet <dizin>                           {"noktalar": […], "korunan": […]} (summary.sh)
  korunan <dizin>                        silinemeyecek dosya adları (son sağlam nokta)
  artik <dizin>                          dosyası kalmamış bildirimleri siler
  diger <dizin>                          dökümler dışında yedeklerin diskte kapladığı yer, özetin "diger" alanı
  durum <dosya>                          önceki açılışın son sonuçları, kabuk ataması olarak
"""

from __future__ import annotations

import datetime
import glob
import hashlib
import json
import os
import re
import shlex
import subprocess
import sys
import tarfile
import time

DAMGA = re.compile(r"[0-9]{8}-[0-9]{6}")
PARCALAR = {"full": "dump", "grafana": "dump", "files": "tar.gz"}  # noktanın parçaları: önek → uzantı
UYGULAMA = "/opt/ankamon"
GIRIS_ANAHTARI = "/data/ssh/ankamon_ed25519.pub"
KAYNAKLAR = ("plan", "elle", "geri-donus")  # nokta nasıl alındı; geri-donus: geri dönmeden önceki durum (worker/ankamon/restorepoint)
GERI_DONUS_GUN = 7  # geri dönmeden önce alınan nokta bu süre budanmaz: pişman olan ona dönebilsin
SAATI_ILERI = 120  # son deneme bundan çok ilerideyse saat geri alınmıştır; o kayda bakılmaz (sn)


# ------------------------------------------------------------------ zaman

def zamani_geldi(saat: str, son_deneme: float, simdi: float, gunler: str = "1234567") -> bool:
    """Planlanan son an (seçili hafta günlerinde o saat) son denemeden sonraysa yedek alınır. gunler: 1=Pzt … 7=Paz."""
    if son_deneme > simdi + SAATI_ILERI:
        return True
    an = datetime.datetime.fromtimestamp(simdi)
    ss, dd = map(int, saat.split(":"))
    plan = an.replace(hour=ss, minute=dd, second=0, microsecond=0)
    while plan > an or str(plan.isoweekday()) not in (gunler or "1234567"):
        plan -= datetime.timedelta(days=1)
    return son_deneme < plan.timestamp()


# ------------------------------------------------------------------ dosyalar

def damgasi(ad: str, onek: str, uzanti: str) -> str | None:
    m = re.fullmatch(rf"{onek}-({DAMGA.pattern})\.{re.escape(uzanti)}", ad)
    return m.group(1) if m else None


def damgalar(dizin: str, onek: str, uzanti: str) -> list[str]:
    """Türün dosya damgaları, yeniden eskiye."""
    bulunan = (damgasi(ad, onek, uzanti) for ad in os.listdir(dizin))
    return sorted((d for d in bulunan if d), reverse=True)


def bildirimler(dizin: str) -> list[dict]:
    """Okunabilen bildirimler, yeniden eskiye."""
    out = []
    for damga in damgalar(dizin, "nokta", "json"):
        try:
            with open(os.path.join(dizin, f"nokta-{damga}.json"), encoding="utf-8") as f:
                veri = json.load(f)
        except (OSError, ValueError):
            continue
        if isinstance(veri, dict) and veri.get("damga") == damga and isinstance(veri.get("dosyalar"), list):
            out.append(veri)
    return out


def eksikler(dizin: str, nokta: dict) -> list[str]:
    """Silinmiş ya da boyutu değişmiş parçalar."""
    out = []
    for d in nokta["dosyalar"]:
        try:
            if os.path.getsize(os.path.join(dizin, d["ad"])) != d["boyut"]:
                out.append(d["ad"])
        except OSError:
            out.append(d["ad"])
    return out


def saglam(dizin: str, nokta: dict) -> bool:
    return bool((nokta.get("denetim") or {}).get("saglam")) and not eksikler(dizin, nokta)


def ileri(damga: str) -> bool:
    """Damga şimdiden ileride: alınırken saat yanlıştı. Seçimlerde «en yeni» sayılırsa sonraki bütün yedekleri gölgeler."""
    return damga > time.strftime("%Y%m%d-%H%M%S", time.localtime(time.time() + SAATI_ILERI))


def son_saglam(dizin: str, kosul=lambda n: True) -> dict | None:
    """En yeni sağlam nokta. İleri tarihli olan yalnız başkası yoksa (saat şu an geri de kalmış olabilir)."""
    uygun = [n for n in bildirimler(dizin) if kosul(n) and saglam(dizin, n)]
    return next((n for n in uygun if not ileri(n["damga"])), uygun[0] if uygun else None)


def korunan(dizin: str) -> list[str]:
    nokta = son_saglam(dizin)
    return [d["ad"] for d in nokta["dosyalar"]] if nokta else []


# ------------------------------------------------------------------ denetim ve bildirim

def ozeti(yol: str) -> str:
    h = hashlib.sha256()
    with open(yol, "rb") as f:
        while parca := f.read(1 << 20):
            h.update(parca)
    return h.hexdigest()


def bozuklugu(yol: str) -> str:
    """Dosyayı baştan sona okur; sağlamsa boş metin, değilse neden."""
    if yol.endswith(".dump"):
        r = subprocess.run(["pg_restore", "-f", "/dev/null", yol], capture_output=True, text=True, errors="replace")
        return "" if r.returncode == 0 else (r.stderr.strip().splitlines() or ["okunamadı"])[-1]
    # tarfile gzip'in sağlama toplamına bakmaz, bozuk başlığı da arşivin sonu sayar: önce sıkıştırma baştan sona denetlenir.
    r = subprocess.run(["gzip", "-t", yol], capture_output=True, text=True, errors="replace")
    if r.returncode:
        return f"arşiv bozuk: {(r.stderr.strip().splitlines() or ['okunamadı'])[-1]}"
    try:
        with tarfile.open(yol, "r|gz") as arsiv:
            adet = sum(1 for _ in arsiv)
        return "" if adet else "arşiv boş"
    except (tarfile.TarError, OSError, EOFError) as e:
        return f"arşiv okunamadı: {e}"


def oku_json(yol: str) -> dict:
    try:
        with open(yol, encoding="utf-8") as f:
            veri = json.load(f)
        return veri if isinstance(veri, dict) else {}
    except (OSError, ValueError):
        return {}


def surumler() -> dict:
    """Noktayı alan kodun sürümü: geri dönerken «önce Ankamon'u güncelleyin» ve «şu eklenti kurulu değil» diyebilmek için."""
    damga = oku_json(f"{UYGULAMA}/surum-damgasi.json")
    ekler = {}
    for yol in sorted(glob.glob(f"{UYGULAMA}/ext/*/extension.json")):
        dizin = os.path.dirname(yol)
        ekler[os.path.basename(dizin)] = {"baslik": oku_json(yol).get("title", ""),
                                          "commit": oku_json(f"{dizin}/.installed").get("commit", "")}
    return {"ankamon": {k: damga.get(k, "") for k in ("version", "commit")}, "eklentiler": ekler}


VERITABANI = """SELECT json_build_object(
  'postgresql', current_setting('server_version'),
  'timescaledb', (SELECT extversion FROM pg_extension WHERE extname = 'timescaledb'),
  'gocler', (SELECT json_agg(name ORDER BY name) FROM schema_migrations),
  'boyut', pg_database_size('ankamon'),
  'satirlar', json_build_object('users', (SELECT count(*) FROM users), 'devices', (SELECT count(*) FROM devices),
    'net_devices', (SELECT count(*) FROM net_devices), 'jobs', (SELECT count(*) FROM jobs)))"""


def veritabani_bilgisi() -> dict:
    """Sürümler, uygulanmış göçler ve satır sayıları (dökümden hemen sonra sayılır; döküm sürerken eklenenler kadar fazla olabilir)."""
    r = subprocess.run(["psql", "-d", "ankamon", "-X", "-Atq", "-c", VERITABANI], capture_output=True, text=True, errors="replace")
    try:
        return json.loads(r.stdout) if r.returncode == 0 else {}
    except ValueError:
        return {}


def anahtar_izi() -> str:
    """Cihazlara giriş anahtarının izi: yedek başka bir Ankamon kurulumundan mı, geri dönerken buna bakılır."""
    try:
        with open(GIRIS_ANAHTARI, encoding="ascii") as f:
            return hashlib.sha256(f.read().split()[1].encode()).hexdigest()[:16]
    except (OSError, IndexError):
        return ""


def yaz(dizin: str, damga: str) -> tuple[bool, str]:
    dosyalar, hatalar = [], []
    for onek, uzanti in PARCALAR.items():
        ad = f"{onek}-{damga}.{uzanti}"
        yol = os.path.join(dizin, ad)
        if not os.path.isfile(yol):
            if onek != "files":  # dosya yedeği kapalı olabilir; bildirimde görünür
                hatalar.append(f"{ad}: yok")
            continue
        neden = bozuklugu(yol)
        if neden:
            hatalar.append(f"{ad}: {neden}")
        dosyalar.append({"ad": ad, "tur": onek, "boyut": os.path.getsize(yol), "sha256": ozeti(yol)})
    bildirim = {
        "bicim": 1, "damga": damga, "alindi": int(time.time()), "dosyalar": dosyalar, "anahtar_izi": anahtar_izi(),
        "kaynak": os.environ.get("NOKTA_KAYNAK") if os.environ.get("NOKTA_KAYNAK") in KAYNAKLAR else "plan",
        "dosya_deposu": any(d["tur"] == "files" for d in dosyalar),
        "denetim": {"saglam": not hatalar, "zaman": int(time.time()), "ileti": "; ".join(hatalar)[:500]},
        "surumler": surumler(), "veritabani": veritabani_bilgisi(),
        "saklama_gun": {k: os.environ.get(k, "") for k in ("METRICS_RAW_DAYS", "METRICS_5M_DAYS", "METRICS_1H_DAYS", "LOG_DAYS")},
    }
    bildirim_yaz(dizin, bildirim)
    return not hatalar, bildirim["denetim"]["ileti"]


def bildirim_yaz(dizin: str, bildirim: dict) -> None:
    yol = os.path.join(dizin, f"nokta-{bildirim['damga']}.json")
    with open(os.open(yol + ".tmp", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
        json.dump(bildirim, f, ensure_ascii=False, indent=1)
        f.flush()
        os.fsync(f.fileno())
    os.replace(yol + ".tmp", yol)


# ------------------------------------------------------------------ yeniden denetim

def bozuk_isaretle(dizin: str, damga: str, neden: str) -> None:
    for n in bildirimler(dizin):
        if n["damga"] == damga:
            bildirim_yaz(dizin, n | {"denetim": {"saglam": False, "zaman": int(time.time()), "ileti": neden[:500]}})


def yeniden_denetle(dizin: str) -> str:
    """Denetimi en eski olan sağlam noktanın dosyalarını yeniden okur: diskte sonradan bozulan yedek, dönülmek istendiği gün değil bugün anlaşılsın.
    Her tam yedekte bir nokta; hepsine sırayla gelinir. Bozuksa nedeni döner, nokta artık sağlam sayılmaz."""
    sirada = min((n for n in bildirimler(dizin) if saglam(dizin, n)), key=lambda n: (n["denetim"].get("zaman") or 0, n["damga"]), default=None)
    if sirada is None or time.time() - (sirada["denetim"].get("zaman") or 0) < 43200:
        return ""
    for d in sirada["dosyalar"]:
        try:
            tamam = ozeti(os.path.join(dizin, d["ad"])) == d["sha256"]
        except OSError:
            tamam = False
        if not tamam:
            bozuk_isaretle(dizin, sirada["damga"], f"{d['ad']} diskte sonradan bozulmuş")
            return f"yedek noktası {sirada['damga']} artık sağlam değil: {d['ad']} diskte bozulmuş"
    bildirim_yaz(dizin, sirada | {"denetim": sirada["denetim"] | {"zaman": int(time.time())}})
    return ""


# ------------------------------------------------------------------ saklama

def kapali_mi(gun: datetime.date, kapali: str) -> bool:
    """Kurum o gün çalışmıyor mu. Metnin biçimi: policy.py."""
    for parca in filter(None, kapali.split(",")):
        ilk, _, son = parca.partition(":")
        if parca == str(gun.isoweekday()) or parca == f"{gun:%m-%d}" or (son and ilk <= gun.isoformat() <= son):
            return True
    return False


def gun_penceresi(gun: int, kapali: str, bugun: datetime.date, en_cok: int) -> int:
    """Bugünden geriye `gun` çalışılan günü içine alan gün sayısı (dosya zamanıyla silinen ev dizini yedekleri için)."""
    n = sayilan = 0
    while sayilan < gun and n < en_cok:
        sayilan += not kapali_mi(bugun - datetime.timedelta(days=n), kapali)
        n += 1
    return n


def saklanan_gunler(gunler, gun: int, kapali: str = "") -> set[str]:
    """Yedeği olan son `gun` çalışılan gün (kullanıcı isteği 2026-12-30: «son 3 güne kurumun çalışmadığı günler dahil değildir»). Aradaki
    kapalı günlerin yedekleri onların yerini almaz, ayrıca kalır; uzun tatilde disk dolmasın diye onların da yalnız son `gun` tanesi."""
    gun = max(gun, 1)
    sirali = sorted(set(gunler), reverse=True)
    kapali_olan = {g for g in sirali if kapali_mi(datetime.datetime.strptime(g, "%Y%m%d").date(), kapali)} if kapali else set()
    acik = [g for g in sirali if g not in kapali_olan][:gun]
    ara = [g for g in sirali if g in kapali_olan and (len(acik) < gun or g > acik[-1])][:gun]
    return {*acik, *ara}


def saklanacak(damgalar_: list[str], gun: int, saglamlar: set[str] | None = None, kapali: str = "") -> set[str]:
    """Saklanan günlerin (saklanan_gunler) her birinden en yeni (sağlam) yedek ve en yeni birkaç yedek kalır. Elle art arda alınan yedekler
    eski günleri silmez (kullanıcı isteği 2026-12-29, güvenlik denetimi). İleri tarihliler kalır ama güne sayılmaz: saat geri kalmışsa
    hepsi sağlam yedek olabilir."""
    gelecek = {d for d in damgalar_ if ileri(d)}
    sirali = sorted(set(damgalar_) - gelecek, reverse=True)
    gunler: dict[str, str] = {}
    for d in sirali:
        g = d[:8]
        if g not in gunler or (saglamlar and gunler[g] not in saglamlar and d in saglamlar):
            gunler[g] = d
    return {gunler[g] for g in saklanan_gunler(gunler, gun, kapali)} | set(sirali[:min(3, max(gun, 1))]) | gelecek


def buda(dizin: str, tur: str, gun: int, yeni: str, kapali: str = "") -> list[str]:
    """Türün saklanan günlerdeki yedekleri kalır; tam yedekte günde bir (saklanacak), ötekilerde o günlerin hepsi. Yeni alınan (saat geri gitmiş
    olsa da) ve son sağlam nokta silinmez; noktanın parçaları tam yedekle birlikte yaşar: pano ve dosya yedeklerinin kendi günü onları silmez."""
    hepsi = bildirimler(dizin)
    noktalar = {n["damga"] for n in hepsi}
    nokta = son_saglam(dizin)
    taze = time.time() - GERI_DONUS_GUN * 86400
    guvenlik = {n["damga"] for n in hepsi if n.get("kaynak") == "geri-donus" and n.get("alindi", 0) > taze and n["damga"] != yeni}
    kalsin = {yeni} | ({nokta["damga"]} if nokta else set())
    uzanti = PARCALAR.get(tur, "dump")
    adaylar = damgalar(dizin, tur, uzanti)
    if tur != "full":
        adaylar = [d for d in adaylar if d not in noktalar and not ileri(d)]
        kalan_gunler = saklanan_gunler({d[:8] for d in adaylar}, gun, kapali)
        kalsin |= {d for d in adaylar if d[:8] in kalan_gunler}
    else:
        adaylar = [d for d in adaylar if d not in guvenlik]   # sayıya da girmez: olağan yedekleri eritmesin
        kalsin |= saklanacak(adaylar, gun, {n["damga"] for n in hepsi if saglam(dizin, n)}, kapali)
    silinen = []
    for damga in adaylar:
        if damga in kalsin:
            continue
        adlar = [f"{tur}-{damga}.{uzanti}"]
        if tur == "full" and damga in noktalar:
            adlar = [f"nokta-{damga}.json"] + [f"{o}-{damga}.{u}" for o, u in PARCALAR.items()]
        for ad in adlar:
            try:
                os.remove(os.path.join(dizin, ad))
                silinen.append(ad)
            except FileNotFoundError:
                pass
    return silinen


def artik(dizin: str) -> list[str]:
    """Bütün parçaları elle silinmiş noktanın bildirimi de gider."""
    silinen = []
    for n in bildirimler(dizin):
        if not any(os.path.exists(os.path.join(dizin, d["ad"])) for d in n["dosyalar"]):
            os.remove(os.path.join(dizin, f"nokta-{n['damga']}.json"))
            silinen.append(f"nokta-{n['damga']}.json")
    return silinen


def ozet(dizin: str) -> dict:
    noktalar = []
    for n in bildirimler(dizin):
        eksik = eksikler(dizin, n)
        denetim = n.get("denetim") or {}
        noktalar.append({
            "damga": n["damga"], "alindi": n.get("alindi", 0), "ileri": ileri(n["damga"]), "boyut": sum(d["boyut"] for d in n["dosyalar"]),
            "saglam": bool(denetim.get("saglam")) and not eksik, "dosya_deposu": bool(n.get("dosya_deposu")),
            "ileti": f"silinmiş ya da değişmiş: {', '.join(eksik)}" if eksik else denetim.get("ileti", ""),
            "kaynak": n.get("kaynak", "plan"), "satirlar": (n.get("veritabani") or {}).get("satirlar") or {},
            "surum": ((n.get("surumler") or {}).get("ankamon") or {}).get("version", ""),
            "eklentiler": sorted((n.get("surumler") or {}).get("eklentiler") or {}),
        })
    return {"noktalar": noktalar, "korunan": korunan(dizin)}


# ------------------------------------------------------------------ Disk kullanımı ▸ Yedekler: dökümlerin dışında kalanlar

EV_DIZINLERI = "/data/home-backups"
GERI_DONUS = "/data/restore"
LISTEDE = (".dump", ".tar.gz")   # summary.sh'ın "files" listesine aldıkları


def yer(yol: str) -> int:
    """Dosyanın ya da ağacın diskte kapladığı bayt (bağlantılar izlenmez)."""
    if os.path.islink(yol) or not os.path.isdir(yol):
        try:
            return os.lstat(yol).st_size
        except OSError:
            return 0
    return sum(yer(os.path.join(kok, ad)) for kok, _, adlar in os.walk(yol) for ad in adlar)


def diger(dizin: str) -> list[dict]:
    """Yedeklerin özet listesinde olmayan her şeyi: nokta bildirimleri, tanınmayan dosyalar, ev dizini yedekleri, geri dönmek
    için açılan yedekler (kullanıcı isteği 2026-12-30: Disk kullanımı'nda Sistem ▸ Yedekler'in bütün dosyaları görünsün)."""
    out = []

    def ekle(tur: str, ad: str, yol: str) -> None:
        try:
            zaman = int(os.stat(yol).st_mtime)
        except OSError:
            return   # bu arada silindi
        out.append({"tur": tur, "name": ad, "bytes": yer(yol), "mtime": zaman})

    for ad in sorted(os.listdir(dizin)):
        if not ad.endswith(LISTEDE) and ad != "son-sonuclar.json" and os.path.isfile(os.path.join(dizin, ad)):
            ekle("nokta" if damgasi(ad, "nokta", "json") else "other", ad, os.path.join(dizin, ad))
    for tur, kok in (("home", EV_DIZINLERI), ("opened", f"{GERI_DONUS}/acilan"), ("opened", f"{GERI_DONUS}/gelen"), ("opened", f"{GERI_DONUS}/is")):
        for ad in sorted(os.listdir(kok)) if os.path.isdir(kok) else []:
            if tur != "home" or re.fullmatch(r"job-[0-9]+", ad):
                ekle(tur, ad, os.path.join(kok, ad))
    return out


# ------------------------------------------------------------------ son sonuçlar (yeniden başlatınca silinmesin)

def durum(dosya: str) -> list[str]:
    veri, out = oku_json(dosya), []
    for tur in ("config", "full", "files", "home"):
        s = veri.get(tur)
        if isinstance(s, dict) and isinstance(s.get("at"), int) and s["at"] > 0:
            out.append(f"{tur}_AT={s['at']} {tur}_OK={1 if s.get('ok') else 0} {tur}_MSG={shlex.quote(str(s.get('message') or ''))}")
    return out


def main(a: list[str]) -> int:
    komut = a[0] if a else ""
    if komut == "zamani":
        return 0 if zamani_geldi(a[1], float(a[2]), time.time(), *a[3:4]) else 1
    if komut == "yaz" and DAMGA.fullmatch(a[2]):
        tamam, ileti = yaz(a[1], a[2])
        print(ileti or "denetlendi")
        return 0 if tamam else 1
    if komut == "yeniden-denetle":
        print(yeniden_denetle(a[1]))
    elif komut == "buda" and a[2] in ("config", *PARCALAR):
        print("\n".join(buda(a[1], a[2], int(a[3]), a[4], *a[5:6])))
    elif komut == "ozet":
        print(json.dumps(ozet(a[1]), ensure_ascii=False)[1:-1])
    elif komut == "korunan":
        print("\n".join(korunan(a[1])))
    elif komut == "artik":
        print("\n".join(artik(a[1])))
    elif komut == "diger":
        print(json.dumps({"diger": diger(a[1])}, ensure_ascii=False)[1:-1])
    elif komut == "durum":
        print("\n".join(durum(a[1])))
    else:
        print(__doc__, file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
