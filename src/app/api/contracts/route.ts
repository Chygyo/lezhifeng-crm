import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { createContract, listContracts } from '@/lib/commercial-service';
import { handleApiError } from '@/lib/http';

const CreateSchema = z.object({
  customer_id: z.string().uuid('请选择签约客户'),
  opportunity_id: z.string().uuid().nullable().optional(),
  title: z.string().trim().min(2, '请输入合同标题').max(120),
  items: z.array(z.object({
    sku_code: z.string().min(1),
    qty: z.number().int().min(1).max(1000),
    unit_price: z.number().min(0).optional(),
  })).min(1, '至少选择一项产品'),
  status: z.enum(['draft', 'active', 'completed', 'terminated']).optional(),
  signed_date: z.string().nullable().optional(),
  start_date: z.string().nullable().optional(),
  end_date: z.string().nullable().optional(),
});

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const { searchParams } = new URL(req.url);
    const data = await listContracts(user, {
      status: searchParams.get('status') || 'all',
      keyword: searchParams.get('keyword') || undefined,
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = CreateSchema.parse(await req.json());
    const contract = await createContract(user, body);
    return NextResponse.json({ contract }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
