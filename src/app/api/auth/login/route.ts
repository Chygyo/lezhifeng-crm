import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getClientIp, loginWithPhonePassword } from '@/lib/auth-security';
import { isSecureRequest, SESSION_COOKIE_NAME, SESSION_TTL_SECONDS } from '@/lib/session-token';
import { handleApiError } from '@/lib/http';

const Schema = z.object({
  phone: z.string().min(1, '请输入手机号').max(20),
  password: z.string().min(1, '请输入密码').max(64),
  captcha_id: z.string().uuid('图形验证码已失效，请刷新'),
  captcha_code: z.string().min(1, '请输入图形验证码').max(8),
});

export async function POST(req: Request) {
  try {
    const body = Schema.parse(await req.json());
    const { user, token } = await loginWithPhonePassword({
      phone: body.phone,
      password: body.password,
      captchaId: body.captcha_id,
      captchaCode: body.captcha_code,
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
