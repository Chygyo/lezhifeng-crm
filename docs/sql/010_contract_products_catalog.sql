-- =============================================================================
-- 010: 按真实合同「1.1 本次签约采购明细」升级产品 SKU 目录
-- 说明：
--   1. 将旧版 4 个演示 SKU 标记为 is_active = false（保留记录以兼容历史合同/订阅/报表）。
--   2. 幂等写入 5 大产品类别共 8 个标准合同 SKU（is_active = true）。
-- =============================================================================

UPDATE public.products
SET is_active = false,
    updated_at = now()
WHERE sku_code IN ('lzf_bookkeeping_std', 'lzf_bookkeeping_pro', 'ai_invoice_solo', 'bundle_dual_pro');

INSERT INTO public.products (product_code, sku_code, name, billing_unit, unit_price, menu_template, description, is_active)
VALUES
    ('basic_tax', 'basic_tax_bookkeeping_filing', '基础财税服务（做账报税）', '元/户/年', 0.00,
     '["dashboard","bookkeeping_ledger","tax_withhold","tax_filing","client_accounts","billing_basic"]'::jsonb,
     '全流程智能做账与纳税申报服务。', true),
    ('basic_tax', 'basic_tax_bookkeeping_only', '基础财税服务（仅做账）', '元/户/年', 0.00,
     '["dashboard","bookkeeping_ledger","client_accounts","billing_basic"]'::jsonb,
     '仅开通智能账套与凭证记账功能。', true),
    ('basic_tax', 'basic_tax_filing_only', '基础财税服务（仅报税）', '元/户/年', 0.00,
     '["dashboard","tax_withhold","tax_filing","client_accounts","billing_basic"]'::jsonb,
     '仅开通一键批量报税与扣缴端申报功能。', true),
    ('ai_addon', 'ai_addon_enable', 'AI 增值功能（开通）', '元/户/年', 0.00,
     '["ai_addon_copilot","analytics"]'::jsonb,
     '开通 AI 智能助手、自动理票分类及财税问答增值能力。', true),
    ('zhifeng_miniapp', 'zhifeng_miniapp_std', '智蜂小程序（标准版）', '元/套（一次性）', 0.00,
     '["zhifeng_miniapp"]'::jsonb,
     '智蜂代账客户互动小程序标准版，一次性交付。', true),
    ('zhifeng_miniapp', 'zhifeng_miniapp_private', '智蜂小程序（独立部署版）', '元/套（一次性）', 0.00,
     '["zhifeng_miniapp","multi_branch"]'::jsonb,
     '支持独立品牌与私有化部署的智蜂小程序，一次性交付。', true),
    ('zcc_audit', 'zcc_risk_check', '账查查/查账通（账、税合规风险检测）', '元/户/年', 0.00,
     '["zcc_risk_scan","analytics"]'::jsonb,
     '账务与税务数据自动体检、合规风险扫描及查账报告导出。', true),
    ('ai_invoice', 'ai_invoice_batch', 'AI 开票（智能批量开票服务）', '元/户/年', 0.00,
     '["invoice_dashboard","ai_invoice_issue","ai_batch_invoice","ai_invoice_audit","wechat_bot_group","invoice_quota"]'::jsonb,
     '支持微信群机器人识别与智能批量开票服务。', true)
ON CONFLICT (sku_code) DO UPDATE SET
    product_code = EXCLUDED.product_code,
    name = EXCLUDED.name,
    billing_unit = EXCLUDED.billing_unit,
    menu_template = EXCLUDED.menu_template,
    description = EXCLUDED.description,
    is_active = true,
    updated_at = now();
