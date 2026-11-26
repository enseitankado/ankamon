-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Görev hedefinin ara adım ilerlemesi (kullanıcı isteği 2026-11-26: Sağlık ▸ Denetle ▸ ② Tara ilerlemesi yalnız biten cihaz
-- sayısıyla kaba ilerliyordu). Worker uzun süren denetimlerde (anomaly_scan, diagnose) cihazın o anki adımını yazar:
-- {"i": adım sırası (0'dan), "n": adım sayısı, "text": adım adı, "kind": anomali türü (varsa)} — bkz.
-- worker/ankamon/executor/target_steps.py, ön yüz ankamon.ui.StepProgressBar.
ALTER TABLE job_targets ADD COLUMN IF NOT EXISTS progress jsonb;
