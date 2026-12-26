import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { addFollowup } from '@/lib/crm-service';
import { handleApiError } from '@/lib/http';

const Schema = z.object({
  follow_type: z.enum(['phone', 'wechat', 'visit', 'demo', 'email', 'note']).default('phone'),
  content: z.string().trim().min(2, '跟进内容至少 2 个字').max(2000),
  next_follow_at: z.string().nullable().optional(),
  is_public_summary: z.boolean().optional(),
  tier: z.enum(['A', 'B', 'C', 'D']).nullable().optional(),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const body = Schema.parse(await req.json());
    const res = await addFollowup(user, id, body);
    return NextResponse.json(res, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
