import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { listPoolLogs } from '@/lib/crm-service';
import { handleApiError } from '@/lib/http';
import type { PoolAction } from '@/lib/types';

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const { searchParams } = new URL(req.url);
    const logs = await listPoolLogs(user, {
      action: (searchParams.get('action') || '') as PoolAction | '',
      owner_id: searchParams.get('owner_id') || undefined,
      keyword: searchParams.get('keyword') || undefined,
      limit: Number(searchParams.get('limit') || 100),
    });
    return NextResponse.json({ logs });
  } catch (err) {
    return handleApiError(err);
  }
}
