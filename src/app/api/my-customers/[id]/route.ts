import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { updateMyCustomer } from '@/lib/crm-service';
import { handleApiError } from '@/lib/http';

const Schema = z.object({
  stage: z.enum(['lead', 'demo', 'trial', 'negotiation', 'won', 'lost']).optional(),
  tier: z.enum(['A', 'B', 'C', 'D']).nullable().optional(),
  intended_products: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  custom_tags: z.array(z.string()).max(20).optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const body = Schema.parse(await req.json());
    const customer = await updateMyCustomer(user, id, body);
    return NextResponse.json({ customer });
  } catch (err) {
    return handleApiError(err);
  }
}
