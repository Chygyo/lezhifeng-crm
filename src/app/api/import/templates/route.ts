import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { handleApiError } from '@/lib/http';
import { listMappingTemplates, saveMappingTemplate } from '@/lib/smart-import';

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

const SaveSchema = z.object({
  name: z.string().min(1).max(60),
  headers: z.array(z.string()).min(1).max(120),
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
});

export async function GET() {
  try {
    const user = await requireUser();
    const templates = await listMappingTemplates(user);
    return NextResponse.json({ templates });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = SaveSchema.parse(await req.json());
    const template = await saveMappingTemplate(user, body);
    return NextResponse.json({ template }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
