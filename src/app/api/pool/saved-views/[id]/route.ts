import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { deleteSavedView } from '@/lib/crm-service';
import { handleApiError } from '@/lib/http';

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    await deleteSavedView(user, id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
