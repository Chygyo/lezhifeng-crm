import crypto from 'node:crypto';
import { HttpError } from './auth';
import { isSupabaseConfigured } from './supabase/server';

const MAX_SKEW_SECONDS = 300; // ±5 分钟防重放窗口

export function getHmacSecret(): string {
  const configured = process.env.WEBHOOK_HMAC_SECRET || process.env.CRON_SECRET;
  if (configured) return configured;
  if (isSupabaseConfigured() && process.env.NODE_ENV === 'production') {
    throw new HttpError(500, 'HMAC_SECRET_MISSING', '生产环境未配置 WEBHOOK_HMAC_SECRET');
  }
  return 'dev-local-hmac-secret';
}

export function signHmacPayload(timestamp: string, rawBody: string, secret = getHmacSecret()): string {
  return crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
}

/**
 * 校验跨系统调用的 HMAC-SHA256 签名与时间戳防重放。
 * 请求头：
 *   X-Lzf-Timestamp: Unix 秒级时间戳
 *   X-Lzf-Signature: hex(HMAC-SHA256(secret, `${timestamp}.${rawBody}`))
 */
export function verifyHmacSignature(req: Request, rawBody: string): void {
  const tsHeader = req.headers.get('x-lzf-timestamp')?.trim();
  const sigHeader = req.headers.get('x-lzf-signature')?.trim();
  if (!tsHeader || !sigHeader) {
    throw new HttpError(401, 'MISSING_SIGNATURE', '缺少 X-Lzf-Timestamp 或 X-Lzf-Signature 请求头');
  }

  const tsNum = Number(tsHeader);
  if (!Number.isFinite(tsNum)) {
    throw new HttpError(401, 'INVALID_TIMESTAMP', '时间戳格式非法');
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsNum) > MAX_SKEW_SECONDS) {
    throw new HttpError(401, 'TIMESTAMP_EXPIRED', '请求时间戳已过期（防重放拦截）');
  }

  const expected = signHmacPayload(tsHeader, rawBody);
  const sigBuf = Buffer.from(sigHeader, 'hex');
  const expBuf = Buffer.from(expected, 'hex');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    throw new HttpError(401, 'INVALID_SIGNATURE', 'HMAC-SHA256 签名校验失败');
  }
}
