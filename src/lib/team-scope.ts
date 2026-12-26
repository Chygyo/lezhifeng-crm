import type { CustomerPool, SalesTeam, UserProfile } from './types';

export interface ManagedTeamScope {
  isCompanyWide: boolean;
  managedTeams: SalesTeam[];
  managedTeamIds: Set<string>;
  teamNames: string[];
  /** 可见/可管理的全部用户 ID（含主管本人） */
  memberIds: Set<string>;
  /** 下属成员 ID（不含主管本人） */
  subordinateIds: string[];
}

export function resolveManagedTeamScope(
  actor: Pick<UserProfile, 'id' | 'role' | 'team_id'>,
  teams: SalesTeam[],
  users: Array<Pick<UserProfile, 'id' | 'role' | 'team_id' | 'is_active'>>,
): ManagedTeamScope {
  if (actor.role === 'boss' || actor.role === 'admin') {
    const activeTeams = teams.filter((t) => t.is_active);
    const allIds = new Set(users.map((u) => u.id));
    allIds.add(actor.id);
    return {
      isCompanyWide: true,
      managedTeams: activeTeams,
      managedTeamIds: new Set(activeTeams.map((t) => t.id)),
      teamNames: activeTeams.map((t) => t.name),
      memberIds: allIds,
      subordinateIds: users.filter((u) => u.id !== actor.id && u.is_active).map((u) => u.id),
    };
  }

  if (actor.role === 'sales_manager') {
    let managedTeams = teams.filter((t) => t.is_active && t.manager_id === actor.id);
    if (managedTeams.length === 0 && actor.team_id) {
      managedTeams = teams.filter((t) => t.is_active && t.id === actor.team_id);
    }
    const managedTeamIds = new Set(managedTeams.map((t) => t.id));
    const memberIds = new Set<string>([actor.id]);
    for (const u of users) {
      if (u.team_id && managedTeamIds.has(u.team_id)) {
        memberIds.add(u.id);
      }
    }
    const subordinateIds = users
      .filter((u) => u.id !== actor.id && memberIds.has(u.id))
      .map((u) => u.id);

    return {
      isCompanyWide: false,
      managedTeams,
      managedTeamIds,
      teamNames: managedTeams.map((t) => t.name),
      memberIds,
      subordinateIds,
    };
  }

  return {
    isCompanyWide: false,
    managedTeams: [],
    managedTeamIds: new Set(),
    teamNames: [],
    memberIds: new Set([actor.id]),
    subordinateIds: [],
  };
}

/**
 * 计算指定角色在特定分池下的独立客户库持有上限：
 * - 普通销售：pool.max_hold_count（总池默认 50 / 专项池 30）
 * - 销售主管：总池优先取所管团队 manager_personal_hold_limit（默认 80），专项池取 pool.manager_max_hold_count（默认 50）
 * - 老板/管理员：pool.manager_max_hold_count（默认 80 / 50）
 */
export function getEffectivePersonalHoldLimit(
  user: Pick<UserProfile, 'id' | 'role' | 'team_id'>,
  pool: Pick<CustomerPool, 'code' | 'max_hold_count' | 'manager_max_hold_count' | 'team_id'>,
  teams: SalesTeam[],
): number {
  const mgrPoolDefault =
    typeof pool.manager_max_hold_count === 'number' ? pool.manager_max_hold_count : Math.max(pool.max_hold_count, 80);

  if (user.role === 'sales_manager') {
    if (pool.code === 'default_pool' || pool.team_id) {
      const managed = teams.filter(
        (t) => t.is_active && (t.manager_id === user.id || (pool.team_id && t.id === pool.team_id)),
      );
      if (managed.length > 0) {
        return Math.max(...managed.map((t) => t.manager_personal_hold_limit));
      }
      if (user.team_id) {
        const own = teams.find((t) => t.is_active && t.id === user.team_id);
        if (own) return own.manager_personal_hold_limit;
      }
      return mgrPoolDefault;
    }
    return mgrPoolDefault;
  }

  if (user.role === 'boss' || user.role === 'admin') {
    return mgrPoolDefault;
  }

  return pool.max_hold_count;
}

export function canAccessOwner(
  actor: Pick<UserProfile, 'id' | 'role'>,
  ownerId: string | null | undefined,
  scope: ManagedTeamScope,
): boolean {
  if (scope.isCompanyWide) return true;
  if (!ownerId) return actor.role === 'sales_manager' || actor.role === 'cs';
  return scope.memberIds.has(ownerId);
}

export function computeMemberPoolLimit(
  member: Pick<UserProfile, 'id' | 'role' | 'team_id'>,
  defaultPool: Pick<CustomerPool, 'code' | 'max_hold_count' | 'manager_max_hold_count' | 'team_id'> | undefined,
  teams: SalesTeam[],
): number {
  const base = defaultPool ?? { code: 'default_pool', max_hold_count: 50, manager_max_hold_count: 80, team_id: null };
  return getEffectivePersonalHoldLimit(member, base, teams);
}

/**
 * 判断用户是否可查看指定客户池：
 * - boss / admin：全部客户池（公司池 + 所有团队专属池）
 * - finance：不可查看
 * - cs：仅公司公共池（非团队专属池）
 * - sales_manager：公司公共池 + 本人所管团队专属池
 * - sales：授权的公司公共池 + 本人所属团队专属池
 */
export function canViewPool(
  user: Pick<UserProfile, 'id' | 'role' | 'team_id'>,
  pool: Pick<CustomerPool, 'is_active' | 'team_id' | 'allowed_roles'>,
  teams: SalesTeam[],
): boolean {
  if (user.role === 'boss' || user.role === 'admin') return true;
  if (user.role === 'finance') return false;
  if (!pool.is_active) return false;

  if (user.role === 'cs') {
    return !pool.team_id;
  }

  if (user.role === 'sales_manager') {
    if (!pool.team_id) return true;
    const scope = resolveManagedTeamScope(user, teams, []);
    return scope.managedTeamIds.has(pool.team_id);
  }

  if (user.role === 'sales') {
    if (!pool.allowed_roles.includes('sales')) return false;
    if (!pool.team_id) return true;
    return Boolean(user.team_id && pool.team_id === user.team_id);
  }

  return false;
}

/**
 * 判断用户是否可向指定客户池上传/导表/手工录入客户（严格禁止销售主管上传到公司公共池）：
 * - boss / admin：所有启用中的客户池（含公司池与全部团队池）
 * - sales_manager：仅限本人所管团队的专属客户池（team_id 非空且属于所管团队）
 * - sales：若所属团队存在启用专属池，仅限本团队池；否则允许授权公司池
 * - cs：仅公司公共池
 * - finance：禁止
 */
export function canUploadToPool(
  user: Pick<UserProfile, 'id' | 'role' | 'team_id'>,
  pool: Pick<CustomerPool, 'is_active' | 'team_id' | 'allowed_roles'>,
  teams: SalesTeam[],
  allPools?: Array<Pick<CustomerPool, 'is_active' | 'team_id'>>,
): boolean {
  if (!pool.is_active) return false;
  if (user.role === 'boss' || user.role === 'admin') return true;
  if (user.role === 'finance') return false;

  if (user.role === 'sales_manager') {
    if (!pool.team_id) return false;
    const scope = resolveManagedTeamScope(user, teams, []);
    return scope.managedTeamIds.has(pool.team_id);
  }

  if (user.role === 'sales') {
    if (!pool.allowed_roles.includes('sales')) return false;
    if (user.team_id) {
      const hasOwnTeamPool = allPools
        ? allPools.some((p) => p.is_active && p.team_id === user.team_id)
        : Boolean(pool.team_id === user.team_id);
      if (hasOwnTeamPool) {
        return pool.team_id === user.team_id;
      }
    }
    return !pool.team_id;
  }

  if (user.role === 'cs') {
    return !pool.team_id;
  }

  return false;
}

export function canClaimFromPool(
  user: Pick<UserProfile, 'id' | 'role' | 'team_id'>,
  pool: Pick<CustomerPool, 'is_active' | 'team_id' | 'allowed_roles'>,
  teams: SalesTeam[],
): boolean {
  if (!['boss', 'admin', 'sales_manager', 'sales'].includes(user.role)) return false;
  if (!pool.is_active || !pool.allowed_roles.includes(user.role)) return false;
  return canViewPool(user, pool, teams);
}

/**
 * 判断用户是否可管理指定客户池（配置规则、删除分池、删除池内公海客户）：
 * - boss / admin：全部客户池（公司池 + 所有团队专属池）
 * - sales_manager：仅限本人所管团队的专属客户池（team_id 非空且属于所管团队）
 * - 其他角色：禁止
 */
export function canManagePool(
  user: Pick<UserProfile, 'id' | 'role' | 'team_id'>,
  pool: Pick<CustomerPool, 'team_id'>,
  teams: SalesTeam[],
): boolean {
  if (user.role === 'boss' || user.role === 'admin') return true;
  if (user.role === 'sales_manager') {
    if (!pool.team_id) return false;
    const scope = resolveManagedTeamScope(user, teams, []);
    return scope.managedTeamIds.has(pool.team_id);
  }
  return false;
}
