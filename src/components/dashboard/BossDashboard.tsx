'use client';

import Link from 'next/link';
import {
  Crown,
  TrendingUp,
  Wallet,
  FileText,
  Users,
  BarChart3,
  ShieldCheck,
  AlertTriangle,
  ArrowRight,
  Layers,
} from 'lucide-react';
import { CONTRACT_STATUS_LABELS, type DashboardData } from '@/lib/types';

export function BossDashboard({ data }: { data: DashboardData }) {
  const s = data.boss_summary;
  if (!s) return null;

  const totalCustomers =
    s.pool_health.in_pool + s.pool_health.claimed + s.pool_health.protected + s.pool_health.invalid || 1;
  const maxFunnelAmount = Math.max(...s.funnel.map((f) => f.amount), 1);

  return (
    <div className="space-y-6">
      {/* 老板经营驾驶舱深金头栏 */}
      <div className="rounded-2xl bg-gradient-to-r from-slate-900 via-slate-800 to-amber-950 text-white p-6 flex flex-wrap items-center justify-between gap-4 shadow-md">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-400/20 text-amber-300 text-[11px] font-medium border border-amber-400/30">
            <Crown className="w-3.5 h-3.5" /> 老板经营驾驶舱 · 全局决策视角
          </div>
          <h1 className="text-xl font-bold tracking-tight">
            {data.user.full_name}，公司经营与团队回款总览
          </h1>
          <p className="text-xs text-slate-300">
            实时汇总全公司签约现金流、商机预测、产品线营收与销售团队人效排行，同时具备最高审批与人员管理权。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Link
            href="/analytics"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500 text-slate-950 font-semibold hover:bg-amber-400 transition-colors"
          >
            <BarChart3 className="w-4 h-4" /> 经营分析报表
          </Link>
          <Link
            href="/contracts"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/10 text-white border border-white/20 hover:bg-white/20 transition-colors"
          >
            <FileText className="w-4 h-4" /> 合同与回款
          </Link>
          <Link
            href="/admin/pool?tab=team"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/10 text-white border border-white/20 hover:bg-white/20 transition-colors"
          >
            <Users className="w-4 h-4" /> 团队与验证码
          </Link>
        </div>
      </div>

      {/* 4 大现金流与经营核心 KPI */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-amber-200/70 p-5 space-y-2 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>累计签约合同额</span>
            <FileText className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-2xl font-bold text-slate-900">
            ¥{s.total_contract_amount.toLocaleString()}
          </div>
          <div className="text-xs text-amber-700 font-medium">
            整体回款率 {s.collection_rate}% · 赢单 {s.won_count} 笔
          </div>
        </div>

        <div className="bg-white rounded-xl border border-emerald-200/70 p-5 space-y-2 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>实际已回款金额</span>
            <Wallet className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-bold text-emerald-700">
            ¥{s.total_paid_amount.toLocaleString()}
          </div>
          <div className="text-xs text-slate-500">
            待收回款余额 <strong className="text-rose-600">¥{s.unpaid_amount.toLocaleString()}</strong>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-indigo-200/70 p-5 space-y-2 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>漏斗在途商机总额</span>
            <TrendingUp className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="text-2xl font-bold text-indigo-700">
            ¥{s.pipeline_amount.toLocaleString()}
          </div>
          <div className="text-xs text-slate-500">
            加权预测营收 <strong className="text-indigo-700">¥{s.weighted_pipeline_amount.toLocaleString()}</strong>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-2 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>生效订阅 & 经营风险</span>
            <AlertTriangle className="w-4 h-4 text-rose-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900">
            {s.active_subscriptions} <span className="text-sm font-normal text-slate-400">个活跃</span>
          </div>
          <div className="text-xs text-amber-700">
            30天到期 {s.expiring_subscriptions} 个 · 待认领群 {s.unclaimed_groups_count} 个
          </div>
        </div>
      </div>

      {/* 中区：销售漏斗转化 + 公海资产健康度与产品线营收 */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        <div className="lg:col-span-3 bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-sm text-slate-900 flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-amber-600" /> 全公司商机漏斗转化
            </h2>
            <Link href="/opportunities" className="text-xs text-indigo-600 hover:underline inline-flex items-center gap-1">
              进入漏斗 <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
          <div className="space-y-3">
            {s.funnel.map((f) => {
              const pct = Math.max(4, Math.round((f.amount / maxFunnelAmount) * 100));
              return (
                <div key={f.stage} className="space-y-1 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-700">
                      {f.label} <span className="text-slate-400">({f.count}单 · 赢率{f.probability}%)</span>
                    </span>
                    <span className="font-semibold text-slate-900">¥{f.amount.toLocaleString()}</span>
                  </div>
                  <div className="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        f.stage === 'won' ? 'bg-emerald-500' : 'bg-gradient-to-r from-amber-500 to-indigo-500'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-2 space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
            <h2 className="font-semibold text-sm text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600" /> 客户资产健康度
            </h2>
            <div className="flex h-3 rounded-full overflow-hidden bg-slate-100">
              <div className="bg-sky-400" style={{ width: `${(s.pool_health.in_pool / totalCustomers) * 100}%` }} title="公海待领" />
              <div className="bg-indigo-500" style={{ width: `${(s.pool_health.claimed / totalCustomers) * 100}%` }} title="跟进中" />
              <div className="bg-emerald-500" style={{ width: `${(s.pool_health.protected / totalCustomers) * 100}%` }} title="重点保护/已成交" />
            </div>
            <div className="grid grid-cols-3 gap-2 text-center text-xs pt-1">
              <div className="p-2 rounded-lg bg-sky-50 text-sky-800">
                <div className="font-bold text-base">{s.pool_health.in_pool}</div>
                <div className="text-[11px]">公海待领</div>
              </div>
              <div className="p-2 rounded-lg bg-indigo-50 text-indigo-800">
                <div className="font-bold text-base">{s.pool_health.claimed}</div>
                <div className="text-[11px]">跟进中</div>
              </div>
              <div className="p-2 rounded-lg bg-emerald-50 text-emerald-800">
                <div className="font-bold text-base">{s.pool_health.protected}</div>
                <div className="text-[11px]">保护/成交</div>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-2.5">
            <h2 className="font-semibold text-sm text-slate-900 flex items-center gap-2">
              <Layers className="w-4 h-4 text-indigo-600" /> 产品线营收贡献
            </h2>
            {s.product_revenue.length === 0 ? (
              <div className="text-xs text-slate-400 py-4 text-center">暂无已签产品营收</div>
            ) : (
              s.product_revenue.map((p) => (
                <div key={p.sku_code} className="flex items-center justify-between text-xs py-1.5 border-b border-slate-100 last:border-0">
                  <span className="text-slate-700 font-medium truncate">{p.name} <span className="text-slate-400">×{p.count}</span></span>
                  <span className="font-semibold text-slate-900 shrink-0">¥{p.amount.toLocaleString()}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* 销售团队目标达成 PK */}
      {s.team_ranking && s.team_ranking.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-sm text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-amber-600" /> 销售团队目标达成 PK
            </h2>
            <Link href="/analytics" className="text-xs text-indigo-600 hover:underline inline-flex items-center gap-1">
              完整报表 <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {s.team_ranking.map((t, idx) => (
              <div key={t.team_id} className="p-4 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-semibold text-slate-900 truncate">
                    <span className={`inline-flex items-center justify-center w-5 h-5 rounded-full text-[10px] font-bold mr-1.5 ${idx === 0 ? 'bg-amber-100 text-amber-800' : 'bg-slate-200 text-slate-700'}`}>
                      {idx + 1}
                    </span>
                    {t.team_name}
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-semibold shrink-0">
                    {t.completion_rate}%
                  </span>
                </div>
                <div className="flex justify-between text-slate-500">
                  <span>主管：{t.manager_name || '未指派'} · {t.member_count}人</span>
                  <span>持有 {t.hold_count}/{t.hold_capacity}</span>
                </div>
                <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${t.completion_rate >= 100 ? 'bg-emerald-500' : 'bg-amber-500'}`}
                    style={{ width: `${Math.min(100, Math.max(2, t.completion_rate))}%` }}
                  />
                </div>
                <div className="flex justify-between text-[11px] pt-0.5">
                  <span className="text-slate-600">签约 <strong className="text-slate-900">¥{t.contract_amount.toLocaleString()}</strong> / 目标 ¥{t.monthly_target.toLocaleString()}</span>
                  <span className="text-emerald-700 font-medium">回款 ¥{t.paid_amount.toLocaleString()}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 下区：团队业绩人效排行 + 近期签约合同 */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        <div className="lg:col-span-3 bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
            <h2 className="font-semibold text-sm text-slate-900">团队业绩与人效排行</h2>
            <Link href="/admin/pool?tab=dispatch" className="text-xs text-indigo-600 hover:underline">
              去调度/交接 →
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-100">
                <tr>
                  <th className="px-4 py-2.5">排名 / 成员</th>
                  <th className="px-3 py-2.5 text-right">签约额</th>
                  <th className="px-3 py-2.5 text-right">已回款</th>
                  <th className="px-3 py-2.5 text-right">商机在途</th>
                  <th className="px-4 py-2.5 text-right">持有 / 保护 / 跟进</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {s.sales_ranking.map((r, idx) => (
                  <tr key={r.user_id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-medium text-slate-900 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center justify-center w-5 h-5 rounded-full text-[10px] font-bold mr-2 ${
                          idx === 0
                            ? 'bg-amber-100 text-amber-800'
                            : idx === 1
                              ? 'bg-slate-200 text-slate-700'
                              : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {idx + 1}
                      </span>
                      {r.full_name}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold text-slate-900">¥{r.contract_amount.toLocaleString()}</td>
                    <td className="px-3 py-2.5 text-right text-emerald-700 font-medium">¥{r.paid_amount.toLocaleString()}</td>
                    <td className="px-3 py-2.5 text-right text-indigo-700">¥{r.opportunity_amount.toLocaleString()}</td>
                    <td className="px-4 py-2.5 text-right text-slate-500 whitespace-nowrap">
                      {r.hold_count} / <span className="text-emerald-700">{r.protected_count}</span> / {r.followup_count}次
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-sm text-slate-900">近期签约合同动态</h2>
            <Link href="/contracts" className="text-xs text-indigo-600 hover:underline">查看全部</Link>
          </div>
          {s.recent_contracts.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">暂无合同记录</div>
          ) : (
            <div className="space-y-3">
              {s.recent_contracts.map((c) => {
                const rate = c.total_amount > 0 ? Math.round((c.paid_amount / c.total_amount) * 100) : 0;
                return (
                  <div key={c.id} className="p-3 rounded-lg bg-slate-50 border border-slate-100 text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800 truncate">{c.company_name}</span>
                      <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] shrink-0">
                        {CONTRACT_STATUS_LABELS[c.status]}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-500">
                      <span>{c.owner_name} · ¥{c.total_amount.toLocaleString()}</span>
                      <span>已回 {rate}%</span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                      <div className="h-full bg-emerald-500" style={{ width: `${rate}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
