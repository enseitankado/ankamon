-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Cihazın açıldığı an (kullanıcı isteği 2027-01-02): ekran kutucuğunda cihaz adının ipucu «ne zaman açıldı, kaç saattir açık».
-- Oturum yoklamasının "UP <saniye>" satırından (worker executor/session_probe.py; Windows'unki ext/windows/session/probe_acilis.ps1).
--   boot_at      — açılış anı (sunucu saatiyle)
--   boot_read_at — son okunma: cihaz bundan sonra kapanıp açıldıysa (online_since daha yeni) boot_at eski açılışındır, gösterilmez
ALTER TABLE devices ADD COLUMN IF NOT EXISTS boot_at timestamptz;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS boot_read_at timestamptz;
