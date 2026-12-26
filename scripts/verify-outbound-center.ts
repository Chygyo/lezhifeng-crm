import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  addDncBlacklist,
  controlOutboundCampaign,
  createOutboundCampaign,
  getOutboundCampaignDetail,
  getPublicOutboundConfigView,
  handleSingleCallAction,
  initiateSingleCall,
  listCallRecords,
  listHighIntentLeads,
  listOutboundScripts,
  previewCampaignTargets,
  processStandardCallCallback,
  saveOutboundConfig,
} from '../src/lib/outbound-service';
import { createSupabaseServiceClient } from '../src/lib/supabase/server';
import type { UserProfile } from '../src/lib/types';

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

async function main() {
  await loadEnvLocal();
  const service = createSupabaseServiceClient();
  const { data: usersData } = await service.from('user_profiles').select('*').eq('is_active', true);
  const users = (usersData ?? []) as UserProfile[];
  const boss = users.find((u) => u.role === 'boss') ?? users.find((u) => u.role === 'admin');
  const sales = users.find((u) => u.role === 'sales');
  assert(boss && sales, '需要 boss 和 sales 账号');

  const { data: pools } = await service.from('customer_pools').select('id').eq('is_active', true).is('team_id', null).limit(1);
  const poolId = pools?.[0]?.id as string;
  assert(poolId, '需要默认公共客户池');

  const ts = Date.now().toString().slice(-6);
  const createdCustIds: string[] = [];
  const createdPhones: string[] = [];
  let createdCampaignId: string | null = null;
  const origCfg = await getPublicOutboundConfigView(boss);

  try {
    // 插入 3 家测试公海客户（1 家将加入 DNC 黑名单）
    for (let i = 1; i <= 3; i++) {
      const phone = `139${ts}${String(i).padStart(2, '0')}`;
      createdPhones.push(phone);
      const { data: c, error } = await service
        .from('customers')
        .insert({
          pool_id: poolId,
          pool_status: 'in_pool',
          company_name: `外呼测试企业_${ts}_${i}`,
          intended_products: ['乐智蜂AI版'],
          lead_source: 'E2E测试',
          created_by: boss.id,
        })
        .select('id')
        .single();
      if (error) throw error;
      createdCustIds.push(c.id);
      await service.from('customer_contacts').insert({
        customer_id: c.id,
        name: `测试联系人${i}`,
        phone,
        is_primary: true,
      });
    }

    // 1. 默认空接口占位提示校验
    await saveOutboundConfig(boss, { provider_type: 'unconfigured', enabled: false });
    await assert.rejects(
      () => initiateSingleCall(boss, { customer_id: createdCustIds[0] }),
      (err: Error) => err.message.includes('空接口占位'),
    );
    console.log('PASS 1: 默认空接口占位提示正确，不崩溃');

    // 2. RBAC 校验：普通销售不可创建公海批量外呼任务
    await assert.rejects(
      () => createOutboundCampaign(sales, { name: '越权测试任务', customer_ids: [createdCustIds[0]] }),
      (err: Error) => err.message.includes('仅老板'),
    );
    console.log('PASS 2: 普通销售创建公海批量任务拦截 403');

    // 3. 切换为内置仿真测试通道 + 预览过滤 DNC
    await saveOutboundConfig(boss, { provider_type: 'mock_simulator', enabled: true, cooldown_days: 7 });
    await addDncBlacklist(boss, { phone: createdPhones[2], company_name: '测试拉黑', reason: 'E2E DNC' });

    const preview = await previewCampaignTargets(boss, { customer_ids: createdCustIds });
    assert.equal(preview.total_matched, 3);
    assert.equal(preview.excluded_dnc, 1, 'DNC 黑名单应被自动剔除');
    assert.equal(preview.valid_count, 2);
    console.log('PASS 3: 名单预览自动剔除 DNC 黑名单');

    // 4. 创建 AI 批量扫公海任务并模拟外呼
    const scripts = await listOutboundScripts(boss);
    assert(scripts.length >= 3, '应预置 3 套代账行业默认话术');
    const created = await createOutboundCampaign(boss, {
      name: `E2E 扫公海测试_${ts}`,
      pool_id: poolId,
      customer_ids: createdCustIds,
      script_id: scripts[0].id,
      high_intent_action: 'pool_only',
      auto_start: true,
    });
    createdCampaignId = created.campaign.id;
    assert.equal(created.campaign.status, 'running');

    const sim = await controlOutboundCampaign(boss, createdCampaignId, 'simulate_batch', 5);
    assert.equal(sim.simulated_count, 2);
    const detail = await getOutboundCampaignDetail(boss, createdCampaignId);
    assert.equal(detail.campaign.completed_count, 2);
    assert(detail.campaign.high_intent_count >= 1, '仿真批次至少应筛出 1 条高/中意向');

    const highLeads = await listHighIntentLeads(boss, { only_in_pool: true });
    assert(highLeads.some((l) => createdCustIds.includes(l.customer_id)), '高意向筛出池应包含刚筛出的客户');
    console.log('PASS 4: AI 批量扫公海 -> 高意向筛出池闭环通过');

    // 5. 人工一键外呼 + 仿真完成 + 回调幂等校验
    const dialRes = await initiateSingleCall(boss, { customer_id: createdCustIds[0] });
    assert.equal(dialRes.call.status, 'ringing');
    const finishRes = await handleSingleCallAction(boss, dialRes.call.id, 'simulate_finish', { preset: 'interested_a' });
    assert.equal(finishRes.call?.detected_tier, 'A');

    // 重复投递同一 external_call_id 验证幂等不重复写跟进
    const fwBefore = (await service.from('customer_followups').select('id').eq('customer_id', createdCustIds[0])).data?.length ?? 0;
    await processStandardCallCallback({
      external_call_id: dialRes.call.external_call_id!,
      provider_type: 'mock_simulator',
      customer_id: createdCustIds[0],
      phone: createdPhones[0],
      direction: 'outbound',
      call_mode: 'manual',
      status: 'completed',
      disposition: 'interested_a',
      duration_sec: 90,
      transcript: [],
      ended_at: new Date().toISOString(),
    });
    const fwAfter = (await service.from('customer_followups').select('id').eq('customer_id', createdCustIds[0])).data?.length ?? 0;
    assert.equal(fwAfter, fwBefore, '重复回调不应重复写入跟进记录');

    const calls = await listCallRecords(boss, { customer_id: createdCustIds[0] });
    assert(calls.length >= 1);
    console.log('PASS 5: 人工一键外呼 + 自动跟进 + 回调幂等校验通过');

    console.log('\n🎉 智能外呼中心全部端到端验证通过！');
  } finally {
    // 彻底清理测试数据并恢复默认空接口状态
    if (createdCampaignId) {
      await service.from('outbound_campaigns').delete().eq('id', createdCampaignId);
    }
    if (createdCustIds.length > 0) {
      await service.from('call_records').delete().in('customer_id', createdCustIds);
      await service.from('customer_followups').delete().in('customer_id', createdCustIds);
      await service.from('crm_tasks').delete().in('customer_id', createdCustIds);
      await service.from('customer_pool_logs').delete().in('customer_id', createdCustIds);
      await service.from('customer_contacts').delete().in('customer_id', createdCustIds);
      await service.from('customers').delete().in('id', createdCustIds);
    }
    if (createdPhones.length > 0) {
      await service.from('call_dnc_blacklist').delete().in('phone', createdPhones);
    }
    await saveOutboundConfig(boss, {
      provider_type: origCfg.provider_type,
      enabled: origCfg.enabled,
    });
  }
}

main().catch((err) => {
  console.error('OUTBOUND E2E FAILED:', err);
  process.exit(1);
});
