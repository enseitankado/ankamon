-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Cihazın BIOS'undaki başlatma ayarları (kullanıcı isteği 2026-12-30): Varlıklar ve grup grid'lerindeki «Başlatma» sütunu ile ipucu.
-- Değeri, action.json'ında "records": ["boot_settings"] yazan hazır komut bildirir (worker executor/action_records.py ve
-- executor/boot_settings.py). Yalnız TEYİT EDİLEN değer yazılır: araç cihazdan okudu ya da yazdığını geri okuyup karşılaştırdı.
-- Başarısız ya da yarıda kalan görev eski değere dokunmaz; istenen değer teyit edilene kadar pending'de durur.
--   boot_order       açılış sırasının özeti (disk, usb, network, disk_network, disk_only, cd, other); boot_devices: aygıt türleri sırayla
--   wol              BIOS ağdan uyandırmaya izin veriyor mu
--   timed_power_on   saatle açılma: {on, time: "07:45", days: [1..7], armed}
--   *_at/_job/_source değerin teyit edildiği an, görev numarası ve görevin adı (görev silinse de kalır)
--   pending          {ayar: {value, at, job, source}} — ayarlanmak istendi, henüz teyit edilmedi
CREATE TABLE IF NOT EXISTS device_boot_settings (
    device_id             integer PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
    boot_order            text CHECK (boot_order IN ('disk', 'usb', 'network', 'disk_network', 'disk_only', 'cd', 'other')),
    boot_devices          text[],
    boot_order_at         timestamptz,
    boot_order_job        bigint,
    boot_order_source     text,
    wol                   boolean,
    wol_at                timestamptz,
    wol_job               bigint,
    wol_source            text,
    timed_power_on        jsonb,
    timed_power_on_at     timestamptz,
    timed_power_on_job    bigint,
    timed_power_on_source text,
    pending               jsonb       NOT NULL DEFAULT '{}'::jsonb,
    updated_at            timestamptz NOT NULL DEFAULT now()
);
