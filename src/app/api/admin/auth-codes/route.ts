import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { listRecentLoginCodes } from '@/lib/auth-security';
import { handleApiError } from '@/lib/http';

export async function GET() {
  try {
    const user = await requireUser();
    const result = await listRecentLoginCodes(user);
    return NextResponse.json(result, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
