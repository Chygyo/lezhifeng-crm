'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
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
  Copy,
  RefreshCw,
  Snowflake,
  Link2,
  Unlink,
  CheckCircle2,
  Paperclip,
  PhoneCall,
} from 'lucide-react';
import { useAuth } from '@/components/AppShell';
import { ContractAttachmentsModal } from '@/components/contracts/ContractAttachmentsModal';
import { useOutbound } from '@/components/outbound/OutboundContext';
import {
  IntendedProductTagEditor,
  IntendedProductTagPicker,
  ProductTagBadges,
} from '@/components/IntendedProductTags';
import { REGION_OPTIONS } from '@/lib/china-regions';
import { CONTRACT_SKU_META_MAP, extractCompanyShortName } from '@/lib/contract-products';
import { formatDate, formatDateTime } from '@/lib/mask';
import { isTopAdmin } from '@/lib/roles';
import {
  ACTION_LABELS,
  CONTRACT_STATUS_LABELS,
  CUSTOMER_TO_OPP_STAGE,
  FOLLOW_TYPE_LABELS,
  MANUAL_CUSTOMER_STAGES,
  MANUAL_OPP_STAGES,
  OPP_STAGE_LABELS,
  OPP_STAGE_PROBABILITY,
  POOL_STATUS_LABELS,
  STAGE_LABELS,
  SUB_STATUS_LABELS,
  TAX_BUREAU_LABELS,
  TIER_LABELS,
  TIER_ORDER,
  WECHAT_STATUS_LABELS,
  type Customer360Data,
  type CustomerStage,
  type CustomerTier,
  type OpportunityStage,
  type TaxBureauStatus,
  formatTierLabel,
} from '@/lib/types';

export default function Customer360Page() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const customerId = params?.id;
  const { user, refreshKey } = useAuth();
  const { dialCustomer } = useOutbound();
  const canClaim = Boolean(user && ['boss', 'admin', 'sales_manager', 'sales'].includes(user.role));
  const isSubManager = Boolean(user && ['boss', 'admin', 'sales_manager'].includes(user.role));
  const [deletingCustomer, setDeletingCustomer] = useState(false);
  const backHref = user && (user.role === 'boss' || user.role === 'admin') ? '/pool' : '/my-customers';
  const backLabel = user && (user.role === 'boss' || user.role === 'admin') ? '返回客户池' : '返回列表';
  const [data, setData] = useState<Customer360Data | null>(null);
  const [tab, setTab] = useState<'timeline' | 'contacts' | 'opps' | 'contracts' | 'subs' | 'groups'>('timeline');
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<string | null>(null);

  // 编辑资料表单
  const [editing, setEditing] = useState(false);
  const [editCreditCode, setEditCreditCode] = useState('');
  const [editTier, setEditTier] = useState<CustomerTier | ''>('');
  const [editStage, setEditStage] = useState<CustomerStage>('lead');
  const [editProvince, setEditProvince] = useState('');
  const [editCity, setEditCity] = useState('');
  const [editDistrict, setEditDistrict] = useState('');
  const [editIntendedProducts, setEditIntendedProducts] = useState<string[]>([]);
  const [editTags, setEditTags] = useState('');

  // 新增联系人表单
  const [newContact, setNewContact] = useState({ name: '', role_title: '', phone: '', wechat_id: '', is_primary: false });
  // 新增跟进表单
  const [fwContent, setFwContent] = useState('');
  const [fwPublic, setFwPublic] = useState(false);
  // 内联新建商机表单
  const [showNewOpp, setShowNewOpp] = useState(false);
  const [creatingOpp, setCreatingOpp] = useState(false);
  const [newOppForm, setNewOppForm] = useState({
    title: '',
    amount: 0,
    stage: 'qualification' as OpportunityStage,
    expected_close_date: '',
    notes: '',
  });
  // 内联开通订阅表单
  const [showOpenSub, setShowOpenSub] = useState(false);
  const [openingSub, setOpeningSub] = useState(false);
  const [subForm, setSubForm] = useState({
    sku_code: 'ai_invoice_batch',
    status: 'active' as 'active' | 'trial',
    quota_total: 20,
    quota_unit: '户',
    duration_days: 365,
  });
  // 内联登记绑定微信群表单
  const [showNewGroup, setShowNewGroup] = useState(false);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [attachmentsContractId, setAttachmentsContractId] = useState<string | null>(null);
  const [groupForm, setGroupForm] = useState({
    group_name: '',
    group_id: '',
    tax_bureau_status: 'pending' as TaxBureauStatus,
    remark: '',
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t === 'timeline' || t === 'contacts' || t === 'opps' || t === 'contracts' || t === 'subs' || t === 'groups') {
      setTab(t);
    }
  }, []);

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
      setEditTier((json.customer.tier as CustomerTier | null) || '');
      setEditStage(json.customer.stage);
      setEditProvince(json.customer.province || '');
      setEditCity(json.customer.city || '');
      setEditDistrict(json.customer.district || '');
      setEditIntendedProducts(json.customer.intended_products ?? []);
      setEditTags(json.customer.custom_tags.join(','));
      const shortName = extractCompanyShortName(json.customer.company_name || '客户');
      const prods = (json.customer.intended_products ?? []).filter((p) => p && p !== '待挖掘');
      const mapped = CUSTOMER_TO_OPP_STAGE[json.customer.stage];
      setNewOppForm((prev) => ({
        ...prev,
        title: prev.title || `${shortName} - ${prods.slice(0, 2).join('/') || '财税软件合作'}`,
        stage: mapped && mapped !== 'won' ? mapped : 'qualification',
      }));
      setGroupForm((prev) => ({
        ...prev,
        group_name: prev.group_name || `${shortName}-专属服务群`,
      }));
      const firstSku = json.available_products?.[0]?.sku_code;
      if (firstSku) {
        setSubForm((prev) => ({
          ...prev,
          sku_code: json.available_products?.some((p) => p.sku_code === prev.sku_code) ? prev.sku_code : firstSku,
        }));
      }
    } finally {
      setLoading(false);
    }
  }, [customerId]);

  useEffect(() => {
    fetchData();
  }, [fetchData, refreshKey]);

  const handleSaveProfile = async () => {
    if (!customerId) return;
    const body: Record<string, unknown> = {
      credit_code: editCreditCode.trim() || null,
      tier: editTier || null,
      province: editProvince || null,
      city: editCity || null,
      district: editDistrict || null,
      intended_products: editIntendedProducts,
      custom_tags: editTags.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
    };
    const currentOpenOppsCount = data
      ? data.opportunities.filter((o) => ['qualification', 'demo', 'trial', 'negotiation'].includes(o.stage)).length
      : 0;
    if (data && data.customer.stage !== 'won' && currentOpenOppsCount < 2 && editStage !== data.customer.stage) {
      body.stage = editStage;
    }
    const res = await fetch(`/api/customers/${customerId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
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

  const handleQuickStageChange = async (nextStage: CustomerStage) => {
    if (!customerId || nextStage === 'won') return;
    const res = await fetch(`/api/customers/${customerId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stage: nextStage }),
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.ok) {
      showToast(
        ['demo', 'trial', 'negotiation'].includes(nextStage)
          ? `已更新阶段为「${STAGE_LABELS[nextStage]}」，已自动同步至商机漏斗`
          : `已更新阶段为「${STAGE_LABELS[nextStage]}」`,
      );
      fetchData();
    } else {
      showToast(json.message || '阶段更新失败');
    }
  };

  const handleCreateOpp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerId || !newOppForm.title.trim()) return;
    setCreatingOpp(true);
    try {
      const res = await fetch('/api/opportunities', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_id: customerId,
          title: newOppForm.title.trim(),
          product_codes: [],
          amount: Number(newOppForm.amount) || 0,
          stage: newOppForm.stage,
          expected_close_date: newOppForm.expected_close_date || null,
          notes: newOppForm.notes.trim() || null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { message?: string };
      if (res.ok) {
        setShowNewOpp(false);
        setNewOppForm((prev) => ({ ...prev, title: '', amount: 0, notes: '' }));
        showToast('已创建商机并同步至销售漏斗');
        fetchData();
      } else {
        showToast(json.message || '创建商机失败');
      }
    } finally {
      setCreatingOpp(false);
    }
  };

  const handleMoveOppStage = async (oppId: string, nextStage: OpportunityStage) => {
    if (nextStage === 'won') {
      showToast('「赢单成交」不可主动选择，请签约合同并登记回款后自动触发');
      return;
    }
    const res = await fetch(`/api/opportunities/${oppId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stage: nextStage }),
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
      if (res.ok) {
        showToast(`已更新商机阶段为「${OPP_STAGE_LABELS[nextStage]}」（已同步客户阶段）`);
        fetchData();
      } else {
        showToast(json.message || '商机阶段变更失败');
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

  const handleOpenSub = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerId) return;
    setOpeningSub(true);
    try {
      const res = await fetch('/api/subscriptions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_id: customerId,
          sku_code: subForm.sku_code,
          status: subForm.status,
          quota_total: Number(subForm.quota_total) || 1,
          quota_unit: subForm.quota_unit.trim() || '户',
          duration_days: Number(subForm.duration_days) || 365,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) {
        showToast(json.message || '开通权益失败');
        return;
      }
      setShowOpenSub(false);
      showToast('产品订阅已开通，授权菜单快照已实时刷新');
      fetchData();
    } finally {
      setOpeningSub(false);
    }
  };

  const handleMutateSub = async (subId: string, action: 'renew' | 'freeze' | 'activate' | 'upgrade_quota', addQuota = 10) => {
    const res = await fetch(`/api/subscriptions/${subId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, add_days: 365, add_quota: addQuota }),
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.ok) {
      showToast(
        action === 'renew'
          ? '已续费 1 年'
          : action === 'freeze'
            ? '已冻结该订阅权益'
            : action === 'upgrade_quota'
              ? `已扩容 +${addQuota}`
              : '已恢复生效',
      );
      fetchData();
    } else {
      showToast(json.message || '操作失败');
    }
  };

  const handleDeleteSub = async (subId: string, productName: string) => {
    if (!window.confirm(`确认删除订阅「${productName}」？删除后对应授权菜单将同步移除。`)) return;
    const res = await fetch(`/api/subscriptions/${subId}`, { method: 'DELETE' });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.ok) {
      showToast('已删除该订阅实例');
      fetchData();
    } else {
      showToast(json.message || '删除失败');
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerId || !groupForm.group_name.trim()) return;
    setCreatingGroup(true);
    try {
      const res = await fetch('/api/wechat-groups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_id: customerId,
          group_name: groupForm.group_name.trim(),
          group_id: groupForm.group_id.trim() || null,
          tax_bureau_status: groupForm.tax_bureau_status,
          remark: groupForm.remark.trim() || null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) {
        showToast(json.message || '登记微信群失败');
        return;
      }
      setShowNewGroup(false);
      setGroupForm({ group_name: '', group_id: '', tax_bureau_status: 'pending', remark: '' });
      showToast('已登记并绑定微信服务群，专属绑定码已生成');
      fetchData();
    } finally {
      setCreatingGroup(false);
    }
  };

  const handleBindUnclaimedGroup = async (groupId: string) => {
    if (!customerId) return;
    const res = await fetch(`/api/wechat-groups/${groupId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'bind', customer_id: customerId }),
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.ok) {
      showToast('已认领并绑定至当前客户');
      fetchData();
    } else {
      showToast(json.message || '认领绑定失败');
    }
  };

  const handleSetGroupTaxStatus = async (groupId: string, taxStatus: TaxBureauStatus) => {
    const res = await fetch(`/api/wechat-groups/${groupId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'set_tax_status', tax_bureau_status: taxStatus }),
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.ok) {
      showToast(`税局状态已更新为「${TAX_BUREAU_LABELS[taxStatus]}」`);
      fetchData();
    } else {
      showToast(json.message || '更新税局状态失败');
    }
  };

  const handleUnbindGroup = async (groupId: string) => {
    if (!window.confirm('确认解绑该微信群？解绑后将退回群资源池。')) return;
    const res = await fetch(`/api/wechat-groups/${groupId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'unbind', remark: '从客户360°详情页解绑' }),
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.ok) {
      showToast('已解绑该微信群');
      fetchData();
    } else {
      showToast(json.message || '解绑失败');
    }
  };

  const handleDeleteGroup = async (groupId: string, groupName: string) => {
    if (!window.confirm(`确认删除微信群「${groupName}」？此操作不可恢复。`)) return;
    const res = await fetch(`/api/wechat-groups/${groupId}`, { method: 'DELETE' });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.ok) {
      showToast('已删除微信群记录');
      fetchData();
    } else {
      showToast(json.message || '删除失败');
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
  const openOppsCount = data.opportunities.filter((o) =>
    ['qualification', 'demo', 'trial', 'negotiation'].includes(o.stage),
  ).length;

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
              {cust.can_edit ? (
                <select
                  value={cust.tier ?? ''}
                  onChange={async (e) => {
                    if (!customerId) return;
                    const nextTier = e.target.value ? (e.target.value as CustomerTier) : null;
                    const res = await fetch(`/api/customers/${customerId}`, {
                      method: 'PATCH',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ tier: nextTier }),
                    });
                    const json = (await res.json().catch(() => ({}))) as { message?: string };
                    if (res.ok) {
                      showToast(`已将意向度更新为「${formatTierLabel(nextTier)}」`);
                      fetchData();
                    } else {
                      showToast(json.message || '意向度更新失败');
                    }
                  }}
                  title="点击直接修改客户意向度等级"
                  className={`select-pill pl-2.5 py-0.5 rounded-full text-xs font-semibold border cursor-pointer focus:outline-none focus:ring-2 focus:ring-indigo-300 ${
                    cust.tier === 'A'
                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                      : cust.tier === 'B'
                        ? 'bg-amber-50 text-amber-700 border-amber-200'
                        : cust.tier === 'C'
                          ? 'bg-sky-50 text-sky-700 border-sky-200'
                          : cust.tier === 'D'
                            ? 'bg-slate-100 text-slate-600 border-slate-300'
                            : 'bg-slate-50 text-slate-400 border-dashed border-slate-300'
                  }`}
                >
                  <option value="">未评估</option>
                  {TIER_ORDER.map((t) => (
                    <option key={t} value={t}>
                      {TIER_LABELS[t]}
                    </option>
                  ))}
                </select>
              ) : (
                <span
                  className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                    cust.tier === 'A'
                      ? 'bg-rose-50 text-rose-700'
                      : cust.tier === 'B'
                        ? 'bg-amber-50 text-amber-700'
                        : cust.tier === 'C'
                          ? 'bg-sky-50 text-sky-700'
                          : cust.tier === 'D'
                            ? 'bg-slate-100 text-slate-600'
                            : 'bg-slate-50 text-slate-400'
                  }`}
                >
                  {formatTierLabel(cust.tier)}
                </span>
              )}
              {cust.can_edit ? (
                cust.stage === 'won' ? (
                  <span
                    title="已签约合同并回款，自动变更为赢单成交"
                    className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-50 border border-emerald-200 text-emerald-700"
                  >
                    赢单成交（已回款锁定）
                  </span>
                ) : openOppsCount >= 2 ? (
                  <button
                    type="button"
                    onClick={() => setTab('opps')}
                    title="该企业有多个在途商机，阶段按最高进度自动汇总；点击切换至商机标签页分别调整"
                    className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-indigo-50 border border-indigo-200 text-indigo-700 hover:bg-indigo-100 transition-colors"
                  >
                    阶段：{STAGE_LABELS[cust.stage]}（按 {openOppsCount} 个商机最高进度汇总）
                  </button>
                ) : (
                  <select
                    value={cust.stage}
                    onChange={(e) => void handleQuickStageChange(e.target.value as CustomerStage)}
                    title="切换跟进阶段将自动同步至商机漏斗"
                    className="select-pill pl-2.5 py-0.5 rounded-full text-xs bg-slate-100 border border-slate-200 text-slate-700 cursor-pointer focus:outline-none focus:ring-2 focus:ring-indigo-300"
                  >
                    {MANUAL_CUSTOMER_STAGES.map((st) => (
                      <option key={st} value={st}>
                        阶段：{STAGE_LABELS[st]}
                      </option>
                    ))}
                    <option value="won" disabled>
                      阶段：赢单成交（签约回款自动变更）
                    </option>
                  </select>
                )
              ) : (
                <span className="px-2 py-0.5 rounded-full text-xs bg-slate-100 text-slate-700">
                  阶段：{STAGE_LABELS[cust.stage]}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
              <span>负责人：<strong className="text-slate-700">{cust.owner_name || '公海'}</strong></span>
              <span>租户ID：<span className="font-mono text-slate-600">{cust.tenant_id.slice(0, 8)}...</span></span>
              <span>税号：<span className="font-mono text-slate-700">{cust.credit_code || '待补全'}</span></span>
              <span>地区：{[cust.province, cust.city, cust.district].filter(Boolean).join('/') || '-'}</span>
              <span>主体：{cust.entity_type || '-'}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs">
              <span className="text-slate-400 shrink-0">意向产品：</span>
              {cust.can_edit ? (
                <IntendedProductTagEditor
                  products={cust.intended_products}
                  size="sm"
                  emptyLabel="添加意向产品"
                  onChange={async (next) => {
                    if (!customerId) return;
                    const res = await fetch(`/api/customers/${customerId}`, {
                      method: 'PATCH',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ intended_products: next }),
                    });
                    const json = (await res.json().catch(() => ({}))) as { message?: string };
                    if (res.ok) {
                      setEditIntendedProducts(next);
                      showToast(next.length > 0 ? '意向产品标签已更新' : '已清空意向产品标签');
                      fetchData();
                    } else {
                      showToast(json.message || '意向产品标签更新失败');
                    }
                  }}
                />
              ) : (
                <ProductTagBadges products={cust.intended_products} size="sm" />
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {cust.can_delete && cust.pool_status === 'in_pool' && (
              <button
                type="button"
                disabled={deletingCustomer}
                onClick={async () => {
                  if (!window.confirm(`确认删除公海客户「${cust.company_name}」？删除后将从客户池移除并保留审计日志。`)) {
                    return;
                  }
                  setDeletingCustomer(true);
                  try {
                    const res = await fetch(`/api/pool/customers/${cust.id}`, {
                      method: 'DELETE',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ reason: '从客户360°详情页删除公海客户' }),
                    });
                    const json = (await res.json().catch(() => ({}))) as { message?: string };
                    if (res.ok) {
                      router.replace('/pool');
                    } else {
                      showToast(json.message || '删除客户失败');
                    }
                  } finally {
                    setDeletingCustomer(false);
                  }
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-xs font-medium hover:bg-rose-100 disabled:opacity-45"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {deletingCustomer ? '删除中...' : '删除公海客户'}
              </button>
            )}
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
              <>
                <button
                  type="button"
                  onClick={() => {
                    setTab('opps');
                    setShowNewOpp(true);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 text-xs font-medium hover:bg-indigo-100"
                >
                  <Plus className="w-3.5 h-3.5" /> 建商机
                </button>
                <Link
                  href={`/contracts?tab=quote&customer_id=${cust.id}`}
                  className="px-3.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700"
                >
                  去报价签约
                </Link>
                <button
                  onClick={() => setEditing((v) => !v)}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {editing ? '取消编辑' : '编辑资料'}
                </button>
              </>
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
              <span className="text-slate-500">意向度等级</span>
              <select value={editTier} onChange={(e) => setEditTier(e.target.value as CustomerTier | '')} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white">
                <option value="">未评估</option>
                {TIER_ORDER.map((t) => (
                  <option key={t} value={t}>
                    {TIER_LABELS[t]}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-500">跟进阶段（赢单成交由签约回款自动触发）</span>
              {cust.stage === 'won' ? (
                <div className="w-full px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 font-medium">
                  赢单成交（已签约回款锁定）
                </div>
              ) : openOppsCount >= 2 ? (
                <button
                  type="button"
                  onClick={() => {
                    setEditing(false);
                    setTab('opps');
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 font-medium hover:bg-indigo-100 transition-colors"
                >
                  {STAGE_LABELS[cust.stage]}（按 {openOppsCount} 个商机最高进度汇总 · 去调整）
                </button>
              ) : (
                <select value={editStage} onChange={(e) => setEditStage(e.target.value as CustomerStage)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white">
                  {MANUAL_CUSTOMER_STAGES.map((st) => (
                    <option key={st} value={st}>{STAGE_LABELS[st]}</option>
                  ))}
                  <option value="won" disabled>赢单成交（签约回款自动变更）</option>
                </select>
              )}
            </label>
            <label className="space-y-1">
              <span className="text-slate-500">自定义标签（逗号分隔）</span>
              <input value={editTags} onChange={(e) => setEditTags(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200" />
            </label>
            <div className="sm:col-span-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="space-y-1">
                <span className="text-slate-500">省份</span>
                <select
                  value={editProvince}
                  onChange={(e) => {
                    const np = e.target.value;
                    setEditProvince(np);
                    setEditCity('');
                    setEditDistrict('');
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">请选择省份</option>
                  {editProvince && !(editProvince in REGION_OPTIONS) && (
                    <option value={editProvince}>{editProvince}</option>
                  )}
                  {Object.keys(REGION_OPTIONS).map((p) => (
                    <option key={p} value={p}>{p}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">城市</span>
                <select
                  value={editCity}
                  disabled={!editProvince}
                  onChange={(e) => {
                    setEditCity(e.target.value);
                    setEditDistrict('');
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white disabled:bg-slate-100"
                >
                  <option value="">请选择城市</option>
                  {editCity && !Object.keys(REGION_OPTIONS[editProvince] ?? {}).includes(editCity) && (
                    <option value={editCity}>{editCity}</option>
                  )}
                  {Object.keys(REGION_OPTIONS[editProvince] ?? {}).map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-slate-500">区县</span>
                <select
                  value={editDistrict}
                  disabled={!editCity}
                  onChange={(e) => setEditDistrict(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white disabled:bg-slate-100"
                >
                  <option value="">请选择区县</option>
                  {editDistrict && !(REGION_OPTIONS[editProvince]?.[editCity] ?? []).includes(editDistrict) && (
                    <option value={editDistrict}>{editDistrict}</option>
                  )}
                  {(REGION_OPTIONS[editProvince]?.[editCity] ?? []).map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="sm:col-span-4 space-y-1.5">
              <span className="text-slate-500 block">意向产品标签（可多选或自定义添加）</span>
              <IntendedProductTagPicker
                value={editIntendedProducts}
                onChange={setEditIntendedProducts}
              />
            </div>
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
              <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[12px]">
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
      <div className="flex items-center gap-1 border-b border-slate-200 overflow-x-auto whitespace-nowrap">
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
                    <div className="flex justify-between text-[13px] text-slate-400">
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
                <div className="text-[13px] text-slate-500">{l.operator_name || '系统'} · {l.reason || '-'}</div>
                <div className="text-[13px] text-slate-400">{formatDateTime(l.created_at)}</div>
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
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 text-[12px]">
                        <Star className="w-3 h-3" /> 主联系人
                      </span>
                    )}
                  </div>
                  <div className="font-mono text-slate-600 flex items-center gap-2">
                    <span>{ct.phone || '无号码'}</span>
                    {ct.is_phone_masked && (
                      <span className="inline-flex items-center gap-0.5 text-amber-700 font-sans text-[12px]">
                        <Lock className="w-3 h-3" /> 已脱敏
                      </span>
                    )}
                    {ct.phone && (
                      <button
                        type="button"
                        onClick={() =>
                          void dialCustomer({
                            customer_id: cust.id,
                            contact_id: ct.id,
                            company_name: cust.company_name,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[#bdd8ff] bg-[#eef5ff] text-[#2573e8] hover:bg-[#dbe9ff] font-sans text-[12px] font-medium"
                      >
                        <PhoneCall className="w-3 h-3" /> 一键外呼
                      </button>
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
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <div className="text-xs font-semibold text-slate-700">
              关联商机（{data.opportunities.length} 单）
            </div>
            <div className="flex items-center gap-3">
              {cust.can_edit && (
                <button
                  type="button"
                  onClick={() => setShowNewOpp((v) => !v)}
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700"
                >
                  <Plus className="w-3.5 h-3.5" /> {showNewOpp ? '收起表单' : '新建商机'}
                </button>
              )}
              <Link href={`/opportunities?customer_id=${cust.id}`} className="text-xs text-indigo-600 hover:underline">
                在商机漏斗中查看 →
              </Link>
            </div>
          </div>

          {cust.can_edit && showNewOpp && (
            <form onSubmit={handleCreateOpp} className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
              <input
                required
                placeholder="商机名称 *"
                value={newOppForm.title}
                onChange={(e) => setNewOppForm({ ...newOppForm, title: e.target.value })}
                className="sm:col-span-2 px-3 py-2 rounded-lg border border-slate-200 bg-white"
              />
              <input
                type="number"
                min={0}
                placeholder="预计金额（元）"
                value={newOppForm.amount}
                onChange={(e) => setNewOppForm({ ...newOppForm, amount: Number(e.target.value) })}
                className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
              />
              <select
                value={newOppForm.stage}
                onChange={(e) => setNewOppForm({ ...newOppForm, stage: e.target.value as OpportunityStage })}
                className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
              >
                {MANUAL_OPP_STAGES.map((st) => (
                  <option key={st} value={st}>
                    {OPP_STAGE_LABELS[st]} ({OPP_STAGE_PROBABILITY[st]}%)
                  </option>
                ))}
                <option value="won" disabled>赢单成交（签约回款自动触发）</option>
              </select>
              <input
                type="date"
                value={newOppForm.expected_close_date}
                onChange={(e) => setNewOppForm({ ...newOppForm, expected_close_date: e.target.value })}
                className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
              />
              <input
                placeholder="备注说明（可选）"
                value={newOppForm.notes}
                onChange={(e) => setNewOppForm({ ...newOppForm, notes: e.target.value })}
                className="sm:col-span-2 px-3 py-2 rounded-lg border border-slate-200 bg-white"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewOpp(false)}
                  className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-600"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={creatingOpp}
                  className="px-4 py-2 rounded-lg bg-indigo-600 text-white font-medium disabled:opacity-45"
                >
                  {creatingOpp ? '保存中...' : '保存商机'}
                </button>
              </div>
            </form>
          )}

          {data.opportunities.length === 0 ? (
            <div className="text-xs text-slate-400 py-8 text-center">
              暂无关联商机。推进客户至「需求演示 / 产品试用 / 报价谈判」会自动建单，也可点击右上角「新建商机」。
            </div>
          ) : (
            data.opportunities.map((o) => (
              <div key={o.id} className="p-3.5 rounded-lg border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-0.5 min-w-0">
                  <div className="font-semibold text-slate-900">{o.title}</div>
                  <div className="text-slate-400">
                    负责人：{o.owner_name || cust.owner_name || '-'} · 预计结单：{o.expected_close_date || '待定'}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="font-bold text-indigo-700 font-mono">
                    {o.amount > 0 ? `¥${o.amount.toLocaleString()}` : '待填金额'}
                  </span>
                  {o.stage === 'won' ? (
                    <>
                      <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[13px] font-medium">
                        赢单成交 (100% · 已回款)
                      </span>
                      <button
                        type="button"
                        onClick={() => setTab('contracts')}
                        className="text-[13px] text-emerald-700 hover:underline font-medium"
                      >
                        查看合同
                      </button>
                    </>
                  ) : cust.can_edit ? (
                    <>
                      <select
                        value={o.stage}
                        onChange={(e) => void handleMoveOppStage(o.id, e.target.value as OpportunityStage)}
                        className="px-2 py-1 rounded border border-slate-200 bg-white text-[13px]"
                      >
                        {(Object.keys(OPP_STAGE_LABELS) as OpportunityStage[]).map((st) => (
                          <option key={st} value={st} disabled={st === 'won'}>
                            {OPP_STAGE_LABELS[st]} ({OPP_STAGE_PROBABILITY[st]}%{st === 'won' ? ' · 签约回款自动变更' : ''})
                          </option>
                        ))}
                      </select>
                      <Link
                        href={`/contracts?tab=quote&customer_id=${cust.id}&opportunity_id=${o.id}`}
                        className="px-2.5 py-1 rounded bg-emerald-600 text-white hover:bg-emerald-700 text-[13px] font-medium"
                      >
                        去签约 →
                      </Link>
                    </>
                  ) : (
                    <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[13px]">
                      {OPP_STAGE_LABELS[o.stage]} ({o.probability}%)
                    </span>
                  )}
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
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="font-mono text-slate-400 mr-2">{c.contract_no}</span>
                    <span className="font-semibold text-slate-900">{c.title}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setAttachmentsContractId(c.id)}
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11px] font-medium ${
                        (c.attachments?.length ?? 0) > 0
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <Paperclip className="w-3 h-3" />
                      {(c.attachments?.length ?? 0) > 0
                        ? `签约件 (${c.attachments!.length})`
                        : '上传签约件'}
                    </button>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">{CONTRACT_STATUS_LABELS[c.status]}</span>
                  </div>
                </div>
                <div className="flex gap-6 text-slate-600">
                  <span>合同额：<strong>¥{c.total_amount.toLocaleString()}</strong></span>
                  <span>已回款：<strong className="text-emerald-700">¥{c.paid_amount.toLocaleString()}</strong></span>
                  <span>已开票：<strong>¥{c.invoiced_amount.toLocaleString()}</strong></span>
                </div>
              </div>
            ))
          )}
          {attachmentsContractId && user && (() => {
            const target = data.contracts.find((row) => row.id === attachmentsContractId);
            if (!target) return null;
            return (
              <ContractAttachmentsModal
                contract={target}
                userRole={user.role}
                userId={user.id}
                onClose={() => setAttachmentsContractId(null)}
                onChanged={() => void fetchData()}
                onToast={showToast}
              />
            );
          })()}
        </div>
      )}

      {tab === 'subs' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-700">
                  已购产品 ({data.subscriptions.length})
                </div>
                {isSubManager && (
                  <button
                    type="button"
                    onClick={() => setShowOpenSub((v) => !v)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700"
                  >
                    <Plus className="w-3.5 h-3.5" /> {showOpenSub ? '收起表单' : '开通产品 / 试用'}
                  </button>
                )}
              </div>

              {isSubManager && showOpenSub && (
                <form onSubmit={handleOpenSub} className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <select
                    value={subForm.sku_code}
                    onChange={(e) => {
                      const nextSku = e.target.value;
                      const unit = CONTRACT_SKU_META_MAP[nextSku]?.unit || '户';
                      setSubForm((prev) => ({ ...prev, sku_code: nextSku, quota_unit: unit }));
                    }}
                    className="col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                  >
                    {(data.available_products ?? []).map((p) => (
                      <option key={p.sku_code} value={p.sku_code}>{p.name}</option>
                    ))}
                  </select>
                  <select
                    value={subForm.status}
                    onChange={(e) => setSubForm((prev) => ({ ...prev, status: e.target.value as 'active' | 'trial' }))}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="active">正式生效</option>
                    <option value="trial">试用开通</option>
                  </select>
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    value={subForm.duration_days}
                    onChange={(e) => setSubForm((prev) => ({ ...prev, duration_days: Number(e.target.value) }))}
                    placeholder="有效天数"
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                  />
                  <input
                    type="number"
                    min={1}
                    value={subForm.quota_total}
                    onChange={(e) => setSubForm((prev) => ({ ...prev, quota_total: Number(e.target.value) }))}
                    placeholder="配额数"
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                  />
                  <input
                    value={subForm.quota_unit}
                    onChange={(e) => setSubForm((prev) => ({ ...prev, quota_unit: e.target.value }))}
                    placeholder="单位（户/套）"
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                  />
                  <button
                    type="submit"
                    disabled={openingSub}
                    className="col-span-2 px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700 disabled:opacity-45"
                  >
                    {openingSub ? '开通中...' : '确认开通并下发菜单'}
                  </button>
                </form>
              )}

              {data.subscriptions.length === 0 ? (
                <div className="text-xs text-slate-400 py-8 text-center">
                  暂无已开通产品。合同确认回款后将自动开通，也可由主管/管理员点击右上角手工开通或发起试用。
                </div>
              ) : (
                data.subscriptions.map((s) => (
                  <div key={s.id} className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70 text-xs space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-semibold text-slate-900">{s.product_name}</div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[13px] font-medium ${
                          s.status === 'active'
                            ? 'bg-emerald-50 border border-emerald-200 text-emerald-700'
                            : s.status === 'trial'
                              ? 'bg-sky-50 border border-sky-200 text-sky-700'
                              : 'bg-rose-50 border border-rose-200 text-rose-700'
                        }`}
                      >
                        {SUB_STATUS_LABELS[s.status]}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-slate-500">
                      <span>
                        数量：<strong className="text-slate-700">{s.quota_total}</strong> {s.quota_unit}
                      </span>
                      <span>
                        {formatDate(s.start_at)} ~ {formatDate(s.end_at)}
                        {s.is_expiring_soon && (
                          <strong className="ml-1.5 text-rose-600">剩 {s.days_until_expire} 天</strong>
                        )}
                      </span>
                    </div>
                    {(isSubManager ||
                      (cust.can_edit &&
                        Boolean(user && ['boss', 'admin', 'sales_manager', 'sales', 'finance'].includes(user.role)) &&
                        ['active', 'trial', 'grace'].includes(s.status))) && (
                      <div className="pt-1 flex flex-wrap items-center gap-1.5 text-[13px]">
                        {cust.can_edit &&
                          Boolean(user && ['boss', 'admin', 'sales_manager', 'sales', 'finance'].includes(user.role)) &&
                          ['active', 'trial', 'grace'].includes(s.status) && (
                            <Link
                              href={`/contracts?tab=quote&mode=addon&customer_id=${cust.id}&sub_id=${s.id}`}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#bdd8ff] bg-[#eef5ff] text-[#2573e8] hover:bg-[#dbe9ff] font-medium"
                            >
                              <Plus className="w-3 h-3" /> 增购账套
                            </Link>
                          )}
                        {isSubManager && (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleMutateSub(s.id, 'renew')}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 bg-white text-slate-700 hover:bg-emerald-50 hover:text-emerald-700"
                            >
                              <RefreshCw className="w-3 h-3" /> 续费+1年
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleMutateSub(s.id, 'upgrade_quota', 10)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-indigo-200 bg-white text-indigo-700 hover:bg-indigo-50"
                            >
                              <Plus className="w-3 h-3" /> 扩容+10
                            </button>
                            {s.status === 'frozen' ? (
                              <button
                                type="button"
                                onClick={() => void handleMutateSub(s.id, 'activate')}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-emerald-200 bg-white text-emerald-700"
                              >
                                <CheckCircle2 className="w-3 h-3" /> 恢复
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void handleMutateSub(s.id, 'freeze')}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-amber-200 bg-white text-amber-700"
                              >
                                <Snowflake className="w-3 h-3" /> 冻结
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleDeleteSub(s.id, s.product_name)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-200 bg-white text-rose-600 hover:bg-rose-50"
                            >
                              <Trash2 className="w-3 h-3" /> 删除
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-600" /> 产品开通状态
                </div>
                <button
                  type="button"
                  onClick={() => void copyText(cust.tenant_id, '租户ID')}
                  className="inline-flex items-center gap-1 text-[13px] font-mono text-slate-500 hover:text-indigo-600"
                >
                  <Copy className="w-3 h-3" /> {cust.tenant_id.slice(0, 8)}...
                </button>
              </div>
              {!data.entitlement_snapshot ? (
                <div className="text-xs text-slate-400 py-4">仅客户负责人或管理层可查看租户权益与菜单快照</div>
              ) : (() => {
                const grantedSet = new Set(data.entitlement_snapshot.granted_menu_codes);
                const modules = [
                  { label: '基础财税', enabled: data.entitlement_snapshot.has_bookkeeping_access || grantedSet.has('tax_filing') },
                  { label: 'AI 增值助手', enabled: grantedSet.has('ai_addon_copilot') },
                  { label: '智蜂小程序', enabled: grantedSet.has('zhifeng_miniapp') },
                  { label: '账查查检测', enabled: grantedSet.has('zcc_risk_scan') },
                  { label: 'AI 开票', enabled: data.entitlement_snapshot.has_ai_invoice_access },
                  { label: '代账管理', enabled: grantedSet.has('multi_branch') },
                ];
                return (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {modules.map((m) => (
                      <div
                        key={m.label}
                        className={`px-2.5 py-2 rounded-lg border text-xs flex items-center justify-between ${
                          m.enabled
                            ? 'bg-emerald-50/70 border-emerald-200 text-emerald-800 font-medium'
                            : 'bg-slate-50 border-slate-100 text-slate-400'
                        }`}
                      >
                        <span>{m.label}</span>
                        <span>{m.enabled ? '已开' : '未开'}</span>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {tab === 'groups' && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <div className="text-xs font-semibold text-slate-700">
              绑定微信群（租户强隔离 · {data.wechat_groups.length} 个）
            </div>
            <div className="flex items-center gap-3">
              {cust.can_edit && (
                <button
                  type="button"
                  onClick={() => setShowNewGroup((v) => !v)}
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700"
                >
                  <Plus className="w-3.5 h-3.5" /> {showNewGroup ? '收起表单' : '登记绑定微信群'}
                </button>
              )}
              {isTopAdmin(user?.role) && (
                <Link href="/subscriptions" className="text-xs text-indigo-600 hover:underline">
                  前往群资源池管理 →
                </Link>
              )}
            </div>
          </div>

          {cust.can_edit && showNewGroup && (
            <form onSubmit={handleCreateGroup} className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
              <input
                required
                placeholder="微信群名称 *"
                value={groupForm.group_name}
                onChange={(e) => setGroupForm((prev) => ({ ...prev, group_name: e.target.value }))}
                className="sm:col-span-2 px-3 py-2 rounded-lg border border-slate-200 bg-white"
              />
              <input
                placeholder="企微群 ID（留空自动生成）"
                value={groupForm.group_id}
                onChange={(e) => setGroupForm((prev) => ({ ...prev, group_id: e.target.value }))}
                className="px-3 py-2 rounded-lg border border-slate-200 bg-white font-mono"
              />
              <select
                value={groupForm.tax_bureau_status}
                onChange={(e) => setGroupForm((prev) => ({ ...prev, tax_bureau_status: e.target.value as TaxBureauStatus }))}
                className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
              >
                {(Object.keys(TAX_BUREAU_LABELS) as TaxBureauStatus[]).map((st) => (
                  <option key={st} value={st}>{TAX_BUREAU_LABELS[st]}</option>
                ))}
              </select>
              <input
                placeholder="备注说明（如开票机器人对接人、群用途等）"
                value={groupForm.remark}
                onChange={(e) => setGroupForm((prev) => ({ ...prev, remark: e.target.value }))}
                className="sm:col-span-3 px-3 py-2 rounded-lg border border-slate-200 bg-white"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewGroup(false)}
                  className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-600"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={creatingGroup}
                  className="px-4 py-2 rounded-lg bg-indigo-600 text-white font-medium disabled:opacity-45"
                >
                  {creatingGroup ? '绑定中...' : '登记并绑定'}
                </button>
              </div>
            </form>
          )}

          {cust.can_edit && data.unclaimed_wechat_groups && data.unclaimed_wechat_groups.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 space-y-2 text-xs">
              <div className="font-medium text-amber-800">群资源池中有待认领微信群，可直接认领绑定至本客户：</div>
              <div className="flex flex-wrap gap-2">
                {data.unclaimed_wechat_groups.map((ug) => (
                  <button
                    key={ug.id}
                    type="button"
                    onClick={() => void handleBindUnclaimedGroup(ug.id)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white border border-amber-300 text-amber-900 hover:bg-amber-100"
                  >
                    <Link2 className="w-3 h-3 text-amber-600" />
                    <span>{ug.group_name}</span>
                    <span className="text-[12px] text-amber-600">认领绑定</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {data.wechat_groups.length === 0 ? (
            <div className="text-xs text-slate-400 py-8 text-center">
              暂无绑定微信群。点击右上角「登记绑定微信群」即可为该客户创建专属服务群并生成绑定码。
            </div>
          ) : (
            data.wechat_groups.map((g) => (
              <div key={g.id} className="p-3.5 rounded-lg border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-900">{g.group_name}</span>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[13px]">
                      {WECHAT_STATUS_LABELS[g.status]}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-500 font-mono text-[13px]">
                    <span>ID: {g.group_id}</span>
                    {g.bind_code && (
                      <button
                        type="button"
                        onClick={() => void copyText(g.bind_code!, '绑定码')}
                        className="inline-flex items-center gap-1 text-indigo-700 hover:underline"
                      >
                        <span>绑定码: {g.bind_code}</span>
                        <Copy className="w-3 h-3" />
                      </button>
                    )}
                    {g.bound_by_name && <span className="font-sans text-slate-400">绑定人：{g.bound_by_name}</span>}
                  </div>
                  {g.remark && <div className="text-[13px] text-slate-500">备注：{g.remark}</div>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {cust.can_edit ? (
                    <>
                      <select
                        value={g.tax_bureau_status}
                        onChange={(e) => void handleSetGroupTaxStatus(g.id, e.target.value as TaxBureauStatus)}
                        className={`px-2 py-1 rounded border text-[13px] font-medium cursor-pointer ${
                          g.tax_bureau_status === 'bound'
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                            : g.tax_bureau_status === 'error'
                              ? 'bg-rose-50 border-rose-200 text-rose-700'
                              : 'bg-sky-50 border-sky-200 text-sky-700'
                        }`}
                      >
                        {(Object.keys(TAX_BUREAU_LABELS) as TaxBureauStatus[]).map((st) => (
                          <option key={st} value={st}>{TAX_BUREAU_LABELS[st]}</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => void handleUnbindGroup(g.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-amber-200 bg-white text-amber-700 hover:bg-amber-50"
                      >
                        <Unlink className="w-3 h-3" /> 解绑
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteGroup(g.id, g.group_name)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-rose-200 bg-white text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 className="w-3 h-3" /> 删除
                      </button>
                    </>
                  ) : (
                    <span className="px-2 py-0.5 rounded bg-sky-50 text-sky-700">{TAX_BUREAU_LABELS[g.tax_bureau_status]}</span>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
