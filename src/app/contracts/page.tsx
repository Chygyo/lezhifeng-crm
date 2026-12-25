'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Plus, FileText, CreditCard, Receipt, X, Trash2 } from 'lucide-react';
import { useAuth } from '@/components/AppShell';
import { SearchableCustomerSelect } from '@/components/SearchableCustomerSelect';
import { formatDate } from '@/lib/mask';
import {
  CONTRACT_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  type Contract,
  type PaymentMethod,
  type ProductSku,
} from '@/lib/types';

export default function ContractsPage() {
  const { user, refreshKey } = useAuth();
  const [items, setItems] = useState<Contract[]>([]);
  const [products, setProducts] = useState<ProductSku[]>([]);
  const [customers, setCustomers] = useState<Array<{ id: string; company_name: string }>>([]);
  const [summary, setSummary] = useState({ total_amount: 0, paid_amount: 0, unpaid_amount: 0, invoiced_amount: 0, collection_rate: 0 });
  const [showCreate, setShowCreate] = useState(false);
  const [payTarget, setPayTarget] = useState<Contract | null>(null);
  const [invoiceTarget, setInvoiceTarget] = useState<Contract | null>(null);
  const [payForm, setPayForm] = useState({ amount: 0, payment_method: 'bank_transfer' as PaymentMethod, remark: '' });
  const [invForm, setInvForm] = useState({ invoiced_amount: 0, invoice_no: '' });
  const [createForm, setCreateForm] = useState<{
    customer_id: string;
    title: string;
    items: Array<{ sku_code: string; qty: number; unit_price: number }>;
  }>({
    customer_id: '',
    title: '',
    items: [{ sku_code: 'lzf_bookkeeping_std', qty: 1, unit_price: 3980 }],
  });
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2800);
  };

  const fetchData = useCallback(async () => {
    const res = await fetch('/api/contracts', { cache: 'no-store' });
    if (!res.ok) return;
    const json = (await res.json()) as {
      items: Contract[];
      products: ProductSku[];
      customers_options: Array<{ id: string; company_name: string }>;
      summary: typeof summary;
    };
    setItems(json.items);
    setProducts(json.products);
    setCustomers(json.customers_options);
    setSummary(json.summary);
    if (!createForm.customer_id && json.customers_options[0]) {
      setCreateForm((f) => ({ ...f, customer_id: json.customers_options[0].id }));
    }
  }, [createForm.customer_id]);

  useEffect(() => {
    fetchData();
  }, [fetchData, refreshKey]);

  const canFinance = Boolean(user && ['boss', 'admin', 'sales_manager', 'finance'].includes(user.role));
  const canCreateContract = Boolean(user && ['boss', 'admin', 'sales_manager', 'sales', 'finance'].includes(user.role));

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/contracts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_id: createForm.customer_id,
        title: createForm.title,
        items: createForm.items.map((it) => ({
          sku_code: it.sku_code,
          qty: Number(it.qty),
          unit_price: Number(it.unit_price),
        })),
        status: 'active',
      }),
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.ok) {
      setShowCreate(false);
      setCreateForm({
        ...createForm,
        title: '',
        items: [{ sku_code: products[0]?.sku_code || 'lzf_bookkeeping_std', qty: 1, unit_price: products[0]?.unit_price || 3980 }],
      });
      showToast('合同已创建并生效（客户已自动重点保护）');
      fetchData();
    } else {
      showToast(json.message || '新建合同失败');
    }
  };

  const handlePay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    const res = await fetch(`/api/contracts/${payTarget.id}/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payForm),
    });
    const json = (await res.json()) as { message?: string };
    if (!res.ok) {
      showToast(json.message || '回款登记失败');
      return;
    }
    setPayTarget(null);
    showToast('已登记回款记录');
    fetchData();
  };

  const handleInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoiceTarget) return;
    const res = await fetch(`/api/contracts/${invoiceTarget.id}/invoice`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(invForm),
    });
    const json = (await res.json()) as { message?: string };
    if (!res.ok) {
      showToast(json.message || '开票登记失败');
      return;
    }
    setInvoiceTarget(null);
    showToast('已更新开票信息');
    fetchData();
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
          <h1 className="text-xl font-bold text-slate-900">合同、回款与开票管理</h1>
          <p className="text-xs text-slate-500 mt-0.5">多产品组合报价 · 分期回款进度跟踪 · 发票号留痕与客户自动加锁</p>
        </div>
        {canCreateContract && (
          <button onClick={() => setShowCreate(true)} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700">
            <Plus className="w-4 h-4" /> 新建合同
          </button>
        )}
      </div>

      {/* 财务 KPI */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500">生效合同总额</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">¥{summary.total_amount.toLocaleString()}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500">累计已回款</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1">¥{summary.paid_amount.toLocaleString()}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500">待收应收款</div>
          <div className="text-2xl font-bold text-amber-600 mt-1">¥{summary.unpaid_amount.toLocaleString()}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500">回款完成率</div>
          <div className="text-2xl font-bold text-indigo-700 mt-1">{summary.collection_rate}%</div>
        </div>
      </div>

      {showCreate && (
        <form onSubmit={handleCreate} className="bg-white rounded-xl border border-indigo-200 p-5 space-y-3 text-xs">
          <div className="font-semibold text-sm text-indigo-900 flex items-center gap-1.5">
            <FileText className="w-4 h-4" /> 新建多产品组合合同
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <SearchableCustomerSelect
              options={customers}
              value={createForm.customer_id}
              onChange={(id) => setCreateForm({ ...createForm, customer_id: id })}
              placeholder="搜索并选择签约客户..."
            />
            <input required placeholder="合同标题（如：XX代账双品年度合同）" value={createForm.title} onChange={(e) => setCreateForm({ ...createForm, title: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-lg" />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between text-slate-600 font-medium">
              <span>产品明细（支持多产品合并报价）</span>
              <button
                type="button"
                onClick={() => {
                  const first = products[0];
                  setCreateForm((prev) => ({
                    ...prev,
                    items: [...prev.items, { sku_code: first?.sku_code || 'ai_invoice_solo', qty: 1, unit_price: first?.unit_price || 1980 }],
                  }));
                }}
                className="text-indigo-600 hover:underline inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> 添加一行产品
              </button>
            </div>
            {createForm.items.map((it, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <select
                  value={it.sku_code}
                  onChange={(e) => {
                    const sku = products.find((p) => p.sku_code === e.target.value);
                    setCreateForm((prev) => ({
                      ...prev,
                      items: prev.items.map((row, i) =>
                        i === idx ? { ...row, sku_code: e.target.value, unit_price: sku?.unit_price ?? row.unit_price } : row,
                      ),
                    }));
                  }}
                  className="col-span-5 px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
                >
                  {products.map((p) => <option key={p.sku_code} value={p.sku_code}>{p.name}</option>)}
                </select>
                <input
                  type="number"
                  min={1}
                  value={it.qty}
                  onChange={(e) =>
                    setCreateForm((prev) => ({
                      ...prev,
                      items: prev.items.map((row, i) => (i === idx ? { ...row, qty: Math.max(Number(e.target.value), 1) } : row)),
                    }))
                  }
                  className="col-span-2 px-2.5 py-1.5 border border-slate-200 rounded-lg"
                  placeholder="数量"
                />
                <input
                  type="number"
                  min={0}
                  value={it.unit_price}
                  onChange={(e) =>
                    setCreateForm((prev) => ({
                      ...prev,
                      items: prev.items.map((row, i) => (i === idx ? { ...row, unit_price: Number(e.target.value) } : row)),
                    }))
                  }
                  className="col-span-3 px-2.5 py-1.5 border border-slate-200 rounded-lg"
                  placeholder="单价"
                />
                <div className="col-span-2 flex items-center justify-end gap-2">
                  <span className="font-semibold text-slate-700">¥{(it.qty * it.unit_price).toLocaleString()}</span>
                  {createForm.items.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setCreateForm((prev) => ({ ...prev, items: prev.items.filter((_, i) => i !== idx) }))}
                      className="text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between pt-2 border-t border-slate-100">
            <div className="text-sm">
              合同合计：<strong className="text-indigo-700">¥{createForm.items.reduce((s, r) => s + r.qty * r.unit_price, 0).toLocaleString()}</strong>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => setShowCreate(false)} className="px-3 py-1.5 border border-slate-200 rounded-lg">取消</button>
              <button type="submit" className="px-4 py-1.5 bg-indigo-600 text-white rounded-lg font-medium">保存并生效</button>
            </div>
          </div>
        </form>
      )}

      {/* 合同列表 */}
      <div className="space-y-3">
        {items.map((c) => {
          const pct = c.total_amount > 0 ? Math.min(Math.round((c.paid_amount / c.total_amount) * 100), 100) : 0;
          return (
            <div key={c.id} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-600">{c.contract_no}</span>
                    <span className="font-semibold text-sm text-slate-900">{c.title}</span>
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${c.status === 'completed' ? 'bg-emerald-50 text-emerald-700' : c.status === 'active' ? 'bg-indigo-50 text-indigo-700' : 'bg-slate-100 text-slate-600'}`}>
                      {CONTRACT_STATUS_LABELS[c.status]}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 flex flex-wrap gap-x-3 gap-y-1">
                    <Link href={`/customers/${c.customer_id}`} className="text-indigo-600 hover:underline">{c.company_name}</Link>
                    <span>负责人：{c.owner_name}</span>
                    <span>周期：{formatDate(c.start_date)} ~ {formatDate(c.end_date)}</span>
                    {c.invoice_no && <span className="font-mono text-slate-600">发票号：{c.invoice_no}</span>}
                  </div>
                </div>
                {canFinance && (
                  <div className="flex items-center gap-2 text-xs">
                    <button
                      onClick={() => {
                        setPayTarget(c);
                        setPayForm({ amount: Math.max(c.total_amount - c.paid_amount, 0), payment_method: 'bank_transfer', remark: '' });
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                    >
                      <CreditCard className="w-3.5 h-3.5" /> 登记回款
                    </button>
                    <button
                      onClick={() => {
                        setInvoiceTarget(c);
                        setInvForm({ invoiced_amount: c.paid_amount || c.total_amount, invoice_no: c.invoice_no || '' });
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    >
                      <Receipt className="w-3.5 h-3.5" /> 开票登记
                    </button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center text-xs">
                <div className="space-y-1">
                  <div className="flex justify-between">
                    <span className="text-slate-500">回款进度：{pct}%</span>
                    <span>
                      <strong className="text-emerald-700">¥{c.paid_amount.toLocaleString()}</strong> / ¥{c.total_amount.toLocaleString()}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${pct}%` }} />
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {c.items.map((it, idx) => (
                    <span key={idx} className="px-2 py-1 rounded bg-slate-50 border border-slate-100 text-slate-700">
                      {it.name} × {it.qty}（¥{it.amount.toLocaleString()}）
                    </span>
                  ))}
                </div>
              </div>

              {c.payments && c.payments.length > 0 && (
                <div className="pt-2 border-t border-slate-100 flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-slate-500">
                  {c.payments.map((p) => (
                    <span key={p.id}>
                      {formatDate(p.paid_at)} · <strong className="text-slate-700">¥{p.amount.toLocaleString()}</strong> ({PAYMENT_METHOD_LABELS[p.payment_method]}) {p.remark ? `· ${p.remark}` : ''}
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* 回款弹窗 */}
      {payTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-900/35" onClick={() => setPayTarget(null)} />
          <form onSubmit={handlePay} className="relative z-10 w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 p-6 space-y-4 text-xs">
            <div className="flex justify-between items-center">
              <h3 className="font-semibold text-base text-slate-900">登记分期回款</h3>
              <button type="button" onClick={() => setPayTarget(null)}><X className="w-4 h-4 text-slate-400" /></button>
            </div>
            <div className="text-slate-500">{payTarget.contract_no} · {payTarget.title}</div>
            <label className="block space-y-1">
              <span className="text-slate-600">
                本次回款金额 (元，最多可登记 ¥{Math.max(0, Math.round((payTarget.total_amount - payTarget.paid_amount) * 100) / 100).toLocaleString()})
              </span>
              <input
                type="number"
                step="0.01"
                min={0.01}
                max={Math.max(0.01, Math.round((payTarget.total_amount - payTarget.paid_amount) * 100) / 100)}
                required
                value={payForm.amount}
                onChange={(e) => setPayForm({ ...payForm, amount: Number(e.target.value) })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-slate-600">收款方式</span>
              <select value={payForm.payment_method} onChange={(e) => setPayForm({ ...payForm, payment_method: e.target.value as PaymentMethod })} className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white">
                {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((m) => <option key={m} value={m}>{PAYMENT_METHOD_LABELS[m]}</option>)}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-slate-600">备注</span>
              <input value={payForm.remark} onChange={(e) => setPayForm({ ...payForm, remark: e.target.value })} placeholder="如：二期进度款" className="w-full px-3 py-2 border border-slate-200 rounded-lg" />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setPayTarget(null)} className="px-4 py-2 border border-slate-200 rounded-lg">取消</button>
              <button type="submit" className="px-4 py-2 bg-emerald-600 text-white rounded-lg font-medium">确认登记</button>
            </div>
          </form>
        </div>
      )}

      {/* 开票弹窗 */}
      {invoiceTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-900/35" onClick={() => setInvoiceTarget(null)} />
          <form onSubmit={handleInvoice} className="relative z-10 w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 p-6 space-y-4 text-xs">
            <div className="flex justify-between items-center">
              <h3 className="font-semibold text-base text-slate-900">开票信息登记</h3>
              <button type="button" onClick={() => setInvoiceTarget(null)}><X className="w-4 h-4 text-slate-400" /></button>
            </div>
            <label className="block space-y-1">
              <span className="text-slate-600">已开票金额 (元，合同总额 ¥{invoiceTarget.total_amount.toLocaleString()})</span>
              <input
                type="number"
                step="0.01"
                min={0}
                max={invoiceTarget.total_amount}
                required
                value={invForm.invoiced_amount}
                onChange={(e) => setInvForm({ ...invForm, invoiced_amount: Number(e.target.value) })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-slate-600">发票号码</span>
              <input required value={invForm.invoice_no} onChange={(e) => setInvForm({ ...invForm, invoice_no: e.target.value })} placeholder="请输入电子发票号" className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono" />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setInvoiceTarget(null)} className="px-4 py-2 border border-slate-200 rounded-lg">取消</button>
              <button type="submit" className="px-4 py-2 bg-indigo-600 text-white rounded-lg font-medium">保存开票记录</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
