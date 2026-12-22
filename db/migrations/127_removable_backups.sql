-- SPDX-FileCopyrightText: 2026 Özgür Koca
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Yedekle/Geri al ▸ Taşınabilir Disk (kullanıcı isteği 2026-12-22): istemciye kurulan taşınabilir disk yedekleme servisinin ayarı.
-- Satır = bu cihazda servis kurulu (worker executor/removable_backup.py «removable_install» başarılı olunca yazar, «removable_remove»
-- siler). config: dönem, disk/dosya ölçütleri, arşiv (parola, gizli dosya listesi), hedef (yerel / SSH / Samba / FTP — parolalar dahil;
-- API dışarı vermez, bkz. Api\RemovableBackupApi). Ekranlar önizlemesinin alt barındaki simge bu satırdan (DevicesApi).
CREATE TABLE IF NOT EXISTS removable_backups (
    device_id    integer PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
    config       jsonb       NOT NULL,
    installed_at timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now(),
    updated_by   text
);
