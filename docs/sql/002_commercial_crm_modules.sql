-- =============================================================================
-- 乐智蜂多产品客户 CRM：商用全链路模块增量 Schema（002）
-- 适用环境：Supabase (PostgreSQL 15+)，依赖 001_customer_pool_schema.sql
-- 新增 8 张表：
--   products / opportunities / contracts / payment_records /
--   subscriptions / bound_wechat_groups / crm_tasks / import_batches
-- 安全红线：全表开启 RLS、禁用 auth.role() 与 user_metadata、
--          统一使用 TO authenticated + (select auth.uid())、UPDATE 配齐 USING + WITH CHECK
-- =============================================================================

-- 1. 产品与 SKU 目录表
CREATE TABLE IF NOT EXISTS public.products (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    product_code  text NOT NULL,
    sku_code      text NOT NULL UNIQUE,
    name          text NOT NULL,
    billing_unit  text NOT NULL DEFAULT '年',
    unit_price    numeric(12, 2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
    menu_template jsonb NOT NULL DEFAULT '[]'::jsonb,
    description   text,
    is_active     boolean NOT NULL DEFAULT true,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.products (product_code, sku_code, name, billing_unit, unit_price, menu_template, description)
VALUES
    ('lzf_bookkeeping', 'lzf_bookkeeping_std', '乐智蜂代账标准版', '年（含100户账套）', 3980.00,
     '["dashboard","bookkeeping_ledger","tax_withhold","client_accounts","billing_basic"]'::jsonb,
     '共生云代账核心版，含自动记账、报税与扣缴端下载。'),
    ('lzf_bookkeeping', 'lzf_bookkeeping_pro', '乐智蜂代账旗舰版', '年（含300户账套）', 8800.00,
     '["dashboard","bookkeeping_ledger","tax_withhold","client_accounts","billing_basic","multi_branch","analytics"]'::jsonb,
     '面向中大型代账机构，支持多门店权限与经营看板。'),
    ('ai_invoice', 'ai_invoice_solo', 'AI 开票独立版', '年（含2000张/月）', 1980.00,
     '["invoice_dashboard","ai_invoice_issue","ai_invoice_audit","wechat_bot_group","invoice_quota"]'::jsonb,
     '独立视图，不含代账扣缴端等无关菜单；支持微信群机器人识别开票。'),
    ('bundle_dual', 'bundle_dual_pro', '代账 + AI 开票双品包', '年（双品联购）', 9800.00,
     '["dashboard","bookkeeping_ledger","tax_withhold","client_accounts","invoice_dashboard","ai_invoice_issue","ai_invoice_audit","wechat_bot_group","analytics"]'::jsonb,
     '代账旗舰版与 AI 开票独立版打包联购方案。')
ON CONFLICT (sku_code) DO NOTHING;

-- 2. 商机与销售漏斗表
CREATE TABLE IF NOT EXISTS public.opportunities (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id         uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
    owner_id            uuid NOT NULL REFERENCES public.user_profiles(id),
    title               text NOT NULL,
    product_codes       text[] NOT NULL DEFAULT ARRAY[]::text[],
    amount              numeric(12, 2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
    stage               text NOT NULL DEFAULT 'qualification'
                        CHECK (stage IN ('qualification', 'demo', 'trial', 'negotiation', 'won', 'lost')),
    probability         integer NOT NULL DEFAULT 10 CHECK (probability BETWEEN 0 AND 100),
    expected_close_date date,
    lost_reason         text,
    notes               text,
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now()
);

-- 3. 合同表
CREATE TABLE IF NOT EXISTS public.contracts (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    contract_no     text NOT NULL UNIQUE,
    customer_id     uuid NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    opportunity_id  uuid REFERENCES public.opportunities(id) ON DELETE SET NULL,
    owner_id        uuid NOT NULL REFERENCES public.user_profiles(id),
    title           text NOT NULL,
    items           jsonb NOT NULL DEFAULT '[]'::jsonb,
    total_amount    numeric(12, 2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
    paid_amount     numeric(12, 2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
    invoiced_amount numeric(12, 2) NOT NULL DEFAULT 0 CHECK (invoiced_amount >= 0),
    invoice_no      text,
    status          text NOT NULL DEFAULT 'draft'
                    CHECK (status IN ('draft', 'active', 'completed', 'terminated')),
    signed_date     date,
    start_date      date,
    end_date        date,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);

-- 4. 分期回款记录表
CREATE TABLE IF NOT EXISTS public.payment_records (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    contract_id    uuid NOT NULL REFERENCES public.contracts(id) ON DELETE CASCADE,
    customer_id    uuid NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    amount         numeric(12, 2) NOT NULL CHECK (amount > 0),
    payment_method text NOT NULL DEFAULT 'bank_transfer'
                   CHECK (payment_method IN ('bank_transfer', 'wechat_pay', 'alipay', 'other')),
    paid_at        timestamptz NOT NULL DEFAULT now(),
    recorded_by    uuid REFERENCES public.user_profiles(id),
    remark         text,
    created_at     timestamptz NOT NULL DEFAULT now()
);

-- 5. 产品订阅与权益实例表（一客多品）
CREATE TABLE IF NOT EXISTS public.subscriptions (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id   uuid NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    tenant_id     uuid NOT NULL,
    product_code  text NOT NULL,
    sku_code      text NOT NULL REFERENCES public.products(sku_code),
    product_name  text NOT NULL,
    status        text NOT NULL DEFAULT 'active'
                  CHECK (status IN ('trial', 'active', 'grace', 'expired', 'frozen')),
    quota_unit    text NOT NULL DEFAULT '户/月',
    quota_total   integer NOT NULL DEFAULT 0 CHECK (quota_total >= 0),
    quota_used    integer NOT NULL DEFAULT 0 CHECK (quota_used >= 0),
    start_at      timestamptz NOT NULL DEFAULT now(),
    end_at        timestamptz NOT NULL,
    grace_until   timestamptz,
    menu_codes    text[] NOT NULL DEFAULT ARRAY[]::text[],
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now()
);

-- 6. 微信群绑定资源池表（group_id 唯一归属，防跨租户串漏）
CREATE TABLE IF NOT EXISTS public.bound_wechat_groups (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id          text NOT NULL UNIQUE,
    group_name        text NOT NULL,
    customer_id       uuid REFERENCES public.customers(id) ON DELETE SET NULL,
    tenant_id         uuid,
    status            text NOT NULL DEFAULT 'unclaimed'
                      CHECK (status IN ('unclaimed', 'bound', 'unbound')),
    bind_code         text,
    tax_bureau_status text NOT NULL DEFAULT 'pending'
                      CHECK (tax_bureau_status IN ('pending', 'bound', 'error')),
    bound_by          uuid REFERENCES public.user_profiles(id),
    bound_at          timestamptz,
    remark            text,
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now()
);

-- 7. 待办任务与跟进日程表
CREATE TABLE IF NOT EXISTS public.crm_tasks (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id    uuid REFERENCES public.customers(id) ON DELETE CASCADE,
    opportunity_id uuid REFERENCES public.opportunities(id) ON DELETE SET NULL,
    assignee_id    uuid NOT NULL REFERENCES public.user_profiles(id),
    title          text NOT NULL,
    due_at         timestamptz NOT NULL,
    priority       text NOT NULL DEFAULT 'medium' CHECK (priority IN ('high', 'medium', 'low')),
    status         text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'done')),
    completed_at   timestamptz,
    remark         text,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);

-- 8. 批量导表历史批次表
CREATE TABLE IF NOT EXISTS public.import_batches (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    file_name       text NOT NULL,
    pool_id         uuid REFERENCES public.customer_pools(id),
    operator_id     uuid REFERENCES public.user_profiles(id),
    ai_mode         text NOT NULL DEFAULT 'rule_fallback',
    total_rows      integer NOT NULL DEFAULT 0,
    inserted_count  integer NOT NULL DEFAULT 0,
    filled_count    integer NOT NULL DEFAULT 0,
    skipped_count   integer NOT NULL DEFAULT 0,
    protected_count integer NOT NULL DEFAULT 0,
    created_at      timestamptz NOT NULL DEFAULT now()
);

-- 索引
CREATE INDEX IF NOT EXISTS idx_opportunities_owner_stage ON public.opportunities (owner_id, stage);
CREATE INDEX IF NOT EXISTS idx_opportunities_customer ON public.opportunities (customer_id);
CREATE INDEX IF NOT EXISTS idx_contracts_customer ON public.contracts (customer_id);
CREATE INDEX IF NOT EXISTS idx_contracts_status ON public.contracts (status);
CREATE INDEX IF NOT EXISTS idx_payments_contract ON public.payment_records (contract_id);
CREATE INDEX IF NOT EXISTS idx_subscriptions_customer ON public.subscriptions (customer_id);
CREATE INDEX IF NOT EXISTS idx_subscriptions_end_at ON public.subscriptions (status, end_at);
CREATE INDEX IF NOT EXISTS idx_wechat_groups_status ON public.bound_wechat_groups (status);
CREATE INDEX IF NOT EXISTS idx_tasks_assignee_status_due ON public.crm_tasks (assignee_id, status, due_at);

-- updated_at 触发器复用 001 中的 crm_private.fn_touch_updated_at()
DROP TRIGGER IF EXISTS trg_products_updated_at ON public.products;
CREATE TRIGGER trg_products_updated_at BEFORE UPDATE ON public.products
    FOR EACH ROW EXECUTE FUNCTION crm_private.fn_touch_updated_at();
DROP TRIGGER IF EXISTS trg_opportunities_updated_at ON public.opportunities;
CREATE TRIGGER trg_opportunities_updated_at BEFORE UPDATE ON public.opportunities
    FOR EACH ROW EXECUTE FUNCTION crm_private.fn_touch_updated_at();
DROP TRIGGER IF EXISTS trg_contracts_updated_at ON public.contracts;
CREATE TRIGGER trg_contracts_updated_at BEFORE UPDATE ON public.contracts
    FOR EACH ROW EXECUTE FUNCTION crm_private.fn_touch_updated_at();
DROP TRIGGER IF EXISTS trg_subscriptions_updated_at ON public.subscriptions;
CREATE TRIGGER trg_subscriptions_updated_at BEFORE UPDATE ON public.subscriptions
    FOR EACH ROW EXECUTE FUNCTION crm_private.fn_touch_updated_at();
DROP TRIGGER IF EXISTS trg_wechat_groups_updated_at ON public.bound_wechat_groups;
CREATE TRIGGER trg_wechat_groups_updated_at BEFORE UPDATE ON public.bound_wechat_groups
    FOR EACH ROW EXECUTE FUNCTION crm_private.fn_touch_updated_at();
DROP TRIGGER IF EXISTS trg_crm_tasks_updated_at ON public.crm_tasks;
CREATE TRIGGER trg_crm_tasks_updated_at BEFORE UPDATE ON public.crm_tasks
    FOR EACH ROW EXECUTE FUNCTION crm_private.fn_touch_updated_at();

-- 开启全部新表 RLS
ALTER TABLE public.products            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.opportunities       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contracts           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_records     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bound_wechat_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_tasks           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_batches      ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON
    public.products,
    public.opportunities,
    public.contracts,
    public.payment_records,
    public.subscriptions,
    public.bound_wechat_groups,
    public.crm_tasks,
    public.import_batches
TO authenticated;

-- products: 全员只读，仅管理员可改
DROP POLICY IF EXISTS products_select ON public.products;
CREATE POLICY products_select ON public.products FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS products_admin_insert ON public.products;
CREATE POLICY products_admin_insert ON public.products FOR INSERT TO authenticated
    WITH CHECK (crm_private.current_user_role() = 'admin');
DROP POLICY IF EXISTS products_admin_update ON public.products;
CREATE POLICY products_admin_update ON public.products FOR UPDATE TO authenticated
    USING (crm_private.current_user_role() = 'admin')
    WITH CHECK (crm_private.current_user_role() = 'admin');

-- opportunities: 管理层全量，销售仅本人
DROP POLICY IF EXISTS opportunities_select ON public.opportunities;
CREATE POLICY opportunities_select ON public.opportunities FOR SELECT TO authenticated
    USING (crm_private.current_user_role() IN ('admin', 'sales_manager') OR owner_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS opportunities_insert ON public.opportunities;
CREATE POLICY opportunities_insert ON public.opportunities FOR INSERT TO authenticated
    WITH CHECK (crm_private.current_user_role() IN ('admin', 'sales_manager') OR owner_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS opportunities_update ON public.opportunities;
CREATE POLICY opportunities_update ON public.opportunities FOR UPDATE TO authenticated
    USING (crm_private.current_user_role() IN ('admin', 'sales_manager') OR owner_id = (SELECT auth.uid()))
    WITH CHECK (crm_private.current_user_role() IN ('admin', 'sales_manager') OR owner_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS opportunities_delete ON public.opportunities;
CREATE POLICY opportunities_delete ON public.opportunities FOR DELETE TO authenticated
    USING (crm_private.current_user_role() IN ('admin', 'sales_manager') OR owner_id = (SELECT auth.uid()));

-- contracts: 管理层与财务全量，销售仅本人
DROP POLICY IF EXISTS contracts_select ON public.contracts;
CREATE POLICY contracts_select ON public.contracts FOR SELECT TO authenticated
    USING (crm_private.current_user_role() IN ('admin', 'sales_manager', 'finance') OR owner_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS contracts_insert ON public.contracts;
CREATE POLICY contracts_insert ON public.contracts FOR INSERT TO authenticated
    WITH CHECK (crm_private.current_user_role() IN ('admin', 'sales_manager', 'finance') OR owner_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS contracts_update ON public.contracts;
CREATE POLICY contracts_update ON public.contracts FOR UPDATE TO authenticated
    USING (crm_private.current_user_role() IN ('admin', 'sales_manager', 'finance'))
    WITH CHECK (crm_private.current_user_role() IN ('admin', 'sales_manager', 'finance'));

-- payment_records: 管理层与财务可写，销售只读本人合同
DROP POLICY IF EXISTS payment_records_select ON public.payment_records;
CREATE POLICY payment_records_select ON public.payment_records FOR SELECT TO authenticated
    USING (
        crm_private.current_user_role() IN ('admin', 'sales_manager', 'finance')
        OR EXISTS (SELECT 1 FROM public.contracts c WHERE c.id = payment_records.contract_id AND c.owner_id = (SELECT auth.uid()))
    );
DROP POLICY IF EXISTS payment_records_insert ON public.payment_records;
CREATE POLICY payment_records_insert ON public.payment_records FOR INSERT TO authenticated
    WITH CHECK (crm_private.current_user_role() IN ('admin', 'sales_manager', 'finance'));

-- subscriptions: 管理层/客服/财务可看，仅管理层可改
DROP POLICY IF EXISTS subscriptions_select ON public.subscriptions;
CREATE POLICY subscriptions_select ON public.subscriptions FOR SELECT TO authenticated
    USING (
        crm_private.current_user_role() IN ('admin', 'sales_manager', 'cs', 'finance')
        OR EXISTS (SELECT 1 FROM public.customers c WHERE c.id = subscriptions.customer_id AND c.owner_id = (SELECT auth.uid()))
    );
DROP POLICY IF EXISTS subscriptions_admin_insert ON public.subscriptions;
CREATE POLICY subscriptions_admin_insert ON public.subscriptions FOR INSERT TO authenticated
    WITH CHECK (crm_private.current_user_role() IN ('admin', 'sales_manager'));
DROP POLICY IF EXISTS subscriptions_admin_update ON public.subscriptions;
CREATE POLICY subscriptions_admin_update ON public.subscriptions FOR UPDATE TO authenticated
    USING (crm_private.current_user_role() IN ('admin', 'sales_manager'))
    WITH CHECK (crm_private.current_user_role() IN ('admin', 'sales_manager'));

-- bound_wechat_groups: 客服与管理层可管理，销售仅看名下客户群
DROP POLICY IF EXISTS wechat_groups_select ON public.bound_wechat_groups;
CREATE POLICY wechat_groups_select ON public.bound_wechat_groups FOR SELECT TO authenticated
    USING (
        crm_private.current_user_role() IN ('admin', 'sales_manager', 'cs')
        OR status = 'unclaimed'
        OR EXISTS (SELECT 1 FROM public.customers c WHERE c.id = bound_wechat_groups.customer_id AND c.owner_id = (SELECT auth.uid()))
    );
DROP POLICY IF EXISTS wechat_groups_manage_insert ON public.bound_wechat_groups;
CREATE POLICY wechat_groups_manage_insert ON public.bound_wechat_groups FOR INSERT TO authenticated
    WITH CHECK (crm_private.current_user_role() IN ('admin', 'sales_manager', 'cs'));
DROP POLICY IF EXISTS wechat_groups_manage_update ON public.bound_wechat_groups;
CREATE POLICY wechat_groups_manage_update ON public.bound_wechat_groups FOR UPDATE TO authenticated
    USING (crm_private.current_user_role() IN ('admin', 'sales_manager', 'cs'))
    WITH CHECK (crm_private.current_user_role() IN ('admin', 'sales_manager', 'cs'));

-- crm_tasks: 本人任务 + 管理层全量
DROP POLICY IF EXISTS crm_tasks_select ON public.crm_tasks;
CREATE POLICY crm_tasks_select ON public.crm_tasks FOR SELECT TO authenticated
    USING (crm_private.current_user_role() IN ('admin', 'sales_manager') OR assignee_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS crm_tasks_insert ON public.crm_tasks;
CREATE POLICY crm_tasks_insert ON public.crm_tasks FOR INSERT TO authenticated
    WITH CHECK (crm_private.current_user_role() IN ('admin', 'sales_manager') OR assignee_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS crm_tasks_update ON public.crm_tasks;
CREATE POLICY crm_tasks_update ON public.crm_tasks FOR UPDATE TO authenticated
    USING (crm_private.current_user_role() IN ('admin', 'sales_manager') OR assignee_id = (SELECT auth.uid()))
    WITH CHECK (crm_private.current_user_role() IN ('admin', 'sales_manager') OR assignee_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS crm_tasks_delete ON public.crm_tasks;
CREATE POLICY crm_tasks_delete ON public.crm_tasks FOR DELETE TO authenticated
    USING (crm_private.current_user_role() IN ('admin', 'sales_manager') OR assignee_id = (SELECT auth.uid()));

-- import_batches: 仅管理层可读写
DROP POLICY IF EXISTS import_batches_select ON public.import_batches;
CREATE POLICY import_batches_select ON public.import_batches FOR SELECT TO authenticated
    USING (crm_private.current_user_role() IN ('admin', 'sales_manager'));
DROP POLICY IF EXISTS import_batches_insert ON public.import_batches;
CREATE POLICY import_batches_insert ON public.import_batches FOR INSERT TO authenticated
    WITH CHECK (crm_private.current_user_role() IN ('admin', 'sales_manager'));

-- 9. 反向事件 Webhook 幂等键表（仅 service_role 访问，不对 authenticated/anon 开放）
CREATE TABLE IF NOT EXISTS public.webhook_idempotency_keys (
    idempotency_key text PRIMARY KEY,
    event_type      text NOT NULL,
    response_json   jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at      timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.webhook_idempotency_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.webhook_idempotency_keys FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.webhook_idempotency_keys TO service_role;
