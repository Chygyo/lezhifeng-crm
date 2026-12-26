'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  Briefcase,
  FileSpreadsheet,
  Settings2,
  ShieldCheck,
  Database,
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
  Home,
  ChevronDown,
  ChevronRight,
  PanelLeftClose,
  PanelLeftOpen,
  PhoneCall,
} from 'lucide-react';
import { cn } from '@/lib/mask';
import { BrandLogo } from '@/components/BrandLogo';
import { OutboundProvider } from '@/components/outbound/OutboundContext';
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

interface NavItem {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
}

interface NavModule {
  key: string;
  label: string;
  icon: typeof Home;
  matchPrefixes: string[];
  items: NavItem[];
}

function getModulesForRole(role: AppRole | null | undefined): NavModule[] {
  if (role === 'boss') {
    return [
      {
        key: 'home',
        label: '首页',
        icon: Home,
        matchPrefixes: ['/'],
        items: [{ href: '/', label: '老板驾驶舱', icon: Crown }],
      },
      {
        key: 'commercial',
        label: '商机合同',
        icon: Briefcase,
        matchPrefixes: ['/opportunities', '/contracts', '/analytics', '/quote'],
        items: [
          { href: '/analytics', label: '经营分析报表', icon: BarChart3 },
          { href: '/contracts', label: '报价与合同', icon: FileText },
          { href: '/opportunities', label: '商机漏斗', icon: TrendingUp },
        ],
      },
      {
        key: 'customers',
        label: '客户与产品',
        icon: Users,
        matchPrefixes: ['/pool', '/subscriptions', '/customers', '/outbound'],
        items: [
          { href: '/pool', label: '客户池总览', icon: Users },
          { href: '/outbound', label: '智能外呼中心', icon: PhoneCall },
          { href: '/subscriptions', label: '订阅权益与群池', icon: Layers },
        ],
      },
      {
        key: 'risk',
        label: '风控授权',
        icon: Settings2,
        matchPrefixes: ['/admin/pool'],
        items: [{ href: '/admin/pool?tab=team', label: '团队与风控管理', icon: Settings2 }],
      },
    ];
  }
  if (role === 'admin') {
    return [
      {
        key: 'home',
        label: '首页',
        icon: Home,
        matchPrefixes: ['/'],
        items: [{ href: '/', label: '管理员管控台', icon: ShieldCheck }],
      },
      {
        key: 'customers',
        label: '客户与数据',
        icon: Users,
        matchPrefixes: ['/pool', '/import', '/subscriptions', '/customers', '/contracts', '/quote', '/outbound'],
        items: [
          { href: '/pool', label: '客户池维护', icon: Users },
          { href: '/outbound', label: '智能外呼中心', icon: PhoneCall },
          { href: '/import', label: 'AI 导表与模型', icon: FileSpreadsheet },
          { href: '/contracts', label: '报价与合同', icon: FileText },
          { href: '/subscriptions', label: '订阅与微信群池', icon: Layers },
        ],
      },
      {
        key: 'admin',
        label: '系统管理',
        icon: Settings2,
        matchPrefixes: ['/admin/pool'],
        items: [{ href: '/admin/pool', label: '公海与团队管理', icon: Settings2 }],
      },
    ];
  }
  if (role === 'sales_manager') {
    return [
      {
        key: 'home',
        label: '首页',
        icon: Home,
        matchPrefixes: ['/'],
        items: [
          { href: '/', label: '销售主管工作台', icon: LayoutDashboard },
          { href: '/tasks', label: '待办日程', icon: CheckSquare },
        ],
      },
      {
        key: 'customers',
        label: '客户管理',
        icon: Users,
        matchPrefixes: ['/pool', '/my-customers', '/import', '/customers', '/outbound'],
        items: [
          { href: '/pool', label: '公共客户池', icon: Users },
          { href: '/outbound', label: '智能外呼中心', icon: PhoneCall },
          { href: '/my-customers', label: '我的与团队客户库', icon: Briefcase },
          { href: '/import', label: '批量导表入池', icon: FileSpreadsheet },
        ],
      },
      {
        key: 'commercial',
        label: '商机合同',
        icon: Briefcase,
        matchPrefixes: ['/opportunities', '/contracts', '/analytics', '/quote'],
        items: [
          { href: '/opportunities', label: '商机漏斗', icon: TrendingUp },
          { href: '/contracts', label: '报价与合同', icon: FileText },
          { href: '/analytics', label: '团队业绩报表', icon: BarChart3 },
        ],
      },
      {
        key: 'team',
        label: '团队管理',
        icon: Settings2,
        matchPrefixes: ['/admin/pool'],
        items: [{ href: '/admin/pool', label: '团队池与调度管理', icon: ArrowLeftRight }],
      },
    ];
  }
  if (role === 'cs') {
    return [
      {
        key: 'home',
        label: '首页',
        icon: Home,
        matchPrefixes: ['/'],
        items: [
          { href: '/', label: '工作台', icon: LayoutDashboard },
          { href: '/tasks', label: '交付待办', icon: CheckSquare },
        ],
      },
      {
        key: 'delivery',
        label: '交付与客户',
        icon: Layers,
        matchPrefixes: ['/pool', '/customers'],
        items: [
          { href: '/pool', label: '客户池查询', icon: Users },
        ],
      },
    ];
  }
  if (role === 'finance') {
    return [
      {
        key: 'home',
        label: '首页',
        icon: Home,
        matchPrefixes: ['/'],
        items: [{ href: '/', label: '工作台', icon: LayoutDashboard }],
      },
      {
        key: 'finance',
        label: '财务与回款',
        icon: FileText,
        matchPrefixes: ['/contracts', '/analytics', '/quote'],
        items: [
          { href: '/contracts', label: '报价与合同', icon: FileText },
          { href: '/analytics', label: '营收分析报表', icon: BarChart3 },
        ],
      },
    ];
  }
  return [
    {
      key: 'home',
      label: '首页',
      icon: Home,
      matchPrefixes: ['/'],
      items: [
        { href: '/', label: '销售工作台', icon: LayoutDashboard },
        { href: '/tasks', label: '待办日程', icon: CheckSquare },
      ],
    },
    {
      key: 'customers',
      label: '客户管理',
      icon: Users,
      matchPrefixes: ['/pool', '/my-customers', '/customers', '/outbound'],
      items: [
        { href: '/pool', label: '公共客户池', icon: Users },
        { href: '/outbound', label: '智能外呼中心', icon: PhoneCall },
        { href: '/my-customers', label: '我的客户库', icon: Briefcase },
      ],
    },
    {
      key: 'commercial',
      label: '商机合同',
      icon: Briefcase,
      matchPrefixes: ['/opportunities', '/contracts', '/analytics', '/quote'],
      items: [
        { href: '/opportunities', label: '商机漏斗', icon: TrendingUp },
        { href: '/contracts', label: '报价与合同', icon: FileText },
        { href: '/analytics', label: '个人业绩报表', icon: BarChart3 },
      ],
    },
  ];
}

function matchPathPrefix(pathname: string, prefix: string): boolean {
  if (prefix === '/') return pathname === '/';
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function isHrefActive(pathname: string, href: string): boolean {
  const [itemPath] = href.split('?');
  if (itemPath === '/') return pathname === '/';
  if (itemPath === '/pool' && matchPathPrefix(pathname, '/customers')) return true;
  return matchPathPrefix(pathname, itemPath);
}

function findActiveModule(pathname: string, modules: NavModule[]): NavModule {
  for (const mod of modules) {
    if (mod.key === 'home') continue;
    if (mod.matchPrefixes.some((p) => matchPathPrefix(pathname, p))) {
      return mod;
    }
  }
  // 首页或 /tasks 归属 home 模块
  return modules[0];
}

const SIDEBAR_STORAGE_KEY = 'zsy_sidebar_collapsed';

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

  // 搜索状态
  const [searchQuery, setSearchQuery] = useState('');
  const [searchHits, setSearchHits] = useState<GlobalSearchHit[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);

  // 侧边栏折叠状态（默认全部展开，用户可按需收起分组）
  const [collapsed, setCollapsed] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  // 右上角用户下拉
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement | null>(null);

  // 个人改密弹窗状态
  const [pwdModalOpen, setPwdModalOpen] = useState(false);
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwdSaving, setPwdSaving] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdSuccess, setPwdSuccess] = useState<string | null>(null);

  const modules = useMemo(() => getModulesForRole(user?.role), [user?.role]);
  const activeModule = useMemo(() => findActiveModule(pathname, modules), [pathname, modules]);
  const allModuleItems = useMemo(() => modules.flatMap((m) => m.items), [modules]);

  // 初始化侧栏收起状态
  useEffect(() => {
    try {
      const saved = localStorage.getItem(SIDEBAR_STORAGE_KEY);
      if (saved === '1') setCollapsed(true);
    } catch {
      // ignore storage errors
    }
  }, []);

  // 点击外部或按 Esc 关闭用户下拉
  useEffect(() => {
    if (!userMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setUserMenuOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [userMenuOpen]);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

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
      router.replace('/login');
    }
  }, [loading, user, pathname, router]);

  const handleLogout = async () => {
    setUserMenuOpen(false);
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
          setUserMenuOpen(false);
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
      <div className="min-h-screen flex flex-col bg-[#f0f5f9] text-[#1e293b]">
        {/* 顶部深海蓝主导航栏（精简为品牌 Logo + 全局查重搜索 + 账号菜单） */}
        <header className="sticky top-0 z-40 h-16 bg-[#122a4d] text-white border-b border-white/10 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center min-w-0 h-full">
            <Link
              href="/"
              className={cn(
                'h-full flex items-center justify-center shrink-0 px-3 transition-all',
                collapsed ? 'w-[68px]' : 'w-[200px] lg:w-[220px]',
              )}
              title="智算盈 CRM"
            >
              <BrandLogo
                className={cn(
                  'select-none transition-all',
                  collapsed ? 'w-[48px] h-auto' : 'h-[44px] w-auto',
                )}
              />
            </Link>
          </div>

          {/* 右侧查重搜索与账号菜单 */}
          <div className="flex items-center gap-3 pr-4 lg:pr-5 shrink-0">
            <div className="relative hidden md:block w-64 lg:w-80">
              <Search className="w-4 h-4 text-[#9eb4d1] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={searchQuery}
                onFocus={() => setSearchOpen(true)}
                onBlur={() => setTimeout(() => setSearchOpen(false), 180)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchOpen(true);
                }}
                placeholder="查重：企业名称 / 税号 / 手机号"
                className="w-full pl-9 pr-3.5 py-2 text-[14px] rounded-md bg-white/10 border border-white/15 text-white placeholder:text-[#9eb4d1] focus:bg-white focus:text-slate-900 focus:placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#3f8cff]/40 transition-colors"
              />
              {searchOpen && searchQuery.trim() && (
                <div className="absolute right-0 w-80 lg:w-96 mt-1.5 bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden z-50 text-slate-900">
                  {searchHits.length === 0 ? (
                    <div className="px-4 py-3 text-xs text-slate-400 text-center">未找到匹配客户</div>
                  ) : (
                    searchHits.map((h) => (
                      <Link
                        key={h.id}
                        href={`/customers/${h.id}`}
                        onClick={() => {
                          setSearchOpen(false);
                          setSearchQuery('');
                        }}
                        className="px-4 py-2.5 hover:bg-[#eef5ff] border-b border-slate-100 last:border-0 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 truncate">{h.company_name}</div>
                          <div className="text-[13px] text-slate-400 font-mono truncate">
                            {h.credit_code || '无税号'} · {h.phone_masked || '无号码'}
                          </div>
                        </div>
                        <span className="shrink-0 px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[12px]">
                          {h.owner_name ? `${h.owner_name}` : POOL_STATUS_LABELS[h.pool_status]}
                        </span>
                      </Link>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* 账号下拉菜单 */}
            <div ref={userMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setUserMenuOpen((v) => !v)}
                className="inline-flex items-center gap-2 px-2 py-1 rounded-full hover:bg-white/10 transition-colors"
              >
                <span className="w-8 h-8 rounded-full bg-[#3f8cff] text-white text-xs font-semibold flex items-center justify-center ring-2 ring-white/25 shrink-0">
                  {user ? user.full_name.slice(0, 1) : 'U'}
                </span>
                <span className="text-[14px] font-medium text-white hidden sm:inline max-w-[120px] truncate">
                  {user?.full_name || '未登录'}
                </span>
                <ChevronDown
                  className={cn(
                    'w-3.5 h-3.5 text-[#b8cbe3] transition-transform',
                    userMenuOpen && 'rotate-180',
                  )}
                />
              </button>

              {userMenuOpen && (
                <div className="absolute right-0 mt-2 w-72 bg-white rounded-xl border border-slate-200 shadow-2xl overflow-hidden z-50 text-slate-800">
                  {user && (
                    <div className="px-4 py-3 border-b border-slate-100 bg-[#f7f9fc] flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-[#dbe9ff] text-[#2573e8] text-sm font-semibold flex items-center justify-center shrink-0">
                        {user.full_name.slice(0, 1)}
                      </div>
                      <div className="min-w-0">
                        <div className="text-[14px] font-semibold text-slate-900 truncate">{user.full_name}</div>
                        <div className="text-[13px] text-slate-500 truncate">
                          {ROLE_LABELS[user.role]}
                          {user.department ? ` · ${user.department}` : ''}
                        </div>
                        {user.phone && (
                          <div className="text-[12px] font-mono text-slate-400 truncate mt-0.5">{user.phone}</div>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="p-3 space-y-2.5 text-xs">
                    <div className="flex items-center gap-2 px-3 py-2 rounded-md bg-slate-50 border border-slate-200/80 text-[13px] text-slate-600">
                      {mode === 'postgres' ? (
                        <>
                          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span className="truncate">本地 PostgreSQL 17</span>
                        </>
                      ) : mode === 'supabase' ? (
                        <>
                          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span className="truncate">Supabase 安全模式</span>
                        </>
                      ) : (
                        <>
                          <Database className="w-4 h-4 text-[#3f8cff] shrink-0" />
                          <span className="truncate">正式登录门禁 · 本地库</span>
                        </>
                      )}
                    </div>

                    {demoSwitchEnabled && demoUsers.length > 0 && (
                      <div className="space-y-1">
                        <label className="block text-[13px] font-medium text-slate-500 px-0.5">
                          切换演示视角
                        </label>
                        <select
                          value={user?.id ?? ''}
                          disabled={switching}
                          onChange={(e) => switchDemoUser(e.target.value)}
                          className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#3f8cff]/20 focus:border-[#3f8cff]"
                        >
                          {demoUsers.map((u) => (
                            <option key={u.id} value={u.id} disabled={!u.is_active}>
                              {u.full_name} · {ROLE_LABELS[u.role]}{u.is_active ? '' : ' (已停用)'}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div className="pt-1 border-t border-slate-100 space-y-1">
                      <button
                        type="button"
                        onClick={() => {
                          setUserMenuOpen(false);
                          setPwdError(null);
                          setPwdSuccess(null);
                          setPwdModalOpen(true);
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-slate-700 hover:bg-[#eef5ff] hover:text-[#2573e8] transition-colors"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>修改登录密码</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleLogout}
                        className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-rose-600 hover:bg-rose-50 transition-colors"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>退出登录</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* 主体区域：左侧深蓝侧栏 + 右侧浅灰画布 */}
        <div className="flex-1 flex min-w-0">
          <aside
            className={cn(
              'sticky top-16 h-[calc(100vh-4rem)] shrink-0 bg-[#122a4d] text-[#b8cbe3] flex flex-col justify-between transition-all duration-200 border-r border-white/5',
              collapsed ? 'w-[68px]' : 'w-[220px]',
            )}
          >
            {/* 菜单列表：左侧统一展示当前角色全部菜单，默认全展开一键直达 */}
            <div className="flex-1 overflow-y-auto py-3">
              {collapsed ? (
                <div className="flex flex-col items-center gap-1.5 px-2">
                  {allModuleItems.map((item) => {
                    const Icon = item.icon;
                    const active = isHrefActive(pathname, item.href);
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        title={item.label}
                        className={cn(
                          'w-10 h-10 rounded-lg flex items-center justify-center transition-colors',
                          active
                            ? 'bg-[#3f8cff] text-white shadow-sm'
                            : 'text-[#b8cbe3] hover:bg-white/10 hover:text-white',
                        )}
                      >
                        <Icon className="w-4 h-4" />
                      </Link>
                    );
                  })}
                </div>
              ) : (
                <nav className="space-y-1.5">
                  {modules.map((mod) => {
                    const ModIcon = mod.icon;
                    const isActiveGroup = activeModule?.key === mod.key;
                    const isExpanded = !collapsedGroups[mod.key];
                    return (
                      <div key={mod.key}>
                        <button
                          type="button"
                          onClick={() =>
                            setCollapsedGroups((prev) => ({
                              ...prev,
                              [mod.key]: !prev[mod.key],
                            }))
                          }
                          className={cn(
                            'w-full px-4 py-2.5 flex items-center justify-between text-[15px] font-semibold border-y transition-colors',
                            isActiveGroup
                              ? 'bg-[#08162c] border-white/10 text-white shadow-[inset_3px_0_0_#3f8cff]'
                              : 'bg-[#0a1a33] border-white/[0.06] text-[#dce8f8] hover:bg-[#071326] hover:text-white',
                          )}
                        >
                          <span className="inline-flex items-center gap-2.5 min-w-0">
                            <ModIcon
                              className={cn(
                                'w-[18px] h-[18px] shrink-0',
                                isActiveGroup ? 'text-[#5fa1ff]' : 'text-[#89a6cc]',
                              )}
                            />
                            <span className="truncate">{mod.label}</span>
                          </span>
                          {isExpanded ? (
                            <ChevronDown className="w-4 h-4 shrink-0 opacity-85" />
                          ) : (
                            <ChevronRight className="w-4 h-4 shrink-0 opacity-70" />
                          )}
                        </button>

                        {isExpanded && (
                          <div className="py-1.5 space-y-0.5">
                            {mod.items.map((item) => {
                              const ItemIcon = item.icon;
                              const active = isHrefActive(pathname, item.href);
                              return (
                                <Link
                                  key={item.href}
                                  href={item.href}
                                  className={cn(
                                    'mx-2.5 my-0.5 pl-4 pr-3 py-2.5 rounded-md flex items-center gap-2.5 text-[14px] transition-colors',
                                    active
                                      ? 'bg-[#3f8cff] text-white font-medium shadow-sm'
                                      : 'text-[#b8cbe3] hover:bg-white/10 hover:text-white',
                                  )}
                                >
                                  <ItemIcon className="w-4 h-4 shrink-0 opacity-90" />
                                  <span className="truncate">{item.label}</span>
                                </Link>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </nav>
              )}
            </div>

            {/* 底部收起/展开按钮 */}
            <div className="pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={toggleCollapsed}
                title={collapsed ? '展开侧边栏' : '收起侧边栏'}
                className="mx-2.5 mb-3 w-[calc(100%-20px)] py-2.5 rounded border border-[#3a557c] bg-[#122a4d] hover:bg-[#1b3966] text-[#cbd8ea] hover:text-white text-[13px] flex items-center justify-center gap-1.5 transition-colors"
              >
                {collapsed ? (
                  <PanelLeftOpen className="w-3.5 h-3.5" />
                ) : (
                  <>
                    <PanelLeftClose className="w-3.5 h-3.5" />
                    <span>收起</span>
                  </>
                )}
              </button>
            </div>
          </aside>

          {/* 主内容区 */}
          <main className="flex-1 min-w-0 overflow-x-hidden bg-[#f0f5f9]">
            <div className="max-w-[1600px] w-full mx-auto px-5 lg:px-6 py-5 lg:py-6">
              <OutboundProvider>{children}</OutboundProvider>
            </div>
          </main>
        </div>
      </div>

      {/* 修改个人密码弹窗 */}
      {pwdModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleChangePassword}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-md shadow-xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2 font-semibold text-base text-slate-900">
                <KeyRound className="w-4 h-4 text-[#3f8cff]" /> 修改登录密码
              </div>
              <button
                type="button"
                onClick={() => setPwdModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-3.5 text-xs">
              {pwdError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700">{pwdError}</div>
              )}
              {pwdSuccess && (
                <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700">{pwdSuccess}</div>
              )}
              <label className="block space-y-1.5">
                <span className="text-slate-600">当前密码</span>
                <input
                  type="password"
                  required
                  value={oldPassword}
                  onChange={(e) => setOldPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 focus:outline-none focus:border-[#3f8cff]"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-slate-600">新密码（6～64 位）</span>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 focus:outline-none focus:border-[#3f8cff]"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-slate-600">确认新密码</span>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 focus:outline-none focus:border-[#3f8cff]"
                />
              </label>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPwdModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-600"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={pwdSaving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#3f8cff] hover:bg-[#2573e8] text-white text-xs font-medium disabled:opacity-50"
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
