import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { createOpportunity, listOpportunities } from '@/lib/commercial-service';
import { handleApiError } from '@/lib/http';

const CreateSchema = z.object({
  customer_id: z.string().uuid('请选择关联客户'),
  title: z.string().trim().min(2, '请输入商机名称').max(120),
  product_codes: z.array(z.string()).default([]),
  amount: z.number().min(0, '金额不能为负数'),
  stage: z.enum(['qualification', 'demo', 'trial', 'negotiation', 'won', 'lost']).optional(),
  expected_close_date: z.string().nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
});

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const { searchParams } = new URL(req.url);
    const data = await listOpportunities(user, {
      stage: searchParams.get('stage') || 'all',
      owner_id: searchParams.get('owner_id') || undefined,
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
    const opp = await createOpportunity(user, body);
    return NextResponse.json({ opportunity: opp }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
