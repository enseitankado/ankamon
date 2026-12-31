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

"""Ekran bağlantısı kurulurken yapılan işin tarayıcıya bildirilmesi (kullanıcı isteği 2026-12-31: beklerken ne yapıldığı görünsün).

Köprü ilk görüntüden önce birkaç saniyelik iş yapar: eklentinin ekran kaynağını dener, cihazda ekran programını hazırlar, ona
bağlanır. Sayfa `stages=1` ile isterse bu adımlar AYNI WebSocket'ten metin çerçevesi (JSON) olarak gider. RFB baytları hep ikili
çerçevedir: sayfa metin çerçevelerini noVNC'den önce alıp ayırır (docker/rootfs/screen/tile-link.js), karışmaz.

  {"step": "source|prepare|login|wait|", "source": "<kaynak adı>", "paused": true|false}

  step    yapılan iş: kaynak deneniyor · cihazda ekran programı hazırlanıyor · programa bağlanılıyor · programın yeniden açılması
          bekleniyor (oturum değişti) · boş: bekleyen iş yok
  source  denenen ya da görüntünün geldiği yol; masaüstü adındaki «-src:» ile aynı ad (bkz. remote.desktop_name). Çekirdek adın
          ne anlama geldiğini bilmez, yalnız taşır.
  paused  kaynak bağlı ama şu an görüntü vermiyor (bilgisayar kilitli; bkz. source_share.py)

Paylaşılan yayında bir `Stages` yayının kendisindedir (shared_feed.ScreenFeed.stages): yayını kuran da, kurulmasını bekleyenler de
aynı adımları görür; sonradan katılan o anki durumu alır. Müdahalede her bağlantının kendi `Stages`'i vardır.
"""

from __future__ import annotations

from typing import Callable

Listener = Callable[[dict], None]


class Stages:
    """Bir bağlantının o anki adımı ve onu izleyen pencereler."""

    def __init__(self) -> None:
        self._state: dict = {}
        self._listeners: list[Listener] = []

    def tell(self, **news) -> None:
        """Değişeni yazar ve durumu izleyenlere bütün olarak yollar; değişen yoksa bir şey gitmez."""
        if all(self._state.get(key) == value for key, value in news.items()):
            return
        self._state.update(news)
        for listener in list(self._listeners):
            listener(dict(self._state))

    def listen(self, listener: Listener) -> None:
        self._listeners.append(listener)
        if self._state:
            listener(dict(self._state))

    def unlisten(self, listener: Listener) -> None:
        if listener in self._listeners:
            self._listeners.remove(listener)
