import fs from 'node:fs/promises';
import { NextResponse } from 'next/server';
import { HttpError, requireUser } from '@/lib/auth';
import { getStagingFileForPreview } from '@/lib/contract-upload-service';
import { handleApiError } from '@/lib/http';

export const runtime = 'nodejs';

export async function GET(
  req: Request,
  context: { params: Promise<{ sessionId: string; fileIndex: string }> },
) {
  try {
    const user = await requireUser();
    const { sessionId, fileIndex } = await context.params;
    const idx = Number(fileIndex);
    if (!Number.isInteger(idx) || idx < 0) {
      throw new HttpError(400, 'VALIDATION_ERROR', '无效的文件序号');
    }
    const { searchParams } = new URL(req.url);
    const mode = searchParams.get('mode') === 'download' ? 'download' : 'preview';

    const info = await getStagingFileForPreview(user, sessionId, idx, mode);
    const bytes = await fs.readFile(info.filePath);
    const disposition = mode === 'download' ? 'attachment' : 'inline';

    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        'Content-Type': info.mimeType,
        'Content-Disposition': `${disposition}; filename="contract-file"; filename*=UTF-8''${encodeURIComponent(info.fileName)}`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
