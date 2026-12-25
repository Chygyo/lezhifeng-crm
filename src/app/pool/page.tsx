'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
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
  CheckSquare,
  ArrowLeftRight,
} from 'lucide-react';
import { useAuth } from '@/components/AppShell';
import { PoolPreviewDrawer } from '@/components/pool/PoolPreviewDrawer';
import { ManualAddDrawer } from '@/components/pool/ManualAddDrawer';
import { ClaimResultModal } from '@/components/pool/ClaimResultModal';
import { formatDate } from '@/lib/mask';
import {
  ENTITY_TYPES,
  INTENDED_PRODUCTS,
  POOL_STATUS_LABELS,
  REGION_OPTIONS,
  ROLE_LABELS,
  type BatchActionResult,
  type CustomerPool,
  type PoolCustomerItem,
  type PoolQuota,
  type SavedFilterView,
} from '@/lib/types';

export default function PoolPage() {
  const { user, refreshKey } = useAuth();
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
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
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
      sp.set('page_size', '20');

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

  const selectableItems = items.filter((i) => i.can_claim);
  const allSelected = selectableItems.length > 0 && selectableItems.every((i) => selectedIds.includes(i.id));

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

  const cities = province ? Object.keys(REGION_OPTIONS[province] ?? {}) : [];
  const districts = province && city ? REGION_OPTIONS[province]?.[city] ?? [] : [];
  const canManageImport = Boolean(user && ['boss', 'admin', 'sales_manager'].includes(user.role));
  const canClaimRole = Boolean(user && ['boss', 'admin', 'sales_manager', 'sales'].includes(user.role));

  return (
    <div className="space-y-4">
      {toast && (
        <div className="fixed top-4 right-6 z-50 px-4 py-2.5 rounded-lg bg-slate-900 text-white text-xs shadow-lg">
          {toast}
        </div>
      )}

      {/* 页头 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">公共客户池</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            全员可见可筛 · 公海手机号服务端脱敏 · 认领后独占归属至「我的客户库」
          </p>
        </div>
        <div className="flex items-center gap-2">
          <a
            href="/api/customers/export?scope=pool"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50"
          >
            导出 CSV
          </a>
          {canManageImport && (
            <Link
              href="/import"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-600" /> 批量导表入池
            </Link>
          )}
          <button
            onClick={() => setManualAddOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 shadow-sm"
          >
            <Plus className="w-4 h-4" /> 手工新增入池
          </button>
        </div>
      </div>

      {/* 分池 Tab + 实时配额栏 */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => { setActivePoolId(''); setPage(1); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                activePoolId === ''
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              全部授权分池
            </button>
            {pools.map((p) => (
              <button
                key={p.id}
                onClick={() => { setActivePoolId(p.id); setPage(1); }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                  activePoolId === p.id
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : p.team_id
                      ? 'bg-violet-50/70 text-violet-800 border-violet-200 hover:bg-violet-100'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <span>{p.name}</span>
                <span
                  className={`px-1 py-0.2 rounded text-[10px] ${
                    activePoolId === p.id
                      ? 'bg-white/20 text-white'
                      : p.team_id
                        ? 'bg-violet-100 text-violet-700'
                        : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {p.team_id ? '团队池' : '公司池'}
                </span>
              </button>
            ))}
          </div>

          {quota && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
              <span>可领总数：<strong className="text-slate-900">{quota.pool_available_count}</strong></span>
              <span>今日新入池：<strong className="text-emerald-700">{quota.today_new_count}</strong></span>
              <span>
                我的剩余持有：
                <strong className="text-indigo-700">
                  {quota.max_hold_count > 0 ? `${quota.remaining_hold} / ${quota.max_hold_count}` : '不限'}
                </strong>
              </span>
              {quota.team_quota && (
                <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200">
                  团队总容量：<strong>{quota.team_quota.team_total_hold_count} / {quota.team_quota.team_total_max_hold}</strong>
                  <span className="text-indigo-500 ml-1">
                    (主管{quota.team_quota.manager_max_hold}+成员{quota.team_quota.members_max_hold})
                  </span>
                </span>
              )}
              <span>
                今日剩余可领：
                <strong className="text-slate-900">
                  {quota.daily_claim_limit > 0 ? `${quota.remaining_daily} / ${quota.daily_claim_limit}` : '不限'}
                </strong>
              </span>
            </div>
          )}
        </div>

        {/* 常用筛选预设条 */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-xs">
          <span className="text-slate-400">常用筛选：</span>
          {savedViews.map((v) => (
            <div key={v.id} className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 overflow-hidden">
              <button onClick={() => applyView(v)} className="px-2.5 py-1 text-slate-700 hover:bg-indigo-50 hover:text-indigo-700">
                {v.name}{v.is_shared ? ' (共享)' : ''}
              </button>
              {(v.owner_id === user?.id || (user && ['boss', 'admin'].includes(user.role))) && (
                <button
                  onClick={() => handleDeleteView(v.id)}
                  title="删除预设"
                  className="px-1.5 py-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </div>
          ))}
          {!savingView ? (
            <button
              onClick={() => setSavingView(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-dashed border-slate-300 text-slate-500 hover:text-indigo-600 hover:border-indigo-300"
            >
              <BookmarkPlus className="w-3.5 h-3.5" /> 保存当前筛选
            </button>
          ) : (
            <div className="inline-flex items-center gap-1.5">
              <input
                value={viewName}
                onChange={(e) => setViewName(e.target.value)}
                placeholder="预设名称"
                className="px-2 py-1 text-xs rounded-md border border-slate-300 w-32"
              />
              <button onClick={handleSaveView} className="px-2 py-1 rounded-md bg-indigo-600 text-white text-xs">保存</button>
              <button onClick={() => setSavingView(false)} className="px-2 py-1 rounded-md text-slate-500 text-xs">取消</button>
            </div>
          )}
        </div>

        {/* 多维筛选表单 */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 pt-2 border-t border-slate-100">
          <div className="col-span-2 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={keyword}
              onChange={(e) => { setKeyword(e.target.value); setPage(1); }}
              placeholder="搜索企业名称 / 税号 / 联系人"
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
            />
          </div>

          <select
            value={province}
            onChange={(e) => { setProvince(e.target.value); setCity(''); setDistrict(''); setPage(1); }}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
          >
            <option value="">全部省份</option>
            {Object.keys(REGION_OPTIONS).map((p) => <option key={p} value={p}>{p}</option>)}
          </select>

          <select
            value={city}
            disabled={!province}
            onChange={(e) => { setCity(e.target.value); setDistrict(''); setPage(1); }}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white disabled:bg-slate-50"
          >
            <option value="">全部城市</option>
            {cities.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>

          <select
            value={district}
            disabled={!city}
            onChange={(e) => { setDistrict(e.target.value); setPage(1); }}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white disabled:bg-slate-50"
          >
            <option value="">全部区县</option>
            {districts.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>

          <select value={entityType} onChange={(e) => { setEntityType(e.target.value); setPage(1); }} className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white">
            <option value="">全部主体类型</option>
            {ENTITY_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>

          <select value={product} onChange={(e) => { setProduct(e.target.value); setPage(1); }} className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white">
            <option value="">全部意向产品</option>
            {INTENDED_PRODUCTS.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>

          <select value={tier} onChange={(e) => { setTier(e.target.value); setPage(1); }} className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white">
            <option value="">全部客户分级</option>
            <option value="A">A 级（重点高潜）</option>
            <option value="B">B 级（标准意向）</option>
            <option value="C">C 级（长尾培育）</option>
          </select>

          <select value={tag} onChange={(e) => { setTag(e.target.value); setPage(1); }} className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white">
            <option value="">全部标签</option>
            {tagsOptions.map((t) => <option key={t} value={t}>#{t}</option>)}
          </select>

          <select value={leadSource} onChange={(e) => { setLeadSource(e.target.value); setPage(1); }} className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white">
            <option value="">全部来源</option>
            {sourcesOptions.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>

          <select value={hasPhone} onChange={(e) => { setHasPhone(e.target.value); setPage(1); }} className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white">
            <option value="">有无联系方式</option>
            <option value="true">仅看有手机号</option>
            <option value="false">仅看无手机号</option>
          </select>

          <button
            onClick={resetFilters}
            className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
          >
            <RotateCcw className="w-3.5 h-3.5" /> 重置筛选
          </button>
        </div>
      </div>

      {/* 批量操作栏 + 表格 */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70">
          <div className="flex items-center gap-3">
            <button
              onClick={toggleAll}
              disabled={selectableItems.length === 0}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-indigo-700 disabled:opacity-40"
            >
              <CheckSquare className="w-4 h-4" />
              {allSelected ? '取消全选本页' : `全选本页可领 (${selectableItems.length})`}
            </button>
            <button
              disabled={selectedIds.length === 0 || claiming || !canClaimRole}
              onClick={() => handleClaim(selectedIds)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <UserPlus className="w-3.5 h-3.5" />
              批量加入我的客户库 {selectedIds.length > 0 ? `(已选 ${selectedIds.length} 家)` : ''}
            </button>
            {user?.role === 'sales_manager' && quota?.team_quota && (
              <button
                disabled={selectedIds.length === 0 || assigning}
                onClick={() => setAssignModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 text-xs font-medium hover:bg-indigo-100 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                分配给团队销售 {selectedIds.length > 0 ? `(${selectedIds.length})` : ''}
              </button>
            )}
            <span className="text-xs text-slate-400">共匹配 {total} 条</span>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeClaimed}
              onChange={(e) => { setIncludeClaimed(e.target.checked); setPage(1); }}
              className="rounded border-slate-300 text-indigo-600"
            />
            显示已被认领（查重用，置灰不可选）
          </label>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-100">
              <tr>
                <th className="w-10 px-4 py-2.5">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    disabled={selectableItems.length === 0}
                    onChange={toggleAll}
                    className="rounded border-slate-300 text-indigo-600"
                  />
                </th>
                <th className="px-3 py-2.5 font-medium">企业名称 / 地区</th>
                <th className="px-3 py-2.5 font-medium">主体类型</th>
                <th className="px-3 py-2.5 font-medium">意向产品 / 标签</th>
                <th className="px-3 py-2.5 font-medium">分级</th>
                <th className="px-3 py-2.5 font-medium">主联系人 / 手机</th>
                <th className="px-3 py-2.5 font-medium">状态 / 冷却</th>
                <th className="px-4 py-2.5 font-medium text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-400">加载客户池数据中...</td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-400">当前筛选条件下暂无客户</td>
                </tr>
              ) : (
                items.map((item) => {
                  const isChecked = selectedIds.includes(item.id);
                  const disabledRow = !item.can_claim;
                  return (
                    <tr
                      key={item.id}
                      className={disabledRow ? 'bg-slate-50/70 text-slate-400' : 'hover:bg-indigo-50/30 transition-colors'}
                    >
                      <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          disabled={disabledRow}
                          onChange={() => toggleOne(item.id)}
                          className="rounded border-slate-300 text-indigo-600 disabled:opacity-40"
                        />
                      </td>
                      <td className="px-3 py-3 max-w-[260px]">
                        <Link
                          href={`/customers/${item.id}`}
                          className={`font-medium text-sm truncate block hover:text-indigo-600 hover:underline ${disabledRow ? 'text-slate-500' : 'text-slate-900'}`}
                        >
                          {item.company_name}
                        </Link>
                        <div className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-2">
                          <span>{[item.city, item.district].filter(Boolean).join('·') || '地区待补'}</span>
                          <span>·</span>
                          <span>{item.pool_name}</span>
                          {!item.credit_code && (
                            <span className="px-1 rounded bg-amber-50 text-amber-700 border border-amber-100">税号待补</span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">{item.entity_type || '-'}</td>
                      <td className="px-3 py-3 max-w-[220px]">
                        <div className="flex flex-wrap gap-1">
                          {item.intended_products.map((p) => (
                            <span key={p} className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[11px]">
                              {p}
                            </span>
                          ))}
                          {item.ai_tags.slice(0, 2).map((t) => (
                            <span key={t} className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[11px]">
                              #{t}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        {item.tier ? (
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                              item.tier === 'A'
                                ? 'bg-rose-50 text-rose-700 border border-rose-100'
                                : item.tier === 'B'
                                  ? 'bg-amber-50 text-amber-700 border border-amber-100'
                                  : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {item.tier} 级
                          </span>
                        ) : '-'}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className={disabledRow ? 'text-slate-500' : 'text-slate-800'}>
                          {item.primary_contact_name || '-'}
                          {item.primary_contact_role ? <span className="text-slate-400"> ({item.primary_contact_role})</span> : null}
                        </div>
                        <div className="font-mono text-[11px] mt-0.5 flex items-center gap-1">
                          <span>{item.primary_contact_phone || '无号码'}</span>
                          {item.is_phone_masked && (
                            <span title="认领至我的客户库后可见完整号码" className="text-amber-600">
                              <Lock className="w-3 h-3" />
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        {item.pool_status !== 'in_pool' ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-slate-200/80 text-slate-700 text-[11px]">
                            {item.owner_name || POOL_STATUS_LABELS[item.pool_status]}跟进中
                          </span>
                        ) : item.in_cooldown ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 text-[11px]">
                            <Clock className="w-3 h-3" /> 冷却至 {formatDate(item.cooldown_until)}
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-100 text-[11px]">
                            可认领
                            {item.reclaim_count > 0 ? ` · 退回${item.reclaim_count}次` : ''}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            onClick={() => setPreviewId(item.id)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-white text-slate-600 hover:text-indigo-700 hover:border-indigo-200"
                          >
                            <Eye className="w-3 h-3" /> 预览
                          </button>
                          <button
                            disabled={disabledRow || claiming}
                            onClick={() => handleClaim([item.id])}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-35 disabled:cursor-not-allowed"
                          >
                            加入我库
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* 分页 */}
        <div className="px-4 py-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
          <span>第 {page} 页 · 每页 20 条 · 共 {total} 条</span>
          <div className="flex gap-2">
            <button
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(p - 1, 1))}
              className="px-3 py-1 rounded-md border border-slate-200 bg-white disabled:opacity-40"
            >
              上一页
            </button>
            <button
              disabled={page * 20 >= total}
              onClick={() => setPage((p) => p + 1)}
              className="px-3 py-1 rounded-md border border-slate-200 bg-white disabled:opacity-40"
            >
              下一页
            </button>
          </div>
        </div>
      </div>

      {/* 抽屉与弹窗 */}
      <PoolPreviewDrawer
        customerId={previewId}
        onClose={() => setPreviewId(null)}
        onClaim={(id) => handleClaim([id])}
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
      {assignModalOpen && quota?.team_quota && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-sm shadow-xl overflow-hidden text-xs">
            <div className="px-5 py-4 border-b border-slate-100 font-semibold text-sm text-slate-900">
              将 {selectedIds.length} 家客户分配给团队成员
            </div>
            <div className="p-5 space-y-2.5">
              <div className="text-slate-500">选择接收成员（展示当前分池持有 / 上限）：</div>
              <div className="space-y-1.5 max-h-60 overflow-y-auto">
                {quota.team_quota.members.map((m) => (
                  <label
                    key={m.user_id}
                    className={`flex items-center justify-between p-2.5 rounded-lg border cursor-pointer ${
                      assignOwnerId === m.user_id ? 'border-indigo-500 bg-indigo-50' : 'border-slate-200 hover:bg-slate-50'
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
                      <span className="text-[10px] text-slate-400">{ROLE_LABELS[m.role]}</span>
                    </div>
                    <span className="font-mono text-[11px] text-indigo-700">
                      {m.hold_count} / {m.max_hold_count}
                    </span>
                  </label>
                ))}
              </div>
            </div>
            <div className="px-5 py-3 border-t border-slate-100 bg-slate-50 flex justify-end gap-2">
              <button onClick={() => setAssignModalOpen(false)} className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600">
                取消
              </button>
              <button disabled={!assignOwnerId || assigning} onClick={handleAssignToMember} className="px-4 py-1.5 rounded-lg bg-indigo-600 text-white font-medium disabled:opacity-40">
                {assigning ? '分配中...' : '确认分配'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
