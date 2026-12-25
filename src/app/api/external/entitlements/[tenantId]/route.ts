import { NextResponse } from 'next/server';
import { getCurrentUser, HttpError } from '@/lib/auth';
import { getExternalEntitlementSnapshotByTenant } from '@/lib/commercial-service';
import { verifyHmacSignature } from '@/lib/hmac';
import { handleApiError } from '@/lib/http';

/**
 * 跨产品实时权益与菜单快照接口（供乐智蜂代账、AI 开票独立版等业务系统调用）
 * 鉴权：优先校验 HMAC-SHA256 签名（X-Lzf-Timestamp + X-Lzf-Signature）；
 *       若未传签名头，则回退校验内部管理员/主管登录态。
 */
export async function GET(
  req: Request,
  context: { params: Promise<{ tenantId: string }> },
) {
  try {
    const { tenantId } = await context.params;
    const hasSig = Boolean(req.headers.get('x-lzf-signature') || req.headers.get('x-lzf-timestamp'));
    if (hasSig) {
      verifyHmacSignature(req, `GET:/api/external/entitlements/${tenantId}`);
    } else {
      const user = await getCurrentUser();
      if (!user) throw new HttpError(401, 'UNAUTHENTICATED', '请提供 HMAC-SHA256 签名或登录态');
      if (!['boss', 'admin', 'sales_manager', 'cs', 'finance'].includes(user.role)) {
        throw new HttpError(403, 'FORBIDDEN', '无权拉取外部租户权益快照');
      }
    }

    const snapshot = await getExternalEntitlementSnapshotByTenant(tenantId);
    return NextResponse.json(snapshot);
  } catch (err) {
    return handleApiError(err);
  }
}
