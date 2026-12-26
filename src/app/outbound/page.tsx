'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import {
  Ban,
  Bot,
  Flame,
  MessageSquareText,
  Pause,
  PhoneCall,
  Play,
  Plus,
  Sparkles,
  Square,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { useAuth } from '@/components/AppShell';
import { OutboundCampaignModal } from '@/components/outbound/OutboundCampaignModal';
import { useOutbound } from '@/components/outbound/OutboundContext';
import { cn, formatDateTime } from '@/lib/mask';
import {
  CALL_DISPOSITION_LABELS,
  CALL_STATUS_LABELS,
  DNC_SOURCE_LABELS,
  OUTBOUND_CAMPAIGN_STATUS_LABELS,
  OUTBOUND_HIGH_INTENT_ACTION_LABELS,
  type CallDncRecord,
  type CallRecord,
  type CustomerPool,
  type HighIntentLeadItem,
  type OutboundCampaign,
  type OutboundOverviewStats,
  type OutboundScript,
} from '@/lib/types';

type OutboundTab = 'campaigns' | 'high_intent' | 'scripts' | 'calls' | 'blacklist';

function OutboundPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, refreshKey } = useAuth();
  const { dialCustomer } = useOutbound();

  const initialTab = searchParams.get('tab');
  const [tab, setTab] = useState<OutboundTab>(
    initialTab === 'high_intent' || initialTab === 'scripts' || initialTab === 'calls' || initialTab === 'blacklist'
      ? initialTab
      : 'campaigns',
  );

  const [overview, setOverview] = useState<OutboundOverviewStats | null>(null);
  const [campaigns, setCampaigns] = useState<OutboundCampaign[]>([]);
  const [highIntent, setHighIntent] = useState<HighIntentLeadItem[]>([]);
  const [scripts, setScripts] = useState<OutboundScript[]>([]);
  const [calls, setCalls] = useState<CallRecord[]>([]);
  const [blacklist, setBlacklist] = useState<CallDncRecord[]>([]);
  const [pools, setPools] = useState<CustomerPool[]>([]);
  const [assignees, setAssignees] = useState<Array<{ id: string; full_name: string }>>([]);

  const [createOpen, setCreateOpen] = useState(false);
  const [expandedCallId, setExpandedCallId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // 新建话术表单
  const [showNewScript, setShowNewScript] = useState(false);
  const [scriptForm, setScriptForm] = useState({
    name: '',
    category: '代账获客',
    target_product: '乐智蜂AI版',
    opening_text: '',
    external_script_id: '',
  });

  // 新增黑名单表单
  const [dncForm, setDncForm] = useState({ phone: '', company_name: '', reason: '' });

  const urlCustomerIds = searchParams.get('customer_ids');
  const urlPoolId = searchParams.get('pool_id');

  const canManage = Boolean(user && ['boss', 'admin', 'sales_manager'].includes(user.role));

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  const switchTab = (next: OutboundTab) => {
    setTab(next);
    router.replace(next === 'campaigns' ? '/outbound' : `/outbound?tab=${next}`, { scroll: false });
  };

  const loadAll = useCallback(async () => {
    const [ovRes, campRes, hiRes, scRes, caRes, dncRes, poolRes] = await Promise.all([
      fetch('/api/outbound/overview', { cache: 'no-store' }),
      fetch('/api/outbound/campaigns', { cache: 'no-store' }),
      fetch('/api/outbound/high-intent?only_in_pool=true', { cache: 'no-store' }),
      fetch('/api/outbound/scripts', { cache: 'no-store' }),
      fetch('/api/outbound/calls', { cache: 'no-store' }),
      fetch('/api/outbound/blacklist', { cache: 'no-store' }),
      fetch('/api/admin/pools', { cache: 'no-store' }),
    ]);
    if (ovRes.ok) setOverview(await ovRes.json());
    if (campRes.ok) setCampaigns(((await campRes.json()) as { items: OutboundCampaign[] }).items);
    if (hiRes.ok) setHighIntent(((await hiRes.json()) as { items: HighIntentLeadItem[] }).items);
    if (scRes.ok) setScripts(((await scRes.json()) as { items: OutboundScript[] }).items);
    if (caRes.ok) setCalls(((await caRes.json()) as { items: CallRecord[] }).items);
    if (dncRes.ok) setBlacklist(((await dncRes.json()) as { items: CallDncRecord[] }).items);
    if (poolRes.ok) {
      const pj = (await poolRes.json()) as { pools?: CustomerPool[] };
      setPools(pj.pools ?? []);
    }
    if (canManage) {
      const seatRes = await fetch('/api/admin/outbound-seats', { cache: 'no-store' });
      if (seatRes.ok) {
        const sj = (await seatRes.json()) as { users?: Array<{ id: string; full_name: string }> };
        setAssignees(sj.users ?? []);
      }
    }
  }, [canManage]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, refreshKey]);

  // 若从公海勾选跳转过来，自动弹出新建任务窗口
  useEffect(() => {
    if (canManage && (searchParams.get('create') === '1' || urlCustomerIds)) {
      setCreateOpen(true);
    }
  }, [canManage, searchParams, urlCustomerIds]);

  const handleCampaignAction = async (
    campaignId: string,
    action: 'start' | 'pause' | 'stop' | 'simulate_batch',
  ) => {
    const res = await fetch(`/api/outbound/campaigns/${campaignId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, batch_size: 5 }),
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (!res.ok) {
      showToast(json.message || '操作失败');
      return;
    }
    showToast(json.message || '已更新任务状态');
    void loadAll();
  };

  const handleClaimLead = async (customerId: string, companyName: string) => {
    const res = await fetch('/api/pool/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customer_ids: [customerId] }),
    });
    const json = (await res.json().catch(() => ({}))) as {
      summary?: { succeeded: number };
      failed?: Array<{ message: string }>;
    };
    if ((json.summary?.succeeded ?? 0) > 0) {
      showToast(`已成功认领高意向客户「${companyName}」入我的客户库`);
      void loadAll();
    } else {
      showToast(json.failed?.[0]?.message || '认领失败');
    }
  };

  const handleApplySummary = async (callId: string, createTask: boolean) => {
    const res = await fetch(`/api/outbound/calls/${callId}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'apply_summary', create_task: createTask }),
    });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    showToast(json.message || (res.ok ? '已应用 AI 复盘' : '操作失败'));
  };

  const handleCreateScript = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/outbound/scripts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: scriptForm.name,
        category: scriptForm.category,
        target_product: scriptForm.target_product || null,
        opening_text: scriptForm.opening_text,
        external_script_id: scriptForm.external_script_id || null,
      }),
    });
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { message?: string };
      showToast(j.message || '创建话术失败');
      return;
    }
    setShowNewScript(false);
    setScriptForm({ name: '', category: '代账获客', target_product: '乐智蜂AI版', opening_text: '', external_script_id: '' });
    showToast('已新建话术 SOP 模板');
    void loadAll();
  };

  const handleAddDnc = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/outbound/blacklist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(dncForm),
    });
    const j = (await res.json().catch(() => ({}))) as { message?: string };
    if (!res.ok) {
      showToast(j.message || '拉黑失败');
      return;
    }
    setDncForm({ phone: '', company_name: '', reason: '' });
    showToast('已加入免打扰黑名单');
    void loadAll();
  };

  const handleRemoveDnc = async (id: string) => {
    await fetch(`/api/outbound/blacklist/${id}`, { method: 'DELETE' });
    showToast('已移出免打扰黑名单');
    void loadAll();
  };

  const preselectedIds = urlCustomerIds
    ? urlCustomerIds.split(',').map((s) => s.trim()).filter(Boolean)
    : [];

  return (
    <div className="space-y-4">
      {toast && (
        <div className="fixed top-20 right-6 z-50 px-4 py-2.5 rounded-lg bg-[#122a4d] text-white text-xs shadow-xl">
          {toast}
        </div>
      )}

      {/* 顶部卡片 */}
      <div className="bg-white rounded-xl border border-[#e5ebf3] shadow-[0_1px_3px_rgba(18,42,77,0.04)] overflow-hidden">
        <div className="px-5 pt-4 pb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <Bot className="w-5 h-5 text-[#2573e8]" />
              智能外呼中心
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              AI 机器人批量扫公海筛选高意向 · 人工一键隐私外呼 · 自动写跟进保活 · 空接口插件化可随时对接外部厂商
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {overview && (
              <span
                className={cn(
                  'px-2.5 py-1 rounded-full border font-medium',
                  overview.provider_type === 'mock_simulator'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : overview.is_placeholder
                      ? 'bg-amber-50 border-amber-200 text-amber-800'
                      : 'bg-[#eef5ff] border-[#bdd8ff] text-[#2573e8]',
                )}
              >
                通道：{overview.provider_label}
              </span>
            )}
            {(user?.role === 'boss' || user?.role === 'admin') && (
              <Link
                href="/admin/pool?tab=outbound"
                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 font-medium"
              >
                接口与坐席配置
              </Link>
            )}
            {canManage && (
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#3f8cff] text-white font-semibold hover:bg-[#2573e8]"
              >
                <Plus className="w-4 h-4" /> 新建 AI 扫公海任务
              </button>
            )}
          </div>
        </div>

        {/* 5 Tab */}
        <div className="px-5 border-t border-slate-100 flex flex-wrap items-center gap-5 text-sm">
          {([
            ['campaigns', 'AI 扫公海任务', Bot, campaigns.length],
            ['high_intent', '高意向筛出池', Flame, highIntent.length],
            ['scripts', '代账话术 SOP 库', MessageSquareText, scripts.length],
            ['calls', '通话记录与 AI 复盘', PhoneCall, calls.length],
            ['blacklist', '免打扰黑名单', Ban, blacklist.length],
          ] as Array<[OutboundTab, string, typeof Bot, number]>).map(([key, label, Icon, count]) => (
            <button
              key={key}
              type="button"
              onClick={() => switchTab(key)}
              className={cn(
                'py-3 border-b-2 inline-flex items-center gap-1.5 font-medium transition-colors',
                tab === key
                  ? 'border-[#3f8cff] text-[#2573e8]'
                  : 'border-transparent text-slate-500 hover:text-slate-800',
              )}
            >
              <Icon className="w-4 h-4" />
              <span>{label}</span>
              <span className="text-[12px] px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600 font-mono">
                {count}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* KPI */}
      {overview && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <div className="text-xs text-slate-500">累计外呼量</div>
            <div className="text-2xl font-bold text-slate-900 mt-1">{overview.total_calls}</div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <div className="text-xs text-slate-500">接通率</div>
            <div className="text-2xl font-bold text-indigo-700 mt-1">{overview.connect_rate}%</div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <div className="text-xs text-slate-500">公海待认领高意向</div>
            <div className="text-2xl font-bold text-emerald-700 mt-1">{overview.high_intent_in_pool_count}</div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <div className="text-xs text-slate-500">执行中批量任务</div>
            <div className="text-2xl font-bold text-[#2573e8] mt-1">{overview.running_campaigns_count}</div>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <div className="text-xs text-slate-500">DNC 黑名单数</div>
            <div className="text-2xl font-bold text-rose-600 mt-1">{overview.dnc_count}</div>
          </div>
        </div>
      )}

      {/* Tab 1: AI 扫公海任务 */}
      {tab === 'campaigns' && (
        <div className="space-y-3">
          {overview?.is_placeholder && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
              <span>
                <strong>空接口占位提示：</strong>当前尚未接入真实外呼线路。您可以随时把厂商文档交给我接入，或由管理员在「接口与坐席配置」中临时切换为<strong>内置仿真测试通道</strong>，立刻体验 AI 批量扫公海与高意向自动筛出全流程。
              </span>
              {(user?.role === 'boss' || user?.role === 'admin') && (
                <Link href="/admin/pool?tab=outbound" className="text-[#2573e8] font-semibold underline shrink-0">
                  前往切换通道 →
                </Link>
              )}
            </div>
          )}

          {campaigns.length === 0 ? (
            <div className="bg-white rounded-xl border border-slate-200 py-16 text-center space-y-3">
              <Bot className="w-10 h-10 text-slate-300 mx-auto" />
              <div className="text-sm text-slate-500">暂无 AI 扫公海批量外呼任务</div>
              {canManage && (
                <button
                  type="button"
                  onClick={() => setCreateOpen(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#3f8cff] text-white text-xs font-semibold"
                >
                  <Plus className="w-4 h-4" /> 创建第一个 AI 扫公海任务
                </button>
              )}
            </div>
          ) : (
            campaigns.map((c) => {
              const pct = c.total_targets > 0 ? Math.min(100, Math.round((c.completed_count / c.total_targets) * 100)) : 0;
              return (
                <div key={c.id} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-sm text-slate-900">{c.name}</span>
                        <span className="px-2 py-0.5 rounded-full text-[12px] font-medium bg-indigo-50 text-indigo-700">
                          {OUTBOUND_CAMPAIGN_STATUS_LABELS[c.status]}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 flex flex-wrap gap-x-4 gap-y-1">
                        <span>客户池：{c.pool_name || '公海池'}</span>
                        <span>话术：{c.script_name || '默认'}</span>
                        <span>策略：{OUTBOUND_HIGH_INTENT_ACTION_LABELS[c.high_intent_action]}</span>
                        <span>创建：{formatDateTime(c.created_at)}</span>
                      </div>
                    </div>
                    {canManage && (
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        {overview?.provider_type === 'mock_simulator' && c.completed_count < c.total_targets && (
                          <button
                            type="button"
                            onClick={() => void handleCampaignAction(c.id, 'simulate_batch')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-medium hover:bg-emerald-700"
                          >
                            <Sparkles className="w-3.5 h-3.5" /> 模拟外呼 5 家
                          </button>
                        )}
                        {(c.status === 'draft' || c.status === 'paused') && (
                          <button
                            type="button"
                            onClick={() => void handleCampaignAction(c.id, 'start')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#3f8cff] text-white font-medium hover:bg-[#2573e8]"
                          >
                            <Play className="w-3.5 h-3.5" /> 启动
                          </button>
                        )}
                        {c.status === 'running' && (
                          <button
                            type="button"
                            onClick={() => void handleCampaignAction(c.id, 'pause')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-800 font-medium"
                          >
                            <Pause className="w-3.5 h-3.5" /> 暂停
                          </button>
                        )}
                        {c.status !== 'completed' && c.status !== 'stopped' && (
                          <button
                            type="button"
                            onClick={() => void handleCampaignAction(c.id, 'stop')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                          >
                            <Square className="w-3.5 h-3.5" /> 终止
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="space-y-1.5 text-xs">
                    <div className="flex flex-wrap justify-between gap-2 text-slate-600">
                      <span>进度：{c.completed_count} / {c.total_targets}（{pct}%）</span>
                      <span>
                        已接通 <strong className="text-slate-900">{c.connected_count}</strong> ·
                        筛出 A/B 高意向 <strong className="text-emerald-700">{c.high_intent_count}</strong>
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div className="h-full bg-[#3f8cff] rounded-full transition-all" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Tab 2: 高意向筛出池 */}
      {tab === 'high_intent' && (
        <div className="space-y-3">
          {highIntent.length === 0 ? (
            <div className="bg-white rounded-xl border border-slate-200 py-16 text-center text-sm text-slate-400">
              暂无待认领的 AI 筛出高意向客户（A/B 级）
            </div>
          ) : (
            highIntent.map((lead) => (
              <div key={lead.customer_id} className="bg-white rounded-xl border border-emerald-200/80 p-5 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link href={`/customers/${lead.customer_id}`} className="font-bold text-sm text-slate-900 hover:text-[#2573e8]">
                        {lead.company_name}
                      </Link>
                      <span
                        className={cn(
                          'px-2 py-0.5 rounded-full text-[12px] font-semibold',
                          lead.tier === 'A' ? 'bg-rose-50 text-rose-700 border border-rose-200' : 'bg-amber-50 text-amber-700 border border-amber-200',
                        )}
                      >
                        {lead.tier === 'A' ? 'A · 高意向' : 'B · 中意向'}
                      </span>
                      <span className="text-xs text-slate-400">{lead.pool_name}</span>
                    </div>
                    <div className="text-xs text-slate-500 flex flex-wrap gap-x-4">
                      <span>联系人：{lead.contact_name || '--'}</span>
                      <span className="font-mono">{lead.phone_masked}</span>
                      <span>时长：{lead.latest_duration_sec} 秒</span>
                      <span>{formatDateTime(lead.latest_called_at)}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => void dialCustomer({ customer_id: lead.customer_id, company_name: lead.company_name })}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 font-medium"
                    >
                      <PhoneCall className="w-3.5 h-3.5" /> 回拨
                    </button>
                    {lead.can_claim && (
                      <button
                        type="button"
                        onClick={() => void handleClaimLead(lead.customer_id, lead.company_name)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#3f8cff] text-white font-semibold hover:bg-[#2573e8]"
                      >
                        <UserPlus className="w-3.5 h-3.5" /> 一键认领入我库
                      </button>
                    )}
                  </div>
                </div>
                {lead.latest_ai_summary && (
                  <div className="rounded-lg bg-emerald-50/50 border border-emerald-100 p-3 text-xs text-slate-700 space-y-1">
                    <div><strong className="text-emerald-800">AI 摘要：</strong>{lead.latest_ai_summary.summary}</div>
                    {lead.latest_ai_summary.next_follow_suggestion && (
                      <div className="text-slate-500"><strong>建议动作：</strong>{lead.latest_ai_summary.next_follow_suggestion}</div>
                    )}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* Tab 3: 话术 SOP 库 */}
      {tab === 'scripts' && (
        <div className="space-y-3">
          {canManage && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setShowNewScript((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#3f8cff] text-white text-xs font-semibold"
              >
                <Plus className="w-4 h-4" /> {showNewScript ? '收起表单' : '新增话术模板'}
              </button>
            </div>
          )}

          {showNewScript && (
            <form onSubmit={handleCreateScript} className="bg-white rounded-xl border border-[#bdd8ff] p-4 space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  required
                  value={scriptForm.name}
                  onChange={(e) => setScriptForm((p) => ({ ...p, name: e.target.value }))}
                  placeholder="话术名称 *"
                  className="px-3 py-2 rounded-lg border border-slate-200"
                />
                <input
                  value={scriptForm.target_product}
                  onChange={(e) => setScriptForm((p) => ({ ...p, target_product: e.target.value }))}
                  placeholder="主推产品（如 乐智蜂AI版）"
                  className="px-3 py-2 rounded-lg border border-slate-200"
                />
                <input
                  value={scriptForm.external_script_id}
                  onChange={(e) => setScriptForm((p) => ({ ...p, external_script_id: e.target.value }))}
                  placeholder="外部厂商话术 ID（可选）"
                  className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              <textarea
                required
                rows={3}
                value={scriptForm.opening_text}
                onChange={(e) => setScriptForm((p) => ({ ...p, opening_text: e.target.value }))}
                placeholder="开场白话术..."
                className="w-full px-3 py-2 rounded-lg border border-slate-200"
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setShowNewScript(false)} className="px-3 py-1.5 rounded-lg border border-slate-200">
                  取消
                </button>
                <button type="submit" className="px-4 py-1.5 rounded-lg bg-[#3f8cff] text-white font-semibold">
                  保存模板
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            {scripts.map((s) => (
              <div key={s.id} className="bg-white rounded-xl border border-slate-200 p-4 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-bold text-sm text-slate-900">{s.name}</div>
                    <div className="text-slate-400 mt-0.5">{s.category} · 主推 {s.target_product || '通用'}</div>
                  </div>
                  <span className={cn('px-2 py-0.5 rounded-full text-[11px] font-medium', s.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500')}>
                    {s.is_active ? '启用' : '停用'}
                  </span>
                </div>
                <div className="rounded-lg bg-slate-50 p-2.5 text-slate-600 leading-relaxed">
                  <strong>开场白：</strong>{s.opening_text}
                </div>
                {s.nodes.length > 0 && (
                  <div className="space-y-1 text-[11px] text-slate-500">
                    {s.nodes.map((n) => (
                      <div key={n.key}>• <strong>{n.title}：</strong>{n.prompt}</div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tab 4: 通话记录与 AI 复盘 */}
      {tab === 'calls' && (
        <div className="space-y-2.5">
          {calls.length === 0 ? (
            <div className="bg-white rounded-xl border border-slate-200 py-16 text-center text-sm text-slate-400">
              暂无通话记录
            </div>
          ) : (
            calls.map((c) => {
              const expanded = expandedCallId === c.id;
              return (
                <div key={c.id} className="bg-white rounded-xl border border-slate-200 p-4 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={cn('px-2 py-0.5 rounded-full font-medium', c.call_mode === 'ai_bot' ? 'bg-indigo-50 text-indigo-700' : 'bg-sky-50 text-sky-700')}>
                        {c.call_mode === 'ai_bot' ? 'AI 外呼' : '人工外呼'}
                      </span>
                      <span className="font-bold text-slate-900">{c.company_name || '未知客户'}</span>
                      <span className="font-mono text-slate-500">{c.phone_masked}</span>
                      <span className="text-slate-400">{CALL_STATUS_LABELS[c.status]} · {c.duration_sec}s</span>
                      {c.disposition && (
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                          {CALL_DISPOSITION_LABELS[c.disposition]}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-slate-400">{formatDateTime(c.created_at)}</span>
                      {c.ai_summary && c.customer_id && (
                        <button
                          type="button"
                          onClick={() => void handleApplySummary(c.id, true)}
                          className="px-2.5 py-1 rounded border border-[#bdd8ff] bg-[#eef5ff] text-[#2573e8] font-medium hover:bg-[#dbe9ff]"
                        >
                          回写并建待办
                        </button>
                      )}
                      {c.transcript.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setExpandedCallId(expanded ? null : c.id)}
                          className="px-2.5 py-1 rounded border border-slate-200 text-slate-600 hover:bg-slate-50"
                        >
                          {expanded ? '收起转写' : '查看转写'}
                        </button>
                      )}
                    </div>
                  </div>
                  {c.ai_summary && (
                    <div className="text-slate-600">
                      <strong className="text-indigo-700 mr-1">AI 复盘：</strong>{c.ai_summary.summary}
                    </div>
                  )}
                  {expanded && c.transcript.length > 0 && (
                    <div className="rounded-lg bg-slate-50 border border-slate-100 p-3 space-y-1.5">
                      {c.transcript.map((t, idx) => (
                        <div key={idx} className={cn('flex gap-2', t.speaker === 'customer' ? 'text-slate-900' : 'text-indigo-700')}>
                          <span className="font-semibold shrink-0 w-10">{t.speaker === 'customer' ? '客户：' : t.speaker === 'ai' ? 'AI：' : '坐席：'}</span>
                          <span>{t.text}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Tab 5: 免打扰黑名单 */}
      {tab === 'blacklist' && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4 text-xs">
          <form onSubmit={handleAddDnc} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <input
              required
              value={dncForm.phone}
              onChange={(e) => setDncForm((p) => ({ ...p, phone: e.target.value }))}
              placeholder="手机号 / 座机号 *"
              className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
            />
            <input
              value={dncForm.company_name}
              onChange={(e) => setDncForm((p) => ({ ...p, company_name: e.target.value }))}
              placeholder="企业名称（可选）"
              className="px-3 py-2 rounded-lg border border-slate-200"
            />
            <input
              value={dncForm.reason}
              onChange={(e) => setDncForm((p) => ({ ...p, reason: e.target.value }))}
              placeholder="拉黑原因（如客户明确勿扰）"
              className="px-3 py-2 rounded-lg border border-slate-200"
            />
            <button type="submit" className="px-4 py-2 rounded-lg bg-rose-600 text-white font-semibold hover:bg-rose-700">
              加入黑名单
            </button>
          </form>

          <div className="divide-y divide-slate-100 border border-slate-100 rounded-xl">
            {blacklist.length === 0 ? (
              <div className="py-8 text-center text-slate-400">暂无免打扰黑名单号码</div>
            ) : (
              blacklist.map((b) => (
                <div key={b.id} className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span className="font-mono font-semibold text-slate-900">{b.phone_masked || b.phone}</span>
                    {b.company_name && <span className="text-slate-600">{b.company_name}</span>}
                    <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700">{DNC_SOURCE_LABELS[b.source]}</span>
                    <span className="text-slate-500">{b.reason}</span>
                  </div>
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => void handleRemoveDnc(b.id)}
                      className="p-1.5 rounded text-slate-400 hover:bg-slate-100 hover:text-rose-600"
                      title="移出黑名单"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {createOpen && (
        <OutboundCampaignModal
          initialCustomerIds={preselectedIds}
          initialPoolId={urlPoolId}
          pools={pools}
          scripts={scripts}
          assigneeOptions={assignees}
          onClose={() => {
            setCreateOpen(false);
            if (urlCustomerIds || searchParams.get('create')) {
              router.replace('/outbound', { scroll: false });
            }
          }}
          onCreated={({ warning }) => {
            setCreateOpen(false);
            showToast(warning ? `任务已创建为草稿：${warning}` : '已创建 AI 扫公海任务');
            router.replace('/outbound', { scroll: false });
            void loadAll();
          }}
        />
      )}
    </div>
  );
}

export default function OutboundPage() {
  return (
    <Suspense fallback={<div className="py-16 text-center text-sm text-slate-400">加载智能外呼中心...</div>}>
      <OutboundPageInner />
    </Suspense>
  );
}
