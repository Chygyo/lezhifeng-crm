import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { handleApiError } from '@/lib/http';
import { commitSmartImportRows } from '@/lib/smart-import';

const RowSchema = z.object({
  row_index: z.number(),
  company_name: z.string().min(1),
  credit_code: z.string().nullable(),
  entity_type: z.string().nullable(),
  taxpayer_type: z.string().nullable(),
  intended_products: z.array(z.string()),
  tier: z.enum(['A', 'B', 'C', 'D']).nullable(),
  ai_tags: z.array(z.string()),
  ai_reason: z.string().nullable(),
  province: z.string().nullable(),
  city: z.string().nullable(),
  district: z.string().nullable(),
  contact_name: z.string().nullable(),
  contact_role: z.string().nullable(),
  contact_phone: z.string().nullable(),
  additional_phones: z.array(z.string()).optional(),
  lead_source: z.string().nullable(),
  notes: z.string().nullable().optional(),
  extra_fields: z.record(z.string(), z.string()).optional(),
  conflict_status: z.enum(['none', 'exact_in_pool', 'exact_claimed', 'exact_protected', 'similar']),
  conflict_customer_id: z.string().nullable().optional(),
  conflict_owner_name: z.string().nullable().optional(),
  conflict_message: z.string().nullable().optional(),
  ai_source: z.enum(['gemini', 'openai_compatible', 'custom_http', 'rule_fallback']),
  decision: z.enum(['create', 'fill_empty', 'overwrite_pool', 'skip', 'force_create']).optional(),
});

const Schema = z.object({
  batch_id: z.string().uuid(),
  pool_id: z.string().uuid(),
  file_name: z.string().max(200).optional(),
  ai_mode: z.string().max(40).optional(),
  conflict_strategy: z.enum(['skip', 'fill_empty']).default('skip'),
  rows: z.array(RowSchema).min(1).max(5000),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = Schema.parse(await req.json());
    const result = await commitSmartImportRows(user, body);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
