import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getClientIp, loginWithPhoneCode } from '@/lib/auth-security';
import { isSecureRequest, SESSION_COOKIE_NAME, SESSION_TTL_SECONDS } from '@/lib/session-token';
import { handleApiError } from '@/lib/http';

const Schema = z.object({
  phone: z.string().min(1, '请输入手机号').max(20),
  code: z.string().regex(/^\d{6}$/, '请输入 6 位数字验证码'),
});

export async function POST(req: Request) {
  try {
    const body = Schema.parse(await req.json());
    const { user, token } = await loginWithPhoneCode({
      phone: body.phone,
      code: body.code,
      clientIp: getClientIp(req),
    });

    const res = NextResponse.json({ user });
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
