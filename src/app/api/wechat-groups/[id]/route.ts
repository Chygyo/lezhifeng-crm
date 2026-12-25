import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { mutateWechatGroup } from '@/lib/commercial-service';
import { handleApiError } from '@/lib/http';

const Schema = z.object({
  action: z.enum(['bind', 'unbind', 'set_tax_status']),
  customer_id: z.string().uuid().nullable().optional(),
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
