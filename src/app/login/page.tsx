'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import {
  Hexagon,
  ShieldCheck,
  Smartphone,
  Lock,
  Eye,
  EyeOff,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  KeyRound,
  Info,
  Loader2,
} from 'lucide-react';
import { useAuth } from '@/components/AppShell';

const DEFAULT_TEST_ACCOUNTS = [
  { name: '老板（经营驾驶舱）', role: '老板', phone: '13800000001' },
  { name: '系统管理员（系统管理台）', role: '系统管理员', phone: '13800000000' },
  { name: '林主管（销售主管台）', role: '销售主管', phone: '13800000002' },
  { name: '张三（一线销售工作台）', role: '普通销售', phone: '13800000003' },
  { name: '李四（一线销售工作台）', role: '普通销售', phone: '13800000004' },
  { name: '王客服（实施客服）', role: '实施客服', phone: '13800000005' },
];

type LoginTab = 'password' | 'code';

function safeNextPath(raw: string | null): string {
  if (!raw) return '/';
  if (raw.startsWith('/') && !raw.startsWith('//')) return raw;
  return '/';
}

function LoginFormInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { refreshAuth } = useAuth();

  const [tab, setTab] = useState<LoginTab>('password');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);

  const [captchaId, setCaptchaId] = useState('');
  const [captchaUrl, setCaptchaUrl] = useState('');
  const [captchaCode, setCaptchaCode] = useState('');
  const [loadingCaptcha, setLoadingCaptcha] = useState(false);

  const [verifyCode, setVerifyCode] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [sendingCode, setSendingCode] = useState(false);
  const [sendNotice, setSendNotice] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showTestAccounts, setShowTestAccounts] = useState(false);

  const fetchCaptcha = useCallback(async () => {
    setLoadingCaptcha(true);
    try {
      const res = await fetch('/api/auth/captcha', { cache: 'no-store' });
      if (res.ok) {
        const json = (await res.json()) as { captcha_id: string; svg_data_url: string };
        setCaptchaId(json.captcha_id);
        setCaptchaUrl(json.svg_data_url);
        setCaptchaCode('');
      }
    } finally {
      setLoadingCaptcha(false);
    }
  }, []);

  useEffect(() => {
    fetchCaptcha();
  }, [fetchCaptcha]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const handleSwitchTab = (next: LoginTab) => {
    setTab(next);
    setError(null);
    setSendNotice(null);
    fetchCaptcha();
  };

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: phone.trim(),
          password,
          captcha_id: captchaId,
          captcha_code: captchaCode.trim(),
        }),
      });
      const json = (await res.json()) as { message?: string };
      if (!res.ok) {
        setError(json.message || '登录失败，请检查手机号、密码和图形验证码');
        fetchCaptcha();
        return;
      }
      await refreshAuth();
      const target = safeNextPath(searchParams.get('next'));
      router.replace(target);
      router.refresh();
    } catch {
      setError('网络异常，请稍后重试');
      fetchCaptcha();
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendCode = async () => {
    setError(null);
    setSendNotice(null);
    if (!/^1[3-9]\d{9}$/.test(phone.trim())) {
      setError('请先输入正确的 11 位手机号');
      return;
    }
    if (!captchaCode.trim()) {
      setError('请先输入右侧图形验证码');
      return;
    }
    setSendingCode(true);
    try {
      const res = await fetch('/api/auth/send-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: phone.trim(),
          captcha_id: captchaId,
          captcha_code: captchaCode.trim(),
        }),
      });
      const json = (await res.json()) as { message?: string; cooldown_seconds?: number };
      if (!res.ok) {
        setError(json.message || '获取验证码失败');
        fetchCaptcha();
        return;
      }
      setSendNotice(
        json.message || '验证码已生成，请联系管理员在后台查看 6 位验证码（5 分钟内有效）',
      );
      setCooldown(json.cooldown_seconds ?? 60);
      fetchCaptcha();
    } finally {
      setSendingCode(false);
    }
  };

  const handleCodeLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/login-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: phone.trim(),
          code: verifyCode.trim(),
        }),
      });
      const json = (await res.json()) as { message?: string };
      if (!res.ok) {
        setError(json.message || '验证码登录失败');
        return;
      }
      await refreshAuth();
      const target = safeNextPath(searchParams.get('next'));
      router.replace(target);
      router.refresh();
    } catch {
      setError('网络异常，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-indigo-50/30 to-slate-100 flex items-center justify-center p-6">
      <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200/80 shadow-xl p-8 space-y-6">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-sm">
            <Hexagon className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900">乐智蜂客户 CRM</h1>
            <p className="text-xs text-slate-500">多产品 SaaS 客户池 · 商机 · 合同 · 权益底座</p>
          </div>
        </div>

        {/* 双模式切换 Tab */}
        <div className="grid grid-cols-2 p-1 rounded-xl bg-slate-100 text-xs font-medium">
          <button
            type="button"
            onClick={() => handleSwitchTab('password')}
            className={`py-2 rounded-lg transition-all flex items-center justify-center gap-1.5 ${
              tab === 'password'
                ? 'bg-white text-indigo-700 shadow-sm font-semibold'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Lock className="w-3.5 h-3.5" /> 密码登录
          </button>
          <button
            type="button"
            onClick={() => handleSwitchTab('code')}
            className={`py-2 rounded-lg transition-all flex items-center justify-center gap-1.5 ${
              tab === 'code'
                ? 'bg-white text-indigo-700 shadow-sm font-semibold'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" /> 验证码登录
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
            {error}
          </div>
        )}

        {sendNotice && (
          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
            <span>{sendNotice}</span>
          </div>
        )}

        {tab === 'password' ? (
          <form onSubmit={handlePasswordLogin} className="space-y-3.5 text-sm">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600">手机号</span>
              <div className="relative">
                <Smartphone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="tel"
                  inputMode="numeric"
                  required
                  maxLength={11}
                  placeholder="请输入 11 位手机号"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 11))}
                  className="w-full pl-9 pr-3.5 py-2.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 font-mono text-sm"
                />
              </div>
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600">登录密码</span>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type={showPwd ? 'text' : 'password'}
                  required
                  placeholder="请输入登录密码"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-9 pr-10 py-2.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowPwd((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  title={showPwd ? '隐藏密码' : '显示密码'}
                >
                  {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600">图形验证码</span>
              <div className="flex items-center gap-2.5">
                <input
                  type="text"
                  required
                  maxLength={6}
                  placeholder="输入右侧字符"
                  value={captchaCode}
                  onChange={(e) => setCaptchaCode(e.target.value.toUpperCase())}
                  className="flex-1 px-3.5 py-2.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 font-mono tracking-widest uppercase text-sm"
                />
                <button
                  type="button"
                  onClick={fetchCaptcha}
                  title="点击刷新图形验证码"
                  className="w-[122px] h-[42px] rounded-lg border border-slate-200 bg-slate-50 overflow-hidden shrink-0 flex items-center justify-center hover:border-indigo-300 transition-colors"
                >
                  {captchaUrl && !loadingCaptcha ? (
                    <img src={captchaUrl} alt="图形验证码" className="w-full h-full object-cover" />
                  ) : (
                    <RefreshCw className="w-4 h-4 text-slate-400 animate-spin" />
                  )}
                </button>
              </div>
            </label>

            <button
              disabled={submitting || !captchaId}
              type="submit"
              className="w-full py-2.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700 disabled:opacity-50 flex items-center justify-center gap-2 mt-2"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              {submitting ? '正在验证登录...' : '登录系统'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleCodeLogin} className="space-y-3.5 text-sm">
            <div className="p-3 rounded-lg bg-indigo-50/70 border border-indigo-100 text-[11px] text-indigo-800 flex items-start gap-2">
              <Info className="w-4 h-4 shrink-0 mt-0.5 text-indigo-600" />
              <span>
                当前为<strong>管理员后台取码模式</strong>（暂未接入短信）：输入手机号与图形验证码后点击「获取验证码」，请联系管理员在「公海规则与团队 → 登录验证码发放台」查看 6 位验证码。
              </span>
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600">手机号</span>
              <div className="relative">
                <Smartphone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="tel"
                  inputMode="numeric"
                  required
                  maxLength={11}
                  placeholder="请输入已开通的 11 位手机号"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 11))}
                  className="w-full pl-9 pr-3.5 py-2.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 font-mono text-sm"
                />
              </div>
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600">图形验证码（防刷校验）</span>
              <div className="flex items-center gap-2.5">
                <input
                  type="text"
                  maxLength={6}
                  placeholder="先填图形码"
                  value={captchaCode}
                  onChange={(e) => setCaptchaCode(e.target.value.toUpperCase())}
                  className="flex-1 px-3.5 py-2.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 font-mono tracking-widest uppercase text-sm"
                />
                <button
                  type="button"
                  onClick={fetchCaptcha}
                  title="点击刷新图形验证码"
                  className="w-[122px] h-[42px] rounded-lg border border-slate-200 bg-slate-50 overflow-hidden shrink-0 flex items-center justify-center hover:border-indigo-300 transition-colors"
                >
                  {captchaUrl && !loadingCaptcha ? (
                    <img src={captchaUrl} alt="图形验证码" className="w-full h-full object-cover" />
                  ) : (
                    <RefreshCw className="w-4 h-4 text-slate-400 animate-spin" />
                  )}
                </button>
              </div>
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600">6 位登录验证码</span>
              <div className="flex items-center gap-2.5">
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  maxLength={6}
                  placeholder="向管理员获取 6 位码"
                  value={verifyCode}
                  onChange={(e) => setVerifyCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className="flex-1 px-3.5 py-2.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 font-mono tracking-widest text-sm"
                />
                <button
                  type="button"
                  disabled={sendingCode || cooldown > 0 || !captchaId}
                  onClick={handleSendCode}
                  className="w-[122px] h-[42px] rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 text-xs font-medium hover:bg-indigo-100 disabled:opacity-50 shrink-0"
                >
                  {sendingCode ? '生成中...' : cooldown > 0 ? `${cooldown}s 后重试` : '获取验证码'}
                </button>
              </div>
            </label>

            <button
              disabled={submitting || verifyCode.length !== 6}
              type="submit"
              className="w-full py-2.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700 disabled:opacity-50 flex items-center justify-center gap-2 mt-2"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              {submitting ? '正在验证登录...' : '验证码登录'}
            </button>
          </form>
        )}

        {/* 默认折叠的测试账号参考抽屉 */}
        <div className="border-t border-slate-100 pt-4">
          <button
            type="button"
            onClick={() => setShowTestAccounts((v) => !v)}
            className="w-full flex items-center justify-between text-xs text-slate-500 hover:text-indigo-600"
          >
            <span>查看默认内测账号（点击可填入手机号）</span>
            {showTestAccounts ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
          {showTestAccounts && (
            <div className="mt-3 space-y-1.5 text-xs">
              <div className="text-[11px] text-slate-500 px-2 pb-1">
                默认初始密码：<code className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 font-mono">Lzf@123456</code>（登录后请在左下角修改）
              </div>
              {DEFAULT_TEST_ACCOUNTS.map((acc) => (
                <button
                  key={acc.phone}
                  type="button"
                  onClick={() => setPhone(acc.phone)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-100 bg-slate-50 hover:bg-indigo-50/60 hover:border-indigo-200 flex items-center justify-between transition-colors"
                >
                  <span className="text-slate-700 font-medium">{acc.name}</span>
                  <span className="font-mono text-indigo-700">{acc.phone}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-400">加载登录页...</div>}>
      <LoginFormInner />
    </Suspense>
  );
}
