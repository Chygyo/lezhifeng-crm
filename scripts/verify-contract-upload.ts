import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { createContract, deleteContract, listContracts } from '../src/lib/commercial-service';
import {
  ARCHIVE_ROOT,
  commitUploadedContract,
  deleteContractAttachment,
  getContractAttachmentFile,
  parseUploadedContractFiles,
} from '../src/lib/contract-upload-service';
import { createSupabaseServiceClient } from '../src/lib/supabase/server';
import type { UserProfile } from '../src/lib/types';

const execFileAsync = promisify(execFile);

async function loadEnvLocal() {
  try {
    const raw = await fs.readFile(path.join(process.cwd(), '.env.local'), 'utf-8');
    for (const line of raw.split(/\r?\n/)) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (m && !process.env[m[1]]) {
        process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
      }
    }
  } catch {
    // ignore
  }
}

async function generateTestDocx(tmpDir: string, fileName: string, payload: Record<string, unknown>): Promise<Buffer> {
  const jsonPath = path.join(tmpDir, `${fileName}.json`);
  const docxPath = path.join(tmpDir, `${fileName}.docx`);
  await fs.writeFile(jsonPath, JSON.stringify(payload), 'utf-8');
  await execFileAsync('python3', [
    path.join(process.cwd(), 'scripts', 'generate-contract-docx.py'),
    path.join(process.cwd(), 'templates', 'contract-template.docx'),
    jsonPath,
    docxPath,
  ]);
  return fs.readFile(docxPath);
}

async function main() {
  await loadEnvLocal();
  const service = createSupabaseServiceClient();
  const { data: usersData, error: uErr } = await service.from('user_profiles').select('*').eq('is_active', true);
  if (uErr) throw uErr;
  const users = (usersData ?? []) as UserProfile[];

  const boss = users.find((u) => u.role === 'boss') ?? users.find((u) => u.role === 'admin');
  const salesList = users.filter((u) => u.role === 'sales');
  assert(boss, '需要至少一个 boss/admin 账号');
  assert(salesList.length >= 2, `需要至少 2 个普通销售账号用于跨权隔离测试，当前仅 ${salesList.length}`);
  const salesA = salesList[0];
  const salesB = salesList[1];

  const ts = Date.now().toString().slice(-6);
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lzf-e2e-upload-'));
  const cleanupContractIds: string[] = [];
  const cleanupCustomerIds: string[] = [];

  try {
    // === 场景 1：新客户上传标准 .docx -> 自动建档保护 + 归档(含预览 PDF) + 预览鉴权 + 删除级联 ===
    const cNo1 = `LZF-E2E-${ts}-01`;
    const comp1 = `测试上传自动录单有限公司_${ts}`;
    const docx1 = await generateTestDocx(tmpDir, 'case1', {
      contract_no: cNo1,
      signed_date: { year: '2026', month: '12', 'day': '26' },
      start_date: { year: '2027', month: '01', 'day': '01' },
      end_date: { year: '2027', month: '12', 'day': '31' },
      party_a: { company_name: comp1, contact_name: '林测试', contact_phone: '13999990001' },
      party_b: { company_name: '福建省智算通数智科技有限公司', contact_name: salesA.full_name, contact_phone: salesA.phone || '' },
      standard_rows: [
        { category: '基础财税服务', config_text: '☑做账报税 □仅做账 □仅报税', qty_text: '50 户', years_text: '1 年', unit_price_text: '30', amount_text: '1,500', checked: true },
        { category: 'AI 增值功能', config_text: '☑开通', qty_text: '50 户', years_text: '1 年', unit_price_text: '50', amount_text: '2,500', checked: true },
        { category: '智蜂小程序', config_text: '□标准版   □独立部署版', qty_text: '       套', years_text: '一次性', unit_price_text: '', amount_text: '', checked: false },
        { category: '账查查/查账通', config_text: '□账、税合规风险检测', qty_text: '       户', years_text: '      年', unit_price_text: '', amount_text: '', checked: false },
        { category: 'AI 开票', config_text: '□智能批量开票服务', qty_text: '       户', years_text: '      年', unit_price_text: '', amount_text: '', checked: false },
      ],
      extra_rows: [],
      merge_basic_ai: false,
      total_amount: 4000,
      total_amount_str: '4,000',
      total_amount_rmb: '肆仟元整',
      special_terms: '1. 端到端测试条款。',
    });

    const parsed1 = await parseUploadedContractFiles(salesA, [
      { name: '测试合同1.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: docx1 },
    ]);
    assert.equal(parsed1.parse_engine, 'docx_template');
    assert.equal(parsed1.parsed.contract_no, cNo1);
    assert.equal(parsed1.parsed.total_amount, 4000);
    assert.equal(parsed1.customer_match.status, 'not_found');
    assert.equal(parsed1.contract_match.recommended_mode, 'create');
    assert.equal(parsed1.files[0].has_preview_pdf, true, 'Word 应生成预览 PDF 副本');

    const commit1 = await commitUploadedContract(salesA, {
      session_id: parsed1.session_id,
      mode: 'create',
      customer_action: 'create_new',
      owner_id: salesA.id,
      company_name: comp1,
      contact_name: '林测试',
      contact_phone: '13999990001',
      contract_no: cNo1,
      signed_date: '2026-12-26',
      start_date: '2027-01-01',
      end_date: '2027-12-31',
      items: parsed1.parsed.items.map((it) => ({
        sku_code: it.sku_code!,
        qty: it.qty,
        years: it.years,
        billing_mode: it.billing_mode,
        unit_price: it.unit_price,
        amount: it.amount,
      })),
      total_amount: 4000,
      special_terms: '1. 端到端测试条款。',
    });
    cleanupContractIds.push(commit1.contract.id);
    if (commit1.created_customer_id) cleanupCustomerIds.push(commit1.created_customer_id);
    assert.equal(commit1.contract.status, 'active');
    assert.equal(commit1.attachments.length, 1);
    assert.ok(commit1.attachments[0].preview_path, '归档附件应包含 preview_path');

    const attFilePreview = await getContractAttachmentFile(salesA, commit1.contract.id, commit1.attachments[0].id, 'preview');
    assert.equal(attFilePreview.mimeType, 'application/pdf');
    await fs.access(attFilePreview.filePath);

    const listA = await listContracts(salesA, { keyword: cNo1 });
    assert.equal(listA.items.length, 1);
    assert.equal(listA.items[0].attachments?.length, 1);
    console.log('PASS 场景 1: 新客户上传 .docx 自动建档保护 + 归档预览 + 台账挂载');

    // === 场景 3：编号冲突跨权脱敏（销售 B 上传销售 A 的合同号） ===
    const parsedConflictNo = await parseUploadedContractFiles(salesB, [
      { name: '冲突测试.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: docx1 },
    ]);
    assert.equal(parsedConflictNo.contract_match.contract_no_occupied_other_scope, true, '跨权合同号必须脱敏标记占用');
    assert.equal(parsedConflictNo.contract_match.exact_contract, null, '绝不可泄露对方合同详情');
    assert.equal(parsedConflictNo.customer_match.status, 'conflict_other_owner', '跨销售客户必须拦截冲突');
    assert.equal(parsedConflictNo.customer_match.customer, null, '不可返回对方客户对象');
    await fs.rm(path.join(process.cwd(), 'data', 'contract-upload-staging', parsedConflictNo.session_id), { recursive: true, force: true });
    console.log('PASS 场景 3: 编号冲突跨权脱敏 & 他人客户防撞拦截');

    // === 场景 4：权限防线（普通销售 A 不可删除已生效合同签约附件；销售 B 不可读取附件） ===
    await assert.rejects(
      () => deleteContractAttachment(salesA, commit1.contract.id, commit1.attachments[0].id),
      (err: Error) => err.message.includes('仅限老板'),
    );
    await assert.rejects(
      () => getContractAttachmentFile(salesB, commit1.contract.id, commit1.attachments[0].id, 'download'),
      (err: Error) => err.message.includes('无权'),
    );
    console.log('PASS 场景 4: 附件删除与越权下载 RBAC 拦截');

    // === 场景 2：匹配已有草稿合同 -> activate_draft 激活并归档 ===
    const draftNo = `LZF-E2E-${ts}-DRAFT`;
    const draftCon = await createContract(salesA, {
      customer_id: commit1.created_customer_id!,
      title: '草稿转正测试合同',
      status: 'draft',
      items: [{ sku_code: 'zcc_risk_check', qty: 10, years: 1, unit_price: 200 }],
      total_amount: 2000,
    });
    cleanupContractIds.push(draftCon.id);

    const docxDraft = await generateTestDocx(tmpDir, 'case2', {
      contract_no: draftCon.contract_no,
      signed_date: { year: '2026', month: '12', day: '26' },
      start_date: { year: '2027', month: '01', day: '01' },
      end_date: { year: '2027', month: '12', day: '31' },
      party_a: { company_name: comp1, contact_name: '林测试', contact_phone: '13999990001' },
      party_b: { company_name: '福建省智算通数智科技有限公司', contact_name: salesA.full_name, contact_phone: salesA.phone || '' },
      standard_rows: [
        { category: '基础财税服务', config_text: '□做账报税 □仅做账 □仅报税', qty_text: '       户', years_text: '      年', unit_price_text: '', amount_text: '', checked: false },
        { category: 'AI 增值功能', config_text: '□开通', qty_text: '       户', years_text: '      年', unit_price_text: '', amount_text: '', checked: false },
        { category: '智蜂小程序', config_text: '□标准版   □独立部署版', qty_text: '       套', years_text: '一次性', unit_price_text: '', amount_text: '', checked: false },
        { category: '账查查/查账通', config_text: '☑账、税合规风险检测', qty_text: '10 户', years_text: '1 年', unit_price_text: '200', amount_text: '2,000', checked: true },
        { category: 'AI 开票', config_text: '□智能批量开票服务', qty_text: '       户', years_text: '      年', unit_price_text: '', amount_text: '', checked: false },
      ],
      extra_rows: [],
      merge_basic_ai: false,
      total_amount: 2000,
      total_amount_str: '2,000',
      total_amount_rmb: '贰仟元整',
      special_terms: '',
    });

    const parsed2 = await parseUploadedContractFiles(salesA, [
      { name: '草稿转正.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: docxDraft },
    ]);
    assert.equal(parsed2.contract_match.recommended_mode, 'activate_draft');
    assert.equal(parsed2.contract_match.exact_contract?.id, draftCon.id);

    const commit2 = await commitUploadedContract(salesA, {
      session_id: parsed2.session_id,
      mode: 'activate_draft',
      target_contract_id: draftCon.id,
      customer_action: 'bind_existing',
      customer_id: commit1.created_customer_id!,
      owner_id: salesA.id,
      contract_no: draftNo,
      items: [{ sku_code: 'zcc_risk_check', qty: 10, years: 1, unit_price: 200, amount: 2000 }],
      total_amount: 2000,
    });
    assert.equal(commit2.contract.status, 'active');
    assert.equal(commit2.contract.contract_no, draftNo);
    assert.equal(commit2.attachments.length, 1);
    console.log('PASS 场景 2: 匹配草稿激活转正式生效并改号归档');

    // === 场景 5：Boss 录单并勾选同步登记回款 -> 触发客户 won 与自动开通订阅 ===
    const cNo5 = `LZF-E2E-${ts}-PAY`;
    const docx5 = await generateTestDocx(tmpDir, 'case5', {
      contract_no: cNo5,
      signed_date: { year: '2026', month: '12', day: '26' },
      start_date: { year: '2027', month: '01', day: '01' },
      end_date: { year: '2027', month: '12', day: '31' },
      party_a: { company_name: comp1, contact_name: '林测试', contact_phone: '13999990001' },
      party_b: { company_name: '福建省智算通数智科技有限公司', contact_name: salesA.full_name, contact_phone: salesA.phone || '' },
      standard_rows: [
        { category: '基础财税服务', config_text: '☑做账报税 □仅做账 □仅报税', qty_text: '20 户', years_text: '1 年', unit_price_text: '30', amount_text: '600', checked: true },
        { category: 'AI 增值功能', config_text: '□开通', qty_text: '       户', years_text: '      年', unit_price_text: '', amount_text: '', checked: false },
        { category: '智蜂小程序', config_text: '□标准版   □独立部署版', qty_text: '       套', years_text: '一次性', unit_price_text: '', amount_text: '', checked: false },
        { category: '账查查/查账通', config_text: '□账、税合规风险检测', qty_text: '       户', years_text: '      年', unit_price_text: '', amount_text: '', checked: false },
        { category: 'AI 开票', config_text: '□智能批量开票服务', qty_text: '       户', years_text: '      年', unit_price_text: '', amount_text: '', checked: false },
      ],
      extra_rows: [],
      merge_basic_ai: false,
      total_amount: 600,
      total_amount_str: '600',
      total_amount_rmb: '陆佰元整',
      special_terms: '',
    });
    const parsed5 = await parseUploadedContractFiles(boss, [
      { name: '同步回款.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: docx5 },
    ]);
    const commit5 = await commitUploadedContract(boss, {
      session_id: parsed5.session_id,
      mode: 'create',
      customer_action: 'bind_existing',
      customer_id: commit1.created_customer_id!,
      owner_id: salesA.id,
      contract_no: cNo5,
      items: [{ sku_code: 'basic_tax_bookkeeping_filing', qty: 20, years: 1, unit_price: 30, amount: 600 }],
      total_amount: 600,
      optional_payment: {
        enabled: true,
        amount: 600,
        payment_method: 'bank_transfer',
        paid_at: '2026-12-26',
        remark: 'E2E 同步回款测试',
      },
    });
    cleanupContractIds.push(commit5.contract.id);
    assert.equal(commit5.payment_warning, null);
    assert.equal(commit5.auto_won?.customer_won, true, '同步回款应自动将客户置为 won');
    const { data: subs } = await service.from('subscriptions').select('*').eq('contract_id', commit5.contract.id);
    assert.equal((subs ?? []).length, 1, '同步回款应自动开通订阅');
    console.log('PASS 场景 5: 同步登记回款触发赢单与自动开通订阅');

    // === 验证删除合同同时删除磁盘归档目录 ===
    const archiveDir1 = path.join(ARCHIVE_ROOT, commit1.contract.id);
    await fs.access(archiveDir1);
    for (const cid of cleanupContractIds.reverse()) {
      await deleteContract(boss, cid);
    }
    cleanupContractIds.length = 0;
    await assert.rejects(() => fs.access(archiveDir1), '删除合同后磁盘归档目录应已清理');
    console.log('PASS 清理验证: deleteContract 同步删除 DB 附件记录与磁盘目录');

    console.log('\n🎉 全部端到端测试场景通过！');
  } finally {
    for (const cid of cleanupContractIds) {
      await deleteContract(boss, cid).catch(() => undefined);
    }
    for (const custId of cleanupCustomerIds) {
      await service.from('subscriptions').delete().eq('customer_id', custId);
      await service.from('opportunities').delete().eq('customer_id', custId);
      await service.from('customer_pool_logs').delete().eq('customer_id', custId);
      await service.from('customer_contacts').delete().eq('customer_id', custId);
      await service.from('customers').delete().eq('id', custId);
    }
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

main().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});
