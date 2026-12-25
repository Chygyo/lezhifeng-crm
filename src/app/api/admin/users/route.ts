import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { createTeamUser, resetTeamUserPassword } from '@/lib/auth-security';
import { listTeamUsersWithStats, updateTeamUser } from '@/lib/commercial-service';
import { handleApiError } from '@/lib/http';

const CreateSchema = z.object({
  full_name: z.string().min(1, '请输入员工姓名').max(40),
  phone: z.string().min(1, '请输入登录手机号').max(20),
  role: z.enum(['boss', 'admin', 'sales_manager', 'sales', 'cs', 'finance']),
  department: z.string().max(40).nullable().optional(),
  team_id: z.string().uuid().nullable().optional(),
  password: z.string().min(6, '初始密码至少 6 位').max(64),
});

const PatchSchema = z.object({
  user_id: z.string().uuid(),
  phone: z.string().max(20).optional(),
  role: z.enum(['boss', 'admin', 'sales_manager', 'sales', 'cs', 'finance']).optional(),
  is_active: z.boolean().optional(),
  department: z.string().max(40).nullable().optional(),
  team_id: z.string().uuid().nullable().optional(),
  reset_password: z.string().min(6, '重置密码至少 6 位').max(64).optional(),
});

export async function GET() {
  try {
    const user = await requireUser();
    const users = await listTeamUsersWithStats(user);
    return NextResponse.json({ users });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = CreateSchema.parse(await req.json());
    const created = await createTeamUser(user, body);
    return NextResponse.json({ user: created }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const user = await requireUser();
    const body = PatchSchema.parse(await req.json());

    let updated = null;
    if (
      body.phone !== undefined ||
      body.role !== undefined ||
      body.is_active !== undefined ||
      body.department !== undefined ||
      body.team_id !== undefined
    ) {
      updated = await updateTeamUser(user, body.user_id, {
        phone: body.phone,
        role: body.role,
        is_active: body.is_active,
        department: body.department,
        team_id: body.team_id,
      });
    }
    if (body.reset_password) {
      updated = await resetTeamUserPassword(user, body.user_id, body.reset_password);
    }
    return NextResponse.json({ user: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
