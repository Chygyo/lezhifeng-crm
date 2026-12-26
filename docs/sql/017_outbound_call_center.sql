-- =============================================================================
-- 智能外呼中心（空接口插件架构 + AI 批量扫公海 + 人工一键外呼）（017）
-- 适用环境：本地原生 PostgreSQL 17 & 云端 Supabase (PostgreSQL 15+)
-- =============================================================================

-- 1. 外呼供应商配置表（默认 unconfigured 空接口占位）
CREATE TABLE IF NOT EXISTS public.outbound_provider_configs (
    id                    text PRIMARY KEY DEFAULT 'default',
    provider_type         text NOT NULL DEFAULT 'unconfigured'
                          CHECK (provider_type IN ('unconfigured', 'mock_simulator', 'dianxianyun', 'aliyun_vms', 'custom_http')),
    enabled               boolean NOT NULL DEFAULT false,
    api_base_url          text,
    app_id                text,
    api_key               text,
    api_secret            text,
    webhook_secret        text,
    default_caller_number text,
    allowed_time_windows  jsonb NOT NULL DEFAULT '[{"start":"09:00","end":"12:00"},{"start":"14:00","end":"19:30"}]'::jsonb,
    cooldown_days         integer NOT NULL DEFAULT 7 CHECK (cooldown_days BETWEEN 0 AND 90),
    max_concurrency       integer NOT NULL DEFAULT 5 CHECK (max_concurrency BETWEEN 1 AND 200),
    extra_config          jsonb NOT NULL DEFAULT '{}'::jsonb,
    updated_by            uuid REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    updated_at            timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.outbound_provider_configs (id, provider_type, enabled)
VALUES ('default', 'unconfigured', false)
ON CONFLICT (id) DO NOTHING;

-- 2. CRM 坐席绑定表
CREATE TABLE IF NOT EXISTS public.outbound_seat_bindings (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       uuid NOT NULL UNIQUE REFERENCES public.user_profiles(id) ON DELETE CASCADE,
    seat_no       text NOT NULL,
    caller_number text,
    ext_number    text,
    is_active     boolean NOT NULL DEFAULT true,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now()
);

-- 3. AI 外呼话术 SOP 模板表
CREATE TABLE IF NOT EXISTS public.outbound_scripts (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name               text NOT NULL,
    category           text NOT NULL DEFAULT '代账获客',
    target_product     text,
    opening_text       text NOT NULL,
    nodes              jsonb NOT NULL DEFAULT '[]'::jsonb,
    tier_rules         jsonb NOT NULL DEFAULT '{}'::jsonb,
    external_script_id text,
    is_active          boolean NOT NULL DEFAULT true,
    created_by         uuid REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.outbound_scripts (id, name, category, target_product, opening_text, nodes, tier_rules, is_active)
VALUES
    (
        '80000000-0000-4000-8000-000000000001',
        '代账机构智能做账提效摸底',
        '代账获客',
        '乐智蜂AI版',
        '您好，我是乐智蜂财税数智化顾问。看到咱们机构在做代理记账业务，想问下目前每月给客户理票记账、一键报税这一块，还是会计人工录入居多吗？',
        '[
            {"key":"probe_scale","title":"摸底户数规模","prompt":"咱们机构现在大概服务多少户代账企业呀？一般会计一人带多少户？","keywords_positive":["100户","200户","300户","很多","几十户","招人","加班"]},
            {"key":"pitch_ai","title":"切入 AI 自动做账价值","prompt":"我们乐智蜂 AI 版支持票据自动识别生成凭证、扣缴端下载和批量报税，人均带账能力能提升一倍以上，可以给您免费开个体验账套对比看看。","keywords_positive":["试试","发资料","微信","多少钱","演示","感兴趣"]},
            {"key":"objection_price","title":"异议处理：已在用其他软件","prompt":"完全理解，很多老机构原来也在用传统代账软件。我们不强求马上全迁，先用 AI 尝鲜包挑几户最费事的企业跑一个月，觉得真省人力再谈切换。","keywords_negative":["不需要","别打了","没兴趣","挂了"]}
        ]'::jsonb,
        '{"a_min_duration":45,"b_min_duration":20,"a_keywords":["加微信","发资料","演示","试试","报价","多少钱","怎么收费"],"b_keywords":["了解一下","最近忙","回头","发短信"]}'::jsonb,
        true
    ),
    (
        '80000000-0000-4000-8000-000000000002',
        'AI 批量开票与微信群机器人推广',
        '增值拓客',
        'AI开票',
        '您好，这边是乐智蜂财税科技。咱们客户平时在微信群里让开票，还是靠会计人工复制抬头进税局一张张开吗？我们现在有微信群 AI 开票机器人，客户发一句就能自动出票。',
        '[
            {"key":"probe_pain","title":"确认开票痛点","prompt":"月末扎堆开票、客户报错抬头作废重开是不是特别消耗时间？","keywords_positive":["麻烦","经常","对","太累","是的"]},
            {"key":"pitch_bot","title":"介绍群机器人方案","prompt":"直接把机器人拉进现有客户服务群，识别开票信息和金额自动审核批量开票，一年单户只要十几块，特别适合代账机构做增值服务。","keywords_positive":["怎么卖","发个视频","加微信","试试","看看"]},
            {"key":"objection_busy","title":"异议处理：暂时忙","prompt":"好的不打扰您，我先给您加个微信发个 1 分钟的开票演示短视频，您有空点开看一眼就行。","keywords_negative":["不要","不需要","别再打"]}
        ]'::jsonb,
        '{"a_min_duration":40,"b_min_duration":18,"a_keywords":["演示","视频","加微信","报价","多少钱","开通"],"b_keywords":["看看","发我","有空","了解"]}'::jsonb,
        true
    ),
    (
        '80000000-0000-4000-8000-000000000003',
        '账查查合规体检邀约',
        '合规体检',
        '账查查',
        '您好，我是智算通财税风控顾问。年底汇算清缴和金税四期比对越来越严，我们针对代账机构推出了账查查合规风险检测，可以一键帮您的客户扫出财税预警点。',
        '[
            {"key":"probe_audit","title":"询问风险体检需求","prompt":"平时您家给重点大客户做年度复盘、查账预警，是靠老会计抽查吗？","keywords_positive":["抽查","人工","担心","风险","税务局"]},
            {"key":"pitch_zcc","title":"邀约体验报告","prompt":"用账查查导入账套几分钟就能出一份客户看得懂的合规体检报告，既防风险又方便跟大客户续费提价。方便加您微信发份样本报告看看吗？","keywords_positive":["样本","加微信","发过来","看看","感兴趣"]}
        ]'::jsonb,
        '{"a_min_duration":40,"b_min_duration":18,"a_keywords":["样本","报告","加微信","发过来","价格","多少钱"],"b_keywords":["考虑","以后","了解"]}'::jsonb,
        true
    )
ON CONFLICT (id) DO NOTHING;

-- 4. 批量 AI 外呼任务主表
CREATE TABLE IF NOT EXISTS public.outbound_campaigns (
    id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name                    text NOT NULL,
    pool_id                 uuid REFERENCES public.customer_pools(id) ON DELETE SET NULL,
    team_id                 uuid REFERENCES public.sales_teams(id) ON DELETE SET NULL,
    script_id               uuid REFERENCES public.outbound_scripts(id) ON DELETE SET NULL,
    external_task_id        text,
    status                  text NOT NULL DEFAULT 'draft'
                            CHECK (status IN ('draft', 'running', 'paused', 'completed', 'stopped')),
    filter_snapshot         jsonb NOT NULL DEFAULT '{}'::jsonb,
    allowed_time_windows    jsonb NOT NULL DEFAULT '[{"start":"09:00","end":"12:00"},{"start":"14:00","end":"19:30"}]'::jsonb,
    max_retry_count         integer NOT NULL DEFAULT 1 CHECK (max_retry_count BETWEEN 0 AND 5),
    retry_interval_minutes  integer NOT NULL DEFAULT 120 CHECK (retry_interval_minutes BETWEEN 10 AND 1440),
    high_intent_action      text NOT NULL DEFAULT 'pool_only'
                            CHECK (high_intent_action IN ('pool_only', 'create_task', 'auto_assign')),
    high_intent_assignee_id uuid REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    auto_archive_invalid    boolean NOT NULL DEFAULT false,
    total_targets           integer NOT NULL DEFAULT 0,
    completed_count         integer NOT NULL DEFAULT 0,
    connected_count         integer NOT NULL DEFAULT 0,
    high_intent_count       integer NOT NULL DEFAULT 0,
    created_by              uuid REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    started_at              timestamptz,
    completed_at            timestamptz,
    created_at              timestamptz NOT NULL DEFAULT now(),
    updated_at              timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_outbound_campaigns_status ON public.outbound_campaigns (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_outbound_campaigns_pool_id ON public.outbound_campaigns (pool_id);

-- 5. 任务明细客户队列表
CREATE TABLE IF NOT EXISTS public.outbound_campaign_targets (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    campaign_id      uuid NOT NULL REFERENCES public.outbound_campaigns(id) ON DELETE CASCADE,
    customer_id      uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
    contact_id       uuid REFERENCES public.customer_contacts(id) ON DELETE SET NULL,
    company_name     text NOT NULL,
    contact_name     text,
    phone            text NOT NULL,
    status           text NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending', 'calling', 'connected', 'no_answer', 'failed', 'skipped_dnc', 'completed')),
    attempt_count    integer NOT NULL DEFAULT 0,
    last_call_id     uuid,
    last_disposition text,
    detected_tier    text,
    ai_summary_text  text,
    last_called_at   timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    UNIQUE (campaign_id, customer_id)
);

CREATE INDEX IF NOT EXISTS idx_outbound_targets_campaign_status ON public.outbound_campaign_targets (campaign_id, status);
CREATE INDEX IF NOT EXISTS idx_outbound_targets_customer ON public.outbound_campaign_targets (customer_id);

-- 6. 全量通话记录表
CREATE TABLE IF NOT EXISTS public.call_records (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    external_call_id   text UNIQUE,
    provider_type      text NOT NULL DEFAULT 'unconfigured',
    direction          text NOT NULL DEFAULT 'outbound' CHECK (direction IN ('outbound', 'inbound')),
    call_mode          text NOT NULL DEFAULT 'manual' CHECK (call_mode IN ('manual', 'ai_bot')),
    campaign_id        uuid REFERENCES public.outbound_campaigns(id) ON DELETE SET NULL,
    campaign_target_id uuid REFERENCES public.outbound_campaign_targets(id) ON DELETE SET NULL,
    customer_id        uuid REFERENCES public.customers(id) ON DELETE SET NULL,
    contact_id         uuid REFERENCES public.customer_contacts(id) ON DELETE SET NULL,
    operator_id        uuid REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    company_name       text,
    contact_name       text,
    phone_masked       text NOT NULL,
    phone_hash         text,
    caller_number      text,
    status             text NOT NULL DEFAULT 'initiated'
                       CHECK (status IN ('initiated', 'ringing', 'connected', 'no_answer', 'busy', 'failed', 'rejected', 'completed')),
    disposition        text,
    duration_sec       integer NOT NULL DEFAULT 0,
    recording_url      text,
    transcript         jsonb NOT NULL DEFAULT '[]'::jsonb,
    ai_summary         jsonb,
    detected_tier      text,
    followup_id        uuid REFERENCES public.customer_followups(id) ON DELETE SET NULL,
    raw_payload        jsonb,
    started_at         timestamptz NOT NULL DEFAULT now(),
    ended_at           timestamptz,
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_call_records_customer ON public.call_records (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_call_records_campaign ON public.call_records (campaign_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_call_records_operator ON public.call_records (operator_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_call_records_tier ON public.call_records (detected_tier, created_at DESC);

-- 7. 免打扰黑名单表（DNC）
CREATE TABLE IF NOT EXISTS public.call_dnc_blacklist (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    phone        text NOT NULL UNIQUE,
    customer_id  uuid REFERENCES public.customers(id) ON DELETE SET NULL,
    company_name text,
    source       text NOT NULL DEFAULT 'manual'
                 CHECK (source IN ('manual', 'ai_opt_out', 'invalid_number', 'complaint')),
    reason       text,
    added_by     uuid REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_call_dnc_phone ON public.call_dnc_blacklist (phone);

-- =============================================================================
-- 开启 RLS 与最小权限策略
-- =============================================================================
ALTER TABLE public.outbound_provider_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outbound_seat_bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outbound_scripts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outbound_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outbound_campaign_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.call_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.call_dnc_blacklist ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "outbound_provider_configs_admin" ON public.outbound_provider_configs;
CREATE POLICY "outbound_provider_configs_admin" ON public.outbound_provider_configs
    FOR ALL TO authenticated
    USING (crm_private.current_user_role() = ANY (ARRAY['boss'::text, 'admin'::text]))
    WITH CHECK (crm_private.current_user_role() = ANY (ARRAY['boss'::text, 'admin'::text]));

DROP POLICY IF EXISTS "outbound_seat_bindings_select" ON public.outbound_seat_bindings;
CREATE POLICY "outbound_seat_bindings_select" ON public.outbound_seat_bindings
    FOR SELECT TO authenticated
    USING (
        crm_private.current_user_role() = ANY (ARRAY['boss'::text, 'admin'::text, 'sales_manager'::text])
        OR user_id = (SELECT auth.uid())
    );

DROP POLICY IF EXISTS "outbound_seat_bindings_admin" ON public.outbound_seat_bindings;
CREATE POLICY "outbound_seat_bindings_admin" ON public.outbound_seat_bindings
    FOR ALL TO authenticated
    USING (crm_private.current_user_role() = ANY (ARRAY['boss'::text, 'admin'::text]))
    WITH CHECK (crm_private.current_user_role() = ANY (ARRAY['boss'::text, 'admin'::text]));

DROP POLICY IF EXISTS "outbound_scripts_select" ON public.outbound_scripts;
CREATE POLICY "outbound_scripts_select" ON public.outbound_scripts
    FOR SELECT TO authenticated
    USING (true);

DROP POLICY IF EXISTS "outbound_scripts_manage" ON public.outbound_scripts;
CREATE POLICY "outbound_scripts_manage" ON public.outbound_scripts
    FOR ALL TO authenticated
    USING (crm_private.current_user_role() = ANY (ARRAY['boss'::text, 'admin'::text, 'sales_manager'::text]))
    WITH CHECK (crm_private.current_user_role() = ANY (ARRAY['boss'::text, 'admin'::text, 'sales_manager'::text]));

DROP POLICY IF EXISTS "outbound_campaigns_select" ON public.outbound_campaigns;
CREATE POLICY "outbound_campaigns_select" ON public.outbound_campaigns
    FOR SELECT TO authenticated
    USING (
        crm_private.current_user_role() = ANY (ARRAY['boss'::text, 'admin'::text, 'sales_manager'::text, 'sales'::text])
    );

DROP POLICY IF EXISTS "outbound_campaigns_manage" ON public.outbound_campaigns;
CREATE POLICY "outbound_campaigns_manage" ON public.outbound_campaigns
    FOR ALL TO authenticated
    USING (crm_private.current_user_role() = ANY (ARRAY['boss'::text, 'admin'::text, 'sales_manager'::text]))
    WITH CHECK (crm_private.current_user_role() = ANY (ARRAY['boss'::text, 'admin'::text, 'sales_manager'::text]));

DROP POLICY IF EXISTS "outbound_campaign_targets_select" ON public.outbound_campaign_targets;
CREATE POLICY "outbound_campaign_targets_select" ON public.outbound_campaign_targets
    FOR SELECT TO authenticated
    USING (
        crm_private.current_user_role() = ANY (ARRAY['boss'::text, 'admin'::text, 'sales_manager'::text, 'sales'::text])
    );

DROP POLICY IF EXISTS "outbound_campaign_targets_manage" ON public.outbound_campaign_targets;
CREATE POLICY "outbound_campaign_targets_manage" ON public.outbound_campaign_targets
    FOR ALL TO authenticated
    USING (crm_private.current_user_role() = ANY (ARRAY['boss'::text, 'admin'::text, 'sales_manager'::text]))
    WITH CHECK (crm_private.current_user_role() = ANY (ARRAY['boss'::text, 'admin'::text, 'sales_manager'::text]));

DROP POLICY IF EXISTS "call_records_select" ON public.call_records;
CREATE POLICY "call_records_select" ON public.call_records
    FOR SELECT TO authenticated
    USING (
        crm_private.current_user_role() = ANY (ARRAY['boss'::text, 'admin'::text, 'sales_manager'::text])
        OR operator_id = (SELECT auth.uid())
    );

DROP POLICY IF EXISTS "call_records_insert" ON public.call_records;
CREATE POLICY "call_records_insert" ON public.call_records
    FOR INSERT TO authenticated
    WITH CHECK (
        crm_private.current_user_role() = ANY (ARRAY['boss'::text, 'admin'::text, 'sales_manager'::text, 'sales'::text])
    );

DROP POLICY IF EXISTS "call_dnc_select" ON public.call_dnc_blacklist;
CREATE POLICY "call_dnc_select" ON public.call_dnc_blacklist
    FOR SELECT TO authenticated
    USING (crm_private.current_user_role() = ANY (ARRAY['boss'::text, 'admin'::text, 'sales_manager'::text, 'sales'::text]));

DROP POLICY IF EXISTS "call_dnc_manage" ON public.call_dnc_blacklist;
CREATE POLICY "call_dnc_manage" ON public.call_dnc_blacklist
    FOR ALL TO authenticated
    USING (crm_private.current_user_role() = ANY (ARRAY['boss'::text, 'admin'::text, 'sales_manager'::text]))
    WITH CHECK (crm_private.current_user_role() = ANY (ARRAY['boss'::text, 'admin'::text, 'sales_manager'::text]));
