-- =============================================================================
-- 乐智蜂客户 CRM - 全面审核加固迁移（009）
-- 说明：
--   1. 升级 public.claim_customers_from_pool：加入「个人全局私海持有上限 + 单池防垄断上限」双校验
--   2. 收紧 5 个 public SECURITY DEFINER RPC 的 EXECUTE 权限（仅 service_role 可执行，消除 authenticated 暴露警告）
--   3. 补齐高频业务外键覆盖索引，提升联表查询与删除性能
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. 升级 claim_customers_from_pool：统一全局个人私海额度口径（方案 A）
-- -----------------------------------------------------------------------------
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
    v_uid                uuid;
    v_role               text;
    v_user_team_id       uuid;
    v_dedup_ids          uuid[];
    v_id                 uuid;
    v_cust               public.customers%ROWTYPE;
    v_pool               public.customer_pools%ROWTYPE;
    v_default_pool       public.customer_pools%ROWTYPE;
    v_current_hold       integer;
    v_effective_max_hold integer;
    v_global_hold        integer := 0;
    v_global_max_hold    integer := 50;
    v_today_claimed      integer;
    v_cooldown_until     timestamptz;
    v_day_start          timestamptz := (date_trunc('day', now() AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai');
    v_succeeded          jsonb := '[]'::jsonb;
    v_failed             jsonb := '[]'::jsonb;
    v_hold_cache         jsonb := '{}'::jsonb;
    v_daily_cache        jsonb := '{}'::jsonb;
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

    SELECT up.role, up.team_id
    INTO v_role, v_user_team_id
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

    -- 计算个人全局私海持有上限与当前跨池总持有量
    SELECT *
    INTO v_default_pool
    FROM public.customer_pools p
    WHERE p.code = 'default_pool'
    LIMIT 1;

    IF NOT FOUND THEN
        SELECT * INTO v_default_pool FROM public.customer_pools p ORDER BY p.created_at ASC LIMIT 1;
    END IF;

    IF v_default_pool.id IS NOT NULL THEN
        IF v_role = 'sales_manager' THEN
            SELECT COALESCE(MAX(t.manager_personal_hold_limit), v_default_pool.manager_max_hold_count, 80)
            INTO v_global_max_hold
            FROM public.sales_teams t
            WHERE t.is_active = true
              AND (t.manager_id = v_uid OR (v_user_team_id IS NOT NULL AND t.id = v_user_team_id));
        ELSIF v_role IN ('boss', 'admin') THEN
            v_global_max_hold := COALESCE(v_default_pool.manager_max_hold_count, v_default_pool.max_hold_count, 80);
        ELSE
            v_global_max_hold := COALESCE(v_default_pool.max_hold_count, 50);
        END IF;
    END IF;

    SELECT count(*)::integer
    INTO v_global_hold
    FROM public.customers c
    WHERE c.owner_id = v_uid
      AND c.pool_status = 'claimed'
      AND c.deleted_at IS NULL;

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
        IF NOT FOUND
           OR v_pool.is_active = false
           OR NOT (v_role = ANY(v_pool.allowed_roles))
           OR NOT crm_private.can_access_pool(v_uid, v_role, v_user_team_id, v_pool.team_id) THEN
            v_failed := v_failed || jsonb_build_array(jsonb_build_object(
                'customer_id', v_id,
                'company_name', v_cust.company_name,
                'code', 'POOL_FORBIDDEN',
                'message', '当前分池未启用或无认领权限（非本团队专属客户池）'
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

        -- 单池防垄断上限
        IF v_role = 'sales_manager' THEN
            IF v_pool.code = 'default_pool' OR v_pool.team_id IS NOT NULL THEN
                SELECT COALESCE(MAX(t.manager_personal_hold_limit), v_pool.manager_max_hold_count, 80)
                INTO v_effective_max_hold
                FROM public.sales_teams t
                WHERE t.is_active = true
                  AND (t.manager_id = v_uid OR (v_pool.team_id IS NOT NULL AND t.id = v_pool.team_id));
            ELSE
                v_effective_max_hold := COALESCE(v_pool.manager_max_hold_count, v_pool.max_hold_count);
            END IF;
        ELSIF v_role IN ('boss', 'admin') THEN
            v_effective_max_hold := COALESCE(v_pool.manager_max_hold_count, v_pool.max_hold_count);
        ELSE
            v_effective_max_hold := v_pool.max_hold_count;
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

        IF v_effective_max_hold > 0 AND v_current_hold >= v_effective_max_hold THEN
            v_failed := v_failed || jsonb_build_array(jsonb_build_object(
                'customer_id', v_id,
                'company_name', v_cust.company_name,
                'code', 'HOLD_LIMIT_EXCEEDED',
                'message', format('已达该分池持有上限（%s家），请先跟进成交或释放部分客户', v_effective_max_hold)
            ));
            CONTINUE;
        END IF;

        -- 个人全局私海总持有上限（跨池累计）
        IF v_global_max_hold > 0 AND v_global_hold >= v_global_max_hold THEN
            v_failed := v_failed || jsonb_build_array(jsonb_build_object(
                'customer_id', v_id,
                'company_name', v_cust.company_name,
                'code', 'HOLD_LIMIT_EXCEEDED',
                'message', format('已达个人私海总持有上限（%s家），请先跟进成交或释放部分客户', v_global_max_hold)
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
            v_id, v_cust.pool_id, 'claim', v_uid, NULL, v_uid, '从客户池认领'
        );

        v_hold_cache := jsonb_set(v_hold_cache, ARRAY[v_cust.pool_id::text], to_jsonb(v_current_hold + 1));
        v_global_hold := v_global_hold + 1;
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

-- -----------------------------------------------------------------------------
-- 2. 收紧 5 个 SECURITY DEFINER RPC 权限：仅保留 service_role 可执行
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.list_pool_customers(
    uuid, text, text, text, text, text, text[], text, text[], text, uuid, boolean, boolean, timestamptz, timestamptz, integer, integer, uuid
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_pool_customers(
    uuid, text, text, text, text, text, text[], text, text[], text, uuid, boolean, boolean, timestamptz, timestamptz, integer, integer, uuid
) TO service_role;

REVOKE ALL ON FUNCTION public.get_pool_customer_preview(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_pool_customer_preview(uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.claim_customers_from_pool(uuid[], uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_customers_from_pool(uuid[], uuid) TO service_role;

REVOKE ALL ON FUNCTION public.release_customers_to_pool(uuid[], text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_customers_to_pool(uuid[], text, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.admin_dispatch_customers(uuid[], uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_dispatch_customers(uuid[], uuid, text, uuid) TO service_role;

-- -----------------------------------------------------------------------------
-- 3. 补齐高频业务外键覆盖索引
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_contracts_owner_id ON public.contracts (owner_id);
CREATE INDEX IF NOT EXISTS idx_contracts_opportunity_id ON public.contracts (opportunity_id);
CREATE INDEX IF NOT EXISTS idx_crm_tasks_customer_id ON public.crm_tasks (customer_id);
CREATE INDEX IF NOT EXISTS idx_crm_tasks_opportunity_id ON public.crm_tasks (opportunity_id);
CREATE INDEX IF NOT EXISTS idx_bound_wechat_groups_customer_id ON public.bound_wechat_groups (customer_id);
CREATE INDEX IF NOT EXISTS idx_customer_followups_author_id ON public.customer_followups (author_id);
CREATE INDEX IF NOT EXISTS idx_customer_pool_logs_pool_id ON public.customer_pool_logs (pool_id);
CREATE INDEX IF NOT EXISTS idx_customer_pool_logs_operator_id ON public.customer_pool_logs (operator_id);
CREATE INDEX IF NOT EXISTS idx_customer_pool_logs_from_owner_id ON public.customer_pool_logs (from_owner_id);
CREATE INDEX IF NOT EXISTS idx_payment_records_customer_id ON public.payment_records (customer_id);
CREATE INDEX IF NOT EXISTS idx_payment_records_recorded_by ON public.payment_records (recorded_by);
CREATE INDEX IF NOT EXISTS idx_sales_teams_manager_id ON public.sales_teams (manager_id);
CREATE INDEX IF NOT EXISTS idx_import_batches_pool_id ON public.import_batches (pool_id);
CREATE INDEX IF NOT EXISTS idx_import_batches_operator_id ON public.import_batches (operator_id);
CREATE INDEX IF NOT EXISTS idx_saved_filter_views_owner_id ON public.saved_filter_views (owner_id);
CREATE INDEX IF NOT EXISTS idx_subscriptions_sku_code ON public.subscriptions (sku_code);
CREATE INDEX IF NOT EXISTS idx_login_verification_codes_user_id ON public.login_verification_codes (user_id);
