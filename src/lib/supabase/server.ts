import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { getLocalPgClient } from '../pg-client';

export type DbMode = 'postgres' | 'supabase' | 'local';

export function getSupabaseUrl(): string | undefined {
  return process.env.NEXT_PUBLIC_SUPABASE_URL || undefined;
}

export function getSupabaseAnonKey(): string | undefined {
  return (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    undefined
  );
}

export function isLocalPostgresConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

export function isSupabaseCloudConfigured(): boolean {
  return Boolean(
    getSupabaseUrl() &&
    getSupabaseAnonKey() &&
    process.env.SUPABASE_SERVICE_ROLE_KEY,
  );
}

export function getDbMode(): DbMode {
  if (isLocalPostgresConfigured()) return 'postgres';
  if (isSupabaseCloudConfigured()) return 'supabase';
  return 'local';
}

/**
 * 是否启用了真实 PostgreSQL 数据库（本地原生 PostgreSQL 17 或云端 Supabase）。
 * 全仓库业务服务层据此自动切入 PG SQL/RPC 路径。
 */
export function isSupabaseConfigured(): boolean {
  return isLocalPostgresConfigured() || isSupabaseCloudConfigured();
}

export async function createSupabaseServerClient() {
  const url = getSupabaseUrl();
  const key = getSupabaseAnonKey();
  if (!url || !key) {
    throw new Error('Supabase 环境变量未配置');
  }

  const cookieStore = await cookies();
  return createServerClient(url, key, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet: Array<{ name: string; value: string; options: CookieOptions }>) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options),
          );
        } catch {
          // Server Component 中无法写 Cookie，交由中间件/API 处理
        }
      },
    },
  });
}

export function createSupabaseServiceClient(): SupabaseClient {
  if (isLocalPostgresConfigured()) {
    return getLocalPgClient() as unknown as SupabaseClient;
  }
  const url = getSupabaseUrl();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error('DATABASE_URL 或 SUPABASE_SERVICE_ROLE_KEY 未配置');
  }
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/**
 * 服务端数据访问客户端：
 * - 若配置了 DATABASE_URL，直连本地原生 PostgreSQL 17（零云端依赖、低延迟、完整行锁与 pg_trgm）；
 * - 否则若配置了云端 Supabase 环境变量，则使用 Supabase Service Client；
 * 所有业务路由均通过 requireUser() 校验 HMAC-SHA256 lzf_session 会话并执行应用层 RBAC。
 */
export function createSupabaseDataClient(): SupabaseClient {
  return createSupabaseServiceClient();
}
