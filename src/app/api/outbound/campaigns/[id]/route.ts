import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { controlOutboundCampaign, getOutboundCampaignDetail } from '@/lib/outbound-service';
import { handleApiError } from '@/lib/http';

const PatchSchema = z.object({
  action: z.enum(['start', 'pause', 'stop', 'simulate_batch']),
  batch_size: z.number().int().min(1).max(20).optional(),
});

export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    return NextResponse.json(await getOutboundCampaignDetail(user, id));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const body = PatchSchema.parse(await req.json());
    return NextResponse.json(await controlOutboundCampaign(user, id, body.action, body.batch_size));
  } catch (err) {
    return handleApiError(err);
  }
}
