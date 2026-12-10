-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- İstemciyi kaldır (kullanıcı isteği 2026-12-10): Varlıklar / Akıllı Tahtalar sağ menüsünden bir istemci Ankamon'un kapsamından
-- tamamen çıkarılır — cihazdaki izleri (ekran izleme, log yönlendirme, sensör, anahtar, yönetim servisi…; seçilenler) kaldırılır,
-- cihaz kaydı (devices) ve ona bağlı her şey (cihaza özel parola, sabitlenmiş kimlik — FK CASCADE) silinir; varlık Varlıklar'da
-- standart ağ varlığı olarak kalır. İş görev olarak yürür (jobs type 'client_unenroll', worker executor/client_unenroll.py).
--
-- Bu tablo kaldırmanın kaydıdır ve aynı zamanda ENGELDİR: kayıt silindikten sonra ağ taraması (netscan devices_from_devices —
-- «Akıllı tahta» türlü varlığa kayıt açar), loglardan cihaz bulma (tasks/devices_from_logs) ve yönetim portu açık varlığa onay
-- isteği açma (tasks/asset_ssh_check) aynı MAC için cihazı SESSİZCE yeniden istemci yapmasın. Engel yalnız açık bir yeniden
-- ekleme ile kalkar (readmitted_at dolar): katılım isteğinin onayı (SshTrustApi::approveRequest — otomatik onay dahil), Cihaz
-- ekle (DevicesApi::create) ve varlığa uzak bağlantı bilgisi girilmesi (SshTrustApi::saveLogin).
--
-- former_device_id'nin FK'si yok (kayıt silinince de kalır) ve adı bilerek device_id değil: ankamon_scope_sync() device_id
-- sütunlu tabloya kapsam ilkesi koyar, silinmiş cihaz hiçbir kapsamda olmadığından satır kısıtlı kullanıcıya görünmezdi. Satırlar
-- yalnız görev kimliğiyle okunur (JobsApi show/events: silinen hedef görev penceresinde adıyla ve sonucuyla kalsın — job_targets
-- satırı cihazla birlikte CASCADE silinir); görevi yalnız sahibi ve yönetici görür.
CREATE TABLE IF NOT EXISTS device_unenrollments (
    id               bigserial PRIMARY KEY,
    former_device_id integer NOT NULL,
    job_id           bigint REFERENCES jobs(id) ON DELETE SET NULL,
    name             text NOT NULL DEFAULT '',
    hostname         text NOT NULL DEFAULT '',
    ip               inet,
    mac              macaddr,
    wifi_mac         macaddr,
    family           text NOT NULL DEFAULT '',
    items            text[] NOT NULL DEFAULT '{}',          -- cihazda kaldırılması istenen maddeler (platforms/client-unenroll)
    remote           text NOT NULL DEFAULT 'skipped' CHECK (remote IN ('done', 'partial', 'skipped')),
    status           text NOT NULL DEFAULT 'ok',            -- görev hedefinin sonucu (job_targets.status ile aynı değerler)
    output           text NOT NULL DEFAULT '',
    removed_by       text NOT NULL DEFAULT '',
    removed_at       timestamptz NOT NULL DEFAULT now(),
    readmitted_at    timestamptz,
    readmitted_by    text
);
CREATE INDEX IF NOT EXISTS device_unenrollments_job ON device_unenrollments (job_id);
CREATE INDEX IF NOT EXISTS device_unenrollments_open_mac ON device_unenrollments (mac) WHERE readmitted_at IS NULL;
CREATE INDEX IF NOT EXISTS device_unenrollments_open_wifi ON device_unenrollments (wifi_mac) WHERE readmitted_at IS NULL;

-- MAC (kablolu ya da Wi-Fi) Ankamon'dan çıkarılmış ve henüz açıkça yeniden eklenmemiş bir istemcinin mi.
CREATE OR REPLACE FUNCTION device_unenrolled(m macaddr) RETURNS boolean LANGUAGE sql STABLE AS $fn$
    SELECT m IS NOT NULL AND EXISTS (SELECT 1 FROM device_unenrollments u
                                     WHERE u.readmitted_at IS NULL AND (u.mac = m OR u.wifi_mac = m))
$fn$;

SELECT ankamon_scope_sync();
