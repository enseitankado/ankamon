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

"""Ankamon lisans başlığı aracı: dosyalara AGPL-3.0-or-later SPDX/telif başlığı ekler ya da denetler.

    ankamon-lisans-basligi.py --ekle    [dosya…]   başlıksız dosyaya başlık, yalnız telif satırı eksik olana o satırı
                                                   ekler (dosya yoksa: tüm git dosyaları)
    ankamon-lisans-basligi.py --denetle [dosya…]   başlığı, telif satırı eksik ya da lisansı yanlış dosya varsa nedeniyle
                                                   listeler, çıkış kodu 1 (pre-commit/CI)

Dosya başlığında GitHub'daki `reuse lint`in reddettiği her şeyi denetim de reddeder (kullanıcı isteği 2027-01-01): eskiden
yalnız lisans satırının varlığına bakıyordu, telifi eksik ya da lisansı yanlış dosya ancak GitHub'da düşüyordu.

Neden ayrı araç: `reuse annotate` Türkçe tam bildirimi, PHP'de `<?php`'den sonra, HTML'de doctype'tan sonra,
Dockerfile ayrıştırıcı yönergesinden (`# syntax=`) sonra yerleştirme ve ";" yorumlu ini dosyaları gibi
kurallarımızı tek seferde uygulamıyor. Yorum taşıyamayan dosyalar (JSON, sertifika, yama, .gitkeep) burada
atlanır, lisansları kökteki REUSE.toml'dadır — `reuse lint` ikisini birlikte doğrular.

Tam başlık ana program kodunda (py/php/js/sh, ≥ ANKAMON_TAM_BASLIK_ESIGI satır, actions/ dışı); kısa
SPDX başlığı yapılandırma, SQL, CSS, belge ve tahtaya gönderilen actions/ betiklerinde.
Telif yılı dosyanın ilk git commit yılıdır; sonraki yıllarda değişmişse aralık ("2026-2027").
"""
# REUSE-IgnoreStart — aşağıdaki SPDX dizgileri üretilecek başlıklardır, bu dosyanın değil.
import fnmatch
import os
import re
import subprocess
import sys
import time
import tomllib

# Eklenti depoları (ext/<ad>) aynı aracı kendi proje satırı ve adresiyle kullanır (ortam değişkenleri).
ANKAMON_PROJE_SATIRI = os.environ.get(
    "ANKAMON_PROJE_SATIRI", "Ankamon — Ağ Varlıkları İzleme ve Yönetim Merkezi")
ANKAMON_TELIF_SAHIBI = "Özgür Koca <ozgurkoca@gmail.com>"
ANKAMON_DEPO_URL = os.environ.get("ANKAMON_DEPO_URL", "https://github.com/enseitankado/ankamon")
ANKAMON_SPDX = "AGPL-3.0-or-later"
ANKAMON_TAM_BASLIK_ESIGI = 40  # satır; daha kısa yardımcı dosyalar kısa başlık alır
ANKAMON_BASLIK_ALANI = 40  # satır; başlık dosyanın başında aranır

# `reuse lint` 6.2'nin telif ve lisans satırı kalıpları (copyright.py, extract.py); yoksayma bloğu da onunki gibi atlanır.
_TELIF_SATIRI = re.compile(
    r"(?:SPDX-(?:File|Snippet)CopyrightText:|Copyright(?:[ \t]*(?:©|\([Cc]\))|(?=\s))|©)[ \t]*(\S.*)")
_LISANS_SATIRI = re.compile(r"SPDX-License-Identifier:[ \t]*(.*?)[ \t]*(?:\*/|-->)?[ \t]*$")
_YOKSAYILAN_BLOK = re.compile(r"REUSE-Ignore[S]tart.*?(?:REUSE-Ignore[E]nd|\Z)", re.S)  # [E]: bu satır bloğu kapatmasın
_BASLIK_YOK, _TELIF_YOK = "başlık yok", "telif satırı yok"

ANKAMON_TAM_BILDIRIM = """\
Bu program özgür yazılımdır: Free Software Foundation tarafından yayımlanan
GNU Affero Genel Kamu Lisansı'nın 3. sürümü ya da (tercihinize bağlı olarak)
daha sonraki herhangi bir sürümü koşulları altında yeniden dağıtabilir ve/veya
değiştirebilirsiniz.

Bu program yararlı olması umuduyla dağıtılmaktadır, ancak HİÇBİR GARANTİSİ
YOKTUR; satılabilirlik veya belirli bir amaca uygunluk garantisi dahi
verilmez. Ayrıntılar için GNU Affero Genel Kamu Lisansı'na bakınız.

Bu programla birlikte GNU Affero Genel Kamu Lisansı'nın bir kopyasını (LICENSE
dosyası) almış olmalısınız. Almadıysanız <https://www.gnu.org/licenses/>
adresine bakınız.

Bu dosyadan (sınıf, işlev ya da işlev içi kod bloğu dahil) alınan her türlü
parça da AGPL-3.0-or-later ile lisanslıdır: parçayı kullanan türev eser aynı
lisansla yayımlanmalı, bu telif/atıf bildirimi ve değişiklik notu
korunmalıdır; değiştirilmiş sürüm ağ üzerinden hizmet olarak sunulursa
kullanıcılarına kaynak kodu sunulmalıdır (AGPLv3 madde 4, 5, 7(b) ve 13)."""

# Yorum biçimi: (satır öneki) ya da (blok açılış, satır öneki, blok kapanış)
_DIYEZ, _NOKTALI_VIRGUL, _CIFT_TIRE = "#", ";", "--"
_C_BLOK = ("/*", " *", " */")
_HTML_BLOK = ("<!--", "", "-->")
_NOKTALI_VIRGUL_DOSYALAR = {"php.ini", "php-fpm.conf", "supervisord.conf"}
_DIYEZ_UZANTILAR = {".py", ".sh", ".yml", ".yaml", ".conf", ".star", ".tsv", ".txt", ".toml", ".ini", ".cfg", ".ps1", ".psm1"}
_DIYEZ_ADLAR = {"Dockerfile", ".gitignore", ".dockerignore", ".gitattributes", ".env.example", "pre-push",
                "pre-commit"}
_TAM_BASLIK_UZANTILAR = {".py", ".php", ".js", ".sh"}


def ankamon_yorum_bicimi(yol):
    ad, uz = os.path.basename(yol), os.path.splitext(yol)[1]
    if ad in _NOKTALI_VIRGUL_DOSYALAR:
        return _NOKTALI_VIRGUL
    # .mjs/.cjs: ES/CommonJS modülü — JS yorumu (ör. ext/mimari geliştirme sunucusu ve testleri). .c/.h: C (ör.
    # ext/windows/screen/golge-rdp.c — RDP gölge köprüsü); C ailesi blok yorumu; denetim yorum biçimine bakmaz.
    if uz in (".js", ".mjs", ".cjs", ".css", ".php", ".c", ".h"):
        return _C_BLOK
    if uz in (".sql", ".lua"):  # .lua: ör. ext/windows log istemcisi süzgeci
        return _CIFT_TIRE
    if uz in (".html", ".md"):
        return _HTML_BLOK
    if uz in _DIYEZ_UZANTILAR or ad in _DIYEZ_ADLAR:
        return _DIYEZ
    return None


def ankamon_reuse_kapsami(kok):
    """REUSE.toml'daki yol kalıpları — bu dosyaların lisansı orada, başlık beklenmez."""
    try:
        with open(os.path.join(kok, "REUSE.toml"), "rb") as fh:
            veri = tomllib.load(fh)
    except FileNotFoundError:
        return []
    kaliplar = []
    for ann in veri.get("annotations", []):
        p = ann.get("path", [])
        kaliplar += [p] if isinstance(p, str) else p
    return kaliplar


def ankamon_lisans_metni_mi(yol):
    """LICENSE/COPYING ve LICENSES/ altındaki lisans metinleri başlık almaz (REUSE de onları atlar)."""
    return yol.startswith("LICENSES/") or re.match(r"(LICENSE|COPYING)(\.|$)", yol) is not None


def _kalip_eslesir(yol, kalip):
    # REUSE "**" = alt dizinler dahil ("**/*.json" kökteki dosyayı da kapsar); fnmatch "*" zaten "/" geçer, yeterli.
    return fnmatch.fnmatch(yol, kalip.replace("**/", "*").replace("**", "*"))


def ankamon_telif_yili(kok, yol):
    def yil(*args):
        r = subprocess.run(["git", "-C", kok, "log", *args, "--format=%ad", "--date=format:%Y", "--", yol],
                           capture_output=True, text=True)
        satirlar = r.stdout.split()
        return satirlar
    ilk = yil("--diff-filter=A", "--follow")
    bas = ilk[-1] if ilk else time.strftime("%Y")
    tum = yil()
    son = max(tum + [bas]) if tum else bas
    return bas if son == bas else f"{bas}-{son}"


def ankamon_baslik_metni(bicim, tam, yil):
    if tam:
        govde = [f"SPDX-License-Identifier: {ANKAMON_SPDX}", "", ANKAMON_PROJE_SATIRI,
                 f"Copyright (C) {yil} {ANKAMON_TELIF_SAHIBI}", ANKAMON_DEPO_URL, ""] + \
                ANKAMON_TAM_BILDIRIM.split("\n")
    else:
        govde = [f"SPDX-FileCopyrightText: {yil} {ANKAMON_TELIF_SAHIBI}",
                 f"SPDX-License-Identifier: {ANKAMON_SPDX}"]
    if isinstance(bicim, tuple):
        acilis, onek, kapanis = bicim
        if bicim == _HTML_BLOK:
            return [acilis] + govde + [kapanis]
        return [acilis] + [(onek + " " + s).rstrip() for s in govde] + [kapanis]
    return [(bicim + " " + s).rstrip() for s in govde]


def ankamon_telif_ve_lisanslar(satirlar):
    """Satırlardaki telif bildirimleri ve lisans ifadeleri; ikisini birden taşıyan satırı reuse yalnız telif sayar."""
    telifler, lisanslar = [], []
    for satir in satirlar:
        if telif := _TELIF_SATIRI.search(satir):
            telifler.append(telif[1])
        elif lisans := _LISANS_SATIRI.search(satir):
            lisanslar.append(lisans[1])
    return telifler, lisanslar


def _metni_olmayan_lisanslar(kok, ifade):
    """İfadede geçip metni LICENSES/ altında durmayan lisanslar («MIT OR Apache-2.0» iki lisanstır); bizimki aranmaz."""
    return [k for k in re.findall(r"[^\s()]+", ifade) or [""] if k not in ("AND", "OR", "WITH", ANKAMON_SPDX)
            and not os.path.isfile(os.path.join(kok, "LICENSES", k + ".txt"))]


def ankamon_baslik_kusurlari(kok, metin):
    """Başlıkta eksik ya da yanlış olanlar; başlık tamamsa boş liste.

    Kendi dosyamız yalnız AGPL-3.0-or-later olur. Başka lisans, telif satırı başkasının olan ve lisansının metni LICENSES/
    altında duran dosyada geçerlidir (ör. ui/IconSet.js: Fluent-icon-theme'in çizimleri, GPL-3.0-only)."""
    satirlar = _YOKSAYILAN_BLOK.sub("", metin).split("\n")
    telifler, lisanslar = ankamon_telif_ve_lisanslar(satirlar[:ANKAMON_BASLIK_ALANI])
    if not lisanslar:
        return [_BASLIK_YOK]
    kusurlar = [] if telifler else [_TELIF_YOK]
    bizim = all(ANKAMON_TELIF_SAHIBI.split(" <")[0] in t for t in telifler)
    for lisans in lisanslar:
        if bizim and lisans != ANKAMON_SPDX:
            kusurlar.append(f"lisansı «{lisans}», «{ANKAMON_SPDX}» olmalı")
        elif yok := _metni_olmayan_lisanslar(kok, lisans):
            kusurlar.append(f"«{', '.join(yok)}» lisansının metni LICENSES/ altında yok")
    # Gövdede geçen lisans satırını da (ör. başlık üreten betik, sınama örneği) reuse dosyanın lisansı sayar.
    for lisans in ankamon_telif_ve_lisanslar(satirlar[ANKAMON_BASLIK_ALANI:])[1]:
        if _metni_olmayan_lisanslar(kok, lisans):
            kusurlar.append(f"gövdesinde «{lisans}» lisans satırı geçiyor, örnek ya da üretilecek başlıksa "
                            "REUSE-Ignore" "Start … REUSE-Ignore" "End arasına alın")
    return kusurlar


def _eklenecek_telif_satiri(lisans_satiri, yil):
    """Lisans satırının üstüne girecek telif satırı, aynı yorum biçiminde; satır yalın yorum değilse None: elle yazılır."""
    onek = lisans_satiri.partition("SPDX-License-Identifier:")[0]
    telif, isaret = f"{onek}SPDX-FileCopyrightText: {yil} {ANKAMON_TELIF_SAHIBI}", onek.strip()
    if isaret in ("#", ";", "--", "//", "*", ""):
        return telif
    kapanis = {"/*": " */", "/**": " */", "<!--": " -->"}.get(isaret)
    return telif + kapanis if kapanis else None


def _ekleme_noktasi(yol, satirlar):
    """Başlığın gireceği satır: shebang, kodlama satırı, Dockerfile yönergesi, <?php, doctype korunur."""
    i = 0
    if satirlar and satirlar[0].startswith("#!"):
        i = 1
    if yol.endswith(".py") and len(satirlar) > i and re.match(r"#.*coding[:=]", satirlar[i]):
        i += 1
    if os.path.basename(yol) == "Dockerfile":
        while len(satirlar) > i and re.match(r"#\s*(syntax|escape|check)\s*=", satirlar[i], re.I):
            i += 1
    if yol.endswith(".php") and satirlar and satirlar[0].strip() == "<?php":
        i = 1
    if yol.endswith(".html") and satirlar and satirlar[0].lower().startswith("<!doctype"):
        i = 1
    return i


def ankamon_baslik_ekle(kok, yol):
    """Eksik başlığı ya da telif satırını yazar; eklenenin adını döndürür (bir şey eklenmediyse None)."""
    tam_yol = os.path.join(kok, yol)
    with open(tam_yol, encoding="utf-8") as fh:
        metin = fh.read()
    kusurlar, satirlar = ankamon_baslik_kusurlari(kok, metin), metin.split("\n")
    if kusurlar == [_TELIF_YOK]:  # lisansı başka olan dosya başkasının olabilir: ona bizim telifimiz yazılmaz
        i = next(n for n, s in enumerate(satirlar) if _LISANS_SATIRI.search(s))
        telif = _eklenecek_telif_satiri(satirlar[i], ankamon_telif_yili(kok, yol))
        if telif is None:
            return None
        satirlar.insert(i, telif)
        eklenen = "telif satırı"
    elif kusurlar == [_BASLIK_YOK]:
        bicim = ankamon_yorum_bicimi(yol)
        tam = (os.path.splitext(yol)[1] in _TAM_BASLIK_UZANTILAR and not yol.startswith("actions/")
               and len(satirlar) >= ANKAMON_TAM_BASLIK_ESIGI)
        baslik = ankamon_baslik_metni(bicim, tam, ankamon_telif_yili(kok, yol))
        i = _ekleme_noktasi(yol, satirlar)
        ayirici = [""] if len(satirlar) > i and satirlar[i].strip() else []
        satirlar[i:i] = baslik + ayirici
        eklenen = "başlık"
    else:
        return None
    with open(tam_yol, "w", encoding="utf-8") as fh:
        fh.write("\n".join(satirlar))
    return eklenen


def main(argv):
    if not argv or argv[0] not in ("--ekle", "--denetle"):
        print(__doc__, file=sys.stderr)
        return 2
    kip, dosyalar = argv[0], argv[1:]
    kok = subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True,
                         check=True).stdout.strip()
    if not dosyalar:
        dosyalar = subprocess.run(["git", "-C", kok, "ls-files"], capture_output=True, text=True,
                                  check=True).stdout.split("\n")
    kapsam = ankamon_reuse_kapsami(kok)
    eksik = []
    for yol in filter(None, dosyalar):
        yol = os.path.relpath(os.path.abspath(yol), kok) if os.path.isabs(yol) else yol
        if not os.path.isfile(os.path.join(kok, yol)) or any(_kalip_eslesir(yol, k) for k in kapsam):
            continue
        if ankamon_lisans_metni_mi(yol):
            continue
        if ankamon_yorum_bicimi(yol) is None:
            eksik.append(f"{yol} (yorum biçimi bilinmiyor — başlık ekleyin ya da REUSE.toml'a yazın)")
            continue
        if kip == "--ekle" and (eklenen := ankamon_baslik_ekle(kok, yol)):
            print(f"{eklenen} eklendi: {yol}")
        with open(os.path.join(kok, yol), encoding="utf-8") as fh:
            kusurlar = ankamon_baslik_kusurlari(kok, fh.read())
        if kusurlar:
            eksik.append(f"{yol} ({'; '.join(kusurlar)})")
    if eksik:
        print("Lisans başlığı eksik ya da yanlış:", file=sys.stderr)
        for y in eksik:
            print(f"  {y}", file=sys.stderr)
        print("Eksik satırı ekler: scripts/ankamon-lisans-basligi.py --ekle <dosya>. Yanlış lisans elle düzeltilir; dışarıdan "
              "alınan dosya sahibinin telif satırını ve kendi lisansını taşır, lisansın metni LICENSES/ altında durur.",
              file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
# REUSE-IgnoreEnd
