'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Copy,
  MessageSquarePlus,
  Undo2,
  ShieldCheck,
  Search,
  Clock,
  Users,
  ArrowLeftRight,
  Lock,
  Unlock,
} from 'lucide-react';
import { useAuth } from '@/components/AppShell';
import { FollowupDrawer } from '@/components/my-customers/FollowupDrawer';
import { ReleaseModal } from '@/components/my-customers/ReleaseModal';
import { formatDateTime } from '@/lib/mask';
import { ROLE_LABELS, STAGE_LABELS, type AppRole, type CustomerStage, type MyCustomerItem, type TeamQuotaSummary } from '@/lib/types';

export default function MyCustomersPage() {
  const { user, refreshKey } = useAuth();
  const canViewTeam = Boolean(user && ['boss', 'admin', 'sales_manager'].includes(user.role));
  const [viewScope, setViewScope] = useState<'mine' | 'team'>('mine');
  const [ownerFilter, setOwnerFilter] = useState<string>('');
  const [items, setItems] = useState<MyCustomerItem[]>([]);
  const [summary, setSummary] = useState({
    hold_count: 0,
    protected_count: 0,
    warning_count: 0,
    max_hold_count: 50,
    by_stage: {} as Record<string, number>,
  });
  const [teamSummary, setTeamSummary] = useState<TeamQuotaSummary | null>(null);
  const [teamMembers, setTeamMembers] = useState<Array<{ user_id: string; full_name: string; role: AppRole; hold_count: number; max_hold_count: number }>>([]);
  const [reassignTargets, setReassignTargets] = useState<MyCustomerItem[]>([]);
  const [reassignOwnerId, setReassignOwnerId] = useState('');
  const [stage, setStage] = useState<string>('all');
  const [onlyWarning, setOnlyWarning] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [sort, setSort] = useState<'reclaim_asc' | 'last_follow_desc' | 'tier_asc'>('reclaim_asc');
  const [loading, setLoading] = useState(true);
  const [followupTarget, setFollowupTarget] = useState<MyCustomerItem | null>(null);
  const [releaseTargets, setReleaseTargets] = useState<MyCustomerItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2800);
  };

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('only_warning') === 'true') {
        setOnlyWarning(true);
      }
      if (sp.get('scope') === 'team') {
        setViewScope('team');
      }
      const oid = sp.get('owner_id');
      if (oid) {
        setOwnerFilter(oid);
        setViewScope('team');
      }
    }
  }, []);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const sp = new URLSearchParams();
      sp.set('stage', stage);
      sp.set('sort', sort);
      if (viewScope === 'team' && canViewTeam) sp.set('scope', 'team');
      if (viewScope === 'team' && ownerFilter) sp.set('owner_id', ownerFilter);
      if (onlyWarning) sp.set('only_warning', 'true');
      if (keyword.trim()) sp.set('keyword', keyword.trim());

      const res = await fetch(`/api/my-customers?${sp.toString()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const json = (await res.json()) as {
        items: MyCustomerItem[];
        summary: typeof summary;
        team_summary?: TeamQuotaSummary | null;
        team_members_options?: typeof teamMembers;
      };
      setItems(json.items);
      setSummary(json.summary);
      setTeamSummary(json.team_summary ?? null);
      setTeamMembers(json.team_members_options ?? []);
      setSelectedIds([]);
    } finally {
      setLoading(false);
    }
  }, [stage, sort, onlyWarning, keyword, viewScope, ownerFilter, canViewTeam]);

  useEffect(() => {
    fetchData();
  }, [fetchData, refreshKey]);

  const handleStageChange = async (cust: MyCustomerItem, newStage: CustomerStage) => {
    const res = await fetch(`/api/my-customers/${cust.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stage: newStage }),
    });
    if (res.ok) {
      showToast(
        newStage === 'won'
          ? `「${cust.company_name}」已成交，自动进入重点保护（免回收、不占额）`
          : `已更新商机阶段为「${STAGE_LABELS[newStage]}」`,
      );
      fetchData();
    }
  };

  const copyPhone = async (phone: string) => {
    await navigator.clipboard.writeText(phone);
    showToast(`已复制手机号：${phone}`);
  };

  const handleToggleProtect = async (cust: MyCustomerItem) => {
    const protect = cust.pool_status !== 'protected';
    const res = await fetch('/api/pool/protect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_id: cust.id,
        protect,
        reason: protect ? '主管重点保护加锁' : '主管解除重点保护',
      }),
    });
    const json = (await res.json()) as { message?: string };
    showToast(res.ok ? (protect ? '已加锁重点保护' : '已解除重点保护') : json.message || '操作失败');
    if (res.ok) fetchData();
  };

  const handleReassignConfirm = async () => {
    if (reassignTargets.length === 0 || !reassignOwnerId) return;
    const res = await fetch('/api/pool/assign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_ids: reassignTargets.map((t) => t.id),
        target_owner_id: reassignOwnerId,
        reason: '客户库内主管转派',
      }),
    });
    const json = (await res.json()) as { summary?: { succeeded: number }; message?: string };
    showToast(res.ok ? `已转派 ${json.summary?.succeeded ?? 0} 家客户` : json.message || '转派失败');
    setReassignTargets([]);
    setReassignOwnerId('');
    if (res.ok) fetchData();
  };

  const holdRatio = summary.max_hold_count > 0
    ? Math.min(Math.round((summary.hold_count / summary.max_hold_count) * 100), 100)
    : 0;

  const releasableItems = items.filter((i) => i.pool_status === 'claimed');
  const allReleasableSelected =
    releasableItems.length > 0 && releasableItems.every((i) => selectedIds.includes(i.id));

  return (
    <div className="space-y-4">
      {toast && (
        <div className="fixed top-4 right-6 z-50 px-4 py-2.5 rounded-lg bg-slate-900 text-white text-xs shadow-lg">
          {toast}
        </div>
      )}

      {/* 标题与跳转 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {canViewTeam ? (viewScope === 'team' ? '团队客户库' : '我的独立客户库') : '我的客户库'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {canViewTeam
              ? '主管拥有独立私海额度，同时可切换查看与调配所管团队全部成员客户（跨团队严格隔离）'
              : '独占私海视图 · 显示明文联系方式 · 推进为「已成交」自动加锁重点保护'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canViewTeam && (
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
              <button
                onClick={() => { setViewScope('mine'); setOwnerFilter(''); }}
                className={`px-3 py-1.5 rounded-md font-medium transition-colors ${viewScope === 'mine' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:text-slate-900'}`}
              >
                我的独立客户库
              </button>
              <button
                onClick={() => setViewScope('team')}
                className={`px-3 py-1.5 rounded-md font-medium transition-colors ${viewScope === 'team' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:text-slate-900'}`}
              >
                团队客户库{teamSummary ? ` (${teamSummary.team_total_hold_count})` : ''}
              </button>
            </div>
          )}
          <a
            href={`/api/customers/export?scope=${viewScope === 'team' ? 'team_customers' : 'my_customers'}`}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50"
          >
            {viewScope === 'team' ? '导出团队客户' : '导出我的客户'}
          </a>
          <Link
            href="/pool"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700"
          >
            <Users className="w-4 h-4" /> 继续从客户池选单
          </Link>
        </div>
      </div>

      {/* 配额进度条（主管切换团队视图时展示双层容量公式） */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="font-medium text-slate-700">
            {viewScope === 'team' && teamSummary && !ownerFilter ? (
              <>
                团队客户库总容量：
                <span className="text-indigo-700 font-bold text-sm mx-1">{teamSummary.team_total_hold_count}</span>
                / {teamSummary.team_total_max_hold} 家
                <span className="ml-2 text-slate-400">
                  （主管独立 {teamSummary.manager_hold_count}/{teamSummary.manager_max_hold} + 成员合计 {teamSummary.members_hold_count}/{teamSummary.members_max_hold}）
                </span>
              </>
            ) : (
              <>
                持有额度进度：
                <span className="text-indigo-700 font-bold text-sm mx-1">{summary.hold_count}</span>
                / {summary.max_hold_count > 0 ? `${summary.max_hold_count} 家` : '不限'}
              </>
            )}
          </div>
          <div className="text-slate-500 inline-flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            已成交 / 重点保护：<strong className="text-emerald-700">{summary.protected_count} 家</strong>（豁免回收、不占额度）
          </div>
        </div>
        <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
          <div
            className={`h-full rounded-full transition-all ${holdRatio >= 90 ? 'bg-rose-500' : holdRatio >= 70 ? 'bg-amber-500' : 'bg-indigo-600'}`}
            style={{ width: `${holdRatio}%` }}
          />
        </div>
      </div>

      {/* 预警条 */}
      {summary.warning_count > 0 && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-800">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>
              你有 <strong>{summary.warning_count}</strong> 家客户即将或已经超过首跟/回访期限，若不及时写跟进将自动退回公共客户池。
            </span>
          </div>
          <button
            onClick={() => setOnlyWarning((v) => !v)}
            className="px-3 py-1 rounded-md bg-rose-600 text-white font-medium hover:bg-rose-700"
          >
            {onlyWarning ? '显示全部客户' : '一键筛出预警客户'}
          </button>
        </div>
      )}

      {/* 阶段 Tab + 搜索排序 */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {([
              ['all', '全部'],
              ['lead', '线索'],
              ['demo', '演示'],
              ['trial', '试用'],
              ['won', '已成交/保护'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setStage(key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  stage === key
                    ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                    : 'text-slate-600 hover:bg-slate-100 border border-transparent'
                }`}
              >
                {label} ({summary.by_stage[key] ?? 0})
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {viewScope === 'team' && teamMembers.length > 0 && (
              <select
                value={ownerFilter}
                onChange={(e) => setOwnerFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
              >
                <option value="">全部团队成员</option>
                {teamMembers.map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.full_name}（{m.hold_count}/{m.max_hold_count}）
                  </option>
                ))}
              </select>
            )}
            {selectedIds.length > 0 && canViewTeam && (
              <button
                onClick={() => setReassignTargets(items.filter((i) => selectedIds.includes(i.id)))}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" /> 批量转派 ({selectedIds.length})
              </button>
            )}
            {selectedIds.length > 0 && (
              <button
                onClick={() => setReleaseTargets(items.filter((i) => selectedIds.includes(i.id)))}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-medium hover:bg-rose-700"
              >
                <Undo2 className="w-3.5 h-3.5" /> 批量释放 ({selectedIds.length})
              </button>
            )}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="搜企业名 / 联系人 / 手机号"
                className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 w-52"
              />
            </div>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as typeof sort)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
            >
              <option value="reclaim_asc">按回收倒计时升序</option>
              <option value="last_follow_desc">按最近跟进倒序</option>
              <option value="tier_asc">按客户分级 A→C</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-100">
              <tr>
                <th className="w-10 px-4 py-2.5">
                  <input
                    type="checkbox"
                    checked={allReleasableSelected}
                    disabled={releasableItems.length === 0}
                    onChange={() =>
                      setSelectedIds(allReleasableSelected ? [] : releasableItems.map((i) => i.id))
                    }
                    className="rounded border-slate-300 text-indigo-600"
                  />
                </th>
                <th className="px-4 py-2.5 font-medium">企业名称</th>
                <th className="px-3 py-2.5 font-medium">分级 / 阶段</th>
                <th className="px-3 py-2.5 font-medium">联系人（明文）</th>
                <th className="px-3 py-2.5 font-medium">距自动回收</th>
                <th className="px-3 py-2.5 font-medium">最近跟进摘要</th>
                <th className="px-4 py-2.5 font-medium text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={7} className="py-12 text-center text-slate-400">加载我的客户库...</td></tr>
              ) : items.length === 0 ? (
                <tr><td colSpan={7} className="py-12 text-center text-slate-400">暂无符合条件的客户，去公共客户池选几家吧。</td></tr>
              ) : (
                items.map((c) => {
                  const ri = c.reclaim_info;
                  return (
                    <tr key={c.id} className="hover:bg-slate-50/80">
                      <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          disabled={c.pool_status !== 'claimed'}
                          checked={selectedIds.includes(c.id)}
                          onChange={() =>
                            setSelectedIds((prev) =>
                              prev.includes(c.id) ? prev.filter((x) => x !== c.id) : [...prev, c.id],
                            )
                          }
                          className="rounded border-slate-300 text-indigo-600 disabled:opacity-35"
                        />
                      </td>
                      <td className="px-4 py-3 max-w-[260px]">
                        <Link
                          href={`/customers/${c.id}`}
                          className="font-medium text-sm text-slate-900 truncate block hover:text-indigo-600 hover:underline"
                        >
                          {c.company_name}
                        </Link>
                        <div className="text-[11px] text-slate-400 mt-0.5 flex flex-wrap items-center gap-1.5">
                          {viewScope === 'team' && c.owner_name && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 font-medium">
                              {c.owner_name}
                            </span>
                          )}
                          <span>{c.pool_name} · {c.intended_products.join('/')}</span>
                        </div>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          {c.tier && (
                            <span
                              className={`px-1.5 py-0.5 rounded text-[11px] font-semibold ${
                                c.tier === 'A'
                                  ? 'bg-rose-50 text-rose-700'
                                  : c.tier === 'B'
                                    ? 'bg-amber-50 text-amber-700'
                                    : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {c.tier}
                            </span>
                          )}
                          <select
                            value={c.stage}
                            onChange={(e) => handleStageChange(c, e.target.value as CustomerStage)}
                            className="px-2 py-1 rounded border border-slate-200 bg-white text-xs"
                          >
                            {(Object.keys(STAGE_LABELS) as CustomerStage[]).map((st) => (
                              <option key={st} value={st}>{STAGE_LABELS[st]}</option>
                            ))}
                          </select>
                        </div>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="text-slate-800">
                          {c.primary_contact?.name || '-'}
                          {c.primary_contact?.role_title ? ` (${c.primary_contact.role_title})` : ''}
                        </div>
                        {c.primary_contact?.phone ? (
                          <button
                            onClick={() => copyPhone(c.primary_contact!.phone!)}
                            className="mt-0.5 inline-flex items-center gap-1 font-mono text-[11px] text-indigo-700 hover:underline"
                          >
                            {c.primary_contact.phone}
                            <Copy className="w-3 h-3" />
                          </button>
                        ) : (
                          <span className="text-slate-400">无号码</span>
                        )}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        {ri.reason_type === 'exempt' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px]">
                            <ShieldCheck className="w-3 h-3" /> 重点保护免回收
                          </span>
                        ) : ri.is_overdue ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[11px] font-medium">
                            <Clock className="w-3 h-3" /> 已超期（{ri.reason_type === 'first_follow' ? '未首跟' : '无跟进'}）
                          </span>
                        ) : ri.is_warning ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-medium">
                            <Clock className="w-3 h-3" /> 剩 {ri.days_left} 天 ({ri.reason_type === 'first_follow' ? '首跟' : '回访'})
                          </span>
                        ) : (
                          <span className="text-slate-600">
                            剩 {ri.days_left ?? '-'} 天（{ri.reason_type === 'first_follow' ? '待首跟' : '正常'}）
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 max-w-[260px]">
                        {c.latest_followup ? (
                          <div>
                            <div className="text-slate-700 truncate">{c.latest_followup.content}</div>
                            <div className="text-[11px] text-slate-400 mt-0.5">{formatDateTime(c.latest_followup.created_at)}</div>
                          </div>
                        ) : (
                          <span className="text-amber-600">尚未填写首次跟进</span>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            onClick={() => setFollowupTarget(c)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-indigo-600 text-white hover:bg-indigo-700"
                          >
                            <MessageSquarePlus className="w-3.5 h-3.5" /> 写跟进
                          </button>
                          {canViewTeam && (
                            <>
                              <button
                                onClick={() => setReassignTargets([c])}
                                title="转派给团队其他成员"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-white text-slate-600 hover:text-indigo-700 hover:border-indigo-200"
                              >
                                <ArrowLeftRight className="w-3.5 h-3.5" /> 转派
                              </button>
                              <button
                                onClick={() => handleToggleProtect(c)}
                                title={c.pool_status === 'protected' ? '解除重点保护' : '加锁重点保护'}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-white text-slate-600 hover:text-emerald-700 hover:border-emerald-200"
                              >
                                {c.pool_status === 'protected' ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                              </button>
                            </>
                          )}
                          {c.pool_status === 'claimed' && (
                            <button
                              onClick={() => setReleaseTargets([c])}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-white text-slate-600 hover:text-rose-600 hover:border-rose-200"
                            >
                              <Undo2 className="w-3.5 h-3.5" /> 释放
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <FollowupDrawer
        customer={followupTarget}
        onClose={() => setFollowupTarget(null)}
        onSaved={() => {
          showToast('跟进记录已保存，回收倒计时已重置！');
          fetchData();
        }}
      />
      <ReleaseModal
        customers={releaseTargets}
        onClose={() => setReleaseTargets([])}
        onReleased={(cnt) => {
          showToast(`已释放 ${cnt} 家客户回公共客户池，冷却期内本人不可重复认领`);
          fetchData();
        }}
      />

      {reassignTargets.length > 0 && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-sm shadow-xl overflow-hidden text-xs">
            <div className="px-5 py-4 border-b border-slate-100 font-semibold text-sm text-slate-900">
              转派客户（{reassignTargets.length} 家）
            </div>
            <div className="p-5 space-y-3">
              <div className="text-slate-500">
                请选择接收负责人（仅限本人或所管销售团队成员）：
              </div>
              <select
                value={reassignOwnerId}
                onChange={(e) => setReassignOwnerId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="">请选择目标负责人</option>
                {teamMembers.map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.full_name}（{ROLE_LABELS[m.role]} · 当前 {m.hold_count}/{m.max_hold_count}）
                  </option>
                ))}
              </select>
            </div>
            <div className="px-5 py-3 border-t border-slate-100 bg-slate-50 flex justify-end gap-2">
              <button onClick={() => setReassignTargets([])} className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600">
                取消
              </button>
              <button disabled={!reassignOwnerId} onClick={handleReassignConfirm} className="px-4 py-1.5 rounded-lg bg-indigo-600 text-white font-medium disabled:opacity-40">
                确认转派
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
