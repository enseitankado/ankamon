# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Docker imajı derlenirken çalışır: webssh'e Ankamon oturum kancasının (webssh/ankamon_hook.py,
kaynağı docker/rootfs/webssh-hook.py) çağrı noktalarını ekler — web terminal oturumlarının gerçek
açılış/kapanışı Oturumlar sayfasında listelensin diye (bkz. db/migrations/011_webshell_sessions.sql).
"""

import importlib.util
import pathlib
import shutil

# webssh'in kurulu olduğu dizin (Python sürümünden bağımsız: Alpine 3.23 = python3.12, 3.24 = python3.14).
base = pathlib.Path(importlib.util.find_spec("webssh").origin).parent
# Kancanın kendisi (Dockerfile /tmp'ye kopyalar; hedef dizin Python sürümüne bağlı olduğundan COPY ile yazılamaz).
shutil.copyfile("/tmp/webssh-hook.py", base / "ankamon_hook.py")


def patch(name, before, after):
    path = base / name
    src = path.read_text()
    assert before in src, f"webssh {name} beklenen satırı içermiyor (sürüm değişmiş olabilir): {before!r}"
    path.write_text(src.replace(before, after, 1))


# WebSocket worker'a iliştiği an = oturum gerçekten başladı.
patch(
    "handler.py",
    "                self.loop.add_handler(worker.fd, worker, IOLoop.READ)\n",
    "                self.loop.add_handler(worker.fd, worker, IOLoop.READ)\n"
    "                ankamon_hook.opened(worker)  # ankamon\n",
)
patch("handler.py", "import tornado.web\n", "import tornado.web\nfrom webssh import ankamon_hook  # ankamon\n")

# Worker kapanışı (pencere kapandı, exit, bağlantı koptu — hepsi buradan geçer).
patch(
    "worker.py",
    "        self.closed = True\n",
    "        self.closed = True\n"
    "        ankamon_hook.closed(self)  # ankamon\n",
)
patch("worker.py", "import logging\n", "import logging\nfrom webssh import ankamon_hook  # ankamon\n")

print("ankamon: webssh oturum kancası eklendi")
