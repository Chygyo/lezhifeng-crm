import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { toggleProtectCustomer } from '@/lib/crm-service';
import { handleApiError } from '@/lib/http';

const Schema = z.object({
  customer_id: z.string().uuid(),
  protect: z.boolean(),
  reason: z.string().trim().max(200).optional(),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = Schema.parse(await req.json());
    const customer = await toggleProtectCustomer(user, body.customer_id, body.protect, body.reason);
    return NextResponse.json({ customer });
  } catch (err) {
    return handleApiError(err);
  }
}
