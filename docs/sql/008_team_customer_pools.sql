-- =============================================================================
-- 乐智蜂客户 CRM - 销售团队专属客户池与分池上传权限隔离迁移（008）
-- 说明：
--   1. customer_pools 新增 team_id 外键（关联 sales_teams），每团队最多一个专属池（部分唯一索引）
--   2. 幂等初始化「销售一部专属客户池」「销售二部专属客户池」
--   3. 新增 crm_private.can_access_pool(...) 辅助函数
--   4. 更新 customer_pools / customers RLS 策略纳入团队池可见性隔离
--   5. 升级 4 个核心原子 RPC：
--      - public.list_pool_customers（过滤不可见团队池 + 跨团队私海号码脱敏 + 返回 pool_team_id）
--      - public.get_pool_customer_preview（校验团队池可见性 + 返回 pool_team_id）
--      - public.claim_customers_from_pool（校验团队池认领权限 + 主管团队池沿用独立额度）
--      - public.admin_dispatch_customers（主管禁止调度其他团队专属池内的公海客户）
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. customer_pools 扩展 team_id（每团队唯一专属池）
-- -----------------------------------------------------------------------------
ALTER TABLE public.customer_pools
    ADD COLUMN IF NOT EXISTS team_id uuid REFERENCES public.sales_teams(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_customer_pools_team_id
    ON public.customer_pools (team_id)
    WHERE team_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_customer_pools_team_id
    ON public.customer_pools (team_id);

-- -----------------------------------------------------------------------------
-- 2. 幂等初始化现有团队的专属客户池
-- -----------------------------------------------------------------------------
INSERT INTO public.customer_pools (
    id, code, name, description, is_active,
    max_hold_count, manager_max_hold_count, daily_claim_limit,
    first_follow_days, inactive_reclaim_days, warn_before_days, cooldown_days,
    mask_phone_in_pool, allowed_roles, team_id
)
SELECT
    '10000000-0000-4000-8000-000000000011'::uuid,
    'team_pool_sales_1',
    '销售一部专属客户池',
    '销售一部独立客户池，仅销售一部成员与老板/管理员可见，主管可上传导入至本池。',
    true,
    50, 80, 20,
    3, 14, 3, 7,
    true,
    ARRAY['boss', 'admin', 'sales_manager', 'sales']::text[],
    t.id
FROM public.sales_teams t
WHERE t.name = '销售一部'
LIMIT 1
ON CONFLICT (code) DO UPDATE SET
    team_id = COALESCE(public.customer_pools.team_id, EXCLUDED.team_id),
    updated_at = now();

INSERT INTO public.customer_pools (
    id, code, name, description, is_active,
    max_hold_count, manager_max_hold_count, daily_claim_limit,
    first_follow_days, inactive_reclaim_days, warn_before_days, cooldown_days,
    mask_phone_in_pool, allowed_roles, team_id
)
SELECT
    '10000000-0000-4000-8000-000000000012'::uuid,
    'team_pool_sales_2',
    '销售二部专属客户池',
    '销售二部独立客户池，仅销售二部成员与老板/管理员可见，主管可上传导入至本池。',
    true,
    50, 80, 20,
    3, 14, 3, 7,
    true,
    ARRAY['boss', 'admin', 'sales_manager', 'sales']::text[],
    t.id
FROM public.sales_teams t
WHERE t.name = '销售二部'
LIMIT 1
ON CONFLICT (code) DO UPDATE SET
    team_id = COALESCE(public.customer_pools.team_id, EXCLUDED.team_id),
    updated_at = now();

-- -----------------------------------------------------------------------------
-- 3. 团队池访问权限判定函数
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION crm_private.can_access_pool(
    p_uid          uuid,
    p_role         text,
    p_user_team_id uuid,
    p_pool_team_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE
        WHEN p_role IN ('boss', 'admin') THEN true
        WHEN p_pool_team_id IS NULL THEN true
        WHEN p_role = 'sales_manager' THEN (
            (p_user_team_id IS NOT NULL AND p_pool_team_id = p_user_team_id)
            OR EXISTS (
                SELECT 1
                FROM public.sales_teams t
                WHERE t.id = p_pool_team_id
                  AND t.manager_id = p_uid
                  AND t.is_active = true
            )
        )
        WHEN p_role = 'sales' THEN (
            p_user_team_id IS NOT NULL
            AND p_pool_team_id = p_user_team_id
        )
        ELSE false
    END;
$$;

REVOKE ALL ON FUNCTION crm_private.can_access_pool(uuid, text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION crm_private.can_access_pool(uuid, text, uuid, uuid) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 4. 更新 customer_pools 与 customers RLS 策略纳入团队池可见性隔离
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS customer_pools_select ON public.customer_pools;
CREATE POLICY customer_pools_select ON public.customer_pools
    FOR SELECT TO authenticated
    USING (
        crm_private.current_user_role() IN ('boss', 'admin')
        OR (
            is_active = true
            AND crm_private.can_access_pool(
                (SELECT auth.uid()),
                crm_private.current_user_role(),
                (SELECT up.team_id FROM public.user_profiles up WHERE up.id = (SELECT auth.uid())),
                team_id
            )
            AND (
                crm_private.current_user_role() IN ('sales_manager', 'cs')
                OR crm_private.current_user_role() = ANY(allowed_roles)
            )
        )
    );

DROP POLICY IF EXISTS customers_select ON public.customers;
CREATE POLICY customers_select ON public.customers
    FOR SELECT TO authenticated
    USING (
        deleted_at IS NULL
        AND (
            crm_private.current_user_role() IN ('boss', 'admin')
            OR owner_id = (SELECT auth.uid())
            OR (
                pool_status = 'in_pool'
                AND EXISTS (
                    SELECT 1
                    FROM public.customer_pools p
                    WHERE p.id = customers.pool_id
                      AND p.is_active = true
                      AND crm_private.can_access_pool(
                          (SELECT auth.uid()),
                          crm_private.current_user_role(),
                          (SELECT up.team_id FROM public.user_profiles up WHERE up.id = (SELECT auth.uid())),
                          p.team_id
                      )
                      AND (
                          crm_private.current_user_role() IN ('sales_manager', 'cs')
                          OR crm_private.current_user_role() = ANY(p.allowed_roles)
                      )
                )
            )
            OR (
                crm_private.current_user_role() = 'sales_manager'
                AND owner_id IS NOT NULL
                AND EXISTS (
                    SELECT 1
                    FROM public.user_profiles owner_up
                    WHERE owner_up.id = customers.owner_id
                      AND (
                          owner_up.team_id = (SELECT up.team_id FROM public.user_profiles up WHERE up.id = (SELECT auth.uid()))
                          OR owner_up.team_id IN (
                              SELECT t.id FROM public.sales_teams t
                              WHERE t.manager_id = (SELECT auth.uid()) AND t.is_active = true
                          )
                      )
                )
            )
            OR (
                crm_private.current_user_role() = 'cs'
                AND pool_status IN ('claimed', 'protected')
                AND EXISTS (
                    SELECT 1 FROM public.customer_pools p
                    WHERE p.id = customers.pool_id AND p.team_id IS NULL
                )
            )
        )
    );

-- -----------------------------------------------------------------------------
-- 5.1 升级 list_pool_customers：团队池可见性 + 跨团队私海脱敏 + 返回 pool_team_id
-- -----------------------------------------------------------------------------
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
    v_uid          uuid;
    v_role         text;
    v_user_team_id uuid;
    v_managed_ids  uuid[];
    v_page         integer := GREATEST(COALESCE(p_page, 1), 1);
    v_page_size    integer := LEAST(GREATEST(COALESCE(p_page_size, 20), 1), 100);
    v_offset       integer := (v_page - 1) * v_page_size;
    v_kw           text := NULLIF(btrim(p_keyword), '');
    v_total        bigint;
    v_items        jsonb;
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

    IF v_role IS NULL OR v_role = 'finance' THEN
        RAISE EXCEPTION 'FORBIDDEN: 当前账号无权访问公共客户池' USING ERRCODE = '42501';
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
                  AND v_user_team_id IS NOT NULL
                  AND up.team_id = v_user_team_id
            ) s
        ) INTO v_managed_ids;
    END IF;

    WITH filtered AS (
        SELECT
            c.id,
            c.tenant_id,
            c.pool_id,
            p.name AS pool_name,
            p.team_id AS pool_team_id,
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
                WHEN v_role IN ('boss', 'admin')
                     OR c.owner_id = v_uid
                     OR p.mask_phone_in_pool = false
                     OR (
                         v_role = 'sales_manager'
                         AND (
                             c.owner_id IS NULL
                             OR c.owner_id = ANY(COALESCE(v_managed_ids, ARRAY[v_uid]))
                         )
                     )
                THEN pc.phone
                ELSE public.mask_phone(pc.phone)
            END AS primary_contact_phone,
            (pc.phone IS NOT NULL AND btrim(pc.phone) <> '') AS has_phone,
            cd.cooldown_until,
            (cd.cooldown_until IS NOT NULL AND cd.cooldown_until > now()) AS in_cooldown,
            CASE
                WHEN c.pool_status = 'in_pool'
                     AND (cd.cooldown_until IS NULL OR cd.cooldown_until <= now())
                     AND p.is_active = true
                     AND v_role = ANY(p.allowed_roles)
                     AND v_role IN ('boss', 'admin', 'sales_manager', 'sales')
                     AND crm_private.can_access_pool(v_uid, v_role, v_user_team_id, p.team_id)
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
              v_role IN ('boss', 'admin')
              OR (
                  p.is_active = true
                  AND crm_private.can_access_pool(v_uid, v_role, v_user_team_id, p.team_id)
                  AND (
                      v_role IN ('sales_manager', 'cs')
                      OR v_role = ANY(p.allowed_roles)
                  )
              )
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

-- -----------------------------------------------------------------------------
-- 5.2 升级 get_pool_customer_preview：校验团队池可见性 + 返回 pool_team_id
-- -----------------------------------------------------------------------------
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
    v_uid          uuid;
    v_role         text;
    v_user_team_id uuid;
    v_managed_ids  uuid[];
    v_res          jsonb;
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

    IF v_role IS NULL OR v_role = 'finance' THEN
        RAISE EXCEPTION 'FORBIDDEN: 当前账号无权查看客户池预览' USING ERRCODE = '42501';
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
                  AND v_user_team_id IS NOT NULL
                  AND up.team_id = v_user_team_id
            ) s
        ) INTO v_managed_ids;
    END IF;

    SELECT jsonb_build_object(
        'id', c.id,
        'tenant_id', c.tenant_id,
        'pool_id', c.pool_id,
        'pool_name', p.name,
        'pool_team_id', p.team_id,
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
            WHEN v_role IN ('boss', 'admin')
                 OR c.owner_id = v_uid
                 OR p.mask_phone_in_pool = false
                 OR (
                     v_role = 'sales_manager'
                     AND (c.owner_id IS NULL OR c.owner_id = ANY(COALESCE(v_managed_ids, ARRAY[v_uid])))
                 )
            THEN pc.phone
            ELSE public.mask_phone(pc.phone)
        END,
        'has_phone', (pc.phone IS NOT NULL AND btrim(pc.phone) <> ''),
        'cooldown_until', cd.cooldown_until,
        'in_cooldown', (cd.cooldown_until IS NOT NULL AND cd.cooldown_until > now()),
        'can_claim', (
            c.pool_status = 'in_pool'
            AND (cd.cooldown_until IS NULL OR cd.cooldown_until <= now())
            AND p.is_active = true
            AND v_role = ANY(p.allowed_roles)
            AND v_role IN ('boss', 'admin', 'sales_manager', 'sales')
            AND crm_private.can_access_pool(v_uid, v_role, v_user_team_id, p.team_id)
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
          v_role IN ('boss', 'admin')
          OR c.owner_id = v_uid
          OR (
              p.is_active = true
              AND crm_private.can_access_pool(v_uid, v_role, v_user_team_id, p.team_id)
              AND (
                  v_role IN ('sales_manager', 'cs')
                  OR c.pool_status IN ('in_pool', 'claimed', 'protected')
              )
          )
      );

    RETURN v_res;
END;
$$;

REVOKE ALL ON FUNCTION public.get_pool_customer_preview(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_pool_customer_preview(uuid, uuid) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5.3 升级 claim_customers_from_pool：团队池认领权限 + 主管团队池独立额度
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
-- 5.4 升级 admin_dispatch_customers：主管严禁调度其他团队专属池中的公海客户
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

        SELECT * INTO v_pool FROM public.customer_pools p WHERE p.id = v_cust.pool_id;

        IF v_role = 'sales_manager'
           AND v_cust.owner_id IS NULL
           AND NOT crm_private.can_access_pool(v_uid, v_role, v_team_id, v_pool.team_id) THEN
            v_failed := v_failed || jsonb_build_array(jsonb_build_object(
                'customer_id', v_id,
                'company_name', v_cust.company_name,
                'code', 'TEAM_FORBIDDEN',
                'message', '仅可调度公司公海或本团队专属客户池及本团队成员客户'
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
                'message', '仅可调度公司公海或本团队专属客户池及本团队成员客户'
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
