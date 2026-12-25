import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { claimCustomers } from '@/lib/crm-service';
import { handleApiError } from '@/lib/http';

const Schema = z.object({
  customer_ids: z.array(z.string().uuid()).min(1, '请至少选择一家客户').max(100),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = Schema.parse(await req.json());
    const result = await claimCustomers(user, body.customer_ids);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
