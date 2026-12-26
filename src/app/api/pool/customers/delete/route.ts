import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { deletePoolCustomers } from '@/lib/crm-service';
import { handleApiError } from '@/lib/http';

const Schema = z.object({
  customer_ids: z.array(z.string().uuid()).min(1, '请至少选择 1 家客户').max(200, '单次最多删除 200 家客户'),
  reason: z.string().trim().max(200).optional(),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = Schema.parse(await req.json());
    const result = await deletePoolCustomers(user, body.customer_ids, body.reason);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
