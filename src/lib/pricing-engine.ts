import { numberToChineseRMB } from './contract-products';

export type QuoteCustomerType = 'b_end' | 'c_end';
export type QuoteOrderType = 'standard' | 'addon';
export type BasicConfigMode = 'bookkeeping_filing' | 'bookkeeping_only' | 'filing_only';
export type AiEditionMode = 'none' | 'formal' | 'trial_2' | 'trial_5';
export type AiTrialCredit = 'none' | 'trial_2' | 'trial_5';
export type CEndPlan = 'basic' | 'ai' | 'ai_miniapp';
export type MiniappEdition = 'none' | 'standard' | 'private';
export type CInvoiceTier = 'under_500' | '501_1000' | '1001_2000';
export type QuoteDiscountType =
  | 'none'
  | 'assoc_president'
  | 'assoc_secretary'
  | 'agent_50k'
  | 'agent_100k';
export type QuoteReferralType = 'none' | 'occasional' | 'hongxing';

export interface AddonTargetRef {
  subscription_id?: string | null;
  contract_no?: string | null;
  existing_qty?: number;
  existing_unit_price?: number | null;
  end_date?: string | null;
}

export interface ProratedPeriodInfo {
  valid: boolean;
  startDate: string;
  endDate: string;
  totalDays: number;
  fullMonths: number;
  extraDays: number;
  billingMonths: number;
  summaryText: string;
}

export interface QuoteInput {
  customerType: QuoteCustomerType;
  orderType?: QuoteOrderType;
  addonStartDate?: string;
  addonEndDate?: string;
  addonBaseContractNo?: string;
  addonTargetSubMap?: Record<string, AddonTargetRef>;

  // B 端配置
  bBasicEnabled: boolean;
  bBasicConfig: BasicConfigMode;
  bBasicQty: number;
  bBasicYears: number;

  bAiMode: AiEditionMode;
  bAiQty: number;
  bAiYears: number;
  bAiTrialCredit: AiTrialCredit;

  miniappEdition: MiniappEdition;
  miniappQty: number;

  zccEnabled: boolean;
  zccQty: number;
  zccYears: number;

  aiInvoiceBEnabled: boolean;
  aiInvoiceBQty: number;
  aiInvoiceBYears: number;

  agencyMgmtEnabled: boolean;
  agencyMgmtYears: number;

  // 个税端引流赠账套政策（300元/年/户，满10户赠100户，超出每户赠10户）
  referralTaxQty: number;
  applyReferralGift: boolean;

  // C 端配置
  cPlanEnabled: boolean;
  cPlan: CEndPlan;
  cPlanQty: number;
  cPlanYears: number;

  cZccEnabled: boolean;
  cZccQty: number;
  cZccYears: number;

  cAiInvoiceEnabled: boolean;
  cAiInvoiceTier: CInvoiceTier;
  cAiInvoiceQty: number;
  cAiInvoiceYears: number;

  // 折扣与返点（互斥）
  discountType: QuoteDiscountType;
  referralType: QuoteReferralType;

  // 允许微调单项单价（特批议价）
  enableCustomPrice?: boolean;
  priceOverrides?: Record<string, number>;
}

export interface QuoteLineItem {
  key: string;
  sku_code: string;
  category: string;
  name: string;
  tierLabel: string;
  unit: string;
  billing_mode: 'yearly' | 'one_time';
  qty: number;
  billedQty?: number;
  years: number | null;
  billing_months?: number | null;
  is_addon?: boolean;
  addon_target_subscription_id?: string | null;
  original_contract_unit_price?: number | null;
  unit_price: number;
  official_unit_price?: number;
  is_custom_price?: boolean;
  amount: number;
  discountable: boolean;
  note?: string;
}

export interface QuoteContractItemDraft {
  sku_code: string;
  category: string;
  config_label: string;
  unit: string;
  billing_mode: 'yearly' | 'one_time';
  qty: number;
  years: number | null;
  billing_months?: number | null;
  is_addon?: boolean;
  addon_target_subscription_id?: string | null;
  unit_price: number;
}

export interface QuoteResult {
  customerType: QuoteCustomerType;
  orderType: QuoteOrderType;
  addonPeriod: ProratedPeriodInfo | null;
  addonBaseContractNo?: string | null;
  lines: QuoteLineItem[];
  rawSubtotal: number;
  // 个税端引流政策
  referralTaxQty: number;
  referralGiftAccounts: number;
  referralAppliedGiftQty: number;
  referralEstimatedSavings: number;
  // 注 1：2000元/年起订保底
  minFloorApplicable: boolean;
  minFloorYears: number;
  minFloorRequired: number;
  bBasicAiAnnualTotal: number;
  minFloorSupplement: number;
  // 注 2：AI 尝鲜版抵扣
  trialCreditAmount: number;
  // 折前 / 折扣 / 成交总额
  preDiscountTotal: number;
  discountType: QuoteDiscountType;
  discountLabel: string;
  discountRate: number;
  discountAmount: number;
  finalTotal: number;
  finalTotalRMB: string;
  // 渠道返点（内部参考）
  referralType: QuoteReferralType;
  referralLabel: string;
  firstYearBaseForRebate: number;
  firstYearRebate: number;
  renewalAnnualBaseForRebate: number;
  renewalAnnualRebate: number;
  netFirstOrderAmount: number;
  // 转合同载荷
  contractItems: QuoteContractItemDraft[];
}

export const DISCOUNT_OPTIONS: Array<{ value: QuoteDiscountType; label: string; shortLabel: string; rate: number; desc: string }> = [
  { value: 'none', label: '标准报价（无折扣）', shortLabel: '无折扣', rate: 1, desc: '按官方阶梯价执行' },
  { value: 'assoc_president', label: '协会会长单位总部直采（5 折）', shortLabel: '会长5折', rate: 0.5, desc: '仅限向总部直接采购' },
  { value: 'assoc_secretary', label: '协会秘书长单位总部直采（6 折）', shortLabel: '秘书长6折', rate: 0.6, desc: '仅限向总部直接采购' },
  { value: 'agent_50k', label: '软件代理预充值 5 万元（5 折）', shortLabel: '代理5折', rate: 0.5, desc: '不可与协会折扣叠加' },
  { value: 'agent_100k', label: '软件代理预充值 10 万元（4 折）', shortLabel: '代理4折', rate: 0.4, desc: '不可与协会折扣叠加' },
];

export const REFERRAL_OPTIONS: Array<{ value: QuoteReferralType; label: string; firstRate: number; renewalRate: number; desc: string }> = [
  { value: 'none', label: '无渠道返点', firstRate: 0, renewalRate: 0, desc: '直销成交' },
  { value: 'occasional', label: '偶然介绍返点（首年 20%）', firstRate: 0.2, renewalRate: 0, desc: '客户首年采购返点 20%' },
  { value: 'hongxing', label: '宏兴代理人返点（首年 20% + 续费 5%）', firstRate: 0.2, renewalRate: 0.05, desc: '首年采购返 20%，客户续费返 5%' },
];

export const C_INVOICE_TIER_OPTIONS: Array<{ value: CInvoiceTier; label: string; price: number }> = [
  { value: 'under_500', label: '年开票 500 张以下', price: 300 },
  { value: '501_1000', label: '年开票 501–1000 张', price: 500 },
  { value: '1001_2000', label: '年开票 1001–2000 张', price: 1000 },
];

export const C_END_PLAN_OPTIONS: Array<{ value: CEndPlan; sku_code: string; label: string; price: number; desc: string }> = [
  { value: 'basic', sku_code: 'c_end_basic', label: '基础版', price: 698, desc: '一个账套，不限用户数' },
  { value: 'ai', sku_code: 'c_end_ai', label: 'AI 版', price: 980, desc: '含 AI 智能记账，一个账套不限用户数' },
  { value: 'ai_miniapp', sku_code: 'c_end_ai_miniapp', label: 'AI 版（加购智蜂小程序）', price: 1980, desc: '含 AI 版 + 智蜂小程序，不限用户数' },
];

export const BASIC_CONFIG_SKU_MAP: Record<BasicConfigMode, { sku_code: string; label: string }> = {
  bookkeeping_filing: { sku_code: 'basic_tax_bookkeeping_filing', label: '做账报税' },
  bookkeeping_only: { sku_code: 'basic_tax_bookkeeping_only', label: '仅做账' },
  filing_only: { sku_code: 'basic_tax_filing_only', label: '仅报税' },
};

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function parseUtcDateStr(raw: string): { y: number; m: number; d: number; ms: number } | null {
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec((raw || '').trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const ms = Date.UTC(y, mo - 1, d);
  const dt = new Date(ms);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return { y, m: mo, d, ms };
}

function lastDayOfMonthUtc(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function addMonthsClampedUtc(y: number, m: number, d: number, deltaMonths: number): number {
  const totalMonths = y * 12 + (m - 1) + deltaMonths;
  const ny = Math.floor(totalMonths / 12);
  const nm = (totalMonths % 12) + 1;
  const nd = Math.min(d, lastDayOfMonthUtc(ny, nm));
  return Date.UTC(ny, nm - 1, nd);
}

/** 精确按日历自然月计算中途增购剩余服务月数（包含起止日期，不足一自然月按 1 个月计） */
export function calcProratedMonths(startDateStr: string, endDateStr: string): ProratedPeriodInfo {
  const start = parseUtcDateStr(startDateStr);
  const end = parseUtcDateStr(endDateStr);
  if (!start || !end) {
    return {
      valid: false,
      startDate: startDateStr,
      endDate: endDateStr,
      totalDays: 0,
      fullMonths: 0,
      extraDays: 0,
      billingMonths: 0,
      summaryText: '请选择有效的增购生效日与原存量到期日',
    };
  }
  if (start.ms > end.ms) {
    return {
      valid: false,
      startDate: startDateStr,
      endDate: endDateStr,
      totalDays: 0,
      fullMonths: 0,
      extraDays: 0,
      billingMonths: 0,
      summaryText: '增购生效日不能晚于原存量到期日',
    };
  }

  const DAY_MS = 86_400_000;
  const totalDays = Math.round((end.ms - start.ms) / DAY_MS) + 1;
  const exclusiveEndUtc = end.ms + DAY_MS;

  let fullMonths = 0;
  while (fullMonths < 240 && addMonthsClampedUtc(start.y, start.m, start.d, fullMonths + 1) <= exclusiveEndUtc) {
    fullMonths += 1;
  }

  const anchorUtc = addMonthsClampedUtc(start.y, start.m, start.d, fullMonths);
  let extraDays = Math.max(0, Math.round((exclusiveEndUtc - anchorUtc) / DAY_MS));

  // 月末防抖：如 2027-01-31 ~ 2027-02-28 记整 1 个自然月，而非 1 个月零 1 天
  if (extraDays === 1 && fullMonths >= 1) {
    const endLastDay = lastDayOfMonthUtc(end.y, end.m);
    if (end.d === endLastDay && start.d > endLastDay) {
      extraDays = 0;
    }
  }

  const billingMonths = Math.max(1, fullMonths + (extraDays > 0 ? 1 : 0));
  let summaryText = '';
  if (extraDays === 0) {
    summaryText = `共 ${fullMonths} 个自然月 → 折算 ${billingMonths} 个月`;
  } else if (fullMonths === 0) {
    summaryText = `共 ${extraDays} 天（不足 1 个自然月按 1 个月计）→ 折算 1 个月`;
  } else {
    summaryText = `共 ${fullMonths} 个月零 ${extraDays} 天（不足 1 个自然月按 1 个月计）→ 折算 ${billingMonths} 个月`;
  }

  return {
    valid: true,
    startDate: startDateStr,
    endDate: endDateStr,
    totalDays,
    fullMonths,
    extraDays,
    billingMonths,
    summaryText,
  };
}

/** 1. 乐智蜂 B 端（基础版）：含个税申报 5 元/年 */
export function getBEndBasicBasePrice(qty: number): { price: number; tierLabel: string } {
  const q = Math.max(qty, 0);
  if (q >= 1001) return { price: 20, tierLabel: '1001户及以上' };
  if (q >= 501) return { price: 25, tierLabel: '501-1000户' };
  if (q >= 201) return { price: 28, tierLabel: '201-500户' };
  return { price: 30, tierLabel: '10-200户' };
}

export function getBEndBasicYearFactor(years: number): { factor: number; label: string } {
  if (years >= 3) return { factor: 0.75, label: '三年及以上 7.5 折' };
  if (years >= 2) return { factor: 0.9, label: '两年 9 折' };
  return { factor: 1, label: '1 年原价' };
}

export function getBEndBasicUnitPrice(qty: number, years = 1): { unitPrice: number; tierLabel: string; yearLabel: string; factor: number } {
  const base = getBEndBasicBasePrice(qty);
  const yr = getBEndBasicYearFactor(years);
  return {
    unitPrice: round2(base.price * yr.factor),
    tierLabel: base.tierLabel,
    yearLabel: yr.label,
    factor: yr.factor,
  };
}

/** 2. 乐智蜂 B 端（AI 版，额外收费） */
export function getBEndAiUnitPrice(qty: number): { unitPrice: number; tierLabel: string } {
  const q = Math.max(qty, 0);
  if (q >= 1001) return { unitPrice: 20, tierLabel: '1001户及以上' };
  if (q >= 501) return { unitPrice: 30, tierLabel: '501-1000户' };
  if (q >= 201) return { unitPrice: 40, tierLabel: '201-500户' };
  return { unitPrice: 50, tierLabel: '200户以下' };
}

/** 3. 乐智蜂 C 端 */
export function getCEndPackageUnitPrice(plan: CEndPlan): number {
  return C_END_PLAN_OPTIONS.find((p) => p.value === plan)?.price ?? 698;
}

/** 4. 智蜂小程序（一次性系统费） */
export function getMiniappUnitPrice(edition: MiniappEdition): number {
  if (edition === 'private') return 30000;
  if (edition === 'standard') return 5000;
  return 0;
}

/** 5. 账查查（账、税合规） */
export function getZccUnitPrice(qty: number, customerType: QuoteCustomerType): { unitPrice: number; tierLabel: string } {
  const q = Math.max(qty, 0);
  if (customerType === 'c_end' || q < 10) {
    return { unitPrice: 1980, tierLabel: customerType === 'c_end' ? 'C端统一零售价' : '1-9户统一零售价' };
  }
  if (q >= 1001) return { unitPrice: 80, tierLabel: '1001户及以上' };
  if (q >= 501) return { unitPrice: 120, tierLabel: '501-1000户' };
  if (q >= 201) return { unitPrice: 160, tierLabel: '201-500户' };
  return { unitPrice: 200, tierLabel: '10-200户' };
}

/** 6. AI 开票（B 端） */
export function getAiInvoiceBUnitPrice(qty: number): { unitPrice: number; tierLabel: string } {
  const q = Math.max(qty, 0);
  if (q >= 1001) return { unitPrice: 10, tierLabel: '1001户及以上' };
  if (q >= 501) return { unitPrice: 12, tierLabel: '501-1000户' };
  if (q >= 201) return { unitPrice: 15, tierLabel: '201-500户' };
  return { unitPrice: 18, tierLabel: '200户以下' };
}

/** 6. AI 开票（C 端） */
export function getAiInvoiceCUnitPrice(tier: CInvoiceTier): { unitPrice: number; tierLabel: string } {
  const found = C_INVOICE_TIER_OPTIONS.find((t) => t.value === tier) ?? C_INVOICE_TIER_OPTIONS[0];
  return { unitPrice: found.price, tierLabel: found.label };
}

/** 合同页按 SKU 自动匹配官方阶梯单价 */
export function getAutoUnitPriceForContractSku(
  skuCode: string,
  qty: number,
  years: number | null | undefined,
): number | null {
  const q = Math.max(Number(qty) || 1, 1);
  const y = Math.max(Number(years) || 1, 0.5);
  switch (skuCode) {
    case 'basic_tax_bookkeeping_filing':
    case 'basic_tax_bookkeeping_only':
    case 'basic_tax_filing_only':
      return getBEndBasicUnitPrice(q, y).unitPrice;
    case 'ai_addon_enable':
      return getBEndAiUnitPrice(q).unitPrice;
    case 'ai_trial_2':
      return 298;
    case 'ai_trial_5':
      return 680;
    case 'zhifeng_miniapp_std':
      return 5000;
    case 'zhifeng_miniapp_private':
      return 30000;
    case 'zcc_risk_check':
      return getZccUnitPrice(q, 'b_end').unitPrice;
    case 'ai_invoice_batch':
      return getAiInvoiceBUnitPrice(q).unitPrice;
    case 'c_end_basic':
      return 698;
    case 'c_end_ai':
      return 980;
    case 'c_end_ai_miniapp':
      return 1980;
    case 'agency_mgmt_system':
      return 38000;
    case 'agency_mgmt_maintenance':
      return 3000;
    default:
      return null;
  }
}

export function createDefaultQuoteInput(customerType: QuoteCustomerType = 'b_end'): QuoteInput {
  return {
    customerType,
    orderType: 'standard',
    addonStartDate: '',
    addonEndDate: '',
    addonBaseContractNo: '',
    addonTargetSubMap: {},
    bBasicEnabled: true,
    bBasicConfig: 'bookkeeping_filing',
    bBasicQty: 100,
    bBasicYears: 1,

    bAiMode: 'none',
    bAiQty: 100,
    bAiYears: 1,
    bAiTrialCredit: 'none',

    miniappEdition: 'none',
    miniappQty: 1,

    zccEnabled: false,
    zccQty: 50,
    zccYears: 1,

    aiInvoiceBEnabled: false,
    aiInvoiceBQty: 100,
    aiInvoiceBYears: 1,

    agencyMgmtEnabled: false,
    agencyMgmtYears: 1,

    referralTaxQty: 0,
    applyReferralGift: true,

    cPlanEnabled: true,
    cPlan: 'basic',
    cPlanQty: 1,
    cPlanYears: 1,

    cZccEnabled: false,
    cZccQty: 1,
    cZccYears: 1,

    cAiInvoiceEnabled: false,
    cAiInvoiceTier: 'under_500',
    cAiInvoiceQty: 1,
    cAiInvoiceYears: 1,

    discountType: 'none',
    referralType: 'none',

    enableCustomPrice: false,
    priceOverrides: {},
  };
}

/** 完整报价单自动计算主函数 */
export function calculateQuote(input: QuoteInput): QuoteResult {
  const lines: QuoteLineItem[] = [];
  const contractItems: QuoteContractItemDraft[] = [];

  const isAddon = input.orderType === 'addon';
  const addonPeriod = isAddon
    ? calcProratedMonths(input.addonStartDate || '', input.addonEndDate || '')
    : null;
  const addonMonths = addonPeriod?.valid ? addonPeriod.billingMonths : 1;
  const addonBaseContractNo = isAddon ? (input.addonBaseContractNo?.trim() || null) : null;

  const getAddonRef = (key: string): AddonTargetRef | undefined =>
    isAddon ? input.addonTargetSubMap?.[key] : undefined;

  const formatAddonNote = (unitPrice: number, ref?: AddonTargetRef, baseNote?: string) => {
    const parts: string[] = [`按月折算（¥${unitPrice.toLocaleString()}/年 ÷ 12 × ${addonMonths}个月）`];
    if (ref?.existing_unit_price && ref.existing_unit_price > 0) {
      parts.push(`沿用原合同${ref.contract_no ? ` ${ref.contract_no}` : ''} 单价`);
    }
    if (baseNote) parts.push(baseNote);
    return parts.join(' · ');
  };

  const resolveUnitPrice = (key: string, officialPrice: number) => {
    const rawOverride = input.enableCustomPrice ? input.priceOverrides?.[key] : undefined;
    if (typeof rawOverride === 'number' && Number.isFinite(rawOverride) && rawOverride >= 0) {
      const unitPrice = round2(rawOverride);
      return {
        unitPrice,
        officialUnitPrice: officialPrice,
        isCustom: Math.abs(unitPrice - round2(officialPrice)) > 1e-6,
      };
    }
    return {
      unitPrice: officialPrice,
      officialUnitPrice: officialPrice,
      isCustom: false,
    };
  };

  const withCustomNote = (baseNote: string | undefined, resolved: { officialUnitPrice: number; isCustom: boolean }) => {
    if (!resolved.isCustom) return baseNote;
    const tag = `特批调价（参考¥${resolved.officialUnitPrice.toLocaleString()}）`;
    return baseNote ? `${baseNote} · ${tag}` : tag;
  };

  // 个税端引流赠账套：仅新签/续费生效
  const referralTaxQty = isAddon ? 0 : Math.max(Math.floor(Number(input.referralTaxQty) || 0), 0);
  const referralGiftAccounts = referralTaxQty >= 10 ? referralTaxQty * 10 : 0;
  let referralAppliedGiftQty = 0;
  let referralEstimatedSavings = 0;

  let bBasicAnnualAmount = 0;
  let bAiFormalAnnualAmount = 0;
  let bBasicOrAiYears = 0;
  let hasBBasicOrFormalAi = false;

  // 记录首年基数与续费年基数（用于返点测算）
  let firstYearSubtotalRaw = 0;
  let renewalAnnualSubtotalRaw = 0;

  if (input.customerType === 'b_end') {
    // 1. 乐智蜂 B 端（基础版）
    if (input.bBasicEnabled && input.bBasicQty > 0) {
      const qty = Math.max(Math.round(input.bBasicQty), 1);
      const years = Math.max(Number(input.bBasicYears) || 1, 1);
      const cfg = BASIC_CONFIG_SKU_MAP[input.bBasicConfig];
      if (isAddon) {
        const ref = getAddonRef('b_basic');
        const officialBase = getBEndBasicBasePrice(qty);
        const origPrice = ref?.existing_unit_price && ref.existing_unit_price > 0 ? round2(ref.existing_unit_price) : null;
        const baseAnnualPrice = origPrice ?? officialBase.price;
        const resolved = resolveUnitPrice('b_basic', baseAnnualPrice);
        const amount = round2((resolved.unitPrice / 12) * addonMonths * qty);
        firstYearSubtotalRaw += amount;
        renewalAnnualSubtotalRaw += round2(resolved.unitPrice * qty);

        lines.push({
          key: 'b_basic',
          sku_code: cfg.sku_code,
          category: '基础财税服务',
          name: `基础财税服务（${cfg.label}）`,
          tierLabel: origPrice !== null ? '沿用原合同价' : officialBase.tierLabel,
          unit: '户',
          billing_mode: 'yearly',
          qty,
          years: null,
          billing_months: addonMonths,
          is_addon: true,
          addon_target_subscription_id: ref?.subscription_id ?? null,
          original_contract_unit_price: origPrice,
          unit_price: resolved.unitPrice,
          official_unit_price: resolved.officialUnitPrice,
          is_custom_price: resolved.isCustom,
          amount,
          discountable: true,
          note: withCustomNote(formatAddonNote(resolved.unitPrice, ref), resolved),
        });
        contractItems.push({
          sku_code: cfg.sku_code,
          category: '基础财税服务',
          config_label: cfg.label,
          unit: '户',
          billing_mode: 'yearly',
          qty,
          years: null,
          billing_months: addonMonths,
          is_addon: true,
          addon_target_subscription_id: ref?.subscription_id ?? null,
          unit_price: resolved.unitPrice,
        });
      } else {
        const pricing = getBEndBasicUnitPrice(qty, years);
        const resolved = resolveUnitPrice('b_basic', pricing.unitPrice);
        const fullAmount = round2(qty * years * resolved.unitPrice);

        let amount = fullAmount;
        let note = `含个税申报5元/年 · ${pricing.yearLabel}`;
        if (input.applyReferralGift && referralGiftAccounts > 0) {
          referralAppliedGiftQty = Math.min(referralGiftAccounts, qty);
          referralEstimatedSavings = round2(referralAppliedGiftQty * resolved.unitPrice);
          amount = round2(Math.max(fullAmount - referralEstimatedSavings, 0));
          note += ` · 已抵扣首年引流赠账套 ${referralAppliedGiftQty} 户 (-¥${referralEstimatedSavings.toLocaleString()})`;
        }
        note = withCustomNote(note, resolved) || note;

        hasBBasicOrFormalAi = true;
        bBasicOrAiYears = Math.max(bBasicOrAiYears, years);
        bBasicAnnualAmount = round2(qty * resolved.unitPrice);
        firstYearSubtotalRaw += round2(qty * resolved.unitPrice - referralEstimatedSavings);
        renewalAnnualSubtotalRaw += bBasicAnnualAmount;

        lines.push({
          key: 'b_basic',
          sku_code: cfg.sku_code,
          category: '基础财税服务',
          name: `基础财税服务（${cfg.label}）`,
          tierLabel: pricing.tierLabel,
          unit: '户',
          billing_mode: 'yearly',
          qty,
          billedQty: Math.max(qty - referralAppliedGiftQty, 0),
          years,
          unit_price: resolved.unitPrice,
          official_unit_price: resolved.officialUnitPrice,
          is_custom_price: resolved.isCustom,
          amount,
          discountable: true,
          note,
        });

        contractItems.push({
          sku_code: cfg.sku_code,
          category: '基础财税服务',
          config_label: cfg.label,
          unit: '户',
          billing_mode: 'yearly',
          qty,
          years,
          unit_price: resolved.unitPrice,
        });
      }
    }

    // 2. 乐智蜂 B 端（AI 版 / 尝鲜版）
    if (input.bAiMode === 'formal' && input.bAiQty > 0) {
      const qty = Math.max(Math.round(input.bAiQty), 1);
      const years = Math.max(Number(input.bAiYears) || 1, 1);
      const pricing = getBEndAiUnitPrice(qty);
      if (isAddon) {
        const ref = getAddonRef('b_ai_formal');
        const origPrice = ref?.existing_unit_price && ref.existing_unit_price > 0 ? round2(ref.existing_unit_price) : null;
        const resolved = resolveUnitPrice('b_ai_formal', origPrice ?? pricing.unitPrice);
        const amount = round2((resolved.unitPrice / 12) * addonMonths * qty);
        firstYearSubtotalRaw += amount;
        renewalAnnualSubtotalRaw += round2(resolved.unitPrice * qty);

        lines.push({
          key: 'b_ai_formal',
          sku_code: 'ai_addon_enable',
          category: 'AI 增值功能',
          name: 'AI 增值功能（开通）',
          tierLabel: origPrice !== null ? '沿用原合同价' : pricing.tierLabel,
          unit: '户',
          billing_mode: 'yearly',
          qty,
          years: null,
          billing_months: addonMonths,
          is_addon: true,
          addon_target_subscription_id: ref?.subscription_id ?? null,
          original_contract_unit_price: origPrice,
          unit_price: resolved.unitPrice,
          official_unit_price: resolved.officialUnitPrice,
          is_custom_price: resolved.isCustom,
          amount,
          discountable: true,
          note: withCustomNote(formatAddonNote(resolved.unitPrice, ref), resolved),
        });
        contractItems.push({
          sku_code: 'ai_addon_enable',
          category: 'AI 增值功能',
          config_label: '开通',
          unit: '户',
          billing_mode: 'yearly',
          qty,
          years: null,
          billing_months: addonMonths,
          is_addon: true,
          addon_target_subscription_id: ref?.subscription_id ?? null,
          unit_price: resolved.unitPrice,
        });
      } else {
        const resolved = resolveUnitPrice('b_ai_formal', pricing.unitPrice);
        const amount = round2(qty * years * resolved.unitPrice);

        hasBBasicOrFormalAi = true;
        bBasicOrAiYears = Math.max(bBasicOrAiYears, years);
        bAiFormalAnnualAmount = round2(qty * resolved.unitPrice);
        firstYearSubtotalRaw += bAiFormalAnnualAmount;
        renewalAnnualSubtotalRaw += bAiFormalAnnualAmount;

        lines.push({
          key: 'b_ai_formal',
          sku_code: 'ai_addon_enable',
          category: 'AI 增值功能',
          name: 'AI 增值功能（开通）',
          tierLabel: pricing.tierLabel,
          unit: '户',
          billing_mode: 'yearly',
          qty,
          years,
          unit_price: resolved.unitPrice,
          official_unit_price: resolved.officialUnitPrice,
          is_custom_price: resolved.isCustom,
          amount,
          discountable: true,
          note: withCustomNote('B端 AI 版额外收费', resolved),
        });

        contractItems.push({
          sku_code: 'ai_addon_enable',
          category: 'AI 增值功能',
          config_label: '开通',
          unit: '户',
          billing_mode: 'yearly',
          qty,
          years,
          unit_price: resolved.unitPrice,
        });
      }
    } else if (!isAddon && (input.bAiMode === 'trial_2' || input.bAiMode === 'trial_5')) {
      const is5 = input.bAiMode === 'trial_5';
      const officialPrice = is5 ? 680 : 298;
      const resolved = resolveUnitPrice('b_ai_trial', officialPrice);
      const skuCode = is5 ? 'ai_trial_5' : 'ai_trial_2';
      const label = is5 ? 'AI 尝鲜版（5户·年）' : 'AI 尝鲜版（2户·年）';
      firstYearSubtotalRaw += resolved.unitPrice;
      lines.push({
        key: 'b_ai_trial',
        sku_code: skuCode,
        category: 'AI 增值功能',
        name: label,
        tierLabel: '体验包',
        unit: '包',
        billing_mode: 'yearly',
        qty: 1,
        years: 1,
        unit_price: resolved.unitPrice,
        official_unit_price: resolved.officialUnitPrice,
        is_custom_price: resolved.isCustom,
        amount: resolved.unitPrice,
        discountable: true,
        note: withCustomNote('后续采购正式版可补差额（注2）', resolved),
      });
      contractItems.push({
        sku_code: skuCode,
        category: 'AI 增值功能',
        config_label: is5 ? '尝鲜版 5户·年' : '尝鲜版 2户·年',
        unit: '包',
        billing_mode: 'yearly',
        qty: 1,
        years: 1,
        unit_price: resolved.unitPrice,
      });
    }

    // 4. 智蜂小程序（一次性收费，不按月折算）
    if (input.miniappEdition !== 'none') {
      const isPrivate = input.miniappEdition === 'private';
      const qty = Math.max(Math.round(input.miniappQty || 1), 1);
      const officialPrice = getMiniappUnitPrice(input.miniappEdition);
      const resolved = resolveUnitPrice('miniapp', officialPrice);
      const amount = round2(qty * resolved.unitPrice);
      const skuCode = isPrivate ? 'zhifeng_miniapp_private' : 'zhifeng_miniapp_std';
      const editionLabel = isPrivate ? '独立部署版' : '标准版';
      firstYearSubtotalRaw += amount;

      lines.push({
        key: 'miniapp',
        sku_code: skuCode,
        category: '智蜂小程序',
        name: `智蜂小程序（${editionLabel}）`,
        tierLabel: isPrivate ? 'OEM/私有化部署' : '统一品牌配置',
        unit: '套',
        billing_mode: 'one_time',
        qty,
        years: null,
        is_addon: false,
        unit_price: resolved.unitPrice,
        official_unit_price: resolved.officialUnitPrice,
        is_custom_price: resolved.isCustom,
        amount,
        discountable: true,
        note: withCustomNote(
          isAddon ? '一次性收费，不按月折算' : '一次性系统费用；后续户数需另按基础+AI支付',
          resolved,
        ),
      });

      contractItems.push({
        sku_code: skuCode,
        category: '智蜂小程序',
        config_label: editionLabel,
        unit: '套',
        billing_mode: 'one_time',
        qty,
        years: null,
        is_addon: false,
        unit_price: resolved.unitPrice,
      });
    }

    // 5. 账查查（B 端）
    if (input.zccEnabled && input.zccQty > 0) {
      const qty = Math.max(Math.round(input.zccQty), 1);
      const years = Math.max(Number(input.zccYears) || 1, 1);
      const pricing = getZccUnitPrice(qty, 'b_end');
      if (isAddon) {
        const ref = getAddonRef('zcc_b');
        const origPrice = ref?.existing_unit_price && ref.existing_unit_price > 0 ? round2(ref.existing_unit_price) : null;
        const resolved = resolveUnitPrice('zcc_b', origPrice ?? pricing.unitPrice);
        const amount = round2((resolved.unitPrice / 12) * addonMonths * qty);
        firstYearSubtotalRaw += amount;
        renewalAnnualSubtotalRaw += round2(resolved.unitPrice * qty);

        lines.push({
          key: 'zcc_b',
          sku_code: 'zcc_risk_check',
          category: '账查查/查账通',
          name: '账查查/查账通（账、税合规风险检测）',
          tierLabel: origPrice !== null ? '沿用原合同价' : pricing.tierLabel,
          unit: '户',
          billing_mode: 'yearly',
          qty,
          years: null,
          billing_months: addonMonths,
          is_addon: true,
          addon_target_subscription_id: ref?.subscription_id ?? null,
          original_contract_unit_price: origPrice,
          unit_price: resolved.unitPrice,
          official_unit_price: resolved.officialUnitPrice,
          is_custom_price: resolved.isCustom,
          amount,
          discountable: true,
          note: withCustomNote(formatAddonNote(resolved.unitPrice, ref), resolved),
        });
        contractItems.push({
          sku_code: 'zcc_risk_check',
          category: '账查查/查账通',
          config_label: '账、税合规风险检测',
          unit: '户',
          billing_mode: 'yearly',
          qty,
          years: null,
          billing_months: addonMonths,
          is_addon: true,
          addon_target_subscription_id: ref?.subscription_id ?? null,
          unit_price: resolved.unitPrice,
        });
      } else {
        const resolved = resolveUnitPrice('zcc_b', pricing.unitPrice);
        const amount = round2(qty * years * resolved.unitPrice);
        firstYearSubtotalRaw += round2(qty * resolved.unitPrice);
        renewalAnnualSubtotalRaw += round2(qty * resolved.unitPrice);

        lines.push({
          key: 'zcc_b',
          sku_code: 'zcc_risk_check',
          category: '账查查/查账通',
          name: '账查查/查账通（账、税合规风险检测）',
          tierLabel: pricing.tierLabel,
          unit: '户',
          billing_mode: 'yearly',
          qty,
          years,
          unit_price: resolved.unitPrice,
          official_unit_price: resolved.officialUnitPrice,
          is_custom_price: resolved.isCustom,
          amount,
          discountable: true,
          note: withCustomNote(undefined, resolved),
        });

        contractItems.push({
          sku_code: 'zcc_risk_check',
          category: '账查查/查账通',
          config_label: '账、税合规风险检测',
          unit: '户',
          billing_mode: 'yearly',
          qty,
          years,
          unit_price: resolved.unitPrice,
        });
      }
    }

    // 6. AI 开票（B 端）
    if (input.aiInvoiceBEnabled && input.aiInvoiceBQty > 0) {
      const qty = Math.max(Math.round(input.aiInvoiceBQty), 1);
      const years = Math.max(Number(input.aiInvoiceBYears) || 1, 1);
      const pricing = getAiInvoiceBUnitPrice(qty);
      if (isAddon) {
        const ref = getAddonRef('ai_invoice_b');
        const origPrice = ref?.existing_unit_price && ref.existing_unit_price > 0 ? round2(ref.existing_unit_price) : null;
        const resolved = resolveUnitPrice('ai_invoice_b', origPrice ?? pricing.unitPrice);
        const amount = round2((resolved.unitPrice / 12) * addonMonths * qty);
        firstYearSubtotalRaw += amount;
        renewalAnnualSubtotalRaw += round2(resolved.unitPrice * qty);

        lines.push({
          key: 'ai_invoice_b',
          sku_code: 'ai_invoice_batch',
          category: 'AI 开票',
          name: 'AI 开票（智能批量开票服务）',
          tierLabel: origPrice !== null ? '沿用原合同价' : pricing.tierLabel,
          unit: '户',
          billing_mode: 'yearly',
          qty,
          years: null,
          billing_months: addonMonths,
          is_addon: true,
          addon_target_subscription_id: ref?.subscription_id ?? null,
          original_contract_unit_price: origPrice,
          unit_price: resolved.unitPrice,
          official_unit_price: resolved.officialUnitPrice,
          is_custom_price: resolved.isCustom,
          amount,
          discountable: true,
          note: withCustomNote(formatAddonNote(resolved.unitPrice, ref), resolved),
        });
        contractItems.push({
          sku_code: 'ai_invoice_batch',
          category: 'AI 开票',
          config_label: '智能批量开票服务',
          unit: '户',
          billing_mode: 'yearly',
          qty,
          years: null,
          billing_months: addonMonths,
          is_addon: true,
          addon_target_subscription_id: ref?.subscription_id ?? null,
          unit_price: resolved.unitPrice,
        });
      } else {
        const resolved = resolveUnitPrice('ai_invoice_b', pricing.unitPrice);
        const amount = round2(qty * years * resolved.unitPrice);
        firstYearSubtotalRaw += round2(qty * resolved.unitPrice);
        renewalAnnualSubtotalRaw += round2(qty * resolved.unitPrice);

        lines.push({
          key: 'ai_invoice_b',
          sku_code: 'ai_invoice_batch',
          category: 'AI 开票',
          name: 'AI 开票（智能批量开票服务）',
          tierLabel: pricing.tierLabel,
          unit: '户',
          billing_mode: 'yearly',
          qty,
          years,
          unit_price: resolved.unitPrice,
          official_unit_price: resolved.officialUnitPrice,
          is_custom_price: resolved.isCustom,
          amount,
          discountable: true,
          note: withCustomNote(undefined, resolved),
        });

        contractItems.push({
          sku_code: 'ai_invoice_batch',
          category: 'AI 开票',
          config_label: '智能批量开票服务',
          unit: '户',
          billing_mode: 'yearly',
          qty,
          years,
          unit_price: resolved.unitPrice,
        });
      }
    }

    // 7. 代账机构管理系统（仅新签/续费）
    if (!isAddon && input.agencyMgmtEnabled) {
      const years = Math.max(Math.round(input.agencyMgmtYears || 1), 1);
      const maintYears = Math.max(years - 1, 0);
      const sysResolved = resolveUnitPrice('agency_mgmt_sys', 38000);
      const maintResolved = resolveUnitPrice('agency_mgmt_maint', 3000);
      firstYearSubtotalRaw += sysResolved.unitPrice;
      renewalAnnualSubtotalRaw += maintResolved.unitPrice;

      lines.push({
        key: 'agency_mgmt_sys',
        sku_code: 'agency_mgmt_system',
        category: '代账机构管理系统',
        name: '代账机构管理系统',
        tierLabel: '一次性系统费',
        unit: '套',
        billing_mode: 'one_time',
        qty: 1,
        years: null,
        unit_price: sysResolved.unitPrice,
        official_unit_price: sysResolved.officialUnitPrice,
        is_custom_price: sysResolved.isCustom,
        amount: sysResolved.unitPrice,
        discountable: true,
        note: withCustomNote('第一年免维护费', sysResolved),
      });
      contractItems.push({
        sku_code: 'agency_mgmt_system',
        category: '代账机构管理系统',
        config_label: '一次性系统费（首年免维护）',
        unit: '套',
        billing_mode: 'one_time',
        qty: 1,
        years: null,
        unit_price: sysResolved.unitPrice,
      });

      if (maintYears > 0) {
        const maintAmount = round2(maintYears * maintResolved.unitPrice);
        lines.push({
          key: 'agency_mgmt_maint',
          sku_code: 'agency_mgmt_maintenance',
          category: '代账机构管理系统',
          name: '代账机构管理系统维护费',
          tierLabel: `第2～${years}年`,
          unit: '套',
          billing_mode: 'yearly',
          qty: 1,
          years: maintYears,
          unit_price: maintResolved.unitPrice,
          official_unit_price: maintResolved.officialUnitPrice,
          is_custom_price: maintResolved.isCustom,
          amount: maintAmount,
          discountable: true,
          note: withCustomNote('每年 3000 元，首年已免除', maintResolved),
        });
        contractItems.push({
          sku_code: 'agency_mgmt_maintenance',
          category: '代账机构管理系统',
          config_label: '年度系统维护费',
          unit: '套',
          billing_mode: 'yearly',
          qty: 1,
          years: maintYears,
          unit_price: maintResolved.unitPrice,
        });
      }
    }
  } else {
    // C 端报价计算
    if (input.cPlanEnabled && input.cPlanQty > 0) {
      const planOpt = C_END_PLAN_OPTIONS.find((p) => p.value === input.cPlan) ?? C_END_PLAN_OPTIONS[0];
      const qty = Math.max(Math.round(input.cPlanQty), 1);
      const years = Math.max(Number(input.cPlanYears) || 1, 1);
      if (isAddon) {
        const ref = getAddonRef('c_plan');
        const origPrice = ref?.existing_unit_price && ref.existing_unit_price > 0 ? round2(ref.existing_unit_price) : null;
        const resolved = resolveUnitPrice('c_plan', origPrice ?? planOpt.price);
        const amount = round2((resolved.unitPrice / 12) * addonMonths * qty);
        firstYearSubtotalRaw += amount;
        renewalAnnualSubtotalRaw += round2(resolved.unitPrice * qty);

        lines.push({
          key: 'c_plan',
          sku_code: planOpt.sku_code,
          category: '乐智蜂 C 端',
          name: `乐智蜂 C 端（${planOpt.label}）`,
          tierLabel: origPrice !== null ? '沿用原合同价' : planOpt.desc,
          unit: '户',
          billing_mode: 'yearly',
          qty,
          years: null,
          billing_months: addonMonths,
          is_addon: true,
          addon_target_subscription_id: ref?.subscription_id ?? null,
          original_contract_unit_price: origPrice,
          unit_price: resolved.unitPrice,
          official_unit_price: resolved.officialUnitPrice,
          is_custom_price: resolved.isCustom,
          amount,
          discountable: true,
          note: withCustomNote(formatAddonNote(resolved.unitPrice, ref), resolved),
        });
        contractItems.push({
          sku_code: planOpt.sku_code,
          category: '乐智蜂 C 端',
          config_label: planOpt.label,
          unit: '户',
          billing_mode: 'yearly',
          qty,
          years: null,
          billing_months: addonMonths,
          is_addon: true,
          addon_target_subscription_id: ref?.subscription_id ?? null,
          unit_price: resolved.unitPrice,
        });
      } else {
        const resolved = resolveUnitPrice('c_plan', planOpt.price);
        const amount = round2(qty * years * resolved.unitPrice);
        firstYearSubtotalRaw += round2(qty * resolved.unitPrice);
        renewalAnnualSubtotalRaw += round2(qty * resolved.unitPrice);

        lines.push({
          key: 'c_plan',
          sku_code: planOpt.sku_code,
          category: '乐智蜂 C 端',
          name: `乐智蜂 C 端（${planOpt.label}）`,
          tierLabel: planOpt.desc,
          unit: '户',
          billing_mode: 'yearly',
          qty,
          years,
          unit_price: resolved.unitPrice,
          official_unit_price: resolved.officialUnitPrice,
          is_custom_price: resolved.isCustom,
          amount,
          discountable: true,
          note: withCustomNote(undefined, resolved),
        });

        contractItems.push({
          sku_code: planOpt.sku_code,
          category: '乐智蜂 C 端',
          config_label: planOpt.label,
          unit: '户',
          billing_mode: 'yearly',
          qty,
          years,
          unit_price: resolved.unitPrice,
        });
      }
    }

    if (input.cZccEnabled && input.cZccQty > 0) {
      const qty = Math.max(Math.round(input.cZccQty), 1);
      const years = Math.max(Number(input.cZccYears) || 1, 1);
      const pricing = getZccUnitPrice(qty, 'c_end');
      if (isAddon) {
        const ref = getAddonRef('zcc_c');
        const origPrice = ref?.existing_unit_price && ref.existing_unit_price > 0 ? round2(ref.existing_unit_price) : null;
        const resolved = resolveUnitPrice('zcc_c', origPrice ?? pricing.unitPrice);
        const amount = round2((resolved.unitPrice / 12) * addonMonths * qty);
        firstYearSubtotalRaw += amount;
        renewalAnnualSubtotalRaw += round2(resolved.unitPrice * qty);

        lines.push({
          key: 'zcc_c',
          sku_code: 'zcc_risk_check',
          category: '账查查/查账通',
          name: '账查查/查账通（账、税合规风险检测）',
          tierLabel: origPrice !== null ? '沿用原合同价' : pricing.tierLabel,
          unit: '户',
          billing_mode: 'yearly',
          qty,
          years: null,
          billing_months: addonMonths,
          is_addon: true,
          addon_target_subscription_id: ref?.subscription_id ?? null,
          original_contract_unit_price: origPrice,
          unit_price: resolved.unitPrice,
          official_unit_price: resolved.officialUnitPrice,
          is_custom_price: resolved.isCustom,
          amount,
          discountable: true,
          note: withCustomNote(formatAddonNote(resolved.unitPrice, ref), resolved),
        });
        contractItems.push({
          sku_code: 'zcc_risk_check',
          category: '账查查/查账通',
          config_label: 'C端统一零售价',
          unit: '户',
          billing_mode: 'yearly',
          qty,
          years: null,
          billing_months: addonMonths,
          is_addon: true,
          addon_target_subscription_id: ref?.subscription_id ?? null,
          unit_price: resolved.unitPrice,
        });
      } else {
        const resolved = resolveUnitPrice('zcc_c', pricing.unitPrice);
        const amount = round2(qty * years * resolved.unitPrice);
        firstYearSubtotalRaw += round2(qty * resolved.unitPrice);
        renewalAnnualSubtotalRaw += round2(qty * resolved.unitPrice);

        lines.push({
          key: 'zcc_c',
          sku_code: 'zcc_risk_check',
          category: '账查查/查账通',
          name: '账查查/查账通（账、税合规风险检测）',
          tierLabel: pricing.tierLabel,
          unit: '户',
          billing_mode: 'yearly',
          qty,
          years,
          unit_price: resolved.unitPrice,
          official_unit_price: resolved.officialUnitPrice,
          is_custom_price: resolved.isCustom,
          amount,
          discountable: true,
          note: withCustomNote(undefined, resolved),
        });

        contractItems.push({
          sku_code: 'zcc_risk_check',
          category: '账查查/查账通',
          config_label: 'C端统一零售价',
          unit: '户',
          billing_mode: 'yearly',
          qty,
          years,
          unit_price: resolved.unitPrice,
        });
      }
    }

    if (input.cAiInvoiceEnabled && input.cAiInvoiceQty > 0) {
      const qty = Math.max(Math.round(input.cAiInvoiceQty), 1);
      const years = Math.max(Number(input.cAiInvoiceYears) || 1, 1);
      const pricing = getAiInvoiceCUnitPrice(input.cAiInvoiceTier);
      if (isAddon) {
        const ref = getAddonRef('ai_invoice_c');
        const origPrice = ref?.existing_unit_price && ref.existing_unit_price > 0 ? round2(ref.existing_unit_price) : null;
        const resolved = resolveUnitPrice('ai_invoice_c', origPrice ?? pricing.unitPrice);
        const amount = round2((resolved.unitPrice / 12) * addonMonths * qty);
        firstYearSubtotalRaw += amount;
        renewalAnnualSubtotalRaw += round2(resolved.unitPrice * qty);

        lines.push({
          key: 'ai_invoice_c',
          sku_code: 'ai_invoice_batch',
          category: 'AI 开票',
          name: `AI 开票（C端 · ${pricing.tierLabel}）`,
          tierLabel: origPrice !== null ? '沿用原合同价' : pricing.tierLabel,
          unit: '户',
          billing_mode: 'yearly',
          qty,
          years: null,
          billing_months: addonMonths,
          is_addon: true,
          addon_target_subscription_id: ref?.subscription_id ?? null,
          original_contract_unit_price: origPrice,
          unit_price: resolved.unitPrice,
          official_unit_price: resolved.officialUnitPrice,
          is_custom_price: resolved.isCustom,
          amount,
          discountable: true,
          note: withCustomNote(formatAddonNote(resolved.unitPrice, ref), resolved),
        });
        contractItems.push({
          sku_code: 'ai_invoice_batch',
          category: 'AI 开票',
          config_label: `C端 ${pricing.tierLabel}`,
          unit: '户',
          billing_mode: 'yearly',
          qty,
          years: null,
          billing_months: addonMonths,
          is_addon: true,
          addon_target_subscription_id: ref?.subscription_id ?? null,
          unit_price: resolved.unitPrice,
        });
      } else {
        const resolved = resolveUnitPrice('ai_invoice_c', pricing.unitPrice);
        const amount = round2(qty * years * resolved.unitPrice);
        firstYearSubtotalRaw += round2(qty * resolved.unitPrice);
        renewalAnnualSubtotalRaw += round2(qty * resolved.unitPrice);

        lines.push({
          key: 'ai_invoice_c',
          sku_code: 'ai_invoice_batch',
          category: 'AI 开票',
          name: `AI 开票（C端 · ${pricing.tierLabel}）`,
          tierLabel: pricing.tierLabel,
          unit: '户',
          billing_mode: 'yearly',
          qty,
          years,
          unit_price: resolved.unitPrice,
          official_unit_price: resolved.officialUnitPrice,
          is_custom_price: resolved.isCustom,
          amount,
          discountable: true,
          note: withCustomNote(undefined, resolved),
        });

        contractItems.push({
          sku_code: 'ai_invoice_batch',
          category: 'AI 开票',
          config_label: `C端 ${pricing.tierLabel}`,
          unit: '户',
          billing_mode: 'yearly',
          qty,
          years,
          unit_price: resolved.unitPrice,
        });
      }
    }
  }

  const rawSubtotal = round2(lines.reduce((s, item) => s + item.amount, 0));

  // 注 1：B 端基础版与 AI 正式版单独或合并采购，均 2000 元/年起（中途增购不触发）
  const bBasicAiAnnualTotal = round2(bBasicAnnualAmount + bAiFormalAnnualAmount);
  const minFloorYears = !isAddon && hasBBasicOrFormalAi ? Math.max(bBasicOrAiYears, 1) : 0;
  const minFloorRequired = !isAddon && hasBBasicOrFormalAi ? round2(2000 * minFloorYears) : 0;
  const bBasicAiCombined = round2(
    (lines.find((l) => l.key === 'b_basic')?.amount ?? 0) +
    (lines.find((l) => l.key === 'b_ai_formal')?.amount ?? 0),
  );
  const minFloorSupplement =
    !isAddon && hasBBasicOrFormalAi && bBasicAiCombined < minFloorRequired
      ? round2(minFloorRequired - bBasicAiCombined)
      : 0;

  if (minFloorSupplement > 0) {
    firstYearSubtotalRaw += round2(Math.max(2000 - bBasicAiAnnualTotal, 0));
    renewalAnnualSubtotalRaw += round2(Math.max(2000 - bBasicAiAnnualTotal, 0));
  }

  // 注 2：已购 AI 尝鲜版抵扣（中途增购不触发）
  let trialCreditAmount = 0;
  if (!isAddon && input.customerType === 'b_end' && hasBBasicOrFormalAi) {
    if (input.bAiTrialCredit === 'trial_2') trialCreditAmount = 298;
    if (input.bAiTrialCredit === 'trial_5') trialCreditAmount = 680;
  }

  const preDiscountTotal = round2(Math.max(rawSubtotal + minFloorSupplement - trialCreditAmount, 0));

  // 专属身份折扣（互斥不可叠加）
  const discountOpt = DISCOUNT_OPTIONS.find((d) => d.value === input.discountType) ?? DISCOUNT_OPTIONS[0];
  const discountRate = discountOpt.rate;
  const finalTotal = round2(preDiscountTotal * discountRate);
  const discountAmount = round2(preDiscountTotal - finalTotal);

  // 渠道介绍返点测算（内部参考）
  const referralOpt = REFERRAL_OPTIONS.find((r) => r.value === input.referralType) ?? REFERRAL_OPTIONS[0];
  const firstYearBaseForRebate = round2(Math.max(firstYearSubtotalRaw - trialCreditAmount, 0) * discountRate);
  const renewalAnnualBaseForRebate = round2(renewalAnnualSubtotalRaw * discountRate);
  const firstYearRebate = round2(firstYearBaseForRebate * referralOpt.firstRate);
  const renewalAnnualRebate = round2(renewalAnnualBaseForRebate * referralOpt.renewalRate);
  const netFirstOrderAmount = round2(finalTotal - firstYearRebate);

  return {
    customerType: input.customerType,
    orderType: isAddon ? 'addon' : 'standard',
    addonPeriod,
    addonBaseContractNo,
    lines,
    rawSubtotal,
    referralTaxQty,
    referralGiftAccounts,
    referralAppliedGiftQty,
    referralEstimatedSavings,
    minFloorApplicable: !isAddon && hasBBasicOrFormalAi,
    minFloorYears,
    minFloorRequired,
    bBasicAiAnnualTotal,
    minFloorSupplement,
    trialCreditAmount,
    preDiscountTotal,
    discountType: input.discountType,
    discountLabel: discountOpt.label,
    discountRate,
    discountAmount,
    finalTotal,
    finalTotalRMB: numberToChineseRMB(finalTotal),
    referralType: input.referralType,
    referralLabel: referralOpt.label,
    firstYearBaseForRebate,
    firstYearRebate,
    renewalAnnualBaseForRebate,
    renewalAnnualRebate,
    netFirstOrderAmount,
    contractItems,
  };
}

/** 生成可直接发送到微信的纯文本报价单 */
export function formatQuoteText(result: QuoteResult): string {
  const rows: string[] = [
    '【智算通财税软件服务报价单】',
    '合作方：福建省智算通数智科技有限公司',
    '咨询热线：15905098508',
    `客户类型：${result.customerType === 'b_end' ? 'B 端客户（代账机构）' : 'C 端客户（自用企业）'}`,
  ];

  if (result.orderType === 'addon') {
    rows.push('报价类型：中途新增账套（按月折算 · 依据协议第2.3条）');
    if (result.addonPeriod?.valid) {
      rows.push(`折算周期：${result.addonPeriod.startDate} ~ ${result.addonPeriod.endDate}（${result.addonPeriod.summaryText}）`);
    }
  }
  rows.push('——————————————');

  result.lines.forEach((line, idx) => {
    if (line.billing_months && line.billing_months > 0) {
      rows.push(
        `${idx + 1}. ${line.name} [${line.tierLabel}]`,
        `   ${line.qty}${line.unit} × ¥${line.unit_price.toLocaleString()}/年 ÷ 12 × ${line.billing_months}个月 = ¥${line.amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      );
    } else {
      const durationText = line.billing_mode === 'one_time' ? '一次性' : `${line.years}年`;
      rows.push(
        `${idx + 1}. ${line.name} [${line.tierLabel}]`,
        `   ${line.qty}${line.unit} × ${durationText} × ¥${line.unit_price.toLocaleString()} = ¥${line.amount.toLocaleString()}`,
      );
    }
    if (line.note) rows.push(`   备注：${line.note}`);
  });

  if (result.minFloorSupplement > 0) {
    rows.push(`+ 起订保底补差（注1：2000元/年起，共${result.minFloorYears}年）：¥${result.minFloorSupplement.toLocaleString()}`);
  }
  if (result.trialCreditAmount > 0) {
    rows.push(`- 已购 AI 尝鲜版抵扣（注2）：-¥${result.trialCreditAmount.toLocaleString()}`);
  }
  if (result.discountAmount > 0) {
    rows.push(`- ${result.discountLabel}：-¥${result.discountAmount.toLocaleString()}`);
  }

  rows.push(
    '——————————————',
    `报价合计（小写）：¥${result.finalTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} 元`,
    `报价合计（大写）：${result.finalTotalRMB}`,
  );

  if (result.referralGiftAccounts > 0) {
    rows.push(`附：推荐个税端 ${result.referralTaxQty} 户，可免费获赠乐智蜂基础版账套 ${result.referralGiftAccounts} 户（有效期1年）。`);
  }
  rows.push('服务承诺：免费全量账套迁移 · 不限次远程培训 · 全套功能开通使用。');
  return rows.join('\n');
}
