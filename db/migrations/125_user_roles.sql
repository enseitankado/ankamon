-- SPDX-FileCopyrightText: 2026 Özgür Koca <ozgurkoca@gmail.com>
-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Kullanıcının kendi oluşturduğu roller (kullanıcı isteği 2026-12-21): Kullanıcı ekle / düzenle penceresinde hazır rollerin
-- (ui.users.FeatureRolePicker ROLES) yanında, bir yetki seçimini adıyla saklar. Rol yalnız bir ön ayardır: kullanıcıya verilen
-- yetkiler yine users.features'a yazılır, rol değişince var olan hesaplar değişmez. Rolleri «Kullanıcı ekleyebilir» (users.create)
-- olan herkes görür ve kullanır; değiştirip silen, rolü oluşturan ya da yönetici (Api\UsersApi::saveRole/deleteRole).
CREATE TABLE IF NOT EXISTS user_roles (
    id         serial PRIMARY KEY,
    name       text NOT NULL,
    hint       text NOT NULL DEFAULT '',
    features   text[] NOT NULL DEFAULT '{}',
    created_by text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
-- Ad büyük/küçük harf ayırmadan tekildir (aynı adla kaydetmek o rolü günceller).
CREATE UNIQUE INDEX IF NOT EXISTS user_roles_name ON user_roles (lower(name));

-- Kısıtlı kullanıcının isteği ankamon_scoped rolüyle çalışır (AssetGroupScope::apply); ankamon_scope_sync() (post.sql) her açılışta
-- bütün tablolara yetki verir, ilk açılışı beklemesin. Tabloda cihaz sütunu yok, RLS gerekmez.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ankamon_scoped') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON user_roles TO ankamon_scoped;
        GRANT USAGE, SELECT ON SEQUENCE user_roles_id_seq TO ankamon_scoped;
    END IF;
END $$;
