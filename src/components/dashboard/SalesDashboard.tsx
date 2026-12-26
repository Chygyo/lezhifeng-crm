'use client';

import Link from 'next/link';
import {
  Users,
  Sparkles,
  Briefcase,
  AlertTriangle,
  ArrowRight,
  FileSpreadsheet,
  ArrowLeftRight,
  ShieldCheck,
  Clock,
  CheckSquare,
} from 'lucide-react';
import { formatDateTime } from '@/lib/mask';
import { ACTION_LABELS, type DashboardData } from '@/lib/types';

export function SalesDashboard({ data }: { data: DashboardData }) {
  const isSalesMgr = data.user.role === 'sales_manager';
  const stats = data.stats;
  const mgr = data.sales_manager_summary;

  return (
    <div className="space-y-6">
      {/* 销售作战台头栏 */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-1.5">
            <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[13px] font-medium border border-indigo-100">
              {isSalesMgr ? '销售主管作战台 · 个人 + 团队调度' : '一线销售工作台 · 抢单保活与推进'}
            </div>
            {!isSalesMgr && data.my_team && (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[13px] font-medium border border-slate-200">
                <Users className="w-3 h-3 text-indigo-600" />
                <span>{data.my_team.name}</span>
                <span className="text-slate-400">·</span>
                <span>直属主管：{data.my_team.manager_name || '暂未指定'}</span>
                <span className="text-slate-400">（{data.my_team.member_count} 人）</span>
              </div>
            )}
          </div>
          <h1 className="text-xl font-bold text-slate-900">
            你好，{data.user.full_name}
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            公共客户池实时共享、独占认领防撞单，系统自动监控首跟与回访周期。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/pool"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 shadow-sm"
          >
            <Users className="w-4 h-4" /> 去公共客户池选单
          </Link>
          {isSalesMgr && (
            <>
              <Link
                href="/admin/pool?tab=dispatch"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 text-sm font-medium hover:bg-indigo-100"
              >
                <ArrowLeftRight className="w-4 h-4" /> 团队调度
              </Link>
              <Link
                href="/import"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50"
              >
                <FileSpreadsheet className="w-4 h-4" /> 批量导表
              </Link>
            </>
          )}
        </div>
      </div>

      {/* 4 项一线作战 KPI */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-5 flex items-start justify-between">
          <div>
            <div className="text-xs font-medium text-slate-500">公共客户池可领总数</div>
            <div className="text-3xl font-bold text-slate-900 mt-2">{stats.pool_available_count}</div>
            <Link href="/pool" className="inline-flex items-center gap-1 text-xs text-indigo-600 mt-2 hover:underline">
              筛选并认领 <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
          <div className="w-10 h-10 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
            <Users className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 flex items-start justify-between">
          <div>
            <div className="text-xs font-medium text-slate-500">今日新入池客户</div>
            <div className="text-3xl font-bold text-slate-900 mt-2">{stats.today_new_count}</div>
            <div className="text-xs text-slate-400 mt-2">含导表入池与手工录入</div>
          </div>
          <div className="w-10 h-10 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
            <Sparkles className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 flex items-start justify-between">
          <div>
            <div className="text-xs font-medium text-slate-500">我的客户库持有</div>
            <div className="text-3xl font-bold text-slate-900 mt-2">
              {stats.my_hold_count}
              <span className="text-sm font-normal text-slate-400 ml-1">/ {stats.default_max_hold}</span>
            </div>
            <div className="text-xs text-slate-500 mt-2 flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              重点保护 {stats.my_protected_count} 家（不占额）
            </div>
          </div>
          <div className="w-10 h-10 rounded-lg bg-sky-50 text-sky-600 flex items-center justify-center">
            <Briefcase className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 flex items-start justify-between">
          <div>
            <div className="text-xs font-medium text-slate-500">即将掉回公海预警</div>
            <div className={`text-3xl font-bold mt-2 ${stats.my_warning_count > 0 ? 'text-rose-600' : 'text-slate-900'}`}>
              {stats.my_warning_count}
            </div>
            <Link href="/my-customers?only_warning=true" className="inline-flex items-center gap-1 text-xs text-rose-600 mt-2 hover:underline">
              立即跟进保活 <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
          <div className="w-10 h-10 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center">
            <AlertTriangle className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* 销售主管专属：团队指挥舱 */}
      {isSalesMgr && mgr && (() => {
        const targetRate = mgr.team_monthly_target > 0
          ? Math.min(Math.round((mgr.team_contract_amount / mgr.team_monthly_target) * 100), 100)
          : 0;
        const capRate = mgr.team_total_max_hold > 0
          ? Math.min(Math.round((mgr.team_total_hold_count / mgr.team_total_max_hold) * 100), 100)
          : 0;
        return (
          <div className="bg-gradient-to-br from-indigo-50/90 via-white to-sky-50/70 rounded-2xl border border-indigo-200 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="font-semibold text-sm text-indigo-950">
                    团队指挥舱 · {mgr.team_names.length > 0 ? mgr.team_names.join(' / ') : '我的销售团队'}
                  </h2>
                  <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 text-[13px] font-medium">
                    共 {mgr.member_count} 人
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  双层客户库容量：主管独立 {mgr.manager_hold_count}/{mgr.manager_max_hold} + 成员合计 {mgr.members_hold_count}/{mgr.members_max_hold} = 团队总容量 <strong className="text-indigo-700">{mgr.team_total_hold_count}/{mgr.team_total_max_hold}</strong>
                </p>
              </div>
              <div className="flex items-center gap-2">
                {mgr.team_pool_id && (
                  <Link
                    href={`/pool?pool_id=${mgr.team_pool_id}`}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-violet-200 bg-violet-50 text-violet-800 text-xs font-medium hover:bg-violet-100"
                  >
                    团队专属池
                  </Link>
                )}
                <Link
                  href="/import"
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50"
                >
                  上传至团队池
                </Link>
                <Link
                  href="/my-customers?scope=team"
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700"
                >
                  管理团队客户库 <ArrowRight className="w-3 h-3" />
                </Link>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div className="bg-white/90 rounded-xl border border-indigo-100 p-3.5 space-y-1.5">
                <div className="flex items-center justify-between text-slate-500">
                  <span>团队客户库总容量</span>
                  <span className="font-semibold text-indigo-700">{capRate}%</span>
                </div>
                <div className="text-lg font-bold text-slate-900">
                  {mgr.team_total_hold_count} <span className="text-xs font-normal text-slate-400">/ {mgr.team_total_max_hold} 家</span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                  <div className="h-full rounded-full bg-indigo-600" style={{ width: `${capRate}%` }} />
                </div>
                <div className="text-[13px] text-slate-500">保护 {mgr.team_protected_count} 家 · 掉海预警 <span className={mgr.team_warning_count > 0 ? 'text-rose-600 font-semibold' : ''}>{mgr.team_warning_count}</span> 家</div>
              </div>

              <div className="bg-white/90 rounded-xl border border-indigo-100 p-3.5 space-y-1.5">
                <div className="flex items-center justify-between text-slate-500">
                  <span>团队月度目标达成</span>
                  <span className="font-semibold text-emerald-700">{targetRate}%</span>
                </div>
                <div className="text-lg font-bold text-slate-900">
                  ¥{mgr.team_contract_amount.toLocaleString()}
                  <span className="text-xs font-normal text-slate-400"> / ¥{mgr.team_monthly_target.toLocaleString()}</span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                  <div className="h-full rounded-full bg-emerald-500" style={{ width: `${targetRate}%` }} />
                </div>
                <div className="text-[13px] text-slate-500">已回款 ¥{mgr.team_paid_amount.toLocaleString()}</div>
              </div>

              <Link href="/opportunities" className="bg-white/90 rounded-xl border border-indigo-100 p-3.5 flex flex-col justify-between hover:border-indigo-300 transition-colors">
                <div className="text-slate-500">团队漏斗在途总额</div>
                <div className="text-lg font-bold text-indigo-700 my-1">¥{mgr.team_pipeline_amount.toLocaleString()}</div>
                <div className="text-[13px] text-indigo-600 inline-flex items-center gap-1">查看团队商机漏斗 <ArrowRight className="w-3 h-3" /></div>
              </Link>
            </div>

            {mgr.members.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {mgr.members.map((m) => (
                  <Link
                    key={m.user_id}
                    href={`/my-customers?scope=team&owner_id=${m.user_id}`}
                    className="bg-white rounded-xl border border-slate-200 p-3 hover:border-indigo-300 hover:shadow-sm transition-all space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 truncate">{m.full_name}</span>
                      <span className={`px-1.5 py-0.5 rounded text-[12px] font-medium shrink-0 ${m.role === 'sales_manager' ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-100 text-slate-600'}`}>
                        {m.role === 'sales_manager' ? '主管' : '销售'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[13px]">
                      <span className="text-slate-500">私海持有</span>
                      <span className="font-mono font-semibold text-slate-900">{m.hold_count} / {m.max_hold_count}</span>
                    </div>
                    <div className="flex items-center justify-between text-[13px] text-slate-500">
                      <span>签约 ¥{m.contract_amount.toLocaleString()}</span>
                      <span className={m.warning_count > 0 ? 'text-rose-600 font-medium' : 'text-emerald-700'}>
                        {m.warning_count > 0 ? `预警 ${m.warning_count}` : `保护 ${m.protected_count}`}
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        );
      })()}

      {/* 下半区：掉海预警保活队列 + 待办日程与动态 */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        <div className="lg:col-span-3 bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-sm text-slate-900 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-500" /> 需要尽快跟进的客户（防自动回收）
            </h2>
            <Link href="/my-customers" className="text-xs text-indigo-600 hover:underline">查看全部</Link>
          </div>
          {data.warning_customers.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-400">
              当前没有即将掉回公海的客户，继续保持
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {data.warning_customers.map((c) => (
                <div key={c.id} className="py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 truncate">{c.company_name}</div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {c.primary_contact?.name || '无联系人'} · {c.primary_contact?.phone || '无号码'} · {c.pool_name}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${
                        c.reclaim_info.is_overdue ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      <Clock className="w-3 h-3" />
                      {c.reclaim_info.is_overdue ? '已超期待回收' : `剩 ${c.reclaim_info.days_left} 天`}
                    </span>
                    <Link
                      href="/my-customers?only_warning=true"
                      className="px-2.5 py-1 text-xs rounded-md bg-indigo-50 text-indigo-700 hover:bg-indigo-100 font-medium"
                    >
                      去跟进
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-2 space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-sm text-slate-900 flex items-center gap-1.5">
                <CheckSquare className="w-4 h-4 text-sky-600" /> 待办日程 ({stats.todo_tasks_count ?? 0})
              </h2>
              <Link href="/tasks" className="text-xs text-indigo-600 hover:underline">管理全部</Link>
            </div>
            {!data.upcoming_tasks || data.upcoming_tasks.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-400">暂无待办日程</div>
            ) : (
              <div className="space-y-2 text-xs">
                {data.upcoming_tasks.slice(0, 4).map((t) => {
                  const isPay = t.task_type === 'payment_confirm';
                  return (
                    <Link
                      key={t.id}
                      href="/tasks"
                      className={`block p-2.5 rounded-lg border transition-colors ${
                        isPay
                          ? 'bg-amber-50 border-amber-200 hover:bg-amber-100/70'
                          : 'bg-slate-50 border-slate-100 hover:bg-slate-100/70'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        {isPay && (
                          <span className="shrink-0 px-1.5 py-0.5 rounded bg-amber-500 text-white text-[12px] font-semibold">
                            回款确认
                          </span>
                        )}
                        <span className="font-medium text-slate-800 truncate">{t.title}</span>
                      </div>
                      <div className="text-[13px] text-slate-400 mt-0.5">
                        {t.company_name || '通用'} · 截止 {formatDateTime(t.due_at)}
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
            <h2 className="font-semibold text-sm text-slate-900">最近客户动态</h2>
            {data.recent_logs.length === 0 ? (
              <div className="py-4 text-center text-xs text-slate-400">暂无动态</div>
            ) : (
              <div className="space-y-2.5">
                {data.recent_logs.slice(0, 4).map((l) => (
                  <div key={l.id} className="text-xs border-l-2 border-indigo-200 pl-3 py-0.5">
                    <div className="font-medium text-slate-800 truncate">{l.company_name}</div>
                    <div className="text-[13px] text-slate-500">
                      {ACTION_LABELS[l.action]} · {formatDateTime(l.created_at)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
