'use client';

import { useEffect, useState } from 'react';
import { X, MessageSquarePlus } from 'lucide-react';
import {
  FOLLOW_TYPE_LABELS,
  TIER_LABELS,
  TIER_ORDER,
  type CustomerTier,
  type FollowType,
  type MyCustomerItem,
} from '@/lib/types';

interface Props {
  customer: MyCustomerItem | null;
  onClose: () => void;
  onSaved: () => void;
}

export function FollowupDrawer({ customer, onClose, onSaved }: Props) {
  const [followType, setFollowType] = useState<FollowType>('phone');
  const [content, setContent] = useState('');
  const [nextFollowAt, setNextFollowAt] = useState('');
  const [isPublic, setIsPublic] = useState(false);
  const [tier, setTier] = useState<CustomerTier | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setTier(customer?.tier ?? null);
  }, [customer?.id, customer?.tier]);

  if (!customer) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!customer) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch(`/api/my-customers/${customer.id}/followups`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          follow_type: followType,
          content,
          next_follow_at: nextFollowAt ? new Date(nextFollowAt).toISOString() : null,
          is_public_summary: isPublic,
          tier,
        }),
      });
      const json = (await res.json()) as { message?: string };
      if (!res.ok) {
        setError(json.message || '提交跟进失败');
        return;
      }
      setContent('');
      setNextFollowAt('');
      setIsPublic(false);
      onSaved();
      onClose();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-slate-900/30" onClick={onClose} />
      <form onSubmit={handleSubmit} className="relative z-10 w-full max-w-lg bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <MessageSquarePlus className="w-5 h-5 text-indigo-600 shrink-0" />
            <h3 className="font-semibold text-base text-slate-900 truncate">写跟进记录</h3>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded-lg text-slate-400 hover:bg-slate-100">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200/80 text-xs">
            <div className="font-semibold text-slate-800">{customer.company_name}</div>
            <div className="text-slate-500 mt-1">
              联系人：{customer.primary_contact?.name || '-'} · {customer.primary_contact?.phone || '无号码'}
            </div>
            <div className="text-indigo-600 mt-1">
              提交跟进后将自动重置回收倒计时并清除即将掉海预警。
            </div>
          </div>

          {error && <div className="p-3 rounded-lg bg-rose-50 text-xs text-rose-700 border border-rose-200">{error}</div>}

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">跟进方式</label>
            <div className="grid grid-cols-3 gap-2">
              {(Object.keys(FOLLOW_TYPE_LABELS) as FollowType[]).map((t) => (
                <button
                  type="button"
                  key={t}
                  onClick={() => setFollowType(t)}
                  className={`px-2 py-1.5 rounded-lg text-xs border transition-colors ${
                    followType === t
                      ? 'bg-indigo-50 border-indigo-300 text-indigo-700 font-medium'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {FOLLOW_TYPE_LABELS[t]}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1.5">更新客户意向度（随跟进保存）</label>
            <div className="flex flex-wrap gap-1.5">
              {([null, ...TIER_ORDER] as Array<CustomerTier | null>).map((t) => {
                const active = tier === t;
                const activeCls =
                  t === 'A'
                    ? 'bg-rose-50 border-rose-300 text-rose-700 font-semibold'
                    : t === 'B'
                      ? 'bg-amber-50 border-amber-300 text-amber-700 font-semibold'
                      : t === 'C'
                        ? 'bg-sky-50 border-sky-300 text-sky-700 font-semibold'
                        : t === 'D'
                          ? 'bg-slate-200 border-slate-400 text-slate-800 font-semibold'
                          : 'bg-indigo-50 border-indigo-300 text-indigo-700 font-semibold';
                return (
                  <button
                    type="button"
                    key={t ?? 'none'}
                    onClick={() => setTier(t)}
                    className={`px-2.5 py-1 rounded-full text-xs border transition-colors ${
                      active ? activeCls : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {t ? TIER_LABELS[t] : '未评估'}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">跟进内容 *</label>
            <textarea
              required
              rows={5}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="记录本次沟通结果、客户痛点、关键决策人反馈与下一步动作..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 resize-none focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">下次跟进时间（可选）</label>
            <input
              type="datetime-local"
              value={nextFollowAt}
              onChange={(e) => setNextFollowAt(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
            />
          </div>

          <label className="flex items-start gap-2 text-xs text-slate-600 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={isPublic}
              onChange={(e) => setIsPublic(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-indigo-600"
            />
            <span>设为公开摘要（如果客户后续退回公海，其他同事可在预览抽屉中看到此条脱敏背景）</span>
          </label>
        </div>

        <div className="px-6 py-4 border-t border-slate-100 bg-slate-50 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm rounded-lg border border-slate-200 bg-white text-slate-700">
            取消
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 text-sm font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {submitting ? '保存中...' : '保存跟进并保活'}
          </button>
        </div>
      </form>
    </div>
  );
}
