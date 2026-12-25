import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { deleteOpportunity, updateOpportunity } from '@/lib/commercial-service';
import { handleApiError } from '@/lib/http';

const PatchSchema = z.object({
  stage: z.enum(['qualification', 'demo', 'trial', 'negotiation', 'won', 'lost']).optional(),
  amount: z.number().min(0).optional(),
  title: z.string().trim().min(2).max(120).optional(),
  expected_close_date: z.string().nullable().optional(),
  lost_reason: z.string().max(200).nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const body = PatchSchema.parse(await req.json());
    const opp = await updateOpportunity(user, id, body);
    return NextResponse.json({ opportunity: opp });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    await deleteOpportunity(user, id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
