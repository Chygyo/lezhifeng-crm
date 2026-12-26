import crypto from 'node:crypto';
import { getPublicAiConfigView } from './ai-provider';
import { HttpError } from './auth';
import { extractCompanyShortName } from './contract-products';
import { withLocalDb, type LocalDbState } from './local-db';
import {
  computeReclaimInfo,
  getShanghaiDayStartIso,
  maskPhone,
  normalizeCompanyName,
  normalizeCreditCode,
  normalizePhone,
} from './mask';
import { canDeletePool, canDeletePoolCustomer, getWorkspacePanel } from './roles';
import { createSupabaseDataClient, createSupabaseServiceClient, getDbMode, isSupabaseConfigured } from './supabase/server';
import {
  canClaimFromPool,
  canManagePool,
  canUploadToPool,
  canViewPool,
  computeMemberPoolLimit,
  getEffectivePersonalHoldLimit,
  resolveManagedTeamScope,
} from './team-scope';
import {
  CUSTOMER_TO_OPP_STAGE,
  OPP_STAGE_LABELS,
  OPP_STAGE_PROBABILITY,
  type AppRole,
  type BatchActionResult,
  type Customer,
  type CustomerContact,
  type CustomerFollowup,
  type CustomerPool,
  type CustomerPoolLog,
  type CustomerStage,
  type CustomerTier,
  type DashboardData,
  type DedupeMatch,
  type DedupeResult,
  type FollowType,
  type ImportPreviewRow,
  type MyCustomerItem,
  type OpportunityStage,
  type PoolAction,
  type PoolCustomerItem,
  type PoolFilterParams,
  type PoolQuota,
  type PoolStatus,
  type SalesTeam,
  type SavedFilterView,
  type TeamMemberQuotaStat,
  type TeamQuotaSummary,
  type UserProfile,
} from './types';

function uidMap(db: LocalDbState): Map<string, UserProfile> {
  return new Map(db.user_profiles.map((u) => [u.id, u]));
}

function poolMap(db: LocalDbState): Map<string, CustomerPool> {
  return new Map(db.customer_pools.map((p) => [p.id, p]));
}

function primaryContactOf(db: LocalDbState, customerId: string): CustomerContact | null {
  const list = db.customer_contacts.filter((c) => c.customer_id === customerId);
  if (list.length === 0) return null;
  list.sort((a, b) => {
    if (a.is_primary !== b.is_primary) return a.is_primary ? -1 : 1;
    return a.created_at.localeCompare(b.created_at);
  });
  return list[0] ?? null;
}

function getCooldownUntil(db: LocalDbState, customerId: string, userId: string): string | null {
  const nowMs = Date.now();
  const hits = db.customer_pool_logs
    .filter((l) => l.customer_id === customerId && l.from_owner_id === userId && l.cooldown_until)
    .sort((a, b) => (b.cooldown_until ?? '').localeCompare(a.cooldown_until ?? ''));
  const latest = hits[0]?.cooldown_until ?? null;
  if (latest && new Date(latest).getTime() > nowMs) {
    return latest;
  }
  return null;
}

function buildTeamQuotaSummary(
  user: UserProfile,
  pool: CustomerPool,
  teams: SalesTeam[],
  users: Array<Pick<UserProfile, 'id' | 'full_name' | 'role' | 'team_id' | 'is_active'>>,
  activeCustomers: Customer[],
): TeamQuotaSummary | null {
  if (user.role !== 'sales_manager' && user.role !== 'boss' && user.role !== 'admin') return null;
  const scope = resolveManagedTeamScope(user, teams, users);
  const poolCusts = activeCustomers.filter((c) => !c.deleted_at && c.pool_id === pool.id);
  const managerHold = poolCusts.filter((c) => c.owner_id === user.id && c.pool_status === 'claimed').length;
  const managerMax = getEffectivePersonalHoldLimit(user, pool, teams);

  const memberUsers = users.filter((u) => {
    if (user.role === 'sales_manager') return scope.memberIds.has(u.id);
    return u.is_active && ['sales_manager', 'sales'].includes(u.role);
  });

  const members = memberUsers
    .map((u) => {
      const hold = poolCusts.filter((c) => c.owner_id === u.id && c.pool_status === 'claimed').length;
      const max = getEffectivePersonalHoldLimit(u, pool, teams);
      return {
        user_id: u.id,
        full_name: u.full_name,
        role: u.role,
        hold_count: hold,
        max_hold_count: max,
        remaining_hold: max > 0 ? Math.max(max - hold, 0) : 999999,
      };
    })
    .sort((a, b) => {
      if (a.user_id === user.id) return -1;
      if (b.user_id === user.id) return 1;
      if (a.role !== b.role) return a.role === 'sales_manager' ? -1 : 1;
      return b.hold_count - a.hold_count;
    });

  const subMembers = members.filter((m) => m.user_id !== user.id);
  const membersHold = subMembers.reduce((s, m) => s + m.hold_count, 0);
  const membersMax = subMembers.reduce((s, m) => s + m.max_hold_count, 0);

  return {
    team_names: scope.teamNames,
    manager_hold_count: managerHold,
    manager_max_hold: managerMax,
    members_hold_count: membersHold,
    members_max_hold: membersMax,
    team_total_hold_count: managerHold + membersHold,
    team_total_max_hold: managerMax + membersMax,
    members,
  };
}

function throwRpcError(err: { message: string; code?: string }): never {
  const msg = err.message || '数据库操作失败';
  const match = msg.match(/^([A-Z_]+):\s*(.*)$/);
  const parsedCode = match?.[1];
  const cleanMsg = match?.[2] || msg;
  if (err.code === '42501' || (parsedCode && parsedCode.endsWith('FORBIDDEN'))) {
    throw new HttpError(403, parsedCode || 'FORBIDDEN', cleanMsg);
  }
  if (err.code === '28000' || parsedCode === 'UNAUTHENTICATED') {
    throw new HttpError(401, 'UNAUTHENTICATED', cleanMsg);
  }
  throw new HttpError(400, parsedCode || 'RPC_ERROR', cleanMsg);
}

function buildManagerDashboardSummary(
  user: UserProfile,
  teams: SalesTeam[],
  users: Array<Pick<UserProfile, 'id' | 'full_name' | 'role' | 'department' | 'team_id' | 'is_active'>>,
  pools: CustomerPool[],
  activeCustomers: Customer[],
  opps: Array<{ owner_id: string; stage: OpportunityStage; amount: number }>,
  validContracts: Array<{ owner_id: string; total_amount: number; paid_amount: number }>,
  followups: Array<{ author_id: string }>,
): NonNullable<DashboardData['sales_manager_summary']> {
  const scope = resolveManagedTeamScope(user, teams, users);
  const defaultPool = pools.find((p) => p.code === 'default_pool') ?? pools[0];
  const pMap = new Map(pools.map((p) => [p.id, p]));
  const teamUsers = users.filter((u) => scope.memberIds.has(u.id));

  const members: TeamMemberQuotaStat[] = teamUsers
    .map((u) => {
      const uCusts = activeCustomers.filter((c) => !c.deleted_at && c.owner_id === u.id);
      const hold = uCusts.filter((c) => c.pool_status === 'claimed').length;
      const prot = uCusts.filter((c) => c.pool_status === 'protected').length;
      const warn = uCusts.filter((c) => {
        if (c.pool_status !== 'claimed' || c.reclaim_exempt) return false;
        const p = pMap.get(c.pool_id);
        if (!p) return false;
        const info = computeReclaimInfo(c, p);
        return info.is_warning || info.is_overdue;
      }).length;
      const max = computeMemberPoolLimit(u, defaultPool, teams);
      return {
        user_id: u.id,
        full_name: u.full_name,
        role: u.role,
        department: u.department ?? null,
        is_active: u.is_active,
        hold_count: hold,
        max_hold_count: max,
        remaining_hold: max > 0 ? Math.max(max - hold, 0) : 999999,
        protected_count: prot,
        warning_count: warn,
        opportunity_amount: opps
          .filter((o) => o.owner_id === u.id && o.stage !== 'lost')
          .reduce((s, o) => s + Number(o.amount), 0),
        contract_amount: validContracts
          .filter((c) => c.owner_id === u.id)
          .reduce((s, c) => s + Number(c.total_amount), 0),
        paid_amount: validContracts
          .filter((c) => c.owner_id === u.id)
          .reduce((s, c) => s + Number(c.paid_amount), 0),
        followup_count: followups.filter((f) => f.author_id === u.id).length,
      };
    })
    .sort((a, b) => {
      if (a.user_id === user.id) return -1;
      if (b.user_id === user.id) return 1;
      return b.contract_amount - a.contract_amount || b.hold_count - a.hold_count;
    });

  const selfStat = members.find((m) => m.user_id === user.id);
  const subStats = members.filter((m) => m.user_id !== user.id);
  const managerHold = selfStat?.hold_count ?? 0;
  const managerMax =
    selfStat?.max_hold_count ??
    (defaultPool ? getEffectivePersonalHoldLimit(user, defaultPool, teams) : 80);
  const membersHold = subStats.reduce((s, m) => s + m.hold_count, 0);
  const membersMax = subStats.reduce((s, m) => s + m.max_hold_count, 0);
  const teamHold = managerHold + membersHold;
  const teamProtected = members.reduce((s, m) => s + m.protected_count, 0);
  const teamWarning = members.reduce((s, m) => s + m.warning_count, 0);
  const teamMonthlyTarget = scope.managedTeams.reduce((s, t) => s + Number(t.monthly_target || 0), 0);
  const teamContractAmount = validContracts
    .filter((c) => scope.memberIds.has(c.owner_id))
    .reduce((s, c) => s + Number(c.total_amount), 0);
  const teamPaidAmount = validContracts
    .filter((c) => scope.memberIds.has(c.owner_id))
    .reduce((s, c) => s + Number(c.paid_amount), 0);
  const teamPipelineAmount = opps
    .filter((o) => scope.memberIds.has(o.owner_id) && o.stage !== 'won' && o.stage !== 'lost')
    .reduce((s, o) => s + Number(o.amount), 0);
  const teamPool = pools.find((p) => p.team_id && scope.managedTeamIds.has(p.team_id)) ?? null;

  return {
    team_names: scope.teamNames,
    team_pool_id: teamPool?.id ?? null,
    team_pool_name: teamPool?.name ?? null,
    member_count: members.length,
    manager_hold_count: managerHold,
    manager_max_hold: managerMax,
    members_hold_count: membersHold,
    members_max_hold: membersMax,
    team_total_hold_count: teamHold,
    team_total_max_hold: managerMax + membersMax,
    team_hold_count: teamHold,
    team_protected_count: teamProtected,
    team_warning_count: teamWarning,
    team_monthly_target: teamMonthlyTarget,
    team_contract_amount: teamContractAmount,
    team_paid_amount: teamPaidAmount,
    team_pipeline_amount: teamPipelineAmount,
    members,
  };
}

function buildSalesMyTeam(
  user: UserProfile,
  teams: SalesTeam[],
  users: Array<Pick<UserProfile, 'id' | 'full_name' | 'team_id' | 'is_active'>>,
): DashboardData['my_team'] {
  if (!user.team_id) return null;
  const team = teams.find((t) => t.id === user.team_id && t.is_active);
  if (!team) return null;
  const manager = team.manager_id ? users.find((u) => u.id === team.manager_id) : null;
  return {
    id: team.id,
    name: team.name,
    manager_id: team.manager_id,
    manager_name: manager?.full_name ?? null,
    member_count: users.filter((u) => u.team_id === team.id && u.is_active).length,
  };
}

function buildBossTeamRanking(
  teams: SalesTeam[],
  users: Array<Pick<UserProfile, 'id' | 'full_name' | 'role' | 'team_id' | 'is_active'>>,
  defaultPool: CustomerPool | null,
  activeCustomers: Customer[],
  opportunities: Array<{ owner_id: string; stage: string; amount: number }>,
  validContracts: Array<{ owner_id: string; total_amount: number; paid_amount: number }>,
): NonNullable<DashboardData['boss_summary']>['team_ranking'] {
  return teams
    .filter((t) => t.is_active)
    .map((t) => {
      const members = users.filter(
        (u) => u.is_active && (u.team_id === t.id || (t.manager_id && u.id === t.manager_id)),
      );
      const uniqueMembers = Array.from(new Map(members.map((m) => [m.id, m])).values());
      const mIds = new Set(uniqueMembers.map((m) => m.id));
      const holdCap = uniqueMembers.reduce((s, m) => s + computeMemberPoolLimit(m, defaultPool ?? undefined, teams), 0);
      const holdCount = activeCustomers.filter((c) => c.owner_id && mIds.has(c.owner_id) && c.pool_status === 'claimed').length;
      const protCount = activeCustomers.filter((c) => c.owner_id && mIds.has(c.owner_id) && c.pool_status === 'protected').length;
      const oppAmt = opportunities.filter((o) => mIds.has(o.owner_id) && o.stage !== 'lost').reduce((s, o) => s + Number(o.amount), 0);
      const conAmt = validContracts.filter((c) => mIds.has(c.owner_id)).reduce((s, c) => s + Number(c.total_amount), 0);
      const paidAmt = validContracts.filter((c) => mIds.has(c.owner_id)).reduce((s, c) => s + Number(c.paid_amount), 0);
      const mgr = t.manager_id ? users.find((u) => u.id === t.manager_id) : null;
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
}

async function assertManagerTeamAccessSupabase(
  supabase: ReturnType<typeof createSupabaseDataClient>,
  user: UserProfile,
  ownerId: string | null | undefined,
  actionDesc: string,
): Promise<void> {
  if (user.role === 'boss' || user.role === 'admin') return;
  if (user.role !== 'sales_manager') {
    if (ownerId !== user.id) {
      throw new HttpError(403, 'FORBIDDEN', `仅负责人或管理层可${actionDesc}`);
    }
    return;
  }
  if (!ownerId) return;
  const [teamsRes, usersRes] = await Promise.all([
    supabase.from('sales_teams').select('*'),
    supabase.from('user_profiles').select('id, role, team_id, is_active'),
  ]);
  const scope = resolveManagedTeamScope(
    user,
    (teamsRes.data ?? []) as SalesTeam[],
    (usersRes.data ?? []) as Array<Pick<UserProfile, 'id' | 'role' | 'team_id' | 'is_active'>>,
  );
  if (!scope.memberIds.has(ownerId)) {
    throw new HttpError(403, 'TEAM_FORBIDDEN', `无权${actionDesc}其他销售团队的客户`);
  }
}

function computeLocalQuota(db: LocalDbState, user: UserProfile, pool: CustomerPool): PoolQuota {
  const dayStartMs = new Date(getShanghaiDayStartIso()).getTime();
  const activeCustomers = db.customers.filter((c) => !c.deleted_at && c.pool_id === pool.id);
  const currentHold = activeCustomers.filter(
    (c) => c.owner_id === user.id && c.pool_status === 'claimed',
  ).length;
  const protectedCount = activeCustomers.filter(
    (c) => c.owner_id === user.id && c.pool_status === 'protected',
  ).length;
  const todayClaimed = db.customer_pool_logs.filter(
    (l) =>
      l.pool_id === pool.id &&
      l.to_owner_id === user.id &&
      l.action === 'claim' &&
      new Date(l.created_at).getTime() >= dayStartMs,
  ).length;
  const poolAvailable = activeCustomers.filter((c) => c.pool_status === 'in_pool').length;
  const todayNew = activeCustomers.filter(
    (c) => c.pool_status === 'in_pool' && new Date(c.created_at).getTime() >= dayStartMs,
  ).length;
  const teams = db.sales_teams ?? [];
  const effectiveMax = getEffectivePersonalHoldLimit(user, pool, teams);

  return {
    pool_id: pool.id,
    pool_name: pool.name,
    max_hold_count: effectiveMax,
    current_hold_count: currentHold,
    protected_count: protectedCount,
    remaining_hold: effectiveMax > 0 ? Math.max(effectiveMax - currentHold, 0) : 999999,
    daily_claim_limit: pool.daily_claim_limit,
    today_claimed_count: todayClaimed,
    remaining_daily: pool.daily_claim_limit > 0 ? Math.max(pool.daily_claim_limit - todayClaimed, 0) : 999999,
    pool_available_count: poolAvailable,
    today_new_count: todayNew,
    team_quota:
      user.role === 'sales_manager'
        ? buildTeamQuotaSummary(user, pool, teams, db.user_profiles, db.customers)
        : null,
  };
}

function enrichLog(db: LocalDbState, l: CustomerPoolLog): CustomerPoolLog {
  const users = uidMap(db);
  const pools = poolMap(db);
  const cust = db.customers.find((c) => c.id === l.customer_id);
  return {
    ...l,
    company_name: cust?.company_name ?? '未知客户',
    pool_name: pools.get(l.pool_id)?.name ?? '未知分池',
    operator_name: l.operator_id ? (users.get(l.operator_id)?.full_name ?? '未知用户') : '系统自动任务',
    from_owner_name: l.from_owner_id ? (users.get(l.from_owner_id)?.full_name ?? '未知用户') : null,
    to_owner_name: l.to_owner_id ? (users.get(l.to_owner_id)?.full_name ?? '未知用户') : null,
  };
}

function canSeePlainPhone(user: UserProfile, customer: Customer, pool: CustomerPool): boolean {
  if (user.role === 'boss' || user.role === 'admin' || user.role === 'sales_manager') return true;
  if (customer.owner_id === user.id) return true;
  if (!pool.mask_phone_in_pool) return true;
  return false;
}

// =============================================================================
// 1. 分池管理
// =============================================================================
export async function listPools(user: UserProfile): Promise<CustomerPool[]> {
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const [poolsRes, teamsRes, custRes] = await Promise.all([
      supabase.from('customer_pools').select('*').order('created_at', { ascending: true }),
      supabase.from('sales_teams').select('*'),
      supabase.from('customers').select('pool_id, pool_status').is('deleted_at', null),
    ]);
    if (poolsRes.error) throw poolsRes.error;
    const teams = (teamsRes.data ?? []) as SalesTeam[];
    const tNameMap = new Map(teams.map((t) => [t.id, t.name]));
    const countMap = new Map<string, { total: number; in_pool: number; claimed: number }>();
    for (const c of (custRes.data ?? []) as Array<{ pool_id: string; pool_status: PoolStatus }>) {
      const entry = countMap.get(c.pool_id) ?? { total: 0, in_pool: 0, claimed: 0 };
      entry.total += 1;
      if (c.pool_status === 'in_pool') entry.in_pool += 1;
      else if (c.pool_status === 'claimed' || c.pool_status === 'protected') entry.claimed += 1;
      countMap.set(c.pool_id, entry);
    }
    const rows = ((poolsRes.data as CustomerPool[]) ?? []).map((p) => {
      const stat = countMap.get(p.id) ?? { total: 0, in_pool: 0, claimed: 0 };
      return {
        ...p,
        team_name: p.team_id ? (tNameMap.get(p.team_id) ?? null) : null,
        customer_count: stat.total,
        in_pool_count: stat.in_pool,
        claimed_count: stat.claimed,
        can_manage: canManagePool(user, p, teams),
      };
    });
    if (user.role === 'boss' || user.role === 'admin') {
      return rows;
    }
    return rows.filter((p) => canViewPool(user, p, teams));
  }
  return withLocalDb((db) => {
    const teams = db.sales_teams ?? [];
    const tNameMap = new Map(teams.map((t) => [t.id, t.name]));
    const countMap = new Map<string, { total: number; in_pool: number; claimed: number }>();
    for (const c of db.customers) {
      if (c.deleted_at) continue;
      const entry = countMap.get(c.pool_id) ?? { total: 0, in_pool: 0, claimed: 0 };
      entry.total += 1;
      if (c.pool_status === 'in_pool') entry.in_pool += 1;
      else if (c.pool_status === 'claimed' || c.pool_status === 'protected') entry.claimed += 1;
      countMap.set(c.pool_id, entry);
    }
    const rows = db.customer_pools.map((p) => {
      const stat = countMap.get(p.id) ?? { total: 0, in_pool: 0, claimed: 0 };
      return {
        ...p,
        team_name: p.team_id ? (tNameMap.get(p.team_id) ?? null) : null,
        customer_count: stat.total,
        in_pool_count: stat.in_pool,
        claimed_count: stat.claimed,
        can_manage: canManagePool(user, p, teams),
      };
    });
    if (user.role === 'boss' || user.role === 'admin') {
      return rows;
    }
    return rows.filter((p) => canViewPool(user, p, teams));
  });
}

export async function createPool(
  user: UserProfile,
  input: {
    code: string;
    name: string;
    description?: string | null;
    team_id?: string | null;
    is_active?: boolean;
    max_hold_count: number;
    manager_max_hold_count?: number;
    daily_claim_limit: number;
    first_follow_days: number;
    inactive_reclaim_days: number;
    warn_before_days: number;
    cooldown_days: number;
    mask_phone_in_pool: boolean;
    allowed_roles: AppRole[];
  },
): Promise<CustomerPool> {
  if (!['boss', 'admin', 'sales_manager'].includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '仅管理员或销售主管可新建客户分池');
  }
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    if (user.role === 'sales_manager') {
      if (!input.team_id) {
        throw new HttpError(403, 'FORBIDDEN', '销售主管仅可为本人所管团队创建专属客户池，无权创建公司公共池');
      }
      const { data: teamsData } = await supabase.from('sales_teams').select('*');
      const teams = (teamsData ?? []) as SalesTeam[];
      const scope = resolveManagedTeamScope(user, teams, []);
      if (!scope.managedTeamIds.has(input.team_id)) {
        throw new HttpError(403, 'FORBIDDEN', '无权为其他销售团队创建专属客户池');
      }
      const { data: existingTeamPool } = await supabase
        .from('customer_pools')
        .select('id')
        .eq('team_id', input.team_id)
        .maybeSingle();
      if (existingTeamPool) {
        throw new HttpError(409, 'TEAM_POOL_EXISTS', '该销售团队已绑定专属客户池');
      }
    }
    const { data, error } = await supabase
      .from('customer_pools')
      .insert({
        ...input,
        team_id: input.team_id || null,
        manager_max_hold_count: input.manager_max_hold_count ?? Math.max(input.max_hold_count, 80),
      })
      .select('*')
      .single();
    if (error) {
      if (error.code === '23505') {
        throw new HttpError(409, 'TEAM_POOL_EXISTS', '分池编码已存在或该销售团队已绑定专属客户池');
      }
      throw new HttpError(400, 'DB_ERROR', error.message);
    }
    return data as CustomerPool;
  }
  return withLocalDb((db) => {
    if (user.role === 'sales_manager') {
      if (!input.team_id) {
        throw new HttpError(403, 'FORBIDDEN', '销售主管仅可为本人所管团队创建专属客户池，无权创建公司公共池');
      }
      const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], []);
      if (!scope.managedTeamIds.has(input.team_id)) {
        throw new HttpError(403, 'FORBIDDEN', '无权为其他销售团队创建专属客户池');
      }
    }
    if (db.customer_pools.some((p) => p.code === input.code)) {
      throw new HttpError(400, 'DUPLICATE_CODE', `分池编码 ${input.code} 已存在`);
    }
    if (input.team_id && db.customer_pools.some((p) => p.team_id === input.team_id)) {
      throw new HttpError(409, 'TEAM_POOL_EXISTS', '该销售团队已绑定专属客户池');
    }
    const now = new Date().toISOString();
    const created: CustomerPool = {
      id: crypto.randomUUID(),
      code: input.code,
      name: input.name,
      description: input.description ?? null,
      team_id: input.team_id || null,
      is_active: input.is_active ?? true,
      max_hold_count: input.max_hold_count,
      manager_max_hold_count: input.manager_max_hold_count ?? Math.max(input.max_hold_count, 80),
      daily_claim_limit: input.daily_claim_limit,
      first_follow_days: input.first_follow_days,
      inactive_reclaim_days: input.inactive_reclaim_days,
      warn_before_days: input.warn_before_days,
      cooldown_days: input.cooldown_days,
      mask_phone_in_pool: input.mask_phone_in_pool,
      allowed_roles: input.allowed_roles,
      created_at: now,
      updated_at: now,
    };
    db.customer_pools.push(created);
    return created;
  }, true);
}

export async function updatePool(
  user: UserProfile,
  poolId: string,
  patch: Partial<Omit<CustomerPool, 'id' | 'code' | 'created_at' | 'updated_at'>>,
): Promise<CustomerPool> {
  if (!['boss', 'admin', 'sales_manager'].includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '仅老板、系统管理员或对应团队销售主管可修改分池规则');
  }
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const [poolRes, teamsRes] = await Promise.all([
      supabase.from('customer_pools').select('*').eq('id', poolId).maybeSingle(),
      supabase.from('sales_teams').select('*'),
    ]);
    const targetPool = (poolRes.data ?? null) as CustomerPool | null;
    if (!targetPool) throw new HttpError(404, 'NOT_FOUND', '分池不存在');
    const teams = (teamsRes.data ?? []) as SalesTeam[];
    if (!canManagePool(user, targetPool, teams)) {
      throw new HttpError(403, 'FORBIDDEN', '仅老板、系统管理员或对应团队销售主管可修改该客户池规则');
    }
    if (user.role === 'sales_manager') {
      if ('team_id' in patch && patch.team_id !== targetPool.team_id) {
        throw new HttpError(403, 'FORBIDDEN', '销售主管不可变更客户池归属团队');
      }
      if (patch.allowed_roles && !patch.allowed_roles.includes('sales_manager')) {
        throw new HttpError(403, 'FORBIDDEN', '不可移除销售主管对本团队池的访问权限');
      }
    }
    const { data, error } = await supabase
      .from('customer_pools')
      .update(patch)
      .eq('id', poolId)
      .select('*')
      .single();
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    return data as CustomerPool;
  }
  return withLocalDb((db) => {
    const pool = db.customer_pools.find((p) => p.id === poolId);
    if (!pool) {
      throw new HttpError(404, 'NOT_FOUND', '分池不存在');
    }
    if (!canManagePool(user, pool, db.sales_teams ?? [])) {
      throw new HttpError(403, 'FORBIDDEN', '仅老板、系统管理员或对应团队销售主管可修改该客户池规则');
    }
    if (user.role === 'sales_manager') {
      if ('team_id' in patch && patch.team_id !== pool.team_id) {
        throw new HttpError(403, 'FORBIDDEN', '销售主管不可变更客户池归属团队');
      }
      if (patch.allowed_roles && !patch.allowed_roles.includes('sales_manager')) {
        throw new HttpError(403, 'FORBIDDEN', '不可移除销售主管对本团队池的访问权限');
      }
    }
    Object.assign(pool, patch, { updated_at: new Date().toISOString() });
    return pool;
  }, true);
}

export async function deletePool(
  user: UserProfile,
  poolId: string,
  options?: {
    mode?: 'migrate' | 'delete_in_pool';
    target_pool_id?: string | null;
    reason?: string;
  },
): Promise<{
  deleted_pool_id: string;
  deleted_pool_name: string;
  mode: 'migrate' | 'delete_in_pool';
  target_pool_id: string;
  target_pool_name: string;
  migrated_count: number;
  deleted_customer_count: number;
}> {
  if (!canDeletePool(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '仅老板、系统管理员或对应团队销售主管可删除客户池');
  }
  const mode: 'migrate' | 'delete_in_pool' = options?.mode === 'delete_in_pool' ? 'delete_in_pool' : 'migrate';
  const reason = options?.reason?.trim() || (user.role === 'sales_manager' ? '销售主管删除本团队客户分池' : '管理员删除客户分池');
  const now = new Date().toISOString();

  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const [poolsRes, teamsRes] = await Promise.all([
      supabase.from('customer_pools').select('*').order('created_at', { ascending: true }),
      supabase.from('sales_teams').select('*'),
    ]);
    if (poolsRes.error) throw new HttpError(400, 'DB_ERROR', poolsRes.error.message);
    const allPools = (poolsRes.data ?? []) as CustomerPool[];
    const teams = (teamsRes.data ?? []) as SalesTeam[];
    const pool = allPools.find((p) => p.id === poolId);
    if (!pool) {
      throw new HttpError(404, 'NOT_FOUND', '客户池不存在');
    }
    if (!canManagePool(user, pool, teams)) {
      throw new HttpError(403, 'FORBIDDEN', '仅老板、系统管理员或对应团队销售主管可删除该客户池');
    }
    if (pool.code === 'default_pool') {
      throw new HttpError(400, 'CANNOT_DELETE_DEFAULT_POOL', '系统默认公共总客户池不可删除');
    }
    const others = allPools.filter((p) => p.id !== poolId);
    if (others.length === 0) {
      throw new HttpError(400, 'LAST_POOL_FORBIDDEN', '系统至少需要保留一个客户池');
    }
    const fallbackPool = options?.target_pool_id
      ? others.find((p) => p.id === options.target_pool_id)
      : (others.find((p) => p.code === 'default_pool') ?? others.find((p) => canViewPool(user, p, teams)) ?? others[0]);
    if (!fallbackPool) {
      throw new HttpError(400, 'INVALID_TARGET_POOL', '指定的迁移目标客户池无效');
    }
    if (user.role === 'sales_manager' && !canViewPool(user, fallbackPool, teams)) {
      throw new HttpError(403, 'FORBIDDEN', '不可将客户迁移至其他销售团队的专属客户池');
    }

    const { data: poolCustsData, error: custErr } = await supabase
      .from('customers')
      .select('id, pool_status, deleted_at, company_name')
      .eq('pool_id', poolId);
    if (custErr) throw new HttpError(400, 'DB_ERROR', custErr.message);
    const allPoolCusts = (poolCustsData ?? []) as Array<{
      id: string;
      pool_status: PoolStatus;
      deleted_at: string | null;
      company_name: string;
    }>;
    const activeCusts = allPoolCusts.filter((c) => !c.deleted_at);
    const inPoolCusts = activeCusts.filter((c) => c.pool_status === 'in_pool');
    const heldCusts = activeCusts.filter((c) => c.pool_status === 'claimed' || c.pool_status === 'protected');

    let migratedCount = 0;
    let deletedCustomerCount = 0;

    if (mode === 'delete_in_pool') {
      if (heldCusts.length > 0) {
        throw new HttpError(
          409,
          'POOL_HAS_HELD_CUSTOMERS',
          `该分池下仍有 ${heldCusts.length} 家跟进中或重点保护客户，请改选迁移客户后再删除，或先将其收回至公海`,
        );
      }
      if (inPoolCusts.length > 0) {
        const ids = inPoolCusts.map((c) => c.id);
        const { error: softDelErr } = await supabase
          .from('customers')
          .update({
            deleted_at: now,
            pool_status: 'invalid',
            owner_id: null,
            pool_id: fallbackPool.id,
            updated_at: now,
          })
          .in('id', ids);
        if (softDelErr) throw new HttpError(400, 'DB_ERROR', softDelErr.message);

        await supabase.from('customer_pool_logs').insert(
          ids.map((cid) => ({
            customer_id: cid,
            pool_id: fallbackPool.id,
            action: 'mark_invalid' as PoolAction,
            operator_id: user.id,
            from_owner_id: null,
            to_owner_id: null,
            reason: `${reason}（随分池「${pool.name}」一并删除）`,
            cooldown_until: null,
            metadata: { deleted_with_pool_id: pool.id, deleted_with_pool_name: pool.name },
          })),
        );
        deletedCustomerCount = inPoolCusts.length;
      }
    } else {
      migratedCount = activeCusts.length;
    }

    // 外键安全迁移：确保没有任何 customers / logs / import_batches 仍引用该 pool_id
    const { error: migCustErr } = await supabase
      .from('customers')
      .update({ pool_id: fallbackPool.id, updated_at: now })
      .eq('pool_id', poolId);
    if (migCustErr) throw new HttpError(400, 'DB_ERROR', migCustErr.message);

    const { error: migLogErr } = await supabase
      .from('customer_pool_logs')
      .update({ pool_id: fallbackPool.id })
      .eq('pool_id', poolId);
    if (migLogErr) throw new HttpError(400, 'DB_ERROR', migLogErr.message);

    const { error: migBatchErr } = await supabase
      .from('import_batches')
      .update({ pool_id: fallbackPool.id })
      .eq('pool_id', poolId);
    if (migBatchErr) throw new HttpError(400, 'DB_ERROR', migBatchErr.message);

    const { error: delErr } = await supabase
      .from('customer_pools')
      .delete()
      .eq('id', poolId);
    if (delErr) throw new HttpError(400, 'DB_ERROR', delErr.message);

    return {
      deleted_pool_id: pool.id,
      deleted_pool_name: pool.name,
      mode,
      target_pool_id: fallbackPool.id,
      target_pool_name: fallbackPool.name,
      migrated_count: migratedCount,
      deleted_customer_count: deletedCustomerCount,
    };
  }

  return withLocalDb((db) => {
    const poolIdx = db.customer_pools.findIndex((p) => p.id === poolId);
    if (poolIdx === -1) {
      throw new HttpError(404, 'NOT_FOUND', '客户池不存在');
    }
    const pool = db.customer_pools[poolIdx];
    const teams = db.sales_teams ?? [];
    if (!canManagePool(user, pool, teams)) {
      throw new HttpError(403, 'FORBIDDEN', '仅老板、系统管理员或对应团队销售主管可删除该客户池');
    }
    if (pool.code === 'default_pool') {
      throw new HttpError(400, 'CANNOT_DELETE_DEFAULT_POOL', '系统默认公共总客户池不可删除');
    }
    const others = db.customer_pools.filter((p) => p.id !== poolId);
    if (others.length === 0) {
      throw new HttpError(400, 'LAST_POOL_FORBIDDEN', '系统至少需要保留一个客户池');
    }
    const fallbackPool = options?.target_pool_id
      ? others.find((p) => p.id === options.target_pool_id)
      : (others.find((p) => p.code === 'default_pool') ?? others.find((p) => canViewPool(user, p, teams)) ?? others[0]);
    if (!fallbackPool) {
      throw new HttpError(400, 'INVALID_TARGET_POOL', '指定的迁移目标客户池无效');
    }
    if (user.role === 'sales_manager' && !canViewPool(user, fallbackPool, teams)) {
      throw new HttpError(403, 'FORBIDDEN', '不可将客户迁移至其他销售团队的专属客户池');
    }

    const activeCusts = db.customers.filter((c) => !c.deleted_at && c.pool_id === poolId);
    const inPoolCusts = activeCusts.filter((c) => c.pool_status === 'in_pool');
    const heldCusts = activeCusts.filter((c) => c.pool_status === 'claimed' || c.pool_status === 'protected');

    let migratedCount = 0;
    let deletedCustomerCount = 0;

    if (mode === 'delete_in_pool') {
      if (heldCusts.length > 0) {
        throw new HttpError(
          409,
          'POOL_HAS_HELD_CUSTOMERS',
          `该分池下仍有 ${heldCusts.length} 家跟进中或重点保护客户，请改选迁移客户后再删除，或先将其收回至公海`,
        );
      }
      for (const c of inPoolCusts) {
        c.deleted_at = now;
        c.pool_status = 'invalid';
        c.owner_id = null;
        c.pool_id = fallbackPool.id;
        c.updated_at = now;
        db.customer_pool_logs.unshift({
          id: crypto.randomUUID(),
          customer_id: c.id,
          pool_id: fallbackPool.id,
          action: 'mark_invalid',
          operator_id: user.id,
          from_owner_id: null,
          to_owner_id: null,
          reason: `${reason}（随分池「${pool.name}」一并删除）`,
          cooldown_until: null,
          metadata: { deleted_with_pool_id: pool.id, deleted_with_pool_name: pool.name },
          created_at: now,
        });
      }
      deletedCustomerCount = inPoolCusts.length;
    } else {
      migratedCount = activeCusts.length;
    }

    for (const c of db.customers) {
      if (c.pool_id === poolId) {
        c.pool_id = fallbackPool.id;
        c.updated_at = now;
      }
    }
    for (const l of db.customer_pool_logs) {
      if (l.pool_id === poolId) l.pool_id = fallbackPool.id;
    }
    for (const b of db.import_batches) {
      if (b.pool_id === poolId) b.pool_id = fallbackPool.id;
    }

    db.customer_pools.splice(poolIdx, 1);

    return {
      deleted_pool_id: pool.id,
      deleted_pool_name: pool.name,
      mode,
      target_pool_id: fallbackPool.id,
      target_pool_name: fallbackPool.name,
      migrated_count: migratedCount,
      deleted_customer_count: deletedCustomerCount,
    };
  }, true);
}

export async function deletePoolCustomers(
  user: UserProfile,
  customerIds: string[],
  reason?: string,
): Promise<{
  succeeded: Array<{ customer_id: string; company_name: string }>;
  failed: Array<{ customer_id: string; company_name?: string; code: string; message: string }>;
  summary: { total: number; succeeded: number; failed: number };
}> {
  if (!canDeletePoolCustomer(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '仅老板、系统管理员或对应团队销售主管可删除客户池客户');
  }
  const uniqueIds = Array.from(new Set(customerIds.filter(Boolean)));
  const cleanReason = reason?.trim() || (user.role === 'sales_manager' ? '销售主管从团队客户池删除客户' : '管理员从客户池删除客户');
  const now = new Date().toISOString();

  const succeeded: Array<{ customer_id: string; company_name: string }> = [];
  const failed: Array<{ customer_id: string; company_name?: string; code: string; message: string }> = [];

  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const [rowsRes, poolsRes, teamsRes] = await Promise.all([
      supabase.from('customers').select('id, pool_id, pool_status, company_name, deleted_at').in('id', uniqueIds),
      supabase.from('customer_pools').select('*'),
      supabase.from('sales_teams').select('*'),
    ]);
    if (rowsRes.error) throw new HttpError(400, 'DB_ERROR', rowsRes.error.message);

    const poolMapById = new Map(((poolsRes.data ?? []) as CustomerPool[]).map((p) => [p.id, p]));
    const teams = (teamsRes.data ?? []) as SalesTeam[];
    const rowMap = new Map(
      ((rowsRes.data ?? []) as Array<{
        id: string;
        pool_id: string;
        pool_status: PoolStatus;
        company_name: string;
        deleted_at: string | null;
      }>).map((r) => [r.id, r]),
    );

    for (const id of uniqueIds) {
      const cust = rowMap.get(id);
      if (!cust || cust.deleted_at) {
        failed.push({ customer_id: id, code: 'NOT_FOUND', message: '客户不存在或已被删除' });
        continue;
      }
      const custPool = poolMapById.get(cust.pool_id);
      if (!custPool || !canManagePool(user, custPool, teams)) {
        failed.push({
          customer_id: id,
          company_name: cust.company_name,
          code: 'FORBIDDEN',
          message: '销售主管仅可删除本团队专属客户池内的公海客户',
        });
        continue;
      }
      if (cust.pool_status !== 'in_pool') {
        failed.push({
          customer_id: id,
          company_name: cust.company_name,
          code: 'INVALID_STATUS',
          message: '该客户处于跟进中或重点保护状态，请先收回至公海后再删除',
        });
        continue;
      }
      const { error: updErr } = await supabase
        .from('customers')
        .update({
          deleted_at: now,
          pool_status: 'invalid',
          owner_id: null,
          updated_at: now,
        })
        .eq('id', id)
        .eq('pool_status', 'in_pool')
        .is('deleted_at', null);
      if (updErr) {
        failed.push({
          customer_id: id,
          company_name: cust.company_name,
          code: 'DB_ERROR',
          message: updErr.message,
        });
        continue;
      }
      await supabase.from('customer_pool_logs').insert({
        customer_id: id,
        pool_id: cust.pool_id,
        action: 'mark_invalid' as PoolAction,
        operator_id: user.id,
        from_owner_id: null,
        to_owner_id: null,
        reason: cleanReason,
        cooldown_until: null,
        metadata: { deleted_from_pool: true },
      });
      succeeded.push({ customer_id: id, company_name: cust.company_name });
    }

    return {
      succeeded,
      failed,
      summary: { total: uniqueIds.length, succeeded: succeeded.length, failed: failed.length },
    };
  }

  return withLocalDb((db) => {
    const pMapLocal = poolMap(db);
    const teams = db.sales_teams ?? [];
    for (const id of uniqueIds) {
      const cust = db.customers.find((c) => c.id === id && !c.deleted_at);
      if (!cust) {
        failed.push({ customer_id: id, code: 'NOT_FOUND', message: '客户不存在或已被删除' });
        continue;
      }
      const custPool = pMapLocal.get(cust.pool_id);
      if (!custPool || !canManagePool(user, custPool, teams)) {
        failed.push({
          customer_id: id,
          company_name: cust.company_name,
          code: 'FORBIDDEN',
          message: '销售主管仅可删除本团队专属客户池内的公海客户',
        });
        continue;
      }
      if (cust.pool_status !== 'in_pool') {
        failed.push({
          customer_id: id,
          company_name: cust.company_name,
          code: 'INVALID_STATUS',
          message: '该客户处于跟进中或重点保护状态，请先收回至公海后再删除',
        });
        continue;
      }
      cust.deleted_at = now;
      cust.pool_status = 'invalid';
      cust.owner_id = null;
      cust.updated_at = now;
      db.customer_pool_logs.unshift({
        id: crypto.randomUUID(),
        customer_id: cust.id,
        pool_id: cust.pool_id,
        action: 'mark_invalid',
        operator_id: user.id,
        from_owner_id: null,
        to_owner_id: null,
        reason: cleanReason,
        cooldown_until: null,
        metadata: { deleted_from_pool: true },
        created_at: now,
      });
      succeeded.push({ customer_id: cust.id, company_name: cust.company_name });
    }

    return {
      succeeded,
      failed,
      summary: { total: uniqueIds.length, succeeded: succeeded.length, failed: failed.length },
    };
  }, true);
}

// =============================================================================
// 2. 工作台汇总
// =============================================================================
export async function getDashboardData(user: UserProfile): Promise<DashboardData> {
  const mode = getDbMode();
  const panel = getWorkspacePanel(user.role);

  if (mode !== 'local') {
    const service = createSupabaseDataClient();
    const aiView = panel === 'admin' ? await getPublicAiConfigView() : null;
    const isMgr = ['boss', 'admin', 'sales_manager'].includes(user.role);
    const dayStart = getShanghaiDayStartIso();
    const nowMs = Date.now();

    const [
      pools,
      myCusts,
      logsRes,
      custsRes,
      usersRes,
      teamsRes,
      contractsRes,
      oppsRes,
      subsRes,
      groupsRes,
      tasksRes,
      fwsRes,
    ] = await Promise.all([
      listPools(user),
      listMyCustomers(user, {}),
      service.from('customer_pool_logs').select('*').order('created_at', { ascending: false }).limit(120),
      service.from('customers').select('*').is('deleted_at', null),
      service.from('user_profiles').select('id, full_name, role, department, team_id, is_active, locked_until'),
      service.from('sales_teams').select('*'),
      service.from('contracts').select('*'),
      service.from('opportunities').select('*'),
      service.from('subscriptions').select('*'),
      service.from('bound_wechat_groups').select('id, status'),
      service.from('crm_tasks').select('*').eq('status', 'todo').order('due_at', { ascending: true }),
      service.from('customer_followups').select('id, author_id'),
    ]);

    const active = ((custsRes.data ?? []) as Customer[]).filter((c) => !c.deleted_at);
    const poolMapById = new Map(pools.map((p) => [p.id, p]));
    const uRows = (usersRes.data ?? []) as Array<{ id: string; full_name: string; role: AppRole; department: string | null; team_id: string | null; is_active: boolean; locked_until: string | null }>;
    const teams = (teamsRes.data ?? []) as SalesTeam[];
    const scope = resolveManagedTeamScope(user, teams, uRows);
    const isCompanyMgr = user.role === 'boss' || user.role === 'admin';
    const userNameMap = new Map(uRows.map((u) => [u.id, u.full_name]));
    const custNameMap = new Map(active.map((c) => [c.id, c.company_name]));
    const defaultPool = pools.find((p) => p.code === 'default_pool') ?? pools[0];

    const visiblePoolIds = new Set(pools.map((p) => p.id));
    const poolAvailableCount = active.filter((c) => c.pool_status === 'in_pool' && visiblePoolIds.has(c.pool_id)).length;
    const todayNewCount = active.filter(
      (c) =>
        c.pool_status === 'in_pool' &&
        visiblePoolIds.has(c.pool_id) &&
        new Date(c.created_at).getTime() >= new Date(dayStart).getTime(),
    ).length;

    const allContracts = (contractsRes.data ?? []) as Array<{
      id: string;
      contract_no: string;
      customer_id: string;
      opportunity_id: string | null;
      owner_id: string;
      title: string;
      items: Array<{ sku_code: string; name: string; qty: number; unit_price: number; amount: number }>;
      total_amount: number;
      paid_amount: number;
      invoiced_amount: number;
      invoice_no: string | null;
      status: 'draft' | 'active' | 'completed' | 'terminated';
      signed_date: string | null;
      start_date: string | null;
      end_date: string | null;
      created_at: string;
      updated_at: string;
    }>;
    const validContracts = allContracts
      .filter((c) => c.status !== 'draft' && c.status !== 'terminated')
      .map((c) => ({
        ...c,
        total_amount: Number(c.total_amount),
        paid_amount: Number(c.paid_amount),
        invoiced_amount: Number(c.invoiced_amount),
      }));
    const scopedContracts = isCompanyMgr || user.role === 'finance'
      ? validContracts
      : validContracts.filter((c) => scope.memberIds.has(c.owner_id));
    const totalContractAmount = scopedContracts.reduce((s, c) => s + c.total_amount, 0);
    const totalPaidAmount = scopedContracts.reduce((s, c) => s + c.paid_amount, 0);

    const allOpps = ((oppsRes.data ?? []) as Array<{ id: string; owner_id: string; stage: OpportunityStage; amount: number; probability: number }>).map((o) => ({
      ...o,
      amount: Number(o.amount),
      probability: Number(o.probability),
    }));
    const openOpps = allOpps.filter((o) => o.stage !== 'won' && o.stage !== 'lost' && (isCompanyMgr || scope.memberIds.has(o.owner_id)));
    const pipelineAmount = openOpps.reduce((s, o) => s + o.amount, 0);

    const allSubs = (subsRes.data ?? []) as Array<{ status: string; end_at: string }>;
    const expiringSubs = allSubs.filter((s) => {
      if (s.status !== 'active' && s.status !== 'trial') return false;
      const daysLeft = Math.ceil((new Date(s.end_at).getTime() - nowMs) / 86_400_000);
      return daysLeft <= 30;
    }).length;
    const unclaimedGroups = ((groupsRes.data ?? []) as Array<{ status: string }>).filter((g) => g.status === 'unclaimed').length;

    const allTodoTasks = (tasksRes.data ?? []) as Array<NonNullable<DashboardData['upcoming_tasks']>[number]>;
    const visibleTodoTasks = allTodoTasks
      .filter((t) => isCompanyMgr || user.role === 'finance' || scope.memberIds.has(t.assignee_id) || t.requester_id === user.id)
      .sort((a, b) => {
        const aPay = a.task_type === 'payment_confirm' ? 0 : 1;
        const bPay = b.task_type === 'payment_confirm' ? 0 : 1;
        if (aPay !== bPay) return aPay - bPay;
        return a.due_at.localeCompare(b.due_at);
      });
    const upcomingTasks = visibleTodoTasks
      .slice(0, 6)
      .map((t) => ({
        ...t,
        company_name: t.customer_id ? (custNameMap.get(t.customer_id) ?? null) : null,
        assignee_name: userNameMap.get(t.assignee_id) ?? '',
        requester_name: t.requester_id ? (userNameMap.get(t.requester_id) ?? null) : null,
      }));

    const recentLogs = ((logsRes.data ?? []) as CustomerPoolLog[])
      .filter((l) => isCompanyMgr || scope.memberIds.has(l.operator_id ?? '') || scope.memberIds.has(l.from_owner_id ?? '') || scope.memberIds.has(l.to_owner_id ?? ''))
      .slice(0, 10)
      .map((l) => ({
        ...l,
        company_name: custNameMap.get(l.customer_id) ?? '已删除客户',
        operator_name: l.operator_id ? (userNameMap.get(l.operator_id) ?? '未知') : '系统自动任务',
        from_owner_name: l.from_owner_id ? (userNameMap.get(l.from_owner_id) ?? '未知') : null,
        to_owner_name: l.to_owner_id ? (userNameMap.get(l.to_owner_id) ?? '未知') : null,
      }));

    const warningCustomers = myCusts.items
      .filter((i) => i.reclaim_info.is_warning || i.reclaim_info.is_overdue)
      .sort((a, b) => (a.reclaim_info.days_left ?? 999) - (b.reclaim_info.days_left ?? 999));

    const base: DashboardData = {
      mode,
      panel,
      user,
      stats: {
        pool_available_count: poolAvailableCount,
        today_new_count: todayNewCount,
        my_hold_count: myCusts.summary.hold_count,
        my_protected_count: myCusts.summary.protected_count,
        my_warning_count: warningCustomers.length,
        default_max_hold: defaultPool ? getEffectivePersonalHoldLimit(user, defaultPool, teams) : 50,
        total_contract_amount: totalContractAmount,
        total_paid_amount: totalPaidAmount,
        pipeline_amount: pipelineAmount,
        expiring_subscriptions_count: expiringSubs,
        unclaimed_groups_count: unclaimedGroups,
        todo_tasks_count: upcomingTasks.length,
      },
      warning_customers: warningCustomers.slice(0, 6),
      recent_logs: recentLogs,
      upcoming_tasks: upcomingTasks,
      my_team: user.role === 'sales' ? buildSalesMyTeam(user, teams, uRows) : null,
    };

    if (panel === 'boss') {
      const stages: OpportunityStage[] = ['qualification', 'demo', 'trial', 'negotiation', 'won'];
      const funnel = stages.map((st) => {
        const list = allOpps.filter((o) => o.stage === st);
        return {
          stage: st,
          label: OPP_STAGE_LABELS[st],
          count: list.length,
          amount: list.reduce((s, o) => s + o.amount, 0),
          probability: OPP_STAGE_PROBABILITY[st],
        };
      });
      const weightedPipeline = allOpps
        .filter((o) => o.stage !== 'won' && o.stage !== 'lost')
        .reduce((s, o) => s + Math.round((o.amount * o.probability) / 100), 0);
      const prodMap = new Map<string, { name: string; sku_code: string; amount: number; count: number }>();
      for (const c of validContracts) {
        for (const it of c.items ?? []) {
          const prev = prodMap.get(it.sku_code) ?? { name: it.name, sku_code: it.sku_code, amount: 0, count: 0 };
          prev.amount += Number(it.amount);
          prev.count += Number(it.qty);
          prodMap.set(it.sku_code, prev);
        }
      }
      const fwRows = (fwsRes.data ?? []) as Array<{ author_id: string }>;
      const salesRanking = uRows
        .filter((u) => ['boss', 'admin', 'sales_manager', 'sales'].includes(u.role))
        .map((u) => ({
          user_id: u.id,
          full_name: u.full_name,
          hold_count: active.filter((c) => c.owner_id === u.id && c.pool_status === 'claimed').length,
          protected_count: active.filter((c) => c.owner_id === u.id && c.pool_status === 'protected').length,
          opportunity_amount: allOpps
            .filter((o) => o.owner_id === u.id && o.stage !== 'lost')
            .reduce((s, o) => s + o.amount, 0),
          contract_amount: validContracts.filter((c) => c.owner_id === u.id).reduce((s, c) => s + c.total_amount, 0),
          paid_amount: validContracts.filter((c) => c.owner_id === u.id).reduce((s, c) => s + c.paid_amount, 0),
          followup_count: fwRows.filter((f) => f.author_id === u.id).length,
        }))
        .sort((a, b) => b.contract_amount - a.contract_amount || b.opportunity_amount - a.opportunity_amount);

      base.boss_summary = {
        total_contract_amount: totalContractAmount,
        total_paid_amount: totalPaidAmount,
        unpaid_amount: Math.max(0, totalContractAmount - totalPaidAmount),
        collection_rate: totalContractAmount > 0 ? Math.round((totalPaidAmount / totalContractAmount) * 100) : 0,
        pipeline_amount: pipelineAmount,
        weighted_pipeline_amount: weightedPipeline,
        won_count: allOpps.filter((o) => o.stage === 'won').length,
        active_subscriptions: allSubs.filter((s) => s.status === 'active' || s.status === 'trial').length,
        expiring_subscriptions: expiringSubs,
        unclaimed_groups_count: unclaimedGroups,
        funnel,
        product_revenue: Array.from(prodMap.values()).sort((a, b) => b.amount - a.amount),
        team_ranking: buildBossTeamRanking(teams, uRows, defaultPool ?? pools[0] ?? null, active, allOpps, validContracts),
        sales_ranking: salesRanking,
        pool_health: {
          in_pool: active.filter((c) => c.pool_status === 'in_pool').length,
          claimed: active.filter((c) => c.pool_status === 'claimed').length,
          protected: active.filter((c) => c.pool_status === 'protected').length,
          invalid: active.filter((c) => c.pool_status === 'invalid').length,
        },
        recent_contracts: validContracts
          .slice()
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .slice(0, 5)
          .map((c) => ({
            ...c,
            company_name: custNameMap.get(c.customer_id) ?? '未知客户',
            owner_name: userNameMap.get(c.owner_id) ?? '',
          })),
      };
    } else if (panel === 'admin' && aiView) {
      const [codesRes, batchesRes, pendingCodesCountRes, totalBatchesCountRes] = await Promise.all([
        service.from('login_verification_codes').select('*').order('created_at', { ascending: false }).limit(6),
        service.from('import_batches').select('*').order('created_at', { ascending: false }).limit(5),
        service
          .from('login_verification_codes')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'pending')
          .gt('expires_at', new Date(nowMs).toISOString()),
        service.from('import_batches').select('id', { count: 'exact', head: true }),
      ]);
      const overdueReclaimCount = active.filter((c) => {
        if (c.pool_status !== 'claimed' || c.reclaim_exempt) return false;
        const p = poolMapById.get(c.pool_id);
        return p ? computeReclaimInfo(c, p).is_overdue : false;
      }).length;
      const cRows = ((codesRes.data ?? []) as NonNullable<DashboardData['admin_summary']>['recent_codes']).map((c) => ({
        ...c,
        status: c.status === 'pending' && new Date(c.expires_at).getTime() <= nowMs ? ('expired' as const) : c.status,
        user_name: c.user_id ? (userNameMap.get(c.user_id) ?? '未知员工') : '未知员工',
      }));
      const bRows = ((batchesRes.data ?? []) as NonNullable<DashboardData['admin_summary']>['recent_import_batches']).map((b) => ({
        ...b,
        pool_name: b.pool_id ? (poolMapById.get(b.pool_id)?.name ?? '') : '',
        operator_name: b.operator_id ? (userNameMap.get(b.operator_id) ?? '') : '',
      }));
      base.admin_summary = {
        active_users_count: uRows.filter((u) => u.is_active).length,
        disabled_users_count: uRows.filter((u) => !u.is_active).length,
        locked_users_count: uRows.filter((u) => u.locked_until && new Date(u.locked_until).getTime() > nowMs).length,
        pending_codes_count: pendingCodesCountRes.count ?? cRows.filter((c) => c.status === 'pending' && new Date(c.expires_at).getTime() > nowMs).length,
        recent_codes: cRows,
        ai_status: {
          enabled: aiView.enabled,
          provider_type: aiView.provider_type,
          model: aiView.model,
          has_api_key: aiView.has_api_key,
          api_key_masked: aiView.api_key_masked,
          source: aiView.source,
        },
        pools_count: pools.length,
        overdue_reclaim_count: overdueReclaimCount,
        unclaimed_groups_count: unclaimedGroups,
        import_batches_count: totalBatchesCountRes.count ?? bRows.length,
        recent_import_batches: bRows,
      };
    } else if (user.role === 'sales_manager') {
      const fwRows = (fwsRes.data ?? []) as Array<{ author_id: string }>;
      base.sales_manager_summary = buildManagerDashboardSummary(
        user,
        teams,
        uRows,
        pools,
        active,
        allOpps,
        validContracts,
        fwRows,
      );
    }

    return base;
  }

  const aiView = panel === 'admin' ? await getPublicAiConfigView() : null;

  return withLocalDb((db) => {
    const users = uidMap(db);
    const pools = poolMap(db);
    const dayStartMs = new Date(getShanghaiDayStartIso()).getTime();
    const active = db.customers.filter((c) => !c.deleted_at);
    const localTeams = db.sales_teams ?? [];
    const visiblePoolIds = new Set(db.customer_pools.filter((p) => canViewPool(user, p, localTeams)).map((p) => p.id));
    const poolAvailable = active.filter((c) => c.pool_status === 'in_pool' && visiblePoolIds.has(c.pool_id)).length;
    const todayNew = active.filter(
      (c) =>
        c.pool_status === 'in_pool' &&
        visiblePoolIds.has(c.pool_id) &&
        new Date(c.created_at).getTime() >= dayStartMs,
    ).length;

    const mine = active
      .filter((c) => c.owner_id === user.id && (c.pool_status === 'claimed' || c.pool_status === 'protected'))
      .map((c) => {
        const pool = pools.get(c.pool_id)!;
        const fws = db.customer_followups
          .filter((f) => f.customer_id === c.id)
          .sort((a, b) => b.created_at.localeCompare(a.created_at));
        const latest = fws[0] ? { ...fws[0], author_name: users.get(fws[0].author_id)?.full_name } : null;
        return {
          ...c,
          pool_name: pool?.name ?? '',
          owner_name: users.get(user.id)?.full_name ?? null,
          primary_contact: primaryContactOf(db, c.id),
          latest_followup: latest,
          reclaim_info: computeReclaimInfo(c, pool),
        } as MyCustomerItem;
      });

    const warnings = mine
      .filter((c) => c.reclaim_info.is_warning || c.reclaim_info.is_overdue)
      .sort((a, b) => (a.reclaim_info.days_left ?? 999) - (b.reclaim_info.days_left ?? 999));

    const teams = db.sales_teams ?? [];
    const scope = resolveManagedTeamScope(user, teams, db.user_profiles);
    const isCompanyMgr = user.role === 'boss' || user.role === 'admin';
    const defaultPool = db.customer_pools.find((p) => p.code === 'default_pool') ?? db.customer_pools[0];

    const recentLogs = db.customer_pool_logs
      .filter((l) => isCompanyMgr || scope.memberIds.has(l.operator_id ?? '') || scope.memberIds.has(l.from_owner_id ?? '') || scope.memberIds.has(l.to_owner_id ?? ''))
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 10)
      .map((l) => enrichLog(db, l));

    const validContracts = db.contracts.filter((c) => c.status !== 'draft' && c.status !== 'terminated');
    const scopedContracts = isCompanyMgr || user.role === 'finance'
      ? validContracts
      : validContracts.filter((c) => scope.memberIds.has(c.owner_id));
    const totalContractAmount = scopedContracts.reduce((sum, c) => sum + c.total_amount, 0);
    const totalPaidAmount = scopedContracts.reduce((sum, c) => sum + c.paid_amount, 0);
    const openOpps = db.opportunities.filter(
      (o) => o.stage !== 'won' && o.stage !== 'lost' && (isCompanyMgr || scope.memberIds.has(o.owner_id)),
    );
    const pipelineAmount = openOpps.reduce((sum, o) => sum + o.amount, 0);
    const nowMs = Date.now();
    const expiringSubs = db.subscriptions.filter((s) => {
      if (s.status !== 'active' && s.status !== 'trial') return false;
      const daysLeft = Math.ceil((new Date(s.end_at).getTime() - nowMs) / (24 * 60 * 60 * 1000));
      return daysLeft <= 30;
    }).length;
    const unclaimedGroups = db.bound_wechat_groups.filter((g) => g.status === 'unclaimed').length;
    const upcomingTasks = db.crm_tasks
      .filter((t) => t.status === 'todo' && (isCompanyMgr || user.role === 'finance' || scope.memberIds.has(t.assignee_id) || t.requester_id === user.id))
      .sort((a, b) => {
        const aPay = a.task_type === 'payment_confirm' ? 0 : 1;
        const bPay = b.task_type === 'payment_confirm' ? 0 : 1;
        if (aPay !== bPay) return aPay - bPay;
        return a.due_at.localeCompare(b.due_at);
      })
      .slice(0, 6)
      .map((t) => ({
        ...t,
        company_name: t.customer_id ? (db.customers.find((c) => c.id === t.customer_id)?.company_name ?? null) : null,
        assignee_name: users.get(t.assignee_id)?.full_name ?? '',
        requester_name: t.requester_id ? (users.get(t.requester_id)?.full_name ?? null) : null,
      }));

    const result: DashboardData = {
      mode,
      panel,
      user,
      stats: {
        pool_available_count: poolAvailable,
        today_new_count: todayNew,
        my_hold_count: mine.filter((m) => m.pool_status === 'claimed').length,
        my_protected_count: mine.filter((m) => m.pool_status === 'protected').length,
        my_warning_count: warnings.length,
        default_max_hold: defaultPool ? getEffectivePersonalHoldLimit(user, defaultPool, teams) : 50,
        total_contract_amount: totalContractAmount,
        total_paid_amount: totalPaidAmount,
        pipeline_amount: pipelineAmount,
        expiring_subscriptions_count: expiringSubs,
        unclaimed_groups_count: unclaimedGroups,
        todo_tasks_count: upcomingTasks.length,
      },
      warning_customers: warnings.slice(0, 6),
      recent_logs: recentLogs,
      upcoming_tasks: upcomingTasks,
      my_team: user.role === 'sales' ? buildSalesMyTeam(user, teams, db.user_profiles) : null,
    };

    if (panel === 'boss') {
      const stages: OpportunityStage[] = ['qualification', 'demo', 'trial', 'negotiation', 'won'];
      const funnel = stages.map((st) => {
        const list = db.opportunities.filter((o) => o.stage === st);
        return {
          stage: st,
          label: OPP_STAGE_LABELS[st],
          count: list.length,
          amount: list.reduce((s, o) => s + o.amount, 0),
          probability: OPP_STAGE_PROBABILITY[st],
        };
      });
      const weightedPipeline = db.opportunities
        .filter((o) => o.stage !== 'won' && o.stage !== 'lost')
        .reduce((s, o) => s + Math.round((o.amount * o.probability) / 100), 0);
      const prodMap = new Map<string, { name: string; sku_code: string; amount: number; count: number }>();
      for (const c of validContracts) {
        for (const it of c.items) {
          const prev = prodMap.get(it.sku_code) ?? { name: it.name, sku_code: it.sku_code, amount: 0, count: 0 };
          prev.amount += it.amount;
          prev.count += it.qty;
          prodMap.set(it.sku_code, prev);
        }
      }
      const salesRanking = db.user_profiles
        .filter((u) => ['boss', 'admin', 'sales_manager', 'sales'].includes(u.role))
        .map((u) => ({
          user_id: u.id,
          full_name: u.full_name,
          hold_count: active.filter((c) => c.owner_id === u.id && c.pool_status === 'claimed').length,
          protected_count: active.filter((c) => c.owner_id === u.id && c.pool_status === 'protected').length,
          opportunity_amount: db.opportunities
            .filter((o) => o.owner_id === u.id && o.stage !== 'lost')
            .reduce((s, o) => s + o.amount, 0),
          contract_amount: validContracts.filter((c) => c.owner_id === u.id).reduce((s, c) => s + c.total_amount, 0),
          paid_amount: validContracts.filter((c) => c.owner_id === u.id).reduce((s, c) => s + c.paid_amount, 0),
          followup_count: db.customer_followups.filter((f) => f.author_id === u.id).length,
        }))
        .sort((a, b) => b.contract_amount - a.contract_amount || b.opportunity_amount - a.opportunity_amount);

      const defaultPoolLocal = db.customer_pools.find((p) => p.code === 'default_pool') ?? db.customer_pools[0] ?? null;
      result.boss_summary = {
        total_contract_amount: totalContractAmount,
        total_paid_amount: totalPaidAmount,
        unpaid_amount: Math.max(0, totalContractAmount - totalPaidAmount),
        collection_rate: totalContractAmount > 0 ? Math.round((totalPaidAmount / totalContractAmount) * 100) : 0,
        pipeline_amount: pipelineAmount,
        weighted_pipeline_amount: weightedPipeline,
        won_count: db.opportunities.filter((o) => o.stage === 'won').length,
        active_subscriptions: db.subscriptions.filter((s) => s.status === 'active' || s.status === 'trial').length,
        expiring_subscriptions: expiringSubs,
        unclaimed_groups_count: unclaimedGroups,
        funnel,
        product_revenue: Array.from(prodMap.values()).sort((a, b) => b.amount - a.amount),
        team_ranking: buildBossTeamRanking(teams, db.user_profiles, defaultPoolLocal, active, db.opportunities, validContracts),
        sales_ranking: salesRanking,
        pool_health: {
          in_pool: active.filter((c) => c.pool_status === 'in_pool').length,
          claimed: active.filter((c) => c.pool_status === 'claimed').length,
          protected: active.filter((c) => c.pool_status === 'protected').length,
          invalid: active.filter((c) => c.pool_status === 'invalid').length,
        },
        recent_contracts: validContracts
          .slice()
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .slice(0, 5)
          .map((c) => ({
            ...c,
            company_name: active.find((cu) => cu.id === c.customer_id)?.company_name ?? '未知客户',
            owner_name: users.get(c.owner_id)?.full_name ?? '',
          })),
      };
    } else if (panel === 'admin' && aiView) {
      const overdueReclaimCount = active.filter((c) => {
        if (c.pool_status !== 'claimed' || c.reclaim_exempt) return false;
        const p = pools.get(c.pool_id);
        return p ? computeReclaimInfo(c, p).is_overdue : false;
      }).length;
      const recentCodes = (db.login_verification_codes ?? []).slice(0, 6).map((c) => ({
        ...c,
        status: c.status === 'pending' && new Date(c.expires_at).getTime() <= nowMs ? ('expired' as const) : c.status,
        user_name: c.user_id ? (users.get(c.user_id)?.full_name ?? c.user_name ?? '未知员工') : (c.user_name ?? '未知员工'),
      }));
      const pendingCodesCount = (db.login_verification_codes ?? []).filter(
        (c) => c.status === 'pending' && new Date(c.expires_at).getTime() > nowMs,
      ).length;
      result.admin_summary = {
        active_users_count: db.user_profiles.filter((u) => u.is_active).length,
        disabled_users_count: db.user_profiles.filter((u) => !u.is_active).length,
        locked_users_count: db.user_profiles.filter(
          (u) => u.locked_until && new Date(u.locked_until).getTime() > nowMs,
        ).length,
        pending_codes_count: pendingCodesCount,
        recent_codes: recentCodes,
        ai_status: {
          enabled: aiView.enabled,
          provider_type: aiView.provider_type,
          model: aiView.model,
          has_api_key: aiView.has_api_key,
          api_key_masked: aiView.api_key_masked,
          source: aiView.source,
        },
        pools_count: db.customer_pools.length,
        overdue_reclaim_count: overdueReclaimCount,
        unclaimed_groups_count: unclaimedGroups,
        import_batches_count: db.import_batches.length,
        recent_import_batches: db.import_batches
          .slice()
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .slice(0, 5)
          .map((b) => ({
            ...b,
            pool_name: b.pool_id ? (pools.get(b.pool_id)?.name ?? '') : '',
            operator_name: b.operator_id ? (users.get(b.operator_id)?.full_name ?? '') : '',
          })),
      };
    } else if (user.role === 'sales_manager') {
      result.sales_manager_summary = buildManagerDashboardSummary(
        user,
        teams,
        db.user_profiles,
        db.customer_pools,
        active,
        db.opportunities,
        validContracts,
        db.customer_followups,
      );
    }

    return result;
  });
}

// =============================================================================
// 3. 公共客户池查询与预览
// =============================================================================
export async function listPoolCustomers(
  user: UserProfile,
  params: PoolFilterParams,
): Promise<{
  total: number;
  page: number;
  page_size: number;
  items: PoolCustomerItem[];
  quota: PoolQuota | null;
  pools: CustomerPool[];
  filter_options: { tags: string[]; lead_sources: string[] };
}> {
  if (user.role === 'finance') {
    throw new HttpError(403, 'FORBIDDEN', '财务角色无权访问公共客户池');
  }

  const page = Math.max(params.page ?? 1, 1);
  const pageSize = Math.min(Math.max(params.page_size ?? 20, 1), 100);

  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const pools = await listPools(user);
    if (params.pool_id && !pools.some((p) => p.id === params.pool_id)) {
      throw new HttpError(403, 'POOL_FORBIDDEN', '无权查看其他销售团队的专属客户池');
    }
    const { data, error } = await supabase.rpc('list_pool_customers', {
      p_pool_id: params.pool_id || null,
      p_keyword: params.keyword || null,
      p_province: params.province || null,
      p_city: params.city || null,
      p_district: params.district || null,
      p_entity_type: params.entity_type || null,
      p_intended_products: params.intended_products?.length ? params.intended_products : null,
      p_tier: params.tier || null,
      p_tags: params.tags?.length ? params.tags : null,
      p_lead_source: params.lead_source || null,
      p_import_batch_id: params.import_batch_id || null,
      p_has_phone: typeof params.has_phone === 'boolean' ? params.has_phone : null,
      p_include_claimed: Boolean(params.include_claimed),
      p_created_from: params.created_from || null,
      p_created_to: params.created_to || null,
      p_page: page,
      p_page_size: pageSize,
      p_actor_id: user.id,
    });
    if (error) throwRpcError(error);

    const payload = data as { total: number; page: number; page_size: number; items: Array<Record<string, unknown>> };
    const items: PoolCustomerItem[] = (payload.items ?? []).map((row) => ({
      ...(row as unknown as PoolCustomerItem),
      is_phone_masked: typeof row.primary_contact_phone === 'string' && row.primary_contact_phone.includes('*'),
    }));

    const targetPool = pools.find((p) => p.id === params.pool_id) ?? pools[0] ?? null;
    let quota: PoolQuota | null = null;
    if (targetPool) {
      const dayStart = getShanghaiDayStartIso();
      const [holdRes, protRes, dailyRes, availRes, newRes, teamsRes, usersRes, poolCustsRes] = await Promise.all([
        supabase.from('customers').select('id', { count: 'exact', head: true }).eq('pool_id', targetPool.id).eq('owner_id', user.id).eq('pool_status', 'claimed').is('deleted_at', null),
        supabase.from('customers').select('id', { count: 'exact', head: true }).eq('pool_id', targetPool.id).eq('owner_id', user.id).eq('pool_status', 'protected').is('deleted_at', null),
        supabase.from('customer_pool_logs').select('id', { count: 'exact', head: true }).eq('pool_id', targetPool.id).eq('to_owner_id', user.id).eq('action', 'claim').gte('created_at', dayStart),
        supabase.from('customers').select('id', { count: 'exact', head: true }).eq('pool_id', targetPool.id).eq('pool_status', 'in_pool').is('deleted_at', null),
        supabase.from('customers').select('id', { count: 'exact', head: true }).eq('pool_id', targetPool.id).eq('pool_status', 'in_pool').is('deleted_at', null).gte('created_at', dayStart),
        supabase.from('sales_teams').select('*'),
        user.role === 'sales_manager'
          ? supabase.from('user_profiles').select('id, full_name, role, team_id, is_active')
          : Promise.resolve({ data: [] }),
        user.role === 'sales_manager'
          ? supabase.from('customers').select('id, pool_id, owner_id, pool_status, deleted_at').eq('pool_id', targetPool.id).is('deleted_at', null)
          : Promise.resolve({ data: [] }),
      ]);
      const teams = (teamsRes.data ?? []) as SalesTeam[];
      const effectiveMax = getEffectivePersonalHoldLimit(user, targetPool, teams);
      const hold = holdRes.count ?? 0;
      const daily = dailyRes.count ?? 0;
      quota = {
        pool_id: targetPool.id,
        pool_name: targetPool.name,
        max_hold_count: effectiveMax,
        current_hold_count: hold,
        protected_count: protRes.count ?? 0,
        remaining_hold: effectiveMax > 0 ? Math.max(effectiveMax - hold, 0) : 999999,
        daily_claim_limit: targetPool.daily_claim_limit,
        today_claimed_count: daily,
        remaining_daily: targetPool.daily_claim_limit > 0 ? Math.max(targetPool.daily_claim_limit - daily, 0) : 999999,
        pool_available_count: availRes.count ?? 0,
        today_new_count: newRes.count ?? 0,
        team_quota:
          user.role === 'sales_manager'
            ? buildTeamQuotaSummary(
                user,
                targetPool,
                teams,
                (usersRes.data ?? []) as Array<Pick<UserProfile, 'id' | 'full_name' | 'role' | 'team_id' | 'is_active'>>,
                (poolCustsRes.data ?? []) as Customer[],
              )
            : null,
      };
    }

    const { data: metaRows } = await supabase
      .from('customers')
      .select('ai_tags, custom_tags, lead_source')
      .is('deleted_at', null)
      .limit(1000);
    const tagSet = new Set<string>();
    const sourceSet = new Set<string>();
    for (const r of (metaRows ?? []) as Array<{ ai_tags?: string[]; custom_tags?: string[]; lead_source?: string | null }>) {
      (r.ai_tags ?? []).forEach((t) => tagSet.add(t));
      (r.custom_tags ?? []).forEach((t) => tagSet.add(t));
      if (r.lead_source) sourceSet.add(r.lead_source);
    }

    return {
      total: payload.total ?? 0,
      page: payload.page ?? page,
      page_size: payload.page_size ?? pageSize,
      items,
      quota,
      pools,
      filter_options: {
        tags: Array.from(tagSet),
        lead_sources: Array.from(sourceSet),
      },
    };
  }

  return withLocalDb((db) => {
    const users = uidMap(db);
    const pools = poolMap(db);
    const teams = db.sales_teams ?? [];
    const tNameMap = new Map(teams.map((t) => [t.id, t.name]));
    const visiblePools = db.customer_pools
      .map((p) => ({ ...p, team_name: p.team_id ? (tNameMap.get(p.team_id) ?? null) : null }))
      .filter((p) => canViewPool(user, p, teams));
    const visiblePoolIds = new Set(visiblePools.map((p) => p.id));

    if (params.pool_id && !visiblePoolIds.has(params.pool_id)) {
      throw new HttpError(403, 'POOL_FORBIDDEN', '无权查看其他销售团队的专属客户池');
    }

    const kw = params.keyword?.trim().toLowerCase() || '';
    const allTags = new Set<string>();
    const allSources = new Set<string>();
    db.customers.forEach((c) => {
      if (c.deleted_at || !visiblePoolIds.has(c.pool_id)) return;
      [...c.ai_tags, ...c.custom_tags].forEach((t) => allTags.add(t));
      if (c.lead_source) allSources.add(c.lead_source);
    });

    const filtered = db.customers
      .filter((c) => {
        if (c.deleted_at) return false;
        const pool = pools.get(c.pool_id);
        if (!pool) return false;
        if (!visiblePoolIds.has(c.pool_id)) return false;
        if (params.pool_id && c.pool_id !== params.pool_id) return false;
        if (params.include_claimed) {
          if (!['in_pool', 'claimed', 'protected'].includes(c.pool_status)) return false;
        } else if (c.pool_status !== 'in_pool') {
          return false;
        }
        if (params.province && c.province !== params.province) return false;
        if (params.city && c.city !== params.city) return false;
        if (params.district && c.district !== params.district) return false;
        if (params.entity_type && c.entity_type !== params.entity_type) return false;
        if (params.tier && c.tier !== params.tier) return false;
        if (params.lead_source && c.lead_source !== params.lead_source) return false;
        if (params.import_batch_id && c.import_batch_id !== params.import_batch_id) return false;
        if (params.intended_products?.length) {
          if (!c.intended_products.some((p) => params.intended_products!.includes(p))) return false;
        }
        if (params.tags?.length) {
          const merged = [...c.ai_tags, ...c.custom_tags];
          if (!merged.some((t) => params.tags!.includes(t))) return false;
        }
        const pc = primaryContactOf(db, c.id);
        const hasPhone = Boolean(pc?.phone && pc.phone.trim());
        if (params.has_phone === true && !hasPhone) return false;
        if (params.has_phone === false && hasPhone) return false;
        if (params.created_from && c.created_at < params.created_from) return false;
        if (params.created_to && c.created_at > params.created_to) return false;
        if (kw) {
          const hay = `${c.company_name} ${c.credit_code ?? ''} ${pc?.name ?? ''}`.toLowerCase();
          if (!hay.includes(kw)) return false;
        }
        return true;
      })
      .map((c): PoolCustomerItem => {
        const pool = pools.get(c.pool_id)!;
        const pc = primaryContactOf(db, c.id);
        const plainAllowed = canSeePlainPhone(user, c, pool);
        const rawPhone = pc?.phone ?? null;
        const shownPhone = rawPhone ? (plainAllowed ? rawPhone : maskPhone(rawPhone)) : null;
        const cooldownUntil = getCooldownUntil(db, c.id, user.id);
        const canClaim =
          c.pool_status === 'in_pool' &&
          !cooldownUntil &&
          canClaimFromPool(user, pool, teams);

        return {
          id: c.id,
          tenant_id: c.tenant_id,
          pool_id: c.pool_id,
          pool_name: pool.name,
          pool_team_id: pool.team_id ?? null,
          pool_status: c.pool_status,
          owner_id: c.owner_id,
          owner_name: c.owner_id ? (users.get(c.owner_id)?.full_name ?? null) : null,
          credit_code: c.credit_code,
          company_name: c.company_name,
          entity_type: c.entity_type,
          taxpayer_type: c.taxpayer_type,
          intended_products: c.intended_products,
          tier: c.tier,
          stage: c.stage,
          ai_tags: c.ai_tags,
          custom_tags: c.custom_tags,
          ai_reason: c.ai_reason,
          province: c.province,
          city: c.city,
          district: c.district,
          lead_source: c.lead_source,
          import_batch_id: c.import_batch_id,
          reclaim_count: c.reclaim_count,
          created_at: c.created_at,
          updated_at: c.updated_at,
          primary_contact_name: pc?.name ?? null,
          primary_contact_role: pc?.role_title ?? null,
          primary_contact_phone: shownPhone,
          is_phone_masked: Boolean(rawPhone && !plainAllowed),
          has_phone: Boolean(rawPhone && rawPhone.trim()),
          cooldown_until: cooldownUntil,
          in_cooldown: Boolean(cooldownUntil),
          can_claim: canClaim,
        };
      });

    filtered.sort((a, b) => {
      if ((a.pool_status === 'in_pool') !== (b.pool_status === 'in_pool')) {
        return a.pool_status === 'in_pool' ? -1 : 1;
      }
      return b.created_at.localeCompare(a.created_at);
    });

    const total = filtered.length;
    const start = (page - 1) * pageSize;
    const items = filtered.slice(start, start + pageSize);

    const quotaPool =
      visiblePools.find((p) => p.id === params.pool_id) ?? visiblePools[0] ?? null;

    return {
      total,
      page,
      page_size: pageSize,
      items,
      quota: quotaPool ? computeLocalQuota(db, user, quotaPool) : null,
      pools: visiblePools,
      filter_options: {
        tags: Array.from(allTags),
        lead_sources: Array.from(allSources),
      },
    };
  });
}

export async function getPoolCustomerPreview(
  user: UserProfile,
  customerId: string,
): Promise<{
  customer: PoolCustomerItem;
  public_followups: CustomerFollowup[];
  recent_logs: CustomerPoolLog[];
}> {
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { data: hit, error: hitErr } = await supabase.rpc('get_pool_customer_preview', {
      p_customer_id: customerId,
      p_actor_id: user.id,
    });
    if (hitErr) throwRpcError(hitErr);
    if (!hit) {
      throw new HttpError(404, 'NOT_FOUND', '客户不存在或无权查看');
    }
    const custItem = hit as PoolCustomerItem;
    const [fwRes, logRes] = await Promise.all([
      supabase
        .from('customer_followups')
        .select('*')
        .eq('customer_id', customerId)
        .order('created_at', { ascending: false })
        .limit(10),
      supabase
        .from('customer_pool_logs')
        .select('*')
        .eq('customer_id', customerId)
        .order('created_at', { ascending: false })
        .limit(10),
    ]);
    return {
      customer: {
        ...custItem,
        is_phone_masked: Boolean(custItem.primary_contact_phone?.includes('*')),
      },
      public_followups: (fwRes.data as CustomerFollowup[]) ?? [],
      recent_logs: (logRes.data as CustomerPoolLog[]) ?? [],
    };
  }

  return withLocalDb((db) => {
    const cust = db.customers.find((c) => c.id === customerId && !c.deleted_at);
    if (!cust) throw new HttpError(404, 'NOT_FOUND', '客户不存在');
    const pool = poolMap(db).get(cust.pool_id)!;
    const teams = db.sales_teams ?? [];
    if (cust.owner_id !== user.id && !canViewPool(user, pool, teams)) {
      throw new HttpError(404, 'NOT_FOUND', '客户不存在或无权查看');
    }
    const users = uidMap(db);
    const pc = primaryContactOf(db, cust.id);
    const plainAllowed = canSeePlainPhone(user, cust, pool);
    const rawPhone = pc?.phone ?? null;
    const cooldownUntil = getCooldownUntil(db, cust.id, user.id);

    const item: PoolCustomerItem = {
      id: cust.id,
      tenant_id: cust.tenant_id,
      pool_id: cust.pool_id,
      pool_name: pool.name,
      pool_team_id: pool.team_id ?? null,
      pool_status: cust.pool_status,
      owner_id: cust.owner_id,
      owner_name: cust.owner_id ? (users.get(cust.owner_id)?.full_name ?? null) : null,
      credit_code: cust.credit_code,
      company_name: cust.company_name,
      entity_type: cust.entity_type,
      taxpayer_type: cust.taxpayer_type,
      intended_products: cust.intended_products,
      tier: cust.tier,
      stage: cust.stage,
      ai_tags: cust.ai_tags,
      custom_tags: cust.custom_tags,
      ai_reason: cust.ai_reason,
      province: cust.province,
      city: cust.city,
      district: cust.district,
      lead_source: cust.lead_source,
      import_batch_id: cust.import_batch_id,
      reclaim_count: cust.reclaim_count,
      created_at: cust.created_at,
      updated_at: cust.updated_at,
      primary_contact_name: pc?.name ?? null,
      primary_contact_role: pc?.role_title ?? null,
      primary_contact_phone: rawPhone ? (plainAllowed ? rawPhone : maskPhone(rawPhone)) : null,
      is_phone_masked: Boolean(rawPhone && !plainAllowed),
      has_phone: Boolean(rawPhone && rawPhone.trim()),
      cooldown_until: cooldownUntil,
      in_cooldown: Boolean(cooldownUntil),
      can_claim:
        cust.pool_status === 'in_pool' &&
        !cooldownUntil &&
        pool.is_active &&
        pool.allowed_roles.includes(user.role) &&
        ['boss', 'admin', 'sales_manager', 'sales'].includes(user.role),
    };

    const publicFollowups = db.customer_followups
      .filter((f) => {
        if (f.customer_id !== cust.id) return false;
        if (user.role === 'boss' || user.role === 'admin' || user.role === 'sales_manager' || cust.owner_id === user.id) {
          return true;
        }
        return f.is_public_summary;
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((f) => ({ ...f, author_name: users.get(f.author_id)?.full_name ?? '未知' }));

    const recentLogs = db.customer_pool_logs
      .filter((l) => l.customer_id === cust.id)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 10)
      .map((l) => enrichLog(db, l));

    return { customer: item, public_followups: publicFollowups, recent_logs: recentLogs };
  });
}

// =============================================================================
// 4. 认领 / 释放 / 指派 / 强制回收 / 重点保护
// =============================================================================
export async function claimCustomers(user: UserProfile, customerIds: string[]): Promise<BatchActionResult> {
  if (!['boss', 'admin', 'sales_manager', 'sales'].includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '当前角色无权认领客户');
  }
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { data, error } = await supabase.rpc('claim_customers_from_pool', {
      p_customer_ids: customerIds,
      p_actor_id: user.id,
    });
    if (error) throwRpcError(error);
    return data as BatchActionResult;
  }

  return withLocalDb((db) => {
    const uniqueIds = Array.from(new Set(customerIds)).sort();
    const pools = poolMap(db);
    const teams = db.sales_teams ?? [];
    const defaultPool = db.customer_pools.find((p) => p.code === 'default_pool') ?? db.customer_pools[0] ?? null;
    const globalMaxHold = defaultPool ? getEffectivePersonalHoldLimit(user, defaultPool, teams) : 50;
    let totalCurrentHold = db.customers.filter(
      (c) => !c.deleted_at && c.owner_id === user.id && c.pool_status === 'claimed',
    ).length;
    const dayStartMs = new Date(getShanghaiDayStartIso()).getTime();
    const holdCache = new Map<string, number>();
    const dailyCache = new Map<string, number>();
    const succeeded: BatchActionResult['succeeded'] = [];
    const failed: BatchActionResult['failed'] = [];

    for (const id of uniqueIds) {
      const cust = db.customers.find((c) => c.id === id && !c.deleted_at);
      if (!cust) {
        failed.push({ customer_id: id, code: 'NOT_FOUND', message: '客户不存在或已被删除' });
        continue;
      }
      if (cust.pool_status !== 'in_pool') {
        failed.push({
          customer_id: id,
          company_name: cust.company_name,
          code: 'ALREADY_CLAIMED',
          message: '该客户已被其他同事认领或处于保护/无效状态',
        });
        continue;
      }
      const pool = pools.get(cust.pool_id);
      if (!pool || !canClaimFromPool(user, pool, teams)) {
        failed.push({
          customer_id: id,
          company_name: cust.company_name,
          code: 'POOL_FORBIDDEN',
          message: '当前分池未启用或无认领权限（非本团队专属客户池）',
        });
        continue;
      }
      const cooldownUntil = getCooldownUntil(db, id, user.id);
      if (cooldownUntil) {
        failed.push({
          customer_id: id,
          company_name: cust.company_name,
          code: 'COOLDOWN_ACTIVE',
          message: '释放或回收冷却期内，暂不可重复认领',
          cooldown_until: cooldownUntil,
        });
        continue;
      }

      const effectiveMax = getEffectivePersonalHoldLimit(user, pool, teams);
      const currentHold =
        holdCache.get(pool.id) ??
        db.customers.filter(
          (c) => !c.deleted_at && c.pool_id === pool.id && c.owner_id === user.id && c.pool_status === 'claimed',
        ).length;
      if (effectiveMax > 0 && currentHold >= effectiveMax) {
        failed.push({
          customer_id: id,
          company_name: cust.company_name,
          code: 'HOLD_LIMIT_EXCEEDED',
          message: `已达该分池持有上限（${effectiveMax}家），请先跟进成交或释放部分客户`,
        });
        continue;
      }

      if (globalMaxHold > 0 && totalCurrentHold >= globalMaxHold) {
        failed.push({
          customer_id: id,
          company_name: cust.company_name,
          code: 'HOLD_LIMIT_EXCEEDED',
          message: `已达个人私海总持有上限（${globalMaxHold}家），请先跟进成交或释放部分客户`,
        });
        continue;
      }

      const todayClaimed =
        dailyCache.get(pool.id) ??
        db.customer_pool_logs.filter(
          (l) =>
            l.pool_id === pool.id &&
            l.to_owner_id === user.id &&
            l.action === 'claim' &&
            new Date(l.created_at).getTime() >= dayStartMs,
        ).length;
      if (pool.daily_claim_limit > 0 && todayClaimed >= pool.daily_claim_limit) {
        failed.push({
          customer_id: id,
          company_name: cust.company_name,
          code: 'DAILY_LIMIT_EXCEEDED',
          message: `已达今日认领上限（${pool.daily_claim_limit}家/天）`,
        });
        continue;
      }

      const now = new Date().toISOString();
      cust.pool_status = 'claimed';
      cust.owner_id = user.id;
      cust.claimed_at = now;
      cust.first_follow_at = null;
      cust.reclaim_warned_at = null;
      cust.updated_at = now;

      db.customer_pool_logs.push({
        id: crypto.randomUUID(),
        customer_id: cust.id,
        pool_id: pool.id,
        action: 'claim',
        operator_id: user.id,
        from_owner_id: null,
        to_owner_id: user.id,
        reason: '从公共客户池认领',
        cooldown_until: null,
        metadata: {},
        created_at: now,
      });

      holdCache.set(pool.id, currentHold + 1);
      totalCurrentHold += 1;
      dailyCache.set(pool.id, todayClaimed + 1);
      succeeded.push({ customer_id: cust.id, company_name: cust.company_name });
    }

    return {
      summary: {
        requested: uniqueIds.length,
        succeeded: succeeded.length,
        failed: failed.length,
      },
      succeeded,
      failed,
    };
  }, true);
}

export async function releaseCustomers(
  user: UserProfile,
  customerIds: string[],
  reason: string,
): Promise<BatchActionResult> {
  if (!['boss', 'admin', 'sales_manager', 'sales'].includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '当前角色无权释放客户');
  }
  const cleanReason = reason.trim();
  if (!cleanReason) {
    throw new HttpError(400, 'VALIDATION_ERROR', '释放客户回公海必须填写原因');
  }
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { data, error } = await supabase.rpc('release_customers_to_pool', {
      p_customer_ids: customerIds,
      p_reason: cleanReason,
      p_actor_id: user.id,
    });
    if (error) throwRpcError(error);
    return data as BatchActionResult;
  }

  return withLocalDb((db) => {
    const pools = poolMap(db);
    const uniqueIds = Array.from(new Set(customerIds));
    const succeeded: BatchActionResult['succeeded'] = [];
    const failed: BatchActionResult['failed'] = [];

    for (const id of uniqueIds) {
      const cust = db.customers.find((c) => c.id === id && !c.deleted_at);
      if (!cust) {
        failed.push({ customer_id: id, code: 'NOT_FOUND', message: '客户不存在' });
        continue;
      }
      if (cust.pool_status !== 'claimed') {
        failed.push({
          customer_id: id,
          company_name: cust.company_name,
          code: 'INVALID_STATUS',
          message: '仅跟进中的私海客户允许主动释放',
        });
        continue;
      }
      if (user.role === 'sales' && cust.owner_id !== user.id) {
        failed.push({
          customer_id: id,
          company_name: cust.company_name,
          code: 'NOT_OWNER',
          message: '仅允许释放本人名下客户',
        });
        continue;
      }
      if (user.role === 'sales_manager') {
        const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
        if (!cust.owner_id || !scope.memberIds.has(cust.owner_id)) {
          failed.push({
            customer_id: id,
            company_name: cust.company_name,
            code: 'NOT_OWNER',
            message: '仅允许释放本人或所管团队成员名下客户',
          });
          continue;
        }
      }

      const pool = pools.get(cust.pool_id);
      const cooldownUntil =
        pool && pool.cooldown_days > 0
          ? new Date(Date.now() + pool.cooldown_days * 24 * 60 * 60 * 1000).toISOString()
          : null;
      const prevOwner = cust.owner_id;
      const now = new Date().toISOString();

      cust.pool_status = 'in_pool';
      cust.owner_id = null;
      cust.claimed_at = null;
      cust.first_follow_at = null;
      cust.reclaim_warned_at = null;
      cust.updated_at = now;

      db.customer_pool_logs.push({
        id: crypto.randomUUID(),
        customer_id: cust.id,
        pool_id: cust.pool_id,
        action: 'release',
        operator_id: user.id,
        from_owner_id: prevOwner,
        to_owner_id: null,
        reason: cleanReason,
        cooldown_until: cooldownUntil,
        metadata: {},
        created_at: now,
      });

      succeeded.push({ customer_id: cust.id, company_name: cust.company_name, cooldown_until: cooldownUntil });
    }

    return {
      summary: {
        requested: uniqueIds.length,
        succeeded: succeeded.length,
        failed: failed.length,
      },
      succeeded,
      failed,
    };
  }, true);
}

export async function adminDispatchCustomers(
  user: UserProfile,
  customerIds: string[],
  targetOwnerId: string | null,
  reason?: string,
): Promise<BatchActionResult> {
  if (!['boss', 'admin', 'sales_manager'].includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '仅管理员或销售主管可执行指派与强制回收');
  }
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { data, error } = await supabase.rpc('admin_dispatch_customers', {
      p_customer_ids: customerIds,
      p_target_owner_id: targetOwnerId,
      p_reason: reason || null,
      p_actor_id: user.id,
    });
    if (error) throwRpcError(error);
    return data as BatchActionResult;
  }

  return withLocalDb((db) => {
    const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
    if (targetOwnerId) {
      const target = db.user_profiles.find((u) => u.id === targetOwnerId && u.is_active);
      if (!target) {
        throw new HttpError(400, 'INVALID_TARGET_OWNER', '目标负责人不存在或已停用');
      }
      if (user.role === 'sales_manager' && !scope.memberIds.has(targetOwnerId)) {
        throw new HttpError(403, 'TEAM_FORBIDDEN', '仅允许将客户指派给本人或所管团队成员');
      }
    }
    const pools = poolMap(db);
    const uniqueIds = Array.from(new Set(customerIds));
    const cleanReason =
      reason?.trim() || (targetOwnerId ? '管理员指派调配' : '管理员强制回收');
    const succeeded: BatchActionResult['succeeded'] = [];
    const failed: BatchActionResult['failed'] = [];

    for (const id of uniqueIds) {
      const cust = db.customers.find((c) => c.id === id && !c.deleted_at);
      if (!cust) {
        failed.push({ customer_id: id, code: 'NOT_FOUND', message: '客户不存在' });
        continue;
      }
      if (user.role === 'sales_manager') {
        const custPool = pools.get(cust.pool_id);
        if (!cust.owner_id && custPool && !canViewPool(user, custPool, db.sales_teams ?? [])) {
          failed.push({
            customer_id: id,
            company_name: cust.company_name,
            code: 'TEAM_FORBIDDEN',
            message: '无权调配其他销售团队专属客户池内的客户',
          });
          continue;
        }
        if (cust.owner_id && !scope.memberIds.has(cust.owner_id)) {
          failed.push({
            customer_id: id,
            company_name: cust.company_name,
            code: 'TEAM_FORBIDDEN',
            message: '无权调配其他销售团队的私海客户',
          });
          continue;
        }
      }
      const prevOwner = cust.owner_id;
      const now = new Date().toISOString();

      if (!targetOwnerId) {
        if (cust.pool_status === 'in_pool') {
          failed.push({
            customer_id: id,
            company_name: cust.company_name,
            code: 'ALREADY_IN_POOL',
            message: '客户已在公共客户池中',
          });
          continue;
        }
        const pool = pools.get(cust.pool_id);
        const cooldownUntil =
          prevOwner && pool && pool.cooldown_days > 0
            ? new Date(Date.now() + pool.cooldown_days * 24 * 60 * 60 * 1000).toISOString()
            : null;
        cust.pool_status = 'in_pool';
        cust.owner_id = null;
        cust.claimed_at = null;
        cust.first_follow_at = null;
        cust.reclaim_exempt = false;
        cust.reclaim_exempt_reason = null;
        cust.reclaim_warned_at = null;
        cust.updated_at = now;

        db.customer_pool_logs.push({
          id: crypto.randomUUID(),
          customer_id: cust.id,
          pool_id: cust.pool_id,
          action: 'admin_reclaim',
          operator_id: user.id,
          from_owner_id: prevOwner,
          to_owner_id: null,
          reason: cleanReason,
          cooldown_until: cooldownUntil,
          metadata: {},
          created_at: now,
        });
      } else {
        cust.pool_status = cust.pool_status === 'protected' ? 'protected' : 'claimed';
        cust.owner_id = targetOwnerId;
        cust.claimed_at = now;
        cust.first_follow_at = null;
        cust.reclaim_warned_at = null;
        cust.updated_at = now;

        db.customer_pool_logs.push({
          id: crypto.randomUUID(),
          customer_id: cust.id,
          pool_id: cust.pool_id,
          action: 'admin_assign',
          operator_id: user.id,
          from_owner_id: prevOwner,
          to_owner_id: targetOwnerId,
          reason: cleanReason,
          cooldown_until: null,
          metadata: {},
          created_at: now,
        });
      }

      succeeded.push({ customer_id: cust.id, company_name: cust.company_name });
    }

    return {
      summary: {
        requested: uniqueIds.length,
        succeeded: succeeded.length,
        failed: failed.length,
      },
      succeeded,
      failed,
    };
  }, true);
}

export async function toggleProtectCustomer(
  user: UserProfile,
  customerId: string,
  protect: boolean,
  reason?: string,
): Promise<Customer> {
  if (!['boss', 'admin', 'sales_manager'].includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '仅管理员或销售主管可加锁/解除重点保护');
  }
  const cleanReason = reason?.trim() || (protect ? '主管重点保护豁免回收' : '解除重点保护，恢复回收计时');
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { data: curr } = await supabase
      .from('customers')
      .select('id, pool_id, owner_id')
      .eq('id', customerId)
      .is('deleted_at', null)
      .maybeSingle();
    if (!curr) throw new HttpError(404, 'NOT_FOUND', '客户不存在');
    if (!curr.owner_id) {
      throw new HttpError(400, 'VALIDATION_ERROR', '公海未认领客户无法加锁重点保护，请先指派负责人');
    }
    await assertManagerTeamAccessSupabase(supabase, user, curr.owner_id, '操作保护');
    const patch = protect
      ? { pool_status: 'protected', reclaim_exempt: true, reclaim_exempt_reason: cleanReason, reclaim_warned_at: null }
      : { pool_status: 'claimed', reclaim_exempt: false, reclaim_exempt_reason: null };
    const { data, error } = await supabase
      .from('customers')
      .update(patch)
      .eq('id', customerId)
      .select('*')
      .single();
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    await supabase.from('customer_pool_logs').insert({
      customer_id: curr.id,
      pool_id: curr.pool_id,
      action: protect ? 'protect' : 'unprotect',
      operator_id: user.id,
      from_owner_id: curr.owner_id,
      to_owner_id: curr.owner_id,
      reason: cleanReason,
      metadata: {},
    });
    return data as Customer;
  }

  return withLocalDb((db) => {
    const cust = db.customers.find((c) => c.id === customerId && !c.deleted_at);
    if (!cust) throw new HttpError(404, 'NOT_FOUND', '客户不存在');
    if (!cust.owner_id) {
      throw new HttpError(400, 'VALIDATION_ERROR', '公海未认领客户无法加锁重点保护，请先指派负责人');
    }
    if (user.role === 'sales_manager') {
      const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
      if (!scope.memberIds.has(cust.owner_id)) {
        throw new HttpError(403, 'TEAM_FORBIDDEN', '无权操作其他销售团队的客户');
      }
    }
    const now = new Date().toISOString();
    cust.pool_status = protect ? 'protected' : 'claimed';
    cust.reclaim_exempt = protect;
    cust.reclaim_exempt_reason = protect ? cleanReason : null;
    if (protect) cust.reclaim_warned_at = null;
    cust.updated_at = now;

    db.customer_pool_logs.push({
      id: crypto.randomUUID(),
      customer_id: cust.id,
      pool_id: cust.pool_id,
      action: protect ? 'protect' : 'unprotect',
      operator_id: user.id,
      from_owner_id: cust.owner_id,
      to_owner_id: cust.owner_id,
      reason: cleanReason,
      cooldown_until: null,
      metadata: {},
      created_at: now,
    });
    return cust;
  }, true);
}

// =============================================================================
// 5. 查重与手工单条新增
// =============================================================================
function runDedupeOnDb(
  db: LocalDbState,
  input: { credit_code?: string | null; company_name?: string | null; phone?: string | null },
): DedupeResult {
  const users = uidMap(db);
  const pools = poolMap(db);
  const code = normalizeCreditCode(input.credit_code);
  const nName = input.company_name ? normalizeCompanyName(input.company_name) : '';
  const phone = normalizePhone(input.phone);

  const matches: DedupeMatch[] = [];
  const seen = new Set<string>();

  for (const c of db.customers) {
    if (c.deleted_at) continue;
    const pc = primaryContactOf(db, c.id);
    const masked = maskPhone(pc?.phone);

    if (code && c.credit_code && c.credit_code.toUpperCase() === code) {
      if (!seen.has(c.id)) {
        seen.add(c.id);
        matches.push({
          customer_id: c.id,
          company_name: c.company_name,
          credit_code: c.credit_code,
          pool_id: c.pool_id,
          pool_name: pools.get(c.pool_id)?.name ?? '',
          pool_status: c.pool_status,
          owner_id: c.owner_id,
          owner_name: c.owner_id ? (users.get(c.owner_id)?.full_name ?? null) : null,
          primary_contact_phone_masked: masked,
          match_type: 'exact_credit_code',
          match_reason: '统一社会信用代码精确一致',
        });
      }
      continue;
    }

    if (phone && pc?.phone && normalizePhone(pc.phone) === phone) {
      if (!seen.has(c.id)) {
        seen.add(c.id);
        matches.push({
          customer_id: c.id,
          company_name: c.company_name,
          credit_code: c.credit_code,
          pool_id: c.pool_id,
          pool_name: pools.get(c.pool_id)?.name ?? '',
          pool_status: c.pool_status,
          owner_id: c.owner_id,
          owner_name: c.owner_id ? (users.get(c.owner_id)?.full_name ?? null) : null,
          primary_contact_phone_masked: masked,
          match_type: 'same_phone',
          match_reason: '主联系人手机号相同',
        });
      }
      continue;
    }

    if (nName && nName.length >= 4 && c.normalized_company_name) {
      if (
        c.normalized_company_name === nName ||
        c.normalized_company_name.includes(nName) ||
        nName.includes(c.normalized_company_name)
      ) {
        if (!seen.has(c.id)) {
          seen.add(c.id);
          matches.push({
            customer_id: c.id,
            company_name: c.company_name,
            credit_code: c.credit_code,
            pool_id: c.pool_id,
            pool_name: pools.get(c.pool_id)?.name ?? '',
            pool_status: c.pool_status,
            owner_id: c.owner_id,
            owner_name: c.owner_id ? (users.get(c.owner_id)?.full_name ?? null) : null,
            primary_contact_phone_masked: masked,
            match_type: 'similar_name',
            match_reason: '企业名称高度相似',
          });
        }
      }
    }
  }

  return {
    has_exact_match: matches.some((m) => m.match_type === 'exact_credit_code'),
    has_similar_match: matches.some((m) => m.match_type !== 'exact_credit_code'),
    matches,
  };
}

export async function dedupeCheck(
  user: UserProfile,
  input: { credit_code?: string | null; company_name?: string | null; phone?: string | null },
): Promise<DedupeResult> {
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const code = normalizeCreditCode(input.credit_code);
    const nName = input.company_name ? normalizeCompanyName(input.company_name) : '';
    const phone = normalizePhone(input.phone);

    type CustHit = {
      id: string;
      company_name: string;
      credit_code: string | null;
      pool_id: string;
      pool_status: Customer['pool_status'];
      owner_id: string | null;
    };

    const [codeRes, nameRes, phoneCtRes, poolsRes, teamsRes, usersRes] = await Promise.all([
      code
        ? service
            .from('customers')
            .select('id, company_name, credit_code, pool_id, pool_status, owner_id')
            .eq('credit_code', code)
            .is('deleted_at', null)
            .limit(5)
        : Promise.resolve({ data: [] as CustHit[] }),
      nName.length >= 4
        ? service
            .from('customers')
            .select('id, company_name, credit_code, pool_id, pool_status, owner_id')
            .ilike('normalized_company_name', `%${nName}%`)
            .is('deleted_at', null)
            .limit(5)
        : Promise.resolve({ data: [] as CustHit[] }),
      phone && phone.length >= 7
        ? service
            .from('customer_contacts')
            .select('customer_id, phone')
            .eq('phone', phone)
            .limit(5)
        : Promise.resolve({ data: [] as Array<{ customer_id: string; phone: string | null }> }),
      service.from('customer_pools').select('*'),
      service.from('sales_teams').select('*'),
      service.from('user_profiles').select('id, full_name'),
    ]);

    const phoneCustIds = Array.from(
      new Set(((phoneCtRes.data ?? []) as Array<{ customer_id: string }>).map((r) => r.customer_id)),
    );
    const phoneCustRes = phoneCustIds.length
      ? await service
          .from('customers')
          .select('id, company_name, credit_code, pool_id, pool_status, owner_id')
          .in('id', phoneCustIds)
          .is('deleted_at', null)
      : { data: [] as CustHit[] };

    const allPools = (poolsRes.data ?? []) as CustomerPool[];
    const teams = (teamsRes.data ?? []) as SalesTeam[];
    const poolById = new Map(allPools.map((p) => [p.id, p]));
    const userById = new Map(((usersRes.data ?? []) as Array<{ id: string; full_name: string }>).map((u) => [u.id, u.full_name]));

    const hitIds = Array.from(
      new Set([
        ...((codeRes.data ?? []) as CustHit[]).map((c) => c.id),
        ...((nameRes.data ?? []) as CustHit[]).map((c) => c.id),
        ...((phoneCustRes.data ?? []) as CustHit[]).map((c) => c.id),
      ]),
    );
    const primaryCtRes = hitIds.length
      ? await service.from('customer_contacts').select('customer_id, phone, is_primary').in('customer_id', hitIds)
      : { data: [] as Array<{ customer_id: string; phone: string | null; is_primary: boolean }> };
    const ctByCust = new Map<string, string | null>();
    for (const ct of (primaryCtRes.data ?? []) as Array<{ customer_id: string; phone: string | null; is_primary: boolean }>) {
      if (!ctByCust.has(ct.customer_id) || ct.is_primary) {
        ctByCust.set(ct.customer_id, ct.phone);
      }
    }

    const seen = new Set<string>();
    const matches: DedupeMatch[] = [];
    const pushHit = (r: CustHit, matchType: DedupeMatch['match_type'], matchReason: string) => {
      if (seen.has(r.id)) return;
      seen.add(r.id);
      const pool = poolById.get(r.pool_id);
      const isHiddenTeamPool = Boolean(pool && !canViewPool(user, pool, teams) && r.pool_status === 'in_pool');
      const rawPhone = ctByCust.get(r.id) ?? null;
      matches.push({
        customer_id: r.id,
        company_name: r.company_name,
        credit_code: r.credit_code,
        pool_id: r.pool_id,
        pool_name: isHiddenTeamPool ? '其他团队专属池' : (pool?.name ?? ''),
        pool_status: r.pool_status,
        owner_id: r.owner_id,
        owner_name: r.owner_id ? (userById.get(r.owner_id) ?? null) : null,
        primary_contact_phone_masked: isHiddenTeamPool ? null : (rawPhone ? maskPhone(rawPhone) : null),
        match_type: matchType,
        match_reason: matchReason,
      });
    };

    for (const r of (codeRes.data ?? []) as CustHit[]) pushHit(r, 'exact_credit_code', '统一社会信用代码精确一致');
    for (const r of (phoneCustRes.data ?? []) as CustHit[]) pushHit(r, 'same_phone', '联系人手机号精确一致');
    for (const r of (nameRes.data ?? []) as CustHit[]) pushHit(r, 'similar_name', '企业名称高度相似');

    return {
      has_exact_match: matches.some((m) => m.match_type === 'exact_credit_code'),
      has_similar_match: matches.some((m) => m.match_type !== 'exact_credit_code'),
      matches,
    };
  }

  return withLocalDb((db) => runDedupeOnDb(db, input));
}

export async function createCustomer(
  user: UserProfile,
  input: {
    pool_id: string;
    mode: 'pool' | 'self_claim';
    company_name: string;
    credit_code?: string | null;
    entity_type?: string | null;
    taxpayer_type?: string | null;
    intended_products?: string[];
    tier?: CustomerTier | null;
    ai_tags?: string[];
    custom_tags?: string[];
    ai_reason?: string | null;
    province?: string | null;
    city?: string | null;
    district?: string | null;
    lead_source?: string | null;
    contact_name?: string | null;
    contact_role?: string | null;
    contact_phone?: string | null;
    contact_wechat?: string | null;
  },
): Promise<Customer> {
  if (user.role === 'finance') {
    throw new HttpError(403, 'FORBIDDEN', '财务角色无权录入客户');
  }
  if (input.mode === 'self_claim' && user.role === 'cs') {
    throw new HttpError(403, 'FORBIDDEN', '实施客服录入客户仅支持放入公共客户池');
  }

  const creditCode = normalizeCreditCode(input.credit_code);
  const contactPhone = normalizePhone(input.contact_phone);

  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const [{ data: poolsData }, { data: teamsData }] = await Promise.all([
      supabase.from('customer_pools').select('*'),
      supabase.from('sales_teams').select('*'),
    ]);
    const allPools = (poolsData ?? []) as CustomerPool[];
    const teams = (teamsData ?? []) as SalesTeam[];
    const poolRow = allPools.find((p) => p.id === input.pool_id);
    if (!poolRow || !poolRow.is_active) {
      throw new HttpError(404, 'POOL_NOT_FOUND', '目标客户池不存在或已停用');
    }
    if (input.mode === 'pool' && !canUploadToPool(user, poolRow, teams, allPools)) {
      throw new HttpError(
        403,
        'POOL_UPLOAD_FORBIDDEN',
        user.role === 'sales_manager'
          ? poolRow.team_id
            ? '无权向其他销售团队的专属客户池录入客户'
            : '销售主管仅可将客户录入本团队专属客户池，禁止录入公司公共客户池'
          : '当前角色无权向目标客户池录入客户',
      );
    }
    if (input.mode === 'self_claim' && !canClaimFromPool(user, poolRow, teams)) {
      throw new HttpError(403, 'POOL_FORBIDDEN', '无权在目标客户池认领客户');
    }
    if (creditCode) {
      const { data: dupRow } = await supabase
        .from('customers')
        .select('company_name, owner_id')
        .eq('credit_code', creditCode)
        .is('deleted_at', null)
        .maybeSingle();
      if (dupRow) {
        throw new HttpError(
          409,
          'DUPLICATE_CUSTOMER',
          `该统一社会信用代码已存在（${dupRow.company_name}），禁止重复建档`,
        );
      }
    }
    const { data: cust, error } = await supabase
      .from('customers')
      .insert({
        pool_id: input.pool_id,
        pool_status: 'in_pool',
        owner_id: null,
        credit_code: creditCode,
        company_name: input.company_name.trim(),
        entity_type: input.entity_type || null,
        taxpayer_type: input.taxpayer_type || null,
        intended_products: input.intended_products ?? [],
        tier: input.tier ?? 'B',
        ai_tags: input.ai_tags ?? [],
        custom_tags: input.custom_tags ?? [],
        ai_reason: input.ai_reason || null,
        province: input.province || null,
        city: input.city || null,
        district: input.district || null,
        lead_source: input.lead_source || '手工录入',
        created_by: user.id,
      })
      .select('*')
      .single();
    if (error) throw new HttpError(400, 'CREATE_FAILED', error.message);
    if (input.contact_name?.trim()) {
      await supabase.from('customer_contacts').insert({
        customer_id: cust.id,
        name: input.contact_name.trim(),
        role_title: input.contact_role || null,
        phone: contactPhone,
        wechat_id: input.contact_wechat || null,
        is_primary: true,
      });
    }
    await supabase.from('customer_pool_logs').insert({
      customer_id: cust.id,
      pool_id: input.pool_id,
      action: 'manual_add',
      operator_id: user.id,
      from_owner_id: null,
      to_owner_id: null,
      reason: '手工录入客户入池',
      metadata: {},
    });
    if (input.mode === 'self_claim') {
      await claimCustomers(user, [cust.id]);
    }
    return cust as Customer;
  }

  return withLocalDb((db) => {
    const pool = db.customer_pools.find((p) => p.id === input.pool_id && p.is_active);
    if (!pool) {
      throw new HttpError(404, 'POOL_NOT_FOUND', '目标客户池不存在或已停用');
    }
    const teams = db.sales_teams ?? [];
    if (input.mode === 'pool' && !canUploadToPool(user, pool, teams, db.customer_pools)) {
      throw new HttpError(
        403,
        'POOL_UPLOAD_FORBIDDEN',
        user.role === 'sales_manager'
          ? pool.team_id
            ? '无权向其他销售团队的专属客户池录入客户'
            : '销售主管仅可将客户录入本团队专属客户池，禁止录入公司公共客户池'
          : '当前角色无权向目标客户池录入客户',
      );
    }
    if (input.mode === 'self_claim' && !canClaimFromPool(user, pool, teams)) {
      throw new HttpError(403, 'POOL_FORBIDDEN', '无权在目标客户池认领客户');
    }

    const dup = runDedupeOnDb(db, {
      credit_code: creditCode,
      company_name: input.company_name,
      phone: contactPhone,
    });
    if (dup.has_exact_match) {
      const m = dup.matches[0];
      throw new HttpError(
        409,
        'DUPLICATE_CUSTOMER',
        `该统一社会信用代码已存在（${m.company_name}，当前${m.owner_name ? `归属：${m.owner_name}` : '在公共客户池'}），禁止重复建档`,
      );
    }

    if (input.mode === 'self_claim') {
      const quota = computeLocalQuota(db, user, pool);
      if (quota.max_hold_count > 0 && quota.current_hold_count >= quota.max_hold_count) {
        throw new HttpError(400, 'HOLD_LIMIT_EXCEEDED', `已达该分池持有上限（${quota.max_hold_count}家），无法直接自建入私海`);
      }
    }

    const now = new Date().toISOString();
    const customer: Customer = {
      id: crypto.randomUUID(),
      tenant_id: crypto.randomUUID(),
      pool_id: pool.id,
      pool_status: input.mode === 'self_claim' ? 'claimed' : 'in_pool',
      owner_id: input.mode === 'self_claim' ? user.id : null,
      claimed_at: input.mode === 'self_claim' ? now : null,
      first_follow_at: null,
      last_follow_at: null,
      reclaim_exempt: false,
      reclaim_exempt_reason: null,
      reclaim_warned_at: null,
      reclaim_count: 0,
      credit_code: creditCode,
      company_name: input.company_name.trim(),
      normalized_company_name: normalizeCompanyName(input.company_name),
      entity_type: input.entity_type || null,
      taxpayer_type: input.taxpayer_type || null,
      intended_products: input.intended_products ?? [],
      tier: input.tier ?? 'B',
      stage: 'lead',
      ai_tags: input.ai_tags ?? [],
      custom_tags: input.custom_tags ?? [],
      ai_reason: input.ai_reason || null,
      province: input.province || null,
      city: input.city || null,
      district: input.district || null,
      lead_source: input.lead_source || '手工录入',
      import_batch_id: null,
      created_by: user.id,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    };
    db.customers.push(customer);

    if (input.contact_name?.trim() || contactPhone) {
      db.customer_contacts.push({
        id: crypto.randomUUID(),
        customer_id: customer.id,
        name: input.contact_name?.trim() || '未命名联系人',
        role_title: input.contact_role?.trim() || null,
        phone: contactPhone,
        wechat_id: input.contact_wechat?.trim() || null,
        is_primary: true,
        created_at: now,
        updated_at: now,
      });
    }

    db.customer_pool_logs.push({
      id: crypto.randomUUID(),
      customer_id: customer.id,
      pool_id: pool.id,
      action: 'manual_add',
      operator_id: user.id,
      from_owner_id: null,
      to_owner_id: input.mode === 'self_claim' ? user.id : null,
      reason: input.mode === 'self_claim' ? '手工自建并加入我的客户库' : '手工录入放入公共客户池',
      cooldown_until: null,
      metadata: {},
      created_at: now,
    });

    return customer;
  }, true);
}

// =============================================================================
// 6. 批量导表查重与入池（严守私海归属保护红线）
// =============================================================================
export async function annotateImportConflicts(
  rows: ImportPreviewRow[],
): Promise<ImportPreviewRow[]> {
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const codes = rows.map((r) => r.credit_code).filter((c): c is string => Boolean(c));
    const { data } = codes.length
      ? await service
          .from('customers')
          .select('id, company_name, credit_code, pool_status, owner_id')
          .in('credit_code', codes)
          .is('deleted_at', null)
      : { data: [] };
    const map = new Map((data ?? []).map((c) => [c.credit_code?.toUpperCase(), c]));
    return rows.map((r) => {
      const hit = r.credit_code ? map.get(r.credit_code.toUpperCase()) : undefined;
      if (!hit) return r;
      if (hit.pool_status === 'protected') {
        return {
          ...r,
          conflict_status: 'exact_protected',
          conflict_customer_id: hit.id,
          conflict_message: `命中重点保护/已成交客户「${hit.company_name}」，严禁改写归属`,
        };
      }
      if (hit.pool_status === 'claimed') {
        return {
          ...r,
          conflict_status: 'exact_claimed',
          conflict_customer_id: hit.id,
          conflict_message: `命中同事私海跟进中客户「${hit.company_name}」，严禁改写归属`,
        };
      }
      return {
        ...r,
        conflict_status: 'exact_in_pool',
        conflict_customer_id: hit.id,
        conflict_message: `公共客户池已存在「${hit.company_name}」`,
      };
    });
  }

  return withLocalDb((db) => {
    return rows.map((r) => {
      const dup = runDedupeOnDb(db, {
        credit_code: r.credit_code,
        company_name: r.company_name,
        phone: r.contact_phone,
      });
      if (dup.matches.length === 0) return { ...r, conflict_status: 'none' };
      const exact = dup.matches.find((m) => m.match_type === 'exact_credit_code');
      if (exact) {
        if (exact.pool_status === 'protected') {
          return {
            ...r,
            conflict_status: 'exact_protected',
            conflict_customer_id: exact.customer_id,
            conflict_owner_name: exact.owner_name,
            conflict_message: `命中重点保护客户（归属：${exact.owner_name ?? '未知'}），严禁覆盖归属`,
          };
        }
        if (exact.pool_status === 'claimed') {
          return {
            ...r,
            conflict_status: 'exact_claimed',
            conflict_customer_id: exact.customer_id,
            conflict_owner_name: exact.owner_name,
            conflict_message: `命中私海跟进中客户（归属：${exact.owner_name ?? '未知'}），严禁覆盖归属`,
          };
        }
        return {
          ...r,
          conflict_status: 'exact_in_pool',
          conflict_customer_id: exact.customer_id,
          conflict_message: `公共客户池已存在同税号客户「${exact.company_name}」`,
        };
      }
      const sim = dup.matches[0];
      return {
        ...r,
        conflict_status: 'similar',
        conflict_customer_id: sim.customer_id,
        conflict_owner_name: sim.owner_name,
        conflict_message: `疑似重复（${sim.match_reason}：${sim.company_name}）`,
      };
    });
  });
}

export async function commitImportBatch(
  user: UserProfile,
  input: {
    batch_id: string;
    pool_id: string;
    file_name?: string;
    ai_mode?: string;
    conflict_strategy: 'skip' | 'fill_empty';
    rows: ImportPreviewRow[];
  },
): Promise<{
  inserted: number;
  filled: number;
  skipped: number;
  protected_untouched: number;
  details: Array<{ company_name: string; status: 'inserted' | 'filled' | 'skipped' | 'protected_untouched'; message: string }>;
}> {
  if (!['boss', 'admin', 'sales_manager'].includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '仅管理员或销售主管可执行批量导表入池');
  }

  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const [poolsRes, teamsRes] = await Promise.all([
      service.from('customer_pools').select('*'),
      service.from('sales_teams').select('*'),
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
          : '当前角色无权向目标客户池导入',
      );
    }
    let inserted = 0;
    let filled = 0;
    let skipped = 0;
    let protectedUntouched = 0;
    const details: Array<{ company_name: string; status: 'inserted' | 'filled' | 'skipped' | 'protected_untouched'; message: string }> = [];

    for (const row of input.rows) {
      const code = normalizeCreditCode(row.credit_code);
      let existing: {
        id: string;
        company_name: string;
        pool_status: string;
        owner_id: string | null;
        entity_type: string | null;
        taxpayer_type: string | null;
        province: string | null;
        city: string | null;
        district: string | null;
        intended_products: string[];
        ai_tags: string[];
      } | null = null;
      if (code) {
        const { data } = await service
          .from('customers')
          .select('id, company_name, pool_status, owner_id, entity_type, taxpayer_type, province, city, district, intended_products, ai_tags')
          .eq('credit_code', code)
          .is('deleted_at', null)
          .maybeSingle();
        existing = data;
      } else {
        const nName = normalizeCompanyName(row.company_name);
        if (nName.length >= 4) {
          const { data } = await service
            .from('customers')
            .select('id, company_name, pool_status, owner_id, entity_type, taxpayer_type, province, city, district, intended_products, ai_tags')
            .eq('normalized_company_name', nName)
            .is('deleted_at', null)
            .limit(1)
            .maybeSingle();
          existing = data;
        }
      }

      if (existing) {
        const isOwned = existing.pool_status === 'claimed' || existing.pool_status === 'protected';
        if (input.conflict_strategy === 'skip') {
          skipped += 1;
          if (isOwned) protectedUntouched += 1;
          details.push({
            company_name: row.company_name,
            status: isOwned ? 'protected_untouched' : 'skipped',
            message: isOwned ? '已保护存量私海归属，跳过导入' : '税号已存在，按策略跳过',
          });
          continue;
        }
        await service
          .from('customers')
          .update({
            entity_type: existing.entity_type || row.entity_type || null,
            taxpayer_type: existing.taxpayer_type || row.taxpayer_type || null,
            province: existing.province || row.province || null,
            city: existing.city || row.city || null,
            district: existing.district || row.district || null,
            intended_products: (existing.intended_products?.length ? existing.intended_products : row.intended_products) ?? [],
            ai_tags: Array.from(new Set([...(existing.ai_tags ?? []), ...(row.ai_tags ?? [])])),
          })
          .eq('id', existing.id);
        filled += 1;
        if (isOwned) protectedUntouched += 1;
        details.push({
          company_name: row.company_name,
          status: 'filled',
          message: isOwned ? '仅补齐空白字段，原归属人与状态保持不变' : '已为公海存量客户补齐空白字段',
        });
        continue;
      }

      const { data: created, error: createErr } = await service
        .from('customers')
        .insert({
          pool_id: input.pool_id,
          pool_status: 'in_pool',
          owner_id: null,
          credit_code: code,
          company_name: row.company_name.trim(),
          entity_type: row.entity_type || null,
          taxpayer_type: row.taxpayer_type || null,
          intended_products: row.intended_products ?? [],
          tier: row.tier ?? 'B',
          stage: 'lead',
          ai_tags: row.ai_tags ?? [],
          custom_tags: [],
          ai_reason: row.ai_reason || null,
          province: row.province || null,
          city: row.city || null,
          district: row.district || null,
          lead_source: row.lead_source || '表格导入',
          import_batch_id: input.batch_id,
          created_by: user.id,
        })
        .select('id')
        .single();
      if (createErr || !created) {
        skipped += 1;
        details.push({ company_name: row.company_name, status: 'skipped', message: createErr?.message || '写入失败' });
        continue;
      }
      if (row.contact_name || row.contact_phone) {
        await service.from('customer_contacts').insert({
          customer_id: created.id,
          name: row.contact_name || '未命名联系人',
          role_title: row.contact_role || null,
          phone: normalizePhone(row.contact_phone),
          is_primary: true,
        });
      }
      await service.from('customer_pool_logs').insert({
        customer_id: created.id,
        pool_id: input.pool_id,
        action: 'import_to_pool',
        operator_id: user.id,
        reason: `批量导表入池（批次 ${input.batch_id.slice(0, 8)}）`,
        metadata: { ai_source: row.ai_source },
      });
      inserted += 1;
      details.push({ company_name: row.company_name, status: 'inserted', message: '已成功导入目标公共客户池' });
    }

    await service.from('import_batches').insert({
      id: input.batch_id,
      file_name: input.file_name || `批次-${input.batch_id.slice(0, 8)}`,
      pool_id: input.pool_id,
      operator_id: user.id,
      ai_mode: input.ai_mode || input.rows[0]?.ai_source || 'rule_fallback',
      total_rows: input.rows.length,
      inserted_count: inserted,
      filled_count: filled,
      skipped_count: skipped,
      protected_count: protectedUntouched,
    });

    return { inserted, filled, skipped, protected_untouched: protectedUntouched, details };
  }

  return withLocalDb((db) => {
    const pool = db.customer_pools.find((p) => p.id === input.pool_id);
    if (!pool) {
      throw new HttpError(404, 'POOL_NOT_FOUND', '目标分池不存在');
    }
    if (!canUploadToPool(user, pool, db.sales_teams ?? [], db.customer_pools)) {
      throw new HttpError(
        403,
        'POOL_UPLOAD_FORBIDDEN',
        user.role === 'sales_manager'
          ? pool.team_id
            ? '无权将表格导入至其他销售团队的专属客户池'
            : '销售主管仅可将表格导入至本团队专属客户池，禁止上传至公司公共客户池'
          : '当前角色无权向目标客户池导入',
      );
    }

    let inserted = 0;
    let filled = 0;
    let skipped = 0;
    let protectedUntouched = 0;
    const details: Array<{ company_name: string; status: 'inserted' | 'filled' | 'skipped' | 'protected_untouched'; message: string }> = [];

    for (const row of input.rows) {
      const code = normalizeCreditCode(row.credit_code);
      const dup = runDedupeOnDb(db, {
        credit_code: code,
        company_name: row.company_name,
        phone: row.contact_phone,
      });
      const exact = dup.matches.find((m) => m.match_type === 'exact_credit_code');

      if (exact) {
        const existing = db.customers.find((c) => c.id === exact.customer_id)!;
        const isOwned = existing.pool_status === 'claimed' || existing.pool_status === 'protected';
        if (input.conflict_strategy === 'skip') {
          skipped += 1;
          if (isOwned) protectedUntouched += 1;
          details.push({
            company_name: row.company_name,
            status: isOwned ? 'protected_untouched' : 'skipped',
            message: isOwned
              ? `已保护存量私海归属（${exact.owner_name ?? '已认领'}），跳过导入`
              : '税号已存在，按策略跳过',
          });
          continue;
        }
        // fill_empty：仅补空字段，绝对不改 owner_id、pool_status、pool_id！
        if (!existing.entity_type && row.entity_type) existing.entity_type = row.entity_type;
        if (!existing.taxpayer_type && row.taxpayer_type) existing.taxpayer_type = row.taxpayer_type;
        if (!existing.province && row.province) existing.province = row.province;
        if (!existing.city && row.city) existing.city = row.city;
        if (!existing.district && row.district) existing.district = row.district;
        if (existing.intended_products.length === 0 && row.intended_products.length > 0) {
          existing.intended_products = row.intended_products;
        }
        existing.ai_tags = Array.from(new Set([...existing.ai_tags, ...row.ai_tags]));
        existing.updated_at = new Date().toISOString();
        filled += 1;
        if (isOwned) protectedUntouched += 1;
        details.push({
          company_name: row.company_name,
          status: 'filled',
          message: isOwned
            ? `仅补齐空白字段，原归属人「${exact.owner_name ?? '未知'}」与状态保持不变`
            : '已为公海存量客户补齐空白字段',
        });
        continue;
      }

      const now = new Date().toISOString();
      const customer: Customer = {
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
        credit_code: code,
        company_name: row.company_name.trim(),
        normalized_company_name: normalizeCompanyName(row.company_name),
        entity_type: row.entity_type || null,
        taxpayer_type: row.taxpayer_type || null,
        intended_products: row.intended_products ?? [],
        tier: row.tier ?? 'B',
        stage: 'lead',
        ai_tags: row.ai_tags ?? [],
        custom_tags: [],
        ai_reason: row.ai_reason || null,
        province: row.province || null,
        city: row.city || null,
        district: row.district || null,
        lead_source: row.lead_source || '表格导入',
        import_batch_id: input.batch_id,
        created_by: user.id,
        created_at: now,
        updated_at: now,
        deleted_at: null,
      };
      db.customers.push(customer);

      if (row.contact_name || row.contact_phone) {
        db.customer_contacts.push({
          id: crypto.randomUUID(),
          customer_id: customer.id,
          name: row.contact_name || '未命名联系人',
          role_title: row.contact_role || null,
          phone: normalizePhone(row.contact_phone),
          wechat_id: null,
          is_primary: true,
          created_at: now,
          updated_at: now,
        });
      }

      db.customer_pool_logs.push({
        id: crypto.randomUUID(),
        customer_id: customer.id,
        pool_id: pool.id,
        action: 'import_to_pool',
        operator_id: user.id,
        from_owner_id: null,
        to_owner_id: null,
        reason: `批量导表入池（批次 ${input.batch_id.slice(0, 8)}）`,
        cooldown_until: null,
        metadata: { ai_source: row.ai_source },
        created_at: now,
      });

      inserted += 1;
      details.push({
        company_name: row.company_name,
        status: 'inserted',
        message: `已成功导入「${pool.name}」`,
      });
    }

    db.import_batches.push({
      id: input.batch_id,
      file_name: input.file_name || `批次-${input.batch_id.slice(0, 8)}`,
      pool_id: pool.id,
      operator_id: user.id,
      ai_mode: input.ai_mode || input.rows[0]?.ai_source || 'rule_fallback',
      total_rows: input.rows.length,
      inserted_count: inserted,
      filled_count: filled,
      skipped_count: skipped,
      protected_count: protectedUntouched,
      created_at: new Date().toISOString(),
    });

    return { inserted, filled, skipped, protected_untouched: protectedUntouched, details };
  }, true);
}

// =============================================================================
// 7. 我的客户库 / 跟进保活 / 阶段推进
// =============================================================================
export async function listMyCustomers(
  user: UserProfile,
  params: {
    stage?: string;
    only_warning?: boolean;
    keyword?: string;
    sort?: 'reclaim_asc' | 'last_follow_desc' | 'tier_asc';
    owner_id?: string;
    scope?: 'mine' | 'team';
  },
): Promise<{
  items: MyCustomerItem[];
  summary: {
    hold_count: number;
    protected_count: number;
    warning_count: number;
    max_hold_count: number;
    by_stage: Record<string, number>;
  };
  team_summary?: TeamQuotaSummary | null;
  team_members_options?: Array<{
    user_id: string;
    full_name: string;
    role: AppRole;
    hold_count: number;
    max_hold_count: number;
  }>;
}> {
  const canViewTeam = user.role === 'boss' || user.role === 'admin' || user.role === 'sales_manager';
  const viewScope: 'mine' | 'team' = params.scope === 'team' && canViewTeam ? 'team' : 'mine';

  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const [pools, teamsRes, usersRes, allPoolCustsRes] = await Promise.all([
      listPools(user),
      supabase.from('sales_teams').select('*'),
      supabase.from('user_profiles').select('id, full_name, role, team_id, is_active'),
      supabase.from('customers').select('id, pool_id, owner_id, pool_status, deleted_at').in('pool_status', ['claimed', 'protected']).is('deleted_at', null),
    ]);
    const pMap = new Map(pools.map((p) => [p.id, p]));
    const defaultPool = pools.find((p) => p.code === 'default_pool') ?? pools[0];
    const teams = (teamsRes.data ?? []) as SalesTeam[];
    const allUsers = (usersRes.data ?? []) as Array<Pick<UserProfile, 'id' | 'full_name' | 'role' | 'team_id' | 'is_active'>>;
    const userMap = new Map(allUsers.map((u) => [u.id, u]));
    const managedScope = resolveManagedTeamScope(user, teams, allUsers);

    if (params.owner_id && !canViewTeam && params.owner_id !== user.id) {
      throw new HttpError(403, 'FORBIDDEN', '仅管理层可筛选他人客户库');
    }
    if (params.owner_id && user.role === 'sales_manager' && !managedScope.memberIds.has(params.owner_id)) {
      throw new HttpError(403, 'TEAM_FORBIDDEN', '无权查看其他销售团队的客户库');
    }

    let q = supabase
      .from('customers')
      .select('*, customer_contacts(*)')
      .in('pool_status', ['claimed', 'protected'])
      .is('deleted_at', null);

    if (viewScope === 'team') {
      if (params.owner_id) {
        q = q.eq('owner_id', params.owner_id);
      } else if (user.role === 'sales_manager') {
        q = q.in('owner_id', Array.from(managedScope.memberIds));
      }
    } else {
      const targetOwnerId = params.owner_id && canViewTeam ? params.owner_id : user.id;
      q = q.eq('owner_id', targetOwnerId);
    }

    const { data, error } = await q;
    if (error) throw error;

    const rowIds = (data ?? []).map((r: { id: string }) => r.id);
    const latestFwMap = new Map<string, CustomerFollowup>();
    const oppCountMap = new Map<string, number>();
    const openOppCountMap = new Map<string, number>();
    const activeOppMap = new Map<string, NonNullable<MyCustomerItem['active_opportunity']>>();
    if (rowIds.length > 0) {
      const [fwRes, oppRes] = await Promise.all([
        supabase
          .from('customer_followups')
          .select('*')
          .in('customer_id', rowIds)
          .order('created_at', { ascending: false }),
        supabase
          .from('opportunities')
          .select('id, customer_id, title, stage, probability, amount, updated_at')
          .in('customer_id', rowIds)
          .order('updated_at', { ascending: false }),
      ]);
      for (const fw of (fwRes.data ?? []) as CustomerFollowup[]) {
        if (!latestFwMap.has(fw.customer_id)) {
          latestFwMap.set(fw.customer_id, {
            ...fw,
            author_name: userMap.get(fw.author_id)?.full_name ?? '未知',
          });
        }
      }
      const wonFallbackMap = new Map<string, NonNullable<MyCustomerItem['active_opportunity']>>();
      for (const op of (oppRes.data ?? []) as Array<{ id: string; customer_id: string; title: string; stage: OpportunityStage; probability: number; amount: number }>) {
        if (op.stage === 'lost') continue;
        oppCountMap.set(op.customer_id, (oppCountMap.get(op.customer_id) ?? 0) + 1);
        if (op.stage !== 'won') {
          openOppCountMap.set(op.customer_id, (openOppCountMap.get(op.customer_id) ?? 0) + 1);
        }
        const summary = {
          id: op.id,
          title: op.title,
          stage: op.stage,
          probability: Number(op.probability ?? 0),
          amount: Number(op.amount ?? 0),
        };
        if (op.stage === 'won') {
          if (!wonFallbackMap.has(op.customer_id)) wonFallbackMap.set(op.customer_id, summary);
        } else if (!activeOppMap.has(op.customer_id)) {
          activeOppMap.set(op.customer_id, summary);
        }
      }
      for (const [cid, wonOp] of wonFallbackMap.entries()) {
        if (!activeOppMap.has(cid)) activeOppMap.set(cid, wonOp);
      }
    }

    const allItems: MyCustomerItem[] = ((data ?? []) as Array<Customer & { customer_contacts?: CustomerContact[] }>).map((row) => {
      const pool = pMap.get(row.pool_id) ?? pools[0];
      const contacts = row.customer_contacts ?? [];
      const primary = contacts.find((c) => c.is_primary) ?? contacts[0] ?? null;
      return {
        ...row,
        pool_name: pool?.name ?? '',
        owner_name: row.owner_id ? (userMap.get(row.owner_id)?.full_name ?? null) : null,
        primary_contact: primary,
        latest_followup: latestFwMap.get(row.id) ?? null,
        reclaim_info: pool ? computeReclaimInfo(row, pool) : { deadline_at: null, days_left: null, reason_type: null, is_warning: false, is_overdue: false },
        active_opportunity: activeOppMap.get(row.id) ?? null,
        opportunity_count: oppCountMap.get(row.id) ?? 0,
        open_opportunity_count: openOppCountMap.get(row.id) ?? 0,
      };
    });

    const byStage: Record<string, number> = { all: allItems.length, lead: 0, demo: 0, trial: 0, negotiation: 0, won: 0, lost: 0 };
    allItems.forEach((i) => {
      byStage[i.stage] = (byStage[i.stage] ?? 0) + 1;
    });

    const filtered = allItems.filter((i) => {
      if (params.stage && params.stage !== 'all' && i.stage !== params.stage) return false;
      if (params.only_warning && !i.reclaim_info.is_warning && !i.reclaim_info.is_overdue) return false;
      if (params.keyword?.trim()) {
        const kw = params.keyword.trim().toLowerCase();
        const hay = `${i.company_name} ${i.owner_name ?? ''} ${i.primary_contact?.name ?? ''} ${i.primary_contact?.phone ?? ''}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });

    const tierRank: Record<string, number> = { A: 0, B: 1, C: 2, D: 3 };
    if (params.sort === 'last_follow_desc') {
      filtered.sort((a, b) => (b.last_follow_at ?? '').localeCompare(a.last_follow_at ?? ''));
    } else if (params.sort === 'tier_asc') {
      filtered.sort((a, b) => (a.tier ? (tierRank[a.tier] ?? 9) : 9) - (b.tier ? (tierRank[b.tier] ?? 9) : 9));
    } else {
      filtered.sort((a, b) => (a.reclaim_info.days_left ?? 9999) - (b.reclaim_info.days_left ?? 9999));
    }

    const teamSummary =
      canViewTeam && defaultPool
        ? buildTeamQuotaSummary(user, defaultPool, teams, allUsers, (allPoolCustsRes.data ?? []) as Customer[])
        : null;
    const targetOwnerObj = params.owner_id && canViewTeam ? (userMap.get(params.owner_id) ?? user) : user;
    const effectiveMaxHold =
      viewScope === 'team' && !params.owner_id && teamSummary
        ? teamSummary.team_total_max_hold
        : defaultPool
          ? getEffectivePersonalHoldLimit(targetOwnerObj, defaultPool, teams)
          : 50;

    return {
      items: filtered,
      summary: {
        hold_count: allItems.filter((i) => i.pool_status === 'claimed').length,
        protected_count: allItems.filter((i) => i.pool_status === 'protected').length,
        warning_count: allItems.filter((i) => i.reclaim_info.is_warning || i.reclaim_info.is_overdue).length,
        max_hold_count: effectiveMaxHold,
        by_stage: byStage,
      },
      team_summary: teamSummary,
      team_members_options: teamSummary
        ? teamSummary.members.map((m) => ({
            user_id: m.user_id,
            full_name: m.full_name,
            role: m.role,
            hold_count: m.hold_count,
            max_hold_count: m.max_hold_count,
          }))
        : [],
    };
  }

  return withLocalDb((db) => {
    const users = uidMap(db);
    const pools = poolMap(db);
    const teams = db.sales_teams ?? [];
    const defaultPool = db.customer_pools.find((p) => p.code === 'default_pool') ?? db.customer_pools[0];
    const managedScope = resolveManagedTeamScope(user, teams, db.user_profiles);

    if (params.owner_id && !canViewTeam && params.owner_id !== user.id) {
      throw new HttpError(403, 'FORBIDDEN', '仅管理层可筛选他人客户库');
    }
    if (params.owner_id && user.role === 'sales_manager' && !managedScope.memberIds.has(params.owner_id)) {
      throw new HttpError(403, 'TEAM_FORBIDDEN', '无权查看其他销售团队的客户库');
    }

    const allItems: MyCustomerItem[] = db.customers
      .filter((c) => {
        if (c.deleted_at || (c.pool_status !== 'claimed' && c.pool_status !== 'protected')) return false;
        if (viewScope === 'team') {
          if (params.owner_id) return c.owner_id === params.owner_id;
          if (user.role === 'sales_manager') return Boolean(c.owner_id && managedScope.memberIds.has(c.owner_id));
          return true;
        }
        const targetOwnerId = params.owner_id && canViewTeam ? params.owner_id : user.id;
        return c.owner_id === targetOwnerId;
      })
      .map((c) => {
        const pool = pools.get(c.pool_id)!;
        const fws = db.customer_followups
          .filter((f) => f.customer_id === c.id)
          .sort((a, b) => b.created_at.localeCompare(a.created_at));
        const latest = fws[0] ? { ...fws[0], author_name: users.get(fws[0].author_id)?.full_name ?? '未知' } : null;
        const custOpps = db.opportunities
          .filter((o) => o.customer_id === c.id && o.stage !== 'lost')
          .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
        const openOpps = custOpps.filter((o) => o.stage !== 'won');
        const pickedOpp = openOpps[0] ?? custOpps[0] ?? null;
        return {
          ...c,
          pool_name: pool?.name ?? '',
          owner_name: c.owner_id ? (users.get(c.owner_id)?.full_name ?? null) : null,
          primary_contact: primaryContactOf(db, c.id),
          latest_followup: latest,
          reclaim_info: computeReclaimInfo(c, pool),
          active_opportunity: pickedOpp
            ? {
                id: pickedOpp.id,
                title: pickedOpp.title,
                stage: pickedOpp.stage,
                probability: pickedOpp.probability,
                amount: pickedOpp.amount,
              }
            : null,
          opportunity_count: custOpps.length,
          open_opportunity_count: openOpps.length,
        };
      });

    const byStage: Record<string, number> = { all: allItems.length, lead: 0, demo: 0, trial: 0, negotiation: 0, won: 0, lost: 0 };
    allItems.forEach((i) => {
      byStage[i.stage] = (byStage[i.stage] ?? 0) + 1;
    });

    const kw = params.keyword?.trim().toLowerCase() || '';
    const filtered = allItems.filter((i) => {
      if (params.stage && params.stage !== 'all' && i.stage !== params.stage) return false;
      if (params.only_warning && !i.reclaim_info.is_warning && !i.reclaim_info.is_overdue) return false;
      if (kw) {
        const hay = `${i.company_name} ${i.owner_name ?? ''} ${i.credit_code ?? ''} ${i.primary_contact?.name ?? ''} ${i.primary_contact?.phone ?? ''}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });

    const tierRank: Record<string, number> = { A: 0, B: 1, C: 2, D: 3 };
    if (params.sort === 'last_follow_desc') {
      filtered.sort((a, b) => (b.last_follow_at ?? '').localeCompare(a.last_follow_at ?? ''));
    } else if (params.sort === 'tier_asc') {
      filtered.sort((a, b) => (a.tier ? (tierRank[a.tier] ?? 9) : 9) - (b.tier ? (tierRank[b.tier] ?? 9) : 9));
    } else {
      filtered.sort((a, b) => (a.reclaim_info.days_left ?? 9999) - (b.reclaim_info.days_left ?? 9999));
    }

    const teamSummary =
      canViewTeam && defaultPool
        ? buildTeamQuotaSummary(user, defaultPool, teams, db.user_profiles, db.customers)
        : null;
    const targetOwnerObj = params.owner_id && canViewTeam ? (users.get(params.owner_id) ?? user) : user;
    const effectiveMaxHold =
      viewScope === 'team' && !params.owner_id && teamSummary
        ? teamSummary.team_total_max_hold
        : defaultPool
          ? getEffectivePersonalHoldLimit(targetOwnerObj, defaultPool, teams)
          : 50;

    return {
      items: filtered,
      summary: {
        hold_count: allItems.filter((i) => i.pool_status === 'claimed').length,
        protected_count: allItems.filter((i) => i.pool_status === 'protected').length,
        warning_count: allItems.filter((i) => i.reclaim_info.is_warning || i.reclaim_info.is_overdue).length,
        max_hold_count: effectiveMaxHold,
        by_stage: byStage,
      },
      team_summary: teamSummary,
      team_members_options: teamSummary
        ? teamSummary.members.map((m) => ({
            user_id: m.user_id,
            full_name: m.full_name,
            role: m.role,
            hold_count: m.hold_count,
            max_hold_count: m.max_hold_count,
          }))
        : [],
    };
  });
}

export async function addFollowup(
  user: UserProfile,
  customerId: string,
  input: {
    follow_type: FollowType;
    content: string;
    next_follow_at?: string | null;
    is_public_summary?: boolean;
    tier?: CustomerTier | null;
  },
): Promise<{ followup: CustomerFollowup; customer: Customer }> {
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { data: custRow } = await supabase
      .from('customers')
      .select('id, owner_id')
      .eq('id', customerId)
      .is('deleted_at', null)
      .maybeSingle();
    if (!custRow) throw new HttpError(404, 'NOT_FOUND', '客户不存在');
    await assertManagerTeamAccessSupabase(supabase, user, custRow.owner_id, '填写跟进记录');
    const { data: fw, error } = await supabase
      .from('customer_followups')
      .insert({
        customer_id: customerId,
        author_id: user.id,
        follow_type: input.follow_type,
        content: input.content.trim(),
        next_follow_at: input.next_follow_at || null,
        is_public_summary: Boolean(input.is_public_summary),
      })
      .select('*')
      .single();
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    if (input.tier !== undefined) {
      await supabase.from('customers').update({ tier: input.tier }).eq('id', customerId);
    }
    const { data: cust } = await supabase.from('customers').select('*').eq('id', customerId).single();
    return { followup: fw as CustomerFollowup, customer: cust as Customer };
  }

  return withLocalDb((db) => {
    const cust = db.customers.find((c) => c.id === customerId && !c.deleted_at);
    if (!cust) throw new HttpError(404, 'NOT_FOUND', '客户不存在');
    if (user.role === 'sales_manager') {
      const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
      if (cust.owner_id && !scope.memberIds.has(cust.owner_id)) {
        throw new HttpError(403, 'TEAM_FORBIDDEN', '无权跟进其他销售团队的客户');
      }
    } else if (user.role !== 'boss' && user.role !== 'admin' && cust.owner_id !== user.id) {
      throw new HttpError(403, 'FORBIDDEN', '仅客户负责人或管理层可填写跟进记录');
    }
    const now = new Date().toISOString();
    const fw: CustomerFollowup = {
      id: crypto.randomUUID(),
      customer_id: cust.id,
      author_id: user.id,
      author_name: user.full_name,
      follow_type: input.follow_type,
      content: input.content.trim(),
      next_follow_at: input.next_follow_at || null,
      is_public_summary: Boolean(input.is_public_summary),
      created_at: now,
    };
    db.customer_followups.push(fw);

    // 镜像数据库触发器 fn_on_followup_inserted：自动更新首跟/末跟时间并清空预警
    cust.first_follow_at = cust.first_follow_at ?? now;
    cust.last_follow_at = now;
    cust.reclaim_warned_at = null;
    if (input.tier !== undefined) {
      cust.tier = input.tier;
    }
    cust.updated_at = now;

    return { followup: fw, customer: cust };
  }, true);
}

export async function updateMyCustomer(
  user: UserProfile,
  customerId: string,
  patch: {
    stage?: CustomerStage;
    tier?: CustomerTier | null;
    intended_products?: string[];
    custom_tags?: string[];
  },
): Promise<Customer> {
  const cleanProducts =
    patch.intended_products !== undefined
      ? Array.from(new Set(patch.intended_products.map((s) => s.trim()).filter(Boolean)))
      : undefined;
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { data: curr } = await supabase
      .from('customers')
      .select('id, pool_id, pool_status, owner_id, stage, company_name, intended_products')
      .eq('id', customerId)
      .is('deleted_at', null)
      .maybeSingle();
    if (!curr) throw new HttpError(404, 'NOT_FOUND', '客户不存在');
    await assertManagerTeamAccessSupabase(supabase, user, curr.owner_id, '更新客户资料');
    if (patch.stage !== undefined && patch.stage !== curr.stage) {
      if (patch.stage === 'won') {
        throw new HttpError(400, 'WON_AUTO_ONLY', '「赢单成交」不可主动选择，需签约合同并登记回款后由系统自动变更');
      }
      if (curr.stage === 'won') {
        throw new HttpError(400, 'WON_LOCKED', '该客户已签约回款成交，不可手动修改阶段');
      }
      const { data: openOppsData } = await supabase
        .from('opportunities')
        .select('id, stage')
        .eq('customer_id', customerId)
        .in('stage', ['qualification', 'demo', 'trial', 'negotiation'])
        .order('updated_at', { ascending: false });
      const openOpps = (openOppsData ?? []) as Array<{ id: string; stage: OpportunityStage }>;
      if (openOpps.length >= 2) {
        throw new HttpError(
          400,
          'MULTI_OPP_STAGE_LOCKED',
          '该企业存在多个在途商机，客户阶段已按最高进度自动汇总，请前往「商机」列表分别调整各商机阶段',
        );
      }
      const updateBody: Record<string, unknown> = { ...patch };
      if (cleanProducts !== undefined) {
        updateBody.intended_products = cleanProducts;
      }
      const { data, error } = await supabase
        .from('customers')
        .update(updateBody)
        .eq('id', customerId)
        .select('*')
        .single();
      if (error) throw new HttpError(400, 'DB_ERROR', error.message);

      if (openOpps.length === 1) {
        const onlyOpp = openOpps[0];
        if (patch.stage === 'lost') {
          await supabase
            .from('opportunities')
            .update({ stage: 'lost', probability: 0, lost_reason: '客户标记为流失' })
            .eq('id', onlyOpp.id);
        } else {
          const targetOppStage = CUSTOMER_TO_OPP_STAGE[patch.stage];
          if (targetOppStage && onlyOpp.stage !== targetOppStage) {
            await supabase
              .from('opportunities')
              .update({ stage: targetOppStage, probability: OPP_STAGE_PROBABILITY[targetOppStage] })
              .eq('id', onlyOpp.id);
          }
        }
      } else if (['demo', 'trial', 'negotiation'].includes(patch.stage)) {
        const targetOppStage = CUSTOMER_TO_OPP_STAGE[patch.stage];
        if (targetOppStage) {
          const shortName = extractCompanyShortName(String(curr.company_name || '客户'));
          const prods = Array.isArray(curr.intended_products)
            ? (curr.intended_products as string[]).filter((p) => p && p !== '待挖掘')
            : [];
          const autoTitle = `${shortName} - ${prods.slice(0, 2).join('/') || '财税软件合作'}`;
          await supabase.from('opportunities').insert({
            customer_id: customerId,
            owner_id: curr.owner_id ?? user.id,
            title: autoTitle,
            product_codes: [],
            amount: 0,
            stage: targetOppStage,
            probability: OPP_STAGE_PROBABILITY[targetOppStage],
            notes: '由客户阶段推进自动同步进入商机漏斗',
          });
        }
      }
      return data as Customer;
    }
    const updateBody: Record<string, unknown> = { ...patch };
    if (cleanProducts !== undefined) {
      updateBody.intended_products = cleanProducts;
    }
    const { data, error } = await supabase
      .from('customers')
      .update(updateBody)
      .eq('id', customerId)
      .select('*')
      .single();
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    return data as Customer;
  }

  return withLocalDb((db) => {
    const cust = db.customers.find((c) => c.id === customerId && !c.deleted_at);
    if (!cust) throw new HttpError(404, 'NOT_FOUND', '客户不存在');
    if (user.role === 'sales_manager') {
      const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
      if (cust.owner_id && !scope.memberIds.has(cust.owner_id)) {
        throw new HttpError(403, 'TEAM_FORBIDDEN', '无权更新其他销售团队的客户');
      }
    } else if (user.role !== 'boss' && user.role !== 'admin' && cust.owner_id !== user.id) {
      throw new HttpError(403, 'FORBIDDEN', '仅负责人或管理层可更新客户资料');
    }
    const now = new Date().toISOString();
    if (patch.stage !== undefined && patch.stage !== cust.stage) {
      if (patch.stage === 'won') {
        throw new HttpError(400, 'WON_AUTO_ONLY', '「赢单成交」不可主动选择，需签约合同并登记回款后由系统自动变更');
      }
      if (cust.stage === 'won') {
        throw new HttpError(400, 'WON_LOCKED', '该客户已签约回款成交，不可手动修改阶段');
      }
      const openOpps = db.opportunities
        .filter((o) => o.customer_id === cust.id && ['qualification', 'demo', 'trial', 'negotiation'].includes(o.stage))
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
      if (openOpps.length >= 2) {
        throw new HttpError(
          400,
          'MULTI_OPP_STAGE_LOCKED',
          '该企业存在多个在途商机，客户阶段已按最高进度自动汇总，请前往「商机」列表分别调整各商机阶段',
        );
      }
      cust.stage = patch.stage;
      if (openOpps.length === 1) {
        const onlyOpp = openOpps[0];
        if (patch.stage === 'lost') {
          onlyOpp.stage = 'lost';
          onlyOpp.probability = 0;
          onlyOpp.lost_reason = '客户标记为流失';
          onlyOpp.updated_at = now;
        } else {
          const targetOppStage = CUSTOMER_TO_OPP_STAGE[patch.stage];
          if (targetOppStage && onlyOpp.stage !== targetOppStage) {
            onlyOpp.stage = targetOppStage;
            onlyOpp.probability = OPP_STAGE_PROBABILITY[targetOppStage];
            onlyOpp.updated_at = now;
          }
        }
      } else if (['demo', 'trial', 'negotiation'].includes(patch.stage)) {
        const targetOppStage = CUSTOMER_TO_OPP_STAGE[patch.stage];
        if (targetOppStage) {
          const shortName = extractCompanyShortName(cust.company_name || '客户');
          const prods = (cust.intended_products ?? []).filter((p) => p && p !== '待挖掘');
          db.opportunities.push({
            id: crypto.randomUUID(),
            customer_id: cust.id,
            owner_id: cust.owner_id ?? user.id,
            title: `${shortName} - ${prods.slice(0, 2).join('/') || '财税软件合作'}`,
            product_codes: [],
            amount: 0,
            stage: targetOppStage,
            probability: OPP_STAGE_PROBABILITY[targetOppStage],
            expected_close_date: null,
            lost_reason: null,
            notes: '由客户阶段推进自动同步进入商机漏斗',
            created_at: now,
            updated_at: now,
          });
        }
      }
    }
    if (patch.tier !== undefined) cust.tier = patch.tier;
    if (cleanProducts !== undefined) cust.intended_products = cleanProducts;
    if (patch.custom_tags) cust.custom_tags = patch.custom_tags;
    cust.updated_at = now;
    return cust;
  }, true);
}

// =============================================================================
// 8. 管理员审计日志与自动回收任务
// =============================================================================
export async function listPoolLogs(
  user: UserProfile,
  params: { action?: PoolAction | ''; owner_id?: string; keyword?: string; limit?: number },
): Promise<CustomerPoolLog[]> {
  if (!['boss', 'admin', 'sales_manager'].includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '仅管理员或销售主管可查看全量审计日志');
  }
  const limit = Math.min(Math.max(params.limit ?? 100, 1), 300);

  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    let q = supabase.from('customer_pool_logs').select('*').order('created_at', { ascending: false }).limit(Math.max(limit * 2, 200));
    if (params.action) q = q.eq('action', params.action);
    const [logsRes, custsRes, usersRes, teamsRes] = await Promise.all([
      q,
      supabase.from('customers').select('id, company_name'),
      supabase.from('user_profiles').select('id, full_name, role, team_id, is_active'),
      supabase.from('sales_teams').select('*'),
    ]);
    if (logsRes.error) throw logsRes.error;
    const custMap = new Map(((custsRes.data ?? []) as Array<{ id: string; company_name: string }>).map((c) => [c.id, c.company_name]));
    const uRows = (usersRes.data ?? []) as Array<Pick<UserProfile, 'id' | 'full_name' | 'role' | 'team_id' | 'is_active'>>;
    const userMap = new Map(uRows.map((u) => [u.id, u.full_name]));
    const scope = resolveManagedTeamScope(user, (teamsRes.data ?? []) as SalesTeam[], uRows);
    if (params.owner_id && user.role === 'sales_manager' && !scope.memberIds.has(params.owner_id)) {
      throw new HttpError(403, 'TEAM_FORBIDDEN', '无权查看其他销售团队的流转日志');
    }
    const kw = params.keyword?.trim().toLowerCase() || '';
    return ((logsRes.data ?? []) as CustomerPoolLog[])
      .map((l) => ({
        ...l,
        company_name: custMap.get(l.customer_id) ?? '已删除客户',
        operator_name: l.operator_id ? (userMap.get(l.operator_id) ?? '未知') : '系统自动任务',
        from_owner_name: l.from_owner_id ? (userMap.get(l.from_owner_id) ?? '未知') : null,
        to_owner_name: l.to_owner_id ? (userMap.get(l.to_owner_id) ?? '未知') : null,
      }))
      .filter((l) => {
        if (
          user.role === 'sales_manager' &&
          !scope.memberIds.has(l.from_owner_id ?? '') &&
          !scope.memberIds.has(l.to_owner_id ?? '') &&
          !scope.memberIds.has(l.operator_id ?? '')
        ) {
          return false;
        }
        if (params.owner_id && l.from_owner_id !== params.owner_id && l.to_owner_id !== params.owner_id && l.operator_id !== params.owner_id) {
          return false;
        }
        if (kw) {
          const hay = `${l.company_name ?? ''} ${l.reason ?? ''} ${l.operator_name ?? ''}`.toLowerCase();
          if (!hay.includes(kw)) return false;
        }
        return true;
      })
      .slice(0, limit);
  }

  return withLocalDb((db) => {
    const scope = resolveManagedTeamScope(user, db.sales_teams ?? [], db.user_profiles);
    if (params.owner_id && user.role === 'sales_manager' && !scope.memberIds.has(params.owner_id)) {
      throw new HttpError(403, 'TEAM_FORBIDDEN', '无权查看其他销售团队的流转日志');
    }
    const kw = params.keyword?.trim().toLowerCase() || '';
    return db.customer_pool_logs
      .map((l) => enrichLog(db, l))
      .filter((l) => {
        if (params.action && l.action !== params.action) return false;
        if (
          user.role === 'sales_manager' &&
          !scope.memberIds.has(l.from_owner_id ?? '') &&
          !scope.memberIds.has(l.to_owner_id ?? '') &&
          !scope.memberIds.has(l.operator_id ?? '')
        ) {
          return false;
        }
        if (params.owner_id && l.from_owner_id !== params.owner_id && l.to_owner_id !== params.owner_id && l.operator_id !== params.owner_id) {
          return false;
        }
        if (kw) {
          const hay = `${l.company_name ?? ''} ${l.reason ?? ''} ${l.operator_name ?? ''}`.toLowerCase();
          if (!hay.includes(kw)) return false;
        }
        return true;
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, limit);
  });
}

export async function runAutoReclaim(): Promise<{
  executed_at: string;
  reclaimed_no_first_follow: number;
  reclaimed_inactive: number;
  warned: number;
}> {
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { data, error } = await service.schema('crm_private').rpc('run_pool_auto_reclaim');
    if (error) throw new HttpError(500, 'RECLAIM_FAILED', error.message);
    return data as {
      executed_at: string;
      reclaimed_no_first_follow: number;
      reclaimed_inactive: number;
      warned: number;
    };
  }

  return withLocalDb((db) => {
    const pools = poolMap(db);
    const now = new Date();
    const nowMs = now.getTime();
    const nowIso = now.toISOString();
    const dayMs = 24 * 60 * 60 * 1000;

    let reclaimedFirst = 0;
    let reclaimedInactive = 0;
    let warned = 0;

    for (const c of db.customers) {
      if (c.deleted_at || c.pool_status !== 'claimed' || c.reclaim_exempt) continue;
      const pool = pools.get(c.pool_id);
      if (!pool) continue;

      // A) 未首跟超时回收
      if (
        pool.first_follow_days > 0 &&
        !c.first_follow_at &&
        c.claimed_at &&
        new Date(c.claimed_at).getTime() <= nowMs - pool.first_follow_days * dayMs
      ) {
        const prevOwner = c.owner_id;
        const cooldownUntil =
          pool.cooldown_days > 0 ? new Date(nowMs + pool.cooldown_days * dayMs).toISOString() : null;
        c.pool_status = 'in_pool';
        c.owner_id = null;
        c.claimed_at = null;
        c.first_follow_at = null;
        c.reclaim_warned_at = null;
        c.reclaim_count += 1;
        c.updated_at = nowIso;

        db.customer_pool_logs.push({
          id: crypto.randomUUID(),
          customer_id: c.id,
          pool_id: c.pool_id,
          action: 'auto_reclaim_no_first_follow',
          operator_id: null,
          from_owner_id: prevOwner,
          to_owner_id: null,
          reason: `认领后超过 ${pool.first_follow_days} 天未完成首次跟进，系统自动回收`,
          cooldown_until: cooldownUntil,
          metadata: {},
          created_at: nowIso,
        });
        reclaimedFirst += 1;
        continue;
      }

      // B) 日常无跟进超时回收
      const lastBase = c.last_follow_at || c.claimed_at;
      if (
        pool.inactive_reclaim_days > 0 &&
        c.first_follow_at &&
        lastBase &&
        new Date(lastBase).getTime() <= nowMs - pool.inactive_reclaim_days * dayMs
      ) {
        const prevOwner = c.owner_id;
        const cooldownUntil =
          pool.cooldown_days > 0 ? new Date(nowMs + pool.cooldown_days * dayMs).toISOString() : null;
        c.pool_status = 'in_pool';
        c.owner_id = null;
        c.claimed_at = null;
        c.first_follow_at = null;
        c.reclaim_warned_at = null;
        c.reclaim_count += 1;
        c.updated_at = nowIso;

        db.customer_pool_logs.push({
          id: crypto.randomUUID(),
          customer_id: c.id,
          pool_id: c.pool_id,
          action: 'auto_reclaim_inactive',
          operator_id: null,
          from_owner_id: prevOwner,
          to_owner_id: null,
          reason: `连续超过 ${pool.inactive_reclaim_days} 天无新跟进记录，系统自动回收`,
          cooldown_until: cooldownUntil,
          metadata: {},
          created_at: nowIso,
        });
        reclaimedInactive += 1;
        continue;
      }

      // C) 回收前预警标记（幂等）
      if (!c.reclaim_warned_at && pool.warn_before_days > 0) {
        const nearFirst =
          pool.first_follow_days > 0 &&
          !c.first_follow_at &&
          c.claimed_at &&
          new Date(c.claimed_at).getTime() <= nowMs - Math.max(pool.first_follow_days - pool.warn_before_days, 0) * dayMs;
        const nearInactive =
          pool.inactive_reclaim_days > 0 &&
          c.first_follow_at &&
          lastBase &&
          new Date(lastBase).getTime() <= nowMs - Math.max(pool.inactive_reclaim_days - pool.warn_before_days, 0) * dayMs;
        if (nearFirst || nearInactive) {
          c.reclaim_warned_at = nowIso;
          c.updated_at = nowIso;
          warned += 1;
        }
      }
    }

    return {
      executed_at: nowIso,
      reclaimed_no_first_follow: reclaimedFirst,
      reclaimed_inactive: reclaimedInactive,
      warned,
    };
  }, true);
}

// =============================================================================
// 9. 常用筛选预设
// =============================================================================
export async function listSavedViews(user: UserProfile): Promise<SavedFilterView[]> {
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { data } = await supabase
      .from('saved_filter_views')
      .select('*')
      .order('created_at', { ascending: false });
    return ((data as SavedFilterView[]) ?? []).filter(
      (v) => v.owner_id === user.id || v.is_shared || ['boss', 'admin', 'sales_manager'].includes(user.role),
    );
  }
  return withLocalDb((db) =>
    db.saved_filter_views
      .filter((v) => v.owner_id === user.id || v.is_shared || user.role === 'admin' || user.role === 'sales_manager')
      .sort((a, b) => b.created_at.localeCompare(a.created_at)),
  );
}

export async function createSavedView(
  user: UserProfile,
  input: { name: string; scope?: 'pool' | 'my_customers'; is_shared?: boolean; filter_json: PoolFilterParams },
): Promise<SavedFilterView> {
  const isShared = Boolean(input.is_shared && ['boss', 'admin', 'sales_manager'].includes(user.role));
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { data, error } = await supabase
      .from('saved_filter_views')
      .insert({
        owner_id: user.id,
        name: input.name.trim(),
        scope: input.scope ?? 'pool',
        is_shared: isShared,
        filter_json: input.filter_json,
      })
      .select('*')
      .single();
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    return data as SavedFilterView;
  }

  return withLocalDb((db) => {
    const now = new Date().toISOString();
    const view: SavedFilterView = {
      id: crypto.randomUUID(),
      owner_id: user.id,
      name: input.name.trim(),
      scope: input.scope ?? 'pool',
      is_shared: isShared,
      filter_json: input.filter_json,
      created_at: now,
      updated_at: now,
    };
    db.saved_filter_views.push(view);
    return view;
  }, true);
}

export async function deleteSavedView(user: UserProfile, viewId: string): Promise<void> {
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { data: view } = await supabase
      .from('saved_filter_views')
      .select('id, owner_id')
      .eq('id', viewId)
      .maybeSingle();
    if (!view) throw new HttpError(404, 'NOT_FOUND', '筛选预设不存在');
    if (view.owner_id !== user.id && !['boss', 'admin'].includes(user.role)) {
      throw new HttpError(403, 'FORBIDDEN', '仅创建人或管理员可删除此预设');
    }
    const { error } = await supabase.from('saved_filter_views').delete().eq('id', viewId);
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    return;
  }
  await withLocalDb((db) => {
    const idx = db.saved_filter_views.findIndex((v) => v.id === viewId);
    if (idx === -1) throw new HttpError(404, 'NOT_FOUND', '筛选预设不存在');
    const v = db.saved_filter_views[idx];
    if (v.owner_id !== user.id && !['boss', 'admin'].includes(user.role)) {
      throw new HttpError(403, 'FORBIDDEN', '仅创建人或管理员可删除此预设');
    }
    db.saved_filter_views.splice(idx, 1);
  }, true);
}

export async function listDispatchableCustomers(
  user: UserProfile,
  ownerId?: string,
): Promise<Array<{ id: string; company_name: string; pool_id: string; pool_name: string; pool_status: string; owner_id: string | null; owner_name: string | null; tier: string | null; stage: string }>> {
  if (!['boss', 'admin', 'sales_manager'].includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '仅管理员或销售主管可调度客户');
  }
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    let q = supabase.from('customers').select('id, company_name, pool_id, pool_status, owner_id, tier, stage').is('deleted_at', null);
    if (ownerId === '__pool__') q = q.eq('pool_status', 'in_pool');
    else if (ownerId) q = q.eq('owner_id', ownerId);
    const [custRes, poolRes, userRes, teamsRes] = await Promise.all([
      q.order('updated_at', { ascending: false }).limit(200),
      supabase.from('customer_pools').select('*'),
      supabase.from('user_profiles').select('id, full_name, role, team_id, is_active'),
      supabase.from('sales_teams').select('*'),
    ]);
    const allPools = (poolRes.data ?? []) as CustomerPool[];
    const teams = (teamsRes.data ?? []) as SalesTeam[];
    const visiblePoolIds = new Set(allPools.filter((p) => canViewPool(user, p, teams)).map((p) => p.id));
    const uRows = (userRes.data ?? []) as Array<Pick<UserProfile, 'id' | 'full_name' | 'role' | 'team_id' | 'is_active'>>;
    const scope = resolveManagedTeamScope(user, teams, uRows);
    if (ownerId && ownerId !== '__pool__' && user.role === 'sales_manager' && !scope.memberIds.has(ownerId)) {
      throw new HttpError(403, 'TEAM_FORBIDDEN', '无权调度其他销售团队的客户');
    }
    const poolMap = new Map(allPools.map((p) => [p.id, p.name]));
    const userMap = new Map(uRows.map((u) => [u.id, u.full_name]));
    return ((custRes.data ?? []) as Array<{ id: string; company_name: string; pool_id: string; pool_status: string; owner_id: string | null; tier: string | null; stage: string }>)
      .filter(
        (r) =>
          user.role !== 'sales_manager' ||
          (r.pool_status === 'in_pool' && visiblePoolIds.has(r.pool_id)) ||
          Boolean(r.owner_id && scope.memberIds.has(r.owner_id)),
      )
      .map((r) => ({
        ...r,
        pool_name: poolMap.get(r.pool_id) ?? '',
        owner_name: r.owner_id ? (userMap.get(r.owner_id) ?? null) : null,
      }));
  }
  return withLocalDb((db) => {
    const users = uidMap(db);
    const pools = poolMap(db);
    const teams = db.sales_teams ?? [];
    const visiblePoolIds = new Set(db.customer_pools.filter((p) => canViewPool(user, p, teams)).map((p) => p.id));
    const scope = resolveManagedTeamScope(user, teams, db.user_profiles);
    if (ownerId && ownerId !== '__pool__' && user.role === 'sales_manager' && !scope.memberIds.has(ownerId)) {
      throw new HttpError(403, 'TEAM_FORBIDDEN', '无权调度其他销售团队的客户');
    }
    return db.customers
      .filter((c) => {
        if (c.deleted_at) return false;
        if (
          user.role === 'sales_manager' &&
          !(c.pool_status === 'in_pool' && visiblePoolIds.has(c.pool_id)) &&
          (!c.owner_id || !scope.memberIds.has(c.owner_id))
        ) {
          return false;
        }
        if (ownerId === '__pool__') return c.pool_status === 'in_pool';
        if (ownerId) return c.owner_id === ownerId;
        return true;
      })
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .map((c) => ({
        id: c.id,
        company_name: c.company_name,
        pool_id: c.pool_id,
        pool_name: pools.get(c.pool_id)?.name ?? '',
        pool_status: c.pool_status,
        owner_id: c.owner_id,
        owner_name: c.owner_id ? (users.get(c.owner_id)?.full_name ?? null) : null,
        tier: c.tier,
        stage: c.stage,
      }));
  });
}
