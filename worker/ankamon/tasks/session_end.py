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

"""Cihaz oturumlarının "cihaz çevrimdışı oldu" ('offline') kapanışlarını netleştirir (göç 023).

Kapanış mesajı gelmeden cihaz çevrimdışı olunca oturum 'offline' kapatılır (bkz. device_sessions.py) —
ama bu tek etiket çok farklı durumları topluyordu (kullanıcı isteği). Cihaz yeniden erişilebilir olunca
SSH ile kendi açılış günlüğüne (journalctl, kalıcı) bakılır; oturumun açık olduğu açılışın nasıl bittiği:

  - systemd kapanış izi ("Journal stopped", systemd-shutdown, "System is powering down/rebooting") varsa:
    düzenli kapatma ('shutdown') ya da yeniden başlatma ('reboot') — menüden/komutla. Kapatmada kim:
    Ankamon "Kapat" işi mi, cihazın başındaki kullanıcı mı (bkz. attribute_shutdowns).
  - İz yoksa açılış ANİDEN bitmiştir. Pardus eta-shutdown (/etc/pardus/eta-shutdown.conf) da kapatmayı
    `poweroff -f` ile yapar (iz bırakmaz — elektrik kesintisiyle aynı görünür); ayrım ayarına göre yapılır:
      * [AUTO_SHUTDOWN] enabled ve kapanış o saatte (10 dk önce "1 saat ertele" uyarısı; ertelenirse saat
        kayar): 'auto_timed';
      * [TIMED_MODE] mode = shutdown ve oturum en az o süre (işlem yapılmayınca kapanma, en az 5 dk) açık
        kaldıysa: 'auto_idle' (girişin kendisi bir etkinliktir; daha kısa oturum bununla kapanamaz);
      * aksi halde ya da sonraki açılışta dosya sistemi onarıldıysa (EXT4 recovery): 'power_loss' —
        elektrik kesintisi / güç düğmesine basılı tutarak zorla kapatma.
  - Oturum cihazın ŞU ANKİ açılışındaysa cihaz kapanmamıştır: 'network' (yalnız ağ bağlantısı koptu).

Doğrulama (2026-10-19, "B Blok - Arge 1 (AMD)"): felsefe oturumu 09:28'de açıldı, 09:48:19'da açılış
günlüğü aniden bitti, `last -x` "crash" — eta-shutdown 20 dk boşta kapatmasıydı (poweroff -f).
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone

from .. import ssh_trust
from ..executor import ssh_script_batch
from ..executor.jobs import _device_access

log = logging.getLogger(__name__)

_LOOKBACK_DAYS = 30
_BATCH = 200

# Cihazda (salt okuma): son açılışların başı/sonu (epoch), kapanış izi, tür, sonraki açılışta EXT4 onarımı;
# eta-shutdown ayarı; şimdiki açılışın başı; saat dilimi.
SCRIPT = r"""
for b in $(journalctl --list-boots --no-pager -q 2>/dev/null | awk '$1 < 0 {print $1}' | tail -15); do
  s=$(journalctl -b "$b" -o short-unix -q --no-pager 2>/dev/null | head -1 | cut -d' ' -f1)
  e=$(journalctl -b "$b" -n 1 -o short-unix -q --no-pager 2>/dev/null | cut -d' ' -f1)
  tail=$(journalctl -b "$b" -n 300 -q --no-pager -o cat 2>/dev/null)
  clean=0; printf '%s\n' "$tail" | grep -qE 'Journal stopped|systemd-shutdown|System is powering down|System is rebooting' && clean=1
  kind=poweroff; printf '%s\n' "$tail" | grep -qE 'System is rebooting|Reached target.*Reboot|reboot\.target' && kind=reboot
  rec=0; journalctl -b "$((b + 1))" -k -q --no-pager -o cat 2>/dev/null | head -600 | grep -qiE 'EXT4-fs.*(recovery complete|orphan)' && rec=1
  echo "B ${s%.*} ${e%.*} $clean $kind $rec"
done
echo "N $(journalctl -b 0 -o short-unix -q --no-pager 2>/dev/null | head -1 | cut -d' ' -f1 | cut -d. -f1)"
echo "C $(tr '\n' ';' < /etc/pardus/eta-shutdown.conf 2>/dev/null)"
echo "T $(date +%z)"
"""


def run(conn) -> None:
    _check_offline(conn)
    attribute_shutdowns(conn)


# Düzenli kapatmayı ('shutdown') kimin yaptığı: kapanıştan önceki bu süre içinde o cihazı kapsayan bir
# Ankamon "Kapat" işi (audit_log job.create {action: shutdown}) varsa Ankamon'dan, yoksa cihazın
# başındaki kullanıcı (menü / güç düğmesine kısa basma). eta-shutdown'ın otomatik kapatması buraya düşmez
# (`poweroff -f` iz bırakmaz — bkz. üst not); cihaza elle SSH ile verilen komut ayırt edilemez.
_REMOTE_WINDOW = "10 minutes"
_DETAIL_GENERIC = ("Cihaz kapatıldı (menüden ya da komutla)",)   # eski kayıtlar da yeniden etiketlensin


def attribute_shutdowns(conn) -> None:
    conn.execute(f"""
        UPDATE device_sessions s SET end_detail = COALESCE(
            'Cihaz Ankamon''dan kapatıldı (' || (
                SELECT a.username FROM audit_log a
                WHERE a.action = 'job.create' AND a.detail->>'action' = 'shutdown'
                  AND a.detail->'devices' @> to_jsonb(s.device_id)
                  AND a.time BETWEEN s.ended_at - interval '{_REMOTE_WINDOW}' AND s.ended_at + interval '1 minute'
                ORDER BY a.time DESC LIMIT 1) || ')',
            'Cihaz kullanıcı tarafından kapatıldı')
        WHERE s.end_reason = 'shutdown' AND s.ended_at IS NOT NULL
          AND (s.end_detail IS NULL OR s.end_detail = ANY(%s))
    """, (list(_DETAIL_GENERIC),))


def _check_offline(conn) -> None:
    rows = conn.execute(f"""
        SELECT s.id, s.device_id, extract(epoch FROM s.started_at)::bigint AS started, host(b.ip) AS ip
        FROM device_sessions s JOIN devices b ON b.id = s.device_id
        WHERE s.end_reason = 'offline' AND s.end_checked_at IS NULL
          AND b.online AND b.ssh_ok AND b.ip IS NOT NULL
          -- Onaylı Linux cihaz (kullanıcı isteği 2026-12-09): bağlantı SSH güveni süzgecinden geçer; betik bash/journalctl.
          AND {ssh_trust.approved_sql("b")} AND COALESCE(device_os_family(b.id), 'linux') = 'linux'
          AND s.started_at > now() - interval '{_LOOKBACK_DAYS} days'
        ORDER BY s.started_at LIMIT {_BATCH}
    """).fetchall()
    if not rows:
        return
    user, password = _device_access(conn)
    if not password:
        return
    hosts = {r["device_id"]: r["ip"] for r in rows}
    results = ssh_script_batch.run([{"id": i, "ip": ip} for i, ip in hosts.items()], user, password, body=SCRIPT, timeout=90)
    for r in rows:
        res = results.get(r["device_id"]) or {}
        if res.get("status") != "ok":
            continue  # bir sonraki turda yeniden denenir (cihaz erişilebilirken)
        reason, detail, end = classify(r["started"], *parse(res.get("output", "")))
        conn.execute(
            """UPDATE device_sessions SET end_reason = COALESCE(%s, end_reason), end_detail = %s,
                      ended_at = COALESCE(to_timestamp(%s), ended_at), end_checked_at = now()
               WHERE id = %s""",
            (reason, detail, end, r["id"]))
        log.info("oturum #%s kapanışı: %s (%s)", r["id"], reason or "offline", detail or "—")


def parse(output: str) -> tuple[list[tuple], int | None, dict, timezone]:
    """→ (açılışlar [(başlangıç, bitiş, düzenli, tür, onarım)], şimdiki açılış başı, eta-shutdown ayarı, saat dilimi)."""
    boots, now_start, conf, tz = [], None, {}, timezone.utc
    for line in output.splitlines():
        parts = line.split()
        if line.startswith("B ") and len(parts) == 6 and parts[1].isdigit() and parts[2].isdigit():
            boots.append((int(parts[1]), int(parts[2]), parts[3] == "1", parts[4], parts[5] == "1"))
        elif line.startswith("N ") and len(parts) == 2 and parts[1].isdigit():
            now_start = int(parts[1])
        elif line.startswith("C "):
            section = ""
            for item in line[2:].split(";"):
                item = item.strip()
                if item.startswith("[") and item.endswith("]"):
                    section = item[1:-1]
                elif "=" in item:
                    key, _, value = item.partition("=")
                    conf[f"{section}.{key.strip()}"] = value.strip().strip('"').lower()
        elif line.startswith("T ") and len(parts) == 2 and len(parts[1]) == 5:
            sign = -1 if parts[1][0] == "-" else 1
            tz = timezone(sign * timedelta(hours=int(parts[1][1:3]), minutes=int(parts[1][3:5])))
    return boots, now_start, conf, tz


def _int(conf: dict, key: str, default: int = 0) -> int:
    try:
        return int(conf.get(key, default))
    except ValueError:
        return default


def classify(started: int, boots: list[tuple], now_start: int | None, conf: dict, tz: timezone
             ) -> tuple[str | None, str | None, int | None]:
    """Oturum başlangıcı (epoch) → (end_reason, end_detail, gerçek bitiş epoch). Bilinemezse (None, None, None)."""
    if now_start is not None and started >= now_start - 60:
        return "network", "Cihaz kapanmadı — yalnız ağ bağlantısı kesildi", None
    boot = next((b for b in boots if b[0] - 60 <= started <= b[1] + 60), None)
    if boot is None:
        return None, None, None  # açılış günlüğü artık yok (eski/silinmiş): 'offline' kalır
    _start, end, clean, kind, repaired = boot
    if clean:
        if kind == "reboot":
            return "reboot", "Cihaz yeniden başlatıldı", end
        return "shutdown", "Cihaz kapatıldı (menüden ya da komutla)", end
    if repaired:
        return "power_loss", "Elektrik kesintisi ya da zorla kapatma (açılışta dosya sistemi onarıldı)", end
    # eta-shutdown sabit saatte kapanma: uyarı 10 dk önce; "1 saat ertele" her basışta saati 1 sa kaydırır.
    if conf.get("AUTO_SHUTDOWN.enabled") == "true":
        local = datetime.fromtimestamp(end, tz)
        at = local.replace(hour=_int(conf, "AUTO_SHUTDOWN.hour") % 24, minute=_int(conf, "AUTO_SHUTDOWN.minute") % 60,
                           second=0, microsecond=0)
        late = (local - at).total_seconds()
        if -120 <= late <= 4 * 3600:
            postponed = int((late + 300) // 3600)
            return ("auto_timed", f"Otomatik kapandı (saat {at:%H:%M} kapanma ayarı"
                    + (f", {postponed} kez ertelendi" if postponed else "") + "; uyarıda iptal edilmedi)", end)
    # eta-shutdown işlem yapılmayınca kapanma (en az 5 dk); giriş bir etkinlik olduğundan oturum en az o kadar sürmüş olmalı.
    if conf.get("TIMED_MODE.mode") == "shutdown":
        idle = max(5, _int(conf, "TIMED_MODE.hour") * 60 + _int(conf, "TIMED_MODE.minute"))
        if end - started >= idle * 60 - 90:
            return "auto_idle", f"Otomatik kapandı: {idle} dk işlem yapılmadı (ETAP otomatik kapanma)", end
    return "power_loss", "Elektrik kesintisi ya da güç düğmesine basılı tutularak kapatıldı", end
