import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { callAiJson } from './ai-provider';
import { HttpError } from './auth';
import { CITY_TO_PROVINCE, DISTRICT_CANDIDATES, PROVINCE_LIST, REGION_OPTIONS } from './china-regions';
import { withLocalDb } from './local-db';
import { normalizeCompanyName, normalizeCreditCode, normalizePhone } from './mask';
import { createSupabaseDataClient, createSupabaseServiceClient, isSupabaseConfigured } from './supabase/server';
import { canUploadToPool, resolveManagedTeamScope } from './team-scope';
import {
  TIER_LABELS,
  type AiSourceLabel,
  ColumnMappingItem,
  ContactMatchSource,
  Customer,
  CustomerContact,
  CustomerPool,
  CustomerTier,
  ImportFieldDiff,
  ImportInspectResponse,
  ImportMappingTemplate,
  ImportSheetSummary,
  ImportTargetField,
  PoolStatus,
  SalesTeam,
  SmartImportRow,
  SmartRowDecision,
  SmartTransformResponse,
  UserProfile,
} from './types';

const STAGING_DIR = path.join(process.cwd(), 'data', 'import-staging');
const ARCHIVE_DIR = path.join(process.cwd(), 'data', 'import-templates-archive');
const STAGING_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const STANDARD_TEMPLATE_HEADERS = [
  '企业名称',
  '统一社会信用代码',
  '主体类型',
  '纳税人类型',
  '意向产品',
  '意向度等级',
  '省份',
  '城市',
  '区县',
  '联系人',
  '岗位',
  '手机号',
  '来源',
  '备注',
] as const;

const FIELD_TO_TEMPLATE_COLUMNS: Partial<Record<ImportTargetField, string[]>> = {
  company_name: ['企业名称'],
  credit_code: ['统一社会信用代码'],
  entity_type: ['主体类型'],
  taxpayer_type: ['纳税人类型'],
  intended_products: ['意向产品'],
  tier: ['意向度等级'],
  province: ['省份'],
  city: ['城市'],
  district: ['区县'],
  address_composite: ['省份', '城市', '区县'],
  contact_name: ['联系人'],
  contact_role: ['岗位'],
  contact_phone: ['手机号'],
  contact_composite: ['联系人', '岗位', '手机号'],
  lead_source: ['来源'],
  notes: ['备注'],
};

export function computeTemplateCoverage(
  mappings: Array<{ target_field: ImportTargetField }>,
): { matched_columns: string[]; empty_columns: string[] } {
  const matchedSet = new Set<string>();
  for (const m of mappings) {
    const cols = FIELD_TO_TEMPLATE_COLUMNS[m.target_field];
    if (cols) cols.forEach((c) => matchedSet.add(c));
  }
  const matched_columns = STANDARD_TEMPLATE_HEADERS.filter((h) => matchedSet.has(h));
  const empty_columns = STANDARD_TEMPLATE_HEADERS.filter((h) => !matchedSet.has(h));
  return { matched_columns, empty_columns };
}

const VALID_TARGET_FIELDS: ImportTargetField[] = [
  'company_name',
  'credit_code',
  'entity_type',
  'taxpayer_type',
  'intended_products',
  'tier',
  'province',
  'city',
  'district',
  'address_composite',
  'contact_name',
  'contact_role',
  'contact_phone',
  'contact_wechat',
  'contact_composite',
  'lead_source',
  'notes',
  'extra_field',
  'ignore',
];

interface StagedImportSession {
  session_id: string;
  batch_id: string;
  operator_id?: string;
  file_name: string;
  selected_sheet: string;
  sheet_names: string[];
  detected_header_row: number;
  banner_rows: string[][];
  headers: string[];
  raw_rows: Array<Record<string, string>>;
  created_at: string;
}

function stagingPathFor(sessionId: string): string {
  if (!UUID_RE.test(sessionId)) {
    throw new HttpError(400, 'INVALID_SESSION_ID', '无效的导入会话 ID');
  }
  return path.join(STAGING_DIR, `${sessionId}.json`);
}

async function cleanupExpiredStagingFiles(): Promise<void> {
  try {
    const entries = await fs.readdir(STAGING_DIR);
    const now = Date.now();
    await Promise.all(
      entries.map(async (file) => {
        if (!file.endsWith('.json') && !file.endsWith('.xlsx') && !file.endsWith('.bin')) return;
        const full = path.join(STAGING_DIR, file);
        const stat = await fs.stat(full).catch(() => null);
        if (stat && now - stat.mtimeMs > STAGING_TTL_MS) {
          await fs.unlink(full).catch(() => undefined);
        }
      }),
    );
  } catch {
    // directory may not exist yet
  }
}

function stagingRawPathFor(sessionId: string): string {
  if (!UUID_RE.test(sessionId)) {
    throw new HttpError(400, 'INVALID_SESSION_ID', '无效的导入会话 ID');
  }
  return path.join(STAGING_DIR, `${sessionId}-raw.bin`);
}

export interface ParsedMultiPhones {
  primary: string | null;
  additional: string[];
  all: string[];
  invalidTokens: string[];
}

const PHONE_PLACEHOLDER_RE = /^(-+|—+|–+|无|暂无|空|未知|n\/?a|none|null|undefined|\*+)$/i;
const MOBILE_RE = /^1[3-9]\d{9}$/;
const LANDLINE_RE = /^0\d{2,3}-?\d{7,8}(?:-\d{1,5})?$/;
const HOTLINE_RE = /^[48]00-?\d{3}-?\d{4}$/;

const PHONE_EMBEDDED_RE = /(?:1[3-9]\d[\s-]?\d{4}[\s-]?\d{4}|0\d{2,3}-?\d{7,8}(?:-\d{1,5})?|[48]00-?\d{3}-?\d{4})/g;

/**
 * 智能拆分同一单元格/多列合并的多个电话号码（支持 ; ； , ， 、 / | 换行 空格 分隔）。
 * 去重并优先将 11 位手机号排为主号码，其余有效号码放入 additional，仅真正非法片段进入 invalidTokens。
 * 当单元格内附带联系人姓名或标签（如 "13800001111(钱经理)"、"钱经理：13800001111"）且成功提取到有效号码时，不会将纯文字误报为格式异常。
 */
export function parseMultiPhones(raw: string | null | undefined): ParsedMultiPhones {
  if (!raw || !raw.trim()) {
    return { primary: null, additional: [], all: [], invalidTokens: [] };
  }
  const tokens = raw
    .split(/[;；,，、/|\\\r\n\t]+|\s{1,}/)
    .map((t) => t.trim())
    .filter(Boolean);

  const mobiles: string[] = [];
  const others: string[] = [];
  const seen = new Set<string>();
  const invalidTokens: string[] = [];
  const textOnlyTokens: string[] = [];

  const pushValidPhone = (rawPhone: string): boolean => {
    const candidate = rawPhone
      .replace(/^\+?86[\s\-]?/, '')
      .replace(/[\s()（）+]/g, '');
    if (!candidate || PHONE_PLACEHOLDER_RE.test(candidate)) return false;

    if (MOBILE_RE.test(candidate)) {
      if (!seen.has(candidate)) {
        seen.add(candidate);
        mobiles.push(candidate);
      }
      return true;
    }

    const digitsOnly = candidate.replace(/-/g, '');
    if (MOBILE_RE.test(digitsOnly)) {
      if (!seen.has(digitsOnly)) {
        seen.add(digitsOnly);
        mobiles.push(digitsOnly);
      }
      return true;
    }

    if (LANDLINE_RE.test(candidate) || HOTLINE_RE.test(candidate) || /^0\d{9,11}$/.test(digitsOnly)) {
      const normalized = candidate.includes('-') ? candidate : digitsOnly;
      if (!seen.has(digitsOnly)) {
        seen.add(digitsOnly);
        others.push(normalized);
      }
      return true;
    }
    return false;
  };

  for (const tok of tokens) {
    if (PHONE_PLACEHOLDER_RE.test(tok)) continue;
    // 去掉括注标签（如 "13800001234(微信)" 或 "13800001234(钱经理)" -> "13800001234"）
    const strippedNote = tok.replace(/[（(][^）)]*[）)]/g, '').trim();

    if (pushValidPhone(strippedNote)) continue;

    // 尝试从混合文本中提取内嵌号码（如 "钱经理：13800001111"、"电话:13800001111"）
    const embedded = tok.match(PHONE_EMBEDDED_RE) ?? [];
    if (embedded.length > 0) {
      let matchedAny = false;
      for (const em of embedded) {
        if (pushValidPhone(em)) matchedAny = true;
      }
      if (matchedAny) continue;
    }

    // 完全不含数字的纯文字（如 "钱经理"、"王会计"、"联系电话"）暂存，若整格有有效号则不误报
    if (!/\d/.test(tok)) {
      textOnlyTokens.push(tok);
      continue;
    }

    invalidTokens.push(tok);
  }

  const all = [...mobiles, ...others];
  if (all.length === 0 && textOnlyTokens.length > 0) {
    invalidTokens.push(...textOnlyTokens);
  }
  return {
    primary: all[0] ?? null,
    additional: all.slice(1),
    all,
    invalidTokens,
  };
}

export interface StandardTemplateRowInput {
  company_name: string;
  credit_code: string | null;
  entity_type: string | null;
  taxpayer_type: string | null;
  intended_products: string[];
  tier: CustomerTier | null;
  province: string | null;
  city: string | null;
  district: string | null;
  contact_name: string | null;
  contact_role: string | null;
  contact_phone: string | null;
  additional_phones?: string[];
  lead_source: string | null;
  notes?: string | null;
}

export function parseTierValue(raw: string | null | undefined): CustomerTier | null {
  if (!raw) return null;
  const s = String(raw).trim().toUpperCase();
  if (!s) return null;
  if (/高意向|强意向|很意向|高|^A级?$/.test(s)) return 'A';
  if (/中意向|一般意向|中等|中|^B级?$/.test(s)) return 'B';
  if (/低意向|弱意向|观望|低|^C级?$/.test(s)) return 'C';
  if (/无意向|暂无意向|明确拒绝|拒绝|无|^D级?$/.test(s)) return 'D';
  return null;
}

function rowToStandardTemplateArray(r: StandardTemplateRowInput): string[] {
  const allPhones = [
    ...(r.contact_phone ? [r.contact_phone] : []),
    ...(r.additional_phones ?? []),
  ].filter(Boolean);
  const uniquePhones = Array.from(new Set(allPhones));
  return [
    r.company_name ?? '',
    r.credit_code ?? '',
    r.entity_type ?? '',
    r.taxpayer_type ?? '',
    (r.intended_products ?? []).join('/'),
    r.tier ? (TIER_LABELS[r.tier] ?? '') : '',
    r.province ?? '',
    r.city ?? '',
    r.district ?? '',
    r.contact_name ?? '',
    r.contact_role ?? '',
    uniquePhones.join(';'),
    r.lead_source ?? '',
    r.notes ?? '',
  ];
}

export function buildStandardTemplateWorkbookBuffer(rows: StandardTemplateRowInput[]): Buffer {
  const aoa: string[][] = [
    [...STANDARD_TEMPLATE_HEADERS],
    ...rows.map(rowToStandardTemplateArray),
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  // 强制所有单元格为文本格式，防止长数字税号或手机号被 Excel 转科学计数法
  const range = XLSX.utils.decode_range(ws['!ref'] || 'A1');
  for (let r = range.s.r; r <= range.e.r; r++) {
    for (let c = range.s.c; c <= range.e.c; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = ws[addr];
      if (cell) {
        cell.t = 's';
        cell.z = '@';
        cell.v = String(cell.v ?? '');
      }
    }
  }
  ws['!cols'] = [
    { wch: 28 }, { wch: 22 }, { wch: 14 }, { wch: 12 }, { wch: 18 },
    { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 12 },
    { wch: 12 }, { wch: 15 }, { wch: 16 }, { wch: 28 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '客户池标准导入模板');
  return Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
}

export function buildBlankStandardTemplateXlsxBuffer(): Buffer {
  return buildStandardTemplateWorkbookBuffer([
    {
      company_name: '泉州示例财税代理有限公司',
      credit_code: '91350503MA99DEMO01',
      entity_type: '持证代账机构',
      taxpayer_type: '一般纳税人',
      intended_products: ['乐智蜂基础版', 'AI开票'],
      tier: 'A',
      province: '福建省',
      city: '泉州市',
      district: '丰泽区',
      contact_name: '李总',
      contact_role: '老板',
      contact_phone: '13800001234',
      lead_source: '泉州摸底名单',
      notes: '服务约150户企业',
    },
  ]);
}

export function buildStandardTemplateCsv(rows: StandardTemplateRowInput[]): string {
  const aoa: string[][] = [
    [...STANDARD_TEMPLATE_HEADERS],
    ...rows.map(rowToStandardTemplateArray),
  ];
  return (
    '\uFEFF' +
    aoa
      .map((line) =>
        line
          .map((cell) => {
            let str = String(cell ?? '');
            const trimmed = str.replace(/^[\uFEFF ]+/, '');
            if (trimmed.length > 0 && /^[=+\-@\t\r]/.test(trimmed)) str = `'${str}`;
            return `"${str.replace(/"/g, '""')}"`;
          })
          .join(','),
      )
      .join('\n')
  );
}

/**
 * 解析标准 14 列模板 .xlsx 文件，作为最终写入客户池的权威数据源。
 */
export function parseStandardTemplateWorkbook(buffer: Buffer): StandardTemplateRowInput[] {
  const wb = XLSX.read(buffer, { type: 'buffer', raw: true });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) {
    throw new HttpError(400, 'INVALID_TEMPLATE', '标准模板文件中未检测到工作表');
  }
  const sheet = wb.Sheets[sheetName];
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: '' });
  if (aoa.length === 0) {
    throw new HttpError(400, 'INVALID_TEMPLATE', '标准模板文件内容为空');
  }
  const headerRow = (aoa[0] ?? []).map((h) => String(h ?? '').trim());
  const idxOf = (colName: string) => headerRow.indexOf(colName);
  const compIdx = idxOf('企业名称');
  if (compIdx === -1) {
    throw new HttpError(400, 'INVALID_TEMPLATE', '标准模板缺少必需列「企业名称」');
  }

  const getVal = (row: unknown[], colName: string): string => {
    const i = idxOf(colName);
    if (i === -1) return '';
    return cleanCellValue(row[i]).trim();
  };

  const results: StandardTemplateRowInput[] = [];
  for (let r = 1; r < aoa.length; r++) {
    const row = aoa[r] ?? [];
    const company_name = cleanCellValue(row[compIdx]).trim();
    if (!company_name) continue;
    const tierRaw = getVal(row, '意向度等级') || getVal(row, '客户分级');
    const tier: CustomerTier | null = parseTierValue(tierRaw);
    const prodsRaw = getVal(row, '意向产品');
    const intended_products = prodsRaw
      ? prodsRaw.split(/[,，、;/]/).map((s) => s.trim()).filter(Boolean)
      : [];

    const parsedPhones = parseMultiPhones(getVal(row, '手机号'));
    results.push({
      company_name,
      credit_code: normalizeCreditCode(getVal(row, '统一社会信用代码')),
      entity_type: getVal(row, '主体类型') || null,
      taxpayer_type: getVal(row, '纳税人类型') || null,
      intended_products,
      tier,
      province: getVal(row, '省份') || null,
      city: getVal(row, '城市') || null,
      district: getVal(row, '区县') || null,
      contact_name: getVal(row, '联系人') || null,
      contact_role: getVal(row, '岗位') || null,
      contact_phone: parsedPhones.primary,
      additional_phones: parsedPhones.additional,
      lead_source: getVal(row, '来源') || null,
      notes: getVal(row, '备注') || null,
    });
  }
  return results;
}

function buildFriendlyTemplateFileName(originalName: string, ext: 'xlsx' | 'csv'): string {
  const base = originalName.replace(/\.(xlsx|xls|csv)$/i, '').replace(/[^\w\u4e00-\u9fa5\-]+/g, '_').slice(0, 40) || '客户名单';
  return `${base}-标准模板.${ext}`;
}

function stagingTemplatePathFor(sessionId: string): string {
  if (!UUID_RE.test(sessionId)) {
    throw new HttpError(400, 'INVALID_SESSION_ID', '无效的导入会话 ID');
  }
  return path.join(STAGING_DIR, `${sessionId}-template.xlsx`);
}

function archiveTemplatePathFor(batchId: string): string {
  if (!UUID_RE.test(batchId)) {
    throw new HttpError(400, 'INVALID_BATCH_ID', '无效的导入批次 ID');
  }
  return path.join(ARCHIVE_DIR, `${batchId}.xlsx`);
}

export async function getStagedTemplateFile(
  user: UserProfile,
  sessionId: string,
  format: 'xlsx' | 'csv',
): Promise<{ buffer: Buffer; fileName: string; contentType: string }> {
  const session = await readStagedSession(sessionId);
  if (user.role === 'sales_manager' && session.operator_id && session.operator_id !== user.id) {
    throw new HttpError(403, 'FORBIDDEN', '无权下载他人创建的导入模板会话');
  }
  const xlsxPath = stagingTemplatePathFor(sessionId);
  let xlsxBuf: Buffer;
  try {
    xlsxBuf = await fs.readFile(xlsxPath);
  } catch {
    throw new HttpError(404, 'TEMPLATE_NOT_READY', '标准模板文件尚未生成或已过期，请重新执行转换');
  }
  if (format === 'csv') {
    const parsedRows = parseStandardTemplateWorkbook(xlsxBuf);
    return {
      buffer: Buffer.from(buildStandardTemplateCsv(parsedRows), 'utf-8'),
      fileName: buildFriendlyTemplateFileName(session.file_name, 'csv'),
      contentType: 'text/csv; charset=utf-8',
    };
  }
  return {
    buffer: xlsxBuf,
    fileName: buildFriendlyTemplateFileName(session.file_name, 'xlsx'),
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  };
}

export async function getArchivedBatchTemplateFile(
  user: UserProfile,
  batchId: string,
): Promise<{ buffer: Buffer; fileName: string }> {
  type BatchMeta = {
    operator_id: string | null;
    pool_id: string | null;
    file_name: string | null;
    template_file_name: string | null;
  };
  let meta: BatchMeta | null = null;
  let allPools: CustomerPool[] = [];
  let teams: SalesTeam[] = [];

  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const [bRes, pRes, tRes] = await Promise.all([
      service.from('import_batches').select('operator_id, pool_id, file_name, template_file_name').eq('id', batchId).maybeSingle(),
      service.from('customer_pools').select('*'),
      service.from('sales_teams').select('*'),
    ]);
    meta = (bRes.data as BatchMeta | null) ?? null;
    allPools = (pRes.data ?? []) as CustomerPool[];
    teams = (tRes.data ?? []) as SalesTeam[];
  } else {
    const localData = await withLocalDb((db) => {
      const hit = db.import_batches.find((b) => b.id === batchId);
      const m: BatchMeta | null = hit
        ? {
            operator_id: hit.operator_id ?? null,
            pool_id: hit.pool_id ?? null,
            file_name: hit.file_name ?? null,
            template_file_name: hit.template_file_name ?? null,
          }
        : null;
      return { meta: m, allPools: db.customer_pools, teams: db.sales_teams ?? [] };
    });
    meta = localData.meta;
    allPools = localData.allPools;
    teams = localData.teams;
  }

  if (user.role === 'sales_manager') {
    const managedScope = resolveManagedTeamScope(user, teams, []);
    const managedPoolIds = new Set(
      allPools.filter((p) => p.team_id && managedScope.managedTeamIds.has(p.team_id)).map((p) => p.id),
    );
    const allowed = Boolean(
      meta && (meta.operator_id === user.id || (meta.pool_id && managedPoolIds.has(meta.pool_id))),
    );
    if (!allowed) {
      throw new HttpError(403, 'TEAM_FORBIDDEN', '无权下载其他团队或公司公共池的历史导入模板');
    }
  }

  const archivePath = archiveTemplatePathFor(batchId);
  let buffer: Buffer;
  try {
    buffer = await fs.readFile(archivePath);
  } catch {
    throw new HttpError(404, 'ARCHIVE_NOT_FOUND', '该批次未归档标准模板文件');
  }
  const fileName =
    meta?.template_file_name || buildFriendlyTemplateFileName(meta?.file_name || batchId.slice(0, 8), 'xlsx');
  return { buffer, fileName };
}

async function writeStagedSession(session: StagedImportSession): Promise<void> {
  await cleanupExpiredStagingFiles();
  await fs.mkdir(STAGING_DIR, { recursive: true });
  const filePath = stagingPathFor(session.session_id);
  await fs.writeFile(filePath, JSON.stringify(session), 'utf-8');
}

async function readStagedSession(sessionId: string): Promise<StagedImportSession> {
  const filePath = stagingPathFor(sessionId);
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    return JSON.parse(raw) as StagedImportSession;
  } catch {
    throw new HttpError(404, 'SESSION_EXPIRED', '导入会话已过期或不存在，请重新上传表格');
  }
}

export function computeHeaderSignature(headers: string[]): string {
  const norm = headers
    .map((h) => h.trim().replace(/[\s()（）:：*]+/g, '').toLowerCase())
    .filter(Boolean)
    .sort()
    .join('|');
  return crypto.createHash('sha256').update(norm).digest('hex').slice(0, 16);
}

function cleanCellValue(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return '';
    // Handle Excel scientific notation numeric phone/ID values safely
    if (Number.isInteger(val) && Math.abs(val) >= 1e9 && Math.abs(val) < 1e16) {
      return val.toFixed(0);
    }
    return String(val);
  }
  const str = String(val).trim();
  // Convert scientific notation strings like "1.38597E+10" back when possible
  if (/^\d+(\.\d+)?[eE]\+\d+$/.test(str)) {
    const num = Number(str);
    if (Number.isFinite(num) && Math.abs(num) >= 1e9 && Math.abs(num) < 1e16) {
      return num.toFixed(0);
    }
  }
  return str;
}

const HEADER_SCORE_RE =
  /(企业|公司|机构|客户|单位|名称|税号|信用代码|纳税人|主体|类型|意向|产品|分级|等级|省|市|区|县|地址|联系|法人|老板|负责人|电话|手机|微信|来源|备注|说明|许可证|户数)/;

function detectHeaderRowIndex(matrix: string[][]): number {
  let bestIdx = 0;
  let bestScore = -1;
  const maxScan = Math.min(matrix.length, 10);
  for (let i = 0; i < maxScan; i++) {
    const row = matrix[i] ?? [];
    const nonEmpty = row.map((c) => c.trim()).filter(Boolean);
    if (nonEmpty.length < 2) continue;
    const uniqueCount = new Set(nonEmpty).size;
    let kwHits = 0;
    for (const cell of nonEmpty) {
      if (cell.length <= 28 && HEADER_SCORE_RE.test(cell)) kwHits += 1;
    }
    // Merged banner rows typically have 1 very long cell
    const longPenalty = nonEmpty.some((c) => c.length > 36) ? 3 : 0;
    const score = uniqueCount * 1.2 + kwHits * 4 - longPenalty;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

const COMPANY_COL_RE = /(企业名称|公司名称|机构名称|机构全称|客户名称|单位名称|企业全称|公司全称|商户名称|名称|企业名|机构名|company_name|corp_name)/i;
const CREDIT_COL_RE = /(统一社会信用代码|信用代码|税号|纳税人识别号|纳税人识别码|注册号|credit_code)/i;
const PHONE_COL_RE = /(手机号|联系电话|电话|手机|联系方式|更多电话|法人及电话|老板及电话|phone|mobile)/i;
const SHEET_GOOD_RE = /(推荐|存续|在业|客户|名单|明细|有效|整理表|企业表|总表)/;
const SHEET_BAD_RE = /(概览|汇总|统计|目录|说明|简介|剔除|排除|已删除|作废|重复|疑似|核对|草稿|日志)/;

function sheetToMatrix(sheet: XLSX.WorkSheet): string[][] {
  const rawMatrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: true,
    defval: '',
  });
  return rawMatrix
    .map((row) => (Array.isArray(row) ? row.map(cleanCellValue) : []))
    .filter((row) => row.some((c) => c !== ''));
}

function scoreSheetForCustomerImport(
  sheetName: string,
  matrix: string[][],
): { score: number; headerRow: number; rowCount: number; hasCompanyCol: boolean } {
  if (matrix.length < 2) {
    return { score: -100, headerRow: 0, rowCount: 0, hasCompanyCol: false };
  }
  const headerRow = detectHeaderRowIndex(matrix);
  const headerCells = (matrix[headerRow] ?? []).map((c) => c.trim()).filter(Boolean);
  const rowCount = Math.max(0, matrix.length - headerRow - 1);
  const hasCompanyCol = headerCells.some((h) => COMPANY_COL_RE.test(h) && !/数量|占比|统计项/.test(h));
  const hasCreditCol = headerCells.some((h) => CREDIT_COL_RE.test(h));
  const hasPhoneCol = headerCells.some((h) => PHONE_COL_RE.test(h));

  let score = 0;
  if (hasCompanyCol) score += 60;
  if (hasCreditCol) score += 25;
  if (hasPhoneCol) score += 20;
  if (SHEET_GOOD_RE.test(sheetName)) score += 18;
  if (SHEET_BAD_RE.test(sheetName)) score -= 35;
  score += Math.min(rowCount, 500) * 0.04;
  return { score, headerRow, rowCount, hasCompanyCol };
}

function parseWorkbookMatrix(buffer: Buffer, fileName: string, requestedSheet?: string): {
  sheet_names: string[];
  sheet_summaries: ImportSheetSummary[];
  selected_sheet: string;
  auto_selected_sheet: boolean;
  matrix: string[][];
} {
  const isCsv = fileName.toLowerCase().endsWith('.csv');
  const wb = isCsv
    ? XLSX.read(buffer.toString('utf-8').replace(/^\uFEFF/, ''), { type: 'string', raw: true })
    : XLSX.read(buffer, { type: 'buffer', raw: true });
  const sheet_names = wb.SheetNames;
  if (sheet_names.length === 0) {
    throw new HttpError(400, 'VALIDATION_ERROR', '未在文件中检测到有效工作表');
  }

  const matrices = new Map<string, string[][]>();
  const sheet_summaries: ImportSheetSummary[] = [];
  let bestSheet = sheet_names[0];
  let bestScore = -Infinity;

  for (const name of sheet_names) {
    const mat = sheetToMatrix(wb.Sheets[name]);
    matrices.set(name, mat);
    const scored = scoreSheetForCustomerImport(name, mat);
    sheet_summaries.push({
      name,
      row_count: scored.rowCount,
      has_company_col: scored.hasCompanyCol,
    });
    if (scored.score > bestScore) {
      bestScore = scored.score;
      bestSheet = name;
    }
  }

  const userPicked = Boolean(requestedSheet && sheet_names.includes(requestedSheet));
  const selected_sheet = userPicked ? requestedSheet! : bestSheet;
  const auto_selected_sheet = !userPicked && sheet_names.length > 1 && selected_sheet !== sheet_names[0];
  const matrix = matrices.get(selected_sheet) ?? [];
  if (matrix.length === 0) {
    throw new HttpError(400, 'VALIDATION_ERROR', `工作表「${selected_sheet}」内容为空`);
  }
  return { sheet_names, sheet_summaries, selected_sheet, auto_selected_sheet, matrix };
}

function makeUniqueHeaders(rawRow: string[]): string[] {
  const seen = new Map<string, number>();
  return rawRow.map((cell, idx) => {
    const base = cell.trim() || `未命名列${idx + 1}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
}

function guessFieldByRule(header: string, samples: string[]): { target_field: ImportTargetField; confidence: number; reason: string; extra_label?: string } {
  const h = header.trim().replace(/[\s()（）:：*]+/g, '');
  const sampleText = samples.join(' ');

  if (/^(企业|公司|机构|客户|单位|商户)?(全称|名称|名)$|company_name|corp_name|机构全称|企业名|机构名/.test(h)) {
    return { target_field: 'company_name', confidence: 0.96, reason: '表头匹配企业名称语义' };
  }
  if (/信用代码|税号|纳税人识别码|纳税识别号|纳税人识别号|credit_code|tax_no|统一代码|注册号/.test(h)) {
    return { target_field: 'credit_code', confidence: 0.96, reason: '表头匹配统一社会信用代码/税号语义' };
  }
  if (/手机.*(联系人|姓名|对应|归属|人)|电话.*(联系人|姓名|对应|归属|人)|号码.*(联系人|姓名|对应|归属|人)|联系方式.*(联系人|姓名)/i.test(h)) {
    return { target_field: 'contact_name', confidence: 0.93, reason: '优先级① 手机号对应联系人' };
  }
  const hasPhonePairedSample =
    samples.length > 0 &&
    samples.some((s) => /1[3-9]\d[\s-]?\d{4}[\s-]?\d{4}|0\d{2,3}-?\d{7,8}/.test(s) && Boolean(extractPhonePairedContact([s], null)));
  if (
    /法人及电话|老板及电话|联系(人)?及?(电话|手机)|contact_composite|联系方式/.test(h) ||
    (/法人|老板|联系|手机|电话|号码/i.test(h) && hasPhonePairedSample)
  ) {
    return { target_field: 'contact_composite', confidence: 0.92, reason: '优先级① 手机对应联系人/复合列，将优先拆出姓名与号码' };
  }
  if (/办公地址|经营地址|注册地址|公司地址|详细地址|所在地区|地址|address/.test(h)) {
    return { target_field: 'address_composite', confidence: 0.88, reason: '检测到地址列，将自动拆分省/市/区县' };
  }
  if (/^(省|省份|所属省份|province)$/i.test(h)) {
    return { target_field: 'province', confidence: 0.95, reason: '表头匹配省份字段' };
  }
  if (/^(市|城市|所属城市|地市|city)$/i.test(h)) {
    return { target_field: 'city', confidence: 0.95, reason: '表头匹配城市字段' };
  }
  if (/^(区|县|区县|所属区县|district)$/i.test(h)) {
    return { target_field: 'district', confidence: 0.95, reason: '表头匹配区县字段' };
  }
  if (/主体类型|客户类型|机构类型|企业类型|类型|entity_type/.test(h)) {
    return { target_field: 'entity_type', confidence: 0.9, reason: '表头匹配主体类型字段' };
  }
  if (/纳税人类型|纳税性质|taxpayer_type/.test(h)) {
    return { target_field: 'taxpayer_type', confidence: 0.92, reason: '表头匹配纳税人类型字段' };
  }
  if (/意向产品|推荐产品|关注产品|产品|intended_products/.test(h)) {
    return { target_field: 'intended_products', confidence: 0.9, reason: '表头匹配意向产品字段' };
  }
  if (/意向度|意向等级|意向度等级|客户分级|分级|等级|级别|tier/.test(h)) {
    return { target_field: 'tier', confidence: 0.88, reason: '表头匹配意向度等级字段' };
  }
  if (/微信|wechat/.test(h)) {
    return { target_field: 'contact_wechat', confidence: 0.9, reason: '表头匹配微信号字段' };
  }
  if (/岗位|职位|职务|角色|role/.test(h)) {
    return { target_field: 'contact_role', confidence: 0.9, reason: '表头匹配联系人岗位字段' };
  }
  if (/手机|电话|联系电话|号码|有效手机号|更多电话|phone|mobile|tel/i.test(h)) {
    return { target_field: 'contact_phone', confidence: 0.94, reason: '表头匹配联系电话字段' };
  }
  if (/(相关联系人|主要联系人|主联系人|业务联系人|客户联系人|财务联系人|开票联系人|对接人|经办人|联络人|联系人|contact_name)/i.test(h) && !/法人|法定代表人/.test(h)) {
    return { target_field: 'contact_name', confidence: 0.91, reason: '优先级② 相关联系人' };
  }
  if (/法定代表人|法人代表|法人|实际控制人|负责人|经营者|老板|总经理|执行董事|董事长/.test(h)) {
    return { target_field: 'contact_name', confidence: 0.88, reason: '优先级③ 法人/负责人（前两级为空时自动兜底）' };
  }
  if (/^(姓名|人名|人员|主要人员|高管|成员|监事|董事)$/i.test(h)) {
    return { target_field: 'contact_name', confidence: 0.78, reason: '优先级④ 疑似人名列（前三级为空时兜底）' };
  }
  if (/来源|渠道来源|获客渠道|lead_source/.test(h)) {
    return { target_field: 'lead_source', confidence: 0.9, reason: '表头匹配线索来源字段' };
  }
  if (/备注|说明|描述|跟进摘要|notes|remark/i.test(h)) {
    return { target_field: 'notes', confidence: 0.86, reason: '表头匹配备注字段（供AI分类参考）' };
  }
  if (/^(序号|编号|no\.?|id|#)$/i.test(h)) {
    return { target_field: 'ignore', confidence: 0.9, reason: '序号/行号列不在标准模板中，默认忽略' };
  }
  if (
    samples.length > 0 &&
    !/状态|登记|行业|经营范围|地址|日期|时间|资本|金额|规模|人数|统计|数量|占比|产品|等级|意向|来源|类型|省份|城市|区县|区域|街道|许可证|批准|代码|税号|邮箱|网址|备注|说明/.test(h)
  ) {
    const validPersonSamples = samples.filter((s) => Boolean(extractPlausiblePersonName(s, { requireCommonSurname: true })));
    if (validPersonSamples.length >= 1 && validPersonSamples.length / samples.length >= 0.5) {
      return { target_field: 'contact_name', confidence: 0.72, reason: '优先级④ 疑似人名列（前三级为空时兜底）' };
    }
  }
  return {
    target_field: 'ignore',
    confidence: 0.85,
    reason: '标准模板无此列，默认忽略（不会强行写入模板；如需保留可手动改选备注或扩展字段）',
  };
}

// =============================================================================
// 映射模板管理
// =============================================================================
export async function listMappingTemplates(user: UserProfile): Promise<ImportMappingTemplate[]> {
  if (!['boss', 'admin', 'sales_manager'].includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '仅管理员或销售主管可查看映射模板');
  }
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { data, error } = await supabase
      .from('import_mapping_templates')
      .select('*')
      .order('updated_at', { ascending: false });
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    return (data as ImportMappingTemplate[]) ?? [];
  }
  return withLocalDb((db) =>
    [...(db.import_mapping_templates ?? [])].sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
  );
}

export async function saveMappingTemplate(
  user: UserProfile,
  input: {
    name: string;
    headers: string[];
    mappings: Array<{ source_header: string; target_field: ImportTargetField; extra_label?: string }>;
  },
): Promise<ImportMappingTemplate> {
  if (!['boss', 'admin', 'sales_manager'].includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '仅管理员或销售主管可保存映射模板');
  }
  const sig = computeHeaderSignature(input.headers);
  const nowIso = new Date().toISOString();

  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { data, error } = await supabase
      .from('import_mapping_templates')
      .insert({
        name: input.name.trim(),
        header_signature: sig,
        headers: input.headers,
        mappings: input.mappings,
        created_by: user.id,
      })
      .select('*')
      .single();
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    return data as ImportMappingTemplate;
  }

  return withLocalDb((db) => {
    const existing = db.import_mapping_templates.find((t) => t.header_signature === sig && t.name === input.name.trim());
    if (existing) {
      existing.headers = input.headers;
      existing.mappings = input.mappings;
      existing.updated_at = nowIso;
      return existing;
    }
    const created: ImportMappingTemplate = {
      id: crypto.randomUUID(),
      name: input.name.trim(),
      header_signature: sig,
      headers: input.headers,
      mappings: input.mappings,
      created_by: user.id,
      created_at: nowIso,
      updated_at: nowIso,
    };
    db.import_mapping_templates.unshift(created);
    return created;
  }, true);
}

export async function deleteMappingTemplate(user: UserProfile, id: string): Promise<void> {
  if (!['boss', 'admin', 'sales_manager'].includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '仅管理员或销售主管可删除映射模板');
  }
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { error } = await supabase.from('import_mapping_templates').delete().eq('id', id);
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    return;
  }
  await withLocalDb((db) => {
    const idx = db.import_mapping_templates.findIndex((t) => t.id === id);
    if (idx === -1) throw new HttpError(404, 'NOT_FOUND', '映射模板不存在');
    db.import_mapping_templates.splice(idx, 1);
  }, true);
}

// =============================================================================
// 第①步：上传表格 -> 嗅探表头行 -> AI 语义列映射建议
// =============================================================================
const MAPPING_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    mappings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          source_header: { type: 'string' },
          target_field: {
            type: 'string',
            enum: [
              'company_name', 'credit_code', 'entity_type', 'taxpayer_type', 'intended_products',
              'tier', 'province', 'city', 'district', 'address_composite',
              'contact_name', 'contact_role', 'contact_phone', 'contact_composite',
              'lead_source', 'notes', 'ignore',
            ],
          },
          confidence: { type: 'number' },
          reason: { type: 'string' },
        },
        required: ['source_header', 'target_field', 'confidence', 'reason'],
      },
    },
  },
  required: ['mappings'],
};

export async function inspectUploadedSpreadsheet(
  user: UserProfile,
  buffer: Buffer,
  fileName: string,
  opts?: { sheetName?: string; headerRowIndex?: number; reuseSessionId?: string; reuseBatchId?: string },
): Promise<ImportInspectResponse> {
  const { sheet_names, sheet_summaries, selected_sheet, auto_selected_sheet, matrix } = parseWorkbookMatrix(
    buffer,
    fileName,
    opts?.sheetName,
  );
  const detectedHeaderRow =
    typeof opts?.headerRowIndex === 'number' && opts.headerRowIndex >= 0 && opts.headerRowIndex < matrix.length
      ? opts.headerRowIndex
      : detectHeaderRowIndex(matrix);

  const banner_rows = matrix.slice(0, detectedHeaderRow);
  const headerRaw = matrix[detectedHeaderRow] ?? [];
  const headers = makeUniqueHeaders(headerRaw);
  const dataMatrix = matrix.slice(detectedHeaderRow + 1);

  const raw_rows: Array<Record<string, string>> = dataMatrix
    .map((cells) => {
      const rec: Record<string, string> = {};
      let nonEmpty = 0;
      headers.forEach((h, i) => {
        const val = (cells[i] ?? '').trim();
        rec[h] = val;
        if (val) nonEmpty += 1;
      });
      return nonEmpty > 0 ? rec : null;
    })
    .filter((r): r is Record<string, string> => r !== null);

  if (raw_rows.length === 0) {
    throw new HttpError(400, 'VALIDATION_ERROR', `工作表「${selected_sheet}」表头下方未检测到有效数据行`);
  }

  const sample_rows = raw_rows.slice(0, 5);
  const header_signature = computeHeaderSignature(headers);

  // 检查是否命中已保存的映射模板
  const allTemplates = await listMappingTemplates(user).catch(() => [] as ImportMappingTemplate[]);
  const matched_template = allTemplates.find((t) => t.header_signature === header_signature) ?? null;

  let ai_mode: AiSourceLabel = 'rule_fallback';
  let ai_notice: string | null = null;
  let mappings: ColumnMappingItem[] = [];

  if (matched_template) {
    const tMap = new Map(matched_template.mappings.map((m) => [m.source_header, m]));
    mappings = headers.map((h) => {
      const samples = raw_rows.slice(0, 3).map((r) => r[h]).filter(Boolean);
      const hit = tMap.get(h);
      if (hit && VALID_TARGET_FIELDS.includes(hit.target_field)) {
        return {
          source_header: h,
          sample_values: samples,
          target_field: hit.target_field,
          extra_label: hit.extra_label,
          confidence: 1,
          reason: `命中模板「${matched_template.name}」`,
        };
      }
      const guessed = guessFieldByRule(h, samples);
      return { source_header: h, sample_values: samples, ...guessed };
    });
    ai_notice = `已自动复用映射模板「${matched_template.name}」，可确认或微调`;
  } else {
    // 截断样例值并移除换行符，配合 responseJsonSchema 强制保证 Gemini 合法 JSON 输出
    const schemaPayload = headers.map((h) => ({
      source_header: h,
      sample_values: raw_rows
        .slice(0, 3)
        .map((r) => (r[h] ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 40))
        .filter(Boolean)
        .slice(0, 3),
    }));
    const systemPrompt = `你是乐智蜂CRM的标准模板对齐专家。系统有一份固定的 14 列客户池标准模板：
[${STANDARD_TEMPLATE_HEADERS.join(', ')}]
请判断用户上传表格的每一列对应标准模板的哪个字段。严格规则：
- 如果原表某列语义匹配标准模板的某列，映射到对应 target_field；
- 如果原表某列是包含省市区的复合地址列，映射为 address_composite；
- 如果原表某列同时包含联系人姓名/岗位/电话，映射为 contact_composite；
- 联系人优先级规则：系统会按「① 手机号对应联系人 → ② 相关联系人 → ③ 法人/负责人 → ④ 疑似人名 → ⑤ 无则未命名联系人兜底」逐行自动选取；允许将多个候选联系人列（如「相关联系人」「法定代表人」「主要人员」「姓名」）同时映射为 contact_name，系统不会互相覆盖，请在 reason 中标明对应优先级；
- 如果原表某列不在上述 14 列标准模板内且不是候选联系人/人名列（如序号、经营范围、成立日期、注册资本、许可证号、服务户数、登记状态等），一律返回 ignore！
reason 请简短（不超过20字），不要输出双引号。`;

    const aiResp = await callAiJson<{
      mappings?: Array<{
        source_header: string;
        target_field: string;
        extra_label?: string;
        confidence?: number;
        reason?: string;
      }>;
    }>(systemPrompt, JSON.stringify({ columns: schemaPayload }), {
      timeoutMs: 20000,
      retries: 1,
      responseJsonSchema: MAPPING_JSON_SCHEMA,
    });

    const aiHitMap = new Map<string, { target_field: ImportTargetField; extra_label?: string; confidence: number; reason: string }>();
    if (aiResp.result?.data?.mappings?.length) {
      ai_mode = aiResp.result.provider;
      for (const item of aiResp.result.data.mappings) {
        if (item.source_header && VALID_TARGET_FIELDS.includes(item.target_field as ImportTargetField)) {
          aiHitMap.set(item.source_header, {
            target_field: item.target_field as ImportTargetField,
            extra_label: item.extra_label?.trim() || item.source_header,
            confidence: typeof item.confidence === 'number' ? Math.min(Math.max(item.confidence, 0), 1) : 0.85,
            reason: item.reason?.trim() || 'AI 语义识别',
          });
        }
      }
    } else if (aiResp.errorSummary) {
      ai_notice = `AI 模型暂不可用（${aiResp.errorSummary}），已自动降级为中文语义规则词典识别`;
    }

    mappings = headers.map((h) => {
      const samples = raw_rows.slice(0, 3).map((r) => r[h]).filter(Boolean);
      const aiHit = aiHitMap.get(h);
      if (aiHit) {
        return {
          source_header: h,
          sample_values: samples,
          target_field: aiHit.target_field,
          extra_label: aiHit.target_field === 'extra_field' ? (aiHit.extra_label || h) : undefined,
          confidence: aiHit.confidence,
          reason: aiHit.reason,
        };
      }
      const guessed = guessFieldByRule(h, samples);
      return { source_header: h, sample_values: samples, ...guessed };
    });
  }

  const session_id = opts?.reuseSessionId || crypto.randomUUID();
  const batch_id = opts?.reuseBatchId || crypto.randomUUID();
  await writeStagedSession({
    session_id,
    batch_id,
    operator_id: user.id,
    file_name: fileName,
    selected_sheet,
    sheet_names,
    detected_header_row: detectedHeaderRow,
    banner_rows,
    headers,
    raw_rows,
    created_at: new Date().toISOString(),
  });
  // 同时保存原始上传文件二进制，支持第②步免重传秒切工作表/表头行
  if (!opts?.reuseSessionId) {
    await fs.writeFile(stagingRawPathFor(session_id), buffer);
  }

  const missing_required: ImportTargetField[] = mappings.some((m) => m.target_field === 'company_name')
    ? []
    : ['company_name'];
  const extra_field_count = mappings.filter((m) => m.target_field === 'extra_field').length;
  const template_coverage = computeTemplateCoverage(mappings);

  return {
    session_id,
    batch_id,
    file_name: fileName,
    sheet_names,
    sheet_summaries,
    selected_sheet,
    auto_selected_sheet,
    detected_header_row: detectedHeaderRow,
    banner_rows,
    total_raw_rows: raw_rows.length,
    headers,
    sample_rows,
    mappings,
    header_signature,
    matched_template,
    ai_mode,
    ai_notice,
    missing_required,
    extra_field_count,
    standard_template_headers: [...STANDARD_TEMPLATE_HEADERS],
    template_coverage,
  };
}

export async function reinspectStagedSession(
  user: UserProfile,
  sessionId: string,
  opts: { sheetName?: string; headerRowIndex?: number },
): Promise<ImportInspectResponse> {
  if (!['boss', 'admin', 'sales_manager'].includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '仅老板、管理员或销售主管可切换工作表');
  }
  const session = await readStagedSession(sessionId);
  const rawPath = stagingRawPathFor(sessionId);
  let rawBuf: Buffer;
  try {
    rawBuf = await fs.readFile(rawPath);
  } catch {
    throw new HttpError(404, 'RAW_FILE_EXPIRED', '原始表格缓存已过期，请重新上传文件');
  }
  return inspectUploadedSpreadsheet(user, rawBuf, session.file_name, {
    sheetName: opts.sheetName ?? session.selected_sheet,
    headerRowIndex: opts.headerRowIndex,
    reuseSessionId: session.session_id,
    reuseBatchId: session.batch_id,
  });
}

// =============================================================================
// 复合字段拆分工具（基于全国 34 个省级行政区 / 365 市 / 3450 区县）
// =============================================================================
const MUNICIPALITIES = new Set(['北京市', '天津市', '上海市', '重庆市']);

const PROVINCE_LIST_SORTED = [...PROVINCE_LIST].sort((a, b) => b.length - a.length);

const PROVINCE_ALIASES: Array<[string, string]> = [
  ['内蒙古', '内蒙古自治区'],
  ['黑龙江', '黑龙江省'],
  ['新疆', '新疆维吾尔自治区'],
  ['广西', '广西壮族自治区'],
  ['宁夏', '宁夏回族自治区'],
  ['西藏', '西藏自治区'],
  ['香港', '香港特别行政区'],
  ['澳门', '澳门特别行政区'],
  ['台湾', '台湾省'],
  ['北京', '北京市'],
  ['天津', '天津市'],
  ['上海', '上海市'],
  ['重庆', '重庆市'],
  ['河北', '河北省'],
  ['山西', '山西省'],
  ['辽宁', '辽宁省'],
  ['吉林', '吉林省'],
  ['江苏', '江苏省'],
  ['浙江', '浙江省'],
  ['安徽', '安徽省'],
  ['福建', '福建省'],
  ['江西', '江西省'],
  ['山东', '山东省'],
  ['河南', '河南省'],
  ['湖北', '湖北省'],
  ['湖南', '湖南省'],
  ['广东', '广东省'],
  ['海南', '海南省'],
  ['四川', '四川省'],
  ['贵州', '贵州省'],
  ['云南', '云南省'],
  ['陕西', '陕西省'],
  ['甘肃', '甘肃省'],
  ['青海', '青海省'],
];

const SHORT_CITY_MAP = new Map<string, { city: string; province: string }>();
for (const [city, prov] of Object.entries(CITY_TO_PROVINCE)) {
  if (city.endsWith('市') && city.length >= 3) {
    const short = city.slice(0, -1);
    if (!SHORT_CITY_MAP.has(short)) {
      SHORT_CITY_MAP.set(short, { city, province: prov });
    }
  }
}

export function splitCompositeAddress(raw: string): { province: string | null; city: string | null; district: string | null } {
  const s = raw.trim();
  if (!s) return { province: null, city: null, district: null };
  let province: string | null = null;
  let city: string | null = null;
  let district: string | null = null;
  let rest = s.replace(/^中华人民共和国/, '').trim();

  // 1. 省份匹配：优先全称，其次前缀简称（防止误伤企业名）
  for (const p of PROVINCE_LIST_SORTED) {
    const idx = rest.indexOf(p);
    if (idx !== -1) {
      province = p;
      rest = rest.slice(0, idx) + rest.slice(idx + p.length);
      break;
    }
  }
  if (!province) {
    const trimmed = rest.replace(/^[\s,，/·\-]+/, '');
    for (const [alias, full] of PROVINCE_ALIASES) {
      if (trimmed.startsWith(alias)) {
        const after = trimmed.slice(alias.length);
        const matchesSubRegion =
          after === '' ||
          /^[\s,，/·\-]/.test(after) ||
          /^[一-龥]{2,}(?:市|自治州|地区|盟|区|县|特别行政区|镇|乡)/.test(after) ||
          (MUNICIPALITIES.has(full) && /^[一-龥]{2,}/.test(after));
        if (matchesSubRegion) {
          province = full;
          rest = after;
          break;
        }
      }
    }
  }

  rest = rest.replace(/^[\s,，/·\-]+/, '');

  // 直辖市直接归入同名市级键
  if (province && MUNICIPALITIES.has(province)) {
    city = province;
    rest = rest.replace(new RegExp(`^(?:${province}|市辖区)`), '');
  }

  // 2. 地级市 / 自治州 / 地区 / 盟 / 县级市 匹配
  if (!city) {
    if (province && REGION_OPTIONS[province]) {
      const provCities = Object.keys(REGION_OPTIONS[province]).sort((a, b) => b.length - a.length);
      for (const c of provCities) {
        if (c === '省直辖县级行政区划' || c === '自治区直辖县级行政区划') continue;
        const idx = rest.indexOf(c);
        if (idx !== -1) {
          city = c;
          rest = rest.slice(0, idx) + rest.slice(idx + c.length);
          break;
        }
      }
      if (!city) {
        for (const c of provCities) {
          if (c.endsWith('市') && c.length >= 3) {
            const short = c.slice(0, -1);
            if (rest.startsWith(short)) {
              city = c;
              rest = rest.slice(short.length);
              break;
            }
          }
        }
      }
    }

    if (!city) {
      const cityTokens = rest.match(/[一-龥]{2,12}(?:自治州|地区|盟|市)/g) ?? [];
      for (const token of cityTokens) {
        const mappedProv = CITY_TO_PROVINCE[token];
        if (mappedProv && (!province || mappedProv === province)) {
          city = token;
          province = province || mappedProv;
          const idx = rest.indexOf(token);
          if (idx !== -1) rest = rest.slice(0, idx) + rest.slice(idx + token.length);
          break;
        }
        const dCands = DISTRICT_CANDIDATES[token];
        if (dCands && dCands.length > 0) {
          const matched = province ? dCands.filter((c) => c.province === province) : dCands;
          if (matched.length === 1) {
            district = token;
            city = matched[0].city;
            province = province || matched[0].province;
            const idx = rest.indexOf(token);
            if (idx !== -1) rest = rest.slice(0, idx) + rest.slice(idx + token.length);
            break;
          }
          if (!district && matched.length > 0) {
            district = token;
            const idx = rest.indexOf(token);
            if (idx !== -1) rest = rest.slice(0, idx) + rest.slice(idx + token.length);
          }
        }
      }
    }

    if (!city && !province) {
      const head = rest.replace(/^[\s,，/·\-]+/, '');
      for (const [short, info] of SHORT_CITY_MAP.entries()) {
        if (head.startsWith(short)) {
          const after = head.slice(short.length);
          if (after === '' || /^[\s,，/·\-]/.test(after) || /^[一-龥]{2,}/.test(after)) {
            city = info.city;
            province = info.province;
            rest = after;
            break;
          }
        }
      }
    }
  }

  // 3. 区县 / 县级市 / 镇街 匹配
  if (!district) {
    rest = rest.replace(/^[\s,，/·\-]+/, '');
    if (province && city && REGION_OPTIONS[province]?.[city]) {
      const distList = [...REGION_OPTIONS[province][city]].sort((a, b) => b.length - a.length);
      for (const d of distList) {
        if (rest.includes(d)) {
          district = d;
          break;
        }
      }
      if (!district) {
        for (const d of distList) {
          if (d.length >= 3 && (d.endsWith('区') || d.endsWith('县') || d.endsWith('市'))) {
            const short = d.slice(0, -1);
            if (rest.startsWith(short) || rest.includes(` ${short}`) || rest === short) {
              district = d;
              break;
            }
          }
        }
      }
    } else if (province && REGION_OPTIONS[province]) {
      for (const [c, distList] of Object.entries(REGION_OPTIONS[province])) {
        const sortedD = [...distList].sort((a, b) => b.length - a.length);
        const hit = sortedD.find((d) => rest.includes(d));
        if (hit) {
          city = c;
          district = hit;
          break;
        }
      }
    }

    if (!district) {
      const distTokens = rest.match(/[一-龥]{2,10}(?:自治县|自治旗|林区|特区|区|县|旗|市|镇|乡)/g) ?? [];
      for (const token of distTokens) {
        if (token === city) continue;
        const cands = DISTRICT_CANDIDATES[token];
        if (cands && cands.length > 0) {
          const filtered = cands.filter(
            (c) => (!province || c.province === province) && (!city || c.city === city),
          );
          district = token;
          if (filtered.length === 1) {
            city = city || filtered[0].city;
            province = province || filtered[0].province;
          }
          break;
        }
        if (!district && (token.endsWith('区') || token.endsWith('县'))) {
          district = token;
        }
      }
    }
  }

  return { province, city, district };
}

const COMMON_CHINESE_SURNAMES = new Set(
  '赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜戚谢邹喻柏水窦章云苏潘葛奚范彭郎鲁韦昌马苗凤花方俞任袁柳酆鲍史唐费廉岑薛雷贺倪汤滕殷罗毕郝邬安常乐于时傅皮卞齐康伍余元卜顾孟平黄和穆萧尹姚邵湛汪祁毛禹狄米贝明藏计伏成戴谈宋茅庞熊纪舒屈项祝董梁杜阮蓝闵席季麻强贾路娄危江童颜郭梅盛林刁钟徐邱骆高夏蔡田樊胡凌霍虞万支柯昝管卢莫经房裘缪干解应宗丁宣贲邓郁单杭洪包诸左石崔吉钮龚程嵇邢滑裴陆荣翁荀羊於惠甄曲家封芮羿储靳汲邴糜松井段富巫乌焦巴弓牧隗山谷车侯宓蓬全郗班仰秋仲伊宫宁仇栾暴甘钭厉戎祖武符刘景詹束龙叶幸司韶郜黎蓟薄印宿白怀蒲邰从鄂索咸籍赖卓蔺屠蒙池乔阴郁胥能苍双闻莘党翟谭贡劳逄姬申扶堵冉宰郦雍郤璩桑桂濮牛寿通边扈燕冀郏浦尚农温别庄晏柴瞿阎充慕连茹习宦艾鱼容向古易慎戈廖庾终暨居衡步都耿满弘匡国文寇广禄阙东欧殳沃利蔚越夔隆师巩厍聂晁勾敖融冷辛阚那简饶空曾毋沙乜养鞠须丰巢关蒯相查后荆红游竺权逯盖益桓公晋楚闫法汝鄢涂钦归海岳帅缑亢况商牟佘伯赏墨哈谯笪年爱阳佟肖付丘覃'.split(''),
);

const COMPOUND_CHINESE_SURNAMES = new Set([
  '欧阳', '司马', '上官', '诸葛', '皇甫', '东方', '南宫', '慕容', '夏侯', '尉迟',
  '公孙', '长孙', '宇文', '司徒', '令狐', '端木', '百里', '西门', '独孤', '鲜于',
  '闻人', '钟离', '赫连', '轩辕', '申屠', '淳于', '太叔', '濮阳', '宗政',
]);

const HONORIFIC_OR_TITLE_RE = /(法定代表人|法人代表|法人|总经理|董事长|执行董事|财务总监|财务主管|财务负责人|财务|老板|会计|开票员|负责人|经理|总监|主管|助理|专员|顾问|老师|先生|女士|小姐|总)$/;

const NON_PERSON_EXACT = new Set([
  '无', '暂无', '未知', '空', '待补充', '未命名联系人', '个人', '个体', '企业', '公司',
  '法人', '联系人', '相关联系人', '主要联系人', '负责人', '老板', '财务', '会计',
  '存续', '在业', '注销', '吊销', '迁出', '迁入', '停业', '清算', '正常', '异常', '开业', '筹建',
  '一般纳税人', '小规模', '小微', '小微企业', '高意向', '中意向', '低意向', '无意向', '未评估',
  '持证代账机构', '无证财税代理', '自用企业', '渠道合作', '无效主体', '待挖掘', '已核实', '待跟进',
  '公海', '私海', '是', '否', '有', '男', '女', '汉族', '中国', '国内', '外资', '合资', '独资',
  '民营', '国企', '其他', '其它', '微信', '同号', '同微信', '办公', '手机', '电话', '座机', '固话',
  '总经理', '董事长', '执行董事', '财务总监', '财务主管', '财务负责人', '经理', '总监', '主管', '助理', '专员', '顾问',
]);

const NON_PERSON_PATTERN = /(有限公司|有限责任公司|股份|集团|企业|公司|事务所|中心|工作室|经营部|个体户|合作社|商行|厂$|店$|研究院|协会|学会|委员会|银行|支行|分行|大学|学院|学校|医院|政府|局$|厅$|处$|科$|街道|社区|村$|镇$|乡$|省$|市$|区$|县$|路\d*|号$|大厦|广场|园区|工业园|开发|科技|信息|贸易|商贸|实业|投资|控股|咨询|财税|代账|记账|代理|服务|管理|文化|传媒|网络|软件|电子|机械|建材|物流|供应链|医疗|教育|餐饮|酒店|建筑|工程|装饰|设计|制造|加工|批发|零售|农业|食品|纺织|服装|鞋业|化工|能源|环保|金融|保险|证券|纳税人|意向|电话|手机|号码|固话|座机|传真|热线|客服|总机|微信|邮箱|网址|地址|备注|说明|状态|正常|异常|存续|在业|注销|吊销|开票|双品|代账版|未命名)/;

const PHONE_LABEL_PREFIX_RE = /^(?:联系电话|有效手机号|更多电话|手机号|电话|手机|固话|座机|传真|客服|总机|联系人|相关联系人|主要联系人|法定代表人|法人|微信|tel|phone|mobile)\s*[:：\-]?\s*/i;

const PRIORITY_1_HEADER_RE = /手机.*(联系人|姓名|对应|归属|人)|电话.*(联系人|姓名|对应|归属|人)|号码.*(联系人|姓名|对应|归属|人)|联系方式.*(联系人|姓名)/i;
const PRIORITY_2_HEADER_RE = /相关联系人|主要联系人|主联系人|业务联系人|客户联系人|财务联系人|开票联系人|对接人|经办人|联络人|联系人|contact_name/i;
const PRIORITY_3_HEADER_RE = /法定代表人|法人代表|法人|实际控制人|负责人|经营者|老板|总经理|执行董事|董事长|投资人|股东|财务负责人/;
const PRIORITY_4_NAME_HEADER_RE = /姓名|人名|人员|主要人员|高管|成员|监事|董事|经理|主管|财务|会计|name/i;
const NON_NAME_HEADER_RE = /企业|公司|机构|客户|单位|产品|状态|登记|行业|经营范围|地址|日期|时间|资本|金额|规模|人数|税号|代码|网址|邮箱|备注|说明|统计|数量|占比|序号|编号|等级|意向|来源|类型|省份|城市|区县|区域|街道|许可证|批准|电话|手机|传真|微信|company|corp|file|sheet/i;

const EXCLUDED_SCAN_TARGET_FIELDS = new Set<ImportTargetField>([
  'company_name',
  'credit_code',
  'entity_type',
  'taxpayer_type',
  'intended_products',
  'tier',
  'province',
  'city',
  'district',
  'address_composite',
  'contact_phone',
  'contact_wechat',
  'contact_role',
  'lead_source',
  'notes',
]);

function startsWithChineseSurname(text: string): boolean {
  if (text.length >= 2 && COMPOUND_CHINESE_SURNAMES.has(text.slice(0, 2))) return true;
  if (text.length >= 1 && COMMON_CHINESE_SURNAMES.has(text[0])) return true;
  return false;
}

function validateSinglePersonCandidate(
  candidate: string,
  roleHint: string | null,
  requireCommonSurname: boolean,
): { name: string; role: string | null } | null {
  const clean = candidate.replace(PHONE_LABEL_PREFIX_RE, '').replace(/^[\s:：\-/|,，;；()（）]+|[\s:：\-/|,，;；()（）]+$/g, '').trim();
  if (!clean || clean.length < 2 || PHONE_PLACEHOLDER_RE.test(clean)) return null;
  if (NON_PERSON_EXACT.has(clean)) return null;
  if (/\d/.test(clean)) return null;

  // 姓氏 + 称谓/职务（如 "钱经理"、"孙助理"、"周老板"、"赵财务"、"陈总"、"王会计"）
  const titleMatch = clean.match(HONORIFIC_OR_TITLE_RE);
  if (titleMatch) {
    const prefix = clean.slice(0, clean.length - titleMatch[0].length);
    if (
      (prefix.length === 1 && COMMON_CHINESE_SURNAMES.has(prefix)) ||
      (prefix.length === 2 && COMPOUND_CHINESE_SURNAMES.has(prefix))
    ) {
      if (!NON_PERSON_PATTERN.test(clean)) {
        return { name: clean, role: roleHint };
      }
    }
    // 含完整姓名 + 称谓（例如 "林建国经理"），若前缀为2-3字合法姓名且未命中黑名单
    if (/^[\u4e00-\u9fa5]{2,3}$/.test(prefix) && !NON_PERSON_EXACT.has(prefix) && !NON_PERSON_PATTERN.test(prefix)) {
      if (!requireCommonSurname || startsWithChineseSurname(prefix)) {
        return { name: prefix, role: roleHint || titleMatch[0] };
      }
    }
    // 纯称谓无姓（如 "总经理"、"老板"）直接拒绝
    return null;
  }

  if (NON_PERSON_PATTERN.test(clean)) return null;

  // 标准中文姓名（2-4个纯汉字）
  if (/^[\u4e00-\u9fa5]{2,4}$/.test(clean)) {
    if (requireCommonSurname && !startsWithChineseSurname(clean)) return null;
    return { name: clean, role: roleHint };
  }

  // 非严格模式下兼容英文名（如 Jason / David Lin）
  if (!requireCommonSurname && /^[A-Za-z]{2,15}(?:\s+[A-Za-z]{1,15})?$/.test(clean)) {
    if (/^(na|n\/a|null|none|nil|unknown|test|tel|phone|mobile|wechat|fax|email|admin|vip)$/i.test(clean)) {
      return null;
    }
    return { name: clean, role: roleHint };
  }

  return null;
}

/**
 * 从单元格文本中识别合理人名（过滤公司名、状态词、行业/地区词、占位符等）。
 * 正确区分「林建国(老板)」（括号内为岗位）与「(钱经理)」（剥离手机号后仅剩括号，括号内为人名）。
 */
export function extractPlausiblePersonName(
  rawVal: string | null | undefined,
  opts?: { requireCommonSurname?: boolean },
): { name: string; role: string | null } | null {
  if (!rawVal || !rawVal.trim()) return null;
  const requireCommonSurname = Boolean(opts?.requireCommonSurname);
  const segments = rawVal
    .split(/[、,，;；/|\r\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const seg of segments) {
    let rest = seg.replace(PHONE_EMBEDDED_RE, ' ').replace(PHONE_LABEL_PREFIX_RE, '').trim();
    if (!rest || PHONE_PLACEHOLDER_RE.test(rest)) continue;

    let role: string | null = null;
    const parenMatch = rest.match(/[（(]([^）)]+)[）)]/);
    if (parenMatch) {
      const inside = parenMatch[1].trim();
      const outside = rest.replace(parenMatch[0], ' ').replace(/^[\s:：\-/|,，;；]+|[\s:：\-/|,，;；]+$/g, '').trim();
      if (outside) {
        role = inside;
        rest = outside;
      } else {
        // 剥离号码后只剩括号内容（如 "13859001111(钱经理)" -> "(钱经理)"），括号内即联系人姓名
        rest = inside;
      }
    }

    // 处理空格分隔的「姓名 岗位」形式（如 "林建国 财务总监"）
    const spaceParts = rest.split(/\s+/).filter(Boolean);
    if (spaceParts.length >= 2) {
      const last = spaceParts[spaceParts.length - 1];
      if (NON_PERSON_EXACT.has(last) && HONORIFIC_OR_TITLE_RE.test(last)) {
        role = role || last;
        rest = spaceParts.slice(0, -1).join(' ');
      }
    }

    const hit = validateSinglePersonCandidate(rest, role, requireCommonSurname);
    if (hit) return hit;

    // 多词空格拆分兜底（例如 "备注 钱经理"）
    if (spaceParts.length >= 2) {
      for (const part of spaceParts) {
        const partHit = validateSinglePersonCandidate(part, role, requireCommonSurname);
        if (partHit) return partHit;
      }
    }
  }
  return null;
}

/**
 * 从 contact_phone / contact_composite 原始单元格中提取与手机号成对出现的联系人姓名（优先级①）。
 */
export function extractPhonePairedContact(
  cells: string[],
  primaryPhone: string | null,
): { name: string; role: string | null } | null {
  const normPrimary = primaryPhone ? primaryPhone.replace(/\D/g, '') : null;

  const segmentsWithPhone: Array<{ seg: string; matchesPrimary: boolean }> = [];
  for (const cell of cells) {
    if (!cell || !cell.trim()) continue;
    const parts = cell.split(/[;；,，、\r\n|]+/).map((p) => p.trim()).filter(Boolean);
    for (const part of parts) {
      const found = part.match(PHONE_EMBEDDED_RE);
      if (!found || found.length === 0) continue;
      const matchesPrimary = Boolean(
        normPrimary && found.some((p) => p.replace(/\D/g, '') === normPrimary),
      );
      segmentsWithPhone.push({ seg: part, matchesPrimary });
    }
  }

  // 优先检查主手机号所在片段
  const ordered = [
    ...segmentsWithPhone.filter((x) => x.matchesPrimary),
    ...segmentsWithPhone.filter((x) => !x.matchesPrimary),
  ];
  for (const item of ordered) {
    const cleaned = item.seg.replace(PHONE_EMBEDDED_RE, ' ').trim();
    const hit = extractPlausiblePersonName(cleaned, { requireCommonSurname: false });
    if (hit) return hit;
  }

  // 兜底：整格只出现 1 个姓名 + 多个号码（如 "林建国(老板) 13859798801; 13900000000"）
  for (const cell of cells) {
    if (!cell || !PHONE_EMBEDDED_RE.test(cell)) continue;
    PHONE_EMBEDDED_RE.lastIndex = 0;
    const cleaned = cell.replace(PHONE_EMBEDDED_RE, ' ').trim();
    PHONE_EMBEDDED_RE.lastIndex = 0;
    const hit = extractPlausiblePersonName(cleaned, { requireCommonSurname: false });
    if (hit) return hit;
  }

  return null;
}

export function splitCompositeContact(raw: string): {
  name: string | null;
  role: string | null;
  phone: string | null;
  additional_phones: string[];
} {
  const s = raw.trim();
  if (!s) return { name: null, role: null, phone: null, additional_phones: [] };
  const matchedPhones = s.match(PHONE_EMBEDDED_RE) ?? [];
  const parsedPhones = parseMultiPhones(matchedPhones.join(';'));
  const paired = extractPhonePairedContact([s], parsedPhones.primary);
  if (paired) {
    return {
      name: paired.name,
      role: paired.role,
      phone: parsedPhones.primary,
      additional_phones: parsedPhones.additional,
    };
  }
  const rest = matchedPhones.length > 0 ? s.replace(PHONE_EMBEDDED_RE, ' ') : s;
  const fallback = extractPlausiblePersonName(rest, { requireCommonSurname: false });
  return {
    name: fallback?.name ?? null,
    role: fallback?.role ?? null,
    phone: parsedPhones.primary,
    additional_phones: parsedPhones.additional,
  };
}

/**
 * 严格按 5 级优先级逐行解析联系人：
 * ① phone_paired: 手机号对应的联系人（电话/复合列内与号码成对的姓名，或表头明确的手机对应联系人列）
 * ② related_contact: 相关联系人（联系人/主要联系人/业务联系人/对接人等）
 * ③ legal_rep: 法人/负责人（法定代表人/法人/实际控制人/老板/总经理等）
 * ④ inferred_name: 有可能是人名的列/值（主要人员/姓名/高管或未映射列中的常见中文人名）
 * ⑤ fallback_unnamed: 均未命中时预览留空，若有手机号则标注 fallback_unnamed，落库兜底为「未命名联系人」
 */
export function resolveContactByPriority(input: {
  raw: Record<string, string>;
  mappings: Array<{ source_header: string; target_field: ImportTargetField; extra_label?: string }>;
  contactPhoneCells: string[];
  contactCompositeCells: string[];
  primaryPhone: string | null;
}): {
  name: string | null;
  role: string | null;
  source: ContactMatchSource | null;
} {
  const { raw, mappings, contactPhoneCells, contactCompositeCells, primaryPhone } = input;
  const mappingByHeader = new Map<string, ImportTargetField>();
  for (const m of mappings) {
    mappingByHeader.set(m.source_header, m.target_field);
  }
  const allHeaders = Object.keys(raw);
  const canScanFallbackHeader = (h: string): boolean => {
    const tf = mappingByHeader.get(h);
    if (tf && EXCLUDED_SCAN_TARGET_FIELDS.has(tf)) return false;
    return true;
  };
  const sortContactMappedFirst = (headers: string[]): string[] => [
    ...headers.filter((h) => mappingByHeader.get(h) === 'contact_name'),
    ...headers.filter((h) => mappingByHeader.get(h) !== 'contact_name'),
  ];

  // ① 手机号对应的联系人
  const paired = extractPhonePairedContact([...contactPhoneCells, ...contactCompositeCells], primaryPhone);
  if (paired) {
    return { name: paired.name, role: paired.role, source: 'phone_paired' };
  }
  const tier1Headers = sortContactMappedFirst(
    allHeaders.filter((h) => PRIORITY_1_HEADER_RE.test(h) && canScanFallbackHeader(h)),
  );
  for (const h of tier1Headers) {
    const hit = extractPlausiblePersonName(raw[h], { requireCommonSurname: false });
    if (hit) return { name: hit.name, role: hit.role, source: 'phone_paired' };
  }

  // ② 相关联系人（不含法人）
  const tier2Headers = sortContactMappedFirst(
    allHeaders.filter((h) => PRIORITY_2_HEADER_RE.test(h) && !/法人|法定代表人/.test(h) && canScanFallbackHeader(h)),
  );
  for (const h of tier2Headers) {
    const hit = extractPlausiblePersonName(raw[h], { requireCommonSurname: false });
    if (hit) return { name: hit.name, role: hit.role, source: 'related_contact' };
  }

  // ③ 法人 / 负责人
  const tier3Headers = sortContactMappedFirst(
    allHeaders.filter((h) => PRIORITY_3_HEADER_RE.test(h) && canScanFallbackHeader(h)),
  );
  for (const h of tier3Headers) {
    const hit = extractPlausiblePersonName(raw[h], { requireCommonSurname: false });
    if (hit) return { name: hit.name, role: hit.role, source: 'legal_rep' };
  }

  // ④ 有可能是人名的列/值
  const usedTier123 = new Set([...tier1Headers, ...tier2Headers, ...tier3Headers]);
  // 4a. 已明确映射为 contact_name 或表头暗示人名的列
  const tier4aHeaders = sortContactMappedFirst(
    allHeaders.filter(
      (h) =>
        !usedTier123.has(h) &&
        canScanFallbackHeader(h) &&
        (mappingByHeader.get(h) === 'contact_name' ||
          (PRIORITY_4_NAME_HEADER_RE.test(h) && !NON_NAME_HEADER_RE.test(h))),
    ),
  );
  for (const h of tier4aHeaders) {
    const hit = extractPlausiblePersonName(raw[h], { requireCommonSurname: false });
    if (hit) return { name: hit.name, role: hit.role, source: 'inferred_name' };
  }
  // 4b. 其他未映射/扩展列（排除明确非人名元数据表头，且要求常见中文姓氏）
  const usedTier4a = new Set([...usedTier123, ...tier4aHeaders]);
  const tier4bHeaders = allHeaders.filter(
    (h) => !usedTier4a.has(h) && canScanFallbackHeader(h) && !NON_NAME_HEADER_RE.test(h),
  );
  for (const h of tier4bHeaders) {
    const hit = extractPlausiblePersonName(raw[h], { requireCommonSurname: true });
    if (hit) return { name: hit.name, role: hit.role, source: 'inferred_name' };
  }

  // ⑤ 兜底
  return {
    name: null,
    role: null,
    source: primaryPhone ? 'fallback_unnamed' : null,
  };
}

function classifyByRule(raw: {
  company_name: string;
  entity_type: string;
  intended_products: string;
  tier: string;
  notes: string;
  extra_fields: Record<string, string>;
}): { entity_type: string; intended_products: string[]; tier: CustomerTier; ai_tags: string[]; ai_reason: string; confidence_score: number } {
  const extraStr = Object.entries(raw.extra_fields).map(([k, v]) => `${k}:${v}`).join(' ');
  const text = `${raw.company_name} ${raw.entity_type} ${raw.notes} ${extraStr}`;
  let entityType = raw.entity_type || '';
  if (!entityType) {
    if (/代理记账|会计师?事务|财税咨询|代账|许可证/.test(text)) {
      entityType = /无证|代办|代理部/.test(text) ? '无证财税代理' : '持证代账机构';
    } else if (/渠道|软件|科技|ERP|代理商/.test(text)) {
      entityType = '渠道合作';
    } else {
      entityType = '自用企业';
    }
  }

  let products: string[] = [];
  if (raw.intended_products) {
    products = raw.intended_products.split(/[,，、;/]/).map((s) => s.trim()).filter(Boolean);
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
  const parsedTier = parseTierValue(raw.tier);
  if (parsedTier) {
    tier = parsedTier;
  } else if (/急需|约演示|要报价|高意向|强意向|马上签约|尽快对接/.test(text)) {
    tier = 'A';
  } else if (/暂不需要|明确拒绝|无意向|拒绝|停业|注销/.test(text)) {
    tier = 'D';
  } else if (/观望|以后再说|低意向|预算不足|暂缓/.test(text)) {
    tier = 'C';
  }

  const tags: string[] = [];
  if (entityType === '持证代账机构') tags.push('代账机构');
  if (/开票|发票/.test(text)) tags.push('开票需求');
  if (/泉州|丰泽|晋江|石狮|南安|惠安|安溪|德化|永春/.test(text)) tags.push('泉州区域');
  if (/许可证/.test(extraStr)) tags.push('有代账许可');
  if (tags.length === 0) tags.push('待人工补标签');

  return {
    entity_type: entityType,
    intended_products: products,
    tier,
    ai_tags: tags,
    ai_reason: `规则识别：判定为「${entityType}」，建议切入「${products.join('/')}」`,
    confidence_score: 0.78,
  };
}

// =============================================================================
// 第③步：按确认映射清洗数据 + AI 批量分类 + 与客户池字段级 Diff 对照
// =============================================================================
function buildFieldDiffs(
  existing: Customer,
  existingContact: CustomerContact | null,
  incoming: SmartImportRow,
): ImportFieldDiff[] {
  const diffs: ImportFieldDiff[] = [];
  const push = (field: string, label: string, exVal: string | null | undefined, inVal: string | null | undefined) => {
    const e = (exVal ?? '').trim();
    const n = (inVal ?? '').trim();
    if (!n) return;
    if (!e) {
      diffs.push({ field, label, existing_value: '', incoming_value: n, kind: 'fill_empty' });
    } else if (e === n) {
      diffs.push({ field, label, existing_value: e, incoming_value: n, kind: 'same' });
    } else {
      diffs.push({ field, label, existing_value: e, incoming_value: n, kind: 'conflict' });
    }
  };

  push('credit_code', '统一社会信用代码', existing.credit_code, incoming.credit_code);
  push('entity_type', '主体类型', existing.entity_type, incoming.entity_type);
  push('taxpayer_type', '纳税人类型', existing.taxpayer_type, incoming.taxpayer_type);
  push('province', '省份', existing.province, incoming.province);
  push('city', '城市', existing.city, incoming.city);
  push('district', '区县', existing.district, incoming.district);
  push('intended_products', '意向产品', existing.intended_products.join('/'), incoming.intended_products.join('/'));
  push('tier', '意向度等级', existing.tier ? TIER_LABELS[existing.tier] : null, incoming.tier ? TIER_LABELS[incoming.tier] : null);
  push('contact_name', '联系人姓名', existingContact?.name, incoming.contact_name);
  push('contact_phone', '联系人手机号', existingContact?.phone, incoming.contact_phone);

  const exExtras = existing.extra_fields ?? {};
  for (const [k, v] of Object.entries(incoming.extra_fields ?? {})) {
    push(`extra:${k}`, `扩展·${k}`, exExtras[k], v);
  }
  return diffs;
}

export async function transformAndCompareSession(
  user: UserProfile,
  input: {
    session_id: string;
    mappings: Array<{ source_header: string; target_field: ImportTargetField; extra_label?: string }>;
    lead_source_default?: string;
    use_ai_classify?: boolean;
  },
): Promise<SmartTransformResponse> {
  if (!['boss', 'admin', 'sales_manager'].includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '仅管理员或销售主管可执行智能导入清洗');
  }
  const session = await readStagedSession(input.session_id);
  if (!input.mappings.some((m) => m.target_field === 'company_name')) {
    throw new HttpError(400, 'MISSING_REQUIRED_MAPPING', '请至少将一列映射到「企业名称（必填）」');
  }

  const intermediate = session.raw_rows
    .map((raw, idx) => {
      let company_name = '';
      let credit_code_raw = '';
      let entity_type = '';
      let taxpayer_type = '';
      let intended_products = '';
      let tier = '';
      let province = '';
      let city = '';
      let district = '';
      let address_composite = '';
      let contact_role = '';
      let contact_phone_raw = '';
      let contact_wechat = '';
      const contactPhoneCells: string[] = [];
      const contactCompositeCells: string[] = [];
      let lead_source = '';
      let notes = '';
      const extra_fields: Record<string, string> = {};

      for (const m of input.mappings) {
        const val = (raw[m.source_header] ?? '').trim();
        if (!val || m.target_field === 'ignore') continue;
        switch (m.target_field) {
          case 'company_name':
            company_name = company_name ? `${company_name} ${val}` : val;
            break;
          case 'credit_code':
            credit_code_raw = val;
            break;
          case 'entity_type':
            entity_type = val;
            break;
          case 'taxpayer_type':
            taxpayer_type = val;
            break;
          case 'intended_products':
            intended_products = val;
            break;
          case 'tier':
            tier = parseTierValue(val) ?? '';
            break;
          case 'province':
            province = val;
            break;
          case 'city':
            city = val;
            break;
          case 'district':
            district = val;
            break;
          case 'address_composite':
            address_composite = val;
            break;
          case 'contact_name':
            // 不再后列覆盖前列，统一由 resolveContactByPriority 按 5 级优先级逐行解析
            break;
          case 'contact_role':
            contact_role = val;
            break;
          case 'contact_phone':
            // 多列均映射到手机号（如「联系电话」+「更多电话」）时合并，防止后列覆盖前列丢号
            contactPhoneCells.push(val);
            contact_phone_raw = contact_phone_raw ? `${contact_phone_raw};${val}` : val;
            break;
          case 'contact_wechat':
            contact_wechat = val;
            break;
          case 'contact_composite': {
            // 支持多列复合联系人/电话列，不互相覆盖
            contactCompositeCells.push(val);
            const parsedCtPhones = parseMultiPhones(val);
            const ctPhonesStr = parsedCtPhones.all.join(';');
            if (ctPhonesStr) {
              contact_phone_raw = contact_phone_raw ? `${contact_phone_raw};${ctPhonesStr}` : ctPhonesStr;
            }
            break;
          }
          case 'lead_source':
            lead_source = val;
            break;
          case 'notes':
            notes = notes ? `${notes}；${val}` : val;
            break;
          case 'extra_field': {
            const label = (m.extra_label || m.source_header).trim();
            extra_fields[label] = val;
            break;
          }
        }
      }

      if (!company_name) return null;

      if (address_composite) {
        const parsedAddr = splitCompositeAddress(address_composite);
        province = province || parsedAddr.province || '';
        city = city || parsedAddr.city || '';
        district = district || parsedAddr.district || '';
        if (!parsedAddr.district && address_composite.length > 0) {
          extra_fields['原始地址'] = address_composite;
        }
      }

      const credit_code = normalizeCreditCode(credit_code_raw);
      const parsedPhones = parseMultiPhones(contact_phone_raw);
      const contact_phone = parsedPhones.primary;
      const additional_phones = parsedPhones.additional;

      const resolvedContact = resolveContactByPriority({
        raw,
        mappings: input.mappings,
        contactPhoneCells,
        contactCompositeCells,
        primaryPhone: contact_phone,
      });
      const contact_name = resolvedContact.name;
      contact_role = contact_role || resolvedContact.role || '';
      const contact_match_source = resolvedContact.source;

      const warnings: string[] = [];
      if (!credit_code) {
        warnings.push('缺少统一社会信用代码（建议补全便于精确去重）');
      } else if (!/^[0-9A-HJ-NPQRTUWXY]{18}$/.test(credit_code)) {
        warnings.push(`税号长度/字符异常（${credit_code.length}位）`);
      }
      if (parsedPhones.invalidTokens.length > 0) {
        warnings.push(`部分电话格式异常（已保留有效号）：${parsedPhones.invalidTokens.join('、')}`);
      }
      if (contact_wechat) {
        extra_fields['微信号'] = contact_wechat;
      }

      return {
        row_index: idx + 1,
        company_name,
        credit_code,
        entity_type: entity_type || '',
        taxpayer_type: taxpayer_type || '',
        intended_products,
        tier,
        province: province || null,
        city: city || null,
        district: district || null,
        contact_name: contact_name || null,
        contact_role: contact_role || null,
        contact_match_source,
        contact_phone,
        additional_phones,
        lead_source: lead_source || input.lead_source_default?.trim() || '',
        notes,
        extra_fields,
        warnings,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  if (intermediate.length === 0) {
    throw new HttpError(400, 'VALIDATION_ERROR', '按当前映射未提取到任何包含「企业名称」的有效行');
  }

  // 默认严格遵守「表格有的填入模板，没有的放空」；仅当用户显式开启 use_ai_classify === true 时才补齐空白分类
  let ai_mode: AiSourceLabel = 'rule_fallback';
  let ai_notice: string | null = null;
  const shouldClassify = input.use_ai_classify === true;
  const aiResultMap = new Map<
    number,
    { entity_type?: string; intended_products?: string[]; tier?: CustomerTier; ai_tags?: string[]; ai_reason?: string; confidence_score?: number }
  >();

  if (shouldClassify) {
    const chunkSize = 25;
    for (let i = 0; i < intermediate.length; i += chunkSize) {
      const chunk = intermediate.slice(i, i + chunkSize).map((r) => ({
        row_index: r.row_index,
        company_name: r.company_name,
        entity_type: r.entity_type,
        intended_products: r.intended_products,
        region: [r.province, r.city, r.district].filter(Boolean).join(''),
        notes: r.notes,
        extra_fields: r.extra_fields,
      }));
      const resp = await callAiJson<{
        results?: Array<{
          row_index: number;
          entity_type?: string;
          intended_products?: string[];
          tier?: CustomerTier;
          ai_tags?: string[];
          ai_reason?: string;
          confidence_score?: number;
        }>;
      }>(
        `你是乐智蜂CRM客户分类打标助手。请根据企业名称、地区、备注和扩展列信息，输出严格 JSON（tier 表示客户意向度：A=高意向、B=中意向、C=低意向、D=无意向）：
{"results":[{"row_index":1,"entity_type":"持证代账机构|无证财税代理|自用企业|渠道合作|无效主体","intended_products":["乐智蜂基础版"|"乐智蜂AI版"|"智蜂小程序"|"账查查"|"AI开票"|"代账机构管理系统"|"待挖掘"],"tier":"A"|"B"|"C"|"D","ai_tags":["简短标签"],"ai_reason":"一句简短判断依据","confidence_score":0.0到1.0}]}`,
        JSON.stringify(chunk),
        { timeoutMs: 25000, retries: 1 },
      );
      if (resp.result?.data?.results?.length) {
        ai_mode = resp.result.provider;
        for (const item of resp.result.data.results) {
          aiResultMap.set(item.row_index, item);
        }
      } else if (resp.errorSummary && !ai_notice) {
        ai_notice = `AI 分类暂不可用（${resp.errorSummary}），已自动降级为规则引擎识别`;
      }
    }
  }

  // 加载存量客户库用于三级查重与字段级 Diff
  let existingCustomers: Customer[] = [];
  let existingContacts: CustomerContact[] = [];
  let ownerNameMap = new Map<string, string>();

  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const [custRes, ctRes, upRes] = await Promise.all([
      service.from('customers').select('*').is('deleted_at', null),
      service.from('customer_contacts').select('*'),
      service.from('user_profiles').select('id, full_name'),
    ]);
    existingCustomers = (custRes.data as Customer[]) ?? [];
    existingContacts = (ctRes.data as CustomerContact[]) ?? [];
    ownerNameMap = new Map(((upRes.data ?? []) as Array<{ id: string; full_name: string }>).map((u) => [u.id, u.full_name]));
  } else {
    await withLocalDb((db) => {
      existingCustomers = db.customers.filter((c) => !c.deleted_at);
      existingContacts = db.customer_contacts;
      ownerNameMap = new Map(db.user_profiles.map((u) => [u.id, u.full_name]));
    });
  }

  const byCredit = new Map<string, Customer>();
  const byNormName = new Map<string, Customer>();
  const primaryContactByCustomer = new Map<string, CustomerContact>();
  const customerIdsByPhone = new Map<string, Customer>();

  for (const c of existingCustomers) {
    if (c.credit_code) byCredit.set(c.credit_code.toUpperCase(), c);
    byNormName.set(normalizeCompanyName(c.company_name), c);
  }
  for (const ct of existingContacts) {
    const prev = primaryContactByCustomer.get(ct.customer_id);
    if (!prev || (!prev.is_primary && ct.is_primary)) {
      primaryContactByCustomer.set(ct.customer_id, ct);
    }
    const np = normalizePhone(ct.phone);
    if (np) {
      const cust = existingCustomers.find((c) => c.id === ct.customer_id);
      if (cust) customerIdsByPhone.set(np, cust);
    }
  }

  const rows: SmartImportRow[] = intermediate.map((r) => {
    const aiHit = aiResultMap.get(r.row_index);
    const rule = shouldClassify ? classifyByRule(r) : null;

    const entity_type: string | null =
      r.entity_type || (shouldClassify ? (aiHit?.entity_type || rule?.entity_type || null) : null);
    const taxpayer_type: string | null = r.taxpayer_type || null;
    const intended_products: string[] = r.intended_products
      ? r.intended_products.split(/[,，、;；/|]/).map((s) => s.trim()).filter(Boolean)
      : shouldClassify
        ? (aiHit?.intended_products?.length ? aiHit.intended_products : (rule?.intended_products ?? []))
        : [];
    const tier: CustomerTier | null =
      parseTierValue(r.tier) ??
      (shouldClassify
        ? (parseTierValue(aiHit?.tier) ?? (rule?.tier ?? null))
        : null);
    const ai_tags: string[] = shouldClassify
      ? (aiHit?.ai_tags?.length ? aiHit.ai_tags : (rule?.ai_tags ?? []))
      : [];
    const ai_reason: string | null = shouldClassify
      ? (aiHit?.ai_reason || rule?.ai_reason || null)
      : null;
    const confidence_score =
      typeof aiHit?.confidence_score === 'number'
        ? Math.min(Math.max(aiHit.confidence_score, 0), 1)
        : (shouldClassify ? (rule?.confidence_score ?? 0.78) : 1);
    const ai_source: AiSourceLabel = aiHit ? ai_mode : 'rule_fallback';
    const lead_source: string | null = r.lead_source || null;
    const notes: string | null = r.notes || null;

    // 三级查重
    let matched: Customer | null = null;
    let match_type: SmartImportRow['match_type'] = 'none';
    let conflict_status: SmartImportRow['conflict_status'] = 'none';
    let conflict_message: string | null = null;

    const normName = normalizeCompanyName(r.company_name);
    if (r.credit_code && byCredit.has(r.credit_code.toUpperCase())) {
      matched = byCredit.get(r.credit_code.toUpperCase())!;
      match_type = 'exact_credit_code';
    } else if (byNormName.has(normName)) {
      matched = byNormName.get(normName)!;
      match_type = 'exact_name';
    } else {
      const simHit = existingCustomers.find((c) => {
        const cn = normalizeCompanyName(c.company_name);
        return cn.length >= 4 && normName.length >= 4 && (cn.includes(normName) || normName.includes(cn));
      });
      if (simHit) {
        matched = simHit;
        match_type = 'similar_name';
      } else {
        const allIncomingPhones = [
          ...(r.contact_phone ? [r.contact_phone] : []),
          ...(r.additional_phones ?? []),
        ];
        const phoneMatchedPhone = allIncomingPhones.find((p) => customerIdsByPhone.has(p));
        if (phoneMatchedPhone) {
          matched = customerIdsByPhone.get(phoneMatchedPhone)!;
          match_type = 'same_phone';
        }
      }
    }

    const row: SmartImportRow = {
      row_index: r.row_index,
      company_name: r.company_name,
      credit_code: r.credit_code,
      entity_type,
      taxpayer_type,
      intended_products,
      tier,
      ai_tags,
      ai_reason,
      province: r.province,
      city: r.city,
      district: r.district,
      contact_name: r.contact_name,
      contact_role: r.contact_role,
      contact_match_source: r.contact_match_source,
      contact_phone: r.contact_phone,
      additional_phones: r.additional_phones,
      lead_source,
      notes,
      extra_fields: r.extra_fields,
      conflict_status: 'none',
      conflict_customer_id: null,
      conflict_owner_name: null,
      conflict_message: null,
      ai_source,
      match_type,
      existing_pool_status: null,
      diff_fields: [],
      warnings: r.warnings,
      confidence_score,
      decision: 'create',
    };

    if (matched) {
      const ownerName = matched.owner_id ? (ownerNameMap.get(matched.owner_id) ?? '其他同事') : null;
      row.conflict_customer_id = matched.id;
      row.conflict_owner_name = ownerName;
      row.existing_pool_status = matched.pool_status;
      row.diff_fields = buildFieldDiffs(matched, primaryContactByCustomer.get(matched.id) ?? null, row);

      if (match_type === 'exact_credit_code' || match_type === 'exact_name') {
        const hitLabel = match_type === 'exact_credit_code' ? '同税号' : '同名';
        if (matched.pool_status === 'protected') {
          conflict_status = 'exact_protected';
          conflict_message = `命中重点保护/已成交客户（${hitLabel}，归属：${ownerName ?? '未知'}），严禁覆盖归属`;
          row.decision = 'fill_empty';
        } else if (matched.pool_status === 'claimed') {
          conflict_status = 'exact_claimed';
          conflict_message = `命中私海跟进中客户（${hitLabel}，归属：${ownerName ?? '未知'}），严禁覆盖归属`;
          row.decision = 'fill_empty';
        } else {
          conflict_status = 'exact_in_pool';
          conflict_message = `公共客户池已存在「${matched.company_name}」（${hitLabel}）`;
          row.decision = 'fill_empty';
        }
      } else {
        conflict_status = 'similar';
        const reasonText = match_type === 'same_phone' ? '同手机号' : '名称高度相似';
        conflict_message = `疑似重复（${reasonText}：${matched.company_name}${ownerName ? `，归属：${ownerName}` : '，在公海'}）`;
        row.decision = 'skip';
      }
      row.conflict_status = conflict_status;
      row.conflict_message = conflict_message;
    }

    return row;
  });

  const summary = {
    total: rows.length,
    new_count: rows.filter((r) => r.match_type === 'none').length,
    matched_pool_count: rows.filter((r) => r.conflict_status === 'exact_in_pool').length,
    matched_private_count: rows.filter((r) => r.conflict_status === 'exact_claimed' || r.conflict_status === 'exact_protected').length,
    similar_count: rows.filter((r) => r.conflict_status === 'similar').length,
    warning_count: rows.filter((r) => r.warnings.length > 0 || r.confidence_score < 0.7).length,
  };

  // 生成标准 14 列模板 .xlsx 文件并暂存，供预览下载与后续入池
  const templateBuffer = buildStandardTemplateWorkbookBuffer(rows);
  await fs.mkdir(STAGING_DIR, { recursive: true });
  await fs.writeFile(stagingTemplatePathFor(session.session_id), templateBuffer);
  const coverage = computeTemplateCoverage(input.mappings);
  const friendlyFileName = buildFriendlyTemplateFileName(session.file_name, 'xlsx');

  return {
    session_id: session.session_id,
    batch_id: session.batch_id,
    file_name: session.file_name,
    ai_mode,
    ai_notice,
    summary,
    rows,
    template_file: {
      session_id: session.session_id,
      file_name: friendlyFileName,
      matched_columns: coverage.matched_columns,
      empty_columns: coverage.empty_columns,
      download_xlsx_url: `/api/import/session/${session.session_id}/template?format=xlsx`,
      download_csv_url: `/api/import/session/${session.session_id}/template?format=csv`,
    },
  };
}

// =============================================================================
// 第④步：按行级决策提交入池（严守私海归属保护与 extra_fields 无损合并）
// =============================================================================
export async function commitSmartImportRows(
  user: UserProfile,
  input: {
    batch_id: string;
    pool_id: string;
    file_name?: string;
    ai_mode?: string;
    conflict_strategy?: 'skip' | 'fill_empty';
    rows: Array<
      Omit<SmartImportRow, 'diff_fields' | 'warnings' | 'confidence_score' | 'match_type' | 'decision'> & {
        decision?: SmartRowDecision;
      }
    >;
  },
): Promise<{
  inserted: number;
  filled: number;
  skipped: number;
  protected_untouched: number;
  details: Array<{ company_name: string; status: 'inserted' | 'filled' | 'skipped' | 'protected_untouched'; message: string }>;
  template_file_name: string;
  template_download_url: string;
}> {
  if (!['boss', 'admin', 'sales_manager'].includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '仅管理员或销售主管可执行批量导表入池');
  }
  const fallbackStrategy = input.conflict_strategy ?? 'skip';

  // 先行校验目标分池上传权限（严格禁止销售主管上传到公司公共池或其他团队池）
  let uploadablePoolIds = new Set<string>();
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const [poolsRes, teamsRes] = await Promise.all([
      supabase.from('customer_pools').select('*'),
      supabase.from('sales_teams').select('*'),
    ]);
    const allPools = (poolsRes.data ?? []) as CustomerPool[];
    const teams = (teamsRes.data ?? []) as SalesTeam[];
    const targetPool = allPools.find((p) => p.id === input.pool_id);
    if (!targetPool) throw new HttpError(404, 'POOL_NOT_FOUND', '目标分池不存在');
    if (!canUploadToPool(user, targetPool, teams, allPools)) {
      throw new HttpError(
        403,
        'POOL_UPLOAD_FORBIDDEN',
        user.role === 'sales_manager'
          ? targetPool.team_id
            ? '无权将表格导入至其他销售团队的专属客户池'
            : '销售主管仅可将表格导入至本团队专属客户池，禁止上传至公司公共客户池'
          : '当前角色无权向目标客户池上传表格',
      );
    }
    uploadablePoolIds = new Set(allPools.filter((p) => canUploadToPool(user, p, teams, allPools)).map((p) => p.id));
  } else {
    await withLocalDb((db) => {
      const targetPool = db.customer_pools.find((p) => p.id === input.pool_id);
      if (!targetPool) throw new HttpError(404, 'POOL_NOT_FOUND', '目标分池不存在');
      const teams = db.sales_teams ?? [];
      if (!canUploadToPool(user, targetPool, teams, db.customer_pools)) {
        throw new HttpError(
          403,
          'POOL_UPLOAD_FORBIDDEN',
          user.role === 'sales_manager'
            ? targetPool.team_id
              ? '无权将表格导入至其他销售团队的专属客户池'
              : '销售主管仅可将表格导入至本团队专属客户池，禁止上传至公司公共客户池'
            : '当前角色无权向目标客户池上传表格',
        );
      }
      uploadablePoolIds = new Set(db.customer_pools.filter((p) => canUploadToPool(user, p, teams, db.customer_pools)).map((p) => p.id));
    });
  }

  // 先生成并归档最终版 14 列标准模板 .xlsx 文件，再由标准模板解析器读回作为权威入池数据源
  const templateFileName = buildFriendlyTemplateFileName(input.file_name || `batch-${input.batch_id.slice(0, 8)}`, 'xlsx');
  const templateBuffer = buildStandardTemplateWorkbookBuffer(
    input.rows.map((r) => ({
      company_name: r.company_name,
      credit_code: r.credit_code,
      entity_type: r.entity_type,
      taxpayer_type: r.taxpayer_type,
      intended_products: r.intended_products,
      tier: r.tier,
      province: r.province,
      city: r.city,
      district: r.district,
      contact_name: r.contact_name,
      contact_role: r.contact_role,
      contact_phone: r.contact_phone,
      additional_phones: r.additional_phones ?? [],
      lead_source: r.lead_source,
      notes: r.notes ?? null,
    })),
  );
  await fs.mkdir(ARCHIVE_DIR, { recursive: true });
  await fs.writeFile(archiveTemplatePathFor(input.batch_id), templateBuffer);

  // 通过标准模板文件重新解析（保证导入客户池的数据 100% 与标准模板文件完全一致）
  const parsedTemplateRows = parseStandardTemplateWorkbook(templateBuffer);
  const normalizedRows = input.rows.map((meta, idx) => {
    const fromTpl = parsedTemplateRows[idx];
    return {
      ...meta,
      company_name: fromTpl?.company_name ?? meta.company_name,
      credit_code: fromTpl ? fromTpl.credit_code : meta.credit_code,
      entity_type: fromTpl ? fromTpl.entity_type : meta.entity_type,
      taxpayer_type: fromTpl ? fromTpl.taxpayer_type : meta.taxpayer_type,
      intended_products: fromTpl ? fromTpl.intended_products : meta.intended_products,
      tier: fromTpl ? fromTpl.tier : meta.tier,
      province: fromTpl ? fromTpl.province : meta.province,
      city: fromTpl ? fromTpl.city : meta.city,
      district: fromTpl ? fromTpl.district : meta.district,
      contact_name: fromTpl ? fromTpl.contact_name : meta.contact_name,
      contact_role: fromTpl ? fromTpl.contact_role : meta.contact_role,
      contact_phone: fromTpl ? fromTpl.contact_phone : meta.contact_phone,
      additional_phones: fromTpl ? (fromTpl.additional_phones ?? []) : (meta.additional_phones ?? []),
      lead_source: fromTpl ? fromTpl.lead_source : meta.lead_source,
      notes: fromTpl ? fromTpl.notes : (meta.notes ?? null),
    };
  });

  const mergeExtraFields = (
    existingExtras: Record<string, string> | undefined,
    incomingExtras: Record<string, string> | undefined,
    overwrite: boolean,
  ): Record<string, string> => {
    const base = { ...(existingExtras ?? {}) };
    for (const [k, v] of Object.entries(incomingExtras ?? {})) {
      if (!v || !v.trim()) continue;
      if (overwrite || !base[k] || !String(base[k]).trim()) {
        base[k] = v.trim();
      }
    }
    return base;
  };

  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    let inserted = 0;
    let filled = 0;
    let skipped = 0;
    let protectedUntouched = 0;
    const details: Array<{ company_name: string; status: 'inserted' | 'filled' | 'skipped' | 'protected_untouched'; message: string }> = [];

    for (const row of normalizedRows) {
      const code = normalizeCreditCode(row.credit_code);
      const normName = normalizeCompanyName(row.company_name);
      let existing: Customer | null = null;
      if (row.conflict_customer_id) {
        const { data } = await service.from('customers').select('*').eq('id', row.conflict_customer_id).is('deleted_at', null).maybeSingle();
        existing = data as Customer | null;
      }
      if (!existing && code) {
        const { data } = await service.from('customers').select('*').eq('credit_code', code).is('deleted_at', null).maybeSingle();
        existing = data as Customer | null;
      }
      if (!existing && normName) {
        const { data } = await service.from('customers').select('*').eq('normalized_company_name', normName).is('deleted_at', null).maybeSingle();
        existing = data as Customer | null;
      }

      const rawDecision: SmartRowDecision =
        row.decision ?? (existing ? fallbackStrategy : 'create');

      if (rawDecision === 'skip') {
        const isOwned = existing && (existing.pool_status === 'claimed' || existing.pool_status === 'protected');
        skipped += 1;
        if (isOwned) protectedUntouched += 1;
        details.push({
          company_name: row.company_name,
          status: isOwned ? 'protected_untouched' : 'skipped',
          message: isOwned ? '已保护存量私海归属，跳过导入' : '按策略跳过',
        });
        continue;
      }

      if (existing && rawDecision !== 'force_create') {
        const isOwned = existing.pool_status === 'claimed' || existing.pool_status === 'protected';
        // 主管不得跨池修改公司公共池或其他团队池内的存量公海客户
        if (user.role === 'sales_manager' && !isOwned && !uploadablePoolIds.has(existing.pool_id)) {
          skipped += 1;
          details.push({
            company_name: row.company_name,
            status: 'skipped',
            message: '该客户已存在于公司公共池或其他团队池，主管不可跨池修改',
          });
          continue;
        }
        const allowOverwrite = rawDecision === 'overwrite_pool' && ['boss', 'admin'].includes(user.role) && !isOwned && existing.pool_status === 'in_pool';
        const mergedExtras = mergeExtraFields(existing.extra_fields, row.extra_fields, allowOverwrite);
        const patch: Record<string, unknown> = allowOverwrite
          ? {
              entity_type: row.entity_type || existing.entity_type,
              taxpayer_type: row.taxpayer_type || existing.taxpayer_type,
              province: row.province || existing.province,
              city: row.city || existing.city,
              district: row.district || existing.district,
              intended_products: row.intended_products?.length ? row.intended_products : existing.intended_products,
              tier: row.tier || existing.tier,
              ai_tags: Array.from(new Set([...(existing.ai_tags ?? []), ...(row.ai_tags ?? [])])),
              extra_fields: mergedExtras,
            }
          : {
              entity_type: existing.entity_type || row.entity_type || null,
              taxpayer_type: existing.taxpayer_type || row.taxpayer_type || null,
              province: existing.province || row.province || null,
              city: existing.city || row.city || null,
              district: existing.district || row.district || null,
              intended_products: existing.intended_products?.length ? existing.intended_products : (row.intended_products ?? []),
              tier: existing.tier || row.tier || null,
              ai_tags: Array.from(new Set([...(existing.ai_tags ?? []), ...(row.ai_tags ?? [])])),
              extra_fields: mergedExtras,
            };
        await service.from('customers').update(patch).eq('id', existing.id);
        const incomingAllPhones = parseMultiPhones(
          [row.contact_phone, ...(row.additional_phones ?? [])].filter(Boolean).join(';'),
        ).all;
        if (incomingAllPhones.length > 0) {
          const { data: cts } = await service.from('customer_contacts').select('id, phone').eq('customer_id', existing.id);
          const existingPhones = new Set(
            (cts ?? []).map((c) => normalizePhone(c.phone)).filter((p): p is string => Boolean(p)),
          );
          let hasAnyPhone = existingPhones.size > 0;
          for (let pi = 0; pi < incomingAllPhones.length; pi++) {
            const p = incomingAllPhones[pi];
            const pKey = normalizePhone(p);
            if (!pKey || existingPhones.has(pKey)) continue;
            await service.from('customer_contacts').insert({
              customer_id: existing.id,
              name: !hasAnyPhone ? (row.contact_name || '未命名联系人') : `${row.contact_name || '企业'}（备用电话${pi + 1}）`,
              role_title: !hasAnyPhone ? (row.contact_role || null) : '备用联系电话',
              phone: p,
              is_primary: !hasAnyPhone && (cts ?? []).length === 0,
            });
            existingPhones.add(pKey);
            hasAnyPhone = true;
          }
        }
        filled += 1;
        if (isOwned) protectedUntouched += 1;
        details.push({
          company_name: row.company_name,
          status: 'filled',
          message: isOwned
            ? '仅补齐空白与扩展字段，原归属人与保护状态未改动'
            : allowOverwrite
              ? '已更新公海客户信息并保留扩展字段'
              : '已补齐公海存量客户空白与扩展字段',
        });
        continue;
      }

      if (rawDecision === 'force_create' && !['boss', 'admin'].includes(user.role)) {
        skipped += 1;
        details.push({ company_name: row.company_name, status: 'skipped', message: '仅管理员可执行强制新建' });
        continue;
      }

      const { data: created, error: createErr } = await service
        .from('customers')
        .insert({
          pool_id: input.pool_id,
          pool_status: 'in_pool',
          owner_id: null,
          credit_code: rawDecision === 'force_create' ? null : code,
          company_name: row.company_name.trim(),
          entity_type: row.entity_type || null,
          taxpayer_type: row.taxpayer_type || null,
          intended_products: row.intended_products ?? [],
          tier: row.tier ?? null,
          stage: 'lead',
          ai_tags: row.ai_tags ?? [],
          custom_tags: [],
          ai_reason: row.ai_reason || null,
          province: row.province || null,
          city: row.city || null,
          district: row.district || null,
          lead_source: row.lead_source || null,
          import_batch_id: input.batch_id,
          extra_fields: row.extra_fields ?? {},
          created_by: user.id,
        })
        .select('id')
        .single();
      if (createErr || !created) {
        skipped += 1;
        details.push({ company_name: row.company_name, status: 'skipped', message: createErr?.message || '写入失败' });
        continue;
      }
      const createdPhones = parseMultiPhones(
        [row.contact_phone, ...(row.additional_phones ?? [])].filter(Boolean).join(';'),
      ).all;
      if (row.contact_name || createdPhones.length > 0) {
        if (createdPhones.length === 0) {
          await service.from('customer_contacts').insert({
            customer_id: created.id,
            name: row.contact_name || '未命名联系人',
            role_title: row.contact_role || null,
            phone: null,
            is_primary: true,
          });
        } else {
          for (let pi = 0; pi < createdPhones.length; pi++) {
            await service.from('customer_contacts').insert({
              customer_id: created.id,
              name: pi === 0 ? (row.contact_name || '未命名联系人') : `${row.contact_name || '企业'}（备用电话${pi + 1}）`,
              role_title: pi === 0 ? (row.contact_role || null) : '备用联系电话',
              phone: createdPhones[pi],
              is_primary: pi === 0,
            });
          }
        }
      }
      await service.from('customer_pool_logs').insert({
        customer_id: created.id,
        pool_id: input.pool_id,
        action: 'import_to_pool',
        operator_id: user.id,
        reason: `标准模板文件入池（${templateFileName} · 批次 ${input.batch_id.slice(0, 8)}）`,
        metadata: { ai_source: row.ai_source },
      });
      inserted += 1;
      details.push({ company_name: row.company_name, status: 'inserted', message: '已成功导入目标公共客户池' });
    }

    await service.from('import_batches').insert({
      id: input.batch_id,
      file_name: input.file_name || `批次-${input.batch_id.slice(0, 8)}`,
      template_file_name: templateFileName,
      pool_id: input.pool_id,
      operator_id: user.id,
      ai_mode: input.ai_mode || input.rows[0]?.ai_source || 'rule_fallback',
      total_rows: input.rows.length,
      inserted_count: inserted,
      filled_count: filled,
      skipped_count: skipped,
      protected_count: protectedUntouched,
    });

    return {
      inserted,
      filled,
      skipped,
      protected_untouched: protectedUntouched,
      details,
      template_file_name: templateFileName,
      template_download_url: `/api/import/batches/${input.batch_id}/template`,
    };
  }

  // Local dual-mode
  return withLocalDb((db) => {
    const pool = db.customer_pools.find((p) => p.id === input.pool_id);
    if (!pool) throw new HttpError(404, 'POOL_NOT_FOUND', '目标分池不存在');

    const now = new Date().toISOString();
    let inserted = 0;
    let filled = 0;
    let skipped = 0;
    let protectedUntouched = 0;
    const details: Array<{ company_name: string; status: 'inserted' | 'filled' | 'skipped' | 'protected_untouched'; message: string }> = [];

    for (const row of normalizedRows) {
      const code = normalizeCreditCode(row.credit_code);
      const normName = normalizeCompanyName(row.company_name);
      const existing =
        (row.conflict_customer_id
          ? db.customers.find((c) => c.id === row.conflict_customer_id && !c.deleted_at)
          : undefined) ??
        (code
          ? db.customers.find((c) => !c.deleted_at && c.credit_code?.toUpperCase() === code)
          : undefined) ??
        db.customers.find((c) => !c.deleted_at && normalizeCompanyName(c.company_name) === normName);

      const rawDecision: SmartRowDecision =
        row.decision ?? (existing ? fallbackStrategy : 'create');

      if (rawDecision === 'skip') {
        const isOwned = existing && (existing.pool_status === 'claimed' || existing.pool_status === 'protected');
        skipped += 1;
        if (isOwned) protectedUntouched += 1;
        details.push({
          company_name: row.company_name,
          status: isOwned ? 'protected_untouched' : 'skipped',
          message: isOwned ? '已保护存量私海归属，跳过导入' : '按策略跳过',
        });
        continue;
      }

      if (existing && rawDecision !== 'force_create') {
        const isOwned = existing.pool_status === 'claimed' || existing.pool_status === 'protected';
        // 主管不得跨池修改公司公共池或其他团队池内的存量公海客户
        if (user.role === 'sales_manager' && !isOwned && !uploadablePoolIds.has(existing.pool_id)) {
          skipped += 1;
          details.push({
            company_name: row.company_name,
            status: 'skipped',
            message: '该客户已存在于公司公共池或其他团队池，主管不可跨池修改',
          });
          continue;
        }
        const allowOverwrite = rawDecision === 'overwrite_pool' && ['boss', 'admin'].includes(user.role) && !isOwned && existing.pool_status === 'in_pool';

        if (allowOverwrite) {
          existing.entity_type = row.entity_type || existing.entity_type;
          existing.taxpayer_type = row.taxpayer_type || existing.taxpayer_type;
          existing.province = row.province || existing.province;
          existing.city = row.city || existing.city;
          existing.district = row.district || existing.district;
          existing.intended_products = row.intended_products?.length ? row.intended_products : existing.intended_products;
          existing.tier = row.tier || existing.tier;
        } else {
          if (!existing.entity_type && row.entity_type) existing.entity_type = row.entity_type;
          if (!existing.taxpayer_type && row.taxpayer_type) existing.taxpayer_type = row.taxpayer_type;
          if (!existing.province && row.province) existing.province = row.province;
          if (!existing.city && row.city) existing.city = row.city;
          if (!existing.district && row.district) existing.district = row.district;
          if (existing.intended_products.length === 0 && row.intended_products?.length) {
            existing.intended_products = row.intended_products;
          }
          if (!existing.tier && row.tier) existing.tier = row.tier;
        }
        existing.ai_tags = Array.from(new Set([...(existing.ai_tags ?? []), ...(row.ai_tags ?? [])]));
        existing.extra_fields = mergeExtraFields(existing.extra_fields, row.extra_fields, allowOverwrite);
        existing.updated_at = now;

        const incomingAllPhones = parseMultiPhones(
          [row.contact_phone, ...(row.additional_phones ?? [])].filter(Boolean).join(';'),
        ).all;
        if (incomingAllPhones.length > 0) {
          const cts = db.customer_contacts.filter((c) => c.customer_id === existing.id);
          const existingPhones = new Set(
            cts.map((c) => normalizePhone(c.phone)).filter((p): p is string => Boolean(p)),
          );
          let hasAnyPhone = existingPhones.size > 0;
          for (let pi = 0; pi < incomingAllPhones.length; pi++) {
            const p = incomingAllPhones[pi];
            const pKey = normalizePhone(p);
            if (!pKey || existingPhones.has(pKey)) continue;
            db.customer_contacts.push({
              id: crypto.randomUUID(),
              customer_id: existing.id,
              name: !hasAnyPhone ? (row.contact_name || '未命名联系人') : `${row.contact_name || '企业'}（备用电话${pi + 1}）`,
              role_title: !hasAnyPhone ? (row.contact_role || null) : '备用联系电话',
              phone: p,
              wechat_id: null,
              is_primary: !hasAnyPhone && cts.length === 0,
              created_at: now,
              updated_at: now,
            });
            existingPhones.add(pKey);
            hasAnyPhone = true;
          }
        }

        filled += 1;
        if (isOwned) protectedUntouched += 1;
        details.push({
          company_name: row.company_name,
          status: 'filled',
          message: isOwned
            ? '仅补齐空白与扩展字段，原归属人与保护状态未改动'
            : allowOverwrite
              ? '已更新公海客户信息并保留扩展字段'
              : '已补齐公海存量客户空白与扩展字段',
        });
        continue;
      }

      if (rawDecision === 'force_create' && !['boss', 'admin'].includes(user.role)) {
        skipped += 1;
        details.push({ company_name: row.company_name, status: 'skipped', message: '仅管理员可执行强制新建' });
        continue;
      }

      const newCust: Customer = {
        id: crypto.randomUUID(),
        tenant_id: crypto.randomUUID(),
        pool_id: pool.id,
        pool_status: 'in_pool',
        owner_id: null,
        claimed_at: null,
        first_follow_at: null,
        last_follow_at: null,
        reclaim_exempt: false,
        reclaim_exempt_reason: null,
        reclaim_warned_at: null,
        reclaim_count: 0,
        credit_code: rawDecision === 'force_create' ? null : code,
        company_name: row.company_name.trim(),
        normalized_company_name: normName,
        entity_type: row.entity_type || null,
        taxpayer_type: row.taxpayer_type || null,
        intended_products: row.intended_products ?? [],
        tier: row.tier ?? null,
        stage: 'lead',
        ai_tags: row.ai_tags ?? [],
        custom_tags: [],
        ai_reason: row.ai_reason || null,
        province: row.province || null,
        city: row.city || null,
        district: row.district || null,
        lead_source: row.lead_source || null,
        import_batch_id: input.batch_id,
        extra_fields: row.extra_fields ?? {},
        created_by: user.id,
        created_at: now,
        updated_at: now,
        deleted_at: null,
      };
      db.customers.push(newCust);

      const createdPhones = parseMultiPhones(
        [row.contact_phone, ...(row.additional_phones ?? [])].filter(Boolean).join(';'),
      ).all;
      if (row.contact_name || createdPhones.length > 0) {
        if (createdPhones.length === 0) {
          db.customer_contacts.push({
            id: crypto.randomUUID(),
            customer_id: newCust.id,
            name: row.contact_name || '未命名联系人',
            role_title: row.contact_role || null,
            phone: null,
            wechat_id: null,
            is_primary: true,
            created_at: now,
            updated_at: now,
          });
        } else {
          for (let pi = 0; pi < createdPhones.length; pi++) {
            db.customer_contacts.push({
              id: crypto.randomUUID(),
              customer_id: newCust.id,
              name: pi === 0 ? (row.contact_name || '未命名联系人') : `${row.contact_name || '企业'}（备用电话${pi + 1}）`,
              role_title: pi === 0 ? (row.contact_role || null) : '备用联系电话',
              phone: createdPhones[pi],
              wechat_id: null,
              is_primary: pi === 0,
              created_at: now,
              updated_at: now,
            });
          }
        }
      }

      db.customer_pool_logs.push({
        id: crypto.randomUUID(),
        customer_id: newCust.id,
        pool_id: pool.id,
        action: 'import_to_pool',
        operator_id: user.id,
        from_owner_id: null,
        to_owner_id: null,
        reason: `标准模板文件入池（${templateFileName} · 批次 ${input.batch_id.slice(0, 8)}）`,
        cooldown_until: null,
        metadata: { ai_source: row.ai_source },
        created_at: now,
      });

      inserted += 1;
      details.push({ company_name: row.company_name, status: 'inserted', message: '已成功导入目标公共客户池' });
    }

    db.import_batches.unshift({
      id: input.batch_id,
      file_name: input.file_name || `批次-${input.batch_id.slice(0, 8)}`,
      template_file_name: templateFileName,
      pool_id: pool.id,
      operator_id: user.id,
      ai_mode: input.ai_mode || input.rows[0]?.ai_source || 'rule_fallback',
      total_rows: normalizedRows.length,
      inserted_count: inserted,
      filled_count: filled,
      skipped_count: skipped,
      protected_count: protectedUntouched,
      created_at: now,
    });

    return {
      inserted,
      filled,
      skipped,
      protected_untouched: protectedUntouched,
      details,
      template_file_name: templateFileName,
      template_download_url: `/api/import/batches/${input.batch_id}/template`,
    };
  }, true);
}

export function buildMessyTemplateCsv(): string {
  const banner = ['2026年泉州代账及财税机构摸底汇总表（外部采集原表·含标题行与非标列名）', '', '', '', '', '', '', ''];
  const header = ['序号', '机构全称', '纳税人识别码', '法人及电话', '办公地址', '代账许可证号', '服务户数', '原软件品牌'];
  const row1 = ['1', '泉州丰泽远航财税代理有限公司', '91350503MA99MESS01', '林建国(老板) 13859798801', '福建省泉州市丰泽区津淮街88号', 'DLJZ35050320240018', '165', '亿企代账'];
  const row2 = ['2', '泉州丰泽领航代理记账有限公司', '91350503MA31B01313', '陈明远 13859731313', '福建省泉州市丰泽区东海大街12号', 'DLJZ35050320220099', '180', '传统单机版'];
  const row3 = ['3', '晋江青阳智税会计服务部', '', '陈芳/会计 13959812345', '泉州市晋江市青阳街道世纪大道', '无证', '45', '手工Excel'];
  return (
    '\uFEFF' +
    [banner, header, row1, row2, row3]
      .map((r) => r.map((v) => `"${v.replace(/"/g, '""')}"`).join(','))
      .join('\n')
  );
}
