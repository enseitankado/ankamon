# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Ansible eylem eklentisi: ``raw`` gibi komutu cihaza olduğu gibi gönderir, ayrıca standart girdisine veri yazar.

ansible.builtin.raw stdin almaz. Ankamon'un bazı işleri betiği ya da gizli değeri stdin'den verir (komut satırına, SSH etkinlik
kaydına ya da cihazın diskine yazılmasın; Windows'ta komut satırı 8191 karakterle sınırlı). Ansible'ın kendi Windows modülleri
de aynı alt düzey yolu kullanır: ``_low_level_execute_command(in_data=...)`` → ssh bağlantısı veriyi stdin'e yazar, tty açmaz.
Cihazda Python gerekmez; modül çalıştırılmadığından cihazın syslog'una çağrı kaydı da düşmez. (executor/ansible_gate)
Argümanlar: cmd (uzak komut), stdin (metin; UTF-8 gönderilir).
"""
from __future__ import annotations

from ansible.plugins.action import ActionBase


class ActionModule(ActionBase):
    TRANSFERS_FILES = False

    def run(self, tmp=None, task_vars=None):
        result = super().run(tmp, task_vars or {})
        del tmp
        if self._task.check_mode:
            result["skipped"] = True
            return result
        data = self._task.args.get("stdin")
        in_data = data.encode("utf-8") if isinstance(data, str) else data
        result.update(self._low_level_execute_command(self._task.args.get("cmd"), in_data=in_data, executable=False,
                                                      sudoable=False))
        result["changed"] = True
        if "rc" in result and result["rc"] != 0:
            result["failed"] = True
            result["msg"] = "non-zero return code"
        return result
