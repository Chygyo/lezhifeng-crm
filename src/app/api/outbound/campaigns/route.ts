import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { createOutboundCampaign, listOutboundCampaigns } from '@/lib/outbound-service';
import { handleApiError } from '@/lib/http';

const CreateSchema = z.object({
  name: z.string().trim().min(2, '请填写任务名称').max(100),
  pool_id: z.string().uuid().nullable().optional(),
  customer_ids: z.array(z.string().uuid()).optional(),
  tier: z.string().max(4).optional(),
  province: z.string().max(40).optional(),
  city: z.string().max(40).optional(),
  intended_product: z.string().max(60).optional(),
  keyword: z.string().max(100).optional(),
  script_id: z.string().uuid().nullable().optional(),
  max_retry_count: z.number().int().min(0).max(5).optional(),
  retry_interval_minutes: z.number().int().min(10).max(1440).optional(),
  high_intent_action: z.enum(['pool_only', 'create_task', 'auto_assign']).optional(),
  high_intent_assignee_id: z.string().uuid().nullable().optional(),
  auto_archive_invalid: z.boolean().optional(),
  auto_start: z.boolean().optional(),
});

export async function GET() {
  try {
    const user = await requireUser();
    return NextResponse.json({ items: await listOutboundCampaigns(user) });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = CreateSchema.parse(await req.json());
    return NextResponse.json(await createOutboundCampaign(user, body), { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
