export type ContractBillingMode = 'yearly' | 'one_time';

export interface ContractProductOption {
  sku_code: string;
  product_code: string;
  category: string;
  config_label: string;
  display_name: string;
  unit: string;
  billing_mode: ContractBillingMode;
  billing_unit: string;
  default_years: number | null;
  menu_template: string[];
  description: string;
  sort_order: number;
}

export interface ContractProductGroup {
  product_code: string;
  category: string;
  unit: string;
  billing_mode: ContractBillingMode;
  billing_unit: string;
  options: ContractProductOption[];
}

export const CONTRACT_PRODUCT_GROUPS: ContractProductGroup[] = [
  {
    product_code: 'basic_tax',
    category: '基础财税服务',
    unit: '户',
    billing_mode: 'yearly',
    billing_unit: '元/户/年',
    options: [
      {
        sku_code: 'basic_tax_bookkeeping_filing',
        product_code: 'basic_tax',
        category: '基础财税服务',
        config_label: '做账报税',
        display_name: '基础财税服务（做账报税）',
        unit: '户',
        billing_mode: 'yearly',
        billing_unit: '元/户/年',
        default_years: 1,
        menu_template: ['dashboard', 'bookkeeping_ledger', 'tax_withhold', 'tax_filing', 'client_accounts', 'billing_basic'],
        description: '全流程智能做账与纳税申报服务。',
        sort_order: 10,
      },
      {
        sku_code: 'basic_tax_bookkeeping_only',
        product_code: 'basic_tax',
        category: '基础财税服务',
        config_label: '仅做账',
        display_name: '基础财税服务（仅做账）',
        unit: '户',
        billing_mode: 'yearly',
        billing_unit: '元/户/年',
        default_years: 1,
        menu_template: ['dashboard', 'bookkeeping_ledger', 'client_accounts', 'billing_basic'],
        description: '仅开通智能账套与凭证记账功能。',
        sort_order: 11,
      },
      {
        sku_code: 'basic_tax_filing_only',
        product_code: 'basic_tax',
        category: '基础财税服务',
        config_label: '仅报税',
        display_name: '基础财税服务（仅报税）',
        unit: '户',
        billing_mode: 'yearly',
        billing_unit: '元/户/年',
        default_years: 1,
        menu_template: ['dashboard', 'tax_withhold', 'tax_filing', 'client_accounts', 'billing_basic'],
        description: '仅开通一键批量报税与扣缴端申报功能。',
        sort_order: 12,
      },
    ],
  },
  {
    product_code: 'ai_addon',
    category: 'AI 增值功能',
    unit: '户',
    billing_mode: 'yearly',
    billing_unit: '元/户/年',
    options: [
      {
        sku_code: 'ai_addon_enable',
        product_code: 'ai_addon',
        category: 'AI 增值功能',
        config_label: '开通',
        display_name: 'AI 增值功能（开通）',
        unit: '户',
        billing_mode: 'yearly',
        billing_unit: '元/户/年',
        default_years: 1,
        menu_template: ['ai_addon_copilot', 'analytics'],
        description: '开通 AI 智能助手、自动理票分类及财税问答增值能力。',
        sort_order: 20,
      },
    ],
  },
  {
    product_code: 'zhifeng_miniapp',
    category: '智蜂小程序',
    unit: '套',
    billing_mode: 'one_time',
    billing_unit: '元/套（一次性）',
    options: [
      {
        sku_code: 'zhifeng_miniapp_std',
        product_code: 'zhifeng_miniapp',
        category: '智蜂小程序',
        config_label: '标准版',
        display_name: '智蜂小程序（标准版）',
        unit: '套',
        billing_mode: 'one_time',
        billing_unit: '元/套（一次性）',
        default_years: null,
        menu_template: ['zhifeng_miniapp'],
        description: '智蜂代账客户互动小程序标准版，一次性交付。',
        sort_order: 30,
      },
      {
        sku_code: 'zhifeng_miniapp_private',
        product_code: 'zhifeng_miniapp',
        category: '智蜂小程序',
        config_label: '独立部署版',
        display_name: '智蜂小程序（独立部署版）',
        unit: '套',
        billing_mode: 'one_time',
        billing_unit: '元/套（一次性）',
        default_years: null,
        menu_template: ['zhifeng_miniapp', 'multi_branch'],
        description: '支持独立品牌与私有化部署的智蜂小程序，一次性交付。',
        sort_order: 31,
      },
    ],
  },
  {
    product_code: 'zcc_audit',
    category: '账查查/查账通',
    unit: '户',
    billing_mode: 'yearly',
    billing_unit: '元/户/年',
    options: [
      {
        sku_code: 'zcc_risk_check',
        product_code: 'zcc_audit',
        category: '账查查/查账通',
        config_label: '账、税合规风险检测',
        display_name: '账查查/查账通（账、税合规风险检测）',
        unit: '户',
        billing_mode: 'yearly',
        billing_unit: '元/户/年',
        default_years: 1,
        menu_template: ['zcc_risk_scan', 'analytics'],
        description: '账务与税务数据自动体检、合规风险扫描及查账报告导出。',
        sort_order: 40,
      },
    ],
  },
  {
    product_code: 'ai_invoice',
    category: 'AI 开票',
    unit: '户',
    billing_mode: 'yearly',
    billing_unit: '元/户/年',
    options: [
      {
        sku_code: 'ai_invoice_batch',
        product_code: 'ai_invoice',
        category: 'AI 开票',
        config_label: '智能批量开票服务',
        display_name: 'AI 开票（智能批量开票服务）',
        unit: '户',
        billing_mode: 'yearly',
        billing_unit: '元/户/年',
        default_years: 1,
        menu_template: ['invoice_dashboard', 'ai_invoice_issue', 'ai_batch_invoice', 'ai_invoice_audit', 'wechat_bot_group', 'invoice_quota'],
        description: '支持微信群机器人识别与智能批量开票服务。',
        sort_order: 50,
      },
    ],
  },
];

export const EXTRA_QUOTE_PRODUCT_OPTIONS: ContractProductOption[] = [
  {
    sku_code: 'ai_trial_2',
    product_code: 'ai_addon',
    category: 'AI 增值功能',
    config_label: '尝鲜版 2户·年',
    display_name: '乐智蜂 AI 尝鲜版（2户·年）',
    unit: '包',
    billing_mode: 'yearly',
    billing_unit: '元/包/年',
    default_years: 1,
    menu_template: ['ai_addon_copilot'],
    description: 'AI 增值功能 2 户体验包，后续采购正式版可补差额。',
    sort_order: 21,
  },
  {
    sku_code: 'ai_trial_5',
    product_code: 'ai_addon',
    category: 'AI 增值功能',
    config_label: '尝鲜版 5户·年',
    display_name: '乐智蜂 AI 尝鲜版（5户·年）',
    unit: '包',
    billing_mode: 'yearly',
    billing_unit: '元/包/年',
    default_years: 1,
    menu_template: ['ai_addon_copilot'],
    description: 'AI 增值功能 5 户体验包，后续采购正式版可补差额。',
    sort_order: 22,
  },
  {
    sku_code: 'c_end_basic',
    product_code: 'c_end',
    category: '乐智蜂 C 端',
    config_label: '基础版',
    display_name: '乐智蜂 C 端（基础版）',
    unit: '户',
    billing_mode: 'yearly',
    billing_unit: '元/户/年',
    default_years: 1,
    menu_template: ['dashboard', 'bookkeeping_ledger', 'tax_withhold', 'tax_filing'],
    description: '一个账套，不限用户数。',
    sort_order: 60,
  },
  {
    sku_code: 'c_end_ai',
    product_code: 'c_end',
    category: '乐智蜂 C 端',
    config_label: 'AI 版',
    display_name: '乐智蜂 C 端（AI 版）',
    unit: '户',
    billing_mode: 'yearly',
    billing_unit: '元/户/年',
    default_years: 1,
    menu_template: ['dashboard', 'bookkeeping_ledger', 'tax_withhold', 'tax_filing', 'ai_addon_copilot'],
    description: '含 AI 智能记账，一个账套，不限用户数。',
    sort_order: 61,
  },
  {
    sku_code: 'c_end_ai_miniapp',
    product_code: 'c_end',
    category: '乐智蜂 C 端',
    config_label: 'AI 版+智蜂小程序',
    display_name: '乐智蜂 C 端（AI 版+智蜂小程序）',
    unit: '户',
    billing_mode: 'yearly',
    billing_unit: '元/户/年',
    default_years: 1,
    menu_template: ['dashboard', 'bookkeeping_ledger', 'tax_withhold', 'tax_filing', 'ai_addon_copilot', 'zhifeng_miniapp'],
    description: '含 AI 版及智蜂小程序，一个账套，不限用户数。',
    sort_order: 62,
  },
  {
    sku_code: 'agency_mgmt_system',
    product_code: 'agency_mgmt',
    category: '代账机构管理系统',
    config_label: '一次性系统费（首年免维护）',
    display_name: '代账机构管理系统',
    unit: '套',
    billing_mode: 'one_time',
    billing_unit: '元/套（一次性）',
    default_years: null,
    menu_template: ['dashboard', 'multi_branch', 'analytics'],
    description: '一次性系统费用 38000 元，第一年免维护费。',
    sort_order: 70,
  },
  {
    sku_code: 'agency_mgmt_maintenance',
    product_code: 'agency_mgmt',
    category: '代账机构管理系统',
    config_label: '年度系统维护费',
    display_name: '代账机构管理系统维护费',
    unit: '套',
    billing_mode: 'yearly',
    billing_unit: '元/年',
    default_years: 1,
    menu_template: ['multi_branch'],
    description: '每年维护费 3000 元，第一年免维护费。',
    sort_order: 71,
  },
];

export const CONTRACT_PRODUCT_OPTIONS: ContractProductOption[] = [
  ...CONTRACT_PRODUCT_GROUPS.flatMap((g) => g.options),
  ...EXTRA_QUOTE_PRODUCT_OPTIONS,
];

export const CONTRACT_SKU_META_MAP: Record<string, ContractProductOption> = Object.fromEntries(
  CONTRACT_PRODUCT_OPTIONS.map((opt) => [opt.sku_code, opt]),
);

export function sortProductsByCatalog<T extends { sku_code: string }>(products: T[]): T[] {
  return [...products].sort((a, b) => {
    const oa = CONTRACT_SKU_META_MAP[a.sku_code]?.sort_order ?? 999;
    const ob = CONTRACT_SKU_META_MAP[b.sku_code]?.sort_order ?? 999;
    return oa - ob;
  });
}

/**
 * 将数字金额转换为规范人民币财务中文大写
 * 例：0 -> 零元整；12800 -> 壹万贰仟捌佰元整；105.6 -> 壹佰零伍元陆角
 */
export function numberToChineseRMB(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '零元整';

  const fraction = ['角', '分'];
  const digit = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖'];
  const unit = [
    ['元', '万', '亿'],
    ['', '拾', '佰', '仟'],
  ];

  const rounded = Math.round(Math.abs(amount) * 100);
  const integerPart = Math.floor(rounded / 100);
  const decimalPart = rounded % 100;

  let head = '';
  const jiao = Math.floor(decimalPart / 10);
  const fen = decimalPart % 10;
  if (jiao > 0) head += digit[jiao] + fraction[0];
  if (fen > 0) {
    if (integerPart > 0 && jiao === 0) head += '零';
    head += digit[fen] + fraction[1];
  }
  if (!head) head = '整';

  let intNum = integerPart;
  let s = '';
  for (let i = 0; i < unit[0].length && intNum > 0; i++) {
    let p = '';
    for (let j = 0; j < unit[1].length && intNum > 0; j++) {
      p = digit[intNum % 10] + unit[1][j] + p;
      intNum = Math.floor(intNum / 10);
    }
    s = p.replace(/(零.)*零$/, '').replace(/^$/, '零') + unit[0][i] + s;
  }

  const intStr = integerPart > 0 ? s.replace(/(零.)*零元/, '元').replace(/(零.)+/g, '零') : '';
  return (intStr + head).replace(/^整$/, '零元整');
}

const CONTRACT_TITLE_SUFFIX = '智算通软件用户服务协议';

const SKU_SHORT_SERVICE_LABELS: Record<string, string> = {
  basic_tax_bookkeeping_filing: '做账报税',
  basic_tax_bookkeeping_only: '仅做账',
  basic_tax_filing_only: '仅报税',
  ai_addon_enable: 'AI增值',
  ai_trial_2: 'AI尝鲜2户',
  ai_trial_5: 'AI尝鲜5户',
  zhifeng_miniapp_std: '智蜂小程序标准版',
  zhifeng_miniapp_private: '智蜂小程序独立部署',
  zcc_risk_check: '账查查',
  ai_invoice_batch: 'AI开票',
  c_end_basic: 'C端基础版',
  c_end_ai: 'C端AI版',
  c_end_ai_miniapp: 'C端AI版+小程序',
  agency_mgmt_system: '代账管理系统',
  agency_mgmt_maintenance: '系统维护',
};

/** 提取企业简称（去掉尾部括号备注、公司法务后缀及常见行业后缀） */
export function extractCompanyShortName(companyName: string): string {
  let name = (companyName || '').trim().replace(/\s+/g, '');
  if (!name) return '未命名企业';

  name = name.replace(/[（(][^）)]*[）)]\s*$/, '').trim();

  const legalSuffixes = ['有限责任公司', '股份有限公司', '有限公司', '有限合伙'];
  for (const suffix of legalSuffixes) {
    if (name.endsWith(suffix) && name.length - suffix.length >= 2) {
      name = name.slice(0, -suffix.length);
      break;
    }
  }

  const industrySuffixes = [
    '企业管理咨询',
    '代理记账',
    '财税咨询',
    '财税服务',
    '财务咨询',
    '财务管理',
    '企业管理',
    '企业服务',
    '商务咨询',
    '商务服务',
    '数智科技',
    '信息技术',
    '网络科技',
    '科技',
  ];
  for (const suffix of industrySuffixes) {
    if (name.endsWith(suffix) && name.length - suffix.length >= 2) {
      name = name.slice(0, -suffix.length);
      break;
    }
  }

  const cleaned = name.trim() || companyName.trim();
  return cleaned.length > 20 ? cleaned.slice(0, 20) : cleaned;
}

/** 汇总已选 SKU 为简要服务名称 */
export function summarizeContractServices(skuCodes: string[]): string {
  const uniqueLabels: string[] = [];
  const seen = new Set<string>();
  for (const code of skuCodes) {
    const label = SKU_SHORT_SERVICE_LABELS[code] || CONTRACT_SKU_META_MAP[code]?.category || code;
    if (label && !seen.has(label)) {
      seen.add(label);
      uniqueLabels.push(label);
    }
  }
  if (uniqueLabels.length === 0) return '财税服务';
  if (uniqueLabels.length > 4) {
    return `${uniqueLabels.slice(0, 3).join('+')}等${uniqueLabels.length}项`;
  }
  return uniqueLabels.join('+');
}

/** 生成默认合同标题：{企业简称}_{简要开通服务}_智算通软件用户服务协议 */
export function buildDefaultContractTitle(
  companyName: string | undefined,
  skuCodes: string[],
  options?: { isAddon?: boolean },
): string {
  const shortName = extractCompanyShortName(companyName || '');
  const services = summarizeContractServices(skuCodes);
  const servicePart = options?.isAddon ? `增购${services}` : services;
  const full = `${shortName}_${servicePart}_${CONTRACT_TITLE_SUFFIX}`;
  return full.length > 120 ? full.slice(0, 120) : full;
}
