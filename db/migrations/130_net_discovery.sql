-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Yabancı blokların kendiliğinden keşfi (kullanıcı isteği 2026-12-23). Ağ tarayıcısı (worker netscan) fiziksel arabirimlerdeki
-- ARP yayınlarını PASİF dinler ve düzenli aralıklarla DHCP sunucularını yoklar (nmap broadcast-dhcp-discover). Kayıtlı hiçbir
-- ağın kapsamadığı bir adres ya da DHCP'nin dağıttığı bilinmeyen bir alt ağ görülünce o blok ağ listesine «kendiliğinden
-- bulundu» diye girer ve görüldüğü arabirimden ARP ile taranır; bulunan cihazlar Varlıklar'a eklenir.

-- source: iface = sunucunun adresi olan ağ (eski davranış); arp / dhcp = kendiliğinden bulunan blok.
-- scan_iface: bulunan bloğun tarandığı fiziksel arabirim (sunucunun o blokta adresi yok; ifaces boş kalır).
-- evidence: neyle bulunduğu (ör. «ARP: 10.0.8.15 (aa:bb:…) eth0»); seen_at: son kanıt.
ALTER TABLE net_networks ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'iface';
ALTER TABLE net_networks DROP CONSTRAINT IF EXISTS net_networks_source_check;
ALTER TABLE net_networks ADD CONSTRAINT net_networks_source_check CHECK (source IN ('iface', 'arp', 'dhcp'));
ALTER TABLE net_networks ADD COLUMN IF NOT EXISTS scan_iface text NOT NULL DEFAULT '';
ALTER TABLE net_networks ADD COLUMN IF NOT EXISTS evidence text NOT NULL DEFAULT '';
ALTER TABLE net_networks ADD COLUMN IF NOT EXISTS discovered_at timestamptz;
ALTER TABLE net_networks ADD COLUMN IF NOT EXISTS seen_at timestamptz;
-- Sunucunun bu ağdaki BÜTÜN adresleri «ip (arabirim)» (Varlıklar ▸ Ağlar ipucu; local_ip yalnız ilkidir).
ALTER TABLE net_networks ADD COLUMN IF NOT EXISTS local_ips text[] NOT NULL DEFAULT '{}';

-- DHCP sunucularının son yoklamadaki teklifleri: arabirim + sunucu + alt ağ başına bir satır. options = nmap'in verdiği
-- bütün alanlar (ad → değer; ör. "Router", "Domain Name Server", "IP Address Lease Time").
CREATE TABLE IF NOT EXISTS net_dhcp_offers (
    iface          text        NOT NULL,
    server         inet        NOT NULL,
    cidr           cidr        NOT NULL,
    offered        inet,
    options        jsonb       NOT NULL DEFAULT '{}'::jsonb,
    first_seen_at  timestamptz NOT NULL DEFAULT now(),
    last_seen_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (iface, server, cidr)
);

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ankamon_scoped') THEN
        GRANT SELECT ON net_dhcp_offers TO ankamon_scoped;
    END IF;
END $$;
