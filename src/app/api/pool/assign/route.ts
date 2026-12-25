import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { adminDispatchCustomers } from '@/lib/crm-service';
import { handleApiError } from '@/lib/http';

const Schema = z.object({
  customer_ids: z.array(z.string().uuid()).min(1).max(200),
  target_owner_id: z.string().uuid('请选择目标负责人'),
  reason: z.string().trim().max(200).optional(),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = Schema.parse(await req.json());
    const result = await adminDispatchCustomers(
      user,
      body.customer_ids,
      body.target_owner_id,
      body.reason,
    );
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
