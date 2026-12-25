import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { getDashboardData } from '@/lib/crm-service';
import { handleApiError } from '@/lib/http';

export async function GET() {
  try {
    const user = await requireUser();
    const data = await getDashboardData(user);
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
