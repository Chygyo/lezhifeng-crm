import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { removeDncBlacklist } from '@/lib/outbound-service';
import { handleApiError } from '@/lib/http';

export async function DELETE(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    return NextResponse.json(await removeDncBlacklist(user, id));
  } catch (err) {
    return handleApiError(err);
  }
}
