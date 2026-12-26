-- =============================================================================
-- 乐智蜂客户 CRM - 客户分级升级为「意向度等级」（010）
-- 说明：
--   向下兼容 customers.tier 字段，扩展允许值为：
--     'A' = 高意向 | 'B' = 中意向 | 'C' = 低意向 | 'D' = 无意向 | NULL = 未评估
-- =============================================================================

DO $$
DECLARE
    v_conname text;
BEGIN
    FOR v_conname IN
        SELECT conname
        FROM pg_constraint c
        JOIN pg_class t ON t.oid = c.conrelid
        JOIN pg_namespace n ON n.oid = t.relnamespace
        WHERE n.nspname = 'public'
          AND t.relname = 'customers'
          AND c.contype = 'c'
          AND pg_get_constraintdef(c.oid) ILIKE '%tier%'
    LOOP
        EXECUTE format('ALTER TABLE public.customers DROP CONSTRAINT IF EXISTS %I', v_conname);
    END LOOP;
END
$$;

ALTER TABLE public.customers
    ADD CONSTRAINT customers_tier_intention_check
    CHECK (tier IS NULL OR tier IN ('A', 'B', 'C', 'D'));
