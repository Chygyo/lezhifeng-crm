import { NextResponse } from 'next/server';
import { HttpError, requireUser } from '@/lib/auth';
import { parseUploadedContractFiles } from '@/lib/contract-upload-service';
import { handleApiError } from '@/lib/http';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
    const user = await requireUser();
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
      throw new HttpError(400, 'VALIDATION_ERROR', '请上传签约合同文件（Word / PDF / 图片）');
    }

    const buffers = await Promise.all(
      rawFiles.map(async (f) => ({
        name: f.name,
        mime: f.type,
        buffer: Buffer.from(await f.arrayBuffer()),
      })),
    );

    const result = await parseUploadedContractFiles(user, buffers);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
