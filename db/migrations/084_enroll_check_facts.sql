-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Katılımda istemci teşhisi (kullanıcı isteği 2026-12-07, teshis.htm "istemci kimliği teşhisi ve yükleme yöntemi"): katılım
-- betiği ön denetimde (EnrollApi::precheck, phase=check) hedef bilgisayarın yoklama olgularını da gönderir — Windows'ta yapı
-- numarası, istemci/sunucu, gerçek mimari, PowerShell/.NET sürümü; Linux'ta dağıtım/sürüm (os-release), paket biçimi ve ön
-- yüzü, paket yöneticisinin mimarisi, libc, init. Sunucu bu olgulardan paket anahtarını seçer (Core\EnrollPlatform::decide;
-- biçim/dağıtım/sürüm/mimari, ör. rpm/almalinux/9/x86_64, win/x64) ve betiğe hangi OpenSSH paketini, Ankamon'daki hangi
-- önbellek deposundan kuracağını söyler. Olgular ve seçilen anahtar yer ayırma satırında tutulur: sorun incelemesi için ve
-- worker'ın aylık paket önbelleği görevi gerçekten katılmak isteyen bilgisayarların dağıtımlarını da önbelleğe alsın diye
-- (executor/linux_pkg_cache_multi.py, linux_pkg_cache_targets.py wanted_targets).
ALTER TABLE device_enroll_checks ADD COLUMN IF NOT EXISTS facts jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE device_enroll_checks ADD COLUMN IF NOT EXISTS pkg_key text;
CREATE INDEX IF NOT EXISTS device_enroll_checks_pkg_key ON device_enroll_checks (pkg_key) WHERE pkg_key IS NOT NULL;

COMMENT ON COLUMN device_enroll_checks.facts IS
    'Katılım betiğinin yoklama olguları (anahtar → değer; Windows: build, product_type, arch, ps, net…; Linux: id, version_id, fmt, fe, parch, libc, init…).';
COMMENT ON COLUMN device_enroll_checks.pkg_key IS
    'Sunucunun olgulardan seçtiği paket anahtarı: biçim/dağıtım/sürüm/mimari (deb/debian/bookworm/amd64, rpm/almalinux/9/x86_64, win/x64…).';
