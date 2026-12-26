'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import {
  Settings2,
  ArrowLeftRight,
  ScrollText,
  Play,
  ShieldCheck,
  ShieldAlert,
  Save,
  Plus,
  Lock,
  Unlock,
  Users,
  KeyRound,
  Copy,
  RefreshCw,
  X,
  UserPlus,
  Trash2,
} from 'lucide-react';
import { useAuth } from '@/components/AppShell';
import { OutboundAdminPanel } from '@/components/admin/OutboundAdminPanel';
import { formatDateTime } from '@/lib/mask';
import {
  ACTION_LABELS,
  POOL_STATUS_LABELS,
  ROLE_LABELS,
  type AppRole,
  type CustomerPool,
  type CustomerPoolLog,
  type LoginVerificationCodeRecord,
  type PoolAction,
  type SalesTeamWithStats,
  type UserProfile,
} from '@/lib/types';

interface DispatchCustomerRow {
  id: string;
  company_name: string;
  pool_id: string;
  pool_name: string;
  pool_status: string;
  owner_id: string | null;
  owner_name: string | null;
  tier: string | null;
  stage: string;
}

function AdminPoolPageInner() {
  const searchParams = useSearchParams();
  const { user, refreshKey } = useAuth();
  const initialTab = searchParams.get('tab');
  const [tab, setTab] = useState<'rules' | 'dispatch' | 'logs' | 'team' | 'outbound'>(
    initialTab === 'dispatch' || initialTab === 'logs' || initialTab === 'team' || initialTab === 'outbound'
      ? initialTab
      : 'rules',
  );

  useEffect(() => {
    const t = searchParams.get('tab');
    if (t === 'rules' || t === 'dispatch' || t === 'logs' || t === 'team') {
      setTab(t);
    }
  }, [searchParams]);
  const [teamUsers, setTeamUsers] = useState<Array<UserProfile & { hold_count: number; protected_count: number; followup_count: number; max_hold_count?: number }>>([]);
  const [salesTeams, setSalesTeams] = useState<SalesTeamWithStats[]>([]);
  const [teamFormOpen, setTeamFormOpen] = useState(false);
  const [editingTeamId, setEditingTeamId] = useState<string | null>(null);
  const [teamForm, setTeamForm] = useState({
    name: '',
    description: '',
    manager_id: '',
    manager_personal_hold_limit: 80,
    monthly_target: 100000,
    member_ids: [] as string[],
  });
  const [authCodes, setAuthCodes] = useState<LoginVerificationCodeRecord[]>([]);
  const [verifyChannel, setVerifyChannel] = useState<string>('admin_panel');
  const [creatingUser, setCreatingUser] = useState(false);
  const [newUserForm, setNewUserForm] = useState<{
    full_name: string;
    phone: string;
    department: string;
    team_id: string;
    role: AppRole;
    password: string;
  }>({ full_name: '', phone: '', department: '', team_id: '', role: 'sales', password: '' });
  const [resetTarget, setResetTarget] = useState<{ id: string; full_name: string } | null>(null);
  const [resetPwd, setResetPwd] = useState('');
  const [resetting, setResetting] = useState(false);
  const [pools, setPools] = useState<CustomerPool[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [customers, setCustomers] = useState<DispatchCustomerRow[]>([]);
  const [logs, setLogs] = useState<CustomerPoolLog[]>([]);
  const [filterOwner, setFilterOwner] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [targetOwnerId, setTargetOwnerId] = useState('');
  const [dispatchReason, setDispatchReason] = useState('');
  const [logAction, setLogAction] = useState<PoolAction | ''>('');
  const [toast, setToast] = useState<string | null>(null);
  const [creatingPool, setCreatingPool] = useState(false);
  const [deletingPool, setDeletingPool] = useState<CustomerPool | null>(null);
  const [deletePoolMode, setDeletePoolMode] = useState<'migrate' | 'delete_in_pool'>('migrate');
  const [deleteTargetPoolId, setDeleteTargetPoolId] = useState('');
  const [deletePoolReason, setDeletePoolReason] = useState('');
  const [deletingPoolBusy, setDeletingPoolBusy] = useState(false);
  const [newPool, setNewPool] = useState({
    code: '',
    name: '',
    description: '',
    team_id: '',
    max_hold_count: 40,
    manager_max_hold_count: 80,
    daily_claim_limit: 15,
    first_follow_days: 3,
    inactive_reclaim_days: 14,
    warn_before_days: 3,
    cooldown_days: 7,
    mask_phone_in_pool: true,
  });

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
  };

  const allowed = Boolean(user && ['boss', 'admin', 'sales_manager'].includes(user.role));

  const fetchDispatchData = useCallback(async () => {
    const sp = new URLSearchParams({ include_dispatch: 'true' });
    if (filterOwner) sp.set('owner_id', filterOwner);
    const res = await fetch(`/api/admin/pools?${sp.toString()}`, { cache: 'no-store' });
    if (res.ok) {
      const json = (await res.json()) as {
        pools: CustomerPool[];
        users: UserProfile[];
        customers: DispatchCustomerRow[];
      };
      setPools(json.pools);
      setUsers(json.users ?? []);
      setCustomers(json.customers ?? []);
      setSelectedIds([]);
    }
  }, [filterOwner]);

  const fetchLogs = useCallback(async () => {
    const sp = new URLSearchParams();
    if (logAction) sp.set('action', logAction);
    const res = await fetch(`/api/admin/logs?${sp.toString()}`, { cache: 'no-store' });
    if (res.ok) {
      const json = (await res.json()) as { logs: CustomerPoolLog[] };
      setLogs(json.logs);
    }
  }, [logAction]);

  const fetchTeam = useCallback(async () => {
    const [uRes, tRes] = await Promise.all([
      fetch('/api/admin/users', { cache: 'no-store' }),
      fetch('/api/admin/teams', { cache: 'no-store' }),
    ]);
    if (uRes.ok) {
      const json = (await uRes.json()) as { users: Array<UserProfile & { hold_count: number; protected_count: number; followup_count: number; max_hold_count?: number }> };
      setTeamUsers(json.users ?? []);
    }
    if (tRes.ok) {
      const json = (await tRes.json()) as { teams: SalesTeamWithStats[] };
      setSalesTeams(json.teams ?? []);
    }
  }, []);

  const fetchAuthCodes = useCallback(async () => {
    if (!user || !['boss', 'admin'].includes(user.role)) return;
    const res = await fetch('/api/admin/auth-codes', { cache: 'no-store' });
    if (res.ok) {
      const json = (await res.json()) as { channel: string; codes: LoginVerificationCodeRecord[] };
      setVerifyChannel(json.channel);
      setAuthCodes(json.codes ?? []);
    }
  }, [user?.role]);

  useEffect(() => {
    if (!allowed) return;
    fetchDispatchData();
    fetchLogs();
    fetchTeam();
    fetchAuthCodes();
  }, [allowed, fetchDispatchData, fetchLogs, fetchTeam, fetchAuthCodes, refreshKey]);

  if (!allowed) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-10 text-center space-y-3">
        <ShieldAlert className="w-10 h-10 text-amber-500 mx-auto" />
        <h1 className="text-base font-semibold text-slate-900">仅管理员或销售主管可进入调度与规则后台</h1>
        <p className="text-xs text-slate-500">
          请使用管理员或销售主管账号登录后访问。
        </p>
      </div>
    );
  }

  const isAdmin = Boolean(user && ['boss', 'admin'].includes(user.role));
  const isSalesManager = user?.role === 'sales_manager';
  const unpooledManagedTeams = salesTeams.filter((t) => !pools.some((p) => p.team_id === t.id));
  const canCreatePool = isAdmin || (isSalesManager && unpooledManagedTeams.length > 0);

  const updatePoolField = (id: string, field: keyof CustomerPool, value: unknown) => {
    setPools((prev) => prev.map((p) => (p.id === id ? { ...p, [field]: value } : p)));
  };

  const savePoolRule = async (pool: CustomerPool) => {
    const res = await fetch(`/api/admin/pools/${pool.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: pool.name,
        description: pool.description,
        is_active: pool.is_active,
        max_hold_count: Number(pool.max_hold_count),
        manager_max_hold_count: Number(pool.manager_max_hold_count ?? 80),
        daily_claim_limit: Number(pool.daily_claim_limit),
        first_follow_days: Number(pool.first_follow_days),
        inactive_reclaim_days: Number(pool.inactive_reclaim_days),
        warn_before_days: Number(pool.warn_before_days),
        cooldown_days: Number(pool.cooldown_days),
        mask_phone_in_pool: pool.mask_phone_in_pool,
        allowed_roles: pool.allowed_roles,
      }),
    });
    const json = (await res.json()) as { message?: string };
    showToast(res.ok ? `已保存「${pool.name}」规则` : json.message || '保存失败');
    if (res.ok) fetchDispatchData();
  };

  const handleCreatePool = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/admin/pools', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...newPool,
        team_id: newPool.team_id || null,
        allowed_roles: ['boss', 'admin', 'sales_manager', 'sales'],
      }),
    });
    const json = (await res.json()) as { message?: string };
    if (!res.ok) {
      showToast(json.message || '新建失败');
      return;
    }
    showToast(`已新建分池「${newPool.name}」`);
    setCreatingPool(false);
    setNewPool({ ...newPool, code: '', name: '', description: '' });
    fetchDispatchData();
  };

  const openDeletePoolModal = (pool: CustomerPool) => {
    const others = pools.filter((item) => item.id !== pool.id);
    const defaultTarget = others.find((item) => item.code === 'default_pool') ?? others[0];
    setDeletingPool(pool);
    setDeletePoolMode('migrate');
    setDeleteTargetPoolId(defaultTarget?.id || '');
    setDeletePoolReason('');
  };

  const handleConfirmDeletePool = async () => {
    if (!deletingPool) return;
    setDeletingPoolBusy(true);
    try {
      const res = await fetch(`/api/admin/pools/${deletingPool.id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: deletePoolMode,
          target_pool_id: deleteTargetPoolId || null,
          reason: deletePoolReason.trim() || undefined,
        }),
      });
      const json = (await res.json()) as {
        message?: string;
        migrated_count?: number;
        deleted_customer_count?: number;
        target_pool_name?: string;
      };
      if (!res.ok) {
        showToast(json.message || '删除客户池失败');
        return;
      }
      if (deletePoolMode === 'delete_in_pool') {
        showToast(
          `已删除分池「${deletingPool.name}」，并一并软删除 ${json.deleted_customer_count ?? 0} 家公海客户`,
        );
      } else {
        showToast(
          `已删除分池「${deletingPool.name}」，${json.migrated_count ?? 0} 家客户已迁移至「${json.target_pool_name || '目标分池'}」`,
        );
      }
      setDeletingPool(null);
      setDeletePoolReason('');
      fetchDispatchData();
      fetchLogs();
    } finally {
      setDeletingPoolBusy(false);
    }
  };

  const handleRunReclaim = async () => {
    const res = await fetch('/api/admin/run-reclaim', { method: 'POST' });
    const json = (await res.json()) as {
      reclaimed_no_first_follow?: number;
      reclaimed_inactive?: number;
      warned?: number;
      message?: string;
    };
    if (!res.ok) {
      showToast(json.message || '执行失败');
      return;
    }
    showToast(
      `回收扫描完成：未首跟回收 ${json.reclaimed_no_first_follow ?? 0} 家 · 无跟进回收 ${json.reclaimed_inactive ?? 0} 家 · 预警打标 ${json.warned ?? 0} 家`,
    );
    fetchDispatchData();
    fetchLogs();
  };

  const handleAssign = async () => {
    if (selectedIds.length === 0 || !targetOwnerId) return;
    const res = await fetch('/api/pool/assign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_ids: selectedIds,
        target_owner_id: targetOwnerId,
        reason: dispatchReason || '主管指派 / 离职交接',
      }),
    });
    const json = (await res.json()) as { summary?: { succeeded: number; failed: number }; message?: string };
    showToast(res.ok ? `指派完成：成功 ${json.summary?.succeeded ?? 0} 家` : json.message || '指派失败');
    fetchDispatchData();
    fetchLogs();
  };

  const handleReclaim = async () => {
    if (selectedIds.length === 0) return;
    const res = await fetch('/api/pool/reclaim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_ids: selectedIds,
        reason: dispatchReason || '主管强制回收进公海',
      }),
    });
    const json = (await res.json()) as { summary?: { succeeded: number; failed: number }; message?: string };
    showToast(res.ok ? `强制回收完成：成功 ${json.summary?.succeeded ?? 0} 家` : json.message || '回收失败');
    fetchDispatchData();
    fetchLogs();
  };

  const handleToggleProtect = async (cust: DispatchCustomerRow) => {
    const protect = cust.pool_status !== 'protected';
    const res = await fetch('/api/pool/protect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_id: cust.id,
        protect,
        reason: protect ? '管理台加锁重点保护' : '管理台解除重点保护',
      }),
    });
    const json = (await res.json()) as { message?: string };
    showToast(res.ok ? (protect ? '已加锁重点保护' : '已解除重点保护') : json.message || '操作失败');
    fetchDispatchData();
    fetchLogs();
  };

  return (
    <div className="space-y-5">
      {toast && (
        <div className="fixed top-4 right-6 z-50 px-4 py-2.5 rounded-lg bg-slate-900 text-white text-xs shadow-lg max-w-md">
          {toast}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">公海规则与调度台</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            管理多分池防囤客参数、离职交接/强回收/重点保护，以及全量流转审计日志
          </p>
        </div>
        {user && (user.role === 'boss' || user.role === 'admin') && (
          <button
            onClick={handleRunReclaim}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-600 text-white text-sm font-medium hover:bg-amber-700 shadow-sm"
          >
            <Play className="w-4 h-4" /> 立即执行自动回收扫描
          </button>
        )}
      </div>

      {/* Tab 切换 */}
      <div className="flex items-center gap-2 border-b border-slate-200">
        {([
          ['rules', '分池与回收规则', Settings2],
          ['dispatch', '客户调度与离职交接', ArrowLeftRight],
          ['logs', '全量流转审计日志', ScrollText],
          ['team', '团队成员与权限', Users],
          ['outbound', '外呼接口与坐席', Play],
        ] as const).map(([key, label, Icon]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
              tab === key
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Icon className="w-4 h-4" /> {label}
          </button>
        ))}
      </div>

      {/* Tab 1: 规则配置 */}
      {tab === 'rules' && (
        <div className="space-y-4">
          {canCreatePool && (
            <div className="flex justify-end">
              <button
                onClick={() => {
                  const nextOpen = !creatingPool;
                  setCreatingPool(nextOpen);
                  if (nextOpen && !isAdmin && unpooledManagedTeams[0]) {
                    setNewPool((prev) => ({ ...prev, team_id: unpooledManagedTeams[0].id }));
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 text-xs font-medium hover:bg-indigo-100"
              >
                <Plus className="w-4 h-4" /> {isAdmin ? '新建客户分池' : '新建本团队专属池'}
              </button>
            </div>
          )}

          {creatingPool && (
            <form onSubmit={handleCreatePool} className="bg-white rounded-xl border border-indigo-200 p-5 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="col-span-2 sm:col-span-4 font-semibold text-sm text-indigo-900">
                {isAdmin ? '新建客户分池' : '新建本团队专属客户池'}
              </div>
              <input required placeholder="编码(如 xiamen_pool)" value={newPool.code} onChange={(e) => setNewPool({ ...newPool, code: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-lg font-mono" />
              <input required placeholder="分池名称" value={newPool.name} onChange={(e) => setNewPool({ ...newPool, name: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-lg" />
              <select
                required={!isAdmin}
                value={newPool.team_id}
                onChange={(e) => setNewPool({ ...newPool, team_id: e.target.value })}
                className="px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                {isAdmin && <option value="">公司公共池（全员可见）</option>}
                {(isAdmin ? salesTeams : unpooledManagedTeams).map((t) => (
                  <option key={t.id} value={t.id}>绑定团队：{t.name}</option>
                ))}
              </select>
              <input placeholder="说明描述" value={newPool.description} onChange={(e) => setNewPool({ ...newPool, description: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-lg" />
              <label className="space-y-1">
                <span className="text-slate-500">普通销售上限</span>
                <input type="number" min={0} value={newPool.max_hold_count} onChange={(e) => setNewPool({ ...newPool, max_hold_count: Number(e.target.value) })} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg" />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">主管独立上限</span>
                <input type="number" min={0} value={newPool.manager_max_hold_count} onChange={(e) => setNewPool({ ...newPool, manager_max_hold_count: Number(e.target.value) })} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg" />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">日认领上限</span>
                <input type="number" min={0} value={newPool.daily_claim_limit} onChange={(e) => setNewPool({ ...newPool, daily_claim_limit: Number(e.target.value) })} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg" />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">首跟天数</span>
                <input type="number" min={0} value={newPool.first_follow_days} onChange={(e) => setNewPool({ ...newPool, first_follow_days: Number(e.target.value) })} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg" />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">无跟进回收(天)</span>
                <input type="number" min={0} value={newPool.inactive_reclaim_days} onChange={(e) => setNewPool({ ...newPool, inactive_reclaim_days: Number(e.target.value) })} className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg" />
              </label>
              <div className="col-span-2 sm:col-span-4 flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setCreatingPool(false)} className="px-3 py-1.5 border border-slate-200 rounded-lg">取消</button>
                <button type="submit" className="px-4 py-1.5 bg-indigo-600 text-white rounded-lg">确认创建</button>
              </div>
            </form>
          )}

          {pools.map((p) => {
            const canManageThisPool = Boolean(isAdmin || p.can_manage);
            return (
            <div key={p.id} className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {canManageThisPool ? (
                      <input
                        value={p.name}
                        onChange={(e) => updatePoolField(p.id, 'name', e.target.value)}
                        className="font-semibold text-sm text-slate-900 px-2 py-0.5 rounded border border-transparent hover:border-slate-200 focus:border-indigo-400 focus:outline-none bg-transparent"
                        title="点击编辑分池名称"
                      />
                    ) : (
                      <h3 className="font-semibold text-sm text-slate-900">{p.name}</h3>
                    )}
                    <span className="font-mono text-[13px] px-2 py-0.5 rounded bg-slate-100 text-slate-500">{p.code}</span>
                    <span
                      className={`text-[12px] px-2 py-0.5 rounded-full font-medium ${
                        p.team_id
                          ? 'bg-violet-50 text-violet-700 border border-violet-200'
                          : 'bg-sky-50 text-sky-700 border border-sky-200'
                      }`}
                    >
                      {p.team_id ? `团队专属池 · ${p.team_name || '已绑定'}` : '公司公共池'}
                    </span>
                    <span className="text-[12px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                      公海 {p.in_pool_count ?? 0} 家
                    </span>
                    <span className="text-[12px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                      私海/保护 {p.claimed_count ?? 0} 家
                    </span>
                  </div>
                  {canManageThisPool ? (
                    <input
                      value={p.description ?? ''}
                      onChange={(e) => updatePoolField(p.id, 'description', e.target.value)}
                      placeholder="添加分池说明..."
                      className="text-xs text-slate-500 mt-1 w-full max-w-xl px-2 py-0.5 rounded border border-transparent hover:border-slate-200 focus:border-indigo-400 focus:outline-none bg-transparent"
                    />
                  ) : (
                    <p className="text-xs text-slate-500 mt-0.5">{p.description}</p>
                  )}
                </div>
                {canManageThisPool ? (
                  <div className="flex items-center gap-2">
                    {p.code === 'default_pool' ? (
                      <span className="text-[13px] px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-400">
                        默认总池不可删
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => openDeletePoolModal(p)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50/70 text-rose-700 text-xs font-medium hover:bg-rose-100"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> 删除分池
                      </button>
                    )}
                    <button
                      onClick={() => savePoolRule(p)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700"
                    >
                      <Save className="w-3.5 h-3.5" /> 保存规则
                    </button>
                  </div>
                ) : (
                  <span className="text-[13px] px-2.5 py-1 rounded-lg bg-slate-100 text-slate-500">
                    公司公共池 · 仅查看
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="text-slate-500">普通销售上限</span>
                  <input disabled={!canManageThisPool} type="number" min={0} value={p.max_hold_count} onChange={(e) => updatePoolField(p.id, 'max_hold_count', Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 disabled:bg-slate-50" />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-500">主管独立上限</span>
                  <input disabled={!canManageThisPool} type="number" min={0} value={p.manager_max_hold_count ?? 80} onChange={(e) => updatePoolField(p.id, 'manager_max_hold_count', Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 disabled:bg-slate-50" />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-500">每日认领上限</span>
                  <input disabled={!canManageThisPool} type="number" min={0} value={p.daily_claim_limit} onChange={(e) => updatePoolField(p.id, 'daily_claim_limit', Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 disabled:bg-slate-50" />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-500">首跟限时(天)</span>
                  <input disabled={!canManageThisPool} type="number" min={0} value={p.first_follow_days} onChange={(e) => updatePoolField(p.id, 'first_follow_days', Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 disabled:bg-slate-50" />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-500">无跟进回收(天)</span>
                  <input disabled={!canManageThisPool} type="number" min={0} value={p.inactive_reclaim_days} onChange={(e) => updatePoolField(p.id, 'inactive_reclaim_days', Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 disabled:bg-slate-50" />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-500">提前预警(天)</span>
                  <input disabled={!canManageThisPool} type="number" min={0} value={p.warn_before_days} onChange={(e) => updatePoolField(p.id, 'warn_before_days', Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 disabled:bg-slate-50" />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-500">退回冷却(天)</span>
                  <input disabled={!canManageThisPool} type="number" min={0} value={p.cooldown_days} onChange={(e) => updatePoolField(p.id, 'cooldown_days', Number(e.target.value))} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 disabled:bg-slate-50" />
                </label>
                <label className="flex items-end pb-1.5 gap-2 cursor-pointer">
                  <input disabled={!canManageThisPool} type="checkbox" checked={p.mask_phone_in_pool} onChange={(e) => updatePoolField(p.id, 'mask_phone_in_pool', e.target.checked)} className="rounded border-slate-300 text-indigo-600" />
                  <span className="text-slate-700">公海脱敏手机</span>
                </label>
              </div>
            </div>
            );
          })}

          {deletingPool && (
            <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
              <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-md shadow-xl overflow-hidden text-xs">
                <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                  <div className="flex items-center gap-2 font-semibold text-sm text-rose-700">
                    <Trash2 className="w-4 h-4" /> 删除客户分池
                  </div>
                  <button
                    type="button"
                    onClick={() => setDeletingPool(null)}
                    className="text-slate-400 hover:text-slate-700"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="p-5 space-y-3.5">
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                    <div className="font-semibold text-slate-900">
                      {deletingPool.name}
                      <span className="ml-2 font-mono text-[13px] font-normal text-slate-500">
                        {deletingPool.code}
                      </span>
                    </div>
                    <div className="text-slate-600">
                      公海客户：<strong>{deletingPool.in_pool_count ?? 0}</strong> 家 · 私海/重点保护客户：
                      <strong>{deletingPool.claimed_count ?? 0}</strong> 家
                    </div>
                  </div>

                  {(deletingPool.customer_count ?? 0) > 0 ? (
                    <div className="space-y-2">
                      <div className="font-medium text-slate-700">池内客户处理方式</div>
                      <label
                        className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer ${
                          deletePoolMode === 'migrate'
                            ? 'border-indigo-500 bg-indigo-50/70'
                            : 'border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="radio"
                          name="delete_pool_mode"
                          checked={deletePoolMode === 'migrate'}
                          onChange={() => setDeletePoolMode('migrate')}
                          className="mt-0.5"
                        />
                        <div className="flex-1 space-y-2">
                          <div className="font-medium text-slate-900">迁移客户至其他分池（推荐）</div>
                          <div className="text-slate-500">保留全部公海与私海客户及审计日志，仅移除当前分池。</div>
                          {deletePoolMode === 'migrate' && (
                            <select
                              value={deleteTargetPoolId}
                              onChange={(e) => setDeleteTargetPoolId(e.target.value)}
                              className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 bg-white text-slate-800"
                            >
                              {pools
                                .filter((item) => item.id !== deletingPool.id)
                                .map((item) => (
                                  <option key={item.id} value={item.id}>
                                    {item.name}（{item.code}）
                                  </option>
                                ))}
                            </select>
                          )}
                        </div>
                      </label>

                      <label
                        className={`flex items-start gap-2.5 p-3 rounded-lg border ${
                          (deletingPool.claimed_count ?? 0) > 0
                            ? 'border-slate-200 bg-slate-50 opacity-60 cursor-not-allowed'
                            : deletePoolMode === 'delete_in_pool'
                              ? 'border-rose-400 bg-rose-50/70 cursor-pointer'
                              : 'border-slate-200 hover:bg-slate-50 cursor-pointer'
                        }`}
                      >
                        <input
                          type="radio"
                          name="delete_pool_mode"
                          disabled={(deletingPool.claimed_count ?? 0) > 0}
                          checked={deletePoolMode === 'delete_in_pool'}
                          onChange={() => setDeletePoolMode('delete_in_pool')}
                          className="mt-0.5"
                        />
                        <div className="flex-1 space-y-1">
                          <div className="font-medium text-rose-700">一并删除池内公海客户（软删除）</div>
                          <div className="text-slate-500">
                            {(deletingPool.claimed_count ?? 0) > 0
                              ? `池内仍有 ${deletingPool.claimed_count} 家跟进中/重点保护客户，暂不可一并删除`
                              : `将 ${deletingPool.in_pool_count ?? 0} 家公海客户标记删除并留痕，历史记录归档至兜底分池`}
                          </div>
                        </div>
                      </label>
                    </div>
                  ) : (
                    <div className="text-slate-500">
                      当前分池内无活跃客户，删除后历史审计与导表批次引用将自动归档至默认总池。
                    </div>
                  )}

                  <label className="block space-y-1">
                    <span className="text-slate-600">删除备注（可选）</span>
                    <input
                      value={deletePoolReason}
                      onChange={(e) => setDeletePoolReason(e.target.value)}
                      placeholder="例如：合并业务分池 / 清理临时测试池"
                      maxLength={200}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200"
                    />
                  </label>
                </div>
                <div className="px-5 py-3 border-t border-slate-100 bg-slate-50 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setDeletingPool(null)}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={deletingPoolBusy || (deletePoolMode === 'migrate' && !deleteTargetPoolId)}
                    onClick={handleConfirmDeletePool}
                    className="px-4 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-medium disabled:opacity-45"
                  >
                    {deletingPoolBusy ? '删除中...' : '确认删除分池'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: 调度与离职交接 */}
      {tab === 'dispatch' && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={filterOwner}
                onChange={(e) => setFilterOwner(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
              >
                <option value="">全部归属状态</option>
                <option value="__pool__">仅看公海待认领</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>{u.full_name} ({ROLE_LABELS[u.role]})</option>
                ))}
              </select>
              <input
                value={dispatchReason}
                onChange={(e) => setDispatchReason(e.target.value)}
                placeholder="交接/强回收原因（可选）"
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white w-48"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={targetOwnerId}
                onChange={(e) => setTargetOwnerId(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
              >
                <option value="">选择目标负责人</option>
                {users.filter((u) => ['boss', 'admin', 'sales_manager', 'sales'].includes(u.role)).map((u) => (
                  <option key={u.id} value={u.id}>{u.full_name}</option>
                ))}
              </select>
              <button
                disabled={selectedIds.length === 0 || !targetOwnerId}
                onClick={handleAssign}
                className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-medium disabled:opacity-40"
              >
                指派 / 交接 ({selectedIds.length})
              </button>
              <button
                disabled={selectedIds.length === 0}
                onClick={handleReclaim}
                className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-medium disabled:opacity-40"
              >
                强制回收 ({selectedIds.length})
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-100">
                <tr>
                  <th className="w-10 px-4 py-2.5">
                    <input
                      type="checkbox"
                      checked={customers.length > 0 && selectedIds.length === customers.length}
                      onChange={() =>
                        setSelectedIds(selectedIds.length === customers.length ? [] : customers.map((c) => c.id))
                      }
                      className="rounded border-slate-300 text-indigo-600"
                    />
                  </th>
                  <th className="px-3 py-2.5">企业名称</th>
                  <th className="px-3 py-2.5">所属分池</th>
                  <th className="px-3 py-2.5">当前状态</th>
                  <th className="px-3 py-2.5">当前负责人</th>
                  <th className="px-4 py-2.5 text-right">重点保护</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {customers.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(c.id)}
                        onChange={() =>
                          setSelectedIds((prev) =>
                            prev.includes(c.id) ? prev.filter((x) => x !== c.id) : [...prev, c.id],
                          )
                        }
                        className="rounded border-slate-300 text-indigo-600"
                      />
                    </td>
                    <td className="px-3 py-2.5 font-medium text-slate-900">{c.company_name}</td>
                    <td className="px-3 py-2.5 text-slate-600">{c.pool_name}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[13px] ${
                          c.pool_status === 'protected'
                            ? 'bg-emerald-50 text-emerald-700'
                            : c.pool_status === 'claimed'
                              ? 'bg-indigo-50 text-indigo-700'
                              : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {POOL_STATUS_LABELS[c.pool_status as keyof typeof POOL_STATUS_LABELS] || c.pool_status}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">{c.owner_name || '公海'}</td>
                    <td className="px-4 py-2.5 text-right">
                      {c.owner_id ? (
                        <button
                          onClick={() => handleToggleProtect(c)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-200"
                        >
                          {c.pool_status === 'protected' ? (
                            <>
                              <Unlock className="w-3 h-3" /> 解除保护
                            </>
                          ) : (
                            <>
                              <Lock className="w-3 h-3" /> 加锁保护
                            </>
                          )}
                        </button>
                      ) : (
                        <span className="text-slate-300">-</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 3: 全量流转审计日志 */}
      {tab === 'logs' && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between bg-slate-50/70 text-xs">
            <span className="font-medium text-slate-700 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600" /> 共 {logs.length} 条审计记录
            </span>
            <select
              value={logAction}
              onChange={(e) => setLogAction(e.target.value as PoolAction | '')}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
            >
              <option value="">全部动作类型</option>
              {(Object.keys(ACTION_LABELS) as PoolAction[]).map((a) => (
                <option key={a} value={a}>{ACTION_LABELS[a]}</option>
              ))}
            </select>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-100">
                <tr>
                  <th className="px-4 py-2.5">时间</th>
                  <th className="px-3 py-2.5">客户名称</th>
                  <th className="px-3 py-2.5">动作</th>
                  <th className="px-3 py-2.5">操作人</th>
                  <th className="px-3 py-2.5">归属变更</th>
                  <th className="px-4 py-2.5">原因 / 冷却期</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td className="px-4 py-2.5 whitespace-nowrap text-slate-400">{formatDateTime(l.created_at)}</td>
                    <td className="px-3 py-2.5 font-medium text-slate-800">{l.company_name}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700">
                        {ACTION_LABELS[l.action]}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">{l.operator_name || '系统任务'}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">
                      {(l.from_owner_name || '公海')} → {(l.to_owner_name || '公海')}
                    </td>
                    <td className="px-4 py-2.5 text-slate-500">
                      {l.reason || '-'}
                      {l.cooldown_until && (
                        <span className="ml-2 text-amber-700">（冷却至 {formatDateTime(l.cooldown_until)}）</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 4: 销售团队、成员权限、密码管理与登录验证码发放台 */}
      {tab === 'team' && (
        <div className="space-y-5">
          {/* 销售团队架构与双层额度管理 */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-semibold text-sm text-slate-900">销售团队架构与额度总池</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  销售主管拥有独立客户库上限（默认 80 家），团队总容量 = 主管独立上限 + 下属销售上限之和
                </p>
              </div>
              {isAdmin && (
                <button
                  onClick={() => {
                    setEditingTeamId(null);
                    setTeamForm({ name: '', description: '', manager_id: '', manager_personal_hold_limit: 80, monthly_target: 100000, member_ids: [] });
                    setTeamFormOpen((v) => !v);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700"
                >
                  <Plus className="w-3.5 h-3.5" /> 新建销售团队
                </button>
              )}
            </div>

            {isAdmin && teamFormOpen && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const url = editingTeamId ? `/api/admin/teams/${editingTeamId}` : '/api/admin/teams';
                  const method = editingTeamId ? 'PATCH' : 'POST';
                  const res = await fetch(url, {
                    method,
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      name: teamForm.name,
                      description: teamForm.description || null,
                      manager_id: teamForm.manager_id || null,
                      manager_personal_hold_limit: Number(teamForm.manager_personal_hold_limit),
                      monthly_target: Number(teamForm.monthly_target),
                      member_ids: teamForm.member_ids,
                    }),
                  });
                  const json = (await res.json()) as { message?: string };
                  if (!res.ok) {
                    showToast(json.message || '保存团队失败');
                    return;
                  }
                  showToast(
                    editingTeamId
                      ? `已更新团队「${teamForm.name}」`
                      : `已新建团队「${teamForm.name}」并自动创建「${teamForm.name}专属客户池」`,
                  );
                  setTeamFormOpen(false);
                  setEditingTeamId(null);
                  fetchTeam();
                  fetchDispatchData();
                }}
                className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 space-y-3 text-xs"
              >
                <div className="font-semibold text-indigo-900">{editingTeamId ? '编辑销售团队' : '新建销售团队'}</div>
                <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
                  <input required placeholder="团队名称 *" value={teamForm.name} onChange={(e) => setTeamForm({ ...teamForm, name: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-lg bg-white" />
                  <select value={teamForm.manager_id} onChange={(e) => setTeamForm({ ...teamForm, manager_id: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-lg bg-white">
                    <option value="">暂不指定主管</option>
                    {teamUsers.filter((u) => u.is_active && ['sales_manager', 'sales', 'boss', 'admin'].includes(u.role)).map((u) => (
                      <option key={u.id} value={u.id}>{u.full_name}（{ROLE_LABELS[u.role]}）</option>
                    ))}
                  </select>
                  <label className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2.5">
                    <span className="text-slate-400 shrink-0">主管额</span>
                    <input type="number" min={1} value={teamForm.manager_personal_hold_limit} onChange={(e) => setTeamForm({ ...teamForm, manager_personal_hold_limit: Number(e.target.value) })} className="w-full py-1.5 focus:outline-none" />
                  </label>
                  <label className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2.5">
                    <span className="text-slate-400 shrink-0">月目标¥</span>
                    <input type="number" min={0} value={teamForm.monthly_target} onChange={(e) => setTeamForm({ ...teamForm, monthly_target: Number(e.target.value) })} className="w-full py-1.5 focus:outline-none" />
                  </label>
                  <input placeholder="团队说明" value={teamForm.description} onChange={(e) => setTeamForm({ ...teamForm, description: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-lg bg-white" />
                </div>
                <div className="space-y-1.5">
                  <div className="text-slate-600 font-medium">勾选归属此团队的成员（保存后自动同步所属团队与部门）：</div>
                  <div className="flex flex-wrap gap-2">
                    {teamUsers.filter((u) => ['sales_manager', 'sales'].includes(u.role)).map((u) => {
                      const checked = teamForm.member_ids.includes(u.id);
                      return (
                        <label key={u.id} className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border cursor-pointer ${checked ? 'border-indigo-500 bg-indigo-50 text-indigo-800' : 'border-slate-200 bg-white text-slate-600'}`}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setTeamForm((prev) => ({
                                ...prev,
                                member_ids: checked
                                  ? prev.member_ids.filter((id) => id !== u.id)
                                  : [...prev.member_ids, u.id],
                              }))
                            }
                          />
                          {u.full_name} ({ROLE_LABELS[u.role]})
                        </label>
                      );
                    })}
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => { setTeamFormOpen(false); setEditingTeamId(null); }} className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600">取消</button>
                  <button type="submit" className="px-4 py-1.5 rounded-lg bg-indigo-600 text-white font-medium">保存团队配置</button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {salesTeams.map((t) => (
                <div key={t.id} className="rounded-xl border border-slate-200 p-4 space-y-2.5 text-xs bg-slate-50/40">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold text-sm text-slate-900">{t.name}</div>
                      <div className="text-[13px] text-slate-500 mt-0.5">
                        主管：{t.manager_name || '暂未指定'} · 共 {t.member_count} 人
                      </div>
                    </div>
                    {isAdmin && (
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => {
                            setEditingTeamId(t.id);
                            setTeamForm({
                              name: t.name,
                              description: t.description || '',
                              manager_id: t.manager_id || '',
                              manager_personal_hold_limit: t.manager_personal_hold_limit,
                              monthly_target: t.monthly_target,
                              member_ids: t.members.map((m) => m.user_id),
                            });
                            setTeamFormOpen(true);
                          }}
                          className="px-2 py-1 rounded border border-slate-200 bg-white text-slate-600 hover:text-indigo-700"
                        >
                          编辑
                        </button>
                        <button
                          onClick={async () => {
                            const res = await fetch(`/api/admin/teams/${t.id}`, { method: 'DELETE' });
                            const json = (await res.json()) as { message?: string };
                            showToast(res.ok ? `已删除团队「${t.name}」` : json.message || '删除失败');
                            if (res.ok) {
                              fetchTeam();
                              fetchDispatchData();
                            }
                          }}
                          className="px-2 py-1 rounded border border-rose-200 bg-white text-rose-600 hover:bg-rose-50"
                        >
                          删
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-100">
                    <div>
                      <div className="text-[13px] text-slate-400">团队客户库容量</div>
                      <div className="font-mono font-semibold text-indigo-700">{t.team_total_hold_count} / {t.team_total_max_hold}</div>
                      <div className="text-[12px] text-slate-400">主管{t.manager_max_hold}+成员{t.members_max_hold}</div>
                    </div>
                    <div>
                      <div className="text-[13px] text-slate-400">签约 / 月目标</div>
                      <div className="font-semibold text-slate-900">¥{t.contract_amount.toLocaleString()}</div>
                      <div className="text-[12px] text-emerald-700">目标 ¥{t.monthly_target.toLocaleString()} ({t.completion_rate}%)</div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-100">
                    <div className="text-[13px] text-slate-600 truncate">
                      专属池：<strong className="text-violet-700">{t.pool_name || '待初始化'}</strong>
                      <span className="text-slate-400 ml-1">（待领 {t.pool_available_count ?? 0} 家）</span>
                    </div>
                    {t.pool_id && (
                      <Link
                        href={`/pool?pool_id=${t.pool_id}`}
                        className="text-[13px] font-medium text-indigo-600 hover:underline shrink-0"
                      >
                        进入团队池 →
                      </Link>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1 pt-1">
                    {t.members.length === 0 ? (
                      <span className="text-[13px] text-slate-400">暂无成员</span>
                    ) : (
                      t.members.map((m) => (
                        <span key={m.user_id} className={`px-2 py-0.5 rounded-full text-[12px] ${m.user_id === t.manager_id ? 'bg-indigo-100 text-indigo-800 font-medium' : 'bg-white border border-slate-200 text-slate-600'}`}>
                          {m.full_name} {m.hold_count}/{m.max_hold_count}
                        </span>
                      ))
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {isAdmin && (
            <div className="flex items-center justify-between">
              <div className="text-xs text-slate-500">
                可新建员工手机号账号、调整所属销售团队/角色/启停、重置密码，或查看无短信模式下的登录验证码。
              </div>
              <button
                onClick={() => setCreatingUser((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 text-xs font-medium hover:bg-indigo-100"
              >
                <UserPlus className="w-3.5 h-3.5" /> 新建员工账号
              </button>
            </div>
          )}

          {isAdmin && creatingUser && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const res = await fetch('/api/admin/users', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    ...newUserForm,
                    team_id: newUserForm.team_id || null,
                  }),
                });
                const json = (await res.json()) as { message?: string };
                if (!res.ok) {
                  showToast(json.message || '新建员工失败');
                  return;
                }
                showToast(`已创建员工账号「${newUserForm.full_name}」`);
                setNewUserForm({ full_name: '', phone: '', department: '', team_id: '', role: 'sales', password: '' });
                setCreatingUser(false);
                fetchTeam();
                fetchDispatchData();
              }}
              className="bg-white rounded-xl border border-indigo-200 p-4 grid grid-cols-1 sm:grid-cols-6 gap-2.5 text-xs"
            >
              <input
                required
                placeholder="员工姓名 *"
                value={newUserForm.full_name}
                onChange={(e) => setNewUserForm({ ...newUserForm, full_name: e.target.value })}
                className="px-3 py-2 border border-slate-200 rounded-lg"
              />
              <input
                required
                maxLength={11}
                placeholder="登录手机号 (11位) *"
                value={newUserForm.phone}
                onChange={(e) => setNewUserForm({ ...newUserForm, phone: e.target.value.replace(/\D/g, '').slice(0, 11) })}
                className="px-3 py-2 border border-slate-200 rounded-lg font-mono"
              />
              <select
                value={newUserForm.team_id}
                onChange={(e) => {
                  const tid = e.target.value;
                  const t = salesTeams.find((x) => x.id === tid);
                  setNewUserForm({ ...newUserForm, team_id: tid, department: t ? t.name : newUserForm.department });
                }}
                className="px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="">不归属销售团队</option>
                {salesTeams.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
              <select
                value={newUserForm.role}
                onChange={(e) => setNewUserForm({ ...newUserForm, role: e.target.value as AppRole })}
                className="px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                {(Object.keys(ROLE_LABELS) as AppRole[]).map((rk) => (
                  <option key={rk} value={rk}>{ROLE_LABELS[rk]}</option>
                ))}
              </select>
              <input
                required
                minLength={6}
                placeholder="初始密码 (≥6位) *"
                value={newUserForm.password}
                onChange={(e) => setNewUserForm({ ...newUserForm, password: e.target.value })}
                className="px-3 py-2 border border-slate-200 rounded-lg"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700"
              >
                确认开通
              </button>
            </form>
          )}

          <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-100">
                <tr>
                  <th className="px-4 py-2.5">成员姓名</th>
                  <th className="px-3 py-2.5">登录手机号</th>
                  <th className="px-3 py-2.5">所属团队 / 部门</th>
                  <th className="px-3 py-2.5">系统角色</th>
                  <th className="px-3 py-2.5">私海持有 / 上限 · 保护</th>
                  <th className="px-3 py-2.5">累计跟进</th>
                  <th className="px-4 py-2.5 text-right">账号状态 / 密码</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {teamUsers.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-medium text-slate-900">{u.full_name}</td>
                    <td className="px-3 py-3 font-mono text-slate-600">{u.phone || '-'}</td>
                    <td className="px-3 py-3">
                      {isAdmin ? (
                        <select
                          value={u.team_id || ''}
                          onChange={async (e) => {
                            const res = await fetch('/api/admin/users', {
                              method: 'PATCH',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ user_id: u.id, team_id: e.target.value || null }),
                            });
                            if (res.ok) {
                              showToast(`已调整「${u.full_name}」所属团队`);
                              fetchTeam();
                              fetchDispatchData();
                            }
                          }}
                          className={`px-2 py-1 border rounded bg-white text-xs ${
                            u.role === 'sales_manager' && !u.team_id
                              ? 'border-amber-400 bg-amber-50 text-amber-800'
                              : 'border-slate-200'
                          }`}
                        >
                          <option value="">
                            未分配团队{u.department ? `（原部门：${u.department}）` : ''}
                          </option>
                          {salesTeams.map((t) => (
                            <option key={t.id} value={t.id}>{t.name}</option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-slate-600">{u.team_name || u.department || '-'}</span>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      <select
                        disabled={!isAdmin || u.id === user?.id}
                        value={u.role}
                        onChange={async (e) => {
                          const res = await fetch('/api/admin/users', {
                            method: 'PATCH',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ user_id: u.id, role: e.target.value }),
                          });
                          if (res.ok) {
                            showToast(`已更新「${u.full_name}」角色`);
                            fetchTeam();
                            fetchDispatchData();
                          }
                        }}
                        className="px-2 py-1 border border-slate-200 rounded bg-white disabled:bg-slate-50"
                      >
                        {(Object.keys(ROLE_LABELS) as Array<keyof typeof ROLE_LABELS>).map((rk) => (
                          <option key={rk} value={rk}>{ROLE_LABELS[rk]}</option>
                        ))}
                      </select>
                    </td>
                    <td className="px-3 py-3">
                      持有 <strong className="font-mono">{u.hold_count} / {u.max_hold_count ?? 50}</strong> · 保护 <strong className="text-emerald-700">{u.protected_count}</strong>
                    </td>
                    <td className="px-3 py-3">{u.followup_count} 次</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                      {isAdmin && (
                        <button
                          onClick={() => {
                            setResetTarget({ id: u.id, full_name: u.full_name });
                            setResetPwd('');
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-white text-[13px] text-slate-600 hover:bg-indigo-50 hover:text-indigo-700 hover:border-indigo-200"
                        >
                          <KeyRound className="w-3 h-3" /> 重置密码
                        </button>
                      )}
                      <button
                        disabled={!isAdmin || u.id === user?.id}
                        onClick={async () => {
                          const res = await fetch('/api/admin/users', {
                            method: 'PATCH',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ user_id: u.id, is_active: !u.is_active }),
                          });
                          if (res.ok) {
                            showToast(u.is_active ? `已停用「${u.full_name}」` : `已启用「${u.full_name}」`);
                            fetchTeam();
                          }
                        }}
                        className={`px-2.5 py-1 rounded-full text-[13px] font-medium disabled:opacity-50 ${
                          u.is_active
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-rose-50 text-rose-700 border border-rose-200'
                        }`}
                      >
                        {u.is_active ? '启用中' : '已停用'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* 管理员专属：登录验证码发放台（无短信模式） */}
          {isAdmin && (
            <div className="bg-white rounded-xl border border-indigo-200 overflow-hidden">
              <div className="px-4 py-3 border-b border-indigo-100 bg-indigo-50/50 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 font-semibold text-indigo-900">
                  <KeyRound className="w-4 h-4 text-indigo-600" />
                  登录验证码发放台
                  <span className="px-2 py-0.5 rounded-full bg-white border border-indigo-200 text-[12px] font-normal text-indigo-700">
                    通道：{verifyChannel === 'admin_panel' ? '管理员后台取码（无短信）' : verifyChannel}
                  </span>
                </div>
                <button
                  onClick={fetchAuthCodes}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-indigo-200 bg-white text-indigo-700 hover:bg-indigo-50"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> 刷新验证码
                </button>
              </div>
              {authCodes.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-slate-400">
                  暂无登录验证码申请记录。当员工在登录页切换到「验证码登录」并点击获取后，6 位一次性验证码会实时出现在这里。
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-500 border-b border-slate-100">
                      <tr>
                        <th className="px-4 py-2">申请时间</th>
                        <th className="px-3 py-2">员工姓名</th>
                        <th className="px-3 py-2">手机号</th>
                        <th className="px-3 py-2">6 位验证码</th>
                        <th className="px-3 py-2">状态</th>
                        <th className="px-3 py-2">过期时间</th>
                        <th className="px-4 py-2 text-right">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {authCodes.map((c) => (
                        <tr key={c.id} className={c.status === 'pending' ? 'bg-emerald-50/20' : ''}>
                          <td className="px-4 py-2.5 text-slate-400 whitespace-nowrap">{formatDateTime(c.created_at)}</td>
                          <td className="px-3 py-2.5 font-medium text-slate-800">{c.user_name || '-'}</td>
                          <td className="px-3 py-2.5 font-mono text-slate-600">{c.phone}</td>
                          <td className="px-3 py-2.5 font-mono font-bold text-sm tracking-widest text-indigo-700">{c.code}</td>
                          <td className="px-3 py-2.5">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[13px] ${
                                c.status === 'pending'
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : c.status === 'used'
                                    ? 'bg-slate-100 text-slate-600'
                                    : c.status === 'revoked'
                                      ? 'bg-rose-50 text-rose-700'
                                      : 'bg-amber-50 text-amber-700'
                              }`}
                            >
                              {c.status === 'pending' ? '待使用' : c.status === 'used' ? '已使用' : c.status === 'revoked' ? '已作废' : '已过期'}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-slate-500 whitespace-nowrap">{formatDateTime(c.expires_at)}</td>
                          <td className="px-4 py-2.5 text-right">
                            {c.status === 'pending' ? (
                              <button
                                onClick={async () => {
                                  await navigator.clipboard?.writeText(c.code);
                                  showToast(`已复制 ${c.user_name || c.phone} 的验证码：${c.code}`);
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-indigo-200 bg-indigo-50 text-indigo-700 text-[13px] hover:bg-indigo-100"
                              >
                                <Copy className="w-3 h-3" /> 复制
                              </button>
                            ) : (
                              <span className="text-slate-300">-</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* 管理员重置密码弹窗 */}
          {resetTarget && (
            <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setResetting(true);
                  try {
                    const res = await fetch('/api/admin/users', {
                      method: 'PATCH',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ user_id: resetTarget.id, reset_password: resetPwd }),
                    });
                    const json = (await res.json()) as { message?: string };
                    if (!res.ok) {
                      showToast(json.message || '重置失败');
                      return;
                    }
                    showToast(`已重置「${resetTarget.full_name}」密码并解除锁定（旧登录态已失效）`);
                    setResetTarget(null);
                    setResetPwd('');
                  } finally {
                    setResetting(false);
                  }
                }}
                className="bg-white rounded-2xl border border-slate-200 w-full max-w-sm shadow-xl overflow-hidden"
              >
                <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                  <div className="font-semibold text-sm text-slate-900">重置员工密码</div>
                  <button type="button" onClick={() => setResetTarget(null)} className="text-slate-400 hover:text-slate-700">
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="p-5 space-y-3 text-xs">
                  <div className="text-slate-600">
                    正在为 <strong>{resetTarget.full_name}</strong> 重置密码，重置后将自动解除登录锁定并吊销该员工所有旧会话。
                  </div>
                  <div className="flex gap-2">
                    <input
                      required
                      minLength={6}
                      placeholder="输入新密码（6～64位）"
                      value={resetPwd}
                      onChange={(e) => setResetPwd(e.target.value)}
                      className="flex-1 px-3 py-2 border border-slate-200 rounded-lg font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
                        let out = 'Lzf@';
                        for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
                        setResetPwd(out);
                      }}
                      className="px-2.5 py-2 border border-slate-200 rounded-lg bg-slate-50 text-slate-700 hover:bg-slate-100 shrink-0"
                    >
                      随机生成
                    </button>
                  </div>
                </div>
                <div className="px-5 py-3 border-t border-slate-100 bg-slate-50 flex justify-end gap-2">
                  <button type="button" onClick={() => setResetTarget(null)} className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-600">
                    取消
                  </button>
                  <button type="submit" disabled={resetting || resetPwd.length < 6} className="px-4 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium disabled:opacity-50">
                    {resetting ? '提交中...' : '确认重置'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}
      {/* Tab 5: 外呼接口与坐席配置 */}
      {tab === 'outbound' && (
        <OutboundAdminPanel isAdmin={Boolean(user && (user.role === 'boss' || user.role === 'admin'))} />
      )}
    </div>
  );
}

export default function AdminPoolPage() {
  return (
    <Suspense fallback={<div className="py-16 text-center text-sm text-slate-400">加载管理后台...</div>}>
      <AdminPoolPageInner />
    </Suspense>
  );
}
