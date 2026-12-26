import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { getCustomer360, updateCustomerProfile } from '@/lib/commercial-service';
import { handleApiError } from '@/lib/http';

const PatchSchema = z.object({
  company_name: z.string().trim().min(2).max(120).optional(),
  credit_code: z.string().max(32).nullable().optional(),
  entity_type: z.string().max(40).nullable().optional(),
  taxpayer_type: z.string().max(40).nullable().optional(),
  intended_products: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  tier: z.enum(['A', 'B', 'C', 'D']).nullable().optional(),
  stage: z.enum(['lead', 'demo', 'trial', 'negotiation', 'won', 'lost']).optional(),
  province: z.string().max(40).nullable().optional(),
  city: z.string().max(40).nullable().optional(),
  district: z.string().max(40).nullable().optional(),
  lead_source: z.string().max(60).nullable().optional(),
  custom_tags: z.array(z.string()).optional(),
  ai_reason: z.string().max(500).nullable().optional(),
});

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const data = await getCustomer360(user, id);
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const body = PatchSchema.parse(await req.json());
    const customer = await updateCustomerProfile(user, id, body);
    return NextResponse.json({ customer });
  } catch (err) {
    return handleApiError(err);
  }
}
