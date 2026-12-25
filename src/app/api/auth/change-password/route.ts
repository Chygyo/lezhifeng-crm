import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { changeOwnPassword } from '@/lib/auth-security';
import { isSecureRequest, SESSION_COOKIE_NAME, SESSION_TTL_SECONDS } from '@/lib/session-token';
import { handleApiError } from '@/lib/http';

const Schema = z.object({
  old_password: z.string().min(1, '请输入当前密码').max(64),
  new_password: z.string().min(6, '新密码至少 6 位').max(64),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = Schema.parse(await req.json());
    const { token } = await changeOwnPassword(user, body.old_password, body.new_password);
    const res = NextResponse.json({ ok: true, message: '密码已更新，其他设备需重新登录' });
    res.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isSecureRequest(req),
      path: '/',
      maxAge: SESSION_TTL_SECONDS,
    });
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
