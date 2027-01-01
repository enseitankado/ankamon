-- SPDX-FileCopyrightText: 2027 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Envanter numara kilitleri kaldırıldı (kullanıcı isteği 2027-01-01). Göç 115 «Demirbaş no / Tesis envanter no değiştirme
-- kilitli» anahtarlarını getirmişti: numaralar yanlışlıkla değişmesin diye. Artık demirbaş numarası cihazındır ve numara
-- defteriyle korunur (Demirbaş eklentisi), tesis envanter no salonun numarasını kendiliğinden izler (Mimari eklentisi) ve
-- numara geçmişi yalnız parolayla silinir; ayrı bir kilide gerek kalmadı. Tablo, ret işlevi ve konum tetikleyicileri kalkar.
-- Eski eklenti sürümleri bu işlevleri «varsa» çağırır (to_regprocedure ile bakar): işlev yokken bir şey yapmazlar.
DROP TRIGGER IF EXISTS konum_tesis_envanter_kilidi ON devices;
DROP TRIGGER IF EXISTS konum_tesis_envanter_kilidi ON net_devices;
DROP FUNCTION IF EXISTS konum_tesis_envanter_kilidi();
DROP FUNCTION IF EXISTS envanter_numara_kilidi_ret(text);
DROP FUNCTION IF EXISTS envanter_numarasi_kilitli(text);
DROP FUNCTION IF EXISTS tesis_envanter_no_bicimi(text);
DROP TABLE IF EXISTS envanter_numara_kilitleri;
