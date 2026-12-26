import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { confirmPaymentTask } from '@/lib/commercial-service';
import { handleApiError } from '@/lib/http';

const Schema = z.object({
  amount: z.number().positive('回款金额必须大于 0').optional(),
  payment_method: z.enum(['bank_transfer', 'wechat_pay', 'alipay', 'other']).optional(),
  paid_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '请选择有效的回款日期（YYYY-MM-DD）').optional(),
  remark: z.string().max(300).nullable().optional(),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const raw = await req.json().catch(() => ({}));
    const body = Schema.parse(raw);
    const res = await confirmPaymentTask(user, id, body);
    return NextResponse.json(res);
  } catch (err) {
    return handleApiError(err);
  }
}
