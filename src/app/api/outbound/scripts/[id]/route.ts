import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { deleteOutboundScript, updateOutboundScript } from '@/lib/outbound-service';
import { handleApiError } from '@/lib/http';

const PatchSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  category: z.string().max(40).optional(),
  target_product: z.string().max(40).nullable().optional(),
  opening_text: z.string().trim().min(4).max(1000).optional(),
  external_script_id: z.string().max(120).nullable().optional(),
  is_active: z.boolean().optional(),
});

export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const body = PatchSchema.parse(await req.json());
    return NextResponse.json({ script: await updateOutboundScript(user, id, body) });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    return NextResponse.json(await deleteOutboundScript(user, id));
  } catch (err) {
    return handleApiError(err);
  }
}
