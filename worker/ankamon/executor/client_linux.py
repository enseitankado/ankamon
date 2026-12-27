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

"""«İstemci kur» ve «İstemci güncelle» hazır komutlarının Linux uygulaması (kullanıcı isteği 2026-12-25; ortak kısım ve sözleşme
executor/client_lifecycle.py). Önceki executor/auto_client_enroll.py'nin Linux yolu.

Kur: cihaz onaylı ve kimliği sabitlenmiş olmalı (parola yalnız kimliği kanıtlanan cihaza gider; yeni onaylanan cihazın kimliği
burada kaydedilir). Linux hesapları (Ayarlar ▸ Cihaz erişimi) sırayla denenir — süzgeç cihaza özel kullanıcı/parola dosyası yerine
denenen hesabı kullanır (ANKAMON_SSHPASS_DIRECT), kimlik sabitlemesi sürer. Giren hesapla katılım betiği SSH oturumunda çalışır;
hesap root değilse sudo ile (parola stdin'den, sudo -v; NOPASSWD'de de doğru). Betik cihazı bildirir, cihaz anahtara geçer
(device_ssh_trust.auth = 'key'): başarı buradan doğrulanır.
Güncelle: Ankamon'un anahtarıyla girilir (olmazsa hesaplar denenir), betik yeniden çalışır; başarı cihazdaki katılım sürüm izinin
yükselmesiyle doğrulanır.
"""

from __future__ import annotations

import shlex

from .. import activity, ssh_trust
from . import ansible_gate
from . import client_lifecycle as cl

TIMEOUT = 900   # katılım betiği paket kurabilir (OpenSSH/ethtool): yavaş ağda dakikalar sürer
DIRECT = {"ANKAMON_SSHPASS_DIRECT": "1"}

# stdin'in 1. satırı hesabın parolası, kalanı katılım komutu. Hesap root değilse sudo -v parolayı doğrular (önbelleğe alır;
# NOPASSWD'de sormaz), komut sudo -n ile yönetici olarak çalışır — parola hiçbir durumda kabuğa komut olarak gitmez.
RUN = ("IFS= read -r p; c=$(cat); if [ \"$(id -u)\" -eq 0 ]; then printf '%s\\n' \"$c\" | sh; "
       "else printf '%s\\n' \"$p\" | sudo -S -p '' -v 2>/dev/null; printf '%s\\n' \"$c\" | sudo -n sh; fi")


def probe(device: dict, user: str, password: str, env: dict) -> tuple[dict, bool]:
    """Bu hesapla girilebiliyor mu ve hesap root mu. Döner: (kapı sonucu, root mu)."""
    res = ansible_gate.run_one(device, user, password, command="id -u", timeout=30, connect_timeout=8, extra_env=env)
    out = (res.get("stdout") or "").strip()
    return res, res["rc"] == 0 and out.splitlines()[-1:] == ["0"]


def login(device: dict, accounts: list[tuple[str, str]], t: cl.Target, check=probe) -> tuple[str, str, bool] | None:
    """Hesapları sırayla dener. Döner: (kullanıcı, parola, yönetici mi) ya da None. Cihaza hiç ulaşılamıyorsa erken biter.
    check: hesabı deneyen işlev (Windows uygulaması kendi yönetici yoklamasını verir)."""
    for user, password in accounts:
        res, admin = check(device, user, password, DIRECT)
        if res["rc"] == 0:
            t.log(f"«{user}» hesabıyla girildi.")
            return user, password, admin
        text = (res.get("stderr") or "") + (res.get("output") or "")
        if res["rc"] == 5 or "Permission denied" in text or "denied" in text.lower():
            t.log(f"«{user}» hesabı kabul edilmedi.")
            continue
        t.log(f"«{user}» ile bağlanılamadı: {cl.short(res)}")
        if res["status"] in ("unreachable", "timeout"):
            return None   # cihaz yanıt vermiyor: öteki hesaplar da denenmez
    return None


def prepare_ssh(conn, t: cl.Target) -> str | None:
    """Parolalı SSH girişinden önce: yeni onaylanan cihazın kimliği kaydedilir. Girilemeyecekse nedeni (Atlandı metni) döner."""
    fresh = t.auth not in (None, "none") and t.no_keys
    if fresh and cl.pin_now(conn, t.device_id, t.ip):
        t.pinned = True
    if t.approved:
        return None
    if fresh:
        return "Atlandı: cihazın uzaktan yönetim servisi (SSH) yanıt vermiyor; yönetim kimliği kaydedilemedi."
    if t.auth not in (None, "none"):
        return "Atlandı: cihazın yönetim kimliği değişmiş; Cihaz güveni'nden yeni kimliği onaylayın."
    return ("Atlandı: cihaz henüz onaylanmadı. «Ankamon istemcisi ekle» penceresinden ekleyin (hedef olarak seçmek onaydır) ya da "
            "Cihaz güveni'nden onaylayın.")


def installed_version(device: dict, user: str, password: str, env: dict) -> int | None:
    """Cihazdaki katılım izinin sürümü (güncelleme sonrası doğrulama); okunamazsa None."""
    res = ansible_gate.run_one(device, user, password, command="head -n1 /var/lib/ankamon/bilesenler/katilim 2>/dev/null | cut -d'|' -f1",
                               timeout=30, connect_timeout=8, extra_env=env)
    if res.get("rc") != 0:
        return None
    for line in reversed(cl.ANSI.sub("", (res.get("stdout") or "")).strip().splitlines()):
        if line.strip().isdigit():
            return int(line.strip())
    return None


def _enroll(conn, t: cl.Target, device: dict, user: str, password: str, env: dict) -> dict:
    """Katılım betiğini SSH oturumunda çalıştırır (komut tek kullanımlık, bitince iptal)."""
    tok = cl.token(t.ip, cl.server_addr(t.ip), t.takeover)
    try:
        command = (tok.get("commands") or {}).get("linux")
        if not command:
            raise RuntimeError("Linux katılım komutu üretilemedi.")
        return ansible_gate.run_one(device, user, password, command="sh -c " + shlex.quote(RUN),
                                    stdin=password + "\n" + command + "\n", timeout=TIMEOUT, connect_timeout=10, extra_env=env)
    finally:
        cl.revoke(conn, tok["code"])


def _output(res: dict) -> str:
    return cl.ANSI.sub("", ((res.get("stdout") or "") + "\n" + (res.get("stderr") or "")).strip())[-6000:]


def install(conn, t: cl.Target) -> dict:
    skip = prepare_ssh(conn, t)
    if skip:
        return {"status": "skipped", "rc": None, "output": skip}
    accounts = cl.accounts(conn, t, "root")
    if not accounts:
        cl.note(conn, t.device_id, cl.no_account("linux"))
        return {"status": "failed", "rc": None, "output": cl.no_account("linux")}
    ssh_trust.sync(conn)   # süzgecin onay/kimlik dosyaları güncel olsun
    device = {"id": t.device_id, "ip": t.ip}
    found = login(device, accounts, t)
    if found is None:
        cl.note(conn, t.device_id, "Hiçbir cihaz yönetici hesabıyla girilemedi. " + " ".join(t.lines))
        return t.result("failed")
    user, password, _ = found
    t.log("İstemci ekleme betiği çalıştırılıyor…")
    try:
        res = _enroll(conn, t, device, user, password, DIRECT)
    except Exception as e:  # noqa: BLE001
        cl.note(conn, t.device_id, str(e))
        t.log(str(e))
        return t.result("failed")
    ssh_trust.sync(conn)
    if cl.keyed(conn, t.device_id):
        cl.note(conn, t.device_id, "", ok=True)
        activity.record(conn, f"İstemci kuruldu («{user}» hesabıyla): {t.name}")
        t.log("İstemci kuruldu; cihaz artık Ankamon'dan yönetilebilir.")
        return t.result("ok", 0, _output(res))
    cl.note(conn, t.device_id, "İstemci ekleme betiği tamamlanamadı: " + (cl.short(res) if res["rc"] != 0 else "cihaz anahtara geçmedi"))
    t.log("İstemci kurulamadı: " + (cl.short(res) if res["rc"] != 0 else "betik çalıştı ama cihaz Ankamon'a eklenmedi."))
    return t.result("failed", res.get("rc"), _output(res))


def update(conn, t: cl.Target) -> dict:
    latest = cl.latest_enroll_version("linux")
    device = {"id": t.device_id, "ip": t.ip}
    found, env = None, {}
    key_user, key_password = ssh_trust.admin_access(conn, None)
    res, admin = probe(device, key_user, key_password or ssh_trust.NO_PASSWORD, {})
    if res["rc"] == 0:
        found = (key_user, key_password or ssh_trust.NO_PASSWORD, admin)
        t.log("Ankamon'un anahtarıyla girildi.")
    else:
        accounts = cl.accounts(conn, t, "root")
        if not accounts:
            return {"status": "failed", "rc": None, "output": cl.no_account("linux")}
        ssh_trust.sync(conn)
        found, env = login(device, accounts, t), DIRECT
    if found is None:
        cl.note(conn, t.device_id, "İstemci güncellenemedi: cihaza girilemedi. " + " ".join(t.lines))
        return t.result("failed")
    user, password, _ = found
    t.log("İstemci ekleme betiği yeniden çalıştırılıyor (güncelleme)…")
    try:
        res = _enroll(conn, t, device, user, password, env)
    except Exception as e:  # noqa: BLE001
        t.log(str(e))
        return t.result("failed")
    ssh_trust.sync(conn)
    now_ver = installed_version(device, user, password, env)
    if now_ver is not None and (not latest or now_ver >= latest):
        cl.note(conn, t.device_id, "", ok=True)
        activity.record(conn, f"İstemci güncellendi (ekleme betiği sürüm {now_ver}, «{user}» hesabıyla): {t.name}")
        t.log(f"İstemci ekleme betiği sürüm {now_ver} ile yeniden kuruldu.")
        return t.result("ok", 0, _output(res))
    why = cl.short(res) if res["rc"] not in (0, None) else f"cihazdaki sürüm güncellenmedi (okunan: {now_ver})"
    cl.note(conn, t.device_id, "İstemci güncellenemedi: " + why)
    t.log("İstemci güncellenemedi: " + why)
    return t.result("failed", res.get("rc"), _output(res))
