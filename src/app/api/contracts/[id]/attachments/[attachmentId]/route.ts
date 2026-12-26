import fs from 'node:fs/promises';
import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import {
  deleteContractAttachment,
  getContractAttachmentFile,
} from '@/lib/contract-upload-service';
import { handleApiError } from '@/lib/http';

export const runtime = 'nodejs';

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string; attachmentId: string }> },
) {
  try {
    const user = await requireUser();
    const { id, attachmentId } = await context.params;
    const { searchParams } = new URL(req.url);
    const mode = searchParams.get('mode') === 'download' ? 'download' : 'preview';

    const info = await getContractAttachmentFile(user, id, attachmentId, mode);
    const bytes = await fs.readFile(info.filePath);
    const disposition = mode === 'download' ? 'attachment' : 'inline';

    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        'Content-Type': info.mimeType,
        'Content-Disposition': `${disposition}; filename="signed-contract"; filename*=UTF-8''${encodeURIComponent(info.fileName)}`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string; attachmentId: string }> },
) {
  try {
    const user = await requireUser();
    const { id, attachmentId } = await context.params;
    const result = await deleteContractAttachment(user, id, attachmentId);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
