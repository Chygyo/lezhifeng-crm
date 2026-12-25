import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { globalSearchCustomers } from '@/lib/commercial-service';
import { checkRateLimit } from '@/lib/rate-limit';
import { handleApiError } from '@/lib/http';

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    checkRateLimit(`search:${user.id}`, 90, 60_000);
    const { searchParams } = new URL(req.url);
    const q = searchParams.get('q') || '';
    const items = await globalSearchCustomers(user, q);
    return NextResponse.json({ items });
  } catch (err) {
    return handleApiError(err);
  }
}
