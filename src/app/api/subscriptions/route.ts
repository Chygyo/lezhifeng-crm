import { NextResponse } from 'next/server';
import { z } from 'zod';
import { HttpError, requireUser } from '@/lib/auth';
import { createSubscription, listSubscriptionsAndProducts } from '@/lib/commercial-service';
import { handleApiError } from '@/lib/http';
import { isTopAdmin } from '@/lib/roles';

const CreateSchema = z.object({
  customer_id: z.string().uuid('请选择开通客户'),
  sku_code: z.string().min(1, '请选择产品 SKU'),
  status: z.enum(['trial', 'active', 'grace', 'expired', 'frozen']).optional(),
  quota_total: z.number().int().min(1).default(100),
  quota_unit: z.string().max(20).optional(),
  duration_days: z.number().int().min(1).max(3650).default(365),
});

export async function GET() {
  try {
    const user = await requireUser();
    if (!isTopAdmin(user.role)) {
      throw new HttpError(403, 'FORBIDDEN', '仅管理员可进入订阅权益与群资源池管理');
    }
    const data = await listSubscriptionsAndProducts(user);
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = CreateSchema.parse(await req.json());
    const subscription = await createSubscription(user, body);
    return NextResponse.json({ subscription }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
