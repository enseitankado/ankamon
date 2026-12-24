-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- «Ankamon istemcisi ekle» ▸ Seçili cihazlar (kullanıcı isteği 2026-12-24): varlık erişimi gruplarla sınırlı kullanıcı (users.asset_scope
-- = 'groups') Yönetme yetkisi olduğu varlığı hedef seçip istemci yapabilir; hedef seçmek güveni onaylar (backend EnrollApi::targets).
-- RLS (göç 063) yeni cihaz kaydını kısıtlı role yazdırmaz (devices yazımı yeni satırın id'sinin dev_w kümesinde olmasını ister; yeni id
-- o kümede olamaz) ve Yönetme düzeyinde var olan cihaz satırı da güncellenemez. Bu işlev hedefi tek adımda hazırlar: kapsamı çağıranın
-- kümesinden (AssetGroupScope::apply'ın oturum ayarı — varlık net_m ya da cihaz dev_m) denetler, cihaz kaydını bulur ya da açar,
-- güveni onaylar (auth = password; anahtarla yönetilen cihaz anahtarda kalır, anahtarı reddedilen cihaz parolaya döner), bekleyen
-- katılım isteğinin sunucu kimliğini kaydedip isteği kapatır ve «İstemciyi kaldır» engelini kaldırır (göç 096). Kapsam genişlemez:
-- açılan cihaz kaydı kullanıcının zaten Yönettiği varlığın MAC'ini taşır. Dönüş: cihaz id'si.
CREATE OR REPLACE FUNCTION ankamon_scoped_enroll_target(p_net int, p_device int, p_request int, p_by text) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE
    a record;
    q_id int;
    q_keys text[] := '{}';
    q_key_ok boolean := false;
    did int := p_device;
BEGIN
    IF NOT ((p_net IS NOT NULL AND p_net = ANY (ankamon_scope_ids('net_m')))
            OR (p_device IS NOT NULL AND p_device = ANY (ankamon_scope_ids('dev_m')))) THEN
        RAISE EXCEPTION 'Bu varlıkta Yönetme yetkiniz yok.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF did IS NULL THEN
        SELECT id, mac, ip, label, hostname INTO a FROM net_devices WHERE id = p_net;
        IF NOT FOUND OR a.ip IS NULL THEN
            RAISE EXCEPTION 'Bu varlığın IP adresi bilinmiyor; önce ağda görülmeli.' USING ERRCODE = 'invalid_parameter_value';
        END IF;
        IF a.mac IS NOT NULL THEN
            SELECT id INTO did FROM devices WHERE mac = a.mac OR wifi_mac = a.mac ORDER BY (mac = a.mac) IS TRUE DESC, id LIMIT 1;
        END IF;
        IF did IS NULL THEN
            INSERT INTO devices (label, hostname, mac, ip, source)
            VALUES (COALESCE(NULLIF(a.label, ''), NULLIF(a.hostname, ''), host(a.ip)), NULLIF(a.hostname, ''), a.mac, a.ip, 'manual')
            RETURNING id INTO did;
        END IF;
    END IF;
    IF p_request IS NOT NULL THEN
        SELECT r.id, r.host_keys, r.key_ok INTO q_id, q_keys, q_key_ok FROM device_enroll_requests r JOIN devices d ON d.id = did
         WHERE r.id = p_request AND r.status = 'pending' AND r.macs && ARRAY[d.mac::text, d.wifi_mac::text];
    END IF;
    -- auto_enroll_at: otomatik istemci yapma görevi bu cihazı hemen almaz; pencerenin kurulum işiyle çakışmasın (EnrollApi::holdAutoEnroll).
    INSERT INTO device_ssh_trust (device_id, auth, host_keys, host_keys_at, approved_by, approved_at, first_approved_at, hostkey_renew_due,
                                  auto_enroll_at)
    VALUES (did, CASE WHEN q_key_ok THEN 'key' ELSE 'password' END, COALESCE(q_keys, '{}'),
            CASE WHEN cardinality(COALESCE(q_keys, '{}')) > 0 THEN now() END, p_by, now(), now(), true, now())
    ON CONFLICT (device_id) DO UPDATE SET
        auth = CASE WHEN device_ssh_trust.auth = 'key' AND COALESCE(device_ssh_trust.key_error, '') NOT LIKE 'Anahtar reddediliyor%' THEN 'key'
                    WHEN q_key_ok THEN 'key' ELSE 'password' END,
        host_keys = CASE WHEN cardinality(device_ssh_trust.host_keys) = 0 AND q_id IS NOT NULL THEN COALESCE(q_keys, '{}')
                         ELSE device_ssh_trust.host_keys END,
        host_keys_at = CASE WHEN cardinality(device_ssh_trust.host_keys) = 0 AND q_id IS NOT NULL THEN now()
                            ELSE device_ssh_trust.host_keys_at END,
        key_tried_at = NULL, key_error = '', scanned_at = NULL, auto_enroll_at = now(),
        approved_by = EXCLUDED.approved_by, approved_at = now(),
        hostkey_renew_due = device_ssh_trust.hostkey_renew_due OR device_ssh_trust.first_approved_at IS NULL,
        first_approved_at = COALESCE(device_ssh_trust.first_approved_at, now());
    IF q_id IS NOT NULL THEN
        UPDATE device_enroll_requests SET status = 'approved', decided_at = now(), decided_by = p_by, device_id = did WHERE id = q_id;
    END IF;
    UPDATE device_unenrollments u SET readmitted_at = now(), readmitted_by = p_by
      FROM devices d
     WHERE d.id = did AND u.readmitted_at IS NULL
       AND (u.mac IN (d.mac, d.wifi_mac) OR u.wifi_mac IN (d.mac, d.wifi_mac));
    RETURN did;
END
$fn$;
