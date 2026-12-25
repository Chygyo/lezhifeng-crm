import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { HttpError } from './auth';

export function handleApiError(err: unknown) {
  if (err instanceof HttpError) {
    return NextResponse.json({ code: err.code, message: err.message }, { status: err.status });
  }
  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        code: 'VALIDATION_ERROR',
        message: err.issues[0]?.message || '请求参数校验失败',
        issues: err.issues,
      },
      { status: 400 },
    );
  }

  const msg = err instanceof Error ? err.message : '服务端内部错误';
  if (msg.includes('UNAUTHENTICATED')) {
    return NextResponse.json({ code: 'UNAUTHENTICATED', message: msg }, { status: 401 });
  }
  if (msg.includes('FORBIDDEN')) {
    return NextResponse.json({ code: 'FORBIDDEN', message: msg }, { status: 403 });
  }
  if (msg.includes('VALIDATION_ERROR') || msg.includes('INVALID_TARGET_OWNER')) {
    return NextResponse.json({ code: 'VALIDATION_ERROR', message: msg }, { status: 400 });
  }
  console.error('[CRM API Error]', err);
  return NextResponse.json({ code: 'INTERNAL_ERROR', message: msg }, { status: 500 });
}
