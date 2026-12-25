import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { getAnalyticsData } from '@/lib/commercial-service';
import { handleApiError } from '@/lib/http';

export async function GET() {
  try {
    const user = await requireUser();
    const data = await getAnalyticsData(user);
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
