-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Varlık grubu yetkileri (kullanıcı isteği 2026-11-26): yönetici bir kullanıcıya yalnız seçtiği varlık gruplarında
-- (net_device_groups) Okuma / Yönetme / Değiştirme yetkisi verir; users.asset_scope = 'groups' olan kullanıcı yetki
-- verilmiş grupların dışındaki hiçbir varlığı ve onlara bağlı veriyi (log, ölçüm, anomali, görev, oturum, ekran…)
-- göremez. Uygulama veritabanında yapılır ki yeni özellikler kendiliğinden kapsansın: kısıtlı kullanıcının isteği
-- Core\AssetGroupScope ile "ankamon_scoped" rolüne geçer (SET ROLE) ve kapsam kümeleri oturum ayarlarına yazılır;
-- cihaz sütunu olan her tabloda satır düzeyi güvenlik ilkeleri, RLS desteklemeyen sıkıştırılmış hypertable'lar ve
-- özet görünümler için ankamon_scoped şemasında süzülmüş gölge görünümler vardır. İlkeleri ankamon_scope_sync()
-- kurar; post.sql her açılışta çağırır (sonradan eklenen çekirdek/eklenti tabloları da kapsanır).
--
-- Düzeyler (birikimli): 1 = Okuma (görme: liste, log, ölçüm, rapor, ekranı izleme), 2 = Yönetme (iş/komut çalıştırma,
-- ekrana müdahale, terminal, kilit, güç, sohbet), 3 = Değiştirme (varlık kaydını düzenleme/silme, grup üyeliği).

ALTER TABLE users ADD COLUMN IF NOT EXISTS asset_scope text NOT NULL DEFAULT 'all';
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_asset_scope_check;
ALTER TABLE users ADD CONSTRAINT users_asset_scope_check CHECK (asset_scope IN ('all', 'groups'));

CREATE TABLE IF NOT EXISTS user_asset_group_grants (
    user_id    int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    group_id   int NOT NULL REFERENCES net_device_groups(id) ON DELETE CASCADE,
    level      smallint NOT NULL CHECK (level BETWEEN 1 AND 3),
    granted_by text NOT NULL DEFAULT '',
    granted_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, group_id)
);
CREATE INDEX IF NOT EXISTS user_asset_group_grants_group ON user_asset_group_grants (group_id);

-- Kısıtlı isteklerin rolü: giriş yapamaz, süper kullanıcı değildir (RLS ona uygulanır).
DO $$ BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'ankamon_scoped') THEN
        CREATE ROLE ankamon_scoped NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
    END IF;
END $$;
-- Bağlantı sahibinin (ankamon) SET ROLE yapabilmesi için üyelik (süper kullanıcıda gerekmez, rol adı değişirse diye).
DO $$ BEGIN
    EXECUTE format('GRANT ankamon_scoped TO %I', current_user);
EXCEPTION WHEN others THEN NULL;
END $$;
CREATE SCHEMA IF NOT EXISTS ankamon_scoped;

-- Not: ilke/görünüm koşullarında bu işlevler (SELECT …) içinde çağrılır — InitPlan olarak bir kez hesaplanır; çıplak
-- çağrı satır başına yeniden ayrıştırılıyordu (24 saatlik log sayımı 15 sn sürdü).
-- Kapsam kümesi: AssetGroupScope'un yazdığı oturum ayarı (ankamon.scope_<tür>), yoksa boş küme. Türler:
-- dev_r/dev_m/dev_w (devices.id), net_r/net_m/net_w (net_devices.id), grp_r/grp_m/grp_w (net_device_groups.id).
CREATE OR REPLACE FUNCTION ankamon_scope_ids(kind text) RETURNS int[]
    LANGUAGE sql STABLE PARALLEL SAFE AS
$$ SELECT COALESCE(NULLIF(current_setting('ankamon.scope_' || kind, true), '')::int[], '{}'::int[]) $$;
-- Metin kümesi: ip_r (kapsamdaki cihaz/varlık IP'leri), host_r (ana bilgisayar adları) — log satırları bunlarla eşlenir.
CREATE OR REPLACE FUNCTION ankamon_scope_texts(kind text) RETURNS text[]
    LANGUAGE sql STABLE PARALLEL SAFE AS
$$ SELECT COALESCE(NULLIF(current_setting('ankamon.scope_' || kind, true), '')::text[], '{}'::text[]) $$;

CREATE OR REPLACE FUNCTION ankamon_scope_sync() RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE
    r record;
    c record;
    rd text;      -- okuma koşulu
    wr text;      -- yazma koşulu
    wlevel text;  -- yazma için gereken düzey: m (yönetme) | w (değiştirme)
    kind text;
    cond text;
    shadow text;
    is_columnstore boolean;
BEGIN
    GRANT USAGE ON SCHEMA public, ankamon_scoped TO ankamon_scoped;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ankamon_scoped;
    GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO ankamon_scoped;

    FOR r IN
        SELECT cl.oid, cl.relname, cl.relkind
        FROM pg_class cl JOIN pg_namespace n ON n.oid = cl.relnamespace
        WHERE n.nspname = 'public' AND cl.relkind IN ('r', 'p', 'v', 'm')
          AND cl.relname NOT IN ('user_asset_group_grants', 'schema_migrations')
        ORDER BY cl.relname
    LOOP
        rd := NULL; wr := NULL; wlevel := 'm';
        IF r.relname = 'logs' THEN
            rd := '(from_ip = ANY ((SELECT ankamon_scope_texts(''ip_r''))::text[]) OR host = ANY ((SELECT ankamon_scope_texts(''host_r''))::text[]))';
        ELSIF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = r.oid AND attname = 'tag_id' AND NOT attisdropped)
              AND NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = r.oid AND attname = 'device_id' AND NOT attisdropped) THEN
            rd := '(tag_id IN (SELECT t.tag_id FROM public.metrics_tag t WHERE t.device_id = ANY ((SELECT ankamon_scope_ids(''dev_r''))::text[])))';
            -- (metrics_tag.device_id metindir)
        ELSE
            FOR c IN
                SELECT a.attname, (a.attndims > 0 OR t.typcategory = 'A') AS is_array, t.typcategory = 'S' AS is_text,
                       (SELECT rc.relname FROM pg_constraint k JOIN pg_class rc ON rc.oid = k.confrelid
                        WHERE k.conrelid = r.oid AND k.contype = 'f' AND k.conkey = ARRAY[a.attnum] LIMIT 1) AS ref
                FROM pg_attribute a JOIN pg_type t ON t.oid = a.atttypid
                WHERE a.attrelid = r.oid AND a.attnum > 0 AND NOT a.attisdropped
                  AND (a.attname IN ('device_id', 'board_id', 'source_device_id', 'target_device_id', 'device_ids', 'board_ids')
                       OR (a.attname = 'id' AND r.relname IN ('devices', 'net_devices', 'net_device_groups', 'boards')))
            LOOP
                kind := CASE
                    WHEN c.attname = 'id' AND r.relname = 'net_devices' THEN 'net'
                    WHEN c.attname = 'id' AND r.relname = 'net_device_groups' THEN 'grp'
                    WHEN c.attname = 'id' THEN 'dev'
                    WHEN c.ref = 'net_devices' THEN 'net'
                    ELSE 'dev' END;
                IF c.attname = 'id' OR r.relname = 'net_device_group_members' THEN
                    wlevel := 'w';
                END IF;
                IF c.is_array THEN
                    cond := format('(cardinality(%1$I) > 0 AND %1$I <@ (SELECT ankamon_scope_ids(''%2$s_%%s''))::int[])', c.attname, kind);
                ELSE
                    cond := format('(%1$I IS NULL OR %1$I = ANY ((SELECT ankamon_scope_ids(''%2$s_%%s''))::%3$s))', c.attname, kind,
                                   CASE WHEN c.is_text THEN 'text[]' ELSE 'int[]' END);
                END IF;
                rd := concat_ws(' AND ', rd, format(cond, 'r'));
                wr := concat_ws(' AND ', wr, cond);  -- düzey harfi aşağıda yerleşir
            END LOOP;
            IF wr IS NOT NULL THEN
                wr := format(wr, VARIADIC array_fill(wlevel, ARRAY[(length(wr) - length(replace(wr, '%s', ''))) / 2]));
            END IF;
        END IF;

        IF rd IS NULL THEN
            -- Cihaza bağlı olmayan ilişki. Görünümler çağıranın yetkisiyle çalışsın (altındaki ilkeler uygulanır).
            IF r.relkind = 'v' THEN
                BEGIN
                    EXECUTE format('ALTER VIEW public.%I SET (security_invoker = true)', r.relname);
                EXCEPTION WHEN others THEN NULL;  -- TimescaleDB sürekli özet görünümü vb.
                END;
            END IF;
            CONTINUE;
        END IF;

        is_columnstore := EXISTS (SELECT 1 FROM timescaledb_information.hypertables h
                                  WHERE h.hypertable_schema = 'public' AND h.hypertable_name = r.relname
                                    AND h.compression_enabled);
        IF r.relkind IN ('r', 'p') AND NOT is_columnstore THEN
            EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.relname);
            EXECUTE format('DROP POLICY IF EXISTS ankamon_scope_sel ON public.%I', r.relname);
            EXECUTE format('DROP POLICY IF EXISTS ankamon_scope_ins ON public.%I', r.relname);
            EXECUTE format('DROP POLICY IF EXISTS ankamon_scope_upd ON public.%I', r.relname);
            EXECUTE format('DROP POLICY IF EXISTS ankamon_scope_del ON public.%I', r.relname);
            -- Kısıtlı rol dışındaki roller (worker/süper kullanıcı zaten atlar; ankamon_ro, grafana) etkilenmez.
            rd := format('(current_user <> ''ankamon_scoped'' OR (%s))', rd);
            wr := format('(current_user <> ''ankamon_scoped'' OR (%s))', COALESCE(wr, 'false'));
            EXECUTE format('CREATE POLICY ankamon_scope_sel ON public.%I FOR SELECT USING %s', r.relname, rd);
            EXECUTE format('CREATE POLICY ankamon_scope_ins ON public.%I FOR INSERT WITH CHECK %s', r.relname, wr);
            EXECUTE format('CREATE POLICY ankamon_scope_upd ON public.%I FOR UPDATE USING %s WITH CHECK %s', r.relname, wr, wr);
            EXECUTE format('CREATE POLICY ankamon_scope_del ON public.%I FOR DELETE USING %s', r.relname, wr);
            EXECUTE format('DROP VIEW IF EXISTS ankamon_scoped.%I', r.relname);
        ELSE
            -- RLS uygulanamayan ilişki (sıkıştırılmış hypertable, görünüm, sürekli özet): kısıtlı rol public'tekine
            -- erişemez, arama yolunda önce gelen aynı adlı süzülmüş gölge görünümü okur.
            shadow := format('CREATE OR REPLACE VIEW ankamon_scoped.%1$I AS SELECT * FROM public.%1$I WHERE %2$s',
                             r.relname, rd);
            BEGIN
                EXECUTE shadow;
            EXCEPTION WHEN others THEN
                -- Sütun kümesi değişti (CREATE OR REPLACE yalnız ekleyebilir): yeniden kur.
                EXECUTE format('DROP VIEW IF EXISTS ankamon_scoped.%I', r.relname);
                EXECUTE shadow;
            END;
            EXECUTE format('REVOKE ALL ON public.%I FROM ankamon_scoped', r.relname);
            EXECUTE format('GRANT SELECT ON ankamon_scoped.%I TO ankamon_scoped', r.relname);
        END IF;
    END LOOP;
END
$fn$;

SELECT ankamon_scope_sync();
