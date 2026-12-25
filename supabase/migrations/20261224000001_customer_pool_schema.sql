-- =============================================================================
-- 乐智蜂多产品客户 CRM：公共客户池与个人客户库 数据库 Schema 与安全底座
-- 适用环境：Supabase (PostgreSQL 15+)
-- 配套文档：docs/02-客户池与个人客户库设计文档.md
-- 说明：
--   1. 遵循 Supabase RLS 最佳实践：禁用 auth.role() 与 user_metadata；
--      统一使用 TO authenticated + (select auth.uid())；UPDATE 配齐 USING + WITH CHECK。
--   2. 公海脱敏数据库级防绕过：customer_contacts 仅允许负责人或授权管理角色读取明文；
--      公共客户池统一通过 public.list_pool_customers(...) RPC 按权限动态脱敏返回。
--   3. 所有 SECURITY DEFINER 函数均显式设置 SET search_path = ''、校验调用身份，
--      并先 REVOKE ALL FROM PUBLIC, anon 后再定向授权。
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. 扩展与私有隔离 Schema
-- -----------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 私有 Schema（请勿将其加入 Supabase Data API 的 Exposed schemas）
CREATE SCHEMA IF NOT EXISTS crm_private;
REVOKE ALL ON SCHEMA crm_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA crm_private TO service_role;

-- -----------------------------------------------------------------------------
-- 2. 核心业务表（7 张）
-- -----------------------------------------------------------------------------

-- 2.1 用户档案与角色表（禁止使用 auth.users.raw_user_meta_data 做鉴权）
CREATE TABLE IF NOT EXISTS public.user_profiles (
    id          uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name   text NOT NULL,
    role        text NOT NULL DEFAULT 'sales'
                CHECK (role IN ('admin', 'sales_manager', 'sales', 'cs', 'finance')),
    department  text,
    is_active   boolean NOT NULL DEFAULT true,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);

-- 2.2 客户分池与规则配置表
CREATE TABLE IF NOT EXISTS public.customer_pools (
    id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code                  text NOT NULL UNIQUE,
    name                  text NOT NULL,
    description           text,
    is_active             boolean NOT NULL DEFAULT true,
    max_hold_count        integer NOT NULL DEFAULT 50 CHECK (max_hold_count >= 0),
    daily_claim_limit     integer NOT NULL DEFAULT 20 CHECK (daily_claim_limit >= 0),
    first_follow_days     integer NOT NULL DEFAULT 3 CHECK (first_follow_days >= 0),
    inactive_reclaim_days integer NOT NULL DEFAULT 14 CHECK (inactive_reclaim_days >= 0),
    warn_before_days      integer NOT NULL DEFAULT 3 CHECK (warn_before_days >= 0),
    cooldown_days         integer NOT NULL DEFAULT 7 CHECK (cooldown_days >= 0),
    mask_phone_in_pool    boolean NOT NULL DEFAULT true,
    allowed_roles         text[] NOT NULL DEFAULT ARRAY['admin', 'sales_manager', 'sales']::text[],
    created_at            timestamptz NOT NULL DEFAULT now(),
    updated_at            timestamptz NOT NULL DEFAULT now()
);

-- 默认分池种子数据（幂等）
INSERT INTO public.customer_pools (
    code, name, description, is_active,
    max_hold_count, daily_claim_limit, first_follow_days,
    inactive_reclaim_days, warn_before_days, cooldown_days,
    mask_phone_in_pool, allowed_roles
)
VALUES (
    'default_pool',
    '公共总客户池',
    '全员可见可筛选的默认公共客户池，承接 AI 导表复核入池与手工录入线索。',
    true,
    50, 20, 3,
    14, 3, 7,
    true,
    ARRAY['admin', 'sales_manager', 'sales']::text[]
)
ON CONFLICT (code) DO NOTHING;

-- 2.3 客户主档案表（方案 A：单一客户主表状态驱动）
CREATE TABLE IF NOT EXISTS public.customers (
    id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id               uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    pool_id                 uuid NOT NULL REFERENCES public.customer_pools(id),
    pool_status             text NOT NULL DEFAULT 'in_pool'
                            CHECK (pool_status IN ('in_pool', 'claimed', 'protected', 'invalid')),
    owner_id                uuid REFERENCES public.user_profiles(id),
    claimed_at              timestamptz,
    first_follow_at         timestamptz,
    last_follow_at          timestamptz,
    reclaim_exempt          boolean NOT NULL DEFAULT false,
    reclaim_exempt_reason   text,
    reclaim_warned_at       timestamptz,
    reclaim_count           integer NOT NULL DEFAULT 0 CHECK (reclaim_count >= 0),
    -- 工商与画像字段
    credit_code             text,
    company_name            text NOT NULL,
    normalized_company_name text NOT NULL DEFAULT '',
    entity_type             text,
    taxpayer_type           text,
    intended_products       text[] NOT NULL DEFAULT ARRAY[]::text[],
    tier                    text CHECK (tier IS NULL OR tier IN ('A', 'B', 'C')),
    stage                   text NOT NULL DEFAULT 'lead'
                            CHECK (stage IN ('lead', 'demo', 'trial', 'won', 'lost')),
    ai_tags                 text[] NOT NULL DEFAULT ARRAY[]::text[],
    custom_tags             text[] NOT NULL DEFAULT ARRAY[]::text[],
    ai_reason               text,
    province                text,
    city                    text,
    district                text,
    lead_source             text,
    import_batch_id         uuid,
    created_by              uuid REFERENCES public.user_profiles(id),
    created_at              timestamptz NOT NULL DEFAULT now(),
    updated_at              timestamptz NOT NULL DEFAULT now(),
    deleted_at              timestamptz,
    CONSTRAINT chk_customers_owner_consistency CHECK (
        (pool_status = 'in_pool' AND owner_id IS NULL) OR
        (pool_status IN ('claimed', 'protected') AND owner_id IS NOT NULL) OR
        (pool_status = 'invalid')
    )
);

-- 2.4 客户联系人表（明文手机号受 RLS 严格保护）
CREATE TABLE IF NOT EXISTS public.customer_contacts (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
    name        text NOT NULL,
    role_title  text,
    phone       text,
    wechat_id   text,
    is_primary  boolean NOT NULL DEFAULT false,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);

-- 2.5 客户跟进记录表
CREATE TABLE IF NOT EXISTS public.customer_followups (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id       uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
    author_id         uuid NOT NULL REFERENCES public.user_profiles(id),
    follow_type       text NOT NULL DEFAULT 'phone'
                      CHECK (follow_type IN ('phone', 'wechat', 'visit', 'demo', 'email', 'note')),
    content           text NOT NULL,
    next_follow_at    timestamptz,
    is_public_summary boolean NOT NULL DEFAULT false,
    created_at        timestamptz NOT NULL DEFAULT now()
);

-- 2.6 客户池流转审计日志表
CREATE TABLE IF NOT EXISTS public.customer_pool_logs (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id    uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
    pool_id        uuid NOT NULL REFERENCES public.customer_pools(id),
    action         text NOT NULL CHECK (action IN (
                       'import_to_pool',
                       'manual_add',
                       'claim',
                       'release',
                       'auto_reclaim_no_first_follow',
                       'auto_reclaim_inactive',
                       'admin_assign',
                       'admin_reclaim',
                       'protect',
                       'unprotect',
                       'mark_invalid'
                   )),
    operator_id    uuid REFERENCES public.user_profiles(id),
    from_owner_id  uuid REFERENCES public.user_profiles(id),
    to_owner_id    uuid REFERENCES public.user_profiles(id),
    reason         text,
    cooldown_until timestamptz,
    metadata       jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at     timestamptz NOT NULL DEFAULT now()
);

-- 2.7 常用筛选预设表
CREATE TABLE IF NOT EXISTS public.saved_filter_views (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id    uuid NOT NULL REFERENCES public.user_profiles(id) ON DELETE CASCADE,
    name        text NOT NULL,
    scope       text NOT NULL DEFAULT 'pool' CHECK (scope IN ('pool', 'my_customers')),
    is_shared   boolean NOT NULL DEFAULT false,
    filter_json jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- 3. 索引设计
-- -----------------------------------------------------------------------------

-- 统一社会信用代码唯一部分索引（空值/软删不冲突）
CREATE UNIQUE INDEX IF NOT EXISTS uidx_customers_credit_code
    ON public.customers (upper(btrim(credit_code)))
    WHERE credit_code IS NOT NULL AND btrim(credit_code) <> '' AND deleted_at IS NULL;

-- 公海多维筛选复合索引
CREATE INDEX IF NOT EXISTS idx_customers_pool_filter
    ON public.customers (pool_id, pool_status, tier, entity_type, province, city)
    WHERE deleted_at IS NULL;

-- 个人库查询与持有上限统计索引
CREATE INDEX IF NOT EXISTS idx_customers_owner_status
    ON public.customers (owner_id, pool_status, last_follow_at)
    WHERE deleted_at IS NULL;

-- 自动回收扫描索引
CREATE INDEX IF NOT EXISTS idx_customers_reclaim_scan
    ON public.customers (pool_status, reclaim_exempt, claimed_at, last_follow_at)
    WHERE deleted_at IS NULL AND pool_status = 'claimed' AND reclaim_exempt = false;

-- 疑似重复名称辅助索引
CREATE INDEX IF NOT EXISTS idx_customers_normalized_name
    ON public.customers (normalized_company_name)
    WHERE deleted_at IS NULL AND normalized_company_name <> '';

-- 数组筛选 GIN 索引
CREATE INDEX IF NOT EXISTS idx_customers_intended_products_gin
    ON public.customers USING gin (intended_products);
CREATE INDEX IF NOT EXISTS idx_customers_ai_tags_gin
    ON public.customers USING gin (ai_tags);
CREATE INDEX IF NOT EXISTS idx_customers_custom_tags_gin
    ON public.customers USING gin (custom_tags);

-- 企业名称模糊搜索 GIN 索引 (pg_trgm)
CREATE INDEX IF NOT EXISTS idx_customers_company_trgm
    ON public.customers USING gin (company_name gin_trgm_ops);

-- 联系人查询与手机号查重索引
CREATE INDEX IF NOT EXISTS idx_contacts_customer_primary
    ON public.customer_contacts (customer_id, is_primary DESC, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_contacts_phone
    ON public.customer_contacts (phone)
    WHERE phone IS NOT NULL AND phone <> '';

-- 跟进记录查询索引
CREATE INDEX IF NOT EXISTS idx_followups_customer_created
    ON public.customer_followups (customer_id, created_at DESC);

-- 冷却期与审计检索索引
CREATE INDEX IF NOT EXISTS idx_pool_logs_cooldown
    ON public.customer_pool_logs (customer_id, from_owner_id, cooldown_until DESC)
    WHERE cooldown_until IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_pool_logs_daily_claim
    ON public.customer_pool_logs (to_owner_id, pool_id, action, created_at DESC)
    WHERE action = 'claim';
CREATE INDEX IF NOT EXISTS idx_pool_logs_customer_created
    ON public.customer_pool_logs (customer_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 4. 辅助函数与触发器
-- -----------------------------------------------------------------------------

-- 4.1 手机号脱敏纯函数
CREATE OR REPLACE FUNCTION public.mask_phone(p_phone text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
    v_clean text;
    v_len   integer;
BEGIN
    IF p_phone IS NULL OR btrim(p_phone) = '' THEN
        RETURN NULL;
    END IF;
    v_clean := btrim(p_phone);
    v_len := length(v_clean);
    IF v_len = 11 THEN
        RETURN substr(v_clean, 1, 3) || '****' || substr(v_clean, 8, 4);
    ELSIF v_len >= 7 THEN
        RETURN substr(v_clean, 1, 3) || '****' || substr(v_clean, v_len - 1, 2);
    ELSIF v_len >= 3 THEN
        RETURN substr(v_clean, 1, 1) || '***' || substr(v_clean, v_len, 1);
    ELSE
        RETURN '***';
    END IF;
END;
$$;

-- 4.2 当前登录人角色读取函数（置于 crm_private 避免 user_profiles RLS 递归）
CREATE OR REPLACE FUNCTION crm_private.current_user_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT up.role
    FROM public.user_profiles up
    WHERE up.id = (SELECT auth.uid())
      AND up.is_active = true
    LIMIT 1;
$$;

REVOKE ALL ON FUNCTION crm_private.current_user_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION crm_private.current_user_role() TO authenticated, service_role;

-- 4.3 判断当前用户是否为有效启用账号
CREATE OR REPLACE FUNCTION crm_private.is_active_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.user_profiles up
        WHERE up.id = (SELECT auth.uid())
          AND up.is_active = true
    );
$$;

REVOKE ALL ON FUNCTION crm_private.is_active_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION crm_private.is_active_user() TO authenticated, service_role;

-- 4.4 自动维护 updated_at 触发器函数
CREATE OR REPLACE FUNCTION crm_private.fn_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_user_profiles_updated_at ON public.user_profiles;
CREATE TRIGGER trg_user_profiles_updated_at
    BEFORE UPDATE ON public.user_profiles
    FOR EACH ROW EXECUTE FUNCTION crm_private.fn_touch_updated_at();

DROP TRIGGER IF EXISTS trg_customer_pools_updated_at ON public.customer_pools;
CREATE TRIGGER trg_customer_pools_updated_at
    BEFORE UPDATE ON public.customer_pools
    FOR EACH ROW EXECUTE FUNCTION crm_private.fn_touch_updated_at();

DROP TRIGGER IF EXISTS trg_customers_updated_at ON public.customers;
CREATE TRIGGER trg_customers_updated_at
    BEFORE UPDATE ON public.customers
    FOR EACH ROW EXECUTE FUNCTION crm_private.fn_touch_updated_at();

DROP TRIGGER IF EXISTS trg_customer_contacts_updated_at ON public.customer_contacts;
CREATE TRIGGER trg_customer_contacts_updated_at
    BEFORE UPDATE ON public.customer_contacts
    FOR EACH ROW EXECUTE FUNCTION crm_private.fn_touch_updated_at();

DROP TRIGGER IF EXISTS trg_saved_filter_views_updated_at ON public.saved_filter_views;
CREATE TRIGGER trg_saved_filter_views_updated_at
    BEFORE UPDATE ON public.saved_filter_views
    FOR EACH ROW EXECUTE FUNCTION crm_private.fn_touch_updated_at();

-- 4.5 规范化企业名与信用代码触发器
CREATE OR REPLACE FUNCTION crm_private.fn_normalize_customer()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF NEW.credit_code IS NOT NULL THEN
        NEW.credit_code := NULLIF(upper(btrim(NEW.credit_code)), '');
    END IF;
    NEW.company_name := btrim(NEW.company_name);
    NEW.normalized_company_name := lower(
        regexp_replace(NEW.company_name, '[\s\(\)（）·\-_\.]+', '', 'g')
    );
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_customers_normalize ON public.customers;
CREATE TRIGGER trg_customers_normalize
    BEFORE INSERT OR UPDATE OF credit_code, company_name ON public.customers
    FOR EACH ROW EXECUTE FUNCTION crm_private.fn_normalize_customer();

-- 4.6 跟进记录写入后自动保活主表（更新首跟/末跟时间，清除预警）
CREATE OR REPLACE FUNCTION crm_private.fn_on_followup_inserted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE public.customers c
    SET first_follow_at   = COALESCE(c.first_follow_at, NEW.created_at),
        last_follow_at    = GREATEST(COALESCE(c.last_follow_at, NEW.created_at), NEW.created_at),
        reclaim_warned_at = NULL,
        updated_at        = now()
    WHERE c.id = NEW.customer_id;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION crm_private.fn_on_followup_inserted() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_followups_after_insert ON public.customer_followups;
CREATE TRIGGER trg_followups_after_insert
    AFTER INSERT ON public.customer_followups
    FOR EACH ROW EXECUTE FUNCTION crm_private.fn_on_followup_inserted();

-- 4.7 守卫触发器：阻断普通角色通过直接 UPDATE 篡改客户归属与保护字段
-- （注意保持 SECURITY INVOKER：直接走 Data API 时 current_user = 'authenticated' 会被拦；
--   通过 SECURITY DEFINER RPC 或 service_role 执行时 current_user 为函数属主/service_role，正常放行）
CREATE OR REPLACE FUNCTION crm_private.fn_guard_customer_protected_cols()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF current_user IN ('authenticated', 'anon')
       AND crm_private.current_user_role() NOT IN ('admin', 'sales_manager') THEN
        IF NEW.pool_id IS DISTINCT FROM OLD.pool_id
           OR NEW.pool_status IS DISTINCT FROM OLD.pool_status
           OR NEW.owner_id IS DISTINCT FROM OLD.owner_id
           OR NEW.claimed_at IS DISTINCT FROM OLD.claimed_at
           OR NEW.reclaim_exempt IS DISTINCT FROM OLD.reclaim_exempt
           OR NEW.reclaim_exempt_reason IS DISTINCT FROM OLD.reclaim_exempt_reason THEN
            RAISE EXCEPTION 'FORBIDDEN: 普通角色禁止直接修改客户归属或保护状态，请通过指定业务接口操作'
                USING ERRCODE = '42501';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_customers_guard_protected_cols ON public.customers;
CREATE TRIGGER trg_customers_guard_protected_cols
    BEFORE UPDATE ON public.customers
    FOR EACH ROW EXECUTE FUNCTION crm_private.fn_guard_customer_protected_cols();

-- -----------------------------------------------------------------------------
-- 5. 开启 RLS 与安全策略（全表覆盖）
-- -----------------------------------------------------------------------------

ALTER TABLE public.user_profiles      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_pools     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_contacts  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_followups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_pool_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saved_filter_views ENABLE ROW LEVEL SECURITY;

-- 显式确保 Data API 角色可访问表结构（实际行权限全部由下方 RLS 控制）
GRANT SELECT, INSERT, UPDATE, DELETE ON
    public.user_profiles,
    public.customer_pools,
    public.customers,
    public.customer_contacts,
    public.customer_followups,
    public.customer_pool_logs,
    public.saved_filter_views
TO authenticated;

-- 5.1 user_profiles RLS
DROP POLICY IF EXISTS user_profiles_select ON public.user_profiles;
CREATE POLICY user_profiles_select ON public.user_profiles
    FOR SELECT TO authenticated
    USING (
        (SELECT auth.uid()) = id
        OR crm_private.current_user_role() IN ('admin', 'sales_manager')
    );

DROP POLICY IF EXISTS user_profiles_update_admin ON public.user_profiles;
CREATE POLICY user_profiles_update_admin ON public.user_profiles
    FOR UPDATE TO authenticated
    USING (crm_private.current_user_role() = 'admin')
    WITH CHECK (crm_private.current_user_role() = 'admin');

-- 5.2 customer_pools RLS
DROP POLICY IF EXISTS customer_pools_select ON public.customer_pools;
CREATE POLICY customer_pools_select ON public.customer_pools
    FOR SELECT TO authenticated
    USING (
        crm_private.current_user_role() IN ('admin', 'sales_manager')
        OR (
            is_active = true
            AND crm_private.current_user_role() = ANY(allowed_roles)
        )
    );

DROP POLICY IF EXISTS customer_pools_insert_admin ON public.customer_pools;
CREATE POLICY customer_pools_insert_admin ON public.customer_pools
    FOR INSERT TO authenticated
    WITH CHECK (crm_private.current_user_role() = 'admin');

DROP POLICY IF EXISTS customer_pools_update_admin ON public.customer_pools;
CREATE POLICY customer_pools_update_admin ON public.customer_pools
    FOR UPDATE TO authenticated
    USING (crm_private.current_user_role() = 'admin')
    WITH CHECK (crm_private.current_user_role() = 'admin');

-- 5.3 customers RLS（仅允许看授权公海、本人客户或管理角色全量；状态流转强制走 RPC）
DROP POLICY IF EXISTS customers_select ON public.customers;
CREATE POLICY customers_select ON public.customers
    FOR SELECT TO authenticated
    USING (
        deleted_at IS NULL
        AND (
            crm_private.current_user_role() IN ('admin', 'sales_manager')
            OR owner_id = (SELECT auth.uid())
            OR (
                crm_private.current_user_role() = 'cs'
                AND pool_status IN ('in_pool', 'claimed', 'protected')
            )
            OR (
                pool_status = 'in_pool'
                AND EXISTS (
                    SELECT 1
                    FROM public.customer_pools p
                    WHERE p.id = customers.pool_id
                      AND p.is_active = true
                      AND crm_private.current_user_role() = ANY(p.allowed_roles)
                )
            )
        )
    );

DROP POLICY IF EXISTS customers_insert ON public.customers;
CREATE POLICY customers_insert ON public.customers
    FOR INSERT TO authenticated
    WITH CHECK (
        crm_private.current_user_role() IN ('admin', 'sales_manager')
        OR (
            crm_private.current_user_role() IN ('sales', 'cs')
            AND pool_status = 'in_pool'
            AND owner_id IS NULL
            AND created_by = (SELECT auth.uid())
        )
    );

DROP POLICY IF EXISTS customers_update ON public.customers;
CREATE POLICY customers_update ON public.customers
    FOR UPDATE TO authenticated
    USING (
        deleted_at IS NULL
        AND (
            crm_private.current_user_role() IN ('admin', 'sales_manager')
            OR (
                crm_private.current_user_role() = 'sales'
                AND owner_id = (SELECT auth.uid())
                AND pool_status IN ('claimed', 'protected')
            )
        )
    )
    WITH CHECK (
        crm_private.current_user_role() IN ('admin', 'sales_manager')
        OR (
            -- 允许普通销售更新本人 claimed/protected 客户的基础资料；
            -- 核心归属/保护列由 trg_customers_guard_protected_cols 守卫触发器强制锁死
            crm_private.current_user_role() = 'sales'
            AND owner_id = (SELECT auth.uid())
            AND pool_status IN ('claimed', 'protected')
        )
    );

-- 5.4 customer_contacts RLS（关键防泄露：普通销售仅可直查本人客户明文联系人）
DROP POLICY IF EXISTS customer_contacts_select ON public.customer_contacts;
CREATE POLICY customer_contacts_select ON public.customer_contacts
    FOR SELECT TO authenticated
    USING (
        crm_private.current_user_role() IN ('admin', 'sales_manager', 'cs')
        OR EXISTS (
            SELECT 1
            FROM public.customers c
            WHERE c.id = customer_contacts.customer_id
              AND c.deleted_at IS NULL
              AND c.owner_id = (SELECT auth.uid())
        )
    );

DROP POLICY IF EXISTS customer_contacts_insert ON public.customer_contacts;
CREATE POLICY customer_contacts_insert ON public.customer_contacts
    FOR INSERT TO authenticated
    WITH CHECK (
        crm_private.current_user_role() IN ('admin', 'sales_manager')
        OR EXISTS (
            SELECT 1
            FROM public.customers c
            WHERE c.id = customer_contacts.customer_id
              AND c.deleted_at IS NULL
              AND (
                  c.owner_id = (SELECT auth.uid())
                  OR (c.pool_status = 'in_pool' AND c.created_by = (SELECT auth.uid()))
              )
        )
    );

DROP POLICY IF EXISTS customer_contacts_update ON public.customer_contacts;
CREATE POLICY customer_contacts_update ON public.customer_contacts
    FOR UPDATE TO authenticated
    USING (
        crm_private.current_user_role() IN ('admin', 'sales_manager')
        OR EXISTS (
            SELECT 1
            FROM public.customers c
            WHERE c.id = customer_contacts.customer_id
              AND c.deleted_at IS NULL
              AND c.owner_id = (SELECT auth.uid())
        )
    )
    WITH CHECK (
        crm_private.current_user_role() IN ('admin', 'sales_manager')
        OR EXISTS (
            SELECT 1
            FROM public.customers c
            WHERE c.id = customer_contacts.customer_id
              AND c.deleted_at IS NULL
              AND c.owner_id = (SELECT auth.uid())
        )
    );

DROP POLICY IF EXISTS customer_contacts_delete ON public.customer_contacts;
CREATE POLICY customer_contacts_delete ON public.customer_contacts
    FOR DELETE TO authenticated
    USING (
        crm_private.current_user_role() IN ('admin', 'sales_manager')
        OR EXISTS (
            SELECT 1
            FROM public.customers c
            WHERE c.id = customer_contacts.customer_id
              AND c.deleted_at IS NULL
              AND c.owner_id = (SELECT auth.uid())
        )
    );

-- 5.5 customer_followups RLS
DROP POLICY IF EXISTS customer_followups_select ON public.customer_followups;
CREATE POLICY customer_followups_select ON public.customer_followups
    FOR SELECT TO authenticated
    USING (
        crm_private.current_user_role() IN ('admin', 'sales_manager')
        OR EXISTS (
            SELECT 1
            FROM public.customers c
            WHERE c.id = customer_followups.customer_id
              AND c.deleted_at IS NULL
              AND (
                  c.owner_id = (SELECT auth.uid())
                  OR (c.pool_status = 'in_pool' AND customer_followups.is_public_summary = true)
              )
        )
    );

DROP POLICY IF EXISTS customer_followups_insert ON public.customer_followups;
CREATE POLICY customer_followups_insert ON public.customer_followups
    FOR INSERT TO authenticated
    WITH CHECK (
        author_id = (SELECT auth.uid())
        AND (
            crm_private.current_user_role() IN ('admin', 'sales_manager')
            OR EXISTS (
                SELECT 1
                FROM public.customers c
                WHERE c.id = customer_followups.customer_id
                  AND c.deleted_at IS NULL
                  AND c.owner_id = (SELECT auth.uid())
            )
        )
    );

-- 5.6 customer_pool_logs RLS（只读审计，写入统一经由 RPC / service_role）
DROP POLICY IF EXISTS customer_pool_logs_select ON public.customer_pool_logs;
CREATE POLICY customer_pool_logs_select ON public.customer_pool_logs
    FOR SELECT TO authenticated
    USING (
        crm_private.current_user_role() IN ('admin', 'sales_manager')
        OR operator_id = (SELECT auth.uid())
        OR from_owner_id = (SELECT auth.uid())
        OR to_owner_id = (SELECT auth.uid())
    );

-- 5.7 saved_filter_views RLS
DROP POLICY IF EXISTS saved_filter_views_select ON public.saved_filter_views;
CREATE POLICY saved_filter_views_select ON public.saved_filter_views
    FOR SELECT TO authenticated
    USING (
        owner_id = (SELECT auth.uid())
        OR is_shared = true
        OR crm_private.current_user_role() IN ('admin', 'sales_manager')
    );

DROP POLICY IF EXISTS saved_filter_views_insert ON public.saved_filter_views;
CREATE POLICY saved_filter_views_insert ON public.saved_filter_views
    FOR INSERT TO authenticated
    WITH CHECK (owner_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS saved_filter_views_update ON public.saved_filter_views;
CREATE POLICY saved_filter_views_update ON public.saved_filter_views
    FOR UPDATE TO authenticated
    USING (owner_id = (SELECT auth.uid()) OR crm_private.current_user_role() = 'admin')
    WITH CHECK (owner_id = (SELECT auth.uid()) OR crm_private.current_user_role() = 'admin');

DROP POLICY IF EXISTS saved_filter_views_delete ON public.saved_filter_views;
CREATE POLICY saved_filter_views_delete ON public.saved_filter_views
    FOR DELETE TO authenticated
    USING (owner_id = (SELECT auth.uid()) OR crm_private.current_user_role() = 'admin');

-- -----------------------------------------------------------------------------
-- 6. 核心原子 RPC（并发防撞单 / 服务端动态脱敏 / 释放 / 调配 / 自动回收）
-- -----------------------------------------------------------------------------

-- 6.1 公共客户池多维筛选查询（含服务端动态脱敏与查重开关）
CREATE OR REPLACE FUNCTION public.list_pool_customers(
    p_pool_id           uuid        DEFAULT NULL,
    p_keyword           text        DEFAULT NULL,
    p_province          text        DEFAULT NULL,
    p_city              text        DEFAULT NULL,
    p_district          text        DEFAULT NULL,
    p_entity_type       text        DEFAULT NULL,
    p_intended_products text[]      DEFAULT NULL,
    p_tier              text        DEFAULT NULL,
    p_tags              text[]      DEFAULT NULL,
    p_lead_source       text        DEFAULT NULL,
    p_import_batch_id   uuid        DEFAULT NULL,
    p_has_phone         boolean     DEFAULT NULL,
    p_include_claimed   boolean     DEFAULT false,
    p_created_from      timestamptz DEFAULT NULL,
    p_created_to        timestamptz DEFAULT NULL,
    p_page              integer     DEFAULT 1,
    p_page_size         integer     DEFAULT 20
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid       uuid := (SELECT auth.uid());
    v_role      text;
    v_page      integer := GREATEST(COALESCE(p_page, 1), 1);
    v_page_size integer := LEAST(GREATEST(COALESCE(p_page_size, 20), 1), 100);
    v_offset    integer := (v_page - 1) * v_page_size;
    v_kw        text := NULLIF(btrim(p_keyword), '');
    v_total     bigint;
    v_items     jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'UNAUTHENTICATED: 请先登录' USING ERRCODE = '28000';
    END IF;

    v_role := crm_private.current_user_role();
    IF v_role IS NULL OR v_role = 'finance' THEN
        RAISE EXCEPTION 'FORBIDDEN: 当前账号无权访问公共客户池' USING ERRCODE = '42501';
    END IF;

    WITH filtered AS (
        SELECT
            c.id,
            c.tenant_id,
            c.pool_id,
            p.name AS pool_name,
            c.pool_status,
            c.owner_id,
            owner_up.full_name AS owner_name,
            c.credit_code,
            c.company_name,
            c.entity_type,
            c.taxpayer_type,
            c.intended_products,
            c.tier,
            c.stage,
            c.ai_tags,
            c.custom_tags,
            c.ai_reason,
            c.province,
            c.city,
            c.district,
            c.lead_source,
            c.import_batch_id,
            c.reclaim_count,
            c.created_at,
            c.updated_at,
            pc.name AS primary_contact_name,
            pc.role_title AS primary_contact_role,
            CASE
                WHEN pc.phone IS NULL OR btrim(pc.phone) = '' THEN NULL
                WHEN v_role IN ('admin', 'sales_manager')
                     OR c.owner_id = v_uid
                     OR p.mask_phone_in_pool = false
                THEN pc.phone
                ELSE public.mask_phone(pc.phone)
            END AS primary_contact_phone,
            (pc.phone IS NOT NULL AND btrim(pc.phone) <> '') AS has_phone,
            cd.cooldown_until,
            (cd.cooldown_until IS NOT NULL AND cd.cooldown_until > now()) AS in_cooldown,
            CASE
                WHEN c.pool_status = 'in_pool'
                     AND (cd.cooldown_until IS NULL OR cd.cooldown_until <= now())
                     AND v_role = ANY(p.allowed_roles)
                     AND v_role IN ('admin', 'sales_manager', 'sales')
                THEN true
                ELSE false
            END AS can_claim
        FROM public.customers c
        JOIN public.customer_pools p ON p.id = c.pool_id
        LEFT JOIN public.user_profiles owner_up ON owner_up.id = c.owner_id
        LEFT JOIN LATERAL (
            SELECT ct.name, ct.role_title, ct.phone
            FROM public.customer_contacts ct
            WHERE ct.customer_id = c.id
            ORDER BY ct.is_primary DESC, ct.created_at ASC
            LIMIT 1
        ) pc ON true
        LEFT JOIN LATERAL (
            SELECT l.cooldown_until
            FROM public.customer_pool_logs l
            WHERE l.customer_id = c.id
              AND l.from_owner_id = v_uid
              AND l.cooldown_until IS NOT NULL
            ORDER BY l.cooldown_until DESC
            LIMIT 1
        ) cd ON true
        WHERE c.deleted_at IS NULL
          AND (p_pool_id IS NULL OR c.pool_id = p_pool_id)
          AND (
              v_role IN ('admin', 'sales_manager')
              OR (p.is_active = true AND v_role = ANY(p.allowed_roles))
              OR v_role = 'cs'
          )
          AND (
              (p_include_claimed = false AND c.pool_status = 'in_pool')
              OR (p_include_claimed = true AND c.pool_status IN ('in_pool', 'claimed', 'protected'))
          )
          AND (p_province IS NULL OR p_province = '' OR c.province = p_province)
          AND (p_city IS NULL OR p_city = '' OR c.city = p_city)
          AND (p_district IS NULL OR p_district = '' OR c.district = p_district)
          AND (p_entity_type IS NULL OR p_entity_type = '' OR c.entity_type = p_entity_type)
          AND (p_tier IS NULL OR p_tier = '' OR c.tier = p_tier)
          AND (p_lead_source IS NULL OR p_lead_source = '' OR c.lead_source = p_lead_source)
          AND (p_import_batch_id IS NULL OR c.import_batch_id = p_import_batch_id)
          AND (
              p_intended_products IS NULL
              OR array_length(p_intended_products, 1) IS NULL
              OR c.intended_products && p_intended_products
          )
          AND (
              p_tags IS NULL
              OR array_length(p_tags, 1) IS NULL
              OR (c.ai_tags || c.custom_tags) && p_tags
          )
          AND (
              p_has_phone IS NULL
              OR (p_has_phone = true AND pc.phone IS NOT NULL AND btrim(pc.phone) <> '')
              OR (p_has_phone = false AND (pc.phone IS NULL OR btrim(pc.phone) = ''))
          )
          AND (p_created_from IS NULL OR c.created_at >= p_created_from)
          AND (p_created_to IS NULL OR c.created_at <= p_created_to)
          AND (
              v_kw IS NULL
              OR c.company_name ILIKE '%' || v_kw || '%'
              OR COALESCE(c.credit_code, '') ILIKE '%' || v_kw || '%'
              OR COALESCE(pc.name, '') ILIKE '%' || v_kw || '%'
          )
    ),
    paged AS (
        SELECT *
        FROM filtered
        ORDER BY
            CASE WHEN pool_status = 'in_pool' THEN 0 ELSE 1 END,
            created_at DESC
        LIMIT v_page_size
        OFFSET v_offset
    )
    SELECT
        (SELECT count(*) FROM filtered),
        COALESCE((SELECT jsonb_agg(to_jsonb(paged)) FROM paged), '[]'::jsonb)
    INTO v_total, v_items;

    RETURN jsonb_build_object(
        'total', COALESCE(v_total, 0),
        'page', v_page,
        'page_size', v_page_size,
        'items', v_items
    );
END;
$$;

REVOKE ALL ON FUNCTION public.list_pool_customers(
    uuid, text, text, text, text, text, text[], text, text[], text, uuid, boolean, boolean, timestamptz, timestamptz, integer, integer
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_pool_customers(
    uuid, text, text, text, text, text, text[], text, text[], text, uuid, boolean, boolean, timestamptz, timestamptz, integer, integer
) TO authenticated;

-- 6.2 单条/批量并发防撞单认领 RPC（部分成功语义）
CREATE OR REPLACE FUNCTION public.claim_customers_from_pool(p_customer_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid            uuid := (SELECT auth.uid());
    v_role           text;
    v_dedup_ids      uuid[];
    v_id             uuid;
    v_cust           public.customers%ROWTYPE;
    v_pool           public.customer_pools%ROWTYPE;
    v_current_hold   integer;
    v_today_claimed  integer;
    v_cooldown_until timestamptz;
    v_day_start      timestamptz := (date_trunc('day', now() AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai');
    v_succeeded      jsonb := '[]'::jsonb;
    v_failed         jsonb := '[]'::jsonb;
    v_hold_cache     jsonb := '{}'::jsonb;
    v_daily_cache    jsonb := '{}'::jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'UNAUTHENTICATED: 请先登录' USING ERRCODE = '28000';
    END IF;

    v_role := crm_private.current_user_role();
    IF v_role IS NULL OR v_role NOT IN ('admin', 'sales_manager', 'sales') THEN
        RAISE EXCEPTION 'FORBIDDEN: 当前角色无权认领客户' USING ERRCODE = '42501';
    END IF;

    SELECT array_agg(DISTINCT x ORDER BY x)
    INTO v_dedup_ids
    FROM unnest(COALESCE(p_customer_ids, ARRAY[]::uuid[])) AS x
    WHERE x IS NOT NULL;

    IF v_dedup_ids IS NULL OR array_length(v_dedup_ids, 1) IS NULL THEN
        RETURN jsonb_build_object(
            'summary', jsonb_build_object('requested', 0, 'succeeded', 0, 'failed', 0),
            'succeeded', '[]'::jsonb,
            'failed', '[]'::jsonb
        );
    END IF;

    FOREACH v_id IN ARRAY v_dedup_ids LOOP
        -- 1) 尝试加行锁（SKIP LOCKED 防毫秒级并发撞单）
        SELECT *
        INTO v_cust
        FROM public.customers c
        WHERE c.id = v_id
          AND c.deleted_at IS NULL
        FOR UPDATE SKIP LOCKED;

        IF NOT FOUND THEN
            -- 区分“不存在”与“被其他事务锁定中”
            IF EXISTS (SELECT 1 FROM public.customers c WHERE c.id = v_id AND c.deleted_at IS NULL) THEN
                v_failed := v_failed || jsonb_build_array(jsonb_build_object(
                    'customer_id', v_id,
                    'code', 'CONCURRENT_LOCKED',
                    'message', '其他同事正在认领该客户，请稍后刷新查看'
                ));
            ELSE
                v_failed := v_failed || jsonb_build_array(jsonb_build_object(
                    'customer_id', v_id,
                    'code', 'NOT_FOUND',
                    'message', '客户不存在或已被删除'
                ));
            END IF;
            CONTINUE;
        END IF;

        -- 2) 状态校验
        IF v_cust.pool_status <> 'in_pool' THEN
            v_failed := v_failed || jsonb_build_array(jsonb_build_object(
                'customer_id', v_id,
                'company_name', v_cust.company_name,
                'code', 'ALREADY_CLAIMED',
                'message', '该客户已被其他同事认领或处于保护/无效状态'
            ));
            CONTINUE;
        END IF;

        -- 3) 分池与角色权限校验
        SELECT * INTO v_pool FROM public.customer_pools p WHERE p.id = v_cust.pool_id;
        IF NOT FOUND OR v_pool.is_active = false OR NOT (v_role = ANY(v_pool.allowed_roles)) THEN
            v_failed := v_failed || jsonb_build_array(jsonb_build_object(
                'customer_id', v_id,
                'company_name', v_cust.company_name,
                'code', 'POOL_FORBIDDEN',
                'message', '当前分池未启用或无认领权限'
            ));
            CONTINUE;
        END IF;

        -- 4) 冷却期校验
        SELECT l.cooldown_until
        INTO v_cooldown_until
        FROM public.customer_pool_logs l
        WHERE l.customer_id = v_id
          AND l.from_owner_id = v_uid
          AND l.cooldown_until > now()
        ORDER BY l.cooldown_until DESC
        LIMIT 1;

        IF v_cooldown_until IS NOT NULL THEN
            v_failed := v_failed || jsonb_build_array(jsonb_build_object(
                'customer_id', v_id,
                'company_name', v_cust.company_name,
                'code', 'COOLDOWN_ACTIVE',
                'message', '释放或回收冷却期内，暂不可重复认领',
                'cooldown_until', v_cooldown_until
            ));
            CONTINUE;
        END IF;

        -- 5) 持有上限校验（按分池统计，仅 counted claimed，protected 不占额）
        IF v_hold_cache ? v_cust.pool_id::text THEN
            v_current_hold := (v_hold_cache ->> v_cust.pool_id::text)::integer;
        ELSE
            SELECT count(*)::integer
            INTO v_current_hold
            FROM public.customers c
            WHERE c.pool_id = v_cust.pool_id
              AND c.owner_id = v_uid
              AND c.pool_status = 'claimed'
              AND c.deleted_at IS NULL;
        END IF;

        IF v_pool.max_hold_count > 0 AND v_current_hold >= v_pool.max_hold_count THEN
            v_failed := v_failed || jsonb_build_array(jsonb_build_object(
                'customer_id', v_id,
                'company_name', v_cust.company_name,
                'code', 'HOLD_LIMIT_EXCEEDED',
                'message', format('已达该分池持有上限（%s家），请先跟进成交或释放部分客户', v_pool.max_hold_count)
            ));
            CONTINUE;
        END IF;

        -- 6) 每日认领上限校验（按 Asia/Shanghai 自然日）
        IF v_daily_cache ? v_cust.pool_id::text THEN
            v_today_claimed := (v_daily_cache ->> v_cust.pool_id::text)::integer;
        ELSE
            SELECT count(*)::integer
            INTO v_today_claimed
            FROM public.customer_pool_logs l
            WHERE l.pool_id = v_cust.pool_id
              AND l.to_owner_id = v_uid
              AND l.action = 'claim'
              AND l.created_at >= v_day_start;
        END IF;

        IF v_pool.daily_claim_limit > 0 AND v_today_claimed >= v_pool.daily_claim_limit THEN
            v_failed := v_failed || jsonb_build_array(jsonb_build_object(
                'customer_id', v_id,
                'company_name', v_cust.company_name,
                'code', 'DAILY_LIMIT_EXCEEDED',
                'message', format('已达今日认领上限（%s家/天）', v_pool.daily_claim_limit)
            ));
            CONTINUE;
        END IF;

        -- 7) 执行认领更新与写审计日志
        UPDATE public.customers
        SET pool_status       = 'claimed',
            owner_id          = v_uid,
            claimed_at        = now(),
            first_follow_at   = NULL,
            reclaim_warned_at = NULL,
            updated_at        = now()
        WHERE id = v_id;

        INSERT INTO public.customer_pool_logs (
            customer_id, pool_id, action, operator_id, from_owner_id, to_owner_id, reason
        ) VALUES (
            v_id, v_cust.pool_id, 'claim', v_uid, NULL, v_uid, '从公共客户池认领'
        );

        -- 更新循环内配额缓存，确保同批次精准卡控
        v_hold_cache := jsonb_set(v_hold_cache, ARRAY[v_cust.pool_id::text], to_jsonb(v_current_hold + 1));
        v_daily_cache := jsonb_set(v_daily_cache, ARRAY[v_cust.pool_id::text], to_jsonb(v_today_claimed + 1));

        v_succeeded := v_succeeded || jsonb_build_array(jsonb_build_object(
            'customer_id', v_id,
            'company_name', v_cust.company_name
        ));
    END LOOP;

    RETURN jsonb_build_object(
        'summary', jsonb_build_object(
            'requested', array_length(v_dedup_ids, 1),
            'succeeded', jsonb_array_length(v_succeeded),
            'failed', jsonb_array_length(v_failed)
        ),
        'succeeded', v_succeeded,
        'failed', v_failed
    );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_customers_from_pool(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_customers_from_pool(uuid[]) TO authenticated;

-- 6.3 销售主动释放客户回公海 RPC
CREATE OR REPLACE FUNCTION public.release_customers_to_pool(
    p_customer_ids uuid[],
    p_reason       text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid            uuid := (SELECT auth.uid());
    v_role           text;
    v_reason         text := NULLIF(btrim(p_reason), '');
    v_dedup_ids      uuid[];
    v_id             uuid;
    v_cust           public.customers%ROWTYPE;
    v_pool           public.customer_pools%ROWTYPE;
    v_cooldown_until timestamptz;
    v_succeeded      jsonb := '[]'::jsonb;
    v_failed         jsonb := '[]'::jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'UNAUTHENTICATED: 请先登录' USING ERRCODE = '28000';
    END IF;

    v_role := crm_private.current_user_role();
    IF v_role IS NULL OR v_role NOT IN ('admin', 'sales_manager', 'sales') THEN
        RAISE EXCEPTION 'FORBIDDEN: 当前角色无权释放客户' USING ERRCODE = '42501';
    END IF;

    IF v_reason IS NULL THEN
        RAISE EXCEPTION 'VALIDATION_ERROR: 释放客户回公海必须填写原因' USING ERRCODE = '22023';
    END IF;

    SELECT array_agg(DISTINCT x ORDER BY x)
    INTO v_dedup_ids
    FROM unnest(COALESCE(p_customer_ids, ARRAY[]::uuid[])) AS x
    WHERE x IS NOT NULL;

    IF v_dedup_ids IS NULL OR array_length(v_dedup_ids, 1) IS NULL THEN
        RETURN jsonb_build_object(
            'summary', jsonb_build_object('requested', 0, 'succeeded', 0, 'failed', 0),
            'succeeded', '[]'::jsonb,
            'failed', '[]'::jsonb
        );
    END IF;

    FOREACH v_id IN ARRAY v_dedup_ids LOOP
        SELECT *
        INTO v_cust
        FROM public.customers c
        WHERE c.id = v_id
          AND c.deleted_at IS NULL
        FOR UPDATE;

        IF NOT FOUND THEN
            v_failed := v_failed || jsonb_build_array(jsonb_build_object(
                'customer_id', v_id, 'code', 'NOT_FOUND', 'message', '客户不存在'
            ));
            CONTINUE;
        END IF;

        IF v_cust.pool_status <> 'claimed' THEN
            v_failed := v_failed || jsonb_build_array(jsonb_build_object(
                'customer_id', v_id, 'code', 'INVALID_STATUS', 'message', '仅跟进中的私海客户允许主动释放'
            ));
            CONTINUE;
        END IF;

        IF v_role = 'sales' AND v_cust.owner_id <> v_uid THEN
            v_failed := v_failed || jsonb_build_array(jsonb_build_object(
                'customer_id', v_id, 'code', 'NOT_OWNER', 'message', '仅允许释放本人名下客户'
            ));
            CONTINUE;
        END IF;

        SELECT * INTO v_pool FROM public.customer_pools p WHERE p.id = v_cust.pool_id;
        v_cooldown_until := CASE
            WHEN COALESCE(v_pool.cooldown_days, 0) > 0
            THEN now() + make_interval(days => v_pool.cooldown_days)
            ELSE NULL
        END;

        UPDATE public.customers
        SET pool_status       = 'in_pool',
            owner_id          = NULL,
            claimed_at        = NULL,
            first_follow_at   = NULL,
            reclaim_warned_at = NULL,
            updated_at        = now()
        WHERE id = v_id;

        INSERT INTO public.customer_pool_logs (
            customer_id, pool_id, action, operator_id, from_owner_id, to_owner_id, reason, cooldown_until
        ) VALUES (
            v_id, v_cust.pool_id, 'release', v_uid, v_cust.owner_id, NULL, v_reason, v_cooldown_until
        );

        v_succeeded := v_succeeded || jsonb_build_array(jsonb_build_object(
            'customer_id', v_id,
            'company_name', v_cust.company_name,
            'cooldown_until', v_cooldown_until
        ));
    END LOOP;

    RETURN jsonb_build_object(
        'summary', jsonb_build_object(
            'requested', array_length(v_dedup_ids, 1),
            'succeeded', jsonb_array_length(v_succeeded),
            'failed', jsonb_array_length(v_failed)
        ),
        'succeeded', v_succeeded,
        'failed', v_failed
    );
END;
$$;

REVOKE ALL ON FUNCTION public.release_customers_to_pool(uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.release_customers_to_pool(uuid[], text) TO authenticated;

-- 6.4 管理员/主管 指派调配 / 强制回收 / 离职交接 RPC（绕过冷却期）
CREATE OR REPLACE FUNCTION public.admin_dispatch_customers(
    p_customer_ids    uuid[],
    p_target_owner_id uuid DEFAULT NULL,
    p_reason          text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid            uuid := (SELECT auth.uid());
    v_role           text;
    v_reason         text := COALESCE(NULLIF(btrim(p_reason), ''), CASE WHEN p_target_owner_id IS NULL THEN '管理员强制回收' ELSE '管理员指派调配' END);
    v_dedup_ids      uuid[];
    v_id             uuid;
    v_cust           public.customers%ROWTYPE;
    v_pool           public.customer_pools%ROWTYPE;
    v_cooldown_until timestamptz;
    v_succeeded      jsonb := '[]'::jsonb;
    v_failed         jsonb := '[]'::jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'UNAUTHENTICATED: 请先登录' USING ERRCODE = '28000';
    END IF;

    v_role := crm_private.current_user_role();
    IF v_role IS NULL OR v_role NOT IN ('admin', 'sales_manager') THEN
        RAISE EXCEPTION 'FORBIDDEN: 仅管理员或销售主管可执行指派与强制回收' USING ERRCODE = '42501';
    END IF;

    IF p_target_owner_id IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.user_profiles up
            WHERE up.id = p_target_owner_id AND up.is_active = true
        ) THEN
            RAISE EXCEPTION 'INVALID_TARGET_OWNER: 目标负责人不存在或已停用' USING ERRCODE = '22023';
        END IF;
    END IF;

    SELECT array_agg(DISTINCT x ORDER BY x)
    INTO v_dedup_ids
    FROM unnest(COALESCE(p_customer_ids, ARRAY[]::uuid[])) AS x
    WHERE x IS NOT NULL;

    IF v_dedup_ids IS NULL OR array_length(v_dedup_ids, 1) IS NULL THEN
        RETURN jsonb_build_object(
            'summary', jsonb_build_object('requested', 0, 'succeeded', 0, 'failed', 0),
            'succeeded', '[]'::jsonb,
            'failed', '[]'::jsonb
        );
    END IF;

    FOREACH v_id IN ARRAY v_dedup_ids LOOP
        SELECT *
        INTO v_cust
        FROM public.customers c
        WHERE c.id = v_id
          AND c.deleted_at IS NULL
        FOR UPDATE;

        IF NOT FOUND THEN
            v_failed := v_failed || jsonb_build_array(jsonb_build_object(
                'customer_id', v_id, 'code', 'NOT_FOUND', 'message', '客户不存在'
            ));
            CONTINUE;
        END IF;

        IF p_target_owner_id IS NULL THEN
            -- 强制回收进公海
            IF v_cust.pool_status = 'in_pool' THEN
                v_failed := v_failed || jsonb_build_array(jsonb_build_object(
                    'customer_id', v_id, 'code', 'ALREADY_IN_POOL', 'message', '客户已在公共客户池中'
                ));
                CONTINUE;
            END IF;

            SELECT * INTO v_pool FROM public.customer_pools p WHERE p.id = v_cust.pool_id;
            v_cooldown_until := CASE
                WHEN v_cust.owner_id IS NOT NULL AND COALESCE(v_pool.cooldown_days, 0) > 0
                THEN now() + make_interval(days => v_pool.cooldown_days)
                ELSE NULL
            END;

            UPDATE public.customers
            SET pool_status           = 'in_pool',
                owner_id              = NULL,
                claimed_at            = NULL,
                first_follow_at       = NULL,
                reclaim_exempt        = false,
                reclaim_exempt_reason = NULL,
                reclaim_warned_at     = NULL,
                updated_at            = now()
            WHERE id = v_id;

            INSERT INTO public.customer_pool_logs (
                customer_id, pool_id, action, operator_id, from_owner_id, to_owner_id, reason, cooldown_until
            ) VALUES (
                v_id, v_cust.pool_id, 'admin_reclaim', v_uid, v_cust.owner_id, NULL, v_reason, v_cooldown_until
            );
        ELSE
            -- 指派或调配给目标负责人（绕过冷却期与持有上限）
            UPDATE public.customers
            SET pool_status       = CASE WHEN pool_status = 'protected' THEN 'protected' ELSE 'claimed' END,
                owner_id          = p_target_owner_id,
                claimed_at        = now(),
                first_follow_at   = NULL,
                reclaim_warned_at = NULL,
                updated_at        = now()
            WHERE id = v_id;

            INSERT INTO public.customer_pool_logs (
                customer_id, pool_id, action, operator_id, from_owner_id, to_owner_id, reason
            ) VALUES (
                v_id, v_cust.pool_id, 'admin_assign', v_uid, v_cust.owner_id, p_target_owner_id, v_reason
            );
        END IF;

        v_succeeded := v_succeeded || jsonb_build_array(jsonb_build_object(
            'customer_id', v_id,
            'company_name', v_cust.company_name
        ));
    END LOOP;

    RETURN jsonb_build_object(
        'summary', jsonb_build_object(
            'requested', array_length(v_dedup_ids, 1),
            'succeeded', jsonb_array_length(v_succeeded),
            'failed', jsonb_array_length(v_failed)
        ),
        'succeeded', v_succeeded,
        'failed', v_failed
    );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_dispatch_customers(uuid[], uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_dispatch_customers(uuid[], uuid, text) TO authenticated;

-- 6.5 自动回收与预警定时任务（仅 service_role / postgres 可调用，幂等）
CREATE OR REPLACE FUNCTION crm_private.run_pool_auto_reclaim()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_reclaimed_first    integer := 0;
    v_reclaimed_inactive integer := 0;
    v_warned             integer := 0;
    v_row                record;
    v_cooldown_until     timestamptz;
BEGIN
    -- A) 未首跟超时回收
    FOR v_row IN
        SELECT c.id, c.pool_id, c.owner_id, p.cooldown_days, p.first_follow_days
        FROM public.customers c
        JOIN public.customer_pools p ON p.id = c.pool_id
        WHERE c.deleted_at IS NULL
          AND c.pool_status = 'claimed'
          AND c.reclaim_exempt = false
          AND p.first_follow_days > 0
          AND c.first_follow_at IS NULL
          AND c.claimed_at IS NOT NULL
          AND c.claimed_at <= now() - make_interval(days => p.first_follow_days)
        FOR UPDATE OF c SKIP LOCKED
    LOOP
        v_cooldown_until := CASE
            WHEN v_row.cooldown_days > 0 THEN now() + make_interval(days => v_row.cooldown_days)
            ELSE NULL
        END;

        UPDATE public.customers
        SET pool_status       = 'in_pool',
            owner_id          = NULL,
            claimed_at        = NULL,
            first_follow_at   = NULL,
            reclaim_warned_at = NULL,
            reclaim_count     = reclaim_count + 1,
            updated_at        = now()
        WHERE id = v_row.id;

        INSERT INTO public.customer_pool_logs (
            customer_id, pool_id, action, operator_id, from_owner_id, to_owner_id, reason, cooldown_until
        ) VALUES (
            v_row.id,
            v_row.pool_id,
            'auto_reclaim_no_first_follow',
            NULL,
            v_row.owner_id,
            NULL,
            format('认领后超过 %s 天未完成首次跟进，系统自动回收', v_row.first_follow_days),
            v_cooldown_until
        );

        v_reclaimed_first := v_reclaimed_first + 1;
    END LOOP;

    -- B) 日常无跟进超时回收
    FOR v_row IN
        SELECT c.id, c.pool_id, c.owner_id, p.cooldown_days, p.inactive_reclaim_days
        FROM public.customers c
        JOIN public.customer_pools p ON p.id = c.pool_id
        WHERE c.deleted_at IS NULL
          AND c.pool_status = 'claimed'
          AND c.reclaim_exempt = false
          AND p.inactive_reclaim_days > 0
          AND c.first_follow_at IS NOT NULL
          AND COALESCE(c.last_follow_at, c.claimed_at) <= now() - make_interval(days => p.inactive_reclaim_days)
        FOR UPDATE OF c SKIP LOCKED
    LOOP
        v_cooldown_until := CASE
            WHEN v_row.cooldown_days > 0 THEN now() + make_interval(days => v_row.cooldown_days)
            ELSE NULL
        END;

        UPDATE public.customers
        SET pool_status       = 'in_pool',
            owner_id          = NULL,
            claimed_at        = NULL,
            first_follow_at   = NULL,
            reclaim_warned_at = NULL,
            reclaim_count     = reclaim_count + 1,
            updated_at        = now()
        WHERE id = v_row.id;

        INSERT INTO public.customer_pool_logs (
            customer_id, pool_id, action, operator_id, from_owner_id, to_owner_id, reason, cooldown_until
        ) VALUES (
            v_row.id,
            v_row.pool_id,
            'auto_reclaim_inactive',
            NULL,
            v_row.owner_id,
            NULL,
            format('连续超过 %s 天无新跟进记录，系统自动回收', v_row.inactive_reclaim_days),
            v_cooldown_until
        );

        v_reclaimed_inactive := v_reclaimed_inactive + 1;
    END LOOP;

    -- C) 回收前预警标记（幂等：仅对 reclaim_warned_at IS NULL 的客户打标）
    UPDATE public.customers c
    SET reclaim_warned_at = now(),
        updated_at        = now()
    FROM public.customer_pools p
    WHERE c.pool_id = p.id
      AND c.deleted_at IS NULL
      AND c.pool_status = 'claimed'
      AND c.reclaim_exempt = false
      AND c.reclaim_warned_at IS NULL
      AND p.warn_before_days > 0
      AND (
          (
              p.first_follow_days > 0
              AND c.first_follow_at IS NULL
              AND c.claimed_at IS NOT NULL
              AND c.claimed_at <= now() - make_interval(days => GREATEST(p.first_follow_days - p.warn_before_days, 0))
          )
          OR (
              p.inactive_reclaim_days > 0
              AND c.first_follow_at IS NOT NULL
              AND COALESCE(c.last_follow_at, c.claimed_at) <= now() - make_interval(days => GREATEST(p.inactive_reclaim_days - p.warn_before_days, 0))
          )
      );
    GET DIAGNOSTICS v_warned = ROW_COUNT;

    RETURN jsonb_build_object(
        'executed_at', now(),
        'reclaimed_no_first_follow', v_reclaimed_first,
        'reclaimed_inactive', v_reclaimed_inactive,
        'warned', v_warned
    );
END;
$$;

REVOKE ALL ON FUNCTION crm_private.run_pool_auto_reclaim() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION crm_private.run_pool_auto_reclaim() TO service_role;

-- 6.6 单客户精准预览 RPC（解决公海超过 100 家时预览 404 问题）
CREATE OR REPLACE FUNCTION public.get_pool_customer_preview(p_customer_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid  uuid := (SELECT auth.uid());
    v_role text;
    v_res  jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'UNAUTHENTICATED: 请先登录' USING ERRCODE = '28000';
    END IF;
    v_role := crm_private.current_user_role();
    IF v_role IS NULL OR v_role = 'finance' THEN
        RAISE EXCEPTION 'FORBIDDEN: 当前账号无权查看客户池预览' USING ERRCODE = '42501';
    END IF;

    SELECT jsonb_build_object(
        'id', c.id,
        'tenant_id', c.tenant_id,
        'pool_id', c.pool_id,
        'pool_name', p.name,
        'pool_status', c.pool_status,
        'owner_id', c.owner_id,
        'owner_name', owner_up.full_name,
        'credit_code', c.credit_code,
        'company_name', c.company_name,
        'entity_type', c.entity_type,
        'taxpayer_type', c.taxpayer_type,
        'intended_products', c.intended_products,
        'tier', c.tier,
        'stage', c.stage,
        'ai_tags', c.ai_tags,
        'custom_tags', c.custom_tags,
        'ai_reason', c.ai_reason,
        'province', c.province,
        'city', c.city,
        'district', c.district,
        'lead_source', c.lead_source,
        'import_batch_id', c.import_batch_id,
        'reclaim_count', c.reclaim_count,
        'created_at', c.created_at,
        'updated_at', c.updated_at,
        'primary_contact_name', pc.name,
        'primary_contact_role', pc.role_title,
        'primary_contact_phone', CASE
            WHEN pc.phone IS NULL OR btrim(pc.phone) = '' THEN NULL
            WHEN v_role IN ('admin', 'sales_manager') OR c.owner_id = v_uid OR p.mask_phone_in_pool = false THEN pc.phone
            ELSE public.mask_phone(pc.phone)
        END,
        'has_phone', (pc.phone IS NOT NULL AND btrim(pc.phone) <> ''),
        'cooldown_until', cd.cooldown_until,
        'in_cooldown', (cd.cooldown_until IS NOT NULL AND cd.cooldown_until > now()),
        'can_claim', (
            c.pool_status = 'in_pool'
            AND (cd.cooldown_until IS NULL OR cd.cooldown_until <= now())
            AND v_role = ANY(p.allowed_roles)
            AND v_role IN ('admin', 'sales_manager', 'sales')
        )
    )
    INTO v_res
    FROM public.customers c
    JOIN public.customer_pools p ON p.id = c.pool_id
    LEFT JOIN public.user_profiles owner_up ON owner_up.id = c.owner_id
    LEFT JOIN LATERAL (
        SELECT ct.name, ct.role_title, ct.phone
        FROM public.customer_contacts ct
        WHERE ct.customer_id = c.id
        ORDER BY ct.is_primary DESC, ct.created_at ASC
        LIMIT 1
    ) pc ON true
    LEFT JOIN LATERAL (
        SELECT l.cooldown_until
        FROM public.customer_pool_logs l
        WHERE l.customer_id = c.id
          AND l.from_owner_id = v_uid
          AND l.cooldown_until IS NOT NULL
        ORDER BY l.cooldown_until DESC
        LIMIT 1
    ) cd ON true
    WHERE c.id = p_customer_id
      AND c.deleted_at IS NULL
      AND (
          v_role IN ('admin', 'sales_manager', 'cs')
          OR c.owner_id = v_uid
          OR c.pool_status IN ('in_pool', 'claimed', 'protected')
      );

    RETURN v_res;
END;
$$;

REVOKE ALL ON FUNCTION public.get_pool_customer_preview(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_pool_customer_preview(uuid) TO authenticated;

-- 6.7 新注册 auth.users 自动同步创建 public.user_profiles（防止生产新账号 401）
CREATE OR REPLACE FUNCTION crm_private.fn_handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    INSERT INTO public.user_profiles (id, full_name, role, is_active)
    VALUES (
        NEW.id,
        COALESCE(NULLIF(split_part(NEW.email, '@', 1), ''), '新成员'),
        'sales',
        true
    )
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION crm_private.fn_handle_new_auth_user() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION crm_private.fn_handle_new_auth_user();

-- -----------------------------------------------------------------------------
-- 7. 定时调度示例（在 Supabase 启用 pg_cron 扩展后按需取消注释执行）
-- -----------------------------------------------------------------------------
-- CREATE EXTENSION IF NOT EXISTS pg_cron;
--
-- -- 每天北京时间 02:00（UTC 18:00）执行一次自动回收与预警打标
-- SELECT cron.schedule(
--     'crm_pool_auto_reclaim_daily',
--     '0 18 * * *',
--     $$SELECT crm_private.run_pool_auto_reclaim();$$
-- );
