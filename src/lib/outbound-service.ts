import crypto from 'node:crypto';
import { HttpError } from './auth';
import { callAiJson } from './ai-provider';
import { buildSimulatedCallEvent, type MockOutcomePreset } from './outbound-adapters/mock-simulator';
import {
  getOutboundAdapter,
  maskOutboundSecret,
  type StandardCallCallbackEvent,
} from './outbound-provider';
import { withLocalDb } from './local-db';
import { maskPhone, normalizePhone } from './mask';
import { isTopAdmin } from './roles';
import { createSupabaseServiceClient, isSupabaseConfigured } from './supabase/server';
import { canViewPool, resolveManagedTeamScope } from './team-scope';
import type {
  CallAiSummary,
  CallDisposition,
  CallDncRecord,
  CallRecord,
  CallTranscriptTurn,
  Customer,
  CustomerContact,
  CustomerPool,
  CustomerTier,
  HighIntentLeadItem,
  OutboundCampaign,
  OutboundCampaignTarget,
  OutboundConfigView,
  OutboundHighIntentAction,
  OutboundOverviewStats,
  OutboundProviderType,
  OutboundScript,
  OutboundScriptNode,
  OutboundScriptTierRules,
  OutboundSeatBinding,
  OutboundTimeWindow,
  SalesTeam,
  StoredOutboundConfig,
  UserProfile,
} from './types';
import { CALL_DISPOSITION_LABELS, OUTBOUND_PROVIDER_LABELS } from './types';

const DEFAULT_TIME_WINDOWS: OutboundTimeWindow[] = [
  { start: '09:00', end: '12:00' },
  { start: '14:00', end: '19:30' },
];

const DEFAULT_OUTBOUND_CONFIG: StoredOutboundConfig = {
  provider_type: 'unconfigured',
  enabled: false,
  api_base_url: null,
  app_id: null,
  api_key: null,
  api_secret: null,
  webhook_secret: null,
  default_caller_number: null,
  allowed_time_windows: DEFAULT_TIME_WINDOWS,
  cooldown_days: 7,
  max_concurrency: 5,
  extra_config: {},
};

function hashPhone(phone: string): string {
  return crypto.createHash('sha256').update(phone).digest('hex').slice(0, 32);
}

function safeMaskPhone(phone: string | null | undefined): string {
  if (!phone) return '--';
  return maskPhone(phone) ?? phone;
}

function assertAdminRole(user: UserProfile) {
  if (!isTopAdmin(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '仅老板或系统管理员可管理全局外呼接口配置');
  }
}

function assertCampaignManagerRole(user: UserProfile) {
  if (!['boss', 'admin', 'sales_manager'].includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '仅老板、系统管理员或销售主管可创建/控制公海 AI 批量外呼任务');
  }
}

function assertOutboundViewRole(user: UserProfile) {
  if (!['boss', 'admin', 'sales_manager', 'sales'].includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '当前角色无权访问智能外呼中心');
  }
}

function isWithinTimeWindows(windows: OutboundTimeWindow[]): boolean {
  if (!windows || windows.length === 0) return true;
  const now = new Date();
  // 按中国标准时间 UTC+8 校验合规外呼时间窗
  const bjHour = (now.getUTCHours() + 8) % 24;
  const bjMin = now.getUTCMinutes();
  const cur = bjHour * 60 + bjMin;
  return windows.some((w) => {
    const [sh, sm] = (w.start || '09:00').split(':').map(Number);
    const [eh, em] = (w.end || '19:30').split(':').map(Number);
    if (!Number.isFinite(sh) || !Number.isFinite(sm) || !Number.isFinite(eh) || !Number.isFinite(em)) {
      return false;
    }
    return cur >= sh * 60 + sm && cur <= eh * 60 + em;
  });
}

// =============================================================================
// 1. 外呼供应商配置与坐席管理
// =============================================================================
export async function getStoredOutboundConfig(): Promise<StoredOutboundConfig> {
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { data } = await service
      .from('outbound_provider_configs')
      .select('*')
      .eq('id', 'default')
      .maybeSingle();
    if (!data) return { ...DEFAULT_OUTBOUND_CONFIG };
    const row = data as StoredOutboundConfig;
    return {
      ...DEFAULT_OUTBOUND_CONFIG,
      ...row,
      allowed_time_windows: Array.isArray(row.allowed_time_windows) && row.allowed_time_windows.length > 0
        ? row.allowed_time_windows
        : DEFAULT_TIME_WINDOWS,
      extra_config: row.extra_config ?? {},
    };
  }
  return withLocalDb((db) => {
    const cfg = db.outbound_provider_config;
    if (!cfg) return { ...DEFAULT_OUTBOUND_CONFIG };
    return {
      ...DEFAULT_OUTBOUND_CONFIG,
      ...cfg,
      allowed_time_windows: Array.isArray(cfg.allowed_time_windows) && cfg.allowed_time_windows.length > 0
        ? cfg.allowed_time_windows
        : DEFAULT_TIME_WINDOWS,
      extra_config: cfg.extra_config ?? {},
    };
  });
}

function toConfigView(cfg: StoredOutboundConfig): OutboundConfigView {
  const adapter = getOutboundAdapter(cfg.provider_type);
  return {
    provider_type: cfg.provider_type,
    provider_label: OUTBOUND_PROVIDER_LABELS[cfg.provider_type] ?? adapter.displayName,
    is_placeholder: adapter.isPlaceholder,
    enabled: Boolean(cfg.enabled),
    api_base_url: cfg.api_base_url ?? null,
    app_id: cfg.app_id ?? null,
    has_api_key: Boolean(cfg.api_key),
    api_key_masked: maskOutboundSecret(cfg.api_key),
    has_api_secret: Boolean(cfg.api_secret),
    api_secret_masked: maskOutboundSecret(cfg.api_secret),
    has_webhook_secret: Boolean(cfg.webhook_secret),
    webhook_secret_masked: maskOutboundSecret(cfg.webhook_secret),
    default_caller_number: cfg.default_caller_number ?? null,
    allowed_time_windows: cfg.allowed_time_windows,
    cooldown_days: cfg.cooldown_days,
    max_concurrency: cfg.max_concurrency,
    webhook_url_path: `/api/webhooks/outbound/${cfg.provider_type}`,
    updated_at: cfg.updated_at ?? null,
  };
}

export async function getPublicOutboundConfigView(user: UserProfile): Promise<OutboundConfigView> {
  assertAdminRole(user);
  return toConfigView(await getStoredOutboundConfig());
}

export async function saveOutboundConfig(
  user: UserProfile,
  input: {
    provider_type: OutboundProviderType;
    enabled: boolean;
    api_base_url?: string | null;
    app_id?: string | null;
    api_key?: string | null;
    api_secret?: string | null;
    webhook_secret?: string | null;
    clear_secrets?: boolean;
    default_caller_number?: string | null;
    allowed_time_windows?: OutboundTimeWindow[];
    cooldown_days?: number;
    max_concurrency?: number;
  },
): Promise<OutboundConfigView> {
  assertAdminRole(user);
  const existing = await getStoredOutboundConfig();
  const resolveSecret = (incoming: string | null | undefined, prev: string | null | undefined) => {
    if (input.clear_secrets) return null;
    if (typeof incoming === 'string' && incoming.trim().length > 0 && !incoming.includes('****')) {
      return incoming.trim();
    }
    return prev ?? null;
  };

  const nowIso = new Date().toISOString();
  const next: StoredOutboundConfig = {
    provider_type: input.provider_type,
    enabled: Boolean(input.enabled),
    api_base_url: input.api_base_url?.trim() || null,
    app_id: input.app_id?.trim() || null,
    api_key: resolveSecret(input.api_key, existing.api_key),
    api_secret: resolveSecret(input.api_secret, existing.api_secret),
    webhook_secret: resolveSecret(input.webhook_secret, existing.webhook_secret),
    default_caller_number: input.default_caller_number?.trim() || null,
    allowed_time_windows:
      Array.isArray(input.allowed_time_windows) && input.allowed_time_windows.length > 0
        ? input.allowed_time_windows
        : existing.allowed_time_windows,
    cooldown_days: Math.min(Math.max(Number(input.cooldown_days ?? existing.cooldown_days), 0), 90),
    max_concurrency: Math.min(Math.max(Number(input.max_concurrency ?? existing.max_concurrency), 1), 200),
    extra_config: existing.extra_config ?? {},
    updated_by: user.id,
    updated_at: nowIso,
  };

  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { error } = await service.from('outbound_provider_configs').upsert({
      id: 'default',
      ...next,
    });
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
  } else {
    await withLocalDb((db) => {
      db.outbound_provider_config = next;
    }, true);
  }

  return toConfigView(next);
}

export async function testOutboundConnection(user: UserProfile) {
  assertAdminRole(user);
  const cfg = await getStoredOutboundConfig();
  const adapter = getOutboundAdapter(cfg.provider_type);
  return adapter.testConnection(cfg);
}

export async function listSeatBindings(user: UserProfile): Promise<{
  seats: OutboundSeatBinding[];
  users: Array<Pick<UserProfile, 'id' | 'full_name' | 'role' | 'is_active'>>;
}> {
  if (!['boss', 'admin', 'sales_manager'].includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '无权查看坐席绑定列表');
  }
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const [{ data: seatRows }, { data: userRows }, { data: teamRows }] = await Promise.all([
      service.from('outbound_seat_bindings').select('*').order('created_at', { ascending: true }),
      service.from('user_profiles').select('id, full_name, role, team_id, is_active').eq('is_active', true),
      service.from('sales_teams').select('*'),
    ]);
    const users = (userRows ?? []) as UserProfile[];
    const scope = resolveManagedTeamScope(user, (teamRows ?? []) as SalesTeam[], users);
    const uMap = new Map(users.map((u) => [u.id, u]));
    const seats = ((seatRows ?? []) as OutboundSeatBinding[])
      .filter((s) => isTopAdmin(user.role) || scope.memberIds.has(s.user_id))
      .map((s) => ({
        ...s,
        user_name: uMap.get(s.user_id)?.full_name ?? '',
        user_role: uMap.get(s.user_id)?.role,
      }));
    const visibleUsers = users
      .filter((u) => ['boss', 'admin', 'sales_manager', 'sales'].includes(u.role))
      .filter((u) => isTopAdmin(user.role) || scope.memberIds.has(u.id))
      .map((u) => ({ id: u.id, full_name: u.full_name, role: u.role, is_active: u.is_active }));
    return { seats, users: visibleUsers };
  }

  return withLocalDb((db) => {
    const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
    const uMap = new Map(db.user_profiles.map((u) => [u.id, u]));
    const seats = (db.outbound_seat_bindings ?? [])
      .filter((s) => isTopAdmin(user.role) || scope.memberIds.has(s.user_id))
      .map((s) => ({
        ...s,
        user_name: uMap.get(s.user_id)?.full_name ?? '',
        user_role: uMap.get(s.user_id)?.role,
      }));
    const visibleUsers = db.user_profiles
      .filter((u) => u.is_active && ['boss', 'admin', 'sales_manager', 'sales'].includes(u.role))
      .filter((u) => isTopAdmin(user.role) || scope.memberIds.has(u.id))
      .map((u) => ({ id: u.id, full_name: u.full_name, role: u.role, is_active: u.is_active }));
    return { seats, users: visibleUsers };
  });
}

export async function upsertSeatBinding(
  user: UserProfile,
  input: { user_id: string; seat_no: string; caller_number?: string | null; ext_number?: string | null; is_active?: boolean },
): Promise<OutboundSeatBinding> {
  assertAdminRole(user);
  const nowIso = new Date().toISOString();
  const payload = {
    user_id: input.user_id,
    seat_no: input.seat_no.trim(),
    caller_number: input.caller_number?.trim() || null,
    ext_number: input.ext_number?.trim() || null,
    is_active: input.is_active ?? true,
    updated_at: nowIso,
  };
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { data, error } = await service
      .from('outbound_seat_bindings')
      .upsert(payload, { onConflict: 'user_id' })
      .select('*')
      .single();
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    return data as OutboundSeatBinding;
  }
  return withLocalDb((db) => {
    const list = db.outbound_seat_bindings ?? [];
    const idx = list.findIndex((s) => s.user_id === input.user_id);
    if (idx !== -1) {
      list[idx] = { ...list[idx], ...payload };
      db.outbound_seat_bindings = list;
      return list[idx];
    }
    const created: OutboundSeatBinding = { id: crypto.randomUUID(), ...payload, created_at: nowIso };
    list.push(created);
    db.outbound_seat_bindings = list;
    return created;
  }, true);
}

export async function deleteSeatBinding(user: UserProfile, targetUserId: string) {
  assertAdminRole(user);
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { error } = await service.from('outbound_seat_bindings').delete().eq('user_id', targetUserId);
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
  } else {
    await withLocalDb((db) => {
      db.outbound_seat_bindings = (db.outbound_seat_bindings ?? []).filter((s) => s.user_id !== targetUserId);
    }, true);
  }
  return { ok: true };
}

// =============================================================================
// 2. AI 外呼话术 SOP 库
// =============================================================================
export async function listOutboundScripts(user: UserProfile): Promise<OutboundScript[]> {
  assertOutboundViewRole(user);
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { data } = await service.from('outbound_scripts').select('*').order('created_at', { ascending: true });
    return (data ?? []) as OutboundScript[];
  }
  return withLocalDb((db) => [...(db.outbound_scripts ?? [])]);
}

export async function createOutboundScript(
  user: UserProfile,
  input: {
    name: string;
    category?: string;
    target_product?: string | null;
    opening_text: string;
    nodes?: OutboundScriptNode[];
    tier_rules?: OutboundScriptTierRules;
    external_script_id?: string | null;
  },
): Promise<OutboundScript> {
  assertCampaignManagerRole(user);
  const nowIso = new Date().toISOString();
  const row: OutboundScript = {
    id: crypto.randomUUID(),
    name: input.name.trim(),
    category: input.category?.trim() || '代账获客',
    target_product: input.target_product?.trim() || null,
    opening_text: input.opening_text.trim(),
    nodes: input.nodes ?? [],
    tier_rules: input.tier_rules ?? {},
    external_script_id: input.external_script_id?.trim() || null,
    is_active: true,
    created_by: user.id,
    created_at: nowIso,
    updated_at: nowIso,
  };
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { data, error } = await service.from('outbound_scripts').insert(row).select('*').single();
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    return data as OutboundScript;
  }
  return withLocalDb((db) => {
    db.outbound_scripts = [...(db.outbound_scripts ?? []), row];
    return row;
  }, true);
}

export async function updateOutboundScript(
  user: UserProfile,
  scriptId: string,
  patch: Partial<{
    name: string;
    category: string;
    target_product: string | null;
    opening_text: string;
    nodes: OutboundScriptNode[];
    tier_rules: OutboundScriptTierRules;
    external_script_id: string | null;
    is_active: boolean;
  }>,
): Promise<OutboundScript> {
  assertCampaignManagerRole(user);
  const nowIso = new Date().toISOString();
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { data, error } = await service
      .from('outbound_scripts')
      .update({ ...patch, updated_at: nowIso })
      .eq('id', scriptId)
      .select('*')
      .single();
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    return data as OutboundScript;
  }
  return withLocalDb((db) => {
    const found = (db.outbound_scripts ?? []).find((s) => s.id === scriptId);
    if (!found) throw new HttpError(404, 'NOT_FOUND', '话术模板不存在');
    Object.assign(found, patch, { updated_at: nowIso });
    return found;
  }, true);
}

export async function deleteOutboundScript(user: UserProfile, scriptId: string) {
  assertCampaignManagerRole(user);
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { error } = await service.from('outbound_scripts').delete().eq('id', scriptId);
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
  } else {
    await withLocalDb((db) => {
      db.outbound_scripts = (db.outbound_scripts ?? []).filter((s) => s.id !== scriptId);
    }, true);
  }
  return { ok: true };
}

// =============================================================================
// 3. 免打扰黑名单（DNC）
// =============================================================================
export async function listDncBlacklist(user: UserProfile): Promise<CallDncRecord[]> {
  assertOutboundViewRole(user);
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const [{ data: rows }, { data: users }] = await Promise.all([
      service.from('call_dnc_blacklist').select('*').order('created_at', { ascending: false }).limit(200),
      service.from('user_profiles').select('id, full_name'),
    ]);
    const uMap = new Map(((users ?? []) as Array<{ id: string; full_name: string }>).map((u) => [u.id, u.full_name]));
    return ((rows ?? []) as CallDncRecord[]).map((r) => ({
      ...r,
      phone_masked: safeMaskPhone(r.phone),
      added_by_name: r.added_by ? (uMap.get(r.added_by) ?? null) : 'AI自动沉淀',
    }));
  }
  return withLocalDb((db) => {
    const uMap = new Map(db.user_profiles.map((u) => [u.id, u.full_name]));
    return (db.call_dnc_blacklist ?? [])
      .slice()
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((r) => ({
        ...r,
        phone_masked: safeMaskPhone(r.phone),
        added_by_name: r.added_by ? (uMap.get(r.added_by) ?? null) : 'AI自动沉淀',
      }));
  });
}

export async function addDncBlacklist(
  user: UserProfile,
  input: { phone: string; company_name?: string | null; reason?: string | null; source?: CallDncRecord['source']; customer_id?: string | null },
): Promise<CallDncRecord> {
  assertOutboundViewRole(user);
  const phone = normalizePhone(input.phone) || input.phone.trim();
  if (!phone || phone.length < 7) {
    throw new HttpError(400, 'VALIDATION_ERROR', '请输入有效的手机号或座机号');
  }
  const nowIso = new Date().toISOString();
  const payload = {
    phone,
    customer_id: input.customer_id ?? null,
    company_name: input.company_name?.trim() || null,
    source: input.source ?? 'manual',
    reason: input.reason?.trim() || '手工加入免打扰黑名单',
    added_by: user.id,
    created_at: nowIso,
  };
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { data, error } = await service
      .from('call_dnc_blacklist')
      .upsert(payload, { onConflict: 'phone' })
      .select('*')
      .single();
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    return { ...(data as CallDncRecord), phone_masked: safeMaskPhone(phone) };
  }
  return withLocalDb((db) => {
    const list = db.call_dnc_blacklist ?? [];
    const existing = list.find((r) => r.phone === phone);
    if (existing) {
      existing.reason = payload.reason;
      existing.company_name = payload.company_name || existing.company_name;
      return { ...existing, phone_masked: safeMaskPhone(phone) };
    }
    const created: CallDncRecord = { id: crypto.randomUUID(), ...payload };
    list.push(created);
    db.call_dnc_blacklist = list;
    return { ...created, phone_masked: safeMaskPhone(phone) };
  }, true);
}

export async function removeDncBlacklist(user: UserProfile, id: string) {
  assertCampaignManagerRole(user);
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { error } = await service.from('call_dnc_blacklist').delete().eq('id', id);
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
  } else {
    await withLocalDb((db) => {
      db.call_dnc_blacklist = (db.call_dnc_blacklist ?? []).filter((r) => r.id !== id);
    }, true);
  }
  return { ok: true };
}

// =============================================================================
// 4. AI 复盘摘要生成（复用现有 AI 配置，未启用时自动降级规则引擎）
// =============================================================================
async function buildCallAiSummary(
  companyName: string,
  disposition: CallDisposition,
  durationSec: number,
  transcript: CallTranscriptTurn[],
  detectedTier: CustomerTier | null,
): Promise<CallAiSummary> {
  const fullText = transcript.map((t) => `${t.speaker === 'customer' ? '客户' : '顾问'}: ${t.text}`).join('\n');

  if (transcript.length > 0) {
    const { result } = await callAiJson<Partial<CallAiSummary>>(
      `你是乐智蜂财税 CRM 的外呼质检与复盘助手。根据通话记录提炼结构化 JSON：
{"summary":"一句话核心总结","pain_points":["痛点1"],"intended_products":["乐智蜂AI版"],"suggested_tier":"A|B|C|D|null","next_follow_suggestion":"下一步行动建议"}
产品仅从：乐智蜂基础版、乐智蜂AI版、智蜂小程序、账查查、AI开票、代账机构管理系统 中选择。`,
      `客户企业：${companyName}\n通话时长：${durationSec}秒\n对话内容：\n${fullText.slice(0, 6000)}`,
      { timeoutMs: 12_000, retries: 0 },
    );
    if (result?.data?.summary) {
      return {
        summary: String(result.data.summary).slice(0, 260),
        pain_points: Array.isArray(result.data.pain_points) ? result.data.pain_points.slice(0, 4).map(String) : [],
        intended_products: Array.isArray(result.data.intended_products) ? result.data.intended_products.slice(0, 3).map(String) : [],
        suggested_tier: (['A', 'B', 'C', 'D'].includes(String(result.data.suggested_tier))
          ? result.data.suggested_tier
          : detectedTier) as CustomerTier | null,
        next_follow_suggestion: result.data.next_follow_suggestion ? String(result.data.next_follow_suggestion).slice(0, 120) : null,
        source: 'ai',
      };
    }
  }

  // 内置财税规则引擎兜底
  const painPoints: string[] = [];
  const intendedProducts: string[] = [];
  const joined = fullText;
  if (/加班|票据|凭证|理票|人工录入/.test(joined)) painPoints.push('人工录票记账耗时严重');
  if (/开票|抬头|作废|微信群/.test(joined)) {
    painPoints.push('微信群手工开票易出错');
    intendedProducts.push('AI开票');
  }
  if (/风险|查账|金税|预警|合规/.test(joined)) {
    painPoints.push('客户合规体检需求');
    intendedProducts.push('账查查');
  }
  if (/ai|自动做账|批量报税|代账软件/i.test(joined) && !intendedProducts.includes('乐智蜂AI版')) {
    intendedProducts.push('乐智蜂AI版');
  }

  let summary = `${CALL_DISPOSITION_LABELS[disposition]}（通话 ${durationSec} 秒）`;
  let nextFollow: string | null = null;
  if (disposition === 'interested_a') {
    summary = `高意向客户：通话 ${durationSec} 秒，客户明确希望加微信获取报价资料并了解产品演示。`;
    nextFollow = '24 小时内添加客户微信、发送报价方案并预约产品演示';
  } else if (disposition === 'interested_b') {
    summary = `中意向客户：通话 ${durationSec} 秒，目前正在使用其他软件或忙碌，同意先收资料对比了解。`;
    nextFollow = '发送体验资料/短视频，3 天后二次回访跟进';
  } else if (disposition === 'low_c') {
    summary = `低意向客户：规模较小或近期暂无换软件计划，建议保留线索定期培育。`;
    nextFollow = '30 天后轻量触达或节前活动提醒';
  } else if (disposition === 'rejected_dnc') {
    summary = `客户明确拒绝来电，系统已自动沉淀至免打扰黑名单（DNC）。`;
  } else if (disposition === 'invalid_number') {
    summary = `号码为空号或已停机，建议核实联系方式或归档无效。`;
  } else if (disposition === 'no_answer') {
    summary = `无人接听或占线，可按重呼策略择机再拨。`;
  }

  return {
    summary,
    pain_points: painPoints,
    intended_products: intendedProducts,
    suggested_tier: detectedTier,
    next_follow_suggestion: nextFollow,
    source: 'rule_engine',
  };
}

// =============================================================================
// 5. 公海 AI 批量外呼任务（预览 / 创建 / 控制 / 仿真执行）
// =============================================================================
export interface CampaignPreviewInput {
  pool_id?: string | null;
  customer_ids?: string[];
  tier?: string;
  province?: string;
  city?: string;
  intended_product?: string;
  keyword?: string;
}

async function resolveCandidateCustomers(user: UserProfile, input: CampaignPreviewInput) {
  const cfg = await getStoredOutboundConfig();
  const cooldownMs = Math.max(0, cfg.cooldown_days) * 24 * 60 * 60 * 1000;
  const now = Date.now();

  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const [custRes, ctRes, poolRes, teamRes, userRes, dncRes, callRes] = await Promise.all([
      service.from('customers').select('*').eq('pool_status', 'in_pool').is('deleted_at', null),
      service.from('customer_contacts').select('*'),
      service.from('customer_pools').select('*'),
      service.from('sales_teams').select('*'),
      service.from('user_profiles').select('id, full_name, role, team_id, is_active'),
      service.from('call_dnc_blacklist').select('phone'),
      cooldownMs > 0
        ? service.from('call_records').select('phone_hash, created_at').gte('created_at', new Date(now - cooldownMs).toISOString())
        : Promise.resolve({ data: [] }),
    ]);
    return filterTargetsFromSnapshot(user, input, {
      customers: (custRes.data ?? []) as Customer[],
      contacts: (ctRes.data ?? []) as CustomerContact[],
      pools: (poolRes.data ?? []) as CustomerPool[],
      teams: (teamRes.data ?? []) as SalesTeam[],
      users: (userRes.data ?? []) as UserProfile[],
      dncPhones: new Set(((dncRes.data ?? []) as Array<{ phone: string }>).map((d) => normalizePhone(d.phone) || d.phone)),
      recentPhoneHashes: new Set(((callRes.data ?? []) as Array<{ phone_hash: string | null }>).map((r) => r.phone_hash).filter(Boolean) as string[]),
    });
  }

  return withLocalDb((db) => {
    const recentHashes = new Set<string>();
    if (cooldownMs > 0) {
      for (const r of db.call_records ?? []) {
        if (now - new Date(r.created_at).getTime() <= cooldownMs && r.phone_masked) {
          const custCt = db.customer_contacts.find((ct) => ct.customer_id === r.customer_id && ct.phone);
          const norm = normalizePhone(custCt?.phone);
          if (norm) recentHashes.add(hashPhone(norm));
        }
      }
    }
    return filterTargetsFromSnapshot(user, input, {
      customers: db.customers.filter((c) => c.pool_status === 'in_pool' && !c.deleted_at),
      contacts: db.customer_contacts,
      pools: db.customer_pools,
      teams: db.sales_teams ?? [],
      users: db.user_profiles,
      dncPhones: new Set((db.call_dnc_blacklist ?? []).map((d) => normalizePhone(d.phone) || d.phone)),
      recentPhoneHashes: recentHashes,
    });
  });
}

function filterTargetsFromSnapshot(
  user: UserProfile,
  input: CampaignPreviewInput,
  snap: {
    customers: Customer[];
    contacts: CustomerContact[];
    pools: CustomerPool[];
    teams: SalesTeam[];
    users: UserProfile[];
    dncPhones: Set<string>;
    recentPhoneHashes: Set<string>;
  },
) {
  const poolMap = new Map(snap.pools.map((p) => [p.id, p]));
  const visiblePools = snap.pools.filter((p) => p.is_active && canViewPool(user, p, snap.teams));
  const visiblePoolIds = new Set(visiblePools.map((p) => p.id));

  if (input.pool_id && !visiblePoolIds.has(input.pool_id) && !isTopAdmin(user.role)) {
    throw new HttpError(403, 'POOL_FORBIDDEN', '无权对其他团队专属客户池发起外呼任务');
  }

  const explicitIds = input.customer_ids && input.customer_ids.length > 0 ? new Set(input.customer_ids) : null;
  const kw = input.keyword?.trim().toLowerCase() || '';

  const matched = snap.customers.filter((c) => {
    if (!isTopAdmin(user.role) && !visiblePoolIds.has(c.pool_id)) return false;
    if (explicitIds) return explicitIds.has(c.id);
    if (input.pool_id && c.pool_id !== input.pool_id) return false;
    if (input.tier && c.tier !== input.tier) return false;
    if (input.province && c.province !== input.province) return false;
    if (input.city && c.city !== input.city) return false;
    if (input.intended_product && !(c.intended_products ?? []).includes(input.intended_product)) return false;
    if (kw && !`${c.company_name} ${c.city ?? ''} ${c.entity_type ?? ''}`.toLowerCase().includes(kw)) return false;
    return true;
  });

  let excludedNoPhone = 0;
  let excludedDnc = 0;
  let excludedCooldown = 0;
  const validTargets: Array<{
    customer_id: string;
    contact_id: string | null;
    company_name: string;
    contact_name: string | null;
    phone: string;
    phone_masked: string;
    pool_name: string;
  }> = [];

  for (const c of matched) {
    const cts = snap.contacts.filter((ct) => ct.customer_id === c.id && ct.phone && ct.phone.trim().length > 0);
    const primary = cts.find((ct) => ct.is_primary) ?? cts[0];
    const normPhone = normalizePhone(primary?.phone) || primary?.phone?.trim() || '';
    if (!normPhone || normPhone.length < 7) {
      excludedNoPhone += 1;
      continue;
    }
    if (snap.dncPhones.has(normPhone)) {
      excludedDnc += 1;
      continue;
    }
    if (snap.recentPhoneHashes.has(hashPhone(normPhone))) {
      excludedCooldown += 1;
      continue;
    }
    validTargets.push({
      customer_id: c.id,
      contact_id: primary?.id ?? null,
      company_name: c.company_name,
      contact_name: primary?.name ?? null,
      phone: normPhone,
      phone_masked: safeMaskPhone(normPhone),
      pool_name: poolMap.get(c.pool_id)?.name ?? '',
    });
  }

  return {
    total_matched: matched.length,
    excluded_no_phone: excludedNoPhone,
    excluded_dnc: excludedDnc,
    excluded_cooldown: excludedCooldown,
    valid_count: validTargets.length,
    valid_targets: validTargets,
    sample: validTargets.slice(0, 15).map(({ phone: _p, ...rest }) => rest),
  };
}

export async function previewCampaignTargets(user: UserProfile, input: CampaignPreviewInput) {
  assertCampaignManagerRole(user);
  const res = await resolveCandidateCustomers(user, input);
  return {
    total_matched: res.total_matched,
    excluded_no_phone: res.excluded_no_phone,
    excluded_dnc: res.excluded_dnc,
    excluded_cooldown: res.excluded_cooldown,
    valid_count: res.valid_count,
    sample: res.sample,
  };
}

export async function createOutboundCampaign(
  user: UserProfile,
  input: CampaignPreviewInput & {
    name: string;
    script_id?: string | null;
    max_retry_count?: number;
    retry_interval_minutes?: number;
    high_intent_action?: OutboundHighIntentAction;
    high_intent_assignee_id?: string | null;
    auto_archive_invalid?: boolean;
    auto_start?: boolean;
  },
): Promise<{ campaign: OutboundCampaign; start_warning?: string | null }> {
  assertCampaignManagerRole(user);
  const preview = await resolveCandidateCustomers(user, input);
  if (preview.valid_count === 0) {
    throw new HttpError(400, 'NO_VALID_TARGETS', '过滤无号码、黑名单与冷却期后，没有可外呼的有效目标客户');
  }

  const cfg = await getStoredOutboundConfig();
  const nowIso = new Date().toISOString();
  const campaign: OutboundCampaign = {
    id: crypto.randomUUID(),
    name: input.name.trim(),
    pool_id: input.pool_id ?? null,
    team_id: user.team_id ?? null,
    script_id: input.script_id ?? null,
    external_task_id: null,
    status: 'draft',
    filter_snapshot: {
      pool_id: input.pool_id ?? null,
      tier: input.tier ?? null,
      province: input.province ?? null,
      city: input.city ?? null,
      intended_product: input.intended_product ?? null,
      keyword: input.keyword ?? null,
      explicit_count: input.customer_ids?.length ?? 0,
    },
    allowed_time_windows: cfg.allowed_time_windows,
    max_retry_count: Math.min(Math.max(Number(input.max_retry_count ?? 1), 0), 5),
    retry_interval_minutes: Math.min(Math.max(Number(input.retry_interval_minutes ?? 120), 10), 1440),
    high_intent_action: input.high_intent_action ?? 'pool_only',
    high_intent_assignee_id: input.high_intent_assignee_id ?? null,
    auto_archive_invalid: Boolean(input.auto_archive_invalid),
    total_targets: preview.valid_count,
    completed_count: 0,
    connected_count: 0,
    high_intent_count: 0,
    created_by: user.id,
    started_at: null,
    completed_at: null,
    created_at: nowIso,
    updated_at: nowIso,
  };

  const targetRows: OutboundCampaignTarget[] = preview.valid_targets.map((t) => ({
    id: crypto.randomUUID(),
    campaign_id: campaign.id,
    customer_id: t.customer_id,
    contact_id: t.contact_id,
    company_name: t.company_name,
    contact_name: t.contact_name,
    phone: t.phone,
    status: 'pending',
    attempt_count: 0,
    last_call_id: null,
    last_disposition: null,
    detected_tier: null,
    ai_summary_text: null,
    last_called_at: null,
    created_at: nowIso,
    updated_at: nowIso,
  }));

  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { created_by_name: _cn, pool_name: _pn, script_name: _sn, high_intent_assignee_name: _an, ...dbCampaign } = campaign;
    const { error: cErr } = await service.from('outbound_campaigns').insert(dbCampaign);
    if (cErr) throw new HttpError(400, 'DB_ERROR', cErr.message);
    const { error: tErr } = await service.from('outbound_campaign_targets').insert(targetRows);
    if (tErr) {
      await service.from('outbound_campaigns').delete().eq('id', campaign.id);
      throw new HttpError(400, 'DB_ERROR', tErr.message);
    }
  } else {
    await withLocalDb((db) => {
      db.outbound_campaigns = [...(db.outbound_campaigns ?? []), campaign];
      db.outbound_campaign_targets = [...(db.outbound_campaign_targets ?? []), ...targetRows];
    }, true);
  }

  let startWarning: string | null = null;
  if (input.auto_start) {
    try {
      const started = await controlOutboundCampaign(user, campaign.id, 'start');
      return { campaign: started.campaign, start_warning: null };
    } catch (err) {
      startWarning = err instanceof Error ? err.message : '任务已保存为草稿，但暂未启动';
    }
  }

  return { campaign, start_warning: startWarning };
}

export async function listOutboundCampaigns(user: UserProfile): Promise<OutboundCampaign[]> {
  assertOutboundViewRole(user);
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const [{ data: camps }, { data: pools }, { data: scripts }, { data: users }, { data: teams }] = await Promise.all([
      service.from('outbound_campaigns').select('*').order('created_at', { ascending: false }),
      service.from('customer_pools').select('id, name, team_id'),
      service.from('outbound_scripts').select('id, name'),
      service.from('user_profiles').select('id, full_name, role, team_id, is_active'),
      service.from('sales_teams').select('*'),
    ]);
    const poolMap = new Map(((pools ?? []) as Array<{ id: string; name: string }>).map((p) => [p.id, p.name]));
    const scriptMap = new Map(((scripts ?? []) as Array<{ id: string; name: string }>).map((s) => [s.id, s.name]));
    const userList = (users ?? []) as UserProfile[];
    const uMap = new Map(userList.map((u) => [u.id, u.full_name]));
    const scope = resolveManagedTeamScope(user, (teams ?? []) as SalesTeam[], userList);
    return ((camps ?? []) as OutboundCampaign[])
      .filter((c) => isTopAdmin(user.role) || !c.created_by || scope.memberIds.has(c.created_by))
      .map((c) => ({
        ...c,
        pool_name: c.pool_id ? (poolMap.get(c.pool_id) ?? null) : '多池勾选名单',
        script_name: c.script_id ? (scriptMap.get(c.script_id) ?? null) : null,
        created_by_name: c.created_by ? (uMap.get(c.created_by) ?? null) : null,
        high_intent_assignee_name: c.high_intent_assignee_id ? (uMap.get(c.high_intent_assignee_id) ?? null) : null,
      }));
  }
  return withLocalDb((db) => {
    const poolMap = new Map(db.customer_pools.map((p) => [p.id, p.name]));
    const scriptMap = new Map((db.outbound_scripts ?? []).map((s) => [s.id, s.name]));
    const uMap = new Map(db.user_profiles.map((u) => [u.id, u.full_name]));
    const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
    return (db.outbound_campaigns ?? [])
      .filter((c) => isTopAdmin(user.role) || !c.created_by || scope.memberIds.has(c.created_by))
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((c) => ({
        ...c,
        pool_name: c.pool_id ? (poolMap.get(c.pool_id) ?? null) : '多池勾选名单',
        script_name: c.script_id ? (scriptMap.get(c.script_id) ?? null) : null,
        created_by_name: c.created_by ? (uMap.get(c.created_by) ?? null) : null,
        high_intent_assignee_name: c.high_intent_assignee_id ? (uMap.get(c.high_intent_assignee_id) ?? null) : null,
      }));
  });
}

export async function getOutboundCampaignDetail(user: UserProfile, campaignId: string) {
  assertOutboundViewRole(user);
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const [{ data: camp }, { data: targets }] = await Promise.all([
      service.from('outbound_campaigns').select('*').eq('id', campaignId).maybeSingle(),
      service.from('outbound_campaign_targets').select('*').eq('campaign_id', campaignId).order('updated_at', { ascending: false }),
    ]);
    if (!camp) throw new HttpError(404, 'NOT_FOUND', '外呼任务不存在');
    return {
      campaign: camp as OutboundCampaign,
      targets: ((targets ?? []) as OutboundCampaignTarget[]).map((t) => ({
        ...t,
        phone_masked: maskPhone(t.phone || ''),
        phone: undefined,
      })),
    };
  }
  return withLocalDb((db) => {
    const camp = (db.outbound_campaigns ?? []).find((c) => c.id === campaignId);
    if (!camp) throw new HttpError(404, 'NOT_FOUND', '外呼任务不存在');
    const targets = (db.outbound_campaign_targets ?? [])
      .filter((t) => t.campaign_id === campaignId)
      .map((t) => ({ ...t, phone_masked: maskPhone(t.phone || ''), phone: undefined }));
    return { campaign: camp, targets };
  });
}

export async function controlOutboundCampaign(
  user: UserProfile,
  campaignId: string,
  action: 'start' | 'pause' | 'stop' | 'simulate_batch',
  batchSize = 5,
): Promise<{ campaign: OutboundCampaign; simulated_count?: number; message: string }> {
  assertCampaignManagerRole(user);
  const cfg = await getStoredOutboundConfig();
  const adapter = getOutboundAdapter(cfg.provider_type);
  const nowIso = new Date().toISOString();

  let campaign: OutboundCampaign | null = null;
  let script: OutboundScript | null = null;
  let targets: OutboundCampaignTarget[] = [];

  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const [{ data: cRow }, { data: tRows }] = await Promise.all([
      service.from('outbound_campaigns').select('*').eq('id', campaignId).maybeSingle(),
      service.from('outbound_campaign_targets').select('*').eq('campaign_id', campaignId),
    ]);
    if (!cRow) throw new HttpError(404, 'NOT_FOUND', '外呼任务不存在');
    campaign = cRow as OutboundCampaign;
    targets = (tRows ?? []) as OutboundCampaignTarget[];
    if (campaign.script_id) {
      const { data: sRow } = await service.from('outbound_scripts').select('*').eq('id', campaign.script_id).maybeSingle();
      if (sRow) script = sRow as OutboundScript;
    }
  } else {
    const local = await withLocalDb((db) => {
      const c = (db.outbound_campaigns ?? []).find((row) => row.id === campaignId) ?? null;
      const t = (db.outbound_campaign_targets ?? []).filter((row) => row.campaign_id === campaignId);
      const s = c?.script_id ? ((db.outbound_scripts ?? []).find((row) => row.id === c.script_id) ?? null) : null;
      return { c, t, s };
    });
    if (!local.c) throw new HttpError(404, 'NOT_FOUND', '外呼任务不存在');
    campaign = local.c;
    targets = local.t;
    script = local.s;
  }

  if (action === 'simulate_batch') {
    if (cfg.provider_type !== 'mock_simulator') {
      throw new HttpError(400, 'NOT_SIMULATOR', '仅在「内置仿真测试通道」下可使用模拟外呼功能');
    }
    const pending = targets.filter((t) => t.status === 'pending' || t.status === 'no_answer').slice(0, Math.min(Math.max(batchSize, 1), 20));
    if (pending.length === 0) {
      return { campaign, simulated_count: 0, message: '该任务没有待呼叫的目标客户了' };
    }
    for (let i = 0; i < pending.length; i++) {
      const t = pending[i];
      const ev = buildSimulatedCallEvent({
        campaignId: campaign.id,
        campaignExternalId: campaign.external_task_id,
        campaignTargetId: t.id,
        customerId: t.customer_id,
        companyName: t.company_name,
        phone: t.phone || '',
        callMode: 'ai_bot',
        script,
        seedIndex: i + (campaign.completed_count || 0),
      });
      await processStandardCallCallback(ev, user.id);
    }
    const updatedDetail = await getOutboundCampaignDetail(user, campaignId);
    return {
      campaign: updatedDetail.campaign,
      simulated_count: pending.length,
      message: `已完成 ${pending.length} 家公海客户的仿真 AI 外呼并自动更新意向/跟进/黑名单`,
    };
  }

  if (action === 'start') {
    if (!cfg.enabled && cfg.provider_type !== 'mock_simulator') {
      await adapter.dispatchCampaignBatch(cfg, campaign, script, []);
    }
    if (cfg.provider_type !== 'mock_simulator' && !isWithinTimeWindows(campaign.allowed_time_windows)) {
      throw new HttpError(400, 'OUTSIDE_TIME_WINDOW', '当前不在合规外呼时间窗内，请稍后再启动任务');
    }
    const pendingTargets = targets
      .filter((t) => t.status === 'pending')
      .map((t) => ({
        target_id: t.id,
        customer_id: t.customer_id,
        company_name: t.company_name,
        contact_name: t.contact_name,
        phone: t.phone || '',
      }));
    const dispatched = await adapter.dispatchCampaignBatch(cfg, campaign, script, pendingTargets);
    campaign.status = 'running';
    campaign.external_task_id = dispatched.external_task_id;
    campaign.started_at = campaign.started_at || nowIso;
    campaign.updated_at = nowIso;
    await persistCampaignPatch(campaign.id, {
      status: 'running',
      external_task_id: dispatched.external_task_id,
      started_at: campaign.started_at,
      updated_at: nowIso,
    });
    return { campaign, message: dispatched.note || `任务已启动，已下发 ${dispatched.accepted_count} 条目标` };
  }

  if (campaign.external_task_id && cfg.provider_type !== 'unconfigured') {
    await adapter.controlCampaign(cfg, campaign.external_task_id, action).catch(() => undefined);
  }
  const nextStatus = action === 'pause' ? 'paused' : 'stopped';
  campaign.status = nextStatus;
  campaign.updated_at = nowIso;
  await persistCampaignPatch(campaign.id, { status: nextStatus, updated_at: nowIso });
  return { campaign, message: action === 'pause' ? '任务已暂停' : '任务已终止' };
}

async function persistCampaignPatch(campaignId: string, patch: Record<string, unknown>) {
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    await service.from('outbound_campaigns').update(patch).eq('id', campaignId);
  } else {
    await withLocalDb((db) => {
      const c = (db.outbound_campaigns ?? []).find((row) => row.id === campaignId);
      if (c) Object.assign(c, patch);
    }, true);
  }
}

// =============================================================================
// 6. 人工一键外呼（公海隐私加密 + 个人库）
// =============================================================================
export async function initiateSingleCall(
  user: UserProfile,
  input: { customer_id: string; contact_id?: string | null },
): Promise<{ call: CallRecord; note?: string }> {
  assertOutboundViewRole(user);
  const cfg = await getStoredOutboundConfig();
  const adapter = getOutboundAdapter(cfg.provider_type);

  let cust: Customer | null = null;
  let contact: CustomerContact | null = null;
  let seat: OutboundSeatBinding | null = null;
  let isDnc = false;

  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const [{ data: cRow }, { data: ctRows }, { data: poolRows }, { data: teamRows }, { data: userRows }, { data: sRow }] =
      await Promise.all([
        service.from('customers').select('*').eq('id', input.customer_id).is('deleted_at', null).maybeSingle(),
        service.from('customer_contacts').select('*').eq('customer_id', input.customer_id),
        service.from('customer_pools').select('*'),
        service.from('sales_teams').select('*'),
        service.from('user_profiles').select('id, full_name, role, team_id, is_active'),
        service.from('outbound_seat_bindings').select('*').eq('user_id', user.id).maybeSingle(),
      ]);
    if (!cRow) throw new HttpError(404, 'NOT_FOUND', '客户不存在');
    cust = cRow as Customer;
    const pools = (poolRows ?? []) as CustomerPool[];
    const teams = (teamRows ?? []) as SalesTeam[];
    const users = (userRows ?? []) as UserProfile[];
    const scope = resolveManagedTeamScope(user, teams, users);
    const pool = pools.find((p) => p.id === cust!.pool_id);
    if (cust.pool_status === 'in_pool') {
      if (!isTopAdmin(user.role) && (!pool || !canViewPool(user, pool, teams))) {
        throw new HttpError(403, 'POOL_FORBIDDEN', '无权外呼其他团队专属池内的客户');
      }
    } else if (!isTopAdmin(user.role) && (!cust.owner_id || !scope.memberIds.has(cust.owner_id))) {
      throw new HttpError(403, 'FORBIDDEN', '无权外呼其他销售名下的客户');
    }
    const cts = (ctRows ?? []) as CustomerContact[];
    contact = (input.contact_id ? cts.find((ct) => ct.id === input.contact_id) : null)
      ?? cts.find((ct) => ct.is_primary && ct.phone)
      ?? cts.find((ct) => ct.phone)
      ?? null;
    seat = (sRow ?? null) as OutboundSeatBinding | null;

    if (contact?.phone) {
      const norm = normalizePhone(contact.phone) || contact.phone.trim();
      const { data: dnc } = await service.from('call_dnc_blacklist').select('id').eq('phone', norm).maybeSingle();
      isDnc = Boolean(dnc);
    }
  } else {
    const local = await withLocalDb((db) => {
      const c = db.customers.find((row) => row.id === input.customer_id && !row.deleted_at) ?? null;
      if (!c) return { c: null, ct: null, seat: null, dnc: false, forbidden: null };
      const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
      const pool = db.customer_pools.find((p) => p.id === c.pool_id);
      if (c.pool_status === 'in_pool') {
        if (!isTopAdmin(user.role) && (!pool || !canViewPool(user, pool, db.sales_teams ?? []))) {
          return { c: null, ct: null, seat: null, dnc: false, forbidden: '无权外呼其他团队专属池内的客户' };
        }
      } else if (!isTopAdmin(user.role) && (!c.owner_id || !scope.memberIds.has(c.owner_id))) {
        return { c: null, ct: null, seat: null, dnc: false, forbidden: '无权外呼其他销售名下的客户' };
      }
      const cts = db.customer_contacts.filter((ct) => ct.customer_id === c.id);
      const ct = (input.contact_id ? cts.find((row) => row.id === input.contact_id) : null)
        ?? cts.find((row) => row.is_primary && row.phone)
        ?? cts.find((row) => row.phone)
        ?? null;
      const st = (db.outbound_seat_bindings ?? []).find((s) => s.user_id === user.id) ?? null;
      const norm = ct?.phone ? (normalizePhone(ct.phone) || ct.phone.trim()) : '';
      const dnc = Boolean(norm && (db.call_dnc_blacklist ?? []).some((d) => d.phone === norm));
      return { c, ct, seat: st, dnc, forbidden: null };
    });
    if (local.forbidden) throw new HttpError(403, 'FORBIDDEN', local.forbidden);
    if (!local.c) throw new HttpError(404, 'NOT_FOUND', '客户不存在');
    cust = local.c;
    contact = local.ct;
    seat = local.seat;
    isDnc = local.dnc;
  }

  const rawPhone = contact?.phone ? (normalizePhone(contact.phone) || contact.phone.trim()) : '';
  if (!rawPhone || rawPhone.length < 7) {
    throw new HttpError(400, 'NO_PHONE', '该客户暂无有效联系电话');
  }
  if (isDnc) {
    throw new HttpError(400, 'DNC_BLOCKED', '该号码在免打扰黑名单（DNC）中，系统已拦截外呼');
  }

  const dialed = await adapter.dialSingleCall(cfg, {
    customer_id: cust.id,
    contact_id: contact?.id ?? null,
    company_name: cust.company_name,
    contact_name: contact?.name ?? null,
    callee_phone: rawPhone,
    caller_number: seat?.caller_number || cfg.default_caller_number,
    seat_no: seat?.seat_no ?? null,
    ext_number: seat?.ext_number ?? null,
    operator_id: user.id,
    operator_name: user.full_name,
  });

  const nowIso = new Date().toISOString();
  const record: CallRecord = {
    id: crypto.randomUUID(),
    external_call_id: dialed.external_call_id,
    provider_type: cfg.provider_type,
    direction: 'outbound',
    call_mode: 'manual',
    campaign_id: null,
    campaign_target_id: null,
    customer_id: cust.id,
    contact_id: contact?.id ?? null,
    operator_id: user.id,
    operator_name: user.full_name,
    company_name: cust.company_name,
    contact_name: contact?.name ?? null,
    phone_masked: safeMaskPhone(rawPhone),
    caller_number: dialed.caller_number ?? seat?.caller_number ?? cfg.default_caller_number ?? null,
    status: dialed.status,
    disposition: null,
    duration_sec: 0,
    recording_url: null,
    transcript: [],
    ai_summary: null,
    detected_tier: null,
    followup_id: null,
    started_at: nowIso,
    ended_at: null,
    created_at: nowIso,
    updated_at: nowIso,
  };

  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { operator_name: _on, campaign_name: _cn, ...dbRow } = record;
    const { error } = await service.from('call_records').insert({ ...dbRow, phone_hash: hashPhone(rawPhone) });
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
  } else {
    await withLocalDb((db) => {
      db.call_records = [record, ...(db.call_records ?? [])];
    }, true);
  }

  return { call: record, note: dialed.note };
}

export async function handleSingleCallAction(
  user: UserProfile,
  callId: string,
  action: 'hangup' | 'simulate_finish' | 'apply_summary',
  opts?: { preset?: MockOutcomePreset; create_task?: boolean },
) {
  assertOutboundViewRole(user);
  let call: CallRecord | null = null;
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { data } = await service.from('call_records').select('*').eq('id', callId).maybeSingle();
    call = (data ?? null) as CallRecord | null;
  } else {
    call = await withLocalDb((db) => (db.call_records ?? []).find((c) => c.id === callId) ?? null);
  }
  if (!call) throw new HttpError(404, 'NOT_FOUND', '通话记录不存在');
  if (!isTopAdmin(user.role) && user.role === 'sales' && call.operator_id !== user.id) {
    throw new HttpError(403, 'FORBIDDEN', '无权操作他人通话记录');
  }

  const cfg = await getStoredOutboundConfig();
  if (action === 'hangup') {
    if (call.external_call_id) {
      await getOutboundAdapter(cfg.provider_type).hangupCall(cfg, call.external_call_id).catch(() => undefined);
    }
    const nowIso = new Date().toISOString();
    if (isSupabaseConfigured()) {
      const service = createSupabaseServiceClient();
      await service.from('call_records').update({ status: 'completed', ended_at: nowIso, updated_at: nowIso }).eq('id', callId);
    } else {
      await withLocalDb((db) => {
        const r = (db.call_records ?? []).find((x) => x.id === callId);
        if (r) { r.status = 'completed'; r.ended_at = nowIso; r.updated_at = nowIso; }
      }, true);
    }
    return { ok: true, status: 'completed' };
  }

  if (action === 'simulate_finish') {
    if (cfg.provider_type !== 'mock_simulator') {
      throw new HttpError(400, 'NOT_SIMULATOR', '仅仿真模式下支持模拟通话结果');
    }
    const ev = buildSimulatedCallEvent({
      externalCallId: call.external_call_id || `mock_call_${call.id}`,
      customerId: call.customer_id,
      companyName: call.company_name || '客户企业',
      phone: call.phone_masked,
      callMode: call.call_mode,
      preset: opts?.preset ?? 'interested_a',
    });
    const updated = await processStandardCallCallback(ev, user.id);
    return { ok: true, call: updated };
  }

  // apply_summary: 将 AI 复盘摘要写回客户标签/意向并可选创建跟进待办
  if (!call.customer_id || !call.ai_summary) {
    throw new HttpError(400, 'NO_SUMMARY', '该通话暂无可应用的 AI 复盘摘要');
  }
  const summary = call.ai_summary;
  const nowIso = new Date().toISOString();
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { data: cust } = await service.from('customers').select('*').eq('id', call.customer_id).maybeSingle();
    if (cust) {
      const mergedProducts = Array.from(new Set([...(cust.intended_products ?? []), ...(summary.intended_products ?? [])]));
      await service.from('customers').update({
        tier: summary.suggested_tier || cust.tier,
        intended_products: mergedProducts,
        ai_reason: summary.summary,
        updated_at: nowIso,
      }).eq('id', cust.id);
    }
    if (opts?.create_task) {
      await service.from('crm_tasks').insert({
        customer_id: call.customer_id,
        assignee_id: user.id,
        title: `外呼跟进：${call.company_name || '客户'}（${summary.next_follow_suggestion || '及时回访'}）`.slice(0, 120),
        due_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        priority: summary.suggested_tier === 'A' ? 'high' : 'medium',
        status: 'todo',
        remark: summary.summary,
      });
    }
  } else {
    await withLocalDb((db) => {
      const cust = db.customers.find((c) => c.id === call!.customer_id);
      if (cust) {
        cust.intended_products = Array.from(new Set([...(cust.intended_products ?? []), ...(summary.intended_products ?? [])]));
        if (summary.suggested_tier) cust.tier = summary.suggested_tier;
        cust.ai_reason = summary.summary;
        cust.updated_at = nowIso;
      }
      if (opts?.create_task) {
        db.crm_tasks.push({
          id: crypto.randomUUID(),
          customer_id: call!.customer_id,
          opportunity_id: null,
          assignee_id: user.id,
          title: `外呼跟进：${call!.company_name || '客户'}`.slice(0, 120),
          due_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
          priority: summary.suggested_tier === 'A' ? 'high' : 'medium',
          status: 'todo',
          completed_at: null,
          remark: summary.summary,
          created_at: nowIso,
          updated_at: nowIso,
        });
      }
    }, true);
  }
  return { ok: true, message: opts?.create_task ? '已回写客户画像并创建跟进待办' : '已回写客户画像' };
}

// =============================================================================
// 7. 标准 Webhook 回调与 CRM 自动闭环引擎（幂等防重）
// =============================================================================
export async function processStandardCallCallback(
  event: StandardCallCallbackEvent,
  fallbackOperatorId?: string | null,
): Promise<CallRecord> {
  const nowIso = new Date().toISOString();
  const cleanPhone = normalizePhone(event.phone) || event.phone.trim();
  const maskedPhone = cleanPhone.includes('*') ? cleanPhone : safeMaskPhone(cleanPhone);

  // 幂等检查：若该 external_call_id 已处理为终态且已有 followup_id/ai_summary，直接返回
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { data: existingCall } = await service
      .from('call_records')
      .select('*')
      .eq('external_call_id', event.external_call_id)
      .maybeSingle();

    if (
      existingCall &&
      existingCall.status === 'completed' &&
      existingCall.disposition !== null &&
      existingCall.ai_summary !== null
    ) {
      return existingCall as CallRecord;
    }

    // 定位目标客户与任务
    let targetRow: OutboundCampaignTarget | null = null;
    let campaignRow: OutboundCampaign | null = null;
    const tId = event.campaign_target_id || existingCall?.campaign_target_id;
    const cId = event.campaign_id || existingCall?.campaign_id;

    if (tId) {
      const { data: tr } = await service.from('outbound_campaign_targets').select('*').eq('id', tId).maybeSingle();
      targetRow = (tr ?? null) as OutboundCampaignTarget | null;
    }
    if (cId || targetRow?.campaign_id) {
      const { data: cr } = await service
        .from('outbound_campaigns')
        .select('*')
        .eq('id', cId || targetRow!.campaign_id)
        .maybeSingle();
      campaignRow = (cr ?? null) as OutboundCampaign | null;
    }

    const customerId = event.customer_id || existingCall?.customer_id || targetRow?.customer_id || null;
    let custRow: Customer | null = null;
    if (customerId) {
      const { data: cu } = await service.from('customers').select('*').eq('id', customerId).maybeSingle();
      custRow = (cu ?? null) as Customer | null;
    }

    const companyName = custRow?.company_name || existingCall?.company_name || targetRow?.company_name || '未知企业';
    const detectedTier =
      event.detected_tier ??
      (event.disposition === 'interested_a'
        ? 'A'
        : event.disposition === 'interested_b'
          ? 'B'
          : event.disposition === 'low_c'
            ? 'C'
            : event.disposition === 'no_interest_d' || event.disposition === 'rejected_dnc'
              ? 'D'
              : null);

    const aiSummary = await buildCallAiSummary(
      companyName,
      event.disposition,
      event.duration_sec,
      event.transcript,
      detectedTier,
    );

    const authorId = existingCall?.operator_id || fallbackOperatorId || campaignRow?.created_by || custRow?.owner_id || null;
    let followupId: string | null = existingCall?.followup_id ?? null;

    // 写入自动跟进记录（仅首次终态写入）
    if (custRow && authorId && !followupId && event.disposition !== 'no_answer') {
      const prefix = event.call_mode === 'ai_bot' ? '【AI 外呼】' : '【人工外呼】';
      const { data: fw } = await service
        .from('customer_followups')
        .insert({
          customer_id: custRow.id,
          author_id: authorId,
          follow_type: 'phone',
          content: `${prefix}${aiSummary.summary}`,
          is_public_summary: event.call_mode === 'ai_bot' || custRow.pool_status === 'in_pool',
        })
        .select('id')
        .single();
      followupId = fw?.id ?? null;
    }

    // 保存/更新 call_records
    const callPayload = {
      external_call_id: event.external_call_id,
      provider_type: event.provider_type,
      direction: event.direction,
      call_mode: event.call_mode,
      campaign_id: campaignRow?.id ?? null,
      campaign_target_id: targetRow?.id ?? null,
      customer_id: custRow?.id ?? null,
      contact_id: existingCall?.contact_id || targetRow?.contact_id || null,
      operator_id: authorId,
      company_name: companyName,
      contact_name: existingCall?.contact_name || targetRow?.contact_name || null,
      phone_masked: maskedPhone,
      phone_hash: cleanPhone && !cleanPhone.includes('*') ? hashPhone(cleanPhone) : existingCall?.phone_hash ?? null,
      status: event.status,
      disposition: event.disposition,
      duration_sec: event.duration_sec,
      recording_url: event.recording_url ?? existingCall?.recording_url ?? null,
      transcript: event.transcript,
      ai_summary: aiSummary,
      detected_tier: aiSummary.suggested_tier ?? detectedTier,
      followup_id: followupId,
      raw_payload: event.raw_payload ?? null,
      ended_at: event.ended_at || nowIso,
      updated_at: nowIso,
    };

    let savedCall: CallRecord;
    if (existingCall) {
      const { data: upd } = await service.from('call_records').update(callPayload).eq('id', existingCall.id).select('*').single();
      savedCall = upd as CallRecord;
    } else {
      const { data: ins } = await service
        .from('call_records')
        .insert({ id: crypto.randomUUID(), started_at: nowIso, ...callPayload })
        .select('*')
        .single();
      savedCall = ins as CallRecord;
    }

    // 联动更新客户画像、保活防回收、高意向派单/建待办、黑名单与空号处置
    const finalTier = aiSummary.suggested_tier ?? detectedTier;
    if (custRow) {
      const custPatch: Record<string, unknown> = { updated_at: nowIso };
      if (event.disposition !== 'no_answer' && event.disposition !== 'invalid_number') {
        custPatch.last_follow_at = nowIso;
        if (!custRow.first_follow_at) custPatch.first_follow_at = nowIso;
      }
      if (finalTier) custPatch.tier = finalTier;
      if (aiSummary.intended_products.length > 0) {
        custPatch.intended_products = Array.from(new Set([...(custRow.intended_products ?? []), ...aiSummary.intended_products]));
      }
      const tags = new Set(custRow.ai_tags ?? []);
      if (finalTier === 'A') tags.add('AI筛出高意向');
      if (finalTier === 'B') tags.add('AI筛出中意向');
      if (event.disposition === 'invalid_number') tags.add('空号停机');
      if (event.disposition === 'rejected_dnc') tags.add('明确拒绝勿扰');
      custPatch.ai_tags = Array.from(tags);
      if (aiSummary.summary) custPatch.ai_reason = aiSummary.summary;

      // 高意向自动处置
      if (campaignRow && (finalTier === 'A' || finalTier === 'B')) {
        if (campaignRow.high_intent_action === 'auto_assign' && campaignRow.high_intent_assignee_id && custRow.pool_status === 'in_pool') {
          custPatch.pool_status = 'claimed';
          custPatch.owner_id = campaignRow.high_intent_assignee_id;
          custPatch.claimed_at = nowIso;
          await service.from('customer_pool_logs').insert({
            customer_id: custRow.id,
            pool_id: custRow.pool_id,
            action: 'admin_assign',
            operator_id: campaignRow.created_by,
            from_owner_id: null,
            to_owner_id: campaignRow.high_intent_assignee_id,
            reason: `AI 外呼任务「${campaignRow.name}」筛出 ${finalTier} 类意向自动派单`,
          });
        } else if (campaignRow.high_intent_action === 'create_task' && (campaignRow.high_intent_assignee_id || campaignRow.created_by)) {
          await service.from('crm_tasks').insert({
            customer_id: custRow.id,
            assignee_id: campaignRow.high_intent_assignee_id || campaignRow.created_by!,
            title: `AI筛出${finalTier === 'A' ? '高' : '中'}意向：${custRow.company_name}`,
            due_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
            priority: finalTier === 'A' ? 'high' : 'medium',
            status: 'todo',
            remark: aiSummary.summary,
          });
        }
      }

      // 空号自动归档（仅勾选开关时生效）
      if (event.disposition === 'invalid_number' && campaignRow?.auto_archive_invalid && custRow.pool_status === 'in_pool') {
        custPatch.pool_status = 'invalid';
        await service.from('customer_pool_logs').insert({
          customer_id: custRow.id,
          pool_id: custRow.pool_id,
          action: 'mark_invalid',
          operator_id: campaignRow.created_by,
          reason: `AI 外呼任务「${campaignRow.name}」检测到空号停机，自动归档无效`,
        });
      }

      await service.from('customers').update(custPatch).eq('id', custRow.id);
    }

    // 明确拒绝自动写入 DNC 黑名单
    if (event.disposition === 'rejected_dnc' && cleanPhone && !cleanPhone.includes('*')) {
      await service.from('call_dnc_blacklist').upsert(
        {
          phone: cleanPhone,
          customer_id: custRow?.id ?? null,
          company_name: companyName,
          source: 'ai_opt_out',
          reason: 'AI 外呼识别客户明确拒绝/要求勿扰',
          added_by: null,
        },
        { onConflict: 'phone' },
      );
    }

    // 更新任务明细与统计
    if (targetRow) {
      const targetStatus =
        event.disposition === 'no_answer'
          ? 'no_answer'
          : event.disposition === 'invalid_number'
            ? 'failed'
            : 'completed';
      await service
        .from('outbound_campaign_targets')
        .update({
          status: targetStatus,
          attempt_count: (targetRow.attempt_count || 0) + 1,
          last_call_id: savedCall.id,
          last_disposition: event.disposition,
          detected_tier: finalTier,
          ai_summary_text: aiSummary.summary,
          last_called_at: nowIso,
          updated_at: nowIso,
        })
        .eq('id', targetRow.id);
    }
    if (campaignRow) {
      const { data: allTargets } = await service
        .from('outbound_campaign_targets')
        .select('status, detected_tier, last_disposition')
        .eq('campaign_id', campaignRow.id);
      const list = (allTargets ?? []) as Array<{ status: string; detected_tier: string | null; last_disposition: string | null }>;
      const completed = list.filter((t) => ['completed', 'no_answer', 'failed', 'skipped_dnc'].includes(t.status)).length;
      const connected = list.filter((t) => t.status === 'completed').length;
      const highIntent = list.filter((t) => t.detected_tier === 'A' || t.detected_tier === 'B').length;
      const nextCampStatus = completed >= list.length && list.length > 0 ? 'completed' : campaignRow.status;
      await service
        .from('outbound_campaigns')
        .update({
          completed_count: completed,
          connected_count: connected,
          high_intent_count: highIntent,
          status: nextCampStatus,
          completed_at: nextCampStatus === 'completed' ? nowIso : null,
          updated_at: nowIso,
        })
        .eq('id', campaignRow.id);
    }

    return savedCall;
  }

  // --- Local JSON 模式 ---
  return withLocalDb(async (db) => {
    db.call_records = db.call_records ?? [];
    const existing = db.call_records.find((r) => r.external_call_id === event.external_call_id);
    if (existing && existing.status === 'completed' && existing.disposition !== null && existing.ai_summary !== null) {
      return existing;
    }

    const target = (db.outbound_campaign_targets ?? []).find(
      (t) => t.id === (event.campaign_target_id || existing?.campaign_target_id),
    ) ?? null;
    const camp = (db.outbound_campaigns ?? []).find(
      (c) => c.id === (event.campaign_id || existing?.campaign_id || target?.campaign_id),
    ) ?? null;
    const cust = db.customers.find((c) => c.id === (event.customer_id || existing?.customer_id || target?.customer_id)) ?? null;
    const companyName = cust?.company_name || existing?.company_name || target?.company_name || '未知企业';
    const detectedTier =
      event.detected_tier ??
      (event.disposition === 'interested_a' ? 'A' : event.disposition === 'interested_b' ? 'B' : event.disposition === 'low_c' ? 'C' : event.disposition === 'no_interest_d' || event.disposition === 'rejected_dnc' ? 'D' : null);

    const aiSummary = await buildCallAiSummary(companyName, event.disposition, event.duration_sec, event.transcript, detectedTier);
    const authorId = existing?.operator_id || fallbackOperatorId || camp?.created_by || cust?.owner_id || null;
    let followupId = existing?.followup_id ?? null;

    if (cust && authorId && !followupId && event.disposition !== 'no_answer') {
      const fwId = crypto.randomUUID();
      db.customer_followups.push({
        id: fwId,
        customer_id: cust.id,
        author_id: authorId,
        follow_type: 'phone',
        content: `${event.call_mode === 'ai_bot' ? '【AI 外呼】' : '【人工外呼】'}${aiSummary.summary}`,
        next_follow_at: null,
        is_public_summary: event.call_mode === 'ai_bot' || cust.pool_status === 'in_pool',
        created_at: nowIso,
      });
      followupId = fwId;
    }

    let saved: CallRecord;
    if (existing) {
      Object.assign(existing, {
        status: event.status,
        disposition: event.disposition,
        duration_sec: event.duration_sec,
        transcript: event.transcript,
        ai_summary: aiSummary,
        detected_tier: aiSummary.suggested_tier ?? detectedTier,
        followup_id: followupId,
        ended_at: event.ended_at || nowIso,
        updated_at: nowIso,
      });
      saved = existing;
    } else {
      saved = {
        id: crypto.randomUUID(),
        external_call_id: event.external_call_id,
        provider_type: event.provider_type,
        direction: event.direction,
        call_mode: event.call_mode,
        campaign_id: camp?.id ?? null,
        campaign_target_id: target?.id ?? null,
        customer_id: cust?.id ?? null,
        contact_id: target?.contact_id ?? null,
        operator_id: authorId,
        company_name: companyName,
        contact_name: target?.contact_name ?? null,
        phone_masked: maskedPhone,
        caller_number: null,
        status: event.status,
        disposition: event.disposition,
        duration_sec: event.duration_sec,
        recording_url: event.recording_url ?? null,
        transcript: event.transcript,
        ai_summary: aiSummary,
        detected_tier: aiSummary.suggested_tier ?? detectedTier,
        followup_id: followupId,
        started_at: nowIso,
        ended_at: event.ended_at || nowIso,
        created_at: nowIso,
        updated_at: nowIso,
      };
      db.call_records.unshift(saved);
    }

    const finalTier = aiSummary.suggested_tier ?? detectedTier;
    if (cust) {
      if (event.disposition !== 'no_answer' && event.disposition !== 'invalid_number') {
        cust.last_follow_at = nowIso;
        if (!cust.first_follow_at) cust.first_follow_at = nowIso;
      }
      if (finalTier) cust.tier = finalTier;
      if (aiSummary.intended_products.length > 0) {
        cust.intended_products = Array.from(new Set([...(cust.intended_products ?? []), ...aiSummary.intended_products]));
      }
      const tags = new Set(cust.ai_tags ?? []);
      if (finalTier === 'A') tags.add('AI筛出高意向');
      if (finalTier === 'B') tags.add('AI筛出中意向');
      if (event.disposition === 'invalid_number') tags.add('空号停机');
      if (event.disposition === 'rejected_dnc') tags.add('明确拒绝勿扰');
      cust.ai_tags = Array.from(tags);
      cust.ai_reason = aiSummary.summary;
      if (camp && (finalTier === 'A' || finalTier === 'B')) {
        if (camp.high_intent_action === 'auto_assign' && camp.high_intent_assignee_id && cust.pool_status === 'in_pool') {
          cust.pool_status = 'claimed';
          cust.owner_id = camp.high_intent_assignee_id;
          cust.claimed_at = nowIso;
        } else if (camp.high_intent_action === 'create_task' && (camp.high_intent_assignee_id || camp.created_by)) {
          db.crm_tasks.push({
            id: crypto.randomUUID(),
            customer_id: cust.id,
            opportunity_id: null,
            assignee_id: camp.high_intent_assignee_id || camp.created_by!,
            title: `AI筛出${finalTier === 'A' ? '高' : '中'}意向：${cust.company_name}`,
            due_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
            priority: finalTier === 'A' ? 'high' : 'medium',
            status: 'todo',
            completed_at: null,
            remark: aiSummary.summary,
            created_at: nowIso,
            updated_at: nowIso,
          });
        }
      }
      if (event.disposition === 'invalid_number' && camp?.auto_archive_invalid && cust.pool_status === 'in_pool') {
        cust.pool_status = 'invalid';
      }
      cust.updated_at = nowIso;
    }

    if (event.disposition === 'rejected_dnc' && cleanPhone && !cleanPhone.includes('*')) {
      db.call_dnc_blacklist = db.call_dnc_blacklist ?? [];
      if (!db.call_dnc_blacklist.some((d) => d.phone === cleanPhone)) {
        db.call_dnc_blacklist.push({
          id: crypto.randomUUID(),
          phone: cleanPhone,
          customer_id: cust?.id ?? null,
          company_name: companyName,
          source: 'ai_opt_out',
          reason: 'AI 外呼识别客户明确拒绝/要求勿扰',
          added_by: null,
          created_at: nowIso,
        });
      }
    }

    if (target) {
      target.status = event.disposition === 'no_answer' ? 'no_answer' : event.disposition === 'invalid_number' ? 'failed' : 'completed';
      target.attempt_count = (target.attempt_count || 0) + 1;
      target.last_call_id = saved.id;
      target.last_disposition = event.disposition;
      target.detected_tier = finalTier;
      target.ai_summary_text = aiSummary.summary;
      target.last_called_at = nowIso;
      target.updated_at = nowIso;
    }
    if (camp) {
      const list = (db.outbound_campaign_targets ?? []).filter((t) => t.campaign_id === camp.id);
      camp.completed_count = list.filter((t) => ['completed', 'no_answer', 'failed', 'skipped_dnc'].includes(t.status)).length;
      camp.connected_count = list.filter((t) => t.status === 'completed').length;
      camp.high_intent_count = list.filter((t) => t.detected_tier === 'A' || t.detected_tier === 'B').length;
      if (camp.completed_count >= list.length && list.length > 0) {
        camp.status = 'completed';
        camp.completed_at = nowIso;
      }
      camp.updated_at = nowIso;
    }
    return saved;
  }, true);
}

// =============================================================================
// 8. 高意向筛出池、通话记录与统计概览
// =============================================================================
export async function listHighIntentLeads(
  user: UserProfile,
  params: { tier?: string; pool_id?: string; only_in_pool?: boolean },
): Promise<HighIntentLeadItem[]> {
  assertOutboundViewRole(user);

  const build = (
    calls: CallRecord[],
    customers: Customer[],
    pools: CustomerPool[],
    teams: SalesTeam[],
    users: UserProfile[],
    contacts: CustomerContact[],
  ): HighIntentLeadItem[] => {
    const poolMap = new Map(pools.map((p) => [p.id, p]));
    const uMap = new Map(users.map((u) => [u.id, u.full_name]));
    const scope = resolveManagedTeamScope(user, teams, users);
    const seen = new Set<string>();
    const out: HighIntentLeadItem[] = [];

    const sortedCalls = [...calls]
      .filter((c) => c.customer_id && (c.detected_tier === 'A' || c.detected_tier === 'B'))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));

    for (const call of sortedCalls) {
      if (!call.customer_id || seen.has(call.customer_id)) continue;
      const cust = customers.find((c) => c.id === call.customer_id && !c.deleted_at);
      if (!cust) continue;
      if (params.only_in_pool !== false && cust.pool_status !== 'in_pool') continue;
      if (params.pool_id && cust.pool_id !== params.pool_id) continue;
      if (params.tier && call.detected_tier !== params.tier) continue;
      const pool = poolMap.get(cust.pool_id);
      if (!isTopAdmin(user.role)) {
        if (cust.pool_status === 'in_pool') {
          if (!pool || !canViewPool(user, pool, teams)) continue;
        } else if (!cust.owner_id || !scope.memberIds.has(cust.owner_id)) {
          continue;
        }
      }
      seen.add(cust.id);
      const pc = contacts.find((ct) => ct.customer_id === cust.id && ct.is_primary) ?? contacts.find((ct) => ct.customer_id === cust.id);
      out.push({
        customer_id: cust.id,
        company_name: cust.company_name,
        pool_id: cust.pool_id,
        pool_name: pool?.name ?? '',
        pool_status: cust.pool_status,
        owner_id: cust.owner_id,
        owner_name: cust.owner_id ? (uMap.get(cust.owner_id) ?? null) : null,
        tier: call.detected_tier ?? cust.tier,
        intended_products: cust.intended_products ?? [],
        contact_name: pc?.name ?? call.contact_name ?? null,
        phone_masked: call.phone_masked,
        can_claim: cust.pool_status === 'in_pool' && Boolean(pool && canViewPool(user, pool, teams)),
        latest_call_id: call.id,
        latest_call_mode: call.call_mode,
        latest_duration_sec: call.duration_sec,
        latest_disposition: call.disposition,
        latest_ai_summary: call.ai_summary,
        latest_transcript: call.transcript ?? [],
        latest_called_at: call.created_at,
      });
    }
    return out;
  };

  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const [callRes, custRes, poolRes, teamRes, userRes, ctRes] = await Promise.all([
      service.from('call_records').select('*').in('detected_tier', ['A', 'B']).order('created_at', { ascending: false }).limit(300),
      service.from('customers').select('*').is('deleted_at', null),
      service.from('customer_pools').select('*'),
      service.from('sales_teams').select('*'),
      service.from('user_profiles').select('id, full_name, role, team_id, is_active'),
      service.from('customer_contacts').select('*'),
    ]);
    return build(
      (callRes.data ?? []) as CallRecord[],
      (custRes.data ?? []) as Customer[],
      (poolRes.data ?? []) as CustomerPool[],
      (teamRes.data ?? []) as SalesTeam[],
      (userRes.data ?? []) as UserProfile[],
      (ctRes.data ?? []) as CustomerContact[],
    );
  }
  return withLocalDb((db) =>
    build(db.call_records ?? [], db.customers, db.customer_pools, db.sales_teams ?? [], db.user_profiles, db.customer_contacts),
  );
}

export async function listCallRecords(
  user: UserProfile,
  params: { customer_id?: string; campaign_id?: string; tier?: string; call_mode?: string },
): Promise<CallRecord[]> {
  assertOutboundViewRole(user);
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    let q = service.from('call_records').select('*').order('created_at', { ascending: false }).limit(200);
    if (params.customer_id) q = q.eq('customer_id', params.customer_id);
    if (params.campaign_id) q = q.eq('campaign_id', params.campaign_id);
    if (params.tier) q = q.eq('detected_tier', params.tier);
    if (params.call_mode) q = q.eq('call_mode', params.call_mode);
    const [{ data: rows }, { data: users }, { data: camps }, { data: teams }] = await Promise.all([
      q,
      service.from('user_profiles').select('id, full_name, role, team_id, is_active'),
      service.from('outbound_campaigns').select('id, name'),
      service.from('sales_teams').select('*'),
    ]);
    const userList = (users ?? []) as UserProfile[];
    const uMap = new Map(userList.map((u) => [u.id, u.full_name]));
    const cMap = new Map(((camps ?? []) as Array<{ id: string; name: string }>).map((c) => [c.id, c.name]));
    const scope = resolveManagedTeamScope(user, (teams ?? []) as SalesTeam[], userList);
    return ((rows ?? []) as CallRecord[])
      .filter((r) => isTopAdmin(user.role) || (r.operator_id && scope.memberIds.has(r.operator_id)) || r.call_mode === 'ai_bot')
      .map((r) => ({
        ...r,
        operator_name: r.operator_id ? (uMap.get(r.operator_id) ?? null) : null,
        campaign_name: r.campaign_id ? (cMap.get(r.campaign_id) ?? null) : null,
      }));
  }
  return withLocalDb((db) => {
    const uMap = new Map(db.user_profiles.map((u) => [u.id, u.full_name]));
    const cMap = new Map((db.outbound_campaigns ?? []).map((c) => [c.id, c.name]));
    const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
    return (db.call_records ?? [])
      .filter((r) => {
        if (params.customer_id && r.customer_id !== params.customer_id) return false;
        if (params.campaign_id && r.campaign_id !== params.campaign_id) return false;
        if (params.tier && r.detected_tier !== params.tier) return false;
        if (params.call_mode && r.call_mode !== params.call_mode) return false;
        if (!isTopAdmin(user.role) && r.call_mode !== 'ai_bot' && (!r.operator_id || !scope.memberIds.has(r.operator_id))) return false;
        return true;
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((r) => ({
        ...r,
        operator_name: r.operator_id ? (uMap.get(r.operator_id) ?? null) : null,
        campaign_name: r.campaign_id ? (cMap.get(r.campaign_id) ?? null) : null,
      }));
  });
}

export async function getOutboundOverviewStats(user: UserProfile): Promise<OutboundOverviewStats> {
  assertOutboundViewRole(user);
  const cfg = await getStoredOutboundConfig();
  const adapter = getOutboundAdapter(cfg.provider_type);
  const [calls, camps, dnc, highInPool] = await Promise.all([
    listCallRecords(user, {}),
    listOutboundCampaigns(user),
    listDncBlacklist(user),
    listHighIntentLeads(user, { only_in_pool: true }),
  ]);
  const totalCalls = calls.length;
  const connectedCalls = calls.filter((c) => c.status === 'completed' && c.duration_sec > 0).length;
  const highIntentCount = calls.filter((c) => c.detected_tier === 'A' || c.detected_tier === 'B').length;
  return {
    provider_type: cfg.provider_type,
    provider_label: OUTBOUND_PROVIDER_LABELS[cfg.provider_type] ?? adapter.displayName,
    is_placeholder: adapter.isPlaceholder,
    enabled: Boolean(cfg.enabled),
    total_calls: totalCalls,
    connected_calls: connectedCalls,
    connect_rate: totalCalls > 0 ? Math.round((connectedCalls / totalCalls) * 100) : 0,
    high_intent_count: highIntentCount,
    high_intent_in_pool_count: highInPool.length,
    running_campaigns_count: camps.filter((c) => c.status === 'running').length,
    dnc_count: dnc.length,
  };
}
