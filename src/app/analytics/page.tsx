'use client';

import { useEffect, useState } from 'react';
import { BarChart3, TrendingUp, Award, PieChart } from 'lucide-react';
import { useAuth } from '@/components/AppShell';
import type { AnalyticsData } from '@/lib/types';

export default function AnalyticsPage() {
  const { refreshKey } = useAuth();
  const [data, setData] = useState<AnalyticsData | null>(null);

  useEffect(() => {
    fetch('/api/analytics', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setData(j));
  }, [refreshKey]);

  if (!data) {
    return <div className="py-20 text-center text-sm text-slate-400">正在聚合经营分析报表...</div>;
  }

  const maxFunnel = Math.max(...data.funnel.map((f) => f.amount), 1);
  const maxProduct = Math.max(...data.product_revenue.map((p) => p.amount), 1);
  const totalPoolCust =
    data.pool_health.in_pool +
    data.pool_health.claimed +
    data.pool_health.protected +
    data.pool_health.invalid || 1;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-slate-900">经营分析报表</h1>
          <p className="text-xs text-slate-500 mt-0.5">实时汇总销售漏斗、多产品营收构成、回款完成率、业绩排行与公海健康度</p>
        </div>
        <span
          className={`px-3 py-1 rounded-full text-xs font-medium border ${
            data.scope === 'company'
              ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
              : data.scope === 'team'
                ? 'bg-sky-50 text-sky-800 border-sky-200'
                : 'bg-amber-50 text-amber-800 border-amber-200'
          }`}
        >
          {data.scope === 'company'
            ? '公司经营全盘视图'
            : data.scope === 'team'
              ? `团队业绩视图 · ${data.team_name || '我的团队'}`
              : '个人业绩隔离视图（仅本人数据）'}
        </span>
      </div>

      {/* 顶部总览 */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500">累计签约总额</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">¥{data.overview.total_contract_amount.toLocaleString()}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500">累计回款 / 回款率</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1">
            ¥{data.overview.total_paid_amount.toLocaleString()}
            <span className="text-xs font-medium text-emerald-600 ml-2">{data.overview.collection_rate}%</span>
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500">在途加权预测营收</div>
          <div className="text-2xl font-bold text-indigo-700 mt-1">¥{data.overview.weighted_pipeline_amount.toLocaleString()}</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500">生效订阅 / 30天到期</div>
          <div className="text-2xl font-bold text-sky-700 mt-1">
            {data.overview.active_subscriptions}
            <span className="text-xs font-medium text-rose-600 ml-2">预警 {data.overview.expiring_subscriptions}</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* 销售漏斗转化 */}
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <h2 className="font-semibold text-sm text-slate-900 flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-indigo-600" /> 销售商机漏斗
          </h2>
          <div className="space-y-3">
            {data.funnel.map((f) => {
              const width = Math.max(Math.round((f.amount / maxFunnel) * 100), f.amount > 0 ? 8 : 0);
              return (
                <div key={f.stage} className="space-y-1 text-xs">
                  <div className="flex justify-between">
                    <span className="font-medium text-slate-700">{f.label}（{f.count} 单 · {f.probability}%）</span>
                    <span className="font-bold text-slate-900">¥{f.amount.toLocaleString()}</span>
                  </div>
                  <div className="h-3 rounded-full bg-slate-100 overflow-hidden">
                    <div className="h-full rounded-full bg-indigo-500 transition-all" style={{ width: `${width}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* 多产品营收构成 */}
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <h2 className="font-semibold text-sm text-slate-900 flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-emerald-600" /> 多产品营收构成
          </h2>
          <div className="space-y-3">
            {data.product_revenue.map((p) => {
              const width = Math.max(Math.round((p.amount / maxProduct) * 100), 8);
              return (
                <div key={p.sku_code} className="space-y-1 text-xs">
                  <div className="flex justify-between">
                    <span className="font-medium text-slate-700">{p.name}（{p.count} 份）</span>
                    <span className="font-bold text-emerald-700">¥{p.amount.toLocaleString()}</span>
                  </div>
                  <div className="h-3 rounded-full bg-slate-100 overflow-hidden">
                    <div className="h-full rounded-full bg-emerald-500" style={{ width: `${width}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 销售团队业绩与客户库容量 PK 榜 */}
      {data.team_ranking && data.team_ranking.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-3.5.5 border-b border-slate-100 font-semibold text-sm text-slate-900 flex items-center gap-2">
            <Award className="w-4 h-4 text-indigo-600" /> 销售团队业绩与客户库容量 PK 榜
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-100">
                <tr>
                  <th className="px-5 py-2.5">销售团队</th>
                  <th className="px-3 py-2.5">主管</th>
                  <th className="px-3 py-2.5">人数</th>
                  <th className="px-3 py-2.5">客户库容量占用</th>
                  <th className="px-3 py-2.5">保护/成交</th>
                  <th className="px-3 py-2.5">商机金额</th>
                  <th className="px-3 py-2.5">签约 / 目标</th>
                  <th className="px-5 py-2.5 text-right">达成率</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.team_ranking.map((t) => (
                  <tr key={t.team_id} className="hover:bg-slate-50">
                    <td className="px-5 py-3.5 font-semibold text-slate-900">{t.team_name}</td>
                    <td className="px-3.5 py-3.5 text-slate-600">{t.manager_name || '未指定'}</td>
                    <td className="px-3.5 py-3.5">{t.member_count} 人</td>
                    <td className="px-3.5 py-3.5 font-mono">{t.hold_count} / {t.hold_capacity}</td>
                    <td className="px-3.5 py-3.5 text-emerald-700 font-medium">{t.protected_count} 家</td>
                    <td className="px-3.5 py-3.5">¥{t.opportunity_amount.toLocaleString()}</td>
                    <td className="px-3.5 py-3.5">
                      <span className="font-bold text-indigo-700">¥{t.contract_amount.toLocaleString()}</span>
                      <span className="text-slate-400"> / ¥{t.monthly_target.toLocaleString()}</span>
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <span className={`px-2 py-0.5 rounded-full text-[13px] font-semibold ${t.completion_rate >= 100 ? 'bg-emerald-50 text-emerald-700' : 'bg-indigo-50 text-indigo-700'}`}>
                        {t.completion_rate}%
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 销售龙虎榜 */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-3.5.5 border-b border-slate-100 font-semibold text-sm text-slate-900 flex items-center gap-2">
          <Award className="w-4 h-4 text-amber-500" /> 销售团队业绩与活跃度排行
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-100">
              <tr>
                <th className="px-5 py-2.5">成员</th>
                <th className="px-3 py-2.5">当前持有（私海）</th>
                <th className="px-3 py-2.5">重点保护/成交</th>
                <th className="px-3 py-2.5">商机金额</th>
                <th className="px-3 py-2.5">签约总额</th>
                <th className="px-3 py-2.5">实收金额</th>
                <th className="px-5 py-2.5 text-right">跟进次数</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.sales_ranking.map((r) => (
                <tr key={r.user_id} className="hover:bg-slate-50">
                  <td className="px-5 py-3.5 font-medium text-slate-900">{r.full_name}</td>
                  <td className="px-3.5 py-3.5">{r.hold_count} 家</td>
                  <td className="px-3.5 py-3.5 text-emerald-700 font-medium">{r.protected_count} 家</td>
                  <td className="px-3.5 py-3.5">¥{r.opportunity_amount.toLocaleString()}</td>
                  <td className="px-3.5 py-3.5 font-bold text-indigo-700">¥{r.contract_amount.toLocaleString()}</td>
                  <td className="px-3.5 py-3.5 font-bold text-emerald-700">¥{r.paid_amount.toLocaleString()}</td>
                  <td className="px-5 py-3.5 text-right">{r.followup_count} 次</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 公海健康度与线索来源 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <h2 className="font-semibold text-sm text-slate-900 flex items-center gap-2">
            <PieChart className="w-4 h-4 text-sky-600" /> 客户池健康度分布
          </h2>
          <div className="h-4 rounded-full overflow-hidden flex bg-slate-100">
            <div className="bg-indigo-500" style={{ width: `${(data.pool_health.in_pool / totalPoolCust) * 100}%` }} title="公海待认领" />
            <div className="bg-sky-500" style={{ width: `${(data.pool_health.claimed / totalPoolCust) * 100}%` }} title="跟进中" />
            <div className="bg-emerald-500" style={{ width: `${(data.pool_health.protected / totalPoolCust) * 100}%` }} title="重点保护/已成交" />
            <div className="bg-slate-400" style={{ width: `${(data.pool_health.invalid / totalPoolCust) * 100}%` }} title="无效归档" />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-2.5 rounded-lg bg-indigo-50 text-indigo-800">公海待领：<strong>{data.pool_health.in_pool}</strong></div>
            <div className="p-2.5 rounded-lg bg-sky-50 text-sky-800">私海跟进：<strong>{data.pool_health.claimed}</strong></div>
            <div className="p-2.5 rounded-lg bg-emerald-50 text-emerald-800">重点保护：<strong>{data.pool_health.protected}</strong></div>
            <div className="p-2.5 rounded-lg bg-slate-100 text-slate-700">无效归档：<strong>{data.pool_health.invalid}</strong></div>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
          <h2 className="font-semibold text-sm text-slate-900">线索来源与转化分析</h2>
          <div className="divide-y divide-slate-100 text-xs">
            {data.source_breakdown.map((s) => (
              <div key={s.source} className="py-2 flex items-center justify-between">
                <span className="font-medium text-slate-700">{s.source}</span>
                <span className="text-slate-500">
                  总数 <strong className="text-slate-900">{s.total}</strong> · 转化 <strong className="text-emerald-700">{s.converted}</strong>（{s.total > 0 ? Math.round((s.converted / s.total) * 100) : 0}%）
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
