'use client';

import { useState } from 'react';
import { X, AlertTriangle } from 'lucide-react';
import type { MyCustomerItem } from '@/lib/types';

const QUICK_REASONS = ['暂无明确需求', '多次联系不上', '区域或主体不匹配', '当前精力有限先释放'];

export function ReleaseModal({
  customers,
  onClose,
  onReleased,
}: {
  customers: MyCustomerItem[];
  onClose: () => void;
  onReleased: (count: number) => void;
}) {
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (customers.length === 0) return null;

  async function handleRelease() {
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/pool/release', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customer_ids: customers.map((c) => c.id), reason }),
      });
      const json = (await res.json()) as {
        message?: string;
        summary?: { succeeded: number };
        failed?: Array<{ message: string }>;
      };
      if (!res.ok) {
        setError(json.message || '释放失败');
        return;
      }
      if ((json.summary?.succeeded ?? 0) === 0 && json.failed && json.failed.length > 0) {
        setError(json.failed[0].message);
        return;
      }
      setReason('');
      onReleased(json.summary?.succeeded ?? 0);
      onClose();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-slate-900/35" onClick={onClose} />
      <div className="relative z-10 w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <h3 className="font-semibold text-base text-slate-900">
            {customers.length === 1 ? '释放客户回公共客户池' : `批量释放 ${customers.length} 家客户回公海`}
          </h3>
          <button onClick={onClose} className="p-1 rounded-lg text-slate-400 hover:bg-slate-100">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 py-5 space-y-4">
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
            <div>
              即将释放{' '}
              <span className="font-semibold">
                {customers.length === 1 ? customers[0].company_name : `${customers[0].company_name} 等 ${customers.length} 家客户`}
              </span>
              。释放后冷却期内本人将无法再次认领（其他同事可正常认领）。
            </div>
          </div>

          {error && <div className="p-2.5 rounded-lg bg-rose-50 text-xs text-rose-700 border border-rose-200">{error}</div>}

          <div className="flex flex-wrap gap-1.5">
            {QUICK_REASONS.map((r) => (
              <button
                type="button"
                key={r}
                onClick={() => setReason(r)}
                className="px-2.5 py-1 text-xs rounded-full border border-slate-200 bg-slate-50 hover:bg-indigo-50 hover:border-indigo-200 text-slate-700"
              >
                {r}
              </button>
            ))}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">释放原因（必填）</label>
            <textarea
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="请简要说明退回原因，便于后续同事高效接手..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
            />
          </div>
        </div>

        <div className="px-6 py-4 border-t border-slate-100 bg-slate-50 flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2 text-sm rounded-lg border border-slate-200 bg-white text-slate-700">
            取消
          </button>
          <button
            disabled={submitting || reason.trim().length < 2}
            onClick={handleRelease}
            className="px-4 py-2 text-sm font-medium rounded-lg bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-45"
          >
            {submitting ? '释放中...' : '确认释放回池'}
          </button>
        </div>
      </div>
    </div>
  );
}
