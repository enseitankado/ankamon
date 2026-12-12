# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Docker imajı derlenirken çalışır: webssh'in handler.py'ındaki eşzamanlılık hatasını düzeltir.

Hata: POST işleyicisi `workers = clients.get(ip, {})` ile BOŞ bir yerel sözlük alır (henüz
`clients[ip]`'e yazılmamış), sonra `yield future` ile SSH bağlantısı kurulana kadar askıya alınır.
Aynı istemci IP'sinden (tek sayfadaki birden çok iframe — /multishell/ — hep aynı IP) iki istek
üst üste gelirse, ikisi de "workers" için AYRI birer boş sözlük alır; hangisi önce biterse
`clients[ip] = workers` ile kendi sözlüğünü yazar, sonra geç biten isteğin `clients[ip] = workers`
ataması önce yazılanı SİLER. Önce biten isteğin worker'ı artık `clients[ip]` altında bulunamaz;
o panonun WebSocket'i açılınca "Websocket authentication failed" ile reddedilir.

Düzeltme: `clients.setdefault(ip, {})` ile sözlüğü `yield`'den ÖNCE, tek seferde oluştur/al — aynı
IP'den gelen eşzamanlı istekler aynı sözlük nesnesini paylaşır, yarış ortadan kalkar.
"""

import importlib.util
import pathlib

# webssh'in kurulu olduğu dizin (Python sürümünden bağımsız: Alpine 3.23 = python3.12, 3.24 = python3.14).
WEBSSH = pathlib.Path(importlib.util.find_spec("webssh").origin).parent

path = WEBSSH / "handler.py"
src = path.read_text()

before = "        workers = clients.get(ip, {})"
after = "        workers = clients.setdefault(ip, {})  # ankamon: atomik al/oluştur, yarış durumunu önler"
assert before in src, "webssh handler.py beklenen satırı içermiyor (sürüm değişmiş olabilir)"
src = src.replace(before, after, 1)

before2 = "        else:\n            if not workers:\n                clients[ip] = workers\n            worker.src_addr"
after2 = "        else:\n            worker.src_addr"
assert before2 in src, "webssh handler.py'daki artık gereksiz 'if not workers' bloğu bulunamadı"
src = src.replace(before2, after2, 1)

# WebSocket'i POST'tan farklı adres ailesiyle açılan tarayıcı (kullanıcı isteği 2026-12-12, vaka ev-pi): sayfa ve POST IPv4'ten
# (192.168.0.101), WebSocket aynı sunucu adının IPv6 link-local adresinden (fe80::…) gelebilir. webssh worker'ı istemci
# IP'siyle eşleştirdiğinden WebSocket "yetkisiz" sayılıp kapatılıyor, terminal açılışta 3 sn sonra kopuyordu (ve sayfa aynı bileti
# yeniden deneyip «Authentication failed» ile kullanıcı adı/parola formuna düşüyordu). Worker kimliği POST yanıtında yalnız
# bağlantıyı kuran tarayıcıya verilen, tahmin edilemez rastgele bir değerdir (POST biletle korunur): önce kendi IP'sinde, yoksa
# öteki IP'lerde aranır.
before3 = """        workers = clients.get(self.src_addr[0])
        if not workers:
            self.close(reason='Websocket authentication failed.')
            return

        try:
            worker_id = self.get_value('id')
        except (tornado.web.MissingArgumentError, InvalidValueError) as exc:
            self.close(reason=str(exc))
        else:
            worker = workers.get(worker_id)
"""
after3 = """        try:
            worker_id = self.get_value('id')
        except (tornado.web.MissingArgumentError, InvalidValueError) as exc:
            self.close(reason=str(exc))
        else:
            workers = clients.get(self.src_addr[0]) or {}
            if not workers.get(worker_id):  # ankamon: POST başka adres ailesinden gelmiş olabilir
                workers = next((w for w in list(clients.values()) if w and w.get(worker_id)), workers)
            worker = workers.get(worker_id)
"""
assert before3 in src, "webssh handler.py'daki WsockHandler.open beklenen gövdeyi içermiyor (sürüm değişmiş olabilir)"
src = src.replace(before3, after3, 1)

path.write_text(src)
print("ankamon: webssh handler.py yarış durumu düzeltmesi uygulandı")
