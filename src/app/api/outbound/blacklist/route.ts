import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { addDncBlacklist, listDncBlacklist } from '@/lib/outbound-service';
import { handleApiError } from '@/lib/http';

const AddSchema = z.object({
  phone: z.string().trim().min(7, '请输入有效号码').max(30),
  company_name: z.string().max(120).nullable().optional(),
  reason: z.string().max(200).nullable().optional(),
  customer_id: z.string().uuid().nullable().optional(),
});

export async function GET() {
  try {
    const user = await requireUser();
    return NextResponse.json({ items: await listDncBlacklist(user) });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = AddSchema.parse(await req.json());
    return NextResponse.json({ item: await addDncBlacklist(user, body) }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
