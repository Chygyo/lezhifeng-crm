import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getClientIp, requestLoginVerificationCode } from '@/lib/auth-security';
import { handleApiError } from '@/lib/http';

const Schema = z.object({
  phone: z.string().min(1, '请输入手机号').max(20),
  captcha_id: z.string().uuid('图形验证码已失效，请刷新'),
  captcha_code: z.string().min(1, '请输入图形验证码').max(8),
});

export async function POST(req: Request) {
  try {
    const body = Schema.parse(await req.json());
    const result = await requestLoginVerificationCode({
      phone: body.phone,
      captchaId: body.captcha_id,
      captchaCode: body.captcha_code,
      clientIp: getClientIp(req),
    });
    // 严格约束：响应中绝不返回 6 位验证码明文
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
