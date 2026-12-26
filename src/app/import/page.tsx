'use client';

import Link from 'next/link';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Upload,
  Download,
  Sparkles,
  ShieldAlert,
  CheckCircle2,
  AlertTriangle,
  FileSpreadsheet,
  Settings2,
  ArrowRight,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Save,
  Trash2,
  Loader2,
  X,
  Check,
  PlugZap,
  BookmarkCheck,
} from 'lucide-react';
import { useAuth } from '@/components/AppShell';
import { formatDateTime } from '@/lib/mask';
import {
  CONTACT_MATCH_SOURCE_LABELS,
  formatTierLabel,
  IMPORT_TARGET_FIELD_LABELS,
  type AiProviderConfigView,
  type AiProviderType,
  type AiTestResult,
  type ColumnMappingItem,
  type ContactMatchSource,
  type CustomerPool,
  type ImportBatchRecord,
  type ImportInspectResponse,
  type ImportMappingTemplate,
  type ImportTargetField,
  type SmartImportRow,
  type SmartRowDecision,
  type SmartTransformResponse,
} from '@/lib/types';

type WizardStep = 1 | 2 | 3 | 4;
type RowFilter = 'all' | 'new' | 'matched' | 'similar' | 'warning';

const AI_ENGINE_LABELS: Record<string, string> = {
  gemini: 'Gemini AI',
  openai_compatible: 'OpenAI 兼容接口',
  custom_http: '自定义 HTTP',
  rule_fallback: '规则引擎',
};

const CONTACT_SOURCE_BADGE_CLS: Record<ContactMatchSource, string> = {
  phone_paired: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  related_contact: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  legal_rep: 'bg-amber-50 text-amber-700 border-amber-200',
  inferred_name: 'bg-violet-50 text-violet-700 border-violet-200',
  fallback_unnamed: 'bg-slate-100 text-slate-500 border-slate-200',
};

const TARGET_FIELD_OPTIONS = Object.entries(IMPORT_TARGET_FIELD_LABELS) as Array<[ImportTargetField, string]>;

export default function ImportPage() {
  const { user, refreshKey } = useAuth();
  const isAdmin = Boolean(user && ['boss', 'admin'].includes(user.role));
  const allowed = Boolean(user && ['boss', 'admin', 'sales_manager'].includes(user.role));

  const [step, setStep] = useState<WizardStep>(1);
  const [pools, setPools] = useState<CustomerPool[]>([]);
  const [uploadablePoolIds, setUploadablePoolIds] = useState<string[]>([]);
  const [poolsLoaded, setPoolsLoaded] = useState(false);
  const [batches, setBatches] = useState<ImportBatchRecord[]>([]);
  const [templates, setTemplates] = useState<ImportMappingTemplate[]>([]);
  const [aiConfig, setAiConfig] = useState<AiProviderConfigView | null>(null);
  const [targetPoolId, setTargetPoolId] = useState('');

  // Step 1 & 2 state
  const [uploading, setUploading] = useState(false);
  const [reinspecting, setReinspecting] = useState(false);
  const [inspectData, setInspectData] = useState<ImportInspectResponse | null>(null);
  const [mappings, setMappings] = useState<ColumnMappingItem[]>([]);
  const [templateName, setTemplateName] = useState('');
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [useAiClassify, setUseAiClassify] = useState(false);
  const [leadSourceDefault, setLeadSourceDefault] = useState('');

  // Step 3 state
  const [transforming, setTransforming] = useState(false);
  const [transformMeta, setTransformMeta] = useState<Omit<SmartTransformResponse, 'rows'> | null>(null);
  const [rows, setRows] = useState<SmartImportRow[]>([]);
  const [rowFilter, setRowFilter] = useState<RowFilter>('all');
  const [expandedRow, setExpandedRow] = useState<number | null>(null);

  // Step 4 state
  const [committing, setCommitting] = useState(false);
  const [commitResult, setCommitResult] = useState<{
    inserted: number;
    filled: number;
    skipped: number;
    protected_untouched: number;
    details: Array<{ company_name: string; status: string; message: string }>;
    template_file_name?: string;
    template_download_url?: string;
  } | null>(null);

  // AI Config Modal state
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiForm, setAiForm] = useState<{
    provider_type: AiProviderType;
    enabled: boolean;
    base_url: string;
    api_key: string;
    model: string;
    timeout_ms: number;
    custom_prompt: string;
  }>({
    provider_type: 'gemini',
    enabled: true,
    base_url: '',
    api_key: '',
    model: 'gemini-3.5-flash-lite',
    timeout_ms: 25000,
    custom_prompt: '',
  });
  const [testingAi, setTestingAi] = useState(false);
  const [testResult, setTestResult] = useState<AiTestResult | null>(null);
  const [savingAi, setSavingAi] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  };

  const loadMeta = useCallback(() => {
    fetch('/api/admin/pools', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((json: { pools?: CustomerPool[]; uploadable_pool_ids?: string[] } | null) => {
        const list = json?.pools ?? [];
        const allowedIds = json?.uploadable_pool_ids ?? list.map((p) => p.id);
        setPools(list);
        setUploadablePoolIds(allowedIds);
        setPoolsLoaded(true);
        const firstUploadable = list.find((p) => allowedIds.includes(p.id));
        if (firstUploadable) {
          setTargetPoolId((prev) => (prev && allowedIds.includes(prev) ? prev : firstUploadable.id));
        } else {
          setTargetPoolId('');
        }
      })
      .catch(() => {
        setPoolsLoaded(true);
      });
    fetch('/api/import/batches', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((json: { batches?: ImportBatchRecord[] } | null) => setBatches(json?.batches ?? []));
    fetch('/api/import/templates', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((json: { templates?: ImportMappingTemplate[] } | null) => setTemplates(json?.templates ?? []));
    fetch('/api/admin/ai-config', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((json: { config?: AiProviderConfigView } | null) => {
        if (json?.config) {
          setAiConfig(json.config);
          setAiForm({
            provider_type: json.config.provider_type,
            enabled: json.config.enabled,
            base_url: json.config.base_url || '',
            api_key: '',
            model: json.config.model,
            timeout_ms: json.config.timeout_ms,
            custom_prompt: json.config.custom_prompt || '',
          });
        }
      });
  }, []);

  useEffect(() => {
    if (allowed) loadMeta();
  }, [allowed, refreshKey, loadMeta]);

  const missingCompanyName = useMemo(
    () => !mappings.some((m) => m.target_field === 'company_name'),
    [mappings],
  );

  const liveCoverage = useMemo(() => {
    const stdHeaders = inspectData?.standard_template_headers ?? [
      '企业名称', '统一社会信用代码', '主体类型', '纳税人类型', '意向产品', '意向度等级',
      '省份', '城市', '区县', '联系人', '岗位', '手机号', '来源', '备注',
    ];
    const mapToCols: Partial<Record<ImportTargetField, string[]>> = {
      company_name: ['企业名称'],
      credit_code: ['统一社会信用代码'],
      entity_type: ['主体类型'],
      taxpayer_type: ['纳税人类型'],
      intended_products: ['意向产品'],
      tier: ['意向度等级'],
      province: ['省份'],
      city: ['城市'],
      district: ['区县'],
      address_composite: ['省份', '城市', '区县'],
      contact_name: ['联系人'],
      contact_role: ['岗位'],
      contact_phone: ['手机号'],
      contact_composite: ['联系人', '岗位', '手机号'],
      lead_source: ['来源'],
      notes: ['备注'],
    };
    const matchedSet = new Set<string>();
    for (const m of mappings) {
      mapToCols[m.target_field]?.forEach((c) => matchedSet.add(c));
    }
    return {
      matched: stdHeaders.filter((h) => matchedSet.has(h)),
      empty: stdHeaders.filter((h) => !matchedSet.has(h)),
    };
  }, [mappings, inspectData]);

  const uploadablePools = useMemo(
    () => pools.filter((p) => uploadablePoolIds.includes(p.id)),
    [pools, uploadablePoolIds],
  );

  const filteredRows = useMemo(() => {
    return rows.filter((r) => {
      if (rowFilter === 'all') return true;
      if (rowFilter === 'new') return r.match_type === 'none';
      if (rowFilter === 'matched') {
        return (
          r.conflict_status === 'exact_in_pool' ||
          r.conflict_status === 'exact_claimed' ||
          r.conflict_status === 'exact_protected'
        );
      }
      if (rowFilter === 'similar') return r.conflict_status === 'similar';
      if (rowFilter === 'warning') return r.warnings.length > 0 || r.confidence_score < 0.7;
      return true;
    });
  }, [rows, rowFilter]);

  if (!allowed) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-10 text-center space-y-3">
        <ShieldAlert className="w-10 h-10 text-amber-500 mx-auto" />
        <h1 className="text-base font-semibold text-slate-900">当前角色无权批量导表入池</h1>
        <p className="text-xs text-slate-500">
          仅老板、系统管理员（可导入公司池与团队池）或销售主管（仅可导入本团队专属池）可使用此功能。
        </p>
      </div>
    );
  }

  // Step 1: 上传与 AI 嗅探表头
  const handleFileChange = async (file: File | null) => {
    if (!file) return;
    setError(null);
    setCommitResult(null);
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/import/inspect', { method: 'POST', body: fd });
      const json = (await res.json()) as ImportInspectResponse & { message?: string };
      if (!res.ok) {
        setError(json.message || '表格嗅探失败');
        return;
      }
      setInspectData(json);
      setMappings(json.mappings);
      setLeadSourceDefault('');
      setStep(2);
    } finally {
      setUploading(false);
    }
  };

  const handleReinspect = async (opts: { sheet_name?: string; header_row_index?: number }) => {
    if (!inspectData) return;
    setError(null);
    setReinspecting(true);
    try {
      const res = await fetch(`/api/import/session/${inspectData.session_id}/reinspect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(opts),
      });
      const json = (await res.json()) as ImportInspectResponse & { message?: string };
      if (!res.ok) {
        setError(json.message || '切换工作表失败');
        return;
      }
      setInspectData(json);
      setMappings(json.mappings);
      showToast(`已切换至工作表「${json.selected_sheet}」（表头第 ${json.detected_header_row + 1} 行）`);
    } finally {
      setReinspecting(false);
    }
  };

  const handleSaveTemplate = async () => {
    if (!inspectData || !templateName.trim()) {
      setError('请输入映射模板名称');
      return;
    }
    setError(null);
    setSavingTemplate(true);
    try {
      const res = await fetch('/api/import/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: templateName.trim(),
          headers: inspectData.headers,
          mappings: mappings.map((m) => ({
            source_header: m.source_header,
            target_field: m.target_field,
            extra_label: m.target_field === 'extra_field' ? (m.extra_label || m.source_header) : undefined,
          })),
        }),
      });
      if (!res.ok) {
        const j = (await res.json()) as { message?: string };
        setError(j.message || '保存模板失败');
        return;
      }
      setTemplateName('');
      showToast('已保存为列映射模板，下次同表头将自动复用');
      loadMeta();
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleDeleteTemplate = async (id: string) => {
    const res = await fetch(`/api/import/templates/${id}`, { method: 'DELETE' });
    if (res.ok) {
      setTemplates((prev) => prev.filter((t) => t.id !== id));
      showToast('已删除映射模板');
    }
  };

  // Step 2 -> 3: 清洗转换、AI 分类与字段级 Diff
  const handleTransform = async () => {
    if (!inspectData) return;
    if (missingCompanyName) {
      setError('必须至少将一列映射到「企业名称（必填）」');
      return;
    }
    setError(null);
    setTransforming(true);
    try {
      const res = await fetch('/api/import/transform', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session_id: inspectData.session_id,
          mappings: mappings.map((m) => ({
            source_header: m.source_header,
            target_field: m.target_field,
            extra_label: m.target_field === 'extra_field' ? (m.extra_label || m.source_header) : undefined,
          })),
          lead_source_default: leadSourceDefault || undefined,
          use_ai_classify: useAiClassify,
        }),
      });
      const json = (await res.json()) as SmartTransformResponse & { message?: string };
      if (!res.ok) {
        setError(json.message || '清洗与客户池对照失败');
        return;
      }
      setTransformMeta({
        session_id: json.session_id,
        batch_id: json.batch_id,
        file_name: json.file_name,
        ai_mode: json.ai_mode,
        ai_notice: json.ai_notice,
        summary: json.summary,
        template_file: json.template_file,
      });
      setRows(json.rows);
      setRowFilter('all');
      setExpandedRow(null);
      setStep(3);
    } finally {
      setTransforming(false);
    }
  };

  const updateRowField = <K extends keyof SmartImportRow>(rowIndex: number, key: K, value: SmartImportRow[K]) => {
    setRows((prev) => prev.map((r) => (r.row_index === rowIndex ? { ...r, [key]: value } : r)));
  };

  const applyBatchConflictDecision = (decision: 'skip' | 'fill_empty') => {
    setRows((prev) =>
      prev.map((r) => (r.conflict_status === 'none' ? r : { ...r, decision })),
    );
    showToast(decision === 'skip' ? '已将所有命中/疑似重复行设为跳过' : '已将所有命中/疑似重复行设为仅补空字段');
  };

  // Step 3 -> 4: 提交入池
  const handleCommit = async () => {
    if (!transformMeta || !targetPoolId) return;
    setError(null);
    setCommitting(true);
    try {
      const res = await fetch('/api/import/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          batch_id: transformMeta.batch_id,
          pool_id: targetPoolId,
          file_name: transformMeta.file_name,
          ai_mode: transformMeta.ai_mode,
          conflict_strategy: 'fill_empty',
          rows: rows.map((r) => ({
            row_index: r.row_index,
            company_name: r.company_name,
            credit_code: r.credit_code,
            entity_type: r.entity_type,
            taxpayer_type: r.taxpayer_type,
            intended_products: r.intended_products,
            tier: r.tier,
            ai_tags: r.ai_tags,
            ai_reason: r.ai_reason,
            province: r.province,
            city: r.city,
            district: r.district,
            contact_name: r.contact_name,
            contact_role: r.contact_role,
            contact_phone: r.contact_phone,
            additional_phones: r.additional_phones ?? [],
            lead_source: r.lead_source,
            notes: r.notes ?? null,
            extra_fields: r.extra_fields ?? {},
            conflict_status: r.conflict_status,
            conflict_customer_id: r.conflict_customer_id,
            conflict_owner_name: r.conflict_owner_name,
            conflict_message: r.conflict_message,
            ai_source: r.ai_source,
            decision: r.decision,
          })),
        }),
      });
      const json = (await res.json()) as typeof commitResult & { message?: string };
      if (!res.ok) {
        setError(json.message || '批量入池失败');
        return;
      }
      setCommitResult(json);
      setStep(4);
      loadMeta();
    } finally {
      setCommitting(false);
    }
  };

  // AI 配置测试 & 保存
  const handleTestAi = async () => {
    setTestingAi(true);
    setTestResult(null);
    try {
      const res = await fetch('/api/admin/ai-config/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider_type: aiForm.provider_type,
          base_url: aiForm.base_url || null,
          api_key: aiForm.api_key || undefined,
          model: aiForm.model,
          timeout_ms: aiForm.timeout_ms,
        }),
      });
      const json = (await res.json()) as AiTestResult;
      setTestResult(json);
    } finally {
      setTestingAi(false);
    }
  };

  const handleSaveAi = async () => {
    setSavingAi(true);
    try {
      const res = await fetch('/api/admin/ai-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider_type: aiForm.provider_type,
          enabled: aiForm.enabled,
          base_url: aiForm.base_url || null,
          api_key: aiForm.api_key || undefined,
          model: aiForm.model,
          timeout_ms: aiForm.timeout_ms,
          custom_prompt: aiForm.custom_prompt || null,
        }),
      });
      const json = (await res.json()) as { config?: AiProviderConfigView; message?: string };
      if (!res.ok || !json.config) {
        showToast(json.message || '保存 AI 配置失败');
        return;
      }
      setAiConfig(json.config);
      setAiForm((prev) => ({ ...prev, api_key: '' }));
      setAiModalOpen(false);
      showToast('AI 模型配置已保存');
    } finally {
      setSavingAi(false);
    }
  };

  const resetWizard = () => {
    setStep(1);
    setInspectData(null);
    setMappings([]);
    setTransformMeta(null);
    setRows([]);
    setCommitResult(null);
    setError(null);
  };

  return (
    <div className="space-y-5">
      {toast && (
        <div className="fixed top-4 right-6 z-50 px-4 py-2.5 rounded-lg bg-slate-900 text-white text-xs shadow-lg">
          {toast}
        </div>
      )}

      {/* 头部标题 + AI 状态徽章 + 模板下载 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold text-slate-900">AI 智能导表入池中心</h1>
            {aiConfig && (
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[13px] font-medium border ${
                  aiConfig.enabled && (aiConfig.has_api_key || aiConfig.provider_type === 'custom_http')
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-amber-50 text-amber-700 border-amber-200'
                }`}
              >
                <Sparkles className="w-3 h-3" />
                {aiConfig.enabled && (aiConfig.has_api_key || aiConfig.provider_type === 'custom_http')
                  ? `${AI_ENGINE_LABELS[aiConfig.provider_type] || aiConfig.provider_type} · ${aiConfig.model}`
                  : '未启用 AI · 自动规则降级'}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            AI 智能判断原表字段 → <strong>模板有的填入、没有的严格放空</strong> → 生成标准 14 列模板文件（.xlsx） → 使用模板文件导入客户池
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <button
              onClick={() => {
                setTestResult(null);
                setAiModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 text-xs font-medium hover:bg-indigo-100"
            >
              <Settings2 className="w-3.5 h-3.5" /> AI 模型设置
            </button>
          )}
          <a
            href="/api/import/template?type=messy"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 text-xs font-medium hover:bg-amber-100"
          >
            <Download className="w-3.5 h-3.5" /> 乱表测试样本
          </a>
          <a
            href="/api/import/template?type=standard&format=xlsx"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50"
          >
            <Download className="w-3.5 h-3.5" /> 标准模板 (.xlsx)
          </a>
        </div>
      </div>

      {/* 销售主管未绑定团队专属池提醒 */}
      {user?.role === 'sales_manager' && poolsLoaded && uploadablePools.length === 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <div className="font-semibold">当前销售主管账号尚未绑定任何销售团队（暂无可用团队专属客户池）</div>
            <div className="text-amber-800/90">
              销售主管仅可将表格导入至本团队专属客户池。请联系老板/系统管理员前往「公海规则与调度台 → 团队成员与权限」将你的账号绑定至对应销售团队后，再刷新本页导入。
            </div>
          </div>
        </div>
      )}

      {/* 四步向导进度条 */}
      <div className="bg-white rounded-xl border border-slate-200 px-5 py-3.5">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          {([
            [1, '上传原始表格'],
            [2, 'AI 对齐标准模板'],
            [3, '下载/复核模板文件'],
            [4, '模板入池报告'],
          ] as const).map(([num, label]) => {
            const active = step === num;
            const done = step > num;
            return (
              <div
                key={num}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border transition-colors ${
                  active
                    ? 'bg-indigo-50 border-indigo-300 text-indigo-800 font-semibold'
                    : done
                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-700'
                      : 'bg-slate-50 border-slate-100 text-slate-400'
                }`}
              >
                <span
                  className={`w-6 h-6 rounded-full flex items-center justify-center text-[12px] font-bold shrink-0 ${
                    active
                      ? 'bg-indigo-600 text-white'
                      : done
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-200 text-slate-500'
                  }`}
                >
                  {done ? <Check className="w-3 h-3" /> : num}
                </span>
                <span className="truncate">{label}</span>
              </div>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center justify-between">
          <span>{error}</span>
          <button onClick={() => setError(null)} className="text-rose-500 hover:text-rose-700">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 第①步：上传表格 */}
      {step === 1 && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-dashed border-slate-300 p-10 text-center space-y-3 hover:border-indigo-400 transition-colors">
            <div className="w-12 h-12 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto">
              {uploading ? <Loader2 className="w-6 h-6 animate-spin" /> : <Upload className="w-6 h-6" />}
            </div>
            <div>
              <div className="text-sm font-semibold text-slate-800">
                {uploading ? '正在识别工作表、嗅探表头并调用 AI 对齐字段...' : '上传任意格式的客户表格（支持非标列名、标题横幅、复合字段）'}
              </div>
              <div className="text-xs text-slate-500 mt-1">
                支持 .xlsx / .xls / .csv（≤10MB） · 自动跳过合并标题行 · AI 将原表匹配进 14 列标准模板（<strong>有的填入，没有的放空</strong>）
              </div>
            </div>
            <label className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-indigo-600 text-white text-sm font-medium cursor-pointer hover:bg-indigo-700">
              <FileSpreadsheet className="w-4 h-4" />
              {uploading ? '解析中...' : '选择表格文件'}
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                disabled={uploading}
                className="hidden"
                onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)}
              />
            </label>
          </div>

          {templates.length > 0 && (
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2.5">
              <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                <BookmarkCheck className="w-4 h-4 text-indigo-600" />
                已保存的列映射模板（上传相同表头时自动复用）
              </div>
              <div className="flex flex-wrap gap-2">
                {templates.map((t) => (
                  <div
                    key={t.id}
                    className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs"
                  >
                    <span className="font-medium text-slate-800">{t.name}</span>
                    <span className="text-slate-400">({t.headers.length}列)</span>
                    <button
                      onClick={() => handleDeleteTemplate(t.id)}
                      className="text-slate-400 hover:text-rose-600"
                      title="删除模板"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 第②步：AI 语义列映射确认 */}
      {step === 2 && inspectData && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 bg-slate-50/70 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <FileSpreadsheet className="w-4 h-4 text-indigo-600" />
                <span className="font-semibold text-slate-900">{inspectData.file_name}</span>
                <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700">
                  {inspectData.total_raw_rows} 行数据 · {inspectData.headers.length} 列
                </span>
                <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">
                  {AI_ENGINE_LABELS[inspectData.ai_mode] || inspectData.ai_mode}
                </span>
                {inspectData.detected_header_row > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800">
                    已自动跳过前 {inspectData.detected_header_row} 行标题横幅
                  </span>
                )}
              </div>
              <button
                onClick={resetWizard}
                className="text-xs text-slate-500 hover:text-slate-800 inline-flex items-center gap-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> 重新上传
              </button>
            </div>
            {inspectData.auto_selected_sheet && (
              <div className="text-[13px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-1.5 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>
                  已自动跳过汇总/概览页，定位到客户数据工作表：<strong>{inspectData.selected_sheet}</strong>（可在下方随时切换其他工作表）
                </span>
              </div>
            )}

            {/* 多工作表 Sheet 切换栏 + 表头行微调 */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              {inspectData.sheet_names.length > 1 ? (
                <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
                  <span className="text-slate-500 font-medium mr-0.5">工作表：</span>
                  {(inspectData.sheet_summaries?.length
                    ? inspectData.sheet_summaries
                    : inspectData.sheet_names.map((n) => ({ name: n, row_count: 0, has_company_col: false }))
                  ).map((sh) => {
                    const active = sh.name === inspectData.selected_sheet;
                    return (
                      <button
                        key={sh.name}
                        type="button"
                        disabled={reinspecting}
                        onClick={() => handleReinspect({ sheet_name: sh.name })}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border transition-colors disabled:opacity-50 ${
                          active
                            ? 'bg-indigo-600 text-white border-indigo-600 font-medium shadow-sm'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/50'
                        }`}
                      >
                        {sh.has_company_col && (
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${active ? 'bg-emerald-300' : 'bg-emerald-500'}`}
                            title="检测到企业名称列"
                          />
                        )}
                        <span>{sh.name}</span>
                        {sh.row_count > 0 && (
                          <span className={`text-[12px] ${active ? 'text-indigo-200' : 'text-slate-400'}`}>
                            ({sh.row_count}行)
                          </span>
                        )}
                      </button>
                    );
                  })}
                  {reinspecting && <Loader2 className="w-3.5 h-3.5 text-indigo-600 animate-spin ml-1" />}
                </div>
              ) : (
                <div className="text-[13px] text-slate-500">工作表：{inspectData.selected_sheet}</div>
              )}

              <label className="inline-flex items-center gap-1.5 text-[13px] text-slate-500 shrink-0">
                <span>表头所在行：</span>
                <select
                  disabled={reinspecting}
                  value={inspectData.detected_header_row}
                  onChange={(e) => handleReinspect({ header_row_index: Number(e.target.value) })}
                  className="px-2 py-1 rounded border border-slate-200 bg-white text-slate-700 text-[13px]"
                >
                  {Array.from({ length: 10 }, (_, idx) => (
                    <option key={idx} value={idx}>第 {idx + 1} 行</option>
                  ))}
                </select>
              </label>
            </div>

            {inspectData.ai_notice && (
              <div className="text-[13px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5">
                {inspectData.ai_notice}
              </div>
            )}
            {missingCompanyName && (
              <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 font-medium">
                ⚠ 必填拦截：当前尚未将任何列映射到「企业名称（必填）」，请在下方确认对应列后再继续。
              </div>
            )}

            {/* 标准模板 14 列覆盖总览 */}
            <div className="pt-2 space-y-1.5 text-[13px]">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-emerald-700 font-semibold shrink-0">✓ 模板将填入 ({liveCoverage.matched.length})：</span>
                {liveCoverage.matched.length === 0 ? (
                  <span className="text-slate-400">暂无匹配</span>
                ) : (
                  liveCoverage.matched.map((col) => (
                    <span key={col} className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-medium">
                      {col}
                    </span>
                  ))
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-slate-500 font-semibold shrink-0">○ 原表没有·将放空 ({liveCoverage.empty.length})：</span>
                {liveCoverage.empty.length === 0 ? (
                  <span className="text-emerald-600">全部 14 列均已覆盖</span>
                ) : (
                  liveCoverage.empty.map((col) => (
                    <span key={col} className="px-2 py-0.5 rounded bg-white text-slate-400 border border-dashed border-slate-300">
                      {col}
                    </span>
                  ))
                )}
              </div>
              <div className="px-2.5 py-1.5 rounded-lg bg-indigo-50/70 border border-indigo-100 text-indigo-800 leading-relaxed">
                <span className="font-semibold">联系人优先级规则：</span>
                ① 手机号对应联系人 → ② 相关联系人 → ③ 法人/负责人 → ④ 疑似人名 → ⑤ 无则入池兜底为「未命名联系人」（可同时将多个候选列映射为「联系人」，系统按优先级逐行提取，不会后列覆盖前列）
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-100">
                <tr>
                  <th className="px-4 py-2.5">原表列名</th>
                  <th className="px-3 py-2.5">前 3 行样例</th>
                  <th className="px-3 py-2.5">置信度</th>
                  <th className="px-3 py-2.5 w-64">映射到 CRM 目标字段</th>
                  <th className="px-3 py-2.5">扩展字段显示名</th>
                  <th className="px-4 py-2.5">识别依据</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {mappings.map((m, idx) => (
                  <tr key={m.source_header} className={m.target_field === 'company_name' ? 'bg-indigo-50/30' : ''}>
                    <td className="px-4 py-2.5 font-semibold text-slate-900 whitespace-nowrap">
                      {m.source_header}
                    </td>
                    <td className="px-3 py-2.5 text-slate-500 max-w-[200px] truncate" title={m.sample_values.join(' | ')}>
                      {m.sample_values.length > 0 ? m.sample_values.join(' / ') : <span className="text-slate-300">空</span>}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span
                        className={`px-1.5 py-0.5 rounded font-mono text-[13px] ${
                          m.confidence >= 0.85
                            ? 'bg-emerald-50 text-emerald-700'
                            : m.confidence >= 0.7
                              ? 'bg-amber-50 text-amber-700'
                              : 'bg-rose-50 text-rose-700'
                        }`}
                      >
                        {Math.round(m.confidence * 100)}%
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <select
                        value={m.target_field}
                        onChange={(e) => {
                          const next = e.target.value as ImportTargetField;
                          setMappings((prev) =>
                            prev.map((item, i) =>
                              i === idx
                                ? {
                                    ...item,
                                    target_field: next,
                                    extra_label: next === 'extra_field' ? (item.extra_label || item.source_header) : undefined,
                                  }
                                : item,
                            ),
                          );
                        }}
                        className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
                      >
                        {TARGET_FIELD_OPTIONS.map(([val, label]) => (
                          <option key={val} value={val}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-3 py-2.5">
                      {m.target_field === 'extra_field' ? (
                        <input
                          value={m.extra_label ?? m.source_header}
                          onChange={(e) =>
                            setMappings((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, extra_label: e.target.value } : item)),
                            )
                          }
                          className="w-36 px-2 py-1 text-xs rounded border border-indigo-200 bg-indigo-50/40"
                          placeholder="扩展字段名"
                        />
                      ) : (
                        <span className="text-slate-300">-</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-slate-500 text-[13px]">{m.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="px-5 py-4 border-t border-slate-100 bg-slate-50/60 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <input
                value={templateName}
                onChange={(e) => setTemplateName(e.target.value)}
                placeholder="保存为模板名（如：企查查泉州表）"
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white w-56"
              />
              <button
                onClick={handleSaveTemplate}
                disabled={savingTemplate || !templateName.trim()}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-45"
              >
                <Save className="w-3.5 h-3.5" /> 保存模板
              </button>
              <label className="inline-flex items-center gap-1.5 ml-2 text-slate-600">
                <input
                  type="checkbox"
                  checked={useAiClassify}
                  onChange={(e) => setUseAiClassify(e.target.checked)}
                  className="rounded border-slate-300"
                />
                可选：由 AI 辅助补齐空白分类（默认不勾选，严格放空）
              </label>
            </div>

            <div className="flex items-center gap-2">
              <input
                value={leadSourceDefault}
                onChange={(e) => setLeadSourceDefault(e.target.value)}
                placeholder="默认来源（留空则放空）"
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white w-44"
              />
              <button
                onClick={handleTransform}
                disabled={transforming || missingCompanyName}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 disabled:opacity-45"
              >
                {transforming ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileSpreadsheet className="w-3.5 h-3.5" />}
                {transforming ? '正在生成标准模板文件...' : '生成标准模板文件并对照客户池'}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 第③步：客户池对照 Diff 与行内复核 */}
      {step === 3 && transformMeta && (
        <div className="space-y-4">
          {transformMeta.ai_notice && (
            <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2">
              {transformMeta.ai_notice}
            </div>
          )}

          {/* 已生成的标准 14 列模板文件横幅 */}
          {transformMeta.template_file && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 text-xs">
                <div className="font-semibold text-emerald-900 flex items-center gap-1.5">
                  <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                  已生成标准 14 列模板文件：<span className="font-mono">{transformMeta.template_file.file_name}</span>
                </div>
                <div className="text-[13px] text-emerald-800/80">
                  已填入 {transformMeta.template_file.matched_columns.length} 列（{transformMeta.template_file.matched_columns.join('、')}）· 其余 {transformMeta.template_file.empty_columns.length} 列已严格放空；点击右侧「使用标准模板文件导入客户池」将解析并归档此模板文件入池。
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 text-xs">
                <a
                  href={transformMeta.template_file.download_xlsx_url}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-emerald-300 text-emerald-800 font-medium hover:bg-emerald-50"
                >
                  <Download className="w-3.5 h-3.5" /> 下载模板 (.xlsx)
                </a>
                <a
                  href={transformMeta.template_file.download_csv_url}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-50"
                >
                  <Download className="w-3.5 h-3.5" /> 下载 (.csv)
                </a>
              </div>
            </div>
          )}

          {/* 统计过滤卡片 */}
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 text-xs">
            {([
              ['all', '总行数', transformMeta.summary.total, 'bg-white border-slate-200 text-slate-800'],
              ['new', '全新可入池', transformMeta.summary.new_count, 'bg-emerald-50 border-emerald-200 text-emerald-800'],
              ['matched', '命中公海/私海', transformMeta.summary.matched_pool_count + transformMeta.summary.matched_private_count, 'bg-sky-50 border-sky-200 text-sky-800'],
              ['similar', '疑似重复', transformMeta.summary.similar_count, 'bg-amber-50 border-amber-200 text-amber-800'],
              ['warning', '告警/低置信度', transformMeta.summary.warning_count, 'bg-rose-50 border-rose-200 text-rose-800'],
            ] as const).map(([key, label, count, cls]) => (
              <button
                key={key}
                onClick={() => setRowFilter(key)}
                className={`p-3 rounded-xl border text-left transition-all ${cls} ${
                  rowFilter === key ? 'ring-2 ring-indigo-500 ring-offset-1' : 'hover:opacity-90'
                }`}
              >
                <div className="text-lg font-bold">{count}</div>
                <div className="opacity-80">{label}</div>
              </button>
            ))}
            <div className="p-3 rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-800">
              <div className="text-lg font-bold">{transformMeta.summary.matched_private_count}</div>
              <div className="opacity-80">私海受保护</div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <button
                  onClick={() => setStep(2)}
                  className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-800 mr-1"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> 返回修改映射
                </button>
                <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">
                  识别引擎：{AI_ENGINE_LABELS[transformMeta.ai_mode] || transformMeta.ai_mode}
                </span>
                <button
                  onClick={() => applyBatchConflictDecision('fill_empty')}
                  className="px-2.5 py-1 rounded border border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100"
                >
                  重复行批量设为：仅补空+合扩展
                </button>
                <button
                  onClick={() => applyBatchConflictDecision('skip')}
                  className="px-2.5 py-1 rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                >
                  重复行批量设为：跳过
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={targetPoolId}
                  onChange={(e) => setTargetPoolId(e.target.value)}
                  disabled={user?.role === 'sales_manager' && uploadablePools.length === 0}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white disabled:bg-amber-50 disabled:border-amber-300 disabled:text-amber-800"
                >
                  {user?.role === 'sales_manager' ? (
                    uploadablePools.length > 0 ? (
                      uploadablePools.map((p) => (
                        <option key={p.id} value={p.id}>
                          目标分池：[团队池] {p.name}
                        </option>
                      ))
                    ) : (
                      <option value="">暂无可用团队专属池（请先绑定团队）</option>
                    )
                  ) : (
                    (uploadablePools.length > 0 ? uploadablePools : pools).map((p) => (
                      <option key={p.id} value={p.id}>
                        目标分池：{p.team_id ? `[团队池] ${p.name}` : `[公司池] ${p.name}`}
                      </option>
                    ))
                  )}
                </select>
                {user?.role === 'sales_manager' && (
                  <span className="text-[13px] text-violet-700 bg-violet-50 border border-violet-200 rounded px-2 py-1">
                    主管仅可上传至本团队专属池，禁止上传公司池
                  </span>
                )}
                <button
                  disabled={committing || rows.length === 0 || !targetPoolId || !uploadablePoolIds.includes(targetPoolId)}
                  onClick={handleCommit}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 disabled:opacity-50"
                >
                  {committing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                  {committing ? '正在用模板文件入池...' : `使用标准模板文件导入客户池（${rows.length}行）`}
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-100">
                  <tr>
                    <th className="px-3 py-2.5 w-8">#</th>
                    <th className="px-3 py-2.5">企业名称 / 税号（可编辑）</th>
                    <th className="px-3 py-2.5">地区 / 联系人（已自动拆分）</th>
                    <th className="px-3 py-2.5">AI 分类 / 扩展字段</th>
                    <th className="px-3 py-2.5">查重与保护状态 / 告警</th>
                    <th className="px-3 py-2.5 w-44">入池处理决策</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRows.map((r) => {
                    const isExpanded = expandedRow === r.row_index;
                    const extraEntries = Object.entries(r.extra_fields ?? {});
                    const isPrivate = r.conflict_status === 'exact_claimed' || r.conflict_status === 'exact_protected';
                    return (
                      <React.Fragment key={r.row_index}>
                        <tr className={isPrivate ? 'bg-rose-50/25' : ''}>
                          <td className="px-3 py-2.5 text-slate-400 align-top">
                            <div>{r.row_index}</div>
                            {r.diff_fields.length > 0 && (
                              <button
                                onClick={() => setExpandedRow(isExpanded ? null : r.row_index)}
                                className="mt-1 text-indigo-600 hover:text-indigo-800 inline-flex items-center"
                                title="展开字段级对照 Diff"
                              >
                                {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                              </button>
                            )}
                          </td>
                          <td className="px-3 py-2.5 align-top space-y-1 min-w-[210px]">
                            <input
                              value={r.company_name}
                              onChange={(e) => updateRowField(r.row_index, 'company_name', e.target.value)}
                              className="w-full px-2 py-1 rounded border border-slate-200 font-medium text-slate-900"
                            />
                            <input
                              value={r.credit_code ?? ''}
                              onChange={(e) => updateRowField(r.row_index, 'credit_code', e.target.value || null)}
                              placeholder="统一社会信用代码"
                              className="w-full px-2 py-1 rounded border border-slate-100 font-mono text-[13px] text-slate-600"
                            />
                          </td>
                          <td className="px-3 py-2.5 align-top space-y-1 min-w-[170px]">
                            <div className="text-slate-700">
                              {[r.province, r.city, r.district].filter(Boolean).join('/') || <span className="text-slate-300">未识别地区</span>}
                            </div>
                            <div className="flex gap-1">
                              <input
                                value={r.contact_name ?? ''}
                                onChange={(e) =>
                                  setRows((prev) =>
                                    prev.map((row) =>
                                      row.row_index === r.row_index
                                        ? { ...row, contact_name: e.target.value || null, contact_match_source: null }
                                        : row,
                                    ),
                                  )
                                }
                                placeholder={!r.contact_name && r.contact_phone ? '未命名联系人' : '联系人'}
                                className="w-20 px-1.5 py-0.5 rounded border border-slate-100 text-[13px]"
                              />
                              <input
                                value={r.contact_phone ?? ''}
                                onChange={(e) => updateRowField(r.row_index, 'contact_phone', e.target.value || null)}
                                placeholder="主手机号"
                                className="w-28 px-1.5 py-0.5 rounded border border-slate-100 font-mono text-[13px]"
                              />
                            </div>
                            {r.contact_match_source && (
                              <div>
                                <span
                                  className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[12px] font-medium ${CONTACT_SOURCE_BADGE_CLS[r.contact_match_source]}`}
                                  title={
                                    r.contact_match_source === 'fallback_unnamed'
                                      ? '前 4 级均未匹配到有效人名，提交入池时将自动兜底为「未命名联系人」'
                                      : `联系人按 5 级优先级命中：${CONTACT_MATCH_SOURCE_LABELS[r.contact_match_source]}`
                                  }
                                >
                                  {CONTACT_MATCH_SOURCE_LABELS[r.contact_match_source]}
                                </span>
                              </div>
                            )}
                            {r.additional_phones && r.additional_phones.length > 0 && (
                              <div
                                className="text-[12px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5 inline-flex items-center gap-1"
                                title={`备用号码（入池将自动作为备用联系人保存）：${r.additional_phones.join('、')}`}
                              >
                                +{r.additional_phones.length} 个备用号：{r.additional_phones.slice(0, 2).join('; ')}
                                {r.additional_phones.length > 2 ? '…' : ''}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 align-top space-y-1 min-w-[180px]">
                            <div className="flex flex-wrap items-center gap-1">
                              {r.entity_type ? (
                                <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[13px]">
                                  {r.entity_type}
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.5 rounded bg-slate-50 text-slate-400 border border-dashed border-slate-200 text-[13px]">
                                  主体（空）
                                </span>
                              )}
                              {r.tier ? (
                                <span
                                  className={`px-1.5 py-0.5 rounded font-semibold text-[13px] ${
                                    r.tier === 'A'
                                      ? 'bg-rose-50 text-rose-600'
                                      : r.tier === 'B'
                                        ? 'bg-amber-50 text-amber-600'
                                        : r.tier === 'C'
                                          ? 'bg-sky-50 text-sky-600'
                                          : 'bg-slate-100 text-slate-500'
                                  }`}
                                >
                                  {formatTierLabel(r.tier)}
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.5 rounded bg-slate-50 text-slate-400 border border-dashed border-slate-200 text-[13px]">
                                  意向度（空）
                                </span>
                              )}
                              {r.intended_products.length > 0 ? (
                                <span className="text-[12px] text-indigo-600">{r.intended_products.join('/')}</span>
                              ) : (
                                <span className="text-[12px] text-slate-300">产品（空）</span>
                              )}
                            </div>
                            <div className="text-[12px] text-slate-400">
                              纳税人：{r.taxpayer_type || '（空）'} · 来源：{r.lead_source || '（空）'}
                            </div>
                            {extraEntries.length > 0 && (
                              <div className="flex flex-wrap gap-1 pt-0.5">
                                {extraEntries.slice(0, 3).map(([k, v]) => (
                                  <span key={k} className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-100 text-[12px]">
                                    {k}: {v}
                                  </span>
                                ))}
                                {extraEntries.length > 3 && (
                                  <span className="text-[12px] text-slate-400">+{extraEntries.length - 3}项</span>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 align-top space-y-1 min-w-[200px]">
                            {r.conflict_status === 'none' ? (
                              <span className="inline-flex items-center gap-1 text-emerald-700">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> 全新企业，可新入池
                              </span>
                            ) : isPrivate ? (
                              <span className="inline-flex items-start gap-1 text-rose-700 font-medium">
                                <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                <span>{r.conflict_message}</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-start gap-1 text-amber-700">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                <span>{r.conflict_message}</span>
                              </span>
                            )}
                            {r.diff_fields.length > 0 && (
                              <button
                                onClick={() => setExpandedRow(isExpanded ? null : r.row_index)}
                                className="block text-[13px] text-indigo-600 hover:underline"
                              >
                                {isExpanded ? '收起' : '查看'}字段级 Diff（{r.diff_fields.length} 项）
                              </button>
                            )}
                            {r.warnings.map((w, wi) => (
                              <div key={wi} className="text-[12px] text-amber-700">
                                • {w}
                              </div>
                            ))}
                          </td>
                          <td className="px-3 py-2.5 align-top">
                            <select
                              value={r.decision}
                              onChange={(e) => updateRowField(r.row_index, 'decision', e.target.value as SmartRowDecision)}
                              className="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-xs"
                            >
                              {r.match_type === 'none' && <option value="create">新增入池</option>}
                              {r.conflict_customer_id && (
                                <option value="fill_empty">仅补空字段 + 合并扩展</option>
                              )}
                              {isAdmin && r.existing_pool_status === 'in_pool' && (
                                <option value="overwrite_pool">覆盖公海客户信息</option>
                              )}
                              <option value="skip">跳过此行</option>
                              {isAdmin && r.match_type !== 'none' && !isPrivate && (
                                <option value="force_create">强制作为新客户创建</option>
                              )}
                            </select>
                          </td>
                        </tr>
                        {isExpanded && r.diff_fields.length > 0 && (
                          <tr className="bg-slate-50/90">
                            <td colSpan={6} className="px-6 py-3">
                              <div className="text-[13px] font-semibold text-slate-700 mb-2">
                                字段级对照 Diff（左：客户池已有值 → 右：表格即将导入值）
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                                {r.diff_fields.map((d) => (
                                  <div
                                    key={d.field}
                                    className={`px-2.5 py-1.5 rounded border text-[13px] ${
                                      d.kind === 'fill_empty'
                                        ? 'bg-sky-50 border-sky-200 text-sky-900'
                                        : d.kind === 'conflict'
                                          ? 'bg-amber-50 border-amber-200 text-amber-900'
                                          : 'bg-white border-slate-200 text-slate-600'
                                    }`}
                                  >
                                    <div className="flex justify-between font-medium">
                                      <span>{d.label}</span>
                                      <span className="text-[12px]">
                                        {d.kind === 'fill_empty' ? '可补空' : d.kind === 'conflict' ? '有差异' : '一致'}
                                      </span>
                                    </div>
                                    <div className="mt-0.5 truncate">
                                      <span className="text-slate-400">{d.existing_value || '（空）'}</span>
                                      <span className="mx-1.5">→</span>
                                      <span className="font-semibold">{d.incoming_value}</span>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 第④步：入池报告 */}
      {step === 4 && commitResult && (
        <div className="bg-white rounded-xl border border-emerald-200 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-sm text-emerald-900 flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-emerald-600" /> AI 智能导表入池执行完成
            </h2>
            <div className="flex items-center gap-3 text-xs">
              {commitResult.template_download_url && (
                <a
                  href={commitResult.template_download_url}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 font-medium hover:bg-emerald-100"
                >
                  <Download className="w-3.5 h-3.5" /> 下载本次入池模板 (.xlsx)
                </a>
              )}
              <button onClick={resetWizard} className="text-slate-600 hover:text-slate-900 font-medium">
                继续导入新表格
              </button>
              <Link href="/pool" className="font-medium text-indigo-600 hover:underline">
                前往公共客户池查看 →
              </Link>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center text-xs">
            <div className="p-3 rounded-lg bg-emerald-50 text-emerald-800">
              <div className="text-xl font-bold">{commitResult.inserted}</div>
              <div>新增入池</div>
            </div>
            <div className="p-3 rounded-lg bg-sky-50 text-sky-800">
              <div className="text-xl font-bold">{commitResult.filled}</div>
              <div>仅补空/合并扩展</div>
            </div>
            <div className="p-3 rounded-lg bg-slate-100 text-slate-700">
              <div className="text-xl font-bold">{commitResult.skipped}</div>
              <div>已跳过</div>
            </div>
            <div className="p-3 rounded-lg bg-amber-50 text-amber-800">
              <div className="text-xl font-bold">{commitResult.protected_untouched}</div>
              <div>存量私海保护未动</div>
            </div>
          </div>
          <div className="space-y-1 text-xs text-slate-600">
            {commitResult.details.map((d, idx) => (
              <div key={idx} className="flex items-center justify-between py-1.5 border-b border-slate-100 last:border-0">
                <span className="font-medium text-slate-800">{d.company_name}</span>
                <span>{d.message}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 历史导入批次追溯 */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-100 font-semibold text-sm text-slate-900">
          历史导入批次追溯 ({batches.length})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-100">
              <tr>
                <th className="px-5 py-2.5">导入时间</th>
                <th className="px-3 py-2.5">文件名</th>
                <th className="px-3 py-2.5">目标分池</th>
                <th className="px-3 py-2.5">操作人</th>
                <th className="px-3 py-2.5">识别引擎</th>
                <th className="px-3 py-2.5 text-right">新增 / 补空 / 跳过 / 保护</th>
                <th className="px-5 py-2.5 text-right">入池模板</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {batches.map((b) => (
                <tr key={b.id}>
                  <td className="px-5 py-2.5 text-slate-400 whitespace-nowrap">{formatDateTime(b.created_at)}</td>
                  <td className="px-3 py-2.5 font-medium text-slate-800">{b.file_name}</td>
                  <td className="px-3 py-2.5">{b.pool_name || '-'}</td>
                  <td className="px-3 py-2.5">{b.operator_name || '-'}</td>
                  <td className="px-3 py-2.5">{AI_ENGINE_LABELS[b.ai_mode] || b.ai_mode}</td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap font-mono">
                    <span className="text-emerald-700">{b.inserted_count}</span> /{' '}
                    <span className="text-sky-700">{b.filled_count}</span> /{' '}
                    <span className="text-slate-500">{b.skipped_count}</span> /{' '}
                    <span className="text-amber-700">{b.protected_count}</span>
                  </td>
                  <td className="px-5 py-2.5 text-right whitespace-nowrap">
                    {b.template_file_name ? (
                      <a
                        href={`/api/import/batches/${b.id}/template`}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-indigo-200 bg-indigo-50 text-indigo-700 text-[13px] hover:bg-indigo-100"
                      >
                        <Download className="w-3 h-3" /> 下载模板
                      </a>
                    ) : (
                      <span className="text-slate-300">-</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 管理员 AI 模型配置弹窗 */}
      {aiModalOpen && isAdmin && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-lg shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2 font-semibold text-sm text-slate-900">
                <Settings2 className="w-4 h-4 text-indigo-600" /> AI 服务商与模型配置
              </div>
              <button onClick={() => setAiModalOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3.5 text-xs">
              <label className="flex items-center justify-between">
                <span className="font-medium text-slate-700">启用 AI 智能字段识别与分类</span>
                <input
                  type="checkbox"
                  checked={aiForm.enabled}
                  onChange={(e) => setAiForm({ ...aiForm, enabled: e.target.checked })}
                  className="rounded border-slate-300"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-slate-600">接口协议类型</span>
                <select
                  value={aiForm.provider_type}
                  onChange={(e) => {
                    const nextType = e.target.value as AiProviderType;
                    setAiForm({
                      ...aiForm,
                      provider_type: nextType,
                      model:
                        nextType === 'gemini'
                          ? 'gemini-3.5-flash-lite'
                          : nextType === 'openai_compatible'
                            ? 'deepseek-chat'
                            : aiForm.model,
                    });
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="gemini">Google Gemini（官方 SDK，推荐）</option>
                  <option value="openai_compatible">OpenAI 兼容接口（DeepSeek / 通义 / 智谱 / vLLM）</option>
                  <option value="custom_http">自定义 HTTP JSON 接口</option>
                </select>
              </label>

              {aiForm.provider_type !== 'gemini' && (
                <label className="block space-y-1">
                  <span className="text-slate-600">Base URL / Endpoint</span>
                  <input
                    value={aiForm.base_url}
                    onChange={(e) => setAiForm({ ...aiForm, base_url: e.target.value })}
                    placeholder={
                      aiForm.provider_type === 'openai_compatible'
                        ? 'https://api.deepseek.com/v1'
                        : 'https://your-service.example.com/classify'
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </label>
              )}

              <label className="block space-y-1">
                <span className="text-slate-600">
                  API Key
                  {aiConfig?.has_api_key && (
                    <span className="ml-2 text-emerald-700 font-mono">
                      已配置：{aiConfig.api_key_masked}（留空则保留原密钥）
                    </span>
                  )}
                </span>
                <input
                  type="password"
                  value={aiForm.api_key}
                  onChange={(e) => setAiForm({ ...aiForm, api_key: e.target.value })}
                  placeholder="输入新的 API Key（仅加密/服务端保存，不在前端明文回显）"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-slate-600">模型名称</span>
                  <input
                    value={aiForm.model}
                    onChange={(e) => setAiForm({ ...aiForm, model: e.target.value })}
                    placeholder="gemini-3.5-flash-lite"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-slate-600">超时时间 (ms)</span>
                  <input
                    type="number"
                    min={3000}
                    max={120000}
                    value={aiForm.timeout_ms}
                    onChange={(e) => setAiForm({ ...aiForm, timeout_ms: Number(e.target.value) || 25000 })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-slate-600">补充业务 Prompt（可选，用于自定义打标口径）</span>
                <textarea
                  rows={2}
                  value={aiForm.custom_prompt}
                  onChange={(e) => setAiForm({ ...aiForm, custom_prompt: e.target.value })}
                  placeholder="例如：备注含「急需/约演示/要报价」优先标为高意向..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200"
                />
              </label>

              {testResult && (
                <div
                  className={`p-3 rounded-lg border text-xs ${
                    testResult.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  {testResult.ok
                    ? `✅ 连通性正常！模型 ${testResult.model} 响应耗时 ${testResult.latency_ms}ms`
                    : `❌ 连接失败（${testResult.latency_ms}ms）：${testResult.error_summary || '未知错误'}`}
                </div>
              )}
            </div>
            <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex items-center justify-between">
              <button
                onClick={handleTestAi}
                disabled={testingAi}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                {testingAi ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <PlugZap className="w-3.5 h-3.5" />}
                测试连通性
              </button>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setAiModalOpen(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-600"
                >
                  取消
                </button>
                <button
                  onClick={handleSaveAi}
                  disabled={savingAi}
                  className="px-4 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 disabled:opacity-50"
                >
                  {savingAi ? '保存中...' : '保存配置'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
