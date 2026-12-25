-- =============================================================================
-- 乐智蜂客户 CRM - 老板（boss）与系统管理员（admin）角色拆分迁移（005）
-- 说明：
--   1. user_profiles.role 约束扩展支持 'boss'（最高业务+人员管理权限，独立老板经营驾驶舱）
--   2. customer_pools.allowed_roles 默认值与存量行补入 'boss'
--   3. import_mapping_templates 与关键 RLS 策略同步识别 'boss'
--   4. 已有老板账号如需升级，请在上线后手动确认执行：
--      UPDATE public.user_profiles SET role = 'boss' WHERE phone = '13800000001';
-- =============================================================================

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.user_profiles'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%role%'
  LOOP
    EXECUTE format('ALTER TABLE public.user_profiles DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE public.user_profiles
  ADD CONSTRAINT user_profiles_role_check
  CHECK (role IN ('boss', 'admin', 'sales_manager', 'sales', 'cs', 'finance'));

ALTER TABLE public.customer_pools
  ALTER COLUMN allowed_roles SET DEFAULT ARRAY['boss', 'admin', 'sales_manager', 'sales']::text[];

UPDATE public.customer_pools
SET allowed_roles = array_append(allowed_roles, 'boss')
WHERE NOT ('boss' = ANY(allowed_roles))
  AND 'admin' = ANY(allowed_roles);

-- -----------------------------------------------------------------------------
-- 更新 003 中 import_mapping_templates 的 RLS 策略，允许 'boss' 访问
-- -----------------------------------------------------------------------------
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
        AND up.role IN ('boss', 'admin', 'sales_manager')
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
        AND up.role IN ('boss', 'admin', 'sales_manager')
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
        AND up.role IN ('boss', 'admin', 'sales_manager')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.user_profiles up
      WHERE up.id = (select auth.uid())
        AND up.is_active = true
        AND up.role IN ('boss', 'admin', 'sales_manager')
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
        AND up.role IN ('boss', 'admin', 'sales_manager')
    )
  );

-- -----------------------------------------------------------------------------
-- 同步更新 002 商用模块中涉及角色判断的 RLS 策略（纳入 'boss'）
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS opportunities_select ON public.opportunities;
CREATE POLICY opportunities_select ON public.opportunities FOR SELECT TO authenticated
  USING (crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager') OR owner_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS opportunities_insert ON public.opportunities;
CREATE POLICY opportunities_insert ON public.opportunities FOR INSERT TO authenticated
  WITH CHECK (crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager') OR owner_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS opportunities_update ON public.opportunities;
CREATE POLICY opportunities_update ON public.opportunities FOR UPDATE TO authenticated
  USING (crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager') OR owner_id = (SELECT auth.uid()))
  WITH CHECK (crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager') OR owner_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS opportunities_delete ON public.opportunities;
CREATE POLICY opportunities_delete ON public.opportunities FOR DELETE TO authenticated
  USING (crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager') OR owner_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS contracts_select ON public.contracts;
CREATE POLICY contracts_select ON public.contracts FOR SELECT TO authenticated
  USING (crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager', 'finance') OR owner_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS contracts_insert ON public.contracts;
CREATE POLICY contracts_insert ON public.contracts FOR INSERT TO authenticated
  WITH CHECK (crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager', 'finance') OR owner_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS contracts_update ON public.contracts;
CREATE POLICY contracts_update ON public.contracts FOR UPDATE TO authenticated
  USING (crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager', 'finance'))
  WITH CHECK (crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager', 'finance'));

DROP POLICY IF EXISTS payment_records_select ON public.payment_records;
CREATE POLICY payment_records_select ON public.payment_records FOR SELECT TO authenticated
  USING (
    crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager', 'finance')
    OR EXISTS (SELECT 1 FROM public.contracts c WHERE c.id = contract_id AND c.owner_id = (SELECT auth.uid()))
  );
DROP POLICY IF EXISTS payment_records_insert ON public.payment_records;
CREATE POLICY payment_records_insert ON public.payment_records FOR INSERT TO authenticated
  WITH CHECK (crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager', 'finance'));

DROP POLICY IF EXISTS subscriptions_select ON public.subscriptions;
CREATE POLICY subscriptions_select ON public.subscriptions FOR SELECT TO authenticated
  USING (
    crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager', 'cs', 'finance')
    OR EXISTS (SELECT 1 FROM public.customers c WHERE c.id = customer_id AND c.owner_id = (SELECT auth.uid()))
  );
DROP POLICY IF EXISTS subscriptions_insert ON public.subscriptions;
CREATE POLICY subscriptions_insert ON public.subscriptions FOR INSERT TO authenticated
  WITH CHECK (crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager'));
DROP POLICY IF EXISTS subscriptions_update ON public.subscriptions;
CREATE POLICY subscriptions_update ON public.subscriptions FOR UPDATE TO authenticated
  USING (crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager'))
  WITH CHECK (crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager'));

DROP POLICY IF EXISTS bound_wechat_groups_select ON public.bound_wechat_groups;
CREATE POLICY bound_wechat_groups_select ON public.bound_wechat_groups FOR SELECT TO authenticated
  USING (
    crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager', 'cs')
    OR (customer_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.customers c WHERE c.id = customer_id AND c.owner_id = (SELECT auth.uid())))
  );
DROP POLICY IF EXISTS bound_wechat_groups_insert ON public.bound_wechat_groups;
CREATE POLICY bound_wechat_groups_insert ON public.bound_wechat_groups FOR INSERT TO authenticated
  WITH CHECK (crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager', 'cs'));
DROP POLICY IF EXISTS bound_wechat_groups_update ON public.bound_wechat_groups;
CREATE POLICY bound_wechat_groups_update ON public.bound_wechat_groups FOR UPDATE TO authenticated
  USING (crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager', 'cs'))
  WITH CHECK (crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager', 'cs'));

DROP POLICY IF EXISTS crm_tasks_select ON public.crm_tasks;
CREATE POLICY crm_tasks_select ON public.crm_tasks FOR SELECT TO authenticated
  USING (crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager') OR assignee_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS crm_tasks_insert ON public.crm_tasks;
CREATE POLICY crm_tasks_insert ON public.crm_tasks FOR INSERT TO authenticated
  WITH CHECK (crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager') OR assignee_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS crm_tasks_update ON public.crm_tasks;
CREATE POLICY crm_tasks_update ON public.crm_tasks FOR UPDATE TO authenticated
  USING (crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager') OR assignee_id = (SELECT auth.uid()))
  WITH CHECK (crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager') OR assignee_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS crm_tasks_delete ON public.crm_tasks;
CREATE POLICY crm_tasks_delete ON public.crm_tasks FOR DELETE TO authenticated
  USING (crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager') OR assignee_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS import_batches_select ON public.import_batches;
CREATE POLICY import_batches_select ON public.import_batches FOR SELECT TO authenticated
  USING (crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager'));
DROP POLICY IF EXISTS import_batches_insert ON public.import_batches;
CREATE POLICY import_batches_insert ON public.import_batches FOR INSERT TO authenticated
  WITH CHECK (crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager'));
