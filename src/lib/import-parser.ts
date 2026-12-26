import * as XLSX from 'xlsx';
import { normalizeCreditCode, normalizePhone } from './mask';
import type { CustomerTier, ImportPreviewRow } from './types';

function pick(row: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const val = row[k];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  return '';
}

function classifyByRule(raw: {
  company_name: string;
  entity_type: string;
  intended_products: string;
  tier: string;
  notes: string;
}): Pick<ImportPreviewRow, 'entity_type' | 'intended_products' | 'tier' | 'ai_tags' | 'ai_reason' | 'ai_source'> {
  const text = `${raw.company_name} ${raw.entity_type} ${raw.notes}`;
  let entityType = raw.entity_type || '自用企业';
  if (!raw.entity_type) {
    if (/代理记账|会计师?事务|财税咨询|代账/.test(text)) {
      entityType = /无证|代办|代理部/.test(text) ? '无证财税代理' : '持证代账机构';
    } else if (/渠道|软件|科技|ERP|代理商/.test(text)) {
      entityType = '渠道合作';
    } else {
      entityType = '自用企业';
    }
  }

  let products: string[] = [];
  if (raw.intended_products) {
    products = raw.intended_products
      .split(/[,，、;/]/)
      .map((s) => s.trim())
      .filter(Boolean);
  } else {
    if (/账查查|查账通|风险检测|合规检测/.test(text)) products.push('账查查');
    if (/小程序|智蜂小程序/.test(text)) products.push('智蜂小程序');
    if (/开票|发票|税控/.test(text)) products.push('AI开票');
    if (/AI\s*版|自动做账|自动报税|智能化/.test(text)) products.push('乐智蜂AI版');
    if (/管理系统|机构管理/.test(text)) products.push('代账机构管理系统');
    if (entityType === '持证代账机构' && !products.includes('乐智蜂基础版')) {
      products.unshift('乐智蜂基础版');
    }
    if (products.length === 0) {
      products = ['待挖掘'];
    }
  }

  let tier: CustomerTier = 'B';
  if (raw.tier === 'A' || raw.tier === 'B' || raw.tier === 'C') {
    tier = raw.tier;
  } else if (entityType === '持证代账机构' || /百户|重点|头部|双品|渠道/.test(text)) {
    tier = 'A';
  } else if (entityType === '无证财税代理' || /小规模|长尾/.test(text)) {
    tier = 'C';
  }

  const tags: string[] = [];
  if (entityType === '持证代账机构') tags.push('代账机构');
  if (/开票|发票/.test(text)) tags.push('开票需求');
  if (/泉州|丰泽|晋江|石狮|南安|惠安/.test(text)) tags.push('泉州区域');
  if (tags.length === 0) tags.push('待人工补标签');

  return {
    entity_type: entityType,
    intended_products: products,
    tier,
    ai_tags: tags,
    ai_reason: `规则引擎识别：基于企业名称与备注判定为「${entityType}」，建议切入「${products.join('/')}」。`,
    ai_source: 'rule_fallback',
  };
}

async function tryClassifyWithOpenAi(
  rows: Array<{ row_index: number; company_name: string; raw_text: string }>,
): Promise<Map<number, { entity_type: string; intended_products: string[]; tier: CustomerTier; ai_tags: string[]; ai_reason: string }> | null> {
  const baseUrl = process.env.AI_PROVIDER_BASE_URL?.replace(/\/$/, '');
  const apiKey = process.env.AI_PROVIDER_API_KEY;
  const model = process.env.AI_PROVIDER_MODEL || 'deepseek-chat';
  if (!baseUrl || !apiKey || rows.length === 0) return null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              '你是乐智蜂CRM客户分类助手。请对输入的企业列表返回 JSON: {"results":[{"row_index":1,"entity_type":"持证代账机构|无证财税代理|自用企业|渠道合作|无效主体","intended_products":["乐智蜂基础版"|"乐智蜂AI版"|"智蜂小程序"|"账查查"|"AI开票"|"代账机构管理系统"|"待挖掘"],"tier":"A"|"B"|"C","ai_tags":["..."],"ai_reason":"..."}]}',
          },
          {
            role: 'user',
            content: JSON.stringify(rows.slice(0, 40)),
          },
        ],
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return null;
    const json = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = json.choices?.[0]?.message?.content;
    if (!content) return null;
    const parsed = JSON.parse(content) as {
      results?: Array<{
        row_index: number;
        entity_type: string;
        intended_products: string[];
        tier: CustomerTier;
        ai_tags: string[];
        ai_reason: string;
      }>;
    };
    const map = new Map<number, { entity_type: string; intended_products: string[]; tier: CustomerTier; ai_tags: string[]; ai_reason: string }>();
    for (const r of parsed.results ?? []) {
      map.set(r.row_index, r);
    }
    return map;
  } catch {
    return null;
  }
}

export async function parseSpreadsheetToPreviewRows(
  buffer: Buffer,
  fileName: string,
): Promise<{ ai_mode: 'openai_compatible' | 'rule_fallback'; rows: ImportPreviewRow[] }> {
  const isCsv = fileName.toLowerCase().endsWith('.csv');
  const wb = isCsv
    ? XLSX.read(buffer.toString('utf-8').replace(/^\uFEFF/, ''), { type: 'string', raw: false })
    : XLSX.read(buffer, { type: 'buffer', raw: false });
  const firstSheet = wb.SheetNames[0];
  if (!firstSheet) {
    throw new Error('VALIDATION_ERROR: 未在文件中检测到工作表');
  }
  const sheet = wb.Sheets[firstSheet];
  const rawRecords = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

  const intermediate = rawRecords
    .map((r, i) => {
      const company_name = pick(r, ['企业名称', '公司名称', '客户名称', '名称', 'company_name']);
      if (!company_name) return null;
      return {
        row_index: i + 1,
        company_name,
        credit_code: normalizeCreditCode(pick(r, ['统一社会信用代码', '税号', '信用代码', 'credit_code'])),
        entity_type: pick(r, ['主体类型', '客户类型', '类型', 'entity_type']),
        taxpayer_type: pick(r, ['纳税人类型', 'taxpayer_type']) || '一般纳税人',
        intended_products: pick(r, ['意向产品', '推荐产品', '产品', 'intended_products']),
        tier: pick(r, ['客户分级', '分级', '等级', 'tier']).toUpperCase(),
        province: pick(r, ['省', '省份', 'province']) || null,
        city: pick(r, ['市', '城市', 'city']) || null,
        district: pick(r, ['区', '县', '区县', 'district']) || null,
        contact_name: pick(r, ['联系人', '姓名', '负责人', 'contact_name']) || null,
        contact_role: pick(r, ['岗位', '职位', '角色', 'contact_role']) || null,
        contact_phone: normalizePhone(pick(r, ['手机号', '电话', '联系电话', '手机', 'phone', 'contact_phone'])),
        lead_source: pick(r, ['来源', '线索来源', 'lead_source']) || `表格导入(${fileName})`,
        notes: pick(r, ['备注', '说明', '描述', 'notes']),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  if (intermediate.length === 0) {
    throw new Error('VALIDATION_ERROR: 未识别到包含「企业名称」的有效数据行');
  }

  const aiMap = await tryClassifyWithOpenAi(
    intermediate.map((r) => ({
      row_index: r.row_index,
      company_name: r.company_name,
      raw_text: `${r.entity_type} ${r.intended_products} ${r.notes} ${r.province ?? ''}${r.city ?? ''}${r.district ?? ''}`,
    })),
  );

  const aiMode: 'openai_compatible' | 'rule_fallback' = aiMap ? 'openai_compatible' : 'rule_fallback';

  const rows: ImportPreviewRow[] = intermediate.map((r) => {
    const aiHit = aiMap?.get(r.row_index);
    const classified = aiHit
      ? {
          entity_type: aiHit.entity_type || r.entity_type || '自用企业',
          intended_products: aiHit.intended_products?.length ? aiHit.intended_products : ['待挖掘'],
          tier: (aiHit.tier === 'A' || aiHit.tier === 'B' || aiHit.tier === 'C' ? aiHit.tier : 'B') as CustomerTier,
          ai_tags: aiHit.ai_tags ?? [],
          ai_reason: aiHit.ai_reason || 'AI 接口识别完成',
          ai_source: 'openai_compatible' as const,
        }
      : classifyByRule(r);

    return {
      row_index: r.row_index,
      company_name: r.company_name,
      credit_code: r.credit_code,
      entity_type: classified.entity_type,
      taxpayer_type: r.taxpayer_type,
      intended_products: classified.intended_products,
      tier: classified.tier,
      ai_tags: classified.ai_tags,
      ai_reason: classified.ai_reason,
      province: r.province,
      city: r.city,
      district: r.district,
      contact_name: r.contact_name,
      contact_role: r.contact_role,
      contact_phone: r.contact_phone,
      lead_source: r.lead_source,
      conflict_status: 'none',
      conflict_customer_id: null,
      conflict_owner_name: null,
      conflict_message: null,
      ai_source: classified.ai_source,
    };
  });

  return { ai_mode: aiMode, rows };
}

export function buildTemplateCsv(): string {
  const header = ['企业名称', '统一社会信用代码', '主体类型', '纳税人类型', '意向产品', '客户分级', '省份', '城市', '区县', '联系人', '岗位', '手机号', '来源', '备注'];
  const sample1 = ['泉州示例财税代理有限公司', '91350503MA99DEMO01', '持证代账机构', '一般纳税人', '乐智蜂基础版/AI开票', 'A', '福建省', '泉州市', '丰泽区', '李总', '老板', '13800001234', '泉州摸底名单', '服务约150户企业'];
  const sample2 = ['晋江示例贸易有限公司', '91350582MA99DEMO02', '自用企业', '一般纳税人', 'AI开票', 'B', '福建省', '泉州市', '晋江市', '张会计', '开票员', '13900005678', '官网试用', '日常开票量较大'];
  return '\uFEFF' + [header, sample1, sample2].map((r) => r.map((v) => `"${v.replace(/"/g, '""')}"`).join(',')).join('\n');
}
