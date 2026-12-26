import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { listSeatBindings, upsertSeatBinding } from '@/lib/outbound-service';
import { handleApiError } from '@/lib/http';

const UpsertSchema = z.object({
  user_id: z.string().uuid(),
  seat_no: z.string().trim().min(1, '请填写外部坐席号').max(60),
  caller_number: z.string().max(40).nullable().optional(),
  ext_number: z.string().max(20).nullable().optional(),
  is_active: z.boolean().optional(),
});

export async function GET() {
  try {
    const user = await requireUser();
    return NextResponse.json(await listSeatBindings(user));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = UpsertSchema.parse(await req.json());
    const seat = await upsertSeatBinding(user, body);
    return NextResponse.json({ seat });
  } catch (err) {
    return handleApiError(err);
  }
}
