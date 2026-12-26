'use client';

import { useEffect, useState } from 'react';
import { Bot, Loader2, Play, X } from 'lucide-react';
import {
  OUTBOUND_HIGH_INTENT_ACTION_LABELS,
  type CustomerPool,
  type OutboundHighIntentAction,
  type OutboundScript,
} from '@/lib/types';

interface PreviewStats {
  total_matched: number;
  excluded_no_phone: number;
  excluded_dnc: number;
  excluded_cooldown: number;
  valid_count: number;
  sample: Array<{ customer_id: string; company_name: string; contact_name: string | null; phone_masked: string; pool_name: string }>;
}

interface OutboundCampaignModalProps {
  initialCustomerIds?: string[];
  initialPoolId?: string | null;
  pools: CustomerPool[];
  scripts: OutboundScript[];
  assigneeOptions?: Array<{ id: string; full_name: string }>;
  onClose: () => void;
  onCreated: (info: { campaignId: string; warning?: string | null }) => void;
}

export function OutboundCampaignModal({
  initialCustomerIds = [],
  initialPoolId = null,
  pools,
  scripts,
  assigneeOptions = [],
  onClose,
  onCreated,
}: OutboundCampaignModalProps) {
  const useExplicit = initialCustomerIds.length > 0;
  const [name, setName] = useState(
    useExplicit
      ? `公海勾选 AI 外呼任务 (${initialCustomerIds.length}家)`
      : `AI 公海扫盘筛选任务 ${new Date().toISOString().slice(5, 10)}`,
  );
  const [poolId, setPoolId] = useState(initialPoolId || pools[0]?.id || '');
  const [scriptId, setScriptId] = useState(scripts[0]?.id || '');
  const [tier, setTier] = useState('');
  const [maxRetry, setMaxRetry] = useState(1);
  const [highIntentAction, setHighIntentAction] = useState<OutboundHighIntentAction>('pool_only');
  const [assigneeId, setAssigneeId] = useState(assigneeOptions[0]?.id || '');
  const [autoArchiveInvalid, setAutoArchiveInvalid] = useState(false);
  const [autoStart, setAutoStart] = useState(false);

  const [preview, setPreview] = useState<PreviewStats | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadPreview = async () => {
    setPreviewing(true);
    setError(null);
    try {
      const res = await fetch('/api/outbound/campaigns/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          useExplicit
            ? { customer_ids: initialCustomerIds }
            : { pool_id: poolId || null, tier: tier || undefined },
        ),
      });
      const json = (await res.json().catch(() => ({}))) as PreviewStats & { message?: string };
      if (!res.ok) {
        setError(json.message || '预览筛选名单失败');
        setPreview(null);
        return;
      }
      setPreview(json);
    } finally {
      setPreviewing(false);
    }
  };

  useEffect(() => {
    void loadPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poolId, tier]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!preview || preview.valid_count === 0) {
      setError('当前没有可外呼的有效客户号码');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/outbound/campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          pool_id: useExplicit ? null : poolId || null,
          customer_ids: useExplicit ? initialCustomerIds : undefined,
          tier: !useExplicit && tier ? tier : undefined,
          script_id: scriptId || null,
          max_retry_count: maxRetry,
          high_intent_action: highIntentAction,
          high_intent_assignee_id: highIntentAction !== 'pool_only' ? assigneeId || null : null,
          auto_archive_invalid: autoArchiveInvalid,
          auto_start: autoStart,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        campaign?: { id: string };
        start_warning?: string | null;
        message?: string;
      };
      if (!res.ok || !json.campaign) {
        setError(json.message || '创建任务失败');
        return;
      }
      onCreated({ campaignId: json.campaign.id, warning: json.start_warning });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-slate-900/40" onClick={onClose} />
      <form
        onSubmit={handleSubmit}
        className="relative z-10 w-full max-w-2xl max-h-[90vh] bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#eef5ff] text-[#2573e8] flex items-center justify-center">
              <Bot className="w-4 h-4" />
            </div>
            <div>
              <div className="text-sm font-bold text-slate-900">新建 AI 机器人扫公海任务</div>
              <div className="text-xs text-slate-500">自动过滤无号码、免打扰黑名单（DNC）及冷却期内已呼客户</div>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 sm:col-span-2">
              <span className="font-medium text-slate-700">任务名称 *</span>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm"
              />
            </label>

            {!useExplicit && (
              <>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">目标公海/团队池</span>
                  <select
                    value={poolId}
                    onChange={(e) => setPoolId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="">全部可见客户池</option>
                    {pools.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">仅筛选意向等级</span>
                  <select
                    value={tier}
                    onChange={(e) => setTier(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="">不限等级（全扫）</option>
                    <option value="A">高意向（A）</option>
                    <option value="B">中意向（B）</option>
                    <option value="C">低意向（C）</option>
                  </select>
                </label>
              </>
            )}

            <label className="space-y-1 sm:col-span-2">
              <span className="font-medium text-slate-700">AI 话术 SOP 模板</span>
              <select
                value={scriptId}
                onChange={(e) => setScriptId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white"
              >
                {scripts.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}（主推：{s.target_product || '通用'}）
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* 过滤预览统计 */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-700">待外呼名单自动过滤预览</span>
              {previewing && <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />}
            </div>
            {preview && (
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center">
                <div className="bg-white rounded-lg border border-slate-100 p-2">
                  <div className="text-[11px] text-slate-400">匹配总数</div>
                  <div className="text-base font-bold text-slate-800">{preview.total_matched}</div>
                </div>
                <div className="bg-white rounded-lg border border-slate-100 p-2">
                  <div className="text-[11px] text-slate-400">无电话剔除</div>
                  <div className="text-base font-bold text-slate-500">{preview.excluded_no_phone}</div>
                </div>
                <div className="bg-white rounded-lg border border-slate-100 p-2">
                  <div className="text-[11px] text-slate-400">DNC 黑名单</div>
                  <div className="text-base font-bold text-rose-600">{preview.excluded_dnc}</div>
                </div>
                <div className="bg-white rounded-lg border border-slate-100 p-2">
                  <div className="text-[11px] text-slate-400">冷却期剔除</div>
                  <div className="text-base font-bold text-amber-600">{preview.excluded_cooldown}</div>
                </div>
                <div className="bg-[#eef5ff] rounded-lg border border-[#bdd8ff] p-2">
                  <div className="text-[11px] text-[#2573e8]">实际可呼</div>
                  <div className="text-base font-bold text-[#1e40af]">{preview.valid_count}</div>
                </div>
              </div>
            )}
          </div>

          {/* 策略配置 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="font-medium text-slate-700">未接自动重呼次数</span>
              <select
                value={maxRetry}
                onChange={(e) => setMaxRetry(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white"
              >
                <option value={0}>不重呼</option>
                <option value={1}>重呼 1 次</option>
                <option value={2}>重呼 2 次</option>
                <option value={3}>重呼 3 次</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">AI 筛出 A/B 高意向后</span>
              <select
                value={highIntentAction}
                onChange={(e) => setHighIntentAction(e.target.value as OutboundHighIntentAction)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white"
              >
                {(Object.keys(OUTBOUND_HIGH_INTENT_ACTION_LABELS) as OutboundHighIntentAction[]).map((k) => (
                  <option key={k} value={k}>{OUTBOUND_HIGH_INTENT_ACTION_LABELS[k]}</option>
                ))}
              </select>
            </label>
            {highIntentAction !== 'pool_only' && assigneeOptions.length > 0 && (
              <label className="space-y-1 sm:col-span-2">
                <span className="font-medium text-slate-700">承接销售 / 负责人</span>
                <select
                  value={assigneeId}
                  onChange={(e) => setAssigneeId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  {assigneeOptions.map((u) => (
                    <option key={u.id} value={u.id}>{u.full_name}</option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <div className="flex flex-wrap gap-5 pt-1 text-slate-600">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={autoArchiveInvalid}
                onChange={(e) => setAutoArchiveInvalid(e.target.checked)}
                className="rounded border-slate-300"
              />
              检测为空号/停机时自动移入无效归档（默认仅打标）
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-[#2573e8] font-medium">
              <input
                type="checkbox"
                checked={autoStart}
                onChange={(e) => setAutoStart(e.target.checked)}
                className="rounded border-[#3f8cff]"
              />
              创建后立即尝试下发启动
            </label>
          </div>

          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700">{error}</div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/50 flex justify-end gap-2 text-xs">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-slate-200 bg-white text-slate-700">
            取消
          </button>
          <button
            type="submit"
            disabled={submitting || !preview || preview.valid_count === 0}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-[#3f8cff] text-white font-semibold hover:bg-[#2573e8] disabled:opacity-50"
          >
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
            确认创建任务（{preview?.valid_count ?? 0} 户）
          </button>
        </div>
      </form>
    </div>
  );
}
