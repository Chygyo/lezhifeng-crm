import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { handleSingleCallAction } from '@/lib/outbound-service';
import { handleApiError } from '@/lib/http';

const ActionSchema = z.object({
  action: z.enum(['hangup', 'simulate_finish', 'apply_summary']),
  preset: z.enum(['interested_a', 'interested_b', 'low_c', 'rejected_dnc', 'invalid_number', 'no_answer']).optional(),
  create_task: z.boolean().optional(),
});

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const body = ActionSchema.parse(await req.json());
    return NextResponse.json(await handleSingleCallAction(user, id, body.action, {
      preset: body.preset,
      create_task: body.create_task,
    }));
  } catch (err) {
    return handleApiError(err);
  }
}
