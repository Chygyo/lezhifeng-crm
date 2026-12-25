import { NextResponse } from 'next/server';
import { HttpError, getCurrentUser } from '@/lib/auth';
import { runAutoReclaim } from '@/lib/crm-service';
import { handleApiError } from '@/lib/http';

export async function POST(req: Request) {
  try {
    const cronSecret = process.env.CRON_SECRET;
    const authHeader = req.headers.get('authorization');
    const isCronAuthorized = Boolean(cronSecret && authHeader === `Bearer ${cronSecret}`);

    if (!isCronAuthorized) {
      const user = await getCurrentUser();
      if (!user) throw new HttpError(401, 'UNAUTHENTICATED', '请先登录');
      if (!['boss', 'admin'].includes(user.role)) {
        throw new HttpError(403, 'FORBIDDEN', '仅老板或系统管理员可手动触发全公司自动回收扫描');
      }
    }

    const stats = await runAutoReclaim();
    return NextResponse.json(stats);
  } catch (err) {
    return handleApiError(err);
  }
}
