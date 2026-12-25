'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Plus, CheckCircle2, Circle, Trash2, Clock } from 'lucide-react';
import { useAuth } from '@/components/AppShell';
import { SearchableCustomerSelect } from '@/components/SearchableCustomerSelect';
import { formatDateTime } from '@/lib/mask';
import { ROLE_LABELS, TASK_PRIORITY_LABELS, type AppRole, type CrmTask, type TaskPriority } from '@/lib/types';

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

  const nowMs = Date.now();
  const overdue = items.filter((t) => t.status === 'todo' && new Date(t.due_at).getTime() < nowMs);
  const upcoming = items.filter((t) => t.status === 'todo' && new Date(t.due_at).getTime() >= nowMs);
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
          {list.map((t) => (
            <div key={t.id} className="px-4 py-3 flex items-start justify-between gap-3 hover:bg-slate-50">
              <div className="flex items-start gap-2.5 min-w-0">
                <button onClick={() => toggleDone(t)} className="mt-0.5 text-slate-400 hover:text-emerald-600 shrink-0">
                  {t.status === 'done' ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <Circle className="w-4 h-4" />}
                </button>
                <div className="min-w-0 space-y-0.5">
                  <div className={`text-sm font-medium ${t.status === 'done' ? 'line-through text-slate-400' : 'text-slate-900'}`}>
                    {t.title}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                    {t.company_name && (
                      <Link href={`/customers/${t.customer_id}`} className="text-indigo-600 hover:underline">
                        {t.company_name}
                      </Link>
                    )}
                    <span className="inline-flex items-center gap-0.5"><Clock className="w-3 h-3" /> {formatDateTime(t.due_at)}</span>
                    <span className={`px-1.5 py-0.5 rounded ${t.priority === 'high' ? 'bg-rose-50 text-rose-700' : t.priority === 'medium' ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-600'}`}>
                      {TASK_PRIORITY_LABELS[t.priority]}
                    </span>
                    <span>{t.assignee_name}</span>
                  </div>
                </div>
              </div>
              <button onClick={() => handleDelete(t.id)} className="text-slate-300 hover:text-rose-600 p-1">
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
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

      {renderGroup('已逾期急需处理', overdue, 'bg-rose-50 text-rose-800')}
      {renderGroup('待办日程', upcoming, 'bg-indigo-50/70 text-indigo-800')}
      {renderGroup('已完成', doneList, 'bg-slate-50 text-slate-600')}
    </div>
  );
}
