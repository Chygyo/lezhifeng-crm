'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CalendarClock,
  Check,
  Copy,
  FileCheck2,
  FileDown,
  FileText,
  Gift,
  Loader2,
  Percent,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  User,
  Users,
} from 'lucide-react';
import { useAuth } from '@/components/AppShell';
import { SearchableCustomerSelect } from '@/components/SearchableCustomerSelect';
import { downloadContractDoc } from '@/components/contracts/ContractExportModal';
import { DEFAULT_PARTY_B_NAME, buildAutoSpecialTerms } from '@/lib/contract-document';
import { buildDefaultContractTitle } from '@/lib/contract-products';
import { cn } from '@/lib/mask';
import {
  C_END_PLAN_OPTIONS,
  C_INVOICE_TIER_OPTIONS,
  DISCOUNT_OPTIONS,
  REFERRAL_OPTIONS,
  calculateQuote,
  createDefaultQuoteInput,
  formatQuoteText,
  getAiInvoiceBUnitPrice,
  getAiInvoiceCUnitPrice,
  getBEndAiUnitPrice,
  getBEndBasicBasePrice,
  getBEndBasicUnitPrice,
  getMiniappUnitPrice,
  getZccUnitPrice,
  type AddonTargetRef,
  type AiEditionMode,
  type AiTrialCredit,
  type BasicConfigMode,
  type CEndPlan,
  type CInvoiceTier,
  type MiniappEdition,
  type QuoteInput,
  type QuoteOrderType,
} from '@/lib/pricing-engine';
import {
  OPP_STAGE_LABELS,
  SUB_STATUS_LABELS,
  type Contract,
  type CustomerContact,
  type Opportunity,
  type Subscription,
} from '@/lib/types';

interface AddonSubOption {
  subscription: Subscription;
  contractNo: string | null;
  unitPrice: number | null;
  endDate: string;
  lineKey: string | null;
}

function skuToAddonLineKey(skuCode: string, customerType: 'b_end' | 'c_end'): string | null {
  switch (skuCode) {
    case 'basic_tax_bookkeeping_filing':
    case 'basic_tax_bookkeeping_only':
    case 'basic_tax_filing_only':
      return 'b_basic';
    case 'ai_addon_enable':
      return 'b_ai_formal';
    case 'zcc_risk_check':
      return customerType === 'c_end' ? 'zcc_c' : 'zcc_b';
    case 'ai_invoice_batch':
      return customerType === 'c_end' ? 'ai_invoice_c' : 'ai_invoice_b';
    case 'c_end_basic':
    case 'c_end_ai':
    case 'c_end_ai_miniapp':
      return 'c_plan';
    default:
      return null;
  }
}

function resolveAddonSubOptions(
  subscriptions: Subscription[] | undefined,
  contracts: Contract[] | undefined,
): AddonSubOption[] {
  const activeSubs = (subscriptions ?? []).filter((s) =>
    ['active', 'trial', 'grace'].includes(s.status),
  );
  const contractList = contracts ?? [];
  const contractById = new Map(contractList.map((c) => [c.id, c]));

  return activeSubs
    .map((sub) => {
      const endDate = (sub.end_at || '').slice(0, 10);
      let matchedContract: Contract | undefined = sub.contract_id
        ? contractById.get(sub.contract_id)
        : undefined;
      let matchedItem = matchedContract?.items?.find((it) => it.sku_code === sub.sku_code);
      if (!matchedItem) {
        matchedContract = contractList
          .filter((c) => c.status !== 'draft' && c.status !== 'terminated')
          .find((c) => c.items?.some((it) => it.sku_code === sub.sku_code));
        matchedItem = matchedContract?.items?.find((it) => it.sku_code === sub.sku_code);
      }
      const cType: 'b_end' | 'c_end' = sub.sku_code.startsWith('c_end_') ? 'c_end' : 'b_end';
      const unitPrice =
        matchedItem && Number.isFinite(Number(matchedItem.unit_price)) && Number(matchedItem.unit_price) > 0
          ? Number(matchedItem.unit_price)
          : null;
      return {
        subscription: sub,
        contractNo: matchedContract?.contract_no ?? null,
        unitPrice,
        endDate,
        lineKey: skuToAddonLineKey(sub.sku_code, cType),
      };
    })
    .sort((a, b) => b.endDate.localeCompare(a.endDate));
}

export function getContractBuilderDraftKey(userId?: string | null): string {
  return `zsy_contract_builder_draft_${userId || 'guest'}`;
}

export function hasLocalContractDraft(userId?: string | null): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return Boolean(window.localStorage.getItem(getContractBuilderDraftKey(userId)));
  } catch {
    return false;
  }
}

interface LocalDraftSnapshot {
  version: 1;
  savedAt: string;
  savedAtTime: string;
  input: QuoteInput;
  selectedCustomerId: string;
  contractTitle: string;
  titleManual: boolean;
  contractNo: string;
  partyACompany: string;
  partyAContact: string;
  partyAPhone: string;
  partyBContact: string;
  partyBPhone: string;
  signedDate: string;
  startDate: string;
  endDate: string;
  endDateManual: boolean;
  specialTerms: string;
  specialTermsManual: boolean;
  editingDraftId: string | null;
  editingDraftNo: string | null;
  autoSaveOnExport: boolean;
}

function generateContractNo(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = String(Math.floor(1000 + Math.random() * 9000));
  return `ZST-${y}${m}${d}-${rand}`;
}

function formatNowTime(): string {
  const now = new Date();
  return [now.getHours(), now.getMinutes(), now.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
}

function calcEndDate(startStr: string, years: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startStr);
  if (!match) return '';
  const dt = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(dt.getTime())) return '';
  const wholeYears = Math.max(Math.round(years), 1);
  dt.setFullYear(dt.getFullYear() + wholeYears);
  dt.setDate(dt.getDate() - 1);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** 将已保存的云端草稿合同明细反向还原为智能报价器表单状态 */
function buildQuoteInputFromContract(draft: Contract): QuoteInput {
  const isCEnd = draft.items.some((it) => it.sku_code.startsWith('c_end_'));
  const isAddonDraft = draft.items.some((it) => Boolean(it.is_addon) || (typeof it.billing_months === 'number' && it.billing_months > 0));
  const next = createDefaultQuoteInput(isCEnd ? 'c_end' : 'b_end');
  next.orderType = isAddonDraft ? 'addon' : 'standard';
  if (isAddonDraft) {
    next.addonStartDate = (draft.start_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
    next.addonEndDate = (draft.end_date || '').slice(0, 10);
  }
  next.bBasicEnabled = false;
  next.bAiMode = 'none';
  next.miniappEdition = 'none';
  next.zccEnabled = false;
  next.aiInvoiceBEnabled = false;
  next.agencyMgmtEnabled = false;
  next.cPlanEnabled = false;
  next.cZccEnabled = false;
  next.cAiInvoiceEnabled = false;

  const overrides: Record<string, number> = {};
  const addonRefs: Record<string, AddonTargetRef> = {};
  const setIfCustom = (key: string, savedPrice: number, officialPrice: number) => {
    if (Number.isFinite(savedPrice) && Math.abs(savedPrice - officialPrice) > 0.009) {
      overrides[key] = savedPrice;
    }
  };

  for (const it of draft.items) {
    const qty = Math.max(Math.round(Number(it.qty) || 1), 1);
    const years = Math.max(Number(it.years) || 1, 1);
    const unitPrice = Number(it.unit_price) || 0;
    const targetRef: AddonTargetRef | null =
      isAddonDraft && (it.addon_target_subscription_id || unitPrice > 0)
        ? {
            subscription_id: it.addon_target_subscription_id ?? null,
            existing_unit_price: unitPrice > 0 ? unitPrice : null,
            end_date: draft.end_date ? draft.end_date.slice(0, 10) : null,
          }
        : null;

    if (
      it.sku_code === 'basic_tax_bookkeeping_filing' ||
      it.sku_code === 'basic_tax_bookkeeping_only' ||
      it.sku_code === 'basic_tax_filing_only'
    ) {
      next.bBasicEnabled = true;
      next.bBasicConfig =
        it.sku_code === 'basic_tax_bookkeeping_only'
          ? 'bookkeeping_only'
          : it.sku_code === 'basic_tax_filing_only'
            ? 'filing_only'
            : 'bookkeeping_filing';
      next.bBasicQty = qty;
      next.bBasicYears = years;
      if (targetRef) addonRefs.b_basic = targetRef;
      else setIfCustom('b_basic', unitPrice, getBEndBasicUnitPrice(qty, years).unitPrice);
    } else if (it.sku_code === 'ai_addon_enable') {
      next.bAiMode = 'formal';
      next.bAiQty = qty;
      next.bAiYears = years;
      if (targetRef) addonRefs.b_ai_formal = targetRef;
      else setIfCustom('b_ai_formal', unitPrice, getBEndAiUnitPrice(qty).unitPrice);
    } else if (it.sku_code === 'ai_trial_2' || it.sku_code === 'ai_trial_5') {
      next.bAiMode = it.sku_code === 'ai_trial_5' ? 'trial_5' : 'trial_2';
      setIfCustom('b_ai_trial', unitPrice, it.sku_code === 'ai_trial_5' ? 680 : 298);
    } else if (it.sku_code === 'zhifeng_miniapp_std' || it.sku_code === 'zhifeng_miniapp_private') {
      next.miniappEdition = it.sku_code === 'zhifeng_miniapp_private' ? 'private' : 'standard';
      next.miniappQty = qty;
      setIfCustom('miniapp', unitPrice, getMiniappUnitPrice(next.miniappEdition));
    } else if (it.sku_code === 'zcc_risk_check') {
      if (isCEnd) {
        next.cZccEnabled = true;
        next.cZccQty = qty;
        next.cZccYears = years;
        if (targetRef) addonRefs.zcc_c = targetRef;
        else setIfCustom('zcc_c', unitPrice, 1980);
      } else {
        next.zccEnabled = true;
        next.zccQty = qty;
        next.zccYears = years;
        if (targetRef) addonRefs.zcc_b = targetRef;
        else setIfCustom('zcc_b', unitPrice, getZccUnitPrice(qty, 'b_end').unitPrice);
      }
    } else if (it.sku_code === 'ai_invoice_batch') {
      if (isCEnd) {
        next.cAiInvoiceEnabled = true;
        next.cAiInvoiceQty = qty;
        next.cAiInvoiceYears = years;
        const matchedTier = C_INVOICE_TIER_OPTIONS.find((t) => Math.abs(t.price - unitPrice) < 0.01);
        next.cAiInvoiceTier = matchedTier ? matchedTier.value : 'under_500';
        if (targetRef) addonRefs.ai_invoice_c = targetRef;
        else setIfCustom('ai_invoice_c', unitPrice, getAiInvoiceCUnitPrice(next.cAiInvoiceTier).unitPrice);
      } else {
        next.aiInvoiceBEnabled = true;
        next.aiInvoiceBQty = qty;
        next.aiInvoiceBYears = years;
        if (targetRef) addonRefs.ai_invoice_b = targetRef;
        else setIfCustom('ai_invoice_b', unitPrice, getAiInvoiceBUnitPrice(qty).unitPrice);
      }
    } else if (it.sku_code === 'agency_mgmt_system') {
      next.agencyMgmtEnabled = true;
      next.agencyMgmtYears = Math.max(next.agencyMgmtYears || 1, 1);
      setIfCustom('agency_mgmt_sys', unitPrice, 38000);
    } else if (it.sku_code === 'agency_mgmt_maintenance') {
      next.agencyMgmtEnabled = true;
      next.agencyMgmtYears = Math.max(next.agencyMgmtYears || 1, years + 1);
      setIfCustom('agency_mgmt_maint', unitPrice, 3000);
    } else if (it.sku_code === 'c_end_basic' || it.sku_code === 'c_end_ai' || it.sku_code === 'c_end_ai_miniapp') {
      next.cPlanEnabled = true;
      next.cPlan =
        it.sku_code === 'c_end_ai_miniapp' ? 'ai_miniapp' : it.sku_code === 'c_end_ai' ? 'ai' : 'basic';
      next.cPlanQty = qty;
      next.cPlanYears = years;
      const official = C_END_PLAN_OPTIONS.find((p) => p.value === next.cPlan)?.price ?? 698;
      if (targetRef) addonRefs.c_plan = targetRef;
      else setIfCustom('c_plan', unitPrice, official);
    }
  }

  if (Object.keys(addonRefs).length > 0) {
    next.addonTargetSubMap = addonRefs;
  }
  if (Object.keys(overrides).length > 0) {
    next.enableCustomPrice = true;
    next.priceOverrides = overrides;
  }
  return next;
}

interface QuoteAndContractBuilderProps {
  customers: Array<{ id: string; company_name: string }>;
  canCreateContract: boolean;
  initialCustomerId?: string | null;
  initialOpportunityId?: string | null;
  initialMode?: QuoteOrderType | null;
  initialSubscriptionId?: string | null;
  editingDraft?: Contract | null;
  onClearEditingDraft?: () => void;
  onDraftSaved?: () => void;
  onContractCreated: () => void;
  onDraftPresenceChange?: (hasDraft: boolean) => void;
  onToast: (msg: string) => void;
}

export function QuoteAndContractBuilder({
  customers,
  canCreateContract,
  initialCustomerId = null,
  initialOpportunityId = null,
  initialMode = null,
  initialSubscriptionId = null,
  editingDraft = null,
  onClearEditingDraft,
  onDraftSaved,
  onContractCreated,
  onDraftPresenceChange,
  onToast,
}: QuoteAndContractBuilderProps) {
  const { user, loading: authLoading } = useAuth();
  const partyAInputRef = useRef<HTMLInputElement>(null);
  const customerSelectBoxRef = useRef<HTMLDivElement>(null);
  const hydratedRef = useRef(false);
  const lastLoadedDraftIdRef = useRef<string | null>(null);
  const lastInitKeyRef = useRef<string | null>(null);
  const latestSnapshotRef = useRef<LocalDraftSnapshot | null>(null);
  const userIdRef = useRef<string | null>(null);

  const [input, setInput] = useState<QuoteInput>(() => createDefaultQuoteInput('b_end'));
  const [copied, setCopied] = useState(false);

  // CRM 客户关联 + 商机关联 + 云端草稿追踪 + 签约资料
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [editingDraftNo, setEditingDraftNo] = useState<string | null>(null);
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [selectedOpportunityId, setSelectedOpportunityId] = useState('');
  const [openOpportunities, setOpenOpportunities] = useState<Opportunity[]>([]);
  const [contractTitle, setContractTitle] = useState('');
  const [titleManual, setTitleManual] = useState(false);

  const [contractNo, setContractNo] = useState('');
  const [partyACompany, setPartyACompany] = useState('');
  const [partyAContact, setPartyAContact] = useState('');
  const [partyAPhone, setPartyAPhone] = useState('');
  const [partyBContact, setPartyBContact] = useState('');
  const [partyBPhone, setPartyBPhone] = useState('15905098508');
  const [signedDate, setSignedDate] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [endDateManual, setEndDateManual] = useState(false);
  const [specialTerms, setSpecialTerms] = useState('');
  const [specialTermsManual, setSpecialTermsManual] = useState(false);

  // 自动暂存状态
  const [lastAutoSavedAt, setLastAutoSavedAt] = useState<string | null>(null);
  const [autoSaveOnExport, setAutoSaveOnExport] = useState(true);

  const [loadingContact, setLoadingContact] = useState(false);
  const [addonSubOptions, setAddonSubOptions] = useState<AddonSubOption[]>([]);
  const [selectedAddonSubId, setSelectedAddonSubId] = useState<string>('');
  const [savingAction, setSavingAction] = useState<'draft' | 'active' | null>(null);
  const [exportingDocx, setExportingDocx] = useState(false);
  const isAddon = input.orderType === 'addon';

  useEffect(() => {
    userIdRef.current = user?.id ?? null;
  }, [user?.id]);

  // 拉取在途商机列表，供选择客户时自动关联
  useEffect(() => {
    if (!canCreateContract) return;
    fetch('/api/opportunities', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { items?: Opportunity[] } | null) => {
        const list = (json?.items ?? []).filter((o) =>
          ['qualification', 'demo', 'trial', 'negotiation'].includes(o.stage),
        );
        setOpenOpportunities(list);
      })
      .catch(() => {});
  }, [canCreateContract]);

  // 初始挂载：优先加载外部传入的云端草稿；否则恢复本地自动暂存草稿
  useEffect(() => {
    if (authLoading || hydratedRef.current) return;
    const today = new Date().toISOString().slice(0, 10);

    if (editingDraft) {
      hydratedRef.current = true;
      return;
    }

    if (initialCustomerId) {
      setSignedDate(today);
      setStartDate(today);
      setContractNo(generateContractNo());
      setPartyBContact(user?.full_name || '');
      setPartyBPhone(user?.phone || '15905098508');
      if (initialMode === 'addon') {
        setInput((prev) => ({
          ...prev,
          orderType: 'addon',
          addonStartDate: today,
          addonEndDate: '',
          bAiMode: prev.bAiMode === 'trial_2' || prev.bAiMode === 'trial_5' ? 'none' : prev.bAiMode,
          agencyMgmtEnabled: false,
          referralTaxQty: 0,
          bAiTrialCredit: 'none',
        }));
      }
      hydratedRef.current = true;
      return;
    }

    try {
      const raw = window.localStorage.getItem(getContractBuilderDraftKey(user?.id));
      if (raw) {
        const snap = JSON.parse(raw) as Partial<LocalDraftSnapshot>;
        if (snap && snap.input && typeof snap.input === 'object') {
          setInput({ ...createDefaultQuoteInput(snap.input.customerType || 'b_end'), ...snap.input });
          setSelectedCustomerId(snap.selectedCustomerId || '');
          setContractTitle(snap.contractTitle || '');
          setTitleManual(Boolean(snap.titleManual));
          setContractNo(snap.contractNo || generateContractNo());
          setPartyACompany(snap.partyACompany || '');
          setPartyAContact(snap.partyAContact || '');
          setPartyAPhone(snap.partyAPhone || '');
          setPartyBContact(snap.partyBContact || user?.full_name || '');
          setPartyBPhone(snap.partyBPhone || user?.phone || '15905098508');
          setSignedDate(snap.signedDate || today);
          setStartDate(snap.startDate || today);
          setEndDate(snap.endDate || '');
          setEndDateManual(Boolean(snap.endDateManual));
          setSpecialTerms(snap.specialTerms || '');
          setSpecialTermsManual(Boolean(snap.specialTermsManual));
          setEditingDraftId(snap.editingDraftId || null);
          setEditingDraftNo(snap.editingDraftNo || null);
          setAutoSaveOnExport(snap.autoSaveOnExport !== false);
          setLastAutoSavedAt(snap.savedAtTime || null);
          onDraftPresenceChange?.(true);
          hydratedRef.current = true;
          return;
        }
      }
    } catch {
      // ignore invalid local draft
    }

    setSignedDate(today);
    setStartDate(today);
    setContractNo(generateContractNo());
    setPartyBContact(user?.full_name || '');
    setPartyBPhone(user?.phone || '15905098508');
    hydratedRef.current = true;
  }, [authLoading, user, editingDraft, onDraftPresenceChange]);

  // 响应从台账点击「继续编辑」传入的云端草稿
  useEffect(() => {
    if (!editingDraft || lastLoadedDraftIdRef.current === editingDraft.id) return;
    lastLoadedDraftIdRef.current = editingDraft.id;
    hydratedRef.current = true;

    const today = new Date().toISOString().slice(0, 10);
    setInput(buildQuoteInputFromContract(editingDraft));
    setEditingDraftId(editingDraft.id);
    setEditingDraftNo(editingDraft.contract_no);
    setSelectedCustomerId(editingDraft.customer_id);
    setSelectedOpportunityId(editingDraft.opportunity_id || '');
    setPartyACompany(editingDraft.company_name || '');
    setContractTitle(editingDraft.title);
    setTitleManual(true);
    setContractNo(editingDraft.contract_no || generateContractNo());
    setSignedDate((editingDraft.signed_date || today).slice(0, 10));
    setStartDate((editingDraft.start_date || editingDraft.signed_date || today).slice(0, 10));
    setEndDate((editingDraft.end_date || '').slice(0, 10));
    setEndDateManual(Boolean(editingDraft.end_date));
    setPartyBContact((prev) => prev || user?.full_name || editingDraft.owner_name || '');
    setPartyBPhone((prev) => prev || user?.phone || '15905098508');
    const savedSpecialTerms = (editingDraft.special_terms || '').trim();
    setSpecialTerms(savedSpecialTerms);
    setSpecialTermsManual(savedSpecialTerms.length > 0);

    // 拉取主联系人信息
    if (editingDraft.customer_id) {
      setLoadingContact(true);
      fetch(`/api/customers/${editingDraft.customer_id}`, { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : null))
        .then((json: { contacts?: Array<CustomerContact & { is_phone_masked?: boolean }> } | null) => {
          const primary = json?.contacts?.find((c) => c.is_primary) ?? json?.contacts?.[0];
          if (primary) {
            setPartyAContact(primary.name || '');
            setPartyAPhone(
              primary.phone && !primary.is_phone_masked && !primary.phone.includes('*') ? primary.phone : '',
            );
          }
        })
        .catch(() => {})
        .finally(() => setLoadingContact(false));
    }
    onToast(`已载入台账草稿：${editingDraft.contract_no}`);
  }, [editingDraft, user, onToast]);

  const update = <K extends keyof QuoteInput>(key: K, value: QuoteInput[K]) => {
    setInput((prev) => ({ ...prev, [key]: value }));
  };

  const setOverridePrice = (lineKey: string, val: string) => {
    setInput((prev) => {
      const next = { ...(prev.priceOverrides ?? {}) };
      if (val.trim() === '') {
        delete next[lineKey];
      } else {
        const num = Number(val);
        if (Number.isFinite(num) && num >= 0) next[lineKey] = num;
      }
      return { ...prev, priceOverrides: next };
    });
  };

  const clearOverrides = () => {
    setInput((prev) => ({ ...prev, priceOverrides: {} }));
    onToast('已恢复全部官方阶梯单价');
  };

  const overrideCount = Object.keys(input.priceOverrides ?? {}).length;
  const result = useMemo(() => calculateQuote(input), [input]);
  const displayAddonMonths = result.addonPeriod?.valid ? result.addonPeriod.billingMonths : 0;

  const basicPreview = useMemo(
    () =>
      isAddon
        ? { unitPrice: getBEndBasicBasePrice(input.bBasicQty).price, tierLabel: getBEndBasicBasePrice(input.bBasicQty).tierLabel, yearLabel: '按月折算' }
        : getBEndBasicUnitPrice(input.bBasicQty, input.bBasicYears),
    [isAddon, input.bBasicQty, input.bBasicYears],
  );
  const aiPreview = useMemo(() => getBEndAiUnitPrice(input.bAiQty), [input.bAiQty]);
  const zccBPreview = useMemo(() => getZccUnitPrice(input.zccQty, 'b_end'), [input.zccQty]);
  const invoiceBPreview = useMemo(() => getAiInvoiceBUnitPrice(input.aiInvoiceBQty), [input.aiInvoiceBQty]);
  const cPlanOfficial = useMemo(
    () => C_END_PLAN_OPTIONS.find((p) => p.value === input.cPlan)?.price ?? 698,
    [input.cPlan],
  );
  const cInvoicePreview = useMemo(() => getAiInvoiceCUnitPrice(input.cAiInvoiceTier), [input.cAiInvoiceTier]);
  const miniappOfficial = useMemo(() => getMiniappUnitPrice(input.miniappEdition), [input.miniappEdition]);

  // 自动推算结束日期
  const maxServiceYears = useMemo(() => {
    const yearsList = result.lines
      .filter((l) => l.billing_mode === 'yearly' && typeof l.years === 'number' && l.years > 0)
      .map((l) => l.years as number);
    return yearsList.length > 0 ? Math.max(...yearsList) : 1;
  }, [result.lines]);

  useEffect(() => {
    if (input.orderType === 'addon') return;
    if (!endDateManual && startDate) {
      setEndDate(calcEndDate(startDate, maxServiceYears));
    }
  }, [input.orderType, startDate, maxServiceYears, endDateManual]);

  // 自动同步第八条特别约定
  const autoSpecialTerms = useMemo(() => buildAutoSpecialTerms(result), [result]);
  useEffect(() => {
    if (!specialTermsManual) {
      setSpecialTerms(autoSpecialTerms);
    }
  }, [autoSpecialTerms, specialTermsManual]);

  // 自动同步合同标题模板
  const activeSkuCodes = useMemo(() => result.lines.map((l) => l.sku_code), [result.lines]);
  const autoTitle = useMemo(
    () => buildDefaultContractTitle(partyACompany, activeSkuCodes, { isAddon: input.orderType === 'addon' }),
    [partyACompany, activeSkuCodes, input.orderType],
  );
  useEffect(() => {
    if (!titleManual && partyACompany.trim()) {
      setContractTitle(autoTitle);
    }
  }, [titleManual, partyACompany, autoTitle]);

  // 实时构建快照 & 防抖自动暂存到本地 localStorage
  useEffect(() => {
    if (!hydratedRef.current) return;
    const nowTime = formatNowTime();
    const snapshot: LocalDraftSnapshot = {
      version: 1,
      savedAt: new Date().toISOString(),
      savedAtTime: nowTime,
      input,
      selectedCustomerId,
      contractTitle,
      titleManual,
      contractNo,
      partyACompany,
      partyAContact,
      partyAPhone,
      partyBContact,
      partyBPhone,
      signedDate,
      startDate,
      endDate,
      endDateManual,
      specialTerms,
      specialTermsManual,
      editingDraftId,
      editingDraftNo,
      autoSaveOnExport,
    };
    latestSnapshotRef.current = snapshot;

    const timer = setTimeout(() => {
      try {
        window.localStorage.setItem(getContractBuilderDraftKey(userIdRef.current), JSON.stringify(snapshot));
        setLastAutoSavedAt(nowTime);
        onDraftPresenceChange?.(true);
      } catch {
        // ignore quota errors
      }
    }, 400);

    return () => clearTimeout(timer);
  }, [
    input,
    selectedCustomerId,
    contractTitle,
    titleManual,
    contractNo,
    partyACompany,
    partyAContact,
    partyAPhone,
    partyBContact,
    partyBPhone,
    signedDate,
    startDate,
    endDate,
    endDateManual,
    specialTerms,
    specialTermsManual,
    editingDraftId,
    editingDraftNo,
    autoSaveOnExport,
    onDraftPresenceChange,
  ]);

  // 页面切到后台或卸载时同步刷盘，杜绝丢失最后一次修改
  useEffect(() => {
    const flushNow = () => {
      if (!hydratedRef.current || !latestSnapshotRef.current) return;
      try {
        window.localStorage.setItem(
          getContractBuilderDraftKey(userIdRef.current),
          JSON.stringify(latestSnapshotRef.current),
        );
      } catch {
        // ignore
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushNow();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      flushNow();
    };
  }, []);

  const clearLocalDraft = () => {
    latestSnapshotRef.current = null;
    try {
      window.localStorage.removeItem(getContractBuilderDraftKey(user?.id));
    } catch {
      // ignore
    }
    setLastAutoSavedAt(null);
    onDraftPresenceChange?.(false);
  };

  const resetBuilderToBlank = () => {
    const today = new Date().toISOString().slice(0, 10);
    lastLoadedDraftIdRef.current = null;
    setInput(createDefaultQuoteInput(input.customerType));
    setEditingDraftId(null);
    setEditingDraftNo(null);
    setSelectedCustomerId('');
    setSelectedOpportunityId('');
    setAddonSubOptions([]);
    setSelectedAddonSubId('');
    setPartyACompany('');
    setPartyAContact('');
    setPartyAPhone('');
    setContractTitle('');
    setTitleManual(false);
    setContractNo(generateContractNo());
    setSignedDate(today);
    setStartDate(today);
    setEndDate('');
    setEndDateManual(false);
    setSpecialTerms('');
    setSpecialTermsManual(false);
    onClearEditingDraft?.();
    clearLocalDraft();
  };

  const applyAddonSubSelection = (opt: AddonSubOption, allOpts: AddonSubOption[], overrideStart?: string) => {
    setSelectedAddonSubId(opt.subscription.id);
    const today = new Date().toISOString().slice(0, 10);
    const effectiveStart = overrideStart || input.addonStartDate || startDate || today;
    setStartDate(effectiveStart);
    if (opt.endDate) {
      setEndDate(opt.endDate);
      setEndDateManual(true);
    }

    const subMap: Record<string, AddonTargetRef> = {};
    for (const item of allOpts) {
      if (!item.lineKey) continue;
      if (!subMap[item.lineKey]) {
        subMap[item.lineKey] = {
          subscription_id: item.subscription.id,
          contract_no: item.contractNo,
          existing_qty: item.subscription.quota_total,
          existing_unit_price: item.unitPrice,
          end_date: item.endDate,
        };
      }
    }
    if (opt.lineKey) {
      subMap[opt.lineKey] = {
        subscription_id: opt.subscription.id,
        contract_no: opt.contractNo,
        existing_qty: opt.subscription.quota_total,
        existing_unit_price: opt.unitPrice,
        end_date: opt.endDate,
      };
    }

    const isTargetCEnd = opt.subscription.sku_code.startsWith('c_end_');
    setInput((prev) => {
      const next: QuoteInput = {
        ...prev,
        orderType: 'addon',
        customerType: isTargetCEnd ? 'c_end' : prev.customerType,
        addonStartDate: effectiveStart,
        addonEndDate: opt.endDate || prev.addonEndDate || '',
        addonBaseContractNo: opt.contractNo || '',
        addonTargetSubMap: subMap,
        agencyMgmtEnabled: false,
        referralTaxQty: 0,
        bAiTrialCredit: 'none',
        bBasicEnabled: false,
        bAiMode: 'none',
        miniappEdition: 'none',
        zccEnabled: false,
        aiInvoiceBEnabled: false,
        cPlanEnabled: false,
        cZccEnabled: false,
        cAiInvoiceEnabled: false,
      };
      if (opt.lineKey === 'b_basic') {
        next.bBasicEnabled = true;
        next.bBasicConfig =
          opt.subscription.sku_code === 'basic_tax_bookkeeping_only'
            ? 'bookkeeping_only'
            : opt.subscription.sku_code === 'basic_tax_filing_only'
              ? 'filing_only'
              : 'bookkeeping_filing';
        next.bBasicQty = Math.min(Math.max(prev.bBasicQty || 10, 1), 10);
      } else if (opt.lineKey === 'b_ai_formal') {
        next.bAiMode = 'formal';
        next.bAiQty = Math.min(Math.max(prev.bAiQty || 10, 1), 10);
      } else if (opt.lineKey === 'zcc_b') {
        next.zccEnabled = true;
        next.zccQty = Math.min(Math.max(prev.zccQty || 10, 1), 10);
      } else if (opt.lineKey === 'ai_invoice_b') {
        next.aiInvoiceBEnabled = true;
        next.aiInvoiceBQty = Math.min(Math.max(prev.aiInvoiceBQty || 10, 1), 10);
      } else if (opt.lineKey === 'c_plan') {
        next.cPlanEnabled = true;
        next.cPlan =
          opt.subscription.sku_code === 'c_end_ai_miniapp'
            ? 'ai_miniapp'
            : opt.subscription.sku_code === 'c_end_ai'
              ? 'ai'
              : 'basic';
        next.cPlanQty = 1;
      } else if (opt.lineKey === 'zcc_c') {
        next.cZccEnabled = true;
        next.cZccQty = 1;
      } else if (opt.lineKey === 'ai_invoice_c') {
        next.cAiInvoiceEnabled = true;
        next.cAiInvoiceQty = 1;
      }
      return next;
    });
    setSpecialTermsManual(false);
  };

  const handleSwitchOrderType = (nextMode: QuoteOrderType) => {
    if (nextMode === input.orderType) return;
    const today = new Date().toISOString().slice(0, 10);
    if (nextMode === 'addon') {
      const effectiveStart = startDate || today;
      setInput((prev) => ({
        ...prev,
        orderType: 'addon',
        addonStartDate: prev.addonStartDate || effectiveStart,
        addonEndDate: prev.addonEndDate || (addonSubOptions[0]?.endDate ?? ''),
        bAiMode: prev.bAiMode === 'trial_2' || prev.bAiMode === 'trial_5' ? 'none' : prev.bAiMode,
        agencyMgmtEnabled: false,
        referralTaxQty: 0,
        bAiTrialCredit: 'none',
      }));
      setStartDate(effectiveStart);
      if (addonSubOptions.length > 0) {
        const picked =
          addonSubOptions.find((o) => o.subscription.id === selectedAddonSubId) ?? addonSubOptions[0];
        applyAddonSubSelection(picked, addonSubOptions, effectiveStart);
      }
      setSpecialTermsManual(false);
    } else {
      setInput((prev) => ({ ...prev, orderType: 'standard' }));
      setEndDateManual(false);
      setSpecialTermsManual(false);
    }
  };

  // 选择 CRM 客户后自动带入公司名、主联系人、生效订阅及原合同单价
  const handleSelectCrmCustomer = async (
    custId: string,
    presetOppId?: string | null,
    options?: { forceAddonMode?: boolean; targetSubId?: string | null },
  ) => {
    setSelectedCustomerId(custId);
    if (presetOppId !== undefined) {
      setSelectedOpportunityId(presetOppId || '');
    } else {
      const matched = openOpportunities.filter((o) => o.customer_id === custId);
      setSelectedOpportunityId(matched.length === 1 ? matched[0].id : '');
    }
    const found = customers.find((c) => c.id === custId);
    if (!found) return;
    setPartyACompany(found.company_name);
    setLoadingContact(true);
    try {
      const res = await fetch(`/api/customers/${custId}`, { cache: 'no-store' });
      if (!res.ok) {
        onToast(`已关联客户：${found.company_name}`);
        return;
      }
      const json = (await res.json()) as {
        contacts?: Array<CustomerContact & { is_phone_masked?: boolean }>;
        subscriptions?: Subscription[];
        contracts?: Contract[];
      };
      const primary = json.contacts?.find((c) => c.is_primary) ?? json.contacts?.[0];
      if (primary) {
        setPartyAContact(primary.name || '');
        if (primary.phone && !primary.is_phone_masked && !primary.phone.includes('*')) {
          setPartyAPhone(primary.phone);
        } else {
          setPartyAPhone('');
        }
      } else {
        setPartyAContact('');
        setPartyAPhone('');
      }

      const subOpts = resolveAddonSubOptions(json.subscriptions, json.contracts);
      setAddonSubOptions(subOpts);

      const useAddon = options?.forceAddonMode || input.orderType === 'addon';
      if (useAddon && subOpts.length > 0) {
        const picked =
          (options?.targetSubId ? subOpts.find((o) => o.subscription.id === options.targetSubId) : undefined) ??
          subOpts[0];
        applyAddonSubSelection(picked, subOpts);
        onToast(`已带入 ${found.company_name} 的存量订阅「${picked.subscription.product_name}」，按月折算已就绪`);
      } else if (useAddon) {
        setSelectedAddonSubId('');
        setInput((prev) => ({
          ...prev,
          orderType: 'addon',
          addonTargetSubMap: {},
          addonBaseContractNo: '',
        }));
        onToast(`已关联 ${found.company_name}（该客户暂无生效订阅，请手动指定原存量到期日）`);
      } else {
        onToast(
          primary
            ? primary.phone && !primary.is_phone_masked && !primary.phone.includes('*')
              ? `已带入 ${found.company_name} 及联系人资料`
              : `已带入 ${found.company_name}（联系电话已脱敏，请按需补充）`
            : `已关联客户：${found.company_name}`,
        );
      }
    } catch {
      onToast(`已关联客户：${found.company_name}`);
    } finally {
      setLoadingContact(false);
    }
  };

  // 响应从商机漏斗或客户详情页跳入的 customer_id / opportunity_id / mode / sub_id 参数
  useEffect(() => {
    if (!initialCustomerId || editingDraft || customers.length === 0) return;
    const key = `${initialCustomerId}|${initialOpportunityId || ''}|${initialMode || ''}|${initialSubscriptionId || ''}`;
    if (lastInitKeyRef.current === key) return;
    const exists = customers.some((c) => c.id === initialCustomerId);
    if (!exists) return;
    lastInitKeyRef.current = key;
    void handleSelectCrmCustomer(initialCustomerId, initialOpportunityId || '', {
      forceAddonMode: initialMode === 'addon',
      targetSubId: initialSubscriptionId || null,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialCustomerId, initialOpportunityId, initialMode, initialSubscriptionId, editingDraft, customers]);

  const customerOpenOpportunities = useMemo(
    () => (selectedCustomerId ? openOpportunities.filter((o) => o.customer_id === selectedCustomerId) : []),
    [openOpportunities, selectedCustomerId],
  );

  const persistContractToServer = async (
    targetStatus: 'draft' | 'active',
    silent = false,
  ): Promise<Contract | null> => {
    if (result.contractItems.length === 0) {
      if (!silent) onToast('请先选择至少 1 项产品');
      return null;
    }
    if (input.orderType === 'addon' && !result.addonPeriod?.valid) {
      if (!silent) onToast(result.addonPeriod?.summaryText || '请先填写有效的增购生效日与原存量到期日');
      return null;
    }
    if (!selectedCustomerId) {
      if (!silent) {
        onToast(
          targetStatus === 'draft'
            ? '请先关联 CRM 客户后再存入台账草稿（当前内容已自动暂存在本地）'
            : '请先关联 CRM 客户后再保存为正式合同（仅发文件可直接导出合同）',
        );
        customerSelectBoxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return null;
    }

    const finalTitle = (contractTitle.trim() || autoTitle).slice(0, 120);
    const payload = {
      customer_id: selectedCustomerId,
      opportunity_id: selectedOpportunityId || null,
      title: finalTitle,
      signed_date: signedDate || undefined,
      start_date: startDate || undefined,
      end_date: endDate || undefined,
      total_amount: result.finalTotal,
      special_terms: specialTerms.trim() || null,
      status: targetStatus,
      items: result.lines.map((line) => ({
        sku_code: line.sku_code,
        qty: Math.max(Math.round(line.qty), 1),
        years: line.billing_mode === 'one_time' || line.billing_months ? null : (line.years ?? 1),
        billing_months: line.billing_months ?? null,
        is_addon: Boolean(line.is_addon),
        addon_target_subscription_id: line.addon_target_subscription_id ?? null,
        unit_price: line.unit_price,
        category: line.category,
        config_label:
          result.contractItems.find((ci) => ci.sku_code === line.sku_code)?.config_label || line.tierLabel,
        unit: line.unit,
        billing_mode: line.billing_mode,
      })),
    };

    const isUpdating = Boolean(editingDraftId);
    const url = isUpdating ? `/api/contracts/${editingDraftId}` : '/api/contracts';
    const method = isUpdating ? 'PATCH' : 'POST';

    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = (await res.json().catch(() => ({}))) as { contract?: Contract; message?: string };
    if (!res.ok || !json.contract) {
      if (!silent) onToast(json.message || (targetStatus === 'draft' ? '保存台账草稿失败' : '保存正式合同失败'));
      return null;
    }
    return json.contract;
  };

  const handleSaveToServer = async (targetStatus: 'draft' | 'active') => {
    setSavingAction(targetStatus);
    try {
      const saved = await persistContractToServer(targetStatus, false);
      if (!saved) return;
      if (targetStatus === 'draft') {
        setEditingDraftId(saved.id);
        setEditingDraftNo(saved.contract_no);
        onDraftSaved?.();
        onToast(`已存入合同台账草稿：${saved.contract_no}（可随时在台账继续编辑或转生效）`);
      } else {
        resetBuilderToBlank();
        onToast('合同已创建并生效（客户已推进至报价谈判并保护免回收，登记回款后自动赢单成交）');
        onContractCreated();
      }
    } finally {
      setSavingAction(null);
    }
  };

  const handleCopyQuote = async () => {
    const text = formatQuoteText(result);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      onToast('已复制客户报价单文本，可直接粘贴发送至微信');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      onToast('复制失败，请检查浏览器剪贴板权限');
    }
  };

  const handleExportContract = async () => {
    if (result.contractItems.length === 0) {
      onToast('请先在左侧选择至少 1 项产品');
      return;
    }
    if (input.orderType === 'addon' && !result.addonPeriod?.valid) {
      onToast(result.addonPeriod?.summaryText || '请先填写有效的增购生效日与原存量到期日');
      return;
    }
    if (!partyACompany.trim()) {
      onToast('请先填写甲方公司全称后再导出合同');
      partyAInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => partyAInputRef.current?.focus(), 250);
      return;
    }
    setExportingDocx(true);
    try {
      const filename = await downloadContractDoc({
        format: 'docx',
        title: (contractTitle.trim() || autoTitle).slice(0, 120),
        contract_no: contractNo.trim() || undefined,
        signed_date: signedDate || undefined,
        start_date: startDate || undefined,
        end_date: endDate || undefined,
        party_a: {
          company_name: partyACompany.trim(),
          contact_name: partyAContact.trim() || undefined,
          contact_phone: partyAPhone.trim() || undefined,
        },
        party_b: {
          company_name: DEFAULT_PARTY_B_NAME,
          contact_name: partyBContact.trim() || undefined,
          contact_phone: partyBPhone.trim() || undefined,
        },
        items: result.lines.map((line) => ({
          sku_code: line.sku_code,
          category: line.category,
          name: line.name,
          config_label:
            result.contractItems.find((ci) => ci.sku_code === line.sku_code)?.config_label || line.tierLabel,
          unit: line.unit,
          billing_mode: line.billing_mode,
          qty: line.qty,
          years: line.billing_mode === 'one_time' || line.billing_months ? null : line.years,
          billing_months: line.billing_months ?? null,
          is_addon: Boolean(line.is_addon),
          unit_price: line.unit_price,
          amount: line.amount,
        })),
        total_amount: result.finalTotal,
        special_terms: specialTerms.trim() || undefined,
      });

      if (autoSaveOnExport && canCreateContract && selectedCustomerId) {
        const savedDraft = await persistContractToServer('draft', true);
        if (savedDraft) {
          setEditingDraftId(savedDraft.id);
          setEditingDraftNo(savedDraft.contract_no);
          onDraftSaved?.();
          onToast(`已导出：${filename}（已自动存为台账草稿 ${savedDraft.contract_no}）`);
          return;
        }
      }
      onToast(`已导出：${filename}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '导出合同失败');
    } finally {
      setExportingDocx(false);
    }
  };

  const handleReset = () => {
    resetBuilderToBlank();
    onToast('已清空并重置草稿');
  };

  const renderCustomPriceInput = (lineKey: string, officialPrice: number) => {
    if (!input.enableCustomPrice) return null;
    const current = input.priceOverrides?.[lineKey];
    return (
      <label className="space-y-1 block">
        <span className="text-amber-700 font-medium">特批单价（官方 ¥{officialPrice}）</span>
        <input
          type="number"
          min={0}
          step="0.01"
          placeholder={String(officialPrice)}
          value={current ?? ''}
          onChange={(e) => setOverridePrice(lineKey, e.target.value)}
          className="w-full h-8 px-2.5 rounded border border-amber-300 bg-amber-50/40 font-mono text-slate-900 focus:outline-none focus:border-amber-500"
        />
      </label>
    );
  };

  const renderAddonPriceHint = (lineKey: string, addQty: number, unit: string) => {
    if (!isAddon) return null;
    const ref = input.addonTargetSubMap?.[lineKey];
    const hasOrig = Boolean(ref?.existing_unit_price && ref.existing_unit_price > 0);
    const totalAfter = (ref?.existing_qty ?? 0) + Math.max(Math.round(addQty || 0), 0);
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-[#f4f8ff] border border-[#dce8ff] text-[13px] text-[#1e4e8c]">
        <span>
          {hasOrig
            ? `沿用原合同${ref?.contract_no ? ` ${ref.contract_no}` : ''} 单价：¥${ref!.existing_unit_price}/年`
            : '客户尚未购买该产品 · 按官方阶梯年单价折算'}
        </span>
        {ref?.existing_qty !== undefined && ref.existing_qty > 0 && (
          <span className="font-medium">
            存量 {ref.existing_qty} {unit} → 增购后合计 <strong>{totalAfter}</strong> {unit}
          </span>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* 顶部控制条：业务类型（新签/中途增购）+ B/C 端切换 + 允许微调单项单价 + 自动暂存指示 */}
      <div className="bg-white rounded-xl border border-[#e5ebf3] shadow-[0_1px_3px_rgba(18,42,77,0.04)] px-4 py-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="inline-flex rounded-lg border border-[#dce4ef] bg-[#f7f9fc] p-1 text-xs font-medium">
              <button
                type="button"
                onClick={() => handleSwitchOrderType('standard')}
                className={cn(
                  'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md transition-colors',
                  !isAddon
                    ? 'bg-[#122a4d] text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900',
                )}
              >
                <FileCheck2 className="w-3.5 h-3.5" />
                新签 / 续费
              </button>
              <button
                type="button"
                onClick={() => handleSwitchOrderType('addon')}
                className={cn(
                  'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md transition-colors',
                  isAddon
                    ? 'bg-[#2573e8] text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900',
                )}
              >
                <CalendarClock className="w-3.5 h-3.5" />
                中途增购（按月折算）
              </button>
            </div>

            <div className="inline-flex rounded-lg border border-[#dce4ef] bg-[#f7f9fc] p-1 text-xs font-medium">
              <button
                type="button"
                onClick={() => update('customerType', 'b_end')}
                className={cn(
                  'inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md transition-colors',
                  input.customerType === 'b_end'
                    ? 'bg-[#3f8cff] text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900',
                )}
              >
                <Building2 className="w-3.5 h-3.5" />
                B 端客户（代账机构）
              </button>
              <button
                type="button"
                onClick={() => update('customerType', 'c_end')}
                className={cn(
                  'inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md transition-colors',
                  input.customerType === 'c_end'
                    ? 'bg-[#3f8cff] text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900',
                )}
              >
                <User className="w-3.5 h-3.5" />
                C 端客户（自用企业）
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            {lastAutoSavedAt && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200/80 text-emerald-700 text-[13px]">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                已自动暂存草稿 {lastAutoSavedAt}
              </span>
            )}
            <label className="inline-flex items-center gap-2 cursor-pointer select-none px-3 py-1.5 rounded-lg border border-[#dce4ef] bg-[#f8fafc] hover:bg-slate-50">
              <input
                type="checkbox"
                checked={Boolean(input.enableCustomPrice)}
                onChange={(e) => update('enableCustomPrice', e.target.checked)}
                className="rounded border-slate-300 text-amber-600"
              />
              <SlidersHorizontal className="w-3.5 h-3.5 text-amber-600" />
              <span className={input.enableCustomPrice ? 'font-medium text-amber-800' : 'text-slate-600'}>
                允许微调单项单价
              </span>
            </label>
            {input.enableCustomPrice && overrideCount > 0 && (
              <button
                type="button"
                onClick={clearOverrides}
                className="text-amber-700 hover:underline font-medium"
              >
                恢复官方价（{overrideCount}项）
              </button>
            )}
          </div>
        </div>

        {editingDraftId && (
          <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs flex flex-wrap items-center justify-between gap-2">
            <span>
              正在编辑合同台账草稿：<strong className="font-mono">{editingDraftNo || editingDraftId}</strong>（再次保存或导出会自动覆盖更新此草稿，不会重复建单）
            </span>
            <button
              type="button"
              onClick={() => {
                resetBuilderToBlank();
                onToast('已切换为新建空白报价单');
              }}
              className="px-2.5 py-0.5 rounded border border-amber-300 bg-white text-amber-800 hover:bg-amber-100 font-medium"
            >
              新建空白单
            </button>
          </div>
        )}
      </div>

      {/* 主体两栏布局 */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* 左侧配置区 */}
        <div className="xl:col-span-7 space-y-3.5">
          {isAddon && (
            <div className="bg-[#f4f8ff] rounded-xl border border-[#b7d3ff] p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-sm text-[#122a4d]">
                  <CalendarClock className="w-4 h-4 text-[#2573e8]" />
                  中途增购 · 按月折算设置（协议第 2.3 条）
                </div>
                <span className="text-[13px] px-2 py-0.5 rounded bg-white border border-[#cfe0fa] text-[#2573e8] font-medium">
                  年度单价 ÷ 12 × 剩余自然月数（不足一月按一月计）
                </span>
              </div>

              <div className="space-y-1">
                <span className="text-slate-600 font-medium">选择已签约客户（自动带出存量订阅与原合同单价）</span>
                <SearchableCustomerSelect
                  options={customers}
                  value={selectedCustomerId}
                  onChange={(id) => void handleSelectCrmCustomer(id, undefined, { forceAddonMode: true })}
                  placeholder="搜索并选择要中途增购账套的客户..."
                />
              </div>

              {selectedCustomerId && (
                <div className="space-y-1.5">
                  <span className="text-slate-600 font-medium block">
                    客户当前生效的已购产品（点击一键对齐到期日与原单价）
                  </span>
                  {addonSubOptions.length === 0 ? (
                    <div className="px-3 py-2 rounded-lg bg-white border border-dashed border-[#b7d3ff] text-slate-500">
                      该客户暂无生效订阅记录，请在下方手动填写「原存量到期日」。
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {addonSubOptions.map((opt) => {
                        const active = selectedAddonSubId === opt.subscription.id;
                        return (
                          <button
                            key={opt.subscription.id}
                            type="button"
                            onClick={() => applyAddonSubSelection(opt, addonSubOptions)}
                            className={cn(
                              'p-2.5 rounded-lg border text-left transition-colors',
                              active
                                ? 'bg-white border-[#2573e8] ring-1 ring-[#2573e8]/25 shadow-sm'
                                : 'bg-white/80 border-[#dce8ff] hover:border-[#8bb9ff]',
                            )}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900 truncate">{opt.subscription.product_name}</span>
                              <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[12px] shrink-0">
                                {SUB_STATUS_LABELS[opt.subscription.status]}
                              </span>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[13px] text-slate-500">
                              <span>
                                存量 <strong className="text-slate-700">{opt.subscription.quota_total}</strong> {opt.subscription.quota_unit}
                                {opt.unitPrice ? ` · 原价 ¥${opt.unitPrice}/年` : ''}
                              </span>
                              <span className="font-mono text-slate-600">至 {opt.endDate || '-'}</span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <label className="space-y-1 block">
                  <span className="text-slate-600 font-medium">增购生效日 *</span>
                  <input
                    type="date"
                    value={input.addonStartDate || startDate}
                    onChange={(e) => {
                      const val = e.target.value;
                      setStartDate(val);
                      update('addonStartDate', val);
                    }}
                    className="w-full h-9 px-3 rounded-lg border border-[#b7d3ff] bg-white font-mono focus:outline-none focus:border-[#2573e8]"
                  />
                </label>
                <label className="space-y-1 block">
                  <span className="text-slate-600 font-medium">原存量到期日 *</span>
                  <input
                    type="date"
                    value={input.addonEndDate || endDate}
                    onChange={(e) => {
                      const val = e.target.value;
                      setEndDate(val);
                      setEndDateManual(true);
                      update('addonEndDate', val);
                    }}
                    className="w-full h-9 px-3 rounded-lg border border-[#b7d3ff] bg-white font-mono focus:outline-none focus:border-[#2573e8]"
                  />
                </label>
              </div>

              {result.addonPeriod && (
                <div
                  className={cn(
                    'px-3 py-2 rounded-lg border flex flex-wrap items-center justify-between gap-2 text-[13px]',
                    result.addonPeriod.valid
                      ? 'bg-white border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-700',
                  )}
                >
                  <span className="font-medium">
                    {result.addonPeriod.valid
                      ? `${result.addonPeriod.startDate} ~ ${result.addonPeriod.endDate}（${result.addonPeriod.summaryText}）`
                      : result.addonPeriod.summaryText}
                  </span>
                  {result.addonPeriod.valid && (
                    <span className="px-2 py-0.5 rounded bg-emerald-600 text-white font-semibold shrink-0">
                      按 {result.addonPeriod.billingMonths} 个月折算
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          {input.customerType === 'b_end' ? (
            <>
              {/* 1. 乐智蜂 B 端（基础版） */}
              <div
                className={cn(
                  'bg-white rounded-xl border p-4 space-y-3 transition-colors',
                  input.bBasicEnabled ? 'border-[#bdd8ff] shadow-[0_1px_4px_rgba(63,140,255,0.06)]' : 'border-[#e5ebf3]',
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={input.bBasicEnabled}
                      onChange={(e) => update('bBasicEnabled', e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-[#3f8cff]"
                    />
                    <span className="font-semibold text-sm text-slate-900">1. 乐智蜂 B 端（基础版）</span>
                    <span className="px-2 py-0.5 rounded bg-[#eef5ff] text-[#2573e8] text-[13px] font-medium">
                      含个税申报 5 元/年
                    </span>
                  </label>
                  {input.bBasicEnabled && (
                    <span className="text-xs text-[#2573e8] font-medium">
                      {basicPreview.tierLabel} · {basicPreview.yearLabel} → <strong className="font-mono">¥{basicPreview.unitPrice}/户/年</strong>
                    </span>
                  )}
                </div>

                {input.bBasicEnabled && (
                  <div className="space-y-2 pt-1 text-xs">
                    <div className={cn('grid grid-cols-1 gap-3', input.enableCustomPrice ? 'sm:grid-cols-4' : 'sm:grid-cols-3')}>
                      <div className="space-y-1 sm:col-span-1">
                        <span className="text-slate-500">服务内容</span>
                        <div className="flex flex-wrap gap-1">
                          {(
                            [
                              ['bookkeeping_filing', '做账报税'],
                              ['bookkeeping_only', '仅做账'],
                              ['filing_only', '仅报税'],
                            ] as Array<[BasicConfigMode, string]>
                          ).map(([val, label]) => (
                            <button
                              key={val}
                              type="button"
                              onClick={() => update('bBasicConfig', val)}
                              className={cn(
                                'px-2 py-1 rounded border text-[13px]',
                                input.bBasicConfig === val
                                  ? 'border-[#3f8cff] bg-[#eef5ff] text-[#2573e8] font-medium'
                                  : 'border-[#dce4ef] bg-white text-slate-600',
                              )}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <label className="space-y-1 block">
                        <span className="text-slate-500">{isAddon ? '本次新增户数（户）' : '账套户数（户）'}</span>
                        <input
                          type="number"
                          min={1}
                          value={input.bBasicQty}
                          onChange={(e) => update('bBasicQty', Math.max(Number(e.target.value) || 1, 1))}
                          className="w-full h-8 px-2.5 rounded border border-[#dce4ef] font-mono focus:outline-none focus:border-[#3f8cff]"
                        />
                      </label>
                      {isAddon ? (
                        <div className="space-y-1">
                          <span className="text-slate-500">折算服务期</span>
                          <div className="h-8 px-2.5 rounded border border-[#b7d3ff] bg-[#eef5ff] text-[#2573e8] font-medium flex items-center">
                            {displayAddonMonths > 0 ? `按月折算：${displayAddonMonths} 个月` : '请先选日期'}
                          </div>
                        </div>
                      ) : (
                        <label className="space-y-1 block">
                          <span className="text-slate-500">签约年限（年）</span>
                          <select
                            value={input.bBasicYears}
                            onChange={(e) => update('bBasicYears', Number(e.target.value))}
                            className="w-full h-8 px-2.5 rounded border border-[#dce4ef] bg-white focus:outline-none focus:border-[#3f8cff]"
                          >
                            <option value={1}>1 年（原价）</option>
                            <option value={2}>2 年（9 折）</option>
                            <option value={3}>3 年（7.5 折）</option>
                            <option value={4}>4 年（7.5 折）</option>
                            <option value={5}>5 年（7.5 折）</option>
                          </select>
                        </label>
                      )}
                      {renderCustomPriceInput(
                        'b_basic',
                        isAddon && input.addonTargetSubMap?.b_basic?.existing_unit_price
                          ? input.addonTargetSubMap.b_basic.existing_unit_price
                          : basicPreview.unitPrice,
                      )}
                    </div>
                    {renderAddonPriceHint('b_basic', input.bBasicQty, '户')}
                  </div>
                )}
              </div>

              {/* 2. 乐智蜂 B 端（AI 版 / 尝鲜版） */}
              <div
                className={cn(
                  'bg-white rounded-xl border p-4 space-y-3 transition-colors',
                  input.bAiMode !== 'none' ? 'border-[#bdd8ff] shadow-[0_1px_4px_rgba(63,140,255,0.06)]' : 'border-[#e5ebf3]',
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-[#3f8cff]" />
                    <span className="font-semibold text-sm text-slate-900">2. 乐智蜂 B 端（AI 版，额外收费）</span>
                  </div>
                  {input.bAiMode === 'formal' && (
                    <span className="text-xs text-[#2573e8] font-medium">
                      {aiPreview.tierLabel} → <strong className="font-mono">¥{aiPreview.unitPrice}/户/年</strong>
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap gap-2 text-xs">
                  {(
                    (isAddon
                      ? [
                          ['none', '暂不开通'],
                          ['formal', '正式 AI 版（按月折算）'],
                        ]
                      : [
                          ['none', '暂不开通'],
                          ['formal', '正式 AI 版（阶梯价）'],
                          ['trial_2', 'AI 尝鲜版（298元/2户·年）'],
                          ['trial_5', 'AI 尝鲜版（680元/5户·年）'],
                        ]) as Array<[AiEditionMode, string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => update('bAiMode', val)}
                      className={cn(
                        'px-3 py-1.5 rounded-md border transition-colors',
                        input.bAiMode === val
                          ? 'border-[#3f8cff] bg-[#eef5ff] text-[#2573e8] font-medium'
                          : 'border-[#dce4ef] bg-white text-slate-600 hover:border-[#b7d3ff]',
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {input.bAiMode === 'formal' && (
                  <div className="space-y-2 text-xs">
                    <div className={cn('grid grid-cols-1 gap-3', input.enableCustomPrice ? 'sm:grid-cols-3' : 'sm:grid-cols-2')}>
                      <label className="space-y-1 block">
                        <span className="text-slate-500">{isAddon ? '本次新增户数（户）' : '开通户数（户）'}</span>
                        <input
                          type="number"
                          min={1}
                          value={input.bAiQty}
                          onChange={(e) => update('bAiQty', Math.max(Number(e.target.value) || 1, 1))}
                          className="w-full h-8 px-2.5 rounded border border-[#dce4ef] font-mono focus:outline-none focus:border-[#3f8cff]"
                        />
                      </label>
                      {isAddon ? (
                        <div className="space-y-1">
                          <span className="text-slate-500">折算服务期</span>
                          <div className="h-8 px-2.5 rounded border border-[#b7d3ff] bg-[#eef5ff] text-[#2573e8] font-medium flex items-center">
                            {displayAddonMonths > 0 ? `按月折算：${displayAddonMonths} 个月` : '请先选日期'}
                          </div>
                        </div>
                      ) : (
                        <label className="space-y-1 block">
                          <span className="text-slate-500">服务年限（年）</span>
                          <input
                            type="number"
                            min={1}
                            max={10}
                            value={input.bAiYears}
                            onChange={(e) => update('bAiYears', Math.max(Number(e.target.value) || 1, 1))}
                            className="w-full h-8 px-2.5 rounded border border-[#dce4ef] font-mono focus:outline-none focus:border-[#3f8cff]"
                          />
                        </label>
                      )}
                      {renderCustomPriceInput(
                        'b_ai_formal',
                        isAddon && input.addonTargetSubMap?.b_ai_formal?.existing_unit_price
                          ? input.addonTargetSubMap.b_ai_formal.existing_unit_price
                          : aiPreview.unitPrice,
                      )}
                    </div>
                    {renderAddonPriceHint('b_ai_formal', input.bAiQty, '户')}
                  </div>
                )}

                {!isAddon && (input.bAiMode === 'trial_2' || input.bAiMode === 'trial_5') && input.enableCustomPrice && (
                  <div className="max-w-xs text-xs">
                    {renderCustomPriceInput('b_ai_trial', input.bAiMode === 'trial_5' ? 680 : 298)}
                  </div>
                )}

                {!isAddon && (input.bBasicEnabled || input.bAiMode === 'formal') && (
                  <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-slate-500">注2 · 若客户已购 AI 尝鲜版，可抵扣差额：</span>
                    <div className="flex items-center gap-1.5">
                      {(
                        [
                          ['none', '无抵扣'],
                          ['trial_2', '-¥298（2户）'],
                          ['trial_5', '-¥680（5户）'],
                        ] as Array<[AiTrialCredit, string]>
                      ).map(([val, label]) => (
                        <button
                          key={val}
                          type="button"
                          onClick={() => update('bAiTrialCredit', val)}
                          className={cn(
                            'px-2 py-0.5 rounded border text-[13px]',
                            input.bAiTrialCredit === val
                              ? 'border-emerald-500 bg-emerald-50 text-emerald-700 font-medium'
                              : 'border-[#dce4ef] text-slate-600',
                          )}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* 4. 智蜂小程序 */}
              <div
                className={cn(
                  'bg-white rounded-xl border p-4 space-y-3 transition-colors',
                  input.miniappEdition !== 'none' ? 'border-[#bdd8ff]' : 'border-[#e5ebf3]',
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-sm text-slate-900">4. 智蜂小程序（自动报税做账）</span>
                  <span className="text-[13px] text-slate-400">
                    {isAddon ? '一次性收费，不按月折算' : '一次性系统费；开通户数另按基础+AI 支付'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {(
                    [
                      ['none', '暂不开通'],
                      ['standard', '标准版（一次性 ¥5,000）'],
                      ['private', '独立部署版（一次性 ¥30,000）'],
                    ] as Array<[MiniappEdition, string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => update('miniappEdition', val)}
                      className={cn(
                        'px-3 py-1.5 rounded-md border transition-colors',
                        input.miniappEdition === val
                          ? 'border-[#3f8cff] bg-[#eef5ff] text-[#2573e8] font-medium'
                          : 'border-[#dce4ef] bg-white text-slate-600 hover:border-[#b7d3ff]',
                      )}
                    >
                      {label}
                    </button>
                  ))}
                  {input.miniappEdition !== 'none' && (
                    <label className="inline-flex items-center gap-1.5 ml-2">
                      <span className="text-slate-500">数量</span>
                      <input
                        type="number"
                        min={1}
                        value={input.miniappQty}
                        onChange={(e) => update('miniappQty', Math.max(Number(e.target.value) || 1, 1))}
                        className="w-16 h-8 px-2 rounded border border-[#dce4ef] font-mono"
                      />
                      <span className="text-slate-500">套</span>
                    </label>
                  )}
                </div>
                {input.miniappEdition !== 'none' && input.enableCustomPrice && (
                  <div className="max-w-xs text-xs">{renderCustomPriceInput('miniapp', miniappOfficial)}</div>
                )}
              </div>

              {/* 5. 账查查 & 6. AI 开票 */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <div className={cn('bg-white rounded-xl border p-4 space-y-2.5 text-xs', input.zccEnabled ? 'border-[#bdd8ff]' : 'border-[#e5ebf3]')}>
                  <div className="flex items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={input.zccEnabled}
                        onChange={(e) => update('zccEnabled', e.target.checked)}
                        className="w-4 h-4 rounded border-slate-300 text-[#3f8cff]"
                      />
                      <span className="font-semibold text-sm text-slate-900">5. 账查查（账税合规）</span>
                    </label>
                    {input.zccEnabled && (
                      <span className="font-mono text-[#2573e8] font-medium">¥{zccBPreview.unitPrice}/户/年</span>
                    )}
                  </div>
                  {input.zccEnabled && (
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-1 block">
                          <span className="text-slate-500">{isAddon ? '新增户数' : `户数（${zccBPreview.tierLabel}）`}</span>
                          <input
                            type="number"
                            min={1}
                            value={input.zccQty}
                            onChange={(e) => update('zccQty', Math.max(Number(e.target.value) || 1, 1))}
                            className="w-full h-8 px-2 rounded border border-[#dce4ef] font-mono"
                          />
                        </label>
                        {isAddon ? (
                          <div className="space-y-1">
                            <span className="text-slate-500">折算月数</span>
                            <div className="h-8 px-2 rounded border border-[#b7d3ff] bg-[#eef5ff] text-[#2573e8] font-medium flex items-center">
                              {displayAddonMonths > 0 ? `${displayAddonMonths} 个月` : '待选日期'}
                            </div>
                          </div>
                        ) : (
                          <label className="space-y-1 block">
                            <span className="text-slate-500">年限（年）</span>
                            <input
                              type="number"
                              min={1}
                              max={10}
                              value={input.zccYears}
                              onChange={(e) => update('zccYears', Math.max(Number(e.target.value) || 1, 1))}
                              className="w-full h-8 px-2 rounded border border-[#dce4ef] font-mono"
                            />
                          </label>
                        )}
                      </div>
                      {renderAddonPriceHint('zcc_b', input.zccQty, '户')}
                      {renderCustomPriceInput(
                        'zcc_b',
                        isAddon && input.addonTargetSubMap?.zcc_b?.existing_unit_price
                          ? input.addonTargetSubMap.zcc_b.existing_unit_price
                          : zccBPreview.unitPrice,
                      )}
                    </div>
                  )}
                </div>

                <div className={cn('bg-white rounded-xl border p-4 space-y-2.5 text-xs', input.aiInvoiceBEnabled ? 'border-[#bdd8ff]' : 'border-[#e5ebf3]')}>
                  <div className="flex items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={input.aiInvoiceBEnabled}
                        onChange={(e) => update('aiInvoiceBEnabled', e.target.checked)}
                        className="w-4 h-4 rounded border-slate-300 text-[#3f8cff]"
                      />
                      <span className="font-semibold text-sm text-slate-900">6. AI 开票（B 端）</span>
                    </label>
                    {input.aiInvoiceBEnabled && (
                      <span className="font-mono text-[#2573e8] font-medium">¥{invoiceBPreview.unitPrice}/户/年</span>
                    )}
                  </div>
                  {input.aiInvoiceBEnabled && (
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-1 block">
                          <span className="text-slate-500">{isAddon ? '新增账套数' : `账套数（${invoiceBPreview.tierLabel}）`}</span>
                          <input
                            type="number"
                            min={1}
                            value={input.aiInvoiceBQty}
                            onChange={(e) => update('aiInvoiceBQty', Math.max(Number(e.target.value) || 1, 1))}
                            className="w-full h-8 px-2 rounded border border-[#dce4ef] font-mono"
                          />
                        </label>
                        {isAddon ? (
                          <div className="space-y-1">
                            <span className="text-slate-500">折算月数</span>
                            <div className="h-8 px-2 rounded border border-[#b7d3ff] bg-[#eef5ff] text-[#2573e8] font-medium flex items-center">
                              {displayAddonMonths > 0 ? `${displayAddonMonths} 个月` : '待选日期'}
                            </div>
                          </div>
                        ) : (
                          <label className="space-y-1 block">
                            <span className="text-slate-500">年限（年）</span>
                            <input
                              type="number"
                              min={1}
                              max={10}
                              value={input.aiInvoiceBYears}
                              onChange={(e) => update('aiInvoiceBYears', Math.max(Number(e.target.value) || 1, 1))}
                              className="w-full h-8 px-2 rounded border border-[#dce4ef] font-mono"
                            />
                          </label>
                        )}
                      </div>
                      {renderAddonPriceHint('ai_invoice_b', input.aiInvoiceBQty, '户')}
                      {renderCustomPriceInput(
                        'ai_invoice_b',
                        isAddon && input.addonTargetSubMap?.ai_invoice_b?.existing_unit_price
                          ? input.addonTargetSubMap.ai_invoice_b.existing_unit_price
                          : invoiceBPreview.unitPrice,
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* 7. 代账机构管理系统 + 个税端引流赠账套（仅新签/续费展示） */}
              {!isAddon && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <div className={cn('bg-white rounded-xl border p-4 space-y-2.5 text-xs', input.agencyMgmtEnabled ? 'border-[#bdd8ff]' : 'border-[#e5ebf3]')}>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={input.agencyMgmtEnabled}
                      onChange={(e) => update('agencyMgmtEnabled', e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-[#3f8cff]"
                    />
                    <span className="font-semibold text-sm text-slate-900">7. 代账机构管理系统</span>
                  </label>
                  <div className="text-[13px] text-slate-500">一次性 ¥38,000 · 年维护费 ¥3,000（第一年免维护）</div>
                  {input.agencyMgmtEnabled && (
                    <div className="space-y-2">
                      <label className="inline-flex items-center gap-2">
                        <span className="text-slate-500">测算年限</span>
                        <input
                          type="number"
                          min={1}
                          max={10}
                          value={input.agencyMgmtYears}
                          onChange={(e) => update('agencyMgmtYears', Math.max(Number(e.target.value) || 1, 1))}
                          className="w-16 h-8 px-2 rounded border border-[#dce4ef] font-mono"
                        />
                        <span className="text-slate-500">年（免首年维护费）</span>
                      </label>
                      {renderCustomPriceInput('agency_mgmt_sys', 38000)}
                      {input.agencyMgmtYears > 1 && renderCustomPriceInput('agency_mgmt_maint', 3000)}
                    </div>
                  )}
                </div>

                <div className="bg-white rounded-xl border border-[#e5ebf3] p-4 space-y-2.5 text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-sm text-slate-900">
                    <Gift className="w-4 h-4 text-emerald-600" />
                    个税端引流赠账套政策
                  </div>
                  <div className="text-[13px] text-slate-500">推荐满 10 户（300元/年/户）送 100 户基础版，超出每户再送 10 户</div>
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex items-center gap-1.5">
                      <span className="text-slate-500">推荐户数</span>
                      <input
                        type="number"
                        min={0}
                        value={input.referralTaxQty}
                        onChange={(e) => update('referralTaxQty', Math.max(Math.floor(Number(e.target.value) || 0), 0))}
                        className="w-20 h-8 px-2 rounded border border-[#dce4ef] font-mono"
                      />
                    </label>
                    {result.referralGiftAccounts > 0 && (
                      <label className="inline-flex items-center gap-1.5 cursor-pointer text-emerald-700 font-medium">
                        <input
                          type="checkbox"
                          checked={input.applyReferralGift}
                          onChange={(e) => update('applyReferralGift', e.target.checked)}
                          className="rounded border-slate-300 text-emerald-600"
                        />
                        抵扣首年 {result.referralGiftAccounts} 户
                      </label>
                    )}
                  </div>
                </div>
              </div>
              )}
            </>
          ) : (
            /* C 端客户视图 */
            <>
              <div className={cn('bg-white rounded-xl border p-4 space-y-3', input.cPlanEnabled ? 'border-[#bdd8ff]' : 'border-[#e5ebf3]')}>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={input.cPlanEnabled}
                    onChange={(e) => update('cPlanEnabled', e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-[#3f8cff]"
                  />
                  <span className="font-semibold text-sm text-slate-900">3. 乐智蜂 C 端套餐</span>
                  <span className="text-[13px] text-slate-400">配置：一个账套，不限用户数</span>
                </label>
                {input.cPlanEnabled && (
                  <div className="space-y-3 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {C_END_PLAN_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => update('cPlan', opt.value as CEndPlan)}
                          className={cn(
                            'p-3 rounded-lg border text-left transition-colors',
                            input.cPlan === opt.value
                              ? 'border-[#3f8cff] bg-[#eef5ff]'
                              : 'border-[#dce4ef] hover:border-[#b7d3ff]',
                          )}
                        >
                          <div className="font-semibold text-slate-900">{opt.label}</div>
                          <div className="font-mono text-[#2573e8] font-bold text-sm mt-0.5">¥{opt.price}/户/年</div>
                          <div className="text-[13px] text-slate-500 mt-0.5">{opt.desc}</div>
                        </button>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-end gap-3">
                      <label className="inline-flex items-center gap-1.5">
                        <span className="text-slate-500">{isAddon ? '新增户数' : '购买户数'}</span>
                        <input
                          type="number"
                          min={1}
                          value={input.cPlanQty}
                          onChange={(e) => update('cPlanQty', Math.max(Number(e.target.value) || 1, 1))}
                          className="w-20 h-8 px-2 rounded border border-[#dce4ef] font-mono"
                        />
                      </label>
                      {isAddon ? (
                        <div className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded border border-[#b7d3ff] bg-[#eef5ff] text-[#2573e8] font-medium">
                          {displayAddonMonths > 0 ? `按月折算：${displayAddonMonths} 个月` : '请先选日期'}
                        </div>
                      ) : (
                        <label className="inline-flex items-center gap-1.5">
                          <span className="text-slate-500">年限（年）</span>
                          <input
                            type="number"
                            min={1}
                            max={10}
                            value={input.cPlanYears}
                            onChange={(e) => update('cPlanYears', Math.max(Number(e.target.value) || 1, 1))}
                            className="w-20 h-8 px-2 rounded border border-[#dce4ef] font-mono"
                          />
                        </label>
                      )}
                      {input.enableCustomPrice && (
                        <div className="w-40">
                          {renderCustomPriceInput(
                            'c_plan',
                            isAddon && input.addonTargetSubMap?.c_plan?.existing_unit_price
                              ? input.addonTargetSubMap.c_plan.existing_unit_price
                              : cPlanOfficial,
                          )}
                        </div>
                      )}
                    </div>
                    {renderAddonPriceHint('c_plan', input.cPlanQty, '户')}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <div className={cn('bg-white rounded-xl border p-4 space-y-2.5 text-xs', input.cZccEnabled ? 'border-[#bdd8ff]' : 'border-[#e5ebf3]')}>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={input.cZccEnabled}
                      onChange={(e) => update('cZccEnabled', e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-[#3f8cff]"
                    />
                    <span className="font-semibold text-sm text-slate-900">5. 账查查（C 端统一价）</span>
                  </label>
                  <div className="text-[13px] text-slate-500">1-9 户统一零售价：¥1,980 / 户 / 年（含税）</div>
                  {input.cZccEnabled && (
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-1 block">
                          <span className="text-slate-500">{isAddon ? '新增户数' : '户数'}</span>
                          <input
                            type="number"
                            min={1}
                            value={input.cZccQty}
                            onChange={(e) => update('cZccQty', Math.max(Number(e.target.value) || 1, 1))}
                            className="w-full h-8 px-2 rounded border border-[#dce4ef] font-mono"
                          />
                        </label>
                        {isAddon ? (
                          <div className="space-y-1">
                            <span className="text-slate-500">折算月数</span>
                            <div className="h-8 px-2 rounded border border-[#b7d3ff] bg-[#eef5ff] text-[#2573e8] font-medium flex items-center">
                              {displayAddonMonths > 0 ? `${displayAddonMonths} 个月` : '待选日期'}
                            </div>
                          </div>
                        ) : (
                          <label className="space-y-1 block">
                            <span className="text-slate-500">年限（年）</span>
                            <input
                              type="number"
                              min={1}
                              max={10}
                              value={input.cZccYears}
                              onChange={(e) => update('cZccYears', Math.max(Number(e.target.value) || 1, 1))}
                              className="w-full h-8 px-2 rounded border border-[#dce4ef] font-mono"
                            />
                          </label>
                        )}
                      </div>
                      {renderAddonPriceHint('zcc_c', input.cZccQty, '户')}
                      {renderCustomPriceInput(
                        'zcc_c',
                        isAddon && input.addonTargetSubMap?.zcc_c?.existing_unit_price
                          ? input.addonTargetSubMap.zcc_c.existing_unit_price
                          : 1980,
                      )}
                    </div>
                  )}
                </div>

                <div className={cn('bg-white rounded-xl border p-4 space-y-2.5 text-xs', input.cAiInvoiceEnabled ? 'border-[#bdd8ff]' : 'border-[#e5ebf3]')}>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={input.cAiInvoiceEnabled}
                      onChange={(e) => update('cAiInvoiceEnabled', e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-[#3f8cff]"
                    />
                    <span className="font-semibold text-sm text-slate-900">6. AI 开票（C 端）</span>
                  </label>
                  {input.cAiInvoiceEnabled && (
                    <div className="space-y-2">
                      <select
                        value={input.cAiInvoiceTier}
                        onChange={(e) => update('cAiInvoiceTier', e.target.value as CInvoiceTier)}
                        className="w-full h-8 px-2 rounded border border-[#dce4ef] bg-white"
                      >
                        {C_INVOICE_TIER_OPTIONS.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label} — ¥{t.price}/户/年
                          </option>
                        ))}
                      </select>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-1 block">
                          <span className="text-slate-500">{isAddon ? '新增户数' : '户数'}</span>
                          <input
                            type="number"
                            min={1}
                            value={input.cAiInvoiceQty}
                            onChange={(e) => update('cAiInvoiceQty', Math.max(Number(e.target.value) || 1, 1))}
                            className="w-full h-8 px-2 rounded border border-[#dce4ef] font-mono"
                          />
                        </label>
                        {isAddon ? (
                          <div className="space-y-1">
                            <span className="text-slate-500">折算月数</span>
                            <div className="h-8 px-2 rounded border border-[#b7d3ff] bg-[#eef5ff] text-[#2573e8] font-medium flex items-center">
                              {displayAddonMonths > 0 ? `${displayAddonMonths} 个月` : '待选日期'}
                            </div>
                          </div>
                        ) : (
                          <label className="space-y-1 block">
                            <span className="text-slate-500">年限（年）</span>
                            <input
                              type="number"
                              min={1}
                              max={10}
                              value={input.cAiInvoiceYears}
                              onChange={(e) => update('cAiInvoiceYears', Math.max(Number(e.target.value) || 1, 1))}
                              className="w-full h-8 px-2 rounded border border-[#dce4ef] font-mono"
                            />
                          </label>
                        )}
                      </div>
                      {renderAddonPriceHint('ai_invoice_c', input.cAiInvoiceQty, '户')}
                      {renderCustomPriceInput(
                        'ai_invoice_c',
                        isAddon && input.addonTargetSubMap?.ai_invoice_c?.existing_unit_price
                          ? input.addonTargetSubMap.ai_invoice_c.existing_unit_price
                          : cInvoicePreview.unitPrice,
                      )}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}

          {/* 折扣与渠道返点（互斥） */}
          <div className="bg-white rounded-xl border border-[#e5ebf3] p-4 space-y-4 text-xs">
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 font-semibold text-sm text-slate-900">
                <Percent className="w-4 h-4 text-[#3f8cff]" />
                专属身份折扣（互斥单选，不可叠加）
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {DISCOUNT_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => update('discountType', opt.value)}
                    className={cn(
                      'p-2.5 rounded-lg border text-left transition-colors',
                      input.discountType === opt.value
                        ? 'border-[#3f8cff] bg-[#eef5ff] text-[#122a4d]'
                        : 'border-[#dce4ef] bg-white text-slate-600 hover:border-[#b7d3ff]',
                    )}
                  >
                    <div className="font-semibold flex items-center justify-between">
                      <span>{opt.shortLabel}</span>
                      <span className="font-mono text-[#2573e8]">{Math.round(opt.rate * 100)}%</span>
                    </div>
                    <div className="text-[12px] text-slate-500 mt-0.5">{opt.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="flex items-center gap-1.5 font-semibold text-sm text-slate-900">
                <Users className="w-4 h-4 text-amber-600" />
                渠道介绍返点测算（内部参考，不写入客户报价单）
              </div>
              <div className="flex flex-wrap gap-2">
                {REFERRAL_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => update('referralType', opt.value)}
                    className={cn(
                      'px-3 py-1.5 rounded-md border transition-colors',
                      input.referralType === opt.value
                        ? 'border-amber-500 bg-amber-50 text-amber-800 font-medium'
                        : 'border-[#dce4ef] text-slate-600 hover:bg-slate-50',
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 签约公司资料与合同信息 */}
          <div className="bg-white rounded-xl border border-[#e5ebf3] p-4 space-y-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-sm text-slate-900">
                <FileText className="w-4 h-4 text-[#3f8cff]" />
                签约公司资料与合同信息
              </div>
              <span className="text-[13px] text-slate-400">关联 CRM 客户可入库或存为台账草稿；仅导出文件可手填</span>
            </div>

            <div ref={customerSelectBoxRef} className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600 font-medium">
                  关联 CRM 客户（存入台账必选；仅导出合同可留空手填）
                  {loadingContact && <span className="ml-1.5 text-[#3f8cff]">读取联系人中…</span>}
                </span>
                {selectedCustomerId && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCustomerId('');
                      setSelectedOpportunityId('');
                      onToast('已清除 CRM 客户关联，可继续手填导出文件');
                    }}
                    className="text-[13px] text-slate-500 hover:text-slate-800 hover:underline"
                  >
                    清除关联
                  </button>
                )}
              </div>
              <SearchableCustomerSelect
                options={customers}
                value={selectedCustomerId}
                onChange={(id) => void handleSelectCrmCustomer(id)}
                placeholder="搜索并选择已建档 CRM 客户（自动带出公司名与联系人）..."
              />
              {selectedCustomerId && (
                <div className="pt-2 space-y-1">
                  <span className="text-slate-500 block">
                    关联商机（签约并登记回款后，该商机将自动变更为「赢单成交」）
                  </span>
                  <select
                    value={selectedOpportunityId}
                    onChange={(e) => setSelectedOpportunityId(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-lg border border-[#dce4ef] bg-white text-xs focus:outline-none focus:border-[#3f8cff]"
                  >
                    <option value="">自动匹配该客户最近在途商机（无则回款时自动建单）</option>
                    {customerOpenOpportunities.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.title} · {OPP_STAGE_LABELS[o.stage]} · ¥{o.amount.toLocaleString()}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <label className="space-y-1 block sm:col-span-2 lg:col-span-3">
                <span className="text-slate-600 font-medium">甲方（采购方）公司全称 *</span>
                <input
                  ref={partyAInputRef}
                  value={partyACompany}
                  onChange={(e) => setPartyACompany(e.target.value)}
                  placeholder="请填写营业执照完整公司名称，将自动写入合同基本信息栏"
                  className="w-full h-9 px-3 rounded-lg border border-[#dce4ef] focus:outline-none focus:border-[#3f8cff]"
                />
              </label>

              <div className="space-y-1 sm:col-span-2 lg:col-span-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">合同标题（默认：企业简称_简要开通服务_智算通软件用户服务协议）</span>
                  {titleManual && partyACompany.trim() && (
                    <button
                      type="button"
                      onClick={() => {
                        setTitleManual(false);
                        setContractTitle(autoTitle);
                      }}
                      className="text-[13px] text-[#2573e8] hover:underline"
                    >
                      恢复默认
                    </button>
                  )}
                </div>
                <input
                  value={contractTitle}
                  onChange={(e) => {
                    const val = e.target.value;
                    setContractTitle(val);
                    setTitleManual(val.trim().length > 0 && val !== autoTitle);
                  }}
                  placeholder="自动生成：企业简称_开通服务_智算通软件用户服务协议"
                  className="w-full h-9 px-3 rounded-lg border border-[#dce4ef] focus:outline-none focus:border-[#3f8cff]"
                />
              </div>

              <label className="space-y-1 block">
                <span className="text-slate-500">甲方对接联系人</span>
                <input
                  value={partyAContact}
                  onChange={(e) => setPartyAContact(e.target.value)}
                  placeholder="姓名"
                  className="w-full h-8 px-2.5 rounded-lg border border-[#dce4ef] focus:outline-none focus:border-[#3f8cff]"
                />
              </label>
              <label className="space-y-1 block">
                <span className="text-slate-500">甲方联系电话</span>
                <input
                  value={partyAPhone}
                  onChange={(e) => setPartyAPhone(e.target.value)}
                  placeholder="手机号或座机"
                  className="w-full h-8 px-2.5 rounded-lg border border-[#dce4ef] focus:outline-none focus:border-[#3f8cff]"
                />
              </label>
              <label className="space-y-1 block">
                <span className="text-slate-500">导出合同编号</span>
                <div className="flex gap-1">
                  <input
                    value={contractNo}
                    onChange={(e) => setContractNo(e.target.value)}
                    placeholder="ZST-..."
                    className="w-full h-8 px-2.5 rounded-lg border border-[#dce4ef] font-mono focus:outline-none focus:border-[#3f8cff]"
                  />
                  <button
                    type="button"
                    title="重新生成合同编号"
                    onClick={() => setContractNo(generateContractNo())}
                    className="h-8 w-8 shrink-0 rounded-lg border border-[#dce4ef] bg-white hover:bg-slate-50 flex items-center justify-center text-slate-500"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                </div>
              </label>

              <label className="space-y-1 block">
                <span className="text-slate-500">乙方对接联系人</span>
                <input
                  value={partyBContact}
                  onChange={(e) => setPartyBContact(e.target.value)}
                  placeholder="我方销售姓名"
                  className="w-full h-8 px-2.5 rounded-lg border border-[#dce4ef] focus:outline-none focus:border-[#3f8cff]"
                />
              </label>
              <label className="space-y-1 block">
                <span className="text-slate-500">乙方联系电话</span>
                <input
                  value={partyBPhone}
                  onChange={(e) => setPartyBPhone(e.target.value)}
                  placeholder="15905098508"
                  className="w-full h-8 px-2.5 rounded-lg border border-[#dce4ef] focus:outline-none focus:border-[#3f8cff]"
                />
              </label>
              <label className="space-y-1 block">
                <span className="text-slate-500">签约日期</span>
                <input
                  type="date"
                  value={signedDate}
                  onChange={(e) => setSignedDate(e.target.value)}
                  className="w-full h-8 px-2.5 rounded-lg border border-[#dce4ef] focus:outline-none focus:border-[#3f8cff]"
                />
              </label>

              <label className="space-y-1 block">
                <span className="text-slate-500">{isAddon ? '服务有效期开始（增购生效日）' : '服务有效期开始'}</span>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => {
                    const val = e.target.value;
                    setStartDate(val);
                    if (isAddon) update('addonStartDate', val);
                  }}
                  className="w-full h-8 px-2.5 rounded-lg border border-[#dce4ef] focus:outline-none focus:border-[#3f8cff]"
                />
              </label>
              <label className="space-y-1 block sm:col-span-2">
                <span className="text-slate-500">
                  {isAddon ? '服务有效期结束（与原存量账套到期日一致）' : '服务有效期结束（默认按最长年限自动推算）'}
                </span>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => {
                    const val = e.target.value;
                    setEndDate(val);
                    setEndDateManual(true);
                    if (isAddon) update('addonEndDate', val);
                  }}
                  className="w-full h-8 px-2.5 rounded-lg border border-[#dce4ef] focus:outline-none focus:border-[#3f8cff]"
                />
              </label>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">第八条 特别约定（自动汇总折扣/起订保底/引流赠账套说明，可自由编辑）</span>
                {specialTermsManual && (
                  <button
                    type="button"
                    onClick={() => {
                      setSpecialTermsManual(false);
                      setSpecialTerms(autoSpecialTerms);
                    }}
                    className="text-[13px] text-[#2573e8] hover:underline"
                  >
                    同步报价说明
                  </button>
                )}
              </div>
              <textarea
                rows={3}
                value={specialTerms}
                onChange={(e) => {
                  setSpecialTerms(e.target.value);
                  setSpecialTermsManual(true);
                }}
                placeholder="如无特别约定可留空，打印后按模板要求手写“无”或划斜线"
                className="w-full p-2.5 rounded-lg border border-[#dce4ef] focus:outline-none focus:border-[#3f8cff]"
              />
            </div>
          </div>
        </div>

        {/* 右侧实时汇总与闭环动作栏 */}
        <div className="xl:col-span-5 space-y-3.5 xl:sticky xl:top-20">
          <div className="bg-white rounded-xl border border-[#e5ebf3] shadow-sm overflow-hidden">
            <div className="bg-[#122a4d] text-white px-5 py-3.5 flex items-center justify-between">
              <div className="font-semibold text-sm">实时报价与签约汇总</div>
              <span className="text-[13px] px-2 py-0.5 rounded bg-white/15 text-[#dbe9ff]">
                {isAddon
                  ? '中途增购 · 按月折算'
                  : input.customerType === 'b_end'
                    ? 'B 端机构报价'
                    : 'C 端企业报价'}
              </span>
            </div>

            <div className="p-4 space-y-3 text-xs">
              {result.lines.length === 0 ? (
                <div className="py-8 text-center text-slate-400">请在左侧勾选需要报价的产品</div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {result.lines.map((line) => (
                    <div key={line.key} className="py-2.5 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900">{line.name}</span>
                          {line.is_custom_price && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-700 text-[12px] font-medium">
                              特批价
                            </span>
                          )}
                        </div>
                        <div className="text-[13px] text-slate-500 mt-0.5">
                          {line.billing_months && line.billing_months > 0
                            ? `${line.tierLabel} · ${line.qty}${line.unit} × ¥${line.unit_price.toLocaleString()}/年 ÷ 12 × ${line.billing_months}个月`
                            : `${line.tierLabel} · ${line.qty}${line.unit} × ${line.billing_mode === 'one_time' ? '一次性' : `${line.years}年`} × ¥${line.unit_price.toLocaleString()}`}
                        </div>
                        {line.note && <div className="text-[12px] text-slate-400 mt-0.5">{line.note}</div>}
                      </div>
                      <div className="font-mono font-semibold text-slate-900 shrink-0">
                        ¥{line.amount.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* 保底提醒与减免项 */}
              <div className="pt-2 border-t border-slate-100 space-y-1.5">
                <div className="flex justify-between text-slate-600">
                  <span>产品原价小计</span>
                  <span className="font-mono">¥{result.rawSubtotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                </div>

                {result.minFloorSupplement > 0 && (
                  <div className="flex items-center justify-between gap-2 p-2 rounded-md bg-amber-50 border border-amber-200 text-amber-800">
                    <span className="inline-flex items-center gap-1 text-[13px]">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      起订保底补差（注1：2000元/年起 × {result.minFloorYears}年）
                    </span>
                    <span className="font-mono font-semibold shrink-0">+¥{result.minFloorSupplement.toLocaleString()}</span>
                  </div>
                )}

                {result.trialCreditAmount > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>已购 AI 尝鲜版抵扣（注2）</span>
                    <span className="font-mono font-semibold">-¥{result.trialCreditAmount.toLocaleString()}</span>
                  </div>
                )}

                {result.discountAmount > 0 && (
                  <div className="flex justify-between text-[#2573e8]">
                    <span>{result.discountLabel}</span>
                    <span className="font-mono font-semibold">-¥{result.discountAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                  </div>
                )}
              </div>

              {/* 总金额高亮卡 */}
              <div className="rounded-xl bg-[#eef5ff] border border-[#bdd8ff] p-4 space-y-1">
                <div className="text-[13px] text-[#2573e8] font-medium">最终成交合同总额</div>
                <div className="text-2xl font-bold font-mono text-[#122a4d]">
                  ¥{result.finalTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
                <div className="text-xs text-slate-600">大写：{result.finalTotalRMB}</div>
              </div>

              {/* 渠道返点内部参考 */}
              {result.referralType !== 'none' && (
                <div className="rounded-lg bg-amber-50/70 border border-amber-200/80 p-3 space-y-1 text-[13px] text-amber-900">
                  <div className="font-semibold">内部测算 · {result.referralLabel}</div>
                  <div className="flex justify-between">
                    <span>首年预估返点</span>
                    <span className="font-mono font-semibold">¥{result.firstYearRebate.toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>首单净实收估算</span>
                    <span className="font-mono font-semibold">¥{result.netFirstOrderAmount.toLocaleString()}</span>
                  </div>
                  {result.renewalAnnualRebate > 0 && (
                    <div className="flex justify-between">
                      <span>后续年度续费返点（5%）</span>
                      <span className="font-mono font-semibold">¥{result.renewalAnnualRebate.toLocaleString()}/年</span>
                    </div>
                  )}
                </div>
              )}

              {/* 闭环操作按钮组 */}
              <div className="pt-1 space-y-2">
                {canCreateContract && (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => handleSaveToServer('draft')}
                      disabled={result.contractItems.length === 0 || savingAction !== null || (isAddon && !result.addonPeriod?.valid)}
                      className="h-10 px-3 rounded-lg border border-[#bdd8ff] bg-[#eef5ff] hover:bg-[#dbe9ff] text-[#2573e8] font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-45"
                    >
                      {savingAction === 'draft' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                      {savingAction === 'draft' ? '存草稿中...' : editingDraftId ? '更新台账草稿' : '存为台账草稿'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSaveToServer('active')}
                      disabled={result.contractItems.length === 0 || savingAction !== null || (isAddon && !result.addonPeriod?.valid)}
                      className="h-10 px-3 rounded-lg bg-[#3f8cff] hover:bg-[#2573e8] text-white font-semibold inline-flex items-center justify-center gap-1.5 shadow-sm disabled:opacity-45"
                    >
                      {savingAction === 'active' ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileCheck2 className="w-4 h-4" />}
                      {savingAction === 'active' ? '保存中...' : '保存并生效'}
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleExportContract}
                  disabled={result.contractItems.length === 0 || exportingDocx || (isAddon && !result.addonPeriod?.valid)}
                  className="w-full h-9 px-3 rounded-lg bg-[#122a4d] hover:bg-[#1a3a68] text-white font-medium inline-flex items-center justify-center gap-1.5 disabled:opacity-45"
                >
                  {exportingDocx ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileDown className="w-4 h-4" />}
                  {exportingDocx ? '导出中...' : '导出合同'}
                </button>

                {canCreateContract && (
                  <label className="flex items-center gap-2 text-[13px] text-slate-500 cursor-pointer select-none px-1">
                    <input
                      type="checkbox"
                      checked={autoSaveOnExport}
                      onChange={(e) => setAutoSaveOnExport(e.target.checked)}
                      className="rounded border-slate-300 text-[#3f8cff]"
                    />
                    导出时自动存为台账草稿（已关联 CRM 客户时生效）
                  </label>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleCopyQuote}
                    disabled={result.lines.length === 0}
                    className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 font-medium inline-flex items-center justify-center gap-1.5 disabled:opacity-45"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    {copied ? '已复制' : '复制微信报价单'}
                  </button>
                  <button
                    type="button"
                    onClick={handleReset}
                    className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 inline-flex items-center justify-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> 清空重置
                  </button>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-center gap-1.5 text-[12px] text-slate-400">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                所有输入实时自动暂存在本机浏览器；存入台账草稿后可跨设备继续编辑
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
