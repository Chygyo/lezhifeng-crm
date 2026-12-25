import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { listMyCustomers } from '@/lib/crm-service';
import { handleApiError } from '@/lib/http';

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const { searchParams } = new URL(req.url);
    const sortRaw = searchParams.get('sort');
    const sort =
      sortRaw === 'last_follow_desc' || sortRaw === 'tier_asc' ? sortRaw : 'reclaim_asc';
    const scopeRaw = searchParams.get('scope');
    const scope = scopeRaw === 'team' ? 'team' : 'mine';
    const data = await listMyCustomers(user, {
      stage: searchParams.get('stage') || 'all',
      only_warning: searchParams.get('only_warning') === 'true',
      keyword: searchParams.get('keyword') || undefined,
      owner_id: searchParams.get('owner_id') || undefined,
      scope,
      sort,
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
