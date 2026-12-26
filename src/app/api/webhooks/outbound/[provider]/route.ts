import { NextResponse } from 'next/server';
import { HttpError } from '@/lib/auth';
import { handleApiError } from '@/lib/http';
import { getOutboundAdapter } from '@/lib/outbound-provider';
import { getStoredOutboundConfig, processStandardCallCallback } from '@/lib/outbound-service';
import type { OutboundProviderType } from '@/lib/types';

export const runtime = 'nodejs';

const VALID_PROVIDERS = new Set<OutboundProviderType>([
  'mock_simulator',
  'dianxianyun',
  'aliyun_vms',
  'custom_http',
]);

/**
 * 统一外部外呼回调入口（由各适配器完成验签并转化为标准事件，再幂等落库）
 */
export async function POST(
  req: Request,
  context: { params: Promise<{ provider: string }> },
) {
  try {
    const { provider } = await context.params;
    if (!VALID_PROVIDERS.has(provider as OutboundProviderType)) {
      throw new HttpError(400, 'INVALID_PROVIDER', `未知的外呼回调通道: ${provider}`);
    }
    const rawBody = await req.text();
    const cfg = await getStoredOutboundConfig();
    const adapter = getOutboundAdapter(provider as OutboundProviderType);
    const event = await adapter.parseWebhookEvent(cfg, req.headers, rawBody);
    const saved = await processStandardCallCallback(event);
    return NextResponse.json({ ok: true, call_id: saved.id });
  } catch (err) {
    return handleApiError(err);
  }
}
