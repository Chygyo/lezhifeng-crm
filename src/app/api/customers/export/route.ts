import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { exportCustomersCsv } from '@/lib/commercial-service';
import { checkRateLimit } from '@/lib/rate-limit';
import { handleApiError } from '@/lib/http';

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    checkRateLimit(`export:${user.id}`, 10, 60_000);
    const { searchParams } = new URL(req.url);
    const rawScope = searchParams.get('scope');
    const scope: 'pool' | 'my_customers' | 'team_customers' =
      rawScope === 'my_customers'
        ? 'my_customers'
        : rawScope === 'team_customers'
          ? 'team_customers'
          : 'pool';
    const csv = await exportCustomersCsv(user, scope);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="lezhifeng-${scope}.csv"`,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
