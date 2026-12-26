import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { commitUploadedContract } from '@/lib/contract-upload-service';
import { handleApiError } from '@/lib/http';

export const runtime = 'nodejs';

const ItemSchema = z.object({
  sku_code: z.string().min(1, '请选择对应的系统标准 SKU').max(80),
  qty: z.number().min(1).max(1_000_000),
  years: z.number().min(0.5).max(50).nullable().optional(),
  billing_months: z.number().int().min(1).max(120).nullable().optional(),
  is_addon: z.boolean().optional(),
  addon_target_subscription_id: z.string().uuid().nullable().optional(),
  unit_price: z.number().min(0).max(100_000_000),
  amount: z.number().min(0).max(100_000_000_000).optional(),
  category: z.string().max(60).optional(),
  config_label: z.string().max(80).optional(),
  unit: z.string().max(16).optional(),
  billing_mode: z.enum(['yearly', 'one_time']).optional(),
});

const CommitSchema = z.object({
  session_id: z.string().uuid('无效的上传会话 ID'),
  mode: z.enum(['create', 'activate_draft', 'attach_only']),
  target_contract_id: z.string().uuid().nullable().optional(),
  file_order: z.array(z.number().int().min(0).max(100)).optional(),
  customer_action: z.enum(['bind_existing', 'claim_pool', 'create_new']).optional(),
  customer_id: z.string().uuid().nullable().optional(),
  owner_id: z.string().uuid().nullable().optional(),
  reassign_customer_owner: z.boolean().optional(),
  fill_missing_contact: z.boolean().optional(),
  company_name: z.string().trim().max(120).optional(),
  contact_name: z.string().trim().max(60).nullable().optional(),
  contact_phone: z.string().trim().max(40).nullable().optional(),
  contract_no: z.string().trim().max(60).nullable().optional(),
  title: z.string().trim().max(120).optional(),
  signed_date: z.string().trim().max(32).nullable().optional(),
  start_date: z.string().trim().max(32).nullable().optional(),
  end_date: z.string().trim().max(32).nullable().optional(),
  items: z.array(ItemSchema).optional(),
  total_amount: z.number().min(0).max(100_000_000_000).optional(),
  special_terms: z.string().max(2000).nullable().optional(),
  optional_payment: z
    .object({
      enabled: z.boolean(),
      amount: z.number().min(0).max(100_000_000_000),
      payment_method: z.enum(['bank_transfer', 'wechat_pay', 'alipay', 'other']),
      paid_at: z.string().trim().max(32),
      assignee_id: z.string().uuid().nullable().optional(),
      remark: z.string().max(300).nullable().optional(),
    })
    .nullable()
    .optional(),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = CommitSchema.parse(await req.json());
    const result = await commitUploadedContract(user, body);
    return NextResponse.json(result, { status: body.mode === 'create' ? 201 : 200 });
  } catch (err) {
    return handleApiError(err);
  }
}
