import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { createTask, listTasks } from '@/lib/commercial-service';
import { handleApiError } from '@/lib/http';

const CreateSchema = z.object({
  customer_id: z.string().uuid().nullable().optional(),
  opportunity_id: z.string().uuid().nullable().optional(),
  assignee_id: z.string().uuid().optional(),
  title: z.string().trim().min(2, '请输入待办标题').max(120),
  due_at: z.string().min(1, '请选择截止时间'),
  priority: z.enum(['high', 'medium', 'low']).optional(),
  remark: z.string().max(300).nullable().optional(),
});

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const { searchParams } = new URL(req.url);
    const data = await listTasks(user, searchParams.get('status') || 'all');
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = CreateSchema.parse(await req.json());
    const task = await createTask(user, body);
    return NextResponse.json({ task }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
