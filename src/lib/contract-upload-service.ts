import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { HttpError } from './auth';
import {
  callAiJson,
  callAiMultimodalJson,
  getStoredAiConfig,
  type AiMultimodalPart,
} from './ai-provider';
import {
  addPaymentRecord,
  requestContractPaymentConfirmation,
  resolvePaymentApprovers,
} from './commercial-service';
import {
  buildDefaultContractTitle,
  CONTRACT_SKU_META_MAP,
  numberToChineseRMB,
  sortProductsByCatalog,
} from './contract-products';
import { withLocalDb } from './local-db';
import { normalizeCompanyName, normalizePhone } from './mask';
import { createSupabaseServiceClient, isSupabaseConfigured } from './supabase/server';
import { isTopAdmin } from './roles';
import { canViewPool, resolveManagedTeamScope } from './team-scope';

function isCompanyAdmin(user: UserProfile): boolean {
  return isTopAdmin(user.role);
}
import type {
  Contract,
  ContractAttachment,
  ContractItem,
  ContractUploadCommitItemInput,
  ContractUploadCommitPayload,
  ContractUploadContractMatch,
  ContractUploadCustomerMatch,
  ContractUploadOwnerOption,
  ContractUploadParseEngine,
  ContractUploadParseResponse,
  ContractUploadSourceType,
  ContractUploadStagingFile,
  ContractUploadWarning,
  Customer,
  CustomerContact,
  CustomerPool,
  ParsedContractDraft,
  ParsedContractItem,
  ProductSku,
  SalesTeam,
  Subscription,
  UserProfile,
} from './types';
import { OPP_STAGE_PROBABILITY } from './types';

const execFileAsync = promisify(execFile);

export const STAGING_ROOT = path.join(process.cwd(), 'data', 'contract-upload-staging');
export const ARCHIVE_ROOT = path.join(process.cwd(), 'data', 'signed-contracts');

const STAGING_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ATTACHMENTS_PER_CONTRACT = 20;
const MAX_WORD_BYTES = 15 * 1024 * 1024;
const MAX_PDF_BYTES = 20 * 1024 * 1024;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_IMAGES_TOTAL_BYTES = 30 * 1024 * 1024;
const MAX_IMAGES_COUNT = 10;

const ALLOWED_ROLES = new Set(['boss', 'admin', 'sales_manager', 'sales', 'finance']);

interface StagingFileMeta {
  index: number;
  stored_name: string;
  original_name: string;
  mime_type: string;
  file_size: number;
  ext: string;
  preview_stored_name: string | null;
}

interface StagingSessionMeta {
  session_id: string;
  user_id: string;
  source_type: ContractUploadSourceType;
  created_at: string;
  files: StagingFileMeta[];
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function assertAllowedUploadRole(user: UserProfile) {
  if (!ALLOWED_ROLES.has(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '当前角色无权使用上传合同录单功能');
  }
}

export function assertSafeSubpath(root: string, target: string): string {
  const resolvedRoot = path.resolve(root);
  const resolvedTarget = path.resolve(target);
  if (resolvedTarget !== resolvedRoot && !resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    throw new HttpError(400, 'INVALID_PATH', '非法文件路径');
  }
  return resolvedTarget;
}

function sanitizeOriginalFileName(raw: string): string {
  const base = path.basename(raw || 'contract');
  return base.replace(/[\\/:*?"<>|\r\n\u0000]+/g, '_').trim().slice(0, 160) || 'contract';
}

function getFileExt(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx).toLowerCase() : '';
}

function detectMimeByExt(ext: string, fallback: string): string {
  switch (ext) {
    case '.docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case '.doc':
      return 'application/msword';
    case '.pdf':
      return 'application/pdf';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.png':
      return 'image/png';
    case '.webp':
      return 'image/webp';
    default:
      return fallback || 'application/octet-stream';
  }
}

export function validateUploadFileMagic(buffer: Buffer, ext: string): boolean {
  if (buffer.length < 8) return false;
  switch (ext) {
    case '.docx':
      return buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
    case '.doc':
      return (
        buffer[0] === 0xd0 &&
        buffer[1] === 0xcf &&
        buffer[2] === 0x11 &&
        buffer[3] === 0xe0
      );
    case '.pdf':
      return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
    case '.jpg':
    case '.jpeg':
      return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case '.png':
      return (
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a
      );
    case '.webp':
      return (
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    default:
      return false;
  }
}

async function resolveSofficeBinary(): Promise<string | null> {
  const candidates = [
    process.env.SOFFICE_PATH,
    '/Applications/LibreOffice.app/Contents/MacOS/soffice',
    '/opt/homebrew/bin/soffice',
    '/usr/local/bin/soffice',
  ].filter((p): p is string => Boolean(p && p.trim()));

  for (const bin of candidates) {
    try {
      await fs.access(bin);
      return bin;
    } catch {
      // continue
    }
  }
  return null;
}

async function convertOfficeFileWithSoffice(
  inputPath: string,
  outDir: string,
  targetFormat: 'docx' | 'pdf',
): Promise<string | null> {
  const sofficeBin = await resolveSofficeBinary();
  if (!sofficeBin) return null;

  let loProfileDir: string | null = null;
  try {
    loProfileDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lzf-lo-prof-'));
    const fontsConfPath = path.join(process.cwd(), 'templates', 'fonts.conf');
    const sofficeEnv: NodeJS.ProcessEnv = { ...process.env };
    try {
      await fs.access(fontsConfPath);
      sofficeEnv.FONTCONFIG_FILE = fontsConfPath;
    } catch {
      // use system fontconfig
    }

    const filter = targetFormat === 'pdf' ? 'pdf:writer_pdf_Export' : 'docx';
    await execFileAsync(
      sofficeBin,
      [
        '--headless',
        '--nologo',
        '--nodefault',
        '--norestore',
        '--nolockcheck',
        `-env:UserInstallation=${pathToFileURL(loProfileDir).href}`,
        '--convert-to',
        filter,
        '--outdir',
        outDir,
        inputPath,
      ],
      { env: sofficeEnv, timeout: 45_000 },
    );

    const baseName = path.basename(inputPath, path.extname(inputPath));
    const outputPath = path.join(outDir, `${baseName}.${targetFormat}`);
    await fs.access(outputPath);
    return outputPath;
  } catch {
    return null;
  } finally {
    if (loProfileDir) {
      await fs.rm(loProfileDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

async function cleanupExpiredStagingSessions(): Promise<void> {
  try {
    const entries = await fs.readdir(STAGING_ROOT, { withFileTypes: true });
    const now = Date.now();
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const dir = assertSafeSubpath(STAGING_ROOT, path.join(STAGING_ROOT, ent.name));
      try {
        const stat = await fs.stat(dir);
        if (now - stat.mtimeMs > STAGING_TTL_MS) {
          await fs.rm(dir, { recursive: true, force: true });
        }
      } catch {
        // ignore individual entry failure
      }
    }
  } catch {
    // ignore if directory doesn't exist yet
  }
}

function buildSkuPromptCatalog(products: ProductSku[]): string {
  return products
    .map((p) => {
      const meta = CONTRACT_SKU_META_MAP[p.sku_code];
      const unit = meta?.unit ?? (p.billing_unit.includes('一次性') ? '套' : '户');
      const mode = meta?.billing_mode ?? (p.billing_unit.includes('一次性') ? 'one_time' : 'yearly');
      return `- ${p.sku_code}: ${p.name}（单位: ${unit}, 计费: ${mode === 'one_time' ? '一次性' : '按年/中途增购按月'}）`;
    })
    .join('\n');
}

function buildContractExtractPrompts(products: ProductSku[]): { system: string; user: string } {
  const catalog = buildSkuPromptCatalog(products);
  const system = `你是严谨的中国企业软件合同结构化提取助手。请从用户提供的《智算通软件用户服务协议》（或类似服务合同）中准确提取字段，并严格返回合法 JSON（不要输出 Markdown 代码块）。

系统当前在售标准 SKU 列表如下：
${catalog}

提取规则：
1. 若遇到「基础财税服务」与「AI 增值功能（开通（AI尝鲜版））」纵向合并单元格且写 2 户或 5 户，请只输出 1 条 ai_trial_2（2户/包）或 ai_trial_5（5户/包）明细，避免重复计算。
2. 勾选符号包括 ☑、✓、√、■、手写打勾；只提取明确被勾选或填写了数量/金额的产品行，忽略空白未勾选行。
3. 周期字段：
   - 写「一次性」或小程序/代账机构管理系统一次性费：billing_mode="one_time", years=null, billing_months=null, is_addon=false
   - 写「X 个月」（中途增购按月折算）：billing_mode="yearly", years=null, billing_months=X, is_addon=true
   - 写「X 年」：billing_mode="yearly", years=X, billing_months=null, is_addon=false
4. 若产品行不在上述 SKU 列表中，sku_code 填 null，并在 raw_category / raw_config 保留原文。
5. 日期统一格式 YYYY-MM-DD；缺失字段填 null；数字不要带千分位逗号和货币符号。
6. 严禁臆造合同中不存在的信息。

JSON 返回结构：
{
  "contract_no": "string | null",
  "signed_date": "YYYY-MM-DD | null",
  "start_date": "YYYY-MM-DD | null",
  "end_date": "YYYY-MM-DD | null",
  "party_a": { "company_name": "string | null", "contact_name": "string | null", "contact_phone": "string | null" },
  "party_b": { "company_name": "string | null", "contact_name": "string | null", "contact_phone": "string | null" },
  "items": [
    {
      "sku_code": "string | null",
      "raw_category": "string | null",
      "raw_config": "string | null",
      "unit": "string | null",
      "billing_mode": "yearly | one_time",
      "qty": 1,
      "years": 1,
      "billing_months": null,
      "is_addon": false,
      "unit_price": 0,
      "amount": 0
    }
  ],
  "total_amount": 0,
  "total_amount_rmb": "string | null",
  "special_terms": "string | null"
}`;
  const user = '请仔细识别全部页面（含封面编号/签约日期、甲乙双方信息表、采购明细表及勾选状态、总金额大小写、1.3条服务有效期、第八条特别约定及签章日期），严格按 JSON 结构输出。';
  return { system, user };
}

function normalizeDateString(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  const m = /^(\d{4})[-/年.](\d{1,2})[-/月.](\d{1,2})/.exec(s);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1990 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function cleanStr(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.replace(/\u00a0/g, ' ').trim();
  return s || null;
}

function toPosNum(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return round2(raw);
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/[,，¥￥元\s]/g, '');
    const n = Number(cleaned);
    if (Number.isFinite(n) && n >= 0) return round2(n);
  }
  return null;
}

function normalizeParsedDraft(
  raw: Record<string, unknown> | null | undefined,
  skuSet: Set<string>,
): ParsedContractDraft {
  const safe = raw ?? {};
  const rawPartyA = (safe.party_a ?? {}) as Record<string, unknown>;
  const rawPartyB = (safe.party_b ?? {}) as Record<string, unknown>;
  const rawItems = Array.isArray(safe.items) ? safe.items : [];

  const items: ParsedContractItem[] = rawItems.map((entry) => {
    const r = (entry ?? {}) as Record<string, unknown>;
    const rawSku = cleanStr(r.sku_code);
    const validSku = rawSku && skuSet.has(rawSku) ? rawSku : null;
    const meta = validSku ? CONTRACT_SKU_META_MAP[validSku] : undefined;
    const billingMode: 'yearly' | 'one_time' =
      r.billing_mode === 'one_time' || meta?.billing_mode === 'one_time' ? 'one_time' : 'yearly';
    const qty = Math.max(1, Math.round(toPosNum(r.qty) ?? 1));
    const billingMonthsRaw = toPosNum(r.billing_months);
    const billingMonths =
      billingMode === 'one_time'
        ? null
        : billingMonthsRaw && billingMonthsRaw > 0
          ? Math.max(1, Math.round(billingMonthsRaw))
          : null;
    const yearsRaw = toPosNum(r.years);
    const years =
      billingMode === 'one_time' || billingMonths !== null
        ? null
        : yearsRaw && yearsRaw > 0
          ? yearsRaw
          : 1;
    const unitPrice = toPosNum(r.unit_price) ?? 0;
    const computedAmount =
      billingMode === 'one_time'
        ? round2(qty * unitPrice)
        : billingMonths !== null
          ? round2((unitPrice / 12) * billingMonths * qty)
          : round2(qty * (years ?? 1) * unitPrice);
    const rawAmount = toPosNum(r.amount);
    const amount = rawAmount !== null ? rawAmount : computedAmount;

    return {
      sku_code: validSku,
      raw_category: cleanStr(r.raw_category),
      raw_config: cleanStr(r.raw_config),
      unit: cleanStr(r.unit) ?? meta?.unit ?? (billingMode === 'one_time' ? '套' : '户'),
      billing_mode: billingMode,
      qty,
      years,
      billing_months: billingMonths,
      is_addon: billingMode !== 'one_time' && (Boolean(r.is_addon) || billingMonths !== null),
      unit_price: unitPrice,
      amount,
      needs_manual_mapping: !validSku,
    };
  });

  return {
    contract_no: cleanStr(safe.contract_no),
    signed_date: normalizeDateString(safe.signed_date),
    start_date: normalizeDateString(safe.start_date),
    end_date: normalizeDateString(safe.end_date),
    party_a: {
      company_name: cleanStr(rawPartyA.company_name),
      contact_name: cleanStr(rawPartyA.contact_name),
      contact_phone: cleanStr(rawPartyA.contact_phone),
    },
    party_b: {
      company_name: cleanStr(rawPartyB.company_name),
      contact_name: cleanStr(rawPartyB.contact_name),
      contact_phone: cleanStr(rawPartyB.contact_phone),
    },
    items,
    total_amount: toPosNum(safe.total_amount),
    total_amount_rmb: cleanStr(safe.total_amount_rmb),
    special_terms: cleanStr(safe.special_terms),
  };
}

function buildParseWarnings(parsed: ParsedContractDraft): ContractUploadWarning[] {
  const warnings: ContractUploadWarning[] = [];

  if (!parsed.party_a.company_name) {
    warnings.push({
      code: 'MISSING_COMPANY',
      level: 'warning',
      message: '未识别到甲方公司全称，请在右侧手动补全。',
    });
  }
  if (parsed.items.length === 0) {
    warnings.push({
      code: 'MISSING_ITEMS',
      level: 'warning',
      message: '未识别到已勾选的采购产品明细，请在右侧手动添加。',
    });
  }
  const unmappedCount = parsed.items.filter((it) => !it.sku_code || it.needs_manual_mapping).length;
  if (unmappedCount > 0) {
    warnings.push({
      code: 'UNMAPPED_SKU',
      level: 'warning',
      message: `有 ${unmappedCount} 行产品不在系统标准在售 SKU 目录内，请手动下拉映射至最接近的标准 SKU（总金额可按合同实付保留）。`,
    });
  }

  const itemsSum = round2(parsed.items.reduce((s, it) => s + (Number(it.amount) || 0), 0));
  if (parsed.total_amount !== null && parsed.items.length > 0) {
    const diff = round2(parsed.total_amount - itemsSum);
    if (Math.abs(diff) > 0.01) {
      warnings.push({
        code: 'AMOUNT_MISMATCH',
        level: 'warning',
        message: `合同总金额（¥${parsed.total_amount.toLocaleString()}）与明细小计合计（¥${itemsSum.toLocaleString()}）相差 ¥${Math.abs(diff).toLocaleString()}，可能是折扣/保底补差或识别误差，请重点核对。`,
      });
    }
  } else if (parsed.total_amount === null && itemsSum > 0) {
    parsed.total_amount = itemsSum;
  }

  if (parsed.total_amount !== null && parsed.total_amount_rmb) {
    const expectedRmb = numberToChineseRMB(parsed.total_amount);
    const normExtracted = parsed.total_amount_rmb.replace(/\s+/g, '');
    const normExpected = expectedRmb.replace(/\s+/g, '');
    if (normExtracted && normExtracted !== normExpected) {
      warnings.push({
        code: 'RMB_MISMATCH',
        level: 'warning',
        message: `合同大写金额「${parsed.total_amount_rmb}」与小写对应大写「${expectedRmb}」不一致，请核对是否涂改或识别错误。`,
      });
    }
  }

  if (parsed.start_date && parsed.end_date && parsed.end_date < parsed.start_date) {
    warnings.push({
      code: 'DATE_RANGE_INVALID',
      level: 'warning',
      message: `服务结束日期（${parsed.end_date}）早于开始日期（${parsed.start_date}），请修正。`,
    });
  }

  return warnings;
}

function buildEngineLabel(engine: ContractUploadParseEngine, aiModel: string | null): string {
  switch (engine) {
    case 'docx_template':
      return 'Word 模板精确提取';
    case 'docx_ai_fallback':
      return aiModel ? `Word 文本 + AI 提取（${aiModel}）` : 'Word 文本 + AI 提取';
    case 'gemini_multimodal':
      return aiModel ? `Gemini 多模态直读（${aiModel}）` : 'Gemini 多模态直读';
    case 'openai_vision':
      return aiModel ? `视觉模型识别（${aiModel}）` : '视觉模型识别';
    case 'pdf_text_ai':
      return aiModel ? `PDF 文本 + AI 提取（${aiModel}）` : 'PDF 文本 + AI 提取';
  }
}

async function runPythonJson<T>(args: string[], timeoutMs = 25_000): Promise<T> {
  const { stdout } = await execFileAsync('python3', args, { timeout: timeoutMs, maxBuffer: 12 * 1024 * 1024 });
  return JSON.parse(stdout) as T;
}

function buildOwnerOptionsAndDefault(
  user: UserProfile,
  allUsers: Array<Pick<UserProfile, 'id' | 'full_name' | 'role' | 'phone' | 'team_id' | 'is_active'>>,
  teams: SalesTeam[],
  partyBPhone: string | null,
  partyBName: string | null,
  matchedCustomerOwnerId: string | null,
): {
  owner_options: ContractUploadOwnerOption[];
  recommended_owner_id: string | null;
  recommended_owner_reason: string | null;
} {
  const teamNameMap = new Map(teams.map((t) => [t.id, t.name]));
  const scope = resolveManagedTeamScope(user, teams, allUsers as UserProfile[]);
  const activeUsers = allUsers.filter((u) => u.is_active);

  let eligible = activeUsers.filter((u) => ['boss', 'admin', 'sales_manager', 'sales'].includes(u.role));
  if (user.role === 'sales') {
    eligible = activeUsers.filter((u) => u.id === user.id);
  } else if (user.role === 'sales_manager') {
    eligible = activeUsers.filter((u) => scope.memberIds.has(u.id));
  }

  const owner_options: ContractUploadOwnerOption[] = eligible.map((u) => ({
    id: u.id,
    full_name: u.full_name,
    role: u.role,
    phone: u.phone ?? null,
    team_id: u.team_id ?? null,
    team_name: u.team_id ? (teamNameMap.get(u.team_id) ?? null) : null,
  }));

  const eligibleIds = new Set(owner_options.map((o) => o.id));

  // 1. 已有客户时优先锁定跟随原负责人
  if (matchedCustomerOwnerId && eligibleIds.has(matchedCustomerOwnerId)) {
    const owner = owner_options.find((o) => o.id === matchedCustomerOwnerId);
    return {
      owner_options,
      recommended_owner_id: matchedCustomerOwnerId,
      recommended_owner_reason: `跟随客户现有负责人（${owner?.full_name ?? ''}）`,
    };
  }

  // 2. 用乙方联系人手机号匹配
  const normBPhone = normalizePhone(partyBPhone);
  if (normBPhone) {
    const byPhone = owner_options.find((o) => normalizePhone(o.phone) === normBPhone);
    if (byPhone) {
      return {
        owner_options,
        recommended_owner_id: byPhone.id,
        recommended_owner_reason: `按合同乙方联系电话匹配（${byPhone.full_name}）`,
      };
    }
  }

  // 3. 用乙方联系人姓名匹配
  const normBName = partyBName?.trim();
  if (normBName) {
    const byName = owner_options.find((o) => o.full_name.trim() === normBName);
    if (byName) {
      return {
        owner_options,
        recommended_owner_id: byName.id,
        recommended_owner_reason: `按合同乙方联系人姓名匹配（${byName.full_name}）`,
      };
    }
  }

  // 4. 默认上传人（若为财务且未匹配到销售则留空提示选择）
  if (eligibleIds.has(user.id)) {
    return {
      owner_options,
      recommended_owner_id: user.id,
      recommended_owner_reason: '默认归属当前上传人',
    };
  }

  return {
    owner_options,
    recommended_owner_id: null,
    recommended_owner_reason: '财务代录请先指定合同归属销售',
  };
}

function matchEntitiesFromSnapshot(
  user: UserProfile,
  parsed: ParsedContractDraft,
  data: {
    customers: Customer[];
    contacts: CustomerContact[];
    contracts: Contract[];
    subscriptions: Subscription[];
    pools: CustomerPool[];
    teams: SalesTeam[];
    users: Array<Pick<UserProfile, 'id' | 'full_name' | 'role' | 'phone' | 'team_id' | 'is_active'>>;
    products: ProductSku[];
  },
) {
  const scope = resolveManagedTeamScope(user, data.teams, data.users as UserProfile[]);
  const seeAll = isCompanyAdmin(user) || user.role === 'finance';
  const poolMap = new Map(data.pools.map((p) => [p.id, p]));
  const userNameMap = new Map(data.users.map((u) => [u.id, u.full_name]));
  const custMap = new Map(data.customers.filter((c) => !c.deleted_at).map((c) => [c.id, c]));

  const isOwnerInMyScope = (ownerId: string | null | undefined) => {
    if (!ownerId) return false;
    if (seeAll) return true;
    return scope.memberIds.has(ownerId);
  };

  const canSeePoolForUpload = (pool: CustomerPool | undefined) => {
    if (!pool) return seeAll;
    // 拍板规则：财务上传合同时特许检索全公司所有活跃公海/团队池
    if (seeAll) return true;
    return canViewPool(user, pool, data.teams);
  };

  // --- 客户匹配 ---
  const normAName = normalizeCompanyName(parsed.party_a.company_name || '');
  const normAPhone = normalizePhone(parsed.party_a.contact_phone);
  const activeCusts = data.customers.filter((c) => !c.deleted_at);

  const primaryContactOf = (cid: string) => {
    const list = data.contacts.filter((ct) => ct.customer_id === cid);
    return list.find((ct) => ct.is_primary) ?? list[0] ?? null;
  };

  const exactCust = normAName
    ? activeCusts.find((c) => (c.normalized_company_name || normalizeCompanyName(c.company_name)) === normAName)
    : undefined;

  const candidateCusts: Array<{ cust: Customer; reason: string }> = [];
  if (!exactCust && normAName && normAName.length >= 2) {
    for (const c of activeCusts) {
      const nc = c.normalized_company_name || normalizeCompanyName(c.company_name);
      if (nc && (nc.includes(normAName) || normAName.includes(nc))) {
        candidateCusts.push({ cust: c, reason: '名称高度相似' });
      }
    }
  }
  if (!exactCust && normAPhone) {
    const matchedIds = new Set(
      data.contacts
        .filter((ct) => normalizePhone(ct.phone) === normAPhone)
        .map((ct) => ct.customer_id),
    );
    for (const cid of matchedIds) {
      const c = custMap.get(cid);
      if (c && !candidateCusts.some((x) => x.cust.id === c.id)) {
        candidateCusts.push({ cust: c, reason: '联系人电话一致' });
      }
    }
  }

  let customerMatch: ContractUploadCustomerMatch;
  if (exactCust) {
    const pool = poolMap.get(exactCust.pool_id);
    const pc = primaryContactOf(exactCust.id);
    const ownerName = exactCust.owner_id ? (userNameMap.get(exactCust.owner_id) ?? null) : null;

    if (exactCust.pool_status === 'in_pool' || !exactCust.owner_id) {
      if (canSeePoolForUpload(pool)) {
        customerMatch = {
          status: 'matched_pool',
          message: `命中公海客户「${exactCust.company_name}」（${pool?.name ?? '公海'}），录单后将自动认领并置为重点保护（不受持有/冷却限制）。`,
          customer: {
            id: exactCust.id,
            company_name: exactCust.company_name,
            pool_id: exactCust.pool_id,
            pool_name: pool?.name ?? '',
            pool_status: exactCust.pool_status,
            owner_id: null,
            owner_name: null,
            primary_contact_name: pc?.name ?? null,
            primary_contact_phone: pc?.phone ?? null,
            missing_contact_name: !pc?.name,
            missing_contact_phone: !pc?.phone,
          },
          active_subscriptions: [],
          candidate_customers: [],
        };
      } else {
        customerMatch = {
          status: 'conflict_other_owner',
          message: `该企业已存在于其他团队专属客户池（${pool?.name ?? '专属池'}），请联系主管调拨后再录单，防止重复建档。`,
          customer: null,
          conflict_pool_name: pool?.name ?? '其他团队专属池',
          active_subscriptions: [],
          candidate_customers: [],
        };
      }
    } else if (isOwnerInMyScope(exactCust.owner_id)) {
      const subs = data.subscriptions
        .filter((s) => s.customer_id === exactCust.id && ['active', 'trial', 'grace'].includes(s.status))
        .sort((a, b) => b.end_at.localeCompare(a.end_at))
        .map((s) => ({
          id: s.id,
          contract_id: s.contract_id ?? null,
          product_code: s.product_code,
          sku_code: s.sku_code,
          product_name: s.product_name,
          quota_total: s.quota_total,
          quota_used: s.quota_used,
          end_at: s.end_at,
          status: s.status,
        }));
      customerMatch = {
        status: 'matched_owned',
        message: `已精准匹配既有客户「${exactCust.company_name}」（负责人：${ownerName ?? '未分配'}）。`,
        customer: {
          id: exactCust.id,
          company_name: exactCust.company_name,
          pool_id: exactCust.pool_id,
          pool_name: pool?.name ?? '',
          pool_status: exactCust.pool_status,
          owner_id: exactCust.owner_id,
          owner_name: ownerName,
          primary_contact_name: pc?.name ?? null,
          primary_contact_phone: pc?.phone ?? null,
          missing_contact_name: !pc?.name,
          missing_contact_phone: !pc?.phone,
        },
        active_subscriptions: subs,
        candidate_customers: [],
      };
    } else {
      customerMatch = {
        status: 'conflict_other_owner',
        message: `该客户当前归属「${ownerName ?? '其他同事'}」，为防止跨销售撞单，请联系管理员或主管调拨后再录单。`,
        customer: null,
        conflict_owner_name: ownerName ?? '其他销售',
        active_subscriptions: [],
        candidate_customers: [],
      };
    }
  } else {
    const visibleCandidates = candidateCusts
      .filter(({ cust }) => {
        if (cust.pool_status === 'in_pool' || !cust.owner_id) {
          return canSeePoolForUpload(poolMap.get(cust.pool_id));
        }
        return isOwnerInMyScope(cust.owner_id);
      })
      .slice(0, 6)
      .map(({ cust, reason }) => ({
        id: cust.id,
        company_name: cust.company_name,
        pool_status: cust.pool_status,
        owner_id: cust.owner_id,
        owner_name: cust.owner_id ? (userNameMap.get(cust.owner_id) ?? null) : null,
        match_reason: reason,
      }));
    customerMatch = {
      status: 'not_found',
      message: visibleCandidates.length > 0
        ? '未找到同名客户，系统发现以下相似客户供核对；若为新客户，确认录单时将自动建档并重点保护。'
        : '客户库中未找到该企业，确认录单时将自动创建新客户并置为重点保护。',
      customer: null,
      active_subscriptions: [],
      candidate_customers: visibleCandidates,
    };
  }

  // --- 合同编号全局查重与草稿匹配 ---
  const parsedNo = parsed.contract_no?.trim() || null;
  let contractNoOccupiedOtherScope = false;
  let exactContract: ContractUploadContractMatch['exact_contract'] = null;
  let recommendedMode: ContractUploadContractMatch['recommended_mode'] = 'create';

  if (parsedNo) {
    const found = data.contracts.find((c) => c.contract_no.trim().toLowerCase() === parsedNo.toLowerCase());
    if (found) {
      if (isOwnerInMyScope(found.owner_id)) {
        const cust = custMap.get(found.customer_id);
        exactContract = {
          id: found.id,
          contract_no: found.contract_no,
          title: found.title,
          status: found.status,
          customer_id: found.customer_id,
          company_name: cust?.company_name ?? '',
          owner_id: found.owner_id,
          owner_name: userNameMap.get(found.owner_id) ?? '',
          total_amount: Number(found.total_amount),
          paid_amount: Number(found.paid_amount),
          start_date: found.start_date,
          end_date: found.end_date,
        };
        recommendedMode = found.status === 'draft' ? 'activate_draft' : 'attach_only';
      } else {
        // 严格脱敏：权限范围外合同号仅告知被占用，绝不泄露对方客户与金额
        contractNoOccupiedOtherScope = true;
        recommendedMode = 'create';
      }
    }
  }

  const targetCustomerId = customerMatch.customer?.id ?? null;
  const matchedDrafts = data.contracts
    .filter((c) => {
      if (c.status !== 'draft') return false;
      if (!isOwnerInMyScope(c.owner_id)) return false;
      if (exactContract && c.id === exactContract.id) return true;
      return Boolean(targetCustomerId && c.customer_id === targetCustomerId);
    })
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .slice(0, 5)
    .map((c) => ({
      id: c.id,
      contract_no: c.contract_no,
      title: c.title,
      customer_id: c.customer_id,
      company_name: custMap.get(c.customer_id)?.company_name ?? '',
      owner_id: c.owner_id,
      owner_name: userNameMap.get(c.owner_id) ?? '',
      total_amount: Number(c.total_amount),
      created_at: c.created_at,
    }));

  if (!exactContract && matchedDrafts.length > 0 && !contractNoOccupiedOtherScope) {
    recommendedMode = 'activate_draft';
  }

  const contractMatch: ContractUploadContractMatch = {
    recommended_mode: recommendedMode,
    contract_no_occupied_other_scope: contractNoOccupiedOtherScope,
    exact_contract: exactContract,
    matched_drafts: matchedDrafts,
  };

  const { owner_options, recommended_owner_id, recommended_owner_reason } = buildOwnerOptionsAndDefault(
    user,
    data.users,
    data.teams,
    parsed.party_b.contact_phone,
    parsed.party_b.contact_name,
    customerMatch.customer?.owner_id ?? null,
  );

  const { approvers } = resolvePaymentApprovers(user, recommended_owner_id ?? user.id, data.teams, data.users);

  return {
    customer_match: customerMatch,
    contract_match: contractMatch,
    owner_options,
    recommended_owner_id,
    recommended_owner_reason,
    payment_approvers: approvers,
    products: sortProductsByCatalog(data.products.filter((p) => p.is_active)),
  };
}

async function loadMatchingSnapshot() {
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const [custRes, ctRes, conRes, subRes, poolRes, teamRes, userRes, prodRes] = await Promise.all([
      service.from('customers').select('*').is('deleted_at', null),
      service.from('customer_contacts').select('*'),
      service.from('contracts').select('*'),
      service.from('subscriptions').select('*'),
      service.from('customer_pools').select('*'),
      service.from('sales_teams').select('*'),
      service.from('user_profiles').select('id, full_name, role, phone, team_id, is_active'),
      service.from('products').select('*').eq('is_active', true),
    ]);
    return {
      customers: (custRes.data ?? []) as Customer[],
      contacts: (ctRes.data ?? []) as CustomerContact[],
      contracts: (conRes.data ?? []) as Contract[],
      subscriptions: (subRes.data ?? []) as Subscription[],
      pools: (poolRes.data ?? []) as CustomerPool[],
      teams: (teamRes.data ?? []) as SalesTeam[],
      users: (userRes.data ?? []) as Array<Pick<UserProfile, 'id' | 'full_name' | 'role' | 'phone' | 'team_id' | 'is_active'>>,
      products: (prodRes.data ?? []) as ProductSku[],
    };
  }

  return withLocalDb((db) => ({
    customers: db.customers,
    contacts: db.customer_contacts,
    contracts: db.contracts,
    subscriptions: db.subscriptions,
    pools: db.customer_pools,
    teams: db.sales_teams ?? [],
    users: db.user_profiles,
    products: db.products,
  }));
}

async function loadActiveProducts(): Promise<ProductSku[]> {
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { data } = await service.from('products').select('*').eq('is_active', true);
    return sortProductsByCatalog((data ?? []) as ProductSku[]);
  }
  return withLocalDb((db) => sortProductsByCatalog(db.products.filter((p) => p.is_active)));
}

function resolveSourceType(files: Array<{ name: string; ext: string }>): ContractUploadSourceType {
  if (files.length === 0) {
    throw new HttpError(400, 'VALIDATION_ERROR', '请选择要上传的签约合同文件');
  }
  const exts = files.map((f) => f.ext);
  const wordExts = new Set(['.docx', '.doc']);
  const imgExts = new Set(['.jpg', '.jpeg', '.png', '.webp']);

  const hasWord = exts.some((e) => wordExts.has(e));
  const hasPdf = exts.some((e) => e === '.pdf');
  const hasImg = exts.some((e) => imgExts.has(e));

  const kindsCount = [hasWord, hasPdf, hasImg].filter(Boolean).length;
  if (kindsCount !== 1) {
    throw new HttpError(400, 'MIXED_FILE_TYPES', '单次仅支持同一份合同的一种格式：1 份 Word、1 份 PDF，或 1~10 张图片（禁止混传）');
  }
  if (hasWord) {
    if (files.length > 1) throw new HttpError(400, 'VALIDATION_ERROR', '单次仅支持上传 1 份 Word 合同文档');
    return exts[0] === '.doc' ? 'doc' : 'docx';
  }
  if (hasPdf) {
    if (files.length > 1) throw new HttpError(400, 'VALIDATION_ERROR', '单次仅支持上传 1 份 PDF 合同文档');
    return 'pdf';
  }
  if (files.length > MAX_IMAGES_COUNT) {
    throw new HttpError(400, 'TOO_MANY_FILES', `单份合同最多支持上传 ${MAX_IMAGES_COUNT} 张照片/扫描图`);
  }
  return 'images';
}

export async function parseUploadedContractFiles(
  user: UserProfile,
  files: Array<{ name: string; mime: string; buffer: Buffer }>,
): Promise<ContractUploadParseResponse> {
  assertAllowedUploadRole(user);
  void cleanupExpiredStagingSessions();

  const prepared = files.map((f) => {
    const cleanName = sanitizeOriginalFileName(f.name);
    const ext = getFileExt(cleanName);
    const allowed = new Set(['.docx', '.doc', '.pdf', '.jpg', '.jpeg', '.png', '.webp']);
    if (!allowed.has(ext)) {
      throw new HttpError(400, 'INVALID_FILE_TYPE', `不支持的文件格式：${cleanName}（仅支持 .docx、.doc、.pdf、.jpg、.png、.webp）`);
    }
    if (!validateUploadFileMagic(f.buffer, ext)) {
      throw new HttpError(400, 'INVALID_FILE_CONTENT', `文件内容与扩展名不符或已损坏：${cleanName}`);
    }
    return {
      cleanName,
      ext,
      mime: detectMimeByExt(ext, f.mime),
      buffer: f.buffer,
    };
  });

  const sourceType = resolveSourceType(prepared.map((p) => ({ name: p.cleanName, ext: p.ext })));
  if (sourceType === 'docx' || sourceType === 'doc') {
    if (prepared[0].buffer.length > MAX_WORD_BYTES) {
      throw new HttpError(400, 'FILE_TOO_LARGE', 'Word 合同文件不能超过 15 MB');
    }
  } else if (sourceType === 'pdf') {
    if (prepared[0].buffer.length > MAX_PDF_BYTES) {
      throw new HttpError(400, 'FILE_TOO_LARGE', 'PDF 合同文件不能超过 20 MB');
    }
  } else {
    let total = 0;
    for (const p of prepared) {
      if (p.buffer.length > MAX_IMAGE_BYTES) {
        throw new HttpError(400, 'FILE_TOO_LARGE', `单张图片不能超过 10 MB：${p.cleanName}`);
      }
      total += p.buffer.length;
    }
    if (total > MAX_IMAGES_TOTAL_BYTES) {
      throw new HttpError(400, 'FILE_TOO_LARGE', '图片总大小不能超过 30 MB');
    }
  }

  const sessionId = crypto.randomUUID();
  const sessionDir = assertSafeSubpath(STAGING_ROOT, path.join(STAGING_ROOT, sessionId));
  await fs.mkdir(sessionDir, { recursive: true });

  const stagingFilesMeta: StagingFileMeta[] = [];
  for (let i = 0; i < prepared.length; i++) {
    const p = prepared[i];
    const seq = String(i + 1).padStart(2, '0');
    const storedName = `${seq}_${crypto.randomUUID()}${p.ext}`;
    const storedPath = assertSafeSubpath(sessionDir, path.join(sessionDir, storedName));
    await fs.writeFile(storedPath, p.buffer);
    stagingFilesMeta.push({
      index: i,
      stored_name: storedName,
      original_name: p.cleanName,
      mime_type: p.mime,
      file_size: p.buffer.length,
      ext: p.ext,
      preview_stored_name: null,
    });
  }

  const products = await loadActiveProducts();
  const skuSet = new Set(products.map((p) => p.sku_code));
  const { system: sysPrompt, user: usrPrompt } = buildContractExtractPrompts(products);

  let parseEngine: ContractUploadParseEngine = 'docx_template';
  let aiModel: string | null = null;
  let rawParsedObj: Record<string, unknown> | null = null;
  const extraWarnings: ContractUploadWarning[] = [];

  try {
    if (sourceType === 'docx' || sourceType === 'doc') {
      const fMeta = stagingFilesMeta[0];
      const origPath = assertSafeSubpath(sessionDir, path.join(sessionDir, fMeta.stored_name));
      let docxToParse = origPath;
      let tmpConvertDir: string | null = null;

      try {
        if (sourceType === 'doc') {
          tmpConvertDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lzf-doc2docx-'));
          const converted = await convertOfficeFileWithSoffice(origPath, tmpConvertDir, 'docx');
          if (!converted) {
            throw new HttpError(400, 'DOC_CONVERT_FAILED', '服务器暂无法转换旧版 .doc 文件，请另存为 .docx 或 PDF 后上传');
          }
          docxToParse = converted;
        }

        // 尝试生成预览 PDF 副本（失败不影响解析与录单）
        const pdfPreviewPath = await convertOfficeFileWithSoffice(docxToParse, sessionDir, 'pdf');
        if (pdfPreviewPath) {
          const previewName = `${path.basename(fMeta.stored_name, fMeta.ext)}.preview.pdf`;
          const targetPreview = assertSafeSubpath(sessionDir, path.join(sessionDir, previewName));
          if (pdfPreviewPath !== targetPreview) {
            await fs.rename(pdfPreviewPath, targetPreview);
          }
          fMeta.preview_stored_name = previewName;
        }

        const scriptPath = path.join(process.cwd(), 'scripts', 'parse-contract-docx.py');
        const pyRes = await runPythonJson<{
          is_standard_template: boolean;
          raw_text: string;
          parsed: Record<string, unknown> | null;
        }>([scriptPath, docxToParse], 25_000);

        if (pyRes.is_standard_template && pyRes.parsed) {
          parseEngine = 'docx_template';
          rawParsedObj = pyRes.parsed;
        } else {
          const { result, errorSummary } = await callAiJson<Record<string, unknown>>(
            sysPrompt,
            `${usrPrompt}\n\n以下是 Word 文档提取文本：\n${(pyRes.raw_text || '').slice(0, 24000)}`,
            { timeoutMs: 45_000 },
          );
          if (!result) {
            throw new HttpError(
              400,
              'AI_PARSE_FAILED',
              `该 Word 不是标准协议模板，且 AI 降级识别失败：${errorSummary || '未启用 AI 模型'}`,
            );
          }
          parseEngine = 'docx_ai_fallback';
          aiModel = result.model;
          rawParsedObj = result.data;
          extraWarnings.push({
            code: 'NON_STANDARD_DOCX',
            level: 'info',
            message: '检测到该 Word 与官方标准模板版式略有差异，已自动切换 AI 文本提取，请仔细核对各项字段。',
          });
        }
      } finally {
        if (tmpConvertDir) {
          await fs.rm(tmpConvertDir, { recursive: true, force: true }).catch(() => undefined);
        }
      }
    } else if (sourceType === 'pdf') {
      const fMeta = stagingFilesMeta[0];
      const pdfPath = assertSafeSubpath(sessionDir, path.join(sessionDir, fMeta.stored_name));
      const aiCfg = await getStoredAiConfig();

      let handled = false;
      if (aiCfg.enabled && aiCfg.provider_type === 'gemini' && aiCfg.api_key) {
        const pdfBase64 = prepared[0].buffer.toString('base64');
        const { result, errorSummary } = await callAiMultimodalJson<Record<string, unknown>>(
          sysPrompt,
          usrPrompt,
          [{ mimeType: 'application/pdf', dataBase64: pdfBase64 }],
          { timeoutMs: 75_000 },
        );
        if (result) {
          parseEngine = 'gemini_multimodal';
          aiModel = result.model;
          rawParsedObj = result.data;
          handled = true;
        } else {
          extraWarnings.push({
            code: 'GEMINI_FALLBACK',
            level: 'info',
            message: `Gemini 直读 PDF 未成功（${errorSummary || '未知原因'}），已尝试电子文本抽取兜底。`,
          });
        }
      }

      if (!handled) {
        const scriptPath = path.join(process.cwd(), 'scripts', 'parse-contract-pdf-text.py');
        const pdfTextRes = await runPythonJson<{
          page_count: number;
          text: string;
          char_count: number;
          is_likely_scanned: boolean;
        }>([scriptPath, 'extract-pdf', pdfPath], 25_000);

        if (pdfTextRes.is_likely_scanned) {
          throw new HttpError(
            400,
            'SCANNED_PDF_REQUIRES_GEMINI',
            aiCfg.enabled && aiCfg.provider_type !== 'gemini'
              ? '检测到该 PDF 为纯扫描图片版，当前配置的 AI 接口不支持直读 PDF。请在管理员后台切换为 Gemini 模型，或将扫描件转成图片（JPG/PNG）后上传。'
              : '检测到该 PDF 为纯扫描图片版，且当前 AI 模型未启用或直读失败。请检查管理员后台 Gemini 模型配置，或将扫描件转成图片后上传。',
          );
        }

        const { result, errorSummary } = await callAiJson<Record<string, unknown>>(
          sysPrompt,
          `${usrPrompt}\n\n以下是 PDF 抽取的文本（共 ${pdfTextRes.page_count} 页）：\n${pdfTextRes.text.slice(0, 28000)}`,
          { timeoutMs: 45_000 },
        );
        if (!result) {
          throw new HttpError(
            400,
            'AI_PARSE_FAILED',
            `PDF 文本已提取，但 AI 结构化识别失败：${errorSummary || '请检查管理员后台 AI 模型配置'}`,
          );
        }
        parseEngine = 'pdf_text_ai';
        aiModel = result.model;
        rawParsedObj = result.data;
      }
    } else {
      // 图片（1~10 张）
      const aiCfg = await getStoredAiConfig();
      if (!aiCfg.enabled) {
        throw new HttpError(400, 'AI_DISABLED', '图片合同识别需要启用 AI 多模态模型，请联系管理员在后台开启 AI 配置');
      }
      const scriptPath = path.join(process.cwd(), 'scripts', 'parse-contract-pdf-text.py');
      const tmpImgDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lzf-contract-imgs-'));
      try {
        const parts: AiMultimodalPart[] = [];
        for (let i = 0; i < stagingFilesMeta.length; i++) {
          const fMeta = stagingFilesMeta[i];
          const srcPath = assertSafeSubpath(sessionDir, path.join(sessionDir, fMeta.stored_name));
          const resizedPath = path.join(tmpImgDir, `page_${i + 1}.jpg`);
          try {
            await runPythonJson([scriptPath, 'prepare-image', srcPath, resizedPath, '1800'], 20_000);
            const buf = await fs.readFile(resizedPath);
            parts.push({ mimeType: 'image/jpeg', dataBase64: buf.toString('base64') });
          } catch {
            const origBuf = await fs.readFile(srcPath);
            parts.push({ mimeType: fMeta.mime_type, dataBase64: origBuf.toString('base64') });
          }
        }

        const { result, errorSummary } = await callAiMultimodalJson<Record<string, unknown>>(
          sysPrompt,
          `${usrPrompt}\n共上传 ${parts.length} 页图片，请按顺序综合提取整份合同内容。`,
          parts,
          { timeoutMs: 90_000 },
        );
        if (!result) {
          throw new HttpError(
            400,
            'AI_PARSE_FAILED',
            `图片合同 AI 识别失败：${errorSummary || '请确认模型支持视觉识别'}`,
          );
        }
        parseEngine = result.provider === 'gemini' ? 'gemini_multimodal' : 'openai_vision';
        aiModel = result.model;
        rawParsedObj = result.data;
      } finally {
        await fs.rm(tmpImgDir, { recursive: true, force: true }).catch(() => undefined);
      }
    }
  } catch (err) {
    // 识别失败时清理 staging 目录，避免残留废文件
    await fs.rm(sessionDir, { recursive: true, force: true }).catch(() => undefined);
    throw err;
  }

  const meta: StagingSessionMeta = {
    session_id: sessionId,
    user_id: user.id,
    source_type: sourceType,
    created_at: new Date().toISOString(),
    files: stagingFilesMeta,
  };
  await fs.writeFile(assertSafeSubpath(sessionDir, path.join(sessionDir, 'meta.json')), JSON.stringify(meta, null, 2), 'utf-8');

  const parsed = normalizeParsedDraft(rawParsedObj, skuSet);
  const warnings = [...extraWarnings, ...buildParseWarnings(parsed)];

  const snapshot = await loadMatchingSnapshot();
  const matched = matchEntitiesFromSnapshot(user, parsed, snapshot);

  const filesView: ContractUploadStagingFile[] = stagingFilesMeta.map((f) => ({
    index: f.index,
    original_name: f.original_name,
    mime_type: f.mime_type,
    file_size: f.file_size,
    has_preview_pdf: Boolean(f.preview_stored_name),
    preview_url: `/api/contracts/upload/session/${sessionId}/file/${f.index}?mode=preview`,
    download_url: `/api/contracts/upload/session/${sessionId}/file/${f.index}?mode=download`,
  }));

  return {
    session_id: sessionId,
    source_type: sourceType,
    parse_engine: parseEngine,
    engine_label: buildEngineLabel(parseEngine, aiModel),
    ai_model: aiModel,
    files: filesView,
    parsed,
    warnings,
    customer_match: matched.customer_match,
    contract_match: matched.contract_match,
    recommended_owner_id: matched.recommended_owner_id,
    recommended_owner_reason: matched.recommended_owner_reason,
    owner_options: matched.owner_options,
    payment_approvers: matched.payment_approvers,
    products: matched.products,
  };
}

async function readStagingMeta(user: UserProfile, sessionId: string): Promise<{ dir: string; meta: StagingSessionMeta }> {
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) {
    throw new HttpError(400, 'INVALID_SESSION', '无效的上传会话 ID');
  }
  const dir = assertSafeSubpath(STAGING_ROOT, path.join(STAGING_ROOT, sessionId));
  let meta: StagingSessionMeta;
  try {
    const raw = await fs.readFile(assertSafeSubpath(dir, path.join(dir, 'meta.json')), 'utf-8');
    meta = JSON.parse(raw) as StagingSessionMeta;
  } catch {
    throw new HttpError(404, 'SESSION_NOT_FOUND', '上传暂存会话不存在或已过期，请重新上传合同');
  }
  if (meta.user_id !== user.id) {
    throw new HttpError(403, 'FORBIDDEN', '无权访问其他用户的上传会话');
  }
  return { dir, meta };
}

export async function getStagingFileForPreview(
  user: UserProfile,
  sessionId: string,
  fileIndex: number,
  mode: 'preview' | 'download',
): Promise<{ filePath: string; mimeType: string; fileName: string }> {
  assertAllowedUploadRole(user);
  const { dir, meta } = await readStagingMeta(user, sessionId);
  const f = meta.files.find((item) => item.index === fileIndex);
  if (!f) throw new HttpError(404, 'FILE_NOT_FOUND', '暂存文件不存在');

  if (mode === 'preview' && f.preview_stored_name) {
    const previewPath = assertSafeSubpath(dir, path.join(dir, f.preview_stored_name));
    try {
      await fs.access(previewPath);
      return {
        filePath: previewPath,
        mimeType: 'application/pdf',
        fileName: `${path.basename(f.original_name, f.ext)}.pdf`,
      };
    } catch {
      // fall through to original
    }
  }

  return {
    filePath: assertSafeSubpath(dir, path.join(dir, f.stored_name)),
    mimeType: f.mime_type,
    fileName: f.original_name,
  };
}

function buildNormalizedContractItems(
  skuMap: Map<string, ProductSku>,
  rawItems: ContractUploadCommitItemInput[],
): { items: ContractItem[]; maxYears: number } {
  if (!rawItems || rawItems.length === 0) {
    throw new HttpError(400, 'VALIDATION_ERROR', '请至少保留 1 项有效的产品明细');
  }
  let maxYears = 1;
  const normalized: ContractItem[] = rawItems.map((it) => {
    const sku = skuMap.get(it.sku_code);
    if (!sku) throw new HttpError(400, 'SKU_NOT_FOUND', `未知 SKU: ${it.sku_code}，请映射为系统标准在售 SKU`);
    const meta = CONTRACT_SKU_META_MAP[sku.sku_code];
    const billingMode: 'yearly' | 'one_time' =
      it.billing_mode || meta?.billing_mode || (sku.billing_unit.includes('一次性') ? 'one_time' : 'yearly');
    const qty = Math.max(Math.round(Number(it.qty) || 1), 1);
    const unitPrice = Math.max(round2(Number(it.unit_price) || 0), 0);
    const billingMonths =
      billingMode === 'one_time'
        ? null
        : typeof it.billing_months === 'number' && Number.isFinite(it.billing_months) && it.billing_months > 0
          ? Math.max(1, Math.round(it.billing_months))
          : null;
    const years =
      billingMode === 'one_time' || billingMonths !== null
        ? null
        : Math.max(Number(it.years ?? 1), 0.5);
    if (years && years > maxYears) maxYears = years;

    const computed =
      billingMode === 'one_time'
        ? round2(unitPrice * qty)
        : billingMonths !== null
          ? round2((unitPrice / 12) * billingMonths * qty)
          : round2(unitPrice * qty * (years ?? 1));
    const amount =
      typeof it.amount === 'number' && Number.isFinite(it.amount) && it.amount >= 0
        ? round2(it.amount)
        : computed;
    const isAddon = billingMode !== 'one_time' && Boolean(it.is_addon);

    return {
      sku_code: sku.sku_code,
      name: sku.name,
      category: it.category ?? meta?.category,
      config_label: it.config_label ?? meta?.config_label,
      unit: it.unit ?? meta?.unit ?? (billingMode === 'one_time' ? '套' : '户'),
      billing_mode: billingMode,
      years,
      billing_months: billingMonths,
      is_addon: isAddon,
      addon_target_subscription_id: isAddon ? (it.addon_target_subscription_id ?? null) : null,
      addon_provisioned: isAddon ? false : undefined,
      qty,
      unit_price: unitPrice,
      amount,
    };
  });
  return { items: normalized, maxYears };
}

function pickDefaultPoolForNewCustomer(
  ownerId: string,
  users: Array<Pick<UserProfile, 'id' | 'team_id'>>,
  pools: CustomerPool[],
  teams: SalesTeam[],
): CustomerPool {
  const activePools = pools.filter((p) => p.is_active);
  if (activePools.length === 0) {
    throw new HttpError(400, 'POOL_NOT_FOUND', '系统尚未配置可用的客户池');
  }
  const owner = users.find((u) => u.id === ownerId);
  const ownedTeamIds = new Set<string>();
  if (owner?.team_id) ownedTeamIds.add(owner.team_id);
  for (const t of teams) {
    if (t.manager_id === ownerId) ownedTeamIds.add(t.id);
  }
  const teamPool = activePools.find((p) => p.team_id && ownedTeamIds.has(p.team_id));
  if (teamPool) return teamPool;
  const publicPool = activePools.find((p) => !p.team_id) ?? activePools[0];
  return publicPool;
}

function reorderStagingFiles(files: StagingFileMeta[], fileOrder?: number[]): StagingFileMeta[] {
  if (!fileOrder || fileOrder.length === 0) return files;
  const map = new Map(files.map((f) => [f.index, f]));
  const ordered: StagingFileMeta[] = [];
  const used = new Set<number>();
  for (const idx of fileOrder) {
    const f = map.get(idx);
    if (f && !used.has(idx)) {
      ordered.push(f);
      used.add(idx);
    }
  }
  for (const f of files) {
    if (!used.has(f.index)) ordered.push(f);
  }
  return ordered;
}

async function copyStagingFilesToArchive(
  sessionDir: string,
  orderedFiles: StagingFileMeta[],
  contractId: string,
  startOrder: number,
  userId: string,
): Promise<{ records: ContractAttachment[]; createdPaths: string[] }> {
  const contractDir = assertSafeSubpath(ARCHIVE_ROOT, path.join(ARCHIVE_ROOT, contractId));
  await fs.mkdir(contractDir, { recursive: true });
  const createdPaths: string[] = [];
  const records: ContractAttachment[] = [];
  const nowIso = new Date().toISOString();

  for (let i = 0; i < orderedFiles.length; i++) {
    const f = orderedFiles[i];
    const order = startOrder + i;
    const seq = String(order).padStart(2, '0');
    const id = crypto.randomUUID();
    const targetName = `${seq}_${id}${f.ext}`;
    const srcPath = assertSafeSubpath(sessionDir, path.join(sessionDir, f.stored_name));
    const destPath = assertSafeSubpath(contractDir, path.join(contractDir, targetName));
    await fs.copyFile(srcPath, destPath);
    createdPaths.push(destPath);

    let previewRelPath: string | null = null;
    if (f.preview_stored_name) {
      const srcPreview = assertSafeSubpath(sessionDir, path.join(sessionDir, f.preview_stored_name));
      const previewTargetName = `${seq}_${id}.preview.pdf`;
      const destPreview = assertSafeSubpath(contractDir, path.join(contractDir, previewTargetName));
      try {
        await fs.copyFile(srcPreview, destPreview);
        createdPaths.push(destPreview);
        previewRelPath = `${contractId}/${previewTargetName}`;
      } catch {
        previewRelPath = null;
      }
    }

    records.push({
      id,
      contract_id: contractId,
      file_name: targetName,
      original_name: f.original_name,
      mime_type: f.mime_type,
      file_size: f.file_size,
      storage_path: `${contractId}/${targetName}`,
      preview_path: previewRelPath,
      page_order: order,
      uploaded_by: userId,
      created_at: nowIso,
    });
  }

  return { records, createdPaths };
}

async function generateAutoContractNo(): Promise<string> {
  const year = new Date().getFullYear();
  const suffix = `${Date.now().toString().slice(-5)}${Math.floor(10 + Math.random() * 89)}`;
  return `LZF-${year}-${suffix}`;
}

export async function commitUploadedContract(
  user: UserProfile,
  payload: ContractUploadCommitPayload,
): Promise<{
  contract: Contract;
  attachments: ContractAttachment[];
  created_customer_id?: string | null;
  auto_won?: { customer_won?: boolean; opportunity_title?: string | null } | null;
  payment_warning?: string | null;
}> {
  assertAllowedUploadRole(user);
  const { dir: sessionDir, meta } = await readStagingMeta(user, payload.session_id);
  const orderedFiles = reorderStagingFiles(meta.files, payload.file_order);

  // --- 模式 A：仅补传签约件到既有合同 ---
  if (payload.mode === 'attach_only') {
    if (!payload.target_contract_id) {
      throw new HttpError(400, 'VALIDATION_ERROR', '请选择要关联补传的合同');
    }
    const targetId = payload.target_contract_id;
    let existingContract: Contract | null = null;
    let startOrder = 1;

    if (isSupabaseConfigured()) {
      const service = createSupabaseServiceClient();
      const [{ data: con }, { data: atts }, { data: teams }, { data: users }] = await Promise.all([
        service.from('contracts').select('*').eq('id', targetId).maybeSingle(),
        service.from('contract_attachments').select('page_order').eq('contract_id', targetId),
        service.from('sales_teams').select('*'),
        service.from('user_profiles').select('id, full_name, role, team_id, is_active'),
      ]);
      if (!con) throw new HttpError(404, 'NOT_FOUND', '目标合同不存在');
      existingContract = con as Contract;
      const scope = resolveManagedTeamScope(user, (teams ?? []) as SalesTeam[], (users ?? []) as UserProfile[]);
      if (!isCompanyAdmin(user) && user.role !== 'finance' && !scope.memberIds.has(existingContract.owner_id)) {
        throw new HttpError(403, 'FORBIDDEN', '无权为该合同补传签约原件');
      }
      const existingList = (atts ?? []) as Array<{ page_order: number }>;
      if (existingList.length + orderedFiles.length > MAX_ATTACHMENTS_PER_CONTRACT) {
        throw new HttpError(400, 'TOO_MANY_ATTACHMENTS', `单份合同最多归档 ${MAX_ATTACHMENTS_PER_CONTRACT} 个附件`);
      }
      startOrder = existingList.reduce((m, a) => Math.max(m, Number(a.page_order) || 0), 0) + 1;

      const { records, createdPaths } = await copyStagingFilesToArchive(
        sessionDir,
        orderedFiles,
        targetId,
        startOrder,
        user.id,
      );
      const { error } = await service.from('contract_attachments').insert(records);
      if (error) {
        for (const p of createdPaths) await fs.rm(p, { force: true }).catch(() => undefined);
        throw new HttpError(400, 'DB_ERROR', error.message);
      }
      await fs.rm(sessionDir, { recursive: true, force: true }).catch(() => undefined);
      return { contract: existingContract, attachments: records };
    }

    const resLocal = await withLocalDb(async (db) => {
      const con = db.contracts.find((c) => c.id === targetId);
      if (!con) throw new HttpError(404, 'NOT_FOUND', '目标合同不存在');
      const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
      if (!isCompanyAdmin(user) && user.role !== 'finance' && !scope.memberIds.has(con.owner_id)) {
        throw new HttpError(403, 'FORBIDDEN', '无权为该合同补传签约原件');
      }
      const existingList = (db.contract_attachments ?? []).filter((a) => a.contract_id === targetId);
      if (existingList.length + orderedFiles.length > MAX_ATTACHMENTS_PER_CONTRACT) {
        throw new HttpError(400, 'TOO_MANY_ATTACHMENTS', `单份合同最多归档 ${MAX_ATTACHMENTS_PER_CONTRACT} 个附件`);
      }
      startOrder = existingList.reduce((m, a) => Math.max(m, a.page_order || 0), 0) + 1;
      const { records } = await copyStagingFilesToArchive(sessionDir, orderedFiles, targetId, startOrder, user.id);
      db.contract_attachments = [...(db.contract_attachments ?? []), ...records];
      return { contract: con, attachments: records };
    }, true);
    await fs.rm(sessionDir, { recursive: true, force: true }).catch(() => undefined);
    return resLocal;
  }

  // --- 模式 B/C：新建正式合同（create）或 激活已有草稿（activate_draft） ---
  const customerAction = payload.customer_action ?? 'create_new';
  const companyName = (payload.company_name || '').trim();
  const contactName = (payload.contact_name || '').trim() || null;
  const contactPhone = normalizePhone(payload.contact_phone) || (payload.contact_phone || '').trim() || null;
  const nowIso = new Date().toISOString();

  // 角色归属校验 helper
  const resolveAndCheckOwnerId = (
    requestedOwnerId: string | null | undefined,
    teams: SalesTeam[],
    users: Array<Pick<UserProfile, 'id' | 'full_name' | 'role' | 'team_id' | 'is_active'>>,
  ): string => {
    const scope = resolveManagedTeamScope(user, teams, users as UserProfile[]);
    if (user.role === 'sales') {
      return user.id;
    }
    const candidate = requestedOwnerId?.trim() || (user.role !== 'finance' ? user.id : '');
    if (!candidate) {
      throw new HttpError(400, 'VALIDATION_ERROR', '请选择合同归属销售');
    }
    const targetUser = users.find((u) => u.id === candidate && u.is_active);
    if (!targetUser) {
      throw new HttpError(400, 'INVALID_OWNER', '所选归属销售不存在或已停用');
    }
    if (user.role === 'sales_manager' && !scope.memberIds.has(candidate)) {
      throw new HttpError(403, 'TEAM_FORBIDDEN', '销售主管仅可将合同归属给自己或本团队成员');
    }
    return candidate;
  };

  let createdContract: Contract;
  let createdAttachments: ContractAttachment[] = [];
  let createdCustomerId: string | null = null;

  // 阶段 1：客户 + 合同 + 附件归档（带补偿回滚，失败保留 staging 供重试）
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const [{ data: teamsData }, { data: usersData }, { data: poolsData }, { data: skusData }] = await Promise.all([
      service.from('sales_teams').select('*'),
      service.from('user_profiles').select('id, full_name, role, team_id, is_active'),
      service.from('customer_pools').select('*'),
      service.from('products').select('*').eq('is_active', true),
    ]);
    const teams = (teamsData ?? []) as SalesTeam[];
    const users = (usersData ?? []) as Array<Pick<UserProfile, 'id' | 'full_name' | 'role' | 'team_id' | 'is_active'>>;
    const pools = (poolsData ?? []) as CustomerPool[];
    const skuMap = new Map(((skusData ?? []) as ProductSku[]).map((p) => [p.sku_code, p]));
    const scope = resolveManagedTeamScope(user, teams, users as UserProfile[]);
    const seeAll = isCompanyAdmin(user) || user.role === 'finance';

    const { items: normalizedItems, maxYears } = buildNormalizedContractItems(skuMap, payload.items ?? []);
    const computedSum = round2(normalizedItems.reduce((s, it) => s + it.amount, 0));
    const totalAmount =
      typeof payload.total_amount === 'number' && Number.isFinite(payload.total_amount) && payload.total_amount >= 0
        ? round2(payload.total_amount)
        : computedSum;

    // 校验草稿（若为 activate_draft）
    let draftSnapshot: Contract | null = null;
    if (payload.mode === 'activate_draft') {
      if (!payload.target_contract_id) {
        throw new HttpError(400, 'VALIDATION_ERROR', '缺少要激活的草稿合同 ID');
      }
      const { data: dRow } = await service.from('contracts').select('*').eq('id', payload.target_contract_id).maybeSingle();
      if (!dRow) throw new HttpError(404, 'NOT_FOUND', '草稿合同不存在');
      if (dRow.status !== 'draft') throw new HttpError(400, 'INVALID_STATUS', '目标合同不是草稿状态，请改用「仅补传附件」或「新建合同」');
      if (!seeAll && !scope.memberIds.has(dRow.owner_id)) {
        throw new HttpError(403, 'FORBIDDEN', '无权操作该草稿合同');
      }
      draftSnapshot = dRow as Contract;
    }

    // 确定合同编号并全局查重
    let contractNo = (payload.contract_no || '').trim();
    if (!contractNo) {
      contractNo = draftSnapshot ? draftSnapshot.contract_no : await generateAutoContractNo();
    }
    const { data: dupNo } = await service
      .from('contracts')
      .select('id')
      .ilike('contract_no', contractNo)
      .maybeSingle();
    if (dupNo && (!draftSnapshot || dupNo.id !== draftSnapshot.id)) {
      throw new HttpError(409, 'DUPLICATE_CONTRACT_NO', `合同编号「${contractNo}」已被占用，请更换编号后重试`);
    }

    let targetOwnerId = resolveAndCheckOwnerId(payload.owner_id, teams, users);
    let targetCustomer: Customer;
    let prevCustomerSnapshot: Partial<Customer> | null = null;

    if (customerAction === 'bind_existing') {
      if (!payload.customer_id) throw new HttpError(400, 'VALIDATION_ERROR', '请选择要关联的既有客户');
      const { data: custRow } = await service.from('customers').select('*').eq('id', payload.customer_id).is('deleted_at', null).maybeSingle();
      if (!custRow) throw new HttpError(404, 'NOT_FOUND', '所选客户不存在');
      targetCustomer = custRow as Customer;
      if (targetCustomer.pool_status === 'in_pool' || !targetCustomer.owner_id) {
        throw new HttpError(400, 'CUSTOMER_IN_POOL', '该客户仍在公海池，请切换到「自动认领并保护」模式提交');
      }
      if (!seeAll && !scope.memberIds.has(targetCustomer.owner_id)) {
        throw new HttpError(403, 'FORBIDDEN', '该客户归属其他销售团队，无权直接录单');
      }

      // 拍板规则 1：既有客户默认跟随客户负责人；仅管理层显式勾选时允许改派
      const canReassign =
        isCompanyAdmin(user) || (user.role === 'sales_manager' && scope.memberIds.has(targetOwnerId));
      if (targetCustomer.owner_id !== targetOwnerId) {
        if (payload.reassign_customer_owner && canReassign) {
          prevCustomerSnapshot = { owner_id: targetCustomer.owner_id };
          const oldOwner = targetCustomer.owner_id;
          await service.from('customers').update({ owner_id: targetOwnerId }).eq('id', targetCustomer.id);
          await service.from('customer_pool_logs').insert({
            customer_id: targetCustomer.id,
            pool_id: targetCustomer.pool_id,
            action: 'admin_assign',
            operator_id: user.id,
            from_owner_id: oldOwner,
            to_owner_id: targetOwnerId,
            reason: `上传签约合同 ${contractNo} 时同步改派客户负责人`,
          });
          targetCustomer.owner_id = targetOwnerId;
        } else {
          targetOwnerId = targetCustomer.owner_id;
        }
      }
    } else if (customerAction === 'claim_pool') {
      if (!payload.customer_id) throw new HttpError(400, 'VALIDATION_ERROR', '缺少公海客户 ID');
      const { data: custRow } = await service.from('customers').select('*').eq('id', payload.customer_id).is('deleted_at', null).maybeSingle();
      if (!custRow) throw new HttpError(404, 'NOT_FOUND', '公海客户不存在');
      const pool = pools.find((p) => p.id === custRow.pool_id);
      if (!seeAll && (!pool || !canViewPool(user, pool, teams))) {
        throw new HttpError(403, 'POOL_FORBIDDEN', '无权认领其他团队专属客户池内的客户');
      }
      if (custRow.pool_status !== 'in_pool') {
        throw new HttpError(409, 'ALREADY_CLAIMED', '该客户已被他人认领，请刷新后核对');
      }
      prevCustomerSnapshot = {
        pool_status: custRow.pool_status,
        owner_id: custRow.owner_id,
        stage: custRow.stage,
        reclaim_exempt: custRow.reclaim_exempt,
        reclaim_exempt_reason: custRow.reclaim_exempt_reason,
      };
      const nextStage = custRow.stage === 'won' ? 'won' : 'negotiation';
      const { data: updated, error: claimErr } = await service
        .from('customers')
        .update({
          pool_status: 'protected',
          owner_id: targetOwnerId,
          claimed_at: custRow.claimed_at || nowIso,
          stage: nextStage,
          reclaim_exempt: true,
          reclaim_exempt_reason: `已签约合同 ${contractNo}（上传录单），自动认领并重点保护`,
          reclaim_warned_at: null,
        })
        .eq('id', custRow.id)
        .select('*')
        .single();
      if (claimErr) throw new HttpError(400, 'DB_ERROR', claimErr.message);
      targetCustomer = updated as Customer;
      await service.from('customer_pool_logs').insert({
        customer_id: targetCustomer.id,
        pool_id: targetCustomer.pool_id,
        action: 'protect',
        operator_id: user.id,
        from_owner_id: null,
        to_owner_id: targetOwnerId,
        reason: `上传签约合同 ${contractNo} 自动认领公海客户并重点保护`,
      });
    } else {
      // create_new
      if (!companyName) throw new HttpError(400, 'VALIDATION_ERROR', '请填写甲方公司全称');
      const normName = normalizeCompanyName(companyName);
      const { data: dupCust } = await service
        .from('customers')
        .select('id, company_name, owner_id, pool_status')
        .eq('normalized_company_name', normName)
        .is('deleted_at', null)
        .maybeSingle();
      if (dupCust) {
        throw new HttpError(
          409,
          'DUPLICATE_CUSTOMER',
          `系统中已存在同名企业「${dupCust.company_name}」，请返回重新选择关联或联系主管调拨`,
        );
      }
      const targetPool = pickDefaultPoolForNewCustomer(targetOwnerId, users, pools, teams);
      const { data: insertedCust, error: insCustErr } = await service
        .from('customers')
        .insert({
          pool_id: targetPool.id,
          pool_status: 'protected',
          owner_id: targetOwnerId,
          claimed_at: nowIso,
          reclaim_exempt: true,
          reclaim_exempt_reason: `已签约合同 ${contractNo}（上传录单），自动建档并重点保护`,
          company_name: companyName,
          intended_products: [],
          stage: 'negotiation',
          lead_source: '合同上传录单',
          created_by: user.id,
        })
        .select('*')
        .single();
      if (insCustErr) throw new HttpError(400, 'DB_ERROR', insCustErr.message);
      targetCustomer = insertedCust as Customer;
      createdCustomerId = targetCustomer.id;

      if (contactName || contactPhone) {
        await service.from('customer_contacts').insert({
          customer_id: targetCustomer.id,
          name: contactName || '签约对接人',
          role_title: '签约联系人',
          phone: contactPhone,
          is_primary: true,
        });
      }
      await service.from('customer_pool_logs').insert([
        {
          customer_id: targetCustomer.id,
          pool_id: targetCustomer.pool_id,
          action: 'manual_add',
          operator_id: user.id,
          from_owner_id: null,
          to_owner_id: targetOwnerId,
          reason: `上传签约合同 ${contractNo} 自动新建客户`,
        },
        {
          customer_id: targetCustomer.id,
          pool_id: targetCustomer.pool_id,
          action: 'protect',
          operator_id: user.id,
          from_owner_id: targetOwnerId,
          to_owner_id: targetOwnerId,
          reason: `签署合同 ${contractNo}（待回款）自动保护免回收`,
        },
      ]);
    }

    // 既有客户 / 公海客户缺项联系人自动补齐
    if (customerAction !== 'create_new' && payload.fill_missing_contact && (contactName || contactPhone)) {
      const { data: ctRows } = await service.from('customer_contacts').select('*').eq('customer_id', targetCustomer.id);
      const list = (ctRows ?? []) as CustomerContact[];
      const primary = list.find((ct) => ct.is_primary) ?? list[0];
      if (!primary) {
        await service.from('customer_contacts').insert({
          customer_id: targetCustomer.id,
          name: contactName || '签约对接人',
          role_title: '签约联系人',
          phone: contactPhone,
          is_primary: true,
        });
      } else {
        const patch: Record<string, unknown> = {};
        if (!primary.name && contactName) patch.name = contactName;
        if (!primary.phone && contactPhone) patch.phone = contactPhone;
        if (Object.keys(patch).length > 0) {
          await service.from('customer_contacts').update(patch).eq('id', primary.id);
        }
      }
    }

    // 创建或激活正式合同
    const signedDate = payload.signed_date || nowIso.slice(0, 10);
    const startDate = payload.start_date || signedDate;
    const endDate =
      payload.end_date ||
      new Date(new Date(startDate).getTime() + Math.round(maxYears * 365) * 86_400_000).toISOString().slice(0, 10);
    const title =
      (payload.title || '').trim() ||
      buildDefaultContractTitle(
        targetCustomer.company_name,
        normalizedItems.map((it) => it.sku_code),
        { isAddon: normalizedItems.some((it) => it.is_addon) },
      );

    let archiveCreatedPaths: string[] = [];
    try {
      if (draftSnapshot) {
        const { data: updatedCon, error: updErr } = await service
          .from('contracts')
          .update({
            contract_no: contractNo,
            customer_id: targetCustomer.id,
            owner_id: targetOwnerId,
            title,
            items: normalizedItems,
            total_amount: totalAmount,
            status: 'active',
            signed_date: signedDate,
            start_date: startDate,
            end_date: endDate,
            special_terms: payload.special_terms?.trim() || null,
          })
          .eq('id', draftSnapshot.id)
          .select('*')
          .single();
        if (updErr) throw new HttpError(400, 'DB_ERROR', updErr.message);
        createdContract = updatedCon as Contract;
      } else {
        const { data: insCon, error: insConErr } = await service
          .from('contracts')
          .insert({
            contract_no: contractNo,
            customer_id: targetCustomer.id,
            opportunity_id: null,
            owner_id: targetOwnerId,
            title,
            items: normalizedItems,
            total_amount: totalAmount,
            status: 'active',
            signed_date: signedDate,
            start_date: startDate,
            end_date: endDate,
            special_terms: payload.special_terms?.trim() || null,
          })
          .select('*')
          .single();
        if (insConErr) throw new HttpError(400, 'DB_ERROR', insConErr.message);
        createdContract = insCon as Contract;
      }

      // 确保 bind_existing 的客户也处于保护与报价谈判阶段
      if (customerAction === 'bind_existing') {
        const custPatch: Record<string, unknown> = {};
        if (targetCustomer.stage !== 'won') custPatch.stage = 'negotiation';
        if (targetCustomer.pool_status === 'claimed') {
          custPatch.pool_status = 'protected';
          custPatch.reclaim_exempt = true;
          custPatch.reclaim_exempt_reason = `已签约合同 ${contractNo}（待回款），自动保护免回收`;
          custPatch.reclaim_warned_at = null;
        }
        if (Object.keys(custPatch).length > 0) {
          await service.from('customers').update(custPatch).eq('id', targetCustomer.id);
        }
        if (targetCustomer.pool_status === 'claimed') {
          await service.from('customer_pool_logs').insert({
            customer_id: targetCustomer.id,
            pool_id: targetCustomer.pool_id,
            action: 'protect',
            operator_id: user.id,
            from_owner_id: targetCustomer.owner_id,
            to_owner_id: targetCustomer.owner_id,
            reason: `上传签约合同 ${contractNo}（待回款）自动保护免回收`,
          });
        }
      }
      if (createdContract.opportunity_id) {
        const { data: oppRow } = await service.from('opportunities').select('id, stage').eq('id', createdContract.opportunity_id).maybeSingle();
        if (oppRow && oppRow.stage !== 'won' && oppRow.stage !== 'lost') {
          await service.from('opportunities').update({ stage: 'negotiation', probability: OPP_STAGE_PROBABILITY.negotiation }).eq('id', oppRow.id);
        }
      }

      // 归档附件
      const { data: existingAtts } = await service.from('contract_attachments').select('page_order').eq('contract_id', createdContract.id);
      const startOrder = ((existingAtts ?? []) as Array<{ page_order: number }>).reduce(
        (m, a) => Math.max(m, Number(a.page_order) || 0),
        0,
      ) + 1;
      const copied = await copyStagingFilesToArchive(
        sessionDir,
        orderedFiles,
        createdContract.id,
        startOrder,
        user.id,
      );
      archiveCreatedPaths = copied.createdPaths;
      const { error: attErr } = await service.from('contract_attachments').insert(copied.records);
      if (attErr) throw new HttpError(400, 'DB_ERROR', attErr.message);
      createdAttachments = copied.records;
    } catch (err) {
      // 补偿回滚（保留 staging 文件供用户重试）
      for (const p of archiveCreatedPaths) {
        await fs.rm(p, { force: true }).catch(() => undefined);
      }
      try {
        if (draftSnapshot) {
          await service
            .from('contracts')
            .update({
              contract_no: draftSnapshot.contract_no,
              customer_id: draftSnapshot.customer_id,
              owner_id: draftSnapshot.owner_id,
              title: draftSnapshot.title,
              items: draftSnapshot.items,
              total_amount: draftSnapshot.total_amount,
              status: 'draft',
              signed_date: draftSnapshot.signed_date,
              start_date: draftSnapshot.start_date,
              end_date: draftSnapshot.end_date,
              special_terms: draftSnapshot.special_terms ?? null,
            })
            .eq('id', draftSnapshot.id);
        } else if (createdContract!) {
          await service.from('contracts').delete().eq('id', createdContract.id);
        }
        if (createdCustomerId) {
          await service.from('customer_contacts').delete().eq('customer_id', createdCustomerId);
          await service.from('customer_pool_logs').delete().eq('customer_id', createdCustomerId);
          await service.from('customers').delete().eq('id', createdCustomerId);
        } else if (prevCustomerSnapshot) {
          await service.from('customers').update(prevCustomerSnapshot).eq('id', targetCustomer.id);
        }
      } catch {
        // ignore rollback cleanup errors
      }
      throw err;
    }

    await fs.rm(sessionDir, { recursive: true, force: true }).catch(() => undefined);
  } else {
    // --- Local JSON 模式 ---
    const localResult = await withLocalDb(async (db) => {
      const teams = db.sales_teams ?? [];
      const users = db.user_profiles;
      const pools = db.customer_pools;
      const skuMap = new Map(db.products.map((p) => [p.sku_code, p]));
      const scope = resolveManagedTeamScope(user, teams, users);
      const seeAll = isCompanyAdmin(user) || user.role === 'finance';

      const { items: normalizedItems, maxYears } = buildNormalizedContractItems(skuMap, payload.items ?? []);
      const computedSum = round2(normalizedItems.reduce((s, it) => s + it.amount, 0));
      const totalAmount =
        typeof payload.total_amount === 'number' && Number.isFinite(payload.total_amount) && payload.total_amount >= 0
          ? round2(payload.total_amount)
          : computedSum;

      let draftRef: Contract | null = null;
      if (payload.mode === 'activate_draft') {
        if (!payload.target_contract_id) throw new HttpError(400, 'VALIDATION_ERROR', '缺少草稿合同 ID');
        const found = db.contracts.find((c) => c.id === payload.target_contract_id);
        if (!found) throw new HttpError(404, 'NOT_FOUND', '草稿合同不存在');
        if (found.status !== 'draft') throw new HttpError(400, 'INVALID_STATUS', '目标合同不是草稿状态');
        if (!seeAll && !scope.memberIds.has(found.owner_id)) throw new HttpError(403, 'FORBIDDEN', '无权操作该草稿');
        draftRef = found;
      }

      let contractNo = (payload.contract_no || '').trim();
      if (!contractNo) {
        contractNo = draftRef ? draftRef.contract_no : await generateAutoContractNo();
      }
      const dupNo = db.contracts.find((c) => c.contract_no.toLowerCase() === contractNo.toLowerCase());
      if (dupNo && (!draftRef || dupNo.id !== draftRef.id)) {
        throw new HttpError(409, 'DUPLICATE_CONTRACT_NO', `合同编号「${contractNo}」已被占用，请更换编号`);
      }

      let targetOwnerId = resolveAndCheckOwnerId(payload.owner_id, teams, users);
      let targetCustomer: Customer;

      if (customerAction === 'bind_existing') {
        const found = db.customers.find((c) => c.id === payload.customer_id && !c.deleted_at);
        if (!found) throw new HttpError(404, 'NOT_FOUND', '所选客户不存在');
        if (found.pool_status === 'in_pool' || !found.owner_id) {
          throw new HttpError(400, 'CUSTOMER_IN_POOL', '该客户仍在公海池，请切换到「自动认领并保护」');
        }
        if (!seeAll && !scope.memberIds.has(found.owner_id)) {
          throw new HttpError(403, 'FORBIDDEN', '该客户归属其他销售团队，无权直接录单');
        }
        targetCustomer = found;
        const canReassign = isCompanyAdmin(user) || (user.role === 'sales_manager' && scope.memberIds.has(targetOwnerId));
        if (targetCustomer.owner_id !== targetOwnerId) {
          if (payload.reassign_customer_owner && canReassign) {
            const oldOwner = targetCustomer.owner_id;
            targetCustomer.owner_id = targetOwnerId;
            db.customer_pool_logs.push({
              id: crypto.randomUUID(),
              customer_id: targetCustomer.id,
              pool_id: targetCustomer.pool_id,
              action: 'admin_assign',
              operator_id: user.id,
              from_owner_id: oldOwner,
              to_owner_id: targetOwnerId,
              reason: `上传签约合同 ${contractNo} 时同步改派客户负责人`,
              cooldown_until: null,
              metadata: {},
              created_at: nowIso,
            });
          } else {
            targetOwnerId = targetCustomer.owner_id!;
          }
        }
      } else if (customerAction === 'claim_pool') {
        const found = db.customers.find((c) => c.id === payload.customer_id && !c.deleted_at);
        if (!found) throw new HttpError(404, 'NOT_FOUND', '公海客户不存在');
        const pool = pools.find((p) => p.id === found.pool_id);
        if (!seeAll && (!pool || !canViewPool(user, pool, teams))) {
          throw new HttpError(403, 'POOL_FORBIDDEN', '无权认领其他团队专属客户池内的客户');
        }
        if (found.pool_status !== 'in_pool') throw new HttpError(409, 'ALREADY_CLAIMED', '该客户已被他人认领');
        found.pool_status = 'protected';
        found.owner_id = targetOwnerId;
        found.claimed_at = found.claimed_at || nowIso;
        found.stage = found.stage === 'won' ? 'won' : 'negotiation';
        found.reclaim_exempt = true;
        found.reclaim_exempt_reason = `已签约合同 ${contractNo}（上传录单），自动认领并重点保护`;
        found.reclaim_warned_at = null;
        found.updated_at = nowIso;
        targetCustomer = found;
        db.customer_pool_logs.push({
          id: crypto.randomUUID(),
          customer_id: found.id,
          pool_id: found.pool_id,
          action: 'protect',
          operator_id: user.id,
          from_owner_id: null,
          to_owner_id: targetOwnerId,
          reason: `上传签约合同 ${contractNo} 自动认领公海客户并重点保护`,
          cooldown_until: null,
          metadata: {},
          created_at: nowIso,
        });
      } else {
        if (!companyName) throw new HttpError(400, 'VALIDATION_ERROR', '请填写甲方公司全称');
        const normName = normalizeCompanyName(companyName);
        const dupCust = db.customers.find((c) => !c.deleted_at && (c.normalized_company_name || normalizeCompanyName(c.company_name)) === normName);
        if (dupCust) throw new HttpError(409, 'DUPLICATE_CUSTOMER', `系统中已存在同名企业「${dupCust.company_name}」`);
        const targetPool = pickDefaultPoolForNewCustomer(targetOwnerId, users, pools, teams);
        const newCust: Customer = {
          id: crypto.randomUUID(),
          tenant_id: crypto.randomUUID(),
          pool_id: targetPool.id,
          pool_status: 'protected',
          owner_id: targetOwnerId,
          claimed_at: nowIso,
          first_follow_at: null,
          last_follow_at: null,
          reclaim_exempt: true,
          reclaim_exempt_reason: `已签约合同 ${contractNo}（上传录单），自动建档并重点保护`,
          reclaim_warned_at: null,
          reclaim_count: 0,
          credit_code: null,
          company_name: companyName,
          normalized_company_name: normName,
          entity_type: null,
          taxpayer_type: null,
          intended_products: [],
          tier: null,
          stage: 'negotiation',
          ai_tags: [],
          custom_tags: [],
          ai_reason: null,
          province: null,
          city: null,
          district: null,
          lead_source: '合同上传录单',
          import_batch_id: null,
          created_by: user.id,
          created_at: nowIso,
          updated_at: nowIso,
          deleted_at: null,
        };
        db.customers.push(newCust);
        targetCustomer = newCust;
        createdCustomerId = newCust.id;
        if (contactName || contactPhone) {
          db.customer_contacts.push({
            id: crypto.randomUUID(),
            customer_id: newCust.id,
            name: contactName || '签约对接人',
            role_title: '签约联系人',
            phone: contactPhone,
            wechat_id: null,
            is_primary: true,
            created_at: nowIso,
            updated_at: nowIso,
          });
        }
      }

      if (customerAction !== 'create_new' && payload.fill_missing_contact && (contactName || contactPhone)) {
        const list = db.customer_contacts.filter((ct) => ct.customer_id === targetCustomer.id);
        const primary = list.find((ct) => ct.is_primary) ?? list[0];
        if (!primary) {
          db.customer_contacts.push({
            id: crypto.randomUUID(),
            customer_id: targetCustomer.id,
            name: contactName || '签约对接人',
            role_title: '签约联系人',
            phone: contactPhone,
            wechat_id: null,
            is_primary: true,
            created_at: nowIso,
            updated_at: nowIso,
          });
        } else {
          if (!primary.name && contactName) primary.name = contactName;
          if (!primary.phone && contactPhone) primary.phone = contactPhone;
          primary.updated_at = nowIso;
        }
      }

      const signedDate = payload.signed_date || nowIso.slice(0, 10);
      const startDate = payload.start_date || signedDate;
      const endDate =
        payload.end_date ||
        new Date(new Date(startDate).getTime() + Math.round(maxYears * 365) * 86_400_000).toISOString().slice(0, 10);
      const title =
        (payload.title || '').trim() ||
        buildDefaultContractTitle(
          targetCustomer.company_name,
          normalizedItems.map((it) => it.sku_code),
          { isAddon: normalizedItems.some((it) => it.is_addon) },
        );

      let con: Contract;
      if (draftRef) {
        draftRef.contract_no = contractNo;
        draftRef.customer_id = targetCustomer.id;
        draftRef.owner_id = targetOwnerId;
        draftRef.title = title;
        draftRef.items = normalizedItems;
        draftRef.total_amount = totalAmount;
        draftRef.status = 'active';
        draftRef.signed_date = signedDate;
        draftRef.start_date = startDate;
        draftRef.end_date = endDate;
        draftRef.special_terms = payload.special_terms?.trim() || null;
        draftRef.updated_at = nowIso;
        con = draftRef;
      } else {
        con = {
          id: crypto.randomUUID(),
          contract_no: contractNo,
          customer_id: targetCustomer.id,
          opportunity_id: null,
          owner_id: targetOwnerId,
          title,
          items: normalizedItems,
          total_amount: totalAmount,
          paid_amount: 0,
          invoiced_amount: 0,
          invoice_no: null,
          status: 'active',
          signed_date: signedDate,
          start_date: startDate,
          end_date: endDate,
          special_terms: payload.special_terms?.trim() || null,
          created_at: nowIso,
          updated_at: nowIso,
        };
        db.contracts.push(con);
      }

      if (targetCustomer.stage !== 'won') targetCustomer.stage = 'negotiation';
      if (targetCustomer.pool_status === 'claimed') {
        targetCustomer.pool_status = 'protected';
        targetCustomer.reclaim_exempt = true;
        targetCustomer.reclaim_exempt_reason = `已签约合同 ${contractNo}（待回款），自动保护免回收`;
        targetCustomer.reclaim_warned_at = null;
      }
      targetCustomer.updated_at = nowIso;

      const existingAtts = (db.contract_attachments ?? []).filter((a) => a.contract_id === con.id);
      const startOrder = existingAtts.reduce((m, a) => Math.max(m, a.page_order || 0), 0) + 1;
      const copied = await copyStagingFilesToArchive(sessionDir, orderedFiles, con.id, startOrder, user.id);
      db.contract_attachments = [...(db.contract_attachments ?? []), ...copied.records];

      return { contract: con, attachments: copied.records, createdCustomerId };
    }, true);

    createdContract = localResult.contract;
    createdAttachments = localResult.attachments;
    createdCustomerId = localResult.createdCustomerId;
    await fs.rm(sessionDir, { recursive: true, force: true }).catch(() => undefined);
  }

  // 阶段 2（解耦容错）：可选同步登记回款或推送回款待办
  let autoWon: { customer_won?: boolean; opportunity_title?: string | null } | null = null;
  let paymentWarning: string | null = null;
  const optPay = payload.optional_payment;

  if (optPay?.enabled && optPay.amount > 0) {
    try {
      if (['boss', 'admin', 'sales_manager', 'finance'].includes(user.role)) {
        const payRes = await addPaymentRecord(user, createdContract.id, {
          amount: optPay.amount,
          payment_method: optPay.payment_method,
          paid_at: optPay.paid_at ? `${optPay.paid_at.slice(0, 10)}T12:00:00+08:00` : nowIso,
          remark: optPay.remark?.trim() || `上传合同 ${createdContract.contract_no} 同步登记回款`,
        });
        autoWon = payRes.auto_won ?? null;
      } else if (user.role === 'sales') {
        await requestContractPaymentConfirmation(user, createdContract.id, {
          amount: optPay.amount,
          payment_method: optPay.payment_method,
          paid_at: optPay.paid_at ? optPay.paid_at.slice(0, 10) : nowIso.slice(0, 10),
          assignee_id: optPay.assignee_id ?? null,
          remark: optPay.remark?.trim() || `上传合同 ${createdContract.contract_no} 同步推送回款确认`,
        });
      }
    } catch (err) {
      paymentWarning = err instanceof Error ? err.message : '同步回款失败，请前往合同台账手动处理';
    }
  }

  return {
    contract: { ...createdContract, attachments: createdAttachments },
    attachments: createdAttachments,
    created_customer_id: createdCustomerId,
    auto_won: autoWon,
    payment_warning: paymentWarning,
  };
}

export async function getContractAttachmentFile(
  user: UserProfile,
  contractId: string,
  attachmentId: string,
  mode: 'preview' | 'download',
): Promise<{ filePath: string; mimeType: string; fileName: string }> {
  let contract: Contract | null = null;
  let attachment: ContractAttachment | null = null;
  let allowed = false;

  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const [{ data: con }, { data: att }, { data: teams }, { data: users }] = await Promise.all([
      service.from('contracts').select('*').eq('id', contractId).maybeSingle(),
      service.from('contract_attachments').select('*').eq('id', attachmentId).eq('contract_id', contractId).maybeSingle(),
      service.from('sales_teams').select('*'),
      service.from('user_profiles').select('id, full_name, role, team_id, is_active'),
    ]);
    if (!con || !att) throw new HttpError(404, 'NOT_FOUND', '附件或合同不存在');
    contract = con as Contract;
    attachment = att as ContractAttachment;
    const scope = resolveManagedTeamScope(user, (teams ?? []) as SalesTeam[], (users ?? []) as UserProfile[]);
    allowed = isCompanyAdmin(user) || user.role === 'finance' || scope.memberIds.has(contract.owner_id);
  } else {
    const local = await withLocalDb((db) => {
      const con = db.contracts.find((c) => c.id === contractId);
      const att = (db.contract_attachments ?? []).find((a) => a.id === attachmentId && a.contract_id === contractId);
      const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
      return { con, att, scope };
    });
    if (!local.con || !local.att) throw new HttpError(404, 'NOT_FOUND', '附件或合同不存在');
    contract = local.con;
    attachment = local.att;
    allowed = isCompanyAdmin(user) || user.role === 'finance' || local.scope.memberIds.has(contract.owner_id);
  }

  if (!allowed) {
    throw new HttpError(403, 'FORBIDDEN', '无权访问该合同签约原件');
  }

  if (mode === 'preview' && attachment.preview_path) {
    const previewFull = assertSafeSubpath(ARCHIVE_ROOT, path.join(ARCHIVE_ROOT, attachment.preview_path));
    try {
      await fs.access(previewFull);
      const ext = getFileExt(attachment.original_name);
      return {
        filePath: previewFull,
        mimeType: 'application/pdf',
        fileName: `${path.basename(attachment.original_name, ext)}.pdf`,
      };
    } catch {
      // fallback to original
    }
  }

  const origFull = assertSafeSubpath(ARCHIVE_ROOT, path.join(ARCHIVE_ROOT, attachment.storage_path));
  try {
    await fs.access(origFull);
  } catch {
    throw new HttpError(404, 'FILE_MISSING', '磁盘上的合同原件文件已丢失');
  }
  return {
    filePath: origFull,
    mimeType: attachment.mime_type,
    fileName: attachment.original_name,
  };
}

export async function uploadContractAttachments(
  user: UserProfile,
  contractId: string,
  files: Array<{ name: string; mime: string; buffer: Buffer }>,
): Promise<ContractAttachment[]> {
  assertAllowedUploadRole(user);
  if (files.length === 0) throw new HttpError(400, 'VALIDATION_ERROR', '请选择要上传的文件');

  const prepared = files.map((f) => {
    const cleanName = sanitizeOriginalFileName(f.name);
    const ext = getFileExt(cleanName);
    const allowed = new Set(['.docx', '.doc', '.pdf', '.jpg', '.jpeg', '.png', '.webp']);
    if (!allowed.has(ext)) throw new HttpError(400, 'INVALID_FILE_TYPE', `不支持的文件格式：${cleanName}`);
    if (f.buffer.length > MAX_PDF_BYTES) throw new HttpError(400, 'FILE_TOO_LARGE', `单文件不能超过 20 MB：${cleanName}`);
    if (!validateUploadFileMagic(f.buffer, ext)) throw new HttpError(400, 'INVALID_FILE_CONTENT', `文件内容与扩展名不符：${cleanName}`);
    return { cleanName, ext, mime: detectMimeByExt(ext, f.mime), buffer: f.buffer };
  });

  const writeFilesToContractDir = async (startOrder: number): Promise<{ records: ContractAttachment[]; createdPaths: string[] }> => {
    const contractDir = assertSafeSubpath(ARCHIVE_ROOT, path.join(ARCHIVE_ROOT, contractId));
    await fs.mkdir(contractDir, { recursive: true });
    const records: ContractAttachment[] = [];
    const createdPaths: string[] = [];
    const nowIso = new Date().toISOString();

    for (let i = 0; i < prepared.length; i++) {
      const p = prepared[i];
      const id = crypto.randomUUID();
      const order = startOrder + i;
      const seq = String(order).padStart(2, '0');
      const storedName = `${seq}_${id}${p.ext}`;
      const fullPath = assertSafeSubpath(contractDir, path.join(contractDir, storedName));
      await fs.writeFile(fullPath, p.buffer);
      createdPaths.push(fullPath);

      let previewRelPath: string | null = null;
      if (p.ext === '.docx' || p.ext === '.doc') {
        const pdfOut = await convertOfficeFileWithSoffice(fullPath, contractDir, 'pdf');
        if (pdfOut) {
          const previewName = `${seq}_${id}.preview.pdf`;
          const targetPreview = assertSafeSubpath(contractDir, path.join(contractDir, previewName));
          if (pdfOut !== targetPreview) await fs.rename(pdfOut, targetPreview);
          createdPaths.push(targetPreview);
          previewRelPath = `${contractId}/${previewName}`;
        }
      }

      records.push({
        id,
        contract_id: contractId,
        file_name: storedName,
        original_name: p.cleanName,
        mime_type: p.mime,
        file_size: p.buffer.length,
        storage_path: `${contractId}/${storedName}`,
        preview_path: previewRelPath,
        page_order: order,
        uploaded_by: user.id,
        uploaded_by_name: user.full_name,
        created_at: nowIso,
      });
    }
    return { records, createdPaths };
  };

  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const [{ data: con }, { data: atts }, { data: teams }, { data: users }] = await Promise.all([
      service.from('contracts').select('*').eq('id', contractId).maybeSingle(),
      service.from('contract_attachments').select('page_order').eq('contract_id', contractId),
      service.from('sales_teams').select('*'),
      service.from('user_profiles').select('id, full_name, role, team_id, is_active'),
    ]);
    if (!con) throw new HttpError(404, 'NOT_FOUND', '合同不存在');
    const scope = resolveManagedTeamScope(user, (teams ?? []) as SalesTeam[], (users ?? []) as UserProfile[]);
    if (!isCompanyAdmin(user) && user.role !== 'finance' && !scope.memberIds.has((con as Contract).owner_id)) {
      throw new HttpError(403, 'FORBIDDEN', '无权为该合同补传附件');
    }
    const existingList = (atts ?? []) as Array<{ page_order: number }>;
    if (existingList.length + prepared.length > MAX_ATTACHMENTS_PER_CONTRACT) {
      throw new HttpError(400, 'TOO_MANY_ATTACHMENTS', `单份合同最多归档 ${MAX_ATTACHMENTS_PER_CONTRACT} 个附件`);
    }
    const startOrder = existingList.reduce((m, a) => Math.max(m, Number(a.page_order) || 0), 0) + 1;
    const { records, createdPaths } = await writeFilesToContractDir(startOrder);
    const dbRows = records.map(({ uploaded_by_name: _unused, ...rest }) => rest);
    const { error } = await service.from('contract_attachments').insert(dbRows);
    if (error) {
      for (const fp of createdPaths) await fs.rm(fp, { force: true }).catch(() => undefined);
      throw new HttpError(400, 'DB_ERROR', error.message);
    }
    return records;
  }

  return withLocalDb(async (db) => {
    const con = db.contracts.find((c) => c.id === contractId);
    if (!con) throw new HttpError(404, 'NOT_FOUND', '合同不存在');
    const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
    if (!isCompanyAdmin(user) && user.role !== 'finance' && !scope.memberIds.has(con.owner_id)) {
      throw new HttpError(403, 'FORBIDDEN', '无权为该合同补传附件');
    }
    const existingList = (db.contract_attachments ?? []).filter((a) => a.contract_id === contractId);
    if (existingList.length + prepared.length > MAX_ATTACHMENTS_PER_CONTRACT) {
      throw new HttpError(400, 'TOO_MANY_ATTACHMENTS', `单份合同最多归档 ${MAX_ATTACHMENTS_PER_CONTRACT} 个附件`);
    }
    const startOrder = existingList.reduce((m, a) => Math.max(m, a.page_order || 0), 0) + 1;
    const { records } = await writeFilesToContractDir(startOrder);
    db.contract_attachments = [...(db.contract_attachments ?? []), ...records];
    return records;
  }, true);
}

export async function deleteContractAttachment(
  user: UserProfile,
  contractId: string,
  attachmentId: string,
): Promise<{ ok: true }> {
  const assertCanDelete = (contract: Contract, scope: ReturnType<typeof resolveManagedTeamScope>) => {
    if (isCompanyAdmin(user) || user.role === 'finance') return;
    if (user.role === 'sales_manager') {
      if (scope.memberIds.has(contract.owner_id)) return;
      throw new HttpError(403, 'TEAM_FORBIDDEN', '无权删除其他销售团队合同的附件');
    }
    if (user.role === 'sales' && contract.owner_id === user.id && contract.status === 'draft') return;
    throw new HttpError(403, 'FORBIDDEN', '已生效或已完成的合同签约原件仅限老板、管理员、本组主管或财务删除');
  };

  let target: ContractAttachment | null = null;
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const [{ data: con }, { data: att }, { data: teams }, { data: users }] = await Promise.all([
      service.from('contracts').select('*').eq('id', contractId).maybeSingle(),
      service.from('contract_attachments').select('*').eq('id', attachmentId).eq('contract_id', contractId).maybeSingle(),
      service.from('sales_teams').select('*'),
      service.from('user_profiles').select('id, full_name, role, team_id, is_active'),
    ]);
    if (!con || !att) throw new HttpError(404, 'NOT_FOUND', '附件或合同不存在');
    const scope = resolveManagedTeamScope(user, (teams ?? []) as SalesTeam[], (users ?? []) as UserProfile[]);
    assertCanDelete(con as Contract, scope);
    target = att as ContractAttachment;
    const { error } = await service.from('contract_attachments').delete().eq('id', attachmentId);
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
  } else {
    target = await withLocalDb((db) => {
      const con = db.contracts.find((c) => c.id === contractId);
      const list = db.contract_attachments ?? [];
      const idx = list.findIndex((a) => a.id === attachmentId && a.contract_id === contractId);
      if (!con || idx === -1) throw new HttpError(404, 'NOT_FOUND', '附件或合同不存在');
      const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
      assertCanDelete(con, scope);
      const [removed] = list.splice(idx, 1);
      db.contract_attachments = list;
      return removed;
    }, true);
  }

  if (target) {
    const fullPath = assertSafeSubpath(ARCHIVE_ROOT, path.join(ARCHIVE_ROOT, target.storage_path));
    await fs.rm(fullPath, { force: true }).catch(() => undefined);
    if (target.preview_path) {
      const previewFull = assertSafeSubpath(ARCHIVE_ROOT, path.join(ARCHIVE_ROOT, target.preview_path));
      await fs.rm(previewFull, { force: true }).catch(() => undefined);
    }
  }
  return { ok: true };
}
