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

"""Rota erişim düzeyi denetimi (STATİK; kullanıcı isteği 2026-11-27 — backend yetki denetiminin sağlamlaştırılması).

backend/config/routes.php ve ext/*/backend/routes.php rota tablolarını (PHP çalıştırmadan) okur ve şunları denetler:
  1. Her rotanın erişim düzeyi geçerli: 'public' | 'user' | 'locked' | 'admin' ya da bilinen bir yetki atomu
     (backend/config/features.php + ext/*/features.php; eski "boards…" adları "devices…"e çevrilir — Auth::feature).
  2. Zayıf düzeyli ('public', 'user', 'locked') HER rota aşağıdaki ZAYIF_ROTA_IZINLERI listesinde, gerekçesiyle.
     Yeni bir rota bu düzeylerden biriyle eklenirse listeye gerekçesiyle girmedikçe denetim başarısız olur;
     böylece "oturum yeter" ya da "herkese açık" kararı bilinçli verilir (değiştiren yöntemler özellikle).
  3. 'public' ve nginx auth_request uçlarının (kind="kendi") işleyicisi kendi içinde Auth::user( + Auth::can( çağırır.
     'user' düzeyinde "iç denetim" yapan uçların işleyicisi Auth::can( çağırır.
  4. İzin listesinde artık var olmayan rota kalmamış (bayat kayıt).
  5. Satırın isteğe bağlı 5. öğesi ['pasifken' => true] (eklenti kapalıyken de çalışan rota; Router diğerlerini 403'ler)
     yalnız 'admin' rotasında.
  6. Hazır işlemlerin (actions/*/action.json, ext/*/actions/*/action.json) "feature" (ve varsa "feature_or") alanı bilinen bir atom.

Eklenti rotaları: eklenti kendi zayıf rotalarının gerekçesini ext/<ad>/backend/rota-yetki-izinleri.json'da verir
({"POST /api/ornek": "gerekçe", ...}). Bu dosyası olmayan eklentinin bulguları UYARI olarak yazılır (çekirdek
commit'ini engellemez); --eklentiler-kati ile onlar da başarısız sayılır.

Kullanım (depo kökünde; hızlıdır, yalnız Python 3 ister):
    python3 scripts/ankamon-rota-yetki-denetimi.py [--ext-dizini ext] [--eklentiler-kati] [--liste]
Çıkış kodu 0 = temiz, 1 = hata. pre-commit (scripts/git-hooks/pre-commit) ve CI (.github/workflows/rota-yetki-denetimi.yml)
bunu çalıştırır. Dinamik (çalışan backend'e karşı) eşi: scripts/ankamon-rota-yetki-yoklama.py.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

KOK = Path(__file__).resolve().parent.parent
TEMEL_DUZEYLER = {"public", "user", "locked", "admin"}
DEGISTIREN = {"POST", "PUT", "PATCH", "DELETE"}

# Zayıf düzeyli çekirdek rotaları ve gerekçeleri. "kendi": işleyici oturumu ve atomu kendisi denetler (nginx auth_request
# uçları); "ic": 'user' düzeyinde ama işleyici Auth::can ile ayrıca süzer. Yeni satır eklerken gerekçeyi açık yaz.
ZAYIF_ROTA_IZINLERI: dict[str, dict[str, str]] = {
    # --- public ---
    "GET /api/health": {"neden": "Konteyner sağlık denetimi (docker healthcheck, kurulum betiği); gizli veri dönmez."},
    "GET /api/login-status": {"neden": "Giriş ekranı durum satırı: yalnız sayılar (LoginStatusApi)."},
    "GET /api/login-theme": {"neden": "Giriş ekranının teması: yalnız ankamon hesabının tema anahtarı (LoginStatusApi::theme)."},
    "POST /api/system/host-shell": {"neden": "Sunucu kabuğu hazırlığı + denetim kaydı: işleyici yalnız sistem sahibini (ankamon) kabul eder (HostShellApi::open)."},
    "POST /api/auth/login": {"neden": "Giriş: oturum henüz yok; parola denetimi ve hız sınırı işleyicide."},
    "POST /api/auth/logout": {"neden": "Çıkış: oturum yoksa etkisiz; kilitli oturumdan da çıkılabilmeli."},
    "GET /api/enroll/login": {"neden": "Giriş ekranı ▸ İstemci ekle: yalnız kullanıcı adı da sorulsun mu (evet/hayır); ad ya da sayı dönmez (EnrollApi::loginForm)."},
    "POST /api/enroll/login": {"neden": "Giriş ekranı ▸ İstemci ekle: parola ve hız sınırı işleyicide (AuthApi::checkPassword); hesapta devices.enroll ya da devices.manage aranır, kısıtlı kullanıcıda Yönetme düzeyli grup (EnrollApi::loginOwner)."},
    "POST /api/enroll/login/watch": {"neden": "Giriş ekranı İstemci ekle penceresinin canlı izlemesi: yalnız komutu üreten tarayıcıya verilen 128 bit izleme değeriyle (göç 088, watch_hash); başarıda yalnız o komutu iptal eder (EnrollApi::loginWatch)."},
    "GET /api/enroll": {"neden": "İstemci ekleme: işleyici devices.enroll ya da devices.manage ister (EnrollApi::allowed); yalnız kendi komutları."},
    "POST /api/enroll": {"neden": "Katılım komutu üretme: işleyici devices.enroll ya da devices.manage ve grup kapsamı ister (EnrollApi::create)."},
    "POST /api/enroll/revoke": {"neden": "Katılım komutunu iptal: aynı yetki, yönetici değilse yalnız kendi komutu (EnrollApi::revoke)."},
    "POST /api/enroll/targets": {"neden": "İstemci ekle ▸ Seçili cihazlar: işleyici devices.enroll ya da devices.manage ister (EnrollApi::allowed), her hedef için grup kapsamında Yönetme düzeyi (AssetGroupScope::requireNetDevice/requireDevice)."},
    "GET /api/enroll/text": {"neden": "Metin tarayıcı (lynx…) giriş geri çekimi: parolasız boş form; gizli veri dönmez."},
    "POST /api/enroll/text": {"neden": "Metin tarayıcı ▸ İstemci ekle: parola, hız sınırı, yetki ve grup denetimi enroll/login ile aynı işlevde (EnrollApi::loginOwner)."},
    "GET /api/enroll/script": {"neden": "Katılım betiği: yetki süreli tek kullanımlık katılım kodundadır (EnrollApi)."},
    "POST /api/enroll/done": {"neden": "Katılım bildirimi cihazdan gelir: süreli katılım koduyla doğrulanır (EnrollApi)."},
    "GET /api/auth/grafana": {"neden": "nginx auth_request (/grafana/): 'metrics' + kısıtsız kapsam.", "tur": "kendi"},
    "GET /api/auth/shell": {"neden": "nginx auth_request (/webshell/, /multishell/): 'shell'.", "tur": "kendi"},
    "GET /api/auth/hostshell": {"neden": "nginx auth_request (/hostshell/): yalnız sistem sahibi (ankamon); host'ta kabuk.", "tur": "kendi"},
    "GET /api/auth/devproxy": {"neden": "nginx auth_request (cihaz web vekili): 'network' + imzalı hedef çerezi.", "tur": "kendi"},
    "GET /api/auth/screen": {"neden": "nginx auth_request (/screen/, /screen/ws/): 'screen' + kullanıcının KVKK onayı + cihaz kapsamı.", "tur": "kendi"},
    "GET /api/auth/cast": {"neden": "nginx auth_request (/cast/): 'cast'.", "tur": "kendi"},
    "GET /api/auth/taskmgr": {"neden": "nginx auth_request (/screen/ws/taskmgr/): 'taskmgr' + cihaz kapsamı.", "tur": "kendi"},
    # mic/cam özel /api/auth rotaları kaldırıldı (2026-12-22, özel eklentiye taşındı): mic/cam istekleri genel /screen/ws/
    # bloğuna düşer ('screen' Okuma + gizli cihaz kapısı), yönetme kapsamı eklenti worker'ında (ext/<ad>) denetlenir.
    "GET /api/auth/chat": {"neden": "nginx auth_request (/screen/ws/chat/): 'devices.chat' + cihaz kapsamı.", "tur": "kendi"},
    "GET /api/auth/filemanager": {"neden": "nginx auth_request (dosya yöneticisi, /files-api/): 'filemanager'.", "tur": "kendi"},
    "GET /api/auth/home-restore": {"neden": "nginx auth_request (/home-restore-api/): 'devices.restore'.", "tur": "kendi"},
    "GET /api/auth/dirpicker": {"neden": "nginx auth_request (dizin seçici, /dirs-api/): 'filemanager' ya da eklentinin "
                                         "Core\\DirPicker::allow ile eklediği yetki (ör. antivirus.scan); cihaz kapsamı dosya servisinde.",
                                "tur": "kendi"},
    # --- locked: kilitli oturumda da çalışır (Core\SessionLock) ---
    "GET /api/auth/lock": {"neden": "Kilit durumu: kilit ekranı okur."},
    "POST /api/auth/lock": {"neden": "Oturumu kilitleme: kullanıcının kendi oturumu."},
    "POST /api/auth/unlock": {"neden": "Kilit açma: parola + hatalı deneme sınırı işleyicide."},
    # --- user: oturum yeter (kullanıcının kendisine ait ya da cihaz verisi içermeyen) ---
    "GET /api/surum-damgasi": {"neden": "Arayüz başlığındaki sürüm damgası."},
    "POST /api/developer-contact": {"neden": "Geliştiriciye anonim ileti (her kullanıcıya açık özellik; içerik kullanıcının yazdığı)."},
    "GET /api/auth/me": {"neden": "Oturum sahibinin kendi bilgisi ve yetkileri."},
    "POST /api/auth/password": {"neden": "Kendi parolasını değiştirme (mevcut parola istenir)."},
    "PUT /api/auth/theme": {"neden": "Kendi arayüz tercihi."},
    "PUT /api/auth/nav-order": {"neden": "Kendi sol menü sırası."},
    "PUT /api/auth/screen-order": {"neden": "Kendi Ekranlar sırası."},
    "PUT /api/auth/prefs": {"neden": "Kendi arayüz tercihleri (ui_prefs)."},
    "PUT /api/auth/privacy-notice": {"neden": "Kendi ekran izleme KVKK onayı (göç 128): işleyici cihaz ekranı görebilen bir yetki ister (ScreenConsent::VIEW_FEATURES); başka kullanıcıya yazamaz.", "tur": "ic"},
    "GET /api/settings": {"neden": "Ayarlar: yalnız yetkili olunan bölümler döner ('screen' + settings.* atomları, SettingsAccess).", "tur": "ic"},
    "PUT /api/settings": {"neden": "Ayarlar: alan başına settings.* atomu (SettingsApi::FIELD_FEATURES); yetkisiz alan isteği reddeder.", "tur": "ic"},
    "GET /api/auth/profile": {"neden": "Kendi profili."},
    "PATCH /api/auth/profile": {"neden": "Kendi profili (ad değişikliği mevcut parola ister)."},
    "GET /api/auth/profile/sessions": {"neden": "Kendi oturum geçmişi."},
    "GET /api/network/locations": {"neden": "Fiziksel konum hazır listesi: 'network' / 'devices' / 'demirbas' ister, RLS süzer.", "tur": "ic"},
    "POST /api/assets/removals": {"neden": "Varlık silme: işleyici devices.manage / network.manage / devices.enroll'dan birini ister; satır başına yetki ve grup kapsamı (ya da kendi eklediği varlık) Core\\AssetRemoval'da, kısıtlı kullanıcıda ayrıca SQL asset_remove'da.", "tur": "ic"},
    "GET /api/assets/removals": {"neden": "Silme sonrası temizliğin ilerlemesi: aynı atomlar; yalnız işi başlatan ve yöneticiler görür.", "tur": "ic"},
    "GET /api/device-health": {"neden": "Cihaz sağlığı: 'anomalies' ya da 'diagnose' ister (yola göre süzer).", "tur": "ic"},
    "GET /api/activity": {"neden": "Alt çubuk Ankamon logs: cihaz/kullanıcı olayları yalnız kısıtsız 'devices'/'network' sahibine.", "tur": "ic"},
    "GET /api/system/stats": {"neden": "Alt çubuk mini panelleri: sunucunun kendi CPU/RAM/disk/ağ oranları ve saati; cihaz verisi yok."},
    "GET /api/actions": {"neden": "Hazır işlem kataloğu: kullanıcının atomuna göre süzülür.", "tur": "ic"},
    "GET /api/platforms": {"neden": "OS ailesi kataloğu (platforms/catalog.json): sabit tanım, cihaz verisi yok."},
    "GET /api/jobs": {"neden": "Görev listesi: yönetici değilse yalnız kendi görevleri."},
    "POST /api/jobs": {"neden": "Görev oluşturma: JobsApi::spec her türü atomla denetler, bilinmeyen tür reddedilir.", "tur": "ic"},
    "GET /api/jobs/{id}": {"neden": "Görev ayrıntısı: yönetici değilse yalnız kendi görevi; hedefler RLS ile süzülür."},
    "GET /api/jobs/{id}/events": {"neden": "Görev canlı çıktısı: yönetici değilse yalnız kendi görevi."},
    "GET /api/extensions/active": {"neden": "Etkin eklenti adları (arayüz hangi menüleri kuracağını bilsin)."},
    "GET /api/lesson-times": {"neden": "Ders saatleri: zaman çizelgesi ve ligler için ortak, kişisel/cihaz verisi yok."},
    "GET /api/privileged": {"neden": "Ayrıcalıklı kip durumu: yalnız çağıran oturumun kendi bayrağı, sırrın kurulu olup olmadığı ve kalan süre; sır/cihaz verisi dönmez (PrivilegedApi::status)."},
    "POST /api/privileged/unlock": {"neden": "Kendi oturumunu süreli yükseltme: sunucudaki karmaya karşı sır doğrulanır, hatalı denemede artan bekleme (PasswordRetryBackoff) ve audit işleyicide; yalnız çağıran oturumun privileged_until'i değişir, istemci iddiası kabul edilmez (PrivilegedApi::unlock)."},
    "POST /api/privileged/lock": {"neden": "Kendi oturumunun ayrıcalığını bitirme: yalnız çağıran oturumun privileged_until'ini sıfırlar, yetki vermez (PrivilegedApi::lock)."},
    "GET /api/login-sessions/active": {"neden": "Alt çubuk: açık kullanıcı SAYISI herkese; liste yalnız 'logins'.", "tur": "ic"},
}

ROTA_RE = re.compile(
    r"\[\s*'(?P<m>GET|POST|PUT|PATCH|DELETE)'\s*,\s*'(?P<p>[^']+)'\s*,\s*"
    r"\[\s*(?P<c>[\\\w]+)::class\s*,\s*'(?P<f>\w+)'\s*\]\s*,\s*'(?P<a>[^']+)'\s*(?:,\s*\[(?P<o>[^\]]*)\]\s*)?\]"
)
PASIFKEN_RE = re.compile(r"'pasifken'\s*=>\s*true")
ROTA_BENZERI_RE = re.compile(r"\[\s*'(GET|POST|PUT|PATCH|DELETE)'")
OZELLIK_RE = re.compile(r"^\s*'([a-z0-9_.]+)'\s*=>", re.M)


def yorumsuz(metin: str) -> str:
    """Satır yorumlarını ve blok yorumlarını atar (rota yollarında // geçmez)."""
    metin = re.sub(r"/\*.*?\*/", "", metin, flags=re.S)
    return "\n".join(re.sub(r"(^|\s)(//|#).*$", "", satir) for satir in metin.splitlines())


def rotalari_oku(dosya: Path) -> tuple[list[dict], list[str]]:
    metin = yorumsuz(dosya.read_text(encoding="utf-8"))
    rotalar = [dict(m.groupdict(), dosya=dosya) for m in ROTA_RE.finditer(metin)]
    hatalar = []
    if len(ROTA_BENZERI_RE.findall(metin)) != len(rotalar):
        hatalar.append(f"{dosya}: çözümlenemeyen rota satırı var (erişim düzeyi düz metin olmalı: [METOD, '/yol', [Sinif::class, 'metot'], 'düzey'])")
    return rotalar, hatalar


def atom(ad: str) -> str:
    return "devices" + ad[6:] if re.match(r"^boards(\.|$)", ad) else ad


def ozellikleri_oku(ext_dizini: Path | None) -> set[str]:
    dosyalar = [KOK / "backend/config/features.php"]
    if ext_dizini:
        dosyalar += sorted(ext_dizini.glob("*/features.php"))
    return {atom(a) for d in dosyalar for a in OZELLIK_RE.findall(yorumsuz(d.read_text(encoding="utf-8")))}


def isleyici_govdesi(rota: dict, ext_dizini: Path | None) -> str | None:
    sinif = rota["c"].split("\\")[-1]
    adaylar = list((KOK / "backend/src").rglob(f"{sinif}.php"))
    if ext_dizini:
        adaylar += list(ext_dizini.glob(f"*/backend/src/**/{sinif}.php"))
    for dosya in adaylar:
        metin = dosya.read_text(encoding="utf-8")
        m = re.search(rf"function\s+{rota['f']}\s*\(.*?\n    \}}\n", metin, re.S)
        if m:
            return m.group(0)
    return None


def denetle(ext_dizini: Path | None, kati: bool, liste: bool) -> int:
    hatalar: list[str] = []
    uyarilar: list[str] = []
    ozellikler = ozellikleri_oku(ext_dizini)

    kaynaklar: list[tuple[str, Path, dict[str, dict[str, str]], bool]] = [
        ("çekirdek", KOK / "backend/config/routes.php", ZAYIF_ROTA_IZINLERI, True)]
    if ext_dizini:
        for dosya in sorted(ext_dizini.glob("*/backend/routes.php")):
            izin_dosyasi = dosya.parent / "rota-yetki-izinleri.json"
            izinler = {}
            if izin_dosyasi.is_file():
                izinler = {k: {"neden": v} if isinstance(v, str) else v
                           for k, v in json.loads(izin_dosyasi.read_text(encoding="utf-8")).items()}
            kaynaklar.append((f"eklenti {dosya.parent.parent.name}", dosya, izinler, kati or izin_dosyasi.is_file()))

    toplam = 0
    for ad, dosya, izinler, zorunlu in kaynaklar:
        if not dosya.is_file():
            hatalar.append(f"{ad}: rota dosyası yok: {dosya}")
            continue
        rotalar, okuma = rotalari_oku(dosya)
        bulgular = list(okuma)
        gorulen = set()
        for r in rotalar:
            toplam += 1
            anahtar = f"{r['m']} {r['p']}"
            gorulen.add(anahtar)
            erisim = r["a"]
            if liste:
                print(f"{ad:22} {anahtar:55} {erisim}")
            if PASIFKEN_RE.search(r.get("o") or "") and erisim != "admin":
                # Router pasif eklentinin rotasını reddeder; 'pasifken' istisnası yalnız yönetici uçlarına (veri yedeği vb.).
                bulgular.append(f"{anahtar}: 'pasifken' => true yalnız 'admin' rotasında kullanılabilir (düzey '{erisim}')")
            if erisim not in TEMEL_DUZEYLER and atom(erisim) not in ozellikler:
                bulgular.append(f"{anahtar}: bilinmeyen erişim düzeyi/atom '{erisim}' (features.php'de yok)")
                continue
            if erisim not in {"public", "user", "locked"}:
                continue
            izin = izinler.get(anahtar)
            if izin is None:
                ne = "DEĞİŞTİREN yöntem " if r["m"] in DEGISTIREN else ""
                bulgular.append(f"{anahtar}: {ne}'{erisim}' düzeyinde ama izin listesinde yok — bir yetki atomu verin "
                                f"ya da gerekçesiyle izin listesine ekleyin")
                continue
            if erisim == "public" and r["m"] in DEGISTIREN and not izin.get("neden"):
                bulgular.append(f"{anahtar}: herkese açık değiştiren rota gerekçesiz")
            tur = izin.get("tur")
            if tur in ("kendi", "ic"):
                govde = isleyici_govdesi(r, ext_dizini)
                if govde is None:
                    bulgular.append(f"{anahtar}: işleyici {r['c']}::{r['f']} bulunamadı (iç denetim doğrulanamadı)")
                elif tur == "kendi" and not ("Auth::user(" in govde and "Auth::can(" in govde):
                    bulgular.append(f"{anahtar}: auth_request ucu Auth::user( ve Auth::can( çağırmıyor")
                elif tur == "ic" and "Auth::can(" not in govde and "->spec(" not in govde:
                    bulgular.append(f"{anahtar}: 'iç denetim' olarak işaretli ama işleyici Auth::can( çağırmıyor")
        for anahtar in sorted(set(izinler) - gorulen):
            bulgular.append(f"{anahtar}: izin listesinde ama rota artık yok (bayat kayıt — listeden silin)")
        for b in bulgular:
            (hatalar if zorunlu else uyarilar).append(f"{ad}: {b}")
        if not zorunlu and bulgular:
            uyarilar.append(f"{ad}: zayıf rotaların gerekçesi için {dosya.parent / 'rota-yetki-izinleri.json'} ekleyin")

    for kok in [KOK / "actions"] + ([ext_dizini] if ext_dizini else []):
        desen = "*/action.json" if kok.name == "actions" else "*/actions/*/action.json"
        for f in sorted(kok.glob(desen)):
            try:
                tanim = json.loads(f.read_text(encoding="utf-8"))
            except ValueError:
                hatalar.append(f"{f}: JSON okunamadı")
                continue
            # "feature_or": ikinci yetki atomu (ikisinden biri yeter — Core\Actions::featureFor); o da bilinen bir atom olmalı.
            for alan, ozellik in (("feature", tanim.get("feature", "actions")), ("feature_or", tanim.get("feature_or"))):
                if ozellik is not None and atom(str(ozellik)) not in ozellikler:
                    (hatalar if kok.name == "actions" or kati else uyarilar).append(
                        f"{f}: {alan}: bilinmeyen yetki atomu '{ozellik}' (Auth::can hep reddeder; yalnız yönetici görür)")

    for u in uyarilar:
        print("UYARI:", u, file=sys.stderr)
    for h in hatalar:
        print("HATA:", h, file=sys.stderr)
    if hatalar:
        print(f"Rota yetki denetimi BAŞARISIZ: {len(hatalar)} hata ({toplam} rota). Bkz. scripts/ankamon-rota-yetki-denetimi.py",
              file=sys.stderr)
        return 1
    print(f"Rota yetki denetimi temiz: {toplam} rota, {len(ozellikler)} yetki atomu"
          + (f", {len(uyarilar)} uyarı" if uyarilar else ""))
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--ext-dizini", default=str(KOK / "ext"), help="eklenti dizini (yoksa yalnız çekirdek)")
    ap.add_argument("--eklentiler-kati", action="store_true", help="izin dosyası olmayan eklentinin bulguları da hata")
    ap.add_argument("--liste", action="store_true", help="bütün rotaları erişim düzeyiyle yaz")
    a = ap.parse_args()
    ext = Path(a.ext_dizini)
    return denetle(ext if ext.is_dir() else None, a.eklentiler_kati, a.liste)


if __name__ == "__main__":
    sys.exit(main())
