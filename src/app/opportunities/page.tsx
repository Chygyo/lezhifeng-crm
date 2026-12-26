'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Plus, LayoutGrid, List, TrendingUp, CheckCircle2, XCircle, ArrowRight, ArrowLeft, RotateCcw, X, Pencil } from 'lucide-react';
import { useAuth } from '@/components/AppShell';
import { SearchableCustomerSelect } from '@/components/SearchableCustomerSelect';
import { extractCompanyShortName } from '@/lib/contract-products';
import {
  CUSTOMER_TO_OPP_STAGE,
  MANUAL_OPP_STAGES,
  OPP_STAGE_LABELS,
  OPP_STAGE_PROBABILITY,
  type CustomerStage,
  type Opportunity,
  type OpportunityStage,
  type ProductSku,
} from '@/lib/types';

type OppCustomerOption = {
  id: string;
  company_name: string;
  stage?: CustomerStage;
  intended_products?: string[];
};

const BOARD_STAGES: OpportunityStage[] = ['qualification', 'demo', 'trial', 'negotiation', 'won'];

const STAGE_COL_STYLE: Record<
  OpportunityStage,
  {
    bar: string;
    badge: string;
    colBorder: string;
    colBg: string;
    headerBg: string;
    headerBorder: string;
  }
> = {
  qualification: {
    bar: 'bg-slate-400',
    badge: 'bg-slate-100 text-slate-700',
    colBorder: 'border-[#d6e0ec]',
    colBg: 'bg-[#f7f9fc]',
    headerBg: 'bg-white',
    headerBorder: 'border-[#e5ebf3]',
  },
  demo: {
    bar: 'bg-sky-500',
    badge: 'bg-sky-50 text-sky-700',
    colBorder: 'border-[#d6e0ec]',
    colBg: 'bg-[#f7f9fc]',
    headerBg: 'bg-white',
    headerBorder: 'border-[#e5ebf3]',
  },
  trial: {
    bar: 'bg-[#3f8cff]',
    badge: 'bg-[#eef5ff] text-[#2573e8]',
    colBorder: 'border-[#d6e0ec]',
    colBg: 'bg-[#f7f9fc]',
    headerBg: 'bg-white',
    headerBorder: 'border-[#e5ebf3]',
  },
  negotiation: {
    bar: 'bg-amber-500',
    badge: 'bg-amber-50 text-amber-700',
    colBorder: 'border-[#d6e0ec]',
    colBg: 'bg-[#f7f9fc]',
    headerBg: 'bg-white',
    headerBorder: 'border-[#e5ebf3]',
  },
  won: {
    bar: 'bg-emerald-500',
    badge: 'bg-emerald-100 text-emerald-700',
    colBorder: 'border-emerald-200',
    colBg: 'bg-emerald-50/40',
    headerBg: 'bg-emerald-50/80',
    headerBorder: 'border-emerald-200/80',
  },
  lost: {
    bar: 'bg-slate-300',
    badge: 'bg-slate-100 text-slate-600',
    colBorder: 'border-[#d6e0ec]',
    colBg: 'bg-[#f7f9fc]',
    headerBg: 'bg-white',
    headerBorder: 'border-[#e5ebf3]',
  },
};

function buildSuggestedOppTitle(cust?: OppCustomerOption): string {
  if (!cust) return '';
  const shortName = extractCompanyShortName(cust.company_name || '客户');
  const prods = (cust.intended_products ?? []).filter((p) => p && p !== '待挖掘');
  return `${shortName} - ${prods.slice(0, 2).join('/') || '财税软件合作'}`;
}

function OpportunitiesPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { refreshKey } = useAuth();
  const urlCustomerId = searchParams.get('customer_id') || '';
  const urlCreateFlag = searchParams.get('create') === '1';
  const initHandledRef = useRef<string>('');

  const [items, setItems] = useState<Opportunity[]>([]);
  const [products, setProducts] = useState<ProductSku[]>([]);
  const [customers, setCustomers] = useState<OppCustomerOption[]>([]);
  const [summary, setSummary] = useState({ total_amount: 0, weighted_amount: 0, won_amount: 0, open_count: 0 });
  const [view, setView] = useState<'kanban' | 'list'>('kanban');
  const [showCreate, setShowCreate] = useState(false);
  const [titleManual, setTitleManual] = useState(false);
  const [filterCustomerId, setFilterCustomerId] = useState(urlCustomerId);
  const [editingAmtId, setEditingAmtId] = useState<string | null>(null);
  const [editingAmtVal, setEditingAmtVal] = useState('');
  const [lostTarget, setLostTarget] = useState<Opportunity | null>(null);
  const [lostReason, setLostReason] = useState('');
  const [dragOppId, setDragOppId] = useState<string | null>(null);
  const [dragOverStage, setDragOverStage] = useState<OpportunityStage | null>(null);
  const [form, setForm] = useState({
    customer_id: '',
    title: '',
    product_code: 'basic_tax_bookkeeping_filing',
    amount: 0,
    stage: 'qualification' as OpportunityStage,
    expected_close_date: '',
    notes: '',
  });
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2800);
  };

  const fetchData = useCallback(async () => {
    const res = await fetch('/api/opportunities', { cache: 'no-store' });
    if (!res.ok) return;
    const json = (await res.json()) as {
      items: Opportunity[];
      products: ProductSku[];
      customers_options: OppCustomerOption[];
      summary: typeof summary;
    };
    setItems(json.items);
    setProducts(json.products);
    setCustomers(json.customers_options);
    setSummary(json.summary);
    setForm((f) => ({
      ...f,
      customer_id: f.customer_id || json.customers_options[0]?.id || '',
      product_code:
        json.products.some((p) => p.sku_code === f.product_code)
          ? f.product_code
          : (json.products[0]?.sku_code || f.product_code),
    }));
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData, refreshKey]);

  // 响应从「我的客户库」或「客户 360° 详情页」传入的 URL 参数
  useEffect(() => {
    setFilterCustomerId(urlCustomerId);
    const key = `${urlCustomerId}|${urlCreateFlag ? '1' : '0'}`;
    if (!urlCustomerId || customers.length === 0 || initHandledRef.current === key) return;
    const targetCust = customers.find((c) => c.id === urlCustomerId);
    if (!targetCust) return;
    initHandledRef.current = key;
    if (urlCreateFlag) {
      const mappedStage = targetCust.stage ? CUSTOMER_TO_OPP_STAGE[targetCust.stage] : undefined;
      const safeStage: OpportunityStage =
        mappedStage && mappedStage !== 'won' ? mappedStage : 'qualification';
      setForm((f) => ({
        ...f,
        customer_id: targetCust.id,
        title: buildSuggestedOppTitle(targetCust),
        stage: safeStage,
      }));
      setTitleManual(false);
      setShowCreate(true);
    }
  }, [urlCustomerId, urlCreateFlag, customers]);

  const handleSaveAmount = async (opp: Opportunity) => {
    const val = Number(editingAmtVal);
    if (!Number.isFinite(val) || val < 0) {
      showToast('请输入有效的金额');
      return;
    }
    const res = await fetch(`/api/opportunities/${opp.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: val }),
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    setEditingAmtId(null);
    if (res.ok) {
      showToast(`已更新商机「${opp.title}」预计金额为 ¥${val.toLocaleString()}`);
      fetchData();
    } else {
      showToast(json.message || '金额更新失败');
    }
  };

  const visibleItems = filterCustomerId
    ? items.filter((i) => i.customer_id === filterCustomerId)
    : items;
  const focusedCustomer = filterCustomerId
    ? customers.find((c) => c.id === filterCustomerId) ?? null
    : null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/opportunities', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_id: form.customer_id,
        title: form.title,
        product_codes: [form.product_code],
        amount: Number(form.amount),
        stage: form.stage,
        expected_close_date: form.expected_close_date || null,
        notes: form.notes || null,
      }),
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.ok) {
      setShowCreate(false);
      setForm({ ...form, title: '', notes: '' });
      showToast('已创建商机');
      fetchData();
    } else {
      showToast(json.message || '创建商机失败');
    }
  };

  const moveStage = async (opp: Opportunity, nextStage: OpportunityStage, reason?: string) => {
    if (nextStage === 'won') {
      showToast('「赢单成交」不可主动选择，请点击「去签约」签订合同并登记回款后自动触发');
      return;
    }
    if (opp.stage === 'won') {
      showToast('该商机已签约回款成交，不可手动变更阶段');
      return;
    }
    if (nextStage === 'lost' && !reason) {
      setLostTarget(opp);
      setLostReason('');
      return;
    }
    const res = await fetch(`/api/opportunities/${opp.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stage: nextStage, ...(reason ? { lost_reason: reason } : {}) }),
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.ok) {
      const prevIdx = BOARD_STAGES.indexOf(opp.stage);
      const nextIdx = BOARD_STAGES.indexOf(nextStage);
      const isRollback = prevIdx !== -1 && nextIdx !== -1 && nextIdx < prevIdx;
      const isReactivate = opp.stage === 'lost' && nextStage !== 'lost';
      showToast(
        nextStage === 'lost'
          ? '已记录输单原因并关闭商机'
          : isReactivate
            ? `商机「${opp.title}」已重新激活至「${OPP_STAGE_LABELS[nextStage]}」`
            : isRollback
              ? `已回退至「${OPP_STAGE_LABELS[nextStage]}」（已同步客户阶段）`
              : `已推进至「${OPP_STAGE_LABELS[nextStage]}」（已同步客户阶段）`,
      );
      fetchData();
    } else {
      showToast(json.message || '阶段变更失败');
    }
  };

  return (
    <div className="space-y-5">
      {toast && (
        <div className="fixed top-4 right-6 z-50 px-4 py-2.5 rounded-lg bg-slate-900 text-white text-xs shadow-lg">
          {toast}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">商机与销售漏斗</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            5 阶段标准销售漏斗 · 前 4 阶段可自由推进/拖拽 · 赢单成交需签约合同并登记回款后自动触发
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
            <button onClick={() => setView('kanban')} className={`px-2.5 py-1 rounded-md text-xs inline-flex items-center gap-1 ${view === 'kanban' ? 'bg-indigo-50 text-indigo-700 font-medium' : 'text-slate-600'}`}>
              <LayoutGrid className="w-3.5 h-3.5" /> 看板
            </button>
            <button onClick={() => setView('list')} className={`px-2.5 py-1 rounded-md text-xs inline-flex items-center gap-1 ${view === 'list' ? 'bg-indigo-50 text-indigo-700 font-medium' : 'text-slate-600'}`}>
              <List className="w-3.5 h-3.5" /> 列表
            </button>
          </div>
          <button
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700"
          >
            <Plus className="w-4 h-4" /> 新建商机
          </button>
        </div>
      </div>

      {/* KPI */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500">进行中商机数</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{summary.open_count}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500">漏斗在途总额</div>
          <div className="text-2xl font-bold text-indigo-700 mt-1">¥{summary.total_amount.toLocaleString()}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500">加权预测营收</div>
          <div className="text-2xl font-bold text-sky-700 mt-1">¥{summary.weighted_amount.toLocaleString()}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500">已赢单总额</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1">¥{summary.won_amount.toLocaleString()}</div>
        </div>
      </div>

      {/* 新建商机面板 */}
      {showCreate && (
        <form onSubmit={handleCreate} className="bg-white rounded-xl border border-indigo-200 p-5 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="sm:col-span-3 font-semibold text-sm text-indigo-900 flex items-center gap-1.5">
            <TrendingUp className="w-4 h-4" /> 新建商机
          </div>
          <SearchableCustomerSelect
            options={customers}
            value={form.customer_id}
            onChange={(id) => {
              const targetCust = customers.find((c) => c.id === id);
              const mappedStage = targetCust?.stage ? CUSTOMER_TO_OPP_STAGE[targetCust.stage] : undefined;
              const safeStage: OpportunityStage =
                mappedStage && mappedStage !== 'won' ? mappedStage : form.stage;
              setForm((prev) => ({
                ...prev,
                customer_id: id,
                title: !titleManual && targetCust ? buildSuggestedOppTitle(targetCust) : prev.title,
                stage: safeStage,
              }));
            }}
            placeholder="搜索并选择关联客户..."
          />
          <input
            required
            placeholder="商机名称（如：XX代账双品包年付）"
            value={form.title}
            onChange={(e) => {
              setTitleManual(e.target.value.trim().length > 0);
              setForm({ ...form, title: e.target.value });
            }}
            className="px-3 py-2 border border-slate-200 rounded-lg"
          />
          <select value={form.product_code} onChange={(e) => {
            const sku = products.find((p) => p.sku_code === e.target.value);
            setForm({ ...form, product_code: e.target.value, amount: sku?.unit_price ?? form.amount });
          }} className="px-3 py-2 border border-slate-200 rounded-lg bg-white">
            {products.map((p) => <option key={p.sku_code} value={p.sku_code}>{p.name} (¥{p.unit_price})</option>)}
          </select>
          <input type="number" min={0} required placeholder="预计金额" value={form.amount} onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })} className="px-3 py-2 border border-slate-200 rounded-lg" />
          <select value={form.stage} onChange={(e) => setForm({ ...form, stage: e.target.value as OpportunityStage })} className="px-3 py-2 border border-slate-200 rounded-lg bg-white">
            {MANUAL_OPP_STAGES.map((s) => <option key={s} value={s}>{OPP_STAGE_LABELS[s]} ({OPP_STAGE_PROBABILITY[s]}%)</option>)}
            <option value="won" disabled>赢单成交（100% · 签约回款自动触发）</option>
          </select>
          <input type="date" value={form.expected_close_date} onChange={(e) => setForm({ ...form, expected_close_date: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-lg" />
          <input placeholder="备注说明（可选）" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="sm:col-span-2 px-3 py-2 border border-slate-200 rounded-lg" />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowCreate(false)} className="px-3 py-2 border border-slate-200 rounded-lg">取消</button>
            <button type="submit" className="px-4 py-2 bg-indigo-600 text-white rounded-lg font-medium">保存商机</button>
          </div>
        </form>
      )}

      {/* 客户聚焦筛选提示条 */}
      {filterCustomerId && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-indigo-900">
          <div className="flex flex-wrap items-center gap-2">
            <span>
              当前聚焦客户：
              <strong className="ml-1">
                {focusedCustomer?.company_name || visibleItems[0]?.company_name || '指定客户'}
              </strong>
              （共 {visibleItems.length} 单商机）
            </span>
            <Link
              href={`/customers/${filterCustomerId}?tab=opps`}
              className="text-[#2573e8] hover:underline font-medium"
            >
              查看 360° 档案 →
            </Link>
          </div>
          <button
            type="button"
            onClick={() => {
              setFilterCustomerId('');
              router.replace('/opportunities', { scroll: false });
            }}
            className="px-2.5 py-1 rounded border border-indigo-200 bg-white text-indigo-700 hover:bg-indigo-100 font-medium"
          >
            显示全部商机
          </button>
        </div>
      )}

      {/* 看板视图 */}
      {view === 'kanban' ? (
        <div className="space-y-4">
          <div className="px-4 py-2.5 rounded-xl bg-white/90 border border-[#e2eaf4] text-[13px] text-slate-500">
            提示：前 4 阶段支持拖拽或点击「← 回退 / 推进 →」自由调整，并与客户跟进阶段实时同步；点击金额可快速修改；进入「报价谈判」后点击「去签约 →」，合同登记回款即自动变更至「赢单成交」。
          </div>
          <div className="overflow-x-auto pb-2">
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3.5 xl:min-w-[1180px]">
            {BOARD_STAGES.map((stage, stageIdx) => {
              const list = visibleItems.filter((i) => i.stage === stage);
              const sumAmt = list.reduce((s, o) => s + o.amount, 0);
              const prevStage = stageIdx > 0 ? BOARD_STAGES[stageIdx - 1] : null;
              const nextStage = stageIdx + 1 < BOARD_STAGES.length && BOARD_STAGES[stageIdx + 1] !== 'won' ? BOARD_STAGES[stageIdx + 1] : null;
              const isWonCol = stage === 'won';
              const isDropActive = !isWonCol && dragOverStage === stage;
              const stStyle = STAGE_COL_STYLE[stage];
              return (
                <div
                  key={stage}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (!isWonCol && dragOverStage !== stage) setDragOverStage(stage);
                  }}
                  onDragLeave={() => {
                    if (dragOverStage === stage) setDragOverStage(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOverStage(null);
                    const id = e.dataTransfer.getData('text/plain') || dragOppId;
                    setDragOppId(null);
                    if (isWonCol) {
                      showToast('「赢单成交」不可手动拖入，需签订合同并登记回款后自动触发');
                      return;
                    }
                    const dragged = items.find((i) => i.id === id);
                    if (dragged && dragged.stage !== stage) {
                      void moveStage(dragged, stage);
                    }
                  }}
                  className={`rounded-xl overflow-hidden flex flex-col min-h-[420px] shadow-[0_1px_3px_rgba(18,42,77,0.05)] transition-all ${
                    isDropActive
                      ? 'border-2 border-dashed border-[#3f8cff] bg-[#eef5ff]/70 ring-2 ring-[#3f8cff]/15'
                      : `border ${stStyle.colBorder} ${stStyle.colBg}`
                  }`}
                >
                  <div className={`h-[3px] w-full ${stStyle.bar}`} />
                  <div className={`px-3.5 py-3 border-b ${stStyle.headerBg} ${stStyle.headerBorder} space-y-1.5`}>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[15px] font-semibold text-slate-900 truncate">
                          {OPP_STAGE_LABELS[stage]}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[12px] font-semibold shrink-0">
                          {list.length}
                        </span>
                      </div>
                      <span className={`px-2 py-0.5 rounded-md text-[12px] font-semibold shrink-0 ${stStyle.badge}`}>
                        {OPP_STAGE_PROBABILITY[stage]}%
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[13px] font-medium text-slate-500">
                        小计：¥{sumAmt.toLocaleString()}
                      </span>
                      {isWonCol && (
                        <span className="text-[12px] px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 font-medium shrink-0">
                          回款自动触发
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex-1 p-3 space-y-3">
                    {list.length === 0 ? (
                      <div className="h-28 rounded-lg border border-dashed border-[#d5dfec] bg-white/60 flex items-center justify-center text-[13px] text-slate-400 select-none">
                        {isWonCol ? '签约回款后自动进入' : '暂无商机 · 可拖拽至此'}
                      </div>
                    ) : (
                      list.map((opp) => (
                      <div
                        key={opp.id}
                        draggable={stage !== 'won'}
                        onDragStart={(e) => {
                          if (stage === 'won') return;
                          setDragOppId(opp.id);
                          e.dataTransfer.setData('text/plain', opp.id);
                        }}
                        onDragEnd={() => {
                          setDragOppId(null);
                          setDragOverStage(null);
                        }}
                        className={`bg-white rounded-lg border p-3.5 space-y-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.05)] transition-all ${
                          stage === 'won'
                            ? 'border-emerald-200 cursor-default'
                            : 'border-[#dce4ef] hover:border-[#90beff] hover:shadow-sm cursor-grab active:cursor-grabbing'
                        } ${
                          dragOppId === opp.id ? 'opacity-50 ring-2 ring-indigo-300' : ''
                        }`}
                      >
                        <div className="text-xs font-semibold text-slate-900 leading-snug">{opp.title}</div>
                        <Link href={`/customers/${opp.customer_id}`} className="block text-[13px] text-indigo-600 hover:underline truncate">
                          {opp.company_name}
                        </Link>
                        <div className="flex items-center justify-between gap-2 text-xs">
                          {editingAmtId === opp.id ? (
                            <div className="flex items-center gap-1 flex-1">
                              <input
                                type="number"
                                min={0}
                                autoFocus
                                value={editingAmtVal}
                                onChange={(e) => setEditingAmtVal(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') void handleSaveAmount(opp);
                                  if (e.key === 'Escape') setEditingAmtId(null);
                                }}
                                onBlur={() => void handleSaveAmount(opp)}
                                className="w-28 h-8 px-2 rounded border border-indigo-400 font-mono text-[13px] focus:outline-none"
                              />
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingAmtId(opp.id);
                                setEditingAmtVal(String(opp.amount));
                              }}
                              title="点击快速修改预计金额"
                              className="inline-flex items-center gap-1 font-bold text-slate-900 hover:text-indigo-700 group"
                            >
                              <span>
                                {opp.amount > 0 ? `¥${opp.amount.toLocaleString()}` : '待填金额'}
                              </span>
                              <Pencil className="w-3 h-3 text-slate-300 group-hover:text-indigo-600" />
                            </button>
                          )}
                          <span className="text-[12.5px] text-slate-400 shrink-0">{opp.expected_close_date || '待定'}</span>
                        </div>
                        <div className="flex items-center justify-between gap-1 pt-2 border-t border-slate-100 text-[12.5px]">
                          <span className="text-slate-400 truncate">{opp.owner_name}</span>
                          <div className="flex items-center gap-1 shrink-0">
                            {stage !== 'won' ? (
                              <>
                                {prevStage && (
                                  <button
                                    onClick={() => moveStage(opp, prevStage)}
                                    title={`回退至「${OPP_STAGE_LABELS[prevStage]}」`}
                                    className="inline-flex items-center gap-0.5 px-2 py-1 rounded bg-slate-100 text-slate-600 hover:bg-amber-50 hover:text-amber-700"
                                  >
                                    <ArrowLeft className="w-3 h-3" /> 回退
                                  </button>
                                )}
                                {nextStage ? (
                                  <button
                                    onClick={() => moveStage(opp, nextStage)}
                                    title={`推进至「${OPP_STAGE_LABELS[nextStage]}」`}
                                    className="inline-flex items-center gap-0.5 px-2 py-1 rounded bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
                                  >
                                    推进 <ArrowRight className="w-3 h-3" />
                                  </button>
                                ) : (
                                  <Link
                                    href={`/contracts?tab=quote&customer_id=${opp.customer_id}&opportunity_id=${opp.id}`}
                                    title="前往报价与合同中心签约并登记回款，完成后自动赢单成交"
                                    className="inline-flex items-center gap-0.5 px-2 py-1 rounded bg-emerald-600 text-white hover:bg-emerald-700 font-medium"
                                  >
                                    去签约 <ArrowRight className="w-3 h-3" />
                                  </Link>
                                )}
                                <button onClick={() => moveStage(opp, 'lost')} title="输单关闭" className="p-1 text-slate-400 hover:text-rose-600">
                                  <XCircle className="w-4 h-4" />
                                </button>
                              </>
                            ) : (
                              <div className="flex items-center gap-1.5">
                                <Link
                                  href="/contracts"
                                  className="text-[12.5px] text-emerald-700 hover:underline font-medium"
                                >
                                  查看合同
                                </Link>
                                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    )))}
                  </div>
                </div>
              );
            })}
          </div>
          </div>

          {/* 已输单关闭区：支持查看原因与重新激活 */}
          {visibleItems.some((i) => i.stage === 'lost') && (
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2.5">
              <div className="text-xs font-semibold text-slate-600">
                已输单关闭（{visibleItems.filter((i) => i.stage === 'lost').length} 单）
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {visibleItems
                  .filter((i) => i.stage === 'lost')
                  .map((opp) => (
                    <div key={opp.id} className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-700 truncate">{opp.title}</div>
                        <div className="text-[13px] text-rose-600 mt-0.5 truncate">
                          原因：{opp.lost_reason || '未填写'}
                        </div>
                      </div>
                      <button
                        onClick={() => moveStage(opp, 'qualification')}
                        className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-indigo-200 bg-white text-indigo-700 hover:bg-indigo-50"
                      >
                        <RotateCcw className="w-3 h-3" /> 重新激活
                      </button>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-100">
              <tr>
                <th className="px-4 py-2.5">商机名称</th>
                <th className="px-3 py-2.5">关联客户</th>
                <th className="px-3 py-2.5">金额</th>
                <th className="px-3 py-2.5">阶段 / 赢率</th>
                <th className="px-3 py-2.5">预计结单</th>
                <th className="px-4 py-2.5 text-right">负责人</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleItems.map((o) => (
                <tr key={o.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-medium text-slate-900">{o.title}</td>
                  <td className="px-3 py-3"><Link href={`/customers/${o.customer_id}`} className="text-indigo-600 hover:underline">{o.company_name}</Link></td>
                  <td className="px-3 py-3 font-bold">¥{o.amount.toLocaleString()}</td>
                  <td className="px-3 py-3">
                    {o.stage === 'won' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 font-medium">
                        <CheckCircle2 className="w-3 h-3" /> 赢单成交 (100% · 已回款)
                      </span>
                    ) : (
                      <div className="inline-flex items-center gap-2">
                        <select value={o.stage} onChange={(e) => moveStage(o, e.target.value as OpportunityStage)} className="px-2 py-1 border border-slate-200 rounded bg-white text-xs">
                          {(Object.keys(OPP_STAGE_LABELS) as OpportunityStage[]).map((st) => (
                            <option key={st} value={st} disabled={st === 'won'}>
                              {OPP_STAGE_LABELS[st]} ({OPP_STAGE_PROBABILITY[st]}%{st === 'won' ? ' · 签约回款自动变更' : ''})
                            </option>
                          ))}
                        </select>
                        {o.stage !== 'lost' && (
                          <Link
                            href={`/contracts?tab=quote&customer_id=${o.customer_id}&opportunity_id=${o.id}`}
                            className="text-[13px] text-emerald-700 hover:underline font-medium whitespace-nowrap"
                          >
                            去签约
                          </Link>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-3 text-slate-500">{o.expected_close_date || '-'}</td>
                  <td className="px-4 py-3 text-right text-slate-600">{o.owner_name}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 输单原因弹窗 */}
      {lostTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-900/35" onClick={() => setLostTarget(null)} />
          <div className="relative z-10 w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-base text-slate-900">填写输单原因</h3>
              <button onClick={() => setLostTarget(null)}><X className="w-4 h-4 text-slate-400" /></button>
            </div>
            <div className="text-slate-500">{lostTarget.title}</div>
            <div className="flex flex-wrap gap-1.5">
              {['预算不足', '选择了竞品', '客户暂缓项目', '决策人变动'].map((r) => (
                <button key={r} type="button" onClick={() => setLostReason(r)} className="px-2.5 py-1 rounded-full border border-slate-200 bg-slate-50 hover:bg-indigo-50">
                  {r}
                </button>
              ))}
            </div>
            <textarea
              rows={3}
              value={lostReason}
              onChange={(e) => setLostReason(e.target.value)}
              placeholder="请简要说明输单原因，用于后期复盘..."
              className="w-full px-3 py-2 border border-slate-200 rounded-lg"
            />
            <div className="flex justify-end gap-2">
              <button onClick={() => setLostTarget(null)} className="px-4 py-2 border border-slate-200 rounded-lg">取消</button>
              <button
                disabled={lostReason.trim().length < 2}
                onClick={async () => {
                  const target = lostTarget;
                  const reason = lostReason.trim();
                  setLostTarget(null);
                  await moveStage(target, 'lost', reason);
                }}
                className="px-4 py-2 bg-rose-600 text-white rounded-lg font-medium disabled:opacity-45"
              >
                确认输单关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function OpportunitiesPage() {
  return (
    <Suspense fallback={<div className="py-16 text-center text-sm text-slate-400">加载商机与销售漏斗...</div>}>
      <OpportunitiesPageInner />
    </Suspense>
  );
}
