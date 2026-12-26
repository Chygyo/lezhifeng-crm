import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { testOutboundConnection } from '@/lib/outbound-service';
import { handleApiError } from '@/lib/http';

export async function POST() {
  try {
    const user = await requireUser();
    const result = await testOutboundConnection(user);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
