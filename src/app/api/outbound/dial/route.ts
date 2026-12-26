import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { initiateSingleCall } from '@/lib/outbound-service';
import { handleApiError } from '@/lib/http';

const DialSchema = z.object({
  customer_id: z.string().uuid('无效的客户 ID'),
  contact_id: z.string().uuid().nullable().optional(),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = DialSchema.parse(await req.json());
    return NextResponse.json(await initiateSingleCall(user, body), { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
