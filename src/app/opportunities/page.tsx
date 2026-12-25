'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Plus, LayoutGrid, List, TrendingUp, CheckCircle2, XCircle, ArrowRight, ArrowLeft, RotateCcw, X } from 'lucide-react';
import { useAuth } from '@/components/AppShell';
import { SearchableCustomerSelect } from '@/components/SearchableCustomerSelect';
import {
  OPP_STAGE_LABELS,
  OPP_STAGE_PROBABILITY,
  type Opportunity,
  type OpportunityStage,
  type ProductSku,
} from '@/lib/types';

const BOARD_STAGES: OpportunityStage[] = ['qualification', 'demo', 'trial', 'negotiation', 'won'];

export default function OpportunitiesPage() {
  const { refreshKey } = useAuth();
  const [items, setItems] = useState<Opportunity[]>([]);
  const [products, setProducts] = useState<ProductSku[]>([]);
  const [customers, setCustomers] = useState<Array<{ id: string; company_name: string }>>([]);
  const [summary, setSummary] = useState({ total_amount: 0, weighted_amount: 0, won_amount: 0, open_count: 0 });
  const [view, setView] = useState<'kanban' | 'list'>('kanban');
  const [showCreate, setShowCreate] = useState(false);
  const [lostTarget, setLostTarget] = useState<Opportunity | null>(null);
  const [lostReason, setLostReason] = useState('');
  const [dragOppId, setDragOppId] = useState<string | null>(null);
  const [dragOverStage, setDragOverStage] = useState<OpportunityStage | null>(null);
  const [form, setForm] = useState({
    customer_id: '',
    title: '',
    product_code: 'bundle_dual_pro',
    amount: 9800,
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
      customers_options: Array<{ id: string; company_name: string }>;
      summary: typeof summary;
    };
    setItems(json.items);
    setProducts(json.products);
    setCustomers(json.customers_options);
    setSummary(json.summary);
    if (!form.customer_id && json.customers_options[0]) {
      setForm((f) => ({ ...f, customer_id: json.customers_options[0].id }));
    }
  }, [form.customer_id]);

  useEffect(() => {
    fetchData();
  }, [fetchData, refreshKey]);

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
        nextStage === 'won'
          ? `商机「${opp.title}」已赢单成交，关联客户已自动重点保护！`
          : nextStage === 'lost'
            ? `已记录输单原因并关闭商机`
            : isReactivate
              ? `商机「${opp.title}」已重新激活至「${OPP_STAGE_LABELS[nextStage]}」`
              : isRollback
                ? `已回退至「${OPP_STAGE_LABELS[nextStage]}」`
                : `已推进至「${OPP_STAGE_LABELS[nextStage]}」`,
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
            5 阶段标准销售漏斗 · 实时加权预测营收 · 赢单自动触发客户重点保护免回收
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
            onChange={(id) => setForm({ ...form, customer_id: id })}
            placeholder="搜索并选择关联客户..."
          />
          <input required placeholder="商机名称（如：XX代账双品包年付）" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-lg" />
          <select value={form.product_code} onChange={(e) => {
            const sku = products.find((p) => p.sku_code === e.target.value);
            setForm({ ...form, product_code: e.target.value, amount: sku?.unit_price ?? form.amount });
          }} className="px-3 py-2 border border-slate-200 rounded-lg bg-white">
            {products.map((p) => <option key={p.sku_code} value={p.sku_code}>{p.name} (¥{p.unit_price})</option>)}
          </select>
          <input type="number" min={0} required placeholder="预计金额" value={form.amount} onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })} className="px-3 py-2 border border-slate-200 rounded-lg" />
          <select value={form.stage} onChange={(e) => setForm({ ...form, stage: e.target.value as OpportunityStage })} className="px-3 py-2 border border-slate-200 rounded-lg bg-white">
            {BOARD_STAGES.map((s) => <option key={s} value={s}>{OPP_STAGE_LABELS[s]} ({OPP_STAGE_PROBABILITY[s]}%)</option>)}
          </select>
          <input type="date" value={form.expected_close_date} onChange={(e) => setForm({ ...form, expected_close_date: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-lg" />
          <input placeholder="备注说明（可选）" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="sm:col-span-2 px-3 py-2 border border-slate-200 rounded-lg" />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowCreate(false)} className="px-3 py-2 border border-slate-200 rounded-lg">取消</button>
            <button type="submit" className="px-4 py-2 bg-indigo-600 text-white rounded-lg font-medium">保存商机</button>
          </div>
        </form>
      )}

      {/* 看板视图 */}
      {view === 'kanban' ? (
        <div className="space-y-4">
          <div className="text-[11px] text-slate-400">
            提示：可直接按住任意商机卡片拖拽到目标阶段列，或点击卡片底部的「← 回退 / 推进 →」自由调整阶段。
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-3">
            {BOARD_STAGES.map((stage, stageIdx) => {
              const list = items.filter((i) => i.stage === stage);
              const sumAmt = list.reduce((s, o) => s + o.amount, 0);
              const prevStage = stageIdx > 0 ? BOARD_STAGES[stageIdx - 1] : null;
              const nextStage = stageIdx + 1 < BOARD_STAGES.length ? BOARD_STAGES[stageIdx + 1] : null;
              const isDropActive = dragOverStage === stage;
              return (
                <div
                  key={stage}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragOverStage !== stage) setDragOverStage(stage);
                  }}
                  onDragLeave={() => {
                    if (dragOverStage === stage) setDragOverStage(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOverStage(null);
                    const id = e.dataTransfer.getData('text/plain') || dragOppId;
                    setDragOppId(null);
                    const dragged = items.find((i) => i.id === id);
                    if (dragged && dragged.stage !== stage) {
                      void moveStage(dragged, stage);
                    }
                  }}
                  className={`rounded-xl p-3 space-y-2.5 min-h-[320px] transition-all border-2 ${
                    isDropActive
                      ? 'bg-indigo-50/70 border-indigo-400 border-dashed'
                      : 'bg-slate-100/80 border-transparent'
                  }`}
                >
                  <div className="flex items-center justify-between px-1">
                    <div className="text-xs font-semibold text-slate-800">
                      {OPP_STAGE_LABELS[stage]} <span className="text-slate-400">({list.length})</span>
                    </div>
                    <span className="text-[11px] font-medium text-indigo-700">{OPP_STAGE_PROBABILITY[stage]}%</span>
                  </div>
                  <div className="text-[11px] text-slate-500 px-1">小计：¥{sumAmt.toLocaleString()}</div>

                  <div className="space-y-2">
                    {list.map((opp) => (
                      <div
                        key={opp.id}
                        draggable
                        onDragStart={(e) => {
                          setDragOppId(opp.id);
                          e.dataTransfer.setData('text/plain', opp.id);
                        }}
                        onDragEnd={() => {
                          setDragOppId(null);
                          setDragOverStage(null);
                        }}
                        className={`bg-white rounded-lg border border-slate-200 p-3 space-y-2 shadow-xs cursor-grab active:cursor-grabbing ${
                          dragOppId === opp.id ? 'opacity-50 ring-2 ring-indigo-300' : ''
                        }`}
                      >
                        <div className="text-xs font-semibold text-slate-900 leading-snug">{opp.title}</div>
                        <Link href={`/customers/${opp.customer_id}`} className="block text-[11px] text-indigo-600 hover:underline truncate">
                          {opp.company_name}
                        </Link>
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold text-slate-900">¥{opp.amount.toLocaleString()}</span>
                          <span className="text-[11px] text-slate-400">{opp.expected_close_date || '待定'}</span>
                        </div>
                        <div className="flex items-center justify-between gap-1 pt-1.5 border-t border-slate-100 text-[11px]">
                          <span className="text-slate-400 truncate">{opp.owner_name}</span>
                          <div className="flex items-center gap-1 shrink-0">
                            {prevStage && (
                              <button
                                onClick={() => moveStage(opp, prevStage)}
                                title={`回退至「${OPP_STAGE_LABELS[prevStage]}」`}
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 hover:bg-amber-50 hover:text-amber-700"
                              >
                                <ArrowLeft className="w-3 h-3" /> 回退
                              </button>
                            )}
                            {nextStage && (
                              <button
                                onClick={() => moveStage(opp, nextStage)}
                                title={`推进至「${OPP_STAGE_LABELS[nextStage]}」`}
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
                              >
                                推进 <ArrowRight className="w-3 h-3" />
                              </button>
                            )}
                            {stage !== 'won' ? (
                              <button onClick={() => moveStage(opp, 'lost')} title="输单关闭" className="p-0.5 text-slate-400 hover:text-rose-600">
                                <XCircle className="w-3.5 h-3.5" />
                              </button>
                            ) : (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 ml-0.5" />
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>

          {/* 已输单关闭区：支持查看原因与重新激活 */}
          {items.some((i) => i.stage === 'lost') && (
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2.5">
              <div className="text-xs font-semibold text-slate-600">
                已输单关闭（{items.filter((i) => i.stage === 'lost').length} 单）
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {items
                  .filter((i) => i.stage === 'lost')
                  .map((opp) => (
                    <div key={opp.id} className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-700 truncate">{opp.title}</div>
                        <div className="text-[11px] text-rose-600 mt-0.5 truncate">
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
              {items.map((o) => (
                <tr key={o.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-medium text-slate-900">{o.title}</td>
                  <td className="px-3 py-3"><Link href={`/customers/${o.customer_id}`} className="text-indigo-600 hover:underline">{o.company_name}</Link></td>
                  <td className="px-3 py-3 font-bold">¥{o.amount.toLocaleString()}</td>
                  <td className="px-3 py-3">
                    <select value={o.stage} onChange={(e) => moveStage(o, e.target.value as OpportunityStage)} className="px-2 py-1 border border-slate-200 rounded bg-white text-xs">
                      {(Object.keys(OPP_STAGE_LABELS) as OpportunityStage[]).map((st) => (
                        <option key={st} value={st}>{OPP_STAGE_LABELS[st]} ({OPP_STAGE_PROBABILITY[st]}%)</option>
                      ))}
                    </select>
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
