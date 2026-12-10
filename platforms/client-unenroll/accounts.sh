# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later

# İstemciyi kaldır ▸ Ankamon'un kilitlediği hesaplar (Linux): hazırlık. Hesabı kilitle'nin kayıt dizinindeki bütün hesaplar
# actions/user-unlock'a verilir; o betik bu betiğin ARKASINA eklenir (items.json "action"). Kilitli hesap yoksa bir şey yapılmaz.
KAYIT=/var/lib/ankamon/kilitli-hesaplar
KULLANICILAR=$(ls -1 "$KAYIT" 2>/dev/null | tr '\n' ' ')
if [ -z "$(printf '%s' "$KULLANICILAR" | tr -d ' ')" ]; then
    rmdir "$KAYIT" 2>/dev/null
    echo "Ankamon'un kilitlediği hesap yok."
    exit 0
fi
export KULLANICILAR
