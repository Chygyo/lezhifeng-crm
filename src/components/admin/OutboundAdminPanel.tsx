'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Copy, Loader2, PhoneCall, PlugZap, Save, Trash2 } from 'lucide-react';
import {
  OUTBOUND_PROVIDER_LABELS,
  ROLE_LABELS,
  type AppRole,
  type OutboundConfigView,
  type OutboundProviderType,
  type OutboundSeatBinding,
} from '@/lib/types';

export function OutboundAdminPanel({ isAdmin }: { isAdmin: boolean }) {
  const [config, setConfig] = useState<OutboundConfigView | null>(null);
  const [providerType, setProviderType] = useState<OutboundProviderType>('unconfigured');
  const [enabled, setEnabled] = useState(false);
  const [apiBaseUrl, setApiBaseUrl] = useState('');
  const [appId, setAppId] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [callerNo, setCallerNo] = useState('');
  const [cooldownDays, setCooldownDays] = useState(7);
  const [maxConcurrency, setMaxConcurrency] = useState(5);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [seats, setSeats] = useState<OutboundSeatBinding[]>([]);
  const [users, setUsers] = useState<Array<{ id: string; full_name: string; role: AppRole }>>([]);
  const [seatForm, setSeatForm] = useState({ user_id: '', seat_no: '', caller_number: '', ext_number: '' });

  const loadAll = useCallback(async () => {
    const [cfgRes, seatRes] = await Promise.all([
      isAdmin ? fetch('/api/admin/outbound-config', { cache: 'no-store' }) : Promise.resolve(null),
      fetch('/api/admin/outbound-seats', { cache: 'no-store' }),
    ]);
    if (cfgRes?.ok) {
      const j = (await cfgRes.json()) as { config: OutboundConfigView };
      setConfig(j.config);
      setProviderType(j.config.provider_type);
      setEnabled(j.config.enabled);
      setApiBaseUrl(j.config.api_base_url || '');
      setAppId(j.config.app_id || '');
      setCallerNo(j.config.default_caller_number || '');
      setCooldownDays(j.config.cooldown_days);
      setMaxConcurrency(j.config.max_concurrency);
    }
    if (seatRes.ok) {
      const j = (await seatRes.json()) as {
        seats: OutboundSeatBinding[];
        users: Array<{ id: string; full_name: string; role: AppRole }>;
      };
      setSeats(j.seats);
      setUsers(j.users);
      if (!seatForm.user_id && j.users[0]) {
        setSeatForm((prev) => ({ ...prev, user_id: j.users[0].id }));
      }
    }
  }, [isAdmin, seatForm.user_id]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    setTestResult(null);
    try {
      const res = await fetch('/api/admin/outbound-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider_type: providerType,
          enabled,
          api_base_url: apiBaseUrl || null,
          app_id: appId || null,
          api_key: apiKey || undefined,
          api_secret: apiSecret || undefined,
          webhook_secret: webhookSecret || undefined,
          default_caller_number: callerNo || null,
          cooldown_days: cooldownDays,
          max_concurrency: maxConcurrency,
        }),
      });
      const j = (await res.json().catch(() => ({}))) as { config?: OutboundConfigView; message?: string };
      if (!res.ok) {
        setNotice(j.message || '保存失败');
        return;
      }
      if (j.config) setConfig(j.config);
      setApiKey('');
      setApiSecret('');
      setWebhookSecret('');
      setNotice('外呼接口配置已保存');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch('/api/admin/outbound-config/test', { method: 'POST' });
      const j = (await res.json()) as { ok: boolean; message: string };
      setTestResult(j);
    } finally {
      setTesting(false);
    }
  };

  const handleSaveSeat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!seatForm.user_id || !seatForm.seat_no.trim()) return;
    const res = await fetch('/api/admin/outbound-seats', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        user_id: seatForm.user_id,
        seat_no: seatForm.seat_no.trim(),
        caller_number: seatForm.caller_number.trim() || null,
        ext_number: seatForm.ext_number.trim() || null,
      }),
    });
    if (res.ok) {
      setSeatForm((prev) => ({ ...prev, seat_no: '', caller_number: '', ext_number: '' }));
      setNotice('坐席绑定已更新');
      void loadAll();
    }
  };

  const handleDeleteSeat = async (userId: string) => {
    await fetch(`/api/admin/outbound-seats/${userId}`, { method: 'DELETE' });
    void loadAll();
  };

  const webhookFullUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/webhooks/outbound/${providerType}`
      : `/api/webhooks/outbound/${providerType}`;

  return (
    <div className="space-y-5">
      {notice && (
        <div className="rounded-lg bg-[#122a4d] text-white px-4 py-2.5 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-300" /> {notice}
        </div>
      )}

      {isAdmin && (
        <form onSubmit={handleSave} className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <PlugZap className="w-4 h-4 text-[#2573e8]" />
                外呼通信供应商与空接口插槽
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                当前采用插件化空接口设计：拿到厂商 API 文档后填入对应适配器即可真打，无需改动前端与表结构；测试阶段可先选「内置仿真测试通道」。
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300"
              />
              启用外呼通道
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <label className="space-y-1 md:col-span-2">
              <span className="font-medium text-slate-700">外呼协议适配器</span>
              <select
                value={providerType}
                onChange={(e) => setProviderType(e.target.value as OutboundProviderType)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white font-medium"
              >
                {(Object.keys(OUTBOUND_PROVIDER_LABELS) as OutboundProviderType[]).map((k) => (
                  <option key={k} value={k}>{OUTBOUND_PROVIDER_LABELS[k]}</option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-medium text-slate-700">API Base URL（厂商地址）</span>
              <input
                value={apiBaseUrl}
                onChange={(e) => setApiBaseUrl(e.target.value)}
                placeholder="https://api.vendor.com/v1"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">AppID / 实例 ID</span>
              <input
                value={appId}
                onChange={(e) => setAppId(e.target.value)}
                placeholder="接入厂商时填写"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">
                API Key {config?.has_api_key && <span className="text-emerald-600 font-mono">（已配置 {config.api_key_masked}）</span>}
              </span>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="留空则保持不变"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">
                API Secret {config?.has_api_secret && <span className="text-emerald-600 font-mono">（已配置 {config.api_secret_masked}）</span>}
              </span>
              <input
                type="password"
                value={apiSecret}
                onChange={(e) => setApiSecret(e.target.value)}
                placeholder="留空则保持不变"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">
                Webhook 验签密钥 {config?.has_webhook_secret && <span className="text-emerald-600 font-mono">（已配置）</span>}
              </span>
              <input
                type="password"
                value={webhookSecret}
                onChange={(e) => setWebhookSecret(e.target.value)}
                placeholder="用于厂商回调 HMAC 验签"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">默认外显主叫号</span>
              <input
                value={callerNo}
                onChange={(e) => setCallerNo(e.target.value)}
                placeholder="如 0595-xxxxxxx"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">防重呼冷却天数（同号码）</span>
              <input
                type="number"
                min={0}
                max={90}
                value={cooldownDays}
                onChange={(e) => setCooldownDays(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">最大并发线路数</span>
              <input
                type="number"
                min={1}
                max={200}
                value={maxConcurrency}
                onChange={(e) => setMaxConcurrency(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
              />
            </label>
          </div>

          <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 truncate">
              <span className="text-slate-500 mr-2">标准回调 Webhook 地址：</span>
              <code className="font-mono text-slate-800">{webhookFullUrl}</code>
            </div>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(webhookFullUrl);
                setNotice('已复制 Webhook 回调地址');
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 shrink-0"
            >
              <Copy className="w-3.5 h-3.5" /> 复制
            </button>
          </div>

          {testResult && (
            <div
              className={`rounded-lg px-3.5 py-2.5 text-xs border ${
                testResult.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : 'bg-amber-50 border-amber-200 text-amber-800'
              }`}
            >
              {testResult.message}
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              disabled={testing}
              onClick={() => void handleTest()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 disabled:opacity-50"
            >
              {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <PhoneCall className="w-3.5 h-3.5" />}
              测试连通性
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-[#3f8cff] text-white text-xs font-semibold hover:bg-[#2573e8] disabled:opacity-50"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              保存配置
            </button>
          </div>
        </form>
      )}

      {/* 员工坐席绑定 */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900">CRM 账号与外部坐席号绑定</h3>
          <p className="text-xs text-slate-500 mt-0.5">人工一键外呼时将自动携带销售对应的坐席号与外显号码。</p>
        </div>

        {isAdmin && (
          <form onSubmit={handleSaveSeat} className="grid grid-cols-1 sm:grid-cols-5 gap-2 text-xs">
            <select
              value={seatForm.user_id}
              onChange={(e) => setSeatForm((p) => ({ ...p, user_id: e.target.value }))}
              className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
            >
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.full_name}（{ROLE_LABELS[u.role]}）
                </option>
              ))}
            </select>
            <input
              required
              value={seatForm.seat_no}
              onChange={(e) => setSeatForm((p) => ({ ...p, seat_no: e.target.value }))}
              placeholder="外部坐席号 *"
              className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
            />
            <input
              value={seatForm.caller_number}
              onChange={(e) => setSeatForm((p) => ({ ...p, caller_number: e.target.value }))}
              placeholder="专属外显号码（可选）"
              className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
            />
            <input
              value={seatForm.ext_number}
              onChange={(e) => setSeatForm((p) => ({ ...p, ext_number: e.target.value }))}
              placeholder="分机号（可选）"
              className="px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
            />
            <button type="submit" className="px-3 py-2 rounded-lg bg-slate-900 text-white font-medium hover:bg-slate-800">
              绑定 / 更新
            </button>
          </form>
        )}

        <div className="divide-y divide-slate-100 border border-slate-100 rounded-xl text-xs">
          {seats.length === 0 ? (
            <div className="py-6 text-center text-slate-400">暂未绑定外部坐席（接入真实外呼接口后再配置即可）</div>
          ) : (
            seats.map((s) => (
              <div key={s.id} className="px-4 py-2.5 flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span className="font-semibold text-slate-900">{s.user_name}</span>
                  <span className="font-mono text-slate-600">坐席号：{s.seat_no}</span>
                  {s.caller_number && <span className="font-mono text-slate-500">外显：{s.caller_number}</span>}
                  {s.ext_number && <span className="font-mono text-slate-500">分机：{s.ext_number}</span>}
                </div>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => void handleDeleteSeat(s.user_id)}
                    className="p-1.5 rounded text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
