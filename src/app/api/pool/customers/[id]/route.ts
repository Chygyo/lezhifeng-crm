import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { getPoolCustomerPreview } from '@/lib/crm-service';
import { handleApiError } from '@/lib/http';

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const data = await getPoolCustomerPreview(user, id);
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
