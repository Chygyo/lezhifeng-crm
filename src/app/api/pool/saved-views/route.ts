import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { createSavedView, listSavedViews } from '@/lib/crm-service';
import { handleApiError } from '@/lib/http';

const CreateSchema = z.object({
  name: z.string().trim().min(1, '请输入预设名称').max(40),
  scope: z.enum(['pool', 'my_customers']).optional(),
  is_shared: z.boolean().optional(),
  filter_json: z.record(z.unknown()),
});

export async function GET() {
  try {
    const user = await requireUser();
    const views = await listSavedViews(user);
    return NextResponse.json({ views });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = CreateSchema.parse(await req.json());
    const view = await createSavedView(user, {
      name: body.name,
      scope: body.scope,
      is_shared: body.is_shared,
      filter_json: body.filter_json as Record<string, never>,
    });
    return NextResponse.json({ view }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
