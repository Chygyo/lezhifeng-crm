import { NextResponse } from 'next/server';
import { z } from 'zod';
import { DEMO_USER_COOKIE, HttpError, isDemoSwitchEnabled } from '@/lib/auth';
import { sanitizeUserProfile } from '@/lib/auth-security';
import { withLocalDb } from '@/lib/local-db';
import { handleApiError } from '@/lib/http';

const Schema = z.object({ user_id: z.string().uuid() });

export async function POST(req: Request) {
  try {
    if (!isDemoSwitchEnabled()) {
      throw new HttpError(403, 'DEMO_DISABLED', '当前环境已关闭演示视角切换，请使用手机号登录');
    }
    const body = Schema.parse(await req.json());
    const found = await withLocalDb((db) =>
      db.user_profiles.find((u) => u.id === body.user_id && u.is_active),
    );
    if (!found) {
      throw new HttpError(404, 'USER_NOT_FOUND', '演示账号不存在');
    }
    const res = NextResponse.json({ user: sanitizeUserProfile(found) });
    res.cookies.set(DEMO_USER_COOKIE, found.id, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 30,
    });
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
