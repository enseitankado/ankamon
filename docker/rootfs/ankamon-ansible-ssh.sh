#!/bin/sh
# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# Ansible'ın ssh'i (kullanıcı isteği 2026-12-09: Ankamon'un cihaz işleri Ansible altyapısında). /etc/ansible/ansible.cfg
# ssh_executable olarak bunu gösterir; her bağlantı SSH güveni süzgecinden (/usr/local/bin/sshpass = ankamon-sshpass.sh)
# geçer: onaysız cihaza bağlanılmaz, kimlik sabitlenir, anahtarlı cihazda yalnız anahtar, cihaza özel kullanıcı/parola.
# Parola Ansible'a hiç verilmez (password_mechanism = disable): çağıran SSHPASS ortam değişkeniyle verir (executor/ansible_gate).
# Parola yoksa süzgeç anahtarlı cihaza anahtarla bağlanır, parolalı cihazda «parola tanımlı değil» deyip çıkar.
# Parola seçenekleri Ansible'ınkilerin ÖNÜNE yazılır (ssh'te ilk geçen -o geçerlidir): parolasız çağrıda Ansible
# PasswordAuthentication=no ekler, parolalı cihaz yine parolayla girebilsin. Anahtarlı cihazda süzgecin seçenekleri daha da öndedir.
# ANKAMON_ANSIBLE_NO_STDIN=1 (raw kipi): Ansible stdin'e bir pty bağlar ve iş bitene dek açık tutar; stdin okuyan uzak komut
# sonsuza dek beklerdi. Eski doğrudan sshpass çağrılarındaki gibi /dev/null verilir (hemen dosya sonu).
: "${SSHPASS:=ankamon-parola-tanimsiz}"
export SSHPASS
set -- -o PubkeyAuthentication=no -o PreferredAuthentications=password,keyboard-interactive \
    -o PasswordAuthentication=yes -o KbdInteractiveAuthentication=yes "$@"
if [ "${ANKAMON_ANSIBLE_NO_STDIN:-}" = 1 ]; then
    exec sshpass -e ssh "$@" < /dev/null
fi
exec sshpass -e ssh "$@"
