import { NextResponse } from 'next/server';
import { buildTemplateCsv } from '@/lib/import-parser';
import { buildBlankStandardTemplateXlsxBuffer, buildMessyTemplateCsv } from '@/lib/smart-import';

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const type = searchParams.get('type') === 'messy' ? 'messy' : 'standard';
  const format = searchParams.get('format') === 'xlsx' ? 'xlsx' : 'csv';

  if (type === 'standard' && format === 'xlsx') {
    const buf = buildBlankStandardTemplateXlsxBuffer();
    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="lezhifeng-pool-template.xlsx"; filename*=UTF-8''${encodeURIComponent('乐智蜂客户池标准模板.xlsx')}`,
      },
    });
  }

  const csv = type === 'messy' ? buildMessyTemplateCsv() : buildTemplateCsv();
  const fileName =
    type === 'messy' ? 'lezhifeng-messy-sample.csv' : 'lezhifeng-pool-template.csv';

  return new NextResponse(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${fileName}"`,
    },
  });
}
