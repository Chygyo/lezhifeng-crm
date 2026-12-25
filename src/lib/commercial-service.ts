import crypto from 'node:crypto';
import { HttpError } from './auth';
import { withLocalDb, type LocalDbState } from './local-db';
import { maskPhone, normalizeCompanyName, normalizeCreditCode, normalizePhone, toCsvRow } from './mask';
import { createSupabaseDataClient, createSupabaseServiceClient, isSupabaseConfigured } from './supabase/server';
import { canViewPool, computeMemberPoolLimit, resolveManagedTeamScope, type ManagedTeamScope } from './team-scope';
import {
  OPP_STAGE_LABELS,
  OPP_STAGE_PROBABILITY,
  POOL_STATUS_LABELS,
  STAGE_LABELS,
  type AnalyticsData,
  type AppRole,
  type BoundWechatGroup,
  type Contract,
  type ContractItem,
  type ContractStatus,
  type CrmTask,
  type Customer,
  type Customer360Data,
  type CustomerContact,
  type CustomerFollowup,
  type CustomerPool,
  type CustomerPoolLog,
  type CustomerStage,
  type CustomerTier,
  type EntitlementSnapshot,
  type GlobalSearchHit,
  type ImportBatchRecord,
  type Opportunity,
  type OpportunityStage,
  type PaymentMethod,
  type PaymentRecord,
  type ProductSku,
  type SalesTeam,
  type Subscription,
  type SubscriptionStatus,
  type TaskPriority,
  type TaxBureauStatus,
  type UserProfile,
} from './types';

function uMap(db: LocalDbState) {
  return new Map(db.user_profiles.map((u) => [u.id, u]));
}
function cMap(db: LocalDbState) {
  return new Map(db.customers.map((c) => [c.id, c]));
}
function pMap(db: LocalDbState) {
  return new Map(db.customer_pools.map((p) => [p.id, p]));
}
function canSeePlainWithScope(
  user: UserProfile,
  ownerId: string | null,
  scope?: ManagedTeamScope,
  opts?: { poolVisible?: boolean; maskPhoneInPool?: boolean },
): boolean {
  if (user.role === 'boss' || user.role === 'admin') return true;
  if (!ownerId) {
    if (opts?.poolVisible === false) return false;
    if (user.role === 'sales_manager') return true;
    return opts?.maskPhoneInPool === false;
  }
  if (user.role === 'sales_manager') {
    return scope ? scope.memberIds.has(ownerId) : ownerId === user.id;
  }
  return ownerId === user.id;
}
function isManager(user: UserProfile): boolean {
  return user.role === 'boss' || user.role === 'admin' || user.role === 'sales_manager';
}
function isCompanyAdmin(user: UserProfile): boolean {
  return user.role === 'boss' || user.role === 'admin';
}
function assertCustomerPoolVisibleForManager(
  user: UserProfile,
  ownerId: string | null,
  pool: CustomerPool | undefined,
  teams: SalesTeam[],
  actionDesc: string,
) {
  if (user.role === 'sales_manager' && !ownerId && pool && !canViewPool(user, pool, teams)) {
    throw new HttpError(403, 'POOL_FORBIDDEN', `无权${actionDesc}其他销售团队专属客户池内的客户`);
  }
}
async function loadSupabaseTeamScope(
  supabase: ReturnType<typeof createSupabaseDataClient>,
  user: UserProfile,
): Promise<{
  teams: SalesTeam[];
  users: Array<Pick<UserProfile, 'id' | 'full_name' | 'role' | 'team_id' | 'department' | 'is_active'>>;
  scope: ManagedTeamScope;
}> {
  const [teamsRes, usersRes] = await Promise.all([
    supabase.from('sales_teams').select('*'),
    supabase.from('user_profiles').select('id, full_name, role, team_id, department, is_active'),
  ]);
  const teams = (teamsRes.data ?? []) as SalesTeam[];
  const users = (usersRes.data ?? []) as Array<Pick<UserProfile, 'id' | 'full_name' | 'role' | 'team_id' | 'department' | 'is_active'>>;
  return { teams, users, scope: resolveManagedTeamScope(user, teams, users) };
}
function assertCustomerOwnedBySalesOrManager(
  user: UserProfile,
  ownerId: string | null,
  poolStatus: string,
  scope?: ManagedTeamScope,
) {
  if (isCompanyAdmin(user) || user.role === 'finance') return;
  if (user.role === 'sales_manager') {
    if (!ownerId || (scope && scope.memberIds.has(ownerId))) return;
    throw new HttpError(403, 'TEAM_FORBIDDEN', '无权操作其他销售团队的客户');
  }
  if (user.role === 'sales' && ownerId === user.id && (poolStatus === 'claimed' || poolStatus === 'protected')) return;
  throw new HttpError(403, 'FORBIDDEN', '仅客户当前负责人或管理层可执行此操作');
}
function assertTeamOwnerAccess(
  user: UserProfile,
  ownerId: string | null | undefined,
  scope: ManagedTeamScope,
  actionDesc: string,
) {
  if (isCompanyAdmin(user)) return;
  if (user.role === 'sales_manager') {
    if (!ownerId || scope.memberIds.has(ownerId)) return;
    throw new HttpError(403, 'TEAM_FORBIDDEN', `无权${actionDesc}其他销售团队的数据`);
  }
  if (ownerId !== user.id) {
    throw new HttpError(403, 'FORBIDDEN', `仅负责人或管理层可${actionDesc}`);
  }
}

function enrichSub(sub: Subscription, companyName?: string): Subscription {
  const daysLeft = Math.ceil((new Date(sub.end_at).getTime() - Date.now()) / 86_400_000);
  const quotaRatio = sub.quota_total > 0 ? sub.quota_used / sub.quota_total : 0;
  return {
    ...sub,
    company_name: companyName ?? sub.company_name,
    days_until_expire: daysLeft,
    is_expiring_soon: (sub.status === 'active' || sub.status === 'trial') && daysLeft <= 30,
    is_quota_low: (sub.status === 'active' || sub.status === 'trial') && quotaRatio >= 0.85,
  };
}

function buildSnapshotFromRows(cust: { id: string; tenant_id: string; company_name: string }, subs: Subscription[]): EntitlementSnapshot {
  const activeSubs = subs.filter((s) => s.status === 'active' || s.status === 'trial' || s.status === 'grace');
  const menuSet = new Set<string>();
  activeSubs.forEach((s) => s.menu_codes.forEach((m) => menuSet.add(m)));
  const grantedMenus = Array.from(menuSet);
  return {
    tenant_id: cust.tenant_id,
    customer_id: cust.id,
    company_name: cust.company_name,
    generated_at: new Date().toISOString(),
    active_products: activeSubs.map((s) => ({
      product_code: s.product_code,
      sku_code: s.sku_code,
      product_name: s.product_name,
      status: s.status,
      end_at: s.end_at,
      quota_remaining: Math.max(s.quota_total - s.quota_used, 0),
      quota_unit: s.quota_unit,
    })),
    granted_menu_codes: grantedMenus,
    has_bookkeeping_access: grantedMenus.includes('bookkeeping_ledger'),
    has_ai_invoice_access: grantedMenus.includes('ai_invoice_issue'),
  };
}

// =============================================================================
// 0. 全局快捷搜索（企业名 / 税号 / 手机号，严格按权限脱敏）
// =============================================================================
export async function globalSearchCustomers(user: UserProfile, query: string): Promise<GlobalSearchHit[]> {
  const kw = query.trim();
  if (kw.length < 1) return [];
  if (user.role === 'finance') {
    throw new HttpError(403, 'FORBIDDEN', '财务角色暂不支持全局客户池搜索');
  }

  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const [{ scope, teams }, poolsRes, custRes] = await Promise.all([
      loadSupabaseTeamScope(service, user),
      service.from('customer_pools').select('*'),
      service
        .from('customers')
        .select('id, pool_id, company_name, credit_code, pool_status, owner_id, city')
        .is('deleted_at', null)
        .or(`company_name.ilike.%${kw}%,credit_code.ilike.%${kw}%`)
        .limit(30),
    ]);
    const pools = (poolsRes.data ?? []) as CustomerPool[];
    const poolById = new Map(pools.map((p) => [p.id, p]));
    const visiblePoolIds = new Set(pools.filter((p) => canViewPool(user, p, teams)).map((p) => p.id));
    const list = ((custRes.data ?? []) as Array<{ id: string; pool_id: string; company_name: string; credit_code: string | null; pool_status: Customer['pool_status']; owner_id: string | null; city: string | null }>)
      .filter((c) => {
        if ((c.pool_status === 'in_pool' || !c.owner_id) && !visiblePoolIds.has(c.pool_id)) return false;
        return true;
      })
      .slice(0, 12);
    const ids = list.map((c) => c.id);
    const ownerIds = Array.from(new Set(list.map((c) => c.owner_id).filter((x): x is string => Boolean(x))));
    const [ctRes, upRes] = await Promise.all([
      ids.length ? service.from('customer_contacts').select('customer_id, phone, is_primary').in('customer_id', ids) : { data: [] },
      ownerIds.length ? service.from('user_profiles').select('id, full_name').in('id', ownerIds) : { data: [] },
    ]);
    const ownerMap = new Map(((upRes.data ?? []) as Array<{ id: string; full_name: string }>).map((u) => [u.id, u.full_name]));
    return list.map((c) => {
      const cts = ((ctRes.data ?? []) as Array<{ customer_id: string; phone: string | null; is_primary: boolean }>).filter((x) => x.customer_id === c.id);
      const primary = cts.find((x) => x.is_primary) ?? cts[0];
      const pool = poolById.get(c.pool_id);
      const allowPlain = canSeePlainWithScope(user, c.owner_id, scope, {
        poolVisible: visiblePoolIds.has(c.pool_id),
        maskPhoneInPool: pool?.mask_phone_in_pool,
      });
      const phone = primary?.phone ? (allowPlain ? primary.phone : maskPhone(primary.phone)) : null;
      return {
        id: c.id,
        company_name: c.company_name,
        credit_code: c.credit_code,
        pool_status: c.pool_status,
        owner_name: c.owner_id ? (ownerMap.get(c.owner_id) ?? null) : null,
        phone_masked: phone,
        city: c.city,
      };
    });
  }

  return withLocalDb((db) => {
    const users = uMap(db);
    const pools = pMap(db);
    const teams = db.sales_teams ?? [];
    const scope = resolveManagedTeamScope(user, teams, db.user_profiles);
    const visiblePoolIds = new Set(db.customer_pools.filter((p) => canViewPool(user, p, teams)).map((p) => p.id));
    const lower = kw.toLowerCase();
    return db.customers
      .filter((c) => {
        if (c.deleted_at) return false;
        if ((c.pool_status === 'in_pool' || !c.owner_id) && !visiblePoolIds.has(c.pool_id)) return false;
        const pool = pools.get(c.pool_id);
        const allowPlain = canSeePlainWithScope(user, c.owner_id, scope, {
          poolVisible: visiblePoolIds.has(c.pool_id),
          maskPhoneInPool: pool?.mask_phone_in_pool,
        });
        const pc = db.customer_contacts.find((ct) => ct.customer_id === c.id && ct.is_primary) ?? db.customer_contacts.find((ct) => ct.customer_id === c.id);
        const phoneMatch = Boolean(allowPlain && pc?.phone?.includes(kw));
        return (
          c.company_name.toLowerCase().includes(lower) ||
          (c.credit_code?.toLowerCase().includes(lower) ?? false) ||
          phoneMatch
        );
      })
      .slice(0, 12)
      .map((c) => {
        const pc = db.customer_contacts.find((ct) => ct.customer_id === c.id && ct.is_primary) ?? db.customer_contacts.find((ct) => ct.customer_id === c.id);
        const pool = pools.get(c.pool_id);
        const allowPlain = canSeePlainWithScope(user, c.owner_id, scope, {
          poolVisible: visiblePoolIds.has(c.pool_id),
          maskPhoneInPool: pool?.mask_phone_in_pool,
        });
        return {
          id: c.id,
          company_name: c.company_name,
          credit_code: c.credit_code,
          pool_status: c.pool_status,
          owner_name: c.owner_id ? (users.get(c.owner_id)?.full_name ?? null) : null,
          phone_masked: pc?.phone ? (allowPlain ? pc.phone : maskPhone(pc.phone)) : null,
          city: c.city,
        };
      });
  });
}

// =============================================================================
// 1. 客户 360° 全景档案 & 多联系人管理（严格 IDOR 防护）
// =============================================================================
export async function getCustomer360(user: UserProfile, customerId: string): Promise<Customer360Data> {
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { data: cust } = await service.from('customers').select('*').eq('id', customerId).is('deleted_at', null).maybeSingle();
    if (!cust) throw new HttpError(404, 'NOT_FOUND', '客户不存在');

    const c = cust as Customer;
    const [{ scope, teams }, poolRes] = await Promise.all([
      loadSupabaseTeamScope(service, user),
      service.from('customer_pools').select('*').eq('id', c.pool_id).maybeSingle(),
    ]);
    const pool = (poolRes.data ?? null) as CustomerPool | null;
    const poolVisible = pool ? canViewPool(user, pool, teams) : isCompanyAdmin(user);
    if ((c.pool_status === 'in_pool' || !c.owner_id) && !poolVisible) {
      throw new HttpError(403, 'POOL_FORBIDDEN', '无权查看其他销售团队专属客户池内的客户');
    }
    const inScope = isCompanyAdmin(user) || user.role === 'finance' || (user.role === 'sales_manager' ? (!c.owner_id ? poolVisible : scope.memberIds.has(c.owner_id)) : c.owner_id === user.id);
    const fullAccess = inScope;
    const plainAllowed = canSeePlainWithScope(user, c.owner_id, scope, {
      poolVisible,
      maskPhoneInPool: pool?.mask_phone_in_pool,
    });
    const canEdit = isCompanyAdmin(user) || (user.role === 'sales_manager' ? (!c.owner_id ? poolVisible : scope.memberIds.has(c.owner_id)) : c.owner_id === user.id);

    const [ownerRes, ctRes, fwRes, logRes] = await Promise.all([
      c.owner_id ? service.from('user_profiles').select('full_name').eq('id', c.owner_id).maybeSingle() : { data: null },
      service.from('customer_contacts').select('*').eq('customer_id', c.id),
      service.from('customer_followups').select('*').eq('customer_id', c.id).order('created_at', { ascending: false }),
      service.from('customer_pool_logs').select('*').eq('customer_id', c.id).order('created_at', { ascending: false }).limit(20),
    ]);

    const contacts = ((ctRes.data ?? []) as CustomerContact[]).map((ct) => ({
      ...ct,
      phone: ct.phone ? (plainAllowed ? ct.phone : maskPhone(ct.phone)) : null,
      is_phone_masked: Boolean(ct.phone && !plainAllowed),
    }));
    const followups = ((fwRes.data ?? []) as CustomerFollowup[]).filter((f) => fullAccess || f.is_public_summary);
    const poolLogs = fullAccess ? ((logRes.data ?? []) as CustomerPoolLog[]) : [];

    if (!fullAccess) {
      return {
        customer: { ...c, pool_name: pool?.name ?? '', owner_name: ownerRes.data?.full_name ?? null, is_phone_masked: !plainAllowed, can_edit: false },
        contacts,
        followups,
        pool_logs: [],
        opportunities: [],
        contracts: [],
        subscriptions: [],
        wechat_groups: [],
        tasks: [],
        entitlement_snapshot: null,
      };
    }

    const [oppRes, conRes, subRes, grpRes, taskRes] = await Promise.all([
      service.from('opportunities').select('*').eq('customer_id', c.id).order('updated_at', { ascending: false }),
      service.from('contracts').select('*').eq('customer_id', c.id).order('created_at', { ascending: false }),
      service.from('subscriptions').select('*').eq('customer_id', c.id),
      service.from('bound_wechat_groups').select('*').eq('customer_id', c.id),
      service.from('crm_tasks').select('*').eq('customer_id', c.id).order('due_at', { ascending: true }),
    ]);

    const subs = ((subRes.data ?? []) as Subscription[]).map((s) => enrichSub(s, c.company_name));
    return {
      customer: { ...c, pool_name: pool?.name ?? '', owner_name: ownerRes.data?.full_name ?? null, is_phone_masked: !plainAllowed, can_edit: canEdit },
      contacts,
      followups,
      pool_logs: poolLogs,
      opportunities: (oppRes.data ?? []) as Opportunity[],
      contracts: (conRes.data ?? []) as Contract[],
      subscriptions: subs,
      wechat_groups: (grpRes.data ?? []) as BoundWechatGroup[],
      tasks: (taskRes.data ?? []) as CrmTask[],
      entitlement_snapshot: buildSnapshotFromRows(c, subs),
    };
  }

  return withLocalDb((db) => {
    const cust = db.customers.find((c) => c.id === customerId && !c.deleted_at);
    if (!cust) throw new HttpError(404, 'NOT_FOUND', '客户不存在');

    const users = uMap(db);
    const pools = pMap(db);
    const teams = db.sales_teams ?? [];
    const pool = pools.get(cust.pool_id);
    const poolVisible = pool ? canViewPool(user, pool, teams) : isCompanyAdmin(user);
    if ((cust.pool_status === 'in_pool' || !cust.owner_id) && !poolVisible) {
      throw new HttpError(403, 'POOL_FORBIDDEN', '无权查看其他销售团队专属客户池内的客户');
    }
    const scope = resolveManagedTeamScope(user, teams, db.user_profiles);
    const plainAllowed = canSeePlainWithScope(user, cust.owner_id, scope, {
      poolVisible,
      maskPhoneInPool: pool?.mask_phone_in_pool,
    });
    const fullAccess =
      isCompanyAdmin(user) ||
      user.role === 'finance' ||
      (user.role === 'sales_manager' ? (!cust.owner_id ? poolVisible : scope.memberIds.has(cust.owner_id)) : cust.owner_id === user.id);
    const canEdit =
      isCompanyAdmin(user) ||
      (user.role === 'sales_manager' ? (!cust.owner_id ? poolVisible : scope.memberIds.has(cust.owner_id)) : cust.owner_id === user.id);

    const contacts = db.customer_contacts
      .filter((ct) => ct.customer_id === cust.id)
      .sort((a, b) => (a.is_primary === b.is_primary ? a.created_at.localeCompare(b.created_at) : a.is_primary ? -1 : 1))
      .map((ct) => ({
        ...ct,
        phone: ct.phone ? (plainAllowed ? ct.phone : maskPhone(ct.phone)) : null,
        is_phone_masked: Boolean(ct.phone && !plainAllowed),
      }));

    const followups = db.customer_followups
      .filter((f) => f.customer_id === cust.id && (plainAllowed || f.is_public_summary))
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((f) => ({ ...f, author_name: users.get(f.author_id)?.full_name ?? '未知' }));

    // 非负责人且非管理层/财务：严禁返回商业敏感数据（商机/合同/回款/任务/订阅/微信群/完整流转日志）
    if (!fullAccess) {
      return {
        customer: {
          ...cust,
          pool_name: pool?.name ?? '',
          owner_name: cust.owner_id ? (users.get(cust.owner_id)?.full_name ?? null) : null,
          is_phone_masked: !plainAllowed,
          can_edit: false,
        },
        contacts,
        followups,
        pool_logs: [],
        opportunities: [],
        contracts: [],
        subscriptions: [],
        wechat_groups: [],
        tasks: [],
        entitlement_snapshot: null,
      };
    }

    const poolLogs = db.customer_pool_logs
      .filter((l) => l.customer_id === cust.id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((l) => ({
        ...l,
        company_name: cust.company_name,
        pool_name: pools.get(l.pool_id)?.name ?? '',
        operator_name: l.operator_id ? (users.get(l.operator_id)?.full_name ?? null) : '系统自动任务',
        from_owner_name: l.from_owner_id ? (users.get(l.from_owner_id)?.full_name ?? null) : null,
        to_owner_name: l.to_owner_id ? (users.get(l.to_owner_id)?.full_name ?? null) : null,
      }));

    const opportunities = db.opportunities
      .filter((o) => o.customer_id === cust.id)
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .map((o) => ({ ...o, company_name: cust.company_name, owner_name: users.get(o.owner_id)?.full_name ?? '' }));

    const contracts = db.contracts
      .filter((c) => c.customer_id === cust.id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((c) => ({
        ...c,
        company_name: cust.company_name,
        owner_name: users.get(c.owner_id)?.full_name ?? '',
        payments: db.payment_records
          .filter((p) => p.contract_id === c.id)
          .sort((a, b) => b.paid_at.localeCompare(a.paid_at))
          .map((p) => ({ ...p, recorded_by_name: p.recorded_by ? (users.get(p.recorded_by)?.full_name ?? null) : null })),
      }));

    const subscriptions = db.subscriptions.filter((s) => s.customer_id === cust.id).map((s) => enrichSub(s, cust.company_name));
    const wechatGroups = db.bound_wechat_groups
      .filter((g) => g.customer_id === cust.id)
      .map((g) => ({ ...g, company_name: cust.company_name, bound_by_name: g.bound_by ? (users.get(g.bound_by)?.full_name ?? null) : null }));
    const tasks = db.crm_tasks
      .filter((t) => t.customer_id === cust.id)
      .sort((a, b) => a.due_at.localeCompare(b.due_at))
      .map((t) => ({ ...t, company_name: cust.company_name, assignee_name: users.get(t.assignee_id)?.full_name ?? '' }));

    return {
      customer: {
        ...cust,
        pool_name: pool?.name ?? '',
        owner_name: cust.owner_id ? (users.get(cust.owner_id)?.full_name ?? null) : null,
        is_phone_masked: !plainAllowed,
        can_edit: canEdit,
      },
      contacts,
      followups,
      pool_logs: poolLogs,
      opportunities,
      contracts,
      subscriptions,
      wechat_groups: wechatGroups,
      tasks,
      entitlement_snapshot: buildSnapshotFromRows(cust, subscriptions),
    };
  });
}

export async function updateCustomerProfile(
  user: UserProfile,
  customerId: string,
  patch: {
    company_name?: string;
    credit_code?: string | null;
    entity_type?: string | null;
    taxpayer_type?: string | null;
    intended_products?: string[];
    tier?: CustomerTier | null;
    stage?: CustomerStage;
    province?: string | null;
    city?: string | null;
    district?: string | null;
    lead_source?: string | null;
    custom_tags?: string[];
    ai_reason?: string | null;
  },
) {
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { data: curr } = await supabase.from('customers').select('*').eq('id', customerId).maybeSingle();
    if (!curr) throw new HttpError(404, 'NOT_FOUND', '客户不存在');
    const [{ scope, teams }, poolRes] = await Promise.all([
      loadSupabaseTeamScope(supabase, user),
      supabase.from('customer_pools').select('*').eq('id', curr.pool_id).maybeSingle(),
    ]);
    assertCustomerPoolVisibleForManager(user, curr.owner_id, (poolRes.data ?? undefined) as CustomerPool | undefined, teams, '编辑');
    assertTeamOwnerAccess(user, curr.owner_id, scope, '编辑客户资料');
    const updateBody: Record<string, unknown> = { ...patch };
    if (patch.credit_code !== undefined) updateBody.credit_code = normalizeCreditCode(patch.credit_code);
    const { data, error } = await supabase.from('customers').update(updateBody).eq('id', customerId).select('*').single();
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    if (patch.stage === 'won' && curr.pool_status === 'claimed') {
      const service = createSupabaseServiceClient();
      await service.from('customers').update({ pool_status: 'protected', reclaim_exempt: true, reclaim_exempt_reason: '客户阶段推进至已成交，自动重点保护', reclaim_warned_at: null }).eq('id', customerId);
      await service.from('customer_pool_logs').insert({ customer_id: customerId, pool_id: curr.pool_id, action: 'protect', operator_id: user.id, from_owner_id: curr.owner_id, to_owner_id: curr.owner_id, reason: '客户阶段推进至已成交，自动重点保护' });
    }
    return data as Customer;
  }

  return withLocalDb((db) => {
    const cust = db.customers.find((c) => c.id === customerId && !c.deleted_at);
    if (!cust) throw new HttpError(404, 'NOT_FOUND', '客户不存在');
    const teams = db.sales_teams ?? [];
    const pool = pMap(db).get(cust.pool_id);
    assertCustomerPoolVisibleForManager(user, cust.owner_id, pool, teams, '编辑');
    const scope = resolveManagedTeamScope(user, teams, db.user_profiles);
    assertTeamOwnerAccess(user, cust.owner_id, scope, '编辑客户资料');
    if (patch.credit_code !== undefined) {
      const code = normalizeCreditCode(patch.credit_code);
      if (code && db.customers.some((c) => c.id !== cust.id && !c.deleted_at && c.credit_code === code)) {
        throw new HttpError(409, 'DUPLICATE_CREDIT_CODE', '该统一社会信用代码已被其他客户占用');
      }
      cust.credit_code = code;
    }
    if (patch.company_name?.trim()) {
      cust.company_name = patch.company_name.trim();
      cust.normalized_company_name = normalizeCompanyName(cust.company_name);
    }
    if (patch.entity_type !== undefined) cust.entity_type = patch.entity_type;
    if (patch.taxpayer_type !== undefined) cust.taxpayer_type = patch.taxpayer_type;
    if (patch.intended_products !== undefined) cust.intended_products = patch.intended_products;
    if (patch.tier !== undefined) cust.tier = patch.tier;
    if (patch.province !== undefined) cust.province = patch.province;
    if (patch.city !== undefined) cust.city = patch.city;
    if (patch.district !== undefined) cust.district = patch.district;
    if (patch.lead_source !== undefined) cust.lead_source = patch.lead_source;
    if (patch.custom_tags !== undefined) cust.custom_tags = patch.custom_tags;
    if (patch.ai_reason !== undefined) cust.ai_reason = patch.ai_reason;
    const now = new Date().toISOString();
    if (patch.stage) {
      cust.stage = patch.stage;
      if (patch.stage === 'won' && cust.pool_status === 'claimed') {
        cust.pool_status = 'protected';
        cust.reclaim_exempt = true;
        cust.reclaim_exempt_reason = '客户阶段推进至已成交，自动重点保护';
        cust.reclaim_warned_at = null;
        // 补写审计日志（修复 P2 #9）
        db.customer_pool_logs.push({
          id: crypto.randomUUID(),
          customer_id: cust.id,
          pool_id: cust.pool_id,
          action: 'protect',
          operator_id: user.id,
          from_owner_id: cust.owner_id,
          to_owner_id: cust.owner_id,
          reason: '客户阶段推进至已成交，自动重点保护',
          cooldown_until: null,
          metadata: {},
          created_at: now,
        });
      }
    }
    cust.updated_at = now;
    return cust;
  }, true);
}

export async function upsertContact(
  user: UserProfile,
  customerId: string,
  input: { id?: string; name: string; role_title?: string | null; phone?: string | null; wechat_id?: string | null; is_primary?: boolean },
) {
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { data: cust } = await supabase.from('customers').select('owner_id, pool_id').eq('id', customerId).maybeSingle();
    if (!cust) throw new HttpError(404, 'NOT_FOUND', '客户不存在');
    const [{ scope, teams }, poolRes] = await Promise.all([
      loadSupabaseTeamScope(supabase, user),
      supabase.from('customer_pools').select('*').eq('id', cust.pool_id).maybeSingle(),
    ]);
    assertCustomerPoolVisibleForManager(user, cust.owner_id, (poolRes.data ?? undefined) as CustomerPool | undefined, teams, '维护联系人：');
    assertTeamOwnerAccess(user, cust.owner_id, scope, '维护联系人');
    if (input.is_primary) {
      await supabase.from('customer_contacts').update({ is_primary: false }).eq('customer_id', customerId);
    }
    if (input.id) {
      const { data, error } = await supabase
        .from('customer_contacts')
        .update({ name: input.name.trim(), role_title: input.role_title ?? null, phone: normalizePhone(input.phone), wechat_id: input.wechat_id ?? null, is_primary: input.is_primary })
        .eq('id', input.id)
        .eq('customer_id', customerId)
        .select('*')
        .single();
      if (error) throw new HttpError(400, 'DB_ERROR', error.message);
      return data;
    }
    const { data, error } = await supabase
      .from('customer_contacts')
      .insert({ customer_id: customerId, name: input.name.trim(), role_title: input.role_title ?? null, phone: normalizePhone(input.phone), wechat_id: input.wechat_id ?? null, is_primary: Boolean(input.is_primary) })
      .select('*')
      .single();
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    return data;
  }

  return withLocalDb((db) => {
    const cust = db.customers.find((c) => c.id === customerId && !c.deleted_at);
    if (!cust) throw new HttpError(404, 'NOT_FOUND', '客户不存在');
    const teams = db.sales_teams ?? [];
    assertCustomerPoolVisibleForManager(user, cust.owner_id, pMap(db).get(cust.pool_id), teams, '维护联系人：');
    const scope = resolveManagedTeamScope(user, teams, db.user_profiles);
    assertTeamOwnerAccess(user, cust.owner_id, scope, '维护联系人');
    const now = new Date().toISOString();
    if (input.is_primary) {
      db.customer_contacts.filter((ct) => ct.customer_id === customerId).forEach((ct) => { ct.is_primary = false; });
    }
    if (input.id) {
      const existing = db.customer_contacts.find((ct) => ct.id === input.id && ct.customer_id === customerId);
      if (!existing) throw new HttpError(404, 'NOT_FOUND', '联系人不存在');
      existing.name = input.name.trim();
      existing.role_title = input.role_title ?? null;
      existing.phone = normalizePhone(input.phone);
      existing.wechat_id = input.wechat_id ?? null;
      if (input.is_primary !== undefined) existing.is_primary = input.is_primary;
      existing.updated_at = now;
      return existing;
    }
    const created = {
      id: crypto.randomUUID(),
      customer_id: customerId,
      name: input.name.trim(),
      role_title: input.role_title ?? null,
      phone: normalizePhone(input.phone),
      wechat_id: input.wechat_id ?? null,
      is_primary: Boolean(input.is_primary),
      created_at: now,
      updated_at: now,
    };
    db.customer_contacts.push(created);
    return created;
  }, true);
}

export async function deleteContact(user: UserProfile, customerId: string, contactId: string) {
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { data: cust } = await supabase.from('customers').select('owner_id, pool_id').eq('id', customerId).maybeSingle();
    if (!cust) throw new HttpError(404, 'NOT_FOUND', '客户不存在');
    const [{ scope, teams }, poolRes] = await Promise.all([
      loadSupabaseTeamScope(supabase, user),
      supabase.from('customer_pools').select('*').eq('id', cust.pool_id).maybeSingle(),
    ]);
    assertCustomerPoolVisibleForManager(user, cust.owner_id, (poolRes.data ?? undefined) as CustomerPool | undefined, teams, '删除联系人：');
    assertTeamOwnerAccess(user, cust.owner_id, scope, '删除联系人');
    const { error } = await supabase.from('customer_contacts').delete().eq('id', contactId).eq('customer_id', customerId);
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    return;
  }

  return withLocalDb((db) => {
    const cust = db.customers.find((c) => c.id === customerId && !c.deleted_at);
    if (!cust) throw new HttpError(404, 'NOT_FOUND', '客户不存在');
    const teams = db.sales_teams ?? [];
    assertCustomerPoolVisibleForManager(user, cust.owner_id, pMap(db).get(cust.pool_id), teams, '删除联系人：');
    const scope = resolveManagedTeamScope(user, teams, db.user_profiles);
    assertTeamOwnerAccess(user, cust.owner_id, scope, '删除联系人');
    const idx = db.customer_contacts.findIndex((ct) => ct.id === contactId && ct.customer_id === customerId);
    if (idx === -1) throw new HttpError(404, 'NOT_FOUND', '联系人不存在');
    db.customer_contacts.splice(idx, 1);
  }, true);
}

// =============================================================================
// 2. 商机与销售漏斗
// =============================================================================
export async function listOpportunities(user: UserProfile, params: { stage?: string; owner_id?: string; keyword?: string }) {
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { scope, users } = await loadSupabaseTeamScope(supabase, user);
    if (params.owner_id && user.role === 'sales_manager' && !scope.memberIds.has(params.owner_id)) {
      throw new HttpError(403, 'TEAM_FORBIDDEN', '无权查看其他销售团队的商机');
    }
    let q = supabase.from('opportunities').select('*').order('updated_at', { ascending: false });
    if (isCompanyAdmin(user)) {
      // 全公司商机
    } else if (user.role === 'sales_manager') {
      q = q.in('owner_id', Array.from(scope.memberIds));
    } else {
      q = q.eq('owner_id', user.id);
    }
    if (params.owner_id) q = q.eq('owner_id', params.owner_id);
    if (params.stage && params.stage !== 'all') q = q.eq('stage', params.stage);
    const [oppRes, prodRes, custRes] = await Promise.all([
      q,
      supabase.from('products').select('*').eq('is_active', true),
      isCompanyAdmin(user)
        ? supabase.from('customers').select('id, company_name').is('deleted_at', null)
        : user.role === 'sales_manager'
          ? supabase.from('customers').select('id, company_name').in('owner_id', Array.from(scope.memberIds)).in('pool_status', ['claimed', 'protected']).is('deleted_at', null)
          : supabase.from('customers').select('id, company_name').eq('owner_id', user.id).in('pool_status', ['claimed', 'protected']).is('deleted_at', null),
    ]);
    const custOpts = (custRes.data ?? []) as Array<{ id: string; company_name: string }>;
    const cmap = new Map(custOpts.map((c) => [c.id, c.company_name]));
    const uNameMap = new Map(users.map((u) => [u.id, u.full_name]));
    const items = ((oppRes.data ?? []) as Opportunity[])
      .map((o) => ({ ...o, amount: Number(o.amount), company_name: cmap.get(o.customer_id) ?? '', owner_name: uNameMap.get(o.owner_id) ?? '' }))
      .filter((o) => !params.keyword?.trim() || `${o.title} ${o.company_name}`.toLowerCase().includes(params.keyword.trim().toLowerCase()));
    const open = items.filter((i) => i.stage !== 'won' && i.stage !== 'lost');
    return {
      items,
      products: (prodRes.data ?? []) as ProductSku[],
      customers_options: custOpts,
      summary: {
        total_amount: open.reduce((s, o) => s + o.amount, 0),
        weighted_amount: Math.round(open.reduce((s, o) => s + (o.amount * o.probability) / 100, 0)),
        won_amount: items.filter((i) => i.stage === 'won').reduce((s, o) => s + o.amount, 0),
        open_count: open.length,
      },
    };
  }

  return withLocalDb((db) => {
    const users = uMap(db);
    const custs = cMap(db);
    const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
    if (params.owner_id && user.role === 'sales_manager' && !scope.memberIds.has(params.owner_id)) {
      throw new HttpError(403, 'TEAM_FORBIDDEN', '无权查看其他销售团队的商机');
    }
    const kw = params.keyword?.trim().toLowerCase() || '';
    const items: Opportunity[] = db.opportunities
      .filter((o) => {
        if (!isCompanyAdmin(user) && !scope.memberIds.has(o.owner_id)) return false;
        if (params.owner_id && o.owner_id !== params.owner_id) return false;
        if (params.stage && params.stage !== 'all' && o.stage !== params.stage) return false;
        if (kw && !`${o.title} ${custs.get(o.customer_id)?.company_name ?? ''}`.toLowerCase().includes(kw)) return false;
        return true;
      })
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .map((o) => ({ ...o, company_name: custs.get(o.customer_id)?.company_name ?? '未知客户', owner_name: users.get(o.owner_id)?.full_name ?? '' }));
    const open = items.filter((i) => i.stage !== 'won' && i.stage !== 'lost');
    const customersOptions = db.customers
      .filter((c) => !c.deleted_at && (isCompanyAdmin(user) || (c.owner_id && scope.memberIds.has(c.owner_id) && ['claimed', 'protected'].includes(c.pool_status))))
      .map((c) => ({ id: c.id, company_name: c.company_name }));
    return {
      items,
      products: db.products.filter((p) => p.is_active),
      customers_options: customersOptions,
      summary: {
        total_amount: open.reduce((s, o) => s + o.amount, 0),
        weighted_amount: Math.round(open.reduce((s, o) => s + (o.amount * o.probability) / 100, 0)),
        won_amount: items.filter((i) => i.stage === 'won').reduce((s, o) => s + o.amount, 0),
        open_count: open.length,
      },
    };
  });
}

export async function createOpportunity(
  user: UserProfile,
  input: { customer_id: string; title: string; product_codes: string[]; amount: number; stage?: OpportunityStage; expected_close_date?: string | null; notes?: string | null },
) {
  if (!['boss', 'admin', 'sales_manager', 'sales'].includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '当前角色无权创建商机');
  }
  const stage: OpportunityStage = input.stage ?? 'qualification';
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { data: cust } = await supabase.from('customers').select('owner_id, pool_status').eq('id', input.customer_id).is('deleted_at', null).maybeSingle();
    if (!cust) throw new HttpError(404, 'NOT_FOUND', '客户不存在');
    const { scope } = await loadSupabaseTeamScope(supabase, user);
    assertCustomerOwnedBySalesOrManager(user, cust.owner_id, cust.pool_status, scope);
    const { data, error } = await supabase
      .from('opportunities')
      .insert({ customer_id: input.customer_id, owner_id: cust.owner_id ?? user.id, title: input.title.trim(), product_codes: input.product_codes, amount: Number(input.amount), stage, probability: OPP_STAGE_PROBABILITY[stage], expected_close_date: input.expected_close_date || null, notes: input.notes ?? null })
      .select('*')
      .single();
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    return data as Opportunity;
  }

  return withLocalDb((db) => {
    const cust = db.customers.find((c) => c.id === input.customer_id && !c.deleted_at);
    if (!cust) throw new HttpError(404, 'NOT_FOUND', '客户不存在');
    const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
    assertCustomerOwnedBySalesOrManager(user, cust.owner_id, cust.pool_status, scope);
    const now = new Date().toISOString();
    const opp: Opportunity = {
      id: crypto.randomUUID(),
      customer_id: cust.id,
      owner_id: cust.owner_id ?? user.id,
      title: input.title.trim(),
      product_codes: input.product_codes,
      amount: Number(input.amount),
      stage,
      probability: OPP_STAGE_PROBABILITY[stage],
      expected_close_date: input.expected_close_date || null,
      lost_reason: null,
      notes: input.notes ?? null,
      created_at: now,
      updated_at: now,
    };
    db.opportunities.push(opp);
    return opp;
  }, true);
}

export async function updateOpportunity(
  user: UserProfile,
  oppId: string,
  patch: { stage?: OpportunityStage; amount?: number; title?: string; expected_close_date?: string | null; lost_reason?: string | null; notes?: string | null },
) {
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { data: opp } = await supabase.from('opportunities').select('*').eq('id', oppId).maybeSingle();
    if (!opp) throw new HttpError(404, 'NOT_FOUND', '商机不存在');
    const { scope } = await loadSupabaseTeamScope(supabase, user);
    assertTeamOwnerAccess(user, opp.owner_id, scope, '修改商机');
    const body: Record<string, unknown> = { ...patch };
    if (patch.stage) body.probability = OPP_STAGE_PROBABILITY[patch.stage];
    const { data, error } = await supabase.from('opportunities').update(body).eq('id', oppId).select('*').single();
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    if (patch.stage === 'won') {
      const service = createSupabaseServiceClient();
      const { data: cust } = await service.from('customers').select('pool_id, pool_status, owner_id').eq('id', opp.customer_id).maybeSingle();
      if (cust && cust.pool_status === 'claimed') {
        await service.from('customers').update({ stage: 'won', pool_status: 'protected', reclaim_exempt: true, reclaim_exempt_reason: `商机「${opp.title}」赢单成交，自动加锁保护`, reclaim_warned_at: null }).eq('id', opp.customer_id);
        await service.from('customer_pool_logs').insert({ customer_id: opp.customer_id, pool_id: cust.pool_id, action: 'protect', operator_id: user.id, from_owner_id: cust.owner_id, to_owner_id: cust.owner_id, reason: `商机「${opp.title}」赢单成交，自动重点保护` });
      }
    }
    return data as Opportunity;
  }

  return withLocalDb((db) => {
    const opp = db.opportunities.find((o) => o.id === oppId);
    if (!opp) throw new HttpError(404, 'NOT_FOUND', '商机不存在');
    const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
    assertTeamOwnerAccess(user, opp.owner_id, scope, '修改商机');
    const now = new Date().toISOString();
    if (patch.title) opp.title = patch.title.trim();
    if (patch.amount !== undefined) opp.amount = Number(patch.amount);
    if (patch.expected_close_date !== undefined) opp.expected_close_date = patch.expected_close_date;
    if (patch.notes !== undefined) opp.notes = patch.notes;
    if (patch.lost_reason !== undefined) opp.lost_reason = patch.lost_reason;
    if (patch.stage) {
      opp.stage = patch.stage;
      opp.probability = OPP_STAGE_PROBABILITY[patch.stage];
      if (patch.stage === 'won') {
        const cust = db.customers.find((c) => c.id === opp.customer_id && !c.deleted_at);
        if (cust) {
          cust.stage = 'won';
          if (cust.pool_status === 'claimed') {
            cust.pool_status = 'protected';
            cust.reclaim_exempt = true;
            cust.reclaim_exempt_reason = `商机「${opp.title}」赢单成交，自动加锁保护`;
            cust.reclaim_warned_at = null;
            db.customer_pool_logs.push({
              id: crypto.randomUUID(),
              customer_id: cust.id,
              pool_id: cust.pool_id,
              action: 'protect',
              operator_id: user.id,
              from_owner_id: cust.owner_id,
              to_owner_id: cust.owner_id,
              reason: `商机「${opp.title}」赢单成交，自动重点保护`,
              cooldown_until: null,
              metadata: { opportunity_id: opp.id },
              created_at: now,
            });
          }
          cust.updated_at = now;
        }
      }
    }
    opp.updated_at = now;
    return opp;
  }, true);
}

export async function deleteOpportunity(user: UserProfile, oppId: string) {
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { data: opp } = await supabase.from('opportunities').select('owner_id').eq('id', oppId).maybeSingle();
    if (!opp) throw new HttpError(404, 'NOT_FOUND', '商机不存在');
    const { scope } = await loadSupabaseTeamScope(supabase, user);
    assertTeamOwnerAccess(user, opp.owner_id, scope, '删除商机');
    const { error } = await supabase.from('opportunities').delete().eq('id', oppId);
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    return;
  }

  return withLocalDb((db) => {
    const idx = db.opportunities.findIndex((o) => o.id === oppId);
    if (idx === -1) throw new HttpError(404, 'NOT_FOUND', '商机不存在');
    const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
    assertTeamOwnerAccess(user, db.opportunities[idx].owner_id, scope, '删除商机');
    db.opportunities.splice(idx, 1);
  }, true);
}

// =============================================================================
// 3. 合同、分期回款与开票管理（修复越权校验 + 最小权限下拉）
// =============================================================================
export async function listContracts(user: UserProfile, params: { status?: string; keyword?: string }) {
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { scope, users } = await loadSupabaseTeamScope(supabase, user);
    const seeAll = isCompanyAdmin(user) || user.role === 'finance';
    let conQ = supabase.from('contracts').select('*').order('created_at', { ascending: false });
    if (user.role === 'sales_manager') {
      conQ = conQ.in('owner_id', Array.from(scope.memberIds));
    } else if (!seeAll) {
      conQ = conQ.eq('owner_id', user.id);
    }
    const [conRes, payRes, prodRes, custRes] = await Promise.all([
      conQ,
      supabase.from('payment_records').select('*').order('paid_at', { ascending: false }),
      supabase.from('products').select('*').eq('is_active', true),
      seeAll
        ? supabase.from('customers').select('id, company_name').is('deleted_at', null)
        : user.role === 'sales_manager'
          ? supabase.from('customers').select('id, company_name').in('owner_id', Array.from(scope.memberIds)).in('pool_status', ['claimed', 'protected']).is('deleted_at', null)
          : supabase.from('customers').select('id, company_name').eq('owner_id', user.id).in('pool_status', ['claimed', 'protected']).is('deleted_at', null),
    ]);
    const custOpts = (custRes.data ?? []) as Array<{ id: string; company_name: string }>;
    const cmap = new Map(custOpts.map((c) => [c.id, c.company_name]));
    const uNameMap = new Map(users.map((u) => [u.id, u.full_name]));
    const visibleConIds = new Set(((conRes.data ?? []) as Contract[]).map((c) => c.id));
    const pays = ((payRes.data ?? []) as PaymentRecord[])
      .filter((p) => visibleConIds.has(p.contract_id))
      .map((p) => ({ ...p, recorded_by_name: p.recorded_by ? (uNameMap.get(p.recorded_by) ?? null) : null }));
    const kw = params.keyword?.trim().toLowerCase() || '';
    const items = ((conRes.data ?? []) as Contract[])
      .map((c) => ({
        ...c,
        total_amount: Number(c.total_amount),
        paid_amount: Number(c.paid_amount),
        invoiced_amount: Number(c.invoiced_amount),
        company_name: cmap.get(c.customer_id) ?? '',
        owner_name: uNameMap.get(c.owner_id) ?? '',
        payments: pays.filter((p) => p.contract_id === c.id),
      }))
      .filter((c) => !params.status || params.status === 'all' || c.status === params.status)
      .filter((c) => !kw || `${c.contract_no} ${c.title} ${c.company_name}`.toLowerCase().includes(kw));
    const eff = items.filter((c) => c.status !== 'draft' && c.status !== 'terminated');
    const total = eff.reduce((s, c) => s + c.total_amount, 0);
    const paid = eff.reduce((s, c) => s + c.paid_amount, 0);
    return {
      items,
      products: (prodRes.data ?? []) as ProductSku[],
      customers_options: custOpts,
      summary: { total_amount: total, paid_amount: paid, unpaid_amount: Math.max(total - paid, 0), invoiced_amount: eff.reduce((s, c) => s + c.invoiced_amount, 0), collection_rate: total > 0 ? Math.round((paid / total) * 100) : 0 },
    };
  }

  return withLocalDb((db) => {
    const users = uMap(db);
    const custs = cMap(db);
    const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
    const seeAll = isCompanyAdmin(user) || user.role === 'finance';
    const kw = params.keyword?.trim().toLowerCase() || '';
    const items: Contract[] = db.contracts
      .filter((c) => {
        if (!seeAll && !scope.memberIds.has(c.owner_id)) return false;
        if (params.status && params.status !== 'all' && c.status !== params.status) return false;
        if (kw && !`${c.contract_no} ${c.title} ${custs.get(c.customer_id)?.company_name ?? ''}`.toLowerCase().includes(kw)) return false;
        return true;
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((c) => ({
        ...c,
        company_name: custs.get(c.customer_id)?.company_name ?? '未知客户',
        owner_name: users.get(c.owner_id)?.full_name ?? '',
        payments: db.payment_records.filter((p) => p.contract_id === c.id).sort((a, b) => b.paid_at.localeCompare(a.paid_at)).map((p) => ({ ...p, recorded_by_name: p.recorded_by ? (users.get(p.recorded_by)?.full_name ?? null) : null })),
      }));
    const effective = items.filter((c) => c.status !== 'draft' && c.status !== 'terminated');
    const totalAmount = effective.reduce((s, c) => s + c.total_amount, 0);
    const paidAmount = effective.reduce((s, c) => s + c.paid_amount, 0);
    const customersOptions = db.customers
      .filter((c) => !c.deleted_at && (seeAll || (c.owner_id && scope.memberIds.has(c.owner_id) && ['claimed', 'protected'].includes(c.pool_status))))
      .map((c) => ({ id: c.id, company_name: c.company_name }));
    return {
      items,
      products: db.products.filter((p) => p.is_active),
      customers_options: customersOptions,
      summary: { total_amount: totalAmount, paid_amount: paidAmount, unpaid_amount: Math.max(totalAmount - paidAmount, 0), invoiced_amount: effective.reduce((s, c) => s + c.invoiced_amount, 0), collection_rate: totalAmount > 0 ? Math.round((paidAmount / totalAmount) * 100) : 0 },
    };
  });
}

export async function createContract(
  user: UserProfile,
  input: {
    customer_id: string;
    opportunity_id?: string | null;
    title: string;
    items: Array<{ sku_code: string; qty: number; unit_price?: number }>;
    status?: ContractStatus;
    signed_date?: string | null;
    start_date?: string | null;
    end_date?: string | null;
  },
) {
  if (!['boss', 'admin', 'sales_manager', 'sales', 'finance'].includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '当前角色无权创建合同');
  }
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { data: cust } = await supabase.from('customers').select('*').eq('id', input.customer_id).is('deleted_at', null).maybeSingle();
    if (!cust) throw new HttpError(404, 'NOT_FOUND', '客户不存在');
    const { scope } = await loadSupabaseTeamScope(supabase, user);
    assertCustomerOwnedBySalesOrManager(user, cust.owner_id, cust.pool_status, scope);
    const { data: skus } = await supabase.from('products').select('*');
    const skuMap = new Map(((skus ?? []) as ProductSku[]).map((p) => [p.sku_code, p]));
    const items: ContractItem[] = input.items.map((it) => {
      const sku = skuMap.get(it.sku_code);
      if (!sku) throw new HttpError(400, 'SKU_NOT_FOUND', `未知 SKU: ${it.sku_code}`);
      const price = it.unit_price ?? Number(sku.unit_price);
      const qty = Math.max(Number(it.qty || 1), 1);
      return { sku_code: sku.sku_code, name: sku.name, qty, unit_price: price, amount: price * qty };
    });
    const totalAmount = items.reduce((s, i) => s + i.amount, 0);
    const no = `LZF-2026-${Date.now().toString().slice(-6)}`;
    const { data, error } = await supabase.from('contracts').insert({
      contract_no: no,
      customer_id: cust.id,
      opportunity_id: input.opportunity_id ?? null,
      owner_id: cust.owner_id ?? user.id,
      title: input.title.trim(),
      items,
      total_amount: totalAmount,
      status: input.status ?? 'active',
      signed_date: input.signed_date || new Date().toISOString().slice(0, 10),
      start_date: input.start_date || new Date().toISOString().slice(0, 10),
      end_date: input.end_date || new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10),
    }).select('*').single();
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    if ((input.status ?? 'active') === 'active' && cust.pool_status === 'claimed') {
      const service = createSupabaseServiceClient();
      await service.from('customers').update({ pool_status: 'protected', stage: 'won', reclaim_exempt: true, reclaim_exempt_reason: `已签约合同 ${no}，自动重点保护`, reclaim_warned_at: null }).eq('id', cust.id);
      await service.from('customer_pool_logs').insert({ customer_id: cust.id, pool_id: cust.pool_id, action: 'protect', operator_id: user.id, from_owner_id: cust.owner_id, to_owner_id: cust.owner_id, reason: `签署合同 ${no} 自动重点保护` });
    }
    return data as Contract;
  }

  return withLocalDb((db) => {
    const cust = db.customers.find((c) => c.id === input.customer_id && !c.deleted_at);
    if (!cust) throw new HttpError(404, 'NOT_FOUND', '客户不存在');
    const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
    assertCustomerOwnedBySalesOrManager(user, cust.owner_id, cust.pool_status, scope);

    const normalizedItems: ContractItem[] = input.items.map((it) => {
      const sku = db.products.find((p) => p.sku_code === it.sku_code);
      if (!sku) throw new HttpError(400, 'SKU_NOT_FOUND', `未知 SKU: ${it.sku_code}`);
      const price = it.unit_price ?? sku.unit_price;
      const qty = Math.max(Number(it.qty || 1), 1);
      return { sku_code: sku.sku_code, name: sku.name, qty, unit_price: price, amount: price * qty };
    });
    const totalAmount = normalizedItems.reduce((s, i) => s + i.amount, 0);
    const now = new Date().toISOString();
    const seq = String(db.contracts.length + 1).padStart(4, '0');
    const contract: Contract = {
      id: crypto.randomUUID(),
      contract_no: `LZF-2026-${seq}`,
      customer_id: cust.id,
      opportunity_id: input.opportunity_id ?? null,
      owner_id: cust.owner_id ?? user.id,
      title: input.title.trim(),
      items: normalizedItems,
      total_amount: totalAmount,
      paid_amount: 0,
      invoiced_amount: 0,
      invoice_no: null,
      status: input.status ?? 'active',
      signed_date: input.signed_date || now.slice(0, 10),
      start_date: input.start_date || now.slice(0, 10),
      end_date: input.end_date || new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10),
      created_at: now,
      updated_at: now,
    };
    db.contracts.push(contract);

    if (contract.status === 'active' && cust.pool_status === 'claimed') {
      cust.pool_status = 'protected';
      cust.stage = 'won';
      cust.reclaim_exempt = true;
      cust.reclaim_exempt_reason = `已签约合同 ${contract.contract_no}，自动重点保护`;
      cust.reclaim_warned_at = null;
      db.customer_pool_logs.push({
        id: crypto.randomUUID(),
        customer_id: cust.id,
        pool_id: cust.pool_id,
        action: 'protect',
        operator_id: user.id,
        from_owner_id: cust.owner_id,
        to_owner_id: cust.owner_id,
        reason: `签署合同 ${contract.contract_no} 自动重点保护`,
        cooldown_until: null,
        metadata: { contract_id: contract.id },
        created_at: now,
      });
    }
    return contract;
  }, true);
}

export async function addPaymentRecord(
  user: UserProfile,
  contractId: string,
  input: { amount: number; payment_method: PaymentMethod; paid_at?: string; remark?: string },
) {
  if (!['boss', 'admin', 'sales_manager', 'finance'].includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '仅管理员、主管或财务可登记回款');
  }
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { data: contract } = await service.from('contracts').select('*').eq('id', contractId).maybeSingle();
    if (!contract) throw new HttpError(404, 'NOT_FOUND', '合同不存在');
    if (user.role === 'sales_manager') {
      const { scope } = await loadSupabaseTeamScope(service, user);
      assertTeamOwnerAccess(user, contract.owner_id, scope, '登记回款');
    }
    const amount = Number(input.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new HttpError(400, 'VALIDATION_ERROR', '回款金额必须大于 0');
    }
    const remaining = Math.round((Number(contract.total_amount) - Number(contract.paid_amount)) * 100) / 100;
    if (amount > remaining + 0.01) {
      throw new HttpError(400, 'VALIDATION_ERROR', `本次回款金额（¥${amount}）超过剩余未回款余额（¥${Math.max(remaining, 0)}）`);
    }
    const { data: payment, error } = await service.from('payment_records').insert({ contract_id: contractId, customer_id: contract.customer_id, amount, payment_method: input.payment_method, paid_at: input.paid_at || new Date().toISOString(), recorded_by: user.id, remark: input.remark?.trim() || null }).select('*').single();
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    const newPaid = Math.round((Number(contract.paid_amount) + amount) * 100) / 100;
    const newStatus = newPaid >= Number(contract.total_amount) && contract.status !== 'terminated' ? 'completed' : contract.status === 'draft' ? 'active' : contract.status;
    const { data: updated } = await service.from('contracts').update({ paid_amount: newPaid, status: newStatus }).eq('id', contractId).select('*').single();
    return { contract: updated, payment };
  }

  return withLocalDb((db) => {
    const contract = db.contracts.find((c) => c.id === contractId);
    if (!contract) throw new HttpError(404, 'NOT_FOUND', '合同不存在');
    if (user.role === 'sales_manager') {
      const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
      assertTeamOwnerAccess(user, contract.owner_id, scope, '登记回款');
    }
    const amount = Number(input.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw new HttpError(400, 'VALIDATION_ERROR', '回款金额必须大于 0');
    const remaining = Math.round((contract.total_amount - contract.paid_amount) * 100) / 100;
    if (amount > remaining + 0.01) {
      throw new HttpError(400, 'VALIDATION_ERROR', `本次回款金额（¥${amount}）超过剩余未回款余额（¥${Math.max(remaining, 0)}）`);
    }
    const now = new Date().toISOString();
    const record: PaymentRecord = {
      id: crypto.randomUUID(),
      contract_id: contract.id,
      customer_id: contract.customer_id,
      amount,
      payment_method: input.payment_method,
      paid_at: input.paid_at || now,
      recorded_by: user.id,
      remark: input.remark?.trim() || null,
      created_at: now,
    };
    db.payment_records.push(record);
    contract.paid_amount = Math.round((contract.paid_amount + amount) * 100) / 100;
    if (contract.paid_amount >= contract.total_amount && contract.status !== 'terminated') contract.status = 'completed';
    else if (contract.status === 'draft') contract.status = 'active';
    contract.updated_at = now;
    return { contract, payment: record };
  }, true);
}

export async function updateContractInvoice(user: UserProfile, contractId: string, input: { invoiced_amount: number; invoice_no: string; status?: ContractStatus }) {
  if (!['boss', 'admin', 'sales_manager', 'finance'].includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '仅管理员、主管或财务可登记开票');
  }
  const invoicedAmount = Number(input.invoiced_amount);
  if (!Number.isFinite(invoicedAmount) || invoicedAmount < 0) {
    throw new HttpError(400, 'VALIDATION_ERROR', '开票金额不能小于 0');
  }
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { data: existing } = await supabase.from('contracts').select('owner_id, total_amount').eq('id', contractId).maybeSingle();
    if (!existing) throw new HttpError(404, 'NOT_FOUND', '合同不存在');
    if (user.role === 'sales_manager') {
      const { scope } = await loadSupabaseTeamScope(supabase, user);
      assertTeamOwnerAccess(user, existing.owner_id, scope, '登记开票');
    }
    if (invoicedAmount > Number(existing.total_amount) + 0.01) {
      throw new HttpError(400, 'VALIDATION_ERROR', `开票金额（¥${invoicedAmount}）不能超过合同总额（¥${Number(existing.total_amount)}）`);
    }
    const patch: Record<string, unknown> = { invoiced_amount: invoicedAmount, invoice_no: input.invoice_no.trim() || null };
    if (input.status) patch.status = input.status;
    const { data, error } = await supabase.from('contracts').update(patch).eq('id', contractId).select('*').single();
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    return data as Contract;
  }

  return withLocalDb((db) => {
    const contract = db.contracts.find((c) => c.id === contractId);
    if (!contract) throw new HttpError(404, 'NOT_FOUND', '合同不存在');
    if (user.role === 'sales_manager') {
      const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
      assertTeamOwnerAccess(user, contract.owner_id, scope, '登记开票');
    }
    if (invoicedAmount > contract.total_amount + 0.01) {
      throw new HttpError(400, 'VALIDATION_ERROR', `开票金额（¥${invoicedAmount}）不能超过合同总额（¥${contract.total_amount}）`);
    }
    contract.invoiced_amount = invoicedAmount;
    contract.invoice_no = input.invoice_no.trim() || null;
    if (input.status) contract.status = input.status;
    contract.updated_at = new Date().toISOString();
    return contract;
  }, true);
}

// =============================================================================
// 4. 产品订阅权益底座、外部 HMAC 权益快照、微信群池与反向 Webhook
// =============================================================================
export async function listSubscriptionsAndProducts(user: UserProfile) {
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const canAll = ['boss', 'admin', 'cs', 'finance'].includes(user.role);
    const { scope } = await loadSupabaseTeamScope(supabase, user);
    const [prodRes, subRes, custRes] = await Promise.all([
      supabase.from('products').select('*'),
      supabase.from('subscriptions').select('*'),
      canAll
        ? supabase.from('customers').select('id, company_name, tenant_id').is('deleted_at', null)
        : user.role === 'sales_manager'
          ? supabase.from('customers').select('id, company_name, tenant_id').in('owner_id', Array.from(scope.memberIds)).in('pool_status', ['claimed', 'protected']).is('deleted_at', null)
          : supabase.from('customers').select('id, company_name, tenant_id').eq('owner_id', user.id).in('pool_status', ['claimed', 'protected']).is('deleted_at', null),
    ]);
    const custs = (custRes.data ?? []) as Array<{ id: string; company_name: string; tenant_id: string }>;
    const cmap = new Map(custs.map((c) => [c.id, c.company_name]));
    const items = ((subRes.data ?? []) as Subscription[])
      .filter((s) => canAll || cmap.has(s.customer_id))
      .map((s) => enrichSub(s, cmap.get(s.customer_id) ?? ''));
    return {
      products: (prodRes.data ?? []) as ProductSku[],
      subscriptions: items,
      customers_options: custs,
      summary: { active_count: items.filter((i) => i.status === 'active').length, trial_count: items.filter((i) => i.status === 'trial').length, expiring_soon_count: items.filter((i) => i.is_expiring_soon).length, quota_low_count: items.filter((i) => i.is_quota_low).length },
    };
  }

  return withLocalDb((db) => {
    const custs = cMap(db);
    const canAll = ['boss', 'admin', 'cs', 'finance'].includes(user.role);
    const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
    const inAllowed = (ownerId: string | null | undefined) => {
      if (canAll) return true;
      if (!ownerId) return false;
      return user.role === 'sales_manager' ? scope.memberIds.has(ownerId) : ownerId === user.id;
    };
    const items = db.subscriptions
      .filter((s) => inAllowed(custs.get(s.customer_id)?.owner_id))
      .map((s) => enrichSub(s, custs.get(s.customer_id)?.company_name ?? '未知客户'))
      .sort((a, b) => (a.days_until_expire ?? 9999) - (b.days_until_expire ?? 9999));
    return {
      products: db.products,
      subscriptions: items,
      customers_options: db.customers
        .filter((c) => !c.deleted_at && (canAll || (inAllowed(c.owner_id) && ['claimed', 'protected'].includes(c.pool_status))))
        .map((c) => ({ id: c.id, company_name: c.company_name, tenant_id: c.tenant_id })),
      summary: { active_count: items.filter((i) => i.status === 'active').length, trial_count: items.filter((i) => i.status === 'trial').length, expiring_soon_count: items.filter((i) => i.is_expiring_soon).length, quota_low_count: items.filter((i) => i.is_quota_low).length },
    };
  });
}

export async function createSubscription(user: UserProfile, input: { customer_id: string; sku_code: string; status?: SubscriptionStatus; quota_total: number; quota_unit?: string; duration_days: number }) {
  if (!isManager(user)) throw new HttpError(403, 'FORBIDDEN', '仅管理员或销售主管可开通产品权益');
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const [{ data: cust }, { data: sku }, { scope }] = await Promise.all([
      service.from('customers').select('*').eq('id', input.customer_id).is('deleted_at', null).maybeSingle(),
      service.from('products').select('*').eq('sku_code', input.sku_code).maybeSingle(),
      loadSupabaseTeamScope(service, user),
    ]);
    if (!cust) throw new HttpError(404, 'NOT_FOUND', '客户不存在');
    if (user.role === 'sales_manager' && (!cust.owner_id || !scope.memberIds.has(cust.owner_id))) {
      throw new HttpError(403, 'TEAM_FORBIDDEN', '无权为其他销售团队或未认领客户开通产品权益');
    }
    if (!sku) throw new HttpError(404, 'SKU_NOT_FOUND', '产品 SKU 不存在');
    const now = new Date();
    const endAt = new Date(now.getTime() + Math.max(input.duration_days, 1) * 86_400_000);
    const { data, error } = await service.from('subscriptions').insert({
      customer_id: cust.id,
      tenant_id: cust.tenant_id,
      product_code: sku.product_code,
      sku_code: sku.sku_code,
      product_name: sku.name,
      status: input.status ?? 'active',
      quota_unit: input.quota_unit || (sku.product_code === 'ai_invoice' ? '张/月' : '户账套'),
      quota_total: Math.max(Number(input.quota_total || 100), 1),
      quota_used: 0,
      start_at: now.toISOString(),
      end_at: endAt.toISOString(),
      menu_codes: sku.menu_template,
    }).select('*').single();
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    if ((input.status ?? 'active') === 'active' && cust.pool_status === 'claimed') {
      await service.from('customers').update({ pool_status: 'protected', stage: 'won', reclaim_exempt: true, reclaim_exempt_reason: `已开通 ${sku.name} 正式权益，自动重点保护`, reclaim_warned_at: null }).eq('id', cust.id);
      await service.from('customer_pool_logs').insert({ customer_id: cust.id, pool_id: cust.pool_id, action: 'protect', operator_id: user.id, from_owner_id: cust.owner_id, to_owner_id: cust.owner_id, reason: `开通 ${sku.name} 自动重点保护` });
    }
    return enrichSub(data as Subscription, cust.company_name);
  }

  return withLocalDb((db) => {
    const cust = db.customers.find((c) => c.id === input.customer_id && !c.deleted_at);
    if (!cust) throw new HttpError(404, 'NOT_FOUND', '客户不存在');
    if (user.role === 'sales_manager') {
      const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
      if (!cust.owner_id || !scope.memberIds.has(cust.owner_id)) {
        throw new HttpError(403, 'TEAM_FORBIDDEN', '无权为其他销售团队或未认领客户开通产品权益');
      }
    }
    const sku = db.products.find((p) => p.sku_code === input.sku_code);
    if (!sku) throw new HttpError(404, 'SKU_NOT_FOUND', '产品 SKU 不存在');
    const now = new Date();
    const sub: Subscription = {
      id: crypto.randomUUID(),
      customer_id: cust.id,
      tenant_id: cust.tenant_id,
      product_code: sku.product_code,
      sku_code: sku.sku_code,
      product_name: sku.name,
      status: input.status ?? 'active',
      quota_unit: input.quota_unit || (sku.product_code === 'ai_invoice' ? '张/月' : '户账套'),
      quota_total: Math.max(Number(input.quota_total || 100), 1),
      quota_used: 0,
      start_at: now.toISOString(),
      end_at: new Date(now.getTime() + Math.max(input.duration_days, 1) * 86_400_000).toISOString(),
      grace_until: null,
      menu_codes: [...sku.menu_template],
      created_at: now.toISOString(),
      updated_at: now.toISOString(),
    };
    db.subscriptions.push(sub);
    if (sub.status === 'active' && cust.pool_status === 'claimed') {
      cust.pool_status = 'protected';
      cust.stage = 'won';
      cust.reclaim_exempt = true;
      cust.reclaim_exempt_reason = `已开通 ${sku.name} 正式权益，自动重点保护`;
      cust.reclaim_warned_at = null;
      db.customer_pool_logs.push({ id: crypto.randomUUID(), customer_id: cust.id, pool_id: cust.pool_id, action: 'protect', operator_id: user.id, from_owner_id: cust.owner_id, to_owner_id: cust.owner_id, reason: `开通 ${sku.name} 自动重点保护`, cooldown_until: null, metadata: {}, created_at: now.toISOString() });
    }
    return enrichSub(sub, cust.company_name);
  }, true);
}

export async function mutateSubscription(user: UserProfile, subId: string, input: { action: 'renew' | 'freeze' | 'activate' | 'upgrade_quota'; add_days?: number; add_quota?: number }) {
  if (!isManager(user)) throw new HttpError(403, 'FORBIDDEN', '仅管理员或销售主管可变更权益状态');
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { data: sub } = await supabase.from('subscriptions').select('*').eq('id', subId).maybeSingle();
    if (!sub) throw new HttpError(404, 'NOT_FOUND', '订阅实例不存在');
    if (user.role === 'sales_manager') {
      const [{ data: cust }, { scope }] = await Promise.all([
        supabase.from('customers').select('owner_id').eq('id', sub.customer_id).maybeSingle(),
        loadSupabaseTeamScope(supabase, user),
      ]);
      if (!cust?.owner_id || !scope.memberIds.has(cust.owner_id)) {
        throw new HttpError(403, 'TEAM_FORBIDDEN', '无权变更其他销售团队客户的订阅权益');
      }
    }
    const patch: Record<string, unknown> = {};
    if (input.action === 'renew') {
      const baseMs = Math.max(new Date(sub.end_at).getTime(), Date.now());
      patch.end_at = new Date(baseMs + Math.max(input.add_days ?? 365, 1) * 86_400_000).toISOString();
      patch.status = 'active';
    } else if (input.action === 'freeze') patch.status = 'frozen';
    else if (input.action === 'activate') patch.status = 'active';
    else if (input.action === 'upgrade_quota') patch.quota_total = Number(sub.quota_total) + Math.max(input.add_quota ?? 1000, 1);
    const { data } = await supabase.from('subscriptions').update(patch).eq('id', subId).select('*').single();
    return enrichSub(data as Subscription);
  }

  return withLocalDb((db) => {
    const sub = db.subscriptions.find((s) => s.id === subId);
    if (!sub) throw new HttpError(404, 'NOT_FOUND', '订阅实例不存在');
    const cust = db.customers.find((c) => c.id === sub.customer_id);
    if (user.role === 'sales_manager') {
      const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
      if (!cust?.owner_id || !scope.memberIds.has(cust.owner_id)) {
        throw new HttpError(403, 'TEAM_FORBIDDEN', '无权变更其他销售团队客户的订阅权益');
      }
    }
    if (input.action === 'renew') {
      const baseMs = Math.max(new Date(sub.end_at).getTime(), Date.now());
      sub.end_at = new Date(baseMs + Math.max(input.add_days ?? 365, 1) * 86_400_000).toISOString();
      sub.status = 'active';
    } else if (input.action === 'freeze') sub.status = 'frozen';
    else if (input.action === 'activate') sub.status = 'active';
    else if (input.action === 'upgrade_quota') sub.quota_total += Math.max(input.add_quota ?? 1000, 1);
    sub.updated_at = new Date().toISOString();
    return enrichSub(sub, cust?.company_name);
  }, true);
}

export async function getEntitlementSnapshot(user: UserProfile, customerId: string): Promise<EntitlementSnapshot> {
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const [{ data: cust }, { scope }] = await Promise.all([
      service.from('customers').select('id, tenant_id, company_name, owner_id').eq('id', customerId).is('deleted_at', null).maybeSingle(),
      loadSupabaseTeamScope(service, user),
    ]);
    if (!cust) throw new HttpError(404, 'NOT_FOUND', '客户不存在');
    const allowed = ['boss', 'admin', 'cs', 'finance'].includes(user.role)
      || (user.role === 'sales_manager' ? Boolean(cust.owner_id && scope.memberIds.has(cust.owner_id)) : cust.owner_id === user.id);
    if (!allowed) {
      throw new HttpError(403, 'FORBIDDEN', '无权查看其他同事或其他团队客户的权益快照');
    }
    const { data: subs } = await service.from('subscriptions').select('*').eq('customer_id', customerId);
    return buildSnapshotFromRows(cust, (subs ?? []) as Subscription[]);
  }

  return withLocalDb((db) => {
    const cust = db.customers.find((c) => c.id === customerId && !c.deleted_at);
    if (!cust) throw new HttpError(404, 'NOT_FOUND', '客户不存在');
    const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
    const allowed = ['boss', 'admin', 'cs', 'finance'].includes(user.role)
      || (user.role === 'sales_manager' ? Boolean(cust.owner_id && scope.memberIds.has(cust.owner_id)) : cust.owner_id === user.id);
    if (!allowed) {
      throw new HttpError(403, 'FORBIDDEN', '无权查看其他同事或其他团队客户的权益快照');
    }
    return buildSnapshotFromRows(cust, db.subscriptions.filter((s) => s.customer_id === cust.id));
  });
}

export async function getExternalEntitlementSnapshotByTenant(tenantId: string): Promise<EntitlementSnapshot> {
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { data: cust } = await service.from('customers').select('id, tenant_id, company_name').eq('tenant_id', tenantId).is('deleted_at', null).maybeSingle();
    if (!cust) throw new HttpError(404, 'TENANT_NOT_FOUND', '未找到对应租户');
    const { data: subs } = await service.from('subscriptions').select('*').eq('customer_id', cust.id);
    return buildSnapshotFromRows(cust, (subs ?? []) as Subscription[]);
  }

  return withLocalDb((db) => {
    const cust = db.customers.find((c) => c.tenant_id === tenantId && !c.deleted_at);
    if (!cust) throw new HttpError(404, 'TENANT_NOT_FOUND', '未找到对应租户');
    return buildSnapshotFromRows(cust, db.subscriptions.filter((s) => s.customer_id === cust.id));
  });
}

export async function handleReverseWebhookEvent(
  idempotencyKey: string,
  payload: {
    event_type: 'wechat_group.bot_joined' | 'subscription.quota_exhausted' | 'customer.trial_requested';
    group_id?: string;
    group_name?: string;
    tenant_id?: string;
    product_code?: string;
    remark?: string;
  },
) {
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { data: dup } = await service.from('webhook_idempotency_keys').select('response_json').eq('idempotency_key', idempotencyKey).maybeSingle();
    if (dup) return { idempotent_replay: true, ...(dup.response_json as Record<string, unknown>) };

    let result: Record<string, unknown> = { accepted: true, event_type: payload.event_type };
    if (payload.event_type === 'wechat_group.bot_joined' && payload.group_id) {
      const bindCode = `LZF-${Math.random().toString(36).slice(2, 6).toUpperCase()}-${String(Math.floor(1000 + Math.random() * 9000))}`;
      const { error } = await service.from('bound_wechat_groups').upsert({ group_id: payload.group_id, group_name: payload.group_name || '新拉入微信群', status: 'unclaimed', bind_code: bindCode, tax_bureau_status: 'pending', remark: payload.remark || 'Webhook 自动入待认领群池' }, { onConflict: 'group_id', ignoreDuplicates: true });
      result = { accepted: !error, event_type: payload.event_type, group_id: payload.group_id, status: 'unclaimed', bind_code: bindCode };
    } else if (payload.event_type === 'subscription.quota_exhausted' && payload.tenant_id) {
      const { data: cust } = await service.from('customers').select('id, company_name, owner_id').eq('tenant_id', payload.tenant_id).is('deleted_at', null).maybeSingle();
      let taskCreated = false;
      if (cust) {
        let assigneeId = cust.owner_id as string | null;
        if (!assigneeId) {
          const { data: fallbackUser } = await service.from('user_profiles').select('id').eq('is_active', true).in('role', ['admin', 'boss']).limit(1).maybeSingle();
          assigneeId = (fallbackUser?.id as string | undefined) ?? null;
        }
        if (assigneeId) {
          const { error: taskErr } = await service.from('crm_tasks').insert({
            customer_id: cust.id,
            opportunity_id: null,
            assignee_id: assigneeId,
            title: `【额度告急】跟进 ${cust.company_name} 套餐扩容`,
            due_at: new Date(Date.now() + 86_400_000).toISOString(),
            priority: 'high',
            status: 'todo',
            remark: payload.remark || `产品 ${payload.product_code || ''} 额度即将耗尽`,
          });
          taskCreated = !taskErr;
        }
      }
      result = { accepted: true, event_type: payload.event_type, task_created: taskCreated };
    }
    await service.from('webhook_idempotency_keys').insert({ idempotency_key: idempotencyKey, event_type: payload.event_type, response_json: result });
    return { idempotent_replay: false, ...result };
  }

  return withLocalDb((db) => {
    const prev = db.webhook_idempotency.find((w) => w.key === idempotencyKey);
    if (prev) {
      return { idempotent_replay: true, ...(prev.response_json as Record<string, unknown>) };
    }

    const now = new Date().toISOString();
    let result: Record<string, unknown> = { accepted: true, event_type: payload.event_type };

    if (payload.event_type === 'wechat_group.bot_joined') {
      const gid = payload.group_id?.trim();
      if (!gid) throw new HttpError(400, 'VALIDATION_ERROR', '缺少 group_id');
      const existing = db.bound_wechat_groups.find((g) => g.group_id === gid);
      if (existing) {
        result = { accepted: true, event_type: payload.event_type, group_id: gid, status: existing.status, duplicate_group: true };
      } else {
        const bindCode = `LZF-${Math.random().toString(36).slice(2, 6).toUpperCase()}-${String(Math.floor(1000 + Math.random() * 9000))}`;
        db.bound_wechat_groups.push({
          id: crypto.randomUUID(),
          group_id: gid,
          group_name: payload.group_name || '新拉入微信群（待认领）',
          customer_id: null,
          tenant_id: null,
          status: 'unclaimed',
          bind_code: bindCode,
          tax_bureau_status: 'pending',
          bound_by: null,
          bound_at: null,
          remark: payload.remark || '反向事件 Webhook 自动落入待认领群池',
          created_at: now,
          updated_at: now,
        });
        result = { accepted: true, event_type: payload.event_type, group_id: gid, status: 'unclaimed', bind_code: bindCode };
      }
    } else if (payload.event_type === 'subscription.quota_exhausted' && payload.tenant_id) {
      const cust = db.customers.find((c) => c.tenant_id === payload.tenant_id && !c.deleted_at);
      if (cust) {
        db.crm_tasks.push({
          id: crypto.randomUUID(),
          customer_id: cust.id,
          opportunity_id: null,
          assignee_id: cust.owner_id || db.user_profiles[0].id,
          title: `【额度告急】跟进 ${cust.company_name} 套餐扩容`,
          due_at: new Date(Date.now() + 86_400_000).toISOString(),
          priority: 'high',
          status: 'todo',
          completed_at: null,
          remark: payload.remark || `产品 ${payload.product_code || ''} 额度即将耗尽`,
          created_at: now,
          updated_at: now,
        });
      }
      result = { accepted: true, event_type: payload.event_type, task_created: Boolean(cust) };
    }

    db.webhook_idempotency.push({ key: idempotencyKey, event_type: payload.event_type, response_json: result, created_at: now });
    return { idempotent_replay: false, ...result };
  }, true);
}

export async function listWechatGroups(user: UserProfile, status?: string) {
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const canAll = ['boss', 'admin', 'cs'].includes(user.role);
    const { scope } = await loadSupabaseTeamScope(supabase, user);
    let q = supabase.from('bound_wechat_groups').select('*').order('updated_at', { ascending: false });
    if (status && status !== 'all') q = q.eq('status', status);
    const [grpRes, custRes, userRes] = await Promise.all([
      q,
      canAll
        ? supabase.from('customers').select('id, company_name, tenant_id').is('deleted_at', null)
        : user.role === 'sales_manager'
          ? supabase.from('customers').select('id, company_name, tenant_id').in('owner_id', Array.from(scope.memberIds)).is('deleted_at', null)
          : supabase.from('customers').select('id, company_name, tenant_id').eq('owner_id', user.id).is('deleted_at', null),
      supabase.from('user_profiles').select('id, full_name'),
    ]);
    const custs = (custRes.data ?? []) as Array<{ id: string; company_name: string; tenant_id: string }>;
    const cmap = new Map(custs.map((c) => [c.id, c.company_name]));
    const uNameMap = new Map(((userRes.data ?? []) as Array<{ id: string; full_name: string }>).map((u) => [u.id, u.full_name]));
    return {
      items: ((grpRes.data ?? []) as BoundWechatGroup[])
        .filter((g) => canAll || g.status === 'unclaimed' || Boolean(g.customer_id && cmap.has(g.customer_id)))
        .map((g) => ({
          ...g,
          company_name: g.customer_id ? (cmap.get(g.customer_id) ?? null) : null,
          bound_by_name: g.bound_by ? (uNameMap.get(g.bound_by) ?? null) : null,
        })),
      customers_options: custs,
    };
  }

  return withLocalDb((db) => {
    const users = uMap(db);
    const custs = cMap(db);
    const canAll = ['boss', 'admin', 'cs'].includes(user.role);
    const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
    const inAllowed = (ownerId: string | null | undefined) => {
      if (canAll) return true;
      if (!ownerId) return false;
      return user.role === 'sales_manager' ? scope.memberIds.has(ownerId) : ownerId === user.id;
    };
    const items: BoundWechatGroup[] = db.bound_wechat_groups
      .filter((g) => {
        if (status && status !== 'all' && g.status !== status) return false;
        if (canAll || g.status === 'unclaimed') return true;
        return g.customer_id ? inAllowed(custs.get(g.customer_id)?.owner_id) : false;
      })
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .map((g) => ({ ...g, company_name: g.customer_id ? (custs.get(g.customer_id)?.company_name ?? null) : null, bound_by_name: g.bound_by ? (users.get(g.bound_by)?.full_name ?? null) : null }));
    return { items, customers_options: db.customers.filter((c) => !c.deleted_at && inAllowed(c.owner_id)).map((c) => ({ id: c.id, company_name: c.company_name, tenant_id: c.tenant_id })) };
  });
}

export async function createWechatGroup(user: UserProfile, input: { group_id: string; group_name: string; customer_id?: string | null; tax_bureau_status?: TaxBureauStatus; remark?: string | null }) {
  if (!['boss', 'admin', 'sales_manager', 'cs'].includes(user.role)) throw new HttpError(403, 'FORBIDDEN', '仅管理员、主管或实施客服可登记微信群');
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const cust = input.customer_id ? (await supabase.from('customers').select('id, tenant_id, owner_id').eq('id', input.customer_id).maybeSingle()).data : null;
    if (input.customer_id && !cust) throw new HttpError(404, 'NOT_FOUND', '目标客户不存在');
    if (cust && user.role === 'sales_manager') {
      const { scope } = await loadSupabaseTeamScope(supabase, user);
      if (!cust.owner_id || !scope.memberIds.has(cust.owner_id)) {
        throw new HttpError(403, 'TEAM_FORBIDDEN', '无权将微信群绑定至其他销售团队或未认领客户');
      }
    }
    const bindCode = `LZF-${Math.random().toString(36).slice(2, 6).toUpperCase()}-${String(Math.floor(1000 + Math.random() * 9000))}`;
    const { data, error } = await supabase.from('bound_wechat_groups').insert({ group_id: input.group_id.trim(), group_name: input.group_name.trim(), customer_id: cust?.id ?? null, tenant_id: cust?.tenant_id ?? null, status: cust ? 'bound' : 'unclaimed', bind_code: bindCode, tax_bureau_status: input.tax_bureau_status ?? 'pending', bound_by: cust ? user.id : null, bound_at: cust ? new Date().toISOString() : null, remark: input.remark ?? null }).select('*').single();
    if (error) throw new HttpError(409, 'GROUP_EXISTS', error.message);
    return data as BoundWechatGroup;
  }

  return withLocalDb((db) => {
    const gid = input.group_id.trim();
    if (db.bound_wechat_groups.some((g) => g.group_id === gid)) throw new HttpError(409, 'GROUP_EXISTS', `微信群 ID「${gid}」已存在绑定记录，禁止跨租户重复绑定`);
    const cust = input.customer_id ? db.customers.find((c) => c.id === input.customer_id && !c.deleted_at) : null;
    if (input.customer_id && !cust) throw new HttpError(404, 'NOT_FOUND', '目标客户不存在');
    if (cust && user.role === 'sales_manager') {
      const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
      if (!cust.owner_id || !scope.memberIds.has(cust.owner_id)) {
        throw new HttpError(403, 'TEAM_FORBIDDEN', '无权将微信群绑定至其他销售团队或未认领客户');
      }
    }
    const now = new Date().toISOString();
    const grp: BoundWechatGroup = { id: crypto.randomUUID(), group_id: gid, group_name: input.group_name.trim(), customer_id: cust?.id ?? null, tenant_id: cust?.tenant_id ?? null, status: cust ? 'bound' : 'unclaimed', bind_code: `LZF-${Math.random().toString(36).slice(2, 6).toUpperCase()}-${String(Math.floor(1000 + Math.random() * 9000))}`, tax_bureau_status: input.tax_bureau_status ?? 'pending', bound_by: cust ? user.id : null, bound_at: cust ? now : null, remark: input.remark ?? null, created_at: now, updated_at: now };
    db.bound_wechat_groups.push(grp);
    return grp;
  }, true);
}

export async function mutateWechatGroup(user: UserProfile, id: string, input: { action: 'bind' | 'unbind' | 'set_tax_status'; customer_id?: string | null; tax_bureau_status?: TaxBureauStatus; remark?: string | null }) {
  if (!['boss', 'admin', 'sales_manager', 'cs'].includes(user.role)) throw new HttpError(403, 'FORBIDDEN', '仅管理员、主管或实施客服可操作群绑定');
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { data: grp } = await supabase.from('bound_wechat_groups').select('id, customer_id, status').eq('id', id).maybeSingle();
    if (!grp) throw new HttpError(404, 'NOT_FOUND', '群记录不存在');
    const { scope } = await loadSupabaseTeamScope(supabase, user);
    if (user.role === 'sales_manager' && grp.customer_id) {
      const { data: curCust } = await supabase.from('customers').select('owner_id').eq('id', grp.customer_id).maybeSingle();
      if (!curCust?.owner_id || !scope.memberIds.has(curCust.owner_id)) {
        throw new HttpError(403, 'TEAM_FORBIDDEN', '无权操作已绑定至其他销售团队客户的微信群');
      }
    }
    if (input.action === 'bind') {
      if (!input.customer_id) throw new HttpError(400, 'VALIDATION_ERROR', '请选择要绑定的目标客户');
      const { data: cust } = await supabase.from('customers').select('id, tenant_id, owner_id').eq('id', input.customer_id).maybeSingle();
      if (!cust) throw new HttpError(404, 'NOT_FOUND', '目标客户不存在');
      if (user.role === 'sales_manager' && (!cust.owner_id || !scope.memberIds.has(cust.owner_id))) {
        throw new HttpError(403, 'TEAM_FORBIDDEN', '无权将微信群绑定至其他销售团队或未认领客户');
      }
      const { data, error } = await supabase.from('bound_wechat_groups').update({ customer_id: cust.id, tenant_id: cust.tenant_id, status: 'bound', bound_by: user.id, bound_at: new Date().toISOString() }).eq('id', id).select('*').single();
      if (error) throw new HttpError(400, 'DB_ERROR', error.message);
      return data as BoundWechatGroup;
    }
    const patch = input.action === 'unbind' ? { customer_id: null, tenant_id: null, status: 'unbound', tax_bureau_status: 'pending', remark: input.remark || '异常解绑回群池' } : { tax_bureau_status: input.tax_bureau_status };
    const { data, error } = await supabase.from('bound_wechat_groups').update(patch).eq('id', id).select('*').single();
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    return data as BoundWechatGroup;
  }

  return withLocalDb((db) => {
    const grp = db.bound_wechat_groups.find((g) => g.id === id);
    if (!grp) throw new HttpError(404, 'NOT_FOUND', '群记录不存在');
    const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
    if (user.role === 'sales_manager' && grp.customer_id) {
      const curCust = db.customers.find((c) => c.id === grp.customer_id);
      if (!curCust?.owner_id || !scope.memberIds.has(curCust.owner_id)) {
        throw new HttpError(403, 'TEAM_FORBIDDEN', '无权操作已绑定至其他销售团队客户的微信群');
      }
    }
    const now = new Date().toISOString();
    if (input.action === 'bind') {
      if (!input.customer_id) throw new HttpError(400, 'VALIDATION_ERROR', '请选择要绑定的目标客户');
      const cust = db.customers.find((c) => c.id === input.customer_id && !c.deleted_at);
      if (!cust) throw new HttpError(404, 'NOT_FOUND', '目标客户不存在');
      if (user.role === 'sales_manager' && (!cust.owner_id || !scope.memberIds.has(cust.owner_id))) {
        throw new HttpError(403, 'TEAM_FORBIDDEN', '无权将微信群绑定至其他销售团队或未认领客户');
      }
      grp.customer_id = cust.id;
      grp.tenant_id = cust.tenant_id;
      grp.status = 'bound';
      grp.bound_by = user.id;
      grp.bound_at = now;
      if (input.remark !== undefined) grp.remark = input.remark;
    } else if (input.action === 'unbind') {
      grp.customer_id = null;
      grp.tenant_id = null;
      grp.status = 'unbound';
      grp.tax_bureau_status = 'pending';
      grp.remark = input.remark || '异常解绑回群池';
    } else if (input.action === 'set_tax_status' && input.tax_bureau_status) grp.tax_bureau_status = input.tax_bureau_status;
    grp.updated_at = now;
    return grp;
  }, true);
}

// =============================================================================
// 5. 待办任务与跟进日程
// =============================================================================
export async function listTasks(user: UserProfile, status?: string) {
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { scope, users } = await loadSupabaseTeamScope(supabase, user);
    let q = supabase.from('crm_tasks').select('*').order('due_at', { ascending: true });
    if (isCompanyAdmin(user)) {
      // 全公司
    } else if (user.role === 'sales_manager') {
      q = q.in('assignee_id', Array.from(scope.memberIds));
    } else {
      q = q.eq('assignee_id', user.id);
    }
    if (status && status !== 'all') q = q.eq('status', status);
    const [taskRes, custRes] = await Promise.all([
      q,
      isCompanyAdmin(user)
        ? supabase.from('customers').select('id, company_name').is('deleted_at', null)
        : user.role === 'sales_manager'
          ? supabase.from('customers').select('id, company_name').in('owner_id', Array.from(scope.memberIds)).in('pool_status', ['claimed', 'protected']).is('deleted_at', null)
          : supabase.from('customers').select('id, company_name').eq('owner_id', user.id).in('pool_status', ['claimed', 'protected']).is('deleted_at', null),
    ]);
    const custs = (custRes.data ?? []) as Array<{ id: string; company_name: string }>;
    const cmap = new Map(custs.map((c) => [c.id, c.company_name]));
    const uNameMap = new Map(users.map((u) => [u.id, u.full_name]));
    const assignableUsers = users
      .filter((u) => u.is_active && (isCompanyAdmin(user) || scope.memberIds.has(u.id)))
      .map((u) => ({ id: u.id, full_name: u.full_name, role: u.role }));
    return {
      items: ((taskRes.data ?? []) as CrmTask[]).map((t) => ({
        ...t,
        company_name: t.customer_id ? (cmap.get(t.customer_id) ?? null) : null,
        assignee_name: uNameMap.get(t.assignee_id) ?? '',
      })),
      customers_options: custs,
      assignable_users: assignableUsers,
    };
  }

  return withLocalDb((db) => {
    const users = uMap(db);
    const custs = cMap(db);
    const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
    const items: CrmTask[] = db.crm_tasks
      .filter((t) => (isCompanyAdmin(user) || scope.memberIds.has(t.assignee_id)) && (!status || status === 'all' || t.status === status))
      .sort((a, b) => a.due_at.localeCompare(b.due_at))
      .map((t) => ({ ...t, company_name: t.customer_id ? (custs.get(t.customer_id)?.company_name ?? null) : null, assignee_name: users.get(t.assignee_id)?.full_name ?? '' }));
    const customersOptions = db.customers
      .filter((c) => !c.deleted_at && (isCompanyAdmin(user) || (c.owner_id && scope.memberIds.has(c.owner_id) && ['claimed', 'protected'].includes(c.pool_status))))
      .map((c) => ({ id: c.id, company_name: c.company_name }));
    const assignableUsers = db.user_profiles
      .filter((u) => u.is_active && (isCompanyAdmin(user) || scope.memberIds.has(u.id)))
      .map((u) => ({ id: u.id, full_name: u.full_name, role: u.role }));
    return { items, customers_options: customersOptions, assignable_users: assignableUsers };
  });
}

export async function createTask(user: UserProfile, input: { customer_id?: string | null; opportunity_id?: string | null; assignee_id?: string; title: string; due_at: string; priority?: TaskPriority; remark?: string | null }) {
  const targetAssigneeId = input.assignee_id || user.id;
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { scope, users } = await loadSupabaseTeamScope(supabase, user);
    if (targetAssigneeId !== user.id) {
      if (!['boss', 'admin', 'sales_manager'].includes(user.role)) {
        throw new HttpError(403, 'FORBIDDEN', '仅管理层或销售主管可为他人指派任务');
      }
      if (!users.some((u) => u.id === targetAssigneeId && u.is_active)) {
        throw new HttpError(400, 'INVALID_ASSIGNEE', '指派目标成员不存在或已停用');
      }
      if (user.role === 'sales_manager' && !scope.memberIds.has(targetAssigneeId)) {
        throw new HttpError(403, 'TEAM_FORBIDDEN', '仅允许将任务指派给本人或所管团队成员');
      }
    }
    if (input.customer_id && !isCompanyAdmin(user)) {
      const { data: cust } = await supabase.from('customers').select('owner_id, pool_status').eq('id', input.customer_id).maybeSingle();
      if (!cust) throw new HttpError(404, 'NOT_FOUND', '客户不存在');
      assertCustomerOwnedBySalesOrManager(user, cust.owner_id, cust.pool_status, scope);
    }
    const { data, error } = await supabase.from('crm_tasks').insert({ customer_id: input.customer_id || null, opportunity_id: input.opportunity_id || null, assignee_id: targetAssigneeId, title: input.title.trim(), due_at: input.due_at, priority: input.priority ?? 'medium', remark: input.remark ?? null }).select('*').single();
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    return data as CrmTask;
  }

  return withLocalDb((db) => {
    const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
    if (targetAssigneeId !== user.id) {
      if (!['boss', 'admin', 'sales_manager'].includes(user.role)) {
        throw new HttpError(403, 'FORBIDDEN', '仅管理层或销售主管可为他人指派任务');
      }
      if (!db.user_profiles.some((u) => u.id === targetAssigneeId && u.is_active)) {
        throw new HttpError(400, 'INVALID_ASSIGNEE', '指派目标成员不存在或已停用');
      }
      if (user.role === 'sales_manager' && !scope.memberIds.has(targetAssigneeId)) {
        throw new HttpError(403, 'TEAM_FORBIDDEN', '仅允许将任务指派给本人或所管团队成员');
      }
    }
    if (input.customer_id) {
      const cust = db.customers.find((c) => c.id === input.customer_id && !c.deleted_at);
      if (!cust) throw new HttpError(404, 'NOT_FOUND', '客户不存在');
      assertCustomerOwnedBySalesOrManager(user, cust.owner_id, cust.pool_status, scope);
    }
    const now = new Date().toISOString();
    const task: CrmTask = { id: crypto.randomUUID(), customer_id: input.customer_id || null, opportunity_id: input.opportunity_id || null, assignee_id: targetAssigneeId, title: input.title.trim(), due_at: input.due_at, priority: input.priority ?? 'medium', status: 'todo', completed_at: null, remark: input.remark ?? null, created_at: now, updated_at: now };
    db.crm_tasks.push(task);
    return task;
  }, true);
}

export async function toggleTask(user: UserProfile, taskId: string, done: boolean, logFollowup?: boolean) {
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { data: task } = await supabase.from('crm_tasks').select('*').eq('id', taskId).maybeSingle();
    if (!task) throw new HttpError(404, 'NOT_FOUND', '任务不存在');
    const { scope } = await loadSupabaseTeamScope(supabase, user);
    assertTeamOwnerAccess(user, task.assignee_id, scope, '更新任务');
    const { data, error } = await supabase.from('crm_tasks').update({ status: done ? 'done' : 'todo', completed_at: done ? new Date().toISOString() : null }).eq('id', taskId).select('*').single();
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    if (done && logFollowup && task.customer_id) {
      await supabase.from('customer_followups').insert({ customer_id: task.customer_id, author_id: user.id, follow_type: 'phone', content: `完成待办：${task.title}`, is_public_summary: false });
    }
    return data as CrmTask;
  }

  return withLocalDb((db) => {
    const task = db.crm_tasks.find((t) => t.id === taskId);
    if (!task) throw new HttpError(404, 'NOT_FOUND', '任务不存在');
    const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
    assertTeamOwnerAccess(user, task.assignee_id, scope, '更新任务');
    const now = new Date().toISOString();
    task.status = done ? 'done' : 'todo';
    task.completed_at = done ? now : null;
    task.updated_at = now;
    if (done && logFollowup && task.customer_id) {
      const cust = db.customers.find((c) => c.id === task.customer_id && !c.deleted_at);
      if (cust) {
        db.customer_followups.push({ id: crypto.randomUUID(), customer_id: cust.id, author_id: user.id, follow_type: 'phone', content: `完成待办：${task.title}${task.remark ? `（${task.remark}）` : ''}`, next_follow_at: null, is_public_summary: false, created_at: now });
        cust.first_follow_at = cust.first_follow_at ?? now;
        cust.last_follow_at = now;
        cust.reclaim_warned_at = null;
        cust.updated_at = now;
      }
    }
    return task;
  }, true);
}

export async function deleteTask(user: UserProfile, taskId: string) {
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { data: task } = await supabase.from('crm_tasks').select('assignee_id').eq('id', taskId).maybeSingle();
    if (!task) throw new HttpError(404, 'NOT_FOUND', '任务不存在');
    const { scope } = await loadSupabaseTeamScope(supabase, user);
    assertTeamOwnerAccess(user, task.assignee_id, scope, '删除任务');
    const { error } = await supabase.from('crm_tasks').delete().eq('id', taskId);
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    return;
  }

  return withLocalDb((db) => {
    const idx = db.crm_tasks.findIndex((t) => t.id === taskId);
    if (idx === -1) throw new HttpError(404, 'NOT_FOUND', '任务不存在');
    const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
    assertTeamOwnerAccess(user, db.crm_tasks[idx].assignee_id, scope, '删除任务');
    db.crm_tasks.splice(idx, 1);
  }, true);
}

// =============================================================================
// 6. 经营分析报表（严格区分 company / personal 权限范围）、CSV 公式防注入导出、批次与团队
// =============================================================================
function aggregateAnalytics(
  scope: 'company' | 'team' | 'personal',
  user: UserProfile,
  activeCusts: Customer[],
  allContracts: Contract[],
  allOpps: Opportunity[],
  allSubs: Subscription[],
  allUsers: UserProfile[],
  allFollowups: CustomerFollowup[],
  teams: SalesTeam[],
  pools: CustomerPool[],
): AnalyticsData {
  const managedScope = resolveManagedTeamScope(user, teams, allUsers);
  const inScopeOwner = (ownerId: string | null | undefined) => {
    if (scope === 'company') return true;
    if (scope === 'team') return Boolean(ownerId && managedScope.memberIds.has(ownerId));
    return ownerId === user.id;
  };

  const scopedContracts = allContracts.filter((c) => c.status !== 'draft' && c.status !== 'terminated' && inScopeOwner(c.owner_id));
  const scopedOpps = allOpps.filter((o) => inScopeOwner(o.owner_id));
  const openOpps = scopedOpps.filter((o) => o.stage !== 'won' && o.stage !== 'lost');
  const totalContract = scopedContracts.reduce((s, c) => s + Number(c.total_amount), 0);
  const totalPaid = scopedContracts.reduce((s, c) => s + Number(c.paid_amount), 0);

  const stages: OpportunityStage[] = ['qualification', 'demo', 'trial', 'negotiation', 'won'];
  const funnel = stages.map((st) => {
    const list = scopedOpps.filter((o) => o.stage === st);
    return { stage: st, label: OPP_STAGE_LABELS[st], count: list.length, amount: list.reduce((s, o) => s + Number(o.amount), 0), probability: OPP_STAGE_PROBABILITY[st] };
  });

  const prodMap = new Map<string, { name: string; sku_code: string; amount: number; count: number }>();
  for (const c of scopedContracts) {
    for (const it of c.items ?? []) {
      const prev = prodMap.get(it.sku_code) ?? { name: it.name, sku_code: it.sku_code, amount: 0, count: 0 };
      prev.amount += Number(it.amount);
      prev.count += Number(it.qty);
      prodMap.set(it.sku_code, prev);
    }
  }

  // 三级权限：company 看全公司销售；team 仅看主管本人及所管团队成员；personal 仅看本人
  const rankingUsers =
    scope === 'company'
      ? allUsers.filter((u) => ['boss', 'admin', 'sales_manager', 'sales'].includes(u.role))
      : scope === 'team'
        ? allUsers.filter((u) => managedScope.memberIds.has(u.id))
        : allUsers.filter((u) => u.id === user.id);
  const salesRanking = rankingUsers
    .map((u) => ({
      user_id: u.id,
      full_name: u.full_name,
      hold_count: activeCusts.filter((c) => c.owner_id === u.id && c.pool_status === 'claimed').length,
      protected_count: activeCusts.filter((c) => c.owner_id === u.id && c.pool_status === 'protected').length,
      opportunity_amount: allOpps.filter((o) => o.owner_id === u.id && o.stage !== 'lost').reduce((s, o) => s + Number(o.amount), 0),
      contract_amount: allContracts.filter((c) => c.status !== 'draft' && c.status !== 'terminated' && c.owner_id === u.id).reduce((s, c) => s + Number(c.total_amount), 0),
      paid_amount: allContracts.filter((c) => c.status !== 'draft' && c.status !== 'terminated' && c.owner_id === u.id).reduce((s, c) => s + Number(c.paid_amount), 0),
      followup_count: allFollowups.filter((f) => f.author_id === u.id).length,
    }))
    .sort((a, b) => b.contract_amount - a.contract_amount || b.opportunity_amount - a.opportunity_amount);

  const defaultPool = pools.find((p) => p.code === 'default_pool') ?? pools[0];
  const visibleTeams =
    scope === 'company'
      ? teams.filter((t) => t.is_active)
      : scope === 'team'
        ? managedScope.managedTeams
        : [];
  const teamRanking = visibleTeams
    .map((t) => {
      const members = allUsers.filter(
        (u) => u.is_active && (u.team_id === t.id || (t.manager_id && u.id === t.manager_id)),
      );
      const uniqueMembers = Array.from(new Map(members.map((m) => [m.id, m])).values());
      const mIds = new Set(uniqueMembers.map((m) => m.id));
      const holdCap = uniqueMembers.reduce((s, m) => s + computeMemberPoolLimit(m, defaultPool, teams), 0);
      const holdCount = activeCusts.filter((c) => c.owner_id && mIds.has(c.owner_id) && c.pool_status === 'claimed').length;
      const protCount = activeCusts.filter((c) => c.owner_id && mIds.has(c.owner_id) && c.pool_status === 'protected').length;
      const oppAmt = allOpps.filter((o) => mIds.has(o.owner_id) && o.stage !== 'lost').reduce((s, o) => s + Number(o.amount), 0);
      const conAmt = allContracts.filter((c) => c.status !== 'draft' && c.status !== 'terminated' && mIds.has(c.owner_id)).reduce((s, c) => s + Number(c.total_amount), 0);
      const paidAmt = allContracts.filter((c) => c.status !== 'draft' && c.status !== 'terminated' && mIds.has(c.owner_id)).reduce((s, c) => s + Number(c.paid_amount), 0);
      const mgr = t.manager_id ? allUsers.find((u) => u.id === t.manager_id) : null;
      const target = Number(t.monthly_target || 0);
      return {
        team_id: t.id,
        team_name: t.name,
        manager_name: mgr?.full_name ?? null,
        member_count: uniqueMembers.length,
        hold_count: holdCount,
        hold_capacity: holdCap,
        protected_count: protCount,
        opportunity_amount: oppAmt,
        contract_amount: conAmt,
        paid_amount: paidAmt,
        monthly_target: target,
        completion_rate: target > 0 ? Math.round((conAmt / target) * 100) : 0,
      };
    })
    .sort((a, b) => b.contract_amount - a.contract_amount || b.opportunity_amount - a.opportunity_amount);

  const scopedCusts = scope === 'company' ? activeCusts : activeCusts.filter((c) => inScopeOwner(c.owner_id));
  const srcMap = new Map<string, { source: string; total: number; converted: number }>();
  for (const c of scopedCusts) {
    const s = c.lead_source || '未标注';
    const prev = srcMap.get(s) ?? { source: s, total: 0, converted: 0 };
    prev.total += 1;
    if (c.pool_status === 'protected' || c.stage === 'won') prev.converted += 1;
    srcMap.set(s, prev);
  }

  const nowMs = Date.now();
  const visibleSubs = scope === 'company' ? allSubs : allSubs.filter((s) => scopedCusts.some((c) => c.id === s.customer_id));
  return {
    scope,
    team_name: scope === 'team' ? managedScope.teamNames.join(' / ') || '我的销售团队' : null,
    overview: {
      total_contract_amount: totalContract,
      total_paid_amount: totalPaid,
      collection_rate: totalContract > 0 ? Math.round((totalPaid / totalContract) * 100) : 0,
      pipeline_amount: openOpps.reduce((s, o) => s + Number(o.amount), 0),
      weighted_pipeline_amount: Math.round(openOpps.reduce((s, o) => s + (Number(o.amount) * o.probability) / 100, 0)),
      won_count: scopedOpps.filter((o) => o.stage === 'won').length,
      active_subscriptions: visibleSubs.filter((s) => s.status === 'active').length,
      expiring_subscriptions: visibleSubs.filter((s) => (s.status === 'active' || s.status === 'trial') && (new Date(s.end_at).getTime() - nowMs) / 86_400_000 <= 30).length,
    },
    funnel,
    product_revenue: Array.from(prodMap.values()).sort((a, b) => b.amount - a.amount),
    team_ranking: scope === 'personal' ? [] : teamRanking,
    sales_ranking: salesRanking,
    source_breakdown: Array.from(srcMap.values()).sort((a, b) => b.total - a.total),
    pool_health: {
      in_pool: activeCusts.filter((c) => c.pool_status === 'in_pool').length,
      claimed: scopedCusts.filter((c) => c.pool_status === 'claimed').length,
      protected: scopedCusts.filter((c) => c.pool_status === 'protected').length,
      invalid: activeCusts.filter((c) => c.pool_status === 'invalid').length,
    },
  };
}

export async function getAnalyticsData(user: UserProfile): Promise<AnalyticsData> {
  const scope: 'company' | 'team' | 'personal' = ['boss', 'admin', 'finance'].includes(user.role)
    ? 'company'
    : user.role === 'sales_manager'
      ? 'team'
      : 'personal';
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const [custRes, conRes, oppRes, subRes, upRes, fwRes, teamsRes, poolsRes] = await Promise.all([
      supabase.from('customers').select('*').is('deleted_at', null),
      supabase.from('contracts').select('*'),
      supabase.from('opportunities').select('*'),
      supabase.from('subscriptions').select('*'),
      supabase.from('user_profiles').select('*'),
      supabase.from('customer_followups').select('id, author_id, customer_id'),
      supabase.from('sales_teams').select('*'),
      supabase.from('customer_pools').select('*'),
    ]);
    return aggregateAnalytics(
      scope,
      user,
      (custRes.data ?? []) as Customer[],
      (conRes.data ?? []) as Contract[],
      (oppRes.data ?? []) as Opportunity[],
      (subRes.data ?? []) as Subscription[],
      (upRes.data ?? []) as UserProfile[],
      (fwRes.data ?? []) as CustomerFollowup[],
      (teamsRes.data ?? []) as SalesTeam[],
      (poolsRes.data ?? []) as CustomerPool[],
    );
  }

  return withLocalDb((db) =>
    aggregateAnalytics(
      scope,
      user,
      db.customers.filter((c) => !c.deleted_at),
      db.contracts,
      db.opportunities,
      db.subscriptions,
      db.user_profiles,
      db.customer_followups,
      db.sales_teams ?? [],
      db.customer_pools,
    ),
  );
}

export async function exportCustomersCsv(user: UserProfile, scope: 'pool' | 'my_customers' | 'team_customers'): Promise<string> {
  if (user.role === 'finance' && scope === 'pool') throw new HttpError(403, 'FORBIDDEN', '财务角色无权导出公共客户池');
  if (scope === 'team_customers' && !isManager(user)) {
    throw new HttpError(403, 'FORBIDDEN', '仅老板、管理员或销售主管可导出团队客户库');
  }

  const buildCsv = (
    rows: Customer[],
    contacts: CustomerContact[],
    poolById: Map<string, CustomerPool>,
    users: Map<string, string>,
    managedScope: ManagedTeamScope,
    visiblePoolIds: Set<string>,
  ) => {
    const header = ['企业名称', '统一社会信用代码', '所属分池', '归属状态', '负责人', '主体类型', '意向产品', '客户分级', '阶段', '省', '市', '区县', '主联系人', '手机号', '来源'];
    const lines = rows.map((c) => {
      const cts = contacts.filter((ct) => ct.customer_id === c.id);
      const pc = cts.find((ct) => ct.is_primary) ?? cts[0];
      const pool = poolById.get(c.pool_id);
      const allowPlain = canSeePlainWithScope(user, c.owner_id, managedScope, {
        poolVisible: visiblePoolIds.has(c.pool_id),
        maskPhoneInPool: pool?.mask_phone_in_pool,
      });
      const phone = pc?.phone ? (allowPlain ? pc.phone : maskPhone(pc.phone) ?? '') : '';
      return toCsvRow([
        c.company_name,
        c.credit_code ?? '',
        pool?.name ?? '',
        POOL_STATUS_LABELS[c.pool_status],
        c.owner_id ? (users.get(c.owner_id) ?? '') : '公海',
        c.entity_type ?? '',
        (c.intended_products ?? []).join('/'),
        c.tier ?? '',
        STAGE_LABELS[c.stage],
        c.province ?? '',
        c.city ?? '',
        c.district ?? '',
        pc?.name ?? '',
        phone,
        c.lead_source ?? '',
      ]);
    });
    return '\uFEFF' + [toCsvRow(header), ...lines].join('\n');
  };

  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { scope: managedScope, teams } = await loadSupabaseTeamScope(service, user);
    let q = service.from('customers').select('*').is('deleted_at', null);
    if (scope === 'my_customers') {
      q = q.eq('owner_id', user.id).in('pool_status', ['claimed', 'protected']);
    } else if (scope === 'team_customers') {
      q = q.in('pool_status', ['claimed', 'protected']);
      if (user.role === 'sales_manager') {
        q = q.in('owner_id', Array.from(managedScope.memberIds));
      }
    } else {
      q = q.eq('pool_status', 'in_pool');
    }
    const [custRes, poolRes, upRes] = await Promise.all([
      q,
      service.from('customer_pools').select('*'),
      service.from('user_profiles').select('id, full_name'),
    ]);
    const allPools = (poolRes.data ?? []) as CustomerPool[];
    const poolById = new Map(allPools.map((p) => [p.id, p]));
    const visiblePoolIds = new Set(allPools.filter((p) => canViewPool(user, p, teams)).map((p) => p.id));
    const rows = ((custRes.data ?? []) as Customer[]).filter(
      (c) => scope !== 'pool' || visiblePoolIds.has(c.pool_id),
    );
    const ids = rows.map((r) => r.id);
    const { data: ctData } = ids.length ? await service.from('customer_contacts').select('*').in('customer_id', ids) : { data: [] };
    return buildCsv(
      rows,
      (ctData ?? []) as CustomerContact[],
      poolById,
      new Map(((upRes.data ?? []) as Array<{ id: string; full_name: string }>).map((u) => [u.id, u.full_name])),
      managedScope,
      visiblePoolIds,
    );
  }

  return withLocalDb((db) => {
    const teams = db.sales_teams ?? [];
    const managedScope = resolveManagedTeamScope(user, teams, db.user_profiles);
    const poolById = pMap(db);
    const visiblePoolIds = new Set(db.customer_pools.filter((p) => canViewPool(user, p, teams)).map((p) => p.id));
    const rows = db.customers.filter((c) => {
      if (c.deleted_at) return false;
      if (scope === 'my_customers') return c.owner_id === user.id && ['claimed', 'protected'].includes(c.pool_status);
      if (scope === 'team_customers') {
        if (!['claimed', 'protected'].includes(c.pool_status)) return false;
        return isCompanyAdmin(user) || Boolean(c.owner_id && managedScope.memberIds.has(c.owner_id));
      }
      return c.pool_status === 'in_pool' && visiblePoolIds.has(c.pool_id);
    });
    return buildCsv(
      rows,
      db.customer_contacts,
      poolById,
      new Map(db.user_profiles.map((u) => [u.id, u.full_name])),
      managedScope,
      visiblePoolIds,
    );
  });
}

export async function listImportBatches(user: UserProfile): Promise<ImportBatchRecord[]> {
  if (!isManager(user)) throw new HttpError(403, 'FORBIDDEN', '仅管理员或销售主管可查看导表批次');
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const [batchRes, poolRes, userRes, teamsRes] = await Promise.all([
      supabase.from('import_batches').select('*').order('created_at', { ascending: false }).limit(50),
      supabase.from('customer_pools').select('*'),
      supabase.from('user_profiles').select('id, full_name'),
      supabase.from('sales_teams').select('*'),
    ]);
    const allPools = (poolRes.data ?? []) as CustomerPool[];
    const teams = (teamsRes.data ?? []) as SalesTeam[];
    const managedScope = resolveManagedTeamScope(user, teams, []);
    const managedPoolIds = new Set(allPools.filter((p) => p.team_id && managedScope.managedTeamIds.has(p.team_id)).map((p) => p.id));
    const poolMap = new Map(allPools.map((p) => [p.id, p.name]));
    const uNameMap = new Map(((userRes.data ?? []) as Array<{ id: string; full_name: string }>).map((u) => [u.id, u.full_name]));
    return ((batchRes.data ?? []) as ImportBatchRecord[])
      .filter((b) => user.role !== 'sales_manager' || b.operator_id === user.id || (b.pool_id && managedPoolIds.has(b.pool_id)))
      .map((b) => ({
        ...b,
        pool_name: b.pool_id ? (poolMap.get(b.pool_id) ?? '') : '',
        operator_name: b.operator_id ? (uNameMap.get(b.operator_id) ?? '') : '',
      }));
  }
  return withLocalDb((db) => {
    const users = uMap(db);
    const pools = pMap(db);
    const managedScope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
    const managedPoolIds = new Set(db.customer_pools.filter((p) => p.team_id && managedScope.managedTeamIds.has(p.team_id)).map((p) => p.id));
    return db.import_batches
      .filter((b) => user.role !== 'sales_manager' || b.operator_id === user.id || (b.pool_id && managedPoolIds.has(b.pool_id)))
      .slice()
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((b) => ({ ...b, pool_name: b.pool_id ? (pools.get(b.pool_id)?.name ?? '') : '', operator_name: b.operator_id ? (users.get(b.operator_id)?.full_name ?? '') : '' }));
  });
}

export async function listTeamUsersWithStats(user: UserProfile) {
  if (!isManager(user)) throw new HttpError(403, 'FORBIDDEN', '仅管理员或销售主管可查看团队成员');
  const sanitize = (u: UserProfile & Record<string, unknown>): UserProfile => ({
    id: u.id,
    full_name: u.full_name,
    phone: (u.phone as string | null | undefined) ?? null,
    role: u.role,
    department: u.department ?? null,
    team_id: (u.team_id as string | null | undefined) ?? null,
    team_name: (u.team_name as string | null | undefined) ?? null,
    is_active: Boolean(u.is_active),
    created_at: u.created_at,
    updated_at: u.updated_at,
  });
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const [upRes, custRes, fwRes, teamsRes, poolsRes] = await Promise.all([
      supabase.from('user_profiles').select('id, full_name, phone, role, department, team_id, is_active, created_at, updated_at').order('created_at', { ascending: true }),
      supabase.from('customers').select('owner_id, pool_status').is('deleted_at', null),
      supabase.from('customer_followups').select('author_id'),
      supabase.from('sales_teams').select('*'),
      supabase.from('customer_pools').select('*'),
    ]);
    const teams = (teamsRes.data ?? []) as SalesTeam[];
    const tMap = new Map(teams.map((t) => [t.id, t.name]));
    const pools = (poolsRes.data ?? []) as CustomerPool[];
    const defaultPool = pools.find((p) => p.code === 'default_pool') ?? pools[0];
    const allUsers = (upRes.data ?? []) as UserProfile[];
    const scope = resolveManagedTeamScope(user, teams, allUsers);
    const custs = (custRes.data ?? []) as Array<{ owner_id: string | null; pool_status: string }>;
    const fws = (fwRes.data ?? []) as Array<{ author_id: string }>;
    return allUsers
      .filter((u) => isCompanyAdmin(user) || scope.memberIds.has(u.id))
      .map((u) => ({
        ...sanitize({ ...(u as UserProfile & Record<string, unknown>), team_name: u.team_id ? (tMap.get(u.team_id) ?? null) : null }),
        hold_count: custs.filter((c) => c.owner_id === u.id && c.pool_status === 'claimed').length,
        protected_count: custs.filter((c) => c.owner_id === u.id && c.pool_status === 'protected').length,
        followup_count: fws.filter((f) => f.author_id === u.id).length,
        max_hold_count: computeMemberPoolLimit(u, defaultPool, teams),
      }));
  }
  return withLocalDb((db) => {
    const teams = db.sales_teams ?? [];
    const tMap = new Map(teams.map((t) => [t.id, t.name]));
    const defaultPool = db.customer_pools.find((p) => p.code === 'default_pool') ?? db.customer_pools[0];
    const scope = resolveManagedTeamScope(user, teams, db.user_profiles);
    return db.user_profiles
      .filter((u) => isCompanyAdmin(user) || scope.memberIds.has(u.id))
      .map((u) => ({
        ...sanitize({ ...(u as unknown as UserProfile & Record<string, unknown>), team_name: u.team_id ? (tMap.get(u.team_id) ?? null) : null }),
        hold_count: db.customers.filter((c) => !c.deleted_at && c.owner_id === u.id && c.pool_status === 'claimed').length,
        protected_count: db.customers.filter((c) => !c.deleted_at && c.owner_id === u.id && c.pool_status === 'protected').length,
        followup_count: db.customer_followups.filter((f) => f.author_id === u.id).length,
        max_hold_count: computeMemberPoolLimit(u, defaultPool, teams),
      }));
  });
}

export async function updateTeamUser(
  user: UserProfile,
  targetUserId: string,
  patch: { phone?: string; role?: AppRole; is_active?: boolean; department?: string | null; team_id?: string | null },
) {
  if (!['boss', 'admin'].includes(user.role)) throw new HttpError(403, 'FORBIDDEN', '仅老板或系统管理员可调整成员角色与启用状态');
  let cleanPhone: string | undefined;
  if (patch.phone !== undefined) {
    cleanPhone = patch.phone.trim().replace(/[\s\-()（）+]/g, '');
    if (cleanPhone && !/^1[3-9]\d{9}$/.test(cleanPhone)) {
      throw new HttpError(400, 'INVALID_PHONE', '请输入正确的 11 位中国大陆手机号');
    }
  }
  const sanitize = (u: UserProfile): UserProfile => ({
    id: u.id,
    full_name: u.full_name,
    phone: u.phone ?? null,
    role: u.role,
    department: u.department ?? null,
    team_id: u.team_id ?? null,
    is_active: Boolean(u.is_active),
    created_at: u.created_at,
    updated_at: u.updated_at,
  });

  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const updatePayload: Record<string, unknown> = {};
    if (cleanPhone !== undefined) updatePayload.phone = cleanPhone || null;
    if (patch.role !== undefined) updatePayload.role = patch.role;
    if (patch.is_active !== undefined) updatePayload.is_active = patch.is_active;
    if (patch.department !== undefined) updatePayload.department = patch.department;
    if (patch.team_id !== undefined) {
      updatePayload.team_id = patch.team_id || null;
      if (patch.team_id) {
        const { data: team } = await supabase.from('sales_teams').select('name').eq('id', patch.team_id).maybeSingle();
        if (team?.name) updatePayload.department = team.name;
      }
    }
    const { data, error } = await supabase
      .from('user_profiles')
      .update(updatePayload)
      .eq('id', targetUserId)
      .select('id, full_name, phone, role, department, team_id, is_active, created_at, updated_at')
      .single();
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    return sanitize(data as UserProfile);
  }
  return withLocalDb((db) => {
    const target = db.user_profiles.find((u) => u.id === targetUserId);
    if (!target) throw new HttpError(404, 'NOT_FOUND', '成员不存在');
    if (cleanPhone !== undefined) {
      if (cleanPhone && db.user_profiles.some((u) => u.id !== targetUserId && u.phone === cleanPhone)) {
        throw new HttpError(409, 'DUPLICATE_PHONE', `手机号 ${cleanPhone} 已被其他账号绑定`);
      }
      target.phone = cleanPhone || null;
    }
    if (patch.role) target.role = patch.role;
    if (patch.is_active !== undefined) target.is_active = patch.is_active;
    if (patch.department !== undefined) target.department = patch.department;
    if (patch.team_id !== undefined) {
      target.team_id = patch.team_id || null;
      if (patch.team_id) {
        const team = (db.sales_teams ?? []).find((t) => t.id === patch.team_id);
        if (team) target.department = team.name;
      }
    }
    target.updated_at = new Date().toISOString();
    return sanitize(target);
  }, true);
}
