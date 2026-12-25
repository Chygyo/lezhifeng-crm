'use client';

import Link from 'next/link';
import { useState } from 'react';
import {
  ShieldCheck,
  Users,
  KeyRound,
  Sparkles,
  Play,
  FileSpreadsheet,
  Copy,
  RefreshCw,
  AlertTriangle,
  MessageSquare,
  Loader2,
} from 'lucide-react';
import { formatDateTime } from '@/lib/mask';
import { ACTION_LABELS, type DashboardData } from '@/lib/types';

export function AdminDashboard({
  data,
  onRefresh,
}: {
  data: DashboardData;
  onRefresh: () => void;
}) {
  const s = data.admin_summary;
  const [scanning, setScanning] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  if (!s) return null;

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
  };

  const handleRunReclaim = async () => {
    setScanning(true);
    try {
      const res = await fetch('/api/admin/run-reclaim', { method: 'POST' });
      const json = (await res.json()) as {
        reclaimed_no_first_follow?: number;
        reclaimed_inactive?: number;
        warned?: number;
        message?: string;
      };
      if (!res.ok) {
        showToast(json.message || '执行回收扫描失败');
        return;
      }
      showToast(
        `扫描完成：未首跟回收 ${json.reclaimed_no_first_follow ?? 0}，超期回收 ${json.reclaimed_inactive ?? 0}，新增预警 ${json.warned ?? 0}`,
      );
      onRefresh();
    } finally {
      setScanning(false);
    }
  };

  return (
    <div className="space-y-6">
      {toast && (
        <div className="fixed top-4 right-6 z-50 px-4 py-2.5 rounded-lg bg-slate-900 text-white text-xs shadow-lg">
          {toast}
        </div>
      )}

      {/* 系统管理员运维青蓝头栏 */}
      <div className="rounded-2xl bg-gradient-to-r from-cyan-950 via-slate-900 to-teal-900 text-white p-6 flex flex-wrap items-center justify-between gap-4 shadow-md">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-cyan-400/20 text-cyan-200 text-[11px] font-medium border border-cyan-400/30">
            <ShieldCheck className="w-3.5 h-3.5" /> 系统管理员管控台 · 安全与运维视角
          </div>
          <h1 className="text-xl font-bold tracking-tight">
            {data.user.full_name}，账号安全、AI 引擎与公海运维中心
          </h1>
          <p className="text-xs text-cyan-100/80">
            集中管理员工手机号账号、一次性登录验证码发放台、Gemini 模型配置、公海规则与自动回收任务。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            onClick={handleRunReclaim}
            disabled={scanning}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-cyan-500 text-slate-950 font-semibold hover:bg-cyan-400 disabled:opacity-60"
          >
            {scanning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
            执行自动回收扫描
          </button>
          <Link
            href="/admin/pool?tab=team"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/10 text-white border border-white/20 hover:bg-white/20"
          >
            <Users className="w-4 h-4" /> 员工与验证码
          </Link>
          <Link
            href="/import"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/10 text-white border border-white/20 hover:bg-white/20"
          >
            <FileSpreadsheet className="w-4 h-4" /> AI 导表与模型
          </Link>
        </div>
      </div>

      {/* 4 大运维与安全 KPI */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Link href="/admin/pool?tab=team" className="bg-white rounded-xl border border-slate-200 p-5 space-y-2 hover:border-cyan-300 transition-colors">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>员工账号状态</span>
            <Users className="w-4 h-4 text-cyan-600" />
          </div>
          <div className="text-2xl font-bold text-slate-900">
            {s.active_users_count} <span className="text-sm font-normal text-slate-400">启用</span>
          </div>
          <div className="text-xs text-slate-500">
            已停用 {s.disabled_users_count} · 已锁定 <strong className={s.locked_users_count > 0 ? 'text-rose-600' : ''}>{s.locked_users_count}</strong>
          </div>
        </Link>

        <Link href="/admin/pool?tab=team" className="bg-white rounded-xl border border-slate-200 p-5 space-y-2 hover:border-cyan-300 transition-colors">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>待使用登录验证码</span>
            <KeyRound className="w-4 h-4 text-indigo-600" />
          </div>
          <div className={`text-2xl font-bold ${s.pending_codes_count > 0 ? 'text-indigo-700' : 'text-slate-900'}`}>
            {s.pending_codes_count}
          </div>
          <div className="text-xs text-slate-500">无短信模式 · 后台取码发放</div>
        </Link>

        <Link href="/import" className="bg-white rounded-xl border border-slate-200 p-5 space-y-2 hover:border-cyan-300 transition-colors">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>AI 智能引擎状态</span>
            <Sparkles className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-base font-bold text-slate-900 truncate pt-1">
            {s.ai_status.enabled && s.ai_status.has_api_key ? s.ai_status.model : '规则降级模式'}
          </div>
          <div className="text-xs text-emerald-700 truncate">
            {s.ai_status.has_api_key ? `密钥已配 ${s.ai_status.api_key_masked}` : '未配置 API Key'}
          </div>
        </Link>

        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>待运维异常事项</span>
            <AlertTriangle className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-2xl font-bold text-amber-600">
            {s.overdue_reclaim_count} <span className="text-sm font-normal text-slate-400">待回收</span>
          </div>
          <div className="text-xs text-slate-500 flex items-center gap-2">
            <span>{s.pools_count} 个分池</span> ·
            <Link href="/subscriptions" className="text-cyan-700 hover:underline inline-flex items-center gap-0.5">
              <MessageSquare className="w-3 h-3" /> {s.unclaimed_groups_count} 个待认领群
            </Link>
          </div>
        </div>
      </div>

      {/* 中区：登录验证码快捷发放台 + 最近导入批次 */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        <div className="lg:col-span-3 bg-white rounded-xl border border-cyan-200 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-cyan-100 bg-cyan-50/50 flex items-center justify-between">
            <h2 className="font-semibold text-sm text-cyan-950 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-cyan-700" /> 登录验证码快捷发放台（最近 6 条）
            </h2>
            <div className="flex items-center gap-2 text-xs">
              <button onClick={onRefresh} className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-cyan-200 bg-white text-cyan-800 hover:bg-cyan-50">
                <RefreshCw className="w-3 h-3" /> 刷新
              </button>
              <Link href="/admin/pool?tab=team" className="text-cyan-800 hover:underline">完整列表 →</Link>
            </div>
          </div>
          {s.recent_codes.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              当前暂无验证码申请。员工在登录页点「获取验证码」后将实时出现在这里。
            </div>
          ) : (
            <div className="divide-y divide-slate-100 text-xs">
              {s.recent_codes.map((c) => (
                <div key={c.id} className="px-5 py-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-medium text-slate-900">{c.user_name || '-'} <span className="font-mono text-slate-400 ml-1">{c.phone}</span></div>
                    <div className="text-[11px] text-slate-400">{formatDateTime(c.created_at)} 申请</div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono font-bold text-base tracking-widest text-indigo-700">{c.code}</span>
                    {c.status === 'pending' ? (
                      <button
                        onClick={async () => {
                          await navigator.clipboard?.writeText(c.code);
                          showToast(`已复制验证码 ${c.code}`);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-indigo-200 bg-indigo-50 text-indigo-700 text-[11px]"
                      >
                        <Copy className="w-3 h-3" /> 复制
                      </button>
                    ) : (
                      <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-500 text-[11px]">
                        {c.status === 'used' ? '已使用' : c.status === 'revoked' ? '已作废' : '已过期'}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-sm text-slate-900">近期导表批次（共 {s.import_batches_count}）</h2>
            <Link href="/import" className="text-xs text-cyan-700 hover:underline">去导表</Link>
          </div>
          {s.recent_import_batches.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">暂无导入记录</div>
          ) : (
            <div className="space-y-2.5 text-xs">
              {s.recent_import_batches.map((b) => (
                <div key={b.id} className="p-3 rounded-lg bg-slate-50 border border-slate-100 space-y-1">
                  <div className="font-medium text-slate-800 truncate">{b.file_name}</div>
                  <div className="flex justify-between text-[11px] text-slate-500">
                    <span>{b.ai_mode} · {b.operator_name || '-'}</span>
                    <span className="font-mono">+{b.inserted_count} / 补{b.filled_count} / 护{b.protected_count}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 下区：全量流转与操作审计流 */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold text-sm text-slate-900">全量公海与权限流转审计</h2>
          <Link href="/admin/pool?tab=logs" className="text-xs text-cyan-700 hover:underline">完整审计日志 →</Link>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {data.recent_logs.map((l) => (
            <div key={l.id} className="text-xs border-l-2 border-cyan-400 pl-3 py-1 bg-slate-50/70 rounded-r-lg">
              <div className="flex justify-between gap-2">
                <span className="font-medium text-slate-800 truncate">{l.company_name}</span>
                <span className="text-[11px] text-slate-400 shrink-0">{formatDateTime(l.created_at)}</span>
              </div>
              <div className="text-slate-500 mt-0.5 truncate">
                {l.operator_name || '系统任务'} · <span className="text-cyan-800 font-medium">{ACTION_LABELS[l.action]}</span>
                {l.reason ? ` · ${l.reason}` : ''}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
