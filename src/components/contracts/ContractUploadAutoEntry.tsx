'use client';

import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  FileText,
  FileUp,
  Image as ImageIcon,
  Loader2,
  Plus,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  buildDefaultContractTitle,
  CONTRACT_SKU_META_MAP,
  numberToChineseRMB,
} from '@/lib/contract-products';
import { cn } from '@/lib/mask';
import {
  CONTRACT_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  ROLE_LABELS,
  type AppRole,
  type ContractUploadCommitItemInput,
  type ContractUploadParseResponse,
  type PaymentMethod,
} from '@/lib/types';

interface EditableRow {
  rowKey: string;
  sku_code: string;
  raw_label?: string | null;
  billing_mode: 'yearly' | 'one_time';
  period_mode: 'yearly' | 'monthly_addon' | 'one_time';
  qty: number;
  years: number;
  billing_months: number;
  addon_target_subscription_id: string;
  unit_price: number;
  amount: number;
  amount_manual: boolean;
  needs_manual_mapping: boolean;
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function todayStr(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isImageFile(name: string, mime?: string): boolean {
  return (mime?.startsWith('image/') ?? false) || /\.(jpg|jpeg|png|webp)$/i.test(name);
}

interface ContractUploadAutoEntryProps {
  userRole: AppRole;
  userId: string;
  canDirectPayment: boolean;
  onToast: (msg: string) => void;
  onSuccess: (info: { paymentWarning?: string | null; message: string }) => void;
}

export function ContractUploadAutoEntry({
  userRole,
  userId,
  canDirectPayment,
  onToast,
  onSuccess,
}: ContractUploadAutoEntryProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [result, setResult] = useState<ContractUploadParseResponse | null>(null);
  const [previewIdx, setPreviewIdx] = useState(0);
  const [fileOrder, setFileOrder] = useState<number[]>([]);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);

  // 核对表单状态
  const [mode, setMode] = useState<'create' | 'activate_draft' | 'attach_only'>('create');
  const [targetContractId, setTargetContractId] = useState<string>('');
  const [customerAction, setCustomerAction] = useState<'bind_existing' | 'claim_pool' | 'create_new'>('create_new');
  const [customerId, setCustomerId] = useState<string>('');
  const [companyName, setCompanyName] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [reassignOwner, setReassignOwner] = useState(false);
  const [fillMissingContact, setFillMissingContact] = useState(true);

  const [contractNo, setContractNo] = useState('');
  const [autoGenNo, setAutoGenNo] = useState(false);
  const [title, setTitle] = useState('');
  const [titleTouched, setTitleTouched] = useState(false);
  const [signedDate, setSignedDate] = useState(todayStr());
  const [startDate, setStartDate] = useState(todayStr());
  const [endDate, setEndDate] = useState('');
  const [specialTerms, setSpecialTerms] = useState('');
  const [rows, setRows] = useState<EditableRow[]>([]);
  const [totalAmount, setTotalAmount] = useState(0);
  const [totalManual, setTotalManual] = useState(false);

  // 可选联动回款
  const [payEnabled, setPayEnabled] = useState(false);
  const [payAmount, setPayAmount] = useState(0);
  const [payDate, setPayDate] = useState(todayStr());
  const [payMethod, setPayMethod] = useState<PaymentMethod>('bank_transfer');
  const [payAssigneeId, setPayAssigneeId] = useState('');
  const [payRemark, setPayRemark] = useState('');

  const addFiles = (incoming: FileList | File[]) => {
    setParseError(null);
    const list = Array.from(incoming);
    if (list.length === 0) return;

    const allImages = list.every((f) => isImageFile(f.name, f.type));
    const prevAllImages =
      selectedFiles.length > 0 && selectedFiles.every((f) => isImageFile(f.name, f.type));

    if (allImages && prevAllImages) {
      const merged = [...selectedFiles, ...list].slice(0, 10);
      setSelectedFiles(merged);
    } else if (allImages && list.length <= 10) {
      setSelectedFiles(list);
    } else {
      setSelectedFiles([list[0]]);
    }
  };

  const moveSelectedFile = (idx: number, delta: -1 | 1) => {
    setSelectedFiles((prev) => {
      const next = [...prev];
      const target = idx + delta;
      if (target < 0 || target >= next.length) return prev;
      [next[idx], next[target]] = [next[target], next[idx]];
      return next;
    });
  };

  const resetAll = () => {
    setResult(null);
    setSelectedFiles([]);
    setParseError(null);
    setSubmitError(null);
    setPreviewIdx(0);
    setZoom(1);
    setRotation(0);
  };

  const initFormFromParse = (data: ContractUploadParseResponse) => {
    const cm = data.customer_match;
    const ctm = data.contract_match;
    const p = data.parsed;

    setFileOrder(data.files.map((f) => f.index));
    setPreviewIdx(0);
    setZoom(1);
    setRotation(0);

    // 合同模式
    setMode(ctm.recommended_mode);
    if (ctm.recommended_mode === 'attach_only' && ctm.exact_contract) {
      setTargetContractId(ctm.exact_contract.id);
    } else if (ctm.recommended_mode === 'activate_draft') {
      const draftId =
        (ctm.exact_contract?.status === 'draft' ? ctm.exact_contract.id : null) ??
        ctm.matched_drafts[0]?.id ??
        '';
      setTargetContractId(draftId);
    } else {
      setTargetContractId('');
    }

    // 客户动作
    if (cm.status === 'matched_owned' && cm.customer) {
      setCustomerAction('bind_existing');
      setCustomerId(cm.customer.id);
      setCompanyName(cm.customer.company_name);
      setFillMissingContact(cm.customer.missing_contact_name || cm.customer.missing_contact_phone);
    } else if (cm.status === 'matched_pool' && cm.customer) {
      setCustomerAction('claim_pool');
      setCustomerId(cm.customer.id);
      setCompanyName(cm.customer.company_name);
      setFillMissingContact(cm.customer.missing_contact_name || cm.customer.missing_contact_phone);
    } else {
      setCustomerAction('create_new');
      setCustomerId('');
      setCompanyName(p.party_a.company_name || '');
      setFillMissingContact(true);
    }
    setContactName(p.party_a.contact_name || '');
    setContactPhone(p.party_a.contact_phone || '');
    setOwnerId(data.recommended_owner_id || '');
    setReassignOwner(false);

    // 合同编号与标题
    if (ctm.contract_no_occupied_other_scope) {
      setContractNo('');
      setAutoGenNo(true);
    } else {
      setContractNo(p.contract_no || '');
      setAutoGenNo(!p.contract_no);
    }

    const mappedRows: EditableRow[] = p.items.map((it, i) => {
      const sku = it.sku_code || '';
      const isOneTime = it.billing_mode === 'one_time';
      const isMonthly = !isOneTime && typeof it.billing_months === 'number' && it.billing_months > 0;
      const periodMode: EditableRow['period_mode'] = isOneTime
        ? 'one_time'
        : isMonthly
          ? 'monthly_addon'
          : 'yearly';
      // 增购行自动尝试匹配客户存量订阅
      let matchedSubId = '';
      if (isMonthly && sku && cm.active_subscriptions.length > 0) {
        const meta = CONTRACT_SKU_META_MAP[sku];
        const exactSub =
          cm.active_subscriptions.find((s) => s.sku_code === sku) ??
          (meta ? cm.active_subscriptions.find((s) => s.product_code === meta.product_code) : undefined);
        if (exactSub) matchedSubId = exactSub.id;
      }
      return {
        rowKey: `${Date.now()}-${i}`,
        sku_code: sku,
        raw_label: [it.raw_category, it.raw_config].filter(Boolean).join(' · ') || null,
        billing_mode: isOneTime ? 'one_time' : 'yearly',
        period_mode: periodMode,
        qty: Math.max(1, it.qty || 1),
        years: it.years && it.years > 0 ? it.years : 1,
        billing_months: it.billing_months && it.billing_months > 0 ? it.billing_months : 1,
        addon_target_subscription_id: matchedSubId,
        unit_price: it.unit_price ?? 0,
        amount: it.amount ?? 0,
        amount_manual: true,
        needs_manual_mapping: Boolean(!sku || it.needs_manual_mapping),
      };
    });
    setRows(mappedRows);

    const sum = round2(mappedRows.reduce((s, r) => s + (Number(r.amount) || 0), 0));
    const parsedTotal = p.total_amount !== null ? p.total_amount : sum;
    setTotalAmount(parsedTotal);
    setTotalManual(Math.abs(parsedTotal - sum) > 0.01);

    const autoTitle = buildDefaultContractTitle(
      cm.customer?.company_name || p.party_a.company_name || undefined,
      mappedRows.map((r) => r.sku_code).filter(Boolean),
      { isAddon: mappedRows.some((r) => r.period_mode === 'monthly_addon') },
    );
    setTitle(autoTitle);
    setTitleTouched(false);

    const today = todayStr();
    setSignedDate(p.signed_date || today);
    setStartDate(p.start_date || p.signed_date || today);
    setEndDate(p.end_date || '');
    setSpecialTerms(p.special_terms || '');

    setPayEnabled(false);
    setPayAmount(parsedTotal);
    setPayDate(p.signed_date || today);
    setPayMethod('bank_transfer');
    const defApprover = data.payment_approvers.find((a) => a.is_default)?.id ?? data.payment_approvers[0]?.id ?? '';
    setPayAssigneeId(defApprover);
    setPayRemark('');
  };

  const handleStartParse = async () => {
    if (selectedFiles.length === 0) {
      setParseError('请先选择签约合同文件');
      return;
    }
    setParseError(null);
    setParsing(true);
    try {
      const fd = new FormData();
      selectedFiles.forEach((f) => fd.append('files', f));
      const res = await fetch('/api/contracts/upload/parse', {
        method: 'POST',
        body: fd,
      });
      const json = (await res.json().catch(() => ({}))) as ContractUploadParseResponse & { message?: string };
      if (!res.ok) {
        setParseError(json.message || '合同识别失败，请检查文件格式或 AI 配置');
        return;
      }
      setResult(json);
      initFormFromParse(json);
    } finally {
      setParsing(false);
    }
  };

  const recalcRowAmount = (r: EditableRow): number => {
    if (r.period_mode === 'one_time') return round2(r.qty * r.unit_price);
    if (r.period_mode === 'monthly_addon') return round2((r.unit_price / 12) * r.billing_months * r.qty);
    return round2(r.qty * r.years * r.unit_price);
  };

  const updateRow = (rowKey: string, patch: Partial<EditableRow>) => {
    setRows((prev) => {
      const next = prev.map((r) => {
        if (r.rowKey !== rowKey) return r;
        const merged: EditableRow = { ...r, ...patch };
        if (patch.sku_code !== undefined) {
          const meta = CONTRACT_SKU_META_MAP[patch.sku_code];
          merged.needs_manual_mapping = !patch.sku_code;
          if (meta) {
            merged.billing_mode = meta.billing_mode;
            if (meta.billing_mode === 'one_time') {
              merged.period_mode = 'one_time';
            } else if (merged.period_mode === 'one_time') {
              merged.period_mode = 'yearly';
            }
          }
        }
        if (patch.period_mode !== undefined) {
          merged.billing_mode = patch.period_mode === 'one_time' ? 'one_time' : 'yearly';
        }
        if (!('amount' in patch) && !merged.amount_manual) {
          merged.amount = recalcRowAmount(merged);
        } else if (!('amount' in patch) && ('qty' in patch || 'unit_price' in patch || 'years' in patch || 'billing_months' in patch || 'period_mode' in patch)) {
          merged.amount = recalcRowAmount(merged);
          merged.amount_manual = false;
        }
        return merged;
      });
      if (!totalManual) {
        const s = round2(next.reduce((acc, row) => acc + (Number(row.amount) || 0), 0));
        setTotalAmount(s);
        setPayAmount(s);
      }
      if (!titleTouched) {
        setTitle(
          buildDefaultContractTitle(
            companyName || undefined,
            next.map((row) => row.sku_code).filter(Boolean),
            { isAddon: next.some((row) => row.period_mode === 'monthly_addon') },
          ),
        );
      }
      return next;
    });
  };

  const addEmptyRow = () => {
    const defaultSku = result?.products[0]?.sku_code ?? 'basic_tax_bookkeeping_filing';
    const meta = CONTRACT_SKU_META_MAP[defaultSku];
    setRows((prev) => [
      ...prev,
      {
        rowKey: `${Date.now()}-${Math.random()}`,
        sku_code: defaultSku,
        billing_mode: meta?.billing_mode ?? 'yearly',
        period_mode: meta?.billing_mode === 'one_time' ? 'one_time' : 'yearly',
        qty: 1,
        years: 1,
        billing_months: 1,
        addon_target_subscription_id: '',
        unit_price: 0,
        amount: 0,
        amount_manual: false,
        needs_manual_mapping: false,
      },
    ]);
  };

  const removeRow = (rowKey: string) => {
    setRows((prev) => {
      const next = prev.filter((r) => r.rowKey !== rowKey);
      if (!totalManual) {
        const s = round2(next.reduce((acc, row) => acc + (Number(row.amount) || 0), 0));
        setTotalAmount(s);
        setPayAmount(s);
      }
      return next;
    });
  };

  const itemsSum = useMemo(
    () => round2(rows.reduce((s, r) => s + (Number(r.amount) || 0), 0)),
    [rows],
  );
  const amountDiff = round2(totalAmount - itemsSum);

  const canReassignExistingOwner = Boolean(
    result &&
      customerAction === 'bind_existing' &&
      result.customer_match.customer &&
      ['boss', 'admin', 'sales_manager'].includes(userRole),
  );

  const isBlockedConflict = Boolean(
    mode !== 'attach_only' &&
      result?.customer_match.status === 'conflict_other_owner' &&
      customerAction === 'create_new',
  );

  const handleCommit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!result) return;
    setSubmitError(null);

    if (mode === 'attach_only') {
      if (!targetContractId) {
        setSubmitError('请选择要补传附件的目标合同');
        return;
      }
    } else {
      if (isBlockedConflict) {
        setSubmitError('该客户归属其他销售或其他团队专属池，无法直接录单，请联系主管调拨。');
        return;
      }
      if (customerAction === 'create_new' && !companyName.trim()) {
        setSubmitError('请填写甲方公司全称');
        return;
      }
      if (!ownerId && userRole !== 'sales') {
        setSubmitError('请选择合同归属销售');
        return;
      }
      if (rows.length === 0) {
        setSubmitError('请至少保留 1 项采购产品明细');
        return;
      }
      const unmapped = rows.find((r) => !r.sku_code);
      if (unmapped) {
        setSubmitError('存在未映射系统标准 SKU 的产品行，请先选择对应的标准 SKU');
        return;
      }
    }

    setSubmitting(true);
    try {
      const commitItems: ContractUploadCommitItemInput[] = rows.map((r) => ({
        sku_code: r.sku_code,
        qty: Math.max(1, Math.round(r.qty)),
        billing_mode: r.period_mode === 'one_time' ? 'one_time' : 'yearly',
        years: r.period_mode === 'yearly' ? Math.max(0.5, Number(r.years) || 1) : null,
        billing_months: r.period_mode === 'monthly_addon' ? Math.max(1, Math.round(r.billing_months || 1)) : null,
        is_addon: r.period_mode === 'monthly_addon',
        addon_target_subscription_id:
          r.period_mode === 'monthly_addon' && r.addon_target_subscription_id
            ? r.addon_target_subscription_id
            : null,
        unit_price: Math.max(0, round2(r.unit_price)),
        amount: Math.max(0, round2(r.amount)),
      }));

      const res = await fetch('/api/contracts/upload/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session_id: result.session_id,
          mode,
          target_contract_id: mode === 'create' ? null : targetContractId || null,
          file_order: fileOrder,
          customer_action: customerAction,
          customer_id: customerAction === 'create_new' ? null : customerId || null,
          owner_id: ownerId || null,
          reassign_customer_owner: Boolean(canReassignExistingOwner && reassignOwner),
          fill_missing_contact: fillMissingContact,
          company_name: companyName.trim(),
          contact_name: contactName.trim() || null,
          contact_phone: contactPhone.trim() || null,
          contract_no: autoGenNo ? null : contractNo.trim() || null,
          title: title.trim() || undefined,
          signed_date: signedDate || null,
          start_date: startDate || null,
          end_date: endDate || null,
          items: commitItems,
          total_amount: Math.max(0, round2(totalAmount)),
          special_terms: specialTerms.trim() || null,
          optional_payment:
            mode !== 'attach_only' && payEnabled && payAmount > 0
              ? {
                  enabled: true,
                  amount: round2(payAmount),
                  payment_method: payMethod,
                  paid_at: payDate || todayStr(),
                  assignee_id: !canDirectPayment ? payAssigneeId || null : null,
                  remark: payRemark.trim() || null,
                }
              : null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        message?: string;
        contract?: { contract_no?: string };
        attachments?: unknown[];
        auto_won?: { customer_won?: boolean; opportunity_title?: string | null } | null;
        payment_warning?: string | null;
      };
      if (!res.ok) {
        setSubmitError(json.message || '确认录单失败，请检查表单后重试');
        return;
      }

      const cNo = json.contract?.contract_no || '';
      const attCount = json.attachments?.length ?? 0;
      let msg =
        mode === 'attach_only'
          ? `已成功向合同 ${cNo} 补传归档 ${attCount} 份签约原件`
          : mode === 'activate_draft'
            ? `已激活草稿合同 ${cNo} 为正式生效，并归档 ${attCount} 份签约原件`
            : `已成功录入正式合同 ${cNo}，并归档 ${attCount} 份签约原件`;
      if (json.auto_won?.customer_won) {
        msg += '（同步回款已完成，客户已自动赢单成交）';
      } else if (payEnabled && !canDirectPayment && !json.payment_warning) {
        msg += '（已同步推送回款确认待办）';
      }
      onToast(msg);
      onSuccess({ paymentWarning: json.payment_warning, message: msg });
    } finally {
      setSubmitting(false);
    }
  };

  // ==================== 步骤 1：上传区域 ====================
  if (!result) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <FileUp className="w-5 h-5 text-[#2573e8]" />
              上传已签合同自动录单
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              基于《智算通软件用户服务协议》模板签约后上传，系统自动提取字段并进入「左原件右表单」核对录单，原件永久归档。
            </p>
          </div>
          <div className="flex items-center gap-2 text-[12px] text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5">
            <Sparkles className="w-3.5 h-3.5 text-[#2573e8]" />
            Word 精确直读 · PDF/照片多模态识别
          </div>
        </div>

        {/* 拖拽框 */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            addFiles(e.dataTransfer.files);
          }}
          onClick={() => inputRef.current?.click()}
          className={cn(
            'rounded-2xl border-2 border-dashed p-10 text-center cursor-pointer transition-colors space-y-3',
            dragOver
              ? 'border-[#3f8cff] bg-[#eef5ff]'
              : 'border-slate-300 bg-slate-50/60 hover:border-[#3f8cff]/70 hover:bg-[#f6faff]',
          )}
        >
          <input
            ref={inputRef}
            type="file"
            multiple
            accept=".docx,.doc,.pdf,.jpg,.jpeg,.png,.webp"
            className="hidden"
            onChange={(e) => {
              if (e.target.files) addFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <div className="w-12 h-12 rounded-2xl bg-[#eef5ff] text-[#2573e8] flex items-center justify-center mx-auto">
            <Upload className="w-6 h-6" />
          </div>
          <div>
            <div className="text-sm font-semibold text-slate-900">
              拖拽签约合同文件到这里，或点击选择文件
            </div>
            <div className="text-xs text-slate-500 mt-1">
              单次支持同一份合同：<strong>1 份 Word（.docx/.doc ≤15MB）</strong>、<strong>1 份 PDF（≤20MB）</strong>，或{' '}
              <strong>1~10 张拍照图片（JPG/PNG/WebP，单张 ≤10MB）</strong>
            </div>
          </div>
        </div>

        {/* 已选文件清单 */}
        {selectedFiles.length > 0 && (
          <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-700">
                已选择 {selectedFiles.length} 个文件
                {selectedFiles.length > 1 && <span className="font-normal text-slate-400 ml-1">（可调整页码顺序）</span>}
              </span>
              <button
                type="button"
                onClick={() => setSelectedFiles([])}
                className="text-slate-500 hover:text-rose-600"
              >
                清空重选
              </button>
            </div>
            <div className="space-y-1.5">
              {selectedFiles.map((f, idx) => (
                <div
                  key={`${f.name}-${idx}`}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white border border-slate-200 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {isImageFile(f.name, f.type) ? (
                      <ImageIcon className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : (
                      <FileText className="w-4 h-4 text-[#2573e8] shrink-0" />
                    )}
                    <span className="font-mono text-slate-400 shrink-0">P{idx + 1}</span>
                    <span className="truncate font-medium text-slate-800">{f.name}</span>
                    <span className="text-slate-400 shrink-0">{formatBytes(f.size)}</span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {selectedFiles.length > 1 && (
                      <>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveSelectedFile(idx, -1)}
                          className="p-1 rounded hover:bg-slate-100 disabled:opacity-30"
                          title="上移"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === selectedFiles.length - 1}
                          onClick={() => moveSelectedFile(idx, 1)}
                          className="p-1 rounded hover:bg-slate-100 disabled:opacity-30"
                          title="下移"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelectedFiles((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-1 rounded text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      title="移除"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {parseError && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{parseError}</span>
          </div>
        )}

        <div className="flex items-center justify-between gap-3 pt-1">
          <div className="text-[12px] text-slate-400">
            提示：合同录入后原件将安全保存在服务器，仅负责人、本组主管、老板、管理员及财务可查看。
          </div>
          <button
            type="button"
            disabled={selectedFiles.length === 0 || parsing}
            onClick={() => void handleStartParse()}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#3f8cff] text-white text-sm font-semibold hover:bg-[#2573e8] disabled:opacity-50 shadow-sm transition-colors"
          >
            {parsing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> 正在智能识别合同...
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" /> 开始智能识别
              </>
            )}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-slate-100 text-xs text-slate-600">
          <div className="rounded-xl bg-slate-50/80 border border-slate-100 p-3.5 space-y-1">
            <div className="font-semibold text-slate-800">1. 上传签约文件</div>
            <div className="text-slate-500">支持标准模板 Word、电子/扫描 PDF、手机多页拍照上传。</div>
          </div>
          <div className="rounded-xl bg-slate-50/80 border border-slate-100 p-3.5 space-y-1">
            <div className="font-semibold text-slate-800">2. 对照原件核对</div>
            <div className="text-slate-500">左看原件右改表单，自动匹配客户/草稿、校验大小写金额。</div>
          </div>
          <div className="rounded-xl bg-slate-50/80 border border-slate-100 p-3.5 space-y-1">
            <div className="font-semibold text-slate-800">3. 一键录单归档</div>
            <div className="text-slate-500">自动保护新老客户、归档电子原件，可选同步登记或推送回款。</div>
          </div>
        </div>
      </div>
    );
  }

  // ==================== 步骤 2：左原件右表核对工作台 ====================
  const activeFile = result.files[previewIdx] ?? result.files[0];
  const activeIsImage = Boolean(activeFile && isImageFile(activeFile.original_name, activeFile.mime_type));
  const activeHasIframe = Boolean(
    activeFile &&
      !activeIsImage &&
      (activeFile.mime_type === 'application/pdf' || activeFile.has_preview_pdf),
  );
  const existingCustomer = result.customer_match.customer;
  const activeSubs = result.customer_match.active_subscriptions;

  return (
    <form onSubmit={handleCommit} className="space-y-4">
      {/* 顶部状态栏 */}
      <div className="bg-white rounded-xl border border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 font-semibold">
            <CheckCircle2 className="w-3.5 h-3.5" />
            识别完成 · {result.engine_label}
          </span>
          <span className="text-slate-500">共 {result.files.length} 份文件，请核对右侧信息后确认录单</span>
        </div>
        <button
          type="button"
          onClick={resetAll}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 text-xs font-medium hover:bg-slate-50"
        >
          <RotateCcw className="w-3.5 h-3.5" /> 重新上传
        </button>
      </div>

      {/* 解析告警条 */}
      {result.warnings.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 space-y-1">
          {result.warnings.map((w, i) => (
            <div key={i} className="flex items-start gap-2 text-xs text-amber-800">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600" />
              <span>{w.message}</span>
            </div>
          ))}
        </div>
      )}

      {/* 左原件 + 右表单 */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* 左侧原件预览 */}
        <div className="xl:col-span-5 xl:sticky xl:top-20 bg-white rounded-xl border border-slate-200 overflow-hidden flex flex-col">
          <div className="px-4 py-2.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5 flex-wrap">
              {result.files.map((f, idx) => (
                <button
                  key={f.index}
                  type="button"
                  onClick={() => {
                    setPreviewIdx(idx);
                    setZoom(1);
                    setRotation(0);
                  }}
                  className={cn(
                    'px-2 py-1 rounded border font-medium',
                    previewIdx === idx
                      ? 'border-[#3f8cff] bg-[#eef5ff] text-[#2573e8]'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50',
                  )}
                >
                  第 {idx + 1} 页
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1">
              {activeIsImage && (
                <>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(0.5, round2(z - 0.25)))}
                    className="p-1 rounded border border-slate-200 hover:bg-slate-50"
                    title="缩小"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(3, round2(z + 0.25)))}
                    className="p-1 rounded border border-slate-200 hover:bg-slate-50"
                    title="放大"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setRotation((r) => (r + 90) % 360)}
                    className="p-1 rounded border border-slate-200 hover:bg-slate-50"
                    title="旋转 90°"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
              {activeFile && (
                <a
                  href={activeFile.download_url}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 hover:bg-slate-50 text-slate-700"
                >
                  <Download className="w-3.5 h-3.5" /> 原件
                </a>
              )}
            </div>
          </div>

          <div className="bg-slate-100/80 p-3 min-h-[420px] xl:min-h-[680px] flex items-center justify-center overflow-auto">
            {activeIsImage && activeFile && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={activeFile.preview_url}
                alt={activeFile.original_name}
                style={{
                  transform: `scale(${zoom}) rotate(${rotation}deg)`,
                  transformOrigin: 'center center',
                }}
                className="max-w-full max-h-[660px] object-contain rounded shadow bg-white transition-transform"
              />
            )}
            {activeHasIframe && activeFile && (
              <iframe
                title={activeFile.original_name}
                src={activeFile.preview_url}
                className="w-full h-[660px] bg-white rounded-lg border border-slate-200"
              />
            )}
            {activeFile && !activeIsImage && !activeHasIframe && (
              <div className="text-center bg-white rounded-xl border border-slate-200 p-6 max-w-xs space-y-2.5">
                <FileText className="w-9 h-9 text-[#2573e8] mx-auto" />
                <div className="text-xs font-semibold text-slate-800">{activeFile.original_name}</div>
                <div className="text-[12px] text-slate-500">
                  已通过结构化提取完成识别；当前未生成 PDF 预览图，可下载原件对照。
                </div>
                <a
                  href={activeFile.download_url}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#3f8cff] text-white text-xs font-medium"
                >
                  <Download className="w-3.5 h-3.5" /> 下载 Word 原件
                </a>
              </div>
            )}
          </div>
        </div>

        {/* 右侧核对表单 */}
        <div className="xl:col-span-7 space-y-4">
          {/* 1. 合同关联模式 */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <div className="text-xs font-bold text-slate-900">1. 合同录单方式</div>

            {result.contract_match.contract_no_occupied_other_scope && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                识别到的合同编号「<span className="font-mono">{result.parsed.contract_no}</span>」已被其他权限范围占用，为保护数据隔离不展示对方详情；已自动切换为自动生成新编号，您也可手动修改。
              </div>
            )}

            {result.contract_match.exact_contract && result.contract_match.exact_contract.status !== 'draft' && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                系统中已存在同编号合同：<strong>{result.contract_match.exact_contract.contract_no}</strong>（
                {CONTRACT_STATUS_LABELS[result.contract_match.exact_contract.status]} ·{' '}
                {result.contract_match.exact_contract.company_name} · ¥
                {result.contract_match.exact_contract.total_amount.toLocaleString()}）。推荐选择「仅补传签约原件」。
              </div>
            )}

            <div className="flex flex-wrap gap-2 text-xs">
              {result.contract_match.matched_drafts.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setMode('activate_draft');
                    setTargetContractId(result.contract_match.matched_drafts[0].id);
                  }}
                  className={cn(
                    'px-3 py-1.5 rounded-lg border font-medium',
                    mode === 'activate_draft'
                      ? 'border-[#3f8cff] bg-[#eef5ff] text-[#2573e8]'
                      : 'border-slate-200 bg-white text-slate-600',
                  )}
                >
                  关联草稿转正式生效
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setMode('create');
                  setTargetContractId('');
                }}
                className={cn(
                  'px-3 py-1.5 rounded-lg border font-medium',
                  mode === 'create'
                    ? 'border-[#3f8cff] bg-[#eef5ff] text-[#2573e8]'
                    : 'border-slate-200 bg-white text-slate-600',
                )}
              >
                新建正式生效合同
              </button>
              {result.contract_match.exact_contract && (
                <button
                  type="button"
                  onClick={() => {
                    setMode('attach_only');
                    setTargetContractId(result.contract_match.exact_contract!.id);
                  }}
                  className={cn(
                    'px-3 py-1.5 rounded-lg border font-medium',
                    mode === 'attach_only'
                      ? 'border-[#3f8cff] bg-[#eef5ff] text-[#2573e8]'
                      : 'border-slate-200 bg-white text-slate-600',
                  )}
                >
                  仅补传签约原件到此合同
                </button>
              )}
            </div>

            {mode === 'activate_draft' && result.contract_match.matched_drafts.length > 0 && (
              <select
                value={targetContractId}
                onChange={(e) => setTargetContractId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
              >
                {result.contract_match.matched_drafts.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.contract_no} · {d.title}（¥{d.total_amount.toLocaleString()}）
                  </option>
                ))}
              </select>
            )}
          </div>

          {mode !== 'attach_only' && (
            <>
              {/* 2. 甲方客户与归属 */}
              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-slate-900">2. 甲方客户与归属销售</div>
                  <span
                    className={cn(
                      'text-[11px] px-2 py-0.5 rounded-full font-medium border',
                      result.customer_match.status === 'matched_owned'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                        : result.customer_match.status === 'matched_pool'
                          ? 'bg-sky-50 border-sky-200 text-sky-700'
                          : result.customer_match.status === 'conflict_other_owner'
                            ? 'bg-rose-50 border-rose-200 text-rose-700'
                            : 'bg-amber-50 border-amber-200 text-amber-700',
                    )}
                  >
                    {result.customer_match.status === 'matched_owned'
                      ? '已匹配既有客户'
                      : result.customer_match.status === 'matched_pool'
                        ? '命中公海客户 · 将自动认领保护'
                        : result.customer_match.status === 'conflict_other_owner'
                          ? '归属冲突 · 需主管调拨'
                          : '新客户 · 将自动建档保护'}
                  </span>
                </div>

                <div
                  className={cn(
                    'rounded-lg px-3 py-2 text-xs',
                    result.customer_match.status === 'conflict_other_owner'
                      ? 'bg-rose-50 border border-rose-200 text-rose-700'
                      : 'bg-slate-50 border border-slate-100 text-slate-600',
                  )}
                >
                  {result.customer_match.message}
                </div>

                {result.customer_match.candidate_customers.length > 0 && customerAction === 'create_new' && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] text-slate-500">发现相似客户，如确属同一家请点击关联：</div>
                    <div className="flex flex-wrap gap-1.5">
                      {result.customer_match.candidate_customers.map((cand) => (
                        <button
                          key={cand.id}
                          type="button"
                          onClick={() => {
                            setCustomerAction(cand.pool_status === 'in_pool' ? 'claim_pool' : 'bind_existing');
                            setCustomerId(cand.id);
                            setCompanyName(cand.company_name);
                            if (cand.owner_id) setOwnerId(cand.owner_id);
                          }}
                          className="px-2.5 py-1 rounded-lg border border-indigo-200 bg-indigo-50/60 text-indigo-700 text-xs hover:bg-indigo-100"
                        >
                          关联「{cand.company_name}」（{cand.match_reason}）
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <label className="space-y-1 md:col-span-2">
                    <span className="text-slate-600 font-medium">甲方公司全称 *</span>
                    <input
                      required
                      value={companyName}
                      disabled={customerAction !== 'create_new'}
                      onChange={(e) => {
                        setCompanyName(e.target.value);
                        if (!titleTouched) {
                          setTitle(
                            buildDefaultContractTitle(
                              e.target.value || undefined,
                              rows.map((r) => r.sku_code).filter(Boolean),
                              { isAddon: rows.some((r) => r.period_mode === 'monthly_addon') },
                            ),
                          );
                        }
                      }}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 disabled:bg-slate-50 disabled:text-slate-600"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-600 font-medium">对接联系人</span>
                    <input
                      value={contactName}
                      onChange={(e) => setContactName(e.target.value)}
                      placeholder="例如：陈经理"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-600 font-medium">联系电话</span>
                    <input
                      value={contactPhone}
                      onChange={(e) => setContactPhone(e.target.value)}
                      placeholder="138..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                    />
                  </label>
                  <label className="space-y-1 md:col-span-2">
                    <span className="text-slate-600 font-medium">
                      合同归属销售 *
                      {result.recommended_owner_reason && (
                        <span className="font-normal text-slate-400 ml-1.5">
                          （{result.recommended_owner_reason}）
                        </span>
                      )}
                    </span>
                    <select
                      value={ownerId}
                      disabled={
                        userRole === 'sales' ||
                        (customerAction === 'bind_existing' && !canReassignExistingOwner)
                      }
                      onChange={(e) => setOwnerId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white disabled:bg-slate-50 disabled:text-slate-600"
                    >
                      <option value="">请选择归属销售</option>
                      {result.owner_options.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.full_name}（{ROLE_LABELS[o.role]}
                          {o.team_name ? ` · ${o.team_name}` : ''}）
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-600 pt-1">
                  {customerAction !== 'create_new' && (
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={fillMissingContact}
                        onChange={(e) => setFillMissingContact(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      若客户缺少联系人或电话，自动用合同信息补齐
                    </label>
                  )}
                  {canReassignExistingOwner && existingCustomer && ownerId && ownerId !== existingCustomer.owner_id && (
                    <label className="inline-flex items-center gap-1.5 cursor-pointer text-amber-700 font-medium">
                      <input
                        type="checkbox"
                        checked={reassignOwner}
                        onChange={(e) => setReassignOwner(e.target.checked)}
                        className="rounded border-amber-400"
                      />
                      同时将客户「{existingCustomer.company_name}」的负责人改派给所选销售（记录调拨日志）
                    </label>
                  )}
                </div>
              </div>

              {/* 3. 合同基本信息 */}
              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                <div className="text-xs font-bold text-slate-900">3. 合同基本信息</div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-600 font-medium">合同编号</span>
                      <label className="inline-flex items-center gap-1 text-[11px] text-slate-500 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={autoGenNo}
                          onChange={(e) => setAutoGenNo(e.target.checked)}
                          className="rounded border-slate-300"
                        />
                        自动生成
                      </label>
                    </div>
                    <input
                      value={contractNo}
                      disabled={autoGenNo}
                      onChange={(e) => setContractNo(e.target.value)}
                      placeholder={autoGenNo ? '提交时自动生成编号' : '如 LZF-2026-000123'}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono disabled:bg-slate-50"
                    />
                  </div>
                  <label className="space-y-1">
                    <span className="text-slate-600 font-medium">签订日期</span>
                    <input
                      type="date"
                      value={signedDate}
                      onChange={(e) => setSignedDate(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200"
                    />
                  </label>
                  <label className="space-y-1 md:col-span-2">
                    <span className="text-slate-600 font-medium">合同标题 *</span>
                    <input
                      required
                      value={title}
                      onChange={(e) => {
                        setTitle(e.target.value);
                        setTitleTouched(true);
                      }}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-600 font-medium">服务开始日期</span>
                    <input
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-600 font-medium">服务结束日期</span>
                    <input
                      type="date"
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200"
                    />
                  </label>
                </div>
              </div>

              {/* 4. 采购产品明细 */}
              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-slate-900">
                    4. 采购产品明细（{rows.length} 项）
                  </div>
                  <button
                    type="button"
                    onClick={addEmptyRow}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50"
                  >
                    <Plus className="w-3.5 h-3.5" /> 新增一行
                  </button>
                </div>

                <div className="space-y-2.5">
                  {rows.map((r) => (
                    <div
                      key={r.rowKey}
                      className={cn(
                        'rounded-xl border p-3 space-y-2.5 text-xs',
                        r.needs_manual_mapping || !r.sku_code
                          ? 'border-amber-300 bg-amber-50/50'
                          : 'border-slate-200 bg-slate-50/40',
                      )}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={r.sku_code}
                          onChange={(e) => updateRow(r.rowKey, { sku_code: e.target.value })}
                          className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-medium"
                        >
                          <option value="">-- 请映射系统标准 SKU --</option>
                          {result.products.map((p) => (
                            <option key={p.sku_code} value={p.sku_code}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                        <select
                          value={r.period_mode}
                          onChange={(e) =>
                            updateRow(r.rowKey, { period_mode: e.target.value as EditableRow['period_mode'] })
                          }
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                        >
                          <option value="yearly">按年</option>
                          <option value="monthly_addon">按月增购</option>
                          <option value="one_time">一次性</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => removeRow(r.rowKey)}
                          className="p-1.5 rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          title="删除此行"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {r.raw_label && (r.needs_manual_mapping || !r.sku_code) && (
                        <div className="text-[11px] text-amber-700">
                          原合同行文字：「{r.raw_label}」— 请选择最接近的系统标准 SKU
                        </div>
                      )}

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <label className="space-y-0.5">
                          <span className="text-[11px] text-slate-500">数量</span>
                          <input
                            type="number"
                            min={1}
                            value={r.qty}
                            onChange={(e) => updateRow(r.rowKey, { qty: Number(e.target.value) })}
                            className="w-full px-2 py-1 rounded border border-slate-200 bg-white font-mono"
                          />
                        </label>
                        {r.period_mode === 'yearly' && (
                          <label className="space-y-0.5">
                            <span className="text-[11px] text-slate-500">年限（年）</span>
                            <input
                              type="number"
                              min={0.5}
                              step={0.5}
                              value={r.years}
                              onChange={(e) => updateRow(r.rowKey, { years: Number(e.target.value) })}
                              className="w-full px-2 py-1 rounded border border-slate-200 bg-white font-mono"
                            />
                          </label>
                        )}
                        {r.period_mode === 'monthly_addon' && (
                          <label className="space-y-0.5">
                            <span className="text-[11px] text-slate-500">折算月数</span>
                            <input
                              type="number"
                              min={1}
                              max={120}
                              value={r.billing_months}
                              onChange={(e) => updateRow(r.rowKey, { billing_months: Number(e.target.value) })}
                              className="w-full px-2 py-1 rounded border border-slate-200 bg-white font-mono"
                            />
                          </label>
                        )}
                        {r.period_mode === 'one_time' && (
                          <div className="space-y-0.5">
                            <span className="text-[11px] text-slate-500">周期</span>
                            <div className="px-2 py-1 rounded border border-slate-100 bg-slate-100 text-slate-500">
                              一次性
                            </div>
                          </div>
                        )}
                        <label className="space-y-0.5">
                          <span className="text-[11px] text-slate-500">单价（元）</span>
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={r.unit_price}
                            onChange={(e) => updateRow(r.rowKey, { unit_price: Number(e.target.value) })}
                            className="w-full px-2 py-1 rounded border border-slate-200 bg-white font-mono"
                          />
                        </label>
                        <label className="space-y-0.5">
                          <span className="text-[11px] text-slate-500">小计（元）</span>
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={r.amount}
                            onChange={(e) =>
                              updateRow(r.rowKey, {
                                amount: Number(e.target.value),
                                amount_manual: true,
                              })
                            }
                            className="w-full px-2 py-1 rounded border border-slate-200 bg-white font-mono font-semibold"
                          />
                        </label>
                      </div>

                      {r.period_mode === 'monthly_addon' && (
                        <label className="block space-y-0.5">
                          <span className="text-[11px] text-slate-500">
                            扩容绑定存量订阅（回款后自动叠加配额，不新建重复订阅）
                          </span>
                          <select
                            value={r.addon_target_subscription_id}
                            onChange={(e) =>
                              updateRow(r.rowKey, { addon_target_subscription_id: e.target.value })
                            }
                            className="w-full px-2.5 py-1.5 rounded border border-slate-200 bg-white text-xs"
                          >
                            <option value="">不绑定存量订阅（回款后新建订阅）</option>
                            {activeSubs.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.product_name}（现有 {s.quota_total}，已用 {s.quota_used}，到期 {s.end_at.slice(0, 10)}）
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                    </div>
                  ))}
                </div>

                {/* 合计核对 */}
                <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-slate-500 space-y-0.5">
                    <div>
                      明细小计合计：<span className="font-mono font-semibold text-slate-700">¥{itemsSum.toLocaleString()}</span>
                      {Math.abs(amountDiff) > 0.01 && (
                        <span className="ml-2 text-amber-700 font-medium">
                          （与合同总额差额 ¥{Math.abs(amountDiff).toLocaleString()}）
                        </span>
                      )}
                    </div>
                    <div>
                      中文大写：<span className="font-medium text-slate-700">{numberToChineseRMB(totalAmount)}</span>
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-xs">
                    <span className="text-slate-600 font-semibold">合同实付总额 ¥</span>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={totalAmount}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setTotalAmount(v);
                        setTotalManual(true);
                        if (!payEnabled) setPayAmount(v);
                      }}
                      className="w-36 px-3 py-1.5 rounded-lg border border-[#3f8cff]/60 bg-[#f6faff] font-mono text-base font-bold text-[#1e40af]"
                    />
                  </label>
                </div>
              </div>

              {/* 5. 特别约定 */}
              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2">
                <label className="block text-xs font-bold text-slate-900">5. 第八条 特别约定</label>
                <textarea
                  rows={3}
                  value={specialTerms}
                  onChange={(e) => setSpecialTerms(e.target.value)}
                  placeholder="如有折扣说明、保底补差、中途增购折算或补充条款，可在此核对调整..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
                />
              </div>

              {/* 6. 可选联动回款 */}
              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                <label className="flex items-center gap-2 text-xs font-bold text-slate-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={payEnabled}
                    onChange={(e) => {
                      setPayEnabled(e.target.checked);
                      if (e.target.checked && payAmount <= 0) setPayAmount(totalAmount);
                    }}
                    className="rounded border-slate-300"
                  />
                  <span>
                    {canDirectPayment
                      ? '6. 客户已打款，录单后同步登记回款（自动赢单并开通/扩容产品权益）'
                      : '6. 客户已打款，录单后同步推送回款确认待办给主管/财务'}
                  </span>
                </label>

                {payEnabled && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-1">
                    <label className="space-y-1">
                      <span className="text-slate-600">回款金额（元）</span>
                      <input
                        type="number"
                        min={0.01}
                        step="0.01"
                        max={totalAmount > 0 ? totalAmount : undefined}
                        value={payAmount}
                        onChange={(e) => setPayAmount(Number(e.target.value))}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-600">回款日期</span>
                      <input
                        type="date"
                        value={payDate}
                        onChange={(e) => setPayDate(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-600">收款方式</span>
                      <select
                        value={payMethod}
                        onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                      >
                        {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((m) => (
                          <option key={m} value={m}>
                            {PAYMENT_METHOD_LABELS[m]}
                          </option>
                        ))}
                      </select>
                    </label>
                    {!canDirectPayment && result.payment_approvers.length > 0 && (
                      <label className="space-y-1 sm:col-span-3">
                        <span className="text-slate-600">推送确认人</span>
                        <select
                          value={payAssigneeId}
                          onChange={(e) => setPayAssigneeId(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                        >
                          {result.payment_approvers.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.full_name}（{ROLE_LABELS[a.role]}）
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <label className="space-y-1 sm:col-span-3">
                      <span className="text-slate-600">回款备注（可选）</span>
                      <input
                        value={payRemark}
                        onChange={(e) => setPayRemark(e.target.value)}
                        placeholder="如银行流水号、公户尾号等"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200"
                      />
                    </label>
                  </div>
                )}
              </div>
            </>
          )}

          {submitError && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{submitError}</span>
            </div>
          )}

          {/* 提交按钮 */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="text-xs text-slate-500 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              确认后将同步归档 {result.files.length} 份签约原件（支持在合同台账和客户 360° 随时查阅）
            </div>
            <button
              type="submit"
              disabled={submitting || isBlockedConflict}
              className="inline-flex items-center gap-2 px-6 py-2.5 rounded-lg bg-[#3f8cff] text-white text-sm font-semibold hover:bg-[#2573e8] disabled:opacity-50 shadow-sm transition-colors"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> 正在录单并归档...
                </>
              ) : mode === 'attach_only' ? (
                '确认补传签约原件'
              ) : mode === 'activate_draft' ? (
                '确认激活草稿并归档原件'
              ) : (
                '确认录单并归档原件'
              )}
            </button>
          </div>
        </div>
      </div>
    </form>
  );
}
