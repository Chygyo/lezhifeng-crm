import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { deleteSeatBinding } from '@/lib/outbound-service';
import { handleApiError } from '@/lib/http';

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ userId: string }> },
) {
  try {
    const user = await requireUser();
    const { userId } = await context.params;
    return NextResponse.json(await deleteSeatBinding(user, userId));
  } catch (err) {
    return handleApiError(err);
  }
}
