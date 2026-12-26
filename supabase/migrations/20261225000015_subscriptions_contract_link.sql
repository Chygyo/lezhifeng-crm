-- 1. subscriptions 关联来源合同（支持回款自动幂等开通，删除合同时级联清理）
ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS contract_id uuid
    REFERENCES public.contracts(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_subscriptions_contract_id
  ON public.subscriptions (contract_id);

-- 2. 补全 AI 尝鲜版菜单模板（含基础做账报税 + AI 增值助手）
UPDATE public.products
SET menu_template = '["dashboard","bookkeeping_ledger","tax_withhold","tax_filing","client_accounts","ai_addon_copilot"]'::jsonb
WHERE sku_code IN ('ai_trial_2', 'ai_trial_5');

-- 3. 允许普通销售为本人名下客户登记、维护、删除微信服务群
DROP POLICY IF EXISTS "bound_wechat_groups_insert" ON public.bound_wechat_groups;
CREATE POLICY "bound_wechat_groups_insert" ON public.bound_wechat_groups
  FOR INSERT TO authenticated
  WITH CHECK (
    crm_private.current_user_role() = ANY (ARRAY['boss'::text, 'admin'::text, 'sales_manager'::text, 'cs'::text])
    OR (
      customer_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.customers c
        WHERE c.id = bound_wechat_groups.customer_id
          AND c.owner_id = (SELECT auth.uid())
          AND c.pool_status = ANY (ARRAY['claimed'::text, 'protected'::text])
      )
    )
  );

DROP POLICY IF EXISTS "bound_wechat_groups_update" ON public.bound_wechat_groups;
CREATE POLICY "bound_wechat_groups_update" ON public.bound_wechat_groups
  FOR UPDATE TO authenticated
  USING (
    crm_private.current_user_role() = ANY (ARRAY['boss'::text, 'admin'::text, 'sales_manager'::text, 'cs'::text])
    OR (
      customer_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.customers c
        WHERE c.id = bound_wechat_groups.customer_id
          AND c.owner_id = (SELECT auth.uid())
      )
    )
  )
  WITH CHECK (
    crm_private.current_user_role() = ANY (ARRAY['boss'::text, 'admin'::text, 'sales_manager'::text, 'cs'::text])
    OR (
      customer_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.customers c
        WHERE c.id = bound_wechat_groups.customer_id
          AND c.owner_id = (SELECT auth.uid())
      )
    )
  );

DROP POLICY IF EXISTS "bound_wechat_groups_delete" ON public.bound_wechat_groups;
CREATE POLICY "bound_wechat_groups_delete" ON public.bound_wechat_groups
  FOR DELETE TO authenticated
  USING (
    crm_private.current_user_role() = ANY (ARRAY['boss'::text, 'admin'::text, 'sales_manager'::text, 'cs'::text])
    OR (
      customer_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.customers c
        WHERE c.id = bound_wechat_groups.customer_id
          AND c.owner_id = (SELECT auth.uid())
      )
    )
  );
