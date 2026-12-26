'use client';

import Link from 'next/link';
import { CheckCircle2, AlertCircle, X } from 'lucide-react';
import { formatDateTime } from '@/lib/mask';
import type { BatchActionResult } from '@/lib/types';

export function ClaimResultModal({
  result,
  onClose,
}: {
  result: BatchActionResult | null;
  onClose: () => void;
}) {
  if (!result) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-slate-900/35" onClick={onClose} />
      <div className="relative z-10 w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <h3 className="font-semibold text-base text-slate-900">认领结果汇总</h3>
          <button onClick={onClose} className="p-1 rounded-lg text-slate-400 hover:bg-slate-100">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 py-5 space-y-4 max-h-[65vh] overflow-y-auto">
          <div className="grid grid-cols-3 gap-3 text-center">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
              <div className="text-xl font-bold text-slate-800">{result.summary.requested}</div>
              <div className="text-xs text-slate-500">本次提交</div>
            </div>
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-100">
              <div className="text-xl font-bold text-emerald-700">{result.summary.succeeded}</div>
              <div className="text-xs text-emerald-700">成功入我库</div>
            </div>
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-100">
              <div className="text-xl font-bold text-rose-700">{result.summary.failed}</div>
              <div className="text-xs text-rose-700">未能认领</div>
            </div>
          </div>

          {result.succeeded.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-emerald-700 flex items-center gap-1">
                <CheckCircle2 className="w-4 h-4" /> 已加入「我的客户库」（可查看完整手机号）
              </div>
              <ul className="space-y-1 bg-emerald-50/50 border border-emerald-100 rounded-lg p-3 text-xs text-emerald-900">
                {result.succeeded.map((s) => (
                  <li key={s.customer_id}>· {s.company_name}</li>
                ))}
              </ul>
            </div>
          )}

          {result.failed.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-rose-700 flex items-center gap-1">
                <AlertCircle className="w-4 h-4" /> 未能认领明细
              </div>
              <ul className="space-y-1.5 bg-rose-50/50 border border-rose-100 rounded-lg p-3 text-xs text-rose-900">
                {result.failed.map((f) => (
                  <li key={f.customer_id} className="flex flex-col">
                    <span className="font-medium">{f.company_name || f.customer_id}</span>
                    <span className="text-[13px] text-rose-700">
                      {f.message}
                      {f.cooldown_until ? `（解禁：${formatDateTime(f.cooldown_until)}）` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-100 bg-slate-50 flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2 text-sm rounded-lg border border-slate-200 bg-white text-slate-700">
            留在客户池
          </button>
          {result.summary.succeeded > 0 && (
            <Link
              href="/my-customers"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700"
            >
              前往我的客户库跟进
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
