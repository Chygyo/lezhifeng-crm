import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { deleteContract, updateContractDraft } from '@/lib/commercial-service';
import { handleApiError } from '@/lib/http';

const UpdateDraftSchema = z.object({
  customer_id: z.string().uuid('请选择签约客户').optional(),
  opportunity_id: z.string().uuid().nullable().optional(),
  title: z.string().trim().min(2, '请输入合同标题').max(120).optional(),
  items: z
    .array(
      z.object({
        sku_code: z.string().min(1),
        qty: z.number().int().min(1).max(100000),
        years: z.number().min(0.5).max(20).nullable().optional(),
        billing_months: z.number().int().min(1).max(120).nullable().optional(),
        is_addon: z.boolean().optional(),
        addon_target_subscription_id: z.string().uuid().nullable().optional(),
        unit_price: z.number().min(0).optional(),
        category: z.string().max(60).optional(),
        config_label: z.string().max(80).optional(),
        unit: z.string().max(16).optional(),
        billing_mode: z.enum(['yearly', 'one_time']).optional(),
      }),
    )
    .min(1)
    .optional(),
  total_amount: z.number().min(0).max(100_000_000_000).optional(),
  status: z.enum(['draft', 'active']).optional(),
  signed_date: z.string().nullable().optional(),
  start_date: z.string().nullable().optional(),
  end_date: z.string().nullable().optional(),
  special_terms: z.string().max(2000).nullable().optional(),
});

export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const body = UpdateDraftSchema.parse(await req.json());
    const contract = await updateContractDraft(user, id, body);
    return NextResponse.json({ contract });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const result = await deleteContract(user, id);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
