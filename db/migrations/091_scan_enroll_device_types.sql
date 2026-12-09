-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Ağ taramasıyla gelen onay istekleri yalnız bilgisayar türündeki varlıklar için (kullanıcı isteği 2026-12-09). Yeni bir
-- kurulumda yönetim servisi açık modem «onayınızı bekliyor» diye listelenmiş, onaylanınca Ankamon ona ortak cihaz yönetici
-- parolasıyla girmeyi denemeye başlamıştı. Tür = varlığın etkin türü (elle seçilen > otomatik; göç 089 ile aynı kural):
-- Bilgisayar, Sunucu, Akıllı tahta, Sanal makine, Raspberry Pi. Türü bilinmeyen varlık önerilmez; kullanıcı Varlıklar'da
-- türünü elle seçince sorulur. TEK KAYNAK: worker tasks/asset_ssh_check ve backend SshTrustApi bu işlevi çağırır.
CREATE OR REPLACE FUNCTION device_scan_enroll_type_ok(p_type text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
    SELECT COALESCE(p_type, '') IN ('Bilgisayar', 'Sunucu', 'Akıllı tahta', 'Sanal makine', 'Raspberry Pi')
$$;

-- Bekleyen tarama isteklerinden bu türlere uymayanlar düşer (modem, yazıcı, kamera…). Onaylanmış/reddedilmişe dokunulmaz.
DELETE FROM device_enroll_requests r
 WHERE r.source = 'scan' AND r.status = 'pending'
   AND NOT EXISTS (SELECT 1 FROM net_devices d
                    WHERE d.mac::text = ANY (r.macs)
                      AND device_scan_enroll_type_ok(COALESCE(NULLIF(d.device_type, ''), d.type_auto)));
