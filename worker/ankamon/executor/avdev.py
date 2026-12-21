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

"""Cihaza bağlı mikrofon (ses girişi) ve kameralar (kullanıcı isteği 2026-12-21).

Ekranlar önizlemesinin alt barında ağ/USB simgelerinin yanında mikrofon ve kamera simgesi — yalnız bağlıyken; ipucunda
aygıtın adı, bağlantı yolu (USB/dahili/CSI), kullanımda olup olmadığı. Betik oturum yoklamasının SSH turuna eklenir
(bkz. session_probe._SCRIPT); Windows'ta aynı satırları Windows eklentisinin session/probe.ps1'i yazar. Sonuç ağ
arabirimleriyle aynı JSON'a girer (devices.netifs → "mic", "cam"; bkz. merge) — ayrı sütun/göç yok, önizleme ağ
simgeleriyle birlikte alır.

Satırlar:  MC kart|bağlantı|üretici|ürün|ad|durum|jak|kimlik     (ses girişi: ALSA yakalama aygıtı / Windows ses uç noktası)
           CM düğüm|ad|bağlantı|üretici|ürün|sürücü|kimlik|durum  (kamera: V4L2 yakalama düğümü / Windows kamera aygıtı)

           MU program / CU program                         (Windows: şu an mikrofonu / kamerayı kullanan program)

bağlantı: usb | bt | csi | internal | virtual (yazılımın kurduğu sanal aygıt — ör. DroidCam; simgeyi tek başına göstermez,
ipucunda «sanal» diye geçer: kuruluşlarda toplantı programları her bilgisayara sanal mikrofon kurar). durum: "busy" = şu an kayıt yapan bir program var, "idle" = boşta, "" = bilinmiyor.
jak: "on" = mikrofon jakı takılı / gömülü mikrofon var, "off" = mikrofon değil ya da jak boş, "?" = kartta mikrofon jakı var ama
takılı olup olmadığı ölçülemiyor, "" = doğrudan mikrofon (USB, Bluetooth). Simge yalnız gerçekten bağlı mikrofonda görünür
(kullanıcı isteği 2026-12-21: eanpc'de mikrofon yokken simge çıkıyordu): "off" ve "?" sayılmaz. Jak algılaması olmayan kartta
sürücü jak boşken de «takılı» der (Windows: jakın yeteneklerinde varlık algılama biti yok; Linux: «… Phantom Jack»).
Ses alan ama mikrofon olmayan USB aygıtlar (ör. HDMI yakalama kartının sayısal girişi) da USB tanımlayıcısındaki uç birim
türünden ayrılır: 02xx = mikrofon, 04xx = kulaklık/telefon; başka türden giriş "off".
Linux'ta Raspberry Pi'nin kodek/ISP düğümleri (bcm2835-codec, -isp) kamera değildir: yalnız uvcvideo (USB kamera) ve
CSI alıcıları (unicam, rp1-cfe) sayılır; USB kamerada aynı aygıtın meta veri düğümü (index 1) atlanır.
"""

from __future__ import annotations

SCRIPT = r"""
for c in /proc/asound/card[0-9]*; do
  [ -d "$c" ] || continue
  f=$(ls -d $c/pcm*c 2>/dev/null | head -n 1); [ -n "$f" ] || continue
  n=${c##*card}; d=$(readlink -f /sys/class/sound/card$n/device 2>/dev/null); b=internal; v=; p=; i=
  case "$d" in */usb*) b=usb; u=${d%/*}; v=$(cat $u/manufacturer 2>/dev/null); p=$(cat $u/product 2>/dev/null); i=$(cat $u/idVendor 2>/dev/null):$(cat $u/idProduct 2>/dev/null) ;; *bluetooth*|*/bt*) b=bt ;; esac
  [ -n "$p" ] || p=$(awk -v n="$n" '$1 == n { getline; sub(/^ +/, ""); print; exit }' /proc/asound/cards)
  s=idle; for t in $c/pcm*c/sub*/status; do [ "$(head -n 1 $t 2>/dev/null)" = closed ] || s=busy; done
  j=
  if [ $b = internal ]; then
    j='?'
    if command -v amixer >/dev/null 2>&1; then
      for k in $(amixer -c $n controls 2>/dev/null | grep -i "iface=CARD,name='[^']*mic[^']*jack'" | grep -vi phantom | cut -d, -f1); do
        [ "$j" = '?' ] && j=off
        amixer -c $n cget $k 2>/dev/null | grep -q ': values=on' && { j=on; break; }
      done
    fi
    grep -qsE 'Pin Default 0x[0-9a-f]+: \[Fixed\] Mic' $c/codec#* && j=on
    grep -qsi '^\(name\|id\):.*dmic' $c/pcm*c/info && j=on
  elif [ $b = usb ]; then
    t=$(od -An -v -tx1 $u/descriptors 2>/dev/null | tr -d '\n' | grep -oE '(0c|11) 24 02 [0-9a-f]{2} [0-9a-f]{2} [0-9a-f]{2}' | cut -c16-17 | grep -v 01)
    [ -z "$t" ] || echo "$t" | grep -qE '^0[24]$' || j=off
  fi
  echo "MC $n|$b|$v|$p|$(sed -n 's/^name: //p' $f/info 2>/dev/null)|$s|$j|$i"
done
for v in /sys/class/video4linux/video*; do
  [ -e "$v" ] || continue
  r=$(basename "$(readlink -f $v/device/driver 2>/dev/null)" 2>/dev/null); d=$(readlink -f $v/device 2>/dev/null)
  # gspca_*: UVC öncesi USB kameralar (Vimicro/Z-Star, Sonix…)
  case "$(basename "$(readlink -f /sys/bus/usb/drivers/$r/module 2>/dev/null)" 2>/dev/null)" in gspca_*) g=$r ;; *) g=uvcvideo ;; esac
  case "$r" in uvcvideo|$g) b=usb; [ "$(cat $v/index 2>/dev/null)" = 0 ] || continue ;; unicam|rp1-cfe) b=csi; case "$(cat $v/name)" in *image*|*ch0*) ;; *) continue ;; esac ;; *) continue ;; esac
  u=${d%/*}; m=; p=; i=
  [ $b = usb ] && { m=$(cat $u/manufacturer 2>/dev/null); p=$(cat $u/product 2>/dev/null); i=$(cat $u/idVendor 2>/dev/null):$(cat $u/idProduct 2>/dev/null); }
  echo "CM ${v##*/}|$(cat $v/name 2>/dev/null)|$b|$m|$p|$r|$i|"
done
"""

_BUSES = ("usb", "bt", "csi", "internal", "virtual")


def parse(output: str) -> dict:
    """Betik çıktısından {"mic": [...], "cam": [...], "mic_apps": [...], "cam_apps": [...]} (yalnız bağlı olanlar; jakı boş
    ya da jakı ölçülemeyen dahili kart sayılmaz)."""
    mic: list[dict] = []
    cam: list[dict] = []
    apps: dict[str, list] = {"MU": [], "CU": []}
    seen: set = set()
    for line in output.splitlines():
        tag, _, rest = line.strip().partition(" ")
        if tag == "MC":
            f = (rest.split("|") + [""] * 8)[:8]
            if f[6] in ("off", "?"):
                continue
            mic.append({"id": f[0], "bus": f[1] if f[1] in _BUSES else "internal", "vendor": f[2].strip(),
                        "product": f[3].strip(), "name": f[4].strip(), "state": f[5] if f[5] in ("busy", "idle") else "",
                        "jack": f[6] == "on", "usb_id": f[7] if len(f[7]) == 9 else ""})
        elif tag in apps:
            name = rest.strip()
            if name and name not in apps[tag]:
                apps[tag].append(name)
        elif tag == "CM":
            f = (rest.split("|") + [""] * 8)[:8]
            key = (f[3].strip(), f[4].strip(), f[6]) if f[2] == "usb" and f[6] else f[0]
            if key in seen:      # aynı USB kameranın ikinci düğümü
                continue
            seen.add(key)
            cam.append({"id": f[0], "name": f[1].strip(), "bus": f[2] if f[2] in _BUSES else "internal",
                        "vendor": f[3].strip(), "product": f[4].strip(), "driver": f[5].strip(),
                        "usb_id": f[6] if len(f[6]) == 9 else "", "state": f[7] if f[7] in ("busy", "idle", "nodriver") else ""})
    return {"mic": mic, "cam": cam, "mic_apps": apps["MU"], "cam_apps": apps["CU"]}


def merge(netifs: dict | None, av: dict | None) -> dict | None:
    """Ağ arabirimleri JSON'una (netif.parse) mikrofon/kamera listelerini ekler; boş listeler yazılmaz."""
    extra = {k: v for k, v in (av or {}).items() if v}
    if not extra:
        return netifs
    out = dict(netifs) if netifs else {"wifi_radio": None, "ifaces": []}
    out.update(extra)
    return out
