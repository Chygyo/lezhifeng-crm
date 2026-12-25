import { NextResponse } from 'next/server';
import { HttpError, requireUser } from '@/lib/auth';
import { handleApiError } from '@/lib/http';
import { isManager } from '@/lib/roles';
import { getStagedTemplateFile } from '@/lib/smart-import';

export async function GET(
  req: Request,
  context: { params: Promise<{ sessionId: string }> },
) {
  try {
    const user = await requireUser();
    if (!isManager(user.role)) {
      throw new HttpError(403, 'FORBIDDEN', '仅老板、管理员或销售主管可下载已填充的标准模板');
    }
    const { sessionId } = await context.params;
    const { searchParams } = new URL(req.url);
    const format = searchParams.get('format') === 'csv' ? 'csv' : 'xlsx';
    const file = await getStagedTemplateFile(user, sessionId, format);
    const encoded = encodeURIComponent(file.fileName);

    return new NextResponse(new Uint8Array(file.buffer), {
      status: 200,
      headers: {
        'Content-Type': file.contentType,
        'Content-Disposition': `attachment; filename="template.${format}"; filename*=UTF-8''${encoded}`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
