import { NextResponse } from 'next/server';
import { HttpError, requireUser } from '@/lib/auth';
import { handleApiError } from '@/lib/http';
import { isManager } from '@/lib/roles';
import { getArchivedBatchTemplateFile } from '@/lib/smart-import';

export async function GET(
  _req: Request,
  context: { params: Promise<{ batchId: string }> },
) {
  try {
    const user = await requireUser();
    if (!isManager(user.role)) {
      throw new HttpError(403, 'FORBIDDEN', '仅老板、管理员或销售主管可下载历史入池模板');
    }
    const { batchId } = await context.params;
    const file = await getArchivedBatchTemplateFile(user, batchId);
    const encoded = encodeURIComponent(file.fileName);

    return new NextResponse(new Uint8Array(file.buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="batch-template.xlsx"; filename*=UTF-8''${encoded}`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
