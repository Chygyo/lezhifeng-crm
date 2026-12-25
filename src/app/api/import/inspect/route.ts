import { NextResponse } from 'next/server';
import { HttpError, requireUser } from '@/lib/auth';
import { handleApiError } from '@/lib/http';
import { inspectUploadedSpreadsheet } from '@/lib/smart-import';

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    if (!['boss', 'admin', 'sales_manager'].includes(user.role)) {
      throw new HttpError(403, 'FORBIDDEN', '仅管理员或销售主管可执行智能导表');
    }

    const form = await req.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      throw new HttpError(400, 'VALIDATION_ERROR', '请上传 .xlsx / .xls / .csv 文件');
    }
    if (file.size > 10 * 1024 * 1024) {
      throw new HttpError(400, 'FILE_TOO_LARGE', '文件大小不能超过 10 MB');
    }
    const lowerName = file.name.toLowerCase();
    if (!lowerName.endsWith('.xlsx') && !lowerName.endsWith('.xls') && !lowerName.endsWith('.csv')) {
      throw new HttpError(400, 'INVALID_FILE_TYPE', '仅支持 .xlsx、.xls 或 .csv 表格文件');
    }

    const sheetNameRaw = form.get('sheet_name');
    const headerRowRaw = form.get('header_row_index');
    const sheetName = typeof sheetNameRaw === 'string' && sheetNameRaw.trim() ? sheetNameRaw.trim() : undefined;
    const headerRowIndex =
      typeof headerRowRaw === 'string' && headerRowRaw.trim() !== '' && Number.isFinite(Number(headerRowRaw))
        ? Math.max(0, Math.floor(Number(headerRowRaw)))
        : undefined;

    const buffer = Buffer.from(await file.arrayBuffer());
    const result = await inspectUploadedSpreadsheet(user, buffer, file.name, {
      sheetName,
      headerRowIndex,
    });
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
