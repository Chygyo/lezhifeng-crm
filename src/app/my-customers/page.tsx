'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Copy,
  MessageSquarePlus,
  Undo2,
  ShieldCheck,
  Search,
  Clock,
  Users,
  ArrowLeftRight,
  Lock,
  Unlock,
  Download,
  MoreHorizontal,
  ChevronDown,
  FileText,
  TrendingUp,
  PhoneCall,
} from 'lucide-react';
import { useAuth } from '@/components/AppShell';
import { useOutbound } from '@/components/outbound/OutboundContext';
import { IntendedProductTagEditor } from '@/components/IntendedProductTags';
import { PaginationBar } from '@/components/PaginationBar';
import { FollowupDrawer } from '@/components/my-customers/FollowupDrawer';
import { ReleaseModal } from '@/components/my-customers/ReleaseModal';
import { cn, formatDate } from '@/lib/mask';
import {
  formatTierLabel,
  INTENDED_PRODUCTS,
  MANUAL_CUSTOMER_STAGES,
  ROLE_LABELS,
  STAGE_LABELS,
  TIER_LABELS,
  TIER_ORDER,
  type AppRole,
  type CustomerStage,
  type CustomerTier,
  type MyCustomerItem,
  type TeamQuotaSummary,
} from '@/lib/types';

const PAGE_SIZE = 15;

export default function MyCustomersPage() {
  const { user, refreshKey } = useAuth();
  const { dialCustomer } = useOutbound();
  const canViewTeam = Boolean(user && ['boss', 'admin', 'sales_manager'].includes(user.role));
  const [viewScope, setViewScope] = useState<'mine' | 'team'>('mine');
  const [ownerFilter, setOwnerFilter] = useState<string>('');
  const [items, setItems] = useState<MyCustomerItem[]>([]);
  const [summary, setSummary] = useState({
    hold_count: 0,
    protected_count: 0,
    warning_count: 0,
    max_hold_count: 50,
    by_stage: {} as Record<string, number>,
  });
  const [teamSummary, setTeamSummary] = useState<TeamQuotaSummary | null>(null);
  const [teamMembers, setTeamMembers] = useState<
    Array<{ user_id: string; full_name: string; role: AppRole; hold_count: number; max_hold_count: number }>
  >([]);
  const [reassignTargets, setReassignTargets] = useState<MyCustomerItem[]>([]);
  const [reassignOwnerId, setReassignOwnerId] = useState('');
  const [stage, setStage] = useState<string>('all');
  const [onlyWarning, setOnlyWarning] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [sort, setSort] = useState<'reclaim_asc' | 'last_follow_desc' | 'tier_asc'>('reclaim_asc');
  const [tierFilter, setTierFilter] = useState<string>('');
  const [productFilter, setProductFilter] = useState<string>('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [followupTarget, setFollowupTarget] = useState<MyCustomerItem | null>(null);
  const [releaseTargets, setReleaseTargets] = useState<MyCustomerItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2800);
  }, []);

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`已复制${label}：${text}`);
    } catch {
      showToast('复制失败，请手动选中');
    }
  };

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('only_warning') === 'true') {
        setOnlyWarning(true);
      }
      if (sp.get('scope') === 'team') {
        setViewScope('team');
      }
      const oid = sp.get('owner_id');
      if (oid) {
        setOwnerFilter(oid);
        setViewScope('team');
      }
    }
  }, []);

  // 点击外部关闭「更多」下拉菜单
  useEffect(() => {
    if (!openMenuId) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setOpenMenuId(null);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [openMenuId]);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const sp = new URLSearchParams();
      sp.set('stage', stage);
      sp.set('sort', sort);
      if (viewScope === 'team' && canViewTeam) sp.set('scope', 'team');
      if (viewScope === 'team' && ownerFilter) sp.set('owner_id', ownerFilter);
      if (onlyWarning) sp.set('only_warning', 'true');
      if (keyword.trim()) sp.set('keyword', keyword.trim());

      const res = await fetch(`/api/my-customers?${sp.toString()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const json = (await res.json()) as {
        items: MyCustomerItem[];
        summary: typeof summary;
        team_summary?: TeamQuotaSummary | null;
        team_members_options?: typeof teamMembers;
      };
      setItems(json.items);
      setSummary(json.summary);
      setTeamSummary(json.team_summary ?? null);
      setTeamMembers(json.team_members_options ?? []);
      setSelectedIds([]);
    } finally {
      setLoading(false);
    }
  }, [stage, sort, onlyWarning, keyword, viewScope, ownerFilter, canViewTeam]);

  useEffect(() => {
    setPage(1);
  }, [stage, sort, onlyWarning, keyword, viewScope, ownerFilter, tierFilter, productFilter]);

  useEffect(() => {
    fetchData();
  }, [fetchData, refreshKey]);

  const handleTierChange = async (cust: MyCustomerItem, newTier: CustomerTier | null) => {
    const res = await fetch(`/api/my-customers/${cust.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tier: newTier }),
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.ok) {
      showToast(`已将「${cust.company_name}」意向度更新为「${formatTierLabel(newTier)}」`);
      fetchData();
    } else {
      showToast(json.message || '意向度更新失败');
    }
  };

  const handleIntendedProductsChange = async (cust: MyCustomerItem, nextProducts: string[]) => {
    const prevProducts = cust.intended_products;
    setItems((prev) =>
      prev.map((item) => (item.id === cust.id ? { ...item, intended_products: nextProducts } : item)),
    );
    const res = await fetch(`/api/my-customers/${cust.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ intended_products: nextProducts }),
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.ok) {
      showToast(
        nextProducts.length > 0
          ? `已更新「${cust.company_name}」意向产品标签`
          : `已清空「${cust.company_name}」意向产品标签`,
      );
    } else {
      setItems((prev) =>
        prev.map((item) => (item.id === cust.id ? { ...item, intended_products: prevProducts } : item)),
      );
      showToast(json.message || '意向产品标签更新失败');
    }
  };

  const handleStageChange = async (cust: MyCustomerItem, newStage: CustomerStage) => {
    if (newStage === 'won') {
      showToast('「赢单成交」不可主动选择，需签约合同并登记回款后自动变更');
      return;
    }
    const res = await fetch(`/api/my-customers/${cust.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stage: newStage }),
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.ok) {
      showToast(
        ['demo', 'trial', 'negotiation'].includes(newStage)
          ? `已更新阶段为「${STAGE_LABELS[newStage]}」，已自动同步至商机漏斗`
          : `已更新阶段为「${STAGE_LABELS[newStage]}」（已同步在途商机）`,
      );
      fetchData();
    } else {
      showToast(json.message || '阶段更新失败');
    }
  };

  const handleToggleProtect = async (cust: MyCustomerItem) => {
    setOpenMenuId(null);
    const protect = cust.pool_status !== 'protected';
    const res = await fetch('/api/pool/protect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_id: cust.id,
        protect,
        reason: protect ? '主管重点保护加锁' : '主管解除重点保护',
      }),
    });
    const json = (await res.json()) as { message?: string };
    showToast(res.ok ? (protect ? '已加锁重点保护' : '已解除重点保护') : json.message || '操作失败');
    if (res.ok) fetchData();
  };

  const handleReassignConfirm = async () => {
    if (reassignTargets.length === 0 || !reassignOwnerId) return;
    const res = await fetch('/api/pool/assign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_ids: reassignTargets.map((t) => t.id),
        target_owner_id: reassignOwnerId,
        reason: '客户库内主管转派',
      }),
    });
    const json = (await res.json()) as { summary?: { succeeded: number }; message?: string };
    showToast(res.ok ? `已转派 ${json.summary?.succeeded ?? 0} 家客户` : json.message || '转派失败');
    setReassignTargets([]);
    setReassignOwnerId('');
    if (res.ok) fetchData();
  };

  const holdRatio =
    summary.max_hold_count > 0
      ? Math.min(Math.round((summary.hold_count / summary.max_hold_count) * 100), 100)
      : 0;

  const filteredItems = useMemo(() => {
    return items.filter((i) => {
      if (tierFilter === 'none' && i.tier) return false;
      if (tierFilter && tierFilter !== 'none' && i.tier !== tierFilter) return false;
      if (productFilter === 'none') {
        const clean = i.intended_products.filter((p) => p.trim() && p !== '待挖掘');
        if (clean.length > 0) return false;
      } else if (productFilter) {
        if (!i.intended_products.includes(productFilter)) return false;
      }
      return true;
    });
  }, [items, tierFilter, productFilter]);

  const paginatedItems = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filteredItems.slice(start, start + PAGE_SIZE);
  }, [filteredItems, page]);

  const releasablePageItems = useMemo(
    () => paginatedItems.filter((i) => i.pool_status === 'claimed'),
    [paginatedItems],
  );
  const allPageSelected =
    releasablePageItems.length > 0 && releasablePageItems.every((i) => selectedIds.includes(i.id));

  const toggleAllPage = () => {
    if (allPageSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(releasablePageItems.map((i) => i.id));
    }
  };

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const activeStageLabel = (
    [
      ['all', '全部客户'],
      ['lead', '初步接洽'],
      ['demo', '需求演示'],
      ['trial', '产品试用'],
      ['negotiation', '报价谈判'],
      ['won', '赢单成交'],
    ] as const
  ).find(([k]) => k === stage)?.[1] ?? '全部客户';

  return (
    <div className="space-y-4">
      {toast && (
        <div className="fixed top-20 right-6 z-50 px-4 py-2.5 rounded-lg bg-[#122a4d] text-white text-xs shadow-xl border border-white/10">
          {toast}
        </div>
      )}

      {/* 预警提示条（如有超期/将回收客户） */}
      {summary.warning_count > 0 && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-800">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>
              你有 <strong>{summary.warning_count}</strong> 家客户即将或已经超过首跟/回访期限，若不及时写跟进将自动退回公共客户池。
            </span>
          </div>
          <button
            type="button"
            onClick={() => setOnlyWarning((v) => !v)}
            className="px-3 py-1 rounded bg-rose-600 text-white font-medium hover:bg-rose-700"
          >
            {onlyWarning ? '显示全部客户' : '一键筛出预警客户'}
          </button>
        </div>
      )}

      {/* 主白卡容器（复刻第二套模板结构） */}
      <div className="bg-white rounded-xl border border-[#e5ebf3] shadow-[0_1px_3px_rgba(18,42,77,0.04)] flex flex-col">
        {/* 1. 顶部下划线 Tab 栏 + 右侧视图切换与额度条 */}
        <div className="px-5 pt-3.5 border-b border-[#edf1f7] flex flex-wrap items-end justify-between gap-3">
          <div className="flex items-center gap-6 overflow-x-auto">
            {(
              [
                ['all', '全部'],
                ['lead', '初步接洽'],
                ['demo', '需求演示'],
                ['trial', '产品试用'],
                ['negotiation', '报价谈判'],
                ['won', '赢单成交'],
              ] as const
            ).map(([key, label]) => {
              const active = stage === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStage(key)}
                  className={cn(
                    'pb-3.5 text-[15px] whitespace-nowrap border-b-2 transition-colors',
                    active
                      ? 'border-[#3f8cff] text-[#3f8cff] font-semibold'
                      : 'border-transparent text-slate-500 hover:text-slate-800',
                  )}
                >
                  {label}
                  <span className={cn('ml-1 text-[13px]', active ? 'text-[#3f8cff]' : 'text-slate-400')}>
                    ({summary.by_stage[key] ?? 0})
                  </span>
                </button>
              );
            })}
          </div>

          <div className="pb-3 flex flex-wrap items-center gap-3.5 text-xs">
            {/* 持有额度进度条 */}
            <div className="flex items-center gap-2.5 text-[13px] text-slate-500">
              <span>
                {viewScope === 'team' && teamSummary && !ownerFilter ? (
                  <>
                    团队容量：
                    <strong className="text-[#2573e8] font-semibold mx-0.5">
                      {teamSummary.team_total_hold_count}
                    </strong>
                    /{teamSummary.team_total_max_hold}
                  </>
                ) : (
                  <>
                    持有额度：
                    <strong className="text-[#2573e8] font-semibold mx-0.5">{summary.hold_count}</strong>
                    /{summary.max_hold_count > 0 ? summary.max_hold_count : '不限'}
                  </>
                )}
              </span>
              <div className="w-24 h-2 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className={cn(
                    'h-full rounded-full transition-all',
                    holdRatio >= 90 ? 'bg-rose-500' : holdRatio >= 70 ? 'bg-amber-500' : 'bg-[#3f8cff]',
                  )}
                  style={{ width: `${holdRatio}%` }}
                />
              </div>
              <span className="inline-flex items-center gap-1 text-emerald-600 font-medium">
                <ShieldCheck className="w-4 h-4" />
                保护 {summary.protected_count}
              </span>
            </div>

            {canViewTeam && (
              <div className="inline-flex rounded-lg border border-[#dce4ef] bg-[#f7f9fc] p-0.5 text-[13px]">
                <button
                  type="button"
                  onClick={() => {
                    setViewScope('mine');
                    setOwnerFilter('');
                  }}
                  className={cn(
                    'px-3 py-1.5 rounded-md font-medium transition-colors',
                    viewScope === 'mine' ? 'bg-[#3f8cff] text-white' : 'text-slate-600 hover:text-slate-900',
                  )}
                >
                  我的客户库
                </button>
                <button
                  type="button"
                  onClick={() => setViewScope('team')}
                  className={cn(
                    'px-3 py-1.5 rounded-md font-medium transition-colors',
                    viewScope === 'team' ? 'bg-[#3f8cff] text-white' : 'text-slate-600 hover:text-slate-900',
                  )}
                >
                  团队客户库{teamSummary ? ` (${teamSummary.team_total_hold_count})` : ''}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* 2. 筛选与操作工具栏 */}
        <div className="px-5 py-4 border-b border-[#f0f4f8] flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            {viewScope === 'team' && teamMembers.length > 0 && (
              <div className="inline-flex items-center h-9 rounded-lg border border-[#dce4ef] bg-white hover:border-[#b7d3ff] focus-within:border-[#3f8cff] focus-within:ring-2 focus-within:ring-[#3f8cff]/15 transition-all overflow-hidden">
                <span className="h-full inline-flex items-center pl-3 pr-2.5 text-[13px] text-slate-500 bg-[#f8fafc] border-r border-[#edf1f7] select-none whitespace-nowrap">
                  成员
                </span>
                <select
                  value={ownerFilter}
                  onChange={(e) => setOwnerFilter(e.target.value)}
                  className="h-full pl-2.5 bg-transparent text-[14px] text-slate-800 focus:outline-none cursor-pointer"
                >
                  <option value="">全部</option>
                  {teamMembers.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.full_name}（{m.hold_count}/{m.max_hold_count}）
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="inline-flex items-center h-9 rounded-lg border border-[#dce4ef] bg-white hover:border-[#b7d3ff] focus-within:border-[#3f8cff] focus-within:ring-2 focus-within:ring-[#3f8cff]/15 transition-all overflow-hidden">
              <span className="h-full inline-flex items-center pl-3 pr-2.5 text-[13px] text-slate-500 bg-[#f8fafc] border-r border-[#edf1f7] select-none whitespace-nowrap">
                意向度
              </span>
              <select
                value={tierFilter}
                onChange={(e) => setTierFilter(e.target.value)}
                className="h-full pl-2.5 bg-transparent text-[14px] text-slate-800 focus:outline-none cursor-pointer"
              >
                <option value="">全部</option>
                {TIER_ORDER.map((t) => (
                  <option key={t} value={t}>
                    {TIER_LABELS[t]}
                  </option>
                ))}
                <option value="none">未评估</option>
              </select>
            </div>

            <div className="inline-flex items-center h-9 rounded-lg border border-[#dce4ef] bg-white hover:border-[#b7d3ff] focus-within:border-[#3f8cff] focus-within:ring-2 focus-within:ring-[#3f8cff]/15 transition-all overflow-hidden">
              <span className="h-full inline-flex items-center pl-3 pr-2.5 text-[13px] text-slate-500 bg-[#f8fafc] border-r border-[#edf1f7] select-none whitespace-nowrap">
                产品
              </span>
              <select
                value={productFilter}
                onChange={(e) => setProductFilter(e.target.value)}
                className="h-full pl-2.5 bg-transparent text-[14px] text-slate-800 focus:outline-none cursor-pointer"
              >
                <option value="">全部</option>
                {INTENDED_PRODUCTS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
                <option value="none">待挖掘 / 暂无</option>
              </select>
            </div>

            <div className="inline-flex items-center h-9 rounded-lg border border-[#dce4ef] bg-white hover:border-[#b7d3ff] focus-within:border-[#3f8cff] focus-within:ring-2 focus-within:ring-[#3f8cff]/15 transition-all overflow-hidden">
              <span className="h-full inline-flex items-center pl-3 pr-2.5 text-[13px] text-slate-500 bg-[#f8fafc] border-r border-[#edf1f7] select-none whitespace-nowrap">
                排序
              </span>
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as typeof sort)}
                className="h-full pl-2.5 bg-transparent text-[14px] text-slate-800 focus:outline-none cursor-pointer"
              >
                <option value="reclaim_asc">按回收倒计时升序</option>
                <option value="last_follow_desc">按最近跟进倒序</option>
                <option value="tier_asc">按意向度 高→低</option>
              </select>
            </div>

            <div className="relative">
              <input
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') fetchData();
                }}
                placeholder="搜企业名 / 联系人 / 手机号"
                className="h-9 w-64 pl-3 pr-9 text-xs rounded-lg border border-[#dce4ef] bg-white text-slate-700 placeholder:text-slate-400 focus:outline-none focus:border-[#3f8cff] focus:ring-2 focus:ring-[#3f8cff]/15"
              />
              <Search className="w-4 h-4 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>

            <button
              type="button"
              onClick={fetchData}
              className="h-9 px-4 rounded-lg bg-[#3f8cff] hover:bg-[#2573e8] text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
            >
              <Search className="w-4 h-4" />
              查询
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {selectedIds.length > 0 && canViewTeam && (
              <button
                type="button"
                onClick={() => setReassignTargets(items.filter((i) => selectedIds.includes(i.id)))}
                className="h-9 px-3.5 rounded-lg border border-[#bdd8ff] bg-[#eef5ff] text-[#2573e8] hover:bg-[#dbe9ff] text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
              >
                <ArrowLeftRight className="w-4 h-4" />
                批量转派 ({selectedIds.length})
              </button>
            )}
            {selectedIds.length > 0 && (
              <button
                type="button"
                onClick={() => setReleaseTargets(items.filter((i) => selectedIds.includes(i.id)))}
                className="h-9 px-3.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
              >
                <Undo2 className="w-4 h-4" />
                批量释放 ({selectedIds.length})
              </button>
            )}
            <a
              href={`/api/customers/export?scope=${viewScope === 'team' ? 'team_customers' : 'my_customers'}`}
              className="h-9 px-3.5 rounded-lg border border-[#dce4ef] bg-white text-slate-700 hover:border-[#b7d3ff] hover:text-[#2573e8] text-xs inline-flex items-center gap-1.5 transition-colors"
            >
              <Download className="w-4 h-4" />
              {viewScope === 'team' ? '导出团队客户' : '导出客户'}
            </a>
            <Link
              href="/pool"
              className="h-9 px-3.5 rounded-lg bg-[#3f8cff] hover:bg-[#2573e8] text-white text-xs font-medium inline-flex items-center gap-1.5 shadow-sm transition-colors"
            >
              <Users className="w-4 h-4" />
              从客户池选单
            </Link>
          </div>
        </div>

        {/* 3. 双蓝点分区标题 */}
        <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="relative inline-flex w-4 h-3.5 items-center shrink-0" aria-hidden="true">
              <span className="w-2.5 h-2.5 rounded-full bg-[#3f8cff]" />
              <span className="w-2.5 h-2.5 rounded-full bg-[#90beff]/80 -ml-1.5 mt-1" />
            </span>
            <h2 className="text-[16px] font-semibold text-slate-800">
              {canViewTeam && viewScope === 'team' ? '团队客户库' : '我的独立客户库'} · {activeStageLabel}
            </h2>
            <span className="text-[13px] text-slate-400">
              {canViewTeam && viewScope === 'team'
                ? '跨团队严格隔离 · 显示明文联系方式'
                : '独占私海 · 显示明文联系方式 · 已成交自动加锁免回收'}
            </span>
          </div>
          {onlyWarning && (
            <button
              type="button"
              onClick={() => setOnlyWarning(false)}
              className="text-[13px] text-rose-600 hover:underline font-medium"
            >
              取消预警筛选
            </button>
          )}
        </div>

        {/* 4. 上下双层结构化客户卡片列表 */}
        <div ref={menuContainerRef} className="px-5 pb-5 space-y-3.5 min-h-[260px]">
          {loading ? (
            <div className="py-16 text-center text-sm text-slate-400">加载我的客户库...</div>
          ) : filteredItems.length === 0 ? (
            <div className="py-16 text-center text-sm text-slate-400">
              {items.length === 0 ? '暂无符合条件的客户，去公共客户池选几家吧。' : '当前意向度/产品筛选下暂无客户'}
            </div>
          ) : (
            paginatedItems.map((c, idx) => {
              const ri = c.reclaim_info;
              const isChecked = selectedIds.includes(c.id);
              const seqNo = String((page - 1) * PAGE_SIZE + idx + 1).padStart(2, '0');
              const isProtected = ri.reason_type === 'exempt' || c.pool_status === 'protected';
              const isMenuOpen = openMenuId === c.id;

              return (
                <div
                  key={c.id}
                  className={cn(
                    'relative rounded-xl border px-5 py-4 transition-all',
                    isChecked
                      ? 'bg-[#f7fbff] border-[#3f8cff] shadow-[0_2px_10px_rgba(63,140,255,0.08)]'
                      : 'bg-white border-[#e5ebf3] hover:border-[#b7d3ff] hover:shadow-[0_2px_12px_rgba(63,140,255,0.09)]',
                  )}
                >
                  {/* 上层：企业身份 + 状态标签 + 决策操作 */}
                  <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3.5">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <input
                        type="checkbox"
                        disabled={c.pool_status !== 'claimed'}
                        checked={isChecked}
                        onChange={() => toggleOne(c.id)}
                        className="mt-1 w-[18px] h-[18px] rounded border-slate-300 text-[#3f8cff] focus:ring-[#3f8cff]/30 disabled:opacity-35 shrink-0"
                      />
                      <div className="min-w-0 flex-1 space-y-1.5">
                        {/* 第一行：序号 + 完整企业名 + 复制 + 意向度选择 + 自动回收状态胶囊 + 团队归属 */}
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="shrink-0 px-2 py-0.5 rounded-md bg-[#eef5ff] text-[#2573e8] text-[13px] font-semibold font-mono leading-tight">
                            {seqNo}
                          </span>
                          <Link
                            href={`/customers/${c.id}`}
                            title={c.company_name}
                            className="text-[16px] font-semibold text-slate-900 leading-snug hover:text-[#3f8cff] hover:underline"
                          >
                            {c.company_name}
                          </Link>
                          <button
                            type="button"
                            onClick={() => copyText(c.company_name, '企业名称')}
                            title="复制企业名称"
                            className="shrink-0 text-slate-400 hover:text-[#3f8cff]"
                          >
                            <Copy className="w-4 h-4" />
                          </button>
                          <select
                            value={c.tier ?? ''}
                            onChange={(e) =>
                              void handleTierChange(
                                c,
                                e.target.value ? (e.target.value as CustomerTier) : null,
                              )
                            }
                            title="点击直接修改意向度等级"
                            className={cn(
                              'select-pill shrink-0 h-7 pl-2.5 rounded-md text-[13px] font-semibold leading-none border cursor-pointer focus:outline-none focus:ring-1 focus:ring-[#3f8cff]',
                              c.tier === 'A'
                                ? 'bg-rose-50 text-rose-600 border-rose-200'
                                : c.tier === 'B'
                                  ? 'bg-amber-50 text-amber-600 border-amber-200'
                                  : c.tier === 'C'
                                    ? 'bg-sky-50 text-sky-600 border-sky-200'
                                    : c.tier === 'D'
                                      ? 'bg-slate-100 text-slate-500 border-slate-300'
                                      : 'bg-slate-50 text-slate-400 border-dashed border-slate-300',
                            )}
                          >
                            <option value="">未评估</option>
                            {TIER_ORDER.map((t) => (
                              <option key={t} value={t}>
                                {TIER_LABELS[t]}
                              </option>
                            ))}
                          </select>
                          {isProtected ? (
                            <span className="shrink-0 px-2.5 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 text-[13px] font-medium leading-tight inline-flex items-center gap-1">
                              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                              已保护免回收
                            </span>
                          ) : ri.is_overdue ? (
                            <span className="shrink-0 px-2.5 py-0.5 rounded-md bg-rose-50 border border-rose-200 text-rose-600 text-[13px] font-semibold leading-tight inline-flex items-center gap-1">
                              <Clock className="w-3.5 h-3.5 shrink-0" />
                              已超期待回收
                            </span>
                          ) : ri.is_warning ? (
                            <span className="shrink-0 px-2.5 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-700 text-[13px] font-semibold leading-tight inline-flex items-center gap-1">
                              <Clock className="w-3.5 h-3.5 shrink-0" />
                              将回收 · 剩 {ri.days_left} 天
                            </span>
                          ) : (
                            <span className="shrink-0 px-2.5 py-0.5 rounded-md bg-[#eef5ff] text-[#2573e8] text-[13px] font-medium leading-tight inline-flex items-center gap-1">
                              <Clock className="w-3.5 h-3.5 shrink-0" />
                              剩 {ri.days_left ?? '--'} 天回收
                            </span>
                          )}
                          {viewScope === 'team' && c.owner_name && (
                            <span className="shrink-0 px-2.5 py-0.5 rounded-md bg-violet-50 border border-violet-200 text-violet-700 text-[13px] font-medium leading-tight">
                              负责：{c.owner_name}
                            </span>
                          )}
                        </div>

                        {/* 第二行：统一社会信用代码 + 所属分池 */}
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-slate-500">
                          <span className="inline-flex items-center gap-1.5">
                            <span className="text-slate-400">统一社会信用代码：</span>
                            <span className="font-mono text-slate-700">{c.credit_code || '待补全'}</span>
                            {c.credit_code && (
                              <button
                                type="button"
                                onClick={() => copyText(c.credit_code!, '统一社会信用代码')}
                                title="复制税号"
                                className="text-slate-400 hover:text-[#3f8cff]"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </span>
                          <span className="text-slate-300">|</span>
                          <span className="text-slate-500">{c.pool_name}</span>
                        </div>

                        {/* 第三行：可原地编辑的意向产品标签 */}
                        <div className="pt-0.5 flex items-center gap-2 flex-wrap">
                          <IntendedProductTagEditor
                            products={c.intended_products}
                            onChange={(next) => handleIntendedProductsChange(c, next)}
                            size="sm"
                            emptyLabel="添加意向产品"
                          />
                        </div>
                      </div>
                    </div>

                    {/* 右侧操作按钮组 */}
                    <div className="shrink-0 flex flex-wrap items-center gap-2 lg:pl-4 relative">
                      <button
                        type="button"
                        onClick={() => setFollowupTarget(c)}
                        className="h-9 px-3.5 rounded-lg bg-[#3f8cff] hover:bg-[#2573e8] text-white text-[14px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shadow-xs transition-colors"
                      >
                        <MessageSquarePlus className="w-4 h-4" />
                        <span>写跟进</span>
                      </button>

                      {c.pool_status === 'claimed' && (
                        <button
                          type="button"
                          onClick={() => setReleaseTargets([c])}
                          className="h-9 px-3 rounded-lg border border-[#dce4ef] bg-white text-slate-700 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 text-[14px] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                        >
                          <Undo2 className="w-4 h-4" />
                          <span>释放</span>
                        </button>
                      )}

                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => setOpenMenuId((prev) => (prev === c.id ? null : c.id))}
                          className="h-9 px-3 rounded-lg border border-[#dce4ef] bg-white text-slate-700 hover:border-[#3f8cff] hover:text-[#2573e8] text-[14px] inline-flex items-center gap-1 whitespace-nowrap transition-colors"
                        >
                          <MoreHorizontal className="w-4 h-4" />
                          <span>更多</span>
                          <ChevronDown className="w-3.5 h-3.5" />
                        </button>

                        {isMenuOpen && (
                          <div className="absolute right-0 top-full mt-1.5 w-44 bg-white rounded-xl border border-slate-200 shadow-lg py-1.5 z-30 text-[14px]">
                            <Link
                              href={`/customers/${c.id}`}
                              onClick={() => setOpenMenuId(null)}
                              className="flex items-center gap-2 px-3.5 py-2 text-slate-700 hover:bg-[#eef5ff] hover:text-[#2573e8]"
                            >
                              <FileText className="w-4 h-4" /> 查看详情
                            </Link>
                            <Link
                              href={
                                (c.opportunity_count ?? 0) > 0
                                  ? `/customers/${c.id}?tab=opps`
                                  : `/opportunities?create=1&customer_id=${c.id}`
                              }
                              onClick={() => setOpenMenuId(null)}
                              className="flex items-center gap-2 px-3.5 py-2 text-indigo-700 hover:bg-indigo-50"
                            >
                              <TrendingUp className="w-4 h-4" />
                              {(c.opportunity_count ?? 0) > 0
                                ? `查看商机 (${c.opportunity_count})`
                                : '新建商机'}
                            </Link>
                            <Link
                              href={`/contracts?tab=quote&customer_id=${c.id}`}
                              onClick={() => setOpenMenuId(null)}
                              className="flex items-center gap-2 px-3.5 py-2 text-emerald-700 hover:bg-emerald-50"
                            >
                              <FileText className="w-4 h-4" /> 去报价签约
                            </Link>
                            {canViewTeam && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenMenuId(null);
                                    setReassignTargets([c]);
                                  }}
                                  className="w-full flex items-center gap-2 px-3.5 py-2 text-slate-700 hover:bg-[#eef5ff] hover:text-[#2573e8]"
                                >
                                  <ArrowLeftRight className="w-4 h-4" /> 转派成员
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleToggleProtect(c)}
                                  className="w-full flex items-center gap-2 px-3.5 py-2 text-slate-700 hover:bg-emerald-50 hover:text-emerald-700"
                                >
                                  {c.pool_status === 'protected' ? (
                                    <>
                                      <Unlock className="w-4 h-4" /> 解除保护
                                    </>
                                  ) : (
                                    <>
                                      <Lock className="w-4 h-4" /> 加锁保护
                                    </>
                                  )}
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* 下层：浅灰底 12 列结构化信息条 */}
                  <div className="mt-3.5 bg-[#f7f9fc] rounded-lg border border-[#edf2f8] px-4 py-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-x-5 gap-y-3">
                    {/* 跟进阶段与商机 */}
                    <div className="lg:col-span-3 min-w-0">
                      <div className="text-[13px] text-slate-400 mb-1.5">跟进阶段与商机</div>
                      <div className="flex flex-wrap items-center gap-2">
                        {c.stage === 'won' ? (
                          <span
                            title="已签约合同并回款，自动变更为赢单成交"
                            className="inline-flex items-center h-8 px-2.5 rounded-md bg-emerald-50 border border-emerald-200 text-[13px] font-medium text-emerald-700"
                          >
                            赢单成交
                          </span>
                        ) : (c.open_opportunity_count ?? 0) >= 2 ? (
                          <Link
                            href={`/customers/${c.id}?tab=opps`}
                            title="该企业有多个在途商机，阶段按最高进度自动汇总；点击前往商机页分别调整"
                            className="inline-flex items-center h-8 max-w-full px-2.5 rounded-md bg-indigo-50 border border-indigo-200 text-[13px] font-medium text-indigo-700 hover:bg-indigo-100"
                          >
                            <span className="truncate">
                              {STAGE_LABELS[c.stage]} · {c.open_opportunity_count}商机汇总
                            </span>
                          </Link>
                        ) : (
                          <select
                            value={c.stage}
                            onChange={(e) => handleStageChange(c, e.target.value as CustomerStage)}
                            className="h-8 w-full max-w-[152px] px-2.5 rounded-md border border-[#dce4ef] bg-white text-[13px] font-medium text-slate-700 focus:outline-none focus:border-[#3f8cff]"
                          >
                            {MANUAL_CUSTOMER_STAGES.map((st) => (
                              <option key={st} value={st}>
                                {STAGE_LABELS[st]}
                              </option>
                            ))}
                            <option value="won" disabled>
                              赢单成交（签约回款自动变更）
                            </option>
                          </select>
                        )}

                        {c.active_opportunity ? (
                          <Link
                            href={`/opportunities?customer_id=${c.id}`}
                            title={`${c.active_opportunity.title}（${c.opportunity_count ?? 1} 单商机）`}
                            className="mt-0.5 inline-flex items-center gap-1 max-w-full px-2 py-0.5 rounded-md bg-indigo-50 border border-indigo-200/80 text-[12.5px] font-medium text-indigo-700 hover:bg-indigo-100"
                          >
                            <TrendingUp className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              {c.active_opportunity.amount > 0
                                ? `¥${c.active_opportunity.amount.toLocaleString()}`
                                : '商机·待填额'}
                              {(c.opportunity_count ?? 0) > 1 ? ` · 共${c.opportunity_count}单` : ''}
                            </span>
                          </Link>
                        ) : (
                          c.stage !== 'won' && (
                            <Link
                              href={`/opportunities?create=1&customer_id=${c.id}`}
                              className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md border border-dashed border-slate-300 text-[12.5px] text-slate-500 hover:border-indigo-400 hover:text-indigo-700 hover:bg-indigo-50/60"
                            >
                              + 建商机
                            </Link>
                          )
                        )}
                      </div>
                    </div>

                    {/* 主联系人 */}
                    <div className="lg:col-span-3 min-w-0">
                      <div className="text-[13px] text-slate-400 mb-1">主联系人</div>
                      <div className="text-[14px] font-semibold text-slate-800">
                        {c.primary_contact?.name || '--'}
                      </div>
                      {c.primary_contact?.phone ? (
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => copyText(c.primary_contact!.phone!, '手机号')}
                            className="inline-flex items-center gap-1 font-mono text-[14px] text-[#2573e8] hover:underline break-all"
                          >
                            <span>{c.primary_contact.phone}</span>
                            <Copy className="w-3.5 h-3.5 shrink-0" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void dialCustomer({
                                customer_id: c.id,
                                contact_id: c.primary_contact?.id ?? null,
                                company_name: c.company_name,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[#bdd8ff] bg-[#eef5ff] text-[#2573e8] hover:bg-[#dbe9ff] text-[12px] font-medium"
                          >
                            <PhoneCall className="w-3 h-3" /> 外呼
                          </button>
                        </div>
                      ) : (
                        <div className="text-[13px] text-slate-400 mt-0.5">无号码</div>
                      )}
                    </div>

                    {/* 最近跟进摘要 */}
                    <div className="lg:col-span-4 min-w-0">
                      <div className="text-[13px] text-slate-400 mb-1">最近跟进摘要</div>
                      {c.latest_followup ? (
                        <div
                          className="text-[14px] text-slate-700 leading-relaxed line-clamp-2"
                          title={c.latest_followup.content}
                        >
                          {c.latest_followup.content}
                        </div>
                      ) : (
                        <div className="text-[14px] text-amber-600 font-medium">待填写首次跟进</div>
                      )}
                      <div className="text-[13px] text-slate-400 mt-1">
                        来源：{c.lead_source || c.pool_name || '--'}
                      </div>
                    </div>

                    {/* 关键日期 */}
                    <div className="lg:col-span-2 min-w-0">
                      <div className="text-[13px] text-slate-400 mb-1">关键日期</div>
                      <div className="space-y-1 text-[13px]">
                        <div className="flex items-center justify-between lg:block">
                          <span className="text-slate-400 mr-1.5">认领：</span>
                          <span className="font-mono text-slate-800">
                            {c.claimed_at ? formatDate(c.claimed_at) : '--'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between lg:block">
                          <span className="text-slate-400 mr-1.5">跟进：</span>
                          <span
                            className={cn(
                              c.latest_followup
                                ? 'font-mono text-slate-800'
                                : 'text-amber-600 font-medium',
                            )}
                          >
                            {c.latest_followup ? formatDate(c.latest_followup.created_at) : '未首跟'}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* 5. 底部固定全选分页条 */}
        <PaginationBar
          allSelected={allPageSelected}
          disableSelectAll={releasablePageItems.length === 0}
          selectedCount={selectedIds.length}
          onToggleAll={toggleAllPage}
          page={page}
          pageSize={PAGE_SIZE}
          total={filteredItems.length}
          onPageChange={setPage}
          onRefresh={fetchData}
          loading={loading}
        />
      </div>

      <FollowupDrawer
        customer={followupTarget}
        onClose={() => setFollowupTarget(null)}
        onSaved={() => {
          showToast('跟进记录已保存，回收倒计时已重置！');
          fetchData();
        }}
      />
      <ReleaseModal
        customers={releaseTargets}
        onClose={() => setReleaseTargets([])}
        onReleased={(cnt) => {
          showToast(`已释放 ${cnt} 家客户回公共客户池，冷却期内本人不可重复认领`);
          fetchData();
        }}
      />

      {reassignTargets.length > 0 && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-md shadow-xl overflow-hidden text-xs">
            <div className="px-5 py-4 border-b border-slate-100 font-semibold text-base text-slate-900">
              转派客户（{reassignTargets.length} 家）
            </div>
            <div className="p-5 space-y-3">
              <div className="text-slate-500">
                请选择接收负责人（仅限本人或所管销售团队成员）：
              </div>
              <select
                value={reassignOwnerId}
                onChange={(e) => setReassignOwnerId(e.target.value)}
                className="w-full h-10 px-3 text-[14px] border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-[#3f8cff]"
              >
                <option value="">请选择目标负责人</option>
                {teamMembers.map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.full_name}（{ROLE_LABELS[m.role]} · 当前 {m.hold_count}/{m.max_hold_count}）
                  </option>
                ))}
              </select>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReassignTargets([])}
                className="px-4 py-2 rounded-lg border border-slate-200 bg-white text-slate-600"
              >
                取消
              </button>
              <button
                type="button"
                disabled={!reassignOwnerId}
                onClick={handleReassignConfirm}
                className="px-4 py-2 rounded-lg bg-[#3f8cff] hover:bg-[#2573e8] text-white font-medium disabled:opacity-40"
              >
                确认转派
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
