import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { callAiJson } from './ai-provider';
import { HttpError } from './auth';
import { withLocalDb } from './local-db';
import { normalizeCompanyName, normalizeCreditCode, normalizePhone } from './mask';
import { createSupabaseDataClient, createSupabaseServiceClient, isSupabaseConfigured } from './supabase/server';
import { canUploadToPool, resolveManagedTeamScope } from './team-scope';
import type {
  AiSourceLabel,
  ColumnMappingItem,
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
  '客户分级',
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
  tier: ['客户分级'],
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

/**
 * 智能拆分同一单元格/多列合并的多个电话号码（支持 ; ； , ， 、 / | 换行 空格 分隔）。
 * 去重并优先将 11 位手机号排为主号码，其余有效号码放入 additional，仅真正非法片段进入 invalidTokens。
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

  for (const tok of tokens) {
    if (PHONE_PLACEHOLDER_RE.test(tok)) continue;
    // 去掉括注标签（如 "13800001234(微信)" -> "13800001234"）
    const strippedNote = tok.replace(/[（(][^）)]*[）)]/g, '').trim();
    const candidate = strippedNote
      .replace(/^\+?86[\s\-]?/, '')
      .replace(/[\s()（）+]/g, '');

    if (!candidate || PHONE_PLACEHOLDER_RE.test(candidate)) continue;

    if (MOBILE_RE.test(candidate)) {
      if (!seen.has(candidate)) {
        seen.add(candidate);
        mobiles.push(candidate);
      }
      continue;
    }

    const digitsOnly = candidate.replace(/-/g, '');
    if (MOBILE_RE.test(digitsOnly)) {
      if (!seen.has(digitsOnly)) {
        seen.add(digitsOnly);
        mobiles.push(digitsOnly);
      }
      continue;
    }

    if (LANDLINE_RE.test(candidate) || HOTLINE_RE.test(candidate) || /^0\d{9,11}$/.test(digitsOnly)) {
      const normalized = candidate.includes('-') ? candidate : digitsOnly;
      if (!seen.has(digitsOnly)) {
        seen.add(digitsOnly);
        others.push(normalized);
      }
      continue;
    }

    invalidTokens.push(tok);
  }

  const all = [...mobiles, ...others];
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
    r.tier ?? '',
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
      intended_products: ['代账+AI开票双品'],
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
    const tierRaw = getVal(row, '客户分级').toUpperCase();
    const tier: CustomerTier | null =
      tierRaw === 'A' || tierRaw === 'B' || tierRaw === 'C' ? tierRaw : null;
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
  if (/法人及电话|老板及电话|联系(人)?及?(电话|手机)|contact_composite|联系方式/.test(h) || (/法人|老板|联系/.test(h) && /1[3-9]\d{9}/.test(sampleText))) {
    return { target_field: 'contact_composite', confidence: 0.9, reason: '检测到姓名与手机号复合列，将自动拆分' };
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
  if (/客户分级|分级|等级|级别|tier/.test(h)) {
    return { target_field: 'tier', confidence: 0.88, reason: '表头匹配客户分级字段' };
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
  if (/联系人|法定代表人|法人|老板|负责人|姓名|contact_name/i.test(h)) {
    return { target_field: 'contact_name', confidence: 0.88, reason: '表头匹配联系人姓名字段' };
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
- 如果原表某列不在上述 14 列标准模板内（如序号、经营范围、成立日期、注册资本、许可证号、服务户数等），一律返回 ignore！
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
// 复合字段拆分工具
// =============================================================================
const KNOWN_CITY_TO_PROVINCE: Record<string, string> = {
  泉州市: '福建省',
  厦门市: '福建省',
  福州市: '福建省',
  漳州市: '福建省',
  莆田市: '福建省',
  宁德市: '福建省',
  三明市: '福建省',
  龙岩市: '福建省',
  南平市: '福建省',
  深圳市: '广东省',
  广州市: '广东省',
};

const KNOWN_DISTRICT_TO_CITY: Record<string, { province: string; city: string }> = {
  丰泽区: { province: '福建省', city: '泉州市' },
  鲤城区: { province: '福建省', city: '泉州市' },
  洛江区: { province: '福建省', city: '泉州市' },
  晋江市: { province: '福建省', city: '泉州市' },
  石狮市: { province: '福建省', city: '泉州市' },
  南安市: { province: '福建省', city: '泉州市' },
  惠安县: { province: '福建省', city: '泉州市' },
  安溪县: { province: '福建省', city: '泉州市' },
  永春县: { province: '福建省', city: '泉州市' },
  德化县: { province: '福建省', city: '泉州市' },
  思明区: { province: '福建省', city: '厦门市' },
  湖里区: { province: '福建省', city: '厦门市' },
  集美区: { province: '福建省', city: '厦门市' },
  鼓楼区: { province: '福建省', city: '福州市' },
  台江区: { province: '福建省', city: '福州市' },
  南山区: { province: '广东省', city: '深圳市' },
  福田区: { province: '广东省', city: '深圳市' },
  天河区: { province: '广东省', city: '广州市' },
};

export function splitCompositeAddress(raw: string): { province: string | null; city: string | null; district: string | null } {
  const s = raw.trim();
  if (!s) return { province: null, city: null, district: null };
  let province: string | null = null;
  let city: string | null = null;
  let district: string | null = null;
  let rest = s;

  const provMatch = rest.match(/(福建省|广东省|浙江省|江苏省|上海市|北京市|四川省|山东省|河南省|湖北省|湖南省|安徽省|江西省|广西壮族自治区)/);
  if (provMatch) {
    province = provMatch[1];
    rest = rest.replace(provMatch[0], '');
  }

  const cityMatch = rest.match(/([一-龥]{2,5}市)/);
  if (cityMatch) {
    // 区分县级市（如晋江市、石狮市、南安市）与地级市
    if (KNOWN_DISTRICT_TO_CITY[cityMatch[1]]) {
      district = cityMatch[1];
      city = KNOWN_DISTRICT_TO_CITY[cityMatch[1]].city;
      province = province || KNOWN_DISTRICT_TO_CITY[cityMatch[1]].province;
    } else {
      city = cityMatch[1];
      province = province || KNOWN_CITY_TO_PROVINCE[city] || null;
    }
    rest = rest.replace(cityMatch[0], '');
  }

  const distMatch = rest.match(/([一-龥]{2,4}(?:区|县|市))/g);
  if (distMatch) {
    for (const token of distMatch) {
      if (token === city) continue;
      if (KNOWN_DISTRICT_TO_CITY[token]) {
        district = token;
        city = city || KNOWN_DISTRICT_TO_CITY[token].city;
        province = province || KNOWN_DISTRICT_TO_CITY[token].province;
        break;
      }
      if (!district && (token.endsWith('区') || token.endsWith('县'))) {
        district = token;
      }
    }
  }

  return { province, city, district };
}

export function splitCompositeContact(raw: string): {
  name: string | null;
  role: string | null;
  phone: string | null;
  additional_phones: string[];
} {
  const s = raw.trim();
  if (!s) return { name: null, role: null, phone: null, additional_phones: [] };
  const phoneRegex = /(?:1[3-9]\d[\s-]?\d{4}[\s-]?\d{4}|0\d{2,3}-?\d{7,8}(?:-\d{1,5})?|[48]00-?\d{3}-?\d{4})/g;
  const matchedPhones = s.match(phoneRegex) ?? [];
  const parsedPhones = parseMultiPhones(matchedPhones.join(';'));
  let rest = matchedPhones.length > 0 ? s.replace(phoneRegex, ' ') : s;

  let role: string | null = null;
  const parenMatch = rest.match(/[（(]([^）)]+)[）)]/);
  if (parenMatch) {
    role = parenMatch[1].trim();
    rest = rest.replace(parenMatch[0], ' ');
  } else {
    const roleMatch = rest.match(/(法定代表人|法人|总经理|老板|财务总监|财务主管|财务负责人|会计|开票员|负责人|经理|总监)/);
    if (roleMatch) {
      role = roleMatch[1];
      rest = rest.replace(roleMatch[0], ' ');
    }
  }

  const name = rest.replace(/[/,，;；|\-:：\s]+/g, ' ').trim().split(' ')[0] || null;
  return { name, role, phone: parsedPhones.primary, additional_phones: parsedPhones.additional };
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
  } else if (/双品|开票.*代账|代账.*开票/.test(text)) {
    products = ['代账+AI开票双品'];
  } else if (/开票|发票|税控/.test(text)) {
    products = ['AI开票独立版'];
  } else if (entityType === '持证代账机构') {
    products = ['乐智蜂代账版'];
  } else {
    products = ['待挖掘'];
  }

  let tier: CustomerTier = 'B';
  if (raw.tier === 'A' || raw.tier === 'B' || raw.tier === 'C') {
    tier = raw.tier;
  } else if (entityType === '持证代账机构' || /百户|重点|头部|双品|渠道|1[0-9]{2}户|2[0-9]{2}户/.test(text)) {
    tier = 'A';
  } else if (entityType === '无证财税代理' || /小规模|长尾/.test(text)) {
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
  push('tier', '客户分级', existing.tier, incoming.tier);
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
      let contact_name = '';
      let contact_role = '';
      let contact_phone_raw = '';
      let contact_wechat = '';
      let contact_composite = '';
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
            tier = val.toUpperCase().replace(/[^ABC]/g, '');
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
            contact_name = val;
            break;
          case 'contact_role':
            contact_role = val;
            break;
          case 'contact_phone':
            // 多列均映射到手机号（如「联系电话」+「更多电话」）时合并，防止后列覆盖前列丢号
            contact_phone_raw = contact_phone_raw ? `${contact_phone_raw};${val}` : val;
            break;
          case 'contact_wechat':
            contact_wechat = val;
            break;
          case 'contact_composite':
            contact_composite = val;
            break;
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

      if (contact_composite) {
        const parsedCt = splitCompositeContact(contact_composite);
        contact_name = contact_name || parsedCt.name || '';
        contact_role = contact_role || parsedCt.role || '';
        const ctPhones = [parsedCt.phone, ...parsedCt.additional_phones].filter(Boolean).join(';');
        if (ctPhones) {
          contact_phone_raw = contact_phone_raw ? `${contact_phone_raw};${ctPhones}` : ctPhones;
        }
      }

      const credit_code = normalizeCreditCode(credit_code_raw);
      const parsedPhones = parseMultiPhones(contact_phone_raw);
      const contact_phone = parsedPhones.primary;
      const additional_phones = parsedPhones.additional;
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
        `你是乐智蜂CRM客户分类打标助手。请根据企业名称、地区、备注和扩展列信息，输出严格 JSON：
{"results":[{"row_index":1,"entity_type":"持证代账机构|无证财税代理|自用企业|渠道合作|无效主体","intended_products":["乐智蜂代账版"|"AI开票独立版"|"代账+AI开票双品"|"待挖掘"],"tier":"A"|"B"|"C","ai_tags":["简短标签"],"ai_reason":"一句简短判断依据","confidence_score":0.0到1.0}]}`,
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
      r.tier === 'A' || r.tier === 'B' || r.tier === 'C'
        ? r.tier
        : shouldClassify
          ? (aiHit?.tier === 'A' || aiHit?.tier === 'B' || aiHit?.tier === 'C'
              ? aiHit.tier
              : (rule?.tier ?? null))
          : null;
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
