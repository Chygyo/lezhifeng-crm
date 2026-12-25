import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Pool } from 'pg';
import { createSeedData } from '../src/lib/local-db';

const PG_HOST = '127.0.0.1';
const PG_PORT = 5432;
const PG_USER = 'postgres';
const PG_PASS = process.env.LOCAL_PG_PASS || 'lzf_local_pg_2026';
const E2E_DB_NAME = 'lzf_crm_e2e';
const ADMIN_URL = `postgresql://${PG_USER}:${PG_PASS}@${PG_HOST}:${PG_PORT}/postgres`;
const E2E_URL = `postgresql://${PG_USER}:${PG_PASS}@${PG_HOST}:${PG_PORT}/${E2E_DB_NAME}`;

const PSQL_BIN = '/opt/homebrew/opt/postgresql@17/bin/psql';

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

async function insertRows(
  pool: Pool,
  table: string,
  rows: Record<string, unknown>[],
  writableCols: Map<string, Set<string>>,
  override?: (row: Record<string, unknown>, col: string, val: unknown) => unknown,
) {
  if (rows.length === 0) return;
  const allowed = writableCols.get(table);
  if (!allowed) throw new Error(`Missing table public.${table}`);
  const cols = Array.from(new Set(rows.flatMap((r) => Object.keys(r).filter((k) => allowed.has(k)))));
  const colsSql = cols.map((c) => `"${c}"`).join(', ');
  for (const row of rows) {
    const vals: unknown[] = [];
    const ph: string[] = [];
    for (const col of cols) {
      let v = override ? override(row, col, row[col]) : row[col];
      if (v === undefined) v = null;
      if (v !== null && JSONB_COLUMNS.has(`${table}.${col}`)) {
        v = typeof v === 'string' ? v : JSON.stringify(v);
      }
      vals.push(v);
      ph.push(`$${vals.length}`);
    }
    await pool.query(`INSERT INTO "public"."${table}" (${colsSql}) VALUES (${ph.join(', ')})`, vals);
  }
}

async function seedE2eDb(pool: Pool) {
  const seed = createSeedData();
  const colRes = await pool.query<{ table_name: string; column_name: string; is_generated: string }>(
    `SELECT table_name, column_name, is_generated FROM information_schema.columns WHERE table_schema = 'public'`,
  );
  const writableCols = new Map<string, Set<string>>();
  for (const r of colRes.rows) {
    if (r.is_generated === 'ALWAYS') continue;
    const s = writableCols.get(r.table_name) ?? new Set<string>();
    s.add(r.column_name);
    writableCols.set(r.table_name, s);
  }

  // 清空迁移脚本默认插入的种子行，改用与 local-db.ts 100% 对齐的 createSeedData() 种子
  await pool.query(`
    TRUNCATE TABLE
      public.login_verification_codes,
      public.import_mapping_templates,
      public.ai_provider_configs,
      public.webhook_idempotency_keys,
      public.crm_tasks,
      public.bound_wechat_groups,
      public.subscriptions,
      public.payment_records,
      public.contracts,
      public.opportunities,
      public.saved_filter_views,
      public.customer_pool_logs,
      public.customer_followups,
      public.customer_contacts,
      public.customers,
      public.import_batches,
      public.products,
      public.customer_pools,
      public.user_profiles,
      public.sales_teams
    CASCADE
  `);

  const teamManagers: Array<{ id: string; manager_id: string }> = [];
  await insertRows(
    pool,
    'sales_teams',
    (seed.sales_teams ?? []) as unknown as Record<string, unknown>[],
    writableCols,
    (row, col, val) => {
      if (col === 'manager_id' && val) {
        teamManagers.push({ id: String(row.id), manager_id: String(val) });
        return null;
      }
      return val;
    },
  );
  await insertRows(pool, 'user_profiles', seed.user_profiles as unknown as Record<string, unknown>[], writableCols);
  for (const tm of teamManagers) {
    await pool.query(`UPDATE public.sales_teams SET manager_id = $1 WHERE id = $2`, [tm.manager_id, tm.id]);
  }
  await insertRows(pool, 'customer_pools', seed.customer_pools as unknown as Record<string, unknown>[], writableCols);
  await insertRows(pool, 'products', seed.products as unknown as Record<string, unknown>[], writableCols);
  await insertRows(pool, 'import_batches', seed.import_batches as unknown as Record<string, unknown>[], writableCols);
  await insertRows(pool, 'customers', seed.customers as unknown as Record<string, unknown>[], writableCols);
  await insertRows(pool, 'customer_contacts', seed.customer_contacts as unknown as Record<string, unknown>[], writableCols);
  await insertRows(pool, 'customer_followups', seed.customer_followups as unknown as Record<string, unknown>[], writableCols);
  await insertRows(pool, 'customer_pool_logs', seed.customer_pool_logs as unknown as Record<string, unknown>[], writableCols);
  await insertRows(pool, 'saved_filter_views', seed.saved_filter_views as unknown as Record<string, unknown>[], writableCols);
  await insertRows(pool, 'opportunities', seed.opportunities as unknown as Record<string, unknown>[], writableCols);
  await insertRows(pool, 'contracts', seed.contracts as unknown as Record<string, unknown>[], writableCols);
  await insertRows(pool, 'payment_records', seed.payment_records as unknown as Record<string, unknown>[], writableCols);
  await insertRows(pool, 'subscriptions', seed.subscriptions as unknown as Record<string, unknown>[], writableCols);
  await insertRows(pool, 'bound_wechat_groups', seed.bound_wechat_groups as unknown as Record<string, unknown>[], writableCols);
  await insertRows(pool, 'crm_tasks', seed.crm_tasks as unknown as Record<string, unknown>[], writableCols);
  await insertRows(
    pool,
    'webhook_idempotency_keys',
    (seed.webhook_idempotency ?? []).map((w) => ({
      idempotency_key: w.key,
      event_type: w.event_type,
      response_json: w.response_json,
      created_at: w.created_at,
    })),
    writableCols,
  );
  await insertRows(
    pool,
    'import_mapping_templates',
    (seed.import_mapping_templates ?? []) as unknown as Record<string, unknown>[],
    writableCols,
  );
}

async function main() {
  const adminPool = new Pool({ connectionString: ADMIN_URL });
  let exitCode = 0;

  try {
    console.log(`1/4 重建临时隔离测试库 ${E2E_DB_NAME}...`);
    await adminPool.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [E2E_DB_NAME],
    );
    await adminPool.query(`DROP DATABASE IF EXISTS ${E2E_DB_NAME}`);
    await adminPool.query(`CREATE DATABASE ${E2E_DB_NAME} OWNER ${PG_USER} ENCODING 'UTF8'`);

    console.log('2/4 应用 docs/sql/000 ~ 009 全部迁移脚本...');
    const sqlDir = path.join(process.cwd(), 'docs', 'sql');
    const files = (await fs.readdir(sqlDir)).filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort();
    for (const file of files) {
      execFileSync(PSQL_BIN, [E2E_URL, '-v', 'ON_ERROR_STOP=1', '-f', path.join(sqlDir, file)], {
        stdio: 'pipe',
      });
    }
    console.log(`   已应用 ${files.length} 份 SQL 迁移。`);

    console.log('3/4 灌入全新初始测试种子数据...');
    const e2ePool = new Pool({ connectionString: E2E_URL });
    try {
      await seedE2eDb(e2ePool);
    } finally {
      await e2ePool.end();
    }

    console.log('4/4 启动本地原生 PostgreSQL 17 驱动的完整 E2E 测试（TC-01 ~ TC-28）...');
    exitCode = await new Promise<number>((resolve) => {
      const child = spawn('pnpm', ['exec', 'tsx', 'scripts/verify-e2e.ts'], {
        stdio: 'inherit',
        env: {
          ...process.env,
          E2E_DATABASE_URL: E2E_URL,
        },
      });
      child.on('exit', (code) => resolve(code ?? 1));
    });
  } finally {
    await adminPool.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [E2E_DB_NAME],
    ).catch(() => undefined);
    await adminPool.query(`DROP DATABASE IF EXISTS ${E2E_DB_NAME}`).catch(() => undefined);
    await adminPool.end();
    console.log(`已清理临时测试库 ${E2E_DB_NAME}。`);
  }

  process.exit(exitCode);
}

main().catch((err) => {
  console.error('❌ PG E2E 失败:', err);
  process.exit(1);
});
