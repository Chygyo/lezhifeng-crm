-- =============================================================================
-- 乐智蜂客户 CRM - 手机号 + 密码 / 验证码登录与安全审计扩展迁移（004）
-- 说明：
--   1. user_profiles 表新增 phone（唯一登录手机号）、password_hash（scrypt 哈希）、
--      password_version（改密/重置即递增以吊销旧会话）、failed_login_count 与 locked_until
--   2. login_verification_codes 表存储一次性 6 位登录验证码（支持管理员后台取码或后续切换短信通道）
--      严格开启 RLS 且仅允许 service_role 访问，绝不对普通用户或 anon 暴露
-- =============================================================================

ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS password_hash text,
  ADD COLUMN IF NOT EXISTS password_version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS failed_login_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS locked_until timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_profiles_phone_unique
  ON public.user_profiles (phone)
  WHERE phone IS NOT NULL;

COMMENT ON COLUMN public.user_profiles.password_hash IS 'scrypt 加盐哈希密码，严禁通过客户端 API 返回';
COMMENT ON COLUMN public.user_profiles.password_version IS '密码版本号，修改或重置密码时递增以使旧会话失效';

-- -----------------------------------------------------------------------------
-- 一次性登录验证码表（仅服务端 service_role 可读写）
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.login_verification_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone text NOT NULL,
  user_id uuid REFERENCES public.user_profiles(id) ON DELETE CASCADE,
  code text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'used', 'expired', 'revoked')),
  attempts integer NOT NULL DEFAULT 0,
  channel text NOT NULL DEFAULT 'admin_panel',
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_login_verification_codes_phone_status
  ON public.login_verification_codes (phone, status, created_at DESC);

ALTER TABLE public.login_verification_codes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.login_verification_codes FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.login_verification_codes TO service_role;
