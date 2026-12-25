-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- «Erişim: Yalnız görünür» (kullanıcı isteği 2026-12-25): ARP ya da DHCP duyumuyla bulunan bloklardaki (göç 130) cihazlar kabloda
-- görünür ama sunucunun o blokta adresi olmadığından çoğuna IP ile ulaşılamaz. Böyle varlık Varlıklar'da kalır (açık/kapalı
-- takibi, tarihçesi — göç 126 — ve envanter alanları sürer); IP isteyen işlemler (ping, servis/paylaşım taraması, web arayüzü,
-- istemci kurma) ona uygulanmaz. Durum (çevrim içi/dışı) ve Yönetilebilir'den bağımsızdır, elle seçilmez.
--   ip_reach    — tarayıcının IP düzeyindeki yoklamasına yanıt verdi mi (worker netscan/probe.ip_reachable); NULL = henüz bakılmadı.
--                 Yalnız kapsam dışı bloklardaki cihazlarda ölçülür: araya giren yönlendirici varsa cihaza yine ulaşılabilir.
--   ip_reach_at — son yoklama anı
ALTER TABLE net_devices ADD COLUMN IF NOT EXISTS ip_reach boolean;
ALTER TABLE net_devices ADD COLUMN IF NOT EXISTS ip_reach_at timestamptz;

-- Tek kural (backend NetworkApi / DeviceWebProxyApi ve worker netscan/store, tasks/asset_ssh_check aynı işlevi çağırır): varlığın
-- ağı duyumla bulunmuş bir blok, adresi sunucunun bağlı olduğu hiçbir arabirim ağının içinde değil ve IP yoklaması yanıt almamış.
CREATE OR REPLACE FUNCTION net_visible_only(p_network integer, p_ip inet, p_source text, p_reach boolean)
RETURNS boolean LANGUAGE sql STABLE AS $fn$
    SELECT p_source <> 'self' AND p_reach IS NOT TRUE
       AND EXISTS (SELECT 1 FROM net_networks n WHERE n.id = p_network AND n.source <> 'iface')
       AND NOT EXISTS (SELECT 1 FROM net_networks n WHERE n.source = 'iface' AND n.attached AND p_ip IS NOT NULL AND n.cidr >>= p_ip)
$fn$;
