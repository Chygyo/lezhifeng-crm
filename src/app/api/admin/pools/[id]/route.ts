import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { updatePool } from '@/lib/crm-service';
import { handleApiError } from '@/lib/http';

const Schema = z.object({
  name: z.string().trim().min(2).max(40).optional(),
  description: z.string().max(200).nullable().optional(),
  team_id: z.string().uuid().nullable().optional(),
  is_active: z.boolean().optional(),
  max_hold_count: z.number().int().min(0).max(5000).optional(),
  manager_max_hold_count: z.number().int().min(0).max(5000).optional(),
  daily_claim_limit: z.number().int().min(0).max(1000).optional(),
  first_follow_days: z.number().int().min(0).max(365).optional(),
  inactive_reclaim_days: z.number().int().min(0).max(365).optional(),
  warn_before_days: z.number().int().min(0).max(60).optional(),
  cooldown_days: z.number().int().min(0).max(180).optional(),
  mask_phone_in_pool: z.boolean().optional(),
  allowed_roles: z.array(z.enum(['boss', 'admin', 'sales_manager', 'sales', 'cs', 'finance'])).min(1).optional(),
});

export async function PUT(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const body = Schema.parse(await req.json());
    const pool = await updatePool(user, id, body);
    return NextResponse.json({ pool });
  } catch (err) {
    return handleApiError(err);
  }
}
