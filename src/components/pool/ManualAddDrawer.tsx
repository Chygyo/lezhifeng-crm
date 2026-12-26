'use client';

import { useEffect, useState } from 'react';
import { X, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { IntendedProductTagPicker } from '@/components/IntendedProductTags';
import { REGION_OPTIONS } from '@/lib/china-regions';
import { ENTITY_TYPES, LEAD_SOURCES, POOL_STATUS_LABELS, type AppRole, type CustomerPool, type DedupeResult } from '@/lib/types';

interface Props {
  open: boolean;
  pools: CustomerPool[];
  uploadablePools?: CustomerPool[];
  userRole?: AppRole;
  defaultPoolId: string;
  canSelfClaim: boolean;
  onClose: () => void;
  onCreated: (mode: 'pool' | 'self_claim') => void;
}

export function ManualAddDrawer({ open, pools, uploadablePools, userRole, defaultPoolId, canSelfClaim, onClose, onCreated }: Props) {
  const poolOptionsForMode = (m: 'pool' | 'self_claim') => (m === 'pool' && uploadablePools ? uploadablePools : pools);
  const [poolId, setPoolId] = useState(defaultPoolId);
  const [mode, setMode] = useState<'pool' | 'self_claim'>('pool');
  const [companyName, setCompanyName] = useState('');
  const [creditCode, setCreditCode] = useState('');
  const [entityType, setEntityType] = useState<string>('持证代账机构');
  const [intendedProducts, setIntendedProducts] = useState<string[]>(['乐智蜂基础版']);
  const [tier, setTier] = useState<'A' | 'B' | 'C' | 'D' | ''>('');
  const [province, setProvince] = useState('福建省');
  const [city, setCity] = useState('泉州市');
  const [district, setDistrict] = useState('丰泽区');
  const [leadSource, setLeadSource] = useState('手工录入');
  const [contactName, setContactName] = useState('');
  const [contactRole, setContactRole] = useState('老板');
  const [contactPhone, setContactPhone] = useState('');
  const [dedupe, setDedupe] = useState<DedupeResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const visiblePoolOptions = poolOptionsForMode(mode);

  useEffect(() => {
    const opts = poolOptionsForMode(mode);
    if (defaultPoolId && opts.some((p) => p.id === defaultPoolId)) {
      setPoolId(defaultPoolId);
    } else if (opts[0]) {
      setPoolId(opts[0].id);
    }
  }, [defaultPoolId, mode, pools, uploadablePools]);

  useEffect(() => {
    if (!open) return;
    if (!companyName.trim() && !creditCode.trim() && !contactPhone.trim()) {
      setDedupe(null);
      return;
    }
    const timer = setTimeout(async () => {
      const res = await fetch('/api/customers/dedupe-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          company_name: companyName.trim() || null,
          credit_code: creditCode.trim() || null,
          phone: contactPhone.trim() || null,
        }),
      });
      if (res.ok) {
        setDedupe((await res.json()) as DedupeResult);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [open, companyName, creditCode, contactPhone]);

  if (!open) return null;

  const cities = Object.keys(REGION_OPTIONS[province] ?? {});
  const districts = REGION_OPTIONS[province]?.[city] ?? [];

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/customers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pool_id: poolId,
          mode,
          company_name: companyName,
          credit_code: creditCode || null,
          entity_type: entityType,
          intended_products: intendedProducts,
          tier: tier || null,
          province,
          city,
          district,
          lead_source: leadSource,
          contact_name: contactName || null,
          contact_role: contactRole || null,
          contact_phone: contactPhone || null,
        }),
      });
      const json = (await res.json()) as { message?: string };
      if (!res.ok) {
        setError(json.message || '提交失败');
        return;
      }
      setCompanyName('');
      setCreditCode('');
      setIntendedProducts(['乐智蜂基础版']);
      setContactName('');
      setContactPhone('');
      setDedupe(null);
      onCreated(mode);
      onClose();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-slate-900/30" onClick={onClose} />
      <form onSubmit={handleSubmit} className="relative z-10 w-full max-w-xl bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <h2 className="font-semibold text-base text-slate-900">手工新增客户（实时查重）</h2>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">{error}</div>
          )}

          {/* 实时查重提示 */}
          {dedupe && dedupe.matches.length > 0 && (
            <div
              className={`p-3 rounded-lg border text-xs space-y-1.5 ${
                dedupe.has_exact_match
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : 'bg-amber-50 border-amber-200 text-amber-800'
              }`}
            >
              <div className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                {dedupe.has_exact_match ? '发现精确重复客户，禁止重复建档' : '发现疑似重复客户，请核实后录入'}
              </div>
              {dedupe.matches.map((m) => (
                <div key={m.customer_id} className="pl-5 text-[13px]">
                  · {m.company_name}（{POOL_STATUS_LABELS[m.pool_status]}
                  {m.owner_name ? `，负责人：${m.owner_name}` : ''}）— {m.match_reason}
                </div>
              ))}
            </div>
          )}
          {dedupe && dedupe.matches.length === 0 && (companyName.length >= 4 || creditCode.length >= 10) && (
            <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" /> 未检测到重复客户，可安全录入。
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">放入方式</label>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as 'pool' | 'self_claim')}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white"
              >
                <option value="pool">
                  {userRole === 'sales_manager' ? '放入本团队专属客户池' : '放入公共客户池（全员可见）'}
                </option>
                {canSelfClaim && <option value="self_claim">直接加入我的客户库（占额）</option>}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">目标分池</label>
              <select
                value={poolId}
                onChange={(e) => setPoolId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white"
              >
                {visiblePoolOptions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.team_id ? `[团队池] ${p.name}` : `[公司池] ${p.name}`}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {mode === 'pool' && userRole === 'sales_manager' && (
            <div className="p-2.5 rounded-lg bg-violet-50 border border-violet-200 text-[13px] text-violet-800">
              权限说明：销售主管录入线索仅限放入本团队专属客户池，不可上传至公司公共客户池（老板/管理员可查看全部团队池）。
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">企业名称 *</label>
            <input
              required
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              placeholder="例如：泉州丰泽新星代理记账有限公司"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">统一社会信用代码（建议填写）</label>
            <input
              value={creditCode}
              onChange={(e) => setCreditCode(e.target.value)}
              placeholder="18位信用代码，系统强制唯一去重"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 font-mono"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">主体类型</label>
              <select value={entityType} onChange={(e) => setEntityType(e.target.value)} className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 bg-white">
                {ENTITY_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">意向度等级</label>
              <select value={tier} onChange={(e) => setTier(e.target.value as 'A' | 'B' | 'C' | 'D' | '')} className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 bg-white">
                <option value="">未评估</option>
                <option value="A">高意向</option>
                <option value="B">中意向</option>
                <option value="C">低意向</option>
                <option value="D">无意向</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1.5">意向产品标签（可多选，支持自定义添加）</label>
            <IntendedProductTagPicker value={intendedProducts} onChange={setIntendedProducts} />
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">省</label>
              <select
                value={province}
                onChange={(e) => {
                  const np = e.target.value;
                  setProvince(np);
                  const nc = Object.keys(REGION_OPTIONS[np] ?? {})[0] ?? '';
                  setCity(nc);
                  setDistrict(REGION_OPTIONS[np]?.[nc]?.[0] ?? '');
                }}
                className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 bg-white"
              >
                {Object.keys(REGION_OPTIONS).map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">市</label>
              <select
                value={city}
                onChange={(e) => {
                  const nc = e.target.value;
                  setCity(nc);
                  setDistrict(REGION_OPTIONS[province]?.[nc]?.[0] ?? '');
                }}
                className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 bg-white"
              >
                {cities.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">区县</label>
              <select value={district} onChange={(e) => setDistrict(e.target.value)} className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 bg-white">
                {districts.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 space-y-3">
            <div className="text-xs font-semibold text-slate-700">主联系人与来源</div>
            <div className="grid grid-cols-2 gap-3">
              <input value={contactName} onChange={(e) => setContactName(e.target.value)} placeholder="联系人姓名" className="px-3 py-2 text-sm rounded-lg border border-slate-200" />
              <input value={contactRole} onChange={(e) => setContactRole(e.target.value)} placeholder="岗位（老板/财务/开票人）" className="px-3 py-2 text-sm rounded-lg border border-slate-200" />
              <input value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} placeholder="手机号" className="px-3 py-2 text-sm rounded-lg border border-slate-200 font-mono" />
              <select value={leadSource} onChange={(e) => setLeadSource(e.target.value)} className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 bg-white">
                {LEAD_SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          </div>
        </div>

        <div className="px-6 py-4 border-t border-slate-100 bg-slate-50 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm rounded-lg border border-slate-200 bg-white text-slate-700">
            取消
          </button>
          <button
            type="submit"
            disabled={submitting || Boolean(dedupe?.has_exact_match)}
            className="px-4 py-2 text-sm font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-45"
          >
            {submitting ? '保存中...' : '确认录入'}
          </button>
        </div>
      </form>
    </div>
  );
}
