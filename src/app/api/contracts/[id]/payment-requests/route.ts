import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { requestContractPaymentConfirmation } from '@/lib/commercial-service';
import { handleApiError } from '@/lib/http';

const Schema = z.object({
  amount: z.number().positive('回款金额必须大于 0'),
  payment_method: z.enum(['bank_transfer', 'wechat_pay', 'alipay', 'other']).default('bank_transfer'),
  paid_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '请选择有效的回款日期（YYYY-MM-DD）'),
  assignee_id: z.string().uuid().nullable().optional(),
  remark: z.string().max(300).nullable().optional(),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const body = Schema.parse(await req.json());
    const res = await requestContractPaymentConfirmation(user, id, body);
    return NextResponse.json(res, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
