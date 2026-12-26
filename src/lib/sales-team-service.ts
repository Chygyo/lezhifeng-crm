import crypto from 'node:crypto';
import { HttpError } from './auth';
import { withLocalDb } from './local-db';
import { computeReclaimInfo } from './mask';
import { createSupabaseDataClient, isSupabaseConfigured } from './supabase/server';
import { computeMemberPoolLimit, resolveManagedTeamScope } from './team-scope';
import type {
  Contract,
  Customer,
  CustomerFollowup,
  CustomerPool,
  Opportunity,
  SalesTeam,
  SalesTeamWithStats,
  TeamMemberQuotaStat,
  UserProfile,
} from './types';

function computeTeamStats(
  teams: SalesTeam[],
  users: UserProfile[],
  pools: CustomerPool[],
  customers: Customer[],
  opportunities: Opportunity[],
  contracts: Contract[],
  followups: CustomerFollowup[],
): SalesTeamWithStats[] {
  const defaultPool = pools.find((p) => p.code === 'default_pool') ?? pools[0];
  const activeCusts = customers.filter((c) => !c.deleted_at);
  const validContracts = contracts.filter((c) => c.status !== 'draft' && c.status !== 'terminated');
  const poolMap = new Map(pools.map((p) => [p.id, p]));
  const userMap = new Map(users.map((u) => [u.id, u]));

  return teams.map((team) => {
    const teamMembers = users.filter((u) => u.team_id === team.id || u.id === team.manager_id);
    const uniqueMembers = Array.from(new Map(teamMembers.map((m) => [m.id, m])).values());

    const memberStats: TeamMemberQuotaStat[] = uniqueMembers
      .map((m) => {
        const owned = activeCusts.filter((c) => c.owner_id === m.id);
        const claimed = owned.filter((c) => c.pool_status === 'claimed');
        const protectedList = owned.filter((c) => c.pool_status === 'protected');
        const warningCount = claimed.filter((c) => {
          const p = poolMap.get(c.pool_id);
          if (!p) return false;
          const info = computeReclaimInfo(c, p);
          return info.is_warning || info.is_overdue;
        }).length;
        const maxHold =
          m.id === team.manager_id
            ? team.manager_personal_hold_limit
            : computeMemberPoolLimit(m, defaultPool, teams);
        const oppAmount = opportunities
          .filter((o) => o.owner_id === m.id && o.stage !== 'lost')
          .reduce((s, o) => s + Number(o.amount), 0);
        const conAmount = validContracts
          .filter((c) => c.owner_id === m.id)
          .reduce((s, c) => s + Number(c.total_amount), 0);
        const paidAmount = validContracts
          .filter((c) => c.owner_id === m.id)
          .reduce((s, c) => s + Number(c.paid_amount), 0);
        const fwCount = followups.filter((f) => f.author_id === m.id).length;

        return {
          user_id: m.id,
          full_name: m.full_name,
          role: m.role,
          department: m.department,
          is_active: m.is_active,
          hold_count: claimed.length,
          max_hold_count: maxHold,
          remaining_hold: maxHold > 0 ? Math.max(maxHold - claimed.length, 0) : 999999,
          protected_count: protectedList.length,
          warning_count: warningCount,
          opportunity_amount: oppAmount,
          contract_amount: conAmount,
          paid_amount: paidAmount,
          followup_count: fwCount,
        };
      })
      .sort((a, b) => {
        if (a.user_id === team.manager_id) return -1;
        if (b.user_id === team.manager_id) return 1;
        return b.contract_amount - a.contract_amount || b.hold_count - a.hold_count;
      });

    const mgrStat = team.manager_id ? memberStats.find((m) => m.user_id === team.manager_id) : undefined;
    const subStats = memberStats.filter((m) => m.user_id !== team.manager_id && m.is_active);
    const managerHold = mgrStat?.hold_count ?? 0;
    const managerMax = team.manager_personal_hold_limit;
    const membersHold = subStats.reduce((s, m) => s + m.hold_count, 0);
    const membersMax = subStats.reduce((s, m) => s + m.max_hold_count, 0);
    const totalHold = managerHold + membersHold;
    const totalMax = (team.manager_id ? managerMax : 0) + membersMax;
    const contractAmount = memberStats.reduce((s, m) => s + m.contract_amount, 0);
    const paidAmount = memberStats.reduce((s, m) => s + m.paid_amount, 0);
    const oppAmount = memberStats.reduce((s, m) => s + m.opportunity_amount, 0);
    const monthlyTarget = Number(team.monthly_target || 0);
    const teamPool = pools.find((p) => p.team_id === team.id);
    const poolAvailableCount = teamPool
      ? activeCusts.filter((c) => c.pool_id === teamPool.id && c.pool_status === 'in_pool').length
      : 0;

    return {
      ...team,
      monthly_target: monthlyTarget,
      manager_name: team.manager_id ? (userMap.get(team.manager_id)?.full_name ?? null) : null,
      member_count: memberStats.length,
      subordinate_count: subStats.length,
      manager_hold_count: managerHold,
      manager_max_hold: managerMax,
      members_hold_count: membersHold,
      members_max_hold: membersMax,
      team_total_hold_count: totalHold,
      team_total_max_hold: totalMax,
      protected_count: memberStats.reduce((s, m) => s + m.protected_count, 0),
      warning_count: memberStats.reduce((s, m) => s + m.warning_count, 0),
      opportunity_amount: oppAmount,
      contract_amount: contractAmount,
      paid_amount: paidAmount,
      completion_rate: monthlyTarget > 0 ? Math.round((contractAmount / monthlyTarget) * 100) : 0,
      pool_id: teamPool?.id ?? null,
      pool_name: teamPool?.name ?? null,
      pool_available_count: poolAvailableCount,
      members: memberStats,
    };
  });
}

export async function listSalesTeams(user: UserProfile): Promise<SalesTeamWithStats[]> {
  if (!['boss', 'admin', 'sales_manager', 'finance'].includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '当前角色无权查看销售团队列表');
  }

  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const [teamRes, userRes, poolRes, custRes, oppRes, conRes, fwRes] = await Promise.all([
      supabase.from('sales_teams').select('*').order('created_at', { ascending: true }),
      supabase
        .from('user_profiles')
        .select('id, full_name, phone, role, department, team_id, is_active, created_at, updated_at')
        .order('created_at', { ascending: true }),
      supabase.from('customer_pools').select('*'),
      supabase.from('customers').select('*').is('deleted_at', null),
      supabase.from('opportunities').select('*'),
      supabase.from('contracts').select('*'),
      supabase.from('customer_followups').select('id, author_id, customer_id'),
    ]);

    const teams = ((teamRes.data ?? []) as SalesTeam[]).map((t) => ({
      ...t,
      monthly_target: Number(t.monthly_target),
    }));
    const users = (userRes.data ?? []) as UserProfile[];
    const allStats = computeTeamStats(
      teams,
      users,
      (poolRes.data ?? []) as CustomerPool[],
      (custRes.data ?? []) as Customer[],
      (oppRes.data ?? []) as Opportunity[],
      (conRes.data ?? []) as Contract[],
      (fwRes.data ?? []) as CustomerFollowup[],
    );

    if (user.role === 'sales_manager') {
      const scope = resolveManagedTeamScope(user, teams, users);
      return allStats.filter((t) => scope.managedTeamIds.has(t.id));
    }
    return allStats;
  }

  return withLocalDb((db) => {
    const allStats = computeTeamStats(
      db.sales_teams,
      db.user_profiles,
      db.customer_pools,
      db.customers,
      db.opportunities,
      db.contracts,
      db.customer_followups,
    );
    if (user.role === 'sales_manager') {
      const scope = resolveManagedTeamScope(user, db.sales_teams, db.user_profiles);
      return allStats.filter((t) => scope.managedTeamIds.has(t.id));
    }
    return allStats;
  });
}

export async function ensureTeamPoolForSupabase(
  supabase: ReturnType<typeof createSupabaseDataClient>,
  team: Pick<SalesTeam, 'id' | 'name' | 'manager_personal_hold_limit' | 'is_active'>,
): Promise<CustomerPool | null> {
  const { data: existing, error: selErr } = await supabase
    .from('customer_pools')
    .select('*')
    .eq('team_id', team.id)
    .maybeSingle();
  if (selErr) {
    throw new HttpError(500, 'TEAM_POOL_QUERY_FAILED', `查询团队专属客户池失败：${selErr.message}`);
  }
  if (existing) {
    const pool = existing as CustomerPool;
    if (team.is_active && !pool.is_active) {
      const { data: reactivated, error: actErr } = await supabase
        .from('customer_pools')
        .update({ is_active: true })
        .eq('id', pool.id)
        .select('*')
        .single();
      if (actErr) {
        throw new HttpError(500, 'TEAM_POOL_ACTIVATE_FAILED', `启用团队专属客户池失败：${actErr.message}`);
      }
      return reactivated as CustomerPool;
    }
    return pool;
  }
  if (!team.is_active) return null;

  const basePayload = {
    name: `${team.name}专属客户池`,
    description: `${team.name}独立客户池，仅本团队成员与老板/管理员可见，主管可上传导入至本池。`,
    team_id: team.id,
    is_active: true,
    max_hold_count: 50,
    manager_max_hold_count: team.manager_personal_hold_limit ?? 80,
    daily_claim_limit: 20,
    first_follow_days: 3,
    inactive_reclaim_days: 14,
    warn_before_days: 3,
    cooldown_days: 7,
    mask_phone_in_pool: true,
    allowed_roles: ['boss', 'admin', 'sales_manager', 'sales'],
  };

  const primaryCode = `team_pool_${team.id.slice(0, 8)}`;
  const { data: created, error: insErr } = await supabase
    .from('customer_pools')
    .insert({ ...basePayload, code: primaryCode })
    .select('*')
    .single();
  if (!insErr && created) {
    return created as CustomerPool;
  }
  if (insErr?.code === '23505') {
    const { data: afterRace } = await supabase
      .from('customer_pools')
      .select('*')
      .eq('team_id', team.id)
      .maybeSingle();
    if (afterRace) return afterRace as CustomerPool;

    const fallbackCode = `team_pool_${team.id.replace(/-/g, '').slice(0, 16)}`;
    const { data: retryData, error: retryErr } = await supabase
      .from('customer_pools')
      .insert({ ...basePayload, code: fallbackCode })
      .select('*')
      .single();
    if (!retryErr && retryData) {
      return retryData as CustomerPool;
    }
    throw new HttpError(500, 'TEAM_POOL_CREATE_FAILED', `自动创建团队专属客户池失败：${retryErr?.message || insErr.message}`);
  }
  throw new HttpError(500, 'TEAM_POOL_CREATE_FAILED', `自动创建团队专属客户池失败：${insErr?.message || '未知错误'}`);
}

export async function ensureAllActiveTeamPools(): Promise<void> {
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const [teamsRes, poolsRes] = await Promise.all([
      supabase.from('sales_teams').select('id, name, manager_personal_hold_limit, is_active').eq('is_active', true),
      supabase.from('customer_pools').select('id, team_id, is_active'),
    ]);
    if (teamsRes.error || poolsRes.error) return;
    const teams = (teamsRes.data ?? []) as Array<Pick<SalesTeam, 'id' | 'name' | 'manager_personal_hold_limit' | 'is_active'>>;
    const poolByTeam = new Map(
      ((poolsRes.data ?? []) as Array<{ id: string; team_id: string | null; is_active: boolean }>)
        .filter((p): p is { id: string; team_id: string; is_active: boolean } => Boolean(p.team_id))
        .map((p) => [p.team_id, p]),
    );
    for (const team of teams) {
      const existing = poolByTeam.get(team.id);
      if (!existing || !existing.is_active) {
        await ensureTeamPoolForSupabase(supabase, team);
      }
    }
    return;
  }

  await withLocalDb((db) => {
    const now = new Date().toISOString();
    let changed = false;
    for (const team of db.sales_teams) {
      if (!team.is_active) continue;
      const existing = db.customer_pools.find((p) => p.team_id === team.id);
      if (existing) {
        if (!existing.is_active) {
          existing.is_active = true;
          existing.updated_at = now;
          changed = true;
        }
        continue;
      }
      const primaryCode = `team_pool_${team.id.slice(0, 8)}`;
      const code = db.customer_pools.some((p) => p.code === primaryCode)
        ? `team_pool_${team.id.replace(/-/g, '').slice(0, 16)}`
        : primaryCode;
      db.customer_pools.push({
        id: crypto.randomUUID(),
        code,
        name: `${team.name}专属客户池`,
        description: `${team.name}独立客户池，仅本团队成员与老板/管理员可见，主管可上传导入至本池。`,
        team_id: team.id,
        is_active: true,
        max_hold_count: 50,
        manager_max_hold_count: team.manager_personal_hold_limit ?? 80,
        daily_claim_limit: 20,
        first_follow_days: 3,
        inactive_reclaim_days: 14,
        warn_before_days: 3,
        cooldown_days: 7,
        mask_phone_in_pool: true,
        allowed_roles: ['boss', 'admin', 'sales_manager', 'sales'],
        created_at: now,
        updated_at: now,
      });
      changed = true;
    }
    return changed;
  }, true);
}

export async function createSalesTeam(
  user: UserProfile,
  input: {
    name: string;
    description?: string | null;
    manager_id?: string | null;
    manager_personal_hold_limit?: number;
    monthly_target?: number;
    member_ids?: string[];
  },
): Promise<SalesTeam & { pool_id?: string | null; pool_name?: string | null }> {
  if (!['boss', 'admin'].includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '仅老板或系统管理员可创建销售团队');
  }
  const cleanName = input.name.trim();
  if (!cleanName) throw new HttpError(400, 'VALIDATION_ERROR', '团队名称不能为空');
  const mgrLimit = input.manager_personal_hold_limit ?? 80;
  const target = input.monthly_target ?? 100000;
  const memberIds = Array.from(new Set([...(input.member_ids ?? []), ...(input.manager_id ? [input.manager_id] : [])]));

  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { data, error } = await supabase
      .from('sales_teams')
      .insert({
        name: cleanName,
        description: input.description?.trim() || null,
        manager_id: input.manager_id || null,
        manager_personal_hold_limit: mgrLimit,
        monthly_target: target,
        is_active: true,
      })
      .select('*')
      .single();
    if (error) {
      throw new HttpError(409, 'TEAM_EXISTS', error.message.includes('unique') ? `团队「${cleanName}」已存在` : error.message);
    }
    const created = { ...(data as SalesTeam), monthly_target: Number((data as SalesTeam).monthly_target) };
    if (memberIds.length > 0) {
      await supabase
        .from('user_profiles')
        .update({ team_id: created.id, department: cleanName })
        .in('id', memberIds);
    }
    // 自动创建团队专属客户池（强校验错误，绝不静默失败）
    const createdPool = await ensureTeamPoolForSupabase(supabase, created);
    return {
      ...created,
      pool_id: createdPool?.id ?? null,
      pool_name: createdPool?.name ?? null,
    };
  }

  return withLocalDb((db) => {
    if (db.sales_teams.some((t) => t.name === cleanName)) {
      throw new HttpError(409, 'TEAM_EXISTS', `团队「${cleanName}」已存在`);
    }
    const now = new Date().toISOString();
    const created: SalesTeam = {
      id: crypto.randomUUID(),
      name: cleanName,
      description: input.description?.trim() || null,
      manager_id: input.manager_id || null,
      manager_personal_hold_limit: mgrLimit,
      monthly_target: target,
      is_active: true,
      created_at: now,
      updated_at: now,
    };
    db.sales_teams.push(created);
    const createdPool: CustomerPool = {
      id: crypto.randomUUID(),
      code: db.customer_pools.some((p) => p.code === `team_pool_${created.id.slice(0, 8)}`)
        ? `team_pool_${created.id.replace(/-/g, '').slice(0, 16)}`
        : `team_pool_${created.id.slice(0, 8)}`,
      name: `${cleanName}专属客户池`,
      description: `${cleanName}独立客户池，仅本团队成员与老板/管理员可见，主管可上传导入至本池。`,
      team_id: created.id,
      is_active: true,
      max_hold_count: 50,
      manager_max_hold_count: mgrLimit,
      daily_claim_limit: 20,
      first_follow_days: 3,
      inactive_reclaim_days: 14,
      warn_before_days: 3,
      cooldown_days: 7,
      mask_phone_in_pool: true,
      allowed_roles: ['boss', 'admin', 'sales_manager', 'sales'],
      created_at: now,
      updated_at: now,
    };
    db.customer_pools.push(createdPool);
    for (const u of db.user_profiles) {
      if (memberIds.includes(u.id)) {
        u.team_id = created.id;
        u.department = cleanName;
        u.updated_at = now;
      }
    }
    return {
      ...created,
      pool_id: createdPool.id,
      pool_name: createdPool.name,
    };
  }, true);
}

export async function updateSalesTeam(
  user: UserProfile,
  teamId: string,
  patch: {
    name?: string;
    description?: string | null;
    manager_id?: string | null;
    manager_personal_hold_limit?: number;
    monthly_target?: number;
    is_active?: boolean;
    member_ids?: string[];
  },
): Promise<SalesTeam> {
  if (!['boss', 'admin'].includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '仅老板或系统管理员可编辑销售团队');
  }

  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { data: curr } = await supabase.from('sales_teams').select('*').eq('id', teamId).maybeSingle();
    if (!curr) throw new HttpError(404, 'NOT_FOUND', '销售团队不存在');

    const updateBody: Record<string, unknown> = {};
    if (patch.name !== undefined) updateBody.name = patch.name.trim();
    if (patch.description !== undefined) updateBody.description = patch.description?.trim() || null;
    if (patch.manager_id !== undefined) updateBody.manager_id = patch.manager_id || null;
    if (patch.manager_personal_hold_limit !== undefined) updateBody.manager_personal_hold_limit = patch.manager_personal_hold_limit;
    if (patch.monthly_target !== undefined) updateBody.monthly_target = patch.monthly_target;
    if (patch.is_active !== undefined) updateBody.is_active = patch.is_active;

    const { data, error } = await supabase
      .from('sales_teams')
      .update(updateBody)
      .eq('id', teamId)
      .select('*')
      .single();
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    const updated = { ...(data as SalesTeam), monthly_target: Number((data as SalesTeam).monthly_target) };

    if (patch.member_ids !== undefined) {
      const desired = Array.from(
        new Set([...patch.member_ids, ...(updated.manager_id ? [updated.manager_id] : [])]),
      );
      const { data: currentMembers } = await supabase
        .from('user_profiles')
        .select('id')
        .eq('team_id', teamId);
      const toRemove = ((currentMembers ?? []) as Array<{ id: string }>)
        .map((m) => m.id)
        .filter((id) => !desired.includes(id));
      if (toRemove.length > 0) {
        await supabase.from('user_profiles').update({ team_id: null }).in('id', toRemove);
      }
      if (desired.length > 0) {
        await supabase
          .from('user_profiles')
          .update({ team_id: teamId, department: updated.name })
          .in('id', desired);
      }
    } else if (patch.manager_id) {
      await supabase
        .from('user_profiles')
        .update({ team_id: teamId, department: updated.name })
        .eq('id', patch.manager_id);
    } else if (patch.name && patch.name.trim() !== curr.name) {
      await supabase.from('user_profiles').update({ department: updated.name }).eq('team_id', teamId);
    }
    // 同步专属客户池名称与主管额度上限（缺失时自动补建或重新激活）
    const { data: teamPool } = await supabase
      .from('customer_pools')
      .select('id, name, is_active')
      .eq('team_id', teamId)
      .maybeSingle();
    if (teamPool) {
      const poolPatch: Record<string, unknown> = {};
      if (patch.name && patch.name.trim() !== curr.name && teamPool.name === `${curr.name}专属客户池`) {
        poolPatch.name = `${updated.name}专属客户池`;
      }
      if (patch.manager_personal_hold_limit !== undefined) {
        poolPatch.manager_max_hold_count = patch.manager_personal_hold_limit;
      }
      if (updated.is_active && !teamPool.is_active) {
        poolPatch.is_active = true;
      }
      if (Object.keys(poolPatch).length > 0) {
        await supabase.from('customer_pools').update(poolPatch).eq('id', teamPool.id);
      }
    } else if (updated.is_active) {
      await ensureTeamPoolForSupabase(supabase, updated);
    }
    return updated;
  }

  return withLocalDb((db) => {
    const team = db.sales_teams.find((t) => t.id === teamId);
    if (!team) throw new HttpError(404, 'NOT_FOUND', '销售团队不存在');
    const oldName = team.name;
    const now = new Date().toISOString();

    if (patch.name !== undefined) {
      const cleanName = patch.name.trim();
      if (db.sales_teams.some((t) => t.id !== teamId && t.name === cleanName)) {
        throw new HttpError(409, 'TEAM_EXISTS', `团队「${cleanName}」已存在`);
      }
      team.name = cleanName;
    }
    if (patch.description !== undefined) team.description = patch.description?.trim() || null;
    if (patch.manager_id !== undefined) team.manager_id = patch.manager_id || null;
    if (patch.manager_personal_hold_limit !== undefined) {
      team.manager_personal_hold_limit = patch.manager_personal_hold_limit;
    }
    if (patch.monthly_target !== undefined) team.monthly_target = patch.monthly_target;
    if (patch.is_active !== undefined) team.is_active = patch.is_active;
    team.updated_at = now;

    if (patch.member_ids !== undefined) {
      const desired = new Set([...patch.member_ids, ...(team.manager_id ? [team.manager_id] : [])]);
      for (const u of db.user_profiles) {
        if (desired.has(u.id)) {
          u.team_id = team.id;
          u.department = team.name;
          u.updated_at = now;
        } else if (u.team_id === team.id) {
          u.team_id = null;
          u.updated_at = now;
        }
      }
    } else if (patch.manager_id) {
      const mgr = db.user_profiles.find((u) => u.id === patch.manager_id);
      if (mgr) {
        mgr.team_id = team.id;
        mgr.department = team.name;
        mgr.updated_at = now;
      }
    } else if (team.name !== oldName) {
      for (const u of db.user_profiles) {
        if (u.team_id === team.id) {
          u.department = team.name;
          u.updated_at = now;
        }
      }
    }
    const teamPool = db.customer_pools.find((p) => p.team_id === team.id);
    if (teamPool) {
      if (team.name !== oldName && teamPool.name === `${oldName}专属客户池`) {
        teamPool.name = `${team.name}专属客户池`;
        teamPool.updated_at = now;
      }
      if (patch.manager_personal_hold_limit !== undefined) {
        teamPool.manager_max_hold_count = patch.manager_personal_hold_limit;
        teamPool.updated_at = now;
      }
      if (team.is_active && !teamPool.is_active) {
        teamPool.is_active = true;
        teamPool.updated_at = now;
      }
    } else if (team.is_active) {
      const primaryCode = `team_pool_${team.id.slice(0, 8)}`;
      const code = db.customer_pools.some((p) => p.code === primaryCode)
        ? `team_pool_${team.id.replace(/-/g, '').slice(0, 16)}`
        : primaryCode;
      db.customer_pools.push({
        id: crypto.randomUUID(),
        code,
        name: `${team.name}专属客户池`,
        description: `${team.name}独立客户池，仅本团队成员与老板/管理员可见，主管可上传导入至本池。`,
        team_id: team.id,
        is_active: true,
        max_hold_count: 50,
        manager_max_hold_count: team.manager_personal_hold_limit ?? 80,
        daily_claim_limit: 20,
        first_follow_days: 3,
        inactive_reclaim_days: 14,
        warn_before_days: 3,
        cooldown_days: 7,
        mask_phone_in_pool: true,
        allowed_roles: ['boss', 'admin', 'sales_manager', 'sales'],
        created_at: now,
        updated_at: now,
      });
    }
    return team;
  }, true);
}

export async function deleteSalesTeam(user: UserProfile, teamId: string): Promise<void> {
  if (!['boss', 'admin'].includes(user.role)) {
    throw new HttpError(403, 'FORBIDDEN', '仅老板或系统管理员可删除销售团队');
  }
  if (isSupabaseConfigured()) {
    const supabase = createSupabaseDataClient();
    const { data: curr } = await supabase.from('sales_teams').select('id, name').eq('id', teamId).maybeSingle();
    if (!curr) throw new HttpError(404, 'NOT_FOUND', '销售团队不存在');
    const { data: teamPool } = await supabase
      .from('customer_pools')
      .select('id, name')
      .eq('team_id', teamId)
      .maybeSingle();
    await supabase.from('user_profiles').update({ team_id: null }).eq('team_id', teamId);
    if (teamPool) {
      const { count } = await supabase
        .from('customers')
        .select('id', { count: 'exact', head: true })
        .eq('pool_id', teamPool.id)
        .is('deleted_at', null);
      if (!count || count === 0) {
        await supabase.from('customer_pools').delete().eq('id', teamPool.id);
      } else {
        await supabase
          .from('customer_pools')
          .update({
            is_active: false,
            team_id: null,
            name: teamPool.name.startsWith('[已撤销团队]') ? teamPool.name : `[已撤销团队] ${teamPool.name}`,
          })
          .eq('id', teamPool.id);
      }
    }
    const { error } = await supabase.from('sales_teams').delete().eq('id', teamId);
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    return;
  }
  await withLocalDb((db) => {
    const idx = db.sales_teams.findIndex((t) => t.id === teamId);
    if (idx === -1) throw new HttpError(404, 'NOT_FOUND', '销售团队不存在');
    for (const u of db.user_profiles) {
      if (u.team_id === teamId) u.team_id = null;
    }
    const poolIdx = db.customer_pools.findIndex((p) => p.team_id === teamId);
    if (poolIdx !== -1) {
      const tp = db.customer_pools[poolIdx];
      const hasCust = db.customers.some((c) => !c.deleted_at && c.pool_id === tp.id);
      if (!hasCust) {
        db.customer_pools.splice(poolIdx, 1);
      } else {
        tp.is_active = false;
        tp.team_id = null;
        if (!tp.name.startsWith('[已撤销团队]')) tp.name = `[已撤销团队] ${tp.name}`;
        tp.updated_at = new Date().toISOString();
      }
    }
    db.sales_teams.splice(idx, 1);
  }, true);
}
