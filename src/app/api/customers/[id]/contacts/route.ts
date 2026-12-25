import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { deleteContact, upsertContact } from '@/lib/commercial-service';
import { handleApiError } from '@/lib/http';

const PostSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1, '请输入联系人姓名').max(40),
  role_title: z.string().max(40).nullable().optional(),
  phone: z.string().max(30).nullable().optional(),
  wechat_id: z.string().max(60).nullable().optional(),
  is_primary: z.boolean().optional(),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const body = PostSchema.parse(await req.json());
    const contact = await upsertContact(user, id, body);
    return NextResponse.json({ contact }, { status: body.id ? 200 : 201 });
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
    const { searchParams } = new URL(req.url);
    const contactId = searchParams.get('contact_id') || '';
    await deleteContact(user, id, contactId);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
