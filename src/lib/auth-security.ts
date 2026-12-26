import crypto from 'node:crypto';
import { HttpError } from './auth';
import { isTopAdmin } from './roles';
import { withLocalDb } from './local-db';
import { checkRateLimit } from './rate-limit';
import { signSessionToken } from './session-token';
import { createSupabaseServiceClient, isSupabaseConfigured } from './supabase/server';
import type {
  AppRole,
  LoginVerificationCodeRecord,
  StoredUserProfile,
  UserProfile,
  VerifyCodeChannel,
} from './types';

const CAPTCHA_TTL_MS = 5 * 60 * 1000; // 5 分钟
const VERIFY_CODE_TTL_MS = 5 * 60 * 1000; // 5 分钟
const VERIFY_CODE_COOLDOWN_MS = 60 * 1000; // 60 秒重发冷却
const MAX_FAILED_LOGIN = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000; // 15 分钟
const MAX_CODE_ATTEMPTS = 5;

const CAPTCHA_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

interface CaptchaEntry {
  code: string;
  expiresAt: number;
}

const g = globalThis as typeof globalThis & {
  __lzfCaptchaStore?: Map<string, CaptchaEntry>;
};
function getCaptchaStore(): Map<string, CaptchaEntry> {
  if (!g.__lzfCaptchaStore) {
    g.__lzfCaptchaStore = new Map<string, CaptchaEntry>();
  }
  return g.__lzfCaptchaStore;
}

export function getVerifyCodeChannel(): VerifyCodeChannel {
  const raw = process.env.VERIFY_CODE_CHANNEL?.trim();
  if (raw === 'wecom_webhook' || raw === 'aliyun_sms' || raw === 'tencent_sms') {
    return raw;
  }
  return 'admin_panel';
}

export function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(plain: string, stored: string | null | undefined): boolean {
  if (!stored || !plain) return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  try {
    const derived = crypto.scryptSync(plain, salt, 64);
    const expected = Buffer.from(hexHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function normalizeAndValidatePhone(raw: string): string {
  const clean = raw.trim().replace(/[\s\-()（）+]/g, '').replace(/^86(?=1[3-9]\d{9}$)/, '');
  if (!/^1[3-9]\d{9}$/.test(clean)) {
    throw new HttpError(400, 'INVALID_PHONE', '请输入正确的 11 位中国大陆手机号');
  }
  return clean;
}

export function validatePasswordStrength(plain: string): string {
  if (typeof plain !== 'string' || plain.trim().length === 0) {
    throw new HttpError(400, 'WEAK_PASSWORD', '密码不能为空');
  }
  if (plain.length < 6 || plain.length > 64) {
    throw new HttpError(400, 'WEAK_PASSWORD', '密码长度需在 6～64 位之间');
  }
  return plain;
}

export function sanitizeUserProfile(u: StoredUserProfile): UserProfile {
  return {
    id: u.id,
    full_name: u.full_name,
    phone: u.phone ?? null,
    role: u.role,
    department: u.department ?? null,
    team_id: u.team_id ?? null,
    is_active: Boolean(u.is_active),
    created_at: u.created_at,
    updated_at: u.updated_at,
  };
}

export function getClientIp(req: Request): string {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  return req.headers.get('x-real-ip')?.trim() || 'local';
}

// =============================================================================
// SVG 图形验证码（本地零外部依赖）
// =============================================================================
export function createSvgCaptcha(): {
  captcha_id: string;
  svg_data_url: string;
  expires_in_seconds: number;
} {
  const store = getCaptchaStore();
  const now = Date.now();
  // 清理过期项
  if (store.size > 500) {
    for (const [k, v] of store.entries()) {
      if (v.expiresAt <= now) store.delete(k);
    }
  }

  let code = '';
  for (let i = 0; i < 4; i++) {
    code += CAPTCHA_CHARS[crypto.randomInt(0, CAPTCHA_CHARS.length)];
  }
  const captcha_id = crypto.randomUUID();
  store.set(captcha_id, { code, expiresAt: now + CAPTCHA_TTL_MS });

  const width = 120;
  const height = 40;
  const colors = ['#3730a3', '#0f766e', '#9a3412', '#1d4ed8', '#6d28d9'];

  const lines = Array.from({ length: 4 }, (_, idx) => {
    const x1 = crypto.randomInt(0, 30);
    const y1 = crypto.randomInt(4, height - 4);
    const x2 = crypto.randomInt(width - 30, width);
    const y2 = crypto.randomInt(4, height - 4);
    const color = colors[idx % colors.length];
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-opacity="0.28" stroke-width="1.4"/>`;
  }).join('');

  const dots = Array.from({ length: 18 }, () => {
    const cx = crypto.randomInt(4, width - 4);
    const cy = crypto.randomInt(4, height - 4);
    return `<circle cx="${cx}" cy="${cy}" r="1" fill="#64748b" fill-opacity="0.35"/>`;
  }).join('');

  const charsSvg = code
    .split('')
    .map((ch, idx) => {
      const x = 18 + idx * 25;
      const y = 28 + crypto.randomInt(-3, 3);
      const rot = crypto.randomInt(-18, 19);
      const color = colors[crypto.randomInt(0, colors.length)];
      return `<text x="${x}" y="${y}" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="22" font-weight="700" fill="${color}" transform="rotate(${rot} ${x} ${y})">${ch}</text>`;
    })
    .join('');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" rx="8" fill="#f8fafc"/>${lines}${dots}${charsSvg}</svg>`;
  const svg_data_url = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf-8').toString('base64')}`;

  return {
    captcha_id,
    svg_data_url,
    expires_in_seconds: Math.floor(CAPTCHA_TTL_MS / 1000),
  };
}

/**
 * 校验图形验证码（一次即焚：无论对错立即移除，防止暴力重放）。
 */
export function verifySvgCaptcha(captchaId: string, inputCode: string): void {
  const store = getCaptchaStore();
  const entry = store.get(captchaId);
  store.delete(captchaId);

  if (!entry || entry.expiresAt <= Date.now()) {
    throw new HttpError(400, 'CAPTCHA_EXPIRED', '图形验证码已过期，请点击刷新后重试');
  }
  const cleanInput = inputCode.trim().toUpperCase();
  if (!cleanInput || cleanInput !== entry.code) {
    throw new HttpError(400, 'CAPTCHA_INVALID', '图形验证码错误，请重新输入');
  }
}

// =============================================================================
// 1. 手机号 + 密码 + 图形验证码登录
// =============================================================================
export async function loginWithPhonePassword(input: {
  phone: string;
  password: string;
  captchaId: string;
  captchaCode: string;
  clientIp: string;
}): Promise<{ user: UserProfile; token: string }> {
  checkRateLimit(`auth:pwd:ip:${input.clientIp}`, 30, 60_000);
  verifySvgCaptcha(input.captchaId, input.captchaCode);
  const phone = normalizeAndValidatePhone(input.phone);
  checkRateLimit(`auth:pwd:phone:${phone}`, 12, 60_000);

  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { data } = await service
      .from('user_profiles')
      .select('*')
      .eq('phone', phone)
      .maybeSingle();
    const found = data as StoredUserProfile | null;
    if (!found || !found.password_hash) {
      throw new HttpError(401, 'INVALID_CREDENTIALS', '手机号或密码错误');
    }
    if (!found.is_active) {
      throw new HttpError(403, 'ACCOUNT_DISABLED', '该账号已被停用，请联系管理员');
    }
    const nowMs = Date.now();
    if (found.locked_until && new Date(found.locked_until).getTime() > nowMs) {
      const mins = Math.ceil((new Date(found.locked_until).getTime() - nowMs) / 60_000);
      throw new HttpError(423, 'ACCOUNT_LOCKED', `连续输错密码次数过多，账号已锁定，请 ${mins} 分钟后再试或联系管理员重置密码`);
    }
    if (!verifyPassword(input.password, found.password_hash)) {
      const nextFails = (found.failed_login_count ?? 0) + 1;
      const lockUntil = nextFails >= MAX_FAILED_LOGIN ? new Date(nowMs + LOCK_DURATION_MS).toISOString() : null;
      await service
        .from('user_profiles')
        .update({ failed_login_count: nextFails, locked_until: lockUntil })
        .eq('id', found.id);
      if (lockUntil) {
        throw new HttpError(423, 'ACCOUNT_LOCKED', '连续输错 5 次密码，账号已锁定 15 分钟');
      }
      throw new HttpError(401, 'INVALID_CREDENTIALS', `手机号或密码错误（还剩 ${MAX_FAILED_LOGIN - nextFails} 次机会）`);
    }
    await service
      .from('user_profiles')
      .update({ failed_login_count: 0, locked_until: null })
      .eq('id', found.id);

    const token = await signSessionToken({ uid: found.id, ver: found.password_version ?? 1 });
    return { user: sanitizeUserProfile(found), token };
  }

  // Local mode
  const outcome = await withLocalDb((db) => {
    const found = db.user_profiles.find((u) => u.phone === phone);
    if (!found || !found.password_hash) {
      return { ok: false as const, status: 401, code: 'INVALID_CREDENTIALS', message: '手机号或密码错误' };
    }
    if (!found.is_active) {
      return { ok: false as const, status: 403, code: 'ACCOUNT_DISABLED', message: '该账号已被停用，请联系管理员' };
    }
    const nowMs = Date.now();
    if (found.locked_until && new Date(found.locked_until).getTime() > nowMs) {
      const mins = Math.ceil((new Date(found.locked_until).getTime() - nowMs) / 60_000);
      return {
        ok: false as const,
        status: 423,
        code: 'ACCOUNT_LOCKED',
        message: `连续输错密码次数过多，账号已锁定，请 ${mins} 分钟后再试或联系管理员重置密码`,
      };
    }
    if (!verifyPassword(input.password, found.password_hash)) {
      found.failed_login_count = (found.failed_login_count ?? 0) + 1;
      if (found.failed_login_count >= MAX_FAILED_LOGIN) {
        found.locked_until = new Date(nowMs + LOCK_DURATION_MS).toISOString();
        return {
          ok: false as const,
          status: 423,
          code: 'ACCOUNT_LOCKED',
          message: '连续输错 5 次密码，账号已锁定 15 分钟',
        };
      }
      return {
        ok: false as const,
        status: 401,
        code: 'INVALID_CREDENTIALS',
        message: `手机号或密码错误（还剩 ${MAX_FAILED_LOGIN - found.failed_login_count} 次机会）`,
      };
    }
    found.failed_login_count = 0;
    found.locked_until = null;
    return {
      ok: true as const,
      user: sanitizeUserProfile(found),
      ver: found.password_version ?? 1,
    };
  }, true);

  if (!outcome.ok) {
    throw new HttpError(outcome.status, outcome.code, outcome.message);
  }
  const token = await signSessionToken({ uid: outcome.user.id, ver: outcome.ver });
  return { user: outcome.user, token };
}

// =============================================================================
// 2. 一次性 6 位登录验证码（当前默认：管理员后台取码，后续可切换短信通道）
// =============================================================================
async function dispatchVerificationCode(
  channel: VerifyCodeChannel,
  payload: { phone: string; userName: string; code: string; expiresAt: string },
): Promise<void> {
  if (channel === 'admin_panel') {
    // 管理员后台取码模式：仅入库供管理员查看，绝不向前端或普通日志打印验证码
    return;
  }
  if (channel === 'wecom_webhook') {
    const webhookUrl = process.env.VERIFY_CODE_WECOM_WEBHOOK?.trim();
    if (!webhookUrl) return;
    await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        msgtype: 'text',
        text: {
          content: `【乐智蜂 CRM 登录验证码】\n员工：${payload.userName}（${payload.phone}）\n验证码：${payload.code}\n5 分钟内有效，请勿转发。`,
        },
      }),
    }).catch(() => undefined);
    return;
  }
  // aliyun_sms / tencent_sms：接入真实短信服务商 SDK 后在此分支发送
}

export async function requestLoginVerificationCode(input: {
  phone: string;
  captchaId: string;
  captchaCode: string;
  clientIp: string;
}): Promise<{
  ok: true;
  channel: VerifyCodeChannel;
  cooldown_seconds: number;
  expires_in_seconds: number;
  message: string;
}> {
  checkRateLimit(`auth:sendcode:ip:${input.clientIp}`, 20, 60_000);
  verifySvgCaptcha(input.captchaId, input.captchaCode);
  const phone = normalizeAndValidatePhone(input.phone);
  const channel = getVerifyCodeChannel();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + VERIFY_CODE_TTL_MS).toISOString();
  const code = String(crypto.randomInt(100000, 1000000));

  let targetUserName = '';

  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { data: userRow } = await service
      .from('user_profiles')
      .select('id, full_name, is_active')
      .eq('phone', phone)
      .maybeSingle();
    if (!userRow || !userRow.is_active) {
      throw new HttpError(400, 'PHONE_NOT_REGISTERED', '该手机号未开通或已停用，请联系管理员');
    }
    targetUserName = userRow.full_name;

    const { data: latest } = await service
      .from('login_verification_codes')
      .select('id, created_at')
      .eq('phone', phone)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (latest && nowMs - new Date(latest.created_at).getTime() < VERIFY_CODE_COOLDOWN_MS) {
      const wait = Math.ceil((VERIFY_CODE_COOLDOWN_MS - (nowMs - new Date(latest.created_at).getTime())) / 1000);
      throw new HttpError(429, 'CODE_COOLDOWN', `发送过于频繁，请 ${wait} 秒后再试`);
    }

    await service
      .from('login_verification_codes')
      .update({ status: 'revoked' })
      .eq('phone', phone)
      .eq('status', 'pending');

    await service.from('login_verification_codes').insert({
      phone,
      user_id: userRow.id,
      code,
      status: 'pending',
      attempts: 0,
      channel,
      expires_at: expiresAt,
    });
  } else {
    targetUserName = await withLocalDb((db) => {
      const found = db.user_profiles.find((u) => u.phone === phone);
      if (!found || !found.is_active) {
        throw new HttpError(400, 'PHONE_NOT_REGISTERED', '该手机号未开通或已停用，请联系管理员');
      }
      const latest = db.login_verification_codes
        .filter((c) => c.phone === phone)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      if (latest && nowMs - new Date(latest.created_at).getTime() < VERIFY_CODE_COOLDOWN_MS) {
        const wait = Math.ceil((VERIFY_CODE_COOLDOWN_MS - (nowMs - new Date(latest.created_at).getTime())) / 1000);
        throw new HttpError(429, 'CODE_COOLDOWN', `发送过于频繁，请 ${wait} 秒后再试`);
      }

      for (const rec of db.login_verification_codes) {
        if (rec.phone === phone && rec.status === 'pending') {
          rec.status = 'revoked';
        }
      }

      db.login_verification_codes.unshift({
        id: crypto.randomUUID(),
        phone,
        user_id: found.id,
        user_name: found.full_name,
        code,
        status: 'pending',
        attempts: 0,
        channel,
        expires_at: expiresAt,
        used_at: null,
        created_at: nowIso,
      });

      // 只保留最近 200 条记录防文件膨胀
      if (db.login_verification_codes.length > 200) {
        db.login_verification_codes.length = 200;
      }
      return found.full_name;
    }, true);
  }

  await dispatchVerificationCode(channel, { phone, userName: targetUserName, code, expiresAt });

  return {
    ok: true,
    channel,
    cooldown_seconds: Math.floor(VERIFY_CODE_COOLDOWN_MS / 1000),
    expires_in_seconds: Math.floor(VERIFY_CODE_TTL_MS / 1000),
    message:
      channel === 'admin_panel'
        ? '验证码已生成，请联系管理员在「公海规则与团队 → 登录验证码发放台」获取 6 位验证码（5 分钟内有效）'
        : '验证码已发送，请注意查收（5 分钟内有效）',
  };
}

export async function loginWithPhoneCode(input: {
  phone: string;
  code: string;
  clientIp: string;
}): Promise<{ user: UserProfile; token: string }> {
  checkRateLimit(`auth:logincode:ip:${input.clientIp}`, 25, 60_000);
  const phone = normalizeAndValidatePhone(input.phone);
  const cleanCode = input.code.trim();
  if (!/^\d{6}$/.test(cleanCode)) {
    throw new HttpError(400, 'INVALID_CODE_FORMAT', '请输入 6 位数字验证码');
  }
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { data: rec } = await service
      .from('login_verification_codes')
      .select('*')
      .eq('phone', phone)
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!rec) {
      throw new HttpError(400, 'CODE_NOT_FOUND', '请先获取登录验证码');
    }
    if (new Date(rec.expires_at).getTime() <= nowMs) {
      await service.from('login_verification_codes').update({ status: 'expired' }).eq('id', rec.id);
      throw new HttpError(400, 'CODE_EXPIRED', '验证码已过期，请重新获取');
    }
    const codeMatch =
      cleanCode.length === String(rec.code).length &&
      crypto.timingSafeEqual(Buffer.from(cleanCode), Buffer.from(String(rec.code)));
    if (!codeMatch) {
      const nextAttempts = (rec.attempts ?? 0) + 1;
      await service
        .from('login_verification_codes')
        .update({
          attempts: nextAttempts,
          status: nextAttempts >= MAX_CODE_ATTEMPTS ? 'revoked' : 'pending',
        })
        .eq('id', rec.id);
      throw new HttpError(
        400,
        'CODE_INVALID',
        nextAttempts >= MAX_CODE_ATTEMPTS ? '验证码错误次数过多已作废，请重新获取' : `验证码错误（还可尝试 ${MAX_CODE_ATTEMPTS - nextAttempts} 次）`,
      );
    }

    await service
      .from('login_verification_codes')
      .update({ status: 'used', used_at: nowIso })
      .eq('id', rec.id);

    const { data: u } = await service
      .from('user_profiles')
      .select('*')
      .eq('phone', phone)
      .maybeSingle();
    const found = u as StoredUserProfile | null;
    if (!found || !found.is_active) {
      throw new HttpError(403, 'ACCOUNT_DISABLED', '该账号不存在或已停用');
    }
    await service
      .from('user_profiles')
      .update({ failed_login_count: 0, locked_until: null })
      .eq('id', found.id);

    const token = await signSessionToken({ uid: found.id, ver: found.password_version ?? 1 });
    return { user: sanitizeUserProfile(found), token };
  }

  const outcome = await withLocalDb((db) => {
    const rec = db.login_verification_codes
      .filter((c) => c.phone === phone && c.status === 'pending')
      .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];

    if (!rec) {
      return { ok: false as const, status: 400, code: 'CODE_NOT_FOUND', message: '请先获取登录验证码' };
    }
    if (new Date(rec.expires_at).getTime() <= nowMs) {
      rec.status = 'expired';
      return { ok: false as const, status: 400, code: 'CODE_EXPIRED', message: '验证码已过期，请重新获取' };
    }
    const codeMatch =
      cleanCode.length === rec.code.length &&
      crypto.timingSafeEqual(Buffer.from(cleanCode), Buffer.from(rec.code));
    if (!codeMatch) {
      rec.attempts += 1;
      if (rec.attempts >= MAX_CODE_ATTEMPTS) {
        rec.status = 'revoked';
        return { ok: false as const, status: 400, code: 'CODE_REVOKED', message: '验证码错误次数过多已作废，请重新获取' };
      }
      return {
        ok: false as const,
        status: 400,
        code: 'CODE_INVALID',
        message: `验证码错误（还可尝试 ${MAX_CODE_ATTEMPTS - rec.attempts} 次）`,
      };
    }

    rec.status = 'used';
    rec.used_at = nowIso;

    const found = db.user_profiles.find((u) => u.phone === phone);
    if (!found || !found.is_active) {
      return { ok: false as const, status: 403, code: 'ACCOUNT_DISABLED', message: '该账号不存在或已停用' };
    }
    found.failed_login_count = 0;
    found.locked_until = null;
    return { ok: true as const, user: sanitizeUserProfile(found), ver: found.password_version ?? 1 };
  }, true);

  if (!outcome.ok) {
    throw new HttpError(outcome.status, outcome.code, outcome.message);
  }
  const token = await signSessionToken({ uid: outcome.user.id, ver: outcome.ver });
  return { user: outcome.user, token };
}

// =============================================================================
// 3. 个人修改密码 & 管理员新建员工 / 重置密码 / 查看验证码发放台
// =============================================================================
export async function changeOwnPassword(
  user: UserProfile,
  oldPassword: string,
  newPassword: string,
): Promise<{ token: string }> {
  const validNew = validatePasswordStrength(newPassword);
  if (oldPassword === validNew) {
    throw new HttpError(400, 'SAME_PASSWORD', '新密码不能与旧密码相同');
  }
  const nextHash = hashPassword(validNew);

  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { data } = await service.from('user_profiles').select('*').eq('id', user.id).single();
    const found = data as StoredUserProfile | null;
    if (!found || !verifyPassword(oldPassword, found.password_hash)) {
      throw new HttpError(400, 'INVALID_OLD_PASSWORD', '当前密码不正确');
    }
    const nextVer = (found.password_version ?? 1) + 1;
    await service
      .from('user_profiles')
      .update({
        password_hash: nextHash,
        password_version: nextVer,
        failed_login_count: 0,
        locked_until: null,
      })
      .eq('id', user.id);
    const token = await signSessionToken({ uid: user.id, ver: nextVer });
    return { token };
  }

  const nextVer = await withLocalDb((db) => {
    const found = db.user_profiles.find((u) => u.id === user.id);
    if (!found || !verifyPassword(oldPassword, found.password_hash)) {
      throw new HttpError(400, 'INVALID_OLD_PASSWORD', '当前密码不正确');
    }
    found.password_hash = nextHash;
    found.password_version = (found.password_version ?? 1) + 1;
    found.failed_login_count = 0;
    found.locked_until = null;
    found.updated_at = new Date().toISOString();
    return found.password_version;
  }, true);

  const token = await signSessionToken({ uid: user.id, ver: nextVer });
  return { token };
}

export async function createTeamUser(
  admin: UserProfile,
  input: {
    full_name: string;
    phone: string;
    role: AppRole;
    department?: string | null;
    team_id?: string | null;
    password: string;
  },
): Promise<UserProfile> {
  if (!isTopAdmin(admin.role)) {
    throw new HttpError(403, 'FORBIDDEN', '仅管理员可新建员工账号');
  }
  const phone = normalizeAndValidatePhone(input.phone);
  const validPwd = validatePasswordStrength(input.password);
  const hash = hashPassword(validPwd);
  const nowIso = new Date().toISOString();

  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { data: dup } = await service
      .from('user_profiles')
      .select('id')
      .eq('phone', phone)
      .maybeSingle();
    if (dup) {
      throw new HttpError(409, 'DUPLICATE_PHONE', `手机号 ${phone} 已被其他账号绑定`);
    }
    let resolvedDept = input.department?.trim() || null;
    const resolvedTeamId = input.team_id || null;
    let targetTeamManagerId: string | null = null;
    if (resolvedTeamId) {
      const { data: teamRow } = await service.from('sales_teams').select('name, manager_id').eq('id', resolvedTeamId).maybeSingle();
      if (teamRow?.name) resolvedDept = teamRow.name;
      targetTeamManagerId = (teamRow as { manager_id?: string | null } | null)?.manager_id ?? null;
    }
    const { data, error } = await service
      .from('user_profiles')
      .insert({
        id: crypto.randomUUID(),
        full_name: input.full_name.trim(),
        phone,
        role: input.role,
        department: resolvedDept,
        team_id: resolvedTeamId,
        is_active: true,
        password_hash: hash,
        password_version: 1,
        failed_login_count: 0,
        locked_until: null,
      })
      .select('*')
      .single();
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    if (input.role === 'sales_manager' && resolvedTeamId && !targetTeamManagerId) {
      await service.from('sales_teams').update({ manager_id: (data as StoredUserProfile).id }).eq('id', resolvedTeamId).is('manager_id', null);
    }
    return sanitizeUserProfile(data as StoredUserProfile);
  }

  return withLocalDb((db) => {
    if (db.user_profiles.some((u) => u.phone === phone)) {
      throw new HttpError(409, 'DUPLICATE_PHONE', `手机号 ${phone} 已被其他账号绑定`);
    }
    const resolvedTeamId = input.team_id || null;
    const teamRow = resolvedTeamId ? db.sales_teams.find((t) => t.id === resolvedTeamId) : null;
    const created: StoredUserProfile = {
      id: crypto.randomUUID(),
      full_name: input.full_name.trim(),
      phone,
      role: input.role,
      department: teamRow?.name ?? (input.department?.trim() || null),
      team_id: resolvedTeamId,
      is_active: true,
      password_hash: hash,
      password_version: 1,
      failed_login_count: 0,
      locked_until: null,
      created_at: nowIso,
      updated_at: nowIso,
    };
    db.user_profiles.push(created);
    if (input.role === 'sales_manager' && teamRow && !teamRow.manager_id) {
      teamRow.manager_id = created.id;
      teamRow.updated_at = nowIso;
    }
    return sanitizeUserProfile(created);
  }, true);
}

export async function resetTeamUserPassword(
  admin: UserProfile,
  targetUserId: string,
  newPassword: string,
): Promise<UserProfile> {
  if (!isTopAdmin(admin.role)) {
    throw new HttpError(403, 'FORBIDDEN', '仅管理员可重置员工密码');
  }
  const validPwd = validatePasswordStrength(newPassword);
  const hash = hashPassword(validPwd);
  const nowIso = new Date().toISOString();

  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { data: existing } = await service
      .from('user_profiles')
      .select('password_version')
      .eq('id', targetUserId)
      .maybeSingle();
    if (!existing) throw new HttpError(404, 'NOT_FOUND', '员工不存在');
    const { data, error } = await service
      .from('user_profiles')
      .update({
        password_hash: hash,
        password_version: (existing.password_version ?? 1) + 1,
        failed_login_count: 0,
        locked_until: null,
        updated_at: nowIso,
      })
      .eq('id', targetUserId)
      .select('*')
      .single();
    if (error) throw new HttpError(400, 'DB_ERROR', error.message);
    return sanitizeUserProfile(data as StoredUserProfile);
  }

  return withLocalDb((db) => {
    const target = db.user_profiles.find((u) => u.id === targetUserId);
    if (!target) throw new HttpError(404, 'NOT_FOUND', '员工不存在');
    target.password_hash = hash;
    target.password_version = (target.password_version ?? 1) + 1;
    target.failed_login_count = 0;
    target.locked_until = null;
    target.updated_at = nowIso;
    return sanitizeUserProfile(target);
  }, true);
}

export async function listRecentLoginCodes(
  admin: UserProfile,
): Promise<{ channel: VerifyCodeChannel; codes: LoginVerificationCodeRecord[] }> {
  if (!isTopAdmin(admin.role)) {
    throw new HttpError(403, 'FORBIDDEN', '仅管理员可查看登录验证码发放台');
  }
  const channel = getVerifyCodeChannel();
  const nowMs = Date.now();

  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const [codesRes, usersRes] = await Promise.all([
      service
        .from('login_verification_codes')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(30),
      service.from('user_profiles').select('id, full_name'),
    ]);
    const nameMap = new Map(
      ((usersRes.data ?? []) as Array<{ id: string; full_name: string }>).map((u) => [u.id, u.full_name]),
    );
    const rows = ((codesRes.data ?? []) as LoginVerificationCodeRecord[]).map((c) => {
      const expired = c.status === 'pending' && new Date(c.expires_at).getTime() <= nowMs;
      return {
        ...c,
        status: expired ? ('expired' as const) : c.status,
        user_name: c.user_id ? (nameMap.get(c.user_id) ?? '未知员工') : '未知员工',
      };
    });
    return { channel, codes: rows };
  }

  return withLocalDb((db) => {
    const nameMap = new Map(db.user_profiles.map((u) => [u.id, u.full_name]));
    let dirty = false;
    for (const c of db.login_verification_codes) {
      if (c.status === 'pending' && new Date(c.expires_at).getTime() <= nowMs) {
        c.status = 'expired';
        dirty = true;
      }
    }
    const codes = db.login_verification_codes.slice(0, 30).map((c) => ({
      ...c,
      user_name: c.user_id ? (nameMap.get(c.user_id) ?? c.user_name ?? '未知员工') : (c.user_name ?? '未知员工'),
    }));
    // Save expired status updates if any
    void dirty;
    return { channel, codes };
  }, true);
}
