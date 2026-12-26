import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { createPool, listDispatchableCustomers, listPools } from '@/lib/crm-service';
import { listAllUsers } from '@/lib/auth';
import { ensureAllActiveTeamPools, listSalesTeams } from '@/lib/sales-team-service';
import { canUploadToPool } from '@/lib/team-scope';
import { handleApiError } from '@/lib/http';

const CreateSchema = z.object({
  code: z.string().trim().regex(/^[a-z0-9_]+$/, '编码仅允许小写字母、数字和下划线').min(2).max(40),
  name: z.string().trim().min(2).max(40),
  description: z.string().max(200).nullable().optional(),
  team_id: z.string().uuid().nullable().optional(),
  is_active: z.boolean().optional(),
  max_hold_count: z.number().int().min(0).max(5000),
  manager_max_hold_count: z.number().int().min(0).max(5000).optional(),
  daily_claim_limit: z.number().int().min(0).max(1000),
  first_follow_days: z.number().int().min(0).max(365),
  inactive_reclaim_days: z.number().int().min(0).max(365),
  warn_before_days: z.number().int().min(0).max(60),
  cooldown_days: z.number().int().min(0).max(180),
  mask_phone_in_pool: z.boolean(),
  allowed_roles: z.array(z.enum(['boss', 'admin', 'sales_manager', 'sales', 'cs', 'finance'])).min(1),
});

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const { searchParams } = new URL(req.url);
    const includeDispatch = searchParams.get('include_dispatch') === 'true';
    await ensureAllActiveTeamPools().catch((e) => console.error('[ensureAllActiveTeamPools]', e));
    const pools = await listPools(user);
    const teams = await listSalesTeams(user).catch(() => []);
    const uploadable_pool_ids = pools
      .filter((p) => canUploadToPool(user, p, teams, pools))
      .map((p) => p.id);
    if (includeDispatch && ['boss', 'admin', 'sales_manager'].includes(user.role)) {
      const [allUsers, customers] = await Promise.all([
        listAllUsers(),
        listDispatchableCustomers(user, searchParams.get('owner_id') || undefined),
      ]);
      const allowedUsers =
        user.role === 'sales_manager'
          ? allUsers.filter((u) => u.id === user.id || teams.some((t) => t.members.some((m) => m.user_id === u.id)))
          : allUsers;
      return NextResponse.json({ pools, uploadable_pool_ids, users: allowedUsers, customers });
    }
    return NextResponse.json({ pools, uploadable_pool_ids });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = CreateSchema.parse(await req.json());
    const pool = await createPool(user, body);
    return NextResponse.json({ pool }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
