import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { getPublicOutboundConfigView, saveOutboundConfig } from '@/lib/outbound-service';
import { handleApiError } from '@/lib/http';

const TimeWindowSchema = z.object({
  start: z.string().regex(/^\d{2}:\d{2}$/),
  end: z.string().regex(/^\d{2}:\d{2}$/),
});

const PutSchema = z.object({
  provider_type: z.enum(['unconfigured', 'mock_simulator', 'dianxianyun', 'aliyun_vms', 'custom_http']),
  enabled: z.boolean(),
  api_base_url: z.string().max(300).nullable().optional(),
  app_id: z.string().max(120).nullable().optional(),
  api_key: z.string().max(300).nullable().optional(),
  api_secret: z.string().max(300).nullable().optional(),
  webhook_secret: z.string().max(300).nullable().optional(),
  clear_secrets: z.boolean().optional(),
  default_caller_number: z.string().max(40).nullable().optional(),
  allowed_time_windows: z.array(TimeWindowSchema).optional(),
  cooldown_days: z.number().int().min(0).max(90).optional(),
  max_concurrency: z.number().int().min(1).max(200).optional(),
});

export async function GET() {
  try {
    const user = await requireUser();
    return NextResponse.json({ config: await getPublicOutboundConfigView(user) });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: Request) {
  try {
    const user = await requireUser();
    const body = PutSchema.parse(await req.json());
    const config = await saveOutboundConfig(user, body);
    return NextResponse.json({ config });
  } catch (err) {
    return handleApiError(err);
  }
}
