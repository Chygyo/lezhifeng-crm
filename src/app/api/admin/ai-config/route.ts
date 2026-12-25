import { NextResponse } from 'next/server';
import { z } from 'zod';
import { HttpError, requireUser } from '@/lib/auth';
import { getPublicAiConfigView, saveAiConfig } from '@/lib/ai-provider';
import { handleApiError } from '@/lib/http';

const PutSchema = z.object({
  provider_type: z.enum(['gemini', 'openai_compatible', 'custom_http']),
  enabled: z.boolean(),
  base_url: z.string().max(300).nullable().optional(),
  api_key: z.string().max(500).nullable().optional(),
  clear_api_key: z.boolean().optional(),
  model: z.string().min(1).max(120),
  timeout_ms: z.number().int().min(3000).max(120000).optional(),
  custom_prompt: z.string().max(2000).nullable().optional(),
});

export async function GET() {
  try {
    const user = await requireUser();
    if (!['boss', 'admin', 'sales_manager'].includes(user.role)) {
      throw new HttpError(403, 'FORBIDDEN', '仅管理员或销售主管可查看 AI 模型状态');
    }
    const config = await getPublicAiConfigView();
    return NextResponse.json({ config });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: Request) {
  try {
    const user = await requireUser();
    if (!['boss', 'admin'].includes(user.role)) {
      throw new HttpError(403, 'FORBIDDEN', '仅管理员可修改 AI 服务商配置与密钥');
    }
    const body = PutSchema.parse(await req.json());
    const config = await saveAiConfig(user, body);
    return NextResponse.json({ config });
  } catch (err) {
    return handleApiError(err);
  }
}
