-- =============================================================================
-- 20261225000011: 同步《智算通财税软件服务报价单》最新标准单价与配套 SKU
-- =============================================================================

UPDATE public.products SET unit_price = 5000.00, updated_at = now() WHERE sku_code = 'zhifeng_miniapp_std';
UPDATE public.products SET unit_price = 30000.00, updated_at = now() WHERE sku_code = 'zhifeng_miniapp_private';

INSERT INTO public.products (product_code, sku_code, name, billing_unit, unit_price, menu_template, description, is_active)
VALUES
    ('c_end', 'c_end_basic', '乐智蜂 C 端（基础版）', '元/户/年', 698.00,
     '["dashboard","bookkeeping_ledger","tax_withhold","tax_filing"]'::jsonb,
     '一个账套，不限用户数。', true),
    ('c_end', 'c_end_ai', '乐智蜂 C 端（AI 版）', '元/户/年', 980.00,
     '["dashboard","bookkeeping_ledger","tax_withhold","tax_filing","ai_addon_copilot"]'::jsonb,
     '含 AI 智能记账，一个账套，不限用户数。', true),
    ('c_end', 'c_end_ai_miniapp', '乐智蜂 C 端（AI 版+智蜂小程序）', '元/户/年', 1980.00,
     '["dashboard","bookkeeping_ledger","tax_withhold","tax_filing","ai_addon_copilot","zhifeng_miniapp"]'::jsonb,
     '含 AI 版及智蜂小程序，一个账套，不限用户数。', true),
    ('ai_addon', 'ai_trial_2', '乐智蜂 AI 尝鲜版（2户·年）', '元/包/年', 298.00,
     '["ai_addon_copilot"]'::jsonb,
     'AI 增值功能 2 户体验包，后续采购正式版可补差额。', true),
    ('ai_addon', 'ai_trial_5', '乐智蜂 AI 尝鲜版（5户·年）', '元/包/年', 680.00,
     '["ai_addon_copilot"]'::jsonb,
     'AI 增值功能 5 户体验包，后续采购正式版可补差额。', true),
    ('agency_mgmt', 'agency_mgmt_system', '代账机构管理系统', '元/套（一次性）', 38000.00,
     '["dashboard","multi_branch","analytics"]'::jsonb,
     '一次性系统费用 38000 元，第一年免维护费。', true),
    ('agency_mgmt', 'agency_mgmt_maintenance', '代账机构管理系统维护费', '元/年', 3000.00,
     '["multi_branch"]'::jsonb,
     '每年维护费 3000 元，第一年免维护费。', true)
ON CONFLICT (sku_code) DO UPDATE SET
    product_code = EXCLUDED.product_code,
    name = EXCLUDED.name,
    billing_unit = EXCLUDED.billing_unit,
    unit_price = EXCLUDED.unit_price,
    menu_template = EXCLUDED.menu_template,
    description = EXCLUDED.description,
    is_active = true,
    updated_at = now();
