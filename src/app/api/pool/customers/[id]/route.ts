import { NextResponse } from 'next/server';
import { z } from 'zod';
import { HttpError, requireUser } from '@/lib/auth';
import { deletePoolCustomers, getPoolCustomerPreview } from '@/lib/crm-service';
import { handleApiError } from '@/lib/http';

const DeleteBodySchema = z.object({
  reason: z.string().trim().max(200).optional(),
});

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const data = await getPoolCustomerPreview(user, id);
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    let body: z.infer<typeof DeleteBodySchema> = {};
    const text = await req.text();
    if (text.trim()) {
      body = DeleteBodySchema.parse(JSON.parse(text));
    }
    const result = await deletePoolCustomers(user, [id], body.reason);
    if (result.summary.succeeded === 0) {
      const f = result.failed[0];
      const status = f?.code === 'NOT_FOUND' ? 404 : f?.code === 'FORBIDDEN' ? 403 : 400;
      throw new HttpError(status, f?.code || 'DELETE_FAILED', f?.message || '删除客户失败');
    }
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
