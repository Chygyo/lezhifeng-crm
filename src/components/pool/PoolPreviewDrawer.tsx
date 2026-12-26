'use client';

import { useEffect, useState } from 'react';
import { X, Building2, ShieldAlert, Sparkles, Phone, History, UserPlus, Clock, Trash2 } from 'lucide-react';
import { getProductTagClass } from '@/components/IntendedProductTags';
import { formatDateTime } from '@/lib/mask';
import {
  ACTION_LABELS,
  formatTierLabel,
  POOL_STATUS_LABELS,
  TIER_LABELS,
  TIER_ORDER,
  type CustomerFollowup,
  type CustomerPoolLog,
  type CustomerTier,
  type PoolCustomerItem,
} from '@/lib/types';

interface Props {
  customerId: string | null;
  onClose: () => void;
  onClaim: (id: string) => Promise<void>;
  canDelete?: boolean;
  onDelete?: (item: PoolCustomerItem) => void;
  canEditTier?: boolean;
  onTierUpdated?: () => void;
}

export function PoolPreviewDrawer({
  customerId,
  onClose,
  onClaim,
  canDelete = false,
  onDelete,
  canEditTier = false,
  onTierUpdated,
}: Props) {
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<{
    customer: PoolCustomerItem;
    public_followups: CustomerFollowup[];
    recent_logs: CustomerPoolLog[];
  } | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [tierMsg, setTierMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!customerId) {
      setData(null);
      return;
    }
    setLoading(true);
    fetch(`/api/pool/customers/${customerId}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => setData(json))
      .finally(() => setLoading(false));
  }, [customerId]);

  if (!customerId) return null;

  const cust = data?.customer;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-slate-900/30 backdrop-blur-[1px]" onClick={onClose} />
      <div className="relative z-10 w-full max-w-xl bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <Building2 className="w-5 h-5 text-indigo-600 shrink-0" />
            <h2 className="font-semibold text-base text-slate-900 truncate">
              {cust?.company_name || '客户档案预览'}
            </h2>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {loading || !cust ? (
            <div className="text-sm text-slate-400 py-12 text-center">加载客户详情中...</div>
          ) : (
            <>
              {/* 基础标签与状态 */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-indigo-50 text-indigo-700 border border-indigo-100">
                  {POOL_STATUS_LABELS[cust.pool_status]}
                </span>
                {canEditTier ? (
                  <select
                    value={cust.tier ?? ''}
                    onChange={async (e) => {
                      const nextTier = e.target.value ? (e.target.value as CustomerTier) : null;
                      const res = await fetch(`/api/customers/${cust.id}`, {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ tier: nextTier }),
                      });
                      if (res.ok) {
                        setData((prev) =>
                          prev ? { ...prev, customer: { ...prev.customer, tier: nextTier } } : prev,
                        );
                        setTierMsg(`已更新为「${formatTierLabel(nextTier)}」`);
                        setTimeout(() => setTierMsg(null), 2000);
                        onTierUpdated?.();
                      } else {
                        const json = (await res.json().catch(() => ({}))) as { message?: string };
                        setTierMsg(json.message || '更新失败');
                        setTimeout(() => setTierMsg(null), 2400);
                      }
                    }}
                    title="点击直接修改客户意向度等级"
                    className={`select-pill pl-2.5 py-0.5 rounded-full text-xs font-semibold border cursor-pointer focus:outline-none focus:ring-1 focus:ring-indigo-400 ${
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
                        ? 'bg-rose-50 text-rose-700 border border-rose-100'
                        : cust.tier === 'B'
                          ? 'bg-amber-50 text-amber-700 border border-amber-100'
                          : cust.tier === 'C'
                            ? 'bg-sky-50 text-sky-700 border border-sky-100'
                            : cust.tier === 'D'
                              ? 'bg-slate-100 text-slate-600'
                              : 'bg-slate-50 text-slate-400'
                    }`}
                  >
                    {formatTierLabel(cust.tier)}
                  </span>
                )}
                {tierMsg && <span className="text-[13px] text-emerald-600 font-medium">{tierMsg}</span>}
                <span className="px-2 py-0.5 rounded-full text-xs bg-slate-100 text-slate-600">
                  {cust.pool_name}
                </span>
                {cust.reclaim_count > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-xs bg-orange-50 text-orange-700 border border-orange-100">
                    历史退回 {cust.reclaim_count} 次
                  </span>
                )}
              </div>

              {/* 冷却期/归属提示 */}
              {cust.owner_name && cust.pool_status !== 'in_pool' && (
                <div className="flex items-start gap-2.5 p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">
                  <ShieldAlert className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                  <div>
                    当前由 <span className="font-semibold">{cust.owner_name}</span> 跟进中，不可重复认领。
                  </div>
                </div>
              )}
              {cust.in_cooldown && cust.cooldown_until && (
                <div className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
                  <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    冷却期内，暂不可由本人重复认领（解禁时间：{formatDateTime(cust.cooldown_until)}）。
                  </div>
                </div>
              )}

              {/* 关键信息网格 */}
              <div className="grid grid-cols-2 gap-3.5 text-sm bg-slate-50/80 rounded-xl p-4 border border-slate-100">
                <div>
                  <div className="text-[13px] text-slate-400">统一社会信用代码</div>
                  <div className="font-mono text-xs text-slate-800 mt-0.5 break-all">
                    {cust.credit_code || '待补全'}
                  </div>
                </div>
                <div>
                  <div className="text-[13px] text-slate-400">主体 / 纳税人</div>
                  <div className="text-xs text-slate-800 mt-0.5">
                    {cust.entity_type || '-'} · {cust.taxpayer_type || '-'}
                  </div>
                </div>
                <div>
                  <div className="text-[13px] text-slate-400">所在地区</div>
                  <div className="text-xs text-slate-800 mt-0.5">
                    {[cust.province, cust.city, cust.district].filter(Boolean).join(' / ') || '-'}
                  </div>
                </div>
                <div>
                  <div className="text-[13px] text-slate-400">线索来源</div>
                  <div className="text-xs text-slate-800 mt-0.5">{cust.lead_source || '-'}</div>
                </div>
                <div className="col-span-2 pt-2 border-t border-slate-200/70">
                  <div className="text-[13px] text-slate-400 mb-1 flex items-center gap-1">
                    <Phone className="w-3.5 h-3.5" /> 主联系人
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-800 font-medium">
                      {cust.primary_contact_name || '暂无联系人'}
                      {cust.primary_contact_role ? `（${cust.primary_contact_role}）` : ''}
                    </span>
                    <span className="font-mono text-slate-900">
                      {cust.primary_contact_phone || '无手机号'}
                      {cust.is_phone_masked && (
                        <span className="ml-1.5 text-[12px] px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-sans">
                          已脱敏
                        </span>
                      )}
                    </span>
                  </div>
                </div>
              </div>

              {/* AI 推荐依据与标签 */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-indigo-500" /> AI 画像与推荐意向
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {cust.intended_products.map((p) => (
                    <span key={p} className={`px-2 py-0.5 rounded-md border text-xs font-medium ${getProductTagClass(p)}`}>
                      {p}
                    </span>
                  ))}
                  {[...cust.ai_tags, ...cust.custom_tags].map((t) => (
                    <span key={t} className="px-2 py-0.5 rounded-md text-xs bg-slate-100 text-slate-600">
                      #{t}
                    </span>
                  ))}
                </div>
                {cust.ai_reason && (
                  <p className="text-xs text-slate-600 leading-relaxed bg-indigo-50/40 border border-indigo-100/70 rounded-lg p-3">
                    {cust.ai_reason}
                  </p>
                )}
              </div>

              {/* 前任公开跟进摘要 */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                  <History className="w-3.5 h-3.5 text-slate-500" /> 前任公开跟进摘要
                </div>
                {data.public_followups.length === 0 ? (
                  <div className="text-xs text-slate-400 bg-slate-50 rounded-lg p-3">暂无公开跟进摘要</div>
                ) : (
                  <div className="space-y-2">
                    {data.public_followups.map((fw) => (
                      <div key={fw.id} className="text-xs border border-slate-100 rounded-lg p-3 bg-white">
                        <div className="flex items-center justify-between text-[13px] text-slate-400 mb-1">
                          <span>{fw.author_name || '同事'}</span>
                          <span>{formatDateTime(fw.created_at)}</span>
                        </div>
                        <p className="text-slate-700 leading-relaxed">{fw.content}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 最近流转记录 */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700">最近流转轨迹</div>
                <div className="space-y-1.5">
                  {data.recent_logs.map((l) => (
                    <div key={l.id} className="flex items-center justify-between text-[13px] text-slate-500 py-1.5 border-b border-slate-100 last:border-0">
                      <div className="truncate pr-2">
                        <span className="font-medium text-slate-700">{ACTION_LABELS[l.action]}</span>
                        {l.reason ? ` · ${l.reason}` : ''}
                      </div>
                      <span className="shrink-0 text-slate-400">{formatDateTime(l.created_at)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>

        {/* 底部操作栏 */}
        {cust && (
          <div className="px-6 py-4 border-t border-slate-100 bg-slate-50 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                onClick={onClose}
                className="px-4 py-2 text-sm rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              >
                关闭
              </button>
              {canDelete && cust.pool_status === 'in_pool' && onDelete && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onDelete(cust);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                >
                  <Trash2 className="w-4 h-4" /> 删除客户
                </button>
              )}
            </div>
            <button
              disabled={!cust.can_claim || claiming}
              onClick={async () => {
                setClaiming(true);
                try {
                  await onClaim(cust.id);
                  onClose();
                } finally {
                  setClaiming(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <UserPlus className="w-4 h-4" />
              {cust.pool_status !== 'in_pool'
                ? '已被认领'
                : cust.in_cooldown
                  ? '冷却期内不可领'
                  : claiming
                    ? '认领中...'
                    : '立即加入我的客户库'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
