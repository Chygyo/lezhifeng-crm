import { NextResponse } from 'next/server';
import { HttpError, requireUser } from '@/lib/auth';
import { uploadContractAttachments } from '@/lib/contract-upload-service';
import { handleApiError } from '@/lib/http';

export const runtime = 'nodejs';

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const form = await req.formData();
    const entries = form.getAll('files');
    const single = form.get('file');
    const rawFiles: File[] = [];

    for (const e of entries) {
      if (e instanceof File) rawFiles.push(e);
    }
    if (rawFiles.length === 0 && single instanceof File) {
      rawFiles.push(single);
    }
    if (rawFiles.length === 0) {
      throw new HttpError(400, 'VALIDATION_ERROR', '请选择要补传的签约文件');
    }

    const buffers = await Promise.all(
      rawFiles.map(async (f) => ({
        name: f.name,
        mime: f.type,
        buffer: Buffer.from(await f.arrayBuffer()),
      })),
    );
    const attachments = await uploadContractAttachments(user, id, buffers);
    return NextResponse.json({ attachments }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
