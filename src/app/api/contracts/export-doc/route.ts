import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { NextResponse } from 'next/server';
import { HttpError, requireUser } from '@/lib/auth';
import {
  ContractExportSchema,
  normalizeContractPayload,
} from '@/lib/contract-document';
import { buildDefaultContractTitle } from '@/lib/contract-products';
import { handleApiError } from '@/lib/http';

export const runtime = 'nodejs';

const execFileAsync = promisify(execFile);

function sanitizeFilenamePart(raw: string, maxLen = 120): string {
  return raw
    .replace(/[\\/:*?"<>|\r\n]+/g, '')
    .trim()
    .slice(0, maxLen) || '未命名合同';
}

async function resolveSofficeBinary(): Promise<string> {
  const candidates = [
    process.env.SOFFICE_PATH,
    '/Applications/LibreOffice.app/Contents/MacOS/soffice',
    '/opt/homebrew/bin/soffice',
    '/usr/local/bin/soffice',
  ].filter((p): p is string => Boolean(p && p.trim()));

  for (const bin of candidates) {
    try {
      await fs.access(bin);
      return bin;
    } catch {
      // continue checking next candidate
    }
  }
  throw new HttpError(
    500,
    'SOFFICE_NOT_FOUND',
    '未找到 LibreOffice 转换引擎，请联系管理员检查部署环境',
  );
}

export async function POST(req: Request) {
  let tmpDir: string | null = null;
  try {
    await requireUser();
    const rawBody = await req.json();
    const body = ContractExportSchema.parse(rawBody);
    const normalized = normalizeContractPayload(body);

    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zsy-contract-'));
    const rawTitle =
      body.title?.trim() ||
      buildDefaultContractTitle(
        normalized.party_a.company_name,
        body.items.map((i) => i.sku_code),
      );
    const safeTitle = sanitizeFilenamePart(rawTitle, 120);

    if (body.format === 'pdf') {
      throw new HttpError(400, 'PDF_DISABLED', '当前暂仅支持导出 Word (.docx) 合同');
    }

    // 统一基于官方 Word 模板生成精确的 .docx
    const jsonPath = path.join(tmpDir, 'payload.json');
    const outDocxPath = path.join(tmpDir, 'contract.docx');
    const scriptPath = path.join(process.cwd(), 'scripts', 'generate-contract-docx.py');
    const templatePath = path.join(process.cwd(), 'templates', 'contract-template.docx');

    await fs.writeFile(jsonPath, JSON.stringify(normalized), 'utf-8');
    await execFileAsync('python3', [scriptPath, templatePath, jsonPath, outDocxPath], {
      timeout: 25_000,
    });

    if (body.format === 'docx') {
      const fileBuffer = await fs.readFile(outDocxPath);
      const cnFilename = `${safeTitle}.docx`;
      return new NextResponse(new Uint8Array(fileBuffer), {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'Content-Disposition': `attachment; filename="zhisuantong-contract.docx"; filename*=UTF-8''${encodeURIComponent(cnFilename)}`,
          'Cache-Control': 'no-store',
        },
      });
    }

    // PDF 导出：使用无头 LibreOffice 直接将刚生成的 .docx 转换为 .pdf
    const sofficeBin = await resolveSofficeBinary();
    const loProfileDir = path.join(tmpDir, 'lo-profile');
    await fs.mkdir(loProfileDir, { recursive: true });
    const fontsConfPath = path.join(process.cwd(), 'templates', 'fonts.conf');
    const sofficeEnv: NodeJS.ProcessEnv = { ...process.env };
    try {
      await fs.access(fontsConfPath);
      sofficeEnv.FONTCONFIG_FILE = fontsConfPath;
    } catch {
      // use system default fontconfig when templates/fonts.conf is absent
    }

    await execFileAsync(
      sofficeBin,
      [
        '--headless',
        '--nologo',
        '--nodefault',
        '--norestore',
        '--nolockcheck',
        `-env:UserInstallation=${pathToFileURL(loProfileDir).href}`,
        '--convert-to',
        'pdf:writer_pdf_Export',
        '--outdir',
        tmpDir,
        outDocxPath,
      ],
      { timeout: 45_000, env: sofficeEnv },
    );

    const outPdfPath = path.join(tmpDir, 'contract.pdf');
    const pdfBuffer = await fs.readFile(outPdfPath);
    if (pdfBuffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      throw new HttpError(500, 'PDF_CONVERT_FAILED', 'LibreOffice 生成的 PDF 文件异常，请先导出 Word 文档');
    }

    const cnFilename = `${safeTitle}.pdf`;
    return new NextResponse(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="zhisuantong-contract.pdf"; filename*=UTF-8''${encodeURIComponent(cnFilename)}`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return handleApiError(err);
  } finally {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
