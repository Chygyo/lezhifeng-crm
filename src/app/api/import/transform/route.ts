import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { handleApiError } from '@/lib/http';
import { transformAndCompareSession } from '@/lib/smart-import';

const TargetFieldEnum = z.enum([
  'company_name',
  'credit_code',
  'entity_type',
  'taxpayer_type',
  'intended_products',
  'tier',
  'province',
  'city',
  'district',
  'address_composite',
  'contact_name',
  'contact_role',
  'contact_phone',
  'contact_wechat',
  'contact_composite',
  'lead_source',
  'notes',
  'extra_field',
  'ignore',
]);

const Schema = z.object({
  session_id: z.string().uuid(),
  mappings: z
    .array(
      z.object({
        source_header: z.string().min(1),
        target_field: TargetFieldEnum,
        extra_label: z.string().max(60).optional(),
      }),
    )
    .min(1)
    .max(120),
  lead_source_default: z.string().max(80).optional(),
  use_ai_classify: z.boolean().optional(),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = Schema.parse(await req.json());
    const result = await transformAndCompareSession(user, body);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
