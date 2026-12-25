import { cookies } from 'next/headers';
import {
  createSupabaseServerClient,
  createSupabaseServiceClient,
  isLocalPostgresConfigured,
  isSupabaseCloudConfigured,
  isSupabaseConfigured,
} from './supabase/server';
import { withLocalDb } from './local-db';
import { SESSION_COOKIE_NAME, verifySessionToken } from './session-token';
import type { StoredUserProfile, UserProfile } from './types';

export { SESSION_COOKIE_NAME } from './session-token';
export const DEMO_USER_COOKIE = 'lzf_demo_uid';

export class HttpError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function isDemoSwitchEnabled(): boolean {
  return !isSupabaseConfigured() && process.env.ENABLE_DEMO_SWITCH === 'true';
}

function stripSensitive(u: StoredUserProfile): UserProfile {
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

export async function getCurrentUser(): Promise<UserProfile | null> {
  const cookieStore = await cookies();
  const sessionToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;

  // 1. 优先校验 HMAC-SHA256 签名的手机号登录会话
  if (sessionToken) {
    const payload = await verifySessionToken(sessionToken);
    if (payload) {
      if (isSupabaseConfigured()) {
        const service = createSupabaseServiceClient();
        const { data } = await service
          .from('user_profiles')
          .select('*')
          .eq('id', payload.uid)
          .eq('is_active', true)
          .maybeSingle();
        const found = data as StoredUserProfile | null;
        if (found && (found.password_version ?? 1) === payload.ver) {
          return stripSensitive(found);
        }
      } else {
        const found = await withLocalDb((db) =>
          db.user_profiles.find(
            (u) => u.id === payload.uid && u.is_active && (u.password_version ?? 1) === payload.ver,
          ) ?? null,
        );
        if (found) return stripSensitive(found);
      }
    }
  }

  // 2. 仅云端 Supabase 模式下兼容原有 Supabase Auth Session
  if (isSupabaseCloudConfigured() && !isLocalPostgresConfigured()) {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();
    if (error || !user) return null;

    const { data: profile } = await supabase
      .from('user_profiles')
      .select('*')
      .eq('id', user.id)
      .eq('is_active', true)
      .maybeSingle();

    return profile ? stripSensitive(profile as StoredUserProfile) : null;
  }

  // 3. 仅当显式开启 ENABLE_DEMO_SWITCH=true 时允许演示视角切换 Cookie
  if (isDemoSwitchEnabled()) {
    const demoUid = cookieStore.get(DEMO_USER_COOKIE)?.value;
    if (demoUid) {
      const found = await withLocalDb((db) =>
        db.user_profiles.find((u) => u.id === demoUid && u.is_active) ?? null,
      );
      if (found) return stripSensitive(found);
    }
  }

  // 4. 默认严格门禁：未登录直接返回 null（绝不静默降级为张三）
  return null;
}

export async function requireUser(): Promise<UserProfile> {
  const user = await getCurrentUser();
  if (!user) {
    throw new HttpError(401, 'UNAUTHENTICATED', '请先登录后再操作');
  }
  return user;
}

export async function listAllUsers(): Promise<UserProfile[]> {
  if (isSupabaseConfigured()) {
    const service = createSupabaseServiceClient();
    const { data } = await service
      .from('user_profiles')
      .select('id, full_name, phone, role, department, team_id, is_active, created_at, updated_at')
      .order('created_at', { ascending: true });
    return ((data as StoredUserProfile[] | null) ?? []).map(stripSensitive);
  }
  return withLocalDb((db) => db.user_profiles.map(stripSensitive));
}
