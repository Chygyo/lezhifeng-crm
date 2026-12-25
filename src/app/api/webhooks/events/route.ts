import { NextResponse } from 'next/server';
import { z } from 'zod';
import { HttpError } from '@/lib/auth';
import { handleReverseWebhookEvent } from '@/lib/commercial-service';
import { verifyHmacSignature } from '@/lib/hmac';
import { handleApiError } from '@/lib/http';

const EventSchema = z.object({
  event_type: z.enum(['wechat_group.bot_joined', 'subscription.quota_exhausted', 'customer.trial_requested']),
  group_id: z.string().max(80).optional(),
  group_name: z.string().max(120).optional(),
  tenant_id: z.string().uuid().optional(),
  product_code: z.string().max(40).optional(),
  remark: z.string().max(300).optional(),
});

/**
 * 标准反向事件 Webhook（强制 HMAC-SHA256 + 时间戳防重放 + Idempotency-Key 幂等键）
 */
export async function POST(req: Request) {
  try {
    const rawBody = await req.text();
    verifyHmacSignature(req, rawBody);

    const idempotencyKey = req.headers.get('idempotency-key')?.trim();
    if (!idempotencyKey || idempotencyKey.length < 4) {
      throw new HttpError(400, 'MISSING_IDEMPOTENCY_KEY', '请提供至少 4 位的 Idempotency-Key 请求头');
    }

    const parsed = EventSchema.parse(JSON.parse(rawBody));
    const result = await handleReverseWebhookEvent(idempotencyKey, parsed);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
