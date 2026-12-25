import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { releaseCustomers } from '@/lib/crm-service';
import { handleApiError } from '@/lib/http';

const Schema = z.object({
  customer_ids: z.array(z.string().uuid()).min(1, '请至少选择一家客户').max(100),
  reason: z.string().trim().min(2, '请填写至少 2 个字的释放原因').max(200),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = Schema.parse(await req.json());
    const result = await releaseCustomers(user, body.customer_ids, body.reason);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
