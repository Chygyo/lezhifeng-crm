import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { listHighIntentLeads } from '@/lib/outbound-service';
import { handleApiError } from '@/lib/http';

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const { searchParams } = new URL(req.url);
    const items = await listHighIntentLeads(user, {
      tier: searchParams.get('tier') || undefined,
      pool_id: searchParams.get('pool_id') || undefined,
      only_in_pool: searchParams.get('only_in_pool') !== 'false',
    });
    return NextResponse.json({ items });
  } catch (err) {
    return handleApiError(err);
  }
}
