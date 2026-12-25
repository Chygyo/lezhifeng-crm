import fs from 'node:fs/promises';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { Pool } from 'pg';

const TABLE_ORDER = [
  'sales_teams',
  'user_profiles',
  'customer_pools',
  'products',
  'import_batches',
  'customers',
  'customer_contacts',
  'customer_followups',
  'customer_pool_logs',
  'saved_filter_views',
  'opportunities',
  'contracts',
  'payment_records',
  'subscriptions',
  'bound_wechat_groups',
  'crm_tasks',
  'webhook_idempotency_keys',
  'ai_provider_configs',
  'import_mapping_templates',
  'login_verification_codes',
] as const;

const JSONB_COLUMNS = new Set<string>([
  'customers.extra_fields',
  'customer_pool_logs.metadata',
  'saved_filter_views.filter_json',
  'products.menu_template',
  'contracts.items',
  'webhook_idempotency_keys.response_json',
  'import_mapping_templates.headers',
  'import_mapping_templates.mappings',
]);

async function loadEnvLocal(): Promise<Record<string, string>> {
  const envPath = path.join(process.cwd(), '.env.local');
  const raw = await fs.readFile(envPath, 'utf-8').catch(() => '');
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

async function fetchAllRows(
  supabase: ReturnType<typeof createClient>,
  table: string,
): Promise<Record<string, unknown>[]> {
  const pageSize = 1000;
  const all: Record<string, unknown>[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase.from(table).select('*').range(from, from + pageSize - 1);
    if (error) throw new Error(`读取云端表 ${table} 失败: ${error.message}`);
    const batch = (data ?? []) as Record<string, unknown>[];
    all.push(...batch);
    if (batch.length < pageSize) break;
  }
  return all;
}

async function main() {
  const fileEnv = await loadEnvLocal();
  const supaUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || fileEnv.NEXT_PUBLIC_SUPABASE_URL;
  const supaServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || fileEnv.SUPABASE_SERVICE_ROLE_KEY;
  const localPgUrl =
    process.env.LOCAL_PG_URL ||
    process.env.DATABASE_URL ||
    fileEnv.DATABASE_URL ||
    'postgresql://postgres:lzf_local_pg_2026@127.0.0.1:5432/lzf_crm';

  if (!supaUrl || !supaServiceKey) {
    throw new Error('缺少云端 Supabase 凭据（NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY）');
  }

  const supabase = createClient(supaUrl, supaServiceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const pool = new Pool({ connectionString: localPgUrl });

  try {
    console.log('1/4 正在从云端 Supabase 拉取全部 20 张表数据...');
    const cloudData = new Map<string, Record<string, unknown>[]>();
    for (const table of TABLE_ORDER) {
      const rows = await fetchAllRows(supabase, table);
      cloudData.set(table, rows);
      console.log(`   - ${table}: ${rows.length} 行`);
    }

    const client = await pool.connect();
    try {
      console.log('2/4 正在查询本地 PostgreSQL 表结构（跳过生成列）...');
      const writableCols = new Map<string, Set<string>>();
      const colRes = await client.query<{ table_name: string; column_name: string; is_generated: string }>(
        `SELECT table_name, column_name, is_generated
         FROM information_schema.columns
         WHERE table_schema = 'public'`,
      );
      for (const r of colRes.rows) {
        if (r.is_generated === 'ALWAYS') continue;
        const s = writableCols.get(r.table_name) ?? new Set<string>();
        s.add(r.column_name);
        writableCols.set(r.table_name, s);
      }

      console.log('3/4 在单一事务内写入本地 PostgreSQL 17...');
      await client.query('BEGIN');
      const truncSql = TABLE_ORDER.map((t) => `"public"."${t}"`).join(', ');
      await client.query(`TRUNCATE TABLE ${truncSql} CASCADE`);

      const savedTeamManagers: Array<{ id: string; manager_id: string }> = [];

      for (const table of TABLE_ORDER) {
        const rows = cloudData.get(table) ?? [];
        const allowed = writableCols.get(table);
        if (!allowed) throw new Error(`本地 PostgreSQL 缺少表 public.${table}`);
        if (rows.length === 0) continue;

        const cols = Array.from(
          new Set(rows.flatMap((r) => Object.keys(r).filter((k) => allowed.has(k)))),
        );
        const colsSql = cols.map((c) => `"${c}"`).join(', ');

        for (const row of rows) {
          const vals: unknown[] = [];
          const ph: string[] = [];
          for (const col of cols) {
            let v = row[col];
            if (table === 'sales_teams' && col === 'manager_id' && v) {
              savedTeamManagers.push({ id: String(row.id), manager_id: String(v) });
              v = null; // 避免与 user_profiles.team_id 形成循环外键冲突
            }
            if (v === undefined) v = null;
            if (v !== null && JSONB_COLUMNS.has(`${table}.${col}`)) {
              v = typeof v === 'string' ? v : JSON.stringify(v);
            }
            vals.push(v);
            ph.push(`$${vals.length}`);
          }
          await client.query(
            `INSERT INTO "public"."${table}" (${colsSql}) VALUES (${ph.join(', ')})`,
            vals,
          );
        }
      }

      // 回填 sales_teams.manager_id
      for (const tm of savedTeamManagers) {
        await client.query(`UPDATE "public"."sales_teams" SET "manager_id" = $1 WHERE "id" = $2`, [
          tm.manager_id,
          tm.id,
        ]);
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    console.log('4/4 正在逐表对账云端 vs 本地行数及 7 项完整性校验...');
    let mismatch = 0;
    for (const table of TABLE_ORDER) {
      const expected = (cloudData.get(table) ?? []).length;
      const { rows } = await pool.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM "public"."${table}"`);
      const actual = Number(rows[0]?.cnt ?? 0);
      if (actual !== expected) {
        console.error(`   ❌ ${table}: 云端=${expected} 本地=${actual}`);
        mismatch += 1;
      } else {
        console.log(`   ✅ ${table}: ${actual} / ${expected}`);
      }
    }
    if (mismatch > 0) {
      throw new Error(`发现 ${mismatch} 张表行数不一致`);
    }

    const integrity = await pool.query(`
      SELECT
        (SELECT count(*) FROM public.customers c LEFT JOIN public.customer_pools p ON p.id = c.pool_id WHERE p.id IS NULL) AS orphaned_customer_pool,
        (SELECT count(*) FROM public.customers c LEFT JOIN public.user_profiles u ON u.id = c.owner_id WHERE c.owner_id IS NOT NULL AND u.id IS NULL) AS orphaned_customer_owner,
        (SELECT count(*) FROM public.customers WHERE pool_status IN ('claimed','protected') AND owner_id IS NULL AND deleted_at IS NULL) AS claimed_without_owner,
        (SELECT count(*) FROM public.customers WHERE pool_status = 'in_pool' AND owner_id IS NOT NULL AND deleted_at IS NULL) AS in_pool_with_owner,
        (SELECT count(*) FROM public.sales_teams t LEFT JOIN public.customer_pools p ON p.team_id = t.id WHERE t.is_active = true AND p.id IS NULL) AS team_without_pool,
        (SELECT count(*) FROM public.sales_teams t JOIN public.user_profiles u ON u.id = t.manager_id WHERE t.manager_id IS NOT NULL AND u.team_id IS DISTINCT FROM t.id) AS manager_wrong_team,
        (SELECT count(*) FROM public.contracts WHERE paid_amount > total_amount + 0.01) AS contracts_paid_gt_total
    `);
    const checks = integrity.rows[0] as Record<string, string>;
    for (const [k, v] of Object.entries(checks)) {
      if (Number(v) !== 0) throw new Error(`完整性异常 ${k} = ${v}`);
    }
    console.log('✅ 7 项核心数据完整性不变量全部为 0，云端 → 本地 PostgreSQL 17 迁移 100% 完成！');
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('❌ 迁移失败:', err);
  process.exit(1);
});
