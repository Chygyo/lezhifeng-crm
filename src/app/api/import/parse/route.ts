import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { HttpError, requireUser } from '@/lib/auth';
import { annotateImportConflicts } from '@/lib/crm-service';
import { parseSpreadsheetToPreviewRows } from '@/lib/import-parser';
import { handleApiError } from '@/lib/http';

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    if (!['boss', 'admin', 'sales_manager'].includes(user.role)) {
      throw new HttpError(403, 'FORBIDDEN', '仅管理员或销售主管可执行批量导表');
    }

    const form = await req.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      throw new HttpError(400, 'VALIDATION_ERROR', '请上传 .xlsx / .xls / .csv 文件');
    }
    if (file.size > 10 * 1024 * 1024) {
      throw new HttpError(400, 'FILE_TOO_LARGE', '文件大小不能超过 10 MB');
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const parsed = await parseSpreadsheetToPreviewRows(buffer, file.name);
    const annotated = await annotateImportConflicts(parsed.rows);

    return NextResponse.json({
      batch_id: crypto.randomUUID(),
      file_name: file.name,
      ai_mode: parsed.ai_mode,
      total_rows: annotated.length,
      rows: annotated,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
