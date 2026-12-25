-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Sensör panosu bir varlık grubunun (alt grup dahil) altından açılınca yalnız o grubun cihazlarını gösterir (kullanıcı isteği
-- 2026-12-24; önceden «çevrim içi cihazlar» panosu her grupta bütün cihazları çiziyordu). Pano grubu var-grup ile alır
-- (docker/grafana/dashboards/cevrimici-cihazlar.json); Grafana'nın salt okunur rolü grup tablolarını okuyamadığı için üyelik bu
-- işlevden sorulur. Eşleme NetDeviceGroupsApi::deviceGroups ile aynıdır: varlığın MAC'i = cihaz kaydının kablolu ya da Wi-Fi MAC'i.
-- Bağımsız değişken metindir: adres çubuğundan gelen değer sayı değilse hata yerine boş küme döner.
CREATE OR REPLACE FUNCTION ankamon_group_devices(p_group text) RETURNS SETOF integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
    SELECT DISTINCT b.id
      FROM net_device_group_members m
      JOIN net_devices d ON d.id = m.device_id
      JOIN devices b ON d.mac IS NOT NULL AND d.mac IN (b.mac, b.wifi_mac)
     WHERE m.group_id = CASE WHEN p_group ~ '^[0-9]{1,9}$' THEN p_group::int END
$fn$;
-- Yalnız Grafana'nın rolü çağırır (yetki db/post.sql'de: rol ilk açılışta göçlerden sonra oluşur).
REVOKE ALL ON FUNCTION ankamon_group_devices(text) FROM PUBLIC;
