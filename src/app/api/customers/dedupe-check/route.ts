import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { dedupeCheck } from '@/lib/crm-service';
import { checkRateLimit } from '@/lib/rate-limit';
import { handleApiError } from '@/lib/http';

const Schema = z.object({
  credit_code: z.string().nullable().optional(),
  company_name: z.string().nullable().optional(),
  phone: z.string().nullable().optional(),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    checkRateLimit(`dedupe:${user.id}`, 120, 60_000);
    const body = Schema.parse(await req.json());
    const result = await dedupeCheck(user, body);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
