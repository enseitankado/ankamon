#!/bin/bash
# SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Sistem ▸ Güncelle'nin ana makine (host) yardımcısı. install.sh /usr/local/sbin/ankamon-update olarak kurar; systemd
# ankamon-update.path <DATA_DIR>/hostctl/update-request dosyası belirince, ankamon-update.timer her gün çalıştırır.
#
#   ankamon-update <kurulum dizini> <hostctl dizini> [check|apply]
#
# Konteyner depoyu ve git'i göremez; Arayüz (netif-ops) isteği update-request'e yazar, sonucu bu dosyalardan okur:
#   update-status  son denetimin sonucu (sekmeyle ayrılmış satırlar; biçim aşağıda)
#   update-run     güncellemenin durumu (state=idle|checking|running|ok|error, started, finished, message)
#   update.log     güncellemenin (install.sh --update) çıktısı
# İstek dosyası yoksa (zamanlayıcı) denetim yapılır. Güncelleme sürerken ikinci bir işlem başlamaz (flock).
#
# update-status biçimi:
#   checked<TAB><epoch>
#   item<TAB>core|ext<TAB><ad><TAB><şimdiki kısa kod><TAB><yeni kısa kod><TAB><durum><TAB><şimdiki konu><TAB><yeni konu><TAB><geride sayısı><TAB><kurulu sürüm><TAB><son sürüm>
#   change<TAB><ad><TAB><kısa kod><TAB><konu>             (en çok 10, yeni → eski)
#   release<TAB><ad><TAB><sürüm><TAB><tarih>             kurulu sürümden yeni, uzaktaki sürümler (CHANGELOG.md; en çok 5, yeni → eski)
#   note<TAB><ad><TAB><sürüm><TAB><madde>                o sürümün notları (en çok 15)
# Sürümler depo kökündeki VERSION ve CHANGELOG.md'den okunur (scripts/ankamon-surum.py üretir); yoksa alanlar boştur.
# durum: uptodate | available | dirty (elle değiştirilmiş) | fetch-failed | no-upstream | diverged (yalnız eklenti)
set -u
export LC_ALL=C
export GIT_TERMINAL_PROMPT=0

DIR=${1:?kurulum dizini}
CTL=${2:?hostctl dizini}
MODE=${3:-}
STATUS="$CTL/update-status"
RUN="$CTL/update-run"
LOG="$CTL/update.log"
REQ="$CTL/update-request"

mkdir -p "$CTL" && chmod 755 "$CTL"
if [ -z "$MODE" ]; then
    MODE=check
    if [ -f "$REQ" ]; then
        read -r MODE _ < "$REQ" || true
        rm -f "$REQ"
    fi
fi
case "$MODE" in check|apply) ;; *) exit 0 ;; esac

exec 9>"$CTL/update.lock"
if ! flock -n 9; then
    # Başka bir denetim/güncelleme sürüyor: apply isteği düşürülmez, kilit açılınca sırayla çalışır.
    [ "$MODE" = apply ] || exit 0
    flock 9
fi

g() { git -c safe.directory="$1" -C "$1" "${@:2}"; }
atomic() { mv -f "$1.tmp.$$" "$1" && chmod 644 "$1"; }
clean() { printf '%s' "$1" | tr '\t\r\n' '   ' | cut -c1-200; }

write_run() {  # state started finished message
    {
        printf 'state=%s\n' "$1"
        printf 'started=%s\n' "$2"
        printf 'finished=%s\n' "$3"
        printf 'message=%s\n' "$(clean "$4")"
    } > "$RUN.tmp.$$"
    atomic "$RUN"
}

# Özel eklenti depoları SSH adresiyle klonlanmıştır ve root'un anahtarı yoktur: root ile alınamazsa depo sahibinin ya da
# (yoksa) ilk normal kullanıcının SSH anahtarıyla yeniden denenir (install.sh ext_fetch ile aynı mantık; SUDO_USER onu besler).
key_user() {
    local u
    u=$(stat -c %U "$1" 2>/dev/null)
    if [ -n "$u" ] && [ "$u" != root ]; then echo "$u"; return; fi
    getent passwd | awk -F: '$3 >= 1000 && $3 < 60000 && $7 !~ /(nologin|false)$/ {print $1; exit}'
}
fetch_with_keys() {  # $1 depo; $2.. fetch bağımsız değişkenleri
    local d=$1 home key keys=() u
    shift
    g "$d" fetch -q "$@" >/dev/null 2>&1 && return 0
    u=$(key_user "$d"); [ -n "$u" ] || return 1
    home=$(getent passwd "$u" | cut -d: -f6)
    for key in "$home/.ssh/id_ed25519" "$home/.ssh/id_ecdsa" "$home/.ssh/id_rsa"; do [ -r "$key" ] && keys+=(-i "$key"); done
    [ ${#keys[@]} -gt 0 ] || return 1
    GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=15 -o IdentitiesOnly=yes ${keys[*]} -o UserKnownHostsFile=$home/.ssh/known_hosts -o StrictHostKeyChecking=accept-new" \
        git -c safe.directory="$d" -C "$d" fetch -q "$@" >/dev/null 2>&1
}

# Sürüm numarası: $1 depo, $2 revizyon (HEAD, uzak dal...) → VERSION'un ilk satırı (X.Y.Z değilse boş).
ver_of() {
    local v
    v=$(g "$1" show "$2:VERSION" 2>/dev/null | head -n1 | tr -d ' \r\n')
    case "$v" in ''|*[!0-9.]*) return 0 ;; esac
    printf '%s' "$v" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' && printf '%s' "$v"
    return 0
}
# $1 > $2 mı (sürüm sıralaması)? $2 boşsa her sürüm daha yenidir.
ver_gt() {
    [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -n1)" = "$1" ]
}
# Uzaktaki CHANGELOG.md'den, kurulu sürümden ($4) yeni sürümlerin notları: release/note satırları. $1 ad, $2 depo, $3 uzak revizyon
release_notes() {
    local name=$1 d=$2 rem=$3 cur=$4 shown=0 kind ver date text
    g "$d" show "$rem:CHANGELOG.md" 2>/dev/null | awk '
        /^## /{ if (match($0, /[0-9]+\.[0-9]+\.[0-9]+/)) { ver=substr($0, RSTART, RLENGTH); date=""
                    if (match($0, /[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]/)) date=substr($0, RSTART, RLENGTH)
                    print "H\t" ver "\t" date; on=1 } else on=0; next }
        on && /^[-*] /{ sub(/^[-*] +/, ""); print "N\t" ver "\t" $0 }' \
    | while IFS=$'\t' read -r kind ver date; do
        if [ "$kind" = H ]; then
            # Kurulu sürüm biliniyorsa yalnız ondan yeniler; bilinmiyorsa yalnız en son sürüm gösterilir.
            if [ -n "$cur" ]; then ver_gt "$ver" "$cur" || { skip=1; continue; }; elif [ "$shown" -ge 1 ]; then skip=1; continue; fi
            [ "$shown" -lt 5 ] || { skip=1; continue; }
            skip=0; shown=$((shown + 1)); n=0
            printf 'release\t%s\t%s\t%s\n' "$name" "$ver" "$date"
        else
            [ "${skip:-1}" = 0 ] || continue
            n=$((n + 1)); [ "$n" -le 15 ] || continue
            text=$date   # N satırında üçüncü alan madde metnidir (read son alana kalanı da yazar)
            printf 'note\t%s\t%s\t%s\n' "$name" "$ver" "$(clean "$text")"
        fi
    done
}

# Tek depoyu denetler ve update-status satırlarını stdout'a yazar. $1 core|ext, $2 ad, $3 dizin
check_repo() {
    local kind=$1 name=$2 d=$3 cur new state="uptodate" cs ns n=0 branch upstream rem
    [ -d "$d/.git" ] || return 0
    cur=$(g "$d" rev-parse HEAD 2>/dev/null) || return 0
    cs=$(g "$d" log -1 --format=%s HEAD 2>/dev/null)
    if [ "$kind" = core ]; then
        branch=$(g "$d" rev-parse --abbrev-ref HEAD 2>/dev/null)
        [ -n "$branch" ] && [ "$branch" != HEAD ] || branch=${TIHA_MON_BRANCH:-main}
        branch=${TIHA_MON_BRANCH:-$branch}
        if ! fetch_with_keys "$d" --depth 30 origin "$branch"; then
            state=fetch-failed; new=$cur; ns=$cs
        else
            new=$(g "$d" rev-parse FETCH_HEAD 2>/dev/null) || new=$cur
            ns=$(g "$d" log -1 --format=%s FETCH_HEAD 2>/dev/null)
            rem=FETCH_HEAD
        fi
    else
        upstream=$(g "$d" rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>/dev/null) || upstream=
        if [ -z "$upstream" ]; then
            state=no-upstream; new=$cur; ns=$cs
        elif ! fetch_with_keys "$d" origin; then
            state=fetch-failed; new=$cur; ns=$cs
        else
            new=$(g "$d" rev-parse "$upstream" 2>/dev/null) || new=$cur
            ns=$(g "$d" log -1 --format=%s "$upstream" 2>/dev/null)
            rem=$upstream
        fi
    fi
    if [ "$state" = uptodate ] && [ "$cur" != "$new" ]; then
        if g "$d" merge-base --is-ancestor "$new" "$cur" 2>/dev/null; then
            state=uptodate            # yerel kopya uzaktan ileride (geliştirme kopyası): güncelleme gerekmez
        elif [ "$kind" = ext ] && ! g "$d" merge-base --is-ancestor "$cur" "$new" 2>/dev/null; then
            state=diverged
        else
            state=available
        fi
    fi
    if [ "$state" != fetch-failed ] && [ "$state" != no-upstream ] \
        && [ -n "$(g "$d" status --porcelain --untracked-files=no 2>/dev/null)" ]; then
        state=dirty
    fi
    if [ "$state" = available ] || [ "$state" = dirty ] && [ "$cur" != "$new" ]; then
        if g "$d" merge-base HEAD "$rem" >/dev/null 2>&1; then
            n=$(g "$d" rev-list --count "HEAD..$rem" 2>/dev/null || echo 0)
            g "$d" log -n 10 --format='%h%x09%s' "HEAD..$rem" 2>/dev/null | while IFS=$'\t' read -r sha subj; do
                printf 'change\t%s\t%s\t%s\n' "$name" "$sha" "$(clean "$subj")"
            done
        else
            n=1   # geçmiş yerelde yok (sığ klon): yalnız en son kayıt bilinir
            printf 'change\t%s\t%s\t%s\n' "$name" "$(g "$d" rev-parse --short "$new")" "$(clean "$ns")"
        fi
    fi
    # Sürüm numaraları (VERSION) ve uzaktaki yeni sürümlerin notları (CHANGELOG.md): yoksa boş.
    local curver newver
    curver=$(ver_of "$d" HEAD)
    newver=$curver
    [ -z "${rem:-}" ] || newver=$(ver_of "$d" "$rem")
    printf 'item\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$kind" "$name" "$(g "$d" rev-parse --short "$cur")" \
        "$(g "$d" rev-parse --short "$new")" "$state" "$(clean "$cs")" "$(clean "$ns")" "$n" "$curver" "$newver"
    if [ -n "${rem:-}" ] && [ "$cur" != "$new" ] && [ -n "$newver" ]; then
        release_notes "$name" "$d" "$rem" "$curver"
    fi
}

do_check() {
    local d out="$STATUS.tmp.$$"
    {
        printf 'checked\t%s\n' "$(date +%s)"
        check_repo core Ankamon "$DIR"
        for d in "$DIR"/ext/*/; do
            d=${d%/}
            check_repo ext "${d##*/}" "$d"
        done
    } > "$out"
    mv -f "$out" "$STATUS" && chmod 644 "$STATUS"
}

started=$(date +%s)
case "$MODE" in
check)
    # Güncelleme sürerken (ya da bitmiş durumunu korumak için) update-run'a dokunulmaz; yalnız durum dosyası yenilenir.
    do_check
    ;;
apply)
    write_run running "$started" "" "Güncelleme başladı"
    : > "$LOG"; chmod 644 "$LOG"
    # install.sh özel eklenti depoları için SUDO_USER'ın SSH anahtarlarını dener (ext_fetch).
    export SUDO_USER=${SUDO_USER:-$(key_user "$DIR")}
    export ANKAMON_DUZ=1
    # Çıktıdaki ilerleme: install.sh kendi satırlarını yazar; sekmesi son satırları gösterir.
    if "$DIR/install.sh" --update --duz >> "$LOG" 2>&1; then
        write_run ok "$started" "$(date +%s)" "Güncelleme tamamlandı"
    else
        write_run error "$started" "$(date +%s)" "Güncelleme tamamlanamadı; ayrıntı aşağıdaki günlükte (yeni sürüm açılmadıysa install.sh önceki sürüme döner)"
    fi
    do_check
    ;;
esac
exit 0
