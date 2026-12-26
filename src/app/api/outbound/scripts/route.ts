import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { createOutboundScript, listOutboundScripts } from '@/lib/outbound-service';
import { handleApiError } from '@/lib/http';

const CreateSchema = z.object({
  name: z.string().trim().min(2, '请填写话术名称').max(80),
  category: z.string().max(40).optional(),
  target_product: z.string().max(40).nullable().optional(),
  opening_text: z.string().trim().min(4, '请填写开场白').max(1000),
  nodes: z.array(z.object({
    key: z.string().min(1),
    title: z.string().min(1),
    prompt: z.string().min(1),
    keywords_positive: z.array(z.string()).optional(),
    keywords_negative: z.array(z.string()).optional(),
  })).optional(),
  tier_rules: z.object({
    a_min_duration: z.number().optional(),
    b_min_duration: z.number().optional(),
    a_keywords: z.array(z.string()).optional(),
    b_keywords: z.array(z.string()).optional(),
  }).optional(),
  external_script_id: z.string().max(120).nullable().optional(),
});

export async function GET() {
  try {
    const user = await requireUser();
    return NextResponse.json({ items: await listOutboundScripts(user) });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = CreateSchema.parse(await req.json());
    return NextResponse.json({ script: await createOutboundScript(user, body) }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
