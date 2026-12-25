import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { getEntitlementSnapshot } from '@/lib/commercial-service';
import { handleApiError } from '@/lib/http';

export async function GET(
  _req: Request,
  context: { params: Promise<{ customerId: string }> },
) {
  try {
    const user = await requireUser();
    const { customerId } = await context.params;
    const snapshot = await getEntitlementSnapshot(user, customerId);
    return NextResponse.json(snapshot);
  } catch (err) {
    return handleApiError(err);
  }
}
