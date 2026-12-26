'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  Layers,
  MessageCircle,
  Package,
  Plus,
  RefreshCw,
  Snowflake,
  Eye,
  X,
  AlertTriangle,
  Link2,
  Unlink,
  CheckCircle2,
  Copy,
  Trash2,
  ShieldAlert,
} from 'lucide-react';
import { useAuth } from '@/components/AppShell';
import { SearchableCustomerSelect } from '@/components/SearchableCustomerSelect';
import { formatDate } from '@/lib/mask';
import { isTopAdmin } from '@/lib/roles';
import {
  MENU_CODE_LABELS,
  SUB_STATUS_LABELS,
  TAX_BUREAU_LABELS,
  WECHAT_STATUS_LABELS,
  type BoundWechatGroup,
  type EntitlementSnapshot,
  type ProductSku,
  type Subscription,
  type TaxBureauStatus,
} from '@/lib/types';

export default function SubscriptionsPage() {
  const { user, refreshKey } = useAuth();
  const [tab, setTab] = useState<'subs' | 'groups' | 'products'>('subs');
  const [products, setProducts] = useState<ProductSku[]>([]);
  const [subs, setSubs] = useState<Subscription[]>([]);
  const [groups, setGroups] = useState<BoundWechatGroup[]>([]);
  const [customers, setCustomers] = useState<Array<{ id: string; company_name: string; tenant_id: string }>>([]);
  const [summary, setSummary] = useState({ active_count: 0, trial_count: 0, expiring_soon_count: 0, quota_low_count: 0 });
  const [snapshot, setSnapshot] = useState<EntitlementSnapshot | null>(null);
  const [showOpenSub, setShowOpenSub] = useState(false);
  const [subForm, setSubForm] = useState({ customer_id: '', sku_code: 'ai_invoice_batch', status: 'active' as 'active' | 'trial', quota_total: 20, duration_days: 365 });
  const [newGroup, setNewGroup] = useState({ group_id: '', group_name: '', customer_id: '', tax_bureau_status: 'pending' as TaxBureauStatus, remark: '' });
  const [bindSelections, setBindSelections] = useState<Record<string, string>>({});
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2800);
  };

  const fetchAll = useCallback(async () => {
    const [subRes, grpRes] = await Promise.all([
      fetch('/api/subscriptions', { cache: 'no-store' }),
      fetch('/api/wechat-groups', { cache: 'no-store' }),
    ]);
    if (subRes.ok) {
      const sj = (await subRes.json()) as {
        products: ProductSku[];
        subscriptions: Subscription[];
        customers_options: Array<{ id: string; company_name: string; tenant_id: string }>;
        summary: typeof summary;
      };
      setProducts(sj.products);
      setSubs(sj.subscriptions);
      setCustomers(sj.customers_options);
      setSummary(sj.summary);
      setSubForm((f) => ({
        ...f,
        customer_id: f.customer_id || sj.customers_options[0]?.id || '',
        sku_code:
          sj.products.some((p) => p.sku_code === f.sku_code)
            ? f.sku_code
            : (sj.products[0]?.sku_code || f.sku_code),
      }));
    }
    if (grpRes.ok) {
      const gj = (await grpRes.json()) as { items: BoundWechatGroup[] };
      setGroups(gj.items);
    }
  }, []);

  const isAdmin = isTopAdmin(user?.role);

  useEffect(() => {
    if (!isAdmin) return;
    fetchAll();
  }, [isAdmin, fetchAll, refreshKey]);

  const isManager = Boolean(user && ['boss', 'admin', 'sales_manager'].includes(user.role));
  const canGroupOp = Boolean(user && ['boss', 'admin', 'sales_manager', 'cs'].includes(user.role));

  if (user && !isAdmin) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-10 text-center space-y-3">
        <ShieldAlert className="w-10 h-10 text-amber-500 mx-auto" />
        <h1 className="text-base font-semibold text-slate-900">
          仅管理员有权限进入群资源池与订阅权益管理
        </h1>
        <p className="text-xs text-slate-500">
          仅老板或系统管理员可访问该页面，请使用管理员账号登录。
        </p>
        <div className="pt-1">
          <Link
            href="/"
            className="inline-flex items-center px-4 py-2 rounded-lg bg-[#3f8cff] hover:bg-[#2573e8] text-white text-xs font-medium transition-colors"
          >
            返回工作台
          </Link>
        </div>
      </div>
    );
  }

  const openSnapshot = async (customerId: string) => {
    const res = await fetch(`/api/subscriptions/snapshot/${customerId}`, { cache: 'no-store' });
    if (res.ok) {
      setSnapshot((await res.json()) as EntitlementSnapshot);
    }
  };

  const handleOpenSub = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/subscriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(subForm),
    });
    const json = (await res.json()) as { message?: string };
    if (!res.ok) {
      showToast(json.message || '开通失败');
      return;
    }
    setShowOpenSub(false);
    showToast('权益已开通（正式权益客户自动重点保护）');
    fetchAll();
  };

  const mutateSub = async (id: string, action: 'renew' | 'freeze' | 'activate' | 'upgrade_quota') => {
    const res = await fetch(`/api/subscriptions/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, add_days: 365, add_quota: 10 }),
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.ok) {
      showToast(action === 'renew' ? '已续费 365 天' : action === 'freeze' ? '已冻结权益' : action === 'upgrade_quota' ? '已扩容 +10 配额' : '已恢复生效');
      fetchAll();
    } else {
      showToast(json.message || '订阅变更失败');
    }
  };

  const handleDeleteSub = async (id: string, name: string) => {
    if (!window.confirm(`确认删除订阅「${name}」？`)) return;
    const res = await fetch(`/api/subscriptions/${id}`, { method: 'DELETE' });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.ok) {
      showToast('已删除订阅实例');
      fetchAll();
    } else {
      showToast(json.message || '删除失败');
    }
  };

  const handleRegisterGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/wechat-groups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        group_id: newGroup.group_id.trim() || null,
        group_name: newGroup.group_name,
        customer_id: newGroup.customer_id || null,
        tax_bureau_status: newGroup.tax_bureau_status,
        remark: newGroup.remark.trim() || null,
      }),
    });
    const json = (await res.json()) as { message?: string };
    if (!res.ok) {
      showToast(json.message || '登记失败');
      return;
    }
    setNewGroup({ group_id: '', group_name: '', customer_id: '', tax_bureau_status: 'pending', remark: '' });
    showToast('已登记微信群并生成专属绑定码');
    fetchAll();
  };

  const handleSetTaxStatus = async (groupId: string, taxStatus: TaxBureauStatus) => {
    const res = await fetch(`/api/wechat-groups/${groupId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'set_tax_status', tax_bureau_status: taxStatus }),
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.ok) {
      showToast(`税局状态已更新为「${TAX_BUREAU_LABELS[taxStatus]}」`);
      fetchAll();
    } else {
      showToast(json.message || '更新失败');
    }
  };

  const handleDeleteGroup = async (groupId: string, groupName: string) => {
    if (!window.confirm(`确认删除微信群「${groupName}」？此操作不可恢复。`)) return;
    const res = await fetch(`/api/wechat-groups/${groupId}`, { method: 'DELETE' });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.ok) {
      showToast('已删除微信群记录');
      fetchAll();
    } else {
      showToast(json.message || '删除失败');
    }
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`已复制${label}：${text}`);
    } catch {
      showToast('复制失败，请手动选中');
    }
  };

  const handleBindGroup = async (groupId: string) => {
    const customerId = bindSelections[groupId];
    if (!customerId) {
      showToast('请先选择目标客户');
      return;
    }
    const res = await fetch(`/api/wechat-groups/${groupId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'bind', customer_id: customerId }),
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.ok) {
      showToast('群已唯一绑定至目标客户租户');
      fetchAll();
    } else {
      showToast(json.message || '群绑定失败');
    }
  };

  const handleUnbindGroup = async (groupId: string) => {
    const res = await fetch(`/api/wechat-groups/${groupId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'unbind', remark: '交付台异常解绑' }),
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.ok) {
      showToast('已解绑该微信群');
      fetchAll();
    } else {
      showToast(json.message || '群解绑失败');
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
          <h1 className="text-xl font-bold text-slate-900">产品订阅权益底座 & 微信群池</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            一客多品权益下发（单买 AI 开票独立菜单视图） · 到期/配额预警 · 微信群唯一租户归属隔离
          </p>
        </div>
        {isManager && (
          <button onClick={() => setShowOpenSub((v) => !v)} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700">
            <Plus className="w-4 h-4" /> 开通新产品权益
          </button>
        )}
      </div>

      {/* KPI */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500">生效中订阅实例</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1">{summary.active_count}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500">试用中实例</div>
          <div className="text-2xl font-bold text-sky-700 mt-1">{summary.trial_count}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500">30天内到期预警</div>
          <div className={`text-2xl font-bold mt-1 ${summary.expiring_soon_count > 0 ? 'text-rose-600' : 'text-slate-900'}`}>{summary.expiring_soon_count}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500">待认领微信群</div>
          <div className="text-2xl font-bold text-amber-600 mt-1">{groups.filter((g) => g.status === 'unclaimed').length}</div>
        </div>
      </div>

      {showOpenSub && (
        <form onSubmit={handleOpenSub} className="bg-white rounded-xl border border-indigo-200 p-5 grid grid-cols-2 sm:grid-cols-6 gap-3 text-xs">
          <div className="col-span-2">
            <SearchableCustomerSelect
              options={customers}
              value={subForm.customer_id}
              onChange={(id) => setSubForm({ ...subForm, customer_id: id })}
              placeholder="搜索并选择开通客户..."
            />
          </div>
          <select value={subForm.sku_code} onChange={(e) => setSubForm({ ...subForm, sku_code: e.target.value })} className="px-2.5 py-2 border border-slate-200 rounded-lg bg-white">
            {products.map((p) => <option key={p.sku_code} value={p.sku_code}>{p.name}</option>)}
          </select>
          <select value={subForm.status} onChange={(e) => setSubForm({ ...subForm, status: e.target.value as 'active' | 'trial' })} className="px-2.5 py-2 border border-slate-200 rounded-lg bg-white">
            <option value="active">正式生效</option>
            <option value="trial">试用开通</option>
          </select>
          <input type="number" min={1} value={subForm.quota_total} onChange={(e) => setSubForm({ ...subForm, quota_total: Number(e.target.value) })} placeholder="配额上限" className="px-2.5 py-2 border border-slate-200 rounded-lg" />
          <button type="submit" className="bg-indigo-600 text-white rounded-lg font-medium">确认开通</button>
        </form>
      )}

      {/* Tab */}
      <div className="flex items-center gap-2 border-b border-slate-200 overflow-x-auto whitespace-nowrap">
        {([
          ['subs', `租户权益实例 (${subs.length})`, Layers],
          ['groups', `微信群资源池 (${groups.length})`, MessageCircle],
          ['products', `产品 SKU 与菜单模板 (${products.length})`, Package],
        ] as const).map(([key, label, Icon]) => (
          <button key={key} onClick={() => setTab(key)} className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium border-b-2 ${tab === key ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500'}`}>
            <Icon className="w-4 h-4" /> {label}
          </button>
        ))}
      </div>

      {/* Tab 1: 订阅权益 */}
      {tab === 'subs' && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-100">
              <tr>
                <th className="px-4 py-2.5">客户 / 租户ID</th>
                <th className="px-3 py-2.5">已购产品 SKU</th>
                <th className="px-3 py-2.5">状态</th>
                <th className="px-3 py-2.5">配额用量</th>
                <th className="px-3 py-2.5">到期时间</th>
                <th className="px-4 py-2.5 text-right">操作 / 菜单快照</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {subs.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3.5">
                    <Link href={`/customers/${s.customer_id}`} className="font-medium text-indigo-700 hover:underline">{s.company_name}</Link>
                    <div className="font-mono text-[12px] text-slate-400">{s.tenant_id.slice(0, 12)}...</div>
                  </td>
                  <td className="px-3.5 py-3.5 font-medium text-slate-900">{s.product_name}</td>
                  <td className="px-3.5 py-3.5">
                    <span className={`px-2 py-0.5 rounded-full text-[13px] ${s.status === 'active' ? 'bg-emerald-50 text-emerald-700' : s.status === 'trial' ? 'bg-sky-50 text-sky-700' : 'bg-rose-50 text-rose-700'}`}>
                      {SUB_STATUS_LABELS[s.status]}
                    </span>
                  </td>
                  <td className="px-3.5 py-3.5">
                    <span className={s.is_quota_low ? 'text-rose-600 font-semibold' : 'text-slate-700'}>
                      {s.quota_used} / {s.quota_total} {s.quota_unit}
                    </span>
                    {s.is_quota_low && <AlertTriangle className="w-3.5 h-3.5 text-rose-500 inline ml-1" />}
                  </td>
                  <td className="px-3.5 py-3.5">
                    <div>{formatDate(s.end_at)}</div>
                    {s.is_expiring_soon && (
                      <span className="text-[12px] text-rose-600 font-medium">剩 {s.days_until_expire} 天到期</span>
                    )}
                  </td>
                  <td className="px-4 py-3.5 text-right whitespace-nowrap space-x-1.5">
                    <button onClick={() => openSnapshot(s.customer_id)} className="inline-flex items-center gap-1 px-2 py-1 rounded border border-indigo-200 bg-indigo-50 text-indigo-700">
                      <Eye className="w-3 h-3" /> 菜单快照
                    </button>
                    {isManager && (
                      <>
                        <button onClick={() => mutateSub(s.id, 'renew')} className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 bg-white text-slate-700 hover:bg-emerald-50">
                          <RefreshCw className="w-3 h-3" /> 续费
                        </button>
                        <button onClick={() => mutateSub(s.id, 'upgrade_quota')} className="inline-flex items-center gap-1 px-2 py-1 rounded border border-indigo-200 bg-white text-indigo-700 hover:bg-indigo-50">
                          <Plus className="w-3 h-3" /> 扩容+10
                        </button>
                        {s.status === 'frozen' ? (
                          <button onClick={() => mutateSub(s.id, 'activate')} className="inline-flex items-center gap-1 px-2 py-1 rounded border border-emerald-200 text-emerald-700">
                            <CheckCircle2 className="w-3 h-3" /> 恢复
                          </button>
                        ) : (
                          <button onClick={() => mutateSub(s.id, 'freeze')} className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-200 text-rose-600">
                            <Snowflake className="w-3 h-3" /> 冻结
                          </button>
                        )}
                        <button onClick={() => void handleDeleteSub(s.id, s.product_name)} className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-200 bg-white text-rose-600 hover:bg-rose-50">
                          <Trash2 className="w-3 h-3" /> 删除
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Tab 2: 微信群资源池 */}
      {tab === 'groups' && (
        <div className="space-y-4">
          {canGroupOp && (
            <form onSubmit={handleRegisterGroup} className="bg-white rounded-xl border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-6 gap-3 text-xs">
              <input required placeholder="微信群名称 *" value={newGroup.group_name} onChange={(e) => setNewGroup({ ...newGroup, group_name: e.target.value })} className="sm:col-span-2 px-3 py-2 border border-slate-200 rounded-lg" />
              <input placeholder="企微群 ID（留空自动生成）" value={newGroup.group_id} onChange={(e) => setNewGroup({ ...newGroup, group_id: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-lg font-mono" />
              <SearchableCustomerSelect
                options={customers}
                value={newGroup.customer_id}
                onChange={(id) => setNewGroup({ ...newGroup, customer_id: id })}
                allowEmpty
                emptyLabel="先落入待认领群池"
                placeholder="选择绑定客户（或留空入待认领池）"
              />
              <select
                value={newGroup.tax_bureau_status}
                onChange={(e) => setNewGroup({ ...newGroup, tax_bureau_status: e.target.value as TaxBureauStatus })}
                className="px-2.5 py-2 border border-slate-200 rounded-lg bg-white"
              >
                {(Object.keys(TAX_BUREAU_LABELS) as TaxBureauStatus[]).map((st) => (
                  <option key={st} value={st}>{TAX_BUREAU_LABELS[st]}</option>
                ))}
              </select>
              <button type="submit" className="bg-indigo-600 text-white rounded-lg font-medium px-3 py-2">登记并生成绑定码</button>
              <input
                placeholder="备注（可选，如对接人或机器人用途）"
                value={newGroup.remark}
                onChange={(e) => setNewGroup({ ...newGroup, remark: e.target.value })}
                className="sm:col-span-6 px-3 py-1.5 border border-slate-200 rounded-lg"
              />
            </form>
          )}

          <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-100">
                <tr>
                  <th className="px-4 py-2.5">群名称 / group_id</th>
                  <th className="px-3 py-2.5">绑定码</th>
                  <th className="px-3 py-2.5">状态 / 税局</th>
                  <th className="px-3 py-2.5">归属租户客户</th>
                  <th className="px-4 py-2.5 text-right">认领绑定 / 解绑</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {groups.map((g) => (
                  <tr key={g.id} className={g.status === 'unclaimed' ? 'bg-amber-50/40' : ''}>
                    <td className="px-4 py-3.5">
                      <div className="font-medium text-slate-900">{g.group_name}</div>
                      <div className="font-mono text-[12px] text-slate-400">{g.group_id}</div>
                    </td>
                    <td className="px-3.5 py-3.5 font-mono text-indigo-700">
                      {g.bind_code ? (
                        <button type="button" onClick={() => void copyText(g.bind_code!, '绑定码')} className="inline-flex items-center gap-1 hover:underline">
                          <span>{g.bind_code}</span>
                          <Copy className="w-3 h-3" />
                        </button>
                      ) : '-'}
                    </td>
                    <td className="px-3.5 py-3.5 space-x-1">
                      <span className={`px-2 py-0.5 rounded-full text-[13px] ${g.status === 'bound' ? 'bg-emerald-50 text-emerald-700' : g.status === 'unclaimed' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'}`}>
                        {WECHAT_STATUS_LABELS[g.status]}
                      </span>
                      {canGroupOp ? (
                        <select
                          value={g.tax_bureau_status}
                          onChange={(e) => void handleSetTaxStatus(g.id, e.target.value as TaxBureauStatus)}
                          className="select-pill pl-2.5 py-0.5 rounded-full text-[13px] border border-sky-200 bg-sky-50 text-sky-700 cursor-pointer"
                        >
                          {(Object.keys(TAX_BUREAU_LABELS) as TaxBureauStatus[]).map((st) => (
                            <option key={st} value={st}>{TAX_BUREAU_LABELS[st]}</option>
                          ))}
                        </select>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[13px] bg-sky-50 text-sky-700">
                          {TAX_BUREAU_LABELS[g.tax_bureau_status]}
                        </span>
                      )}
                    </td>
                    <td className="px-3.5 py-3.5">
                      {g.company_name ? (
                        <Link href={`/customers/${g.customer_id}`} className="text-indigo-700 hover:underline">{g.company_name}</Link>
                      ) : (
                        <span className="text-amber-700">待认领归属</span>
                      )}
                      {g.remark && <div className="text-[12px] text-slate-400 truncate max-w-[180px]">{g.remark}</div>}
                    </td>
                    <td className="px-4 py-3.5 text-right whitespace-nowrap space-x-1.5">
                      {canGroupOp && g.status !== 'bound' ? (
                        <div className="inline-flex items-center gap-1.5">
                          <select
                            value={bindSelections[g.id] || ''}
                            onChange={(e) => setBindSelections((prev) => ({ ...prev, [g.id]: e.target.value }))}
                            className="px-2 py-1 border border-slate-200 rounded bg-white text-[13px]"
                          >
                            <option value="">选客户绑定</option>
                            {customers.map((c) => <option key={c.id} value={c.id}>{c.company_name}</option>)}
                          </select>
                          <button onClick={() => handleBindGroup(g.id)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-indigo-600 text-white">
                            <Link2 className="w-3 h-3" /> 绑定
                          </button>
                          <button onClick={() => void handleDeleteGroup(g.id, g.group_name)} className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-200 text-rose-600 bg-white hover:bg-rose-50">
                            <Trash2 className="w-3 h-3" /> 删除
                          </button>
                        </div>
                      ) : canGroupOp ? (
                        <>
                          <button onClick={() => handleUnbindGroup(g.id)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-rose-200 text-rose-600 bg-white">
                            <Unlink className="w-3 h-3" /> 解绑
                          </button>
                          <button onClick={() => void handleDeleteGroup(g.id, g.group_name)} className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-200 text-rose-600 bg-white hover:bg-rose-50">
                            <Trash2 className="w-3 h-3" /> 删除
                          </button>
                        </>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 3: 产品 SKU 目录 */}
      {tab === 'products' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {products.map((p) => (
            <div key={p.id} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
              <div className="flex justify-between items-start">
                <div>
                  <div className="font-semibold text-base text-slate-900">{p.name}</div>
                  <div className="font-mono text-[13px] text-slate-400 mt-0.5">{p.sku_code} · {p.billing_unit}</div>
                </div>
                <div className="text-lg font-bold text-indigo-700">¥{p.unit_price.toLocaleString()}</div>
              </div>
              <p className="text-xs text-slate-600">{p.description}</p>
              <div className="space-y-1.5 pt-2 border-t border-slate-100">
                <div className="text-[13px] font-medium text-slate-500">授权菜单集合（下发给业务端鉴权）：</div>
                <div className="flex flex-wrap gap-1.5">
                  {p.menu_template.map((code) => (
                    <span key={code} className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[13px]">
                      {MENU_CODE_LABELS[code] || code}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 跨产品实时权益快照弹窗 */}
      {snapshot && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-900/35" onClick={() => setSnapshot(null)} />
          <div className="relative z-10 w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center">
              <h3 className="font-semibold text-sm text-slate-900">跨产品实时权益与菜单快照 · {snapshot.company_name}</h3>
              <button onClick={() => setSnapshot(null)}><X className="w-4 h-4 text-slate-400" /></button>
            </div>
            <div className="p-6 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div className={`p-3 rounded-lg border ${snapshot.has_bookkeeping_access ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-slate-50 border-slate-200 text-slate-500'}`}>
                  代账软件菜单视图：{snapshot.has_bookkeeping_access ? '✅ 已授权' : '🚫 已隐藏（无扣缴端）'}
                </div>
                <div className={`p-3 rounded-lg border ${snapshot.has_ai_invoice_access ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-slate-50 border-slate-200 text-slate-500'}`}>
                  AI 开票独立视图：{snapshot.has_ai_invoice_access ? '✅ 已授权' : '🚫 未开通'}
                </div>
              </div>
              <pre className="p-3 rounded-lg bg-slate-900 text-emerald-300 text-[13px] overflow-x-auto max-h-64 font-mono">
                {JSON.stringify(snapshot, null, 2)}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
