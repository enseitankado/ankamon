-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Katılım ön denetimi (kullanıcı isteği 2026-12-04): katılım betikleri kurulum adımlarına başlamadan ÖNCE komutun geçerliliğini
-- sorar (EnrollApi::precheck — POST /k/<kod>/done, phase=check): süresi dolmuş mu, iptal mi, kaç cihaz için üretilmiş ve
-- dolmuş mu, bu bilgisayar bu komutla zaten onaylanmış/reddedilmiş mi. Eskiden betik bütün adımları (OpenSSH kurulumu
-- dakikalar sürebilir) yapıp ancak sonda "Bu cihaz bu komutla zaten onaylandı" ya da "süresi dolmuş" diyordu.
-- Geçerliyse bu bilgisayar için YER AYRILIR (bu tablo): kurulum uzun sürüp kodun süresi arada dolsa da bildirim (done)
-- kabul edilir (EnrollApi::PRECHECK_GRACE_MIN kadar); cihaz sayısı sınırında da ayrılmış yer sayılır — başka bir bilgisayar
-- aynı komutla araya girip sonuncu yeri kapamaz. Satırlar komutla birlikte silinir (ON DELETE CASCADE; komutlar 30 gün sonra).
CREATE TABLE IF NOT EXISTS device_enroll_checks (
    id          bigserial PRIMARY KEY,
    code        text NOT NULL REFERENCES device_enroll_tokens(code) ON DELETE CASCADE,
    macs        text[] NOT NULL,
    hostname    text,
    ip          inet,
    checked_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS device_enroll_checks_code ON device_enroll_checks (code);

COMMENT ON TABLE device_enroll_checks IS
    'Katılım ön denetiminde komutun geçerli bulunduğu bilgisayarlar (MAC); kurulum sürerken kodun süresi dolsa da bildirimi kabul ettirir ve cihaz sayısı sınırında yer tutar.';
