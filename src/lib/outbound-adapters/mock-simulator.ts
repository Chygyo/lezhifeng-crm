import crypto from 'node:crypto';
import type {
  OutboundDispatchTarget,
  OutboundProviderAdapter,
  StandardCallCallbackEvent,
} from '../outbound-provider';
import type {
  CallDisposition,
  CallStatus,
  CallTranscriptTurn,
  CustomerTier,
  OutboundScript,
} from '../types';

export type MockOutcomePreset =
  | 'interested_a'
  | 'interested_b'
  | 'low_c'
  | 'rejected_dnc'
  | 'invalid_number'
  | 'no_answer';

/** 生成贴合代账行业场景的逼真模拟通话结果 */
export function buildSimulatedCallEvent(opts: {
  externalCallId?: string;
  campaignId?: string | null;
  campaignExternalId?: string | null;
  campaignTargetId?: string | null;
  customerId?: string | null;
  companyName: string;
  phone: string;
  callMode: 'manual' | 'ai_bot';
  script?: OutboundScript | null;
  seedIndex?: number;
  preset?: MockOutcomePreset;
}): StandardCallCallbackEvent {
  const weighted: MockOutcomePreset[] = [
    'interested_a',
    'interested_b',
    'interested_a',
    'low_c',
    'no_answer',
    'rejected_dnc',
    'interested_b',
    'invalid_number',
  ];
  const idx = opts.seedIndex ?? Math.floor(Math.random() * weighted.length);
  const outcome = opts.preset ?? weighted[idx % weighted.length];
  const callId = opts.externalCallId || `mock_${crypto.randomUUID()}`;
  const productName = opts.script?.target_product || '乐智蜂AI版';
  const opening =
    opts.script?.opening_text ||
    `您好，我是乐智蜂财税数智化顾问，想问下咱们${opts.companyName}目前每月做账报税和开票还是人工操作居多吗？`;
  const speaker: 'ai' | 'agent' = opts.callMode === 'ai_bot' ? 'ai' : 'agent';
  const endedAt = new Date().toISOString();

  let status: CallStatus = 'completed';
  let disposition: CallDisposition = 'other';
  let durationSec = 0;
  let detectedTier: CustomerTier | null = null;
  let transcript: CallTranscriptTurn[] = [];

  if (outcome === 'interested_a') {
    status = 'completed';
    disposition = 'interested_a';
    durationSec = 78 + (idx % 40);
    detectedTier = 'A';
    transcript = [
      { speaker, text: opening, time_sec: 1 },
      { speaker: 'customer', text: '是的，我们现在大概 260 多户客户，会计月底加班特别严重，理票录凭证太耗时间了。', time_sec: 14 },
      { speaker, text: `理解理解，我们${productName}支持自动识别票据生成凭证、批量报税和微信群机器人开票，可以帮您把人均带账户数翻一倍。`, time_sec: 32 },
      { speaker: 'customer', text: '听着挺实用，怎么收费的？你加我微信发份资料和报价，顺便约个产品演示吧。', time_sec: 54 },
      { speaker, text: '好的没问题！稍后我用工作微信加您并发送完整方案和试算表，感谢接听。', time_sec: 70 },
    ];
  } else if (outcome === 'interested_b') {
    status = 'completed';
    disposition = 'interested_b';
    durationSec = 38 + (idx % 20);
    detectedTier = 'B';
    transcript = [
      { speaker, text: opening, time_sec: 1 },
      { speaker: 'customer', text: '我们已经在用传统代账软件了，目前大概 120 户，暂时还可以应付。', time_sec: 12 },
      { speaker, text: `没关系，${productName}支持先拿几户最麻烦的做对比试用，能明显省人工再考虑切换。`, time_sec: 22 },
      { speaker: 'customer', text: '行，我这会儿正忙着报税，你先发短信或资料让我回头了解一下吧。', time_sec: 34 },
    ];
  } else if (outcome === 'low_c') {
    status = 'completed';
    disposition = 'low_c';
    durationSec = 19 + (idx % 8);
    detectedTier = 'C';
    transcript = [
      { speaker, text: opening, time_sec: 1 },
      { speaker: 'customer', text: '我们规模比较小，只有十几户，年底可能不打算换新软件。', time_sec: 10 },
      { speaker, text: '明白的，有需要随时联系我们，祝您生意兴隆。', time_sec: 17 },
    ];
  } else if (outcome === 'rejected_dnc') {
    status = 'completed';
    disposition = 'rejected_dnc';
    durationSec = 11;
    detectedTier = 'D';
    transcript = [
      { speaker, text: opening, time_sec: 1 },
      { speaker: 'customer', text: '不需要不需要，别再给我打电话了，谢谢。', time_sec: 7 },
    ];
  } else if (outcome === 'invalid_number') {
    status = 'failed';
    disposition = 'invalid_number';
    durationSec = 0;
    detectedTier = null;
    transcript = [];
  } else {
    status = 'no_answer';
    disposition = 'no_answer';
    durationSec = 0;
    detectedTier = null;
    transcript = [];
  }

  return {
    external_call_id: callId,
    provider_type: 'mock_simulator',
    campaign_external_id: opts.campaignExternalId ?? null,
    campaign_id: opts.campaignId ?? null,
    campaign_target_id: opts.campaignTargetId ?? null,
    customer_id: opts.customerId ?? null,
    phone: opts.phone,
    direction: 'outbound',
    call_mode: opts.callMode,
    status,
    disposition,
    duration_sec: durationSec,
    recording_url: null,
    transcript,
    detected_tier: detectedTier,
    ended_at: endedAt,
    raw_payload: { simulated: true, preset: outcome },
  };
}

export const mockSimulatorAdapter: OutboundProviderAdapter = {
  providerType: 'mock_simulator',
  displayName: '内置仿真测试通道（演示体验）',
  isPlaceholder: false,

  async testConnection() {
    return {
      ok: true,
      latency_ms: 12,
      message: '内置仿真测试通道就绪！可在不接入外部线路的情况下体验一键外呼、AI 批量扫公海与自动回调闭环。',
    };
  },

  async dialSingleCall(_cfg, req) {
    return {
      external_call_id: `mock_call_${crypto.randomUUID()}`,
      status: 'ringing',
      caller_number: req.caller_number || '0595-88880000（模拟号）',
      note: '已进入仿真通话模式，请在底部悬浮条点击「模拟接通并完成」触发完整复盘闭环',
    };
  },

  async hangupCall() {
    return { ok: true, message: '仿真通话已挂断' };
  },

  async dispatchCampaignBatch(_cfg, campaign, _script, targets: OutboundDispatchTarget[]) {
    return {
      external_task_id: `mock_task_${campaign.id.slice(0, 8)}_${Date.now().toString().slice(-4)}`,
      accepted_count: targets.length,
      note: `仿真任务已接收 ${targets.length} 条目标，请在任务抽屉点击「模拟外呼一批」查看实时扫公海效果`,
    };
  },

  async controlCampaign(_cfg, _externalTaskId, action) {
    return { ok: true, message: `仿真任务已执行动作：${action}` };
  },

  async parseWebhookEvent(_cfg, _headers, rawBody) {
    const data = JSON.parse(rawBody) as Partial<StandardCallCallbackEvent>;
    return {
      external_call_id: String(data.external_call_id || `mock_wh_${crypto.randomUUID()}`),
      provider_type: 'mock_simulator',
      campaign_id: data.campaign_id ?? null,
      campaign_external_id: data.campaign_external_id ?? null,
      campaign_target_id: data.campaign_target_id ?? null,
      customer_id: data.customer_id ?? null,
      phone: String(data.phone || ''),
      direction: data.direction === 'inbound' ? 'inbound' : 'outbound',
      call_mode: data.call_mode === 'manual' ? 'manual' : 'ai_bot',
      status: data.status ?? 'completed',
      disposition: data.disposition ?? 'other',
      duration_sec: Math.max(0, Number(data.duration_sec) || 0),
      recording_url: data.recording_url ?? null,
      transcript: Array.isArray(data.transcript) ? data.transcript : [],
      detected_tier: data.detected_tier ?? null,
      ended_at: data.ended_at || new Date().toISOString(),
      raw_payload: (data.raw_payload ?? data) as Record<string, unknown>,
    };
  },
};
