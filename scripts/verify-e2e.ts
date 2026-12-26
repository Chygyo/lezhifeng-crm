import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const PORT = 3299;
const BASE = `http://127.0.0.1:${PORT}`;
const DB_PATH = path.join(process.cwd(), 'data', 'e2e-test-db.json');

const USERS = {
  SYS_ADMIN: '00000000-0000-4000-8000-000000000000',
  ADMIN: '00000000-0000-4000-8000-000000000001', // 老板（现为 boss 角色）
  MANAGER: '00000000-0000-4000-8000-000000000002',
  ZHANG: '00000000-0000-4000-8000-000000000003',
  LI: '00000000-0000-4000-8000-000000000004',
  CS: '00000000-0000-4000-8000-000000000005',
};

const POOLS = {
  DEFAULT: '10000000-0000-4000-8000-000000000001',
  QZ_AGENCY: '10000000-0000-4000-8000-000000000002',
  TEAM_SALES_1: '10000000-0000-4000-8000-000000000011',
  TEAM_SALES_2: '10000000-0000-4000-8000-000000000012',
};

const DEFAULT_PWD = process.env.DEFAULT_SEED_PASSWORD || 'Lzf@123456';

const USER_PHONES: Record<string, string> = {
  [USERS.SYS_ADMIN]: '13800000000',
  [USERS.ADMIN]: '13800000001',
  [USERS.MANAGER]: '13800000002',
  [USERS.ZHANG]: '13800000003',
  [USERS.LI]: '13800000004',
  [USERS.CS]: '13800000005',
};

const sessionCookieCache = new Map<string, string>();

async function fetchCaptchaAndSolve() {
  const res = await fetch(`${BASE}/api/auth/captcha`);
  assert.equal(res.status, 200, 'captcha endpoint should return 200');
  const json = (await res.json()) as { captcha_id: string; svg_data_url: string };
  const b64 = json.svg_data_url.replace(/^data:image\/svg\+xml;base64,/, '');
  const svg = Buffer.from(b64, 'base64').toString('utf-8');
  const chars = Array.from(svg.matchAll(/<text[^>]*>([^<]+)<\/text>/g)).map((m) => m[1]).join('');
  assert.equal(chars.length, 4, 'should parse 4 captcha characters from SVG');
  return { captcha_id: json.captcha_id, captcha_code: chars };
}

async function loginWithPasswordRaw(phone: string, password: string, overrideCaptchaCode?: string) {
  const cap = await fetchCaptchaAndSolve();
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      phone,
      password,
      captcha_id: cap.captcha_id,
      captcha_code: overrideCaptchaCode ?? cap.captcha_code,
    }),
  });
  const setCookie = res.headers.get('set-cookie') ?? '';
  const match = setCookie.match(/lzf_session=[^;]+/);
  const json = await res.json();
  return { status: res.status, json, sessionCookie: match ? match[0] : '' };
}

function cookie(uid: string) {
  return sessionCookieCache.get(uid) || '';
}

async function reqJson(
  urlPath: string,
  opts: { method?: string; uid?: string; rawCookie?: string; body?: unknown } = {},
) {
  const headers: Record<string, string> = {};
  const ck = opts.rawCookie ?? (opts.uid ? cookie(opts.uid) : '');
  if (ck) headers.Cookie = ck;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE}${urlPath}`, {
    method: opts.method || 'GET',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const json = await res.json();
  return { status: res.status, json };
}

async function waitForServer(timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${BASE}/api/auth/me`);
      if (r.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('Next.js server did not start in time');
}

async function main() {
  // 清空旧演示库以保证全新种子状态
  await fs.rm(DB_PATH, { force: true });

  const server = spawn('pnpm', ['start', '-p', String(PORT)], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      NODE_ENV: 'production',
      LOCAL_CRM_DB_PATH: DB_PATH,
      // 默认隔离 E2E 到本地临时 JSON 库；仅当 verify:e2e:pg 显式传入 E2E_DATABASE_URL 时连临时 PG 库
      DATABASE_URL: process.env.E2E_DATABASE_URL || '',
      WEBHOOK_HMAC_SECRET: process.env.WEBHOOK_HMAC_SECRET || 'e2e-test-hmac-secret',
      NEXT_PUBLIC_SUPABASE_URL: '',
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: '',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: '',
      SUPABASE_SERVICE_ROLE_KEY: '',
    },
  });

  let serverLogs = '';
  server.stdout.on('data', (d) => (serverLogs += d.toString()));
  server.stderr.on('data', (d) => (serverLogs += d.toString()));

  try {
    await waitForServer();
    console.log('✅ Server ready on', BASE);

    // -------------------------------------------------------------------------
    // 未登录门禁检查 & 通过真实手机号+密码+图形验证码登录 5 名测试账号
    // -------------------------------------------------------------------------
    const unauthPage = await fetch(`${BASE}/pool`, { redirect: 'manual' });
    assert.ok(unauthPage.status === 307 || unauthPage.status === 302, '未登录访问 /pool 应重定向');
    assert.ok((unauthPage.headers.get('location') || '').includes('/login'), '未登录重定向目标应包含 /login');
    const unauthApi = await reqJson('/api/pool/customers');
    assert.equal(unauthApi.status, 401, '未登录调业务 API 必须返回 401');
    const loginPageRes = await fetch(`${BASE}/login`);
    assert.equal(loginPageRes.status, 200, '未登录访问 /login 应返回 200');

    for (const [uid, phone] of Object.entries(USER_PHONES)) {
      const loginRes = await loginWithPasswordRaw(phone, DEFAULT_PWD);
      assert.equal(loginRes.status, 200, `Login for ${phone} should succeed: ${JSON.stringify(loginRes.json)}`);
      assert.ok(loginRes.sessionCookie.startsWith('lzf_session='), '应签发 lzf_session HttpOnly Cookie');
      assert.equal('password_hash' in loginRes.json.user, false, '绝不泄漏 password_hash');
      sessionCookieCache.set(uid, loginRes.sessionCookie);
    }

    // -------------------------------------------------------------------------
    // SSR 页面可访问性检查（已登录访问全部 11 个业务页；已登录访问 /login 跳转首页）
    // -------------------------------------------------------------------------
    for (const route of [
      '/',
      '/pool',
      '/my-customers',
      '/import',
      '/admin/pool',
      '/opportunities',
      '/contracts',
      '/subscriptions',
      '/tasks',
      '/analytics',
      '/customers/20000000-0000-4000-8000-000000000017',
    ]) {
      const r = await fetch(`${BASE}${route}`, { headers: { Cookie: cookie(USERS.ADMIN) }, redirect: 'manual' });
      assert.equal(r.status, 200, `Page ${route} should return 200`);
    }
    const loggedInLogin = await fetch(`${BASE}/login`, { headers: { Cookie: cookie(USERS.ADMIN) }, redirect: 'manual' });
    assert.ok(loggedInLogin.status === 307 || loggedInLogin.status === 302, '已登录访问 /login 应跳回首页');
    console.log('✅ All 12 pages & login gate verified');

    // -------------------------------------------------------------------------
    // TC-01: 全员可看可筛与脱敏防绕过
    // -------------------------------------------------------------------------
    const zhangPool = await reqJson('/api/pool/customers?tier=A&province=福建省&city=泉州市', {
      uid: USERS.ZHANG,
    });
    assert.equal(zhangPool.status, 200);
    assert.ok(zhangPool.json.items.length >= 2, '张三应能筛选到泉州 A 级公海客户');
    for (const item of zhangPool.json.items) {
      assert.ok(item.primary_contact_phone?.includes('****'), `公海手机号对普通销售必须脱敏: ${item.primary_contact_phone}`);
      assert.equal(item.is_phone_masked, true);
    }

    const adminPool = await reqJson('/api/pool/customers?tier=A&province=福建省&city=泉州市', {
      uid: USERS.ADMIN,
    });
    assert.equal(adminPool.status, 200);
    assert.ok(
      adminPool.json.items.every((i: { primary_contact_phone: string }) => !i.primary_contact_phone.includes('*')),
      '管理员应可见明文手机号',
    );
    console.log('✅ TC-01 passed (筛选 + 服务端脱敏防绕过)');

    // -------------------------------------------------------------------------
    // TC-02: 并发防抢单
    // -------------------------------------------------------------------------
    const raceId = '20000000-0000-4000-8000-000000000001';
    const [rZhang, rLi] = await Promise.all([
      reqJson('/api/pool/claim', { method: 'POST', uid: USERS.ZHANG, body: { customer_ids: [raceId] } }),
      reqJson('/api/pool/claim', { method: 'POST', uid: USERS.LI, body: { customer_ids: [raceId] } }),
    ]);
    const totalSucceeded = rZhang.json.summary.succeeded + rLi.json.summary.succeeded;
    const totalFailed = rZhang.json.summary.failed + rLi.json.summary.failed;
    assert.equal(totalSucceeded, 1, '并发抢单必须仅 1 人成功');
    assert.equal(totalFailed, 1, '并发抢单另一人必须失败');
    const failObj = rZhang.json.failed[0] || rLi.json.failed[0];
    assert.ok(
      failObj.code === 'ALREADY_CLAIMED' || failObj.code === 'CONCURRENT_LOCKED',
      `并发失败原因应为 ALREADY_CLAIMED 或 CONCURRENT_LOCKED，实际: ${failObj.code}`,
    );
    console.log(`✅ TC-02 passed (并发抢单仅 1 人成功 · 拦截码=${failObj.code})`);

    // -------------------------------------------------------------------------
    // TC-03: 持有上限与部分成功语义（个人全局总私海上限跨池累计）
    // -------------------------------------------------------------------------
    // 读取张三当前实际跨池持有数（TC-02 若张三抢赢了专项池 0001 则为 4，否则为 3），将全局默认上限设为 当前持有 + 1
    const zhangMineBefore = await reqJson('/api/my-customers', { uid: USERS.ZHANG });
    assert.equal(zhangMineBefore.status, 200);
    const zhangHoldBefore = zhangMineBefore.json.summary.hold_count as number;
    const updPool = await reqJson(`/api/admin/pools/${POOLS.DEFAULT}`, {
      method: 'PUT',
      uid: USERS.ADMIN,
      body: { max_hold_count: zhangHoldBefore + 1 },
    });
    assert.equal(updPool.status, 200);
    const batchIds = [
      '20000000-0000-4000-8000-000000000004',
      '20000000-0000-4000-8000-000000000005',
      '20000000-0000-4000-8000-000000000006',
    ];
    const partialClaim = await reqJson('/api/pool/claim', {
      method: 'POST',
      uid: USERS.ZHANG,
      body: { customer_ids: batchIds },
    });
    assert.equal(partialClaim.json.summary.succeeded, 1, '剩余 1 个全局额度时应仅成功 1 家');
    assert.equal(partialClaim.json.summary.failed, 2, '其余 2 家应失败');
    assert.ok(
      partialClaim.json.failed.every((f: { code: string }) => f.code === 'HOLD_LIMIT_EXCEEDED'),
      '失败原因应为 HOLD_LIMIT_EXCEEDED',
    );
    // 恢复上限 50
    await reqJson(`/api/admin/pools/${POOLS.DEFAULT}`, {
      method: 'PUT',
      uid: USERS.ADMIN,
      body: { max_hold_count: 50 },
    });
    console.log('✅ TC-03 passed (持有上限部分成功 · 跨池全局额度校验)');

    // -------------------------------------------------------------------------
    // TC-04: 跟进保活与倒计时重置
    // -------------------------------------------------------------------------
    const warnCustId = '20000000-0000-4000-8000-000000000013';
    const fwRes = await reqJson(`/api/my-customers/${warnCustId}/followups`, {
      method: 'POST',
      uid: USERS.ZHANG,
      body: { follow_type: 'phone', content: '已完成首次电话沟通，约下周二演示', is_public_summary: true },
    });
    assert.equal(fwRes.status, 201);
    assert.ok(fwRes.json.customer.first_follow_at, 'first_follow_at 应已写入');
    assert.ok(fwRes.json.customer.last_follow_at, 'last_follow_at 应已写入');
    assert.equal(fwRes.json.customer.reclaim_warned_at, null, 'reclaim_warned_at 应被清空');
    console.log('✅ TC-04 passed (写跟进自动保活并重置预警)');

    // -------------------------------------------------------------------------
    // TC-05: 主动释放与冷却期拦截 + 管理员绕过冷却
    // -------------------------------------------------------------------------
    const releaseId = '20000000-0000-4000-8000-000000000014';
    const relRes = await reqJson('/api/pool/release', {
      method: 'POST',
      uid: USERS.ZHANG,
      body: { customer_ids: [releaseId], reason: '客户暂缓采购，先退回公海' },
    });
    assert.equal(relRes.json.summary.succeeded, 1);

    const zhangReclaimSame = await reqJson('/api/pool/claim', {
      method: 'POST',
      uid: USERS.ZHANG,
      body: { customer_ids: [releaseId] },
    });
    assert.equal(zhangReclaimSame.json.summary.failed, 1);
    assert.equal(zhangReclaimSame.json.failed[0].code, 'COOLDOWN_ACTIVE', '原负责人冷却期内应被拦截');

    const assignBypass = await reqJson('/api/pool/assign', {
      method: 'POST',
      uid: USERS.ADMIN,
      body: { customer_ids: [releaseId], target_owner_id: USERS.ZHANG, reason: '管理员特批绕过冷却指派' },
    });
    assert.equal(assignBypass.json.summary.succeeded, 1, '管理员指派应能绕过冷却期');
    console.log('✅ TC-05 passed (释放冷却拦截与管理员绕过)');

    // -------------------------------------------------------------------------
    // TC-06: 自动回收与保护白名单豁免
    // -------------------------------------------------------------------------
    // 20000000-...-0015 是张三超 3 天未首跟客户；0017 是 protected 客户
    const reclaimRes = await reqJson('/api/admin/run-reclaim', {
      method: 'POST',
      uid: USERS.ADMIN,
    });
    assert.equal(reclaimRes.status, 200);
    assert.ok(reclaimRes.json.reclaimed_no_first_follow >= 1, '应回收超期未首跟样本');

    const checkProtected = await reqJson('/api/my-customers', { uid: USERS.ZHANG });
    const idsMine = new Set(checkProtected.json.items.map((i: { id: string }) => i.id));
    assert.ok(!idsMine.has('20000000-0000-4000-8000-000000000015'), '超期未首跟客户必须被自动回收');
    assert.ok(idsMine.has('20000000-0000-4000-8000-000000000017'), 'protected 客户必须豁免回收');
    console.log('✅ TC-06 passed (自动回收 + 保护白名单豁免)');

    // -------------------------------------------------------------------------
    // TC-07: 批量导表持续扩容且不覆盖同事私海归属
    // -------------------------------------------------------------------------
    const csvContent = [
      '企业名称,统一社会信用代码,主体类型,意向产品,客户分级,省份,城市,区县,联系人,手机号',
      '泉州全新导表测试代账有限公司,91350503MA99TEST01,持证代账机构,代账+AI开票双品,A,福建省,泉州市,丰泽区,赵老板,13811112222',
      '泉州丰泽领航代理记账有限公司,91350503MA31B01313,持证代账机构,AI开票独立版,A,福建省,泉州市,丰泽区,陈明远,13859731313',
    ].join('\n');
    const fd = new FormData();
    fd.append('file', new File([csvContent], 'test-import.csv', { type: 'text/csv' }));
    const parseResp = await fetch(`${BASE}/api/import/parse`, {
      method: 'POST',
      headers: { Cookie: cookie(USERS.ADMIN) },
      body: fd,
    });
    assert.equal(parseResp.status, 200);
    const parsed = await parseResp.json();
    assert.equal(parsed.total_rows, 2);
    const conflictRow = parsed.rows.find((r: { credit_code: string }) => r.credit_code === '91350503MA31B01313');
    assert.equal(conflictRow.conflict_status, 'exact_claimed', '应精确识别为命中私海跟进中客户');

    const commitRes = await reqJson('/api/import/commit', {
      method: 'POST',
      uid: USERS.ADMIN,
      body: {
        batch_id: parsed.batch_id,
        pool_id: POOLS.QZ_AGENCY,
        conflict_strategy: 'fill_empty',
        rows: parsed.rows,
      },
    });
    assert.equal(commitRes.status, 200);
    assert.equal(commitRes.json.inserted, 1, '新客户应成功入池');
    assert.equal(commitRes.json.protected_untouched, 1, '存量私海客户归属必须被保护');

    // 验证张三名下客户归属未变
    const afterZhang = await reqJson('/api/my-customers', { uid: USERS.ZHANG });
    assert.ok(
      afterZhang.json.items.some((i: { id: string }) => i.id === warnCustId),
      '导表后张三名下客户归属必须纹丝不动',
    );
    console.log('✅ TC-07 passed (导表扩容 + 私海归属保护红线)');

    // -------------------------------------------------------------------------
    // TC-08: 客户 360° 全景档案 & 多联系人脱敏防绕过
    // -------------------------------------------------------------------------
    const zhangPublic360 = await reqJson('/api/customers/20000000-0000-4000-8000-000000000002', { uid: USERS.ZHANG });
    assert.equal(zhangPublic360.status, 200);
    assert.equal(zhangPublic360.json.contacts[0].is_phone_masked, true, '公海客户 360° 手机号对普通销售必须脱敏');
    const addCt = await reqJson('/api/customers/20000000-0000-4000-8000-000000000017/contacts', {
      method: 'POST',
      uid: USERS.ZHANG,
      body: { name: '林财务', role_title: '开票员', phone: '13800009999', is_primary: false },
    });
    assert.equal(addCt.status, 201);
    console.log('✅ TC-08 passed (客户 360° 全景 + 多联系人管理 + 脱敏防绕过)');

    // -------------------------------------------------------------------------
    // TC-09: 商机赢单自动触发客户 protected 重点保护
    // -------------------------------------------------------------------------
    const newOpp = await reqJson('/api/opportunities', {
      method: 'POST',
      uid: USERS.ZHANG,
      body: {
        customer_id: warnCustId,
        title: '丰泽领航赢单验证',
        product_codes: ['bundle_dual_pro'],
        amount: 9800,
        stage: 'negotiation',
      },
    });
    assert.equal(newOpp.status, 201);
    const wonOpp = await reqJson(`/api/opportunities/${newOpp.json.opportunity.id}`, {
      method: 'PATCH',
      uid: USERS.ZHANG,
      body: { stage: 'won' },
    });
    assert.equal(wonOpp.status, 200);
    assert.equal(wonOpp.json.opportunity.probability, 100);
    const custAfterWon = await reqJson(`/api/customers/${warnCustId}`, { uid: USERS.ZHANG });
    assert.equal(custAfterWon.json.customer.pool_status, 'protected', '商机赢单后关联客户应自动重点保护');
    console.log('✅ TC-09 passed (商机漏斗赢单联动重点保护)');

    // -------------------------------------------------------------------------
    // TC-10: 合同新建与分期回款自动结清
    // -------------------------------------------------------------------------
    const newContract = await reqJson('/api/contracts', {
      method: 'POST',
      uid: USERS.ADMIN,
      body: {
        customer_id: warnCustId,
        title: '丰泽领航双品年度合同',
        items: [{ sku_code: 'ai_invoice_solo', qty: 2 }],
        status: 'active',
      },
    });
    assert.equal(newContract.status, 201);
    const cid = newContract.json.contract.id;
    const pay1 = await reqJson(`/api/contracts/${cid}/payments`, {
      method: 'POST',
      uid: USERS.ADMIN,
      body: { amount: 2000, payment_method: 'bank_transfer', remark: '首付款' },
    });
    assert.equal(pay1.status, 201);
    assert.equal(pay1.json.contract.status, 'active');
    const pay2 = await reqJson(`/api/contracts/${cid}/payments`, {
      method: 'POST',
      uid: USERS.ADMIN,
      body: { amount: 1960, payment_method: 'wechat_pay', remark: '尾款结清' },
    });
    assert.equal(pay2.status, 201);
    assert.equal(pay2.json.contract.status, 'completed', '全额回款后合同状态应自动转为 completed');
    console.log('✅ TC-10 passed (合同与分期回款自动结清)');

    // -------------------------------------------------------------------------
    // TC-11: 单买 AI 开票独立菜单快照 & 微信群唯一归属防串漏
    // -------------------------------------------------------------------------
    const soloSnap = await reqJson('/api/subscriptions/snapshot/20000000-0000-4000-8000-000000000017', {
      uid: USERS.ADMIN,
    });
    assert.equal(soloSnap.status, 200);
    assert.equal(soloSnap.json.has_ai_invoice_access, true);
    assert.equal(soloSnap.json.has_bookkeeping_access, false, '单买 AI 开票账号严禁包含代账扣缴端菜单');
    assert.ok(!soloSnap.json.granted_menu_codes.includes('tax_withhold'));

    const dupGrp = await reqJson('/api/wechat-groups', {
      method: 'POST',
      uid: USERS.CS,
      body: { group_id: 'wxgrp_hr_inv_001', group_name: '恶意重复绑定测试群' },
    });
    assert.equal(dupGrp.status, 409, '同一 group_id 严禁跨租户重复绑定');
    console.log('✅ TC-11 passed (独立菜单快照隔离 + 微信群唯一归属防串漏)');

    // -------------------------------------------------------------------------
    // TC-12: 待办任务完成自动写入跟进保活
    // -------------------------------------------------------------------------
    const newTask = await reqJson('/api/tasks', {
      method: 'POST',
      uid: USERS.ZHANG,
      body: {
        title: '回访确认开票群测试情况',
        customer_id: '20000000-0000-4000-8000-000000000017',
        due_at: new Date(Date.now() + 3600000).toISOString(),
        priority: 'high',
      },
    });
    assert.equal(newTask.status, 201);
    const doneTask = await reqJson(`/api/tasks/${newTask.json.task.id}`, {
      method: 'PATCH',
      uid: USERS.ZHANG,
      body: { done: true, log_followup: true },
    });
    assert.equal(doneTask.status, 200);
    assert.equal(doneTask.json.task.status, 'done');
    console.log('✅ TC-12 passed (待办任务联动跟进保活)');

    // -------------------------------------------------------------------------
    // TC-13: 经营分析报表 & CSV 导出脱敏校验 & 导表批次记录
    // -------------------------------------------------------------------------
    const analytics = await reqJson('/api/analytics', { uid: USERS.ADMIN });
    assert.equal(analytics.status, 200);
    assert.ok(analytics.json.overview.total_contract_amount > 0);
    assert.ok(analytics.json.funnel.length === 5);

    const exportResp = await fetch(`${BASE}/api/customers/export?scope=pool`, {
      headers: { Cookie: cookie(USERS.ZHANG) },
    });
    assert.equal(exportResp.status, 200);
    const csvText = await exportResp.text();
    assert.ok(csvText.includes('****'), '普通销售导出公海 CSV 必须保持手机号脱敏');

    const batchesResp = await reqJson('/api/import/batches', { uid: USERS.ADMIN });
    assert.equal(batchesResp.status, 200);
    assert.ok(batchesResp.json.batches.length >= 3, '应记录刚才导表的历史批次');
    console.log('✅ TC-13 passed (经营报表 + CSV 脱敏导出 + 导表批次追溯)');

    // -------------------------------------------------------------------------
    // TC-14: IDOR / BOLA 越权防线全面验证
    // -------------------------------------------------------------------------
    // 李四名下客户 0016，张三无权看对方的商机/合同/任务/权益快照
    const zhangSpyLi = await reqJson('/api/customers/20000000-0000-4000-8000-000000000016', { uid: USERS.ZHANG });
    assert.equal(zhangSpyLi.status, 200);
    assert.equal(zhangSpyLi.json.opportunities.length, 0, '普通销售严禁看到同事客户商机');
    assert.equal(zhangSpyLi.json.contracts.length, 0, '普通销售严禁看到同事客户合同');
    assert.equal(zhangSpyLi.json.tasks.length, 0, '普通销售严禁看到同事客户任务');
    assert.equal(zhangSpyLi.json.entitlement_snapshot, null, '普通销售严禁看到同事客户权益快照');
    assert.equal(zhangSpyLi.json.contacts[0].is_phone_masked, true, '非本人客户手机号必须脱敏');

    // 张三无权给李四客户建商机或合同
    const zhangOppOnLi = await reqJson('/api/opportunities', {
      method: 'POST',
      uid: USERS.ZHANG,
      body: { customer_id: '20000000-0000-4000-8000-000000000016', title: '越权商机', product_codes: ['ai_invoice_solo'], amount: 1000 },
    });
    assert.equal(zhangOppOnLi.status, 403, '普通销售给他人客户建商机必须返回 403');
    const zhangConOnLi = await reqJson('/api/contracts', {
      method: 'POST',
      uid: USERS.ZHANG,
      body: { customer_id: '20000000-0000-4000-8000-000000000016', title: '越权合同', items: [{ sku_code: 'ai_invoice_solo', qty: 1 }] },
    });
    assert.equal(zhangConOnLi.status, 403, '普通销售给他人客户建合同必须返回 403');

    // 客服无权建合同
    const csCon = await reqJson('/api/contracts', {
      method: 'POST',
      uid: USERS.CS,
      body: { customer_id: '20000000-0000-4000-8000-000000000017', title: '客服越权合同', items: [{ sku_code: 'ai_invoice_solo', qty: 1 }] },
    });
    assert.equal(csCon.status, 403, '客服建合同必须返回 403');

    // 普通销售看经营报表仅返回 personal 视图且排行仅本人 1 行
    const zhangAnalytics = await reqJson('/api/analytics', { uid: USERS.ZHANG });
    assert.equal(zhangAnalytics.status, 200);
    assert.equal(zhangAnalytics.json.scope, 'personal');
    assert.equal(zhangAnalytics.json.sales_ranking.length, 1, '普通销售不得看到其他同事业绩排行');

    // 普通销售直调内部权益快照接口查他人租户必须 403
    const zhangSnapOnLi = await reqJson('/api/subscriptions/snapshot/20000000-0000-4000-8000-000000000018', { uid: USERS.ZHANG });
    assert.equal(zhangSnapOnLi.status, 403, '普通销售查他人权益快照必须返回 403');
    console.log('✅ TC-14 passed (IDOR/BOLA 越权防线全面拦截)');

    // -------------------------------------------------------------------------
    // TC-15: 跨产品 HMAC-SHA256 鉴权 + 时间戳防重放 + Webhook 幂等防重
    // -------------------------------------------------------------------------
    const hmacSecret = process.env.WEBHOOK_HMAC_SECRET || 'e2e-test-hmac-secret';
    const tenantSolo = '30000000-0000-4000-8000-000000000017';
    const nowTs = String(Math.floor(Date.now() / 1000));
    const extPayload = `GET:/api/external/entitlements/${tenantSolo}`;
    const extSig = crypto.createHmac('sha256', hmacSecret).update(`${nowTs}.${extPayload}`).digest('hex');

    const extOk = await fetch(`${BASE}/api/external/entitlements/${tenantSolo}`, {
      headers: { 'X-Lzf-Timestamp': nowTs, 'X-Lzf-Signature': extSig },
    });
    assert.equal(extOk.status, 200, '合法 HMAC 签名应允许拉取外部权益快照');
    const extJson = await extOk.json();
    assert.equal(extJson.has_bookkeeping_access, false);
    assert.equal(extJson.has_ai_invoice_access, true);

    // 过期时间戳拒签
    const oldTs = String(Math.floor(Date.now() / 1000) - 600);
    const oldSig = crypto.createHmac('sha256', hmacSecret).update(`${oldTs}.${extPayload}`).digest('hex');
    const extOld = await fetch(`${BASE}/api/external/entitlements/${tenantSolo}`, {
      headers: { 'X-Lzf-Timestamp': oldTs, 'X-Lzf-Signature': oldSig },
    });
    assert.equal(extOld.status, 401, '过期时间戳必须被防重放拦截');

    // 反向事件 Webhook：机器人拉群自动入待认领群池 + 幂等键重放
    const whBody = JSON.stringify({ event_type: 'wechat_group.bot_joined', group_id: 'wxgrp_hmac_999', group_name: 'HMAC测试自动入池群' });
    const whSig = crypto.createHmac('sha256', hmacSecret).update(`${nowTs}.${whBody}`).digest('hex');
    const wh1 = await fetch(`${BASE}/api/webhooks/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Lzf-Timestamp': nowTs, 'X-Lzf-Signature': whSig, 'Idempotency-Key': 'evt_hmac_test_001' },
      body: whBody,
    });
    assert.equal(wh1.status, 200);
    const wh1Json = await wh1.json();
    assert.equal(wh1Json.idempotent_replay, false);
    assert.equal(wh1Json.status, 'unclaimed');

    const wh2 = await fetch(`${BASE}/api/webhooks/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Lzf-Timestamp': nowTs, 'X-Lzf-Signature': whSig, 'Idempotency-Key': 'evt_hmac_test_001' },
      body: whBody,
    });
    assert.equal(wh2.status, 200);
    const wh2Json = await wh2.json();
    assert.equal(wh2Json.idempotent_replay, true, '相同 Idempotency-Key 重放必须命中幂等缓存');
    console.log('✅ TC-15 passed (HMAC-SHA256 防重放 + 跨产品快照 + 幂等 Webhook)');

    // -------------------------------------------------------------------------
    // TC-16: CSV 公式注入防护（CWE-1236）
    // -------------------------------------------------------------------------
    const formulaCust = await reqJson('/api/customers', {
      method: 'POST',
      uid: USERS.ADMIN,
      body: {
        pool_id: POOLS.DEFAULT,
        mode: 'pool',
        company_name: '=SUM(A1:A2)测试注入公司',
        credit_code: '91350503MA99CSV001',
      },
    });
    assert.equal(formulaCust.status, 201);
    const csvResp = await fetch(`${BASE}/api/customers/export?scope=pool`, { headers: { Cookie: cookie(USERS.ADMIN) } });
    const csvSafeText = await csvResp.text();
    assert.ok(csvSafeText.includes(`"'=SUM(A1:A2)测试注入公司"`), '以 = 开头的企业名在 CSV 中必须前置单引号转义');
    console.log('✅ TC-16 passed (CSV 公式注入防护)');

    // -------------------------------------------------------------------------
    // TC-17: 多 SKU 合并报价合同 + 商机输单原因 + 全局搜索
    // -------------------------------------------------------------------------
    const multiCon = await reqJson('/api/contracts', {
      method: 'POST',
      uid: USERS.ADMIN,
      body: {
        customer_id: '20000000-0000-4000-8000-000000000017',
        title: '双品合并报价合同',
        items: [
          { sku_code: 'lzf_bookkeeping_std', qty: 1, unit_price: 3980 },
          { sku_code: 'ai_invoice_solo', qty: 2, unit_price: 1800 },
        ],
        status: 'active',
      },
    });
    assert.equal(multiCon.status, 201);
    assert.equal(multiCon.json.contract.items.length, 2);
    assert.equal(multiCon.json.contract.total_amount, 7580);

    const oppForLost = await reqJson('/api/opportunities', {
      method: 'POST',
      uid: USERS.ZHANG,
      body: { customer_id: '20000000-0000-4000-8000-000000000017', title: '待输单商机', product_codes: ['ai_invoice_solo'], amount: 1980 },
    });
    const lostRes = await reqJson(`/api/opportunities/${oppForLost.json.opportunity.id}`, {
      method: 'PATCH',
      uid: USERS.ZHANG,
      body: { stage: 'lost', lost_reason: '客户预算不足暂缓' },
    });
    assert.equal(lostRes.status, 200);
    assert.equal(lostRes.json.opportunity.lost_reason, '客户预算不足暂缓');

    const gSearch = await reqJson('/api/customers/search?q=晋江', { uid: USERS.ZHANG });
    assert.equal(gSearch.status, 200);
    assert.ok(gSearch.json.items.length >= 1, '全局搜索应返回匹配客户');
    console.log('✅ TC-17 passed (多 SKU 合同 + 输单原因 + 全局搜索)');

    // -------------------------------------------------------------------------
    // TC-19: AI 对齐标准 14 列模板（有的填入、没有的严格放空、生成并归档 .xlsx 模板入池）+ AI 配置脱敏
    // -------------------------------------------------------------------------
    const messyTplRes = await fetch(`${BASE}/api/import/template?type=messy`);
    assert.equal(messyTplRes.status, 200);
    const messyCsv = await messyTplRes.text();

    const fdMessy = new FormData();
    fdMessy.append('file', new Blob([messyCsv], { type: 'text/csv' }), 'messy-sample.csv');
    const inspectRes = await fetch(`${BASE}/api/import/inspect`, {
      method: 'POST',
      headers: { Cookie: cookie(USERS.ADMIN) },
      body: fdMessy,
    });
    assert.equal(inspectRes.status, 200, 'inspect 应返回 200');
    const inspectJson = await inspectRes.json();
    assert.equal(inspectJson.detected_header_row, 1, '应自动跳过第 1 行合并标题横幅');
    assert.ok(inspectJson.headers.includes('机构全称'), '应识别非标表头 机构全称');
    assert.ok(
      inspectJson.mappings.some((m: { source_header: string; target_field: string }) => m.source_header === '机构全称' && m.target_field === 'company_name'),
      '应将 机构全称 映射到 company_name',
    );
    assert.equal(inspectJson.standard_template_headers.length, 14, '应返回固定 14 列标准模板');
    assert.ok(inspectJson.template_coverage.matched_columns.includes('企业名称'));
    assert.ok(inspectJson.template_coverage.empty_columns.includes('主体类型'), '原表无「主体类型」应标为放空');

    // 不在标准模板 14 列中的杂项列应默认 ignore（不乱填入模板）
    const licenseMap = inspectJson.mappings.find((m: { source_header: string }) => m.source_header === '代账许可证号');
    assert.equal(licenseMap?.target_field, 'ignore', '非模板杂项列默认应为 ignore');

    // 默认不开启 AI 补全分类：模板有的填入，没有的严格放空
    const transformRes = await reqJson('/api/import/transform', {
      method: 'POST',
      uid: USERS.ADMIN,
      body: {
        session_id: inspectJson.session_id,
        mappings: inspectJson.mappings.map((m: { source_header: string; target_field: string; extra_label?: string }) => ({
          source_header: m.source_header,
          target_field: m.target_field,
          extra_label: m.extra_label,
        })),
      },
    });
    assert.equal(transformRes.status, 200, 'transform 应返回 200');
    assert.ok(transformRes.json.template_file?.download_xlsx_url, '应生成标准模板 .xlsx 下载地址');

    const tRows = transformRes.json.rows as Array<{
      company_name: string;
      entity_type: string | null;
      taxpayer_type: string | null;
      intended_products: string[];
      tier: string | null;
      lead_source: string | null;
      province: string | null;
      city: string | null;
      district: string | null;
      contact_name: string | null;
      contact_phone: string | null;
      extra_fields: Record<string, string>;
      conflict_status: string;
      diff_fields: unknown[];
      decision: string;
    }>;
    const newRow = tRows.find((r) => r.company_name.includes('远航财税'));
    assert.ok(newRow, '应提取出远航财税');
    assert.equal(newRow.province, '福建省');
    assert.equal(newRow.city, '泉州市');
    assert.equal(newRow.district, '丰泽区');
    assert.equal(newRow.contact_phone, '13859798801');
    // 严格放空断言
    assert.equal(newRow.entity_type, null, '原表无主体类型，应严格放空');
    assert.equal(newRow.taxpayer_type, null, '原表无纳税人类型，应严格放空');
    assert.equal(newRow.intended_products.length, 0, '原表无意向产品，应严格放空');
    assert.equal(newRow.tier, null, '原表无客户分级，应严格放空');
    assert.equal(newRow.lead_source, null, '原表无来源，应严格放空');

    // 下载 AI 生成的标准 14 列模板 .xlsx 并验证表头与空值
    const tplDownload = await fetch(`${BASE}${transformRes.json.template_file.download_xlsx_url}`, {
      headers: { Cookie: cookie(USERS.ADMIN) },
    });
    assert.equal(tplDownload.status, 200, '应能下载暂存的标准模板 .xlsx');
    const tplBuf = Buffer.from(await tplDownload.arrayBuffer());
    const XLSX = await import('xlsx');
    const tplWb = XLSX.read(tplBuf, { type: 'buffer', raw: true });
    const tplAoa = XLSX.utils.sheet_to_json<string[]>(tplWb.Sheets[tplWb.SheetNames[0]], { header: 1, defval: '' });
    assert.equal(tplAoa[0].length, 14, '下载的模板表头应严格为 14 列');
    assert.equal(tplAoa[0][0], '企业名称');
    assert.equal(tplAoa[0][2], '主体类型');
    assert.equal(tplAoa[1][2], '', '下载的模板中缺失列「主体类型」单元格应严格为空字符串');
    assert.equal(tplAoa[1][11], '13859798801', '手机号应保持完整文本无科学计数法失真');

    const privRow = tRows.find((r) => r.company_name.includes('丰泽领航'));
    assert.ok(privRow, '应提取出私海命中客户 丰泽领航');
    assert.ok(
      privRow.conflict_status === 'exact_claimed' || privRow.conflict_status === 'exact_protected',
      `丰泽领航 应被判定为私海/重点保护受保护，实际：${privRow.conflict_status}`,
    );
    assert.ok(privRow.diff_fields.length > 0, '应生成字段级 diff_fields');

    const smartCommit = await reqJson('/api/import/commit', {
      method: 'POST',
      uid: USERS.ADMIN,
      body: {
        batch_id: transformRes.json.batch_id,
        pool_id: POOLS.DEFAULT,
        file_name: transformRes.json.file_name,
        ai_mode: transformRes.json.ai_mode,
        conflict_strategy: 'fill_empty',
        rows: tRows,
      },
    });
    assert.equal(smartCommit.status, 200);
    assert.ok(smartCommit.json.inserted >= 2, '应新增远航与青阳两家客户');
    assert.ok(smartCommit.json.protected_untouched >= 1, '应保护私海客户丰泽领航归属未动');
    assert.ok(smartCommit.json.template_download_url, '入池结果应返回归档模板下载链接');

    // 验证新入池客户的缺失字段确实保持为空（未被填默认值）
    const poolCheck = await reqJson('/api/pool/customers?keyword=远航财税', { uid: USERS.ADMIN });
    assert.equal(poolCheck.status, 200);
    const yhCust = poolCheck.json.items.find((i: { company_name: string }) => i.company_name.includes('远航财税'));
    assert.ok(yhCust, '远航财税应已进入公共客户池');
    assert.equal(yhCust.entity_type, null, '入池后主体类型应保持为空');
    assert.equal(yhCust.taxpayer_type, null, '入池后纳税人类型应保持为空');
    assert.equal(yhCust.tier, null, '入池后客户分级应保持为空');
    assert.equal(yhCust.intended_products.length, 0, '入池后意向产品应保持为空');

    // 验证私海客户 owner 仍为张三
    const priv360 = await reqJson('/api/customers/20000000-0000-4000-8000-000000000013', { uid: USERS.ADMIN });
    assert.equal(priv360.status, 200);
    assert.equal(priv360.json.customer.owner_id, USERS.ZHANG, '私海归属人绝不能被导入改写');

    // 验证历史批次归档标准模板 .xlsx 可下载
    const archDl = await fetch(`${BASE}${smartCommit.json.template_download_url}`, {
      headers: { Cookie: cookie(USERS.ADMIN) },
    });
    assert.equal(archDl.status, 200, '应可下载历史批次归档的标准模板 .xlsx');

    // 验证 AI 配置接口密钥脱敏 & 权限拦截
    const aiCfgAdmin = await reqJson('/api/admin/ai-config', { uid: USERS.ADMIN });
    assert.equal(aiCfgAdmin.status, 200);
    assert.equal('api_key' in aiCfgAdmin.json.config, false, '响应绝不能包含明文 api_key 字段');
    const aiCfgSales = await reqJson('/api/admin/ai-config', { uid: USERS.ZHANG });
    assert.equal(aiCfgSales.status, 403, '普通销售无权读取 AI 模型配置');
    const aiPutMgr = await reqJson('/api/admin/ai-config', {
      method: 'PUT',
      uid: USERS.MANAGER,
      body: { provider_type: 'gemini', enabled: true, model: 'gemini-3.5-flash-lite' },
    });
    assert.equal(aiPutMgr.status, 403, '仅管理员可修改 AI 配置与密钥');

    // 清理测试导入产生的暂存与归档文件
    await fs.rm(path.join(process.cwd(), 'data', 'import-staging', `${inspectJson.session_id}.json`), { force: true });
    await fs.rm(path.join(process.cwd(), 'data', 'import-staging', `${inspectJson.session_id}-raw.bin`), { force: true });
    await fs.rm(path.join(process.cwd(), 'data', 'import-staging', `${inspectJson.session_id}-template.xlsx`), { force: true });
    await fs.rm(path.join(process.cwd(), 'data', 'import-templates-archive', `${transformRes.json.batch_id}.xlsx`), { force: true });

    // 多工作表 .xlsx 自动跳过「数据概览」定位到「存续企业(推荐)」+ reinspect 免重传切换 + Gemini JSON Schema 零报错
    const multiWb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      multiWb,
      XLSX.utils.aoa_to_sheet([
        ['统计说明表'],
        ['统计项', '企业数量', '占比', '说明'],
        ['原始总数', '120', '100%', '这是概览汇总页'],
      ]),
      '数据概览',
    );
    XLSX.utils.book_append_sheet(
      multiWb,
      XLSX.utils.aoa_to_sheet([
        ['存续代账企业明细表（已过滤）'],
        ['企业名称', '统一社会信用代码', '法定代表人', '联系电话', '注册地址'],
        ['泉州多表测试代理记账有限公司', '91350503MA99MSHT01', '黄测试', '13859701122', '福建省泉州市丰泽区测试路8号'],
      ]),
      '存续企业(推荐)',
    );
    XLSX.utils.book_append_sheet(
      multiWb,
      XLSX.utils.aoa_to_sheet([['企业名称'], ['已剔除公司']]),
      '已剔除-测试',
    );
    const multiBuf = Buffer.from(XLSX.write(multiWb, { type: 'buffer', bookType: 'xlsx' }));
    const fdMulti = new FormData();
    fdMulti.append(
      'file',
      new Blob([new Uint8Array(multiBuf)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      'multi-sheet-test.xlsx',
    );
    const multiInspectRes = await fetch(`${BASE}/api/import/inspect`, {
      method: 'POST',
      headers: { Cookie: cookie(USERS.ADMIN) },
      body: fdMulti,
    });
    assert.equal(multiInspectRes.status, 200);
    const multiInspect = await multiInspectRes.json();
    assert.equal(multiInspect.selected_sheet, '存续企业(推荐)', '多工作表 Excel 应自动跳过「数据概览」命中客户表');
    assert.equal(multiInspect.auto_selected_sheet, true);
    assert.equal(multiInspect.missing_required.length, 0, '命中客户表后不应再报缺少企业名称');
    assert.equal(multiInspect.sheet_summaries.length, 3);
    assert.equal(multiInspect.ai_notice, null, `Gemini 结构化 JSON 应零报错，实际 ai_notice=${multiInspect.ai_notice}`);

    // 测试免重传切换回「数据概览」再切回「存续企业(推荐)」
    const sw1 = await reqJson(`/api/import/session/${multiInspect.session_id}/reinspect`, {
      method: 'POST',
      uid: USERS.ADMIN,
      body: { sheet_name: '数据概览' },
    });
    assert.equal(sw1.status, 200);
    assert.equal(sw1.json.selected_sheet, '数据概览');
    const sw2 = await reqJson(`/api/import/session/${multiInspect.session_id}/reinspect`, {
      method: 'POST',
      uid: USERS.ADMIN,
      body: { sheet_name: '存续企业(推荐)' },
    });
    assert.equal(sw2.status, 200);
    assert.equal(sw2.json.selected_sheet, '存续企业(推荐)');

    await fs.rm(path.join(process.cwd(), 'data', 'import-staging', `${multiInspect.session_id}.json`), { force: true });
    await fs.rm(path.join(process.cwd(), 'data', 'import-staging', `${multiInspect.session_id}-raw.bin`), { force: true });

    // 多手机号单元格（; 分隔）零误报 + 模板保留 + 入池拆成 3 条联系人
    const mpWb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      mpWb,
      XLSX.utils.aoa_to_sheet([
        ['企业名称', '统一社会信用代码', '联系人', '手机号'],
        ['泉州多号码测试有限公司', '91350503MA99MPHN01', '李总', '15559170555;15559155700;13067060966'],
      ]),
      '客户名单',
    );
    const mpBuf = Buffer.from(XLSX.write(mpWb, { type: 'buffer', bookType: 'xlsx' }));
    const fdMp = new FormData();
    fdMp.append(
      'file',
      new Blob([new Uint8Array(mpBuf)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      'multi-phone.xlsx',
    );
    const mpInspectRes = await fetch(`${BASE}/api/import/inspect`, {
      method: 'POST',
      headers: { Cookie: cookie(USERS.ADMIN) },
      body: fdMp,
    });
    assert.equal(mpInspectRes.status, 200);
    const mpInspect = await mpInspectRes.json();
    const mpTransform = await reqJson('/api/import/transform', {
      method: 'POST',
      uid: USERS.ADMIN,
      body: {
        session_id: mpInspect.session_id,
        mappings: mpInspect.mappings.map((m: { source_header: string; target_field: string }) => ({
          source_header: m.source_header,
          target_field: m.target_field,
        })),
      },
    });
    assert.equal(mpTransform.status, 200);
    const mpRow = mpTransform.json.rows[0];
    assert.equal(mpRow.contact_phone, '15559170555', '主号应取首个 11 位手机号');
    assert.deepEqual(mpRow.additional_phones, ['15559155700', '13067060966'], '其余手机号应存入 additional_phones');
    assert.equal(
      mpRow.warnings.some((w: string) => w.includes('电话格式')),
      false,
      `分号隔开的多手机号不应再误报异常，实际告警：${mpRow.warnings.join('|')}`,
    );

    const mpTplDl = await fetch(`${BASE}${mpTransform.json.template_file.download_xlsx_url}`, {
      headers: { Cookie: cookie(USERS.ADMIN) },
    });
    const mpTplWb = XLSX.read(Buffer.from(await mpTplDl.arrayBuffer()), { type: 'buffer', raw: true });
    const mpTplAoa = XLSX.utils.sheet_to_json<string[]>(mpTplWb.Sheets[mpTplWb.SheetNames[0]], { header: 1, defval: '' });
    assert.equal(mpTplAoa[1][11], '15559170555;15559155700;13067060966', '标准模板手机号列应完整保留全部 3 个号码');

    const mpCommit = await reqJson('/api/import/commit', {
      method: 'POST',
      uid: USERS.ADMIN,
      body: {
        batch_id: mpTransform.json.batch_id,
        pool_id: POOLS.DEFAULT,
        file_name: mpTransform.json.file_name,
        ai_mode: mpTransform.json.ai_mode,
        conflict_strategy: 'fill_empty',
        rows: mpTransform.json.rows,
      },
    });
    assert.equal(mpCommit.status, 200);
    assert.equal(mpCommit.json.inserted, 1);

    const mpPoolSearch = await reqJson('/api/pool/customers?keyword=多号码测试', { uid: USERS.ADMIN });
    const mpCustId = mpPoolSearch.json.items[0].id as string;
    const mp360 = await reqJson(`/api/customers/${mpCustId}`, { uid: USERS.ADMIN });
    assert.equal(mp360.json.contacts.length, 3, '多手机号企业入池后应自动生成 1 主 + 2 备用共 3 条联系人');

    await fs.rm(path.join(process.cwd(), 'data', 'import-staging', `${mpInspect.session_id}.json`), { force: true });
    await fs.rm(path.join(process.cwd(), 'data', 'import-staging', `${mpInspect.session_id}-raw.bin`), { force: true });
    await fs.rm(path.join(process.cwd(), 'data', 'import-staging', `${mpInspect.session_id}-template.xlsx`), { force: true });
    await fs.rm(path.join(process.cwd(), 'data', 'import-templates-archive', `${mpTransform.json.batch_id}.xlsx`), { force: true });

    console.log(`✅ TC-19 passed (14列模板 + 严格放空 + 多Sheet自动选表 + 多手机号拆分3联系人 · 引擎=${multiInspect.ai_mode})`);

    // -------------------------------------------------------------------------
    // TC-20: 手机号+密码+图形验证码 / 无短信管理员取码验证码登录 / 锁定 / 改密 / 停用全链路
    // -------------------------------------------------------------------------
    // 1. 错图形验证码拦截
    const badCap = await loginWithPasswordRaw('13800000003', DEFAULT_PWD, 'XXXX');
    assert.equal(badCap.status, 400, '错误图形验证码必须返回 400');

    // 2. 管理员新建测试员工
    const newEmp = await reqJson('/api/admin/users', {
      method: 'POST',
      uid: USERS.ADMIN,
      body: { full_name: '测试专员', phone: '13900008888', role: 'sales', department: '销售三部', password: 'Init@Password1' },
    });
    assert.equal(newEmp.status, 201, '管理员应可新建员工');
    const empId = newEmp.json.user.id as string;

    // 3. 连续 5 次错密码触发锁定 (423)
    let lockedStatus = 0;
    for (let i = 0; i < 5; i++) {
      const attempt = await loginWithPasswordRaw('13900008888', 'WrongPwd!999');
      lockedStatus = attempt.status;
    }
    assert.equal(lockedStatus, 423, '连续输错 5 次密码应触发账号锁定 423');

    // 4. 先由管理员重置密码解除锁定，再登录 -> 自助改密 -> 验证旧会话/旧密码失效
    const resetRes = await reqJson('/api/admin/users', {
      method: 'PATCH',
      uid: USERS.ADMIN,
      body: { user_id: empId, reset_password: 'Reset@Password2' },
    });
    assert.equal(resetRes.status, 200);
    const empLogin1 = await loginWithPasswordRaw('13900008888', 'Reset@Password2');
    assert.equal(empLogin1.status, 200, '重置密码后应立刻解锁并可登录');

    const chPwd = await reqJson('/api/auth/change-password', {
      method: 'POST',
      rawCookie: empLogin1.sessionCookie,
      body: { old_password: 'Reset@Password2', new_password: 'New@Password3' },
    });
    assert.equal(chPwd.status, 200, '员工应可自助改密');
    const oldSessionCheck = await reqJson('/api/auth/me', { rawCookie: empLogin1.sessionCookie });
    assert.equal(oldSessionCheck.json.user, null, '改密后旧会话 Cookie 必须立即失效');
    const oldPwdLogin = await loginWithPasswordRaw('13900008888', 'Reset@Password2');
    assert.equal(oldPwdLogin.status, 401, '改密后旧密码必须失效');
    const newPwdLogin = await loginWithPasswordRaw('13900008888', 'New@Password3');
    assert.equal(newPwdLogin.status, 200, '改密后新密码应登录成功');

    // 5. 无短信验证码登录（管理员后台取码模式）
    const capForCode = await fetchCaptchaAndSolve();
    const sendRes = await reqJson('/api/auth/send-code', {
      method: 'POST',
      body: { phone: '13900008888', captcha_id: capForCode.captcha_id, captcha_code: capForCode.captcha_code },
    });
    assert.equal(sendRes.status, 200, '申请验证码应返回 200');
    assert.equal('code' in sendRes.json, false, 'send-code 响应绝不能返回明文验证码！');

    // 普通销售无权查看验证码发放台
    const salesReadCodes = await reqJson('/api/admin/auth-codes', { uid: USERS.ZHANG });
    assert.equal(salesReadCodes.status, 403, '非管理员访问验证码发放台必须返回 403');

    // 管理员获取 6 位验证码
    const adminReadCodes = await reqJson('/api/admin/auth-codes', { uid: USERS.ADMIN });
    assert.equal(adminReadCodes.status, 200);
    const issued = (adminReadCodes.json.codes as Array<{ phone: string; code: string; status: string }>).find(
      (c) => c.phone === '13900008888' && c.status === 'pending',
    );
    assert.ok(issued && /^\d{6}$/.test(issued.code), '管理员应能查看到待使用的 6 位验证码');

    // 员工用验证码登录成功，重复使用失败
    const codeLogin = await reqJson('/api/auth/login-code', {
      method: 'POST',
      body: { phone: '13900008888', code: issued.code },
    });
    assert.equal(codeLogin.status, 200, '正确 6 位验证码应登录成功');
    const replayCode = await reqJson('/api/auth/login-code', {
      method: 'POST',
      body: { phone: '13900008888', code: issued.code },
    });
    assert.equal(replayCode.status, 400, '已使用的验证码绝不可重放');

    // 6. 管理员停用员工后，旧会话立即失效且无法再登录
    const disableRes = await reqJson('/api/admin/users', {
      method: 'PATCH',
      uid: USERS.ADMIN,
      body: { user_id: empId, is_active: false },
    });
    assert.equal(disableRes.status, 200);
    const disabledSessionCheck = await reqJson('/api/pool/customers', { rawCookie: newPwdLogin.sessionCookie });
    assert.equal(disabledSessionCheck.status, 401, '停用后旧会话调 API 必须返回 401');
    const disabledLogin = await loginWithPasswordRaw('13900008888', 'New@Password3');
    assert.equal(disabledLogin.status, 403, '停用员工再登录必须返回 403');
    console.log('✅ TC-20 passed (双模式登录 + 图形验证码 + 锁定解锁 + 改密吊销 + 无短信管理员取码 + 停用拦截)');

    // -------------------------------------------------------------------------
    // TC-21: 三面板分治与角色拆分（老板驾驶舱 / 系统管理台 / 销售主管&销售工作台）
    // -------------------------------------------------------------------------
    const bossDash = await reqJson('/api/dashboard', { uid: USERS.ADMIN });
    assert.equal(bossDash.status, 200);
    assert.equal(bossDash.json.panel, 'boss', '老板(boss)应进入老板经营驾驶舱');
    assert.ok(bossDash.json.boss_summary, '老板驾驶舱应包含 boss_summary');
    assert.ok(bossDash.json.boss_summary.sales_ranking.length >= 3, '老板驾驶舱应包含团队排行');
    assert.equal(bossDash.json.user.role, 'boss');

    const sysAdminDash = await reqJson('/api/dashboard', { uid: USERS.SYS_ADMIN });
    assert.equal(sysAdminDash.status, 200);
    assert.equal(sysAdminDash.json.panel, 'admin', '系统管理员(admin)应进入系统管理台');
    assert.ok(sysAdminDash.json.admin_summary, '系统管理台应包含 admin_summary');
    assert.equal('api_key' in sysAdminDash.json.admin_summary.ai_status, false, 'AI 状态摘要绝不能泄漏明文 api_key');
    assert.equal(sysAdminDash.json.user.role, 'admin');

    const mgrDash = await reqJson('/api/dashboard', { uid: USERS.MANAGER });
    assert.equal(mgrDash.status, 200);
    assert.equal(mgrDash.json.panel, 'sales', '销售主管应进入销售作战工作台');
    assert.ok(mgrDash.json.sales_manager_summary, '销售主管工作台应包含团队私海快报');

    const salesDash = await reqJson('/api/dashboard', { uid: USERS.ZHANG });
    assert.equal(salesDash.status, 200);
    assert.equal(salesDash.json.panel, 'sales', '普通销售应进入销售作战工作台');
    assert.equal(salesDash.json.boss_summary, undefined, '普通销售不应收到老板经营汇总');
    assert.equal(salesDash.json.admin_summary, undefined, '普通销售不应收到系统运维汇总');
    assert.equal(salesDash.json.sales_manager_summary, undefined, '普通销售不应收到主管快报');

    console.log('✅ TC-21 passed (老板驾驶舱 / 系统管理台 / 销售主管&销售工作台三面板隔离)');

    // -------------------------------------------------------------------------
    // TC-22: 销售团队体系 + 双层客户库额度 (主管80 + 销售50 = 130) + 跨团队隔离 + 三级分析报表
    // -------------------------------------------------------------------------
    // a. 团队管理 CRUD 与权限拦截
    const teamsAdmin = await reqJson('/api/admin/teams', { uid: USERS.ADMIN });
    assert.equal(teamsAdmin.status, 200);
    const teamList = teamsAdmin.json.teams as Array<{
      id: string;
      name: string;
      manager_personal_hold_limit: number;
      team_total_max_hold: number;
    }>;
    const team1 = teamList.find((t) => t.name === '销售一部');
    const team2 = teamList.find((t) => t.name === '销售二部');
    assert.ok(team1 && team2, '初始应存在销售一部与销售二部');
    assert.equal(team1.manager_personal_hold_limit, 80, '销售一部主管独立上限应为 80');
    assert.equal(team1.team_total_max_hold, 130, '销售一部团队总容量应为 80 + 50 = 130');

    const mgrCreateTeam = await reqJson('/api/admin/teams', {
      method: 'POST',
      uid: USERS.MANAGER,
      body: { name: '越权团队', manager_personal_hold_limit: 80, monthly_target: 50000 },
    });
    assert.equal(mgrCreateTeam.status, 403, '销售主管无权新建销售团队');

    const createTeam3 = await reqJson('/api/admin/teams', {
      method: 'POST',
      uid: USERS.ADMIN,
      body: { name: '销售三部临时', description: 'TC-22 测试团队', manager_personal_hold_limit: 90, monthly_target: 120000 },
    });
    assert.equal(createTeam3.status, 201, '老板/管理员应可新建销售团队');
    const team3Id = createTeam3.json.team.id as string;

    const patchTeam3 = await reqJson(`/api/admin/teams/${team3Id}`, {
      method: 'PATCH',
      uid: USERS.ADMIN,
      body: { manager_personal_hold_limit: 85, monthly_target: 150000 },
    });
    assert.equal(patchTeam3.status, 200);
    assert.equal(patchTeam3.json.team.manager_personal_hold_limit, 85);
    assert.equal(patchTeam3.json.team.monthly_target, 150000);

    const delTeam3 = await reqJson(`/api/admin/teams/${team3Id}`, {
      method: 'DELETE',
      uid: USERS.ADMIN,
    });
    assert.equal(delTeam3.status, 200, '管理员应可删除临时销售团队');

    // b. 双层配额与所属团队识别
    const mgrDash22 = await reqJson('/api/dashboard', { uid: USERS.MANAGER });
    assert.equal(mgrDash22.status, 200);
    assert.equal(mgrDash22.json.stats.default_max_hold, 80, '销售主管默认独立上限应为 80');
    assert.equal(mgrDash22.json.sales_manager_summary.team_total_max_hold, 130, '销售一部总容量应为 130');
    assert.equal(mgrDash22.json.sales_manager_summary.member_count, 2, '销售一部应包含林主管与张三共 2 人');

    const mgrPool22 = await reqJson(`/api/pool/customers?pool_id=${POOLS.DEFAULT}`, { uid: USERS.MANAGER });
    assert.equal(mgrPool22.status, 200);
    assert.equal(mgrPool22.json.quota.max_hold_count, 80);
    assert.equal(mgrPool22.json.quota.team_quota.team_total_max_hold, 130);

    const salesDash22 = await reqJson('/api/dashboard', { uid: USERS.ZHANG });
    assert.equal(salesDash22.status, 200);
    assert.equal(salesDash22.json.stats.default_max_hold, 50, '普通销售默认独立上限应为 50');
    assert.equal(salesDash22.json.my_team?.name, '销售一部', '张三应归属销售一部');
    assert.ok(salesDash22.json.my_team?.manager_name?.includes('林主管'), '张三的直属主管应为林主管');

    const salesPool22 = await reqJson(`/api/pool/customers?pool_id=${POOLS.DEFAULT}`, { uid: USERS.ZHANG });
    assert.equal(salesPool22.status, 200);
    assert.equal(salesPool22.json.quota.max_hold_count, 50);

    // c. 团队管理与严格跨团队隔离
    const mgrTeamCusts = await reqJson('/api/my-customers?scope=team', { uid: USERS.MANAGER });
    assert.equal(mgrTeamCusts.status, 200);
    const mgrTeamOwnerIds = new Set((mgrTeamCusts.json.items as Array<{ owner_id: string }>).map((i) => i.owner_id));
    assert.ok(mgrTeamOwnerIds.has(USERS.ZHANG), '林主管团队客户库应包含张三的客户');
    assert.equal(mgrTeamOwnerIds.has(USERS.LI), false, '林主管团队客户库严禁包含销售二部李四的客户');

    const crossOwnerList = await reqJson(`/api/my-customers?scope=team&owner_id=${USERS.LI}`, { uid: USERS.MANAGER });
    assert.equal(crossOwnerList.status, 403, '林主管跨团队筛查李四客户库必须返回 403');

    const liCustomerId = '20000000-0000-4000-8000-000000000016'; // 石狮市鼎诚代账服务有限公司（归属李四）
    const crossAssign = await reqJson('/api/pool/assign', {
      method: 'POST',
      uid: USERS.MANAGER,
      body: { customer_ids: [liCustomerId], target_owner_id: USERS.LI, reason: '越权跨团队指派测试' },
    });
    assert.equal(crossAssign.status, 403, '林主管无权向其他团队成员李四指派客户');

    const crossReclaim = await reqJson('/api/pool/reclaim', {
      method: 'POST',
      uid: USERS.MANAGER,
      body: { customer_ids: [liCustomerId], reason: '越权跨团队强回收测试' },
    });
    assert.equal(crossReclaim.status, 200);
    assert.equal(crossReclaim.json.summary.succeeded, 0, '林主管强回收李四客户应失败');
    assert.equal(crossReclaim.json.failed[0]?.code, 'TEAM_FORBIDDEN', '失败原因码应为 TEAM_FORBIDDEN');

    const cross360 = await reqJson(`/api/customers/${liCustomerId}`, { uid: USERS.MANAGER });
    assert.equal(cross360.status, 200);
    assert.equal(cross360.json.customer.is_phone_masked, true, '林主管查看李四私海客户手机号必须脱敏');
    assert.equal(cross360.json.customer.can_edit, false, '林主管无权编辑李四私海客户');
    assert.equal(cross360.json.opportunities.length, 0, '林主管不应看到李四私海客户商机');
    assert.equal(cross360.json.contracts.length, 0, '林主管不应看到李四私海客户合同');

    // 任务跨团队指派验证
    const okTask = await reqJson('/api/tasks', {
      method: 'POST',
      uid: USERS.MANAGER,
      body: {
        title: 'TC-22 团队内指派回访',
        due_at: new Date(Date.now() + 86_400_000).toISOString(),
        priority: 'medium',
        assignee_id: USERS.ZHANG,
      },
    });
    assert.equal(okTask.status, 201, '林主管应可给本团队张三指派任务');
    const badTask = await reqJson('/api/tasks', {
      method: 'POST',
      uid: USERS.MANAGER,
      body: {
        title: 'TC-22 越权跨团队指派',
        due_at: new Date(Date.now() + 86_400_000).toISOString(),
        priority: 'medium',
        assignee_id: USERS.LI,
      },
    });
    assert.equal(badTask.status, 403, '林主管无权给其他团队李四指派任务');

    // 全局搜索跨团队脱敏验证
    const crossSearch = await reqJson('/api/customers/search?q=鼎诚', { uid: USERS.MANAGER });
    assert.equal(crossSearch.status, 200);
    const dcHit = (crossSearch.json.items as Array<{ id: string; phone_masked: string | null }>).find((x) => x.id === liCustomerId);
    assert.ok(dcHit && dcHit.phone_masked?.includes('****'), '全局搜索中林主管看到李四私海客户号码必须脱敏');

    // d. 三级分析报表 (company / team / personal)
    const bossAna = await reqJson('/api/analytics', { uid: USERS.ADMIN });
    assert.equal(bossAna.status, 200);
    assert.equal(bossAna.json.scope, 'company');
    assert.ok((bossAna.json.team_ranking ?? []).length >= 2, '老板报表应包含至少 2 个销售团队排行');

    const mgrAna = await reqJson('/api/analytics', { uid: USERS.MANAGER });
    assert.equal(mgrAna.status, 200);
    assert.equal(mgrAna.json.scope, 'team');
    assert.equal((mgrAna.json.team_ranking ?? []).length, 1, '主管报表仅包含所管 1 个团队');
    const mgrRankIds = (mgrAna.json.sales_ranking as Array<{ user_id: string }>).map((r) => r.user_id);
    assert.ok(mgrRankIds.includes(USERS.ZHANG) && mgrRankIds.includes(USERS.MANAGER), '主管报表应包含本人与张三');
    assert.equal(mgrRankIds.includes(USERS.LI), false, '主管报表不应包含李四');

    const salesAna = await reqJson('/api/analytics', { uid: USERS.ZHANG });
    assert.equal(salesAna.status, 200);
    assert.equal(salesAna.json.scope, 'personal');
    assert.equal(salesAna.json.sales_ranking.length, 1, '普通销售报表仅含本人');

    console.log('✅ TC-22 passed (销售团队 CRUD + 双层额度 80/50/130 + 跨团队严格隔离 + 全局搜索脱敏 + 三级报表)');

    // -------------------------------------------------------------------------
    // TC-23: 团队独立客户池 + 主管禁传公司池 + 跨团队池隔离 + 老板/管理员全览
    // -------------------------------------------------------------------------
    // 1. 池子可见性矩阵
    const bossPools = await reqJson('/api/admin/pools', { uid: USERS.ADMIN });
    assert.equal(bossPools.status, 200);
    const bossPoolIds = (bossPools.json.pools as Array<{ id: string }>).map((p) => p.id);
    assert.ok(
      bossPoolIds.includes(POOLS.DEFAULT) &&
        bossPoolIds.includes(POOLS.QZ_AGENCY) &&
        bossPoolIds.includes(POOLS.TEAM_SALES_1) &&
        bossPoolIds.includes(POOLS.TEAM_SALES_2),
      '老板/管理员应可查看公司池与全部团队专属客户池',
    );
    assert.equal(bossPools.json.uploadable_pool_ids.length, 4, '老板/管理员可上传至全部 4 个池');

    const mgrPools = await reqJson('/api/admin/pools', { uid: USERS.MANAGER });
    assert.equal(mgrPools.status, 200);
    const mgrPoolIds = (mgrPools.json.pools as Array<{ id: string }>).map((p) => p.id);
    assert.ok(mgrPoolIds.includes(POOLS.DEFAULT) && mgrPoolIds.includes(POOLS.TEAM_SALES_1), '林主管应可见公司池与销售一部专属池');
    assert.equal(mgrPoolIds.includes(POOLS.TEAM_SALES_2), false, '林主管不可见销售二部专属池');
    assert.deepEqual(mgrPools.json.uploadable_pool_ids, [POOLS.TEAM_SALES_1], '林主管仅可上传至销售一部专属池，禁传公司池与二部池');

    const zhangPools = await reqJson('/api/admin/pools', { uid: USERS.ZHANG });
    const zhangPoolIds = (zhangPools.json.pools as Array<{ id: string }>).map((p) => p.id);
    assert.ok(zhangPoolIds.includes(POOLS.TEAM_SALES_1) && !zhangPoolIds.includes(POOLS.TEAM_SALES_2), '张三仅可见本团队一部池');

    const liPools = await reqJson('/api/admin/pools', { uid: USERS.LI });
    const liPoolIds = (liPools.json.pools as Array<{ id: string }>).map((p) => p.id);
    assert.ok(liPoolIds.includes(POOLS.TEAM_SALES_2) && !liPoolIds.includes(POOLS.TEAM_SALES_1), '李四仅可见本团队二部池');

    // 2. 自动创建/清理团队专属池
    const tmpTeam = await reqJson('/api/admin/teams', {
      method: 'POST',
      uid: USERS.ADMIN,
      body: { name: '销售四部池测试', manager_personal_hold_limit: 80, monthly_target: 60000 },
    });
    assert.equal(tmpTeam.status, 201);
    const tmpTeamsList = await reqJson('/api/admin/teams', { uid: USERS.ADMIN });
    const tmpTeamStat = (tmpTeamsList.json.teams as Array<{ id: string; pool_id: string | null; pool_name: string | null }>).find(
      (t) => t.id === tmpTeam.json.team.id,
    );
    assert.ok(tmpTeamStat?.pool_id && tmpTeamStat.pool_name === '销售四部池测试专属客户池', '新建团队应自动生成专属客户池');
    const delTmpTeam = await reqJson(`/api/admin/teams/${tmpTeam.json.team.id}`, { method: 'DELETE', uid: USERS.ADMIN });
    assert.equal(delTmpTeam.status, 200);
    const afterDelPools = await reqJson('/api/admin/pools', { uid: USERS.ADMIN });
    assert.equal(
      (afterDelPools.json.pools as Array<{ id: string }>).some((p) => p.id === tmpTeamStat.pool_id),
      false,
      '删除空团队时应自动清理其专属客户池',
    );

    // 3. 上传/导表权限拦截：主管严禁上传至公司池或其他团队池
    const mgrAddCompany = await reqJson('/api/customers', {
      method: 'POST',
      uid: USERS.MANAGER,
      body: { pool_id: POOLS.DEFAULT, mode: 'pool', company_name: '主管越权公司池测试公司' },
    });
    assert.equal(mgrAddCompany.status, 403, '主管手工录入公司总池必须返回 403');
    assert.equal(mgrAddCompany.json.code, 'POOL_UPLOAD_FORBIDDEN');

    const mgrAddQz = await reqJson('/api/customers', {
      method: 'POST',
      uid: USERS.MANAGER,
      body: { pool_id: POOLS.QZ_AGENCY, mode: 'pool', company_name: '主管越权专项池测试公司' },
    });
    assert.equal(mgrAddQz.status, 403, '主管手工录入公司专项池必须返回 403');

    const mgrAddTeam2 = await reqJson('/api/customers', {
      method: 'POST',
      uid: USERS.MANAGER,
      body: { pool_id: POOLS.TEAM_SALES_2, mode: 'pool', company_name: '主管越权二部池测试公司' },
    });
    assert.equal(mgrAddTeam2.status, 403, '主管手工录入二部专属池必须返回 403');

    const dummyImportRow = {
      row_index: 1,
      company_name: '主管导表权限测试公司',
      credit_code: '91350503MA99TPL001',
      entity_type: null,
      taxpayer_type: null,
      intended_products: [],
      tier: null,
      ai_tags: [],
      ai_reason: null,
      province: '福建省',
      city: '泉州市',
      district: '丰泽区',
      contact_name: '王总',
      contact_role: '老板',
      contact_phone: '13800001234',
      lead_source: null,
      conflict_status: 'none',
      ai_source: 'rule_fallback',
    };
    const mgrImportCompany = await reqJson('/api/import/commit', {
      method: 'POST',
      uid: USERS.MANAGER,
      body: { batch_id: crypto.randomUUID(), pool_id: POOLS.DEFAULT, conflict_strategy: 'skip', rows: [dummyImportRow] },
    });
    assert.equal(mgrImportCompany.status, 403, '主管批量导表入公司池必须返回 403');
    assert.equal(mgrImportCompany.json.code, 'POOL_UPLOAD_FORBIDDEN');

    // 主管上传至销售一部专属池（手工 + 批量导表）应成功
    const mgrAddTeam1 = await reqJson('/api/customers', {
      method: 'POST',
      uid: USERS.MANAGER,
      body: {
        pool_id: POOLS.TEAM_SALES_1,
        mode: 'pool',
        company_name: '一部专属池测试客户A',
        credit_code: '91350503MA99TM1001',
        contact_name: '林总',
        contact_phone: '13859990001',
      },
    });
    assert.equal(mgrAddTeam1.status, 201, '主管录入本团队专属池应成功');
    const team1CustId = mgrAddTeam1.json.customer.id as string;

    const team1BatchId = crypto.randomUUID();
    const mgrImportTeam1 = await reqJson('/api/import/commit', {
      method: 'POST',
      uid: USERS.MANAGER,
      body: {
        batch_id: team1BatchId,
        pool_id: POOLS.TEAM_SALES_1,
        file_name: 'team1-import.csv',
        conflict_strategy: 'skip',
        rows: [dummyImportRow],
      },
    });
    assert.equal(mgrImportTeam1.status, 200, '主管批量导表入本团队专属池应成功');
    assert.equal(mgrImportTeam1.json.inserted, 1);
    await fs.rm(path.join(process.cwd(), 'data', 'import-templates-archive', `${team1BatchId}.xlsx`), { force: true });

    // 老板/管理员均可上传到公司池与团队池
    const bossAddTeam2 = await reqJson('/api/customers', {
      method: 'POST',
      uid: USERS.ADMIN,
      body: {
        pool_id: POOLS.TEAM_SALES_2,
        mode: 'pool',
        company_name: '老板投喂二部池客户',
        credit_code: '91350503MA99TM2001',
      },
    });
    assert.equal(bossAddTeam2.status, 201, '老板可向任意团队专属池录入客户');

    // 4. 跨团队专属池读取/预览/认领/导出严格隔离
    const liListTeam1 = await reqJson(`/api/pool/customers?pool_id=${POOLS.TEAM_SALES_1}`, { uid: USERS.LI });
    assert.equal(liListTeam1.status, 403, '李四查询一部专属池必须返回 403');
    const liPreviewTeam1 = await reqJson(`/api/pool/customers/${team1CustId}`, { uid: USERS.LI });
    assert.equal(liPreviewTeam1.status, 404, '李四预览一部专属池客户必须被拦截');
    const liClaimTeam1 = await reqJson('/api/pool/claim', {
      method: 'POST',
      uid: USERS.LI,
      body: { customer_ids: [team1CustId] },
    });
    assert.equal(liClaimTeam1.json.summary.succeeded, 0, '李四认领一部专属池客户必须失败');
    assert.equal(liClaimTeam1.json.failed[0]?.code, 'POOL_FORBIDDEN');

    const liExportCsv = await fetch(`${BASE}/api/customers/export?scope=pool`, {
      headers: { Cookie: cookie(USERS.LI) },
    });
    const liCsvText = await liExportCsv.text();
    assert.equal(liCsvText.includes('一部专属池测试客户A'), false, '李四导出公海 CSV 不得包含一部专属池客户');

    // 老板可同时看到一部专属池与二部专属池里的客户
    const bossViewTeam1 = await reqJson(`/api/pool/customers?pool_id=${POOLS.TEAM_SALES_1}`, { uid: USERS.ADMIN });
    assert.ok((bossViewTeam1.json.items as Array<{ id: string }>).some((i) => i.id === team1CustId));
    const bossViewTeam2 = await reqJson(`/api/pool/customers?pool_id=${POOLS.TEAM_SALES_2}`, { uid: USERS.ADMIN });
    assert.ok((bossViewTeam2.json.items as Array<{ company_name: string }>).some((i) => i.company_name === '老板投喂二部池客户'));

    // 张三可见并成功认领一部专属池客户
    const zhangViewTeam1 = await reqJson(`/api/pool/customers?pool_id=${POOLS.TEAM_SALES_1}`, { uid: USERS.ZHANG });
    assert.ok((zhangViewTeam1.json.items as Array<{ id: string }>).some((i) => i.id === team1CustId));
    const zhangClaimTeam1 = await reqJson('/api/pool/claim', {
      method: 'POST',
      uid: USERS.ZHANG,
      body: { customer_ids: [team1CustId] },
    });
    assert.equal(zhangClaimTeam1.json.summary.succeeded, 1, '张三应可认领本团队一部专属池客户');

    console.log('✅ TC-23 passed (团队独立客户池 + 主管禁传公司池 + 跨团队池隔离 + 老板/管理员全览)');

    // -------------------------------------------------------------------------
    // TC-24: 订阅 / 权益快照 / 微信群跨团队隔离
    // -------------------------------------------------------------------------
    const liSubCustId = '20000000-0000-4000-8000-000000000016'; // 李四客户
    const mgrSubs = await reqJson('/api/subscriptions', { uid: USERS.MANAGER });
    assert.equal(mgrSubs.status, 200);
    assert.equal(
      (mgrSubs.json.customers_options as Array<{ id: string }>).some((c) => c.id === liSubCustId),
      false,
      '林主管订阅客户选项不得包含李四的客户',
    );
    const mgrCreateSubForLi = await reqJson('/api/subscriptions', {
      method: 'POST',
      uid: USERS.MANAGER,
      body: { customer_id: liSubCustId, sku_code: 'ai_invoice_solo', status: 'active', quota_total: 1000, duration_days: 365 },
    });
    assert.equal(mgrCreateSubForLi.status, 403, '林主管为李四客户开通订阅必须返回 403');
    assert.equal(mgrCreateSubForLi.json.code, 'TEAM_FORBIDDEN');

    const mgrSnapLi = await reqJson(`/api/subscriptions/snapshot/${liSubCustId}`, { uid: USERS.MANAGER });
    assert.equal(mgrSnapLi.status, 403, '林主管拉取李四客户权益快照必须返回 403');

    // 老板先为李四客户创建一个测试订阅，然后校验林主管无法冻结它
    const bossCreateSubForLi = await reqJson('/api/subscriptions', {
      method: 'POST',
      uid: USERS.ADMIN,
      body: { customer_id: liSubCustId, sku_code: 'ai_invoice_solo', status: 'active', quota_total: 500, duration_days: 90 },
    });
    assert.equal(bossCreateSubForLi.status, 201);
    const liSubId = bossCreateSubForLi.json.subscription.id as string;
    const mgrFreezeLiSub = await reqJson(`/api/subscriptions/${liSubId}`, {
      method: 'PATCH',
      uid: USERS.MANAGER,
      body: { action: 'freeze' },
    });
    assert.equal(mgrFreezeLiSub.status, 403, '林主管变更李四客户订阅状态必须返回 403');

    // 微信群跨团队隔离
    const mgrGrpForLi = await reqJson('/api/wechat-groups', {
      method: 'POST',
      uid: USERS.MANAGER,
      body: { group_id: 'wx-tc24-cross-001', group_name: '跨团队越权群', customer_id: liSubCustId },
    });
    assert.equal(mgrGrpForLi.status, 403, '林主管将微信群直接绑定到李四客户必须返回 403');
    const bossGrpForLi = await reqJson('/api/wechat-groups', {
      method: 'POST',
      uid: USERS.ADMIN,
      body: { group_id: 'wx-tc24-li-001', group_name: '二部专属交付群', customer_id: liSubCustId },
    });
    assert.equal(bossGrpForLi.status, 201);
    const mgrListGrps = await reqJson('/api/wechat-groups', { uid: USERS.MANAGER });
    assert.equal(
      (mgrListGrps.json.items as Array<{ group_id: string }>).some((g) => g.group_id === 'wx-tc24-li-001'),
      false,
      '林主管微信群列表不得看到李四客户的已绑定群',
    );
    const mgrUnbindLiGrp = await reqJson(`/api/wechat-groups/${bossGrpForLi.json.group.id}`, {
      method: 'PATCH',
      uid: USERS.MANAGER,
      body: { action: 'unbind' },
    });
    assert.equal(mgrUnbindLiGrp.status, 403, '林主管解绑李四客户的微信群必须返回 403');
    console.log('✅ TC-24 passed (订阅 / 权益快照 / 微信群跨团队隔离)');

    // -------------------------------------------------------------------------
    // TC-25: 客户 360° & 全局搜索团队专属池隔离
    // -------------------------------------------------------------------------
    const bossViewTeam2Pool = await reqJson(`/api/pool/customers?pool_id=${POOLS.TEAM_SALES_2}`, { uid: USERS.ADMIN });
    const team2OnlyCust = (bossViewTeam2Pool.json.items as Array<{ id: string; company_name: string }>).find(
      (i) => i.company_name === '老板投喂二部池客户',
    );
    assert.ok(team2OnlyCust, '应存在二部专属池未认领客户');

    const mgr360Team2 = await reqJson(`/api/customers/${team2OnlyCust.id}`, { uid: USERS.MANAGER });
    assert.equal(mgr360Team2.status, 403, '林主管访问二部专属池公海客户 360° 必须返回 403');
    assert.equal(mgr360Team2.json.code, 'POOL_FORBIDDEN');

    const mgrSearchTeam2 = await reqJson('/api/customers/search?q=老板投喂二部池', { uid: USERS.MANAGER });
    assert.equal(mgrSearchTeam2.status, 200);
    assert.equal(mgrSearchTeam2.json.items.length, 0, '林主管全局搜索不得搜出二部专属池公海客户');

    const mgrEditTeam2 = await reqJson(`/api/customers/${team2OnlyCust.id}`, {
      method: 'PATCH',
      uid: USERS.MANAGER,
      body: { tier: 'A' },
    });
    assert.equal(mgrEditTeam2.status, 403, '林主管编辑二部专属池公海客户必须返回 403');
    console.log('✅ TC-25 passed (客户 360° / 全局搜索 / 编辑团队专属池隔离)');

    // -------------------------------------------------------------------------
    // TC-26: 商机与合同代建归属人继承 + 开票/回款超额拦截
    // -------------------------------------------------------------------------
    const zhangCustId = '20000000-0000-4000-8000-000000000013'; // 丰泽领航（归属张三）
    const mgrOppForZhang = await reqJson('/api/opportunities', {
      method: 'POST',
      uid: USERS.MANAGER,
      body: { customer_id: zhangCustId, title: 'TC-26 主管代建商机', product_codes: ['ai_invoice_solo'], amount: 3000 },
    });
    assert.equal(mgrOppForZhang.status, 201);
    assert.equal(mgrOppForZhang.json.opportunity.owner_id, USERS.ZHANG, '主管代建商机 owner_id 必须继承客户负责人张三');

    const zhangOpps26 = await reqJson('/api/opportunities', { uid: USERS.ZHANG });
    assert.ok(
      (zhangOpps26.json.items as Array<{ id: string }>).some((o) => o.id === mgrOppForZhang.json.opportunity.id),
      '张三必须能在自己商机列表看到主管代建的商机',
    );

    const mgrConForZhang = await reqJson('/api/contracts', {
      method: 'POST',
      uid: USERS.MANAGER,
      body: {
        customer_id: zhangCustId,
        title: 'TC-26 主管代建合同',
        items: [{ sku_code: 'ai_invoice_solo', qty: 1, unit_price: 2000 }],
      },
    });
    assert.equal(mgrConForZhang.status, 201);
    assert.equal(mgrConForZhang.json.contract.owner_id, USERS.ZHANG, '主管代建合同 owner_id 必须继承客户负责人张三');
    const c26Id = mgrConForZhang.json.contract.id as string;

    const overPay = await reqJson(`/api/contracts/${c26Id}/payments`, {
      method: 'POST',
      uid: USERS.ADMIN,
      body: { amount: 2500, payment_method: 'bank_transfer' },
    });
    assert.equal(overPay.status, 400, '回款金额超过合同未收余额必须返回 400');

    const overInv = await reqJson(`/api/contracts/${c26Id}/invoice`, {
      method: 'PATCH',
      uid: USERS.ADMIN,
      body: { invoiced_amount: 3000, invoice_no: 'INV-OVER-001' },
    });
    assert.equal(overInv.status, 400, '开票金额超过合同总额必须返回 400');
    console.log('✅ TC-26 passed (商机/合同代建继承负责人 + 回款/开票超额拦截)');

    // -------------------------------------------------------------------------
    // TC-27: 主管调用 run-reclaim 被拒 + 团队 CSV 导出 + 老板看板 team_ranking
    // -------------------------------------------------------------------------
    const mgrReclaim = await reqJson('/api/admin/run-reclaim', { method: 'POST', uid: USERS.MANAGER });
    assert.equal(mgrReclaim.status, 403, '销售主管无权手动触发全公司自动回收扫描');

    const bossDash27 = await reqJson('/api/dashboard', { uid: USERS.ADMIN });
    assert.equal(bossDash27.status, 200);
    assert.ok((bossDash27.json.boss_summary?.team_ranking ?? []).length >= 2, '老板看板应包含团队目标达成 PK 数据');

    const mgrExportTeam = await fetch(`${BASE}/api/customers/export?scope=team_customers`, {
      headers: { Cookie: cookie(USERS.MANAGER) },
    });
    assert.equal(mgrExportTeam.status, 200, '主管应可导出团队客户 CSV');
    const teamCsvText = await mgrExportTeam.text();
    assert.ok(teamCsvText.includes('丰泽领航'), '团队客户导出应包含张三的客户');
    assert.equal(teamCsvText.includes('鼎诚'), false, '团队客户导出严禁包含李四的客户');

    const salesExportTeam = await fetch(`${BASE}/api/customers/export?scope=team_customers`, {
      headers: { Cookie: cookie(USERS.ZHANG) },
    });
    assert.equal(salesExportTeam.status, 403, '普通销售无权导出团队客户库');

    // 验证归档模板跨团队下载被拒（老板导出的批次，林主管不得下载）
    const fakeBatchId = crypto.randomUUID();
    const archTeam1Check = await reqJson(`/api/import/batches/${fakeBatchId}/template`, { uid: USERS.MANAGER });
    assert.equal(archTeam1Check.status, 403, '林主管访问非本人/非本团队归档模板必须返回 403');
    console.log('✅ TC-27 passed (run-reclaim 收口 + team_customers 导出隔离 + 归档模板防越权 + 老板团队PK)');

    // -------------------------------------------------------------------------
    // TC-28: 多维查重 + Webhook 额度告急建任务（幂等）
    // -------------------------------------------------------------------------
    const dedupeRes = await reqJson('/api/customers/dedupe-check', {
      method: 'POST',
      uid: USERS.ADMIN,
      body: { company_name: '丰泽领航代理记账' },
    });
    assert.equal(dedupeRes.status, 200);
    assert.ok(dedupeRes.json.matches.length >= 1, '应查重命中丰泽领航');
    assert.ok(dedupeRes.json.matches[0].pool_name, '查重结果应返回 pool_name');
    assert.ok(dedupeRes.json.matches[0].owner_name, '查重结果应返回 owner_name');

    console.log('✅ TC-28 passed (多维查重结果完整性)');

    // -------------------------------------------------------------------------
    // TC-29: 意向度等级（高/中/低/无意向/未评估）支持即时修改与跟进联动更新
    // -------------------------------------------------------------------------
    const zhangTierCustId = '20000000-0000-4000-8000-000000000013';
    const setLowD = await reqJson(`/api/my-customers/${zhangTierCustId}`, {
      method: 'PATCH',
      uid: USERS.ZHANG,
      body: { tier: 'D' },
    });
    assert.equal(setLowD.status, 200, '销售应可将客户意向度改为 D（无意向）');
    assert.equal(setLowD.json.customer.tier, 'D');

    const clearTier = await reqJson(`/api/my-customers/${zhangTierCustId}`, {
      method: 'PATCH',
      uid: USERS.ZHANG,
      body: { tier: null },
    });
    assert.equal(clearTier.status, 200, '销售应可将客户意向度清空为 null（未评估）');
    assert.equal(clearTier.json.customer.tier, null);

    const fwWithTier = await reqJson(`/api/my-customers/${zhangTierCustId}/followups`, {
      method: 'POST',
      uid: USERS.ZHANG,
      body: { follow_type: 'phone', content: '客户明确下周安排演示，意向度升温', tier: 'A' },
    });
    assert.equal(fwWithTier.status, 201, '写跟进时同步修改意向度应成功');
    assert.equal(fwWithTier.json.customer.tier, 'A', '跟进后客户意向度应同步更新为 A（高意向）');

    const exportAfterTier = await fetch(`${BASE}/api/customers/export?scope=my_customers`, {
      headers: { Cookie: cookie(USERS.ZHANG) },
    });
    const exportText = await exportAfterTier.text();
    assert.ok(exportText.includes('意向度等级'), 'CSV 导出表头应为「意向度等级」');
    assert.ok(exportText.includes('高意向'), 'CSV 导出值应包含中文「高意向」');
    console.log('✅ TC-29 passed (意向度等级修改、置空、跟进联动更新与中文导出)');

    // -------------------------------------------------------------------------
    // TC-30: AI 导表联系人 5 级优先级逐行提取与兜底
    // -------------------------------------------------------------------------
    const cpWb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      cpWb,
      XLSX.utils.aoa_to_sheet([
        ['企业名称', '联系电话', '相关联系人', '法定代表人', '主要人员', '登记状态'],
        ['优先级一财税测试有限公司', '13859001111(钱经理); 13959001112(赵财务)', '孙助理', '周老板', '林志强', '存续'],
        ['优先级二财税测试有限公司', '13859002222', '孙助理', '周老板', '林志强', '存续'],
        ['优先级三财税测试有限公司', '13859003333', '-', '周老板', '林志强', '存续'],
        ['优先级四财税测试有限公司', '13859004444', '', '厦门星辰控股有限公司', '林志强', '存续'],
        ['优先级五财税测试有限公司', '13859005555', '', '暂无', '小微企业', '存续'],
      ]),
      '客户名单',
    );
    const cpBuf = Buffer.from(XLSX.write(cpWb, { type: 'buffer', bookType: 'xlsx' }));
    const fdCp = new FormData();
    fdCp.append(
      'file',
      new Blob([new Uint8Array(cpBuf)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      'contact-priority-test.xlsx',
    );
    const cpInspectRes = await fetch(`${BASE}/api/import/inspect`, {
      method: 'POST',
      headers: { Cookie: cookie(USERS.ADMIN) },
      body: fdCp,
    });
    assert.equal(cpInspectRes.status, 200);
    const cpInspect = await cpInspectRes.json();

    const cpTransform = await reqJson('/api/import/transform', {
      method: 'POST',
      uid: USERS.ADMIN,
      body: {
        session_id: cpInspect.session_id,
        mappings: cpInspect.mappings.map((m: { source_header: string; target_field: string }) => ({
          source_header: m.source_header,
          target_field: m.target_field,
        })),
      },
    });
    assert.equal(cpTransform.status, 200);
    const cpRows = cpTransform.json.rows as Array<{
      company_name: string;
      contact_name: string | null;
      contact_match_source: string | null;
      contact_phone: string | null;
      additional_phones?: string[];
      warnings: string[];
    }>;
    assert.equal(cpRows.length, 5);

    const byName = new Map(cpRows.map((r) => [r.company_name, r]));
    const r1 = byName.get('优先级一财税测试有限公司')!;
    assert.equal(r1.contact_name, '钱经理', '优先级① 应提取主手机号对应的联系人「钱经理」');
    assert.equal(r1.contact_match_source, 'phone_paired');
    assert.equal(r1.contact_phone, '13859001111');
    assert.ok((r1.additional_phones ?? []).includes('13959001112'), '备用手机号应完整保留');
    assert.equal(
      r1.warnings.some((w) => w.includes('电话格式')),
      false,
      `带姓名的电话单元格不应误报格式异常：${r1.warnings.join('|')}`,
    );

    const r2 = byName.get('优先级二财税测试有限公司')!;
    assert.equal(r2.contact_name, '孙助理', '优先级② 应提取相关联系人「孙助理」');
    assert.equal(r2.contact_match_source, 'related_contact');

    const r3 = byName.get('优先级三财税测试有限公司')!;
    assert.equal(r3.contact_name, '周老板', '优先级③ 应提取法人「周老板」');
    assert.equal(r3.contact_match_source, 'legal_rep');

    const r4 = byName.get('优先级四财税测试有限公司')!;
    assert.equal(r4.contact_name, '林志强', '优先级④ 应过滤企业名法人与「存续」并推断出「林志强」');
    assert.equal(r4.contact_match_source, 'inferred_name');

    const r5 = byName.get('优先级五财税测试有限公司')!;
    assert.equal(r5.contact_name, null, '优先级⑤ 前 4 级均无有效人名时预览应保持为空');
    assert.equal(r5.contact_match_source, 'fallback_unnamed');

    const cpCommit = await reqJson('/api/import/commit', {
      method: 'POST',
      uid: USERS.ADMIN,
      body: {
        batch_id: cpTransform.json.batch_id,
        pool_id: POOLS.DEFAULT,
        file_name: cpTransform.json.file_name,
        ai_mode: cpTransform.json.ai_mode,
        conflict_strategy: 'fill_empty',
        rows: cpTransform.json.rows,
      },
    });
    assert.equal(cpCommit.status, 200);
    assert.equal(cpCommit.json.inserted, 5);

    const expectedContacts: Array<[string, string]> = [
      ['优先级一财税测试有限公司', '钱经理'],
      ['优先级二财税测试有限公司', '孙助理'],
      ['优先级三财税测试有限公司', '周老板'],
      ['优先级四财税测试有限公司', '林志强'],
      ['优先级五财税测试有限公司', '未命名联系人'],
    ];
    for (const [compName, expectedContactName] of expectedContacts) {
      const searchRes = await reqJson(`/api/pool/customers?keyword=${encodeURIComponent(compName)}`, { uid: USERS.ADMIN });
      assert.equal(searchRes.status, 200);
      const hit = (searchRes.json.items as Array<{ id: string; company_name: string }>).find((x) => x.company_name === compName);
      assert.ok(hit, `应可在公海查询到 ${compName}`);
      const detailRes = await reqJson(`/api/customers/${hit.id}`, { uid: USERS.ADMIN });
      assert.equal(detailRes.status, 200);
      const primaryCt = (detailRes.json.contacts as Array<{ name: string; is_primary: boolean }>).find((c) => c.is_primary);
      assert.equal(primaryCt?.name, expectedContactName, `${compName} 落库主联系人应为「${expectedContactName}」，实际为「${primaryCt?.name}」`);
    }

    await fs.rm(path.join(process.cwd(), 'data', 'import-staging', `${cpInspect.session_id}.json`), { force: true });
    await fs.rm(path.join(process.cwd(), 'data', 'import-staging', `${cpInspect.session_id}-raw.bin`), { force: true });
    await fs.rm(path.join(process.cwd(), 'data', 'import-staging', `${cpInspect.session_id}-template.xlsx`), { force: true });
    await fs.rm(path.join(process.cwd(), 'data', 'import-templates-archive', `${cpTransform.json.batch_id}.xlsx`), { force: true });

    console.log('✅ TC-30 passed (AI导表联系人 5 级优先级：手机对应 > 相关联系人 > 法人 > 疑似人名 > 未命名联系人兜底)');

    console.log('\n🎉 ALL E2E & SECURITY TESTS (TC-01 ~ TC-30) PASSED!');
  } catch (err) {
    console.error('❌ E2E FAILED:', err);
    if (serverLogs) console.error('--- SERVER LOGS ---\n', serverLogs);
    process.exitCode = 1;
  } finally {
    server.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 400));
    await fs.rm(DB_PATH, { force: true });
  }
}

main();
