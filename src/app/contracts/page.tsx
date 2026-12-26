'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Calculator,
  CheckCircle2,
  Clock,
  CreditCard,
  FileDown,
  FileText,
  FileUp,
  Paperclip,
  PencilLine,
  Plus,
  Receipt,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '@/components/AppShell';
import { ContractAttachmentsModal } from '@/components/contracts/ContractAttachmentsModal';
import { ContractExportModal } from '@/components/contracts/ContractExportModal';
import { ContractUploadAutoEntry } from '@/components/contracts/ContractUploadAutoEntry';
import {
  QuoteAndContractBuilder,
  hasLocalContractDraft,
} from '@/components/contracts/QuoteAndContractBuilder';
import { CONTRACT_SKU_META_MAP } from '@/lib/contract-products';
import { cn, formatDate } from '@/lib/mask';
import {
  CONTRACT_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  ROLE_LABELS,
  type Contract,
  type ContractItem,
  type PaymentApproverOption,
  type PaymentMethod,
  type PendingPaymentRequestSummary,
} from '@/lib/types';

function todayDateStr(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function buildDefaultConfirmRemark(amount: number, origRemark?: string | null): string {
  const num = Number.isFinite(amount) && amount > 0 ? amount : 0;
  const amtText = num.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
  const base = `确认收到回款 ¥${amtText}元`;
  const orig = (origRemark ?? '').trim();
  if (!orig) return base;
  if (orig.startsWith('确认收到回款')) return orig;
  return `${base}（${orig}）`;
}

function formatContractItemBadge(it: ContractItem): string {
  const unit = it.unit || CONTRACT_SKU_META_MAP[it.sku_code]?.unit || '份';
  const mode = it.billing_mode || CONTRACT_SKU_META_MAP[it.sku_code]?.billing_mode;
  if (mode === 'one_time') {
    return `${it.name} · ${it.qty}${unit}（一次性） × ¥${it.unit_price.toLocaleString()} = ¥${it.amount.toLocaleString()}`;
  }
  if (typeof it.billing_months === 'number' && it.billing_months > 0) {
    const prefix = it.is_addon ? '[增购] ' : '';
    return `${prefix}${it.name} · ${it.qty}${unit} × ${it.billing_months}个月（¥${it.unit_price.toLocaleString()}/年÷12）= ¥${it.amount.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
  }
  if (typeof it.years === 'number' && it.years > 0) {
    return `${it.name} · ${it.qty}${unit} × ${it.years}年 × ¥${it.unit_price.toLocaleString()} = ¥${it.amount.toLocaleString()}`;
  }
  return `${it.name} × ${it.qty}（¥${it.amount.toLocaleString()}）`;
}

type ActiveTab = 'list' | 'quote' | 'upload';
type StatusFilter = 'all' | 'draft' | 'active' | 'completed';

function ContractsPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, refreshKey } = useAuth();

  const initialTab: ActiveTab =
    searchParams.get('tab') === 'upload'
      ? 'upload'
      : searchParams.get('tab') === 'quote' || searchParams.get('from') === 'quote'
        ? 'quote'
        : 'list';
  const urlCustomerId = searchParams.get('customer_id');
  const urlOpportunityId = searchParams.get('opportunity_id');
  const urlMode = searchParams.get('mode') === 'addon' ? 'addon' : searchParams.get('mode') === 'standard' ? 'standard' : null;
  const urlSubId = searchParams.get('sub_id');
  const [activeTab, setActiveTab] = useState<ActiveTab>(initialTab);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const [items, setItems] = useState<Contract[]>([]);
  const [customers, setCustomers] = useState<Array<{ id: string; company_name: string }>>([]);
  const [paymentApprovers, setPaymentApprovers] = useState<PaymentApproverOption[]>([]);
  const [summary, setSummary] = useState({
    total_amount: 0,
    paid_amount: 0,
    unpaid_amount: 0,
    invoiced_amount: 0,
    collection_rate: 0,
  });

  const [editingDraft, setEditingDraft] = useState<Contract | null>(null);
  const [hasLocalDraft, setHasLocalDraft] = useState(false);

  const [payTarget, setPayTarget] = useState<Contract | null>(null);
  const [requestTarget, setRequestTarget] = useState<Contract | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<{ contract: Contract; req: PendingPaymentRequestSummary } | null>(null);
  const [invoiceTarget, setInvoiceTarget] = useState<Contract | null>(null);
  const [exportTarget, setExportTarget] = useState<Contract | null>(null);
  const [attachmentsTarget, setAttachmentsTarget] = useState<Contract | null>(null);
  const [uploadPaymentWarning, setUploadPaymentWarning] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Contract | null>(null);
  const [deletingContract, setDeletingContract] = useState(false);
  const [payForm, setPayForm] = useState({
    amount: 0,
    paid_at: todayDateStr(),
    payment_method: 'bank_transfer' as PaymentMethod,
    remark: '',
  });
  const [requestForm, setRequestForm] = useState({
    amount: 0,
    paid_at: todayDateStr(),
    payment_method: 'bank_transfer' as PaymentMethod,
    assignee_id: '',
    remark: '',
  });
  const [confirmForm, setConfirmForm] = useState({
    amount: 0,
    paid_at: todayDateStr(),
    payment_method: 'bank_transfer' as PaymentMethod,
    remark: '',
  });
  const [confirmRemarkTouched, setConfirmRemarkTouched] = useState(false);
  const [payRemarkTouched, setPayRemarkTouched] = useState(false);
  const [submittingRequest, setSubmittingRequest] = useState(false);
  const [submittingConfirm, setSubmittingConfirm] = useState(false);
  const [invForm, setInvForm] = useState({ invoiced_amount: 0, invoice_no: '' });
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    setHasLocalDraft(hasLocalContractDraft(user?.id));
  }, [user?.id]);

  // 响应 URL tab 参数变化（如旧链接 /quote 重定向过来）
  useEffect(() => {
    const paramTab = searchParams.get('tab');
    const paramFrom = searchParams.get('from');
    if (paramTab === 'upload') {
      setActiveTab('upload');
    } else if (paramTab === 'quote' || paramFrom === 'quote') {
      setActiveTab('quote');
    } else if (paramTab === 'list') {
      setActiveTab('list');
    }
  }, [searchParams]);

  const switchTab = (next: ActiveTab) => {
    setActiveTab(next);
    router.replace(
      next === 'quote'
        ? '/contracts?tab=quote'
        : next === 'upload'
          ? '/contracts?tab=upload'
          : '/contracts',
      { scroll: false },
    );
  };

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  };

  const fetchData = useCallback(async () => {
    const res = await fetch('/api/contracts', { cache: 'no-store' });
    if (!res.ok) return;
    const json = (await res.json()) as {
      items: Contract[];
      customers_options: Array<{ id: string; company_name: string }>;
      payment_approvers?: PaymentApproverOption[];
      summary: typeof summary;
    };
    setItems(json.items);
    setAttachmentsTarget((prev) =>
      prev ? (json.items.find((c) => c.id === prev.id) ?? null) : null,
    );
    setCustomers(json.customers_options);
    setPaymentApprovers(json.payment_approvers ?? []);
    setSummary(json.summary);
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData, refreshKey]);

  const canFinance = Boolean(user && ['boss', 'admin', 'sales_manager', 'finance'].includes(user.role));
  const canCreateContract = Boolean(user && ['boss', 'admin', 'sales_manager', 'sales', 'finance'].includes(user.role));
  const canDeleteAnyContract = Boolean(user && ['boss', 'admin', 'sales_manager'].includes(user.role));

  const statusCounts = useMemo(() => {
    let draft = 0;
    let active = 0;
    let completed = 0;
    for (const c of items) {
      if (c.status === 'draft') draft += 1;
      else if (c.status === 'active') active += 1;
      else if (c.status === 'completed') completed += 1;
    }
    return { all: items.length, draft, active, completed };
  }, [items]);

  const filteredItems = useMemo(
    () => (statusFilter === 'all' ? items : items.filter((c) => c.status === statusFilter)),
    [items, statusFilter],
  );

  const handleActivateDraft = async (c: Contract) => {
    const res = await fetch(`/api/contracts/${c.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'active' }),
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (!res.ok) {
      showToast(json.message || '草稿转生效失败');
      return;
    }
    showToast(`合同 ${c.contract_no} 已确认生效（客户已推进至报价谈判并保护免回收，登记回款后自动赢单）`);
    fetchData();
  };

  const handleDeleteDraft = async (c: Contract) => {
    if (!window.confirm(`确定要删除草稿合同「${c.title}」（${c.contract_no}）吗？删除后无法恢复。`)) {
      return;
    }
    const res = await fetch(`/api/contracts/${c.id}`, { method: 'DELETE' });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (!res.ok) {
      showToast(json.message || '删除草稿失败');
      return;
    }
    if (editingDraft?.id === c.id) setEditingDraft(null);
    showToast('已删除合同草稿');
    fetchData();
  };

  const handleConfirmDeleteContract = async () => {
    if (!deleteTarget) return;
    setDeletingContract(true);
    try {
      const res = await fetch(`/api/contracts/${deleteTarget.id}`, { method: 'DELETE' });
      const json = (await res.json().catch(() => ({}))) as {
        message?: string;
        deleted_contract_no?: string;
        deleted_auto_opportunity?: boolean;
      };
      if (!res.ok) {
        showToast(json.message || '删除合同失败');
        return;
      }
      if (editingDraft?.id === deleteTarget.id) setEditingDraft(null);
      setDeleteTarget(null);
      showToast(
        json.deleted_auto_opportunity
          ? `已删除合同 ${json.deleted_contract_no || ''}，关联回款、自动赢单商机与客户阶段已同步清理`
          : `已删除合同 ${json.deleted_contract_no || ''}，并同步更新关联数据`,
      );
      fetchData();
    } finally {
      setDeletingContract(false);
    }
  };

  const handlePay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    const res = await fetch(`/api/contracts/${payTarget.id}/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: payForm.amount,
        payment_method: payForm.payment_method,
        paid_at: `${payForm.paid_at}T12:00:00+08:00`,
        remark: payForm.remark,
      }),
    });
    const json = (await res.json()) as {
      message?: string;
      auto_won?: { customer_won?: boolean; opportunity_id?: string | null; opportunity_title?: string | null } | null;
    };
    if (!res.ok) {
      showToast(json.message || '回款登记失败');
      return;
    }
    setPayTarget(null);
    showToast(
      json.auto_won?.customer_won
        ? `已登记回款，客户与商机${json.auto_won.opportunity_title ? `「${json.auto_won.opportunity_title}」` : ''}已自动变更为「赢单成交」并重点保护`
        : '已登记回款记录',
    );
    fetchData();
  };

  const handleRequestPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!requestTarget) return;
    setSubmittingRequest(true);
    try {
      const res = await fetch(`/api/contracts/${requestTarget.id}/payment-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: requestForm.amount,
          paid_at: requestForm.paid_at,
          payment_method: requestForm.payment_method,
          assignee_id: requestForm.assignee_id || null,
          remark: requestForm.remark.trim() || null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { message?: string; assignee_name?: string };
      if (!res.ok) {
        showToast(json.message || '推送回款待办失败');
        return;
      }
      setRequestTarget(null);
      showToast(`已将回款确认待办推送给「${json.assignee_name || '销售主管'}」，请等待审核入账`);
      fetchData();
    } finally {
      setSubmittingRequest(false);
    }
  };

  const handleConfirmPendingPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmTarget) return;
    setSubmittingConfirm(true);
    try {
      const res = await fetch(`/api/tasks/${confirmTarget.req.task_id}/confirm-payment`, {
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
      setConfirmTarget(null);
      showToast(
        json.auto_won?.customer_won
          ? `已确认回款入账，客户与商机${json.auto_won.opportunity_title ? `「${json.auto_won.opportunity_title}」` : ''}已自动变更为「赢单成交」`
          : '已确认回款入账',
      );
      fetchData();
    } finally {
      setSubmittingConfirm(false);
    }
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
    <div className="space-y-4">
      {toast && (
        <div className="fixed top-20 right-6 z-50 px-4 py-2.5 rounded-lg bg-[#122a4d] text-white text-xs shadow-xl border border-white/10">
          {toast}
        </div>
      )}

      {/* 顶部标题 + 双 Tab 切换卡片 */}
      <div className="bg-white rounded-xl border border-[#e5ebf3] shadow-[0_1px_3px_rgba(18,42,77,0.04)] overflow-hidden">
        <div className="px-5 pt-4 pb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-slate-900">报价与合同中心</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              智能阶梯算价 · 自动暂存草稿防丢失 · 一键导出官方合同 · 回款与开票全流程管理
            </p>
          </div>
          {activeTab !== 'list' && (
            <button
              type="button"
              onClick={() => switchTab('list')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" /> 返回合同台账
            </button>
          )}
        </div>

        {/* 下划线双 Tab */}
        <div className="px-5 border-t border-slate-100 flex items-center gap-6 text-sm">
          <button
            type="button"
            onClick={() => switchTab('list')}
            className={cn(
              'py-3 border-b-2 inline-flex items-center gap-2 transition-colors font-medium',
              activeTab === 'list'
                ? 'border-[#3f8cff] text-[#2573e8]'
                : 'border-transparent text-slate-500 hover:text-slate-800',
            )}
          >
            <FileText className="w-4 h-4" />
            <span>合同与回款台账</span>
            <span
              className={cn(
                'text-[13px] px-1.5 py-0.5 rounded-full font-mono',
                activeTab === 'list' ? 'bg-[#eef5ff] text-[#2573e8]' : 'bg-slate-100 text-slate-500',
              )}
            >
              {items.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => switchTab('quote')}
            className={cn(
              'py-3 border-b-2 inline-flex items-center gap-2 transition-colors font-medium',
              activeTab === 'quote'
                ? 'border-[#3f8cff] text-[#2573e8]'
                : 'border-transparent text-slate-500 hover:text-slate-800',
            )}
          >
            <Calculator className="w-4 h-4" />
            <span>智能报价与签约开单</span>
            {hasLocalDraft && (
              <span className="text-[12px] px-1.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-700 font-medium">
                草稿
              </span>
            )}
          </button>
          {canCreateContract && (
            <button
              type="button"
              onClick={() => switchTab('upload')}
              className={cn(
                'py-3 border-b-2 inline-flex items-center gap-2 transition-colors font-medium',
                activeTab === 'upload'
                  ? 'border-[#3f8cff] text-[#2573e8]'
                  : 'border-transparent text-slate-500 hover:text-slate-800',
              )}
            >
              <FileUp className="w-4 h-4" />
              <span>上传合同录单</span>
            </button>
          )}
        </div>
      </div>

      {/* Tab 1：合同与回款台账 */}
      {activeTab === 'list' ? (
        <div className="space-y-4">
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

          {uploadPaymentWarning && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 flex items-start justify-between gap-3">
              <span>
                <strong>提醒：</strong>合同与签约原件已成功录单归档，但同步回款未完成：{uploadPaymentWarning}（请在下方向对应合同补点回款按钮）
              </span>
              <button
                type="button"
                onClick={() => setUploadPaymentWarning(null)}
                className="text-amber-700 hover:text-amber-900 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* 状态筛选条 */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  ['all', '全部', statusCounts.all],
                  ['draft', '草稿待签', statusCounts.draft],
                  ['active', '生效中', statusCounts.active],
                  ['completed', '已完成', statusCounts.completed],
                ] as Array<[StatusFilter, string, number]>
              ).map(([key, label, count]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStatusFilter(key)}
                  className={cn(
                    'px-3 py-1.5 rounded-full border inline-flex items-center gap-1.5 transition-colors font-medium',
                    statusFilter === key
                      ? key === 'draft'
                        ? 'border-amber-400 bg-amber-50 text-amber-800'
                        : 'border-[#3f8cff] bg-[#eef5ff] text-[#2573e8]'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50',
                  )}
                >
                  <span>{label}</span>
                  <span className="font-mono text-[13px] opacity-80">{count}</span>
                </button>
              ))}
            </div>
            {canCreateContract && (
              <button
                type="button"
                onClick={() => switchTab('upload')}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#3f8cff] text-white font-medium hover:bg-[#2573e8] shadow-sm transition-colors"
              >
                <FileUp className="w-3.5 h-3.5" /> 上传已签合同
              </button>
            )}
          </div>

          {/* 合同列表 */}
          {filteredItems.length === 0 ? (
            <div className="bg-white rounded-xl border border-slate-200 py-16 text-center space-y-3">
              <div className="text-sm text-slate-500">
                {statusFilter === 'draft' ? '暂无草稿待签合同' : '暂无符合条件的合同记录'}
              </div>
              {canCreateContract && (
                <button
                  type="button"
                  onClick={() => switchTab('quote')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#3f8cff] text-white text-xs font-medium hover:bg-[#2573e8]"
                >
                  <Plus className="w-4 h-4" /> 前往智能报价与签约开单
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {filteredItems.map((c) => {
                const isDraft = c.status === 'draft';
                const pct = c.total_amount > 0 ? Math.min(Math.round((c.paid_amount / c.total_amount) * 100), 100) : 0;
                return (
                  <div
                    key={c.id}
                    className={cn(
                      'bg-white rounded-xl border p-5 space-y-3',
                      isDraft ? 'border-amber-200 bg-amber-50/15' : 'border-slate-200',
                    )}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                            {c.contract_no}
                          </span>
                          <span className="font-semibold text-sm text-slate-900">{c.title}</span>
                          <span
                            className={cn(
                              'px-2 py-0.5 rounded-full text-[13px] font-medium',
                              c.status === 'completed'
                                ? 'bg-emerald-50 text-emerald-700'
                                : c.status === 'active'
                                  ? 'bg-indigo-50 text-indigo-700'
                                  : isDraft
                                    ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                    : 'bg-slate-100 text-slate-600',
                            )}
                          >
                            {CONTRACT_STATUS_LABELS[c.status]}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 flex flex-wrap gap-x-3 gap-y-1">
                          <Link href={`/customers/${c.customer_id}`} className="text-indigo-600 hover:underline">
                            {c.company_name}
                          </Link>
                          <span>负责人：{c.owner_name}</span>
                          <span>
                            周期：{formatDate(c.start_date)} ~ {formatDate(c.end_date)}
                          </span>
                          {c.invoice_no && <span className="font-mono text-slate-600">发票号：{c.invoice_no}</span>}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        {isDraft && canCreateContract && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingDraft(c);
                                switchTab('quote');
                              }}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 font-medium"
                            >
                              <PencilLine className="w-3.5 h-3.5" /> 继续编辑
                            </button>
                            <button
                              type="button"
                              onClick={() => handleActivateDraft(c)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#3f8cff] text-white hover:bg-[#2573e8] font-medium"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" /> 确认生效
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => setExportTarget(c)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#bdd8ff] bg-[#eef5ff] text-[#2573e8] hover:bg-[#dbe9ff] font-medium"
                        >
                          <FileDown className="w-3.5 h-3.5" /> 导出合同
                        </button>
                        <button
                          type="button"
                          onClick={() => setAttachmentsTarget(c)}
                          className={cn(
                            'inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border font-medium',
                            (c.attachments?.length ?? 0) > 0
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50',
                          )}
                        >
                          <Paperclip className="w-3.5 h-3.5" />
                          {(c.attachments?.length ?? 0) > 0
                            ? `签约件 (${c.attachments!.length})`
                            : '上传签约件'}
                        </button>
                        {!isDraft && !canFinance && c.status === 'active' && c.total_amount - c.paid_amount > 0.01 && (
                          <button
                            type="button"
                            onClick={() => {
                              const defaultApprover =
                                paymentApprovers.find((a) => a.is_default)?.id ?? paymentApprovers[0]?.id ?? '';
                              setRequestTarget(c);
                              setRequestForm({
                                amount: Math.max(0, Math.round((c.total_amount - c.paid_amount) * 100) / 100),
                                paid_at: todayDateStr(),
                                payment_method: 'bank_transfer',
                                assignee_id: defaultApprover,
                                remark: '',
                              });
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-500 text-white hover:bg-amber-600 font-medium shadow-sm transition-colors"
                          >
                            <Send className="w-3.5 h-3.5" /> 推送回款待办
                          </button>
                        )}
                        {!isDraft && canFinance && (
                          <>
                            <button
                              onClick={() => {
                                const defaultAmt = Math.max(0, Math.round((c.total_amount - c.paid_amount) * 100) / 100);
                                setPayTarget(c);
                                setPayRemarkTouched(false);
                                setPayForm({
                                  amount: defaultAmt,
                                  paid_at: todayDateStr(),
                                  payment_method: 'bank_transfer',
                                  remark: buildDefaultConfirmRemark(defaultAmt),
                                });
                              }}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                            >
                              <CreditCard className="w-3.5 h-3.5" /> 登记回款
                            </button>
                            <button
                              onClick={() => {
                                setInvoiceTarget(c);
                                setInvForm({
                                  invoiced_amount: c.paid_amount || c.total_amount,
                                  invoice_no: c.invoice_no || '',
                                });
                              }}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                            >
                              <Receipt className="w-3.5 h-3.5" /> 开票登记
                            </button>
                          </>
                        )}
                        {((isDraft && canCreateContract) || canDeleteAnyContract) && (
                          <button
                            type="button"
                            onClick={() => {
                              if (isDraft) {
                                void handleDeleteDraft(c);
                              } else {
                                setDeleteTarget(c);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-white text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" /> 删除
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center text-xs">
                      <div className="space-y-1">
                        {isDraft ? (
                          <div className="text-slate-600">
                            草稿暂估总额：<strong className="text-amber-700 font-mono text-sm">¥{c.total_amount.toLocaleString()}</strong>
                            <span className="ml-2 text-[13px] text-slate-400">（不计入生效业绩，确认生效后开始回款与开票）</span>
                          </div>
                        ) : (
                          <>
                            <div className="flex justify-between">
                              <span className="text-slate-500">回款进度：{pct}%</span>
                              <span>
                                <strong className="text-emerald-700">¥{c.paid_amount.toLocaleString()}</strong> / ¥
                                {c.total_amount.toLocaleString()}
                              </span>
                            </div>
                            <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                              <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${pct}%` }} />
                            </div>
                          </>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {c.items.map((it, idx) => (
                          <span key={idx} className="px-2 py-1 rounded bg-slate-50 border border-slate-100 text-slate-700">
                            {formatContractItemBadge(it)}
                          </span>
                        ))}
                      </div>
                    </div>

                    {c.special_terms?.trim() && (
                      <div className="whitespace-pre-line text-[13px] text-slate-600 bg-slate-50/80 border border-slate-100 rounded-lg px-3 py-2">
                        <span className="font-medium text-slate-700 mr-1">第八条 特别约定：</span>
                        {c.special_terms.trim()}
                      </div>
                    )}

                    {c.pending_payment_requests && c.pending_payment_requests.length > 0 && (
                      <div className="space-y-1.5">
                        {c.pending_payment_requests.map((req) => (
                          <div
                            key={req.task_id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-[13px] text-amber-900"
                          >
                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                              <span className="inline-flex items-center gap-1 font-semibold text-amber-800">
                                <Clock className="w-3.5 h-3.5 text-amber-600" />
                                待确认回款 ¥{req.amount.toLocaleString()}
                              </span>
                              <span>回款日：{req.paid_at}</span>
                              <span>{PAYMENT_METHOD_LABELS[req.payment_method]}</span>
                              <span className="text-amber-700">
                                {req.requester_name ? `${req.requester_name} 提交` : '销售提交'}
                                {req.assignee_name ? ` → ${req.assignee_name}` : ''}
                              </span>
                              {req.remark && <span className="text-amber-700/90">备注：{req.remark}</span>}
                            </div>
                            {canFinance ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmTarget({ contract: c, req });
                                  setConfirmRemarkTouched(false);
                                  setConfirmForm({
                                    amount: req.amount,
                                    paid_at: req.paid_at,
                                    payment_method: req.payment_method,
                                    remark: buildDefaultConfirmRemark(req.amount, req.remark),
                                  });
                                }}
                                className="px-2.5 py-1 rounded-md bg-emerald-600 text-white font-medium hover:bg-emerald-700 shrink-0"
                              >
                                确认入账
                              </button>
                            ) : (
                              <Link
                                href="/tasks"
                                className="text-amber-700 hover:text-amber-900 font-medium underline underline-offset-2 shrink-0"
                              >
                                待主管确认 · 查看待办 →
                              </Link>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {c.payments && c.payments.length > 0 && (
                      <div className="pt-2 border-t border-slate-100 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-slate-500">
                        {c.payments.map((p) => (
                          <span key={p.id}>
                            {formatDate(p.paid_at)} ·{' '}
                            <strong className="text-slate-700">¥{p.amount.toLocaleString()}</strong> (
                            {PAYMENT_METHOD_LABELS[p.payment_method]}) {p.remark ? `· ${p.remark}` : ''}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : activeTab === 'quote' ? (
        /* Tab 2：智能报价与签约开单 */
        <QuoteAndContractBuilder
          customers={customers}
          canCreateContract={canCreateContract}
          initialCustomerId={urlCustomerId}
          initialOpportunityId={urlOpportunityId}
          initialMode={urlMode}
          initialSubscriptionId={urlSubId}
          editingDraft={editingDraft}
          onClearEditingDraft={() => setEditingDraft(null)}
          onDraftSaved={fetchData}
          onDraftPresenceChange={setHasLocalDraft}
          onToast={showToast}
          onContractCreated={() => {
            setEditingDraft(null);
            fetchData();
            switchTab('list');
          }}
        />
      ) : (
        /* Tab 3：上传签约合同自动录单 */
        user && (
          <ContractUploadAutoEntry
            userRole={user.role}
            userId={user.id}
            canDirectPayment={canFinance}
            onToast={showToast}
            onSuccess={({ paymentWarning }) => {
              setUploadPaymentWarning(paymentWarning || null);
              fetchData();
              switchTab('list');
            }}
          />
        )
      )}

      {/* 签约原件归档弹窗 */}
      {attachmentsTarget && user && (
        <ContractAttachmentsModal
          contract={attachmentsTarget}
          userRole={user.role}
          userId={user.id}
          onClose={() => setAttachmentsTarget(null)}
          onChanged={fetchData}
          onToast={showToast}
        />
      )}

      {/* 导出官方 Word 合同弹窗 */}
      {exportTarget && (
        <ContractExportModal
          contract={exportTarget}
          defaultPartyBName={user?.full_name || ''}
          defaultPartyBPhone={user?.phone || '15905098508'}
          onClose={() => setExportTarget(null)}
          onExported={(msg) => showToast(msg)}
        />
      )}

      {/* 回款弹窗 */}
      {payTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-900/35" onClick={() => setPayTarget(null)} />
          <form
            onSubmit={handlePay}
            className="relative z-10 w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 p-6 space-y-4 text-xs"
          >
            <div className="flex justify-between items-center">
              <h3 className="font-semibold text-base text-slate-900">登记分期回款</h3>
              <button type="button" onClick={() => setPayTarget(null)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <div className="text-slate-500">
              {payTarget.contract_no} · {payTarget.title}
            </div>
            <div className="px-3 py-2 rounded-lg bg-[#eef5ff] border border-[#c8dfff] text-[#2573e8] text-[13px] leading-relaxed">
              登记首笔有效回款后，系统将自动把关联客户与商机变更为「赢单成交（100%）」并保持重点保护免回收。
            </div>
            <label className="block space-y-1">
              <span className="text-slate-600">
                本次回款金额 (元，最多可登记 ¥
                {Math.max(0, Math.round((payTarget.total_amount - payTarget.paid_amount) * 100) / 100).toLocaleString()}
                )
              </span>
              <input
                type="number"
                step="0.01"
                min={0.01}
                max={Math.max(0.01, Math.round((payTarget.total_amount - payTarget.paid_amount) * 100) / 100)}
                required
                value={payForm.amount}
                onChange={(e) => {
                  const nextAmt = Number(e.target.value);
                  setPayForm((prev) => ({
                    ...prev,
                    amount: nextAmt,
                    remark: payRemarkTouched ? prev.remark : buildDefaultConfirmRemark(nextAmt),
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
                  value={payForm.paid_at}
                  onChange={(e) => setPayForm({ ...payForm, paid_at: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-slate-600">收款方式</span>
                <select
                  value={payForm.payment_method}
                  onChange={(e) => setPayForm({ ...payForm, payment_method: e.target.value as PaymentMethod })}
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
                value={payForm.remark}
                onChange={(e) => {
                  setPayRemarkTouched(true);
                  setPayForm({ ...payForm, remark: e.target.value });
                }}
                placeholder="如：确认收到回款 ¥360元"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setPayTarget(null)} className="px-4 py-2 border border-slate-200 rounded-lg">
                取消
              </button>
              <button type="submit" className="px-4 py-2 bg-emerald-600 text-white rounded-lg font-medium">
                确认登记
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 销售推送回款确认待办弹窗 */}
      {requestTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-900/35" onClick={() => setRequestTarget(null)} />
          <form
            onSubmit={handleRequestPayment}
            className="relative z-10 w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 p-6 space-y-4 text-xs"
          >
            <div className="flex justify-between items-center">
              <h3 className="font-semibold text-base text-slate-900 flex items-center gap-1.5">
                <Send className="w-4 h-4 text-amber-500" /> 推送回款确认待办
              </h3>
              <button type="button" onClick={() => setRequestTarget(null)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <div className="text-slate-500">
              {requestTarget.contract_no} · {requestTarget.title}
            </div>
            <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-[13px] leading-relaxed">
              销售暂不可直接登记回款。提交后系统将在主管的「待办日程」与本合同卡片生成高优提醒，主管核对无误后一键确认入账，届时客户与商机将自动变更为「赢单成交」。
            </div>
            <label className="block space-y-1">
              <span className="text-slate-600">
                回款金额 (元，剩余未收 ¥
                {Math.max(0, Math.round((requestTarget.total_amount - requestTarget.paid_amount) * 100) / 100).toLocaleString()}
                )
              </span>
              <input
                type="number"
                step="0.01"
                min={0.01}
                max={Math.max(0.01, Math.round((requestTarget.total_amount - requestTarget.paid_amount) * 100) / 100)}
                required
                value={requestForm.amount}
                onChange={(e) => setRequestForm({ ...requestForm, amount: Number(e.target.value) })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-slate-600">回款日期</span>
                <input
                  type="date"
                  required
                  value={requestForm.paid_at}
                  onChange={(e) => setRequestForm({ ...requestForm, paid_at: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-slate-600">收款方式</span>
                <select
                  value={requestForm.payment_method}
                  onChange={(e) => setRequestForm({ ...requestForm, payment_method: e.target.value as PaymentMethod })}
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
              <span className="text-slate-600">推送给（默认本团队销售主管）</span>
              <select
                value={requestForm.assignee_id}
                onChange={(e) => setRequestForm({ ...requestForm, assignee_id: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                {paymentApprovers.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.full_name}（{ROLE_LABELS[a.role]}）{a.is_default ? ' · 默认' : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-slate-600">转账说明 / 备注（可选）</span>
              <input
                value={requestForm.remark}
                onChange={(e) => setRequestForm({ ...requestForm, remark: e.target.value })}
                placeholder="如：对公打款户名、转账流水号或尾款说明"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRequestTarget(null)}
                className="px-4 py-2 border border-slate-200 rounded-lg"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={submittingRequest || paymentApprovers.length === 0}
                className="px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white rounded-lg font-medium disabled:opacity-50"
              >
                {submittingRequest ? '推送中...' : '确认推送给主管'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 主管在合同卡片直接确认入账弹窗 */}
      {confirmTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-900/35" onClick={() => setConfirmTarget(null)} />
          <form
            onSubmit={handleConfirmPendingPayment}
            className="relative z-10 w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 p-6 space-y-4 text-xs"
          >
            <div className="flex justify-between items-center">
              <h3 className="font-semibold text-base text-slate-900">核对并确认回款入账</h3>
              <button type="button" onClick={() => setConfirmTarget(null)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <div className="text-slate-500">
              {confirmTarget.contract.contract_no} · {confirmTarget.contract.title}
              <div className="mt-1 text-[13px] text-amber-700">
                提交人：{confirmTarget.req.requester_name || '销售'} · 请核对银行到账后确认入账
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
                      : buildDefaultConfirmRemark(nextAmt, confirmTarget.req.remark),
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
                onClick={() => setConfirmTarget(null)}
                className="px-4 py-2 border border-slate-200 rounded-lg"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={submittingConfirm}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-medium disabled:opacity-50"
              >
                {submittingConfirm ? '入账中...' : '确认登记回款'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 删除已生效/已回款合同二次确认弹窗 */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => !deletingContract && setDeleteTarget(null)} />
          <div className="relative z-10 w-full max-w-md bg-white rounded-2xl shadow-2xl border border-rose-200 p-6 space-y-4 text-xs">
            <div className="flex justify-between items-center">
              <h3 className="font-semibold text-base text-rose-700 flex items-center gap-1.5">
                <Trash2 className="w-4 h-4" /> 确认删除合同
              </h3>
              <button type="button" disabled={deletingContract} onClick={() => setDeleteTarget(null)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 space-y-1 text-slate-700">
              <div className="font-semibold text-slate-900">{deleteTarget.title}</div>
              <div className="font-mono text-[13px] text-slate-500">合同编号：{deleteTarget.contract_no}</div>
              <div>关联客户：{deleteTarget.company_name || '-'}</div>
              <div>
                合同总额：<strong className="text-slate-900">¥{deleteTarget.total_amount.toLocaleString()}</strong>
                <span className="ml-3">
                  已回款：<strong className="text-emerald-700">¥{deleteTarget.paid_amount.toLocaleString()}</strong>
                </span>
              </div>
            </div>
            <div className="px-3 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-[13px] leading-relaxed">
              删除后将<strong>同步清除</strong>该合同关联的回款记录、回款确认待办及由此合同自动生成的赢单商机，并自动重算客户跟进阶段与保护状态。<strong>此操作不可恢复。</strong>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deletingContract}
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 border border-slate-200 rounded-lg bg-white text-slate-600"
              >
                取消
              </button>
              <button
                type="button"
                disabled={deletingContract}
                onClick={handleConfirmDeleteContract}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg font-medium disabled:opacity-50"
              >
                {deletingContract ? '删除中...' : '确认彻底删除'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 开票弹窗 */}
      {invoiceTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-slate-900/35" onClick={() => setInvoiceTarget(null)} />
          <form
            onSubmit={handleInvoice}
            className="relative z-10 w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 p-6 space-y-4 text-xs"
          >
            <div className="flex justify-between items-center">
              <h3 className="font-semibold text-base text-slate-900">开票信息登记</h3>
              <button type="button" onClick={() => setInvoiceTarget(null)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <label className="block space-y-1">
              <span className="text-slate-600">
                已开票金额 (元，合同总额 ¥{invoiceTarget.total_amount.toLocaleString()})
              </span>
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
              <input
                required
                value={invForm.invoice_no}
                onChange={(e) => setInvForm({ ...invForm, invoice_no: e.target.value })}
                placeholder="请输入电子发票号"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setInvoiceTarget(null)}
                className="px-4 py-2 border border-slate-200 rounded-lg"
              >
                取消
              </button>
              <button type="submit" className="px-4 py-2 bg-indigo-600 text-white rounded-lg font-medium">
                保存开票记录
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export default function ContractsPage() {
  return (
    <Suspense fallback={<div className="py-16 text-center text-sm text-slate-400">加载报价与合同中心...</div>}>
      <ContractsPageInner />
    </Suspense>
  );
}
