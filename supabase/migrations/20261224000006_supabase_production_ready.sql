-- =============================================================================
-- 乐智蜂客户 CRM - Supabase 生产就绪迁移（006）
-- 说明：
--   1. 移除 public.user_profiles.id 对 auth.users(id) 的强外键依赖，适配手机号+密码自定义登录
--   2. import_batches 补齐 template_file_name 列
--   3. 修复 public.mask_phone 的 mutable search_path 安全告警
--   4. 更新守卫触发器与 001/002 RLS 策略纳入 'boss'，清理 002/005 重复策略
--   5. 升级 5 个核心原子 RPC 支持 'boss' 与服务端安全传入 p_actor_id（仅 service_role/postgres 可用）
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. 移除 user_profiles -> auth.users 外键（支持自定义手机号账号体系）
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    r record;
BEGIN
    FOR r IN
        SELECT c.conname
        FROM pg_constraint c
        WHERE c.conrelid = 'public.user_profiles'::regclass
          AND c.contype = 'f'
          AND c.confrelid = 'auth.users'::regclass
    LOOP
        EXECUTE format('ALTER TABLE public.user_profiles DROP CONSTRAINT %I', r.conname);
    END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 2. 补齐 import_batches.template_file_name
-- -----------------------------------------------------------------------------
ALTER TABLE public.import_batches
    ADD COLUMN IF NOT EXISTS template_file_name text;

-- -----------------------------------------------------------------------------
-- 3. 修复 public.mask_phone 的 search_path 安全告警
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mask_phone(p_phone text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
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

-- -----------------------------------------------------------------------------
-- 4. 更新守卫触发器：纳入 'boss'
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION crm_private.fn_guard_customer_protected_cols()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF current_user IN ('authenticated', 'anon')
       AND crm_private.current_user_role() NOT IN ('boss', 'admin', 'sales_manager') THEN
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

-- -----------------------------------------------------------------------------
-- 5. 更新 001 / 002 RLS 策略纳入 'boss'，并清理重复旧策略
-- -----------------------------------------------------------------------------

-- 5.1 user_profiles
DROP POLICY IF EXISTS user_profiles_select ON public.user_profiles;
CREATE POLICY user_profiles_select ON public.user_profiles
    FOR SELECT TO authenticated
    USING (
        (SELECT auth.uid()) = id
        OR crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager')
    );

DROP POLICY IF EXISTS user_profiles_update_admin ON public.user_profiles;
CREATE POLICY user_profiles_update_admin ON public.user_profiles
    FOR UPDATE TO authenticated
    USING (crm_private.current_user_role() IN ('boss', 'admin'))
    WITH CHECK (crm_private.current_user_role() IN ('boss', 'admin'));

-- 5.2 customer_pools
DROP POLICY IF EXISTS customer_pools_select ON public.customer_pools;
CREATE POLICY customer_pools_select ON public.customer_pools
    FOR SELECT TO authenticated
    USING (
        crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager')
        OR (
            is_active = true
            AND crm_private.current_user_role() = ANY(allowed_roles)
        )
    );

DROP POLICY IF EXISTS customer_pools_insert_admin ON public.customer_pools;
CREATE POLICY customer_pools_insert_admin ON public.customer_pools
    FOR INSERT TO authenticated
    WITH CHECK (crm_private.current_user_role() IN ('boss', 'admin'));

DROP POLICY IF EXISTS customer_pools_update_admin ON public.customer_pools;
CREATE POLICY customer_pools_update_admin ON public.customer_pools
    FOR UPDATE TO authenticated
    USING (crm_private.current_user_role() IN ('boss', 'admin'))
    WITH CHECK (crm_private.current_user_role() IN ('boss', 'admin'));

-- 5.3 customers
DROP POLICY IF EXISTS customers_select ON public.customers;
CREATE POLICY customers_select ON public.customers
    FOR SELECT TO authenticated
    USING (
        deleted_at IS NULL
        AND (
            crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager')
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
        crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager')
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
            crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager')
            OR (
                crm_private.current_user_role() = 'sales'
                AND owner_id = (SELECT auth.uid())
                AND pool_status IN ('claimed', 'protected')
            )
        )
    )
    WITH CHECK (
        crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager')
        OR (
            crm_private.current_user_role() = 'sales'
            AND owner_id = (SELECT auth.uid())
            AND pool_status IN ('claimed', 'protected')
        )
    );

-- 5.4 customer_contacts
DROP POLICY IF EXISTS customer_contacts_select ON public.customer_contacts;
CREATE POLICY customer_contacts_select ON public.customer_contacts
    FOR SELECT TO authenticated
    USING (
        crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager', 'cs')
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
        crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager')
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
        crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager')
        OR EXISTS (
            SELECT 1
            FROM public.customers c
            WHERE c.id = customer_contacts.customer_id
              AND c.deleted_at IS NULL
              AND c.owner_id = (SELECT auth.uid())
        )
    )
    WITH CHECK (
        crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager')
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
        crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager')
        OR EXISTS (
            SELECT 1
            FROM public.customers c
            WHERE c.id = customer_contacts.customer_id
              AND c.deleted_at IS NULL
              AND c.owner_id = (SELECT auth.uid())
        )
    );

-- 5.5 customer_followups
DROP POLICY IF EXISTS customer_followups_select ON public.customer_followups;
CREATE POLICY customer_followups_select ON public.customer_followups
    FOR SELECT TO authenticated
    USING (
        crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager')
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
            crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager')
            OR EXISTS (
                SELECT 1
                FROM public.customers c
                WHERE c.id = customer_followups.customer_id
                  AND c.deleted_at IS NULL
                  AND c.owner_id = (SELECT auth.uid())
            )
        )
    );

-- 5.6 customer_pool_logs
DROP POLICY IF EXISTS customer_pool_logs_select ON public.customer_pool_logs;
CREATE POLICY customer_pool_logs_select ON public.customer_pool_logs
    FOR SELECT TO authenticated
    USING (
        crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager')
        OR operator_id = (SELECT auth.uid())
        OR from_owner_id = (SELECT auth.uid())
        OR to_owner_id = (SELECT auth.uid())
    );

-- 5.7 saved_filter_views
DROP POLICY IF EXISTS saved_filter_views_select ON public.saved_filter_views;
CREATE POLICY saved_filter_views_select ON public.saved_filter_views
    FOR SELECT TO authenticated
    USING (
        owner_id = (SELECT auth.uid())
        OR is_shared = true
        OR crm_private.current_user_role() IN ('boss', 'admin', 'sales_manager')
    );

DROP POLICY IF EXISTS saved_filter_views_update ON public.saved_filter_views;
CREATE POLICY saved_filter_views_update ON public.saved_filter_views
    FOR UPDATE TO authenticated
    USING (owner_id = (SELECT auth.uid()) OR crm_private.current_user_role() IN ('boss', 'admin'))
    WITH CHECK (owner_id = (SELECT auth.uid()) OR crm_private.current_user_role() IN ('boss', 'admin'));

DROP POLICY IF EXISTS saved_filter_views_delete ON public.saved_filter_views;
CREATE POLICY saved_filter_views_delete ON public.saved_filter_views
    FOR DELETE TO authenticated
    USING (owner_id = (SELECT auth.uid()) OR crm_private.current_user_role() IN ('boss', 'admin'));

-- 5.8 products
DROP POLICY IF EXISTS products_admin_insert ON public.products;
CREATE POLICY products_admin_insert ON public.products
    FOR INSERT TO authenticated
    WITH CHECK (crm_private.current_user_role() IN ('boss', 'admin'));

DROP POLICY IF EXISTS products_admin_update ON public.products;
CREATE POLICY products_admin_update ON public.products
    FOR UPDATE TO authenticated
    USING (crm_private.current_user_role() IN ('boss', 'admin'))
    WITH CHECK (crm_private.current_user_role() IN ('boss', 'admin'));

-- 5.9 清理 002 / 005 遗留的重复策略
DROP POLICY IF EXISTS subscriptions_admin_insert ON public.subscriptions;
DROP POLICY IF EXISTS subscriptions_admin_update ON public.subscriptions;
DROP POLICY IF EXISTS wechat_groups_select ON public.bound_wechat_groups;
DROP POLICY IF EXISTS wechat_groups_manage_insert ON public.bound_wechat_groups;
DROP POLICY IF EXISTS wechat_groups_manage_update ON public.bound_wechat_groups;

-- -----------------------------------------------------------------------------
-- 6. 升级 5 个核心原子 RPC（支持 'boss' 与服务端安全 p_actor_id）
-- -----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.list_pool_customers(
    uuid, text, text, text, text, text, text[], text, text[], text, uuid, boolean, boolean, timestamptz, timestamptz, integer, integer
);
DROP FUNCTION IF EXISTS public.get_pool_customer_preview(uuid);
DROP FUNCTION IF EXISTS public.claim_customers_from_pool(uuid[]);
DROP FUNCTION IF EXISTS public.release_customers_to_pool(uuid[], text);
DROP FUNCTION IF EXISTS public.admin_dispatch_customers(uuid[], uuid, text);

-- 6.1 公共客户池多维筛选查询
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
    p_page_size         integer     DEFAULT 20,
    p_actor_id          uuid        DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid       uuid;
    v_role      text;
    v_page      integer := GREATEST(COALESCE(p_page, 1), 1);
    v_page_size integer := LEAST(GREATEST(COALESCE(p_page_size, 20), 1), 100);
    v_offset    integer := (v_page - 1) * v_page_size;
    v_kw        text := NULLIF(btrim(p_keyword), '');
    v_total     bigint;
    v_items     jsonb;
BEGIN
    v_uid := CASE
        WHEN (SELECT auth.uid()) IS NOT NULL THEN (SELECT auth.uid())
        WHEN current_setting('request.jwt.claim.role', true) = 'service_role'
             OR current_user IN ('service_role', 'postgres')
        THEN p_actor_id
        ELSE NULL
    END;

    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'UNAUTHENTICATED: 请先登录' USING ERRCODE = '28000';
    END IF;

    SELECT up.role
    INTO v_role
    FROM public.user_profiles up
    WHERE up.id = v_uid
      AND up.is_active = true
    LIMIT 1;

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
                WHEN v_role IN ('boss', 'admin', 'sales_manager')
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
                     AND v_role IN ('boss', 'admin', 'sales_manager', 'sales')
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
              v_role IN ('boss', 'admin', 'sales_manager')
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
    uuid, text, text, text, text, text, text[], text, text[], text, uuid, boolean, boolean, timestamptz, timestamptz, integer, integer, uuid
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_pool_customers(
    uuid, text, text, text, text, text, text[], text, text[], text, uuid, boolean, boolean, timestamptz, timestamptz, integer, integer, uuid
) TO authenticated, service_role;

-- 6.2 单条/批量并发防撞单认领 RPC
CREATE OR REPLACE FUNCTION public.claim_customers_from_pool(
    p_customer_ids uuid[],
    p_actor_id     uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid            uuid;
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
    v_uid := CASE
        WHEN (SELECT auth.uid()) IS NOT NULL THEN (SELECT auth.uid())
        WHEN current_setting('request.jwt.claim.role', true) = 'service_role'
             OR current_user IN ('service_role', 'postgres')
        THEN p_actor_id
        ELSE NULL
    END;

    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'UNAUTHENTICATED: 请先登录' USING ERRCODE = '28000';
    END IF;

    SELECT up.role
    INTO v_role
    FROM public.user_profiles up
    WHERE up.id = v_uid
      AND up.is_active = true
    LIMIT 1;

    IF v_role IS NULL OR v_role NOT IN ('boss', 'admin', 'sales_manager', 'sales') THEN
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
        SELECT *
        INTO v_cust
        FROM public.customers c
        WHERE c.id = v_id
          AND c.deleted_at IS NULL
        FOR UPDATE SKIP LOCKED;

        IF NOT FOUND THEN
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

        IF v_cust.pool_status <> 'in_pool' THEN
            v_failed := v_failed || jsonb_build_array(jsonb_build_object(
                'customer_id', v_id,
                'company_name', v_cust.company_name,
                'code', 'ALREADY_CLAIMED',
                'message', '该客户已被其他同事认领或处于保护/无效状态'
            ));
            CONTINUE;
        END IF;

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

REVOKE ALL ON FUNCTION public.claim_customers_from_pool(uuid[], uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_customers_from_pool(uuid[], uuid) TO authenticated, service_role;

-- 6.3 销售主动释放客户回公海 RPC
CREATE OR REPLACE FUNCTION public.release_customers_to_pool(
    p_customer_ids uuid[],
    p_reason       text,
    p_actor_id     uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid            uuid;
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
    v_uid := CASE
        WHEN (SELECT auth.uid()) IS NOT NULL THEN (SELECT auth.uid())
        WHEN current_setting('request.jwt.claim.role', true) = 'service_role'
             OR current_user IN ('service_role', 'postgres')
        THEN p_actor_id
        ELSE NULL
    END;

    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'UNAUTHENTICATED: 请先登录' USING ERRCODE = '28000';
    END IF;

    SELECT up.role
    INTO v_role
    FROM public.user_profiles up
    WHERE up.id = v_uid
      AND up.is_active = true
    LIMIT 1;

    IF v_role IS NULL OR v_role NOT IN ('boss', 'admin', 'sales_manager', 'sales') THEN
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

REVOKE ALL ON FUNCTION public.release_customers_to_pool(uuid[], text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.release_customers_to_pool(uuid[], text, uuid) TO authenticated, service_role;

-- 6.4 老板/管理员/主管 指派调配 / 强制回收 / 离职交接 RPC
CREATE OR REPLACE FUNCTION public.admin_dispatch_customers(
    p_customer_ids    uuid[],
    p_target_owner_id uuid DEFAULT NULL,
    p_reason          text DEFAULT NULL,
    p_actor_id        uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid            uuid;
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
    v_uid := CASE
        WHEN (SELECT auth.uid()) IS NOT NULL THEN (SELECT auth.uid())
        WHEN current_setting('request.jwt.claim.role', true) = 'service_role'
             OR current_user IN ('service_role', 'postgres')
        THEN p_actor_id
        ELSE NULL
    END;

    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'UNAUTHENTICATED: 请先登录' USING ERRCODE = '28000';
    END IF;

    SELECT up.role
    INTO v_role
    FROM public.user_profiles up
    WHERE up.id = v_uid
      AND up.is_active = true
    LIMIT 1;

    IF v_role IS NULL OR v_role NOT IN ('boss', 'admin', 'sales_manager') THEN
        RAISE EXCEPTION 'FORBIDDEN: 仅老板、管理员或销售主管可执行指派与强制回收' USING ERRCODE = '42501';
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

REVOKE ALL ON FUNCTION public.admin_dispatch_customers(uuid[], uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_dispatch_customers(uuid[], uuid, text, uuid) TO authenticated, service_role;

-- 6.5 单客户精准预览 RPC
CREATE OR REPLACE FUNCTION public.get_pool_customer_preview(
    p_customer_id uuid,
    p_actor_id    uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid  uuid;
    v_role text;
    v_res  jsonb;
BEGIN
    v_uid := CASE
        WHEN (SELECT auth.uid()) IS NOT NULL THEN (SELECT auth.uid())
        WHEN current_setting('request.jwt.claim.role', true) = 'service_role'
             OR current_user IN ('service_role', 'postgres')
        THEN p_actor_id
        ELSE NULL
    END;

    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'UNAUTHENTICATED: 请先登录' USING ERRCODE = '28000';
    END IF;

    SELECT up.role
    INTO v_role
    FROM public.user_profiles up
    WHERE up.id = v_uid
      AND up.is_active = true
    LIMIT 1;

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
            WHEN v_role IN ('boss', 'admin', 'sales_manager') OR c.owner_id = v_uid OR p.mask_phone_in_pool = false THEN pc.phone
            ELSE public.mask_phone(pc.phone)
        END,
        'has_phone', (pc.phone IS NOT NULL AND btrim(pc.phone) <> ''),
        'cooldown_until', cd.cooldown_until,
        'in_cooldown', (cd.cooldown_until IS NOT NULL AND cd.cooldown_until > now()),
        'can_claim', (
            c.pool_status = 'in_pool'
            AND (cd.cooldown_until IS NULL OR cd.cooldown_until <= now())
            AND v_role = ANY(p.allowed_roles)
            AND v_role IN ('boss', 'admin', 'sales_manager', 'sales')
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
          v_role IN ('boss', 'admin', 'sales_manager', 'cs')
          OR c.owner_id = v_uid
          OR c.pool_status IN ('in_pool', 'claimed', 'protected')
      );

    RETURN v_res;
END;
$$;

REVOKE ALL ON FUNCTION public.get_pool_customer_preview(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_pool_customer_preview(uuid, uuid) TO authenticated, service_role;
