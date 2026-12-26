import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { previewCampaignTargets } from '@/lib/outbound-service';
import { handleApiError } from '@/lib/http';

const PreviewSchema = z.object({
  pool_id: z.string().uuid().nullable().optional(),
  customer_ids: z.array(z.string().uuid()).optional(),
  tier: z.string().max(4).optional(),
  province: z.string().max(40).optional(),
  city: z.string().max(40).optional(),
  intended_product: z.string().max(60).optional(),
  keyword: z.string().max(100).optional(),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = PreviewSchema.parse(await req.json());
    return NextResponse.json(await previewCampaignTargets(user, body));
  } catch (err) {
    return handleApiError(err);
  }
}
