import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { createCustomer } from '@/lib/crm-service';
import { handleApiError } from '@/lib/http';

const Schema = z.object({
  pool_id: z.string().uuid('请选择目标客户池'),
  mode: z.enum(['pool', 'self_claim']).default('pool'),
  company_name: z.string().trim().min(2, '请输入企业名称').max(120),
  credit_code: z.string().trim().max(32).nullable().optional(),
  entity_type: z.string().trim().max(40).nullable().optional(),
  taxpayer_type: z.string().trim().max(40).nullable().optional(),
  intended_products: z.array(z.string()).optional(),
  tier: z.enum(['A', 'B', 'C', 'D']).nullable().optional(),
  ai_tags: z.array(z.string()).optional(),
  custom_tags: z.array(z.string()).optional(),
  ai_reason: z.string().max(500).nullable().optional(),
  province: z.string().max(40).nullable().optional(),
  city: z.string().max(40).nullable().optional(),
  district: z.string().max(40).nullable().optional(),
  lead_source: z.string().max(60).nullable().optional(),
  contact_name: z.string().max(40).nullable().optional(),
  contact_role: z.string().max(40).nullable().optional(),
  contact_phone: z.string().max(30).nullable().optional(),
  contact_wechat: z.string().max(60).nullable().optional(),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = Schema.parse(await req.json());
    const customer = await createCustomer(user, body);
    return NextResponse.json({ customer }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
