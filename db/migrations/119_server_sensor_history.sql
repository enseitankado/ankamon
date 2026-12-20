-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Sunucunun sıcaklık geçmişi (kullanıcı isteği 2026-12-20): işlemci, disk, anakart ve tek tek sensörler, dakikada bir
-- (worker tasks/server_sensors.py yazar, 90 gün saklar). ts: epoch saniye.
CREATE TABLE IF NOT EXISTS server_sensor_history (
    ts     bigint NOT NULL,
    sensor text   NOT NULL,
    kind   text   NOT NULL,
    label  text   NOT NULL,
    value  real   NOT NULL,
    PRIMARY KEY (ts, sensor)
);
