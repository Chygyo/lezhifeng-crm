-- 为 crm_tasks 增加回款确认待办支持（销售推送 → 主管/财务一键确认入账）
ALTER TABLE public.crm_tasks
  ADD COLUMN IF NOT EXISTS task_type text NOT NULL DEFAULT 'general'
    CHECK (task_type IN ('general', 'payment_confirm')),
  ADD COLUMN IF NOT EXISTS contract_id uuid
    REFERENCES public.contracts(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS requester_id uuid
    REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS payload jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_crm_tasks_contract_id
  ON public.crm_tasks (contract_id);

CREATE INDEX IF NOT EXISTS idx_crm_tasks_requester_id
  ON public.crm_tasks (requester_id);

-- 更新 RLS 策略：允许提交人查看与撤回自己提交的待办
DROP POLICY IF EXISTS "crm_tasks_select" ON public.crm_tasks;
CREATE POLICY "crm_tasks_select" ON public.crm_tasks
  FOR SELECT TO authenticated
  USING (
    crm_private.current_user_role() = ANY (ARRAY['boss'::text, 'admin'::text, 'sales_manager'::text, 'finance'::text])
    OR assignee_id = (SELECT auth.uid())
    OR requester_id = (SELECT auth.uid())
  );

DROP POLICY IF EXISTS "crm_tasks_delete" ON public.crm_tasks;
CREATE POLICY "crm_tasks_delete" ON public.crm_tasks
  FOR DELETE TO authenticated
  USING (
    crm_private.current_user_role() = ANY (ARRAY['boss'::text, 'admin'::text, 'sales_manager'::text])
    OR assignee_id = (SELECT auth.uid())
    OR (requester_id = (SELECT auth.uid()) AND status = 'todo')
  );
