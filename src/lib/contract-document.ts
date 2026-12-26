import { z } from 'zod';
import { CONTRACT_SKU_META_MAP, numberToChineseRMB } from './contract-products';
import type { QuoteResult } from './pricing-engine';

export const DEFAULT_PARTY_B_NAME = '福建省智算通数智科技有限公司';
export const DEFAULT_PARTY_B_BANK = '中国民生银行股份有限公司泉州分行营业部';
export const DEFAULT_PARTY_B_ACCOUNT = '171229589';

export const ContractExportItemSchema = z.object({
  sku_code: z.string().min(1).max(80),
  category: z.string().max(60).optional(),
  name: z.string().max(120).optional(),
  config_label: z.string().max(80).optional(),
  unit: z.string().max(16).optional(),
  billing_mode: z.enum(['yearly', 'one_time']).optional(),
  qty: z.number().min(1).max(1_000_000),
  years: z.number().min(0.5).max(50).nullable().optional(),
  billing_months: z.number().int().min(1).max(120).nullable().optional(),
  is_addon: z.boolean().optional(),
  unit_price: z.number().min(0).max(100_000_000),
  amount: z.number().min(0).max(100_000_000_000).optional(),
});

export const ContractExportSchema = z.object({
  format: z.enum(['pdf', 'docx']),
  title: z.string().trim().max(120).optional(),
  contract_no: z.string().trim().max(60).optional(),
  signed_date: z.string().trim().max(32).optional(),
  start_date: z.string().trim().max(32).optional(),
  end_date: z.string().trim().max(32).optional(),
  party_a: z.object({
    company_name: z.string().trim().min(1, '请填写甲方公司全称').max(120),
    contact_name: z.string().trim().max(60).optional(),
    contact_phone: z.string().trim().max(40).optional(),
  }),
  party_b: z
    .object({
      company_name: z.string().trim().max(120).optional(),
      contact_name: z.string().trim().max(60).optional(),
      contact_phone: z.string().trim().max(40).optional(),
    })
    .optional(),
  items: z.array(ContractExportItemSchema).min(1, '请至少选择 1 项采购产品'),
  total_amount: z.number().min(0).max(100_000_000_000).optional(),
  special_terms: z.string().max(2000).optional(),
});

export type ContractExportPayload = z.infer<typeof ContractExportSchema>;

export interface DateParts {
  year: string;
  month: string;
  day: string;
}

export interface NormalizedContractRow {
  category: string;
  config_text: string;
  qty_text: string;
  years_text: string;
  unit_price_text: string;
  amount_text: string;
  checked: boolean;
}

export interface NormalizedContractDoc {
  contract_no: string;
  signed_date: DateParts | null;
  start_date: DateParts | null;
  end_date: DateParts | null;
  party_a: {
    company_name: string;
    contact_name: string;
    contact_phone: string;
  };
  party_b: {
    company_name: string;
    contact_name: string;
    contact_phone: string;
  };
  standard_rows: NormalizedContractRow[];
  extra_rows: NormalizedContractRow[];
  merge_basic_ai?: boolean;
  total_amount: number;
  total_amount_str: string;
  total_amount_rmb: string;
  special_terms: string;
}

export function parseDateParts(raw?: string | null): DateParts | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const match = /^(\d{4})[-/年.](\d{1,2})[-/月.](\d{1,2})/.exec(trimmed);
  if (!match) return null;
  return {
    year: match[1],
    month: String(Number(match[2])).padStart(2, '0'),
    day: String(Number(match[3])).padStart(2, '0'),
  };
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

export function formatMoneyClean(n: number): string {
  const val = round2(n);
  const isInt = Math.abs(val - Math.round(val)) < 1e-6;
  return val.toLocaleString('zh-CN', {
    minimumFractionDigits: isInt ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

export function formatTotalMoney(n: number): string {
  const val = round2(n);
  const isInt = Math.abs(val - Math.round(val)) < 1e-6;
  return val.toLocaleString('zh-CN', {
    minimumFractionDigits: isInt ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

function formatNumberTrim(n: number): string {
  return Number.isInteger(n) ? String(n) : String(round2(n));
}

/** 归一化为官方《智算通软件用户服务协议》数据结构 */
export function normalizeContractPayload(payload: ContractExportPayload): NormalizedContractDoc {
  const standardRows: NormalizedContractRow[] = [
    {
      category: '基础财税服务',
      config_text: '□做账报税 □仅做账 □仅报税',
      qty_text: '       户',
      years_text: '      年',
      unit_price_text: '',
      amount_text: '',
      checked: false,
    },
    {
      category: 'AI 增值功能',
      config_text: '□开通',
      qty_text: '       户',
      years_text: '      年',
      unit_price_text: '',
      amount_text: '',
      checked: false,
    },
    {
      category: '智蜂小程序',
      config_text: '□标准版   □独立部署版',
      qty_text: '       套',
      years_text: '一次性',
      unit_price_text: '',
      amount_text: '',
      checked: false,
    },
    {
      category: '账查查/查账通',
      config_text: '□账、税合规风险检测',
      qty_text: '       户',
      years_text: '      年',
      unit_price_text: '',
      amount_text: '',
      checked: false,
    },
    {
      category: 'AI 开票',
      config_text: '□智能批量开票服务',
      qty_text: '       户',
      years_text: '      年',
      unit_price_text: '',
      amount_text: '',
      checked: false,
    },
  ];

  const extraRows: NormalizedContractRow[] = [];
  const usedStandard = new Set<number>();
  const hasBasicTaxItem = payload.items.some((it) => it.sku_code.startsWith('basic_tax_'));
  let mergeBasicAi = false;
  let computedSum = 0;

  for (const item of payload.items) {
    const meta = CONTRACT_SKU_META_MAP[item.sku_code];
    const unit = item.unit || meta?.unit || '户';
    const billingMode = item.billing_mode || meta?.billing_mode || (item.years == null && item.billing_months == null ? 'one_time' : 'yearly');
    const qty = Math.max(Math.round(Number(item.qty) || 1), 1);
    const billingMonths =
      billingMode === 'one_time'
        ? null
        : typeof item.billing_months === 'number' && Number.isFinite(item.billing_months) && item.billing_months > 0
          ? Math.round(item.billing_months)
          : null;
    const years =
      billingMode === 'one_time' || billingMonths !== null
        ? null
        : Math.max(Number(item.years) || 1, 0.5);
    const unitPrice = round2(Math.max(Number(item.unit_price) || 0, 0));
    const amount =
      typeof item.amount === 'number' && Number.isFinite(item.amount) && item.amount >= 0
        ? round2(item.amount)
        : billingMonths !== null
          ? round2((unitPrice / 12) * billingMonths * qty)
          : round2(qty * (billingMode === 'one_time' ? 1 : years ?? 1) * unitPrice);

    computedSum += amount;

    const qtyText = `${qty} ${unit}`;
    const yearsText =
      billingMode === 'one_time'
        ? '一次性'
        : billingMonths !== null
          ? `${billingMonths} 个月`
          : `${formatNumberTrim(years ?? 1)} 年`;
    const unitPriceText = formatMoneyClean(unitPrice);
    const amountText = formatMoneyClean(amount);

    const basicMap: Record<string, string> = {
      basic_tax_bookkeeping_filing: '☑做账报税 □仅做账 □仅报税',
      basic_tax_bookkeeping_only: '□做账报税 ☑仅做账 □仅报税',
      basic_tax_filing_only: '□做账报税 □仅做账 ☑仅报税',
    };
    const miniappMap: Record<string, string> = {
      zhifeng_miniapp_std: '☑标准版   □独立部署版',
      zhifeng_miniapp_private: '□标准版   ☑独立部署版',
    };

    if (item.sku_code in basicMap && !usedStandard.has(0)) {
      usedStandard.add(0);
      standardRows[0] = {
        category: '基础财税服务',
        config_text: basicMap[item.sku_code],
        qty_text: qtyText,
        years_text: yearsText,
        unit_price_text: unitPriceText,
        amount_text: amountText,
        checked: true,
      };
      continue;
    }

    if (item.sku_code === 'ai_addon_enable' && !usedStandard.has(1)) {
      usedStandard.add(1);
      standardRows[1] = {
        category: 'AI 增值功能',
        config_text: '☑开通',
        qty_text: qtyText,
        years_text: yearsText,
        unit_price_text: unitPriceText,
        amount_text: amountText,
        checked: true,
      };
      continue;
    }

    if ((item.sku_code === 'ai_trial_2' || item.sku_code === 'ai_trial_5') && !usedStandard.has(1)) {
      const householdsPerPack = item.sku_code === 'ai_trial_5' ? 5 : 2;
      const totalHouseholds = householdsPerPack * qty;
      const perHouseholdUnitPrice = round2(unitPrice / householdsPerPack);
      const trialQtyText = `${totalHouseholds} 户`;
      const trialYearsText = `${formatNumberTrim(years ?? 1)} 年`;
      const trialUnitPriceText = formatMoneyClean(perHouseholdUnitPrice);
      const trialAmountText = formatMoneyClean(amount);

      if (!hasBasicTaxItem && !usedStandard.has(0)) {
        mergeBasicAi = true;
        usedStandard.add(0);
        usedStandard.add(1);
        standardRows[0] = {
          category: '基础财税服务',
          config_text: '☑做账报税 □仅做账 □仅报税',
          qty_text: trialQtyText,
          years_text: trialYearsText,
          unit_price_text: trialUnitPriceText,
          amount_text: trialAmountText,
          checked: true,
        };
        standardRows[1] = {
          category: 'AI 增值功能',
          config_text: '☑开通（AI尝鲜版）',
          qty_text: '',
          years_text: '',
          unit_price_text: '',
          amount_text: '',
          checked: true,
        };
      } else {
        usedStandard.add(1);
        standardRows[1] = {
          category: 'AI 增值功能',
          config_text: '☑开通（AI尝鲜版）',
          qty_text: trialQtyText,
          years_text: trialYearsText,
          unit_price_text: trialUnitPriceText,
          amount_text: trialAmountText,
          checked: true,
        };
      }
      continue;
    }

    if (item.sku_code in miniappMap && !usedStandard.has(2)) {
      usedStandard.add(2);
      standardRows[2] = {
        category: '智蜂小程序',
        config_text: miniappMap[item.sku_code],
        qty_text: qtyText,
        years_text: '一次性',
        unit_price_text: unitPriceText,
        amount_text: amountText,
        checked: true,
      };
      continue;
    }

    if (item.sku_code === 'zcc_risk_check' && !usedStandard.has(3)) {
      usedStandard.add(3);
      standardRows[3] = {
        category: '账查查/查账通',
        config_text: '☑账、税合规风险检测',
        qty_text: qtyText,
        years_text: yearsText,
        unit_price_text: unitPriceText,
        amount_text: amountText,
        checked: true,
      };
      continue;
    }

    if (item.sku_code === 'ai_invoice_batch' && !usedStandard.has(4)) {
      usedStandard.add(4);
      standardRows[4] = {
        category: 'AI 开票',
        config_text: '☑智能批量开票服务',
        qty_text: qtyText,
        years_text: yearsText,
        unit_price_text: unitPriceText,
        amount_text: amountText,
        checked: true,
      };
      continue;
    }

    const extraCategory = item.category || meta?.category || '附加服务';
    const extraConfig = item.config_label || meta?.config_label || item.name || item.sku_code;
    extraRows.push({
      category: extraCategory,
      config_text: `☑${extraConfig}`,
      qty_text: qtyText,
      years_text: yearsText,
      unit_price_text: unitPriceText,
      amount_text: amountText,
      checked: true,
    });
  }

  const totalAmount =
    typeof payload.total_amount === 'number' && Number.isFinite(payload.total_amount) && payload.total_amount >= 0
      ? round2(payload.total_amount)
      : round2(computedSum);

  return {
    contract_no: (payload.contract_no || '').trim(),
    signed_date: parseDateParts(payload.signed_date),
    start_date: parseDateParts(payload.start_date),
    end_date: parseDateParts(payload.end_date),
    party_a: {
      company_name: payload.party_a.company_name.trim(),
      contact_name: (payload.party_a.contact_name || '').trim(),
      contact_phone: (payload.party_a.contact_phone || '').trim(),
    },
    party_b: {
      company_name: (payload.party_b?.company_name || DEFAULT_PARTY_B_NAME).trim() || DEFAULT_PARTY_B_NAME,
      contact_name: (payload.party_b?.contact_name || '').trim(),
      contact_phone: (payload.party_b?.contact_phone || '').trim(),
    },
    standard_rows: standardRows,
    extra_rows: extraRows,
    merge_basic_ai: mergeBasicAi,
    total_amount: totalAmount,
    total_amount_str: formatTotalMoney(totalAmount),
    total_amount_rmb: numberToChineseRMB(totalAmount),
    special_terms: (payload.special_terms || '').trim(),
  };
}

/** 根据报价结果自动生成第八条特别约定（补充条款） */
export function buildAutoSpecialTerms(result: QuoteResult): string {
  const notes: string[] = [];
  if (result.orderType === 'addon' && result.addonPeriod?.valid) {
    const startParts = parseDateParts(result.addonPeriod.startDate);
    const endParts = parseDateParts(result.addonPeriod.endDate);
    const startCn = startParts ? `${startParts.year}年${startParts.month}月${startParts.day}日` : result.addonPeriod.startDate;
    const endCn = endParts ? `${endParts.year}年${endParts.month}月${endParts.day}日` : result.addonPeriod.endDate;
    const refContract = result.addonBaseContractNo ? `合同 ${result.addonBaseContractNo} ` : '';
    notes.push(
      `中途新增账套按月折算说明：本次为合作期内中途增补新增账套，服务有效期自 ${startCn} 至 ${endCn}（与原${refContract}存量账套到期日保持一致），依据协议第 2.3 条按【年度单价 ÷ 12 × 剩余 ${result.addonPeriod.billingMonths} 个月】折算计费（${result.addonPeriod.summaryText}）。`,
    );
  }
  if (result.referralAppliedGiftQty > 0) {
    notes.push(
      `个税端引流赠账套政策：甲方推荐个税端 ${result.referralTaxQty} 户，可免费获赠乐智蜂基础版账套 ${result.referralGiftAccounts} 户（有效期 1 年）；本次首年采购已直接抵扣 ${result.referralAppliedGiftQty} 户（折合减免 ¥${formatMoneyClean(result.referralEstimatedSavings)} 元）。`,
    );
  }
  if (result.minFloorSupplement > 0) {
    notes.push(
      `起订保底说明：根据乙方报价规则，乐智蜂 B 端基础版及正式 AI 版单独或合并采购均按 2,000 元/年起订；本次签约周期 ${result.minFloorYears} 年，对应保底补差金额为 ¥${formatMoneyClean(result.minFloorSupplement)} 元，已计入合同总金额。`,
    );
  }
  if (result.trialCreditAmount > 0) {
    notes.push(
      `AI 尝鲜版抵扣说明：甲方前期已采购 AI 尝鲜版，本次升级正式版已按约定全额抵扣 ¥${formatMoneyClean(result.trialCreditAmount)} 元。`,
    );
  }
  if (result.discountAmount > 0) {
    notes.push(
      `专属折扣优惠：本次签约适用「${result.discountLabel}」，折前金额 ¥${formatMoneyClean(result.preDiscountTotal)} 元，优惠减免 ¥${formatMoneyClean(result.discountAmount)} 元，最终实付合同总金额为 ¥${formatMoneyClean(result.finalTotal)} 元（大写：${result.finalTotalRMB}）。本优惠与第 1.1 条原价明细存在差异的，以本栏实付总金额为准。`,
    );
  }
  if (result.lines.some((l) => l.sku_code === 'agency_mgmt_system')) {
    notes.push(
      '代账机构管理系统说明：一次性系统费用 38,000 元，自开通之日起第一年免维护费；次年起年度系统维护费为 3,000 元/年。',
    );
  }
  return notes.map((line, i) => `${i + 1}. ${line}`).join('\n');
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDateCn(parts: DateParts | null, emptyMode: 'cover' | 'clause' | 'sign'): string {
  if (parts) {
    return `${escapeHtml(parts.year)} 年 ${escapeHtml(parts.month)} 月 ${escapeHtml(parts.day)} 日`;
  }
  if (emptyMode === 'cover') return '________ 年 ______ 月 ______ 日';
  return '______ 年 ____ 月 ____ 日';
}

function renderConfigWithCheckboxes(text: string): string {
  return escapeHtml(text)
    .replace(/☑/g, '<span class="chk-box checked">✓</span>')
    .replace(/□/g, '<span class="chk-box">&nbsp;</span>');
}

/** 渲染 4 页 A4 严格 1:1 对齐官方 Word 模板的 HTML，供无头 Chrome 导出官方 PDF */
export function renderContractHtml(doc: NormalizedContractDoc): string {
  const allRows = [...doc.standard_rows, ...doc.extra_rows];
  const hasExtraRows = doc.extra_rows.length > 0;
  const rowsHtml = allRows
    .map((r, idx) => {
      if (doc.merge_basic_ai && idx === 0) {
        return `
      <tr>
        <td class="col-cat center bold">${escapeHtml(r.category)}</td>
        <td class="col-cfg left">${renderConfigWithCheckboxes(r.config_text)}</td>
        <td class="col-qty center" rowspan="2">${escapeHtml(r.qty_text).replace(/ /g, '&nbsp;')}</td>
        <td class="col-yr center" rowspan="2">${escapeHtml(r.years_text).replace(/ /g, '&nbsp;')}</td>
        <td class="col-price center" rowspan="2">${escapeHtml(r.unit_price_text)}</td>
        <td class="col-amt center" rowspan="2">${escapeHtml(r.amount_text)}</td>
      </tr>`;
      }
      if (doc.merge_basic_ai && idx === 1) {
        return `
      <tr>
        <td class="col-cat center bold">${escapeHtml(r.category)}</td>
        <td class="col-cfg left">${renderConfigWithCheckboxes(r.config_text)}</td>
      </tr>`;
      }
      return `
      <tr>
        <td class="col-cat center bold">${escapeHtml(r.category)}</td>
        <td class="col-cfg left">${renderConfigWithCheckboxes(r.config_text)}</td>
        <td class="col-qty center">${escapeHtml(r.qty_text).replace(/ /g, '&nbsp;')}</td>
        <td class="col-yr center">${escapeHtml(r.years_text).replace(/ /g, '&nbsp;')}</td>
        <td class="col-price center">${escapeHtml(r.unit_price_text)}</td>
        <td class="col-amt center">${escapeHtml(r.amount_text)}</td>
      </tr>`;
    })
    .join('');

  const coverContractNo = doc.contract_no
    ? `<span class="cover-filled">${escapeHtml(doc.contract_no)}</span>`
    : '____________________________________';
  const coverDate = doc.signed_date
    ? `<span class="cover-filled">${formatDateCn(doc.signed_date, 'cover')}</span>`
    : formatDateCn(null, 'cover');

  const validStart = formatDateCn(doc.start_date, 'clause');
  const validEnd = formatDateCn(doc.end_date, 'clause');
  const signDate = formatDateCn(doc.signed_date, 'sign');
  const specialHtml = doc.special_terms
    ? `<div class="special-text">${escapeHtml(doc.special_terms)}</div>`
    : '<div class="special-empty"></div>';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<title>智算通软件用户服务协议</title>
<style>
  @page {
    size: A4 portrait;
    margin: 0;
  }
  * {
    box-sizing: border-box;
  }
  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    color: #1a1a1a;
    font-family: "Microsoft YaHei", "微软雅黑", "PingFang SC", "Hiragino Sans GB", "Heiti SC", sans-serif;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .page {
    width: 210mm;
    height: 297mm;
    padding: 18mm 22mm 16mm 22mm;
    position: relative;
    page-break-after: always;
    break-after: page;
    overflow: hidden;
    background: #ffffff;
  }
  .page:last-child {
    page-break-after: auto;
    break-after: auto;
  }
  /* 页眉：距顶 9mm，右对齐，8.5pt #666666，底部 0.5pt #cccccc 细线 */
  .running-header {
    position: absolute;
    top: 9mm;
    left: 22mm;
    right: 22mm;
    text-align: right;
    font-size: 8.5pt;
    line-height: 1.2;
    color: #666666;
    border-bottom: 0.5pt solid #cccccc;
    padding-bottom: 3pt;
  }
  /* 页脚：距底 8mm，居中，8.5pt #666666 */
  .running-footer {
    position: absolute;
    left: 22mm;
    right: 22mm;
    bottom: 8mm;
    text-align: center;
    font-size: 8.5pt;
    line-height: 1.2;
    color: #666666;
  }

  /* 第 1 页：封面（严格还原模板字号与间距） */
  .cover-page {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-start;
    padding-top: 66mm;
  }
  .cover-title-box {
    text-align: center;
    color: #1a1a1a;
  }
  .cover-title-1 {
    font-size: 26pt;
    font-weight: 700;
    line-height: 1.3;
    margin: 10pt 0 10pt 0;
  }
  .cover-title-2 {
    font-size: 24pt;
    font-weight: 700;
    line-height: 1.3;
    margin: 0 0 20pt 0;
  }
  .cover-meta {
    width: 168.1mm;
    border-collapse: collapse;
    table-layout: fixed;
    margin-top: 86mm;
    font-size: 11pt;
    color: #1a1a1a;
  }
  .cover-meta tr {
    height: 28pt;
  }
  .cover-meta td {
    padding: 0 3pt;
    vertical-align: middle;
    border: none;
  }
  .cover-meta .label {
    width: 31.35%;
    text-align: right;
    font-weight: 700;
    color: #1a1a1a;
    white-space: nowrap;
  }
  .cover-meta .val {
    width: 68.65%;
    text-align: left;
    font-weight: 400;
    color: #333333;
  }
  .cover-filled {
    display: inline-block;
    min-width: 72mm;
    border-bottom: 0.75pt solid #333333;
    padding: 0 4pt 1pt 4pt;
    text-align: center;
    font-weight: 400;
    color: #333333;
  }

  /* 全部一级条目标题严格统一 10.5pt bold #1A1A1A */
  h2.section-title {
    margin: 4pt 0 4pt 0;
    font-size: 10.5pt;
    font-weight: 700;
    color: #1a1a1a;
    line-height: 1.35;
  }
  h2.section-title.p2-first {
    margin: 0 0 5pt 0;
  }
  h2.section-title.p2-art1 {
    margin: 4pt 0 3pt 0;
  }
  h2.section-title.p2-art2 {
    margin: 3pt 0 3pt 0;
  }
  h2.section-title.p2-art3 {
    margin: 3pt 0 3pt 0;
  }

  /* 导语 P13：9.0pt #333333，无首行缩进，行距 1.32 */
  p.intro {
    margin: 6pt 0 12pt 0;
    font-size: 9pt;
    line-height: 1.32;
    text-align: justify;
    text-indent: 0;
    color: #333333;
  }
  /* 1.1 引导行：9.0pt，行距 1.35 */
  p.sub-lead {
    margin: 0 0 3pt 0;
    font-size: 9pt;
    line-height: 1.35;
    text-align: justify;
    color: #333333;
  }
  /* 第 1.2 / 1.3 / 2.1–2.3 条：8.5pt，行距 1.32 */
  p.clause-85 {
    margin: 0 0 3pt 0;
    font-size: 8.5pt;
    line-height: 1.32;
    text-align: justify;
    color: #333333;
  }
  /* 第 3.1–7.2 条：9.0pt，行距 1.35 */
  p.clause-90 {
    margin: 0 0 3.5pt 0;
    font-size: 9pt;
    line-height: 1.35;
    text-align: justify;
    color: #333333;
  }
  p.sub-head-90 {
    margin: 0 0 2pt 0;
    font-size: 9pt;
    font-weight: 400;
    line-height: 1.35;
    text-align: justify;
    color: #333333;
  }
  p.indent-item-90 {
    margin: 0 0 2.5pt 0;
    font-size: 9pt;
    line-height: 1.35;
    text-align: justify;
    padding-left: 14.15pt;
    color: #333333;
  }

  .bold {
    font-weight: 700;
    color: #1a1a1a;
  }
  .ul {
    text-decoration: underline;
    text-underline-offset: 1.5pt;
  }
  .center { text-align: center; }
  .left { text-align: left; }

  /* 表格 T1、T2、T3：纯白底色，外边框 1pt #222222，内边框 0.5pt #888888 */
  table.party-table, table.prod-table, table.special-table {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
    background: #ffffff;
    border: 1pt solid #222222;
  }
  table.party-table td,
  table.prod-table th,
  table.prod-table td,
  table.special-table td {
    background: #ffffff;
    border: 0.5pt solid #888888;
    vertical-align: middle;
  }

  /* T1 甲乙双方基本信息（17.45% / 32.55% / 17.45% / 32.55%，行高 21pt） */
  table.party-table tr {
    height: 21pt;
  }
  table.party-table td {
    padding: 2pt 5pt;
    font-size: 8.5pt;
    line-height: 1.25;
  }
  table.party-table .p-label {
    width: 17.45%;
    text-align: center;
    font-weight: 700;
    color: #1a1a1a;
  }
  table.party-table .p-val {
    width: 32.55%;
    text-align: left;
    font-weight: 400;
    color: #1a1a1a;
  }

  /* T2 采购明细表（16.9% / 25.4% / 12.9% / 12.2% / 15.8% / 16.8%） */
  table.prod-table thead tr {
    height: 32pt;
  }
  table.prod-table tbody tr {
    height: 21pt;
  }
  table.prod-table tbody tr.total-row {
    height: 23pt;
  }
  table.prod-table th {
    padding: 2pt 3pt;
    font-size: 8.5pt;
    font-weight: 700;
    color: #1a1a1a;
    text-align: center;
    line-height: 1.2;
  }
  table.prod-table td {
    padding: 2pt 4pt;
    font-size: 8.5pt;
    color: #1a1a1a;
    line-height: 1.2;
  }
  table.prod-table td.col-cfg {
    font-size: 8pt;
    padding: 2pt 4pt;
  }
  .col-cat { width: 16.9%; }
  .col-cfg { width: 28.0%; }
  .col-qty { width: 12.7%; }
  .col-yr { width: 12.0%; }
  .col-price { width: 14.8%; }
  .col-amt { width: 15.6%; }
  table.prod-table .total-cell {
    padding: 2pt 6pt;
    font-size: 8.5pt;
    color: #1a1a1a;
    text-align: left;
  }

  .chk-box {
    display: inline-block;
    width: 7pt;
    height: 7pt;
    line-height: 6.2pt;
    text-align: center;
    border: 0.65pt solid #1a1a1a;
    font-size: 6pt;
    font-weight: 700;
    color: #1a1a1a;
    margin-right: 1pt;
    vertical-align: -0.5pt;
    background: #ffffff;
  }

  /* 附加行时仅微调单元格垂直留白，绝不改动字号 */
  .has-extra p.intro {
    margin: 4pt 0 6pt 0;
  }
  .has-extra table.prod-table thead tr {
    height: 24pt;
  }
  .has-extra table.prod-table tbody tr {
    height: 18pt;
  }
  .has-extra table.prod-table tbody tr.total-row {
    height: 20pt;
  }
  .has-extra table.party-table tr {
    height: 18.5pt;
  }
  .has-extra table.party-table td,
  .has-extra table.prod-table th,
  .has-extra table.prod-table td {
    padding-top: 1pt;
    padding-bottom: 1pt;
  }

  /* T3 第八条 特别约定 */
  table.special-table td.special-head {
    height: 24pt;
    padding: 4pt 6pt;
    vertical-align: top;
    text-align: left;
    line-height: 1.35;
  }
  .special-head-title {
    font-size: 9pt;
    font-weight: 700;
    color: #1a1a1a;
  }
  .special-head-hint {
    font-size: 8pt;
    font-weight: 400;
    color: #666666;
  }
  table.special-table td.special-body {
    padding: 6pt 7pt;
    vertical-align: top;
    height: 37mm;
  }
  .special-text {
    white-space: pre-wrap;
    font-size: 9pt;
    line-height: 1.35;
    color: #333333;
  }
  .special-empty {
    height: 32mm;
  }

  /* T4 签章区（无边框，9.5pt #1A1A1A） */
  table.sign-table {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
    margin-top: 16pt;
    font-size: 9.5pt;
    color: #1a1a1a;
  }
  table.sign-table td {
    width: 50%;
    vertical-align: middle;
    text-align: left;
    padding: 0 2pt;
    border: none;
  }
  table.sign-table tr.sign-r0 { height: 26pt; }
  table.sign-table tr.sign-r1 { height: 42pt; }
  table.sign-table tr.sign-r2 { height: 26pt; }
  table.sign-table tr.sign-r3 { height: 26pt; }
  .bank-line {
    display: block;
    margin-top: 1.5pt;
    color: #333333;
  }
</style>
</head>
<body>
  <!-- 第 1 页：封面 -->
  <section class="page cover-page">
    <div class="cover-title-box">
      <div class="cover-title-1">智算通软件</div>
      <div class="cover-title-2">用户服务协议</div>
    </div>
    <table class="cover-meta">
      <tr>
        <td class="label">合同编号：</td>
        <td class="val">${coverContractNo}</td>
      </tr>
      <tr>
        <td class="label">签约日期：</td>
        <td class="val">${coverDate}</td>
      </tr>
    </table>
  </section>

  <!-- 第 2 页 -->
  <section class="page ${hasExtraRows ? 'has-extra' : ''}">
    <div class="running-header">智算通软件用户服务协议</div>

    <h2 class="section-title p2-first">甲乙双方基本信息</h2>
    <table class="party-table">
      <tr>
        <td class="p-label">甲方（采购方）</td>
        <td colspan="3" class="p-val">${escapeHtml(doc.party_a.company_name)}</td>
      </tr>
      <tr>
        <td class="p-label">对接联系人</td>
        <td class="p-val">${escapeHtml(doc.party_a.contact_name)}</td>
        <td class="p-label">联系电话</td>
        <td class="p-val">${escapeHtml(doc.party_a.contact_phone)}</td>
      </tr>
      <tr>
        <td class="p-label">乙方（服务方）</td>
        <td colspan="3" class="p-val">${escapeHtml(doc.party_b.company_name)}</td>
      </tr>
      <tr>
        <td class="p-label">对接联系人</td>
        <td class="p-val">${escapeHtml(doc.party_b.contact_name)}</td>
        <td class="p-label">联系电话</td>
        <td class="p-val">${escapeHtml(doc.party_b.contact_phone)}</td>
      </tr>
    </table>

    <p class="intro">根据《中华人民共和国民法典》及相关法律法规，甲乙双方本着平等互利、诚实信用、优势互补的原则，经友好协商，就甲方采购并使用乙方财税软件服务事宜订立本协议，以资共同遵守。</p>

    <h2 class="section-title p2-art1">第一条&nbsp;&nbsp;合作项目、费用及服务期限</h2>
    <p class="sub-lead"><span class="bold">1.1</span> 本次签约采购明细如下（勾选 □ 项以打“√”为准）：</p>
    <table class="prod-table">
      <thead>
        <tr>
          <th class="col-cat">产品/服务类别</th>
          <th class="col-cfg">版本/配置说明</th>
          <th class="col-qty">采购数量</th>
          <th class="col-yr">服务年限</th>
          <th class="col-price">年度单价(元)</th>
          <th class="col-amt">小计(元)</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
        <tr class="total-row">
          <td class="center bold">合同总金额</td>
          <td colspan="5" class="total-cell">
            人民币（小写）：¥ <span class="ul">&nbsp;${escapeHtml(doc.total_amount_str)}&nbsp;</span> 元&nbsp;&nbsp;&nbsp;（大写）：<span class="ul">&nbsp;${escapeHtml(doc.total_amount_rmb)}&nbsp;</span>
          </td>
        </tr>
      </tbody>
    </table>

    <p class="clause-85" style="margin-top:4pt;">
      <span class="bold">1.2 付款与开票：</span>甲方应于本协议生效之日起<span class="ul"> 3 </span>个工作日内向乙方指定收款账户一次性付清全部软件服务费。乙方确认收款后应于<span class="ul"> 5</span>个工作日内为甲方开通系统服务并按约定开具发票。乙方指定收款账户信息如下：
      <span class="bank-line">户名：<span class="ul">${DEFAULT_PARTY_B_NAME} </span>&nbsp;&nbsp;&nbsp;开户行：<span class="ul">${DEFAULT_PARTY_B_BANK} </span>&nbsp;&nbsp;&nbsp;账号：<span class="ul">${DEFAULT_PARTY_B_ACCOUNT} </span></span>
    </p>
    <p class="clause-85" style="margin-bottom:4pt;">
      <span class="bold">1.3 服务有效期限：</span>本协议服务有效期自 ${validStart}起至 ${validEnd}止。协议期满<span class="ul"> 30 </span>日，双方协商续约事宜；若甲方在期满前完成下一周期续费的，本协议按续费周期顺延生效；期满未续费的，乙方有权暂停或终止软件服务。
    </p>

    <h2 class="section-title p2-art2">第二条&nbsp;&nbsp;核心专属权益</h2>
    <p class="clause-85"><span class="bold">2.1 续费同价权益：</span>在甲方按期连续续费且合作账套规模不低于本协议约定档位的前提下，协议到期续费或合作期内新增企业账套，就本协议已约定的同版本、同功能产品，乙方承诺沿用本次签约单价，不单方面涨价或溢价。如后续推出全新独立增值模块或因国家财税政策、第三方接口成本发生重大调整的，由双方另行友好协商确定。</p>
    <p class="clause-85"><span class="bold">2.2 免费账套置换权益：</span>合作期内，甲方名下服务企业因工商注销或停止经营不再需要记账报税的，经甲方提交相应证明并由乙方核实后，可免费等额置换为新企业账套，乙方不收取开户费、置换费或手续费等额外费用。</p>
    <p class="clause-85"><span class="bold">2.3 中途新增账套按月折算权益：</span>合作期内甲方如需中途增补新增账套，新增账套的服务到期日与原有存量账套到期日保持一致，费用按照【对应产品年度单价÷12×剩余服务月数】折算收取（不足一个自然月的按一个月计），不按全年原价计费。</p>

    <h2 class="section-title p2-art3">第三条&nbsp;&nbsp;客户资源保护与竞业约定</h2>
    <p class="clause-90"><span class="bold">3.1</span> 甲方通过乙方软件系统服务的全部终端企业客户，其客户资源及业务权益均归甲方所有。本协议履行期间，乙方不得利用系统数据主动联络甲方服务中的客户，不得以任何形式抢夺或变相抢夺甲方客户资源。</p>
    <p class="clause-90"><span class="bold">3.2</span> 如终端客户主动联系乙方咨询财税代账服务的，经核实该客户确属甲方有效服务期内且在乙方系统内可查的存量客户，乙方不得承接其同类代账服务，并应协助引导该客户交由甲方继续承接服务。</p>
    <p class="clause-90" style="margin-bottom:5pt;"><span class="bold">3.3</span> 如甲方拟面向其客户拓展高端财税、合规咨询等衍生业务的，乙方可在技术与产品层面予以协助并探索有益于双方的合作模式，具体合作方案由双方另行协商，原有客户资源仍归甲方所有。</p>

    <div class="running-footer">第 2 页 / 共 4 页</div>
  </section>

  <!-- 第 3 页 -->
  <section class="page">
    <div class="running-header">智算通软件用户服务协议</div>

    <h2 class="section-title">第四条&nbsp;&nbsp;双方权利与义务</h2>
    <p class="sub-head-90"><span class="bold">4.1 </span>甲方权利与义务</p>
    <p class="indent-item-90"><span class="bold">（1）</span>按照本协议约定按时、足额向乙方支付全部软件服务费用；</p>
    <p class="indent-item-90"><span class="bold">（2）</span>合法合规使用乙方软件系统，积极配合乙方完成远程技术调试、账套迁移、人员培训及业务对接等工作；</p>
    <p class="indent-item-90" style="margin-bottom:4pt;"><span class="bold">（3）</span>妥善保管系统账号、密码及权限配置，不得向无关第三方出租、出借或非法共享账号；甲方对其录入及申报的财务、税务数据的真实性、准确性、完整性与合法性承担全部法律责任，并应在每期申报前自行核对确认申报结果。</p>

    <p class="sub-head-90" style="margin-top:2pt;"><span class="bold">4.2 </span>乙方权利与义务</p>
    <p class="indent-item-90"><span class="bold">（1）</span>负责软件系统的日常运维、安全保障、常规版本迭代及与税务申报接口的适配维护，保障软件系统在正常网络与政策环境下的稳定运行；</p>
    <p class="indent-item-90"><span class="bold">（2）</span>严格履行本协议第二条约定的专属权益与价格承诺；</p>
    <p class="indent-item-90"><span class="bold">（3）</span>在服务有效期内持续为甲方提供远程账套迁移协助、在线技术答疑、实操培训及售后运维等技术支持服务；</p>
    <p class="indent-item-90" style="margin-bottom:5pt;"><span class="bold">（4）</span>如甲方逾期未支付本协议项下服务费用（含续费或增补费用），乙方有权暂停甲方的软件使用权限；暂停期间产生的业务延误或损失由甲方自行承担，且不免除其应付费用义务。甲方结清全部欠款后，乙方即时恢复使用权限。</p>

    <h2 class="section-title" style="margin-top:4pt;">第五条&nbsp;&nbsp;知识产权、保密与数据安全</h2>
    <p class="clause-90"><span class="bold">5.1 知识产权：</span>乙方软件系统及其源代码、界面设计、算法模型、商标标识与技术文档的全部知识产权均归乙方所有。本协议仅授予甲方在服务期内按约定范围使用软件的非排他性许可，甲方不得对软件进行反向工程、反编译、复制、转售或侵害乙方知识产权。</p>
    <p class="clause-90"><span class="bold">5.2 保密义务：</span>双方对在本协议订立及履行过程中获知的对方商业秘密、合作价格、技术资料及甲方终端客户财税数据均负有严格保密义务。未经对方书面同意，任何一方不得向第三方披露或用于本协议以外的用途（法律法规或监管机关强制要求的除外）。本保密义务在本协议终止后继续有效。</p>
    <p class="clause-90" style="margin-bottom:4pt;"><span class="bold">5.3 数据归属与导出：</span>甲方在软件系统中存储的业务数据归甲方所有。协议终止或到期不再续约的，甲方应在到期后<span class="ul"> 30 </span>日内自行导出备份数据，逾期乙方有权按数据安全规范予以清理，不再承担数据留存责任。</p>

    <div class="running-footer">第 3 页 / 共 4 页</div>
  </section>

  <!-- 第 4 页 -->
  <section class="page">
    <div class="running-header">智算通软件用户服务协议</div>

    <h2 class="section-title" style="margin-top:0;">第六条&nbsp;&nbsp;违约责任与免责条款</h2>
    <p class="clause-90"><span class="bold">6.1 </span>任何一方违反本协议约定给对方造成实际损失的，应承担相应的违约赔偿责任。逾期超过 30 日的，乙方有权单方解除本协议。</p>
    <p class="clause-90"><span class="bold">6.2 </span>因不可抗力（包括但不限于自然灾害、政策法规变更、政府行为等）、电信运营商网络故障、税务机关电子税务局系统升级或故障、第三方接口中断、黑客攻击，或因甲方自身设备故障、操作失误、未及时核对申报信息等非乙方原因导致的服务中断或损失，乙方不承担赔偿责任，但应及时通知甲方并积极配合排查修复。</p>
    <p class="clause-90" style="margin-bottom:5pt;"><span class="bold">6.3 </span>除法律另有强制性规定外，乙方在本协议项下因软件服务瑕疵承担的累计赔偿责任总额，以甲方就争议服务期间已实际向乙方支付的对应软件服务费为限，且不承担任何间接损失或预期利润损失。</p>

    <h2 class="section-title" style="margin-top:4pt;">第七条&nbsp;&nbsp;争议解决与其他约定</h2>
    <p class="clause-90"><span class="bold">7.1 争议解决：</span>因本协议的签订、履行或解释发生争议的，双方应优先友好协商解决；协商不成的，任何一方均有权向乙方所在地有管辖权的人民法院提起诉讼。</p>
    <p class="clause-90" style="margin-bottom:14pt;"><span class="bold">7.2 生效与份数：</span>本协议未尽事宜，双方可友好协商签订书面补充协议；补充协议与本协议具有同等法律效力。本协议一式两份，甲乙双方各执一份，自双方法定代表人或授权代表签字（或签章）并加盖公章（或合同专用章）之日起正式生效。</p>

    <h2 class="section-title" style="margin-top:4pt;">第八条&nbsp;&nbsp;特别约定（补充条款）</h2>
    <table class="special-table">
      <tr>
        <td class="special-head"><span class="special-head-title">特别约定内容</span><span class="special-head-hint">（本栏约定与本协议正文不一致的，以本栏约定为准；如无特别约定，请手写“无”或划斜线作废；未经双方签字并盖章确认的手写增改均无效）：</span></td>
      </tr>
      <tr>
        <td class="special-body">${specialHtml}</td>
      </tr>
    </table>

    <table class="sign-table">
      <tr class="sign-r0">
        <td class="bold">甲方（盖章）：</td>
        <td class="bold">乙方（盖章）：</td>
      </tr>
      <tr class="sign-r1">
        <td></td>
        <td></td>
      </tr>
      <tr class="sign-r2">
        <td>法定代表人/授权代表签字：________________</td>
        <td>法定代表人/授权代表签字：________________</td>
      </tr>
      <tr class="sign-r3">
        <td>签约日期：${signDate}</td>
        <td>签约日期：${signDate}</td>
      </tr>
    </table>

    <div class="running-footer">第 4 页 / 共 4 页</div>
  </section>
</body>
</html>`;
}
