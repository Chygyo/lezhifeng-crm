'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Building2,
  Phone,
  TrendingUp,
  FileText,
  Layers,
  MessageSquare,
  Users,
  Plus,
  Trash2,
  Lock,
  ShieldCheck,
  Save,
  Star,
} from 'lucide-react';
import { useAuth } from '@/components/AppShell';
import { formatDate, formatDateTime } from '@/lib/mask';
import {
  ACTION_LABELS,
  CONTRACT_STATUS_LABELS,
  FOLLOW_TYPE_LABELS,
  MENU_CODE_LABELS,
  OPP_STAGE_LABELS,
  POOL_STATUS_LABELS,
  STAGE_LABELS,
  SUB_STATUS_LABELS,
  TAX_BUREAU_LABELS,
  WECHAT_STATUS_LABELS,
  type Customer360Data,
  type CustomerStage,
} from '@/lib/types';

export default function Customer360Page() {
  const params = useParams<{ id: string }>();
  const customerId = params?.id;
  const { user, refreshKey } = useAuth();
  const canClaim = Boolean(user && ['boss', 'admin', 'sales_manager', 'sales'].includes(user.role));
  const backHref = user && (user.role === 'boss' || user.role === 'admin') ? '/pool' : '/my-customers';
  const backLabel = user && (user.role === 'boss' || user.role === 'admin') ? '返回客户池' : '返回列表';
  const [data, setData] = useState<Customer360Data | null>(null);
  const [tab, setTab] = useState<'timeline' | 'contacts' | 'opps' | 'contracts' | 'subs' | 'groups'>('timeline');
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<string | null>(null);

  // 编辑资料表单
  const [editing, setEditing] = useState(false);
  const [editCreditCode, setEditCreditCode] = useState('');
  const [editTier, setEditTier] = useState<'A' | 'B' | 'C'>('B');
  const [editStage, setEditStage] = useState<CustomerStage>('lead');
  const [editTags, setEditTags] = useState('');

  // 新增联系人表单
  const [newContact, setNewContact] = useState({ name: '', role_title: '', phone: '', wechat_id: '', is_primary: false });
  // 新增跟进表单
  const [fwContent, setFwContent] = useState('');
  const [fwPublic, setFwPublic] = useState(false);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2800);
  };

  const fetchData = useCallback(async () => {
    if (!customerId) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/customers/${customerId}`, { cache: 'no-store' });
      if (!res.ok) return;
      const json = (await res.json()) as Customer360Data;
      setData(json);
      setEditCreditCode(json.customer.credit_code || '');
      setEditTier((json.customer.tier as 'A' | 'B' | 'C') || 'B');
      setEditStage(json.customer.stage);
      setEditTags(json.customer.custom_tags.join(','));
    } finally {
      setLoading(false);
    }
  }, [customerId]);

  useEffect(() => {
    fetchData();
  }, [fetchData, refreshKey]);

  const handleSaveProfile = async () => {
    if (!customerId) return;
    const res = await fetch(`/api/customers/${customerId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        credit_code: editCreditCode.trim() || null,
        tier: editTier,
        stage: editStage,
        custom_tags: editTags.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
      }),
    });
    const json = (await res.json()) as { message?: string };
    if (!res.ok) {
      showToast(json.message || '保存失败');
      return;
    }
    setEditing(false);
    showToast('客户档案已更新');
    fetchData();
  };

  const handleAddContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerId || !newContact.name.trim()) return;
    const res = await fetch(`/api/customers/${customerId}/contacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newContact),
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.ok) {
      setNewContact({ name: '', role_title: '', phone: '', wechat_id: '', is_primary: false });
      showToast('已添加联系人');
      fetchData();
    } else {
      showToast(json.message || '添加联系人失败');
    }
  };

  const handleDeleteContact = async (contactId: string) => {
    if (!customerId) return;
    const res = await fetch(`/api/customers/${customerId}/contacts?contact_id=${contactId}`, {
      method: 'DELETE',
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.ok) {
      showToast('已删除联系人');
      fetchData();
    } else {
      showToast(json.message || '删除联系人失败');
    }
  };

  const handleAddFollowup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerId || fwContent.trim().length < 2) return;
    const res = await fetch(`/api/my-customers/${customerId}/followups`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ follow_type: 'phone', content: fwContent, is_public_summary: fwPublic }),
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.ok) {
      setFwContent('');
      setFwPublic(false);
      showToast('跟进记录已保存，并重置回收倒计时');
      fetchData();
    } else {
      showToast(json.message || '保存跟进失败');
    }
  };

  if (loading) {
    return <div className="py-20 text-center text-sm text-slate-400">加载客户 360° 全景档案中...</div>;
  }

  if (!data) {
    return (
      <div className="py-20 text-center space-y-3">
        <div className="text-slate-600 text-sm">未找到该客户或无访问权限</div>
        <Link href="/pool" className="text-indigo-600 text-xs hover:underline">返回公共客户池</Link>
      </div>
    );
  }

  const cust = data.customer;

  return (
    <div className="space-y-5">
      {toast && (
        <div className="fixed top-4 right-6 z-50 px-4 py-2.5 rounded-lg bg-slate-900 text-white text-xs shadow-lg">
          {toast}
        </div>
      )}

      {/* 顶部返回与头部卡片 */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2 min-w-0">
            <Link href={backHref} className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-indigo-600">
              <ArrowLeft className="w-3.5 h-3.5" /> {backLabel}
            </Link>
            <div className="flex flex-wrap items-center gap-2.5">
              <Building2 className="w-5 h-5 text-indigo-600" />
              <h1 className="text-xl font-bold text-slate-900">{cust.company_name}</h1>
              <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-indigo-50 text-indigo-700">
                {POOL_STATUS_LABELS[cust.pool_status]}
              </span>
              {cust.tier && (
                <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-rose-50 text-rose-700">
                  {cust.tier} 级
                </span>
              )}
              <span className="px-2 py-0.5 rounded-full text-xs bg-slate-100 text-slate-700">
                阶段：{STAGE_LABELS[cust.stage]}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
              <span>负责人：<strong className="text-slate-700">{cust.owner_name || '公海'}</strong></span>
              <span>租户ID：<span className="font-mono text-slate-600">{cust.tenant_id.slice(0, 8)}...</span></span>
              <span>税号：<span className="font-mono text-slate-700">{cust.credit_code || '待补全'}</span></span>
              <span>地区：{[cust.province, cust.city, cust.district].filter(Boolean).join('/') || '-'}</span>
              <span>主体：{cust.entity_type || '-'}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {cust.pool_status === 'in_pool' && canClaim && (
              <button
                onClick={async () => {
                  const res = await fetch('/api/pool/claim', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ customer_ids: [cust.id] }),
                  });
                  const json = (await res.json()) as { summary?: { succeeded: number }; failed?: Array<{ message: string }> };
                  if (res.ok && (json.summary?.succeeded ?? 0) > 0) {
                    showToast('已加入「我的客户库」，现可查看完整联系方式');
                    fetchData();
                  } else {
                    showToast(json.failed?.[0]?.message || '认领失败');
                  }
                }}
                className="px-3.5 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700"
              >
                加入我的客户库
              </button>
            )}
            {cust.pool_status === 'claimed' && cust.can_edit && (
              <button
                onClick={async () => {
                  const res = await fetch('/api/pool/release', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ customer_ids: [cust.id], reason: '从客户360°详情页主动释放' }),
                  });
                  const json = (await res.json().catch(() => ({}))) as { message?: string };
                  if (res.ok) {
                    showToast('客户已释放回公共客户池');
                    fetchData();
                  } else {
                    showToast(json.message || '释放失败');
                  }
                }}
                className="px-3.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-xs font-medium hover:bg-rose-100"
              >
                释放回公共池
              </button>
            )}
            {cust.can_edit && (
              <button
                onClick={() => setEditing((v) => !v)}
                className="px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {editing ? '取消编辑' : '编辑资料'}
              </button>
            )}
          </div>
        </div>

        {editing && (
          <div className="pt-4 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-slate-500">统一社会信用代码</span>
              <input value={editCreditCode} onChange={(e) => setEditCreditCode(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono" />
            </label>
            <label className="space-y-1">
              <span className="text-slate-500">客户分级</span>
              <select value={editTier} onChange={(e) => setEditTier(e.target.value as 'A' | 'B' | 'C')} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white">
                <option value="A">A 级</option>
                <option value="B">B 级</option>
                <option value="C">C 级</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-500">商机阶段（选已成交自动保护）</span>
              <select value={editStage} onChange={(e) => setEditStage(e.target.value as CustomerStage)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white">
                {(Object.keys(STAGE_LABELS) as CustomerStage[]).map((st) => (
                  <option key={st} value={st}>{STAGE_LABELS[st]}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-500">自定义标签（逗号分隔）</span>
              <input value={editTags} onChange={(e) => setEditTags(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200" />
            </label>
            <div className="sm:col-span-4 flex justify-end">
              <button onClick={handleSaveProfile} className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700">
                <Save className="w-3.5 h-3.5" /> 保存资料
              </button>
            </div>
          </div>
        )}

        {/* 汇总小指标 */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-3 border-t border-slate-100 text-xs">
          <div className="p-2.5 rounded-lg bg-slate-50"><div className="text-slate-400">联系人</div><div className="font-bold text-slate-800 text-base mt-0.5">{data.contacts.length}</div></div>
          <div className="p-2.5 rounded-lg bg-slate-50"><div className="text-slate-400">关联商机</div><div className="font-bold text-indigo-700 text-base mt-0.5">{data.opportunities.length}</div></div>
          <div className="p-2.5 rounded-lg bg-slate-50"><div className="text-slate-400">签约合同</div><div className="font-bold text-emerald-700 text-base mt-0.5">{data.contracts.length}</div></div>
          <div className="p-2.5 rounded-lg bg-slate-50"><div className="text-slate-400">生效订阅</div><div className="font-bold text-sky-700 text-base mt-0.5">{data.subscriptions.length}</div></div>
          <div className="p-2.5 rounded-lg bg-slate-50"><div className="text-slate-400">绑定微信群</div><div className="font-bold text-slate-800 text-base mt-0.5">{data.wechat_groups.length}</div></div>
        </div>

        {/* AI 导表无损保留的扩展字段 */}
        {cust.extra_fields && Object.keys(cust.extra_fields).length > 0 && (
          <div className="pt-3 border-t border-slate-100 space-y-2">
            <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
              <span>扩展档案字段（导入表格自动无损保留）</span>
              <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px]">
                {Object.keys(cust.extra_fields).length} 项
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
              {Object.entries(cust.extra_fields).map(([k, v]) => (
                <div key={k} className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-100 flex items-start justify-between gap-2">
                  <span className="text-slate-500 shrink-0">{k}</span>
                  <span className="text-slate-800 font-medium text-right break-all">{v || '-'}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Tab 栏 */}
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200">
        {([
          ['timeline', '跟进与流转', MessageSquare],
          ['contacts', `联系人 (${data.contacts.length})`, Users],
          ['opps', `商机 (${data.opportunities.length})`, TrendingUp],
          ['contracts', `合同回款 (${data.contracts.length})`, FileText],
          ['subs', `订阅与菜单 (${data.subscriptions.length})`, Layers],
          ['groups', `微信群 (${data.wechat_groups.length})`, Phone],
        ] as const).map(([key, label, Icon]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
              tab === key ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Icon className="w-4 h-4" /> {label}
          </button>
        ))}
      </div>

      {/* Tab 内容 */}
      {tab === 'timeline' && (
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
          <div className="lg:col-span-3 space-y-4">
            {cust.can_edit && (
              <form onSubmit={handleAddFollowup} className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                <textarea
                  rows={3}
                  value={fwContent}
                  onChange={(e) => setFwContent(e.target.value)}
                  placeholder="快速记录跟进内容（保存后自动保活客户，重置回收倒计时）..."
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200"
                />
                <div className="flex items-center justify-between">
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                    <input type="checkbox" checked={fwPublic} onChange={(e) => setFwPublic(e.target.checked)} className="rounded border-slate-300" />
                    公开摘要（退回公海后同事可见）
                  </label>
                  <button type="submit" disabled={fwContent.trim().length < 2} className="px-3.5 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium disabled:opacity-45">
                    提交跟进
                  </button>
                </div>
              </form>
            )}
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
              <div className="text-xs font-semibold text-slate-700">跟进记录 ({data.followups.length})</div>
              {data.followups.length === 0 ? (
                <div className="text-xs text-slate-400 py-6 text-center">暂无可见跟进记录</div>
              ) : (
                data.followups.map((f) => (
                  <div key={f.id} className="p-3 rounded-lg bg-slate-50 border border-slate-100 text-xs space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-400">
                      <span>{f.author_name} · {FOLLOW_TYPE_LABELS[f.follow_type]} {f.is_public_summary ? '· 公开' : ''}</span>
                      <span>{formatDateTime(f.created_at)}</span>
                    </div>
                    <p className="text-slate-700 leading-relaxed">{f.content}</p>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <div className="text-xs font-semibold text-slate-700">公海 / 归属流转审计</div>
            {data.pool_logs.map((l) => (
              <div key={l.id} className="text-xs border-l-2 border-indigo-200 pl-3 py-1">
                <div className="font-medium text-slate-800">{ACTION_LABELS[l.action]}</div>
                <div className="text-[11px] text-slate-500">{l.operator_name || '系统'} · {l.reason || '-'}</div>
                <div className="text-[11px] text-slate-400">{formatDateTime(l.created_at)}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'contacts' && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          {cust.can_edit && (
            <form onSubmit={handleAddContact} className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 pb-4 border-b border-slate-100 text-xs">
              <input required placeholder="姓名 *" value={newContact.name} onChange={(e) => setNewContact({ ...newContact, name: e.target.value })} className="px-2.5 py-1.5 border border-slate-200 rounded-lg" />
              <input placeholder="岗位角色" value={newContact.role_title} onChange={(e) => setNewContact({ ...newContact, role_title: e.target.value })} className="px-2.5 py-1.5 border border-slate-200 rounded-lg" />
              <input placeholder="手机号" value={newContact.phone} onChange={(e) => setNewContact({ ...newContact, phone: e.target.value })} className="px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono" />
              <input placeholder="微信号" value={newContact.wechat_id} onChange={(e) => setNewContact({ ...newContact, wechat_id: e.target.value })} className="px-2.5 py-1.5 border border-slate-200 rounded-lg" />
              <label className="flex items-center gap-1.5 text-slate-600 px-2">
                <input type="checkbox" checked={newContact.is_primary} onChange={(e) => setNewContact({ ...newContact, is_primary: e.target.checked })} /> 设为主联系人
              </label>
              <button type="submit" className="inline-flex items-center justify-center gap-1 px-3 py-1.5 bg-indigo-600 text-white rounded-lg font-medium">
                <Plus className="w-3.5 h-3.5" /> 添加
              </button>
            </form>
          )}
          <div className="divide-y divide-slate-100">
            {data.contacts.map((ct) => (
              <div key={ct.id} className="py-3 flex items-center justify-between text-xs">
                <div className="space-y-0.5">
                  <div className="font-medium text-slate-900 flex items-center gap-2">
                    {ct.name}
                    {ct.role_title && <span className="text-slate-400">({ct.role_title})</span>}
                    {ct.is_primary && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 text-[10px]">
                        <Star className="w-3 h-3" /> 主联系人
                      </span>
                    )}
                  </div>
                  <div className="font-mono text-slate-600 flex items-center gap-2">
                    <span>{ct.phone || '无号码'}</span>
                    {ct.is_phone_masked && (
                      <span className="inline-flex items-center gap-0.5 text-amber-700 font-sans text-[10px]">
                        <Lock className="w-3 h-3" /> 已脱敏
                      </span>
                    )}
                    {ct.wechat_id && <span className="text-slate-400 font-sans">微信：{ct.wechat_id}</span>}
                  </div>
                </div>
                {cust.can_edit && (
                  <button onClick={() => handleDeleteContact(ct.id)} className="p-1.5 text-slate-400 hover:text-rose-600">
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'opps' && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
          <div className="flex justify-between items-center">
            <div className="text-xs font-semibold text-slate-700">关联商机</div>
            <Link href="/opportunities" className="text-xs text-indigo-600 hover:underline">前往商机漏斗管理 →</Link>
          </div>
          {data.opportunities.length === 0 ? (
            <div className="text-xs text-slate-400 py-8 text-center">暂无关联商机</div>
          ) : (
            data.opportunities.map((o) => (
              <div key={o.id} className="p-3 rounded-lg border border-slate-100 flex items-center justify-between text-xs">
                <div>
                  <div className="font-medium text-slate-900">{o.title}</div>
                  <div className="text-slate-400 mt-0.5">负责人：{o.owner_name} · 预计结单：{o.expected_close_date || '-'}</div>
                </div>
                <div className="text-right">
                  <div className="font-bold text-indigo-700">¥{o.amount.toLocaleString()}</div>
                  <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[11px]">{OPP_STAGE_LABELS[o.stage]} ({o.probability}%)</span>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'contracts' && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
          <div className="flex justify-between items-center">
            <div className="text-xs font-semibold text-slate-700">合同与分期回款</div>
            <Link href="/contracts" className="text-xs text-indigo-600 hover:underline">前往合同与回款中心 →</Link>
          </div>
          {data.contracts.length === 0 ? (
            <div className="text-xs text-slate-400 py-8 text-center">暂无签约合同</div>
          ) : (
            data.contracts.map((c) => (
              <div key={c.id} className="p-4 rounded-lg border border-slate-200 text-xs space-y-2">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="font-mono text-slate-400 mr-2">{c.contract_no}</span>
                    <span className="font-semibold text-slate-900">{c.title}</span>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">{CONTRACT_STATUS_LABELS[c.status]}</span>
                </div>
                <div className="flex gap-6 text-slate-600">
                  <span>合同额：<strong>¥{c.total_amount.toLocaleString()}</strong></span>
                  <span>已回款：<strong className="text-emerald-700">¥{c.paid_amount.toLocaleString()}</strong></span>
                  <span>已开票：<strong>¥{c.invoiced_amount.toLocaleString()}</strong></span>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'subs' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
            <div className="text-xs font-semibold text-slate-700">已购产品订阅实例</div>
            {data.subscriptions.length === 0 ? (
              <div className="text-xs text-slate-400 py-6 text-center">暂无已开通产品</div>
            ) : (
              data.subscriptions.map((s) => (
                <div key={s.id} className="p-3 rounded-lg border border-slate-100 bg-slate-50 text-xs space-y-1">
                  <div className="flex justify-between font-medium text-slate-900">
                    <span>{s.product_name}</span>
                    <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700">{SUB_STATUS_LABELS[s.status]}</span>
                  </div>
                  <div className="text-slate-500">
                    用量：{s.quota_used} / {s.quota_total} {s.quota_unit} · 到期：{formatDate(s.end_at)}
                  </div>
                </div>
              ))
            )}
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
            <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600" /> 跨产品实时授权菜单快照
            </div>
            {!data.entitlement_snapshot ? (
              <div className="text-xs text-slate-400 py-4">仅客户负责人或管理层可查看租户权益与菜单快照</div>
            ) : (
              <>
                <div className="flex flex-wrap gap-1.5">
                  {data.entitlement_snapshot.granted_menu_codes.length === 0 ? (
                    <span className="text-xs text-slate-400">暂无已授权菜单</span>
                  ) : (
                    data.entitlement_snapshot.granted_menu_codes.map((code) => (
                      <span key={code} className="px-2 py-1 rounded bg-indigo-50 text-indigo-700 text-xs">
                        {MENU_CODE_LABELS[code] || code}
                      </span>
                    ))
                  )}
                </div>
                <div className="text-[11px] text-slate-500 pt-2 border-t border-slate-100">
                  代账视图权限：{data.entitlement_snapshot.has_bookkeeping_access ? '✅ 允许' : '❌ 隐藏'} ·
                  AI 开票视图权限：{data.entitlement_snapshot.has_ai_invoice_access ? '✅ 允许' : '❌ 隐藏'}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {tab === 'groups' && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
          <div className="flex justify-between items-center">
            <div className="text-xs font-semibold text-slate-700">绑定微信群（租户强隔离）</div>
            <Link href="/subscriptions" className="text-xs text-indigo-600 hover:underline">前往群资源池管理 →</Link>
          </div>
          {data.wechat_groups.length === 0 ? (
            <div className="text-xs text-slate-400 py-8 text-center">暂无绑定微信群</div>
          ) : (
            data.wechat_groups.map((g) => (
              <div key={g.id} className="p-3 rounded-lg border border-slate-100 flex items-center justify-between text-xs">
                <div>
                  <div className="font-medium text-slate-900">{g.group_name}</div>
                  <div className="text-slate-400 font-mono text-[11px]">ID: {g.group_id} · 绑定码: {g.bind_code}</div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700">{WECHAT_STATUS_LABELS[g.status]}</span>
                  <span className="px-2 py-0.5 rounded bg-sky-50 text-sky-700">{TAX_BUREAU_LABELS[g.tax_bureau_status]}</span>
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
