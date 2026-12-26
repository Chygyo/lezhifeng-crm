import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { listCallRecords } from '@/lib/outbound-service';
import { handleApiError } from '@/lib/http';

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const { searchParams } = new URL(req.url);
    const items = await listCallRecords(user, {
      customer_id: searchParams.get('customer_id') || undefined,
      campaign_id: searchParams.get('campaign_id') || undefined,
      tier: searchParams.get('tier') || undefined,
      call_mode: searchParams.get('call_mode') || undefined,
    });
    return NextResponse.json({ items });
  } catch (err) {
    return handleApiError(err);
  }
}
