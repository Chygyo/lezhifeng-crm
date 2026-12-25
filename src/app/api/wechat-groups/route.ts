import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { createWechatGroup, listWechatGroups } from '@/lib/commercial-service';
import { handleApiError } from '@/lib/http';

const CreateSchema = z.object({
  group_id: z.string().trim().min(2, '请输入唯一微信群 ID').max(80),
  group_name: z.string().trim().min(2, '请输入群名称').max(120),
  customer_id: z.string().uuid().nullable().optional(),
  tax_bureau_status: z.enum(['pending', 'bound', 'error']).optional(),
  remark: z.string().max(300).nullable().optional(),
});

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const { searchParams } = new URL(req.url);
    const data = await listWechatGroups(user, searchParams.get('status') || 'all');
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = CreateSchema.parse(await req.json());
    const group = await createWechatGroup(user, body);
    return NextResponse.json({ group }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
