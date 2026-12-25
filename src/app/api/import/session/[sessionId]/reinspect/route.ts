import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser } from '@/lib/auth';
import { handleApiError } from '@/lib/http';
import { reinspectStagedSession } from '@/lib/smart-import';

const Schema = z.object({
  sheet_name: z.string().min(1).max(120).optional(),
  header_row_index: z.number().int().min(0).max(20).optional(),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ sessionId: string }> },
) {
  try {
    const user = await requireUser();
    const { sessionId } = await context.params;
    const body = Schema.parse(await req.json().catch(() => ({})));
    const result = await reinspectStagedSession(user, sessionId, {
      sheetName: body.sheet_name,
      headerRowIndex: body.header_row_index,
    });
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
