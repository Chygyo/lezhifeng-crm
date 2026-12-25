import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { updateContractInvoice } from '@/lib/commercial-service';
import { handleApiError } from '@/lib/http';

const Schema = z.object({
  invoiced_amount: z.number().min(0),
  invoice_no: z.string().max(60),
  status: z.enum(['draft', 'active', 'completed', 'terminated']).optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const body = Schema.parse(await req.json());
    const contract = await updateContractInvoice(user, id, body);
    return NextResponse.json({ contract });
  } catch (err) {
    return handleApiError(err);
  }
}
