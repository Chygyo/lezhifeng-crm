import { Pool, types } from 'pg';

// 对齐 PostgREST / JS 序列化行为，避免数字变成字符串或日期变成 Date 对象
types.setTypeParser(1184, (v) => new Date(v).toISOString()); // timestamptz
types.setTypeParser(1114, (v) => new Date(v).toISOString()); // timestamp
types.setTypeParser(1082, (v) => v); // date -> 'YYYY-MM-DD'
types.setTypeParser(20, (v) => parseInt(v, 10)); // int8
types.setTypeParser(1700, (v) => parseFloat(v)); // numeric

const IDENT_RE = /^[a-z_][a-z0-9_]*$/i;

// 显式维护 JSONB 列，防止 JS 数组被 pg 驱动误绑定为 PostgreSQL text[]
const JSONB_COLUMNS = new Set<string>([
  'customers.extra_fields',
  'customer_pool_logs.metadata',
  'saved_filter_views.filter_json',
  'products.menu_template',
  'contracts.items',
  'crm_tasks.payload',
  'webhook_idempotency_keys.response_json',
  'import_mapping_templates.headers',
  'import_mapping_templates.mappings',
  'outbound_provider_configs.allowed_time_windows',
  'outbound_provider_configs.extra_config',
  'outbound_scripts.nodes',
  'outbound_scripts.tier_rules',
  'outbound_campaigns.filter_snapshot',
  'outbound_campaigns.allowed_time_windows',
  'call_records.transcript',
  'call_records.ai_summary',
  'call_records.raw_payload',
]);

function quoteIdent(name: string): string {
  if (!IDENT_RE.test(name)) {
    throw new Error(`Invalid SQL identifier: ${name}`);
  }
  return `"${name}"`;
}

function serializeParam(table: string, col: string, value: unknown): unknown {
  if (value === undefined) return null;
  if (value === null) return null;
  if (JSONB_COLUMNS.has(`${table}.${col}`)) {
    return typeof value === 'string' ? value : JSON.stringify(value);
  }
  return value;
}

declare global {
  // eslint-disable-next-line no-var
  var __lzfPgPool: Pool | undefined;
  // eslint-disable-next-line no-var
  var __lzfPgPoolUrl: string | undefined;
}

export function getLocalPgPool(): Pool {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    throw new Error('DATABASE_URL 未配置');
  }
  if (!globalThis.__lzfPgPool || globalThis.__lzfPgPoolUrl !== url) {
    globalThis.__lzfPgPool = new Pool({
      connectionString: url,
      max: 15,
      idleTimeoutMillis: 30_000,
    });
    globalThis.__lzfPgPoolUrl = url;
  }
  return globalThis.__lzfPgPool;
}

export interface PgResult<T = unknown> {
  data: T;
  error: { message: string; code?: string } | null;
  count?: number | null;
}

type OpKind = 'select' | 'insert' | 'upsert' | 'update' | 'delete';

interface FilterCond {
  type: 'eq' | 'neq' | 'is' | 'in' | 'gt' | 'gte' | 'lt' | 'lte' | 'ilike' | 'or';
  col?: string;
  val: unknown;
}

interface OrderSpec {
  col: string;
  ascending: boolean;
}

function splitTopLevelCommas(expr: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let depth = 0;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      if (cur.trim()) parts.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function parseSelectSpec(spec: string): { colsSql: string; embedContacts: boolean } {
  const trimmed = (spec || '*').trim();
  if (!trimmed || trimmed === '*') {
    return { colsSql: '*', embedContacts: false };
  }
  const parts = splitTopLevelCommas(trimmed);
  const cols: string[] = [];
  let embedContacts = false;
  for (const p of parts) {
    if (p === '*') {
      cols.push('*');
    } else if (/^customer_contacts\s*\(\s*\*\s*\)$/.test(p)) {
      embedContacts = true;
    } else if (IDENT_RE.test(p)) {
      cols.push(quoteIdent(p));
    } else {
      throw new Error(`Unsupported select expression: ${p}`);
    }
  }
  return { colsSql: cols.length > 0 ? cols.join(', ') : '*', embedContacts };
}

class PgQueryBuilder implements PromiseLike<PgResult<any>> {
  private pool: Pool;
  private schemaName: string;
  private tableName: string;
  private op: OpKind = 'select';
  private selectSpec = '*';
  private wantsReturn = false;
  private countMode: 'exact' | null = null;
  private headOnly = false;
  private filters: FilterCond[] = [];
  private orders: OrderSpec[] = [];
  private limitNum: number | null = null;
  private cardinality: 'many' | 'single' | 'maybeSingle' = 'many';
  private payloadRows: Record<string, unknown>[] = [];
  private updatePatch: Record<string, unknown> = {};
  private upsertOpts: { onConflict?: string; ignoreDuplicates?: boolean } = {};

  constructor(pool: Pool, schemaName: string, tableName: string) {
    this.pool = pool;
    this.schemaName = schemaName;
    this.tableName = tableName;
  }

  select(columns = '*', opts?: { count?: 'exact' | 'planned' | 'estimated'; head?: boolean }): this {
    this.selectSpec = columns;
    if (this.op === 'select') {
      this.wantsReturn = true;
    } else {
      this.wantsReturn = true;
    }
    if (opts?.count) this.countMode = 'exact';
    if (opts?.head) this.headOnly = true;
    return this;
  }

  insert(values: Record<string, unknown> | Record<string, unknown>[]): this {
    this.op = 'insert';
    this.payloadRows = Array.isArray(values) ? values : [values];
    return this;
  }

  upsert(
    values: Record<string, unknown> | Record<string, unknown>[],
    opts?: { onConflict?: string; ignoreDuplicates?: boolean },
  ): this {
    this.op = 'upsert';
    this.payloadRows = Array.isArray(values) ? values : [values];
    this.upsertOpts = opts ?? {};
    return this;
  }

  update(patch: Record<string, unknown>): this {
    this.op = 'update';
    this.updatePatch = patch;
    return this;
  }

  delete(): this {
    this.op = 'delete';
    return this;
  }

  eq(col: string, val: unknown): this {
    this.filters.push({ type: 'eq', col, val });
    return this;
  }

  neq(col: string, val: unknown): this {
    this.filters.push({ type: 'neq', col, val });
    return this;
  }

  is(col: string, val: unknown): this {
    this.filters.push({ type: 'is', col, val });
    return this;
  }

  in(col: string, vals: unknown[]): this {
    this.filters.push({ type: 'in', col, val: vals });
    return this;
  }

  gt(col: string, val: unknown): this {
    this.filters.push({ type: 'gt', col, val });
    return this;
  }

  gte(col: string, val: unknown): this {
    this.filters.push({ type: 'gte', col, val });
    return this;
  }

  lt(col: string, val: unknown): this {
    this.filters.push({ type: 'lt', col, val });
    return this;
  }

  lte(col: string, val: unknown): this {
    this.filters.push({ type: 'lte', col, val });
    return this;
  }

  ilike(col: string, val: string): this {
    this.filters.push({ type: 'ilike', col, val });
    return this;
  }

  or(expr: string): this {
    this.filters.push({ type: 'or', val: expr });
    return this;
  }

  order(col: string, opts?: { ascending?: boolean }): this {
    this.orders.push({ col, ascending: opts?.ascending !== false });
    return this;
  }

  limit(n: number): this {
    this.limitNum = n;
    return this;
  }

  single(): this {
    this.cardinality = 'single';
    return this;
  }

  maybeSingle(): this {
    this.cardinality = 'maybeSingle';
    return this;
  }

  private qualifiedTable(): string {
    return `${quoteIdent(this.schemaName)}.${quoteIdent(this.tableName)}`;
  }

  private buildWhere(params: unknown[]): string {
    if (this.filters.length === 0) return '';
    const clauses: string[] = [];

    const compileSingleCond = (c: FilterCond): string => {
      if (c.type === 'or') {
        const raw = String(c.val ?? '').trim();
        if (!raw) return 'TRUE';
        const subParts = splitTopLevelCommas(raw);
        const orClauses: string[] = [];
        for (const sp of subParts) {
          const m = sp.match(/^([a-z_][a-z0-9_]*)\.(eq|neq|ilike|like|gt|gte|lt|lte|is)\.(.*)$/i);
          if (!m) continue;
          const [, colName, opName, rawVal] = m;
          const opLower = opName.toLowerCase();
          if (opLower === 'is') {
            orClauses.push(compileSingleCond({ type: 'is', col: colName, val: rawVal === 'null' ? null : rawVal === 'true' }));
          } else {
            orClauses.push(compileSingleCond({ type: opLower as FilterCond['type'], col: colName, val: rawVal }));
          }
        }
        return orClauses.length > 0 ? `(${orClauses.join(' OR ')})` : 'TRUE';
      }

      const colSql = quoteIdent(c.col!);
      switch (c.type) {
        case 'eq':
          if (c.val === null) return `${colSql} IS NULL`;
          params.push(serializeParam(this.tableName, c.col!, c.val));
          return `${colSql} = $${params.length}`;
        case 'neq':
          if (c.val === null) return `${colSql} IS NOT NULL`;
          params.push(serializeParam(this.tableName, c.col!, c.val));
          return `${colSql} <> $${params.length}`;
        case 'is':
          if (c.val === null) return `${colSql} IS NULL`;
          if (c.val === true) return `${colSql} IS TRUE`;
          if (c.val === false) return `${colSql} IS FALSE`;
          throw new Error(`Invalid .is() value: ${String(c.val)}`);
        case 'in': {
          const arr = Array.isArray(c.val) ? c.val : [];
          if (arr.length === 0) return 'FALSE';
          const placeholders: string[] = [];
          for (const item of arr) {
            params.push(item);
            placeholders.push(`$${params.length}`);
          }
          return `${colSql} IN (${placeholders.join(', ')})`;
        }
        case 'gt':
          params.push(c.val);
          return `${colSql} > $${params.length}`;
        case 'gte':
          params.push(c.val);
          return `${colSql} >= $${params.length}`;
        case 'lt':
          params.push(c.val);
          return `${colSql} < $${params.length}`;
        case 'lte':
          params.push(c.val);
          return `${colSql} <= $${params.length}`;
        case 'ilike':
          params.push(c.val);
          return `${colSql} ILIKE $${params.length}`;
        default:
          return 'TRUE';
      }
    };

    for (const f of this.filters) {
      clauses.push(compileSingleCond(f));
    }
    return ` WHERE ${clauses.join(' AND ')}`;
  }

  private buildOrderAndLimit(): string {
    let sql = '';
    if (this.orders.length > 0) {
      sql +=
        ' ORDER BY ' +
        this.orders.map((o) => `${quoteIdent(o.col)} ${o.ascending ? 'ASC' : 'DESC'}`).join(', ');
    }
    if (typeof this.limitNum === 'number' && Number.isFinite(this.limitNum)) {
      sql += ` LIMIT ${Math.max(0, Math.floor(this.limitNum))}`;
    }
    return sql;
  }

  private formatCardinality(rows: any[]): PgResult<any> {
    if (this.cardinality === 'single') {
      if (rows.length === 0) {
        return { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' } };
      }
      return { data: rows[0], error: null };
    }
    if (this.cardinality === 'maybeSingle') {
      return { data: rows.length > 0 ? rows[0] : null, error: null };
    }
    return { data: rows, error: null };
  }

  async execute(): Promise<PgResult<any>> {
    try {
      const tableSql = this.qualifiedTable();

      if (this.op === 'select') {
        const params: unknown[] = [];
        const whereSql = this.buildWhere(params);
        if (this.headOnly && this.countMode === 'exact') {
          const { rows } = await this.pool.query(`SELECT COUNT(*)::int AS cnt FROM ${tableSql}${whereSql}`, params);
          return { data: null, error: null, count: Number(rows[0]?.cnt ?? 0) };
        }
        const { colsSql, embedContacts } = parseSelectSpec(this.selectSpec);
        const sql = `SELECT ${colsSql} FROM ${tableSql}${whereSql}${this.buildOrderAndLimit()}`;
        const { rows } = await this.pool.query(sql, params);

        if (embedContacts && rows.length > 0) {
          const custIds = rows.map((r) => r.id).filter(Boolean);
          if (custIds.length > 0) {
            const { rows: ctRows } = await this.pool.query(
              `SELECT * FROM ${quoteIdent('public')}.${quoteIdent('customer_contacts')} WHERE "customer_id" = ANY($1::uuid[])`,
              [custIds],
            );
            const byCust = new Map<string, any[]>();
            for (const ct of ctRows) {
              const list = byCust.get(ct.customer_id) ?? [];
              list.push(ct);
              byCust.set(ct.customer_id, list);
            }
            for (const r of rows) {
              r.customer_contacts = byCust.get(r.id) ?? [];
            }
          } else {
            for (const r of rows) r.customer_contacts = [];
          }
        }

        const formatted = this.formatCardinality(rows);
        if (this.countMode === 'exact') {
          const { rows: cRows } = await this.pool.query(`SELECT COUNT(*)::int AS cnt FROM ${tableSql}${whereSql}`, params);
          formatted.count = Number(cRows[0]?.cnt ?? 0);
        }
        return formatted;
      }

      if (this.op === 'insert' || this.op === 'upsert') {
        if (this.payloadRows.length === 0) {
          return { data: this.wantsReturn ? [] : null, error: null };
        }
        const keySet = new Set<string>();
        for (const row of this.payloadRows) {
          for (const [k, v] of Object.entries(row)) {
            if (v !== undefined) keySet.add(k);
          }
        }
        const cols = Array.from(keySet);
        const colsSql = cols.map(quoteIdent).join(', ');
        const params: unknown[] = [];
        const valuesTuples: string[] = [];
        for (const row of this.payloadRows) {
          const ph: string[] = [];
          for (const col of cols) {
            params.push(serializeParam(this.tableName, col, row[col]));
            ph.push(`$${params.length}`);
          }
          valuesTuples.push(`(${ph.join(', ')})`);
        }
        let sql = `INSERT INTO ${tableSql} (${colsSql}) VALUES ${valuesTuples.join(', ')}`;
        if (this.op === 'upsert') {
          const conflictCols = (this.upsertOpts.onConflict || 'id')
            .split(',')
            .map((s) => quoteIdent(s.trim()))
            .join(', ');
          if (this.upsertOpts.ignoreDuplicates) {
            sql += ` ON CONFLICT (${conflictCols}) DO NOTHING`;
          } else {
            const conflictSet = new Set((this.upsertOpts.onConflict || 'id').split(',').map((s) => s.trim()));
            const setCols = cols.filter((c) => !conflictSet.has(c));
            if (setCols.length > 0) {
              sql += ` ON CONFLICT (${conflictCols}) DO UPDATE SET ${setCols.map((c) => `${quoteIdent(c)} = EXCLUDED.${quoteIdent(c)}`).join(', ')}`;
            } else {
              sql += ` ON CONFLICT (${conflictCols}) DO NOTHING`;
            }
          }
        }
        if (this.wantsReturn) {
          const { colsSql: retCols } = parseSelectSpec(this.selectSpec);
          sql += ` RETURNING ${retCols}`;
          const { rows } = await this.pool.query(sql, params);
          return this.formatCardinality(rows);
        }
        await this.pool.query(sql, params);
        return { data: null, error: null };
      }

      if (this.op === 'update') {
        const entries = Object.entries(this.updatePatch).filter(([, v]) => v !== undefined);
        if (entries.length === 0) {
          return { data: this.wantsReturn ? [] : null, error: null };
        }
        const params: unknown[] = [];
        const sets = entries.map(([col, val]) => {
          params.push(serializeParam(this.tableName, col, val));
          return `${quoteIdent(col)} = $${params.length}`;
        });
        const whereSql = this.buildWhere(params);
        let sql = `UPDATE ${tableSql} SET ${sets.join(', ')}${whereSql}`;
        if (this.wantsReturn) {
          const { colsSql: retCols } = parseSelectSpec(this.selectSpec);
          sql += ` RETURNING ${retCols}`;
          const { rows } = await this.pool.query(sql, params);
          return this.formatCardinality(rows);
        }
        await this.pool.query(sql, params);
        return { data: null, error: null };
      }

      // delete
      const params: unknown[] = [];
      const whereSql = this.buildWhere(params);
      let sql = `DELETE FROM ${tableSql}${whereSql}`;
      if (this.wantsReturn) {
        const { colsSql: retCols } = parseSelectSpec(this.selectSpec);
        sql += ` RETURNING ${retCols}`;
        const { rows } = await this.pool.query(sql, params);
        return this.formatCardinality(rows);
      }
      await this.pool.query(sql, params);
      return { data: null, error: null };
    } catch (err) {
      const pgErr = err as { message?: string; code?: string };
      return {
        data: null,
        error: { message: pgErr?.message || String(err), code: pgErr?.code },
      };
    }
  }

  then<TResult1 = PgResult<any>, TResult2 = never>(
    onfulfilled?: ((value: PgResult<any>) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }
}

class PgClient {
  private pool: Pool;
  private schemaName: string;

  constructor(pool: Pool, schemaName = 'public') {
    this.pool = pool;
    this.schemaName = schemaName;
  }

  from(table: string): PgQueryBuilder {
    return new PgQueryBuilder(this.pool, this.schemaName, table);
  }

  schema(name: string): PgClient {
    return new PgClient(this.pool, name);
  }

  async rpc(fnName: string, paramsObj?: Record<string, unknown>): Promise<PgResult<any>> {
    try {
      const entries = Object.entries(paramsObj ?? {}).filter(([, v]) => v !== undefined);
      const argsSql: string[] = [];
      const values: unknown[] = [];
      for (const [k, v] of entries) {
        values.push(v);
        argsSql.push(`${quoteIdent(k)} := $${values.length}`);
      }
      const sql = `SELECT ${quoteIdent(this.schemaName)}.${quoteIdent(fnName)}(${argsSql.join(', ')}) AS result`;
      const { rows } = await this.pool.query(sql, values);
      return { data: rows[0]?.result ?? null, error: null };
    } catch (err) {
      const pgErr = err as { message?: string; code?: string };
      return {
        data: null,
        error: { message: pgErr?.message || String(err), code: pgErr?.code },
      };
    }
  }
}

export function getLocalPgClient(): PgClient {
  return new PgClient(getLocalPgPool(), 'public');
}
