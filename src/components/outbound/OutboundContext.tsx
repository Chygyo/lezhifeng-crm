'use client';

import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Phone, PhoneCall, PhoneOff, Sparkles, X } from 'lucide-react';
import { cn } from '@/lib/mask';
import type { CallRecord } from '@/lib/types';

interface OutboundContextValue {
  activeCall: CallRecord | null;
  dialing: boolean;
  dialNotice: string | null;
  dialCustomer: (opts: { customer_id: string; contact_id?: string | null; company_name?: string }) => Promise<void>;
  clearNotice: () => void;
  closeFloatingBar: () => void;
}

const OutboundContext = createContext<OutboundContextValue>({
  activeCall: null,
  dialing: false,
  dialNotice: null,
  dialCustomer: async () => undefined,
  clearNotice: () => undefined,
  closeFloatingBar: () => undefined,
});

export function useOutbound() {
  return useContext(OutboundContext);
}

export function OutboundProvider({ children }: { children: React.ReactNode }) {
  const [activeCall, setActiveCall] = useState<CallRecord | null>(null);
  const [dialing, setDialing] = useState(false);
  const [dialNotice, setDialNotice] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [busyAction, setBusyAction] = useState(false);

  useEffect(() => {
    if (!activeCall || (activeCall.status !== 'ringing' && activeCall.status !== 'connected')) {
      return;
    }
    setElapsedSec(0);
    const timer = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [activeCall]);

  const showNotice = useCallback((msg: string) => {
    setDialNotice(msg);
    setTimeout(() => {
      setDialNotice((prev) => (prev === msg ? null : prev));
    }, 5000);
  }, []);

  const dialCustomer = useCallback(
    async (opts: { customer_id: string; contact_id?: string | null; company_name?: string }) => {
      setDialing(true);
      try {
        const res = await fetch('/api/outbound/dial', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            customer_id: opts.customer_id,
            contact_id: opts.contact_id ?? null,
          }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          call?: CallRecord;
          note?: string;
          message?: string;
        };
        if (!res.ok) {
          showNotice(json.message || '外呼发起失败');
          return;
        }
        if (json.call) {
          setActiveCall(json.call);
          if (json.note) showNotice(json.note);
        }
      } finally {
        setDialing(false);
      }
    },
    [showNotice],
  );

  const handleCallAction = async (
    action: 'hangup' | 'simulate_finish',
    preset?: 'interested_a' | 'interested_b' | 'low_c' | 'rejected_dnc' | 'invalid_number' | 'no_answer',
  ) => {
    if (!activeCall) return;
    setBusyAction(true);
    try {
      const res = await fetch(`/api/outbound/calls/${activeCall.id}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, preset }),
      });
      const json = (await res.json().catch(() => ({}))) as { call?: CallRecord; message?: string };
      if (!res.ok) {
        showNotice(json.message || '操作失败');
        return;
      }
      if (json.call) {
        setActiveCall(json.call);
        showNotice(`通话已完成：${json.call.ai_summary?.summary || '已自动写跟进记录'}`);
      } else {
        setActiveCall((prev) => (prev ? { ...prev, status: 'completed' } : null));
        showNotice('通话已挂断');
      }
    } finally {
      setBusyAction(false);
    }
  };

  const mm = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
  const ss = String(elapsedSec % 60).padStart(2, '0');
  const isLive = Boolean(activeCall && (activeCall.status === 'ringing' || activeCall.status === 'connected'));
  const isMock = activeCall?.provider_type === 'mock_simulator';

  return (
    <OutboundContext.Provider
      value={{
        activeCall,
        dialing,
        dialNotice,
        dialCustomer,
        clearNotice: () => setDialNotice(null),
        closeFloatingBar: () => setActiveCall(null),
      }}
    >
      {children}

      {/* 全局外呼提示气泡 */}
      {dialNotice && (
        <div className="fixed bottom-24 right-5 z-50 max-w-sm rounded-xl bg-[#122a4d] text-white text-xs px-4 py-3 shadow-2xl border border-white/15 flex items-start gap-2.5">
          <Phone className="w-4 h-4 text-sky-300 shrink-0 mt-0.5" />
          <span className="flex-1 leading-relaxed">{dialNotice}</span>
          <button
            type="button"
            onClick={() => setDialNotice(null)}
            className="text-white/60 hover:text-white shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 全局悬浮外呼控制条 */}
      {activeCall && (
        <div className="fixed bottom-5 right-5 z-50 w-[340px] max-w-[calc(100vw-2rem)] rounded-2xl bg-white border border-slate-200 shadow-[0_12px_32px_rgba(18,42,77,0.18)] overflow-hidden">
          <div
            className={cn(
              'px-4 py-2.5 flex items-center justify-between text-white text-xs',
              isLive ? 'bg-gradient-to-r from-[#2573e8] to-[#3f8cff]' : 'bg-slate-700',
            )}
          >
            <div className="flex items-center gap-2 font-semibold">
              <PhoneCall className={cn('w-4 h-4', isLive && 'animate-pulse')} />
              <span>{isLive ? `外呼通话中 · ${mm}:${ss}` : '通话已结束'}</span>
            </div>
            <button
              type="button"
              onClick={() => setActiveCall(null)}
              className="text-white/75 hover:text-white"
              title="收起"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="p-3.5 space-y-2.5 text-xs">
            <div>
              <div className="font-bold text-slate-900 truncate">{activeCall.company_name || '目标客户'}</div>
              <div className="text-slate-500 mt-0.5 flex items-center justify-between font-mono">
                <span>{activeCall.contact_name || '联系人'} · {activeCall.phone_masked}</span>
                {activeCall.detected_tier && (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-sans font-semibold text-[11px]">
                    {activeCall.detected_tier} 级
                  </span>
                )}
              </div>
            </div>

            {activeCall.ai_summary && (
              <div className="rounded-lg bg-slate-50 border border-slate-100 p-2 text-[11px] text-slate-600 leading-relaxed">
                <span className="font-semibold text-indigo-700 mr-1">AI 复盘：</span>
                {activeCall.ai_summary.summary}
              </div>
            )}

            {isLive ? (
              <div className="space-y-2">
                {isMock && (
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => void handleCallAction('simulate_finish', 'interested_a')}
                      className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 font-medium hover:bg-emerald-100 disabled:opacity-50"
                    >
                      <Sparkles className="w-3 h-3" /> 模拟高意向(A)
                    </button>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => void handleCallAction('simulate_finish', 'interested_b')}
                      className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-sky-50 border border-sky-200 text-sky-700 font-medium hover:bg-sky-100 disabled:opacity-50"
                    >
                      模拟中意向(B)
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => void handleCallAction('hangup')}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-rose-600 text-white font-semibold hover:bg-rose-700 disabled:opacity-50"
                >
                  <PhoneOff className="w-4 h-4" /> 挂断通话
                </button>
              </div>
            ) : (
              <div className="text-[11px] text-slate-400 text-center">
                可前往「智能外呼中心 → 通话记录与 AI 复盘」查看完整转写
              </div>
            )}
          </div>
        </div>
      )}
    </OutboundContext.Provider>
  );
}
