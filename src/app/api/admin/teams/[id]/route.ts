import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { deleteSalesTeam, updateSalesTeam } from '@/lib/sales-team-service';
import { handleApiError } from '@/lib/http';

const PatchTeamSchema = z.object({
  name: z.string().trim().min(2).max(40).optional(),
  description: z.string().max(200).nullable().optional(),
  manager_id: z.string().uuid().nullable().optional(),
  manager_personal_hold_limit: z.number().int().min(0).max(5000).optional(),
  monthly_target: z.number().min(0).max(100_000_000).optional(),
  is_active: z.boolean().optional(),
  member_ids: z.array(z.string().uuid()).max(100).optional(),
});

export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const body = PatchTeamSchema.parse(await req.json());
    const team = await updateSalesTeam(user, id, body);
    return NextResponse.json({ team });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    await deleteSalesTeam(user, id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
