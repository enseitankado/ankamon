# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Docker imajı derlenirken çalışır: webssh'e «sunucu kabuğu» kipini ekler (Sistem ▸ Sunucu kabuğu).

nginx yalnız /hostshell/ konumunda (oturum + yalnız sistem sahibi) X-Ankamon-Hostshell: 1 başlığını koyar; öteki
bütün konumlarda başlığı boşaltır, yani istemci uyduramaz. Başlık varsa get_args istemcinin gönderdiği hostname /
username / parola / anahtar değerlerini YOK SAYAR ve bağlantıyı host'un SSH'ına (127.0.0.1) sunucudaki anahtarla yapar:
  /data/ssh/host-shell      kesin anahtar (yalnız root okur; konteyner açılışında üretilir — entrypoint.sh)
  /data/ssh/host-shell.conf "<kullanıcı> <port>" (install.sh host'ta yetkilendirince yazar; yoksa kip kapalıdır)
Özel anahtar tarayıcıya ya da URL'ye hiç çıkmaz.
"""

import importlib.util
import pathlib

base = pathlib.Path(importlib.util.find_spec("webssh").origin).parent
path = base / "handler.py"
src = path.read_text()

before = "    def get_args(self):\n        hostname = self.get_hostname()\n"
after = '''    def get_hostshell_args(self):
        """Sunucu kabuğu (ankamon): nginx'in güvenilir başlığı varsa host'a anahtarla bağlanır."""
        try:
            user, port = open('/data/ssh/host-shell.conf').read().split()[:2]
            key = open('/data/ssh/host-shell').read()
        except (OSError, ValueError):
            raise InvalidValueError('Sunucu kabuğu kurulu değil (kurulum betiğini yeniden çalıştırın).')
        self.ssh_client.totp = ''
        return ('127.0.0.1', int(port), user, '', PrivateKey(key, '', '').get_pkey_obj())

    def get_args(self):
        if self.request.headers.get('X-Ankamon-Hostshell') == '1':
            return self.get_hostshell_args()
        hostname = self.get_hostname()
'''
assert before in src, "webssh handler.get_args beklenen biçimde değil (sürüm değişmiş olabilir)"
path.write_text(src.replace(before, after, 1))
print("ankamon: webssh sunucu kabuğu kipi eklendi")
