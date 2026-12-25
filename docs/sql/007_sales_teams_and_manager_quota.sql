-- =============================================================================
-- 乐智蜂客户 CRM - 销售团队体系与主管双层客户库额度迁移（007）
-- 说明：
--   1. 新增 public.sales_teams 销售团队表（主管绑定、主管独立库上限、月度业绩目标）
--   2. user_profiles 新增 team_id 外键（关联 sales_teams）
--   3. customer_pools 新增 manager_max_hold_count（主管独立库上限，总池默认 80，专项池默认 50）
--   4. 幂等初始化默认团队（销售一部、销售二部）并回填对应成员 team_id
--   5. 升级 claim / dispatch / release 三个原子 RPC：
--      - 主管认领采用独立库额度（总池读所管团队 manager_personal_hold_limit，其余读 pool.manager_max_hold_count）
--      - 主管调度与释放严格限定在公海与本人所管团队成员范围内，严禁跨团队越权操作
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. 销售团队主表
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sales_teams (
    id                          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name                        text NOT NULL UNIQUE,
    description                 text,
    manager_id                  uuid REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    manager_personal_hold_limit integer NOT NULL DEFAULT 80 CHECK (manager_personal_hold_limit >= 0),
    monthly_target              numeric(12, 2) NOT NULL DEFAULT 100000 CHECK (monthly_target >= 0),
    is_active                   boolean NOT NULL DEFAULT true,
    created_at                  timestamptz NOT NULL DEFAULT now(),
    updated_at                  timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_sales_teams_updated_at ON public.sales_teams;
CREATE TRIGGER trg_sales_teams_updated_at
    BEFORE UPDATE ON public.sales_teams
    FOR EACH ROW EXECUTE FUNCTION crm_private.fn_touch_updated_at();

ALTER TABLE public.sales_teams ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.sales_teams TO authenticated;

DROP POLICY IF EXISTS sales_teams_select ON public.sales_teams;
CREATE POLICY sales_teams_select ON public.sales_teams
    FOR SELECT TO authenticated
    USING (crm_private.is_active_user());

DROP POLICY IF EXISTS sales_teams_admin_insert ON public.sales_teams;
CREATE POLICY sales_teams_admin_insert ON public.sales_teams
    FOR INSERT TO authenticated
    WITH CHECK (crm_private.current_user_role() IN ('boss', 'admin'));

DROP POLICY IF EXISTS sales_teams_admin_update ON public.sales_teams;
CREATE POLICY sales_teams_admin_update ON public.sales_teams
    FOR UPDATE TO authenticated
    USING (crm_private.current_user_role() IN ('boss', 'admin'))
    WITH CHECK (crm_private.current_user_role() IN ('boss', 'admin'));

DROP POLICY IF EXISTS sales_teams_admin_delete ON public.sales_teams;
CREATE POLICY sales_teams_admin_delete ON public.sales_teams
    FOR DELETE TO authenticated
    USING (crm_private.current_user_role() IN ('boss', 'admin'));

-- -----------------------------------------------------------------------------
-- 2. 扩展 user_profiles.team_id 与 customer_pools.manager_max_hold_count
-- -----------------------------------------------------------------------------
ALTER TABLE public.user_profiles
    ADD COLUMN IF NOT EXISTS team_id uuid REFERENCES public.sales_teams(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_user_profiles_team_id
    ON public.user_profiles (team_id);

ALTER TABLE public.customer_pools
    ADD COLUMN IF NOT EXISTS manager_max_hold_count integer NOT NULL DEFAULT 80
    CHECK (manager_max_hold_count >= 0);

UPDATE public.customer_pools SET manager_max_hold_count = 80 WHERE code = 'default_pool';
UPDATE public.customer_pools SET manager_max_hold_count = 50 WHERE code = 'qz_agency_pool';

-- -----------------------------------------------------------------------------
-- 3. 幂等种子团队与成员回填（使用子查询防空库外键报错）
-- -----------------------------------------------------------------------------
INSERT INTO public.sales_teams (
    id, name, description, manager_id, manager_personal_hold_limit, monthly_target, is_active
)
VALUES
    (
        '90000000-0000-4000-8000-000000000001',
        '销售一部',
        '负责泉州及闽南重点区域代账与 AI 开票直客拓展。',
        (SELECT id FROM public.user_profiles WHERE id = '00000000-0000-4000-8000-000000000002'),
        80,
        100000,
        true
    ),
    (
        '90000000-0000-4000-8000-000000000002',
        '销售二部',
        '负责渠道联运与成长型财税机构拓展。',
        NULL,
        80,
        80000,
        true
    )
ON CONFLICT (name) DO UPDATE SET
    manager_id = COALESCE(public.sales_teams.manager_id, EXCLUDED.manager_id),
    updated_at = now();

UPDATE public.user_profiles
SET team_id = (SELECT id FROM public.sales_teams WHERE name = '销售一部' LIMIT 1)
WHERE department = '销售一部' AND team_id IS NULL;

UPDATE public.user_profiles
SET team_id = (SELECT id FROM public.sales_teams WHERE name = '销售二部' LIMIT 1)
WHERE department = '销售二部' AND team_id IS NULL;

-- -----------------------------------------------------------------------------
-- 4. 升级 claim_customers_from_pool：支持主管独立库额度（总池 80 / 专项池 50）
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
    v_dedup_ids          uuid[];
    v_id                 uuid;
    v_cust               public.customers%ROWTYPE;
    v_pool               public.customer_pools%ROWTYPE;
    v_current_hold       integer;
    v_effective_max_hold integer;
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

        -- 计算当前角色的有效独立客户库持有上限
        IF v_role = 'sales_manager' THEN
            IF v_pool.code = 'default_pool' THEN
                SELECT COALESCE(MAX(t.manager_personal_hold_limit), v_pool.manager_max_hold_count, 80)
                INTO v_effective_max_hold
                FROM public.sales_teams t
                WHERE t.manager_id = v_uid
                  AND t.is_active = true;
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

-- -----------------------------------------------------------------------------
-- 5. 升级 release_customers_to_pool：主管仅可释放本人或所管团队成员客户
-- -----------------------------------------------------------------------------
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
    v_team_id        uuid;
    v_managed_ids    uuid[];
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

    SELECT up.role, up.team_id
    INTO v_role, v_team_id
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

    IF v_role = 'sales_manager' THEN
        SELECT ARRAY(
            SELECT DISTINCT x FROM (
                SELECT v_uid AS x
                UNION ALL
                SELECT up.id
                FROM public.user_profiles up
                WHERE up.team_id IN (
                    SELECT t.id FROM public.sales_teams t
                    WHERE t.manager_id = v_uid AND t.is_active = true
                )
                UNION ALL
                SELECT up.id
                FROM public.user_profiles up
                WHERE NOT EXISTS (
                    SELECT 1 FROM public.sales_teams t
                    WHERE t.manager_id = v_uid AND t.is_active = true
                )
                  AND v_team_id IS NOT NULL
                  AND up.team_id = v_team_id
            ) s
        ) INTO v_managed_ids;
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

        IF v_role = 'sales_manager' AND NOT (v_cust.owner_id = ANY(COALESCE(v_managed_ids, ARRAY[v_uid]))) THEN
            v_failed := v_failed || jsonb_build_array(jsonb_build_object(
                'customer_id', v_id, 'code', 'NOT_OWNER', 'message', '仅允许释放本人或本团队成员名下客户'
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

-- -----------------------------------------------------------------------------
-- 6. 升级 admin_dispatch_customers：主管仅可调度公海及本团队成员客户
-- -----------------------------------------------------------------------------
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
    v_team_id        uuid;
    v_managed_ids    uuid[];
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

    SELECT up.role, up.team_id
    INTO v_role, v_team_id
    FROM public.user_profiles up
    WHERE up.id = v_uid
      AND up.is_active = true
    LIMIT 1;

    IF v_role IS NULL OR v_role NOT IN ('boss', 'admin', 'sales_manager') THEN
        RAISE EXCEPTION 'FORBIDDEN: 仅老板、管理员或销售主管可执行指派与强制回收' USING ERRCODE = '42501';
    END IF;

    IF v_role = 'sales_manager' THEN
        SELECT ARRAY(
            SELECT DISTINCT x FROM (
                SELECT v_uid AS x
                UNION ALL
                SELECT up.id
                FROM public.user_profiles up
                WHERE up.team_id IN (
                    SELECT t.id FROM public.sales_teams t
                    WHERE t.manager_id = v_uid AND t.is_active = true
                )
                UNION ALL
                SELECT up.id
                FROM public.user_profiles up
                WHERE NOT EXISTS (
                    SELECT 1 FROM public.sales_teams t
                    WHERE t.manager_id = v_uid AND t.is_active = true
                )
                  AND v_team_id IS NOT NULL
                  AND up.team_id = v_team_id
            ) s
        ) INTO v_managed_ids;

        IF p_target_owner_id IS NOT NULL AND NOT (p_target_owner_id = ANY(COALESCE(v_managed_ids, ARRAY[v_uid]))) THEN
            RAISE EXCEPTION 'FORBIDDEN: 销售主管仅可将客户指派给自己或本团队成员' USING ERRCODE = '42501';
        END IF;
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

        IF v_role = 'sales_manager'
           AND v_cust.owner_id IS NOT NULL
           AND NOT (v_cust.owner_id = ANY(COALESCE(v_managed_ids, ARRAY[v_uid]))) THEN
            v_failed := v_failed || jsonb_build_array(jsonb_build_object(
                'customer_id', v_id,
                'company_name', v_cust.company_name,
                'code', 'TEAM_FORBIDDEN',
                'message', '仅可调度公海或本团队成员名下客户'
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
