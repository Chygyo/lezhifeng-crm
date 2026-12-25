-- =============================================================================
-- 乐智蜂客户 CRM - 本地原生 PostgreSQL 17 兼容前置脚本（000）
-- 说明：
--   用于在脱离云端 Supabase 后，让 001 ~ 009 全部迁移脚本零修改直接运行于
--   本地原生 PostgreSQL 17（创建 Supabase 占位角色与 auth.users/auth.uid()）。
--   注：006 迁移会自动移除 user_profiles -> auth.users 外键；所有业务 API
--   均使用应用层 HMAC-SHA256 会话 + postgres 超级用户角色直连。
-- =============================================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        CREATE ROLE anon NOLOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        CREATE ROLE authenticated NOLOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        CREATE ROLE service_role NOLOGIN BYPASSRLS;
    END IF;
END
$$;

CREATE SCHEMA IF NOT EXISTS auth;

CREATE TABLE IF NOT EXISTS auth.users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid()
);

CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
    SELECT NULL::uuid;
$$;

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
