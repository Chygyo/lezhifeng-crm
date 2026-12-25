import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { createSalesTeam, listSalesTeams } from '@/lib/sales-team-service';
import { handleApiError } from '@/lib/http';

const CreateTeamSchema = z.object({
  name: z.string().trim().min(2, '请输入团队名称').max(40),
  description: z.string().max(200).nullable().optional(),
  manager_id: z.string().uuid().nullable().optional(),
  manager_personal_hold_limit: z.number().int().min(0).max(5000).optional(),
  monthly_target: z.number().min(0).max(100_000_000).optional(),
  member_ids: z.array(z.string().uuid()).max(100).optional(),
});

export async function GET() {
  try {
    const user = await requireUser();
    const teams = await listSalesTeams(user);
    return NextResponse.json({ teams });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = CreateTeamSchema.parse(await req.json());
    const team = await createSalesTeam(user, body);
    return NextResponse.json({ team }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
