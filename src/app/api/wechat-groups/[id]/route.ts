import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { deleteWechatGroup, mutateWechatGroup } from '@/lib/commercial-service';
import { handleApiError } from '@/lib/http';

const Schema = z.object({
  action: z.enum(['bind', 'unbind', 'set_tax_status', 'update_info']),
  customer_id: z.string().uuid().nullable().optional(),
  group_name: z.string().trim().max(120).nullable().optional(),
  tax_bureau_status: z.enum(['pending', 'bound', 'error']).optional(),
  remark: z.string().max(300).nullable().optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const body = Schema.parse(await req.json());
    const group = await mutateWechatGroup(user, id, body);
    return NextResponse.json({ group });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const res = await deleteWechatGroup(user, id);
    return NextResponse.json(res);
  } catch (err) {
    return handleApiError(err);
  }
}
