'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Search,
  UserPlus,
  Plus,
  FileSpreadsheet,
  RotateCcw,
  BookmarkPlus,
  Trash2,
  Eye,
  Lock,
  Clock,
  ArrowLeftRight,
  Copy,
  Download,
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
  FileText,
  Bot,
  PhoneCall,
} from 'lucide-react';
import { useAuth } from '@/components/AppShell';
import { useOutbound } from '@/components/outbound/OutboundContext';
import { ProductTagBadges } from '@/components/IntendedProductTags';
import { PaginationBar } from '@/components/PaginationBar';
import { PoolPreviewDrawer } from '@/components/pool/PoolPreviewDrawer';
import { ManualAddDrawer } from '@/components/pool/ManualAddDrawer';
import { ClaimResultModal } from '@/components/pool/ClaimResultModal';
import { REGION_OPTIONS } from '@/lib/china-regions';
import { cn, formatDate } from '@/lib/mask';
import {
  ENTITY_TYPES,
  formatTierLabel,
  INTENDED_PRODUCTS,
  TIER_LABELS,
  TIER_ORDER,
  POOL_STATUS_LABELS,
  ROLE_LABELS,
  type BatchActionResult,
  type CustomerPool,
  type PoolCustomerItem,
  type PoolQuota,
  type SavedFilterView,
} from '@/lib/types';

const PAGE_SIZE = 20;

export default function PoolPage() {
  const { user, refreshKey } = useAuth();
  const { dialCustomer } = useOutbound();
  const [pools, setPools] = useState<CustomerPool[]>([]);
  const [activePoolId, setActivePoolId] = useState<string>('');
  const [items, setItems] = useState<PoolCustomerItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [quota, setQuota] = useState<PoolQuota | null>(null);
  const [tagsOptions, setTagsOptions] = useState<string[]>([]);
  const [sourcesOptions, setSourcesOptions] = useState<string[]>([]);
  const [savedViews, setSavedViews] = useState<SavedFilterView[]>([]);
  const [loading, setLoading] = useState(true);

  // 筛选条件
  const [keyword, setKeyword] = useState('');
  const [province, setProvince] = useState('');
  const [city, setCity] = useState('');
  const [district, setDistrict] = useState('');
  const [entityType, setEntityType] = useState('');
  const [product, setProduct] = useState('');
  const [tier, setTier] = useState('');
  const [tag, setTag] = useState('');
  const [leadSource, setLeadSource] = useState('');
  const [hasPhone, setHasPhone] = useState('');
  const [includeClaimed, setIncludeClaimed] = useState(false);
  const [showMoreFilters, setShowMoreFilters] = useState(false);

  // 交互状态
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [manualAddOpen, setManualAddOpen] = useState(false);
  const [claimResult, setClaimResult] = useState<BatchActionResult | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignOwnerId, setAssignOwnerId] = useState('');
  const [assigning, setAssigning] = useState(false);
  const [savingView, setSavingView] = useState(false);
  const [viewName, setViewName] = useState('');
  const [deleteTargets, setDeleteTargets] = useState<PoolCustomerItem[]>([]);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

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

  const fetchSavedViews = useCallback(async () => {
    const res = await fetch('/api/pool/saved-views', { cache: 'no-store' });
    if (res.ok) {
      const json = (await res.json()) as { views: SavedFilterView[] };
      setSavedViews(json.views.filter((v) => v.scope === 'pool'));
    }
  }, []);

  const fetchPool = useCallback(async () => {
    setLoading(true);
    try {
      const sp = new URLSearchParams();
      if (activePoolId) sp.set('pool_id', activePoolId);
      if (keyword.trim()) sp.set('keyword', keyword.trim());
      if (province) sp.set('province', province);
      if (city) sp.set('city', city);
      if (district) sp.set('district', district);
      if (entityType) sp.set('entity_type', entityType);
      if (product) sp.append('intended_products', product);
      if (tier) sp.set('tier', tier);
      if (tag) sp.append('tags', tag);
      if (leadSource) sp.set('lead_source', leadSource);
      if (hasPhone) sp.set('has_phone', hasPhone);
      if (includeClaimed) sp.set('include_claimed', 'true');
      sp.set('page', String(page));
      sp.set('page_size', String(PAGE_SIZE));

      const res = await fetch(`/api/pool/customers?${sp.toString()}`, { cache: 'no-store' });
      if (!res.ok) {
        setItems([]);
        setTotal(0);
        return;
      }
      const json = (await res.json()) as {
        total: number;
        items: PoolCustomerItem[];
        quota: PoolQuota | null;
        pools: CustomerPool[];
        filter_options: { tags: string[]; lead_sources: string[] };
      };
      setPools(json.pools);
      setItems(json.items);
      setTotal(json.total);
      setQuota(json.quota);
      setTagsOptions(json.filter_options.tags);
      setSourcesOptions(json.filter_options.lead_sources);
      setSelectedIds([]);
    } finally {
      setLoading(false);
    }
  }, [activePoolId, keyword, province, city, district, entityType, product, tier, tag, leadSource, hasPhone, includeClaimed, page]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const pid = sp.get('pool_id');
      if (pid) setActivePoolId(pid);
    }
  }, []);

  useEffect(() => {
    fetchPool();
  }, [fetchPool, refreshKey]);

  useEffect(() => {
    fetchSavedViews();
  }, [fetchSavedViews, refreshKey]);

  const isTopAdminRole = Boolean(user && ['boss', 'admin'].includes(user.role));
  const manageablePoolIds = useMemo(
    () => new Set(pools.filter((p) => p.can_manage).map((p) => p.id)),
    [pools],
  );
  const canDeleteItem = useCallback(
    (item: PoolCustomerItem) =>
      item.pool_status === 'in_pool' && (isTopAdminRole || manageablePoolIds.has(item.pool_id)),
    [isTopAdminRole, manageablePoolIds],
  );
  const hasAnyDeletablePool = isTopAdminRole || manageablePoolIds.size > 0;
  const isRowSelectable = (item: PoolCustomerItem) => item.can_claim || canDeleteItem(item);
  const selectableItems = items.filter(isRowSelectable);
  const allSelected = selectableItems.length > 0 && selectableItems.every((i) => selectedIds.includes(i.id));
  const selectedClaimableIds = items
    .filter((i) => selectedIds.includes(i.id) && i.can_claim)
    .map((i) => i.id);
  const selectedDeletableItems = items.filter(
    (i) => selectedIds.includes(i.id) && canDeleteItem(i),
  );
  const previewItem = useMemo(
    () => (previewId ? items.find((i) => i.id === previewId) ?? null : null),
    [previewId, items],
  );

  const toggleAll = () => {
    if (allSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(selectableItems.map((i) => i.id));
    }
  };

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleClaim = async (ids: string[]) => {
    if (ids.length === 0) return;
    setClaiming(true);
    try {
      const res = await fetch('/api/pool/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customer_ids: ids }),
      });
      const json = (await res.json()) as BatchActionResult & { message?: string };
      if (!res.ok) {
        showToast(json.message || '认领失败');
        return;
      }
      setClaimResult(json);
      await fetchPool();
    } finally {
      setClaiming(false);
    }
  };

  const handleAssignToMember = async () => {
    if (selectedIds.length === 0 || !assignOwnerId) return;
    setAssigning(true);
    try {
      const res = await fetch('/api/pool/assign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_ids: selectedIds,
          target_owner_id: assignOwnerId,
          reason: '公海直接分配给团队成员',
        }),
      });
      const json = (await res.json()) as { summary?: { succeeded: number; failed: number }; message?: string };
      if (!res.ok) {
        showToast(json.message || '分配失败');
        return;
      }
      showToast(`分配完成：成功 ${json.summary?.succeeded ?? 0} 家，失败 ${json.summary?.failed ?? 0} 家`);
      setAssignModalOpen(false);
      setAssignOwnerId('');
      await fetchPool();
    } finally {
      setAssigning(false);
    }
  };

  const resetFilters = () => {
    setKeyword('');
    setProvince('');
    setCity('');
    setDistrict('');
    setEntityType('');
    setProduct('');
    setTier('');
    setTag('');
    setLeadSource('');
    setHasPhone('');
    setIncludeClaimed(false);
    setPage(1);
  };

  const applyView = (v: SavedFilterView) => {
    const f = v.filter_json;
    setProvince(f.province || '');
    setCity(f.city || '');
    setDistrict(f.district || '');
    setEntityType(f.entity_type || '');
    setProduct(f.intended_products?.[0] || '');
    setTier(f.tier || '');
    setTag(f.tags?.[0] || '');
    setLeadSource(f.lead_source || '');
    setHasPhone(f.has_phone === true ? 'true' : f.has_phone === false ? 'false' : '');
    setPage(1);
    showToast(`已应用筛选预设：${v.name}`);
  };

  const handleSaveView = async () => {
    if (!viewName.trim()) return;
    const res = await fetch('/api/pool/saved-views', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: viewName.trim(),
        scope: 'pool',
        is_shared: Boolean(user && ['boss', 'admin', 'sales_manager'].includes(user.role)),
        filter_json: {
          province: province || undefined,
          city: city || undefined,
          district: district || undefined,
          entity_type: entityType || undefined,
          intended_products: product ? [product] : undefined,
          tier: tier || undefined,
          tags: tag ? [tag] : undefined,
          lead_source: leadSource || undefined,
          has_phone: hasPhone === 'true' ? true : hasPhone === 'false' ? false : null,
        },
      }),
    });
    if (res.ok) {
      setViewName('');
      setSavingView(false);
      await fetchSavedViews();
      showToast('常用筛选已保存');
    }
  };

  const handleDeleteView = async (id: string) => {
    const res = await fetch(`/api/pool/saved-views/${id}`, { method: 'DELETE' });
    if (res.ok) {
      await fetchSavedViews();
      showToast('已删除筛选预设');
    }
  };

  const handleConfirmDeleteCustomers = async () => {
    if (deleteTargets.length === 0) return;
    setDeleting(true);
    try {
      const res = await fetch('/api/pool/customers/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_ids: deleteTargets.map((item) => item.id),
          reason: deleteReason.trim() || undefined,
        }),
      });
      const json = (await res.json()) as {
        message?: string;
        summary?: { succeeded: number; failed: number };
        failed?: Array<{ company_name?: string; message: string }>;
      };
      if (!res.ok) {
        showToast(json.message || '删除客户失败');
        return;
      }
      const okCnt = json.summary?.succeeded ?? 0;
      const failCnt = json.summary?.failed ?? 0;
      if (failCnt > 0) {
        showToast(`已删除 ${okCnt} 家，跳过/失败 ${failCnt} 家：${json.failed?.[0]?.message || ''}`);
      } else {
        showToast(`已从客户池删除 ${okCnt} 家客户（审计已留痕）`);
      }
      setDeleteTargets([]);
      setDeleteReason('');
      await fetchPool();
    } finally {
      setDeleting(false);
    }
  };

  const cities = province ? Object.keys(REGION_OPTIONS[province] ?? {}) : [];
  const districts = province && city ? REGION_OPTIONS[province]?.[city] ?? [] : [];
  const canManageImport = Boolean(user && ['boss', 'admin', 'sales_manager'].includes(user.role));
  const canClaimRole = Boolean(user && ['boss', 'admin', 'sales_manager', 'sales'].includes(user.role));

  const activeAdvancedCount = useMemo(() => {
    return [province, city, district, tag, leadSource, hasPhone, includeClaimed ? '1' : ''].filter(Boolean).length;
  }, [province, city, district, tag, leadSource, hasPhone, includeClaimed]);

  const activePoolName = useMemo(() => {
    if (!activePoolId) return '全部授权分池';
    return pools.find((p) => p.id === activePoolId)?.name || '授权分池';
  }, [activePoolId, pools]);

  return (
    <div className="space-y-4">
      {toast && (
        <div className="fixed top-20 right-6 z-50 px-4 py-2.5 rounded-lg bg-[#122a4d] text-white text-xs shadow-xl border border-white/10">
          {toast}
        </div>
      )}

      {/* 主白卡容器（复刻第二套模板结构） */}
      <div className="bg-white rounded-xl border border-[#e5ebf3] shadow-[0_1px_3px_rgba(18,42,77,0.04)] flex flex-col">
        {/* 1. 顶部下划线 Tab 栏 + 右侧实时配额概览 */}
        <div className="px-5 pt-3.5 border-b border-[#edf1f7] flex flex-wrap items-end justify-between gap-3">
          <div className="flex items-center gap-6 overflow-x-auto">
            <button
              type="button"
              onClick={() => {
                setActivePoolId('');
                setPage(1);
              }}
              className={cn(
                'pb-3.5 text-[15px] whitespace-nowrap border-b-2 transition-colors',
                activePoolId === ''
                  ? 'border-[#3f8cff] text-[#3f8cff] font-semibold'
                  : 'border-transparent text-slate-500 hover:text-slate-800',
              )}
            >
              全部授权分池
            </button>
            {pools.map((p) => {
              const active = activePoolId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setActivePoolId(p.id);
                    setPage(1);
                  }}
                  className={cn(
                    'pb-3.5 text-[15px] whitespace-nowrap border-b-2 inline-flex items-center gap-1.5 transition-colors',
                    active
                      ? 'border-[#3f8cff] text-[#3f8cff] font-semibold'
                      : 'border-transparent text-slate-500 hover:text-slate-800',
                  )}
                >
                  <span>{p.name}</span>
                  <span
                    className={cn(
                      'px-2 py-0.5 rounded text-[12px] font-medium leading-none',
                      active
                        ? 'bg-[#eef5ff] text-[#2573e8]'
                        : p.team_id
                          ? 'bg-violet-50 text-violet-600'
                          : 'bg-slate-100 text-slate-500',
                    )}
                  >
                    {p.team_id ? '团队' : '公司'}
                  </span>
                </button>
              );
            })}
          </div>

          {quota && (
            <div className="pb-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[13px] text-slate-500">
              <span>
                可领：<strong className="text-slate-900 font-semibold">{quota.pool_available_count}</strong>
              </span>
              <span>
                今日新增：<strong className="text-emerald-600 font-semibold">{quota.today_new_count}</strong>
              </span>
              <span>
                我的剩余：
                <strong className="text-[#2573e8] font-semibold">
                  {quota.max_hold_count > 0 ? `${quota.remaining_hold}/${quota.max_hold_count}` : '不限'}
                </strong>
              </span>
              {quota.team_quota && (
                <span className="px-2.5 py-0.5 rounded bg-[#eef5ff] text-[#2573e8] border border-[#dbe9ff]">
                  团队容量：<strong>{quota.team_quota.team_total_hold_count}/{quota.team_quota.team_total_max_hold}</strong>
                </span>
              )}
              <span>
                今日可领：
                <strong className="text-slate-900 font-semibold">
                  {quota.daily_claim_limit > 0 ? `${quota.remaining_daily}/${quota.daily_claim_limit}` : '不限'}
                </strong>
              </span>
            </div>
          )}
        </div>

        {/* 2. 筛选与操作工具栏 */}
        <div className="px-5 py-4 border-b border-[#f0f4f8] space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            {/* 左侧筛选与查询 */}
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="inline-flex items-center h-9 rounded-lg border border-[#dce4ef] bg-white hover:border-[#b7d3ff] focus-within:border-[#3f8cff] focus-within:ring-2 focus-within:ring-[#3f8cff]/15 transition-all overflow-hidden">
                <span className="h-full inline-flex items-center pl-3 pr-2.5 text-[13px] text-slate-500 bg-[#f8fafc] border-r border-[#edf1f7] select-none whitespace-nowrap">
                  主体
                </span>
                <select
                  value={entityType}
                  onChange={(e) => {
                    setEntityType(e.target.value);
                    setPage(1);
                  }}
                  className="h-full pl-2.5 bg-transparent text-[14px] text-slate-800 focus:outline-none cursor-pointer"
                >
                  <option value="">全部</option>
                  {ENTITY_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div className="inline-flex items-center h-9 rounded-lg border border-[#dce4ef] bg-white hover:border-[#b7d3ff] focus-within:border-[#3f8cff] focus-within:ring-2 focus-within:ring-[#3f8cff]/15 transition-all overflow-hidden">
                <span className="h-full inline-flex items-center pl-3 pr-2.5 text-[13px] text-slate-500 bg-[#f8fafc] border-r border-[#edf1f7] select-none whitespace-nowrap">
                  产品
                </span>
                <select
                  value={product}
                  onChange={(e) => {
                    setProduct(e.target.value);
                    setPage(1);
                  }}
                  className="h-full pl-2.5 bg-transparent text-[14px] text-slate-800 focus:outline-none cursor-pointer"
                >
                  <option value="">全部</option>
                  {INTENDED_PRODUCTS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div className="inline-flex items-center h-9 rounded-lg border border-[#dce4ef] bg-white hover:border-[#b7d3ff] focus-within:border-[#3f8cff] focus-within:ring-2 focus-within:ring-[#3f8cff]/15 transition-all overflow-hidden">
                <span className="h-full inline-flex items-center pl-3 pr-2.5 text-[13px] text-slate-500 bg-[#f8fafc] border-r border-[#edf1f7] select-none whitespace-nowrap">
                  意向度
                </span>
                <select
                  value={tier}
                  onChange={(e) => {
                    setTier(e.target.value);
                    setPage(1);
                  }}
                  className="h-full pl-2.5 bg-transparent text-[14px] text-slate-800 focus:outline-none cursor-pointer"
                >
                  <option value="">全部</option>
                  {TIER_ORDER.map((t) => (
                    <option key={t} value={t}>
                      {TIER_LABELS[t]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="relative">
                <input
                  value={keyword}
                  onChange={(e) => {
                    setKeyword(e.target.value);
                    setPage(1);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      setPage(1);
                      fetchPool();
                    }
                  }}
                  placeholder="搜索企业名称、税号、联系人"
                  className="h-9 w-64 pl-3 pr-9 text-xs rounded-lg border border-[#dce4ef] bg-white text-slate-700 placeholder:text-slate-400 focus:outline-none focus:border-[#3f8cff] focus:ring-2 focus:ring-[#3f8cff]/15"
                />
                <Search className="w-4 h-4 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>

              <button
                type="button"
                onClick={() => {
                  setPage(1);
                  fetchPool();
                }}
                className="h-9 px-4 rounded-lg bg-[#3f8cff] hover:bg-[#2573e8] text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
              >
                <Search className="w-4 h-4" />
                查询
              </button>

              <button
                type="button"
                onClick={() => setShowMoreFilters((v) => !v)}
                className={cn(
                  'h-9 px-3 rounded-lg border text-xs inline-flex items-center gap-1.5 transition-colors',
                  showMoreFilters || activeAdvancedCount > 0
                    ? 'border-[#bdd8ff] bg-[#eef5ff] text-[#2573e8]'
                    : 'border-[#dce4ef] bg-white text-slate-600 hover:border-[#b7d3ff] hover:text-[#2573e8]',
                )}
              >
                <SlidersHorizontal className="w-4 h-4" />
                <span>更多筛选</span>
                {activeAdvancedCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-[#3f8cff] text-white text-[12px] leading-none">
                    {activeAdvancedCount}
                  </span>
                )}
                {showMoreFilters ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
            </div>

            {/* 右侧主操作按钮组 */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setManualAddOpen(true)}
                className="h-9 px-3.5 rounded-lg bg-[#3f8cff] hover:bg-[#2573e8] text-white text-xs font-medium inline-flex items-center gap-1.5 shadow-sm transition-colors"
              >
                <Plus className="w-4 h-4" />
                手工新增入池
              </button>
              <a
                href="/api/customers/export?scope=pool"
                className="h-9 px-3 rounded-lg border border-[#dce4ef] bg-white text-slate-700 hover:border-[#b7d3ff] hover:text-[#2573e8] text-xs inline-flex items-center gap-1.5 transition-colors"
              >
                <Download className="w-4 h-4" />
                导出
              </a>
              {canManageImport && (
                <Link
                  href="/import"
                  className="h-9 px-3 rounded-lg border border-[#dce4ef] bg-white text-slate-700 hover:border-[#b7d3ff] hover:text-[#2573e8] text-xs inline-flex items-center gap-1.5 transition-colors"
                >
                  <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                  批量导表入池
                </Link>
              )}
              <button
                type="button"
                onClick={resetFilters}
                className="h-9 px-3 rounded-lg border border-[#dce4ef] bg-white text-slate-600 hover:bg-slate-50 text-xs inline-flex items-center gap-1.5 transition-colors"
              >
                <RotateCcw className="w-4 h-4" />
                重置
              </button>
            </div>
          </div>

          {/* 展开的高级筛选 & 常用筛选预设 */}
          {showMoreFilters && (
            <div className="p-4 rounded-lg bg-[#f7f9fc] border border-[#e5ebf3] space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <select
                  value={province}
                  onChange={(e) => {
                    setProvince(e.target.value);
                    setCity('');
                    setDistrict('');
                    setPage(1);
                  }}
                  className="h-9 px-3 text-xs rounded-lg border border-[#dce4ef] bg-white focus:outline-none focus:border-[#3f8cff]"
                >
                  <option value="">全部省份</option>
                  {Object.keys(REGION_OPTIONS).map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>

                <select
                  value={city}
                  disabled={!province}
                  onChange={(e) => {
                    setCity(e.target.value);
                    setDistrict('');
                    setPage(1);
                  }}
                  className="h-9 px-3 text-xs rounded-lg border border-[#dce4ef] bg-white disabled:bg-slate-100 focus:outline-none focus:border-[#3f8cff]"
                >
                  <option value="">全部城市</option>
                  {cities.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>

                <select
                  value={district}
                  disabled={!city}
                  onChange={(e) => {
                    setDistrict(e.target.value);
                    setPage(1);
                  }}
                  className="h-9 px-3 text-xs rounded-lg border border-[#dce4ef] bg-white disabled:bg-slate-100 focus:outline-none focus:border-[#3f8cff]"
                >
                  <option value="">全部区县</option>
                  {districts.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>

                <select
                  value={tag}
                  onChange={(e) => {
                    setTag(e.target.value);
                    setPage(1);
                  }}
                  className="h-9 px-3 text-xs rounded-lg border border-[#dce4ef] bg-white focus:outline-none focus:border-[#3f8cff]"
                >
                  <option value="">全部标签</option>
                  {tagsOptions.map((t) => (
                    <option key={t} value={t}>
                      #{t}
                    </option>
                  ))}
                </select>

                <select
                  value={leadSource}
                  onChange={(e) => {
                    setLeadSource(e.target.value);
                    setPage(1);
                  }}
                  className="h-9 px-3 text-xs rounded-lg border border-[#dce4ef] bg-white focus:outline-none focus:border-[#3f8cff]"
                >
                  <option value="">全部来源</option>
                  {sourcesOptions.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>

                <select
                  value={hasPhone}
                  onChange={(e) => {
                    setHasPhone(e.target.value);
                    setPage(1);
                  }}
                  className="h-9 px-3 text-xs rounded-lg border border-[#dce4ef] bg-white focus:outline-none focus:border-[#3f8cff]"
                >
                  <option value="">有无联系方式</option>
                  <option value="true">仅看有手机号</option>
                  <option value="false">仅看无手机号</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#e5ebf3] text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-slate-400">常用筛选：</span>
                  {savedViews.map((v) => (
                    <div
                      key={v.id}
                      className="inline-flex items-center rounded-full border border-[#dce4ef] bg-white overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => applyView(v)}
                        className="px-2.5 py-0.5 text-slate-700 hover:bg-[#eef5ff] hover:text-[#2573e8]"
                      >
                        {v.name}
                        {v.is_shared ? ' (共享)' : ''}
                      </button>
                      {(v.owner_id === user?.id || (user && ['boss', 'admin'].includes(user.role))) && (
                        <button
                          type="button"
                          onClick={() => handleDeleteView(v.id)}
                          title="删除预设"
                          className="px-1.5 py-0.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  ))}
                  {!savingView ? (
                    <button
                      type="button"
                      onClick={() => setSavingView(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border border-dashed border-slate-300 text-slate-500 hover:text-[#2573e8] hover:border-[#3f8cff]"
                    >
                      <BookmarkPlus className="w-3 h-3" /> 保存当前筛选
                    </button>
                  ) : (
                    <div className="inline-flex items-center gap-1.5">
                      <input
                        value={viewName}
                        onChange={(e) => setViewName(e.target.value)}
                        placeholder="预设名称"
                        className="px-2 py-0.5 text-xs rounded border border-[#dce4ef] bg-white w-32 focus:outline-none focus:border-[#3f8cff]"
                      />
                      <button
                        type="button"
                        onClick={handleSaveView}
                        className="px-2 py-0.5 rounded bg-[#3f8cff] text-white text-xs"
                      >
                        保存
                      </button>
                      <button
                        type="button"
                        onClick={() => setSavingView(false)}
                        className="px-2 py-0.5 rounded text-slate-500 text-xs"
                      >
                        取消
                      </button>
                    </div>
                  )}
                </div>

                <label className="inline-flex items-center gap-1.5 text-slate-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={includeClaimed}
                    onChange={(e) => {
                      setIncludeClaimed(e.target.checked);
                      setPage(1);
                    }}
                    className="rounded border-slate-300 text-[#3f8cff]"
                  />
                  显示已被认领（查重用，置灰不可选）
                </label>
              </div>
            </div>
          )}
        </div>

        {/* 3. 双蓝点分区标题 + 批量操作条 */}
        <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="relative inline-flex w-4 h-3.5 items-center shrink-0" aria-hidden="true">
              <span className="w-2.5 h-2.5 rounded-full bg-[#3f8cff]" />
              <span className="w-2.5 h-2.5 rounded-full bg-[#90beff]/80 -ml-1.5 mt-1" />
            </span>
            <h2 className="text-[16px] font-semibold text-slate-800">{activePoolName}</h2>
            <span className="text-[13px] text-slate-400">共 {total} 家企业 · 公海手机号服务端脱敏</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-[13px] text-slate-500 cursor-pointer select-none mr-1">
              <input
                type="checkbox"
                checked={includeClaimed}
                onChange={(e) => {
                  setIncludeClaimed(e.target.checked);
                  setPage(1);
                }}
                className="w-4 h-4 rounded border-slate-300 text-[#3f8cff]"
              />
              显示已被认领
            </label>
            <button
              type="button"
              disabled={selectedClaimableIds.length === 0 || claiming || !canClaimRole}
              onClick={() => handleClaim(selectedClaimableIds)}
              className="h-9 px-3.5 rounded-lg bg-[#3f8cff] hover:bg-[#2573e8] text-white text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <UserPlus className="w-4 h-4" />
              批量加入我库{selectedClaimableIds.length > 0 ? ` (${selectedClaimableIds.length})` : ''}
            </button>
            {user && ['boss', 'admin', 'sales_manager'].includes(user.role) && (
              <Link
                href={
                  selectedIds.length > 0
                    ? `/outbound?create=1&customer_ids=${encodeURIComponent(selectedIds.join(','))}`
                    : `/outbound?create=1${activePoolId ? `&pool_id=${encodeURIComponent(activePoolId)}` : ''}`
                }
                className="h-9 px-3.5 rounded-lg border border-indigo-200 bg-indigo-50/80 text-indigo-700 hover:bg-indigo-100 text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
              >
                <Bot className="w-4 h-4" />
                AI 批量外呼{selectedIds.length > 0 ? ` (${selectedIds.length})` : ''}
              </Link>
            )}
            {hasAnyDeletablePool && (
              <button
                type="button"
                disabled={selectedDeletableItems.length === 0 || deleting}
                onClick={() => {
                  setDeleteReason('');
                  setDeleteTargets(selectedDeletableItems);
                }}
                className="h-9 px-3.5 rounded-lg border border-rose-200 bg-rose-50/80 text-rose-700 hover:bg-rose-100 text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                <Trash2 className="w-4 h-4" />
                批量删除{selectedDeletableItems.length > 0 ? ` (${selectedDeletableItems.length})` : ''}
              </button>
            )}
            {user?.role === 'sales_manager' && quota?.team_quota && (
              <button
                type="button"
                disabled={selectedIds.length === 0 || assigning}
                onClick={() => setAssignModalOpen(true)}
                className="h-9 px-3.5 rounded-lg border border-[#bdd8ff] bg-[#eef5ff] text-[#2573e8] hover:bg-[#dbe9ff] text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                <ArrowLeftRight className="w-4 h-4" />
                分配给团队{selectedIds.length > 0 ? ` (${selectedIds.length})` : ''}
              </button>
            )}
          </div>
        </div>

        {/* 4. 上下双层结构化企业卡片列表（大字号、不截断、不拥挤） */}
        <div className="px-5 pb-5 space-y-3.5 min-h-[260px]">
          {loading ? (
            <div className="py-16 text-center text-sm text-slate-400">加载客户池数据中...</div>
          ) : items.length === 0 ? (
            <div className="py-16 text-center text-sm text-slate-400">当前筛选条件下暂无客户</div>
          ) : (
            items.map((item, idx) => {
              const isChecked = selectedIds.includes(item.id);
              const disabledRow = !item.can_claim;
              const disabledCheckbox = !isRowSelectable(item);
              const seqNo = String((page - 1) * PAGE_SIZE + idx + 1).padStart(2, '0');
              const isClaimed = item.pool_status !== 'in_pool';
              const regionLabel = [item.city, item.district].filter(Boolean).join('·') || '地区待补';

              return (
                <div
                  key={item.id}
                  className={cn(
                    'relative rounded-xl border px-5 py-4 transition-all',
                    disabledRow
                      ? 'bg-[#f8fafc] border-[#e5ebf3] text-slate-500'
                      : isChecked
                        ? 'bg-[#f7fbff] border-[#3f8cff] shadow-[0_2px_10px_rgba(63,140,255,0.08)]'
                        : 'bg-white border-[#e5ebf3] hover:border-[#b7d3ff] hover:shadow-[0_2px_12px_rgba(63,140,255,0.09)]',
                  )}
                >
                  {/* 上层：企业身份 + 状态标签 + 决策操作 */}
                  <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3.5">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        disabled={disabledCheckbox}
                        onChange={() => toggleOne(item.id)}
                        className="mt-1 w-[18px] h-[18px] rounded border-slate-300 text-[#3f8cff] focus:ring-[#3f8cff]/30 disabled:opacity-40 shrink-0"
                      />
                      <div className="min-w-0 flex-1 space-y-1.5">
                        {/* 第一行：序号 + 完整企业名 + 复制 + 类型/公海状态/意向度标签 */}
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="shrink-0 px-2 py-0.5 rounded-md bg-[#eef5ff] text-[#2573e8] text-[13px] font-semibold font-mono leading-tight">
                            {seqNo}
                          </span>
                          <Link
                            href={`/customers/${item.id}`}
                            title={item.company_name}
                            className={cn(
                              'text-[16px] font-semibold leading-snug hover:text-[#3f8cff] hover:underline',
                              disabledRow ? 'text-slate-600' : 'text-slate-900',
                            )}
                          >
                            {item.company_name}
                          </Link>
                          <button
                            type="button"
                            onClick={() => copyText(item.company_name, '企业名称')}
                            title="复制企业名称"
                            className="shrink-0 text-slate-400 hover:text-[#3f8cff]"
                          >
                            <Copy className="w-4 h-4" />
                          </button>
                          {item.entity_type && (
                            <span className="shrink-0 px-2.5 py-0.5 rounded-md bg-[#eef5ff] text-[#2573e8] text-[13px] font-medium leading-tight">
                              {item.entity_type}
                            </span>
                          )}
                          {isClaimed ? (
                            <span className="shrink-0 px-2.5 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[13px] font-medium leading-tight">
                              {POOL_STATUS_LABELS[item.pool_status]}
                            </span>
                          ) : item.in_cooldown ? (
                            <span
                              className="shrink-0 px-2.5 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-700 text-[13px] font-medium leading-tight inline-flex items-center gap-1"
                              title={`冷却至 ${formatDate(item.cooldown_until)}`}
                            >
                              <Clock className="w-3.5 h-3.5 shrink-0" />
                              冷却中
                            </span>
                          ) : (
                            <span className="shrink-0 px-2.5 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 text-[13px] font-medium leading-tight">
                              可认领{item.reclaim_count > 0 ? ` · 退${item.reclaim_count}` : ''}
                            </span>
                          )}
                          {item.tier ? (
                            <span
                              className={cn(
                                'shrink-0 px-2.5 py-0.5 rounded-md border text-[13px] font-semibold leading-tight',
                                item.tier === 'A'
                                  ? 'bg-rose-50 text-rose-600 border-rose-200'
                                  : item.tier === 'B'
                                    ? 'bg-amber-50 text-amber-600 border-amber-200'
                                    : item.tier === 'C'
                                      ? 'bg-sky-50 text-sky-600 border-sky-200'
                                      : 'bg-slate-100 text-slate-500 border-slate-200',
                              )}
                            >
                              {formatTierLabel(item.tier)}
                            </span>
                          ) : (
                            <span className="shrink-0 px-2.5 py-0.5 rounded-md border border-dashed border-slate-300 bg-slate-50 text-slate-400 text-[13px] leading-tight">
                              未评估
                            </span>
                          )}
                        </div>

                        {/* 第二行：统一社会信用代码 + 所属分池 */}
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-slate-500">
                          <span className="inline-flex items-center gap-1.5">
                            <span className="text-slate-400">统一社会信用代码：</span>
                            <span className="font-mono text-slate-700">{item.credit_code || '待补全'}</span>
                            {item.credit_code && (
                              <button
                                type="button"
                                onClick={() => copyText(item.credit_code!, '统一社会信用代码')}
                                title="复制税号"
                                className="text-slate-400 hover:text-[#3f8cff]"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </span>
                          <span className="text-slate-300">|</span>
                          <span className="text-slate-500">{item.pool_name}</span>
                        </div>
                      </div>
                    </div>

                    {/* 右侧操作按钮组（主次清晰分层） */}
                    <div className="shrink-0 flex flex-wrap items-center gap-2 lg:pl-4">
                      <button
                        type="button"
                        disabled={disabledRow || claiming || !canClaimRole}
                        onClick={() => handleClaim([item.id])}
                        className="h-9 px-3.5 rounded-lg bg-[#3f8cff] hover:bg-[#2573e8] text-white text-[14px] font-medium inline-flex items-center gap-1.5 shadow-xs disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap transition-colors"
                      >
                        <UserPlus className="w-4 h-4" />
                        <span>加入我库</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewId(item.id)}
                        className="h-9 px-3 rounded-lg border border-[#dce4ef] bg-white text-slate-700 hover:border-[#3f8cff] hover:text-[#2573e8] text-[14px] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                      >
                        <Eye className="w-4 h-4" />
                        <span>预览</span>
                      </button>
                      <Link
                        href={`/customers/${item.id}`}
                        className="h-9 px-3 rounded-lg border border-[#dce4ef] bg-white text-slate-700 hover:border-[#3f8cff] hover:text-[#2573e8] text-[14px] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                      >
                        <FileText className="w-4 h-4" />
                        <span>详情</span>
                      </Link>
                      {canDeleteItem(item) && (
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteReason('');
                            setDeleteTargets([item]);
                          }}
                          className="h-9 px-3 rounded-lg border border-transparent text-slate-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 text-[14px] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                          <span>删除</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* 下层：浅灰底 12 列结构化信息条（完整展示、呼吸感充足） */}
                  <div className="mt-3.5 bg-[#f7f9fc] rounded-lg border border-[#edf2f8] px-4 py-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-x-5 gap-y-3">
                    <div className="lg:col-span-3 min-w-0">
                      <div className="text-[13px] text-slate-400 mb-1.5">意向产品</div>
                      <ProductTagBadges products={item.intended_products} maxVisible={3} size="sm" />
                    </div>

                    <div className="lg:col-span-2 min-w-0">
                      <div className="text-[13px] text-slate-400 mb-1">所在地区</div>
                      <div className="text-[14px] font-medium text-slate-800 break-words" title={regionLabel}>
                        {regionLabel}
                      </div>
                    </div>

                    <div className="lg:col-span-3 min-w-0">
                      <div className="text-[13px] text-slate-400 mb-1">主联系人</div>
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                        <span className="text-[14px] font-semibold text-slate-800">
                          {item.primary_contact_name || '--'}
                        </span>
                        <span className="font-mono text-[13.5px] text-slate-600 inline-flex items-center gap-1">
                          <span>{item.primary_contact_phone || '无号码'}</span>
                          {item.is_phone_masked && (
                            <span title="认领至我的客户库后可见完整号码">
                              <Lock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                            </span>
                          )}
                        </span>
                        {item.has_phone && (
                          <button
                            type="button"
                            onClick={() =>
                              void dialCustomer({
                                customer_id: item.id,
                                company_name: item.company_name,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[#bdd8ff] bg-[#eef5ff] text-[#2573e8] hover:bg-[#dbe9ff] text-[12px] font-medium"
                            title="公海加密一键外呼（不暴露明文手机号）"
                          >
                            <PhoneCall className="w-3 h-3" /> 外呼
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="lg:col-span-2 min-w-0">
                      <div className="text-[13px] text-slate-400 mb-1">{isClaimed ? '当前归属' : '客户来源'}</div>
                      <div
                        className="text-[14px] font-medium text-slate-800 break-words"
                        title={isClaimed ? item.owner_name || '' : item.lead_source || ''}
                      >
                        {isClaimed ? item.owner_name || '已认领' : item.lead_source || '--'}
                      </div>
                    </div>

                    <div className="lg:col-span-2 min-w-0">
                      <div className="text-[13px] text-slate-400 mb-1">入池日期</div>
                      <div className="text-[14px] font-medium font-mono text-slate-700">
                        {formatDate(item.created_at) || '--'}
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
          allSelected={allSelected}
          disableSelectAll={selectableItems.length === 0}
          selectedCount={selectedIds.length}
          onToggleAll={toggleAll}
          page={page}
          pageSize={PAGE_SIZE}
          total={total}
          onPageChange={setPage}
          onRefresh={fetchPool}
          loading={loading}
        />
      </div>

      {/* 抽屉与弹窗 */}
      <PoolPreviewDrawer
        customerId={previewId}
        onClose={() => setPreviewId(null)}
        onClaim={(id) => handleClaim([id])}
        canDelete={Boolean(previewItem && canDeleteItem(previewItem))}
        canEditTier={Boolean(user && ['boss', 'admin', 'sales_manager'].includes(user.role))}
        onTierUpdated={fetchPool}
        onDelete={(item) => {
          setDeleteReason('');
          setDeleteTargets([item]);
        }}
      />
      <ManualAddDrawer
        open={manualAddOpen}
        pools={pools}
        uploadablePools={
          user?.role === 'sales_manager'
            ? pools.filter((p) => p.is_active && Boolean(p.team_id))
            : user?.role === 'sales' && pools.some((p) => p.is_active && p.team_id === user.team_id)
              ? pools.filter((p) => p.is_active && p.team_id === user.team_id)
              : pools.filter((p) => p.is_active)
        }
        userRole={user?.role}
        defaultPoolId={activePoolId || pools[0]?.id || ''}
        canSelfClaim={canClaimRole}
        onClose={() => setManualAddOpen(false)}
        onCreated={(mode) => {
          showToast(mode === 'self_claim' ? '已新增并加入「我的客户库」' : '已新增至目标客户池');
          fetchPool();
        }}
      />
      <ClaimResultModal result={claimResult} onClose={() => setClaimResult(null)} />
      {deleteTargets.length > 0 && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-md shadow-xl overflow-hidden text-xs">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2 font-semibold text-sm text-rose-700">
              <Trash2 className="w-4 h-4" /> 确认删除客户池客户（{deleteTargets.length} 家）
            </div>
            <div className="p-5 space-y-3">
              <div className="p-3 rounded-lg bg-rose-50/70 border border-rose-100 text-rose-800 space-y-1">
                <div className="font-medium">待删除公海客户：</div>
                <div className="text-slate-700 leading-relaxed">
                  {deleteTargets.slice(0, 5).map((item) => item.company_name).join('、')}
                  {deleteTargets.length > 5 ? ` 等 ${deleteTargets.length} 家` : ''}
                </div>
                <div className="text-[13px] text-rose-600 pt-1">
                  采用安全软删除（标记无效并从公海移除），同时保留完整操作审计日志；若后续重新录入同税号企业不会冲突。
                </div>
              </div>
              <label className="block space-y-1">
                <span className="text-slate-600">删除原因（可选）</span>
                <input
                  value={deleteReason}
                  onChange={(e) => setDeleteReason(e.target.value)}
                  placeholder="例如：重复脏数据 / 已注销企业 / 误导入测试数据"
                  maxLength={200}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 focus:outline-none focus:border-[#3f8cff]"
                />
              </label>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTargets([])}
                className="px-4 py-2 rounded-lg border border-slate-200 bg-white text-slate-600"
              >
                取消
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDeleteCustomers}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-medium disabled:opacity-45"
              >
                {deleting ? '删除中...' : '确认删除'}
              </button>
            </div>
          </div>
        </div>
      )}
      {assignModalOpen && quota?.team_quota && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-md shadow-xl overflow-hidden text-xs">
            <div className="px-5 py-4 border-b border-slate-100 font-semibold text-base text-slate-900">
              将 {selectedIds.length} 家客户分配给团队成员
            </div>
            <div className="p-5 space-y-2.5">
              <div className="text-slate-500">选择接收成员（展示当前分池持有 / 上限）：</div>
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {quota.team_quota.members.map((m) => (
                  <label
                    key={m.user_id}
                    className={`flex items-center justify-between p-3 rounded-lg border cursor-pointer ${
                      assignOwnerId === m.user_id
                        ? 'border-[#3f8cff] bg-[#eef5ff]'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="assign_owner"
                        checked={assignOwnerId === m.user_id}
                        onChange={() => setAssignOwnerId(m.user_id)}
                      />
                      <span className="font-medium text-slate-900">{m.full_name}</span>
                      <span className="text-[12px] text-slate-400">{ROLE_LABELS[m.role]}</span>
                    </div>
                    <span className="font-mono text-[13px] text-[#2573e8]">
                      {m.hold_count} / {m.max_hold_count}
                    </span>
                  </label>
                ))}
              </div>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAssignModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 bg-white text-slate-600"
              >
                取消
              </button>
              <button
                type="button"
                disabled={!assignOwnerId || assigning}
                onClick={handleAssignToMember}
                className="px-4 py-2 rounded-lg bg-[#3f8cff] hover:bg-[#2573e8] text-white font-medium disabled:opacity-40"
              >
                {assigning ? '分配中...' : '确认分配'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
