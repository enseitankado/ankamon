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

"""Ansible stdout callback'i: her cihazın sonucu biter bitmez tek JSON satırı (executor/ansible_gate okur).

ansible-core'da makinece okunur bir stdout callback'i yok (json callback'i ansible.posix koleksiyonunda, kurulu değil;
eskiden kullanılan --tree seçeneği ansible-core 2.23'te kalkıyor). Callback eklentisi Ansible'ın kararlı uzantı noktasıdır.
Satır biçimi: ANKAMON-RESULT {"host": "d<id>", "task": görev adı, "status": ok|failed|unreachable|skipped, "rc", "stdout",
"stderr", "msg", "changed"}
"""
from __future__ import annotations

import json
import sys

from ansible.plugins.callback import CallbackBase

DOCUMENTATION = """
name: ankamon_results
type: stdout
short_description: Ankamon — cihaz başına tek JSON satırı
description:
  - Her görev sonucunu (ok, failed, unreachable, skipped) "ANKAMON-RESULT " önekli tek JSON satırı olarak yazar.
"""

PREFIX = "ANKAMON-RESULT "


class CallbackModule(CallbackBase):
    CALLBACK_VERSION = 2.0
    CALLBACK_TYPE = "stdout"
    CALLBACK_NAME = "ankamon_results"

    def _emit(self, result, status: str) -> None:
        data = getattr(result, "result", None)
        if data is None:  # ansible-core < 2.19
            data = result._result
        host = getattr(result, "host", None) or result._host
        task = getattr(result, "task", None) or result._task
        line = {
            "host": host.get_name(),
            "task": task.get_name() if task is not None else "",
            "status": status,
            "rc": data.get("rc"),
            "stdout": data.get("stdout") or "",
            "stderr": data.get("stderr") or "",
            "msg": str(data.get("msg") or ""),
            "changed": bool(data.get("changed")),
        }
        sys.stdout.write(PREFIX + json.dumps(line, ensure_ascii=False) + "\n")
        sys.stdout.flush()

    def v2_runner_on_ok(self, result) -> None:
        self._emit(result, "ok")

    def v2_runner_on_failed(self, result, ignore_errors: bool = False) -> None:
        self._emit(result, "failed")

    def v2_runner_on_unreachable(self, result) -> None:
        self._emit(result, "unreachable")

    def v2_runner_on_skipped(self, result) -> None:
        self._emit(result, "skipped")
