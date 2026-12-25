import { NextResponse } from 'next/server';
import { createSvgCaptcha, getClientIp } from '@/lib/auth-security';
import { checkRateLimit } from '@/lib/rate-limit';
import { handleApiError } from '@/lib/http';

export async function GET(req: Request) {
  try {
    checkRateLimit(`auth:captcha:${getClientIp(req)}`, 60, 60_000);
    const captcha = createSvgCaptcha();
    return NextResponse.json(captcha, {
      headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
