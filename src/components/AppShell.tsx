'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  Briefcase,
  FileSpreadsheet,
  Settings2,
  ShieldCheck,
  Database,
  Hexagon,
  TrendingUp,
  FileText,
  Layers,
  CheckSquare,
  BarChart3,
  LogOut,
  Search,
  KeyRound,
  X,
  Loader2,
  Crown,
  ArrowLeftRight,
} from 'lucide-react';
import { cn } from '@/lib/mask';
import { POOL_STATUS_LABELS, ROLE_LABELS, type AppRole, type GlobalSearchHit, type UserProfile } from '@/lib/types';

interface AuthContextValue {
  user: UserProfile | null;
  mode: 'postgres' | 'supabase' | 'local';
  demoSwitchEnabled: boolean;
  demoUsers: UserProfile[];
  loading: boolean;
  refreshKey: number;
  switchDemoUser: (userId: string) => Promise<void>;
  refreshAuth: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  mode: 'local',
  demoSwitchEnabled: false,
  demoUsers: [],
  loading: true,
  refreshKey: 0,
  switchDemoUser: async () => undefined,
  refreshAuth: async () => undefined,
});

export function useAuth() {
  return useContext(AuthContext);
}

interface NavGroup {
  title: string;
  items: Array<{ href: string; label: string; icon: typeof LayoutDashboard }>;
}

function getNavGroupsForRole(role: AppRole | null | undefined): NavGroup[] {
  if (role === 'boss') {
    return [
      {
        title: '经营决策',
        items: [
          { href: '/', label: '老板驾驶舱', icon: Crown },
          { href: '/analytics', label: '经营分析报表', icon: BarChart3 },
          { href: '/contracts', label: '合同与回款', icon: FileText },
          { href: '/opportunities', label: '商机漏斗', icon: TrendingUp },
        ],
      },
      {
        title: '客户与产品',
        items: [
          { href: '/subscriptions', label: '订阅权益与群池', icon: Layers },
          { href: '/pool', label: '客户池总览', icon: Users },
        ],
      },
      {
        title: '监督与授权',
        items: [
          { href: '/admin/pool?tab=team', label: '团队与风控管理', icon: Settings2 },
        ],
      },
    ];
  }
  if (role === 'admin') {
    return [
      {
        title: '运维与安全',
        items: [
          { href: '/', label: '管理员管控台', icon: ShieldCheck },
          { href: '/admin/pool', label: '公海与团队管理', icon: Settings2 },
        ],
      },
      {
        title: '数据与平台',
        items: [
          { href: '/import', label: 'AI 导表与模型', icon: FileSpreadsheet },
          { href: '/subscriptions', label: '订阅与微信群池', icon: Layers },
          { href: '/pool', label: '客户池维护', icon: Users },
        ],
      },
    ];
  }
  if (role === 'sales_manager') {
    return [
      {
        title: '销售作战',
        items: [
          { href: '/', label: '销售主管工作台', icon: LayoutDashboard },
          { href: '/tasks', label: '待办日程', icon: CheckSquare },
          { href: '/pool', label: '公共客户池', icon: Users },
          { href: '/my-customers', label: '我的与团队客户库', icon: Briefcase },
          { href: '/opportunities', label: '商机漏斗', icon: TrendingUp },
        ],
      },
      {
        title: '业绩与管理',
        items: [
          { href: '/contracts', label: '合同与回款', icon: FileText },
          { href: '/analytics', label: '团队业绩报表', icon: BarChart3 },
          { href: '/import', label: '批量导表入池', icon: FileSpreadsheet },
          { href: '/admin/pool?tab=dispatch', label: '团队调度与审计', icon: ArrowLeftRight },
        ],
      },
    ];
  }
  if (role === 'cs') {
    return [
      {
        title: '交付与客户成功',
        items: [
          { href: '/', label: '工作台', icon: LayoutDashboard },
          { href: '/subscriptions', label: '订阅权益与群池', icon: Layers },
          { href: '/pool', label: '客户池查询', icon: Users },
          { href: '/tasks', label: '交付待办', icon: CheckSquare },
        ],
      },
    ];
  }
  if (role === 'finance') {
    return [
      {
        title: '财务与回款',
        items: [
          { href: '/', label: '工作台', icon: LayoutDashboard },
          { href: '/contracts', label: '合同与回款', icon: FileText },
          { href: '/analytics', label: '营收分析报表', icon: BarChart3 },
          { href: '/subscriptions', label: '订阅核对', icon: Layers },
        ],
      },
    ];
  }
  return [
    {
      title: '一线销售',
      items: [
        { href: '/', label: '销售工作台', icon: LayoutDashboard },
        { href: '/tasks', label: '待办日程', icon: CheckSquare },
        { href: '/pool', label: '公共客户池', icon: Users },
        { href: '/my-customers', label: '我的客户库', icon: Briefcase },
        { href: '/opportunities', label: '商机漏斗', icon: TrendingUp },
      ],
    },
    {
      title: '成单与业绩',
      items: [
        { href: '/contracts', label: '我的合同回款', icon: FileText },
        { href: '/analytics', label: '个人业绩报表', icon: BarChart3 },
      ],
    },
  ];
}

function getPanelBadge(role: AppRole | null | undefined): { label: string; cls: string; iconBg: string } {
  if (role === 'boss') {
    return { label: '老板驾驶舱', cls: 'bg-amber-100 text-amber-800', iconBg: 'bg-amber-600' };
  }
  if (role === 'admin') {
    return { label: '系统管理台', cls: 'bg-cyan-100 text-cyan-800', iconBg: 'bg-cyan-700' };
  }
  if (role === 'sales_manager') {
    return { label: '销售主管台', cls: 'bg-indigo-100 text-indigo-800', iconBg: 'bg-indigo-600' };
  }
  return { label: '销售工作台', cls: 'bg-indigo-50 text-indigo-700', iconBg: 'bg-indigo-600' };
}

function NavMenuList({
  pathname,
  role,
}: {
  pathname: string;
  role: AppRole | null | undefined;
}) {
  const groups = useMemo(() => getNavGroupsForRole(role), [role]);

  return (
    <nav className="flex-1 p-3 space-y-4 overflow-y-auto">
      {groups.map((group) => (
        <div key={group.title} className="space-y-1">
          <div className="px-3 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
            {group.title}
          </div>
          {group.items.map((item) => {
            const Icon = item.icon;
            const [itemPath] = item.href.split('?');
            const active = itemPath === '/' ? pathname === '/' : pathname.startsWith(itemPath);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  'flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors',
                  active
                    ? role === 'boss'
                      ? 'bg-amber-50 text-amber-800'
                      : role === 'admin'
                        ? 'bg-cyan-50 text-cyan-800'
                        : 'bg-indigo-50 text-indigo-700'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
                )}
              >
                <Icon
                  className={cn(
                    'w-4 h-4 shrink-0',
                    active
                      ? role === 'boss'
                        ? 'text-amber-600'
                        : role === 'admin'
                          ? 'text-cyan-700'
                          : 'text-indigo-600'
                      : 'text-slate-400',
                  )}
                />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [mode, setMode] = useState<'postgres' | 'supabase' | 'local'>('local');
  const [demoSwitchEnabled, setDemoSwitchEnabled] = useState(false);
  const [demoUsers, setDemoUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);
  const [switching, setSwitching] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchHits, setSearchHits] = useState<GlobalSearchHit[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);

  // 个人改密弹窗状态
  const [pwdModalOpen, setPwdModalOpen] = useState(false);
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwdSaving, setPwdSaving] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdSuccess, setPwdSuccess] = useState<string | null>(null);

  useEffect(() => {
    const q = searchQuery.trim();
    if (!q || !user) {
      setSearchHits([]);
      return;
    }
    const timer = setTimeout(async () => {
      const res = await fetch(`/api/customers/search?q=${encodeURIComponent(q)}`, { cache: 'no-store' });
      if (res.ok) {
        const json = (await res.json()) as { items: GlobalSearchHit[] };
        setSearchHits(json.items ?? []);
      }
    }, 280);
    return () => clearTimeout(timer);
  }, [searchQuery, user]);

  const refreshAuth = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/me', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as {
          mode: 'postgres' | 'supabase' | 'local';
          user: UserProfile | null;
          demo_switch_enabled?: boolean;
          demo_users: UserProfile[];
        };
        setMode(data.mode);
        setUser(data.user);
        setDemoSwitchEnabled(Boolean(data.demo_switch_enabled));
        setDemoUsers(data.demo_users ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshAuth();
  }, [refreshAuth]);

  // 前端兜底门禁：未登录访问业务页跳登录页
  useEffect(() => {
    if (!loading && !user && pathname !== '/login') {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    }
  }, [loading, user, pathname, router]);

  const handleLogout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    setUser(null);
    router.replace('/login');
    router.refresh();
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdError(null);
    setPwdSuccess(null);
    if (newPassword.length < 6) {
      setPwdError('新密码至少需要 6 位');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwdError('两次输入的新密码不一致');
      return;
    }
    setPwdSaving(true);
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ old_password: oldPassword, new_password: newPassword }),
      });
      const json = (await res.json()) as { message?: string };
      if (!res.ok) {
        setPwdError(json.message || '修改密码失败');
        return;
      }
      setPwdSuccess(json.message || '密码已更新');
      setOldPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setTimeout(() => {
        setPwdModalOpen(false);
        setPwdSuccess(null);
      }, 1200);
    } finally {
      setPwdSaving(false);
    }
  };

  const switchDemoUser = useCallback(
    async (userId: string) => {
      setSwitching(true);
      try {
        const res = await fetch('/api/auth/switch-demo-user', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ user_id: userId }),
        });
        if (res.ok) {
          await refreshAuth();
          setRefreshKey((k) => k + 1);
          router.refresh();
        }
      } finally {
        setSwitching(false);
      }
    },
    [refreshAuth, router],
  );

  // 登录页全屏显示
  if (pathname === '/login') {
    return (
      <AuthContext.Provider
        value={{ user, mode, demoSwitchEnabled, demoUsers, loading, refreshKey, switchDemoUser, refreshAuth }}
      >
        {children}
      </AuthContext.Provider>
    );
  }

  return (
    <AuthContext.Provider
      value={{ user, mode, demoSwitchEnabled, demoUsers, loading, refreshKey, switchDemoUser, refreshAuth }}
    >
      <div className="min-h-screen flex bg-slate-50 text-slate-900">
        {/* 左侧导航栏 */}
        <aside className="w-60 shrink-0 bg-white border-r border-slate-200 flex flex-col sticky top-0 h-screen">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2.5">
            <div className={cn('w-8 h-8 rounded-lg text-white flex items-center justify-center shadow-sm', getPanelBadge(user?.role).iconBg)}>
              <Hexagon className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="font-semibold text-sm text-slate-900 leading-tight truncate">乐智蜂客户 CRM</div>
              <div className={cn('inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium mt-0.5', getPanelBadge(user?.role).cls)}>
                {getPanelBadge(user?.role).label}
              </div>
            </div>
          </div>

          <NavMenuList pathname={pathname} role={user?.role} />

          {/* 底部账号卡片、改密与退出登录 */}
          <div className="p-3 border-t border-slate-100 space-y-2.5 bg-slate-50/70">
            <div className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-white border border-slate-200 text-[11px] text-slate-600">
              {mode === 'postgres' ? (
                <>
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span className="truncate">本地 PostgreSQL 17</span>
                </>
              ) : mode === 'supabase' ? (
                <>
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span className="truncate">Supabase 安全模式</span>
                </>
              ) : (
                <>
                  <Database className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                  <span className="truncate">正式登录门禁 · 本地库</span>
                </>
              )}
            </div>

            {demoSwitchEnabled && demoUsers.length > 0 && (
              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-slate-500 px-1">
                  切换演示视角
                </label>
                <select
                  value={user?.id ?? ''}
                  disabled={switching}
                  onChange={(e) => switchDemoUser(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                >
                  {demoUsers.map((u) => (
                    <option key={u.id} value={u.id} disabled={!u.is_active}>
                      {u.full_name} · {ROLE_LABELS[u.role]}{u.is_active ? '' : ' (已停用)'}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {user && (
              <div className="space-y-2">
                <div className="flex items-center gap-2 px-1">
                  <div className="w-8 h-8 rounded-full bg-indigo-100 text-indigo-700 text-xs font-semibold flex items-center justify-center shrink-0">
                    {user.full_name.slice(0, 1)}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-800 truncate">{user.full_name}</div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {ROLE_LABELS[user.role]}
                      {user.department ? ` · ${user.department}` : ''}
                    </div>
                    {user.phone && (
                      <div className="text-[10px] font-mono text-slate-400 truncate">{user.phone}</div>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setPwdError(null);
                      setPwdSuccess(null);
                      setPwdModalOpen(true);
                    }}
                    className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                  >
                    <KeyRound className="w-3 h-3" /> 修改密码
                  </button>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg border border-rose-200 bg-rose-50/70 text-[11px] text-rose-700 hover:bg-rose-100"
                  >
                    <LogOut className="w-3 h-3" /> 退出登录
                  </button>
                </div>
              </div>
            )}
          </div>
        </aside>

        {/* 主内容区 */}
        <main className="flex-1 min-w-0 overflow-x-hidden flex flex-col">
          {/* 顶部全局快速查重搜索栏 */}
          <header className="sticky top-0 z-30 bg-white/90 backdrop-blur border-b border-slate-200 px-6 py-2.5 flex items-center justify-between gap-4">
            <div className="relative w-full max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={searchQuery}
                onFocus={() => setSearchOpen(true)}
                onBlur={() => setTimeout(() => setSearchOpen(false), 180)}
                onChange={(e) => { setSearchQuery(e.target.value); setSearchOpen(true); }}
                placeholder="全局查重搜索：输入企业名称 / 税号 / 本人客户手机号..."
                className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400"
              />
              {searchOpen && searchQuery.trim() && (
                <div className="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden z-50">
                  {searchHits.length === 0 ? (
                    <div className="px-4 py-3 text-xs text-slate-400 text-center">未找到匹配客户</div>
                  ) : (
                    searchHits.map((h) => (
                      <Link
                        key={h.id}
                        href={`/customers/${h.id}`}
                        onClick={() => { setSearchOpen(false); setSearchQuery(''); }}
                        className="px-4 py-2.5 hover:bg-indigo-50/50 border-b border-slate-100 last:border-0 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 truncate">{h.company_name}</div>
                          <div className="text-[11px] text-slate-400 font-mono truncate">
                            {h.credit_code || '无税号'} · {h.phone_masked || '无号码'}
                          </div>
                        </div>
                        <span className="shrink-0 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px]">
                          {h.owner_name ? `${h.owner_name}` : POOL_STATUS_LABELS[h.pool_status]}
                        </span>
                      </Link>
                    ))
                  )}
                </div>
              )}
            </div>
            <div className="text-[11px] text-slate-400 shrink-0 hidden sm:block">
              {user ? `当前登录：${user.full_name}（${ROLE_LABELS[user.role]}）` : ''}
            </div>
          </header>
          <div className="max-w-[1440px] w-full mx-auto px-6 py-6">{children}</div>
        </main>
      </div>

      {/* 修改个人密码弹窗 */}
      {pwdModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleChangePassword}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-sm shadow-xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2 font-semibold text-sm text-slate-900">
                <KeyRound className="w-4 h-4 text-indigo-600" /> 修改登录密码
              </div>
              <button
                type="button"
                onClick={() => setPwdModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              {pwdError && (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700">{pwdError}</div>
              )}
              {pwdSuccess && (
                <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700">{pwdSuccess}</div>
              )}
              <label className="block space-y-1">
                <span className="text-slate-600">当前密码</span>
                <input
                  type="password"
                  required
                  value={oldPassword}
                  onChange={(e) => setOldPassword(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-slate-600">新密码（6～64 位）</span>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-slate-600">确认新密码</span>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200"
                />
              </label>
            </div>
            <div className="px-5 py-3 border-t border-slate-100 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPwdModalOpen(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-600"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={pwdSaving}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium disabled:opacity-50"
              >
                {pwdSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                确认修改
              </button>
            </div>
          </form>
        </div>
      )}
    </AuthContext.Provider>
  );
}
