import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { deleteSubscription, mutateSubscription } from '@/lib/commercial-service';
import { handleApiError } from '@/lib/http';

const Schema = z.object({
  action: z.enum(['renew', 'freeze', 'activate', 'upgrade_quota']),
  add_days: z.number().int().min(1).max(3650).optional(),
  add_quota: z.number().int().min(1).max(1000000).optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const body = Schema.parse(await req.json());
    const subscription = await mutateSubscription(user, id, body);
    return NextResponse.json({ subscription });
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
    const res = await deleteSubscription(user, id);
    return NextResponse.json(res);
  } catch (err) {
    return handleApiError(err);
  }
}
