-- =============================================================================
-- 乐智蜂客户 CRM - AI 智能表格导入与多协议模型配置扩展迁移（003）
-- 说明：
--   1. customers 表新增 extra_fields jsonb 字段，用于无损承接表格中无法对齐标准字段的扩展列
--   2. ai_provider_configs 表保存管理员配置的多协议 AI 模型参数（仅 service_role 可读写，防止密钥泄漏）
--   3. import_mapping_templates 表保存已确认的列映射模板（按表头指纹自动复用）
-- =============================================================================

ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS extra_fields jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.customers.extra_fields IS 'AI导表时未映射到标准字段的原始扩展列（键值对无损保留）';

-- -----------------------------------------------------------------------------
-- AI 服务商配置表（仅服务端 service_role 访问，不对普通登录态暴露密钥）
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_provider_configs (
  id text PRIMARY KEY DEFAULT 'default',
  provider_type text NOT NULL CHECK (provider_type IN ('gemini', 'openai_compatible', 'custom_http')),
  enabled boolean NOT NULL DEFAULT true,
  base_url text,
  api_key text,
  model text NOT NULL DEFAULT 'gemini-3.5-flash-lite',
  timeout_ms integer NOT NULL DEFAULT 25000 CHECK (timeout_ms BETWEEN 3000 AND 120000),
  custom_prompt text,
  updated_by uuid REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.ai_provider_configs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.ai_provider_configs FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.ai_provider_configs TO service_role;

-- -----------------------------------------------------------------------------
-- 导入列映射模板表（按表头指纹复用）
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.import_mapping_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  header_signature text NOT NULL,
  headers jsonb NOT NULL DEFAULT '[]'::jsonb,
  mappings jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by uuid REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_import_mapping_templates_sig
  ON public.import_mapping_templates (header_signature);

ALTER TABLE public.import_mapping_templates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS import_mapping_templates_select ON public.import_mapping_templates;
CREATE POLICY import_mapping_templates_select
  ON public.import_mapping_templates
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.user_profiles up
      WHERE up.id = (select auth.uid())
        AND up.is_active = true
        AND up.role IN ('admin', 'sales_manager')
    )
  );

DROP POLICY IF EXISTS import_mapping_templates_insert ON public.import_mapping_templates;
CREATE POLICY import_mapping_templates_insert
  ON public.import_mapping_templates
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.user_profiles up
      WHERE up.id = (select auth.uid())
        AND up.is_active = true
        AND up.role IN ('admin', 'sales_manager')
    )
  );

DROP POLICY IF EXISTS import_mapping_templates_update ON public.import_mapping_templates;
CREATE POLICY import_mapping_templates_update
  ON public.import_mapping_templates
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.user_profiles up
      WHERE up.id = (select auth.uid())
        AND up.is_active = true
        AND up.role IN ('admin', 'sales_manager')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.user_profiles up
      WHERE up.id = (select auth.uid())
        AND up.is_active = true
        AND up.role IN ('admin', 'sales_manager')
    )
  );

DROP POLICY IF EXISTS import_mapping_templates_delete ON public.import_mapping_templates;
CREATE POLICY import_mapping_templates_delete
  ON public.import_mapping_templates
  FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.user_profiles up
      WHERE up.id = (select auth.uid())
        AND up.is_active = true
        AND up.role IN ('admin', 'sales_manager')
    )
  );

-- 自动更新时间触发器（复用 001 中的 crm_private.fn_touch_updated_at）
DROP TRIGGER IF EXISTS trg_import_mapping_templates_updated_at ON public.import_mapping_templates;
CREATE TRIGGER trg_import_mapping_templates_updated_at
  BEFORE UPDATE ON public.import_mapping_templates
  FOR EACH ROW EXECUTE FUNCTION crm_private.fn_touch_updated_at();

DROP TRIGGER IF EXISTS trg_ai_provider_configs_updated_at ON public.ai_provider_configs;
CREATE TRIGGER trg_ai_provider_configs_updated_at
  BEFORE UPDATE ON public.ai_provider_configs
  FOR EACH ROW EXECUTE FUNCTION crm_private.fn_touch_updated_at();
