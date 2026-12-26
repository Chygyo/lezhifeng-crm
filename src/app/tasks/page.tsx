'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Plus, CheckCircle2, Circle, Trash2, Clock, CreditCard, X } from 'lucide-react';
import { useAuth } from '@/components/AppShell';
import { SearchableCustomerSelect } from '@/components/SearchableCustomerSelect';
import { formatDateTime } from '@/lib/mask';
import {
  PAYMENT_METHOD_LABELS,
  ROLE_LABELS,
  TASK_PRIORITY_LABELS,
  type AppRole,
  type CrmTask,
  type PaymentConfirmPayload,
  type PaymentMethod,
  type TaskPriority,
} from '@/lib/types';

function buildDefaultConfirmRemark(amount: number, origRemark?: string | null): string {
  const num = Number.isFinite(amount) && amount > 0 ? amount : 0;
  const amtText = num.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
  const base = `确认收到回款 ¥${amtText}元`;
  const orig = (origRemark ?? '').trim();
  if (!orig) return base;
  if (orig.startsWith('确认收到回款')) return orig;
  return `${base}（${orig}）`;
}

export default function TasksPage() {
  const { user, refreshKey } = useAuth();
  const [items, setItems] = useState<CrmTask[]>([]);
  const [customers, setCustomers] = useState<Array<{ id: string; company_name: string }>>([]);
  const [assignableUsers, setAssignableUsers] = useState<Array<{ id: string; full_name: string; role: AppRole }>>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [syncFollowup, setSyncFollowup] = useState(true);
  const [form, setForm] = useState({
    title: '',
    customer_id: '',
    assignee_id: '',
    due_at: new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 16),
    priority: 'high' as TaskPriority,
    remark: '',
  });
  const canConfirmPayment = Boolean(user && ['boss', 'admin', 'sales_manager', 'finance'].includes(user.role));
  const [confirmTask, setConfirmTask] = useState<CrmTask | null>(null);
  const [confirmOrigRemark, setConfirmOrigRemark] = useState('');
  const [confirmRemarkTouched, setConfirmRemarkTouched] = useState(false);
  const [confirmForm, setConfirmForm] = useState({
    amount: 0,
    paid_at: new Date().toISOString().slice(0, 10),
    payment_method: 'bank_transfer' as PaymentMethod,
    remark: '',
  });
  const [confirming, setConfirming] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  };

  const fetchData = useCallback(async () => {
    const res = await fetch('/api/tasks', { cache: 'no-store' });
    if (!res.ok) return;
    const json = (await res.json()) as {
      items: CrmTask[];
      customers_options: Array<{ id: string; company_name: string }>;
      assignable_users?: Array<{ id: string; full_name: string; role: AppRole }>;
    };
    setItems(json.items);
    setCustomers(json.customers_options);
    setAssignableUsers(json.assignable_users ?? []);
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData, refreshKey]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: form.title,
        customer_id: form.customer_id || null,
        assignee_id: form.assignee_id || user?.id || undefined,
        due_at: new Date(form.due_at).toISOString(),
        priority: form.priority,
        remark: form.remark || null,
      }),
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.ok) {
      setShowCreate(false);
      setForm({ ...form, title: '', remark: '' });
      showToast('已新增待办任务');
      fetchData();
    } else {
      showToast(json.message || '新增任务失败');
    }
  };

  const toggleDone = async (task: CrmTask) => {
    const done = task.status !== 'done';
    const res = await fetch(`/api/tasks/${task.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ done, log_followup: done && syncFollowup }),
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.ok) {
      showToast(done && syncFollowup && task.customer_id ? '任务已完成，并同步写入客户跟进保活' : done ? '任务已完成' : '已重新打开任务');
      fetchData();
    } else {
      showToast(json.message || '更新任务状态失败');
    }
  };

  const handleDelete = async (id: string) => {
    const res = await fetch(`/api/tasks/${id}`, { method: 'DELETE' });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.ok) {
      showToast('已删除任务');
      fetchData();
    } else {
      showToast(json.message || '删除任务失败');
    }
  };

  const openConfirmModal = (task: CrmTask) => {
    const p = (task.payload ?? {}) as Partial<PaymentConfirmPayload>;
    const amt = Number(p.amount ?? 0);
    const orig = (p.remark ?? task.remark ?? '').trim();
    setConfirmTask(task);
    setConfirmOrigRemark(orig);
    setConfirmRemarkTouched(false);
    setConfirmForm({
      amount: amt,
      paid_at: (p.paid_at || new Date().toISOString()).slice(0, 10),
      payment_method: (p.payment_method ?? 'bank_transfer') as PaymentMethod,
      remark: buildDefaultConfirmRemark(amt, orig),
    });
  };

  const handleConfirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmTask) return;
    setConfirming(true);
    try {
      const res = await fetch(`/api/tasks/${confirmTask.id}/confirm-payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: confirmForm.amount,
          paid_at: confirmForm.paid_at,
          payment_method: confirmForm.payment_method,
          remark: confirmForm.remark.trim() || null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        message?: string;
        auto_won?: { customer_won?: boolean; opportunity_title?: string | null } | null;
      };
      if (!res.ok) {
        showToast(json.message || '确认入账失败');
        return;
      }
      setConfirmTask(null);
      showToast(
        json.auto_won?.customer_won
          ? `已确认回款入账，客户与商机${json.auto_won.opportunity_title ? `「${json.auto_won.opportunity_title}」` : ''}已自动变更为「赢单成交」`
          : '已确认回款入账并同步更新合同进度',
      );
      fetchData();
    } finally {
      setConfirming(false);
    }
  };

  const nowMs = Date.now();
  const paymentPending = items.filter((t) => t.status === 'todo' && t.task_type === 'payment_confirm');
  const overdue = items.filter(
    (t) => t.status === 'todo' && t.task_type !== 'payment_confirm' && new Date(t.due_at).getTime() < nowMs,
  );
  const upcoming = items.filter(
    (t) => t.status === 'todo' && t.task_type !== 'payment_confirm' && new Date(t.due_at).getTime() >= nowMs,
  );
  const doneList = items.filter((t) => t.status === 'done');

  const renderGroup = (title: string, list: CrmTask[], accent: string) => (
    <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
      <div className={`px-4 py-2.5 border-b border-slate-100 text-xs font-semibold flex items-center justify-between ${accent}`}>
        <span>{title} ({list.length})</span>
      </div>
      {list.length === 0 ? (
        <div className="py-6 text-center text-xs text-slate-400">暂无任务</div>
      ) : (
        <div className="divide-y divide-slate-100">
          {list.map((t) => {
            const isPay = t.task_type === 'payment_confirm';
            const payPayload = isPay ? ((t.payload ?? {}) as Partial<PaymentConfirmPayload>) : null;
            return (
              <div key={t.id} className="px-4 py-3.5 flex items-start justify-between gap-3 hover:bg-slate-50">
                <div className="flex items-start gap-2.5 min-w-0">
                  {isPay ? (
                    <span className="mt-0.5 text-emerald-600 shrink-0">
                      <CheckCircle2 className="w-4 h-4" />
                    </span>
                  ) : (
                    <button onClick={() => toggleDone(t)} className="mt-0.5 text-slate-400 hover:text-emerald-600 shrink-0">
                      {t.status === 'done' ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <Circle className="w-4 h-4" />}
                    </button>
                  )}
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`text-sm font-medium ${t.status === 'done' && !isPay ? 'line-through text-slate-400' : 'text-slate-900'}`}>
                        {t.title}
                      </span>
                      {isPay && t.status === 'done' && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[13px] font-medium">
                          已确认入账 ¥{Number(payPayload?.amount ?? 0).toLocaleString()}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[13px] text-slate-500">
                      {t.company_name && (
                        <Link href={`/customers/${t.customer_id}`} className="text-indigo-600 hover:underline">
                          {t.company_name}
                        </Link>
                      )}
                      {isPay && payPayload?.paid_at && (
                        <span>回款日：{payPayload.paid_at.slice(0, 10)}</span>
                      )}
                      {isPay && payPayload?.payment_method && (
                        <span>{PAYMENT_METHOD_LABELS[payPayload.payment_method]}</span>
                      )}
                      {isPay && payPayload?.confirmed_by_name && (
                        <span className="text-emerald-700">确认人：{payPayload.confirmed_by_name}</span>
                      )}
                      <span className="inline-flex items-center gap-0.5"><Clock className="w-3 h-3" /> {formatDateTime(t.due_at)}</span>
                      <span className={`px-1.5 py-0.5 rounded ${t.priority === 'high' ? 'bg-rose-50 text-rose-700' : t.priority === 'medium' ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-600'}`}>
                        {TASK_PRIORITY_LABELS[t.priority]}
                      </span>
                      <span>
                        {t.requester_name ? `${t.requester_name} → ${t.assignee_name}` : t.assignee_name}
                      </span>
                    </div>
                  </div>
                </div>
                {(!isPay || t.status === 'todo') && (
                  <button onClick={() => handleDelete(t.id)} className="text-slate-300 hover:text-rose-600 p-1">
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-5">
      {toast && (
        <div className="fixed top-4 right-6 z-50 px-4 py-2.5 rounded-lg bg-slate-900 text-white text-xs shadow-lg">
          {toast}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">待办任务与跟进日程</h1>
          <p className="text-xs text-slate-500 mt-0.5">勾选完成时可自动同步生成客户跟进记录并保活回收倒计时</p>
        </div>
        <div className="flex items-center gap-3">
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
            <input type="checkbox" checked={syncFollowup} onChange={(e) => setSyncFollowup(e.target.checked)} className="rounded border-slate-300 text-indigo-600" />
            完成时自动写入跟进保活
          </label>
          <button onClick={() => setShowCreate((v) => !v)} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700">
            <Plus className="w-4 h-4" /> 新建待办
          </button>
        </div>
      </div>

      {showCreate && (
        <form onSubmit={handleCreate} className="bg-white rounded-xl border border-indigo-200 p-5 grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
          <input required placeholder="待办内容（如：回访老板确认报价）" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="sm:col-span-2 px-3 py-2 border border-slate-200 rounded-lg" />
          <SearchableCustomerSelect
            options={customers}
            value={form.customer_id}
            onChange={(id) => setForm({ ...form, customer_id: id })}
            allowEmpty
            emptyLabel="不关联客户（通用任务）"
            placeholder="搜索关联客户（可选）"
          />
          <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value as TaskPriority })} className="px-3 py-2 border border-slate-200 rounded-lg bg-white">
            <option value="high">高优先级</option>
            <option value="medium">普通</option>
            <option value="low">低优先级</option>
          </select>
          <input type="datetime-local" required value={form.due_at} onChange={(e) => setForm({ ...form, due_at: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-lg" />
          {assignableUsers.length > 1 && (
            <select
              value={form.assignee_id || user?.id || ''}
              onChange={(e) => setForm({ ...form, assignee_id: e.target.value })}
              className="px-3 py-2 border border-slate-200 rounded-lg bg-white"
            >
              {assignableUsers.map((u) => (
                <option key={u.id} value={u.id}>
                  指派给：{u.full_name}（{ROLE_LABELS[u.role]}）
                </option>
              ))}
            </select>
          )}
          <input placeholder="备注（可选）" value={form.remark} onChange={(e) => setForm({ ...form, remark: e.target.value })} className={`${assignableUsers.length > 1 ? '' : 'sm:col-span-2'} px-3 py-2 border border-slate-200 rounded-lg`} />
          <button type="submit" className="bg-indigo-600 text-white rounded-lg font-medium">保存待办</button>
        </form>
      )}

      {paymentPending.length > 0 && (
        <div className="bg-white rounded-xl border border-amber-300 shadow-[0_2px_10px_rgba(245,158,11,0.08)] overflow-hidden">
          <div className="px-4 py-2.5 border-b border-amber-200 bg-amber-50 text-amber-900 text-xs font-semibold flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5">
              <CreditCard className="w-4 h-4 text-amber-600" />
              回款确认待办（待审核入账） ({paymentPending.length})
            </span>
            <Link href="/contracts" className="text-[13px] font-medium text-amber-700 hover:underline">
              查看合同台账 →
            </Link>
          </div>
          <div className="divide-y divide-amber-100">
            {paymentPending.map((t) => {
              const p = (t.payload ?? {}) as Partial<PaymentConfirmPayload>;
              return (
                <div key={t.id} className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-amber-50/40">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {p.contract_no && (
                        <span className="font-mono text-[13px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                          {p.contract_no}
                        </span>
                      )}
                      <span className="text-sm font-semibold text-slate-900 truncate">
                        {p.contract_title || t.title}
                      </span>
                      <span className="text-sm font-bold text-emerald-700 font-mono">
                        ¥{Number(p.amount ?? 0).toLocaleString()}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-slate-600">
                      {t.company_name && (
                        <Link href={`/customers/${t.customer_id}`} className="text-indigo-600 hover:underline">
                          {t.company_name}
                        </Link>
                      )}
                      <span>回款日期：{p.paid_at ? p.paid_at.slice(0, 10) : '-'}</span>
                      <span>{p.payment_method ? PAYMENT_METHOD_LABELS[p.payment_method] : '对公转账'}</span>
                      <span className="text-amber-700 font-medium">
                        {t.requester_name ? `${t.requester_name} 提交` : '销售提交'}
                        {t.assignee_name ? ` → ${t.assignee_name}` : ''}
                      </span>
                      {(p.remark || t.remark) && <span className="text-slate-500">备注：{p.remark || t.remark}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 text-xs">
                    {canConfirmPayment ? (
                      <button
                        type="button"
                        onClick={() => openConfirmModal(t)}
                        className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-medium shadow-sm"
                      >
                        <CreditCard className="w-3.5 h-3.5" /> 确认入账
                      </button>
                    ) : (
                      <span className="px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[13px] font-medium">
                        待主管确认
                      </span>
                    )}
                    {(canConfirmPayment || t.requester_id === user?.id) && (
                      <button
                        type="button"
                        onClick={() => handleDelete(t.id)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-rose-600 hover:border-rose-200"
                      >
                        撤回
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {renderGroup('已逾期急需处理', overdue, 'bg-rose-50 text-rose-800')}
      {renderGroup('待办日程', upcoming, 'bg-indigo-50/70 text-indigo-800')}
      {renderGroup('已完成', doneList, 'bg-slate-50 text-slate-600')}

      {confirmTask && (() => {
        const p = (confirmTask.payload ?? {}) as Partial<PaymentConfirmPayload>;
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="fixed inset-0 bg-slate-900/35" onClick={() => setConfirmTask(null)} />
            <form
              onSubmit={handleConfirmPayment}
              className="relative z-10 w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 p-6 space-y-4 text-xs"
            >
              <div className="flex justify-between items-center">
                <h3 className="font-semibold text-base text-slate-900">核对并确认回款入账</h3>
                <button type="button" onClick={() => setConfirmTask(null)}>
                  <X className="w-4 h-4 text-slate-400" />
                </button>
              </div>
              <div className="text-slate-500">
                {p.contract_no} · {p.contract_title || confirmTask.title}
                <div className="mt-1 text-[13px] text-amber-700">
                  提交人：{confirmTask.requester_name || '销售'} · 确认后自动记入合同回款并触发客户与商机「赢单成交」
                </div>
              </div>
              <label className="block space-y-1">
                <span className="text-slate-600">确认回款金额 (元)</span>
                <input
                  type="number"
                  step="0.01"
                  min={0.01}
                  required
                  value={confirmForm.amount}
                  onChange={(e) => {
                    const nextAmt = Number(e.target.value);
                    setConfirmForm((prev) => ({
                      ...prev,
                      amount: nextAmt,
                      remark: confirmRemarkTouched
                        ? prev.remark
                        : buildDefaultConfirmRemark(nextAmt, confirmOrigRemark),
                    }));
                  }}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-slate-600">回款日期</span>
                  <input
                    type="date"
                    required
                    value={confirmForm.paid_at}
                    onChange={(e) => setConfirmForm({ ...confirmForm, paid_at: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-slate-600">收款方式</span>
                  <select
                    value={confirmForm.payment_method}
                    onChange={(e) => setConfirmForm({ ...confirmForm, payment_method: e.target.value as PaymentMethod })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((m) => (
                      <option key={m} value={m}>
                        {PAYMENT_METHOD_LABELS[m]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-slate-600">备注</span>
                <input
                  value={confirmForm.remark}
                  onChange={(e) => {
                    setConfirmRemarkTouched(true);
                    setConfirmForm({ ...confirmForm, remark: e.target.value });
                  }}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmTask(null)}
                  className="px-4 py-2 border border-slate-200 rounded-lg"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={confirming}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-medium disabled:opacity-50"
                >
                  {confirming ? '入账中...' : '确认登记回款'}
                </button>
              </div>
            </form>
          </div>
        );
      })()}
    </div>
  );
}
