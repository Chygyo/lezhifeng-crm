import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { getOutboundOverviewStats } from '@/lib/outbound-service';
import { handleApiError } from '@/lib/http';

export async function GET() {
  try {
    const user = await requireUser();
    return NextResponse.json(await getOutboundOverviewStats(user));
  } catch (err) {
    return handleApiError(err);
  }
}
